/**
 * Сессии в комнатах: токен переподключения и имя.
 *
 * Токен этой вкладки лежит в sessionStorage (обновление страницы — переподключение под тем же
 * игроком), а копия — в localStorage, чтобы вернуться в игру после закрытия браузера.
 * Вкладка без своей сессии берёт сохранённую из localStorage. Если та же сессия открыта где-то
 * ещё, сервер закроет старое соединение (REPLACED) — экран предложит «Играть здесь».
 *
 * Хранится только то, что сервер выдал этому клиенту: код комнаты, id, имя и токен.
 */
export interface Session {
  code: string;
  memberId: string;
  name: string;
  token: string;
  savedAt?: number;
}

const TAB_KEY = 'mafia.session';
const SAVED_KEY = 'mafia.sessions';

let memTabSession: Session | null = null;
const memSavedSessions = new Map<string, Session>();
let memLastRoom: string | null = null;
const memRoomPasswords = new Map<string, string>();
const memInvitePasswords = new Map<string, string>();

function storageOf(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage;
  } catch {
    return null;
  }
}

type ReadResult = { ok: true; value: string | null } | { ok: false };

function safeGet(kind: 'local' | 'session', key: string): ReadResult {
  const storage = storageOf(kind);
  if (!storage) return { ok: false };
  try {
    return { ok: true, value: storage.getItem(key) };
  } catch {
    return { ok: false };
  }
}

let sessionWriteFailed = false;
let localWriteFailed = false;

function setWriteFailed(kind: 'local' | 'session', failed: boolean): void {
  if (kind === 'local') localWriteFailed = failed;
  else sessionWriteFailed = failed;
}

function safeSet(kind: 'local' | 'session', key: string, value: string | null): boolean {
  const storage = storageOf(kind);
  if (!storage) {
    setWriteFailed(kind, true);
    return false;
  }
  try {
    if (value === null) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, value);
      setWriteFailed(kind, false);
    }
    return true;
  } catch {
    // приватный режим или переполнение: живём без сохранения
    setWriteFailed(kind, true);
    return false;
  }
}

function isSession(value: unknown): value is Session {
  const s = value as Session;
  return (
    typeof s === 'object' &&
    s !== null &&
    typeof s.code === 'string' &&
    typeof s.memberId === 'string' &&
    typeof s.name === 'string' &&
    typeof s.token === 'string'
  );
}

function savedMap(): { ok: boolean; map: Record<string, Session> } {
  const res = safeGet('local', SAVED_KEY);
  if (!res.ok) return { ok: false, map: {} };
  try {
    const parsed: unknown = JSON.parse(res.value ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return { ok: true, map: {} };
    const out: Record<string, Session> = {};
    for (const [code, value] of Object.entries(parsed)) if (isSession(value)) out[code] = value;
    return { ok: true, map: out };
  } catch {
    return { ok: true, map: {} };
  }
}

/** Сессия этой вкладки для комнаты. */
export function tabSession(code: string): Session | null {
  const res = safeGet('session', TAB_KEY);
  if (res.ok) {
    try {
      const parsed: unknown = JSON.parse(res.value ?? 'null');
      if (isSession(parsed) && parsed.code === code) return parsed;
    } catch {
      // игнорируем битый JSON
    }
  }
  if (!res.ok || sessionWriteFailed) {
    return memTabSession?.code === code ? memTabSession : null;
  }
  return null;
}

/** Сохранённая (на устройстве) сессия для комнаты. */
export function savedSession(code: string): Session | null {
  const res = savedMap();
  if (res.ok && res.map[code]) return res.map[code];
  if (!res.ok || localWriteFailed) return memSavedSessions.get(code) ?? null;
  return null;
}

/** Последняя сохранённая сессия — для кнопки «Вернуться в комнату» на главной. */
export function lastSession(): Session | null {
  const res = safeGet('local', 'mafia.lastRoom');
  const code = !res.ok || localWriteFailed ? (memLastRoom ?? (res.ok ? res.value : null)) : res.value;
  return code ? savedSession(code) : null;
}

function clearRoomScopedKeys(code: string, opts?: { keepInvitePassword?: boolean }): void {
  memRoomPasswords.delete(code);
  if (!opts?.keepInvitePassword) {
    memInvitePasswords.delete(code);
    safeSet('session', invitePasswordKey(code), null);
  }
  safeSet('session', roomPasswordKey(code), null);
  safeSet('local', roomPasswordKey(code), null);
  safeSet('local', `mafia.tags.${code}`, null);
  safeSet('local', `mafia.notes.${code}`, null);
  safeSet('session', `mafia.ready.${code}`, null);
  memReadySteps.delete(code);
}

const memReadySteps = new Map<string, number>();
const memSeenKeys = new Set<string>();
let lastSavedAt = 0;

export function storeSession(session: Session): void {
  lastSavedAt = Math.max(Date.now(), lastSavedAt + 1);
  const stamped: Session = { ...session, savedAt: lastSavedAt };

  const localRes = savedMap();

  memTabSession = stamped;
  memSavedSessions.delete(stamped.code);
  memSavedSessions.set(stamped.code, stamped);
  if (memSavedSessions.size > 5) {
    const evictMem = [...memSavedSessions.entries()]
      .filter(([code]) => code !== stamped.code)
      .sort((a, b) => (a[1].savedAt ?? 0) - (b[1].savedAt ?? 0))
      .slice(0, memSavedSessions.size - 5);
    for (const [code] of evictMem) {
      memSavedSessions.delete(code);
      if (!localRes.ok || localWriteFailed) clearRoomScopedKeys(code);
    }
  }
  memLastRoom = stamped.code;

  safeSet('session', TAB_KEY, JSON.stringify(stamped));
  if (localRes.ok) {
    const map = localRes.map;
    delete map[stamped.code];
    map[stamped.code] = stamped;
    // храним не больше пяти комнат; сортируем по savedAt, т.к. Object.keys ставит цифровые коды первыми
    const allCodes = Object.keys(map);
    if (allCodes.length > 5) {
      const evict = allCodes
        .filter((code) => code !== stamped.code)
        .sort((a, b) => (map[a]?.savedAt ?? 0) - (map[b]?.savedAt ?? 0))
        .slice(0, allCodes.length - 5);
      for (const code of evict) {
        delete map[code];
        memSavedSessions.delete(code);
        clearRoomScopedKeys(code);
      }
    }
    if (safeSet('local', SAVED_KEY, JSON.stringify(map))) {
      safeSet('local', 'mafia.lastRoom', stamped.code);
    }
  }
}

/** Забыть сессию комнаты (исключили, вышли, комната закрыта, токен недействителен). */
export function forgetSession(code: string, opts?: { keepInvitePassword?: boolean }): void {
  if (memTabSession?.code === code) memTabSession = null;
  memSavedSessions.delete(code);
  if (memLastRoom === code) memLastRoom = null;

  if (tabSession(code)) safeSet('session', TAB_KEY, null);
  const res = savedMap();
  if (res.ok) {
    delete res.map[code];
    safeSet('local', SAVED_KEY, JSON.stringify(res.map));
  }
  const lastRes = safeGet('local', 'mafia.lastRoom');
  if (lastRes.ok && lastRes.value === code) safeSet('local', 'mafia.lastRoom', null);
  clearRoomScopedKeys(code, opts);
}

function roomPasswordKey(code: string): string {
  return `mafia.pwd.${code}`;
}

function invitePasswordKey(code: string): string {
  return `mafia.invitePwd.${code}`;
}

/** Временно сохранить пароль из QR-ссылки (`#p=`) до нажатия «Войти», чтобы пережить F5. */
export function rememberInvitePassword(code: string, password: string): void {
  if (!password) return;
  memInvitePasswords.set(code, password);
  safeSet('session', invitePasswordKey(code), password);
}

/** Прочитать временно сохранённый пароль из QR-ссылки (или null). */
export function invitePasswordFor(code: string): string | null {
  const res = safeGet('session', invitePasswordKey(code));
  if (res.ok && res.value !== null) return res.value;
  return !res.ok || sessionWriteFailed ? (memInvitePasswords.get(code) ?? null) : null;
}

/** Удалить временный пароль из QR-ссылки после входа. */
export function clearInvitePassword(code: string): void {
  memInvitePasswords.delete(code);
  safeSet('session', invitePasswordKey(code), null);
}

/** Сохранить проверенный пароль комнаты на устройстве (для QR-кода любому участнику). */
export function rememberRoomPassword(code: string, password: string): void {
  if (!password) return;
  memRoomPasswords.set(code, password);
  safeSet('session', roomPasswordKey(code), password);
  safeSet('local', roomPasswordKey(code), password);
  clearInvitePassword(code);
}

/** Пароль комнаты, сохранённый на этом устройстве (или null). */
export function roomPassword(code: string): string | null {
  const sRes = safeGet('session', roomPasswordKey(code));
  if (sRes.ok && sRes.value !== null) return sRes.value;
  const lRes = safeGet('local', roomPasswordKey(code));
  if (lRes.ok && lRes.value !== null) return lRes.value;
  if ((!sRes.ok || sessionWriteFailed) && (!lRes.ok || localWriteFailed)) {
    return memRoomPasswords.get(code) ?? null;
  }
  return null;
}

const NICKNAME_KEY = 'mafia.nickname';

/** Сохранить последнее имя игрока на устройстве, чтобы не вводить его каждый раз заново. */
export function rememberNickname(name: string): void {
  const clean = name.trim();
  if (!clean) return;
  safeSet('local', NICKNAME_KEY, clean);
}

/** Последнее использованное имя игрока на этом устройстве (или пустая строка). */
export function savedNickname(): string {
  const res = safeGet('local', NICKNAME_KEY);
  return res.ok && res.value !== null ? res.value : '';
}

/** Сессия, с которой вкладка войдёт в комнату сама: своя или сохранённая на устройстве. */
export function sessionFor(code: string): Session | null {
  return tabSession(code) ?? savedSession(code);
}

/** Шаг, на котором этот клиент уже отправил «готов» (переживает обновление страницы). */
export function readyStepKey(code: string): string {
  return `mafia.ready.${code}`;
}

export function rememberReady(code: string, step: number): void {
  memReadySteps.set(code, step);
  safeSet('session', readyStepKey(code), String(step));
}

export function readyStep(code: string): number {
  const res = safeGet('session', readyStepKey(code));
  if (res.ok && res.value !== null) return Number(res.value);
  return !res.ok || sessionWriteFailed ? (memReadySteps.get(code) ?? -1) : -1;
}

/** Отметка, что карточка роли этой партии уже показана (чтобы не показывать при каждом обновлении). */
export function rememberSeen(key: string): void {
  memSeenKeys.add(key);
  safeSet('session', `mafia.seen.${key}`, '1');
}

export function wasSeen(key: string): boolean {
  const res = safeGet('session', `mafia.seen.${key}`);
  if (res.ok && res.value === '1') return true;
  return !res.ok || sessionWriteFailed ? memSeenKeys.has(key) : false;
}

/** Сбросить модульные кэши сессий (используется в тестах). */
export function resetMemorySession(): void {
  memTabSession = null;
  memSavedSessions.clear();
  memLastRoom = null;
  memRoomPasswords.clear();
  memInvitePasswords.clear();
  memReadySteps.clear();
  memSeenKeys.clear();
  lastSavedAt = 0;
  sessionWriteFailed = false;
  localWriteFailed = false;
}
