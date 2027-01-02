/**
 * Хранилище комнаты: последнее, что прислал сервер, и намерения игрока.
 *
 * Клиент ничего не вычисляет и не хранит сверх присланного: снимок комнаты, снимок партии,
 * журнал (история из `welcome` плюс события из каждого `game`), личные сцены и чат мафии.
 * Визуальные реакции на события идут через Presenter.
 */
import type { AbilityId, Decision, NightAction, PlayerId, RoleId, Team, ViewEvent } from '@mafia/engine';
import type {
  ChatMessage,
  ClientMessage,
  ErrorCode,
  GameSnapshot,
  RoomSnapshot,
  Scene,
  ServerMessage,
  SettingsPatch,
} from '@mafia/protocol';
import { type Auth, type CloseInfo, type ConnectionStatus, type Reply, RoomConnection, type SocketFactory } from '../net/connection';
import { clearInvitePassword, forgetSession, readyStep, rememberReady, rememberRoomPassword, rememberSeen, storeSession, wasSeen } from '../net/session';
import { type Presentation, Presenter } from '../presenter/presenter';
import { vibrate } from '../settings/haptics';

/** Личная заметка игрока (блокнот у тех, у кого нет чата мафии). Хранится только на устройстве. */
export interface Note {
  id: number;
  text: string;
  at: number;
}

/** Визуальная личная метка подозреваемого/союзника по игроку. Хранится только на устройстве. */
export interface SuspectTag {
  team: Team;
  role: RoleId | null;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'success';
}

export interface RoomViewState {
  code: string;
  status: ConnectionStatus;
  close: CloseInfo | null;
  memberId: string | null;
  room: RoomSnapshot | null;
  game: GameSnapshot | null;
  events: ViewEvent[];
  scenes: Scene[];
  chat: ChatMessage[];
  /** Сдвиг часов: серверное время минус местное (мс). */
  clockOffset: number;
  toast: Toast | null;
  presentation: Presentation | null;
  /** Сколько сообщений чата не прочитано (на экран не выводится: значок выдал бы мафию). */
  unreadChat: number;
  notes: Note[];
  /** Личные визуальные метки по игрокам (сторона и возможная роль). */
  tags: Record<PlayerId, SuspectTag>;
  /** Выбранная способность ночи, если их несколько (зелья Ведьмы). Выбирается в «Блокноте». */
  nightChoice: AbilityId | null;
}

/** Коды, при которых сессию нужно забыть: войти с ней снова не получится. */
const SESSION_DEAD: ReadonlySet<ErrorCode | 'NETWORK'> = new Set(['BAD_TOKEN', 'KICKED', 'LEFT', 'ROOM_CLOSED', 'ROOM_NOT_FOUND']);

let toastSeq = 1;

export class RoomStore {
  private state: RoomViewState;
  private listeners = new Set<() => void>();
  private connection: RoomConnection | null = null;
  readonly presenter: Presenter;
  private chatOpen = false;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  /** Имя и пароль для сохранения сессии при первом входе. */
  private joinName: string | null = null;
  private joinPassword: string | null = null;
  private authToken: string | null = null;
  private matchId: number | null = null;
  private inFlightReadyStep: number | null = null;
  private retryReadyStep: number | null = null;
  private lastReadyStep: number | null = null;
  private readyRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private readyRetryCount = 0;

  constructor(
    code: string,
    private readonly factory?: SocketFactory,
  ) {
    this.state = {
      code,
      status: 'connecting',
      close: null,
      memberId: null,
      room: null,
      game: null,
      events: [],
      scenes: [],
      chat: [],
      clockOffset: 0,
      toast: null,
      presentation: null,
      unreadChat: 0,
      notes: loadNotes(code).items,
      tags: loadTags(code).items,
      nightChoice: null,
    };
    this.presenter = new Presenter((done) => this.onPresentationDone(done));
    this.presenter.subscribe(() => this.set({ presentation: this.presenter.current }));
  }

  // ───────────────────────────── подписка (useSyncExternalStore) ─────────────────────────────

  getState = (): RoomViewState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<RoomViewState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  // ───────────────────────────── соединение ─────────────────────────────

  private clearReadyRetry(): void {
    if (this.readyRetryTimer) {
      clearTimeout(this.readyRetryTimer);
      this.readyRetryTimer = null;
    }
    this.readyRetryCount = 0;
  }

  connect(auth: Auth): void {
    this.connection?.stop();
    this.clearReadyRetry();
    this.joinName = 'name' in auth ? auth.name : null;
    this.joinPassword = 'password' in auth ? auth.password : null;
    this.authToken = 'token' in auth ? auth.token : null;
    if (this.state.status === 'closed') {
      this.presenter.reset();
      this.matchId = null;
      this.inFlightReadyStep = null;
      this.retryReadyStep = null;
      this.lastReadyStep = null;
      this.set({ status: 'connecting', close: null, room: null, game: null, events: [], scenes: [], chat: [] });
    } else {
      this.set({ status: 'connecting', close: null });
    }
    this.connection = new RoomConnection(
      this.state.code,
      auth,
      {
        onMessage: (message) => this.onMessage(message),
        onStatus: (status, close) => this.onStatus(status, close),
      },
      this.factory,
    );
    this.connection.start();
  }

  disconnect(): void {
    this.connection?.stop();
    this.connection = null;
    this.clearReadyRetry();
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  retry(): void {
    this.connection?.reconnectNow();
  }

  /** Комнаты больше нет (выяснилось по HTTP, пока сокет не открывался): прекратить попытки. */
  markGone(): void {
    this.disconnect();
    forgetSession(this.state.code);
    this.set({ status: 'closed', close: { code: 'ROOM_NOT_FOUND', message: 'Комната не найдена или уже закрыта', wsCode: 0 } });
  }

  private onStatus(status: ConnectionStatus, close: CloseInfo | null): void {
    if (status === 'closed' && close && SESSION_DEAD.has(close.code)) {
      forgetSession(this.state.code, { keepInvitePassword: close.code === 'BAD_TOKEN' });
    }
    this.set({ status, close });
  }

  private onMessage(message: ServerMessage): void {
    switch (message.t) {
      case 'welcome': {
        const me = message.room.members.find((m) => m.id === message.memberId);
        const token = message.token ?? this.authToken;
        if (token) {
          this.authToken = token;
          storeSession({
            code: this.state.code,
            memberId: message.memberId,
            name: me?.name ?? this.joinName ?? '',
            token,
          });
        }
        if (this.joinPassword !== null) {
          rememberRoomPassword(this.state.code, this.joinPassword);
          this.joinPassword = null;
        }
        clearInvitePassword(this.state.code);
        const game = message.room.stage === 'lobby' ? null : message.game;
        const incomingMatch = game?.matchId ?? null;
        const sameMatch = game !== null && this.matchId !== null && incomingMatch === this.matchId;
        if (!sameMatch) {
          this.presenter.reset();
          this.inFlightReadyStep = null;
          this.retryReadyStep = null;
          this.lastReadyStep = null;
          this.clearReadyRetry();
        }
        let nextNotes = this.state.notes;
        let nextTags = this.state.tags;
        if (!game) {
          this.matchId = null;
          nextNotes = [];
          nextTags = {};
          saveNotes(this.state.code, null, []);
          saveTags(this.state.code, null, {});
        } else if (sameMatch) {
          this.matchId = incomingMatch;
        } else {
          this.matchId = incomingMatch;
          const savedNotes = loadNotes(this.state.code);
          const savedTags = loadTags(this.state.code);
          const mismatch = (stored: number | null) =>
            incomingMatch !== null &&
            ((stored !== null && stored !== incomingMatch) || (stored === null && incomingMatch > 1));
          nextNotes = mismatch(savedNotes.matchId) ? [] : savedNotes.items;
          nextTags = mismatch(savedTags.matchId) ? {} : savedTags.items;
          if (mismatch(savedNotes.matchId)) saveNotes(this.state.code, incomingMatch, []);
          if (mismatch(savedTags.matchId)) saveTags(this.state.code, incomingMatch, {});
        }
        const keepNightChoice =
          sameMatch &&
          game.stage === 'night' &&
          this.state.game?.stage === 'night' &&
          game.view.round === this.state.game.view.round;
        this.set({
          memberId: message.memberId,
          room: message.room,
          game,
          events: game ? sortEvents(message.history) : [],
          scenes: game ? message.scenes : [],
          chat: game ? message.chat : [],
          clockOffset: game ? game.serverTime - Date.now() : this.state.clockOffset,
          unreadChat: 0,
          notes: nextNotes,
          tags: nextTags,
          nightChoice: keepNightChoice ? this.state.nightChoice : null,
        });
        if (game) {
          this.clearReadyRetry();
          if (this.retryReadyStep !== null && this.retryReadyStep !== game.step) {
            this.retryReadyStep = null;
          }
          this.feedPresenter(game, [], !sameMatch);
          if (this.isNarrator()) {
            this.autoReadyNarrator(game);
          } else if (
            (game.stage === 'morning' || game.stage === 'evening') &&
            (readyStep(this.state.code) === game.step || this.retryReadyStep === game.step)
          ) {
            void this.ready(game.step);
          }
        }
        return;
      }
      case 'room': {
        if (message.room.stage === 'lobby' && this.state.room?.stage !== 'lobby') {
          // партия закончилась или прервана: всё, что относилось к ней, забываем
          this.matchId = null;
          this.inFlightReadyStep = null;
          this.retryReadyStep = null;
          this.lastReadyStep = null;
          this.clearReadyRetry();
          this.presenter.reset();
          this.set({ room: message.room, game: null, events: [], scenes: [], chat: [], unreadChat: 0, nightChoice: null });
          this.clearNotes();
          return;
        }
        this.set({ room: message.room });
        return;
      }
      case 'game': {
        if (this.state.room?.stage === 'lobby' && !message.events.some((e) => e.type === 'gameStarted')) {
          // запоздавший снимок прежней партии
          if (!this.state.game) return;
        }
        const startedNew = message.events.some((e) => e.type === 'gameStarted');
        this.matchId = message.game.matchId ?? this.matchId;
        const base = startedNew ? [] : this.state.events;
        if (startedNew) {
          this.presenter.reset();
          this.inFlightReadyStep = null;
          this.retryReadyStep = null;
          this.lastReadyStep = null;
          this.clearReadyRetry();
          this.clearNotes();
        } else if (this.retryReadyStep !== null && message.game.step !== this.retryReadyStep) {
          this.retryReadyStep = null;
          this.clearReadyRetry();
        }
        const known = new Set(base.map((e) => e.id));
        const fresh = message.events.filter((e) => !known.has(e.id));
        const scenes = startedNew ? message.scenes : mergeScenes(this.state.scenes, message.scenes);
        const nightChanged = message.game.stage !== 'night' || message.game.view.round !== this.state.game?.view.round;
        this.set({
          game: message.game,
          events: fresh.length > 0 ? sortEvents([...base, ...fresh]) : base,
          scenes,
          chat: startedNew ? [] : this.state.chat,
          unreadChat: startedNew ? 0 : this.state.unreadChat,
          nightChoice: startedNew || nightChanged ? null : this.state.nightChoice,
          clockOffset: message.game.serverTime - Date.now(),
        });
        this.feedPresenter(message.game, fresh, false);
        this.autoReadyNarrator(message.game);
        return;
      }
      case 'chat': {
        if (this.state.chat.some((m) => m.id === message.message.id)) return;
        // о новом сообщении команды — только вибрацией: значок на кнопке увидел бы сосед
        if (!this.chatOpen && message.message.from !== this.state.memberId) vibrate('notify');
        this.set({
          chat: [...this.state.chat, message.message],
          unreadChat: this.chatOpen || message.message.from === this.state.memberId ? 0 : this.state.unreadChat + 1,
        });
        return;
      }
      case 'error':
        if (message.re === null && this.state.status === 'online') this.toast(message.message, 'error');
        return;
      default:
        return;
    }
  }

  private isNarrator(): boolean {
    const game = this.state.game;
    return Boolean(game && !game.view.you && game.view.backstage);
  }

  private feedPresenter(game: GameSnapshot, fresh: ViewEvent[], initial: boolean): void {
    const code = this.state.code;
    this.presenter.update({
      game,
      events: this.state.events,
      scenes: this.state.scenes,
      fresh,
      initial,
      readyStep: readyStep(code),
      narrator: this.isNarrator(),
      roleSeen: wasSeen(this.roleKey()),
    });
  }

  /** Ведущему отчёты не показываются: «готов» от него уходит сразу. */
  private autoReadyNarrator(game: GameSnapshot): void {
    if (!this.isNarrator()) return;
    if (
      (game.stage === 'morning' || game.stage === 'evening') &&
      this.inFlightReadyStep !== game.step &&
      this.lastReadyStep !== game.step &&
      !this.readyRetryTimer &&
      readyStep(this.state.code) !== game.step
    ) {
      void this.ready(game.step);
    }
  }

  /** Ключ «роль этой партии показана»: комната, партия, участник и порядок мест (без самой роли). */
  private roleKey(): string {
    const view = this.state.game?.view;
    return [
      this.state.code,
      this.state.game?.matchId ?? 0,
      this.state.memberId,
      (view?.players ?? []).map((p) => p.id).join(','),
    ].join('.');
  }

  private onPresentationDone(done: Presentation): void {
    if (done.kind === 'roleReveal') rememberSeen(this.roleKey());
    if ((done.kind === 'nightReport' || done.kind === 'verdict') && done.step !== null) {
      const game = this.state.game;
      if (game && game.step === done.step && (game.stage === 'morning' || game.stage === 'evening')) {
        void this.ready(done.step);
      }
    }
  }

  // ───────────────────────────── намерения игрока ─────────────────────────────

  private async send(message: ClientMessage, options: { quiet?: boolean } = {}): Promise<Reply> {
    if (!this.connection) return { ok: false, code: 'NETWORK', message: 'Нет связи с сервером' };
    const reply = await this.connection.request(message);
    if (!reply.ok && !options.quiet && reply.code !== 'STALE') this.toast(reply.message, 'error');
    return reply;
  }

  settings(patch: SettingsPatch): Promise<Reply> {
    return this.send({ t: 'settings', patch });
  }
  start(): Promise<Reply> {
    return this.send({ t: 'start' });
  }
  kick(memberId: string): Promise<Reply> {
    return this.send({ t: 'kick', memberId });
  }
  transferHost(memberId: string): Promise<Reply> {
    return this.send({ t: 'transferHost', memberId });
  }
  async leave(): Promise<Reply> {
    if (this.state.status !== 'online') {
      forgetSession(this.state.code);
      this.disconnect();
      return { ok: true };
    }
    const reply = await this.send({ t: 'leave' }, { quiet: true });
    if (reply.ok || this.state.close?.code === 'LEFT') {
      forgetSession(this.state.code);
      return { ok: true };
    }
    if (reply.code === 'NETWORK') {
      forgetSession(this.state.code);
      this.disconnect();
      return { ok: true };
    }
    this.toast(reply.message, 'error');
    return reply;
  }
  toLobby(): Promise<Reply> {
    return this.send({ t: 'toLobby' });
  }
  night(action: NightAction): Promise<Reply> {
    return this.send({ t: 'night', action });
  }
  vote(target: PlayerId | null): Promise<Reply> {
    return this.send({ t: 'vote', target });
  }
  decision(decision: Decision): Promise<Reply> {
    return this.send({ t: 'decision', decision });
  }
  async ready(step: number): Promise<Reply> {
    this.inFlightReadyStep = step;
    let reply: Reply;
    try {
      reply = await this.send({ t: 'ready', step }, { quiet: true });
    } finally {
      if (this.inFlightReadyStep === step) this.inFlightReadyStep = null;
    }
    if (reply.ok) {
      if (this.retryReadyStep === step) this.retryReadyStep = null;
      this.clearReadyRetry();
      this.lastReadyStep = step;
      rememberReady(this.state.code, step);
    } else if (this.state.game?.step === step) {
      this.retryReadyStep = step;
      if (this.state.status === 'online' && this.readyRetryCount < 4 && !this.readyRetryTimer) {
        this.readyRetryCount += 1;
        this.readyRetryTimer = setTimeout(() => {
          this.readyRetryTimer = null;
          if (
            this.state.status === 'online' &&
            this.state.game?.step === step &&
            this.inFlightReadyStep !== step &&
            this.lastReadyStep !== step
          ) {
            void this.ready(step);
          }
        }, 2500);
      }
    }
    return reply;
  }
  advance(): Promise<Reply> {
    const step = this.state.game?.step ?? -1;
    return this.send({ t: 'advance', step });
  }
  chat(text: string): Promise<Reply> {
    return this.send({ t: 'chat', text });
  }

  setNightChoice(choice: AbilityId | null): void {
    this.set({ nightChoice: choice });
  }

  addNote(text: string): void {
    const notes = [...this.state.notes, { id: Date.now(), text, at: Date.now() }].slice(-100);
    saveNotes(this.state.code, this.matchId, notes);
    this.set({ notes });
  }

  setTag(playerId: PlayerId, tag: SuspectTag | null): void {
    const next = { ...this.state.tags };
    if (tag) next[playerId] = tag;
    else delete next[playerId];
    saveTags(this.state.code, this.matchId, next);
    this.set({ tags: next });
  }

  private clearNotes(): void {
    saveNotes(this.state.code, this.matchId, []);
    saveTags(this.state.code, this.matchId, {});
    if (this.state.notes.length > 0 || Object.keys(this.state.tags).length > 0) {
      this.set({ notes: [], tags: {} });
    }
  }

  setChatOpen(open: boolean): void {
    this.chatOpen = open;
    if (open && this.state.unreadChat > 0) this.set({ unreadChat: 0 });
  }

  toast(text: string, tone: Toast['tone'] = 'info'): void {
    const toast = { id: toastSeq++, text, tone };
    this.set({ toast });
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      if (this.state.toast?.id === toast.id) this.set({ toast: null });
    }, 3500);
  }

  // ───────────────────────────── отладка и тесты ─────────────────────────────

  /** Подставить состояние напрямую (компонентные тесты и демонстрационные экраны). */
  inject(patch: Partial<RoomViewState>): void {
    this.set(patch);
  }
}

function notesKey(code: string): string {
  return `mafia.notes.${code}`;
}

function loadNotes(code: string): { matchId: number | null; items: Note[] } {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(notesKey(code)) ?? 'null');
    if (Array.isArray(parsed)) {
      return { matchId: null, items: (parsed as Note[]).filter((n) => n && typeof n.text === 'string') };
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as { matchId?: unknown; items?: unknown };
      const items = Array.isArray(obj.items) ? (obj.items as Note[]).filter((n) => n && typeof n.text === 'string') : [];
      const matchId = typeof obj.matchId === 'number' ? obj.matchId : null;
      return { matchId, items };
    }
    return { matchId: null, items: [] };
  } catch {
    return { matchId: null, items: [] };
  }
}

function saveNotes(code: string, matchId: number | null, notes: Note[]): void {
  try {
    if (notes.length === 0) localStorage.removeItem(notesKey(code));
    else localStorage.setItem(notesKey(code), JSON.stringify({ matchId, items: notes }));
  } catch {
    // без сохранения
  }
}

function tagsKey(code: string): string {
  return `mafia.tags.${code}`;
}

function parseTagMap(raw: unknown): Record<PlayerId, SuspectTag> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<PlayerId, SuspectTag> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const team = (value as { team?: unknown }).team;
      const role = (value as { role?: unknown }).role;
      if (team === 'red' || team === 'black' || team === 'neutral') {
        out[id] = { team, role: typeof role === 'string' ? (role as RoleId) : null };
      }
    }
  }
  return out;
}

function loadTags(code: string): { matchId: number | null; items: Record<PlayerId, SuspectTag> } {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(tagsKey(code)) ?? 'null');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { matchId: null, items: {} };
    if ('items' in parsed && 'matchId' in parsed) {
      const obj = parsed as { matchId?: unknown; items?: unknown };
      return { matchId: typeof obj.matchId === 'number' ? obj.matchId : null, items: parseTagMap(obj.items) };
    }
    return { matchId: null, items: parseTagMap(parsed) };
  } catch {
    return { matchId: null, items: {} };
  }
}

function saveTags(code: string, matchId: number | null, tags: Record<PlayerId, SuspectTag>): void {
  try {
    if (Object.keys(tags).length === 0) localStorage.removeItem(tagsKey(code));
    else localStorage.setItem(tagsKey(code), JSON.stringify({ matchId, items: tags }));
  } catch {
    // без сохранения
  }
}

function sortEvents(events: ViewEvent[]): ViewEvent[] {
  return [...events].sort((a, b) => a.id - b.id);
}

function mergeScenes(prev: Scene[], next: Scene[]): Scene[] {
  if (next.length === 0) return prev;
  const known = new Set(prev.map((s) => s.id));
  return [...prev, ...next.filter((s) => !known.has(s.id))];
}
