/**
 * Состояние комнаты, которое хранит Durable Object, и константы сервера.
 * Всё состояние — один JSON-объект под ключом `room`.
 */
import type { GameState, RoleId } from '@mafia/engine';
import type { ChatMessage, MemberId, RoomSettings, RoomStage, TableThemeId } from '@mafia/protocol';
import type { PasswordHash } from './crypto';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

export const LIMITS_SERVER = {
  /** Комната удаляется после такого простоя. */
  idleMs: 6 * HOUR,
  /** Хост, отключившийся дольше этого времени, теряет права. */
  hostGraceMs: 2 * MINUTE,
  /**
   * Сколько ждать «готов» от клиентов утром и вечером. 25 с — чтобы уложились сцены
   * (утро: пробуждение, личная часть до 7 с, общая до 8 с); готовые раньше не ждут.
   */
  syncMs: 25 * SECOND,
  /** Неверных паролей с одного адреса за окно — до блокировки. */
  attemptsPerIp: 15,
  /** Неверных паролей на всю комнату за окно — до блокировки новых входов. */
  attemptsPerRoom: 30,
  attemptsWindowMs: 10 * MINUTE,
  attemptsLockMs: 10 * MINUTE,
  /** Одновременных соединений с комнатой (включая ещё не вошедших). */
  maxSockets: 60,
  /** Лимит ещё не вошедших сокетов с одного адреса. */
  maxUnauthSocketsPerIp: 20,
  /** Максимум одновременных проверок пароля (PBKDF2) на комнату и с одного адреса. */
  authInFlightPerRoom: 12,
  authInFlightPerIp: 8,
  /** Сколько ждать `hello` от нового сокета, прежде чем считать его «висячим». */
  helloTimeoutMs: 15 * SECOND,
  /** Создание комнат (Gate): с одного адреса и всего. */
  roomsPerIpPer10Min: 6,
  roomsPerIpPerDay: 30,
  roomsPerHour: 120,
  roomsPerDay: 600,
  /** Сообщений чата мафии, хранимых за партию. */
  chatHistory: 200,
  /** Не больше стольких сообщений от одного участника за окно. */
  rateCount: 40,
  rateWindowMs: 10 * SECOND,
} as const;

export interface Member {
  id: MemberId;
  name: string;
  /** SHA-256 от токена переподключения. Сам токен есть только у клиента. */
  tokenHash: string;
  joinedAt: number;
}

export interface Attempts {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

/** Версия формата состояния комнаты. Комнаты другого формата считаются несуществующими. */
export const ROOM_STATE_VERSION = 4;

export interface RoomState {
  v: typeof ROOM_STATE_VERSION;
  code: string;
  createdAt: number;
  /** Последняя активность: по ней считается простой. */
  lastActivityAt: number;
  password: PasswordHash;
  hostId: MemberId;
  /** С какого момента хост не в сети; null — в сети. */
  hostOfflineSince: number | null;
  /** Участники в порядке входа (он же порядок мест за столом). */
  members: Member[];
  nextMemberSeq: number;
  settings: RoomSettings;
  stage: RoomStage;
  game: GameState | null;
  /** Участники текущей партии (id совпадают с id игроков движка). */
  players: MemberId[];
  /** Единая локация стола текущей или последней партии. */
  tableTheme?: TableThemeId;
  /** Последние роли участников в этой комнате (для снижения повторов между партиями). */
  roleHistory?: Record<MemberId, RoleId[]>;
  /** Номер рассылки: растёт с каждой рассылкой `room` или `game`. */
  rev: number;
  /** Номер шага партии: растёт при каждом разрешении (ночь, голосование, решение, начало дня). */
  step: number;
  /** Порядковый номер партии в комнате. */
  matchSeq?: number;
  /**
   * Синхронизация перед следующей фазой: утром (итоги ночи) и вечером (приговор).
   * Кто уже готов и когда игра пойдёт дальше сама. null — синхронизации нет.
   */
  sync: { kind: 'morning' | 'evening'; ready: MemberId[]; deadline: number } | null;
  /** Идёт дневное обсуждение: голоса ещё не принимаются (стадия `discussion`). */
  discussion: boolean;
  /** Когда текущая стадия закончится по таймеру; null — таймера нет. */
  stageDeadline: number | null;
  /** С какого момента партия на паузе из-за 0 игроков онлайн; null — не на паузе. */
  pausedAt?: number | null;
  chat: ChatMessage[];
  chatSeq: number;
  /** Счётчики неверных паролей: `ip:<адрес>` и `room`. */
  attempts: Record<string, Attempts>;
  /** Когда проверить простой комнаты. */
  idleCheckAt: number;
  /** На какое время сейчас заведён будильник (чтобы не переставлять его зря). */
  alarmAt: number | null;
}

/** Что сервер помнит о соединении (переживает спячку объекта). */
export interface SocketAttachment {
  /** Участник, под которым вошло соединение; null — ещё не вошло. */
  m: MemberId | null;
  ip: string;
  /** Когда соединение было открыто (для вытеснения зависших неавторизованных сокетов). */
  openedAt?: number;
}
