/**
 * Адрес сервера. По умолчанию — тот же источник, с которого открыт клиент: в разработке Vite
 * проксирует `/api` на локальный `wrangler dev` (см. vite.config.ts). Для собранного клиента
 * на другом адресе задаётся VITE_SERVER_URL (например, https://mafia.example.workers.dev).
 */
const configured = (import.meta.env.VITE_SERVER_URL ?? '').trim().replace(/\/+$/, '');

function origin(): string {
  return configured || window.location.origin;
}

export function apiUrl(path: string): string {
  return `${origin()}${path}`;
}

export function roomWsUrl(code: string): string {
  const url = new URL(`/api/rooms/${encodeURIComponent(code)}/ws`, origin());
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

/** Ссылка-приглашение в комнату (на сам клиент, а не на сервер). */
export function inviteUrl(code: string, password?: string | null): string {
  const base = `${window.location.origin}/r/${code}`;
  if (password) return `${base}#p=${encodeURIComponent(password)}`;
  return base;
}

/** Прочитать пароль из `#p=...` (QR-ссылка) и сразу убрать хэш из адресной строки. */
export function readInvitePasswordFromHash(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash;
  if (!hash || hash.length < 2) return null;
  const raw = hash.slice(1);
  const value = new URLSearchParams(raw).get('p');
  if (!value) return null;
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return value;
}
