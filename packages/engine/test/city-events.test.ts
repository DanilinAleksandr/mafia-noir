import { describe, expect, it } from 'vitest';
import {
  CITY_EVENTS,
  CITY_EVENT_IDS,
  CITY_EVENT_LIST,
  castVote,
  createGame,
  nightOptions,
  resolveNight,
  resolveVote,
  submitNightAction,
  viewFor,
} from '../src';
import type { CityEventId, GameState, PlayerId, RoleId } from '../src';
import { findLeaks } from './helpers';

function makeGame(roles: RoleId[], rules: Record<string, unknown> = {}, seed = 'ce-test'): GameState {
  const players = roles.map((role, i) => ({ id: `p${i + 1}`, name: `Игрок ${i + 1}`, role }));
  return createGame({ rules: { cityEventsChance: 0, ...rules } }, players, seed).state;
}

function forceOnlyEvent(eventId: CityEventId, roles: RoleId[], rules: Record<string, unknown> = {}, seed = 'ce-one'): GameState {
  const disabledCityEvents = CITY_EVENT_IDS.filter((id) => id !== eventId);
  return makeGame(roles, { cityEventsChance: 100, disabledCityEvents, ...rules }, seed);
}

function passAllNight(state: GameState, overrides: (state: GameState, p: PlayerId) => boolean = () => false): GameState {
  let s = state;
  for (const p of s.players) {
    if (!p.alive) continue;
    if (overrides(s, p.id)) continue;
    if (p.team === 'black') s = submitNightAction(s, p.id, { kind: 'mafiaVote', target: null }).state;
    else s = submitNightAction(s, p.id, { kind: 'pass' }).state;
  }
  return s;
}

describe('События города: каталог и механики', () => {
  it('в каталоге ровно 30 уникальных событий с названиями и описаниями', () => {
    expect(CITY_EVENT_IDS).toHaveLength(30);
    expect(new Set(CITY_EVENT_IDS).size).toBe(30);
    expect(CITY_EVENT_LIST).toHaveLength(30);
    for (const id of CITY_EVENT_IDS) {
      expect(CITY_EVENTS[id].name.length).toBeGreaterThan(2);
      expect(CITY_EVENTS[id].description.length).toBeGreaterThan(10);
    }
  });

  it('pressLeak: называет живую роль без владельца', () => {
    const s = forceOnlyEvent('pressLeak', ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']);
    const r = resolveNight(passAllNight(s));
    const ev = r.events.find((e) => e.type === 'cityEvent');
    expect(ev?.data.eventId).toBe('pressLeak');
    expect(ev?.targets).toEqual([]);
    expect(ev?.data.role).toBeTruthy();
    expect(findLeaks(r.state, 'p4')).toEqual([]);
  });

  it('twoAlibi и threeSuspects: соблюдают свои гарантии', () => {
    const s2 = forceOnlyEvent('twoAlibi', ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']);
    const r2 = resolveNight(passAllNight(s2));
    const ev2 = r2.events.find((e) => e.type === 'cityEvent');
    expect(ev2?.targets).toHaveLength(2);
    expect(ev2?.targets.some((id) => r2.state.players.find((p) => p.id === id)?.team === 'red')).toBe(true);

    const s3 = forceOnlyEvent('threeSuspects', ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian', 'civilian']);
    const r3 = resolveNight(passAllNight(s3));
    const ev3 = r3.events.find((e) => e.type === 'cityEvent');
    expect(ev3?.targets).toHaveLength(3);
    expect(ev3?.targets.some((id) => r3.state.players.find((p) => p.id === id)?.team !== 'red')).toBe(true);
  });

  it('doubleVerdict: при ничьей двух лидеров казнит обоих без переголосования', () => {
    let s = forceOnlyEvent('doubleVerdict', ['mafia', 'don', 'commissioner', 'doctor', 'civilian', 'civilian']);
    s = resolveNight(passAllNight(s)).state;
    expect(s.day?.doubleVerdict).toBe(true);
    s = castVote(s, 'p1', 'p3').state;
    s = castVote(s, 'p2', 'p3').state;
    s = castVote(s, 'p3', 'p1').state;
    s = castVote(s, 'p4', 'p1').state;
    s = castVote(s, 'p5', null).state;
    s = castVote(s, 'p6', null).state;
    const r = resolveVote(s);
    expect(r.state.players.find((p) => p.id === 'p1')?.alive).toBe(false);
    expect(r.state.players.find((p) => p.id === 'p3')?.alive).toBe(false);
    expect(r.events.some((e) => e.type === 'revoteStarted')).toBe(false);
  });

  it('doubleVerdict: казнь Шута вместе с Охотником сразу завершает партию победой Шута без выстрела', () => {
    let s = forceOnlyEvent(
      'doubleVerdict',
      ['mafia', 'jester', 'hunter', 'doctor', 'civilian', 'civilian'],
      { jesterWinEndsGame: true },
      'jester-dv',
    );
    s = resolveNight(passAllNight(s)).state;
    s = castVote(s, 'p1', 'p2').state;
    s = castVote(s, 'p4', 'p2').state;
    s = castVote(s, 'p5', 'p3').state;
    s = castVote(s, 'p6', 'p3').state;
    const r = resolveVote(s);
    expect(r.state.phase).toBe('ended');
    expect(r.state.result?.outcome).toBe('jester');
    expect(r.state.pending).toEqual([]);
  });

  it('mayorShield: вместо казни выдаёт бронежилет на 1 ночь', () => {
    let s = forceOnlyEvent('mayorShield', ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']);
    s = resolveNight(passAllNight(s)).state;
    expect(s.day?.mode).toBe('shield');
    s = castVote(s, 'p1', 'p2').state;
    s = castVote(s, 'p3', 'p2').state;
    s = castVote(s, 'p4', 'p2').state;
    s = castVote(s, 'p5', 'p2').state;
    const r = resolveVote(s);
    expect(r.state.players.find((p) => p.id === 'p2')?.alive).toBe(true);
    expect(r.state.players.find((p) => p.id === 'p2')?.tempArmor).toBe(true);
    expect(viewFor(r.state, 'p2').you?.tempArmor).toBe(true);
    expect(r.events.some((e) => e.type === 'shieldGranted' && e.targets[0] === 'p2')).toBe(true);

    // ночью атака мафии в p2 разбивает бронежилет
    let n2 = r.state;
    n2 = submitNightAction(n2, 'p1', { kind: 'mafiaVote', target: 'p2' }).state;
    n2 = passAllNight(n2, (_st, id) => id === 'p1');
    const morning = resolveNight(n2);
    expect(morning.state.players.find((p) => p.id === 'p2')?.alive).toBe(true);
    expect(morning.state.players.find((p) => p.id === 'p2')?.tempArmor).toBe(false);
  });

  it('noAbstain, amnesty, appeal и ghostVote работают корректно', () => {
    // noAbstain
    let sNo = forceOnlyEvent('noAbstain', ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']);
    sNo = resolveNight(passAllNight(sNo)).state;
    expect(() => castVote(sNo, 'p2', null)).toThrow();

    // amnesty: 2 из 5 не строгое большинство (и abstained = 2 <= top = 2) → казни нет именно из-за amnesty
    let sAm = forceOnlyEvent('amnesty', ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']);
    sAm = resolveNight(passAllNight(sAm)).state;
    sAm = castVote(sAm, 'p2', 'p1').state;
    sAm = castVote(sAm, 'p3', 'p1').state;
    sAm = castVote(sAm, 'p4', 'p5').state;
    const rAm = resolveVote(sAm);
    expect(rAm.events.some((e) => e.type === 'noExecution' && e.data.reason === 'amnesty')).toBe(true);

    // appeal: 2 против 1 (перевес в 1 голос) → приговор отменён
    let sAp = forceOnlyEvent('appeal', ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian']);
    sAp = resolveNight(passAllNight(sAp)).state;
    sAp = castVote(sAp, 'p2', 'p1').state;
    sAp = castVote(sAp, 'p3', 'p1').state;
    sAp = castVote(sAp, 'p4', 'p5').state;
    const rAp = resolveVote(sAp);
    expect(rAp.events.some((e) => e.type === 'noExecution' && e.data.reason === 'appeal')).toBe(true);

    // ghostVote: мёртвый добавляет +1 голос лидеру призраков
    let sG = forceOnlyEvent('ghostVote', ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian', 'civilian']);
    sG = submitNightAction(sG, 'p1', { kind: 'mafiaVote', target: 'p6' }).state;
    sG = resolveNight(passAllNight(sG, (_st, id) => id === 'p1')).state;
    expect(sG.day?.ghostVote).toBe(true);
    expect(viewFor(sG, 'p6').day?.isGhostVoter).toBe(true);
    expect(viewFor(sG, 'p6').day?.canVote).toBe(true);
    sG = castVote(sG, 'p6', 'p1').state; // голос призрака за p1
    sG = castVote(sG, 'p2', 'p1').state;
    sG = castVote(sG, 'p3', 'p1').state;
    sG = castVote(sG, 'p4', 'p5').state;
    sG = castVote(sG, 'p1', 'p5').state;
    const rG = resolveVote(sG);
    const vr = rG.events.find((e) => e.type === 'voteResult');
    expect(vr?.data.ghostChoice).toBe('p1');
    expect(vr?.data.tally.p1).toBe(3); // 2 живых + 1 от призрака
  });

  it('swappedAddresses: может перенаправить выстрел мафии даже на своего (friendly fire)', () => {
    let s = forceOnlyEvent('swappedAddresses', ['mafia', 'civilian', 'civilian'], {}, 'swap-ff');
    s = resolveNight(passAllNight(s)).state;
    expect(s.nextNightEffects?.swappedAddresses).toBe(true);
    // переходим в ночь 2
    s = castVote(s, 'p1', null).state;
    s = castVote(s, 'p2', null).state;
    s = castVote(s, 'p3', null).state;
    s = resolveVote(s).state;
    expect(s.night?.swappedAddresses).toBe(true);

    // проверим что на одном из сидов адреса меняются, мафия убивает сама себя, а Патрульный не видит самовизита
    let sawSelfKill = false;
    for (let i = 0; i < 40; i++) {
      let trial = forceOnlyEvent('swappedAddresses', ['mafia', 'patrol', 'civilian', 'civilian'], {}, `ff-${i}`);
      trial = resolveNight(passAllNight(trial)).state;
      trial = resolveVote(
        castVote(castVote(castVote(castVote(trial, 'p1', null).state, 'p2', null).state, 'p3', null).state, 'p4', null)
          .state,
      ).state;
      trial = submitNightAction(trial, 'p1', { kind: 'mafiaVote', target: 'p3' }).state;
      trial = submitNightAction(trial, 'p2', { kind: 'ability', ability: 'watch', targets: ['p1'] }).state;
      trial = passAllNight(trial, (_st, id) => id === 'p1' || id === 'p2');
      const res = resolveNight(trial);
      if (!res.state.players.find((p) => p.id === 'p1')?.alive) {
        sawSelfKill = true;
        expect(res.events.some((e) => e.type === 'addressesSwapped')).toBe(true);
        const watch = res.events.find((e) => e.type === 'visitorsSeen');
        expect(watch?.data.visitors).not.toContain('p1');
        break;
      }
    }
    expect(sawSelfKill).toBe(true);
  });

  it('swappedAddresses: единообразно обновляет видимые цели Отравителя, Комиссара, Следователя и Священника', () => {
    let sawSwap = false;
    for (let i = 0; i < 40; i++) {
      let s = forceOnlyEvent(
        'swappedAddresses',
        ['poisoner', 'commissioner', 'detective', 'priest', 'civilian', 'civilian'],
        {},
        `swap-all-${i}`,
      );
      s = resolveNight(passAllNight(s)).state;
      s = resolveVote(s).state;
      s = submitNightAction(s, 'p1', { kind: 'ability', ability: 'poison', targets: ['p5'] }).state;
      s = submitNightAction(s, 'p2', { kind: 'ability', ability: 'check', targets: ['p5'] }).state;
      s = submitNightAction(s, 'p3', { kind: 'ability', ability: 'investigate', targets: ['p5'] }).state;
      s = submitNightAction(s, 'p4', { kind: 'ability', ability: 'bless', targets: ['p5'] }).state;
      s = passAllNight(s, (_st, id) => ['p1', 'p2', 'p3', 'p4'].includes(id));
      const res = resolveNight(s);
      const swapEv = res.events.find((e) => e.type === 'addressesSwapped');
      if (!swapEv || !swapEv.targets.includes('p5')) continue;
      sawSwap = true;
      const other = swapEv.targets.find((id) => id !== 'p5')!;
      expect(res.events.find((e) => e.type === 'poisoned')?.targets).toEqual([other]);
      const poisonEntry = res.state.poisoned?.find((pe) => pe.target === other);
      expect(poisonEntry).toBeDefined();
      expect(poisonEntry?.shownTarget).toBeUndefined();
      // на следующую ночь poisoner видит метку отравления именно на `other` (реальная цель после swappedAddresses)
      const night3 = resolveVote(res.state).state;
      expect(viewFor(night3, 'p1').night?.poisonedTargets).toEqual([other]);
      expect(res.events.find((e) => e.type === 'checked')?.targets).toEqual([other]);
      expect(res.events.find((e) => e.type === 'roleLearned')?.targets).toEqual([other]);
      expect(res.events.find((e) => e.type === 'blessed')?.targets).toEqual([other]);
      break;
    }
    expect(sawSwap).toBe(true);
  });

  it('fullMoon, truceNight, volunteer и mercyNight работают на следующую ночь', () => {
    // fullMoon: блокировка Любовницы и прикрытие Адвоката игнорируются
    let fm = forceOnlyEvent('fullMoon', ['mafia', 'lawyer', 'mistress', 'commissioner', 'civilian']);
    fm = resolveNight(passAllNight(fm)).state;
    fm = resolveVote(fm).state;
    expect(fm.night?.fullMoon).toBe(true);
    fm = submitNightAction(fm, 'p3', { kind: 'ability', ability: 'block', targets: ['p4'] }).state;
    fm = submitNightAction(fm, 'p2', { kind: 'ability', ability: 'cover', targets: ['p1'] }).state;
    fm = submitNightAction(fm, 'p4', { kind: 'ability', ability: 'check', targets: ['p1'] }).state;
    fm = passAllNight(fm, (_st, id) => ['p2', 'p3', 'p4'].includes(id));
    const rFm = resolveNight(fm);
    const chk = rFm.events.find((e) => e.type === 'checked');
    expect(chk?.data.isMafia).toBe(true);
    expect(rFm.events.some((e) => e.type === 'covered')).toBe(false);

    // truceNight: никто не погибает от атак
    let tr = forceOnlyEvent('truceNight', ['mafia', 'maniac', 'doctor', 'civilian', 'civilian']);
    tr = resolveNight(passAllNight(tr)).state;
    tr = resolveVote(tr).state;
    tr = submitNightAction(tr, 'p1', { kind: 'mafiaVote', target: 'p4' }).state;
    tr = submitNightAction(tr, 'p2', { kind: 'ability', ability: 'kill', targets: ['p5'] }).state;
    tr = passAllNight(tr, (_st, id) => id === 'p1' || id === 'p2');
    const rTr = resolveNight(tr);
    expect(rTr.state.players.every((p) => p.alive)).toBe(true);

    // volunteer: даже если одного мирного казнили днём, ночью добровольцем выбирается живой мирный
    let vol = forceOnlyEvent('volunteer', ['mafia', 'doctor', 'civilian', 'civilian', 'civilian']);
    vol = resolveNight(passAllNight(vol)).state;
    expect(vol.nextNightEffects?.volunteer).toBe(true);
    vol = castVote(vol, 'p1', 'p3').state;
    vol = castVote(vol, 'p2', 'p3').state;
    vol = castVote(vol, 'p4', 'p3').state;
    vol = castVote(vol, 'p5', 'p3').state;
    vol = resolveVote(vol).state;
    expect(vol.players.find((p) => p.id === 'p3')?.alive).toBe(false);
    const vid = vol.night?.volunteer;
    expect(vid).toBeTruthy();
    expect(vol.players.find((p) => p.id === vid)?.alive).toBe(true);
    expect(viewFor(vol, vid!).night?.isVolunteer).toBe(true);
    expect(nightOptions(vol, vid!)?.abilities.some((a) => a.id === 'check')).toBe(true);
    const otherCiv = vol.players.find((p) => p.alive && p.role === 'civilian' && p.id !== vid)!.id;
    expect(viewFor(vol, otherCiv).night?.isVolunteer).toBeUndefined();

    // mercyNight: Доктор может лечить себя даже при doctorSelfHeal: false
    let m = forceOnlyEvent('mercyNight', ['mafia', 'doctor', 'civilian', 'civilian'], { doctorSelfHeal: false });
    m = resolveNight(passAllNight(m)).state;
    m = resolveVote(m).state;
    expect(nightOptions(m, 'p2')?.abilities.find((a) => a.id === 'heal')?.candidates).toContain('p2');
  });

  it('truceNight: Отравитель не накладывает яд и не убивает на следующую ночь', () => {
    let s = forceOnlyEvent('truceNight', ['poisoner', 'doctor', 'civilian', 'civilian', 'civilian']);
    s = resolveNight(passAllNight(s)).state;
    expect(s.nextNightEffects?.truceNight).toBe(true);
    s = resolveVote(s).state;
    expect(s.night?.truceNight).toBe(true);

    s = submitNightAction(s, 'p1', { kind: 'ability', ability: 'poison', targets: ['p3'] }).state;
    s = submitNightAction(s, 'p1', { kind: 'mafiaVote', target: null }).state;
    for (const id of ['p2', 'p3', 'p4', 'p5']) s = submitNightAction(s, id, { kind: 'pass' }).state;
    const afterTruce = resolveNight(s).state;
    expect(afterTruce.poisoned ?? []).toEqual([]);

    const day2 = resolveVote(afterTruce).state;
    const afterNext = resolveNight(passAllNight(day2)).state;
    expect(afterNext.players.every((p) => p.alive)).toBe(true);
  });

  it('twoVersions с ручным preset не ограничивает пул отсутствующих ролей только пресетом', () => {
    const preset: RoleId[] = ['mafia', 'doctor', 'civilian', 'civilian'];
    const disabled = CITY_EVENT_IDS.filter((id) => id !== 'twoVersions');
    let s = createGame(
      {
        rules: { cityEventsChance: 100, disabledCityEvents: disabled },
        composition: { preset },
      },
      preset.map((role, i) => ({ id: `p${i + 1}`, name: `Игрок ${i + 1}`, role })),
      'tv-preset-1',
    ).state;
    // Ночь 1: все роли пресета живы, но twoVersions всё равно срабатывает и выбирает роль вне пресета
    const res = resolveNight(passAllNight(s));
    const ev = res.events.find(
      (e): e is Extract<typeof e, { type: 'cityEvent' }> => e.type === 'cityEvent' && e.data.eventId === 'twoVersions',
    );
    expect(ev).toBeDefined();
    expect(ev?.data.roles).toHaveLength(2);
    const pair = ev!.data.roles!;
    expect(pair.filter((r) => preset.includes(r))).toHaveLength(1);
    expect(pair.filter((r) => !preset.includes(r))).toHaveLength(1);
  });

  it('50 случайных партий со 100% шансом событий проходят без утечек и доходят до конца', () => {
    const roles: RoleId[] = ['mafia', 'don', 'lawyer', 'commissioner', 'doctor', 'bodyguard', 'civilian', 'civilian'];
    for (let i = 0; i < 50; i++) {
      let s = makeGame(
        roles,
        { cityEventsChance: 100, revealRoleOnDeath: false, revealDeathCause: false, announceSaves: false },
        `rand-ce-${i}`,
      );
      let steps = 0;
      while (s.phase !== 'ended' && steps++ < 40) {
        if (s.phase === 'night') {
          s = passAllNight(s);
          // мафия бьёт случайного не-чёрного, чтобы игра гарантированно завершалась
          const aliveBlack = s.players.filter((p) => p.alive && p.team === 'black');
          const targets = s.players.filter((p) => p.alive && p.team !== 'black');
          if (aliveBlack.length > 0 && targets.length > 0) {
            const target = targets[steps % targets.length]!.id;
            for (const b of aliveBlack) {
              s = submitNightAction(s, b.id, { kind: 'mafiaVote', target }).state;
            }
          }
          s = resolveNight(s).state;
        } else {
          s = resolveVote(s).state;
        }
        for (const p of s.players) {
          expect(findLeaks(s, p.id), `seed rand-ce-${i} player ${p.id}`).toEqual([]);
        }
      }
      expect(s.phase).toBe('ended');
    }
  });
});
