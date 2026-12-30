import { CITY_EVENT_IDS, castVote, createGame, resolveVote, submitNightAction, resolveNight } from '@mafia/engine';
import { describe, expect, it, vi } from 'vitest';
import { eventsFor, newGame, nightKill, snapshot } from '../test/fixtures';
import { digest, lastPhaseMarker, segment } from './digest';
import { Presenter } from './presenter';

const ROLES = ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian'] as const;

describe('digest — пересказ событий', () => {
  it('утро: погибший с открытой ролью, без убийцы для мирного', () => {
    const state = nightKill(newGame([...ROLES]), 'm4');
    const night = segment(eventsFor(state, 'm5'), 'nightStarted');
    const report = digest(night, { me: 'm5', night: true });
    expect(report.public).toEqual([{ kind: 'death', player: 'm4', cause: 'mafiaKill', role: 'civilian', by: [] }]);
    expect(report.private).toEqual([]);
  });

  it('мафия видит своего исполнителя, мирные — нет', () => {
    const state = nightKill(newGame([...ROLES]), 'm4');
    const forMafia = digest(segment(eventsFor(state, 'm1'), 'nightStarted'), { me: 'm1', night: true });
    expect(forMafia.public[0]).toMatchObject({ kind: 'death', by: ['m1'] });
    expect(forMafia.private.some((b) => b.kind === 'mafiaTarget')).toBe(true);
  });

  it('тихая ночь и спасение: «никто не погиб» и анонимное «кого-то спасли»', () => {
    let s = newGame([...ROLES]);
    s = submitNightAction(s, 'm1', { kind: 'mafiaVote', target: 'm4' }).state;
    s = submitNightAction(s, 'm2', { kind: 'pass' }).state;
    s = submitNightAction(s, 'm3', { kind: 'ability', ability: 'heal', targets: ['m4'] }).state;
    s = submitNightAction(s, 'm4', { kind: 'pass' }).state;
    s = submitNightAction(s, 'm5', { kind: 'pass' }).state;
    s = resolveNight(s).state;
    const forCivilian = digest(segment(eventsFor(s, 'm5'), 'nightStarted'), { me: 'm5', night: true });
    expect(forCivilian.public).toEqual([{ kind: 'quietNight' }, { kind: 'saved', target: null, by: null, mine: false, phase: 'night' }]);
    const forDoctor = digest(segment(eventsFor(s, 'm3'), 'nightStarted'), { me: 'm3', night: true });
    expect(forDoctor.private).toContainEqual({ kind: 'saved', target: 'm4', by: 'heal', mine: true, phase: 'night' });
  });

  it('результат проверки Комиссара — только в личном', () => {
    let s = newGame([...ROLES]);
    s = submitNightAction(s, 'm1', { kind: 'mafiaVote', target: 'm5' }).state;
    s = submitNightAction(s, 'm2', { kind: 'ability', ability: 'check', targets: ['m1'] }).state;
    for (const id of ['m3', 'm4', 'm5']) s = submitNightAction(s, id, { kind: 'pass' }).state;
    s = resolveNight(s).state;
    const forComm = digest(segment(eventsFor(s, 'm2'), 'nightStarted'), { me: 'm2', night: true });
    expect(forComm.private).toContainEqual({ kind: 'checked', target: 'm1', isMafia: true });
    const forOther = digest(segment(eventsFor(s, 'm4'), 'nightStarted'), { me: 'm4', night: true });
    expect(forOther.private.some((b) => b.kind === 'checked')).toBe(false);
  });

  it('вечер: итог голосования и казнь, сцены «Кино» уходят в личное', () => {
    let s = nightKill(newGame([...ROLES]), 'm5');
    for (const id of ['m2', 'm3', 'm4']) s = castVote(s, id, 'm1').state;
    s = castVote(s, 'm1', 'm2').state;
    s = resolveVote(s).state;
    const events = eventsFor(s, 'm4');
    expect(lastPhaseMarker(events)).toBe('dayStarted');
    const report = digest(segment(events, 'dayStarted'), { me: 'm4' });
    expect(report.public[0]).toMatchObject({ kind: 'voteResult', outcome: 'condemned', leaders: ['m1'] });
    expect(report.public).toContainEqual({ kind: 'death', player: 'm1', cause: 'execution', role: 'mafia', by: [] });

    const withScene = digest([], { me: 'm2', scenes: [{ id: 9, round: 1, ability: 'heal', role: 'doctor', saved: true }], night: true });
    expect(withScene.private).toEqual([{ kind: 'scene', scene: { id: 9, round: 1, ability: 'heal', role: 'doctor', saved: true } }]);
  });
});

describe('Presenter — очередь представлений', () => {
  it('начало партии — раздача роли; утро — итоги ночи; «готов» после просмотра', () => {
    const done = vi.fn();
    const presenter = new Presenter(done);
    const start = newGame([...ROLES]);
    presenter.update({
      game: snapshot(start, 'm4', 'night'),
      events: eventsFor(start, 'm4'),
      scenes: [],
      fresh: eventsFor(start, 'm4'),
      initial: false,
      readyStep: -1,
      narrator: false,
      roleSeen: false,
    });
    expect(presenter.current?.kind).toBe('roleReveal');
    presenter.complete(presenter.current!.id);

    const morning = nightKill(start, 'm5');
    presenter.update({
      game: snapshot(morning, 'm4', 'morning', { step: 2 }),
      events: eventsFor(morning, 'm4'),
      scenes: [],
      fresh: [],
      initial: false,
      readyStep: -1,
      narrator: false,
      roleSeen: true,
    });
    const report = presenter.current;
    expect(report).toMatchObject({ kind: 'nightReport', step: 2, round: 1 });
    // повторный снимок того же утра не ставит отчёт второй раз
    presenter.update({
      game: snapshot(morning, 'm4', 'morning', { step: 2 }),
      events: eventsFor(morning, 'm4'),
      scenes: [],
      fresh: [],
      initial: false,
      readyStep: -1,
      narrator: false,
      roleSeen: true,
    });
    expect(presenter.size).toBe(1);
    presenter.complete(report!.id);
    expect(done).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'nightReport', step: 2 }));
    expect(presenter.current).toBeNull();
  });

  it('после переподключения, когда «готов» уже отправлен, отчёт не повторяется', () => {
    const presenter = new Presenter();
    const morning = nightKill(newGame([...ROLES]), 'm5');
    presenter.update({
      game: snapshot(morning, 'm4', 'morning', { step: 2 }),
      events: eventsFor(morning, 'm4'),
      scenes: [],
      fresh: [],
      initial: true,
      readyStep: 2,
      narrator: false,
      roleSeen: true,
    });
    expect(presenter.current).toBeNull();
  });

  it('ведущему отчёты не показываются', () => {
    const presenter = new Presenter();
    const morning = nightKill(newGame([...ROLES]), 'm5');
    presenter.update({
      game: snapshot(morning, null, 'morning', { step: 2 }, true),
      events: eventsFor(morning, null, true),
      scenes: [],
      fresh: [],
      initial: false,
      readyStep: -1,
      narrator: true,
      roleSeen: true,
    });
    expect(presenter.current).toBeNull();
  });

  it('предфинальный ночной отчёт не раскрывает секреты чужих ролей при победе мафии', () => {
    let s = createGame(
      { rules: { revealRoleOnDeath: false, revealDeathCause: false, announceSaves: false } },
      [
        { id: 'm1', name: 'Аня', role: 'priest' },
        { id: 'm2', name: 'Борис', role: 'lawyer' },
        { id: 'm3', name: 'Вера', role: 'mafia' },
        { id: 'm4', name: 'Гоша', role: 'commissioner' },
      ],
      'seed-leak',
    ).state;
    s = submitNightAction(s, 'm1', { kind: 'ability', ability: 'bless', targets: ['m4'] }).state;
    s = submitNightAction(s, 'm2', { kind: 'ability', ability: 'cover', targets: ['m3'] }).state;
    s = submitNightAction(s, 'm2', { kind: 'mafiaVote', target: 'm4' }).state;
    s = submitNightAction(s, 'm3', { kind: 'mafiaVote', target: 'm4' }).state;
    s = submitNightAction(s, 'm4', { kind: 'ability', ability: 'check', targets: ['m3'] }).state;
    s = resolveNight(s).state;
    expect(s.phase).toBe('ended');

    const presenter = new Presenter();
    presenter.update({
      game: snapshot(s, 'm1', 'ended', { step: 2 }),
      events: eventsFor(s, 'm1'),
      scenes: [],
      fresh: [],
      initial: false,
      readyStep: -1,
      narrator: false,
      roleSeen: true,
    });
    const report = presenter.current;
    expect(report?.kind).toBe('nightReport');
    if (!report || report.kind !== 'nightReport') throw new Error('expected nightReport');
    expect(report.report.private.some((b) => b.kind === 'mafiaTarget')).toBe(false);
    expect(report.report.private.some((b) => b.kind === 'covered')).toBe(false);
    expect(report.report.private.some((b) => b.kind === 'checked')).toBe(false);
    expect(report.report.private).toContainEqual({ kind: 'blessedBy', target: 'm4' });
    expect(report.report.public[0]).toEqual({ kind: 'death', player: 'm4', cause: null, role: null, by: [] });
    expect(report.report.public.some((b) => b.kind === 'saved')).toBe(false);
  });

  it('утреннее событие города попадает в утренний отчёт и не дублируется в вечернем приговоре', () => {
    const disabledCityEvents = CITY_EVENT_IDS.filter((id) => id !== 'twoAlibi');
    let s = createGame(
      { rules: { cityEventsChance: 100, disabledCityEvents, revealRoleOnDeath: false, votingMode: 'secret' } },
      [
        { id: 'm1', name: 'Аня', role: 'mafia' },
        { id: 'm2', name: 'Борис', role: 'commissioner' },
        { id: 'm3', name: 'Вера', role: 'doctor' },
        { id: 'm4', name: 'Гоша', role: 'civilian' },
        { id: 'm5', name: 'Даша', role: 'civilian' },
      ],
      'ce-morning',
    ).state;
    for (const p of s.players) {
      s = submitNightAction(s, p.id, p.team === 'black' ? { kind: 'mafiaVote', target: null } : { kind: 'pass' }).state;
    }
    s = resolveNight(s).state;
    const morningEvents = eventsFor(s, 'm4');
    const presenter = new Presenter();
    presenter.update({
      game: snapshot(s, 'm4', 'morning', { step: 2 }),
      events: morningEvents,
      scenes: [],
      fresh: [],
      initial: false,
      readyStep: -1,
      narrator: false,
      roleSeen: true,
    });
    const morning = presenter.current;
    expect(morning?.kind).toBe('nightReport');
    if (morning?.kind !== 'nightReport') throw new Error('expected nightReport');
    expect(morning.report.public.some((b) => b.kind === 'cityEvent' && b.eventId === 'twoAlibi')).toBe(true);
    presenter.complete(morning.id);

    for (const id of ['m2', 'm3', 'm4', 'm5']) s = castVote(s, id, 'm1').state;
    s = resolveVote(s).state;
    presenter.update({
      game: snapshot(s, 'm4', 'evening', { step: 4 }),
      events: eventsFor(s, 'm4'),
      scenes: [],
      fresh: [],
      initial: false,
      readyStep: -1,
      narrator: false,
      roleSeen: true,
    });
    const verdict = presenter.current;
    expect(verdict?.kind).toBe('verdict');
    if (verdict?.kind !== 'verdict') throw new Error('expected verdict');
    expect(verdict.report.public.some((b) => b.kind === 'cityEvent')).toBe(false);
  });

  it('lastNote вскрывает роль казнённого в приговоре даже при revealRoleOnDeath: false', () => {
    const disabledCityEvents = CITY_EVENT_IDS.filter((id) => id !== 'lastNote');
    let s = createGame(
      { rules: { cityEventsChance: 100, disabledCityEvents, revealRoleOnDeath: false, votingMode: 'secret' } },
      [
        { id: 'm1', name: 'Аня', role: 'mafia' },
        { id: 'm2', name: 'Борис', role: 'commissioner' },
        { id: 'm3', name: 'Вера', role: 'doctor' },
        { id: 'm4', name: 'Гоша', role: 'civilian' },
        { id: 'm5', name: 'Даша', role: 'civilian' },
      ],
      'ce-last-note',
    ).state;
    for (const p of s.players) {
      s = submitNightAction(s, p.id, p.team === 'black' ? { kind: 'mafiaVote', target: null } : { kind: 'pass' }).state;
    }
    s = resolveNight(s).state;
    for (const id of ['m2', 'm3', 'm4']) s = castVote(s, id, 'm5').state;
    s = resolveVote(s).state;
    const report = digest(segment(eventsFor(s, 'm4'), 'dayStarted'), { me: 'm4', rules: s.config.rules });
    expect(report.public.find((b) => b.kind === 'death')).toMatchObject({ player: 'm5', role: 'civilian' });
  });

  it('digest скрывает причину смерти и публичное спасение при causeHidden и фильтрует silenced по silencedIds', () => {
    const report = digest(
      [
        {
          id: 1,
          round: 2,
          phase: 'night',
          type: 'death',
          actors: [],
          targets: ['m2'],
          data: { cause: 'mafiaKill', causeHidden: true },
          redacted: false,
        },
        {
          id: 2,
          round: 2,
          phase: 'night',
          type: 'saved',
          actors: ['m3'],
          targets: ['m4'],
          data: { by: 'heal', attack: 'mafiaKill', causeHidden: true },
          redacted: false,
        },
        {
          id: 3,
          round: 2,
          phase: 'night',
          type: 'silenced',
          actors: ['m1'],
          targets: ['m5'],
          data: {},
          redacted: false,
        },
      ],
      {
        me: 'm1',
        night: true,
        silencedIds: new Set(),
      },
    );
    expect(report.public.find((b) => b.kind === 'death')).toMatchObject({ player: 'm2', cause: null });
    expect(report.public.some((b) => b.kind === 'saved')).toBe(false);
    expect(report.public.some((b) => b.kind === 'silenced')).toBe(false);
  });

  it('openCourt показывает ballots в приговоре даже при votingMode: secret', () => {
    const disabledCityEvents = CITY_EVENT_IDS.filter((id) => id !== 'openCourt');
    let s = createGame(
      { rules: { cityEventsChance: 100, disabledCityEvents, votingMode: 'secret' } },
      [
        { id: 'm1', name: 'Аня', role: 'mafia' },
        { id: 'm2', name: 'Борис', role: 'commissioner' },
        { id: 'm3', name: 'Вера', role: 'doctor' },
        { id: 'm4', name: 'Гоша', role: 'civilian' },
        { id: 'm5', name: 'Даша', role: 'civilian' },
      ],
      'ce-open-court',
    ).state;
    for (const p of s.players) {
      s = submitNightAction(s, p.id, p.team === 'black' ? { kind: 'mafiaVote', target: null } : { kind: 'pass' }).state;
    }
    s = resolveNight(s).state;
    for (const id of ['m2', 'm3', 'm4']) s = castVote(s, id, 'm5').state;
    s = resolveVote(s).state;
    const report = digest(segment(eventsFor(s, 'm4'), 'dayStarted'), { me: 'm4', rules: s.config.rules });
    expect(report.public.some((b) => b.kind === 'ballots')).toBe(true);
  });
});
