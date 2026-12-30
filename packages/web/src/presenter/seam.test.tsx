/**
 * Клиентский инвариантный фаззер (стык Engine → scenes → Presenter → digest → describe → React UI).
 *
 * Проверяет:
 *   1. Все 30 событий города в `describeCityEvent` и дедупликацию личных строк в `TableMorningScene`.
 *   2. 100 случайных партий через полный конвейер данных (`Engine → personalScenes → Presenter → digest → describe`).
 *   3. 20 случайных партий с реальным рендером React-компонентов: `TableMorningScene`, `VerdictScene`,
 *      `Journal`, `NightPanel`, `DiscussionPanel`, `VotePanel`, `DecisionPanel`, `FinalPanel`.
 */
import {
  CITY_EVENTS,
  CITY_EVENT_IDS,
  ROLE_IDS,
  castVote,
  createGame,
  currentDecision,
  findAbility,
  nightOptions,
  projectEvents,
  resolveNight,
  resolvePendingDefault,
  resolveVote,
  submitDecision,
  submitNightAction,
  viewFor,
} from '@mafia/engine';
import type { AbilityId, CityEventId, GameEvent, GameState, PlayerId, RoleId, Rules, ViewEvent } from '@mafia/engine';
import type { DisplayMode, GameSnapshot, GameStage, Scene } from '@mafia/protocol';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Journal } from '../components/Journal';
import { t } from '../i18n';
import { describeBeat, describeCityEvent, describeEvent } from '../lib/describe';
import TableMorningScene from '../scenes/morning/TableMorningScene';
import { DiscussionPanel, VotePanel } from '../screens/game/DayPanels';
import { DecisionPanel } from '../screens/game/DecisionPanel';
import { FinalPanel } from '../screens/game/FinalPanel';
import { GameScreen } from '../screens/game/GameScreen';
import { NightPanel } from '../screens/game/NightPanel';
import { getPrefs } from '../settings/prefs';
import { renderWith, storeWith } from '../test/fixtures';
import { type Beat, type Report } from './digest';
import { Presenter } from './presenter';
import { renderers } from './renderers';

// ───────────────────────────── вспомогательные проверки ─────────────────────────────

const LONE_QUESTION_RE = /(?:^|[\s:«(])\?(?:$|[\s.,»)])/;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const RUSSIAN_NAMES = [
  'Аня',
  'Борис',
  'Вера',
  'Гоша',
  'Даша',
  'Егор',
  'Женя',
  'Илья',
  'Кира',
  'Лев',
  'Мила',
  'Ник',
  'Оля',
  '🕵️ Паша',
];

function findBadToken(text: string): string | null {
  if (text.includes('undefined')) return 'undefined';
  if (text.includes('NaN')) return 'NaN';
  if (text.includes('[object Object]')) return '[object Object]';
  if (LONE_QUESTION_RE.test(text)) return 'lone "?"';
  if (LONE_SURROGATE_RE.test(text)) return 'lone UTF-16 surrogate';
  return null;
}

function assertCleanText(text: string, context: string): void {
  const bad = findBadToken(text);
  if (bad) {
    throw new Error(`Обнаружен недопустимый токен (${bad}) в [${context}]: "${text.slice(0, 260)}"`);
  }
}

/** Детерминированный генератор (mulberry32). */
function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length)]!;
}

function shuffle<T>(rng: () => number, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// ───────────────────── локальная копия server/src/game-view.ts ─────────────────────

const STEALTH_HIDDEN_ABILITIES: readonly AbilityId[] = ['check', 'investigate', 'scout', 'compare', 'stay', 'swap'];
const NO_SCENE_ABILITIES: readonly AbilityId[] = ['poison', 'douse'];
const STEALTH_SAVE_ONLY_ABILITIES: readonly AbilityId[] = ['heal', 'potionHeal', 'guard', 'bless', 'cover'];
const NO_REDIRECT_ABILITIES: readonly AbilityId[] = ['link', 'block', 'swap', 'ignite'];

function citySwapForRound(log: readonly GameEvent[], round: number): (id: PlayerId) => PlayerId {
  const citySwapMap = new Map<PlayerId, PlayerId>();
  for (const e of log) {
    if (e.round !== round || e.phase !== 'night') continue;
    if (e.type === 'addressesSwapped' && e.targets.length >= 2) {
      const [a, b] = e.targets as [PlayerId, PlayerId];
      citySwapMap.set(a, b);
      citySwapMap.set(b, a);
    }
  }
  if (citySwapMap.size === 0) return (id) => id;
  return (id) => citySwapMap.get(id) ?? id;
}

function redirectForRound(log: readonly GameEvent[], round: number): (id: PlayerId) => PlayerId {
  const magicianSwaps: [PlayerId, PlayerId][] = [];
  const citySwap = citySwapForRound(log, round);
  for (const e of log) {
    if (e.round !== round || e.phase !== 'night') continue;
    if (e.type === 'swapped' && e.targets.length >= 2) {
      const [a, b] = e.targets as [PlayerId, PlayerId];
      magicianSwaps.push([a, b]);
    }
  }
  if (magicianSwaps.length === 0) return citySwap;
  return (id) => {
    let cur = id;
    for (const [a, b] of magicianSwaps) {
      if (cur === a) cur = b;
      else if (cur === b) cur = a;
    }
    return citySwap(cur);
  };
}

function mirrorPersonalScenes(
  game: GameState,
  events: readonly GameEvent[],
  playerId: PlayerId,
  display: DisplayMode,
): Scene[] {
  const scenes: Scene[] = [];
  const redirectByRound = new Map<number, (id: PlayerId) => PlayerId>();
  const citySwapByRound = new Map<number, (id: PlayerId) => PlayerId>();
  const redirectOf = (round: number) => {
    let fn = redirectByRound.get(round);
    if (!fn) {
      fn = redirectForRound(game.log, round);
      redirectByRound.set(round, fn);
    }
    return fn;
  };
  const citySwapOf = (round: number) => {
    let fn = citySwapByRound.get(round);
    if (!fn) {
      fn = citySwapForRound(game.log, round);
      citySwapByRound.set(round, fn);
    }
    return fn;
  };
  for (const event of events) {
    if (event.type !== 'abilityUsed') continue;
    const actorId = event.actors[0];
    if (actorId === undefined || actorId === playerId) continue;
    const actor = game.players.find((p) => p.id === actorId);
    const ability = actor ? findAbility(actor.role, event.data.ability) : undefined;
    if (!actor || !ability || ability.step === 'attack' || !ability.visit || NO_SCENE_ABILITIES.includes(ability.id)) continue;
    const effectiveTargets = NO_REDIRECT_ABILITIES.includes(ability.id)
      ? event.targets
      : ability.id === 'block'
        ? event.targets.map(citySwapOf(event.round))
        : event.targets.map(redirectOf(event.round));
    if (!effectiveTargets.includes(playerId)) continue;
    if (ability.id === 'silence') {
      const diedThatNight = game.log.some(
        (e) => e.type === 'death' && e.phase === 'night' && e.round === event.round && e.targets.includes(playerId),
      );
      if (diedThatNight) continue;
    }
    const hideRoles = display !== 'cinema';
    if (hideRoles && STEALTH_HIDDEN_ABILITIES.includes(ability.id)) continue;
    const saved = game.log.some((e) => {
      if (e.type !== 'saved' || e.round !== event.round || e.phase !== 'night' || e.actors[0] !== actorId) return false;
      const actualTarget = e.data.publicTarget ?? e.targets[0];
      return actualTarget === playerId;
    });
    if (hideRoles && STEALTH_SAVE_ONLY_ABILITIES.includes(ability.id) && !saved) continue;
    scenes.push({
      id: event.id,
      round: event.round,
      ability: event.data.ability,
      role: hideRoles ? null : actor.role,
      saved,
    });
  }
  return scenes;
}

// ────────────────────────── прогон случайной партии ──────────────────────────

function makeSnapshot(
  state: GameState,
  viewer: PlayerId | null,
  stage: GameStage,
  display: DisplayMode,
  step: number,
  seeAll = false,
): GameSnapshot {
  const { events: _events, ...view } = viewFor(state, viewer, { seeAll });
  return {
    rev: step,
    step,
    matchId: 1,
    stage,
    deadline: null,
    serverTime: 1_700_000_000_000,
    display,
    tableTheme: 'granite',
    composition: null,
    progress:
      stage === 'night' || stage === 'day'
        ? { done: 1, total: Math.max(1, state.players.filter((p) => p.alive).length) }
        : null,
    view,
  };
}

function buildRolesForGame(index: number, rng: () => number): RoleId[] {
  const count = 8 + (index % 5); // 8..12 игроков
  const roles: RoleId[] = ['don', 'mafia', 'commissioner', 'doctor'];
  // Гарантируем, что каждая из 29 ролей гарантированно попадёт в пул на первых же играх
  const rotStart = (index * 5) % ROLE_IDS.length;
  for (let k = 0; roles.length < count - 1; k++) {
    const candidate = ROLE_IDS[(rotStart + k) % ROLE_IDS.length]!;
    if (roles.includes(candidate)) continue;
    roles.push(candidate);
  }
  roles.push(rng() < 0.5 ? 'civilian' : pick(rng, ROLE_IDS));
  return shuffle(rng, roles);
}

function rulesForGame(index: number): Partial<Rules> {
  return {
    cityEventsChance: 100,
    announceSaves: index % 2 === 0,
    revealRoleOnDeath: index % 3 !== 0,
    revealDeathCause: index % 2 === 0,
    mistressMode: (['red', 'neutral'] as const)[index % 2],
    votingMode: (['secret', 'revealAfter', 'open'] as const)[index % 3],
  };
}

function resolveAllPending(state: GameState, rng: () => number, onDecision?: (s: GameState, actor: PlayerId) => void): GameState {
  let s = state;
  let guard = 0;
  while (s.pending.length > 0 && s.phase !== 'ended' && guard++ < 25) {
    const dec = currentDecision(s);
    if (!dec) {
      s = resolvePendingDefault(s).state;
      continue;
    }
    onDecision?.(s, dec.playerId);
    if (dec.kind === 'judgeVeto') {
      s = submitDecision(s, dec.playerId, { kind: 'judgeVeto', veto: rng() < 0.5 }).state;
    } else if (dec.kind === 'hunterShot') {
      const choice = dec.options.length > 0 && rng() < 0.7 ? pick(rng, dec.options) : null;
      s = submitDecision(s, dec.playerId, { kind: 'hunterShot', target: choice }).state;
    } else if (dec.kind === 'bomberBlast') {
      const choice = dec.options.length > 0 ? pick(rng, dec.options) : null;
      s = choice ? submitDecision(s, dec.playerId, { kind: 'bomberBlast', target: choice }).state : resolvePendingDefault(s).state;
    } else {
      s = resolvePendingDefault(s).state;
    }
  }
  return s;
}

function playRandomNight(state: GameState, rng: () => number): GameState {
  let s = state;
  for (const p of s.players) {
    if (!p.alive) continue;
    const opts = nightOptions(s, p.id);
    if (!opts) continue;
    if (opts.mafiaVote) {
      const target = opts.mafiaVote.candidates.length > 0 && rng() < 0.85 ? pick(rng, opts.mafiaVote.candidates) : null;
      s = submitNightAction(s, p.id, { kind: 'mafiaVote', target }).state;
    }
    if (opts.abilities.length > 0) {
      const useAbility = rng() < 0.85;
      if (useAbility) {
        const ab = pick(rng, opts.abilities);
        if (ab.targets === 1 && ab.candidates.length >= 1) {
          s = submitNightAction(s, p.id, { kind: 'ability', ability: ab.id, targets: [pick(rng, ab.candidates)] }).state;
        } else if (ab.targets === 2 && ab.candidates.length >= 2) {
          const pool = shuffle(rng, ab.candidates);
          s = submitNightAction(s, p.id, { kind: 'ability', ability: ab.id, targets: [pool[0]!, pool[1]!] }).state;
        } else if (!opts.mafiaVote) {
          s = submitNightAction(s, p.id, { kind: 'pass' }).state;
        }
      } else if (!opts.mafiaVote) {
        s = submitNightAction(s, p.id, { kind: 'pass' }).state;
      }
    } else if (!opts.mafiaVote) {
      s = submitNightAction(s, p.id, { kind: 'pass' }).state;
    }
  }
  return resolveNight(s).state;
}

function playRandomDayVote(state: GameState, rng: () => number): GameState {
  let s = state;
  const allowAbstain = s.day?.allowAbstain !== false;
  const mode = rng(); // иногда все воздерживаются или 0 кликов, чаще обычное голосование
  const voters = s.players.filter((p) => {
    if (s.day?.ghostVote && !p.alive) return true;
    if (!p.alive) return false;
    if (s.day?.bannedVoter === p.id) return false;
    if (s.day?.allowedVoters && !s.day.allowedVoters.includes(p.id)) return false;
    return true;
  });
  for (const p of voters) {
    const candidates = (s.day?.candidates ?? s.players.filter((x) => x.alive).map((x) => x.id)).filter(
      (id) => (id !== p.id || !p.alive) && !s.day?.immune?.includes(id),
    );
    if (mode < 0.08 && allowAbstain) {
      continue; // проверка 0 кликов
    }
    if (mode < 0.16 && allowAbstain) {
      s = castVote(s, p.id, null).state; // проверка явного воздержания
      continue;
    }
    if (candidates.length > 0 && (rng() < 0.85 || !allowAbstain)) {
      s = castVote(s, p.id, pick(rng, candidates)).state;
    } else if (allowAbstain) {
      s = castVote(s, p.id, null).state;
    }
  }
  return resolveVote(s).state;
}

function nameOf(state: GameState): (id: PlayerId) => string {
  const map = new Map(state.players.map((p) => [p.id, p.name]));
  return (id) => map.get(id) ?? id;
}

function checkBeatsAndEvents(report: Report, events: readonly ViewEvent[], name: (id: PlayerId) => string, ctx: string): void {
  for (const beat of report.public) {
    const line = describeBeat(beat, name);
    if (line) assertCleanText(line.text, `${ctx}/pub:${beat.kind}`);
  }
  for (const beat of report.private) {
    const line = describeBeat(beat, name);
    if (line) assertCleanText(line.text, `${ctx}/priv:${beat.kind}`);
  }
  for (const ev of events) {
    const line = describeEvent(ev, name);
    if (line) assertCleanText(line.text, `${ctx}/ev:${ev.type}`);
  }
}

afterEach(() => {
  cleanup();
});

// ───────────────────── 1. Каталог событий и дедупликация ─────────────────────

describe('Каталог событий города и дедупликация TableMorningScene', () => {
  it('все 30 событий города дают непустой чистый текст без битых подстановок', () => {
    const name = (id: PlayerId) => ({ p1: 'Аня', p2: 'Борис', p3: 'Вера' })[id] ?? id;
    for (const id of CITY_EVENT_IDS) {
      const variants: { targets: PlayerId[]; data: { role?: RoleId; roles?: [RoleId, RoleId]; count?: number; flag?: boolean; bonus?: boolean } }[] = [
        { targets: ['p1', 'p2', 'p3'], data: { role: 'doctor', roles: ['commissioner', 'don'], count: 2, flag: true } },
      ];
      if (id === 'pressLeak') variants.push({ targets: [], data: { role: 'mafia', bonus: true } });
      if (id === 'doorstepTracks' || id === 'voteArchive') variants.push({ targets: ['p2'], data: { flag: false } });
      if (id === 'streetFootsteps' || id === 'precinctReport') {
        variants.push({ targets: [], data: { count: 0 } });
        variants.push({ targets: [], data: { count: 1 } });
        variants.push({ targets: [], data: { count: 5 } });
      }
      for (const v of variants) {
        const text = describeCityEvent(id as CityEventId, v.targets, v.data, name);
        expect(text.trim().length, `cityEvent ${id}`).toBeGreaterThan(0);
        assertCleanText(text, `cityEvent:${id}`);
      }
    }
  });

  it('TableMorningScene убирает дублирующиеся личные строки (block, link, cover, silence и 2 одинаковых saved)', () => {
    const players = ['commissioner', 'mafia', 'doctor', 'lawyer', 'mistress', 'civilian'].map((role, i) => ({
      id: `p${i + 1}`,
      name: RUSSIAN_NAMES[i]!,
      role: role as RoleId,
    }));
    const state = createGame({}, players, 'dedup-seed').state;
    const view = makeSnapshot(state, 'p1', 'morning', 'cinema', 2).view;
    const report: Report = {
      public: [{ kind: 'quietNight' }, { kind: 'silenced', player: 'p1' }],
      private: [
        { kind: 'blockedMe' },
        { kind: 'scene', scene: { id: 1, round: 1, ability: 'block', role: 'mistress', saved: false } },
        { kind: 'lovers', targets: ['p1', 'p2'] },
        { kind: 'scene', scene: { id: 2, round: 1, ability: 'link', role: 'cupid', saved: false } },
        { kind: 'covered', target: 'p1' },
        { kind: 'scene', scene: { id: 3, round: 1, ability: 'cover', role: 'lawyer', saved: false } },
        { kind: 'scene', scene: { id: 4, round: 1, ability: 'silence', role: 'blackmailer', saved: false } },
        { kind: 'scene', scene: { id: 5, round: 1, ability: 'heal', role: 'doctor', saved: true } },
        { kind: 'scene', scene: { id: 6, round: 1, ability: 'heal', role: 'doctor', saved: true } },
        { kind: 'checked', target: 'p2', isMafia: true },
      ],
    };

    const { container } = render(
      <TableMorningScene
        presentation={{ id: 1, kind: 'nightReport', round: 1, step: 2, report }}
        view={view}
        name={nameOf(state)}
        display="cinema"
        prefs={getPrefs()}
        quality="reduced"
        live
        onComplete={() => {}}
      />,
    );

    const items = Array.from(container.querySelectorAll('ul li')).map((el) => el.textContent ?? '');
    expect(items.length).toBeGreaterThan(0);
    // Каждая строка уникальна
    expect(new Set(items).size).toBe(items.length);
    // Ожидаем ровно 5 уникальных строк: blockedMe, lovers, covered, heal(saved), checked
    expect(items).toHaveLength(5);
    expect(items.some((s) => s.includes('заблокировали'))).toBe(true);
    expect(items.some((s) => s.includes('Купидон'))).toBe(true);
    expect(items.some((s) => s.includes('Адвокат'))).toBe(true);
    expect(items.some((s) => s.includes('МАФИЯ'))).toBe(true);
    // Сцена silence не дублирует публичный плаш-бейдж
    expect(items.some((s) => s.includes('заставили замолчать'))).toBe(false);
    // Публичный бейдж немоты показан
    expect(container.textContent).toContain(t.game.morning.silenced('Аня'));
  });
});

// ───────────────────── 2. Фаззер конвейера данных (250 партий) ─────────────────────

describe('Инвариантный фаззер стыка данных (250 партий)', () => {
  it('Engine → personalScenes → Presenter → digest → describe работает без битых токенов и утечек cityEvent в вечер', () => {
    const rng = createMulberry32(0x5ea1f00d);
    const seenRoles = new Set<RoleId>();
    const seenEvents = new Set<CityEventId>();
    const displays: DisplayMode[] = ['stealth', 'open', 'cinema'];
    let checkedReports = 0;

    for (let g = 0; g < 250; g++) {
      const roles = buildRolesForGame(g, rng);
      roles.forEach((r) => seenRoles.add(r));
      const display = displays[g % 3]!;
      const players = roles.map((role, i) => ({ id: `p${i + 1}`, name: RUSSIAN_NAMES[i] ?? `Игрок ${i + 1}`, role }));
      let state = createGame({ rules: rulesForGame(g) }, players, `seam-data-${g}`).state;
      const name = nameOf(state);
      const presenters = new Map<PlayerId, Presenter>();
      for (const p of state.players) presenters.set(p.id, new Presenter());
      let step = 1;
      let rounds = 0;

      const inspectStage = (stage: GameStage) => {
        for (const p of state.players) {
          const snap = makeSnapshot(state, p.id, stage, display, step);
          const events = projectEvents(state, state.log, p.id);
          const scenes = mirrorPersonalScenes(state, state.log, p.id, display);
          const pres = presenters.get(p.id)!;
          pres.update({
            game: snap,
            events,
            scenes,
            fresh: [],
            initial: step === 1,
            readyStep: -1,
            narrator: false,
            roleSeen: true,
          });
          while (pres.current) {
            const cur = pres.current;
            if (cur.kind === 'nightReport' || cur.kind === 'verdict') {
              checkBeatsAndEvents(cur.report, events, name, `g${g}/r${state.round}/${stage}/${p.id}`);
              if (cur.kind === 'verdict') {
                expect(cur.report.public.some((b) => b.kind === 'cityEvent')).toBe(false);
              }
              checkedReports++;
            }
            pres.complete(cur.id);
          }
        }
      };

      while (state.phase !== 'ended' && rounds++ < 14) {
        // Ночь → утро
        state = playRandomNight(state, rng);
        state = resolveAllPending(state, rng);
        for (const e of state.log) {
          if (e.type === 'cityEvent' && e.data.eventId) seenEvents.add(e.data.eventId);
        }
        step++;
        if (state.phase === 'ended') {
          inspectStage('ended');
          break;
        }
        inspectStage('morning');

        // День → голосование (с возможным переголосованием) → вечер
        let voteGuard = 0;
        while (state.phase === 'day' && voteGuard++ < 3) {
          state = playRandomDayVote(state, rng);
          state = resolveAllPending(state, rng);
        }
        step++;
        if (state.phase === 'ended') {
          inspectStage('ended');
          break;
        }
        inspectStage('evening');
      }
    }

    expect(seenRoles.size).toBe(ROLE_IDS.length);
    expect(seenEvents.size).toBeGreaterThanOrEqual(20);
    expect(checkedReports).toBeGreaterThan(500);
  }, 45_000);
});

// ───────────────────── 3. Фаззер React DOM (30 партий) ─────────────────────

describe('Инвариантный фаззер React DOM (30 партий)', () => {
  it('реальные сцены и панели рендерятся без исключений, битых токенов и дублей', () => {
    const rng = createMulberry32(0xd00d1e20);
    const seenRoles = new Set<RoleId>();
    const seenStages = new Set<string>();
    const displays: DisplayMode[] = ['stealth', 'open', 'cinema'];
    const prefs = getPrefs();
    let morningRenders = 0;
    let verdictRenders = 0;
    let decisionRenders = 0;

    for (let g = 0; g < 30; g++) {
      const roles = buildRolesForGame(g, rng);
      roles.forEach((r) => seenRoles.add(r));
      const display = displays[g % 3]!;
      const players = roles.map((role, i) => ({ id: `p${i + 1}`, name: RUSSIAN_NAMES[i] ?? `Игрок ${i + 1}`, role }));
      let state = createGame({ rules: rulesForGame(g) }, players, `seam-dom-${g}`).state;
      const name = nameOf(state);
      let step = 1;
      let rounds = 0;

      while (state.phase !== 'ended' && rounds++ < 10) {
        // Рендерим NightPanel для 2 игроков на первой ночи (и 1 на последующих)
        const nightSample = rounds === 1 ? state.players.filter((p) => p.alive).slice(0, 3) : state.players.filter((p) => p.alive).slice(0, 1);
        for (const p of nightSample) {
          const snap = makeSnapshot(state, p.id, 'night', display, step);
          const events = projectEvents(state, state.log, p.id);
          const store = storeWith({ game: snap, events, memberId: p.id });
          const { container, unmount } = renderWith(store, <NightPanel />);
          assertCleanText(container.textContent ?? '', `g${g}/r${state.round}/NightPanel/${p.id}`);
          seenStages.add('night');
          unmount();
        }

        // Ночь → отложенное решение → утро
        state = playRandomNight(state, rng);
        state = resolveAllPending(state, rng, (decState, actor) => {
          const snap = makeSnapshot(decState, actor, 'decision', display, step);
          const events = projectEvents(decState, decState.log, actor);
          const store = storeWith({ game: snap, events, memberId: actor });
          const { container, unmount } = renderWith(store, <DecisionPanel />);
          assertCleanText(container.textContent ?? '', `g${g}/r${decState.round}/DecisionPanel/${actor}`);
          decisionRenders++;
          seenStages.add('decision');
          unmount();
        });
        step++;

        if (state.phase !== 'ended') {
          // Утро: собираем презентацию через Presenter, выбираем интересных игроков (погибшие, немые, живые)
          const eventsByPlayer = new Map<PlayerId, ViewEvent[]>();
          const reportByPlayer = new Map<PlayerId, Report>();
          for (const p of state.players) {
            const events = projectEvents(state, state.log, p.id);
            const scenes = mirrorPersonalScenes(state, state.log, p.id, display);
            const snap = makeSnapshot(state, p.id, 'morning', display, step);
            const pres = new Presenter();
            pres.update({ game: snap, events, scenes, fresh: [], initial: false, readyStep: -1, narrator: false, roleSeen: true });
            const cur = pres.current;
            if (cur?.kind === 'nightReport') {
              eventsByPlayer.set(p.id, events);
              reportByPlayer.set(p.id, cur.report);
            }
          }

          const sampleIds = new Set<PlayerId>();
          for (const [id, rep] of reportByPlayer) {
            const died = rep.public.some((b) => b.kind === 'death' && b.player === id);
            const sil = rep.public.some((b) => b.kind === 'silenced' && b.player === id);
            if (died || sil || rep.private.length > 0) sampleIds.add(id);
            if (sampleIds.size >= 3) break;
          }
          if (sampleIds.size === 0 && state.players[0]) sampleIds.add(state.players[0].id);

          for (const id of sampleIds) {
            const report = reportByPlayer.get(id);
            if (!report) continue;
            const snap = makeSnapshot(state, id, 'morning', display, step);
            const { container, unmount } = render(
              <TableMorningScene
                presentation={{ id: 1, kind: 'nightReport', round: state.round, step, report }}
                view={snap.view}
                name={name}
                display={display}
                prefs={prefs}
                quality="reduced"
                live
                onComplete={() => {}}
              />,
            );
            const txt = container.textContent ?? '';
            assertCleanText(txt, `g${g}/r${state.round}/TableMorningScene/${id}`);

            const deaths = report.public.filter((b): b is Extract<Beat, { kind: 'death' }> => b.kind === 'death');
            for (const d of deaths) {
              expect(txt).toContain(name(d.player));
            }
            if (deaths.length === 0) {
              expect(txt).toContain(t.game.morning.nobodyDied);
            }
            if (report.public.some((b) => b.kind === 'saved')) {
              expect(screen.getAllByTestId('public-save-banner')).toHaveLength(1);
            }
            for (const s of report.public.filter((b): b is Extract<Beat, { kind: 'silenced' }> => b.kind === 'silenced')) {
              expect(txt).toContain(name(s.player));
            }
            if (report.public.some((b) => b.kind === 'addressesSwapped')) {
              expect(txt).toContain('перепутали адреса');
            }
            const cityEvs = report.public.filter((b): b is Extract<Beat, { kind: 'cityEvent' }> => b.kind === 'cityEvent');
            if (cityEvs.length > 0) {
              const cards = screen.getAllByTestId('city-event-card');
              expect(cards).toHaveLength(cityEvs.length);
              for (const ev of cityEvs) {
                expect(txt).toContain(CITY_EVENTS[ev.eventId].name);
              }
            }
            const iDiedTonight = deaths.some((d) => d.player === id);
            if (iDiedTonight) {
              expect(screen.getByTestId('died-tonight-banner')).toBeInTheDocument();
              expect(txt).not.toContain(t.game.morning.privateTitle);
            } else {
              const privItems = Array.from(container.querySelectorAll('ul li')).map((el) => el.textContent ?? '');
              expect(new Set(privItems).size).toBe(privItems.length);
            }
            morningRenders++;
            seenStages.add('morning');
            unmount();
          }

          // Обсуждение и голосование (1 игрок)
          const dayViewer = state.players.find((p) => p.alive) ?? state.players[0]!;
          const dayEvents = eventsByPlayer.get(dayViewer.id) ?? projectEvents(state, state.log, dayViewer.id);
          const discSnap = makeSnapshot(state, dayViewer.id, 'discussion', display, step);
          const discStore = storeWith({ game: discSnap, events: dayEvents, memberId: dayViewer.id });
          const disc = renderWith(discStore, <DiscussionPanel isHost={g % 2 === 0} />);
          assertCleanText(disc.container.textContent ?? '', `g${g}/r${state.round}/DiscussionPanel`);
          seenStages.add('discussion');
          disc.unmount();

          const voteSnap = makeSnapshot(state, dayViewer.id, 'day', display, step);
          const voteStore = storeWith({ game: voteSnap, events: dayEvents, memberId: dayViewer.id });
          const vote = renderWith(voteStore, <VotePanel isHost={g % 2 === 0} />);
          assertCleanText(vote.container.textContent ?? '', `g${g}/r${state.round}/VotePanel`);
          seenStages.add('vote');
          vote.unmount();

          // Голосование → вечер
          let voteGuard = 0;
          while (state.phase === 'day' && voteGuard++ < 3) {
            state = playRandomDayVote(state, rng);
            state = resolveAllPending(state, rng, (decState, actor) => {
              const snap = makeSnapshot(decState, actor, 'decision', display, step);
              const events = projectEvents(decState, decState.log, actor);
              const store = storeWith({ game: snap, events, memberId: actor });
              const { container, unmount } = renderWith(store, <DecisionPanel />);
              assertCleanText(container.textContent ?? '', `g${g}/r${decState.round}/DecisionPanel-day/${actor}`);
              decisionRenders++;
              seenStages.add('decision');
              unmount();
            });
          }
          step++;

          if (state.phase !== 'ended') {
            const viewer = state.players[0]!;
            const evEvents = projectEvents(state, state.log, viewer.id);
            const evSnap = makeSnapshot(state, viewer.id, 'evening', display, step);
            const pres = new Presenter();
            pres.update({ game: evSnap, events: evEvents, scenes: [], fresh: [], initial: false, readyStep: -1, narrator: false, roleSeen: true });
            const cur = pres.current;
            if (cur?.kind === 'verdict') {
              const VerdictScene = renderers.verdict;
              const { container, unmount } = render(
                <VerdictScene presentation={cur} view={evSnap.view} name={name} live onDone={() => {}} />,
              );
              const txt = container.textContent ?? '';
              assertCleanText(txt, `g${g}/r${cur.round}/VerdictScene`);
              for (const b of cur.report.public) {
                if (b.kind === 'death') expect(txt).toContain(name(b.player));
                if (b.kind === 'shieldGranted') expect(txt).toContain(name(b.target));
                if (b.kind === 'noExecution' || b.kind === 'prevented' || b.kind === 'cancelled' || b.kind === 'personalWin') {
                  const line = describeBeat(b, name);
                  if (line) {
                    const occurrences = txt.split(line.text).length - 1;
                    expect(occurrences, `duplication in verdict: "${line.text}"`).toBe(1);
                  }
                }
              }
              verdictRenders++;
              seenStages.add('evening');
              unmount();
            }
          }
        }
      }

      // Финал: FinalPanel + Journal
      const finViewer = state.players[0]!;
      const finEvents = projectEvents(state, state.log, finViewer.id);
      const finSnap = makeSnapshot(state, finViewer.id, 'ended', display, step);
      const finStore = storeWith({ game: finSnap, events: finEvents, memberId: finViewer.id });
      const fin = renderWith(finStore, <FinalPanel isHost />);
      assertCleanText(fin.container.textContent ?? '', `g${g}/FinalPanel`);
      fin.unmount();

      const jrn = render(<Journal events={finEvents} name={name} />);
      assertCleanText(jrn.container.textContent ?? '', `g${g}/Journal`);
      seenStages.add('ended');
      jrn.unmount();

      // Проверяем полный GameScreen (режим игрока и ведущего) на выборке партий
      if (g < 5) {
        const gsPlayer = renderWith(finStore, <GameScreen />);
        assertCleanText(gsPlayer.container.textContent ?? '', `g${g}/GameScreen-player`);
        gsPlayer.unmount();

        const narEvents = projectEvents(state, state.log, null, { seeAll: true });
        const narSnap = makeSnapshot(state, null, 'ended', display, step, true);
        const narStore = storeWith({ game: narSnap, events: narEvents, memberId: 'host' });
        const gsNar = renderWith(narStore, <GameScreen />);
        assertCleanText(gsNar.container.textContent ?? '', `g${g}/GameScreen-narrator`);
        gsNar.unmount();
      }
    }

    expect(seenRoles.size).toBe(ROLE_IDS.length);
    expect(morningRenders).toBeGreaterThan(20);
    expect(verdictRenders).toBeGreaterThan(10);
    expect(decisionRenders).toBeGreaterThan(0);
    expect(seenStages.has('night')).toBe(true);
    expect(seenStages.has('morning')).toBe(true);
    expect(seenStages.has('discussion')).toBe(true);
    expect(seenStages.has('vote')).toBe(true);
    expect(seenStages.has('evening')).toBe(true);
    expect(seenStages.has('ended')).toBe(true);
  }, 60_000);
});
