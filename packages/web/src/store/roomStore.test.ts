/**
 * Хранилище и соединение: вход, токен, журнал без повторов, возврат в лобби, переподключение,
 * окончательное закрытие. Сокет — подделка.
 */
import { PROTOCOL_VERSION } from '@mafia/protocol';
import type { ServerMessage } from '@mafia/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetSession, invitePasswordFor, lastSession, rememberInvitePassword, rememberRoomPassword, roomPassword, savedSession, sessionFor, storeSession, tabSession } from '../net/session';
import { eventsFor, newGame, nightKill, room, snapshot } from '../test/fixtures';
import { RoomStore } from './roomStore';

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number; reason?: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(message: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  drop(code: number, reason = '') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
  json(): Record<string, unknown>[] {
    return this.sent.filter((s) => s !== 'ping').map((s) => JSON.parse(s));
  }
}

function setup() {
  FakeSocket.all = [];
  const store = new RoomStore('K7MPQ', (url) => new FakeSocket(url) as unknown as WebSocket);
  return store;
}

const ROLES = ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian'] as const;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('RoomStore', () => {
  it('первый вход: hello с именем и паролем, токен сохраняется, дальше вход по токену', () => {
    const store = setup();
    store.connect({ name: 'Аня', password: '1234' });
    const ws = FakeSocket.all[0]!;
    expect(ws.url).toBe('ws://localhost:3000/api/rooms/K7MPQ/ws');
    ws.open();
    expect(ws.json()[0]).toEqual({ t: 'hello', v: PROTOCOL_VERSION, name: 'Аня', password: '1234' });
    ws.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm1', token: 'tok', room: room(1), game: null, history: [], scenes: [], chat: [] });
    expect(store.getState()).toMatchObject({ status: 'online', memberId: 'm1' });
    expect(tabSession('K7MPQ')).toMatchObject({ token: 'tok', name: 'Аня', memberId: 'm1' });
    expect(savedSession('K7MPQ')?.token).toBe('tok');

    // обрыв — переподключение по токену
    ws.drop(1006);
    expect(store.getState().status).toBe('reconnecting');
    vi.advanceTimersByTime(600);
    const again = FakeSocket.all[1]!;
    again.open();
    expect(again.json()[0]).toEqual({ t: 'hello', v: PROTOCOL_VERSION, token: 'tok' });
    store.disconnect();
  });

  it('отказ во входе (4000) — окончательно, с текстом ошибки; без повторных попыток', () => {
    const store = setup();
    store.connect({ name: 'Аня', password: 'нет' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    ws.receive({ t: 'error', code: 'WRONG_PASSWORD', message: 'Неверный пароль. Осталось попыток: 4', re: null });
    ws.drop(4000);
    expect(store.getState()).toMatchObject({ status: 'closed', close: { code: 'WRONG_PASSWORD', message: 'Неверный пароль. Осталось попыток: 4' } });
    vi.advanceTimersByTime(20_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('исключение хостом забывает сессию', () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    ws.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm2', token: 'tok2', room: room(2), game: null, history: [], scenes: [], chat: [] });
    ws.receive({ t: 'bye', code: 'KICKED', message: 'Хост исключил вас из комнаты' });
    ws.drop(4001);
    expect(store.getState().close?.code).toBe('KICKED');
    expect(savedSession('K7MPQ')).toBeNull();
  });

  it('журнал собирается из истории и новых событий без повторов; лобби всё сбрасывает', () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    const start = newGame([...ROLES]);
    const startEvents = eventsFor(start, 'm4');
    ws.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm4',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(start, 'm4', 'night'),
      history: startEvents,
      scenes: [],
      chat: [],
    });
    const morning = nightKill(start, 'm5');
    const all = eventsFor(morning, 'm4');
    const fresh = all.filter((e) => !startEvents.some((s) => s.id === e.id));
    // одно и то же сообщение дважды — события не дублируются
    const message: ServerMessage = { t: 'game', game: snapshot(morning, 'm4', 'morning', { step: 2 }), events: fresh, scenes: [] };
    ws.receive(message);
    ws.receive(message);
    expect(store.getState().events.map((e) => e.id)).toEqual(all.map((e) => e.id));
    // утром показывается отчёт о ночи (после раздачи роли)
    expect(store.presenter.current?.kind).toBe('roleReveal');

    ws.receive({ t: 'room', room: room(5, 'm1', { stage: 'lobby' }) });
    expect(store.getState()).toMatchObject({ game: null, events: [], chat: [] });
    expect(store.presenter.current).toBeNull();
    store.disconnect();
  });

  it('запрос получает ответ по номеру: ack — успех, error — текст ошибки', async () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    ws.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm1', token: null, room: room(4), game: null, history: [], scenes: [], chat: [] });
    const pending = store.start();
    const sent = ws.json().at(-1) as { t: string; id: number };
    expect(sent.t).toBe('start');
    ws.receive({ t: 'error', code: 'CANNOT_START', message: 'Нужно минимум 4 игрока', re: sent.id });
    await expect(pending).resolves.toEqual({ ok: false, code: 'CANNOT_START', message: 'Нужно минимум 4 игрока' });
    expect(store.getState().toast?.text).toBe('Нужно минимум 4 игрока');
    store.disconnect();
  });

  it('метки и заметки сохраняются при переподключении в ту же партию и сбрасываются при новой (matchId)', () => {
    localStorage.removeItem('mafia.notes.K7MPQ');
    localStorage.removeItem('mafia.tags.K7MPQ');
    const game = newGame([...ROLES]);

    const store1 = setup();
    store1.connect({ token: 'tok' });
    const ws1 = FakeSocket.all[0]!;
    ws1.open();
    ws1.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm4',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(game, 'm4', 'night', { matchId: 1 }),
      history: eventsFor(game, 'm4'),
      scenes: [],
      chat: [],
    });
    store1.addNote('Подозрительный');
    store1.setTag('m1', { team: 'black', role: null });
    store1.disconnect();

    // переподключение в ту же партию (matchId: 1) сохраняет заметки и метки
    const storeSame = setup();
    storeSame.connect({ token: 'tok' });
    const wsSame = FakeSocket.all[0]!;
    wsSame.open();
    wsSame.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm4',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(game, 'm4', 'night', { matchId: 1 }),
      history: eventsFor(game, 'm4'),
      scenes: [],
      chat: [],
    });
    expect(storeSame.getState().notes.map((n) => n.text)).toEqual(['Подозрительный']);
    expect(storeSame.getState().tags.m1).toEqual({ team: 'black', role: null });
    storeSame.disconnect();

    // переподключение уже в новую партию (matchId: 2) очищает устаревшие заметки и метки
    const storeNext = setup();
    storeNext.connect({ token: 'tok' });
    const wsNext = FakeSocket.all[0]!;
    wsNext.open();
    wsNext.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm4',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(game, 'm4', 'night', { matchId: 2 }),
      history: eventsFor(game, 'm4'),
      scenes: [],
      chat: [],
    });
    expect(storeNext.getState().notes).toEqual([]);
    expect(storeNext.getState().tags).toEqual({});
    storeNext.disconnect();
  });

  it('leave() при bye(LEFT) от сервера возвращает ok без ложного тоста об обрыве', async () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    ws.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm2', token: 'tok2', room: room(2), game: null, history: [], scenes: [], chat: [] });

    const leaving = store.leave();
    ws.receive({ t: 'bye', code: 'LEFT', message: 'Вы вышли из комнаты' });
    ws.drop(4001);

    await expect(leaving).resolves.toEqual({ ok: true });
    expect(store.getState().toast).toBeNull();
    expect(savedSession('K7MPQ')).toBeNull();
  });

  it('ROOM_BUSY при входе (1013 или 4000) не фатален — соединение остаётся в reconnecting и повторяет попытку', () => {
    const store = setup();
    store.connect({ name: 'Аня', password: 'secret' });
    const ws1 = FakeSocket.all[0]!;
    ws1.open();
    ws1.receive({ t: 'error', code: 'ROOM_BUSY', message: 'Слишком много подключений к комнате', re: null });
    ws1.drop(1013);
    expect(store.getState().status).toBe('reconnecting');
    expect(store.getState().close).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);

    const ws2 = FakeSocket.all[1]!;
    ws2.open();
    ws2.receive({ t: 'error', code: 'ROOM_BUSY', message: 'Слишком много подключений к комнате', re: null });
    ws2.drop(4000);
    expect(store.getState().status).toBe('reconnecting');
    vi.advanceTimersByTime(2000);
    expect(FakeSocket.all).toHaveLength(3);
    store.disconnect();
  });

  it('4000 без lastError не даёт KICKED и сохраняет сессию; HELLO_TIMEOUT переподключается', () => {
    const store1 = setup();
    store1.connect({ token: 'tok' });
    const ws1 = FakeSocket.all[0]!;
    ws1.open();
    ws1.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm2', token: 'tok-keep', room: room(2), game: null, history: [], scenes: [], chat: [] });
    ws1.drop(4000, 'BAD_MESSAGE');
    expect(store1.getState().status).toBe('closed');
    expect(store1.getState().close?.code).toBe('BAD_MESSAGE');
    expect(store1.getState().close?.code).not.toBe('KICKED');
    expect(savedSession('K7MPQ')?.token).toBe('tok-keep');
    store1.disconnect();

    const store2 = setup();
    store2.connect({ token: 'tok-keep' });
    const ws2 = FakeSocket.all[0]!;
    ws2.open();
    ws2.drop(4000, 'HELLO_TIMEOUT');
    expect(store2.getState().status).toBe('reconnecting');
    expect(savedSession('K7MPQ')?.token).toBe('tok-keep');
    vi.advanceTimersByTime(600);
    expect(FakeSocket.all).toHaveLength(2);
    store2.disconnect();
  });

  it('visibilitychange шлёт ping и закрывает полуоткрытый сокет по pong-таймауту (5 с) с немедленным reconnecting', () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    ws.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm1', token: null, room: room(2), game: null, history: [], scenes: [], chat: [] });
    const closeSpy = vi.spyOn(ws, 'close');

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(ws.sent).toContain('ping');

    vi.advanceTimersByTime(5_000);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    // даже без прихода onclose от зависшего сокета статус сразу reconnecting и стартует ретрай
    expect(store.getState().status).toBe('reconnecting');
    vi.advanceTimersByTime(600);
    expect(FakeSocket.all).toHaveLength(2);
    // поздний onclose старого сокета игнорируется и не ломает новое подключение
    const ws2 = FakeSocket.all[1]!;
    ws2.open();
    ws2.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm1', token: null, room: room(2), game: null, history: [], scenes: [], chat: [] });
    ws.drop(1006);
    expect(store.getState().status).toBe('online');
    store.disconnect();
  });

  it('visibilitychange при уже активном awaitingPong шлёт свежий ping и даёт полные 5 с до разрыва', () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    ws.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm1', token: null, room: room(2), game: null, history: [], scenes: [], chat: [] });
    const closeSpy = vi.spyOn(ws, 'close');

    // Регулярный pingTimer шлёт ping через 25 с и запускает 5-секундный pongTimer
    vi.advanceTimersByTime(25_000);
    expect(ws.sent.filter((s) => s === 'ping')).toHaveLength(1);
    vi.advanceTimersByTime(4_000);
    expect(closeSpy).not.toHaveBeenCalled();

    // Возврат на вкладку с force=true сбрасывает просроченный таймер и шлёт свежий ping
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(ws.sent.filter((s) => s === 'ping')).toHaveLength(2);

    // Через ещё 4 с (5 с от первого ping, но 4 с от второго) сокет ещё не закрыт
    vi.advanceTimersByTime(4_000);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(store.getState().status).toBe('online');

    // И только на 5-й секунде после свежего ping сокет отвязывается и начинается реконнект
    vi.advanceTimersByTime(1_000);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe('reconnecting');
    store.disconnect();
  });

  it('реконнект ведущего в той же партии во время morning/evening автоматически шлёт ready', () => {
    sessionStorage.removeItem('mafia.ready.K7MPQ');
    const store = setup();
    store.connect({ token: 'tok' });
    const ws1 = FakeSocket.all[0]!;
    ws1.open();
    const game = newGame([...ROLES]);
    const morning = nightKill(game, 'm5');

    // Первый вход ведущего в ночь
    ws1.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'host',
      token: null,
      room: room(5, 'host', { stage: 'game' }),
      game: snapshot(game, null, 'night', { matchId: 1, step: 1 }, true),
      history: eventsFor(game, null, true),
      scenes: [],
      chat: [],
    });

    // Обрыв и реконнект уже утром (sameMatch === true)
    ws1.drop(1006);
    vi.advanceTimersByTime(600);
    const ws2 = FakeSocket.all[1]!;
    ws2.open();
    ws2.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'host',
      token: null,
      room: room(5, 'host', { stage: 'game' }),
      game: snapshot(morning, null, 'morning', { matchId: 1, step: 2 }, true),
      history: eventsFor(morning, null, true),
      scenes: [],
      chat: [],
    });
    expect(ws2.json().some((m) => m.t === 'ready' && m.step === 2)).toBe(true);
    store.disconnect();
  });

  it('реконнект игрока с неушедшим ready(step) повторно шлёт ready на том же шаге morning/evening', async () => {
    sessionStorage.removeItem('mafia.ready.K7MPQ');
    const store = setup();
    store.connect({ token: 'tok' });
    const ws1 = FakeSocket.all[0]!;
    ws1.open();
    const game = newGame([...ROLES]);
    const morning = nightKill(game, 'm5');

    ws1.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm4',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(morning, 'm4', 'morning', { matchId: 1, step: 2 }),
      history: eventsFor(morning, 'm4'),
      scenes: [],
      chat: [],
    });

    // Игрок закрыл отчёт, но сеть оборвалась до ack
    const readyPromise = store.ready(2);
    ws1.drop(1006);
    await expect(readyPromise).resolves.toMatchObject({ ok: false, code: 'NETWORK' });

    // Реконнект на том же шаге morning (step: 2) должен повторно отправить ready
    vi.advanceTimersByTime(600);
    const ws2 = FakeSocket.all[1]!;
    ws2.open();
    ws2.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm4',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(morning, 'm4', 'morning', { matchId: 1, step: 2 }),
      history: eventsFor(morning, 'm4'),
      scenes: [],
      chat: [],
    });
    expect(ws2.json().some((m) => m.t === 'ready' && m.step === 2)).toBe(true);
    store.disconnect();
  });

  it('зависший CONNECTING сокет сбрасывается по таймауту 10 с и сразу переоткрывается при online', () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws1 = FakeSocket.all[0]!;
    // ws1 остаётся в readyState = 0 (CONNECTING)
    const closeSpy1 = vi.spyOn(ws1, 'close');

    // Через 9.9 с ещё ждём
    vi.advanceTimersByTime(9_900);
    expect(closeSpy1).not.toHaveBeenCalled();

    // На 10 с зависший сокет отвязывается и начинается реконнект
    vi.advanceTimersByTime(100);
    expect(closeSpy1).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe('reconnecting');

    // Через 500 мс открывается ws2, который тоже зависает в CONNECTING
    vi.advanceTimersByTime(500);
    const ws2 = FakeSocket.all[1]!;
    const closeSpy2 = vi.spyOn(ws2, 'close');
    expect(ws2.readyState).toBe(0);

    // Событие online немедленно рвёт зависший CONNECTING и открывает ws3
    window.dispatchEvent(new Event('online'));
    expect(closeSpy2).toHaveBeenCalledTimes(1);
    expect(FakeSocket.all).toHaveLength(3);
    store.disconnect();
  });

  it('visibilitychange (probe-ping) + срабатывание pingTimer до pong не рвёт живой сокет', () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    ws.receive({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm1', token: null, room: room(2), game: null, history: [], scenes: [], chat: [] });
    const closeSpy = vi.spyOn(ws, 'close');

    // Прошло 24.5 с, возврат вкладки шлёт probe-ping (awaitingPong = true)
    vi.advanceTimersByTime(24_500);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(ws.sent.filter((s) => s === 'ping')).toHaveLength(1);

    // Через 500 мс срабатывает pingTimer (25 с), но pong ещё в пути — живой сокет НЕ должен закрываться
    vi.advanceTimersByTime(500);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(store.getState().status).toBe('online');

    // Приходит pong — соединение остаётся живым
    ws.onmessage?.({ data: 'pong' });
    vi.advanceTimersByTime(5_000);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(store.getState().status).toBe('online');
    store.disconnect();
  });

  it('welcome с token: null сохраняет tabSession в sessionStorage и обновляет mafia.lastRoom', () => {
    sessionStorage.clear();
    localStorage.clear();
    const store = setup();
    store.connect({ token: 'tok-from-local' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    ws.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm1',
      token: null,
      room: room(2),
      game: null,
      history: [],
      scenes: [],
      chat: [],
    });
    expect(tabSession('K7MPQ')).toMatchObject({ code: 'K7MPQ', memberId: 'm1', token: 'tok-from-local' });
    expect(lastSession()).toMatchObject({ code: 'K7MPQ', memberId: 'm1', token: 'tok-from-local' });
    store.disconnect();
  });

  it('notes и tags переживают реконнект в sameMatch даже при недоступном localStorage', () => {
    const origGet = Storage.prototype.getItem;
    const origSet = Storage.prototype.setItem;
    Storage.prototype.getItem = vi.fn(() => {
      throw new Error('QuotaExceededError');
    });
    Storage.prototype.setItem = vi.fn(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      const store = setup();
      store.connect({ token: 'tok' });
      const ws1 = FakeSocket.all[0]!;
      ws1.open();
      const game = newGame([...ROLES]);
      ws1.receive({
        t: 'welcome',
        v: PROTOCOL_VERSION,
        memberId: 'm4',
        token: null,
        room: room(5, 'm1', { stage: 'game' }),
        game: snapshot(game, 'm4', 'night', { matchId: 1, step: 1 }),
        history: eventsFor(game, 'm4'),
        scenes: [],
        chat: [],
      });
      store.addNote('Подозрительный ход');
      store.setTag('m1', { team: 'black', role: null });

      // Обрыв и реконнект в ту же партию (sameMatch === true)
      ws1.drop(1006);
      vi.advanceTimersByTime(600);
      const ws2 = FakeSocket.all[1]!;
      ws2.open();
      ws2.receive({
        t: 'welcome',
        v: PROTOCOL_VERSION,
        memberId: 'm4',
        token: null,
        room: room(5, 'm1', { stage: 'game' }),
        game: snapshot(game, 'm4', 'night', { matchId: 1, step: 1 }),
        history: eventsFor(game, 'm4'),
        scenes: [],
        chat: [],
      });
      expect(store.getState().notes.map((n) => n.text)).toEqual(['Подозрительный ход']);
      expect(store.getState().tags.m1).toEqual({ team: 'black', role: null });
      store.disconnect();
    } finally {
      Storage.prototype.getItem = origGet;
      Storage.prototype.setItem = origSet;
    }
  });

  it('autoReadyNarrator не шлёт дублирующий ready до прихода ack', () => {
    sessionStorage.removeItem('mafia.ready.K7MPQ');
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    const game = newGame([...ROLES]);
    const morning = nightKill(game, 'm5');

    ws.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'host',
      token: null,
      room: room(5, 'host', { stage: 'game' }),
      game: snapshot(morning, null, 'morning', { matchId: 1, step: 2 }, true),
      history: eventsFor(morning, null, true),
      scenes: [],
      chat: [],
    });
    expect(ws.json().filter((m) => m.t === 'ready' && m.step === 2)).toHaveLength(1);

    // Промежуточный game-снимок прогресса готовности до ack не должен слать повторный ready
    ws.receive({
      t: 'game',
      game: snapshot(morning, null, 'morning', { matchId: 1, step: 2, progress: { done: 1, total: 5 } }, true),
      events: [],
      scenes: [],
    });
    expect(ws.json().filter((m) => m.t === 'ready' && m.step === 2)).toHaveLength(1);
    store.disconnect();
  });

  it('реконнект ведущего после упавшего ready(step) повторно отправляет ready на welcome', async () => {
    sessionStorage.removeItem('mafia.ready.K7MPQ');
    const store = setup();
    store.connect({ token: 'tok' });
    const ws1 = FakeSocket.all[0]!;
    ws1.open();
    const game = newGame([...ROLES]);
    const morning = nightKill(game, 'm5');

    ws1.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'host',
      token: null,
      room: room(5, 'host', { stage: 'game' }),
      game: snapshot(morning, null, 'morning', { matchId: 1, step: 2 }, true),
      history: eventsFor(morning, null, true),
      scenes: [],
      chat: [],
    });
    expect(ws1.json().filter((m) => m.t === 'ready' && m.step === 2)).toHaveLength(1);

    // Соединение обрывается до ack
    ws1.drop(1006);
    await Promise.resolve();
    await Promise.resolve();

    vi.advanceTimersByTime(600);
    const ws2 = FakeSocket.all[1]!;
    ws2.open();
    ws2.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'host',
      token: null,
      room: room(5, 'host', { stage: 'game' }),
      game: snapshot(morning, null, 'morning', { matchId: 1, step: 2 }, true),
      history: eventsFor(morning, null, true),
      scenes: [],
      chat: [],
    });
    expect(ws2.json().filter((m) => m.t === 'ready' && m.step === 2)).toHaveLength(1);
    store.disconnect();
  });

  it('опоздавший error с re !== null после таймаута request() не перезаписывает lastError перед REPLACED (4002)', async () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    const game = newGame([...ROLES]);
    ws.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm1',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(game, 'm1', 'night', { matchId: 1, step: 1 }),
      history: eventsFor(game, 'm1'),
      scenes: [],
      chat: [],
    });

    const reqPromise = store.vote('m2');
    const sent = ws.json().find((m) => m.t === 'vote') as { id: number };
    vi.advanceTimersByTime(15_000);
    await expect(reqPromise).resolves.toMatchObject({ ok: false, code: 'NETWORK' });

    // Приходит опоздавший STALE по этому же id
    ws.receive({ t: 'error', code: 'STALE', message: 'Устаревшее действие', re: sent.id });
    // Затем сокет закрывается кодом 4002 без отдельного bye
    ws.drop(4002, 'REPLACED');
    expect(store.getState().status).toBe('closed');
    expect(store.getState().close?.code).toBe('REPLACED');
    store.disconnect();
  });

  it('storeSession: 6-я комната с чисто цифровым кодом сохраняется и вытесняет самую старую', () => {
    localStorage.clear();
    sessionStorage.clear();
    const older = ['AAAAA', 'BBBBB', 'CCCCC', 'DDDDD', 'EEEEE'];
    for (const code of older) {
      storeSession({ code, memberId: 'm1', name: 'Аня', token: `tok-${code}` });
    }
    rememberRoomPassword('78923', 'secret');
    storeSession({ code: '78923', memberId: 'm1', name: 'Аня', token: 'tok-78923' });

    expect(savedSession('78923')?.token).toBe('tok-78923');
    expect(roomPassword('78923')).toBe('secret');
    expect(lastSession()?.code).toBe('78923');
    expect(savedSession('AAAAA')).toBeNull();
    expect(savedSession('BBBBB')).not.toBeNull();
  });

  it('ready(step) при RATE_LIMITED на живом сокете автоматически повторяется по таймеру', async () => {
    sessionStorage.removeItem('mafia.ready.K7MPQ');
    const store = setup();
    store.connect({ token: 'tok' });
    const ws = FakeSocket.all[0]!;
    ws.open();
    const game = newGame([...ROLES]);
    const morning = nightKill(game, 'm5');

    ws.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm1',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: snapshot(morning, 'm1', 'morning', { matchId: 1, step: 2 }),
      history: eventsFor(morning, 'm1'),
      scenes: [],
      chat: [],
    });

    const first = store.ready(2);
    const req1 = ws.json().filter((m) => m.t === 'ready' && m.step === 2)[0] as { id: number };
    ws.receive({ t: 'error', code: 'RATE_LIMITED', message: 'Слишком часто', re: req1.id });
    await expect(first).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' });

    vi.advanceTimersByTime(2500);
    await Promise.resolve();
    const readyMsgs = ws.json().filter((m) => m.t === 'ready' && m.step === 2) as { id: number }[];
    expect(readyMsgs).toHaveLength(2);
    ws.receive({ t: 'ack', re: readyMsgs[1]!.id, rev: 10 });
    await Promise.resolve();
    store.disconnect();
  });

  it('при работающем localStorage удаление сессии в другой вкладке не воскрешается из mem*', () => {
    storeSession({ code: 'K7MPQ', memberId: 'm1', name: 'Аня', token: 'tok-1' });
    expect(savedSession('K7MPQ')?.token).toBe('tok-1');
    expect(lastSession()?.code).toBe('K7MPQ');

    localStorage.removeItem('mafia.sessions');
    localStorage.removeItem('mafia.lastRoom');
    expect(savedSession('K7MPQ')).toBeNull();
    expect(lastSession()).toBeNull();
  });

  it('при QuotaExceededError на setItem (getItem возвращает null) сессия сохраняется в mem*', () => {
    const quotaError = () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
    const localSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(quotaError);
    try {
      storeSession({ code: 'Q1234', memberId: 'm1', name: 'Аня', token: 'tok-q' });
      expect(sessionFor('Q1234')?.token).toBe('tok-q');
      expect(savedSession('Q1234')?.token).toBe('tok-q');
      expect(lastSession()?.code).toBe('Q1234');
    } finally {
      localSpy.mockRestore();
    }
  });

  it('forgetSession с keepInvitePassword: true сохраняет пароль из QR-ссылки', () => {
    storeSession({ code: 'K7MPQ', memberId: 'm1', name: 'Аня', token: 'tok-1' });
    rememberInvitePassword('K7MPQ', '1234');
    forgetSession('K7MPQ', { keepInvitePassword: true });
    expect(savedSession('K7MPQ')).toBeNull();
    expect(invitePasswordFor('K7MPQ')).toBe('1234');
  });

  it('readyRetryTimer и readyRetryCount сбрасываются при sameMatch welcome и connect()', async () => {
    const store = setup();
    store.connect({ token: 'tok' });
    const ws1 = FakeSocket.all[0]!;
    ws1.open();
    const game = newGame([...ROLES]);
    const morning = nightKill(game, 'm5');
    const morningSnap = snapshot(morning, 'm1', 'morning', { matchId: 1, step: 2 });

    ws1.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm1',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: morningSnap,
      history: eventsFor(morning, 'm1'),
      scenes: [],
      chat: [],
    });

    // Первый ready падает → взводится таймер 2500 мс
    const r1 = store.ready(2);
    const req1 = ws1.json().filter((m) => m.t === 'ready' && m.step === 2)[0] as { id: number };
    ws1.receive({ t: 'error', code: 'RATE_LIMITED', message: 'Слишком часто', re: req1.id });
    await expect(r1).resolves.toMatchObject({ ok: false, code: 'RATE_LIMITED' });

    // Реконнект на тот же matchId и step → свежий welcome сбрасывает старый таймер и сразу отправляет ready(2)
    vi.advanceTimersByTime(2000);
    ws1.drop(1006);
    vi.advanceTimersByTime(600);
    const ws2 = FakeSocket.all[1]!;
    ws2.open();
    ws2.receive({
      t: 'welcome',
      v: PROTOCOL_VERSION,
      memberId: 'm1',
      token: null,
      room: room(5, 'm1', { stage: 'game' }),
      game: morningSnap,
      history: eventsFor(morning, 'm1'),
      scenes: [],
      chat: [],
    });
    const ws2Ready1 = ws2.json().filter((m) => m.t === 'ready' && m.step === 2) as { id: number }[];
    expect(ws2Ready1).toHaveLength(1);
    ws2.receive({ t: 'error', code: 'RATE_LIMITED', message: 'Слишком часто', re: ws2Ready1[0]!.id });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    // Остаток старого таймера не должен срабатывать через 50 мс — нужен полный интервал 2500 мс
    await vi.advanceTimersByTimeAsync(200);
    expect(ws2.json().filter((m) => m.t === 'ready' && m.step === 2)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2400);
    expect(ws2.json().filter((m) => m.t === 'ready' && m.step === 2)).toHaveLength(2);

    // connect() из онлайн-статуса также отменяет взведённый readyRetryTimer
    store.connect({ token: 'tok-2' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(ws2.json().filter((m) => m.t === 'ready' && m.step === 2)).toHaveLength(2);
    store.disconnect();
  });
});
