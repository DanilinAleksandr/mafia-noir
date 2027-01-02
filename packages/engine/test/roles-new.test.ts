import { describe, expect, it } from 'vitest';
import { ROLE_IDS, castVote, createGame, nightOptions, projectEvent, resolveNight, resolveVote, submitNightAction, viewFor } from '../src';
import type { GameEvent, GameState, PlayerId, PlayerState } from '../src';
import { findLeaks } from './helpers';

const players = (state: GameState): PlayerState[] => state.players;
const aliveIds = (state: GameState): PlayerId[] => state.players.filter((p) => p.alive).map((p) => p.id);

describe('Новые роли: Фокусник, Снайпер, Отравитель, Поджигатель', () => {
  it('Фокусник: подменяет цели убийства мафии, лечения Доктора и проверки Комиссара; утечек нет', () => {
    let state = createGame(
      {},
      [
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'doc', name: 'Доктор', role: 'doctor' },
        { id: 'com', name: 'Комиссар', role: 'commissioner' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      1,
    ).state;

    state = submitNightAction(state, 'm', { kind: 'mafiaVote', target: 'c1' }).state;
    // Фокусник меняет c1 и c2 местами: удар мафии пойдёт в c2, лечение Доктора с c2 уйдёт в c1, проверка Комиссара с c1 уйдёт в c2
    state = submitNightAction(state, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'c2'] }).state;
    state = submitNightAction(state, 'doc', { kind: 'ability', ability: 'heal', targets: ['c2'] }).state;
    state = submitNightAction(state, 'com', { kind: 'ability', ability: 'check', targets: ['c1'] }).state;
    state = submitNightAction(state, 'c1', { kind: 'pass' }).state;
    state = submitNightAction(state, 'c2', { kind: 'pass' }).state;

    const resolved = resolveNight(state);
    state = resolved.state;

    expect(players(state).find((p) => p.id === 'c2')?.alive).toBe(false);
    expect(players(state).find((p) => p.id === 'c1')?.alive).toBe(true);

    // Комиссар проверял c1: результат снят с c2, но в отчёте остаётся исходная цель c1 (тайна Фокусника)
    const checked = resolved.events.find((e) => e.type === 'checked');
    expect(checked?.targets).toEqual(['c1']);

    // В личном журнале Доктора записана исходная цель (c2), чтобы не раскрывать подмену Фокусника
    const docUsed = resolved.events.find((e) => e.type === 'abilityUsed' && e.actors.includes('doc'));
    expect(docUsed?.targets).toEqual(['c2']);

    for (const p of players(state)) {
      expect(findLeaks(state, p.id)).toEqual([]);
    }
    expect(findLeaks(state, null)).toEqual([]);
  });

  it('Снайпер: убийство чёрного безопасно, убийство красного ведёт к гибели Снайпера, лечение спасает обоих', () => {
    // 1. Убивает чёрного — жив
    let g1 = createGame(
      {},
      [
        { id: 's', name: 'Снайпер', role: 'sniper' },
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      2,
    ).state;
    g1 = submitNightAction(g1, 's', { kind: 'ability', ability: 'snipe', targets: ['m'] }).state;
    g1 = submitNightAction(g1, 'm', { kind: 'mafiaVote', target: null }).state;
    const r1 = resolveNight(g1);
    expect(players(r1.state).find((p) => p.id === 'm')?.alive).toBe(false);
    expect(players(r1.state).find((p) => p.id === 's')?.alive).toBe(true);

    // 2. Убивает красного — оба погибают (sniperShot + sniperGuilt)
    let g2 = createGame(
      {},
      [
        { id: 's', name: 'Снайпер', role: 'sniper' },
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
        { id: 'c3', name: 'Мирный 3', role: 'civilian' },
      ],
      3,
    ).state;
    g2 = submitNightAction(g2, 's', { kind: 'ability', ability: 'snipe', targets: ['c1'] }).state;
    g2 = submitNightAction(g2, 'm', { kind: 'mafiaVote', target: null }).state;
    const r2 = resolveNight(g2);
    expect(players(r2.state).find((p) => p.id === 'c1')?.death?.cause).toBe('sniperShot');
    expect(players(r2.state).find((p) => p.id === 's')?.death?.cause).toBe('sniperGuilt');

    // 3. Цель вылечена Доктором — Снайпер не погибает, а патрон потрачен
    let g3 = createGame(
      {},
      [
        { id: 's', name: 'Снайпер', role: 'sniper' },
        { id: 'd', name: 'Доктор', role: 'doctor' },
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      4,
    ).state;
    g3 = submitNightAction(g3, 's', { kind: 'ability', ability: 'snipe', targets: ['c1'] }).state;
    g3 = submitNightAction(g3, 'd', { kind: 'ability', ability: 'heal', targets: ['c1'] }).state;
    g3 = submitNightAction(g3, 'm', { kind: 'mafiaVote', target: null }).state;
    const r3 = resolveNight(g3);
    expect(players(r3.state).find((p) => p.id === 'c1')?.alive).toBe(true);
    expect(players(r3.state).find((p) => p.id === 's')?.alive).toBe(true);
    // пропускаем день и проверяем, что второй патрон недоступен
    let nextNight = r3.state;
    for (const id of aliveIds(nextNight)) nextNight = castVote(nextNight, id, null).state;
    nextNight = resolveVote(nextNight).state;
    expect(nightOptions(nextNight, 's')?.abilities).toEqual([]);
  });

  it('Отравитель: цель переживает ночь отравления и день, умирает на следующую ночь (если не вылечена)', () => {
    let state = createGame(
      {},
      [
        { id: 'p', name: 'Отравитель', role: 'poisoner' },
        { id: 'bg', name: 'Телохранитель', role: 'bodyguard' },
        { id: 'doc', name: 'Доктор', role: 'doctor' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      5,
    ).state;

    // Ночь 1: травит c1
    state = submitNightAction(state, 'p', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'p', { kind: 'ability', ability: 'poison', targets: ['c1'] }).state;
    state = resolveNight(state).state;
    expect(players(state).find((pl) => pl.id === 'c1')?.alive).toBe(true);
    // одноразовый яд уже потрачен
    for (const id of aliveIds(state)) state = castVote(state, id, null).state;
    state = resolveVote(state).state;
    expect(nightOptions(state, 'p')?.abilities).toEqual([]);

    // Ночь 2: Телохранитель охраняет c1 — но от яда Телохранитель не спасает; Доктор лечит другого
    state = submitNightAction(state, 'p', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'bg', { kind: 'ability', ability: 'guard', targets: ['c1'] }).state;
    state = submitNightAction(state, 'doc', { kind: 'ability', ability: 'heal', targets: ['c2'] }).state;
    state = resolveNight(state).state;
    expect(players(state).find((pl) => pl.id === 'c1')?.alive).toBe(false);
    expect(players(state).find((pl) => pl.id === 'c1')?.death?.cause).toBe('delayedPoison');
    expect(players(state).find((pl) => pl.id === 'bg')?.alive).toBe(true);
  });

  it('Отравитель: лечение Доктором во вторую ночь спасает от отложенного яда', () => {
    let state = createGame(
      {},
      [
        { id: 'p', name: 'Отравитель', role: 'poisoner' },
        { id: 'doc', name: 'Доктор', role: 'doctor' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      6,
    ).state;

    state = submitNightAction(state, 'p', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'p', { kind: 'ability', ability: 'poison', targets: ['c1'] }).state;
    state = resolveNight(state).state;
    for (const id of aliveIds(state)) state = castVote(state, id, null).state;
    state = resolveVote(state).state;

    // Ночь 2: Доктор лечит c1 — и спасает от яда
    state = submitNightAction(state, 'p', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'doc', { kind: 'ability', ability: 'heal', targets: ['c1'] }).state;
    const res = resolveNight(state);
    expect(players(res.state).find((pl) => pl.id === 'c1')?.alive).toBe(true);
    expect(res.events.some((e) => e.type === 'saved' && e.targets[0] === 'c1')).toBe(true);
  });

  it('Поджигатель: обливает цели, поджигает всех одновременно и побеждает при гибели остальных', () => {
    let state = createGame(
      {},
      [
        { id: 'a', name: 'Поджигатель', role: 'arsonist' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
        { id: 'c3', name: 'Мирный 3', role: 'civilian' },
      ],
      7,
    ).state;

    // пока никого не облит, ignite недоступен
    expect(nightOptions(state, 'a')?.abilities.map((ab) => ab.id)).toEqual(['douse']);

    // Ночь 1: обливает c1
    state = submitNightAction(state, 'a', { kind: 'ability', ability: 'douse', targets: ['c1'] }).state;
    state = resolveNight(state).state;
    for (const id of aliveIds(state)) state = castVote(state, id, null).state;
    state = resolveVote(state).state;

    // Ночь 2: доступны douse (без c1) и ignite
    const opts2 = nightOptions(state, 'a')!;
    expect(opts2.abilities.map((ab) => ab.id)).toEqual(['douse', 'ignite']);
    expect(opts2.abilities.find((ab) => ab.id === 'douse')?.candidates).not.toContain('c1');
    state = submitNightAction(state, 'a', { kind: 'ability', ability: 'douse', targets: ['c2'] }).state;
    state = resolveNight(state).state;
    for (const id of aliveIds(state)) state = castVote(state, id, null).state;
    state = resolveVote(state).state;

    // Ночь 3: поджигает c1 и c2 одним ходом — остаются Поджигатель и c3 (1+1 -> победа Поджигателя)
    state = submitNightAction(state, 'a', { kind: 'ability', ability: 'ignite', targets: ['a'] }).state;
    state = resolveNight(state).state;
    expect(players(state).find((p) => p.id === 'c1')?.death?.cause).toBe('arsonBurn');
    expect(players(state).find((p) => p.id === 'c2')?.death?.cause).toBe('arsonBurn');
    expect(state.phase).toBe('ended');
    expect(state.result?.outcome).toBe('arsonist');
    expect(state.result?.reason).toBe('arsonistLastStanding');
    expect(state.result?.winners).toEqual(['a']);
  });

  it('Поджигатель 1 на 1 с мафией даёт ничью mafiaArsonistStandoff', () => {
    let state = createGame(
      {},
      [
        { id: 'a', name: 'Поджигатель', role: 'arsonist' },
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
      ],
      8,
    ).state;
    state = submitNightAction(state, 'a', { kind: 'pass' }).state;
    state = submitNightAction(state, 'm', { kind: 'mafiaVote', target: 'c1' }).state;
    state = resolveNight(state).state;
    expect(state.phase).toBe('ended');
    expect(state.result?.outcome).toBe('draw');
    expect(state.result?.reason).toBe('mafiaArsonistStandoff');
  });

  it('Фокусник + announceSaves: Доктор и Телохранитель видят свою исходную цель, город — реально спасённого', () => {
    // 1. Доктор + Фокусник
    let gDoc = createGame(
      { rules: { announceSaves: true } },
      [
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'doc', name: 'Доктор', role: 'doctor' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      11,
    ).state;
    gDoc = submitNightAction(gDoc, 'm', { kind: 'mafiaVote', target: 'c1' }).state;
    gDoc = submitNightAction(gDoc, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'c2'] }).state;
    gDoc = submitNightAction(gDoc, 'doc', { kind: 'ability', ability: 'heal', targets: ['c1'] }).state;
    gDoc = submitNightAction(gDoc, 'c1', { kind: 'pass' }).state;
    gDoc = submitNightAction(gDoc, 'c2', { kind: 'pass' }).state;
    const rDoc = resolveNight(gDoc);
    expect(players(rDoc.state).find((p) => p.id === 'c2')?.alive).toBe(true);
    const rawDocSaved = rDoc.events.find((e) => e.type === 'saved')!;
    expect(rawDocSaved.targets).toEqual(['c1']);
    expect(rawDocSaved.data.publicTarget).toBe('c2');
    const docViewSaved = viewFor(rDoc.state, 'doc').events.find((e) => e.type === 'saved');
    const c1ViewSaved = viewFor(rDoc.state, 'c1').events.find((e) => e.type === 'saved');
    const pubSavedDoc = viewFor(rDoc.state, null).events.find((e) => e.type === 'saved');
    expect(docViewSaved?.targets).toEqual(['c1']);
    expect(docViewSaved?.data).not.toHaveProperty('publicTarget');
    expect(c1ViewSaved?.redacted).toBe(true);
    expect(c1ViewSaved?.targets).toEqual([]);
    expect(pubSavedDoc?.redacted).toBe(true);
    expect(pubSavedDoc?.targets).toEqual([]);
    const pubWithTargetsDoc = projectEvent(rDoc.state, { ...rawDocSaved, stealth: { visibility: { all: true, players: [], teams: [] }, actors: false, targets: true, data: [] } }, 'c1');
    expect(pubWithTargetsDoc?.targets).toEqual(['c2']);
    for (const p of players(rDoc.state)) expect(findLeaks(rDoc.state, p.id)).toEqual([]);
    expect(findLeaks(rDoc.state, null)).toEqual([]);

    // 2. Телохранитель + Фокусник
    let gBg = createGame(
      { rules: { announceSaves: true } },
      [
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'bg', name: 'Телохранитель', role: 'bodyguard' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      12,
    ).state;
    gBg = submitNightAction(gBg, 'm', { kind: 'mafiaVote', target: 'c1' }).state;
    gBg = submitNightAction(gBg, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'c2'] }).state;
    gBg = submitNightAction(gBg, 'bg', { kind: 'ability', ability: 'guard', targets: ['c1'] }).state;
    gBg = submitNightAction(gBg, 'c1', { kind: 'pass' }).state;
    gBg = submitNightAction(gBg, 'c2', { kind: 'pass' }).state;
    const rBg = resolveNight(gBg);
    expect(players(rBg.state).find((p) => p.id === 'bg')?.alive).toBe(false);
    expect(players(rBg.state).find((p) => p.id === 'c2')?.alive).toBe(true);
    const rawBgSaved = rBg.events.find((e) => e.type === 'saved')!;
    expect(rawBgSaved.targets).toEqual(['c1']);
    expect(rawBgSaved.data.publicTarget).toBe('c2');
    const bgViewSaved = viewFor(rBg.state, 'bg').events.find((e) => e.type === 'saved');
    const c1ViewSavedBg = viewFor(rBg.state, 'c1').events.find((e) => e.type === 'saved');
    const pubSavedBg = viewFor(rBg.state, null).events.find((e) => e.type === 'saved');
    expect(bgViewSaved?.targets).toEqual(['c1']);
    expect(bgViewSaved?.data).not.toHaveProperty('publicTarget');
    expect(c1ViewSavedBg?.redacted).toBe(true);
    expect(c1ViewSavedBg?.targets).toEqual([]);
    expect(pubSavedBg?.redacted).toBe(true);
    expect(pubSavedBg?.targets).toEqual([]);
    const pubWithTargetsBg = projectEvent(rBg.state, { ...rawBgSaved, stealth: { visibility: { all: true, players: [], teams: [] }, actors: false, targets: true, data: [] } }, 'c1');
    expect(pubWithTargetsBg?.targets).toEqual(['c2']);
    for (const p of players(rBg.state)) expect(findLeaks(rBg.state, p.id)).toEqual([]);
    expect(findLeaks(rBg.state, null)).toEqual([]);
  });

  it('Отравитель + Доктор в первую ночь: лечение скрыто от мафии на 2-й ночи, цель выживает на 3-е утро', () => {
    let state = createGame(
      {},
      [
        { id: 'p', name: 'Отравитель', role: 'poisoner' },
        { id: 'd', name: 'Дон', role: 'don' },
        { id: 'doc', name: 'Доктор', role: 'doctor' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
        { id: 'c3', name: 'Мирный 3', role: 'civilian' },
      ],
      13,
    ).state;

    // Ночь 1: Отравитель травит c1, Доктор лечит c1 в ту же ночь
    state = submitNightAction(state, 'p', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'd', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'p', { kind: 'ability', ability: 'poison', targets: ['c1'] }).state;
    state = submitNightAction(state, 'doc', { kind: 'ability', ability: 'heal', targets: ['c1'] }).state;
    state = resolveNight(state).state;
    expect(players(state).find((pl) => pl.id === 'c1')?.alive).toBe(true);

    // Пропускаем день 1
    for (const id of aliveIds(state)) state = castVote(state, id, null).state;
    state = resolveVote(state).state;

    // Начало ночи 2: мафия всё ещё видит c1 в poisonedTargets (утечки лечения нет)
    expect(viewFor(state, 'p').night?.poisonedTargets).toEqual(['c1']);
    expect(viewFor(state, 'd').night?.poisonedTargets).toEqual(['c1']);
    expect(viewFor(state, 'doc').night?.poisonedTargets).toBeUndefined();

    // Ночь 2: Доктор лечит другого (c2), никто не атакует c1 — c1 должен выжить и без события saved
    state = submitNightAction(state, 'p', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'd', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'doc', { kind: 'ability', ability: 'heal', targets: ['c2'] }).state;
    const night2 = resolveNight(state);
    expect(players(night2.state).find((pl) => pl.id === 'c1')?.alive).toBe(true);
    expect(night2.events.some((e) => e.type === 'saved' && e.targets[0] === 'c1')).toBe(false);
    expect(night2.state.poisoned ?? []).toEqual([]);
  });

  it('Поджигатель + Фокусник: подмена цели douse не раскрывается через notDoused / ignite, горит фактическая цель', () => {
    // 1. Подмена c1 ↔ c2: Поджигатель думает, что облит c1, а фактически облит c2
    let s1 = createGame(
      {},
      [
        { id: 'a', name: 'Поджигатель', role: 'arsonist' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
        { id: 'c3', name: 'Мирный 3', role: 'civilian' },
      ],
      14,
    ).state;
    s1 = submitNightAction(s1, 'a', { kind: 'ability', ability: 'douse', targets: ['c1'] }).state;
    s1 = submitNightAction(s1, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'c2'] }).state;
    s1 = submitNightAction(s1, 'c1', { kind: 'pass' }).state;
    s1 = submitNightAction(s1, 'c2', { kind: 'pass' }).state;
    s1 = submitNightAction(s1, 'c3', { kind: 'pass' }).state;
    s1 = resolveNight(s1).state;
    for (const id of aliveIds(s1)) s1 = castVote(s1, id, null).state;
    s1 = resolveVote(s1).state;

    const opts1 = nightOptions(s1, 'a')!;
    expect(opts1.abilities.find((ab) => ab.id === 'douse')?.candidates).not.toContain('c1');
    expect(opts1.abilities.find((ab) => ab.id === 'douse')?.candidates).toContain('c2');
    expect(opts1.abilities.map((ab) => ab.id)).toContain('ignite');

    // Поджигает — сгорает фактическая цель c2, c1 выживает, оба списка очищены
    s1 = submitNightAction(s1, 'a', { kind: 'ability', ability: 'ignite', targets: ['a'] }).state;
    s1 = resolveNight(s1).state;
    expect(players(s1).find((p) => p.id === 'c2')?.death?.cause).toBe('arsonBurn');
    expect(players(s1).find((p) => p.id === 'c1')?.alive).toBe(true);
    expect(s1.doused ?? []).toEqual([]);
    expect(s1.dousedShown ?? []).toEqual([]);

    // 2. Подмена c1 ↔ сам Поджигатель: на Ночь 2 кнопка ignite всё равно доступна
    let s2 = createGame(
      {},
      [
        { id: 'a', name: 'Поджигатель', role: 'arsonist' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      15,
    ).state;
    s2 = submitNightAction(s2, 'a', { kind: 'ability', ability: 'douse', targets: ['c1'] }).state;
    s2 = submitNightAction(s2, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'a'] }).state;
    s2 = submitNightAction(s2, 'c1', { kind: 'pass' }).state;
    s2 = submitNightAction(s2, 'c2', { kind: 'pass' }).state;
    s2 = resolveNight(s2).state;
    for (const id of aliveIds(s2)) s2 = castVote(s2, id, null).state;
    s2 = resolveVote(s2).state;

    const opts2 = nightOptions(s2, 'a')!;
    expect(opts2.abilities.find((ab) => ab.id === 'douse')?.candidates).not.toContain('c1');
    expect(opts2.abilities.map((ab) => ab.id)).toContain('ignite');

    s2 = submitNightAction(s2, 'a', { kind: 'ability', ability: 'ignite', targets: ['a'] }).state;
    s2 = resolveNight(s2).state;
    expect(players(s2).every((p) => p.alive)).toBe(true);
    expect(s2.doused ?? []).toEqual([]);
    expect(s2.dousedShown ?? []).toEqual([]);
  });

  it('Шантажист + Фокусник при смерти реальной цели: мафия видит в журнале shownTarget', () => {
    let state = createGame(
      {},
      [
        { id: 'b', name: 'Шантажист', role: 'blackmailer' },
        { id: 'm', name: 'Мафия', role: 'mafia' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
        { id: 'c3', name: 'Мирный 3', role: 'civilian' },
      ],
      16,
    ).state;

    state = submitNightAction(state, 'b', { kind: 'mafiaVote', target: 'c1' }).state;
    state = submitNightAction(state, 'm', { kind: 'mafiaVote', target: 'c1' }).state;
    state = submitNightAction(state, 'b', { kind: 'ability', ability: 'silence', targets: ['c1'] }).state;
    state = submitNightAction(state, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'c2'] }).state;
    state = submitNightAction(state, 'c1', { kind: 'pass' }).state;
    state = submitNightAction(state, 'c2', { kind: 'pass' }).state;
    state = submitNightAction(state, 'c3', { kind: 'pass' }).state;
    state = resolveNight(state).state;

    expect(players(state).find((p) => p.id === 'c2')?.alive).toBe(false);
    expect(players(state).find((p) => p.id === 'c1')?.alive).toBe(true);

    const mafiaSilenced = viewFor(state, 'm').events.find((e) => e.type === 'silenced');
    expect(mafiaSilenced?.targets).toEqual(['c1']);
    const bmSilenced = viewFor(state, 'b').events.find((e) => e.type === 'silenced');
    expect(bmSilenced?.targets).toEqual(['c1']);
    expect(viewFor(state, 'c1').events.some((e) => e.type === 'silenced')).toBe(false);
    expect(viewFor(state, null).events.some((e) => e.type === 'silenced')).toBe(false);
  });

  it('Консильери + Фокусник: разведанная подменённая цель получает team black, но ally: false', () => {
    let state = createGame(
      {},
      [
        { id: 'd', name: 'Дон', role: 'don' },
        { id: 'con', name: 'Консильери', role: 'consigliere' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      21,
    ).state;
    // Ночь 1: Фокусник меняет c1 ↔ d, Консильери разведывает c1 и получает roleLearned: don
    state = submitNightAction(state, 'd', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'con', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'con', { kind: 'ability', ability: 'scout', targets: ['c1'] }).state;
    state = submitNightAction(state, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'd'] }).state;
    state = submitNightAction(state, 'c1', { kind: 'pass' }).state;
    state = submitNightAction(state, 'c2', { kind: 'pass' }).state;
    state = resolveNight(state).state;

    const donView = viewFor(state, 'd');
    const c1AsSeenByDon = donView.players.find((p) => p.id === 'c1')!;
    const conAsSeenByDon = donView.players.find((p) => p.id === 'con')!;
    const selfAsSeenByDon = donView.players.find((p) => p.id === 'd')!;
    expect(c1AsSeenByDon.role).toBe('don');
    expect(c1AsSeenByDon.team).toBe('black');
    expect(c1AsSeenByDon.ally).toBe(false);
    expect(conAsSeenByDon.ally).toBe(true);
    expect(selfAsSeenByDon.ally).toBe(true);
  });

  it('Отравитель + Фокусник при смерти реальной цели в Ночь 1: живой shownTarget сохраняет метку на Ночь 2 и не умирает', () => {
    let state = createGame(
      {},
      [
        { id: 'd', name: 'Дон', role: 'don' },
        { id: 'p', name: 'Отравитель', role: 'poisoner' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
        { id: 'c3', name: 'Мирный 3', role: 'civilian' },
      ],
      31,
    ).state;
    // Ночь 1: Отравитель травит c1, Фокусник меняет c1 ↔ c2, мафия убивает c2 (фактическая цель яда погибает)
    state = submitNightAction(state, 'd', { kind: 'mafiaVote', target: 'c1' }).state;
    state = submitNightAction(state, 'p', { kind: 'mafiaVote', target: 'c1' }).state;
    state = submitNightAction(state, 'p', { kind: 'ability', ability: 'poison', targets: ['c1'] }).state;
    state = submitNightAction(state, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'c2'] }).state;
    state = submitNightAction(state, 'c1', { kind: 'pass' }).state;
    state = submitNightAction(state, 'c2', { kind: 'pass' }).state;
    state = submitNightAction(state, 'c3', { kind: 'pass' }).state;
    state = resolveNight(state).state;

    expect(players(state).find((pl) => pl.id === 'c2')?.alive).toBe(false);
    expect(players(state).find((pl) => pl.id === 'c1')?.alive).toBe(true);
    for (const id of aliveIds(state)) state = castVote(state, id, null).state;
    state = resolveVote(state).state;

    // Ночь 2: у живого c1 остаётся метка яда (утечки подмены нет)
    expect(viewFor(state, 'd').night?.poisonedTargets).toEqual(['c1']);
    expect(viewFor(state, 'p').night?.poisonedTargets).toEqual(['c1']);

    // На 3-е утро c1 не погибает и без события saved
    state = submitNightAction(state, 'd', { kind: 'mafiaVote', target: null }).state;
    state = submitNightAction(state, 'p', { kind: 'mafiaVote', target: null }).state;
    for (const id of aliveIds(state).filter((x) => x !== 'd' && x !== 'p')) {
      state = submitNightAction(state, id, { kind: 'pass' }).state;
    }
    const night2 = resolveNight(state);
    expect(players(night2.state).find((pl) => pl.id === 'c1')?.alive).toBe(true);
    expect(night2.events.some((e) => e.type === 'saved')).toBe(false);
    expect(night2.state.poisoned ?? []).toEqual([]);
  });

  it('Поджигатель + Фокусник: ignited.targets использует dousedShown, хотя сгорает фактическая цель', () => {
    let state = createGame(
      {},
      [
        { id: 'a', name: 'Поджигатель', role: 'arsonist' },
        { id: 'f', name: 'Фокусник', role: 'magician' },
        { id: 'c1', name: 'Мирный 1', role: 'civilian' },
        { id: 'c2', name: 'Мирный 2', role: 'civilian' },
      ],
      32,
    ).state;
    state = submitNightAction(state, 'a', { kind: 'ability', ability: 'douse', targets: ['c1'] }).state;
    state = submitNightAction(state, 'f', { kind: 'ability', ability: 'swap', targets: ['c1', 'c2'] }).state;
    state = submitNightAction(state, 'c1', { kind: 'pass' }).state;
    state = submitNightAction(state, 'c2', { kind: 'pass' }).state;
    state = resolveNight(state).state;
    for (const id of aliveIds(state)) state = castVote(state, id, null).state;
    state = resolveVote(state).state;

    state = submitNightAction(state, 'a', { kind: 'ability', ability: 'ignite', targets: ['a'] }).state;
    const night2 = resolveNight(state);
    const ignited = night2.events.find((e) => e.type === 'ignited');
    expect(ignited?.targets).toEqual(['c1']);
    expect(players(night2.state).find((pl) => pl.id === 'c2')?.death?.cause).toBe('arsonBurn');
    expect(players(night2.state).find((pl) => pl.id === 'c1')?.alive).toBe(true);
  });

  it('Телохранитель + «Перепутанные адреса» + Фокусник не создаёт невозможный self-guard saved', () => {
    // Подбираем seed, где addressesSwapped меняет местами p1 и p4
    let foundSeed = -1;
    let resState: GameState | null = null;
    let savedEvent: GameEvent | undefined;
    for (let seed = 1; seed < 400; seed++) {
      let state = createGame(
        { rules: { cityEventsChance: 0 } },
        [
          { id: 'p1', name: 'Телохранитель', role: 'bodyguard' },
          { id: 'p2', name: 'Фокусник', role: 'magician' },
          { id: 'p3', name: 'Мафия', role: 'mafia' },
          { id: 'p4', name: 'Мирный 4', role: 'civilian' },
          { id: 'p5', name: 'Мирный 5', role: 'civilian' },
          { id: 'p6', name: 'Мирный 6', role: 'civilian' },
        ],
        seed,
      ).state;
      state.night!.swappedAddresses = true;
      state = submitNightAction(state, 'p1', { kind: 'ability', ability: 'guard', targets: ['p4'] }).state;
      state = submitNightAction(state, 'p2', { kind: 'ability', ability: 'swap', targets: ['p4', 'p5'] }).state;
      state = submitNightAction(state, 'p3', { kind: 'mafiaVote', target: 'p4' }).state;
      state = submitNightAction(state, 'p4', { kind: 'pass' }).state;
      state = submitNightAction(state, 'p5', { kind: 'pass' }).state;
      state = submitNightAction(state, 'p6', { kind: 'pass' }).state;
      const r = resolveNight(state);
      const sw = r.events.find((e) => e.type === 'addressesSwapped');
      if (sw && sw.targets.includes('p1') && sw.targets.includes('p4')) {
        foundSeed = seed;
        resState = r.state;
        savedEvent = r.events.find((e) => e.type === 'saved' && e.data.by === 'guard');
        break;
      }
    }
    expect(foundSeed).toBeGreaterThan(0);
    expect(resState).not.toBeNull();
    expect(savedEvent).toBeDefined();
    expect(savedEvent!.actors[0]).toBe('p1');
    expect(savedEvent!.targets[0]).toBe('p4');
    expect(savedEvent!.targets[0]).not.toBe(savedEvent!.actors[0]);
    expect(players(resState!).find((p) => p.id === 'p1')?.alive).toBe(false);
    expect(players(resState!).find((p) => p.id === 'p5')?.alive).toBe(true);
    const guardViewSaved = viewFor(resState!, 'p1').events.find((e) => e.type === 'saved' && e.data.by === 'guard');
    expect(guardViewSaved?.targets[0]).toBe('p4');
    expect(guardViewSaved?.targets[0]).not.toBe(guardViewSaved?.actors[0]);
  });

  it('Всего 29 ролей в каталоге', () => {
    expect(ROLE_IDS).toHaveLength(29);
  });
});
