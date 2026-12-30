/**
 * Маршруты клиента — без библиотек: их всего четыре.
 *   /            главная
 *   /create      создание комнаты
 *   /join        вход по коду
 *   /r/КОД       комната (вход по ссылке, лобби, игра)
 *   /roles       справочник ролей
 *   /guide       интерактивный гайд
 */
import { normalizeRoomCode } from '@mafia/protocol';
import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'create' }
  | { name: 'join'; code: string | null }
  | { name: 'room'; code: string }
  | { name: 'roles' }
  | { name: 'guide' }
  /** Только в разработке: витрина сцен. */
  | { name: 'devScenes' };

export function parseRoute(pathname: string, search = ''): Route {
  const room = /^\/r\/([^/]+)\/?$/.exec(pathname);
  if (room) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(room[1] as string);
    } catch {
      return { name: 'join', code: null };
    }
    const code = normalizeRoomCode(decoded);
    return code ? { name: 'room', code } : { name: 'join', code: null };
  }
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (clean === '/create') return { name: 'create' };
  if (clean === '/join') return { name: 'join', code: normalizeRoomCode(new URLSearchParams(search).get('code')) };
  if (clean === '/roles') return { name: 'roles' };
  if (clean === '/guide') return { name: 'guide' };
  if (import.meta.env.DEV && clean === '/dev/scenes') return { name: 'devScenes' };
  return { name: 'home' };
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

function snapshot(): string {
  return window.location.pathname + window.location.search;
}

function readDepth(): number {
  const d = (window.history.state as { __mafiaDepth?: unknown } | null)?.__mafiaDepth;
  return typeof d === 'number' && Number.isInteger(d) && d >= 0 ? d : 0;
}

export function canGoBackInApp(): boolean {
  return readDepth() > 0;
}

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (snapshot() === path) return;
  const cur = readDepth();
  if (options.replace) {
    window.history.replaceState({ __mafiaDepth: cur }, '', path);
  } else {
    window.history.pushState({ __mafiaDepth: cur + 1 }, '', path);
  }
  for (const listener of listeners) listener();
}

export function useRoute(): Route {
  const path = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [pathname, search = ''] = path.split('?');
  return parseRoute(pathname ?? '/', search ? `?${search}` : '');
}
