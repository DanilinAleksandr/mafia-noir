import { runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { CLASSIC_ROLE_SETTINGS, PROTOCOL_VERSION, ROOM_CODE_ALPHABET, TABLE_THEME_IDS } from '@mafia/protocol';
import type { Room } from '../src/room';
import type { Gate } from '../src/gate';
import { LIMITS_SERVER } from '../src/state';
import { env } from 'cloudflare:workers';
import { Client, ORIGIN, Table, advanceClock, createRoom, http, roomState, storedRoom, stubOf } from './harness';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Сдвинуть часы комнаты, не трогая будильник. */
async function skew(code: string, ms: number): Promise<void> {
  await runInDurableObject(stubOf(code), (instance: Room) => {
    instance.skewMs += ms;
  });
}

function post(body: unknown): Promise<Response> {
  return http('/api/rooms', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
}

/** Попытка войти: возвращает код ошибки или undefined, если вошёл. */
async function tryJoin(code: string, name: string, password: string, ip = 'local'): Promise<string | undefined> {
  const client = await Client.open(code, { 'CF-Connecting-IP': ip });
  client.send({ t: 'hello', v: PROTOCOL_VERSION, name, password });
  await client.until(() => client.memberId !== '' || client.closed !== null);
  const error = client.lastError()?.code;
  await client.close();
  return error;
}

describe('Создание комнаты', () => {
  it('выдаёт код из 5 символов без путаных букв и цифр, id хоста и токен', async () => {
    const codes = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const created = await createRoom(`Хост ${i}`);
      expect(created.code).toHaveLength(5);
      expect([...created.code].every((ch) => ROOM_CODE_ALPHABET.includes(ch))).toBe(true);
      expect(created.code).not.toMatch(/[01OIL]/);
      expect(created.memberId).toBe('m1');
      expect(created.token.length).toBeGreaterThanOrEqual(32);
      codes.add(created.code);
    }
    expect(codes.size).toBe(5);
  });

  it('проверяет имя и пароль', async () => {
    const cases: [unknown, number, string][] = [
      [{ name: '', password: 'x' }, 400, 'BAD_NAME'],
      [{ name: 'Очень-очень длинное имя игрока', password: 'x' }, 400, 'BAD_NAME'],
      [{ name: 'Аня', password: '' }, 400, 'BAD_PASSWORD'],
      [{ name: 'Аня', password: 'x'.repeat(65) }, 400, 'BAD_PASSWORD'],
      [{ name: 'Аня', password: 'x', hostMode: 'god' }, 400, 'BAD_MESSAGE'],
      ['не json', 400, 'BAD_MESSAGE'],
      ['x'.repeat(3000), 413, 'TOO_LARGE'],
    ];
    for (const [body, status, code] of cases) {
      const response = await post(body);
      expect(response.status, code).toBe(status);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(code);
    }
  });

  it('пароль и токены хранятся только хешами', async () => {
    const created = await createRoom('Хост', 'очень-секретный-пароль');
    const guest = await Client.join(created.code, 'Гость', 'очень-секретный-пароль');
    const stored = await storedRoom(created.code);
    const text = JSON.stringify(stored);
    expect(text).not.toContain('очень-секретный-пароль');
    expect(text).not.toContain(created.token);
    expect(text).not.toContain(guest.token as string);
    expect(stored?.password.iterations).toBe(10_000);
    expect(stored?.password.hash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored?.password.salt).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(stored?.members.map((m) => m.tokenHash.length)).toEqual([64, 64]);
    await guest.close();
  });

  it('у двух комнат с одинаковым паролем разные соль и хеш', async () => {
    const a = await storedRoom((await createRoom('А', 'одинаковый')).code);
    const b = await storedRoom((await createRoom('Б', 'одинаковый')).code);
    expect(a?.password.salt).not.toBe(b?.password.salt);
    expect(a?.password.hash).not.toBe(b?.password.hash);
  });

  it('сведения о комнате: есть, нет, код в любом регистре', async () => {
    const { code } = await createRoom();
    const info = await http(`/api/rooms/${code.toLowerCase()}`);
    expect(await info.json()).toEqual({ code, stage: 'lobby', members: 1, joinable: true });
    // клиент и API на одном адресе — CORS не открыт
    expect(info.headers.get('Access-Control-Allow-Origin')).toBeNull();

    for (const missing of ['ZZZZZ', 'абвгд', 'A', 'O0O0O']) {
      const response = await http(`/api/rooms/${encodeURIComponent(missing)}`);
      expect(response.status, missing).toBe(404);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('ROOM_NOT_FOUND');
    }
    expect((await http('/api/rooms/ZZZZZ/ws', { headers: { Upgrade: 'websocket' } })).status).toBe(404);
  });

  it('отладочной страницы в боевой сборке нет; неизвестные адреса API — 404', async () => {
    // тесты собираются с __DEV__ = false, как при деплое
    expect((await http('/api/debug')).status).toBe(404);
    expect((await http('/api/что-то-другое')).status).toBe(404);
  });

  it('слишком большое тело запроса на создание комнаты отклоняется до разбора', async () => {
    const response = await http('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Хост', password: 'x'.repeat(5000) }),
    });
    expect(response.status).toBe(413);
  });
});

describe('Защита перед публикацией', () => {
  const create = (ip: string | null) =>
    http('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(ip ? { 'CF-Connecting-IP': ip } : {}) },
      body: JSON.stringify({ name: 'Хост', password: '1' }),
    });

  it('с одного адреса — не больше 6 комнат за 10 минут, потом 429 с Retry-After', async () => {
    for (let i = 0; i < 6; i++) expect((await create('203.0.113.7')).status).toBe(201);
    const refused = await create('203.0.113.7');
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('TOO_MANY_ROOMS');
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
    // другой адрес не страдает
    expect((await create('203.0.113.8')).status).toBe(201);
    // через 10 минут — снова можно
    await runInDurableObject(env.GATE.get(env.GATE.idFromName('gate')), (gate: Gate) => {
      gate.skewMs += 11 * 60_000;
    });
    expect((await create('203.0.113.7')).status).toBe(201);
  });

  it('общий предел на все адреса', async () => {
    await runInDurableObject(env.GATE.get(env.GATE.idFromName('gate')), async (gate: Gate, state) => {
      gate.skewMs += 2 * 24 * 60 * 60_000;
      await state.storage.deleteAll();
      await state.storage.put('all:hour', { start: Date.now() + gate.skewMs, count: 120 });
    });
    const refused = await create('198.51.100.1');
    expect(refused.status).toBe(429);
    // счётчики общие на файл тестов — убираем за собой
    await runInDurableObject(env.GATE.get(env.GATE.idFromName('gate')), async (_gate: Gate, state) => {
      await state.storage.deleteAll();
    });
  });

  it('WebSocket с чужой страницы не открывается; со своей и без Origin — открывается', async () => {
    const { code } = await createRoom();
    const ws = (origin?: string) =>
      http(`/api/rooms/${code}/ws`, { headers: { Upgrade: 'websocket', ...(origin ? { Origin: origin } : {}) } });
    const evil = await ws('https://evil.example');
    expect(evil.status).toBe(403);
    expect(((await evil.json()) as { error: { code: string } }).error.code).toBe('BAD_ORIGIN');
    for (const ok of [await ws(ORIGIN), await ws()]) {
      expect(ok.status).toBe(101);
      ok.webSocket?.accept();
      ok.webSocket?.close();
    }
  });
});

describe('Вход в комнату', () => {
  it('по имени и паролю: приходит токен, остальные видят нового участника', async () => {
    const table = await Table.create(0);
    const guest = await Client.join(table.code, '  Аня   Петрова ');
    table.clients.push(guest);
    await table.settle();
    expect(guest.memberId).toBe('m2');
    expect(guest.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(guest.inbox[0]).toMatchObject({ t: 'welcome', v: PROTOCOL_VERSION, memberId: 'm2', game: null, history: [], chat: [] });
    expect(table.host.room?.members).toEqual([
      { id: 'm1', name: 'Хост', online: true, isHost: true, playing: true },
      { id: 'm2', name: 'Аня Петрова', online: true, isHost: false, playing: true },
    ]);
    await table.closeAll();
  });

  it('неверный пароль: отказ, счётчик попыток, соединение закрыто', async () => {
    const { code } = await createRoom();
    const client = await Client.open(code);
    client.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Взломщик', password: 'не тот' });
    await client.untilClosed();
    expect(client.lastError()).toMatchObject({ code: 'WRONG_PASSWORD', message: 'Неверный пароль. Осталось попыток: 14' });
    expect(client.closed?.code).toBe(4000);
    expect((await roomState(code))?.members).toHaveLength(1);
  });

  it('после пятнадцати неверных попыток адрес блокируется, даже с верным паролем; другой адрес входит', async () => {
    const { code } = await createRoom();
    const results: (string | undefined)[] = [];
    for (let i = 0; i < 15; i++) results.push(await tryJoin(code, `Гость ${i}`, 'мимо', '10.0.0.1'));
    expect(results).toEqual([...Array<string>(14).fill('WRONG_PASSWORD'), 'TOO_MANY_ATTEMPTS']);
    expect(await tryJoin(code, 'Гость 15', 'пароль', '10.0.0.1')).toBe('TOO_MANY_ATTEMPTS');
    // с другого адреса вход работает
    expect(await tryJoin(code, 'Гость 16', 'пароль', '10.0.0.2')).toBeUndefined();
    // через 10 минут блокировка снимается
    await skew(code, 10 * MINUTE + 1000);
    expect(await tryJoin(code, 'Гость 17', 'пароль', '10.0.0.1')).toBeUndefined();
  });

  it('есть и общий лимит на комнату: на 30-й попытке с нового адреса сразу TOO_MANY_ATTEMPTS', async () => {
    const { code } = await createRoom();
    for (let i = 0; i < 29; i++) {
      expect(await tryJoin(code, `Гость ${i}`, 'мимо', `10.1.0.${i}`)).toBe('WRONG_PASSWORD');
    }
    expect(await tryJoin(code, 'Последний', 'мимо', '10.1.1.1')).toBe('TOO_MANY_ATTEMPTS');
    expect(await tryJoin(code, 'Свежий', 'пароль', '10.2.0.1')).toBe('TOO_MANY_ATTEMPTS');
    await skew(code, 10 * MINUTE + 1000);
    expect(await tryJoin(code, 'Свежий', 'пароль', '10.2.0.1')).toBeUndefined();
  });

  it('блокировка не мешает переподключению по токену', async () => {
    const created = await createRoom();
    for (let i = 0; i < 15; i++) await tryJoin(created.code, 'Взломщик', 'мимо');
    const host = await Client.resume(created.code, created.token);
    expect(host.memberId).toBe('m1');
    await host.close();
  });

  it('имена: пустое и занятое (без учёта регистра) отклоняются', async () => {
    const { code } = await createRoom('Аня');
    expect(await tryJoin(code, '   ', 'пароль')).toBe('BAD_NAME');
    expect(await tryJoin(code, 'аНЯ', 'пароль')).toBe('NAME_TAKEN');
    expect(await tryJoin(code, 'x'.repeat(21), 'пароль')).toBe('BAD_NAME');
    expect((await roomState(code))?.members).toHaveLength(1);
  });

  it('чужая версия протокола, мусор и сообщения до входа закрывают соединение', async () => {
    const { code } = await createRoom();
    const cases: [string, string][] = [
      [JSON.stringify({ t: 'hello', v: 999, name: 'Аня', password: 'пароль' }), 'PROTOCOL_VERSION'],
      ['это не json', 'BAD_MESSAGE'],
      [JSON.stringify({ t: 'неизвестное' }), 'BAD_MESSAGE'],
      [JSON.stringify({ t: 'start' }), 'NOT_AUTHENTICATED'],
      [JSON.stringify({ t: 'vote', target: 'm1' }), 'NOT_AUTHENTICATED'],
      ['x'.repeat(20_000), 'TOO_LARGE'],
    ];
    for (const [raw, error] of cases) {
      const client = await Client.open(code);
      client.sendRaw(raw);
      await client.untilClosed();
      expect(client.lastError()?.code, raw.slice(0, 30)).toBe(error);
      expect(client.closed?.code).toBe(4000);
    }
  });

  it('повторный hello и некорректные сообщения после входа — ошибка без разрыва', async () => {
    const table = await Table.create(0);
    expect(await table.host.request({ t: 'hello', v: PROTOCOL_VERSION, token: 'что-то' })).toMatchObject({
      ok: false,
      code: 'ALREADY_AUTHENTICATED',
    });
    table.host.sendRaw(JSON.stringify({ t: 'night', id: 77, action: { kind: 'ability', ability: 'нет такой', targets: ['m1'] } }));
    await table.host.until(() => table.host.lastError()?.re === 77);
    expect(table.host.lastError()).toMatchObject({ code: 'BAD_MESSAGE', message: 'Некорректное ночное действие' });
    expect(table.host.closed).toBeNull();
    await table.closeAll();
  });

  it('в комнате не больше 20 участников', async () => {
    const table = await Table.create(19);
    expect((await table.state()).members).toHaveLength(20);
    expect(await tryJoin(table.code, 'Лишний', 'пароль')).toBe('ROOM_FULL');
    expect(await (await http(`/api/rooms/${table.code}`)).json()).toMatchObject({ members: 20, joinable: false });
    await table.closeAll();
  });

  it('после старта новые игроки не входят, а после возврата в лобби — снова входят', async () => {
    const table = await Table.create(3);
    await table.start();
    expect(await (await http(`/api/rooms/${table.code}`)).json()).toMatchObject({ stage: 'game', joinable: false });
    expect(await tryJoin(table.code, 'Опоздавший', 'пароль')).toBe('ROOM_STARTED');

    await table.host.ok({ t: 'toLobby' });
    const next = await Client.join(table.code, 'Опоздавший');
    expect(next.room?.stage).toBe('lobby');
    expect(next.game).toBeNull();
    table.clients.push(next);
    await table.closeAll();
  });
});

describe('Переподключение', () => {
  it('по токену возвращается тот же участник; токен повторно не присылается', async () => {
    const table = await Table.create(1);
    const guest = table.clients[1] as Client;
    const token = guest.token as string;
    await guest.close();
    await table.settle();
    expect(table.host.room?.members[1]).toMatchObject({ id: 'm2', online: false });

    const again = await Client.resume(table.code, token);
    table.clients.push(again);
    await table.settle();
    expect(again.memberId).toBe('m2');
    expect(again.inbox[0]).toMatchObject({ t: 'welcome', token: null });
    expect(table.host.room?.members[1]).toMatchObject({ id: 'm2', online: true });
    await table.closeAll();
  });

  it('неизвестный токен отклоняется', async () => {
    const { code } = await createRoom();
    const client = await Client.open(code);
    client.send({ t: 'hello', v: PROTOCOL_VERSION, token: 'A'.repeat(32) });
    await client.untilClosed();
    expect(client.lastError()?.code).toBe('BAD_TOKEN');
  });

  it('второе соединение того же участника вытесняет первое', async () => {
    const table = await Table.create(1);
    const first = table.clients[1] as Client;
    const second = await Client.resume(table.code, first.token as string);
    await first.untilClosed();
    expect(first.byes()[0]).toMatchObject({ code: 'REPLACED' });
    expect(first.closed?.code).toBe(4002);
    table.clients.push(second);
    await table.settle();
    // участник остался в сети
    expect(table.host.room?.members[1]).toMatchObject({ id: 'm2', online: true });
    await table.closeAll();
  });

  it('в партии переподключившийся получает свой снимок и свой журнал', async () => {
    const table = await Table.create(4);
    await table.start();
    const player = table.clients[2] as Client;
    const before = { view: player.game?.view, events: player.events };
    await player.close();
    const again = await Client.resume(table.code, player.token as string);
    table.clients.push(again);
    await table.settle();
    expect(again.game?.view).toEqual(before.view);
    expect(again.events).toEqual(before.events);
    expect(again.events.filter((e) => e.type === 'roleAssigned')).toHaveLength(1);
    expect(again.game?.stage).toBe('night');
    await table.closeAll();
  });
});

describe('Хост', () => {
  it('исключает участника: соединение закрыто, токен больше не действует', async () => {
    const table = await Table.create(2);
    const [host, a, b] = table.clients as [Client, Client, Client];
    expect(await a.request({ t: 'kick', memberId: b.memberId })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    expect(await host.request({ t: 'kick', memberId: 'm99' })).toMatchObject({ ok: false, code: 'UNKNOWN_MEMBER' });
    expect(await host.request({ t: 'kick', memberId: host.memberId })).toMatchObject({ ok: false });

    await host.ok({ t: 'kick', memberId: b.memberId });
    await b.untilClosed();
    expect(b.byes()[0]).toMatchObject({ code: 'KICKED', message: 'Хост исключил вас из комнаты' });
    expect(b.closed?.code).toBe(4001);
    await table.settle();
    expect(host.room?.members.map((m) => m.id)).toEqual(['m1', 'm2']);

    const back = await Client.open(table.code);
    back.send({ t: 'hello', v: PROTOCOL_VERSION, token: b.token as string });
    await back.untilClosed();
    expect(back.lastError()?.code).toBe('BAD_TOKEN');
    await table.closeAll();
  });

  it('во время партии исключать и выходить нельзя', async () => {
    const table = await Table.create(3);
    await table.start();
    expect(await table.host.request({ t: 'kick', memberId: 'm2' })).toMatchObject({ ok: false, code: 'WRONG_STAGE' });
    expect(await (table.clients[1] as Client).request({ t: 'leave' })).toMatchObject({ ok: false, code: 'WRONG_STAGE' });
    await table.closeAll();
  });

  it('передаёт права другому участнику', async () => {
    const table = await Table.create(2);
    const [host, a] = table.clients as [Client, Client];
    expect(await a.request({ t: 'transferHost', memberId: a.memberId })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    await host.ok({ t: 'transferHost', memberId: a.memberId });
    await table.settle();
    expect(a.room?.hostId).toBe(a.memberId);
    expect(a.room?.members.map((m) => m.isHost)).toEqual([false, true, false]);
    expect(await host.request({ t: 'start' })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    await table.closeAll();
  });

  it('участник выходит сам; если выходит хост, права переходят следующему', async () => {
    const table = await Table.create(2);
    const [host, a, b] = table.clients as [Client, Client, Client];
    b.send({ t: 'leave' });
    await b.untilClosed();
    expect(b.byes()[0]?.code).toBe('LEFT');
    host.send({ t: 'leave' });
    await host.untilClosed();
    await table.settle();
    expect(a.room).toMatchObject({ hostId: 'm2', members: [{ id: 'm2', isHost: true }] });
    await table.closeAll();
  });

  it('когда выходит последний участник, комната удаляется', async () => {
    const table = await Table.create(0);
    table.host.send({ t: 'leave' });
    await table.host.untilClosed();
    expect(await roomState(table.code)).toBeNull();
    expect((await http(`/api/rooms/${table.code}`)).status).toBe(404);
    expect(await storedRoom(table.code)).toBeUndefined();
  });

  it('отключился дольше двух минут — права автоматически переходят первому, кто в сети', async () => {
    const table = await Table.create(2);
    const [host, a, b] = table.clients as [Client, Client, Client];
    await a.close();
    await host.close();
    await table.settle();
    expect(b.room?.members.map((m) => m.online)).toEqual([false, false, true]);

    await table.tick(119_000);
    expect(b.room?.hostId).toBe('m1');
    await table.tick(2_000);
    expect(b.room?.hostId).toBe('m3');
    expect((await table.state()).hostOfflineSince).toBeNull();

    // прежний хост вернулся — он обычный участник
    const back = await Client.resume(table.code, host.token as string);
    table.clients.push(back);
    await table.settle();
    expect(back.room?.hostId).toBe('m3');
    expect(await back.request({ t: 'start' })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    await table.closeAll();
  });

  it('вернулся раньше двух минут — остаётся хостом', async () => {
    const table = await Table.create(1);
    const host = table.host;
    await host.close();
    await table.tick(60_000);
    const back = await Client.resume(table.code, host.token as string);
    table.clients.push(back);
    await table.tick(120_000);
    expect(back.room?.hostId).toBe('m1');
    expect((await table.state()).hostOfflineSince).toBeNull();
    await table.closeAll();
  });

  it('если в сети никого нет, права получит первый вернувшийся', async () => {
    const table = await Table.create(1);
    const [host, a] = table.clients as [Client, Client];
    await a.close();
    await host.close();
    // будильник срабатывает, но передать права некому
    await advanceClock(table.code, 5 * MINUTE);
    expect((await roomState(table.code))?.hostId).toBe('m1');

    const back = await Client.resume(table.code, a.token as string);
    table.clients.push(back);
    await table.settle();
    expect(back.room?.hostId).toBe('m2');
    await table.closeAll();
  });

  it('режим ведущего: хост не получает роль, не ходит, но видит все роли', async () => {
    const table = await Table.create(4, { hostMode: 'narrator' });
    expect(table.host.room?.members.map((m) => m.playing)).toEqual([false, true, true, true, true]);
    const game = await table.start();
    expect(game.players.map((p) => p.id)).toEqual(['m2', 'm3', 'm4', 'm5']);
    expect(table.host.game?.view.viewer).toBeNull();
    expect(table.host.game?.view.you).toBeNull();
    expect(table.host.game?.view.players.map((p) => p.role)).toEqual(game.players.map((p) => p.role));
    expect(table.host.events.filter((e) => e.type === 'roleAssigned')).toHaveLength(4);
    expect(table.host.game?.view.backstage).not.toBeNull();
    expect(await table.host.request({ t: 'night', action: { kind: 'pass' } })).toMatchObject({ ok: false, code: 'NOT_PLAYING' });
    // игроки по-прежнему видят только себя
    const guest = table.clients[1] as Client;
    expect(guest.game?.view.backstage).toBeNull();
    expect(guest.events.filter((e) => e.type === 'roleAssigned')).toHaveLength(1);
    await table.closeAll();
  });

  it('режим хоста переключается в настройках', async () => {
    const table = await Table.create(1);
    expect(table.host.room?.members[0]?.playing).toBe(true);
    await table.host.ok({ t: 'settings', patch: { hostMode: 'narrator' } });
    await table.settle();
    expect(table.host.room?.members[0]?.playing).toBe(false);
    expect(table.host.room?.settings.hostMode).toBe('narrator');
    await table.closeAll();
  });
});

describe('Настройки комнаты', () => {
  it('по умолчанию: скрытный режим, случайный стол, обсуждение 45 с, хост играет, пресет «Классика»', async () => {
    const table = await Table.create(0);
    expect(table.host.room?.settings).toMatchObject({
      hostMode: 'player',
      display: 'stealth',
      tableTheme: 'auto',
      timers: { night: null, discussion: 45, day: null, decision: null },
      composition: {
        roles: CLASSIC_ROLE_SETTINGS,
        quotas: {},
        preset: null,
        minCiviliansShare: null,
        maxKillers: 1,
        allowSoloKillerWithoutMafia: false,
      },
    });
    expect(table.host.room?.settings.rules).toMatchObject({
      votingMode: 'secret',
      revealRoleOnDeath: false,
      revealDeathCause: false,
      announceSaves: false,
      deadSeeAllRoles: false,
      doctorSelfHeal: false,
      commissionerSeesDonAsMafia: true,
      commissionerSeesManiacAsMafia: false,
      jesterWinEndsGame: true,
      mistressMode: 'red',
    });
    await table.closeAll();
  });

  it('хост меняет настройки — все видят; гость менять не может', async () => {
    const table = await Table.create(1);
    const [host, guest] = table.clients as [Client, Client];
    await host.ok({
      t: 'settings',
      patch: {
        display: 'cinema',
        timers: { night: 60 },
        rules: { votingMode: 'open', revealRoleOnDeath: true },
        composition: { roles: { maniac: { enabled: false } }, quotas: { black: { exact: 1 } }, minCiviliansShare: 0.5 },
      },
    });
    await table.settle();
    expect(guest.room?.settings).toMatchObject({
      display: 'cinema',
      tableTheme: 'auto',
      timers: { night: 60, discussion: 45, day: null, decision: null },
      composition: { roles: { maniac: { enabled: false } }, quotas: { black: { exact: 1 } }, minCiviliansShare: 0.5 },
    });
    expect(guest.room?.settings.rules).toMatchObject({ votingMode: 'open', revealRoleOnDeath: true, announceSaves: false });
    expect(await guest.request({ t: 'settings', patch: { display: 'open' } })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    await table.closeAll();
  });

  it('некорректные настройки отклоняются с объяснением', async () => {
    const table = await Table.create(0);
    const cases: [unknown, string][] = [
      [{ display: 'голограмма' }, 'Неизвестный режим показа событий'],
      [{ timers: { night: 3 } }, 'Таймер должен быть выключен или задан в секундах от 10 до 3600'],
      [{ rules: { votingMode: 'loud' } }, 'Недопустимое значение правила votingMode'],
      [{ rules: { cheats: true } }, 'Неизвестное правило: cheats'],
      [{ composition: { roles: { wizard: { enabled: true } } } }, 'Неизвестная роль: wizard'],
      [{ composition: { quotas: { black: { min: -1 } } } }, 'Квота black: значение должно быть целым числом от 0 до 20'],
      [{ composition: { minCiviliansShare: 2 } }, 'Доля Мирных жителей должна быть числом от 0 до 1'],
      [{ secret: 1 }, 'Неизвестная настройка: secret'],
    ];
    for (const [patch, message] of cases) {
      table.host.sendRaw(JSON.stringify({ t: 'settings', id: 5, patch }));
      await table.host.until(() => table.host.lastError()?.message === message, message);
      expect(table.host.lastError()).toMatchObject({ code: 'BAD_SETTINGS', re: 5 });
    }
    await table.closeAll();
  });

  it('пока игроков мало или состав не сходится, начать нельзя — и видно почему', async () => {
    const table = await Table.create(1);
    expect(table.host.room?.startIssues).toEqual(['Нужно минимум 4 игрока, а игроков 2']);
    expect(await table.host.request({ t: 'start' })).toMatchObject({ ok: false, code: 'CANNOT_START' });

    for (let i = 0; i < 4; i++) table.clients.push(await Client.join(table.code, `Ещё ${i}`));
    await table.settle();
    expect(table.host.room?.startIssues).toEqual([]);
    await table.host.ok({ t: 'settings', patch: { composition: { quotas: { black: { exact: 4 } } } } });
    await table.settle();
    expect(table.host.room?.startIssues[0]).toContain('Чёрные');
    const reply = await table.host.request({ t: 'start' });
    expect(reply).toMatchObject({ ok: false, code: 'CANNOT_START' });
    expect(reply.ok ? '' : reply.message).toContain('Не удалось собрать состав');
    await table.closeAll();
  });

  it('во время партии настройки менять нельзя', async () => {
    const table = await Table.create(3);
    await table.start();
    expect(await table.host.request({ t: 'settings', patch: { display: 'open' } })).toMatchObject({ ok: false, code: 'WRONG_STAGE' });
    expect(await table.host.request({ t: 'start' })).toMatchObject({ ok: false, code: 'WRONG_STAGE' });
    await table.closeAll();
  });
});

describe('Простой комнаты', () => {
  it('через 6 часов без активности комната удаляется, соединения закрываются', async () => {
    const table = await Table.create(1);
    const guest = table.clients[1] as Client;
    await advanceClock(table.code, 6 * HOUR + 1000);
    await guest.untilClosed();
    expect(guest.byes()[0]).toMatchObject({ code: 'ROOM_CLOSED' });
    expect(guest.closed?.code).toBe(4003);
    expect(await roomState(table.code)).toBeNull();
    expect(await storedRoom(table.code)).toBeUndefined();
    expect((await http(`/api/rooms/${table.code}`)).status).toBe(404);
  });

  it('активность откладывает удаление', async () => {
    const table = await Table.create(1);
    await skew(table.code, 5 * HOUR);
    await table.host.ok({ t: 'settings', patch: { display: 'open' } });
    // прошло 6 часов с создания, но только час с последнего действия
    await table.tick(HOUR + 1000);
    expect(await roomState(table.code)).not.toBeNull();
    // ещё пять часов тишины — теперь удаляется
    await advanceClock(table.code, 5 * HOUR);
    expect(await roomState(table.code)).toBeNull();
  });
});

describe('Ручной состав и скрытный режим', () => {
  const preset = ['mafia', 'doctor', 'civilian', 'civilian'] as const;

  it('в скрытном режиме состав, заданный хостом, видит только хост', async () => {
    const table = await Table.create(3, { settings: { composition: { preset: [...preset] } } });
    const [host, guest] = table.clients as [Client, Client];
    expect(host.room?.settings.composition.preset).toEqual(preset);
    expect(host.room?.presetHidden).toBe(false);
    expect(guest.room?.settings.composition.preset).toBeNull();
    expect(guest.room?.presetHidden).toBe(true);
    expect(guest.raw.join('\n')).not.toContain('"preset":[');

    // то же — при входе и во время партии
    const late = await Client.resume(table.code, guest.token as string);
    await guest.untilClosed();
    expect(late.room).toMatchObject({ presetHidden: true });
    expect(late.room?.settings.composition.preset).toBeNull();
    table.clients.push(late);
    await table.start();
    expect(late.room).toMatchObject({ stage: 'game', presetHidden: true });
    await table.closeAll();
  });

  it('в открытых режимах состав и так известен всем — ручной состав не скрывается', async () => {
    const table = await Table.create(3, { settings: { display: 'open', composition: { preset: [...preset] } } });
    const guest = table.clients[1] as Client;
    expect(guest.room?.settings.composition.preset).toEqual(preset);
    expect(guest.room?.presetHidden).toBe(false);
    await table.closeAll();
  });

  it('новый хост начинает видеть состав, прежний — перестаёт', async () => {
    const table = await Table.create(3, { settings: { composition: { preset: [...preset] } } });
    const [host, guest] = table.clients as [Client, Client];
    await host.ok({ t: 'transferHost', memberId: guest.memberId });
    await table.settle();
    expect(guest.room?.settings.composition.preset).toEqual(preset);
    expect(host.room?.settings.composition.preset).toBeNull();
    await table.closeAll();
  });

  it('история ролей сохраняется между партиями после возврата в лобби', async () => {
    const table = await Table.create(3);
    await table.start();
    expect(table.host.game?.matchId).toBe(1);
    const state1 = await table.state();
    expect(Object.keys(state1.roleHistory ?? {})).toHaveLength(4);
    const firstRoles = state1.game!.players.map((p) => [p.id, p.role] as const);

    await table.host.ok({ t: 'toLobby' });
    const stateLobby = await table.state();
    expect(stateLobby.roleHistory).toEqual(state1.roleHistory);

    await table.start();
    expect(table.host.game?.matchId).toBe(2);
    const state2 = await table.state();
    for (const [id, role] of firstRoles) {
      expect(state2.roleHistory?.[id]?.length).toBe(2);
      expect(state2.roleHistory?.[id]?.[0]).toBe(role);
    }
    await table.closeAll();
  });

  it('локация стола одинакова для всех игроков, меняется при auto и фиксируется хостом', async () => {
    const table = await Table.create(3);
    await table.start();
    await table.settle();
    const firstThemes = table.clients.map((c) => c.game?.tableTheme);
    expect(TABLE_THEME_IDS).toContain(firstThemes[0]);
    expect(new Set(firstThemes).size).toBe(1);

    await table.host.ok({ t: 'toLobby' });
    await table.start();
    await table.settle();
    const secondThemes = table.clients.map((c) => c.game?.tableTheme);
    expect(TABLE_THEME_IDS).toContain(secondThemes[0]);
    expect(new Set(secondThemes).size).toBe(1);
    expect(secondThemes[0]).not.toBe(firstThemes[0]);

    await table.host.ok({ t: 'toLobby' });
    await table.host.ok({ t: 'settings', patch: { tableTheme: 'marble' } });
    await table.start();
    await table.settle();
    expect(table.clients.map((c) => c.game?.tableTheme)).toEqual(['marble', 'marble', 'marble', 'marble']);
    await table.closeAll();
  });

  it('10 игроков с одного IP (один Wi-Fi) одновременно входят в комнату без ROOM_BUSY; перегрузка даёт 1013', async () => {
    const table = await Table.create(0);
    const wifiIp = '198.51.100.42';
    const joining = Array.from({ length: 10 }, async (_, i) => {
      const client = await Client.open(table.code, { 'CF-Connecting-IP': wifiIp });
      client.send({ t: 'hello', v: PROTOCOL_VERSION, name: `WiFi-${i + 1}`, password: 'пароль' });
      await client.until(() => client.memberId !== '' || client.closed !== null);
      return client;
    });
    const clients = await Promise.all(joining);
    for (const client of clients) {
      expect(client.memberId).not.toBe('');
      expect(client.closed).toBeNull();
    }
    table.clients.push(...clients);

    // Имитация перегрузки PBKDF2 с одного IP (непрогретый пароль): сервер должен закрыть сокет кодом 1013 (временная ошибка), а не 4000
    const busyIp = '198.51.100.77';
    await runInDurableObject(stubOf(table.code), (instance: Room) => {
      (instance as unknown as { authInFlight: Map<string, number> }).authInFlight.set(`ip:${busyIp}`, 8);
    });
    const extra = await Client.open(table.code, { 'CF-Connecting-IP': busyIp });
    extra.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Extra', password: 'другой-пароль' });
    await extra.untilClosed();
    expect(extra.lastError()?.code).toBe('ROOM_BUSY');
    expect(extra.closed?.code).toBe(1013);
    await table.closeAll();
  });

  it('single-flight PBKDF2: 10 одновременных входов с одного IP после сброса verifiedPasswordDigest проходят без ROOM_BUSY', async () => {
    const table = await Table.create(0);
    await runInDurableObject(stubOf(table.code), (instance: Room) => {
      (instance as unknown as { verifiedPasswordDigest: string | null }).verifiedPasswordDigest = null;
    });
    const wifiIp = '198.51.100.55';
    const sockets = await Promise.all(
      Array.from({ length: 10 }, () => Client.open(table.code, { 'CF-Connecting-IP': wifiIp })),
    );
    await Promise.all(
      sockets.map(async (client, i) => {
        client.send({ t: 'hello', v: PROTOCOL_VERSION, name: `SF-${i + 1}`, password: 'пароль' });
        await client.until(() => client.memberId !== '' || client.closed !== null);
      }),
    );
    for (const client of sockets) {
      expect(client.memberId).not.toBe('');
      expect(client.closed).toBeNull();
    }
    table.clients.push(...sockets);
    await table.closeAll();
  });

  it('POST /api/rooms с чужим Origin возвращает 403 BAD_ORIGIN с security-заголовками', async () => {
    const response = await http('/api/rooms', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Взлом', password: '123' }),
    });
    expect(response.status).toBe(403);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await response.json()).toMatchObject({ error: { code: 'BAD_ORIGIN' } });
  });

  it('сбой storage.put в alarm() перезагружает состояние из storage и пробрасывает ошибку для retry', async () => {
    const table = await Table.create(3);
    await table.host.ok({ t: 'settings', patch: { timers: { night: 20, discussion: 20, day: 20, decision: 20 } } });
    await table.start();

    await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
      const originalPut = state.storage.put.bind(state.storage);
      let threw = false;
      state.storage.put = (async (...args: unknown[]) => {
        if (!threw) {
          threw = true;
          throw new Error('simulated put failure');
        }
        return (originalPut as (...a: unknown[]) => Promise<unknown>)(...args);
      }) as typeof state.storage.put;
      try {
        await expect(instance.alarm()).rejects.toThrow('simulated put failure');
        expect(threw).toBe(true);
      } finally {
        state.storage.put = originalPut;
      }
    });
    await table.closeAll();
  });

  it('сбой storage.put при toLobby не перезаписывает реальный будильник DO на +6ч', async () => {
    const table = await Table.create(3);
    await table.host.ok({ t: 'settings', patch: { timers: { night: 20, discussion: 20, day: 20, decision: 20 } } });
    await table.start();

    let alarmBefore: number | null = null;
    let originalPut: DurableObjectStorage['put'] | null = null;
    await runInDurableObject(stubOf(table.code), async (_instance: Room, state) => {
      alarmBefore = await state.storage.getAlarm();
      expect(alarmBefore).not.toBeNull();
      originalPut = state.storage.put.bind(state.storage);
      state.storage.put = (async () => {
        throw new Error('simulated put failure on toLobby');
      }) as typeof state.storage.put;
    });
    try {
      const reply = await table.host.request({ t: 'toLobby' });
      expect(reply).toMatchObject({ ok: false, code: 'INTERNAL' });
      await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
        expect(await state.storage.getAlarm()).toBe(alarmBefore);
        expect(instance.room?.stage).toBe('game');
        expect(instance.room?.alarmAt).not.toBeNull();
      });
    } finally {
      if (originalPut) {
        await runInDurableObject(stubOf(table.code), async (_instance: Room, state) => {
          state.storage.put = originalPut!;
        });
      }
    }
    await table.closeAll();
  });

  it('HELLO_TIMEOUT закрывает висячий неавторизованный сокет кодом 1013', async () => {
    const { code } = await createRoom();
    const stale = await Client.open(code);
    await skew(code, 16_000);
    const trigger = await Client.open(code);
    await stale.untilClosed();
    expect(stale.closed?.code).toBe(1013);
    expect(stale.closed?.reason).toBe('HELLO_TIMEOUT');
    await trigger.close();
  });

  it('параллельный вход onHello + ошибки пароля + start не теряют welcome и не откатывают старт', async () => {
    const table = await Table.create(3);
    const validJoins = Array.from({ length: 4 }, async (_, i) => {
      const c = await Client.open(table.code, { 'CF-Connecting-IP': `203.0.113.${i + 1}` });
      c.send({ t: 'hello', v: PROTOCOL_VERSION, name: `Параллельный-${i + 1}`, password: 'пароль' });
      await c.until(() => c.memberId !== '' || c.closed !== null);
      return c;
    });
    const wrongJoins = Array.from({ length: 3 }, async (_, i) => {
      const c = await Client.open(table.code, { 'CF-Connecting-IP': `203.0.114.${i + 1}` });
      c.send({ t: 'hello', v: PROTOCOL_VERSION, name: `Мимо-${i + 1}`, password: 'не тот' });
      await c.untilClosed();
      return c;
    });
    const [validClients, wrongClients] = await Promise.all([Promise.all(validJoins), Promise.all(wrongJoins)]);
    for (const c of validClients) {
      expect(c.memberId).not.toBe('');
      expect(c.closed).toBeNull();
    }
    for (const c of wrongClients) {
      expect(c.lastError()?.code).toBe('WRONG_PASSWORD');
    }
    table.clients.push(...validClients);
    const saved = await storedRoom(table.code);
    expect(saved?.members).toHaveLength(table.clients.length);

    // Одновременный start хоста и неверный hello опоздавшего: start не должен откатиться или потерять рассылку game
    const lateWrong = await Client.open(table.code, { 'CF-Connecting-IP': '203.0.115.1' });
    lateWrong.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Опоздавший', password: 'не тот' });
    const startReply = table.host.request({ t: 'start' });
    const [, startRes] = await Promise.all([lateWrong.untilClosed(), startReply]);
    expect(startRes.ok).toBe(true);
    await table.settle();
    const after = await storedRoom(table.code);
    expect(after?.stage).toBe('game');
    for (const c of table.clients) {
      expect(c.game).not.toBeNull();
    }
    await table.closeAll();
  });

  it('пауза таймеров и sync при 0 онлайн: возвращение первого игрока сдвигает дедлайн и не открывает ворота', async () => {
    const table = await Table.create(3);
    await table.host.ok({ t: 'settings', patch: { timers: { night: 20, discussion: 20, day: 20, decision: 20 } } });
    await table.start();
    const tokens = table.clients.map((c) => c.token as string);
    const before = await table.state();
    expect(before.stageDeadline).not.toBeNull();
    const initialDeadline = before.stageDeadline as number;

    // Все игроки уходят в офлайн
    for (const c of table.clients) await c.close();
    table.clients = [];
    const paused = await roomState(table.code);
    expect(paused?.pausedAt).toBeTypeOf('number');

    // Время проходит дольше дедлайна: будильник НЕ должен завершить ночь
    await advanceClock(table.code, 30_000);
    const stillPaused = await roomState(table.code);
    expect(stillPaused?.step).toBe(before.step);
    expect(stillPaused?.pausedAt).toBeTypeOf('number');

    // Возвращается первый игрок: пауза снимается, дедлайн сдвигается вперёд на ~30с
    const first = await Client.resume(table.code, tokens[0]!);
    table.clients.push(first);
    const resumed = await roomState(table.code);
    expect(resumed?.pausedAt).toBeNull();
    expect((resumed?.stageDeadline as number) >= initialDeadline + 29_000).toBe(true);

    // Через 2 секунды будильник не форсирует стадию
    await advanceClock(table.code, 2_000);
    expect((await roomState(table.code))?.step).toBe(before.step);

    // Проверяем паузу в morning sync: даже если вернувшийся первый игрок уже был ready, ворота не открываются синхронно
    const second = await Client.resume(table.code, tokens[1]!);
    table.clients.push(second);
    const stepNow = (await table.state()).step;
    await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
      const r = instance.room!;
      r.sync = { kind: 'morning', ready: ['m1'], deadline: Date.now() + instance.skewMs + 10_000 };
      r.stageDeadline = null;
      await state.storage.put('room', r);
    });
    await first.close();
    await second.close();
    table.clients = [];
    const syncPaused = await roomState(table.code);
    expect(syncPaused?.pausedAt).toBeTypeOf('number');

    await advanceClock(table.code, 20_000);
    const firstAgain = await Client.resume(table.code, tokens[0]!);
    table.clients.push(firstAgain);
    const syncResumed = await roomState(table.code);
    expect(syncResumed?.sync).not.toBeNull();
    expect(syncResumed?.pausedAt).toBeNull();
    expect(syncResumed?.step).toBe(stepNow);

    await advanceClock(table.code, 2_000);
    expect((await roomState(table.code))?.sync).not.toBeNull();
    await table.closeAll();
  });

  it('RATE_LIMITED возвращает re, чтобы клиент не ждал 15с таймаута', async () => {
    const table = await Table.create(0);
    for (let i = 0; i < 40; i++) {
      table.host.send({ t: 'settings', patch: {}, id: 100 + i });
    }
    table.host.send({ t: 'settings', patch: {}, id: 777 });
    await table.host.until(() => table.host.lastError()?.re === 777);
    expect(table.host.lastError()).toMatchObject({ code: 'RATE_LIMITED', re: 777 });
    await table.closeAll();
  });

  it('уход последнего онлайн-призрака при ghostVote сохраняет pausedAt после перехода в evening/decision', async () => {
    const table = await Table.create(4);
    await table.start();
    const tokens = table.clients.map((c) => c.token as string);

    // Выбираем красного игрока как мёртвого призрака (чтобы игра не завершилась после воздержаний живых)
    const ghostId = await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
      const r = instance.room!;
      const g = r.game!;
      const deadPlayer = g.players.find((p) => p.team === 'red')!;
      deadPlayer.alive = false;
      deadPlayer.death = { round: 1, phase: 'night', cause: 'mafiaKill' };
      const livingVotes: Record<string, null> = {};
      for (const p of g.players) {
        if (p.alive) livingVotes[p.id] = null;
      }
      g.phase = 'day';
      g.night = null;
      g.pending = [];
      g.transition = null;
      g.day = {
        stage: 'vote',
        candidates: null,
        votes: livingVotes,
        silenced: [],
        protected: [],
        condemned: null,
        ghostVote: true,
        ghostVotes: {},
      };
      r.sync = null;
      r.discussion = false;
      r.stageDeadline = Date.now() + instance.skewMs + 30_000;
      r.pausedAt = null;
      await state.storage.put('room', r);
      return deadPlayer.id;
    });

    // Сначала отключаются все живые, остаётся онлайн только призрак
    const ghostClient = table.clients.find((c) => c.memberId === ghostId)!;
    for (const c of table.clients) {
      if (c.memberId !== ghostId) await c.close();
    }
    table.clients = [ghostClient];

    // Отключается последний онлайн-призрак: день резолвится в evening (sync !== null),
    // но pausedAt обязан остаться заданным (не сброшенным resolve() в null)
    await ghostClient.close();
    table.clients = [];
    const afterGhostGone = await roomState(table.code);
    expect(afterGhostGone?.sync?.kind).toBe('evening');
    expect(afterGhostGone?.pausedAt).toBeTypeOf('number');
    const syncDeadline = afterGhostGone?.sync?.deadline as number;

    // Пока 0 онлайн, будильник через 30 с не должен открывать ворота
    await advanceClock(table.code, 30_000);
    const stillPaused = await roomState(table.code);
    expect(stillPaused?.sync?.kind).toBe('evening');
    expect(stillPaused?.pausedAt).toBeTypeOf('number');

    // После возврата первого игрока пауза снимается и deadline сдвигается вперёд
    const back = await Client.resume(table.code, tokens[0]!);
    table.clients.push(back);
    const resumed = await roomState(table.code);
    expect(resumed?.pausedAt).toBeNull();
    expect((resumed?.sync?.deadline as number) >= syncDeadline + 29_000).toBe(true);
    await table.closeAll();
  });

  it('commit() не отодвигает будильник при валидном действии за <250 мс до дедлайна и передаёт права хоста при реальном сообщении', async () => {
    const table = await Table.create(3);
    await table.host.ok({ t: 'settings', patch: { timers: { night: 20, discussion: 20, day: 20, decision: 20 } } });
    await table.start();

    const deadline = (await table.state()).stageDeadline as number;
    const beforeAlarm = (await roomState(table.code))?.alarmAt as number;
    let alarmMsBefore: number | null = null;
    await runInDurableObject(stubOf(table.code), async (_instance: Room, state) => {
      alarmMsBefore = await state.storage.getAlarm();
      expect(alarmMsBefore).not.toBeNull();
    });

    // Перематываем время на 150 мс до дедлайна (next = now + 250 > deadline)
    await skew(table.code, deadline - Date.now() - 150);
    // Реальное валидное ночное действие проходит через commit() → scheduleAlarm()
    await table.clients[1]!.ok({ t: 'night', action: { kind: 'pass' } });
    await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
      expect(await state.storage.getAlarm()).toBe(alarmMsBefore);
      expect(instance.room?.alarmAt).toBe(beforeAlarm);
    });

    // Просроченная передача прав хоста: реальное сообщение онлайн-игрока переустанавливает будильник и передаёт права
    await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
      const r = instance.room!;
      r.hostOfflineSince = Date.now() + instance.skewMs - 125_000;
      r.stageDeadline = null;
      r.sync = null;
      r.alarmAt = null;
      await state.storage.put('room', r);
    });
    await table.host.close();
    table.clients = table.clients.slice(1);
    await table.clients[0]!.ok({ t: 'toLobby' });
    expect((await roomState(table.code))?.hostId).toBe(table.clients[0]!.memberId);
    await table.closeAll();
  });

  it('сбой setAlarm() после storage.put в onHello не теряет welcome/токен и не оставляет призрака', async () => {
    const table = await Table.create(2);
    await runInDurableObject(stubOf(table.code), async (_instance: Room, state) => {
      const originalSetAlarm = state.storage.setAlarm.bind(state.storage);
      let threw = false;
      state.storage.setAlarm = (async (...args: unknown[]) => {
        if (!threw) {
          threw = true;
          throw new Error('simulated setAlarm failure in onHello');
        }
        return (originalSetAlarm as (...a: unknown[]) => Promise<unknown>)(...args);
      }) as typeof state.storage.setAlarm;
    });

    const late = await Client.open(table.code, { 'CF-Connecting-IP': '203.0.113.77' });
    late.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Спасённый', password: 'пароль' });
    await late.until(() => late.memberId !== '' || late.closed !== null);
    expect(late.closed).toBeNull();
    expect(late.memberId).not.toBe('');
    expect(late.token).toBeTruthy();

    // После сбоя будильник переустанавливается на следующем действии
    await late.ok({ t: 'settings', patch: {} }).catch(() => undefined);
    await table.host.ok({ t: 'settings', patch: { timers: { night: 25 } } });
    await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
      expect(await state.storage.getAlarm()).not.toBeNull();
      expect(instance.room?.alarmAt).not.toBeNull();
      expect(instance.room?.members.some((m) => m.name === 'Спасённый')).toBe(true);
    });
    await late.close();
    await table.closeAll();
  });

  it('сбой setAlarm() после storage.put в alarm() доставляет события клиентам и пробрасывает ошибку для retry', async () => {
    const table = await Table.create(3);
    await table.host.ok({ t: 'settings', patch: { timers: { night: 20, discussion: 20, day: 20, decision: 20 } } });
    await table.start();

    const deadline = (await table.state()).stageDeadline as number;
    await skew(table.code, deadline - Date.now() + 1000);

    await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
      const originalSetAlarm = state.storage.setAlarm.bind(state.storage);
      let threw = false;
      state.storage.setAlarm = (async (...args: unknown[]) => {
        if (!threw) {
          threw = true;
          throw new Error('simulated setAlarm failure in alarm');
        }
        return (originalSetAlarm as (...a: unknown[]) => Promise<unknown>)(...args);
      }) as typeof state.storage.setAlarm;
      try {
        await expect(instance.alarm()).rejects.toThrow('simulated setAlarm failure in alarm');
        expect(threw).toBe(true);
        expect(instance.room?.stage).toBe('game');
        expect(instance.room?.sync?.kind).toBe('morning');
      } finally {
        state.storage.setAlarm = originalSetAlarm;
      }
    });

    // Клиенты получили утреннее обновление и события ночи несмотря на сбой setAlarm
    await table.host.until(() => table.host.game?.stage === 'morning', 'утро у хоста');
    expect(table.host.events.some((e) => e.type === 'dayStarted')).toBe(true);
    const stepAfterFirstAlarm = table.host.game?.step;

    // Повторный запуск alarm() от Cloudflare просто восстанавливает будильник без повторного перехода фазы
    await runInDurableObject(stubOf(table.code), async (instance: Room, state) => {
      await instance.alarm();
      expect(await state.storage.getAlarm()).not.toBeNull();
      expect(instance.room?.sync?.kind).toBe('morning');
      expect(instance.room?.step).toBe(stepAfterFirstAlarm);
    });
    await table.closeAll();
  });

  it('сбой deleteAlarm() в destroy() всё равно шлёт bye LEFT и ROOM_CLOSED', async () => {
    // 1. Выход последнего участника
    const solo = await Table.create(1);
    await runInDurableObject(stubOf(solo.code), async (_instance: Room, state) => {
      const originalDeleteAlarm = state.storage.deleteAlarm.bind(state.storage);
      state.storage.deleteAlarm = (async () => {
        throw new Error('simulated deleteAlarm failure on leave');
      }) as typeof state.storage.deleteAlarm;
      // оставляем замоканным на время следующего leave (комната всё равно удаляется)
      void originalDeleteAlarm;
    });
    solo.host.send({ t: 'leave' });
    await solo.host.untilClosed();
    expect(solo.host.closed?.code).toBe(4001);
    expect(solo.host.closed?.reason).toBe('LEFT');

    // 2. Удаление по 6-часовому простою в alarm()
    const idle = await Table.create(2);
    await skew(idle.code, LIMITS_SERVER.idleMs + 5000);
    await runInDurableObject(stubOf(idle.code), async (instance: Room, state) => {
      const originalDeleteAlarm = state.storage.deleteAlarm.bind(state.storage);
      state.storage.deleteAlarm = (async () => {
        throw new Error('simulated deleteAlarm failure on idle');
      }) as typeof state.storage.deleteAlarm;
      try {
        await instance.alarm();
        expect(instance.room).toBeNull();
      } finally {
        state.storage.deleteAlarm = originalDeleteAlarm;
      }
    });
    for (const c of idle.clients) {
      await c.untilClosed();
      expect(c.closed?.code).toBe(4003);
      expect(c.closed?.reason).toBe('ROOM_CLOSED');
    }
  });

  it('Gate.alarm() удаляет более 128 просроченных ключей чанками без RangeError', async () => {
    const gateStub = env.GATE.get(env.GATE.idFromName('test-gate-chunking'));
    await runInDurableObject(gateStub, async (instance: Gate, state) => {
      const expired = Date.now() - 25 * 60 * 60_000;
      const batch: Record<string, { start: number; count: number }> = {};
      for (let i = 0; i < 140; i++) {
        batch[`ip:198.51.100.${i}:day`] = { start: expired, count: 1 };
      }
      // Храним чанками по 128 и в тесте
      const entries = Object.entries(batch);
      await state.storage.put(Object.fromEntries(entries.slice(0, 128)));
      await state.storage.put(Object.fromEntries(entries.slice(128)));
      await instance.alarm();
      const remaining = await state.storage.list();
      expect(remaining.size).toBe(0);
    });
  });

  it('при скрытом ручном preset (stealth) не-хост получает startIssues: [], даже если состав невалиден', async () => {
    const table = await Table.create(3, {
      settings: { display: 'stealth', composition: { preset: ['mafia', 'mafia', 'mafia', 'civilian'] } },
    });
    const [host, guest] = table.clients as [Client, Client];
    expect(host.room?.startIssues.length).toBeGreaterThan(0);
    expect(guest.room?.presetHidden).toBe(true);
    expect(guest.room?.startIssues).toEqual([]);
    await table.closeAll();
  });
});
