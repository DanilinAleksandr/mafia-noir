import { describe, expect, it } from 'vitest';
import { createGame, submitNightAction, resolveNight, viewFor } from '@mafia/engine';
import type { GameEvent, RoleId } from '@mafia/engine';
import type { GameSnapshot, HostMode, ServerMessage, SettingsPatch } from '@mafia/protocol';
import { botMove, newBotMemory, seededRandom } from '../tools/bot';
import { personalScenes } from '../src/game-view';
import { Client, Table, resetRateLimit } from './harness';
import { allReady, playBots, playNight } from './play';
import { Wiretap, expectedScenes } from './wiretap';

interface Scenario {
  name: string;
  players: number;
  seed: number;
  hostMode?: HostMode;
  settings?: SettingsPatch;
}

const SCENARIOS: Scenario[] = [
  { name: '7 игроков, настройки по умолчанию', players: 7, seed: 1 },
  {
    name: '10 игроков, роли и причины смерти не раскрываются',
    players: 10,
    seed: 2,
    settings: { rules: { revealRoleOnDeath: false, revealDeathCause: false, announceSaves: false } },
  },
  {
    name: '9 игроков, ведущий-наблюдатель, открытый состав, открытое голосование, мёртвые видят всё',
    players: 9,
    seed: 3,
    hostMode: 'narrator',
    settings: { display: 'open', rules: { votingMode: 'open', deadSeeAllRoles: true } },
  },
  {
    name: '12 игроков, режим «Кино», красная Любовница, казнь Шута заканчивает игру',
    players: 12,
    seed: 4,
    settings: { display: 'cinema', rules: { mistressMode: 'red', jesterWinEndsGame: true, votingMode: 'revealAfter' } },
  },
  {
    name: '8 игроков, много нейтральных и особых ролей',
    players: 8,
    seed: 5,
    settings: { composition: { roles: {}, quotas: { neutral: { exact: 2 }, black: { exact: 2 } }, minCiviliansShare: 0, maxKillers: null } },
  },
  { name: '5 игроков, ручной состав', players: 5, seed: 6, settings: { composition: { preset: ['don', 'hunter', 'witch', 'bomber', 'civilian'] } } },
];

/** Стол на `players` участников партии (в режиме ведущего хост сидит сверх этого числа). */
function seat(scenario: Scenario): Promise<Table> {
  const others = scenario.hostMode === 'narrator' ? scenario.players : scenario.players - 1;
  return Table.create(others, { hostMode: scenario.hostMode, settings: scenario.settings });
}

describe('Полная партия ботов с прослушкой всех сообщений', () => {
  it.each(SCENARIOS)('$name', async (scenario) => {
    const table = await seat(scenario);
    const tap = new Wiretap(table);
    await tap.verify();
    await table.start();
    await tap.verify();

    const result = await playBots(table, { seed: scenario.seed, afterStep: () => tap.verify() });

    expect(tap.problems).toEqual([]);
    expect(tap.checked).toBeGreaterThan(scenario.players * 10);
    // ведущему разрешено видеть всё — и это тоже проверено; игрокам такие снимки не уходили
    if (scenario.hostMode === 'narrator') expect(tap.narratorMessages).toBeGreaterThan(20);
    else expect(tap.narratorMessages).toBe(0);
    // личные сцены (во всех режимах): проверено ровно столько, сколько положено всем игрокам
    // по журналу партии. Раньше здесь было «больше трёх», и короткие партии (seed партии
    // случаен) давали 2–3 сцены — тест падал примерно в 2% прогонов.
    const final = result.state.game;
    const display = scenario.settings?.display ?? 'stealth';
    const expectedScenesTotal = (final?.players ?? []).reduce(
      (sum, p) => sum + expectedScenes(final!, final!.log, p.id, display).length,
      0,
    );
    expect(tap.scenesChecked).toBe(expectedScenesTotal);
    // боты доиграли сами: ни разу не пришлось нажимать «дальше» за хоста
    expect(result.forced).toBe(0);
    expect(result.state.stage).toBe('finished');
    const game = result.state.game;
    expect(game?.phase).toBe('ended');
    expect(game?.players).toHaveLength(scenario.players);

    // каждый клиент дошёл до конца и видит один и тот же итог и все роли
    for (const client of table.clients) {
      expect(client.game?.stage).toBe('ended');
      expect(client.game?.view.result).toEqual(game?.result);
      expect(client.game?.view.players.map((p) => p.role)).toEqual(game?.players.map((p) => p.role));
      expect(client.events.at(-1)?.type).toBe('gameEnded');
      // номера событий у клиента идут по возрастанию, без повторов
      const ids = client.events.map((e) => e.id);
      expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
    }
    await table.closeAll();
  });

  it('с отключениями и переподключениями посреди партии', async () => {
    const table = await Table.create(8, { settings: { rules: { revealRoleOnDeath: false } } });
    const tap = new Wiretap(table);
    await table.start();
    await tap.verify();

    const random = seededRandom(77);
    let steps = 0;
    let away: { token: string; back: number } | null = null;
    let reconnects = 0;

    const result = await playBots(table, {
      seed: 7,
      afterStep: async () => {
        await tap.verify();
        steps++;
        if (away && steps >= away.back) {
          table.clients.push(await Client.resume(table.code, away.token));
          away = null;
          reconnects++;
          await tap.verify();
        } else if (!away && steps % 6 === 0) {
          // отключаем случайного игрока (не хоста — чтобы было кому нажать «дальше»)
          const candidates = table.open.filter((c) => c !== table.host);
          const victim = candidates[Math.floor(random() * candidates.length)] as Client;
          await victim.close();
          away = { token: victim.token as string, back: steps + 3 };
          await tap.verify();
        }
      },
    });

    expect(tap.problems).toEqual([]);
    expect(reconnects).toBeGreaterThan(2);
    expect(result.state.stage).toBe('finished');
    await table.closeAll();
  });

  it('несколько партий подряд в одной комнате', async () => {
    const table = await Table.create(5);
    const tap = new Wiretap(table);
    const seeds = new Set<string>();
    for (let round = 0; round < 3; round++) {
      await table.start();
      await tap.verify();
      const result = await playBots(table, { seed: 100 + round, afterStep: () => tap.verify() });
      expect(result.state.stage).toBe('finished');
      seeds.add(JSON.stringify(result.state.game?.players.map((p) => p.role)) + result.state.game?.rng);
      await resetRateLimit(table.code);
      await table.host.ok({ t: 'toLobby' });
      await tap.verify();
      expect(table.clients.every((c) => c.game === null)).toBe(true);
    }
    expect(tap.problems).toEqual([]);
    // у каждой партии свой seed
    expect(seeds.size).toBe(3);
    await table.closeAll();
  });

  it('полная партия ботов со 100% шансом «Событий города» без утечек', async () => {
    const table = await Table.create(8, {
      settings: { rules: { cityEventsChance: 100, revealRoleOnDeath: false } },
    });
    const tap = new Wiretap(table);
    await table.start();
    const result = await playBots(table, { seed: 314, afterStep: () => tap.verify() });
    expect(tap.problems).toEqual([]);
    expect(result.state.stage).toBe('finished');
    await table.closeAll();
  });
});

describe('Прослушка действительно ловит утечки', () => {
  const SET: RoleId[] = ['mafia', 'mafia', 'doctor', 'commissioner', 'civilian', 'civilian', 'civilian'];

  /** Партия после первой ночи с событиями: есть что «слить». */
  async function setup(settings: SettingsPatch = {}) {
    const table = await Table.create(SET.length - 1, {
      settings: { rules: { revealRoleOnDeath: false }, ...settings, composition: { preset: SET } },
    });
    await table.start();
    const mafia = await table.seat('mafia');
    const civilian = await table.seat('civilian', 0);
    const victim = (await table.seat('civilian', 1)).player.id;
    await mafia.client.ok({ t: 'chat', text: 'секрет мафии' });
    await playNight(table, (p) => {
      if (p.role === 'mafia') return [{ kind: 'mafiaVote', target: victim }];
      if (p.role === 'commissioner') return [{ kind: 'ability', ability: 'check', targets: [mafia.player.id] }];
      return undefined;
    });
    await allReady(table);
    const state = await table.settle();
    // жертва для проверок — мирный, который не хост (хост знает ручной состав)
    const spy = civilian.client === table.host ? (await table.seat('civilian', 2)).client : civilian.client;
    const last = [...spy.inbox].reverse().find((m): m is Extract<ServerMessage, { t: 'game' }> => m.t === 'game');
    if (!last || !state.game) throw new Error('нет сообщения для подделки');
    return { table, state, game: state.game, spy, mafia, last };
  }

  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  /** Сколько проблем находит прослушка в (возможно, подделанном) сообщении. */
  function problemsIn(ctx: Awaited<ReturnType<typeof setup>>, client: Client, message: ServerMessage): string[] {
    const tap = new Wiretap(ctx.table);
    tap.inspect(ctx.state, client, message, JSON.stringify(message));
    return tap.problems;
  }

  it('настоящие сообщения проходят проверку', async () => {
    const ctx = await setup();
    const tap = new Wiretap(ctx.table);
    await tap.verify();
    expect(tap.problems).toEqual([]);
    expect(problemsIn(ctx, ctx.spy, ctx.last)).toEqual([]);
    await ctx.table.closeAll();
  });

  it('чужая роль в списке игроков', async () => {
    const ctx = await setup();
    const leaked = copy(ctx.last);
    const target = leaked.game.view.players.find((p) => p.id === ctx.mafia.player.id);
    if (!target) throw new Error('нет игрока');
    target.role = 'mafia';
    target.team = 'black';
    const problems = problemsIn(ctx, ctx.spy, leaked);
    expect(problems.some((p) => p.includes(`видна роль игрока ${ctx.mafia.player.id}`))).toBe(true);
    expect(problems.some((p) => p.includes('скрытая роль «mafia»'))).toBe(true);
    expect(problems.some((p) => p.includes('отличается от viewFor'))).toBe(true);
    await ctx.table.closeAll();
  });

  it('полное событие вместо скрытного и событие, которое получателю не положено', async () => {
    const ctx = await setup();
    const full = (event: GameEvent) => ({
      id: event.id,
      round: event.round,
      phase: event.phase,
      type: event.type,
      actors: event.actors,
      targets: event.targets,
      data: event.data,
      redacted: false,
    });
    // смерть: мирному положен скрытный вид без убийцы
    const death = ctx.game.log.find((e) => e.type === 'death') as GameEvent;
    const withKiller = copy(ctx.last);
    withKiller.events = [full(death) as never];
    expect(problemsIn(ctx, ctx.spy, withKiller).some((p) => p.includes('отличается от проекции движка'))).toBe(true);

    // результат проверки Комиссара мирному не положен вовсе
    const checked = ctx.game.log.find((e) => e.type === 'checked') as GameEvent;
    const withCheck = copy(ctx.last);
    withCheck.events = [full(checked) as never];
    expect(problemsIn(ctx, ctx.spy, withCheck).some((p) => p.includes('отличается от проекции движка'))).toBe(true);

    // роль, названная в событии, ловится и поиском по тексту
    const assigned = ctx.game.log.find((e) => e.type === 'roleAssigned' && e.targets[0] === ctx.mafia.player.id) as GameEvent;
    const withRole = copy(ctx.last);
    withRole.events = [full(assigned) as never];
    expect(problemsIn(ctx, ctx.spy, withRole).some((p) => p.includes('скрытая роль «mafia»'))).toBe(true);
    await ctx.table.closeAll();
  });

  it('снимок, предназначенный другому игроку', async () => {
    const ctx = await setup();
    const foreign = [...ctx.mafia.client.inbox].reverse().find((m) => m.t === 'game') as ServerMessage;
    const problems = problemsIn(ctx, ctx.spy, foreign);
    expect(problems.some((p) => p.includes('предназначен другому зрителю'))).toBe(true);
    await ctx.table.closeAll();
  });

  it('чат мафии, пришедший мирному', async () => {
    const ctx = await setup();
    const chat = ctx.mafia.client.inbox.find((m) => m.t === 'chat') as ServerMessage;
    expect(problemsIn(ctx, ctx.mafia.client, chat)).toEqual([]);
    expect(problemsIn(ctx, ctx.spy, chat)).toEqual([`${ctx.spy.memberId} (chat): чат мафии получил не живой чёрный`]);
    await ctx.table.closeAll();
  });

  it('чужой токен и служебные поля', async () => {
    const ctx = await setup();
    const withToken = copy(ctx.last) as ServerMessage & { debug?: string };
    withToken.debug = ctx.mafia.client.token as string;
    expect(problemsIn(ctx, ctx.spy, withToken).some((p) => p.includes('чужой токен'))).toBe(true);

    const withState = copy(ctx.last) as ServerMessage & { debug?: unknown };
    withState.debug = { rng: ctx.game.rng };
    expect(problemsIn(ctx, ctx.spy, withState).some((p) => p.includes('служебное поле "rng"'))).toBe(true);

    const withVisibility = copy(ctx.last);
    withVisibility.events = [ctx.game.log[0] as never];
    expect(problemsIn(ctx, ctx.spy, withVisibility).some((p) => p.includes('служебное поле "visibility"'))).toBe(true);
    await ctx.table.closeAll();
  });

  it('состав партии и сцены в скрытном режиме, ручной состав в настройках', async () => {
    const ctx = await setup();
    const withComposition = copy(ctx.last);
    withComposition.game.composition = [{ role: 'mafia', count: 2 }];
    expect(problemsIn(ctx, ctx.spy, withComposition).some((p) => p.includes('состав партии показан не по режиму'))).toBe(true);

    // в скрытном режиме сцена не называет роль и не бывает сценой проверки
    const withScenes = copy(ctx.last);
    withScenes.scenes = [{ id: 9, round: 1, ability: 'check', role: 'commissioner', saved: false }];
    const sceneProblems = problemsIn(ctx, ctx.spy, withScenes);
    expect(sceneProblems.some((p) => p.includes('в скрытном режиме сцена называет роль'))).toBe(true);
    expect(sceneProblems.some((p) => p.includes('не положена получателю'))).toBe(true);

    // в «Скрытном» режиме играющий хост сам не получает ручной состав во время партии
    const hostRoom = [...ctx.table.host.inbox].reverse().find((m) => m.t === 'room') as Extract<ServerMessage, { t: 'room' }>;
    expect(problemsIn(ctx, ctx.table.host, hostRoom)).toEqual([]);
    expect(hostRoom.room.presetHidden).toBe(true);
    expect(hostRoom.room.settings.composition.preset).toBeNull();
    // прослушка по-прежнему ловит подделанный снимок с раскрытым ручным составом
    const leakedRoom = copy(hostRoom);
    leakedRoom.room.presetHidden = false;
    leakedRoom.room.settings.composition.preset = ['don', 'commissioner', 'doctor', 'civilian', 'civilian'];
    expect(problemsIn(ctx, ctx.spy, leakedRoom).some((p) => p.includes('скрытая роль'))).toBe(true);
    await ctx.table.closeAll();
  });

  it('в режиме «Кино»: чужая сцена, сцена с игроком и сцена с нападавшим', async () => {
    const ctx = await setup({ display: 'cinema' });
    // настоящая сцена: мафию проверял Комиссар — её получил только сам мафиози
    const real = ctx.mafia.client.scenes[0];
    if (!real) throw new Error('у мафии нет сцены');
    expect(real).toMatchObject({ ability: 'check', role: 'commissioner' });
    const own = [...ctx.mafia.client.inbox].reverse().find((m) => m.t === 'game' && m.scenes.length > 0) as ServerMessage;
    expect(problemsIn(ctx, ctx.mafia.client, own)).toEqual([]);

    // та же сцена, пришедшая постороннему
    const foreign = copy(ctx.last);
    foreign.scenes = [real];
    expect(problemsIn(ctx, ctx.spy, foreign).some((p) => p.includes('не положена получателю'))).toBe(true);

    // сцена, в которой назван игрок
    const withPlayer = copy(own) as Extract<ServerMessage, { t: 'game' }>;
    withPlayer.scenes = [{ ...real, actor: 'm1' } as never];
    expect(problemsIn(ctx, ctx.mafia.client, withPlayer).some((p) => p.includes('в сцене лишние поля'))).toBe(true);

    // сцена, раскрывающая нападавшего
    const withKiller = copy(ctx.last);
    withKiller.scenes = [{ id: real.id, round: 1, ability: 'kill', role: 'maniac', saved: false }];
    expect(problemsIn(ctx, ctx.spy, withKiller).some((p) => p.includes('раскрывает нападавшего'))).toBe(true);
    await ctx.table.closeAll();
  });

  it('«закулисье» и снимок ведущего, пришедшие игроку', async () => {
    const ctx = await setup();
    const withBackstage = copy(ctx.last);
    withBackstage.game.view.backstage = { nightMoves: {}, votes: {}, decision: null, lovers: [] };
    const problems = problemsIn(ctx, ctx.spy, withBackstage);
    expect(problems.some((p) => p.includes('игроку показано закулисье'))).toBe(true);
    expect(problems.some((p) => p.includes('отличается от viewFor'))).toBe(true);

    // снимок «видит всё», собранный движком для ведущего, но отправленный игроку
    const omniscient = copy(ctx.last);
    const { events: _events, ...view } = viewFor(ctx.game, null, { seeAll: true });
    omniscient.game.view = view;
    const leaked = problemsIn(ctx, ctx.spy, omniscient);
    expect(leaked.some((p) => p.includes('предназначен другому зрителю'))).toBe(true);
    expect(leaked.some((p) => p.includes('видна роль игрока'))).toBe(true);
    expect(leaked.some((p) => p.includes('игроку показано закулисье'))).toBe(true);
    await ctx.table.closeAll();
  });

  it('в партии без ведущего «видеть всё» не положено никому, даже неиграющему', async () => {
    // обычная партия: хост играет. Подделываем сообщение так, будто получатель — наблюдатель
    const ctx = await setup();
    const fake = copy(ctx.last);
    const { events: _events, ...view } = viewFor(ctx.game, ctx.spy.memberId, { seeAll: true });
    fake.game.view = view;
    expect(problemsIn(ctx, ctx.spy, fake).length).toBeGreaterThan(0);
    await ctx.table.closeAll();
  });
});

describe('Боты учитывают новые события города', () => {
  function makeSnap(state: ReturnType<typeof createGame>['state'], viewer: string, stage: GameSnapshot['stage']): GameSnapshot {
    const { events: _e, ...view } = viewFor(state, viewer);
    return {
      rev: 1,
      step: 1,
      stage,
      deadline: null,
      serverTime: Date.now(),
      display: 'stealth',
      tableTheme: 'granite',
      composition: null,
      progress: null,
      view,
    };
  }

  it('в Ночь перемирия бот-Снайпер и бот-Ведьма не тратят одноразовые атаки', () => {
    const g = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'p1', name: 'Аня', role: 'mafia' },
        { id: 'p2', name: 'Борис', role: 'sniper' },
        { id: 'p3', name: 'Вера', role: 'witch' },
        { id: 'p4', name: 'Гоша', role: 'civilian' },
      ],
      'bot-truce',
    ).state;
    g.round = 2;
    g.night!.truceNight = true;

    const sniperMem = newBotMemory();
    sniperMem.knownMafia.add('p1');
    expect(botMove(makeSnap(g, 'p2', 'night'), sniperMem, seededRandom(1))).toEqual({
      t: 'night',
      action: { kind: 'pass' },
    });

    const witchMem = newBotMemory();
    witchMem.knownMafia.add('p1');
    expect(botMove(makeSnap(g, 'p3', 'night'), witchMem, seededRandom(1))).toEqual({
      t: 'night',
      action: { kind: 'pass' },
    });
  });

  it('в Охране мэрии Комиссар не выдаёт щит известной мафии, а мафия голосует за напарника', () => {
    const g = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'p1', name: 'Аня', role: 'mafia' },
        { id: 'p2', name: 'Борис', role: 'don' },
        { id: 'p3', name: 'Вера', role: 'commissioner' },
        { id: 'p4', name: 'Гоша', role: 'civilian' },
        { id: 'p5', name: 'Даша', role: 'civilian' },
      ],
      'bot-shield',
    ).state;
    g.phase = 'day';
    g.night = null;
    g.day = {
      stage: 'vote',
      candidates: null,
      votes: {},
      silenced: [],
      protected: [],
      condemned: null,
      mode: 'shield',
    };

    const commMem = newBotMemory();
    commMem.knownMafia.add('p1');
    commMem.knownMafia.add('p2');
    commMem.knownClean.add('p4');
    expect(botMove(makeSnap(g, 'p3', 'day'), commMem, seededRandom(1))).toEqual({ t: 'vote', target: 'p4' });

    const mafiaMem = newBotMemory();
    expect(botMove(makeSnap(g, 'p1', 'day'), mafiaMem, seededRandom(1))).toEqual({ t: 'vote', target: 'p2' });
  });

  it('мирный доброволец полиции с проверкой не создаёт личную сцену с чужой ролью', () => {
    const g = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'p1', name: 'Аня', role: 'mafia' },
        { id: 'p2', name: 'Борис', role: 'civilian' },
        { id: 'p3', name: 'Вера', role: 'civilian' },
        { id: 'p4', name: 'Гоша', role: 'doctor' },
      ],
      'volunteer-scene-parity',
    ).state;
    g.night!.volunteer = 'p2';
    const submitted = submitNightAction(g, 'p2', { kind: 'ability', ability: 'check', targets: ['p1'] }).state;
    const resolved = resolveNight(submitted).state;
    const checkEvents = resolved.log.filter((e) => e.type === 'abilityUsed' && e.actors[0] === 'p2' && e.data.ability === 'check');
    expect(checkEvents).toHaveLength(1);
    for (const display of ['open', 'cinema', 'stealth'] as const) {
      expect(personalScenes(resolved, checkEvents, 'p1', display)).toEqual([]);
      expect(expectedScenes(resolved, checkEvents, 'p1', display)).toEqual([]);
    }
  });

  it('подмена целей Фокусника переносит личную сцену спасения Доктора на фактически спасённого игрока', () => {
    const g = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'doc', name: 'Доктор', role: 'doctor' },
        { id: 'mag', name: 'Фокусник', role: 'magician' },
        { id: 'maf', name: 'Мафия', role: 'mafia' },
        { id: 'a', name: 'Аня', role: 'civilian' },
        { id: 'b', name: 'Борис', role: 'civilian' },
      ],
      'swap-scene-parity',
    ).state;
    let s = submitNightAction(g, 'doc', { kind: 'ability', ability: 'heal', targets: ['a'] }).state;
    s = submitNightAction(s, 'mag', { kind: 'ability', ability: 'swap', targets: ['a', 'b'] }).state;
    // мафия тоже целится в 'a', подмена переносит и лечение, и атаку на 'b'
    s = submitNightAction(s, 'maf', { kind: 'mafiaVote', target: 'a' }).state;
    const resolved = resolveNight(s).state;
    const healEvents = resolved.log.filter((e) => e.type === 'abilityUsed' && e.actors[0] === 'doc');
    for (const display of ['stealth', 'open', 'cinema'] as const) {
      const bScenes = personalScenes(resolved, healEvents, 'b', display);
      expect(bScenes).toHaveLength(1);
      expect(bScenes[0]?.saved).toBe(true);
      expect(bScenes).toEqual(expectedScenes(resolved, healEvents, 'b', display));
      expect(personalScenes(resolved, healEvents, 'a', display)).toEqual([]);
      expect(expectedScenes(resolved, healEvents, 'a', display)).toEqual([]);
    }
  });

  it('в Полнолуние блокировка Любовницы не даёт личную сцену жертве', () => {
    const g = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'mis', name: 'Любовница', role: 'mistress' },
        { id: 'c', name: 'Комиссар', role: 'commissioner' },
        { id: 'a', name: 'Аня', role: 'civilian' },
      ],
      'fullmoon-scene-parity',
    ).state;
    g.night!.fullMoon = true;
    const s = submitNightAction(g, 'mis', { kind: 'ability', ability: 'block', targets: ['c'] }).state;
    const resolved = resolveNight(s).state;
    for (const display of ['stealth', 'open', 'cinema'] as const) {
      expect(personalScenes(resolved, resolved.log, 'c', display)).toEqual([]);
      expect(expectedScenes(resolved, resolved.log, 'c', display)).toEqual([]);
    }
  });

  it('Голос призраков: сервер ждёт онлайн-призрака, но завершает день при его отключении', async () => {
    const table = await Table.create(4, {
      settings: {
        rules: {
          cityEventsChance: 100,
          disabledCityEvents: [
            'pressLeak', 'twoAlibi', 'doorstepTracks', 'lastNote', 'openCourt', 'doubleVerdict', 'mandate',
            'amnesty', 'curfew', 'thickFog', 'precinctReport', 'threeSuspects', 'voteArchive', 'streetFootsteps',
            'twoVersions', 'morgueRumors', 'mayorShield', 'dayImmunity', 'jury', 'appeal', 'noAbstain',
            'headlineShield', 'fullMoon', 'swappedAddresses', 'truceNight', 'volunteer', 'mercyNight',
            'noVoteToday', 'bounty',
          ],
        },
        composition: { preset: ['mafia', 'civilian', 'civilian', 'civilian', 'civilian'] },
      },
    });
    await table.start();
    let victim = await table.seat('civilian', 0);
    for (let i = 1; victim.client === table.host && i < 4; i++) {
      victim = await table.seat('civilian', i);
    }
    expect(victim.client).not.toBe(table.host);
    await playNight(table, (p) => (p.role === 'mafia' ? [{ kind: 'mafiaVote', target: victim.player.id }] : undefined));
    await allReady(table);

    const aliveClients = table.open.filter((c) => c.memberId !== victim.player.id);
    for (const c of aliveClients) await c.ok({ t: 'vote', target: null });
    let st = await table.settle();
    expect(st.game?.day?.ghostVote).toBe(true);
    // День ещё не закрыт, пока онлайн-призрак не проголосовал
    expect(st.sync).toBeNull();
    expect(st.game?.phase).toBe('day');

    // Отключение призрака сразу завершает голосование
    await victim.client.close();
    st = await table.settle();
    expect(st.sync?.kind).toBe('evening');
    await table.closeAll();
  });

  it('бот-Дон подстраивается под жёлтый черновик живого напарника и ждёт его «Принять»', () => {
    const g = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'don', name: 'Дон', role: 'don' },
        { id: 'hum', name: 'Игрок', role: 'mafia' },
        { id: 'a', name: 'Аня', role: 'civilian' },
        { id: 'b', name: 'Борис', role: 'civilian' },
        { id: 'c', name: 'Вера', role: 'civilian' },
      ],
      'bot-draft-consensus',
    ).state;
    // Бот-Дон подтверждает цель 'a', затем живой напарник предлагает жёлтый черновик 'b' (confirm: false)
    let s = submitNightAction(g, 'don', { kind: 'mafiaVote', target: 'a', confirm: true }).state;
    s = submitNightAction(s, 'hum', { kind: 'mafiaVote', target: 'b', confirm: false }).state;
    const donMem = newBotMemory();
    expect(botMove(makeSnap(s, 'don', 'night'), donMem, seededRandom(1))).toEqual({
      t: 'night',
      action: { kind: 'mafiaVote', target: 'b', confirm: true },
    });
    // После того как бот-Дон подтвердил 'b', он ждёт, пока живой напарник нажмёт «Принять»
    s = submitNightAction(s, 'don', { kind: 'mafiaVote', target: 'b', confirm: true }).state;
    expect(botMove(makeSnap(s, 'don', 'night'), donMem, seededRandom(1))).toBeNull();
  });

  it('бот-Судья при «Двойном приговоре» учитывает обоих приговорённых', () => {
    const g = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'judge', name: 'Судья', role: 'judge' },
        { id: 'maf', name: 'Мафия', role: 'mafia' },
        { id: 'clean', name: 'Мирный', role: 'civilian' },
        { id: 'unk', name: 'Незнакомец', role: 'civilian' },
        { id: 'p5', name: 'Пятый', role: 'civilian' },
      ],
      'bot-judge-double',
    ).state;
    g.phase = 'day';
    g.night = null;
    g.day = {
      stage: 'vote',
      candidates: null,
      votes: {},
      silenced: [],
      protected: [],
      condemned: 'unk',
      condemnedList: ['unk', 'clean'],
      doubleVerdict: true,
    };
    g.pending = [{ kind: 'judgeVeto', playerId: 'judge', condemned: 'unk', condemnedList: ['unk', 'clean'] }];
    const mem = newBotMemory();
    mem.knownClean.add('clean');
    expect(botMove(makeSnap(g, 'judge', 'decision'), mem, seededRandom(1))).toEqual({
      t: 'decision',
      decision: { kind: 'judgeVeto', veto: true },
    });

    // Если среди двоих есть известная мафия — вето не ставим
    g.day.condemned = 'maf';
    g.day.condemnedList = ['maf', 'clean'];
    g.pending = [{ kind: 'judgeVeto', playerId: 'judge', condemned: 'maf', condemnedList: ['maf', 'clean'] }];
    mem.knownMafia.add('maf');
    expect(botMove(makeSnap(g, 'judge', 'decision'), mem, seededRandom(1))).toEqual({
      t: 'decision',
      decision: { kind: 'judgeVeto', veto: false },
    });
  });

  it('одинокий бот-Консильери делает только один выбор; бот-Дон избегает отравленную цель', () => {
    const gSolo = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'c', name: 'Консильери', role: 'consigliere' },
        { id: 'd', name: 'Доктор', role: 'doctor' },
        { id: 'p3', name: 'Третий', role: 'civilian' },
        { id: 'p4', name: 'Четвёртый', role: 'civilian' },
        { id: 'p5', name: 'Пятый', role: 'civilian' },
      ],
      'bot-solo-cons',
    ).state;
    const soloMem = newBotMemory();
    const move1 = botMove(makeSnap(gSolo, 'c', 'night'), soloMem, seededRandom(1));
    expect(move1?.t).toBe('night');
    if (move1?.t === 'night') {
      expect(move1.action.kind).toBe('mafiaVote');
      const after = submitNightAction(gSolo, 'c', move1.action).state;
      // после выбора убийства разведка уже закрыта — бот ничего дополнительно не шлёт
      expect(botMove(makeSnap(after, 'c', 'night'), soloMem, seededRandom(1))).toBeNull();
    }

    const gPoison = createGame(
      { rules: { cityEventsChance: 0 } },
      [
        { id: 'don', name: 'Дон', role: 'don' },
        { id: 'poi', name: 'Отравитель', role: 'poisoner' },
        { id: 'comm', name: 'Комиссар', role: 'commissioner' },
        { id: 'p4', name: 'Четвёртый', role: 'civilian' },
        { id: 'p5', name: 'Пятый', role: 'civilian' },
      ],
      'bot-poison-skip',
    ).state;
    const afterPoison = submitNightAction(gPoison, 'poi', { kind: 'ability', ability: 'poison', targets: ['comm'] }).state;
    const donMem = newBotMemory();
    donMem.knownRoles.set('comm', 'commissioner');
    const donMove = botMove(makeSnap(afterPoison, 'don', 'night'), donMem, seededRandom(2));
    expect(donMove?.t).toBe('night');
    if (donMove?.t === 'night' && donMove.action.kind === 'mafiaVote') {
      expect(donMove.action.target).not.toBe('comm');
    }
  });

  it('12-партийный стресс-тест Wiretap с разными сидами, режимами и событиями города', async () => {
    const displays = ['stealth', 'open', 'cinema'] as const;
    for (let i = 0; i < 12; i++) {
      const players = 5 + (i % 8); // 5..12
      const hostMode: HostMode = i % 3 === 0 ? 'narrator' : 'player';
      const display = displays[i % 3]!;
      const table = await Table.create(hostMode === 'narrator' ? players : players - 1, {
        hostMode,
        settings: {
          display,
          composition: { roles: {}, maxKillers: 'auto' },
          rules: {
            cityEventsChance: 100,
            revealRoleOnDeath: i % 2 === 0,
            revealDeathCause: i % 2 === 1,
            announceSaves: i % 2 === 0,
            mistressMode: i % 2 === 0 ? 'red' : 'neutral',
            votingMode: (['secret', 'revealAfter', 'open'] as const)[i % 3],
          },
        },
      });
      const tap = new Wiretap(table);
      await table.start();
      await tap.verify();
      const result = await playBots(table, { seed: 500 + i, afterStep: () => tap.verify() });
      expect(tap.problems, `stress game #${i} (${players}p, ${display}, ${hostMode})`).toEqual([]);
      expect(result.forced, `stress game #${i} forced steps`).toBe(0);
      expect(result.state.stage).toBe('finished');
      await table.closeAll();
    }
  }, 60_000);
});
