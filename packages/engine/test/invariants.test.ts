/**
 * Регрессионные тесты пересечений механик + постоянный инвариантный фаззер на 200 партий.
 *
 * Проверяет не отдельные роли в вакууме, а именно стыки:
 *   - Ночь перемирия + яд / бензин / Снайпер / Ведьма;
 *   - Полнолуние + Любовница (noRepeat + отсутствие ложной сцены) / Адвокат;
 *   - Подмена целей (Фокусник / «Перепутанные адреса») + Телохранитель / Священник;
 *   - Двойной приговор + вето Судьи (отмена обеих казней и казнь обеих);
 *   - Явное воздержание всех vs 0 кликов;
 *   - Народный мандат + Мэр (вес 3);
 *   - 200 случайных партий со всеми 29 ролями и 30 событиями города (`cityEventsChance: 100`).
 */
import { describe, expect, it } from 'vitest';
import {
  ROLE_IDS,
  assignRolesWeighted,
  castVote,
  createGame,
  currentDecision,
  effectiveKillerBudget,
  generateComposition,
  nightOptions,
  resolveNight,
  resolvePendingDefault,
  resolveVote,
  submitDecision,
  submitNightAction,
  viewFor,
} from '../src';
import type { CityEventId, GameState, PlayerId, RoleId } from '../src';
import { CITY_EVENT_IDS } from '../src/cityEvents';
import { createRng, seedToState } from '../src/rng';
import { findLeaks } from './helpers';

function makeGame(roles: RoleId[], rules: Record<string, unknown> = {}, seed = 'inv'): GameState {
  const players = roles.map((role, i) => ({ id: `p${i + 1}`, name: `Игрок ${i + 1}`, role }));
  return createGame({ rules: { cityEventsChance: 0, ...rules } }, players, seed).state;
}

function forceEvent(eventId: CityEventId, roles: RoleId[], rules: Record<string, unknown> = {}, seed = 'inv-ce'): GameState {
  return makeGame(roles, { cityEventsChance: 100, disabledCityEvents: CITY_EVENT_IDS.filter((id) => id !== eventId), ...rules }, seed);
}

function passRest(state: GameState, skip: ReadonlySet<PlayerId> = new Set()): GameState {
  let s = state;
  for (const p of s.players) {
    if (!p.alive || skip.has(p.id)) continue;
    s =
      p.team === 'black'
        ? submitNightAction(s, p.id, { kind: 'mafiaVote', target: null }).state
        : submitNightAction(s, p.id, { kind: 'pass' }).state;
  }
  return s;
}

function skipDay(state: GameState): GameState {
  let s = state;
  for (const p of s.players) {
    if (!p.alive) continue;
    if (s.day?.bannedVoter === p.id) continue;
    if (s.day?.allowedVoters && !s.day.allowedVoters.includes(p.id)) continue;
    const opts = s.day?.candidates ?? s.players.filter((x) => x.alive && x.id !== p.id && !s.day?.immune?.includes(x.id)).map((x) => x.id);
    if (s.day?.allowAbstain === false && opts.length > 0) s = castVote(s, p.id, opts[0]!).state;
    else s = castVote(s, p.id, null).state;
  }
  return resolveVote(s).state;
}

describe('Регрессионные тесты пересечений механик', () => {
  it('Ночь перемирия сохраняет отложенный яд, бензин Поджигателя и заряды Снайпера/Ведьмы', () => {
    // 1. Отравитель травит в Ночь 1, Ночь 2 — перемирие (яд ждёт), Ночь 3 — цель погибает
    let p = forceEvent('truceNight', ['poisoner', 'sniper', 'witch', 'civilian', 'civilian', 'civilian'], {}, 'truce-p');
    p = submitNightAction(p, 'p1', { kind: 'mafiaVote', target: null }).state;
    p = submitNightAction(p, 'p1', { kind: 'ability', ability: 'poison', targets: ['p4'] }).state;
    p = passRest(p, new Set(['p1']));
    p = resolveNight(p).state;
    expect(p.day?.cityEvent).toBe('truceNight');
    expect(p.poisoned).toHaveLength(1);
    p = skipDay(p);
    expect(p.night?.truceNight).toBe(true);

    // Ночь 2: Снайпер и Ведьма стреляют в перемирие — заряды сохраняются (выключаем форс перемирия для следующего утра)
    p.config.rules.cityEventsChance = 0;
    p = submitNightAction(p, 'p2', { kind: 'ability', ability: 'snipe', targets: ['p1'] }).state;
    p = submitNightAction(p, 'p3', { kind: 'ability', ability: 'potionKill', targets: ['p1'] }).state;
    p = passRest(p, new Set(['p2', 'p3']));
    const r2 = resolveNight(p);
    p = r2.state;
    expect(p.players.every((pl) => pl.alive)).toBe(true);
    expect(p.poisoned).toHaveLength(1);
    expect(p.players.find((pl) => pl.id === 'p2')?.uses.snipe ?? 0).toBe(0);
    expect(p.players.find((pl) => pl.id === 'p3')?.uses.potionKill ?? 0).toBe(0);

    // Ночь 3 (обычная): созревший яд убивает p4
    p = skipDay(p);
    expect(p.night?.truceNight).toBeFalsy();
    p = resolveNight(passRest(p)).state;
    expect(p.players.find((pl) => pl.id === 'p4')?.alive).toBe(false);
    expect(p.players.find((pl) => pl.id === 'p4')?.death?.cause).toBe('delayedPoison');

    // 2. Поджигатель: ignite в Ночь перемирия не стирает doused и не пишет ложный ignited
    let a = forceEvent('truceNight', ['arsonist', 'mafia', 'civilian', 'civilian', 'civilian'], {}, 'truce-a');
    a = submitNightAction(a, 'p1', { kind: 'ability', ability: 'douse', targets: ['p3'] }).state;
    a = resolveNight(passRest(a, new Set(['p1']))).state;
    a = skipDay(a);
    expect(a.night?.truceNight).toBe(true);
    a = submitNightAction(a, 'p1', { kind: 'ability', ability: 'ignite', targets: ['p1'] }).state;
    const ra = resolveNight(passRest(a, new Set(['p1'])));
    expect(ra.state.doused).toEqual(['p3']);
    expect(ra.events.some((e) => e.type === 'ignited')).toBe(false);
    expect(ra.state.players.every((pl) => pl.alive)).toBe(true);
  });

  it('Полнолуние не пишет abilityUsed(block/cover) и не вешает noRepeat на Любовницу', () => {
    let fm = forceEvent('fullMoon', ['mafia', 'lawyer', 'mistress', 'commissioner', 'civilian'], {}, 'fm-clean');
    fm = resolveNight(passRest(fm)).state;
    fm = skipDay(fm);
    expect(fm.night?.fullMoon).toBe(true);
    fm = submitNightAction(fm, 'p3', { kind: 'ability', ability: 'block', targets: ['p4'] }).state;
    fm = submitNightAction(fm, 'p2', { kind: 'ability', ability: 'cover', targets: ['p1'] }).state;
    fm = submitNightAction(fm, 'p4', { kind: 'ability', ability: 'check', targets: ['p1'] }).state;
    const res = resolveNight(passRest(fm, new Set(['p2', 'p3', 'p4'])));
    expect(res.events.some((e) => e.type === 'abilityUsed' && (e.data.ability === 'block' || e.data.ability === 'cover'))).toBe(false);
    expect(res.events.some((e) => e.type === 'blocked' || e.type === 'covered')).toBe(false);
    expect(res.events.find((e) => e.type === 'checked')?.data.isMafia).toBe(true);

    // Следующая ночь: Любовница может снова выбрать p4 (noRepeat не сработал)
    const nextNight = skipDay(res.state);
    expect(nightOptions(nextNight, 'p3')?.abilities.find((a) => a.id === 'block')?.candidates).toContain('p4');
  });

  it('Подмена целей + Телохранитель: нет ложного самоспасения', () => {
    let s = makeGame(['magician', 'bodyguard', 'mafia', 'civilian', 'civilian', 'civilian'], {}, 'swap-bg');
    s = submitNightAction(s, 'p1', { kind: 'ability', ability: 'swap', targets: ['p2', 'p4'] }).state;
    s = submitNightAction(s, 'p2', { kind: 'ability', ability: 'guard', targets: ['p4'] }).state;
    s = submitNightAction(s, 'p3', { kind: 'mafiaVote', target: 'p4' }).state;
    const r = resolveNight(passRest(s, new Set(['p1', 'p2', 'p3'])));
    expect(r.state.players.find((p) => p.id === 'p2')?.alive).toBe(false);
    expect(r.events.some((e) => e.type === 'saved' && e.data.by === 'guard' && e.actors[0] === e.targets[0])).toBe(false);
  });

  it('Подмена целей + Священник: сохраняет автора благословения в executionPrevented', () => {
    let s = makeGame(['magician', 'priest', 'mafia', 'civilian', 'civilian', 'civilian'], {}, 'swap-priest');
    s = submitNightAction(s, 'p1', { kind: 'ability', ability: 'swap', targets: ['p4', 'p5'] }).state;
    s = submitNightAction(s, 'p2', { kind: 'ability', ability: 'bless', targets: ['p4'] }).state;
    s = resolveNight(passRest(s, new Set(['p1', 'p2']))).state;
    // Благословение перенаправлено на p5
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p6']) s = castVote(s, id, 'p5').state;
    const dayRes = resolveVote(s);
    const prevented = dayRes.events.find((e) => e.type === 'executionPrevented');
    expect(prevented?.targets).toEqual(['p5']);
    expect(prevented?.actors).toEqual(['p2']);
  });

  it('Двойной приговор + Судья: окно вето открывается и отменяет/исполняет обе казни', () => {
    let s = forceEvent('doubleVerdict', ['judge', 'mafia', 'don', 'civilian', 'civilian', 'civilian'], {}, 'dv-judge');
    s = resolveNight(passRest(s)).state;
    s = castVote(s, 'p1', 'p2').state;
    s = castVote(s, 'p4', 'p2').state;
    s = castVote(s, 'p5', 'p4').state;
    s = castVote(s, 'p6', 'p4').state;
    const r = resolveVote(s);
    const head = currentDecision(r.state);
    expect(head?.kind).toBe('judgeVeto');
    expect(head?.condemnedList).toEqual(['p2', 'p4']);

    // Вето отменяет обе казни
    const vetoed = submitDecision(r.state, 'p1', { kind: 'judgeVeto', veto: true });
    expect(vetoed.state.players.find((p) => p.id === 'p2')?.alive).toBe(true);
    expect(vetoed.state.players.find((p) => p.id === 'p4')?.alive).toBe(true);
    expect(vetoed.events.filter((e) => e.type === 'voteCancelled').map((e) => e.targets[0])).toEqual(['p2', 'p4']);

    // Отказ от вето казнит обоих
    const declined = submitDecision(r.state, 'p1', { kind: 'judgeVeto', veto: false });
    expect(declined.state.players.find((p) => p.id === 'p2')?.alive).toBe(false);
    expect(declined.state.players.find((p) => p.id === 'p4')?.alive).toBe(false);
  });

  it('явное воздержание всех даёт abstained, а отсутствие кликов — noVotes', () => {
    let a = makeGame(['mafia', 'civilian', 'civilian', 'civilian'], {}, 'all-abstain');
    a = resolveNight(passRest(a)).state;
    for (const p of a.players) a = castVote(a, p.id, null).state;
    const ra = resolveVote(a);
    expect(ra.events.find((e) => e.type === 'voteResult')?.data.outcome).toBe('abstained');
    expect(ra.events.find((e) => e.type === 'noExecution')?.data.reason).toBe('abstained');

    let b = makeGame(['mafia', 'civilian', 'civilian', 'civilian'], {}, 'no-clicks');
    b = resolveNight(passRest(b)).state;
    const rb = resolveVote(b);
    expect(rb.events.find((e) => e.type === 'voteResult')?.data.outcome).toBe('noVotes');
    expect(rb.events.find((e) => e.type === 'noExecution')?.data.reason).toBe('noVotes');
  });

  it('Народный мандат складывается с Мэром (вес голоса 3)', () => {
    let s = makeGame(['mayor', 'mafia', 'civilian', 'civilian', 'civilian'], {}, 'mayor-mandate');
    s = resolveNight(passRest(s)).state;
    s.day!.doubleVotePlayer = 'p1';
    s = castVote(s, 'p1', 'p2').state;
    const r = resolveVote(s);
    expect(r.events.find((e) => e.type === 'voteResult')?.data.tally.p2).toBe(3);
  });
});

describe('Инвариантный фаззер: 400 случайных партий со всеми 29 ролями и 30 событиями', () => {
  it('ни один шаг не нарушает инварианты безопасности, перемирия, полнолуния, защиты, закулисья и завершения', () => {
    const pickRoles = (rng: ReturnType<typeof createRng>, idx: number): RoleId[] => {
      const specials = ROLE_IDS.filter((r) => r !== 'mafia' && r !== 'don' && r !== 'civilian');
      const offset = (idx * 5) % specials.length;
      const chosen: RoleId[] = ['don', 'mafia'];
      for (let k = 0; k < 6; k++) {
        chosen.push(specials[(offset + k) % specials.length]!);
      }
      chosen.push('civilian', 'civilian');
      return rng.shuffle(chosen);
    };

    for (let seed = 0; seed < 400; seed++) {
      const rng = createRng(seedToState(`fuzz-${seed}`));
      const roles = pickRoles(rng, seed);
      let s = makeGame(
        roles,
        {
          cityEventsChance: 100,
          revealRoleOnDeath: seed % 2 === 0,
          revealDeathCause: seed % 3 === 0,
          announceSaves: seed % 2 === 1,
          mistressMode: seed % 2 === 0 ? 'red' : 'neutral',
          jesterWinEndsGame: seed % 2 === 0,
          doctorSelfHeal: seed % 2 === 1,
          votingMode: (['secret', 'revealAfter', 'open'] as const)[seed % 3],
        },
        `fuzz-game-${seed}`,
      );

      let guardSteps = 0;
      while (s.phase !== 'ended' && guardSteps++ < 120) {
        if (s.pending.length > 0) {
          const head = currentDecision(s)!;
          if (head.kind === 'judgeVeto') {
            s = submitDecision(s, head.playerId, { kind: 'judgeVeto', veto: rng.next() < 0.5 }).state;
          } else if (head.kind === 'hunterShot') {
            const target = head.options.length > 0 && rng.next() < 0.7 ? rng.pick(head.options) : null;
            s = submitDecision(s, head.playerId, { kind: 'hunterShot', target }).state;
          } else {
            s = resolvePendingDefault(s).state;
          }
        } else if (s.phase === 'night') {
          const wasTruce = Boolean(s.night?.truceNight);
          const wasFullMoon = Boolean(s.night?.fullMoon);
          const poisonedBefore = (s.poisoned ?? []).length;
          const dousedBefore = (s.doused ?? []).length;
          const aliveBefore = s.players.filter((p) => p.alive).length;
          const chargesBefore = new Map(
            s.players.map((p) => [
              p.id,
              {
                snipe: p.uses.snipe ?? 0,
                potionKill: p.uses.potionKill ?? 0,
                potionHeal: p.uses.potionHeal ?? 0,
              },
            ]),
          );

          // Случайные валидные ходы всех живых
          for (const p of s.players) {
            if (!p.alive) continue;
            const opts = nightOptions(s, p.id);
            if (!opts) continue;
            if (opts.abilities.length > 0) {
              if (rng.next() < 0.85) {
                const ab = rng.pick(opts.abilities);
                const targets = rng.shuffle(ab.candidates).slice(0, ab.targets);
                if (targets.length === ab.targets) {
                  s = submitNightAction(s, p.id, { kind: 'ability', ability: ab.id, targets }).state;
                } else {
                  s = submitNightAction(s, p.id, { kind: 'pass' }).state;
                }
              } else {
                s = submitNightAction(s, p.id, { kind: 'pass' }).state;
              }
            }
            if (opts.mafiaVote) {
              const target =
                opts.mafiaVote.candidates.length > 0 && rng.next() < 0.85 ? rng.pick(opts.mafiaVote.candidates) : null;
              s = submitNightAction(s, p.id, { kind: 'mafiaVote', target }).state;
            }
            if (opts.abilities.length === 0 && !opts.mafiaVote) {
              s = submitNightAction(s, p.id, { kind: 'pass' }).state;
            }
          }

          const res = resolveNight(s);
          s = res.state;

          // Никакого самоспасения Телохранителя
          for (const ev of res.events) {
            if (ev.type === 'saved' && ev.data.by === 'guard') {
              expect(ev.actors[0], `seed ${seed}: guard self-save`).not.toBe(ev.targets[0]);
            }
          }

          if (wasTruce) {
            expect(s.players.filter((p) => p.alive).length, `seed ${seed}: truce deaths`).toBe(aliveBefore);
            expect((s.poisoned ?? []).length, `seed ${seed}: truce dropped poison`).toBeGreaterThanOrEqual(poisonedBefore);
            expect((s.doused ?? []).length, `seed ${seed}: truce cleared doused`).toBeGreaterThanOrEqual(dousedBefore);
            for (const p of s.players) {
              const prev = chargesBefore.get(p.id)!;
              expect(p.uses.snipe ?? 0, `seed ${seed}: truce spent snipe`).toBe(prev.snipe);
              expect(p.uses.potionKill ?? 0, `seed ${seed}: truce spent potionKill`).toBe(prev.potionKill);
              expect(p.uses.potionHeal ?? 0, `seed ${seed}: truce spent potionHeal`).toBe(prev.potionHeal);
            }
          }

          if (wasFullMoon) {
            expect(
              res.events.some(
                (e) =>
                  e.type === 'blocked' ||
                  e.type === 'covered' ||
                  (e.type === 'abilityUsed' && (e.data.ability === 'block' || e.data.ability === 'cover')),
              ),
              `seed ${seed}: fullMoon leaked block/cover`,
            ).toBe(false);
          }
        } else if (s.phase === 'day' && s.day) {
          const day = s.day;
          const basePool = day.candidates ?? s.players.filter((p) => p.alive).map((p) => p.id);
          if (day.ghostVote) {
            for (const dead of s.players) {
              if (dead.alive) continue;
              const ghostPool = basePool.filter((id) => !day.immune?.includes(id));
              if (ghostPool.length > 0) {
                s = castVote(s, dead.id, rng.pick(ghostPool)).state;
                const backstageVotes = viewFor(s, null, { seeAll: true }).backstage?.votes ?? {};
                expect(dead.id in backstageVotes, `seed ${seed}: ghost vote missing from backstage`).toBe(true);
              }
            }
          }
          for (const p of s.players) {
            if (!p.alive) continue;
            if (day.bannedVoter === p.id) continue;
            if (day.allowedVoters && !day.allowedVoters.includes(p.id)) continue;
            const pool = basePool.filter((id) => id !== p.id && !day.immune?.includes(id));
            if (pool.length === 0) {
              if (day.allowAbstain !== false) s = castVote(s, p.id, null).state;
              continue;
            }
            const pickVote =
              day.allowAbstain === false || rng.next() < 0.8 ? rng.pick(pool) : null;
            s = castVote(s, p.id, pickVote).state;
          }
          const wasDoubleVerdict = Boolean(day.doubleVerdict && day.mode !== 'shield');
          const hadJudge = s.players.some((p) => p.alive && p.role === 'judge' && !p.vetoUsed);
          const res = resolveVote(s);
          s = res.state;

          for (const ev of res.events) {
            if (ev.type === 'executionPrevented' && ev.data.reason === 'blessing') {
              expect(ev.actors.length, `seed ${seed}: blessing missing priest actor`).toBeGreaterThan(0);
            }
          }

          // При двойном приговоре с живым Судьёй и незащищёнными лидерами Судья не должен пропускаться
          if (wasDoubleVerdict && hadJudge) {
            const vr = res.events.find((e) => e.type === 'voteResult');
            const deathCount = res.events.filter((e) => e.type === 'death' && e.data.cause === 'execution').length;
            if (vr?.data.outcome === 'tie' && vr.targets.length === 2) {
              expect(deathCount, `seed ${seed}: doubleVerdict bypassed judge`).toBe(0);
            }
          }
        }

        // Утечек нет ни для одного игрока и общего экрана
        for (const p of s.players) {
          expect(findLeaks(s, p.id), `seed ${seed} player ${p.id}`).toEqual([]);
        }
        expect(findLeaks(s, null), `seed ${seed} public`).toEqual([]);
      }

      // Ни одна случайная партия не должна зависать на лимите шагов
      expect(guardSteps, `seed ${seed}: exceeded step guard`).toBeLessThan(120);
      expect(s.phase, `seed ${seed}: game did not end`).toBe('ended');
      expect(s.result, `seed ${seed}: missing result`).not.toBeNull();
    }
  }, 60_000);
});

describe('Генератор составов и анти-повтор ролей', () => {
  it('генератор составов и анти-повтор стабильны на всех пресетах и 4..20 игроках', () => {
    const only = (roles: RoleId[], required: RoleId[] = []) => {
      const out: Partial<Record<RoleId, { enabled?: boolean; min?: number }>> = {};
      for (const id of ROLE_IDS) {
        if (!roles.includes(id)) out[id] = { enabled: false };
      }
      for (const id of required) out[id] = { min: 1 };
      return out;
    };

    const presetConfigs: { name: string; minN: number; composition: Record<string, unknown> }[] = [
      { name: 'По умолчанию', minN: 4, composition: { roles: {}, quotas: {}, minCiviliansShare: null, maxKillers: 'auto' } },
      {
        name: 'Классика',
        minN: 5,
        composition: {
          roles: only(['mafia', 'don', 'commissioner', 'doctor', 'civilian'], ['don', 'commissioner', 'doctor']),
          quotas: {},
          minCiviliansShare: null,
          maxKillers: 1,
        },
      },
      {
        name: 'Городская',
        minN: 5,
        composition: {
          roles: only(
            [
              'commissioner', 'detective', 'patrol', 'doctor', 'bodyguard', 'priest', 'hero', 'mayor', 'civilian',
              'mafia', 'don', 'lawyer', 'blackmailer', 'consigliere', 'maniac', 'jester', 'survivor',
            ],
            ['don', 'commissioner', 'doctor'],
          ),
          quotas: {},
          minCiviliansShare: 0.3,
          maxKillers: 'auto',
        },
      },
      {
        name: 'Интриги',
        minN: 5,
        composition: {
          roles: only(
            [
              'commissioner', 'patrol', 'journalist', 'hobo', 'doctor', 'bodyguard', 'witch', 'judge', 'cupid', 'magician', 'civilian',
              'mafia', 'don', 'consigliere', 'blackmailer', 'poisoner', 'mistress', 'survivor', 'bomber', 'maniac',
            ],
            ['don', 'commissioner', 'doctor'],
          ),
          quotas: {},
          minCiviliansShare: 0.25,
          maxKillers: 'auto',
        },
      },
      {
        name: 'Хаос',
        minN: 4,
        composition: { roles: {}, quotas: {}, minCiviliansShare: 0.15, maxKillers: null },
      },
    ];

    for (const preset of presetConfigs) {
      for (const allowSolo of [false, true]) {
        for (let n = preset.minN; n <= 20; n++) {
          for (let s = 0; s < 3; s++) {
            const res = generateComposition(
              n,
              {
                rules: { mistressMode: s % 2 === 0 ? 'red' : 'neutral' },
                composition: { ...preset.composition, allowSoloKillerWithoutMafia: allowSolo },
              },
              `comp-${preset.name}-${n}-${allowSolo}-${s}`,
            );
            expect(res.ok, `${preset.name} n=${n} solo=${allowSolo} s=${s}`).toBe(true);
            if (!res.ok) continue;
            expect(res.roles).toHaveLength(n);
            if (res.roles.includes('lawyer')) {
              expect(res.roles.includes('commissioner'), `${preset.name} lawyer without commissioner`).toBe(true);
            }
            const black = res.counts.black;
            expect(black, `${preset.name} n=${n} black minority`).toBeLessThan(n - black);
            const soloCount = res.roles.filter((r) => r === 'maniac' || r === 'arsonist').length;
            expect(black > 0 || (allowSolo && soloCount > 0), `${preset.name} n=${n} has threat`).toBe(true);
            const budget = effectiveKillerBudget(n, preset.composition.maxKillers as 'auto' | number | null);
            if (budget !== null && preset.name !== 'По умолчанию') {
              const perm = (black > 0 ? 1 : 0) + soloCount;
              expect(perm, `${preset.name} n=${n} perm killer budget`).toBeLessThanOrEqual(budget.permanent);
            }
          }
        }
      }
    }

    // Анти-повтор: 40 последовательных партий на 8 игроков с весами
    const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Игрок ${i + 1}` }));
    const history: Record<string, RoleId[]> = {};
    const rules = {
      revealRoleOnDeath: false,
      revealDeathCause: false,
      commissionerSeesDonAsMafia: true,
      commissionerSeesManiacAsMafia: false,
      mistressMode: 'red' as const,
      deadSeeAllRoles: false,
      votingMode: 'secret' as const,
      jesterWinEndsGame: true,
      announceSaves: false,
      doctorSelfHeal: false,
      cityEventsChance: 0,
      disabledCityEvents: [],
    };
    const compRoles: RoleId[] = ['don', 'mafia', 'commissioner', 'doctor', 'detective', 'civilian', 'civilian', 'civilian'];
    const rng = createRng(seedToState('anti-repeat-40'));
    for (let g = 0; g < 40; g++) {
      const assigned = assignRolesWeighted(players, compRoles, rules, rng, history);
      expect(assigned).toHaveLength(8);
      for (let i = 0; i < players.length; i++) {
        const id = players[i]!.id;
        const role = assigned[i]!;
        const list = [...(history[id] ?? []), role];
        history[id] = list.slice(-12);
      }
    }
    for (const p of players) {
      let streak = 0;
      let maxStreak = 0;
      for (const r of history[p.id] ?? []) {
        streak = r === 'civilian' ? streak + 1 : 0;
        if (streak > maxStreak) maxStreak = streak;
      }
      expect(maxStreak, `player ${p.id} civilian streak too long`).toBeLessThan(5);
    }
  }, 30_000);
});
