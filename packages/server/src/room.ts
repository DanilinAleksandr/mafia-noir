/**
 * Комната — один Durable Object на комнату.
 *
 * - Вся игровая логика выполняется здесь через движок; клиент получает только `viewFor` и события
 *   в своей видимости.
 * - Соединения — WebSocket Hibernation: объект может уснуть между сообщениями, поэтому всё состояние
 *   лежит в хранилище (один ключ `room`), а о соединении известно только то, что записано в его
 *   attachment.
 * - Один будильник на объект обслуживает все таймеры: таймер стадии, утреннюю синхронизацию,
 *   передачу хоста и удаление комнаты по простою.
 */
import { DurableObject } from 'cloudflare:workers';
import {
  EngineError,
  allNightMovesDone,
  allVotesIn,
  castVote,
  createGame,
  currentDecision,
  generateComposition,
  nightMoveDone,
  projectEvents,
  resolveNight,
  resolvePendingDefault,
  resolveVote,
  submitDecision,
  submitNightAction,
  viewFor,
} from '@mafia/engine';
import type { GameEvent, GameState, StepResult, ViewOptions } from '@mafia/engine';
import {
  CLOSE_CODES,
  ERROR_MESSAGES,
  LIMITS,
  PROTOCOL_VERSION,
  TABLE_THEME_IDS,
  applySettingsPatch,
  defaultRoomSettings,
  engineErrorCode,
  isValidPassword,
  normalizeName,
  parseClientMessage,
} from '@mafia/protocol';
import type {
  ChatMessage,
  ClientMessage,
  ErrorCode,
  GameSnapshot,
  GameStage,
  HostMode,
  MemberId,
  MemberInfo,
  RoomInfoResponse,
  RoomSnapshot,
  ServerMessage,
  TableThemeId,
  TableThemeSetting,
} from '@mafia/protocol';
import { type PasswordHash, hashPassword, hashToken, newSeed, newToken, verifyPassword } from './crypto';
import { compositionOf, personalScenes, stageOf } from './game-view';
import { LIMITS_SERVER, ROOM_STATE_VERSION, type Member, type RoomState, type SocketAttachment } from './state';

export interface Env {
  ROOM: DurableObjectNamespace<Room>;
  GATE: DurableObjectNamespace<import('./gate').Gate>;
}

function pickTableTheme(
  setting: TableThemeSetting | undefined,
  previous: TableThemeId | undefined,
): TableThemeId {
  if (setting && setting !== 'auto' && TABLE_THEME_IDS.includes(setting)) return setting;
  const withoutPrev = TABLE_THEME_IDS.filter((id) => id !== previous);
  const pool = withoutPrev.length > 0 ? withoutPrev : TABLE_THEME_IDS;
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return pool[buf[0]! % pool.length] ?? 'granite';
}

/** Ошибка, которую нужно вернуть клиенту как есть. */
class ProtocolError extends Error {
  readonly code: ErrorCode;
  /** Закрыть ли соединение после ошибки (отказ во входе). */
  readonly fatal: boolean;

  constructor(code: ErrorCode, detail?: string, fatal = false) {
    super(detail ?? ERROR_MESSAGES[code]);
    this.code = code;
    this.fatal = fatal;
  }
}

interface LiveSocket {
  ws: WebSocket;
  att: SocketAttachment;
}

interface Tx {
  dirty: boolean;
  roomTouched: boolean;
  gameTouched: boolean;
  events: GameEvent[];
  welcome: { ws: WebSocket; member: Member; token: string | null } | null;
  byes: { ws: WebSocket; code: ErrorCode; closeCode: number }[];
  chats: { recipients: Set<MemberId>; message: ChatMessage }[];
  nightScenesRound: number | null;
}

function emptyTx(): Tx {
  return {
    dirty: false,
    roomTouched: false,
    gameTouched: false,
    events: [],
    welcome: null,
    byes: [],
    chats: [],
    nightScenesRound: null,
  };
}

function extractMessageId(raw: string | ArrayBuffer): number | null {
  if (typeof raw !== 'string' || raw.length > LIMITS.messageChars) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const id = (parsed as { id?: unknown }).id;
    return typeof id === 'number' && Number.isInteger(id) && id >= 0 ? id : null;
  } catch {
    return null;
  }
}

const OPEN = 1;

export class Room extends DurableObject<Env> {
  /** Состояние комнаты; null — комнаты нет. Открыто для тестов. */
  room: RoomState | null = null;
  /** Сдвиг часов, мс. Только для тестов: позволяет «перемотать» время. */
  skewMs = 0;

  private lock: Promise<void> = Promise.resolve();
  private creating = false;
  private rate = new Map<MemberId, { count: number; start: number }>();
  private badFrames = new WeakMap<WebSocket, number>();
  private handshaking = new WeakSet<WebSocket>();
  private authInFlight = new Map<string, number>();
  private verifiedPasswordDigest: string | null = null;
  private verifyingPassword = new Map<string, Promise<boolean>>();
  private scheduledAlarmMs: number | null = null;
  private scheduledAlarmAt: number | null = null;

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    return prev.then(fn).finally(release);
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Ответ на «ping» без пробуждения объекта: клиент держит соединение живым бесплатно.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    void ctx.blockConcurrencyWhile(async () => {
      const [stored, currentAlarm] = await Promise.all([
        ctx.storage.get<RoomState>('room'),
        ctx.storage.getAlarm(),
      ]);
      this.scheduledAlarmMs = currentAlarm;
      this.scheduledAlarmAt = currentAlarm !== null ? currentAlarm + this.skewMs : null;
      if (stored && stored.v !== ROOM_STATE_VERSION) {
        // комната сохранена старой версией сервера: формат другой, закрываем зависшие сокеты и чистим
        for (const ws of ctx.getWebSockets()) {
          if (ws.readyState === OPEN) this.bye(ws, 'ROOM_CLOSED', CLOSE_CODES.ROOM_CLOSED);
        }
        await ctx.storage.deleteAlarm();
        this.scheduledAlarmMs = null;
        this.scheduledAlarmAt = null;
        await ctx.storage.deleteAll();
        return;
      }
      this.room = stored ?? null;
      if (this.room) {
        this.room.alarmAt = this.scheduledAlarmAt;
      }
    });
  }

  private now(): number {
    return Date.now() + this.skewMs;
  }

  // ───────────────────────────── вызовы из Worker ─────────────────────────────

  /** Создать комнату. Возвращает null, если код уже занят. */
  async createRoom(input: {
    code: string;
    name: string;
    password: string;
    hostMode: HostMode;
  }): Promise<{ memberId: MemberId; token: string } | null> {
    if (this.room || this.creating) return null;
    this.creating = true;
    const token = newToken();
    let tokenHash: string;
    let password: PasswordHash;
    let fastDigest: string;
    try {
      tokenHash = await hashToken(token);
      password = await hashPassword(input.password);
      fastDigest = await hashToken(`${password.salt}:${input.password}`);
    } catch (error) {
      this.creating = false;
      throw error;
    }
    try {
      return await this.withLock(async () => {
        if (this.room) return null;
        const now = this.now();
        const host: Member = { id: 'm1', name: input.name, tokenHash, joinedAt: now };
        const tx = emptyTx();
        try {
          this.room = {
            v: ROOM_STATE_VERSION,
            code: input.code,
            createdAt: now,
            lastActivityAt: now,
            password,
            hostId: host.id,
            // если создатель закроет вкладку, не успев открыть WebSocket, автопередача прав всё равно сработает
            hostOfflineSince: now,
            members: [host],
            nextMemberSeq: 2,
            settings: defaultRoomSettings(input.hostMode),
            stage: 'lobby',
            game: null,
            players: [],
            rev: 0,
            step: 0,
            sync: null,
            discussion: false,
            stageDeadline: null,
            pausedAt: null,
            chat: [],
            chatSeq: 0,
            attempts: {},
            idleCheckAt: now + LIMITS_SERVER.idleMs,
            alarmAt: null,
          };
          tx.dirty = true;
          await this.commit(tx);
          this.verifiedPasswordDigest = fastDigest;
          return { memberId: host.id, token };
        } catch (error) {
          await this.reloadRoomFromStorage();
          throw error;
        }
      });
    } finally {
      this.creating = false;
    }
  }

  /** Краткие сведения о комнате для страницы входа. null — комнаты нет. */
  async info(): Promise<RoomInfoResponse | null> {
    const room = this.room;
    if (!room) return null;
    return {
      code: room.code,
      stage: room.stage,
      members: room.members.length,
      joinable: room.stage === 'lobby' && room.members.length < LIMITS.maxMembers,
    };
  }

  /** Открыть WebSocket. Вход в комнату происходит первым сообщением `hello`. */
  override async fetch(request: Request): Promise<Response> {
    if (!this.room) return errorResponse('ROOM_NOT_FOUND', 404);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Ожидается WebSocket', {
        status: 426,
        headers: {
          Upgrade: 'websocket',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    const now = this.now();
    const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
    // чистим зависшие неавторизованные сокеты старше helloTimeoutMs
    const allSockets = this.ctx.getWebSockets();
    let openSockets = 0;
    let unauthFromIp = 0;
    let oldestUnauth: { ws: WebSocket; openedAt: number } | null = null;
    for (const existing of allSockets) {
      if (existing.readyState !== OPEN) continue;
      const a = existing.deserializeAttachment() as SocketAttachment | null;
      if (a && a.m === null) {
        const openedAt = a.openedAt ?? now;
        if (now - openedAt > LIMITS_SERVER.helloTimeoutMs) {
          this.close(existing, 1013, 'HELLO_TIMEOUT');
          continue;
        }
        if (a.ip === ip) unauthFromIp += 1;
        if (!oldestUnauth || openedAt < oldestUnauth.openedAt) oldestUnauth = { ws: existing, openedAt };
      } else if (!a) {
        const openedAt = now;
        if (!oldestUnauth || openedAt < oldestUnauth.openedAt) oldestUnauth = { ws: existing, openedAt };
      }
      openSockets += 1;
    }
    if (ip !== 'local' && unauthFromIp >= LIMITS_SERVER.maxUnauthSocketsPerIp) {
      return errorResponse('ROOM_BUSY', 503);
    }
    if (openSockets >= LIMITS_SERVER.maxSockets) {
      // даём приоритет живым игрокам: если есть висячий неавторизованный сокет — вытесняем самый старый
      if (oldestUnauth) this.close(oldestUnauth.ws, 1013, 'ROOM_BUSY');
      else return errorResponse('ROOM_BUSY', 503);
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    const attachment: SocketAttachment = { m: null, ip, openedAt: now };
    server.serializeAttachment(attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ───────────────────────────── события WebSocket ─────────────────────────────

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const room = this.room;
    if (!room) {
      this.bye(ws, 'ROOM_CLOSED', CLOSE_CODES.ROOM_CLOSED);
      return;
    }
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att) {
      this.close(ws, CLOSE_CODES.REJECTED, 'BAD_MESSAGE');
      return;
    }
    // лимит частоты проверяется сразу для всех сообщений авторизованного участника (включая бинарные/кривые JSON)
    if (att.m !== null) {
      try {
        this.checkRate(att.m);
      } catch (error) {
        this.sendError(ws, error, extractMessageId(raw));
        return;
      }
    }
    let parsed: ReturnType<typeof parseClientMessage>;
    try {
      parsed = parseClientMessage(typeof raw === 'string' ? raw : null);
    } catch {
      parsed = { ok: false, code: 'BAD_MESSAGE', message: ERROR_MESSAGES.BAD_MESSAGE, re: extractMessageId(raw) };
    }
    if (!parsed.ok) {
      this.send(ws, { t: 'error', code: parsed.code, message: parsed.message, re: parsed.re });
      // до входа любое непонятное сообщение — повод закрыть соединение
      if (!att.m) {
        this.close(ws, CLOSE_CODES.REJECTED, parsed.code);
      } else {
        const count = (this.badFrames.get(ws) ?? 0) + 1;
        this.badFrames.set(ws, count);
        if (count >= 10) {
          this.badFrames.delete(ws);
          await this.onSocketGone(ws);
          this.close(ws, CLOSE_CODES.REJECTED, 'RATE_LIMITED');
        }
      }
      return;
    }
    const msg = parsed.value;
    const re = msg.id ?? null;

    if (msg.t === 'hello') {
      await this.onHello(ws, att, msg, re);
      return;
    }

    await this.withLock(async () => {
      const tx = emptyTx();
      try {
        const currentRoom = this.room;
        if (!currentRoom) {
          this.bye(ws, 'ROOM_CLOSED', CLOSE_CODES.ROOM_CLOSED);
          return;
        }
        const freshAtt = ws.deserializeAttachment() as SocketAttachment | null;
        if (!freshAtt?.m) throw new ProtocolError('NOT_AUTHENTICATED', undefined, true);
        const member = currentRoom.members.find((m) => m.id === freshAtt.m);
        if (!member) throw new ProtocolError('BAD_TOKEN', undefined, true);
        currentRoom.lastActivityAt = this.now();
        if (currentRoom.hostOfflineSince !== null) {
          const transferTx = emptyTx();
          this.maybeTransferHost(currentRoom.lastActivityAt, transferTx);
          if (transferTx.dirty) await this.commit(transferTx);
        }
        this.dispatch(member, msg, tx);
        await this.commit(tx);
        // после commit комнаты может уже не быть (последний участник вышел)
        if (re !== null && ws.readyState === OPEN) this.send(ws, { t: 'ack', re, rev: this.room?.rev ?? 0 });
      } catch (error) {
        await this.fail(ws, error, re, tx);
      }
    });
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.onSocketGone(ws);
    try {
      ws.close(CLOSE_CODES.NORMAL, 'closed');
    } catch {
      // соединение уже закрыто
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.onSocketGone(ws);
  }

  override async alarm(): Promise<void> {
    await this.withLock(async () => {
      const room = this.room;
      if (!room) return;
      const now = this.now();
      const tx = emptyTx();
      try {
        this.scheduledAlarmMs = null;
        this.scheduledAlarmAt = null;
        room.alarmAt = null;
        tx.dirty = true;

        if (now >= room.idleCheckAt) {
          if (now - room.lastActivityAt >= LIMITS_SERVER.idleMs) {
            await this.destroy('ROOM_CLOSED', tx);
            return;
          }
          room.idleCheckAt = room.lastActivityAt + LIMITS_SERVER.idleMs;
        }
        try {
          this.maybeTransferHost(now, tx);
          if (room.stage === 'game' && room.game && this.onlineIds().size > 0) {
            if (room.sync && now >= room.sync.deadline) this.openGate(tx);
            else if (room.stageDeadline !== null && now >= room.stageDeadline) this.forceAdvance(tx);
          }
        } catch (error) {
          // ошибка в таймере не должна зацикливать будильник: сбрасываем сроки и идём дальше
          console.error(JSON.stringify({ event: 'alarm_error', code: room.code, error: String(error) }));
          room.stageDeadline = null;
          room.sync = null;
        }
        const alarmError = await this.commit(tx);
        if (alarmError) throw alarmError;
      } catch (error) {
        await this.reloadRoomFromStorage();
        console.error(JSON.stringify({ event: 'alarm_commit_error', error: String(error) }));
        throw error;
      }
    });
  }

  // ───────────────────────────── вход ─────────────────────────────

  private async onHello(
    ws: WebSocket,
    att: SocketAttachment,
    msg: Extract<ClientMessage, { t: 'hello' }>,
    re: number | null,
  ): Promise<void> {
    if (att.m || this.handshaking.has(ws)) {
      this.sendError(ws, new ProtocolError('ALREADY_AUTHENTICATED'), re);
      return;
    }
    if (msg.v !== PROTOCOL_VERSION) {
      this.sendError(ws, new ProtocolError('PROTOCOL_VERSION', undefined, true), re);
      return;
    }

    this.handshaking.add(ws);
    const ipKey = `ip:${att.ip}`;
    let reservedAuthSlot = false;
    try {
      // Криптография асинхронна и выполняется строго ДО lock, чтобы 10+ игроков проходили PBKDF2 параллельно.
      // Все проверки актуальности и мутации состояния комнаты выполняются уже внутри withLock.
      let name: string | null = null;
      let tokenHash: string | null = null;
      let token: string | null = null;
      let passwordOk = false;

      try {
        if (msg.token !== undefined) {
          tokenHash = await hashToken(msg.token);
        } else {
          name = normalizeName(msg.name);
          if (name === null) throw new ProtocolError('BAD_NAME', undefined, true);
          if (!isValidPassword(msg.password)) throw new ProtocolError('BAD_PASSWORD', undefined, true);
          // дешёвые отказы и защита от параллельного PBKDF2-флуда — до дорогой проверки пароля
          this.assertJoinable(att.ip);
          const storedPwd = (this.room as RoomState).password;
          const fastDigest = await hashToken(`${storedPwd.salt}:${msg.password}`);
          if (this.verifiedPasswordDigest !== null && this.verifiedPasswordDigest === fastDigest) {
            passwordOk = true;
          } else {
            const existing = this.verifyingPassword.get(fastDigest);
            if (existing) {
              passwordOk = await existing;
            } else {
              const roomInFlight = this.authInFlight.get('room') ?? 0;
              const ipInFlight = this.authInFlight.get(ipKey) ?? 0;
              if (
                roomInFlight >= LIMITS_SERVER.authInFlightPerRoom ||
                (att.ip !== 'local' && ipInFlight >= LIMITS_SERVER.authInFlightPerIp)
              ) {
                throw new ProtocolError('ROOM_BUSY', undefined, true);
              }
              this.authInFlight.set('room', roomInFlight + 1);
              this.authInFlight.set(ipKey, ipInFlight + 1);
              reservedAuthSlot = true;
              const pending = verifyPassword(msg.password, storedPwd)
                .then((ok) => {
                  if (ok) this.verifiedPasswordDigest = fastDigest;
                  return ok;
                })
                .finally(() => {
                  this.verifyingPassword.delete(fastDigest);
                });
              this.verifyingPassword.set(fastDigest, pending);
              passwordOk = await pending;
            }
          }
          if (passwordOk) {
            token = newToken();
            tokenHash = await hashToken(token);
          }
        }
      } catch (error) {
        this.sendError(ws, error, re);
        return;
      } finally {
        if (reservedAuthSlot) {
          reservedAuthSlot = false;
          const nextRoom = (this.authInFlight.get('room') ?? 1) - 1;
          if (nextRoom <= 0) this.authInFlight.delete('room');
          else this.authInFlight.set('room', nextRoom);
          const nextIp = (this.authInFlight.get(ipKey) ?? 1) - 1;
          if (nextIp <= 0) this.authInFlight.delete(ipKey);
          else this.authInFlight.set(ipKey, nextIp);
        }
      }

      await this.withLock(async () => {
        const tx = emptyTx();
        let attachedAtt: SocketAttachment | null = null;
        try {
          // если пока шла криптография или ожидание очереди, сокет закрылся или уже вошёл — ничего не мутируем
          const freshAtt = ws.deserializeAttachment() as SocketAttachment | null;
          if (ws.readyState !== OPEN || !freshAtt || freshAtt.m !== null) return;

          const room = this.room;
          if (!room) throw new ProtocolError('ROOM_NOT_FOUND', undefined, true);
          const now = this.now();
          let member: Member | undefined;

          if (name === null) {
            // переподключение по токену
            member = room.members.find((m) => m.tokenHash === tokenHash);
            if (!member) throw new ProtocolError('BAD_TOKEN', undefined, true);
            token = null;
          } else {
            // первый вход: имя и пароль
            this.assertJoinable(att.ip);
            if (!passwordOk) {
              const left = this.registerFailure(att.ip, now);
              tx.dirty = true;
              await this.commit(tx);
              throw new ProtocolError(
                left > 0 ? 'WRONG_PASSWORD' : 'TOO_MANY_ATTEMPTS',
                left > 0 ? `Неверный пароль. Осталось попыток: ${left}` : undefined,
                true,
              );
            }
            const lower = name.toLocaleLowerCase('ru');
            if (room.members.some((m) => m.name.toLocaleLowerCase('ru') === lower)) {
              throw new ProtocolError('NAME_TAKEN', undefined, true);
            }
            delete room.attempts[`ip:${att.ip}`];
            member = { id: `m${room.nextMemberSeq++}`, name, tokenHash: tokenHash as string, joinedAt: now };
            room.members.push(member);
          }

          // одно соединение на участника: старое закрывается строго после commit(tx)
          for (const other of this.sockets()) {
            if (other.att.m === member.id && other.ws !== ws) {
              tx.byes.push({ ws: other.ws, code: 'REPLACED', closeCode: CLOSE_CODES.REPLACED });
            }
          }
          ws.serializeAttachment({ ...freshAtt, m: member.id } satisfies SocketAttachment);
          attachedAtt = freshAtt;
          if (member.id === room.hostId) room.hostOfflineSince = null;
          this.maybeTransferHost(now, tx);

          let resumedFromPause = false;
          if (room.stage === 'game' && room.pausedAt != null) {
            const pausedFor = Math.max(0, now - room.pausedAt);
            if (room.stageDeadline !== null) room.stageDeadline += pausedFor;
            if (room.sync) room.sync.deadline += pausedFor;
            room.pausedAt = null;
            resumedFromPause = true;
            tx.dirty = true;
            tx.gameTouched = true;
          }

          room.lastActivityAt = now;
          tx.dirty = true;
          tx.roomTouched = true;
          if (room.stage === 'game' && room.sync) {
            tx.gameTouched = true;
            if (!resumedFromPause) this.maybeOpenGate(tx);
          } else if (room.stage === 'game' && room.game && stageOf(room) === 'day' && room.game.day?.ghostVote) {
            tx.gameTouched = true;
          }
          tx.welcome = { ws, member, token };
          await this.commit(tx);
          if (re !== null && ws.readyState === OPEN) this.send(ws, { t: 'ack', re, rev: this.room?.rev ?? 0 });
        } catch (error) {
          if (attachedAtt) {
            try {
              ws.serializeAttachment({ ...attachedAtt, m: null } satisfies SocketAttachment);
            } catch {
              // сокет уже закрыт
            }
          }
          await this.fail(ws, error, re, tx);
          if (attachedAtt && ws.readyState === OPEN) this.close(ws, 1013, 'INTERNAL');
        }
      });
    } finally {
      this.handshaking.delete(ws);
    }
  }

  /** Можно ли сейчас войти новому игроку с этого адреса. */
  private assertJoinable(ip: string): void {
    const room = this.room;
    if (!room) throw new ProtocolError('ROOM_NOT_FOUND', undefined, true);
    if (room.stage !== 'lobby') throw new ProtocolError('ROOM_STARTED', undefined, true);
    if (room.members.length >= LIMITS.maxMembers) throw new ProtocolError('ROOM_FULL', undefined, true);
    this.assertNotLocked(ip, this.now());
  }

  private assertNotLocked(ip: string, now: number): void {
    const room = this.room as RoomState;
    for (const key of [`ip:${ip}`, 'room']) {
      const entry = room.attempts[key];
      if (entry && entry.lockedUntil > now) throw new ProtocolError('TOO_MANY_ATTEMPTS', undefined, true);
    }
  }

  /** Записать неверную попытку. Возвращает, сколько попыток осталось у этого адреса. */
  private registerFailure(ip: string, now: number): number {
    const room = this.room as RoomState;
    // заодно убираем устаревшие записи
    for (const [key, entry] of Object.entries(room.attempts)) {
      const expired = now - entry.windowStart > LIMITS_SERVER.attemptsWindowMs && entry.lockedUntil <= now;
      if (expired) delete room.attempts[key];
    }
    const bump = (key: string, max: number): number => {
      let entry = room.attempts[key];
      if (!entry || now - entry.windowStart > LIMITS_SERVER.attemptsWindowMs) {
        entry = { count: 0, windowStart: now, lockedUntil: 0 };
      }
      entry.count += 1;
      if (entry.count >= max) entry.lockedUntil = now + LIMITS_SERVER.attemptsLockMs;
      room.attempts[key] = entry;
      return Math.max(0, max - entry.count);
    };
    const roomLeft = bump('room', LIMITS_SERVER.attemptsPerRoom);
    const ipLeft = bump(`ip:${ip}`, LIMITS_SERVER.attemptsPerIp);
    return Math.min(roomLeft, ipLeft);
  }

  private checkRate(memberId: MemberId): void {
    const now = Date.now();
    let entry = this.rate.get(memberId);
    if (!entry || now - entry.start > LIMITS_SERVER.rateWindowMs) entry = { count: 0, start: now };
    entry.count += 1;
    this.rate.set(memberId, entry);
    if (entry.count > LIMITS_SERVER.rateCount) throw new ProtocolError('RATE_LIMITED');
  }

  // ───────────────────────────── сообщения ─────────────────────────────

  private dispatch(member: Member, msg: Exclude<ClientMessage, { t: 'hello' }>, tx: Tx): void {
    const room = this.room as RoomState;
    const isHost = member.id === room.hostId;
    const hostOnly = (): void => {
      if (!isHost) throw new ProtocolError('NOT_HOST');
    };
    const inLobby = (): void => {
      if (room.stage !== 'lobby') throw new ProtocolError('WRONG_STAGE');
    };

    switch (msg.t) {
      case 'settings':
        hostOnly();
        inLobby();
        room.settings = applySettingsPatch(room.settings, msg.patch);
        this.touchRoom(tx);
        return;

      case 'kick': {
        hostOnly();
        if (room.stage === 'game') throw new ProtocolError('WRONG_STAGE', 'Во время партии исключать нельзя');
        if (msg.memberId === member.id) throw new ProtocolError('UNKNOWN_MEMBER', 'Себя исключить нельзя');
        if (!room.members.some((m) => m.id === msg.memberId)) throw new ProtocolError('UNKNOWN_MEMBER');
        this.removeMember(msg.memberId, 'KICKED', tx);
        return;
      }

      case 'transferHost': {
        hostOnly();
        if (!room.members.some((m) => m.id === msg.memberId)) throw new ProtocolError('UNKNOWN_MEMBER');
        room.hostId = msg.memberId;
        room.hostOfflineSince = this.onlineIds().has(msg.memberId) ? null : this.now();
        this.touchRoom(tx);
        return;
      }

      case 'leave':
        if (room.stage === 'game') {
          throw new ProtocolError('WRONG_STAGE', 'Во время партии выйти нельзя: просто закройте страницу');
        }
        this.removeMember(member.id, 'LEFT', tx);
        return;

      case 'start':
        hostOnly();
        inLobby();
        this.startGame(tx);
        return;

      case 'toLobby':
        hostOnly();
        if (room.stage === 'lobby') throw new ProtocolError('WRONG_STAGE');
        room.stage = 'lobby';
        room.game = null;
        room.players = [];
        room.sync = null;
        room.discussion = false;
        room.stageDeadline = null;
        room.pausedAt = null;
        room.chat = [];
        this.touchRoom(tx);
        return;

      case 'night': {
        const game = this.gameAt('night');
        this.assertPlaying(member.id);
        this.apply(submitNightAction(game, member.id, msg.action), tx);
        if (allNightMovesDone(room.game as GameState)) this.resolve(resolveNight(room.game as GameState), tx);
        return;
      }

      case 'vote': {
        const game = this.gameAt('day');
        this.assertPlaying(member.id);
        this.apply(castVote(game, member.id, msg.target), tx);
        if (this.allDayVotesIn()) this.resolve(resolveVote(room.game as GameState), tx);
        return;
      }

      case 'decision': {
        const game = this.gameAt('decision');
        this.assertPlaying(member.id);
        this.resolve(submitDecision(game, member.id, msg.decision), tx);
        return;
      }

      case 'ready': {
        // опоздавший «готов» — не ошибка: игра могла пойти дальше по таймеру
        if (room.stage !== 'game' || !room.sync || msg.step !== room.step) return;
        if (!room.sync.ready.includes(member.id)) {
          room.sync.ready.push(member.id);
          tx.dirty = true;
          tx.gameTouched = true;
        }
        this.maybeOpenGate(tx);
        return;
      }

      case 'advance':
        hostOnly();
        if (room.stage !== 'game' || !room.game) throw new ProtocolError('WRONG_STAGE');
        if (msg.step !== room.step) throw new ProtocolError('STALE');
        if (stageOf(room) === 'ended') throw new ProtocolError('WRONG_STAGE');
        this.forceAdvance(tx);
        return;

      case 'chat':
        this.onChat(member, msg.text, tx);
        return;
    }
  }

  private gameAt(stage: GameStage): GameState {
    const room = this.room as RoomState;
    if (room.stage !== 'game' || !room.game || stageOf(room) !== stage) throw new ProtocolError('WRONG_STAGE');
    return room.game;
  }

  private assertPlaying(memberId: MemberId): void {
    if (!(this.room as RoomState).players.includes(memberId)) throw new ProtocolError('NOT_PLAYING');
  }

  private touchRoom(tx: Tx): void {
    tx.dirty = true;
    tx.roomTouched = true;
  }

  // ───────────────────────────── участники ─────────────────────────────

  private removeMember(memberId: MemberId, reason: 'KICKED' | 'LEFT', tx: Tx): void {
    const room = this.room as RoomState;
    for (const socket of this.sockets()) {
      if (socket.att.m === memberId) tx.byes.push({ ws: socket.ws, code: reason, closeCode: CLOSE_CODES.REMOVED });
    }
    room.members = room.members.filter((m) => m.id !== memberId);
    this.rate.delete(memberId);
    if (room.hostId === memberId && room.members.length > 0) {
      const online = this.onlineIds();
      online.delete(memberId);
      const next = room.members.find((m) => online.has(m.id)) ?? (room.members[0] as Member);
      room.hostId = next.id;
      room.hostOfflineSince = online.has(next.id) ? null : this.now();
    }
    this.touchRoom(tx);
  }

  /** Передать права хоста, если он не в сети дольше положенного и есть кому передать. */
  private maybeTransferHost(now: number, tx: Tx): void {
    const room = this.room as RoomState;
    if (room.hostOfflineSince === null || now - room.hostOfflineSince < LIMITS_SERVER.hostGraceMs) return;
    const online = this.onlineIds();
    const next = room.members.find((m) => m.id !== room.hostId && online.has(m.id));
    if (!next) return;
    room.hostId = next.id;
    room.hostOfflineSince = null;
    this.touchRoom(tx);
  }

  private async onSocketGone(ws: WebSocket): Promise<void> {
    await this.withLock(async () => {
      const room = this.room;
      if (!room) return;
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att?.m) return;
      const memberId = att.m;
      // помечаем сокет отключённым, чтобы webSocketError → webSocketClose не рассылал повторно
      ws.serializeAttachment({ ...att, m: null } satisfies SocketAttachment);
      if (!room.members.some((m) => m.id === memberId)) return;
      // у участника могло остаться другое соединение (переподключился раньше, чем закрылось старое)
      if (this.sockets(ws).some((s) => s.att.m === memberId)) return;

      const tx = emptyTx();
      try {
        const now = this.now();
        if (memberId === room.hostId && room.hostOfflineSince === null) {
          room.hostOfflineSince = now;
          tx.dirty = true;
        }
        tx.roomTouched = true;
        if (room.stage === 'game' && room.sync) {
          tx.gameTouched = true;
          this.maybeOpenGate(tx, ws);
        } else if (room.stage === 'game' && room.game && stageOf(room) === 'day' && room.game.day?.ghostVote) {
          tx.gameTouched = true;
          if (this.allDayVotesIn(ws)) this.resolve(resolveVote(room.game), tx);
        }
        if (room.stage === 'game' && this.onlineIds(ws).size === 0 && room.pausedAt == null) {
          room.pausedAt = now;
          tx.dirty = true;
        }
        await this.commit(tx, ws);
      } catch (error) {
        await this.reloadRoomFromStorage();
        console.error(JSON.stringify({ event: 'socket_gone_error', error: String(error) }));
      }
    });
  }

  /** Все ли живые голосующие и онлайн-призраки (при событии «Голос призраков») отдали голос. */
  private allDayVotesIn(except?: WebSocket): boolean {
    const room = this.room as RoomState;
    if (!room.game || !allVotesIn(room.game)) return false;
    if (!room.game.day?.ghostVote) return true;
    const online = this.onlineIds(except);
    const ghostVotes = room.game.day.ghostVotes ?? {};
    return room.game.players.filter((p) => !p.alive && online.has(p.id)).every((p) => ghostVotes[p.id] !== undefined);
  }

  // ───────────────────────────── партия ─────────────────────────────

  private playingMembers(): Member[] {
    const room = this.room as RoomState;
    return room.members.filter((m) => !(room.settings.hostMode === 'narrator' && m.id === room.hostId));
  }

  private startGame(tx: Tx): void {
    const room = this.room as RoomState;
    const players = this.playingMembers();
    let created: StepResult;
    try {
      created = createGame(
        { rules: room.settings.rules, composition: room.settings.composition },
        players.map((m) => ({ id: m.id, name: m.name })),
        newSeed(),
        { roleHistory: room.roleHistory },
      );
    } catch (error) {
      if (error instanceof EngineError) throw new ProtocolError('CANNOT_START', error.message);
      throw error;
    }
    const history = (room.roleHistory ??= {});
    for (const p of created.state.players) {
      const list = [...(history[p.id] ?? []), p.role];
      history[p.id] = list.slice(-12);
    }
    room.stage = 'game';
    room.matchSeq = (room.matchSeq ?? 0) + 1;
    room.players = players.map((m) => m.id);
    room.tableTheme = pickTableTheme(room.settings.tableTheme, room.tableTheme);
    room.game = created.state;
    room.sync = null;
    room.discussion = false;
    room.pausedAt = null;
    room.chat = [];
    room.chatSeq = 0;
    room.step += 1;
    tx.events.push(...created.events);
    this.setStageDeadline();
    tx.dirty = true;
    tx.roomTouched = true;
    tx.gameTouched = true;
  }

  /** Принять шаг, который не меняет стадию (ночной ход, голос). */
  private apply(result: StepResult, tx: Tx): void {
    (this.room as RoomState).game = result.state;
    tx.events.push(...result.events);
    tx.dirty = true;
    tx.gameTouched = true;
  }

  /** Принять разрешение: ночь, голосование или решение игрока. Шаг партии растёт, таймер стадии заводится заново. */
  private resolve(result: StepResult, tx: Tx): void {
    const room = this.room as RoomState;
    const before = room.game as GameState;
    this.apply(result, tx);
    room.pausedAt = null;
    const from = before.phase;
    const to = result.state.phase;
    if (from === 'night' && to === 'day') {
      // ночь закончилась: ждём, пока клиенты покажут её итоги
      room.sync = { kind: 'morning', ready: [], deadline: this.now() + LIMITS_SERVER.syncMs };
      if (before.pending.length > 0) tx.nightScenesRound = before.round;
    } else if (from === 'day' && to === 'night') {
      // день закончился: ждём, пока клиенты покажут приговор
      room.sync = { kind: 'evening', ready: [], deadline: this.now() + LIMITS_SERVER.syncMs };
    }
    if (from === 'night' && before.pending.length > 0 && to === 'ended') {
      tx.nightScenesRound = before.round;
    }
    room.step += 1;
    this.setStageDeadline();
    if (result.state.phase === 'ended') {
      room.stage = 'finished';
      room.sync = null;
      tx.roomTouched = true;
    }
  }

  private setStageDeadline(): void {
    const room = this.room as RoomState;
    const stage = stageOf(room);
    const curfew = Boolean(stage === 'discussion' && room.game?.day?.curfew);
    const seconds =
      stage === 'night'
        ? room.settings.timers.night
        : stage === 'discussion'
          ? curfew
            ? room.settings.timers.discussion === null
              ? 35
              : Math.max(10, Math.round(room.settings.timers.discussion / 2))
            : room.settings.timers.discussion
          : stage === 'day'
            ? room.settings.timers.day
            : stage === 'decision'
              ? room.settings.timers.decision
              : null;
    room.stageDeadline = seconds === null ? null : this.now() + seconds * 1000;
  }

  /** Пойти дальше (утром — начать день, вечером — ночь), если готовы все, кто в сети. */
  private maybeOpenGate(tx: Tx, except?: WebSocket): void {
    const room = this.room as RoomState;
    if (!room.sync) return;
    const online = this.onlineIds(except);
    if (online.size === 0) return;
    const ready = room.sync.ready;
    if ([...online].every((id) => ready.includes(id))) this.openGate(tx);
  }

  private openGate(tx: Tx): void {
    const room = this.room as RoomState;
    if (!room.sync) return;
    room.sync = null;
    room.pausedAt = null;
    // утром начинается день — сперва обсуждение, голосование открывает хост или таймер
    room.discussion = (room.game as GameState).phase === 'day';
    room.step += 1;
    this.setStageDeadline();
    tx.dirty = true;
    tx.gameTouched = true;
  }

  /** Закончить обсуждение и открыть голосование. */
  private startVoting(tx: Tx): void {
    const room = this.room as RoomState;
    room.discussion = false;
    room.step += 1;
    this.setStageDeadline();
    tx.dirty = true;
    tx.gameTouched = true;
  }

  /** Продвинуть игру без ожидания: по таймеру или по кнопке хоста. */
  private forceAdvance(tx: Tx): void {
    const room = this.room as RoomState;
    const game = room.game as GameState;
    room.pausedAt = null;
    switch (stageOf(room)) {
      case 'night':
        this.resolve(resolveNight(game), tx);
        return;
      case 'discussion':
        this.startVoting(tx);
        return;
      case 'day':
        this.resolve(resolveVote(game), tx);
        return;
      case 'decision':
        this.resolve(resolvePendingDefault(game), tx);
        return;
      case 'morning':
      case 'evening':
        this.openGate(tx);
        return;
      case 'ended':
        return;
    }
  }

  private onChat(member: Member, text: string, tx: Tx): void {
    const room = this.room as RoomState;
    const game = room.game;
    const player = game?.players.find((p) => p.id === member.id);
    const allowed =
      room.stage === 'game' && game && stageOf(room) === 'night' && player && player.alive && player.team === 'black';
    if (!allowed) throw new ProtocolError('CHAT_FORBIDDEN');

    const message = {
      id: ++room.chatSeq,
      from: member.id,
      name: member.name,
      text,
      at: this.now(),
      round: game.round,
    };
    room.chat.push(message);
    if (room.chat.length > LIMITS_SERVER.chatHistory) room.chat.splice(0, room.chat.length - LIMITS_SERVER.chatHistory);
    tx.dirty = true;
    tx.chats.push({ recipients: this.chatAudience(), message });
  }

  /** Кому сейчас виден чат мафии: живые чёрные и ведущий-наблюдатель. */
  private chatAudience(): Set<MemberId> {
    const room = this.room as RoomState;
    const game = room.game;
    if (!game) return new Set();
    const audience = new Set(game.players.filter((p) => p.alive && p.team === 'black').map((p) => p.id));
    for (const member of room.members) if (this.seesAll(member.id)) audience.add(member.id);
    return audience;
  }

  // ───────────────────────────── снимки ─────────────────────────────

  private sockets(except?: WebSocket): LiveSocket[] {
    const out: LiveSocket[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== OPEN) continue;
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att) out.push({ ws, att });
    }
    return out;
  }

  private onlineIds(except?: WebSocket): Set<MemberId> {
    const ids = new Set<MemberId>();
    for (const socket of this.sockets(except)) if (socket.att.m) ids.add(socket.att.m);
    return ids;
  }

  /**
   * Снимок комнаты. Одинаков для всех, кроме одного: в режиме «Скрытный» состав, заданный хостом
   * вручную, виден только хосту — иначе настройки раскрывали бы, какие роли в партии.
   */
  private roomSnapshot(online: Set<MemberId>, forHost: boolean): RoomSnapshot {
    const room = this.room as RoomState;
    const stealthPreset = room.settings.display === 'stealth' && room.settings.composition.preset !== null;
    // в «Скрытном» режиме во время партии играющий хост (например, после автопередачи прав) не видит ручной состав
    const isPlayingHost = room.stage === 'game' && room.players.includes(room.hostId);
    const presetHidden = stealthPreset && (!forHost || isPlayingHost);
    const playingNow = new Set(
      room.stage === 'lobby' ? this.playingMembers().map((m) => m.id) : room.players,
    );
    const members: MemberInfo[] = room.members.map((m) => ({
      id: m.id,
      name: m.name,
      online: online.has(m.id),
      isHost: m.id === room.hostId,
      playing: playingNow.has(m.id),
    }));

    let startIssues: string[] = [];
    let startWarnings: string[] = [];
    if (room.stage === 'lobby' && !presetHidden) {
      const check = generateComposition(
        playingNow.size,
        { rules: room.settings.rules, composition: room.settings.composition },
        'preview',
      );
      if (check.ok) {
        // Состав партии случаен, а это лишь пробная раскладка. Предупреждения, которые зависят
        // от случая («нет информационных ролей»), показываем только для состава, заданного вручную.
        const stable = room.settings.composition.preset !== null;
        startWarnings = check.warnings
          .filter((w) => stable || w.code === 'ROLE_SKIPPED' || w.code === 'CIVILIAN_SHARE_UNMET')
          .map((w) => w.message);
      } else {
        startIssues = check.errors.map((e) => e.message);
      }
    }
    const baseSettings = { ...room.settings, tableTheme: room.settings.tableTheme ?? 'auto' };
    return {
      rev: room.rev,
      code: room.code,
      stage: room.stage,
      hostId: room.hostId,
      members,
      settings: presetHidden
        ? { ...baseSettings, composition: { ...baseSettings.composition, preset: null } }
        : baseSettings,
      presetHidden,
      // ошибки состава и предупреждения могут называть роли скрытого пресета — скрываем их от не-хостов
      startIssues: presetHidden ? [] : startIssues,
      startWarnings: presetHidden ? [] : startWarnings,
    };
  }

  /** Общая для всех часть снимка партии. */
  private gameCommon(online: Set<MemberId>): Omit<GameSnapshot, 'view'> {
    const room = this.room as RoomState;
    const game = room.game as GameState;
    const stage = stageOf(room);
    const alive = game.players.filter((p) => p.alive);

    let progress: GameSnapshot['progress'] = null;
    if (stage === 'night') {
      progress = { done: alive.filter((p) => nightMoveDone(game, p.id)).length, total: alive.length };
    } else if (stage === 'day' && game.day) {
      const day = game.day;
      const votes = day.votes;
      const voters = alive.filter(
        (p) => day.bannedVoter !== p.id && (!day.allowedVoters || day.allowedVoters.includes(p.id)),
      );
      const onlineGhosts = day.ghostVote ? game.players.filter((p) => !p.alive && online.has(p.id)) : [];
      const ghostVotes = day.ghostVotes ?? {};
      progress = {
        done:
          voters.filter((p) => votes[p.id] !== undefined).length +
          onlineGhosts.filter((p) => ghostVotes[p.id] !== undefined).length,
        total: voters.length + onlineGhosts.length,
      };
    } else if (room.sync && (stage === 'morning' || stage === 'evening')) {
      const ready = room.sync.ready;
      progress = { done: [...online].filter((id) => ready.includes(id)).length, total: online.size };
    }
    return {
      rev: room.rev,
      step: room.step,
      matchId: room.matchSeq ?? 1,
      stage,
      deadline: room.sync && (stage === 'morning' || stage === 'evening') ? room.sync.deadline : room.stageDeadline,
      serverTime: this.now(),
      display: room.settings.display,
      tableTheme: room.tableTheme ?? 'granite',
      composition: room.settings.display === 'stealth' ? null : compositionOf(game),
      progress,
    };
  }

  private viewerOf(memberId: MemberId): MemberId | null {
    return (this.room as RoomState).players.includes(memberId) ? memberId : null;
  }

  /**
   * Ведущий-наблюдатель — участник комнаты, который не играет в этой партии. Он видит всё:
   * роли, журнал целиком, чужие ходы и голоса. Игрокам этого не достаётся никогда.
   * (Не играть может только тот, кто был хостом в режиме «ведущий» на момент старта:
   * после старта новые участники в комнату не входят.)
   */
  private seesAll(memberId: MemberId): boolean {
    const room = this.room as RoomState;
    return room.game !== null && !room.players.includes(memberId);
  }

  private viewOptions(memberId: MemberId): ViewOptions | undefined {
    return this.seesAll(memberId) ? { seeAll: true } : undefined;
  }

  private gameSnapshot(memberId: MemberId, common: Omit<GameSnapshot, 'view'>): GameSnapshot {
    const { events: _events, ...view } = viewFor(
      (this.room as RoomState).game as GameState,
      this.viewerOf(memberId),
      this.viewOptions(memberId),
    );
    return { ...common, view };
  }

  /** Личные сцены участника — роль раскрывается только в режиме «Кино», только игрокам. */
  private scenesFor(memberId: MemberId, events: readonly GameEvent[]): ReturnType<typeof personalScenes> {
    const room = this.room as RoomState;
    if (!room.game || !room.players.includes(memberId)) return [];
    const filtered =
      stageOf(room) === 'decision' && room.game.phase === 'night'
        ? events.filter((e) => !(e.phase === 'night' && e.round === room.game!.round))
        : events;
    return personalScenes(room.game, filtered, memberId, room.settings.display);
  }

  // ───────────────────────────── запись и рассылка ─────────────────────────────

  /**
   * Завершить обработку: увеличить номер рассылки, переставить будильник, записать состояние
   * и разослать изменения. Каждому участнику уходит не больше одного `room` и одного `game`.
   */
  private async commit(tx: Tx, except?: WebSocket): Promise<unknown> {
    const room = this.room;
    if (!room) return null;
    if (room.members.length === 0) {
      const pendingByes = tx.byes;
      tx.byes = [];
      const skip = new Set(pendingByes.map((b) => b.ws));
      await this.destroy('ROOM_CLOSED', tx, skip, () => {
        for (const b of pendingByes) this.bye(b.ws, b.code, b.closeCode);
      });
      return null;
    }
    const broadcast = tx.roomTouched || tx.gameTouched;
    if (broadcast) {
      room.rev += 1;
      tx.dirty = true;
    }
    if (tx.dirty) await this.ctx.storage.put('room', room);
    let alarmError: unknown = null;
    try {
      await this.scheduleAlarm(tx);
    } catch (error) {
      this.scheduledAlarmMs = null;
      this.scheduledAlarmAt = null;
      room.alarmAt = null;
      alarmError = error;
      console.error(JSON.stringify({ event: 'alarm_schedule_error', code: room.code, error: String(error) }));
    }

    if (tx.byes.length > 0) {
      for (const b of tx.byes) this.bye(b.ws, b.code, b.closeCode);
    }

    const sockets = this.sockets(except);
    const online = new Set<MemberId>();
    for (const socket of sockets) if (socket.att.m) online.add(socket.att.m);
    const game = room.stage !== 'lobby' ? room.game : null;
    const common = game ? this.gameCommon(online) : null;

    if (tx.welcome) {
      const { ws, member, token } = tx.welcome;
      const viewer = this.viewerOf(member.id);
      this.send(ws, {
        t: 'welcome',
        v: PROTOCOL_VERSION,
        memberId: member.id,
        token,
        room: this.roomSnapshot(online, member.id === room.hostId),
        game: game && common ? this.gameSnapshot(member.id, common) : null,
        history: game ? projectEvents(game, game.log, viewer, this.viewOptions(member.id)) : [],
        scenes: game ? this.scenesFor(member.id, game.log) : [],
        chat: this.chatAudience().has(member.id) ? room.chat : [],
      });
    }

    if (tx.roomTouched) {
      const forHost = JSON.stringify({ t: 'room', room: this.roomSnapshot(online, true) } satisfies ServerMessage);
      const forOthers = JSON.stringify({ t: 'room', room: this.roomSnapshot(online, false) } satisfies ServerMessage);
      for (const socket of sockets) {
        if (!socket.att.m || socket.ws === tx.welcome?.ws) continue;
        this.sendRaw(socket.ws, socket.att.m === room.hostId ? forHost : forOthers);
      }
    }

    if (tx.gameTouched && game && common) {
      const sceneEvents =
        tx.nightScenesRound !== null
          ? game.log.filter((e) => e.phase === 'night' && e.round === tx.nightScenesRound)
          : tx.events;
      const cache = new Map<MemberId, string>();
      for (const socket of sockets) {
        const memberId = socket.att.m;
        // только что вошедший уже получил всё в `welcome`
        if (!memberId || socket.ws === tx.welcome?.ws) continue;
        let text = cache.get(memberId);
        if (text === undefined) {
          text = JSON.stringify({
            t: 'game',
            game: this.gameSnapshot(memberId, common),
            events: projectEvents(game, tx.events, this.viewerOf(memberId), this.viewOptions(memberId)),
            scenes: this.scenesFor(memberId, sceneEvents),
          } satisfies ServerMessage);
          cache.set(memberId, text);
        }
        this.sendRaw(socket.ws, text);
      }
    }

    if (tx.chats.length > 0) {
      for (const item of tx.chats) {
        const raw = JSON.stringify({ t: 'chat', message: item.message } satisfies ServerMessage);
        for (const socket of sockets) {
          if (socket.att.m && item.recipients.has(socket.att.m)) this.sendRaw(socket.ws, raw);
        }
      }
    }

    tx.dirty = false;
    tx.roomTouched = false;
    tx.gameTouched = false;
    tx.events = [];
    tx.welcome = null;
    tx.byes = [];
    tx.chats = [];
    tx.nightScenesRound = null;
    return alarmError;
  }

  /** Один будильник на все таймеры: заводится на ближайший срок. */
  private async scheduleAlarm(tx: Pick<Tx, 'dirty' | 'byes'>): Promise<void> {
    const room = this.room as RoomState;
    const now = this.now();
    const byeSet = tx.byes.length > 0 ? new Set(tx.byes.map((b) => b.ws)) : null;
    const online = new Set<MemberId>();
    for (const socket of this.sockets()) {
      if (socket.att.m && (!byeSet || !byeSet.has(socket.ws))) online.add(socket.att.m);
    }
    const times = [room.idleCheckAt];
    if (room.stage === 'game' && online.size > 0) {
      if (room.sync) times.push(room.sync.deadline);
      else if (room.stageDeadline !== null) times.push(room.stageDeadline);
    }
    if (room.hostOfflineSince !== null && room.members.some((m) => m.id !== room.hostId && online.has(m.id))) {
      times.push(room.hostOfflineSince + LIMITS_SERVER.hostGraceMs);
    }
    const minTime = Math.min(...times);
    const next = Math.max(now + 250, minTime);
    const nextReal = next - this.skewMs;
    const scheduledAt = this.scheduledAlarmAt ?? (this.scheduledAlarmMs !== null ? this.scheduledAlarmMs + this.skewMs : null);
    if (
      this.scheduledAlarmMs !== null &&
      scheduledAt !== null &&
      ((scheduledAt >= now - 1000 && scheduledAt <= next && minTime <= scheduledAt) || nextReal === this.scheduledAlarmMs)
    ) {
      return;
    }
    await this.ctx.storage.setAlarm(nextReal);
    this.scheduledAlarmMs = nextReal;
    this.scheduledAlarmAt = next;
    room.alarmAt = next;
  }

  private async destroy(
    reason: ErrorCode,
    tx: Tx,
    skipByes?: ReadonlySet<WebSocket>,
    afterWipe?: () => void,
  ): Promise<void> {
    this.room = null;
    this.verifiedPasswordDigest = null;
    this.verifyingPassword.clear();
    this.rate.clear();
    tx.dirty = false;
    tx.roomTouched = false;
    tx.gameTouched = false;
    tx.events = [];
    tx.welcome = null;
    tx.byes = [];
    tx.chats = [];
    tx.nightScenesRound = null;
    await this.ctx.storage.deleteAll();
    try {
      await this.ctx.storage.deleteAlarm();
    } catch (error) {
      console.error(JSON.stringify({ event: 'alarm_delete_error', error: String(error) }));
    } finally {
      this.scheduledAlarmMs = null;
      this.scheduledAlarmAt = null;
    }
    afterWipe?.();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState === OPEN && (!skipByes || !skipByes.has(ws))) {
        this.bye(ws, reason, CLOSE_CODES.ROOM_CLOSED);
      }
    }
  }

  private async reloadRoomFromStorage(): Promise<void> {
    this.room = (await this.ctx.storage.get<RoomState>('room')) ?? null;
    if (this.room) {
      this.room.alarmAt = this.scheduledAlarmAt;
    } else {
      this.verifiedPasswordDigest = null;
      this.verifyingPassword.clear();
    }
  }

  private async fail(ws: WebSocket, error: unknown, re: number | null, tx: Tx): Promise<void> {
    // незавершённые изменения в памяти отбрасываем: правда — в хранилище
    const unexpected = !(error instanceof ProtocolError) && !(error instanceof EngineError);
    if (unexpected || tx.dirty) {
      await this.reloadRoomFromStorage();
    }
    tx.dirty = false;
    tx.roomTouched = false;
    tx.gameTouched = false;
    tx.events = [];
    tx.welcome = null;
    tx.byes = [];
    tx.chats = [];
    tx.nightScenesRound = null;
    this.sendError(ws, error, re);
  }

  private sendError(ws: WebSocket, error: unknown, re: number | null): void {
    if (error instanceof ProtocolError) {
      this.send(ws, { t: 'error', code: error.code, message: error.message, re });
      if (error.fatal) this.close(ws, error.code === 'ROOM_BUSY' ? 1013 : CLOSE_CODES.REJECTED, error.code);
    } else if (error instanceof EngineError) {
      this.send(ws, { t: 'error', code: engineErrorCode(error.code), message: error.message, re });
    } else {
      console.error('Комната: непредвиденная ошибка', error);
      this.send(ws, { t: 'error', code: 'INTERNAL', message: ERROR_MESSAGES.INTERNAL, re });
    }
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    this.sendRaw(ws, JSON.stringify(message));
  }

  private sendRaw(ws: WebSocket, text: string): void {
    try {
      ws.send(text);
    } catch {
      // соединение закрылось, пока мы готовили сообщение
    }
  }

  private bye(ws: WebSocket, code: ErrorCode, closeCode: number): void {
    try {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att && att.m !== null) ws.serializeAttachment({ ...att, m: null } satisfies SocketAttachment);
    } catch {
      // уже закрыто
    }
    this.send(ws, { t: 'bye', code, message: ERROR_MESSAGES[code] });
    this.close(ws, closeCode, code);
  }

  private close(ws: WebSocket, closeCode: number, reason: string): void {
    try {
      ws.close(closeCode, reason);
    } catch {
      // уже закрыто
    }
  }
}

export function errorResponse(code: ErrorCode, status: number, headers: Record<string, string> = {}): Response {
  return Response.json(
    { error: { code, message: ERROR_MESSAGES[code] } },
    { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } },
  );
}
