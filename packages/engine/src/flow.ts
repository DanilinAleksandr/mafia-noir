/**
 * Общий ход игры: смерти и их цепочки, отложенные решения, смена фаз, конец игры.
 */
import { triggerMorningCityEvent } from './cityEvents';
import { hasPassive, winOf } from './roles';
import {
  ALL,
  EngineError,
  type Ctx,
  alivePlayers,
  begin,
  emit,
  findPlayer,
  finish,
  getPlayer,
  stealthAll,
  toPlayers,
  toTeam,
} from './state';
import type {
  DeathCause,
  Decision,
  GameResult,
  GameState,
  PendingDecision,
  PlayerId,
  RoleId,
  StealthView,
  StepResult,
  ViewDecision,
  Visibility,
} from './types';
import { checkWin } from './win';

export interface Kill {
  victim: PlayerId;
  cause: DeathCause;
  killer: PlayerId | null;
}

/** Скрытный вид события «спасён»: анонимное объявление всем, если это включено правилами (и нет Густого тумана). */
export function saveStealth(state: GameState): StealthView | null {
  if (state.phase === 'night' && state.night?.thickFog) return null;
  return state.config.rules.announceSaves ? stealthAll() : null;
}

/**
 * Замкнуть список смертей по цепочкам: Бомж гибнет вместе с хозяином, влюблённый — вместе с парой.
 * Ничего не меняет, только возвращает упорядоченный список.
 *
 * @param hoboHosts хозяин → Бомжи, ночующие у него этой ночью
 */
export function closeDeaths(state: GameState, direct: Kill[], hoboHosts: Map<PlayerId, PlayerId[]>): Kill[] {
  const out: Kill[] = [];
  const dead = new Set<PlayerId>();
  const queue = [...direct];
  while (queue.length > 0) {
    const kill = queue.shift() as Kill;
    const victim = findPlayer(state, kill.victim);
    if (!victim || !victim.alive || dead.has(kill.victim)) continue;
    dead.add(kill.victim);
    out.push(kill);
    for (const hobo of hoboHosts.get(kill.victim) ?? []) {
      queue.push({ victim: hobo, cause: 'hoboWithHost', killer: null });
    }
    for (const [a, b] of state.lovers) {
      if (a === kill.victim) queue.push({ victim: b, cause: 'loverGrief', killer: null });
      if (b === kill.victim) queue.push({ victim: a, cause: 'loverGrief', killer: null });
    }
  }
  return out;
}

/** Применить смерти: пометить погибших, записать события, поставить в очередь выстрелы Охотников. */
export function applyDeaths(ctx: Ctx, kills: Kill[]): void {
  const s = ctx.state;
  const rules = s.config.rules;
  for (const kill of kills) {
    const p = getPlayer(s, kill.victim);
    if (!p.alive) continue;
    const hideNightCause = s.phase === 'night' && Boolean(s.night?.thickFog);
    p.alive = false;
    p.death = { round: s.round, phase: s.phase, cause: kill.cause, ...(hideNightCause ? { causeHidden: true } : {}) };
    let visibility: Visibility;
    if (kill.cause === 'mafiaKill') visibility = toTeam('black');
    else if (kill.killer) visibility = toPlayers(kill.killer);
    else if (kill.cause === 'execution' || (rules.revealDeathCause && !hideNightCause)) visibility = ALL;
    else visibility = toPlayers();

    emit(ctx, 'death', {
      actors: kill.killer ? [kill.killer] : [],
      targets: [p.id],
      data: { cause: kill.cause, ...(hideNightCause ? { causeHidden: true } : {}) },
      visibility,
      stealth: visibility.all
        ? null
        : stealthAll({
            targets: true,
            data: rules.revealDeathCause && !hideNightCause ? ['cause'] : [],
          }),
    });
    p.death.eventId = s.log.length;
    if (rules.revealRoleOnDeath) revealRole(ctx, p.id);

    if (hasPassive(p.role, 'lastShot')) {
      // Любовница, заблокировавшая Охотника ночью, лишает его и предсмертного выстрела этой ночью
      const blocked = s.phase === 'night' && (s.night?.blocked.includes(p.id) ?? false);
      if (!blocked) s.pending.push({ kind: 'hunterShot', playerId: p.id });
    }
  }
}

function revealRole(ctx: Ctx, id: PlayerId): void {
  const p = getPlayer(ctx.state, id);
  if (p.revealed) return;
  p.revealed = true;
  emit(ctx, 'roleRevealed', { targets: [id], data: { role: p.role }, visibility: ALL });
}

/**
 * Удар вне ночного разрешения (выстрел Охотника, взрыв Подрывника).
 * Лечение уже не действует, но щит Героя срабатывает.
 */
export function strike(ctx: Ctx, attacker: PlayerId, targetId: PlayerId, cause: DeathCause): void {
  const s = ctx.state;
  const target = getPlayer(s, targetId);
  const causeHidden = Boolean(s.night?.thickFog) || undefined;
  if (target.tempArmor) {
    target.tempArmor = false;
    emit(ctx, 'saved', {
      actors: [target.id],
      targets: [target.id],
      data: { by: 'armor', attack: cause, tempArmor: true, ...(causeHidden ? { causeHidden: true } : {}) },
      visibility: toPlayers(target.id),
      stealth: saveStealth(s),
    });
    return;
  }
  if (target.armor) {
    target.armor = false;
    emit(ctx, 'saved', {
      actors: [target.id],
      targets: [target.id],
      data: { by: 'armor', attack: cause, ...(causeHidden ? { causeHidden: true } : {}) },
      visibility: toPlayers(target.id),
      stealth: saveStealth(s),
    });
    return;
  }
  applyDeaths(ctx, closeDeaths(s, [{ victim: targetId, cause, killer: attacker }], new Map()));
}

/** Казнить одного или нескольких приговорённых и продолжить игру. */
export function executeMany(ctx: Ctx, condemnedIds: readonly PlayerId[]): void {
  const s = ctx.state;
  const day = s.day;
  if (day) {
    day.condemned = null;
    day.condemnedList = undefined;
  }

  const kills: Kill[] = condemnedIds.map((id) => ({ victim: id, cause: 'execution', killer: null }));
  applyDeaths(ctx, closeDeaths(s, kills, new Map()));

  for (const condemnedId of condemnedIds) {
    const voters = day
      ? Object.entries(day.votes)
          .filter(([, target]) => target === condemnedId)
          .map(([voter]) => voter)
      : [];
    const p = getPlayer(s, condemnedId);
    s.lastExecution = {
      target: condemnedId,
      hadBlackVoter: voters.some((v) => getPlayer(s, v).team === 'black'),
    };
    if (day?.revealExecutedRole) revealRole(ctx, condemnedId);
    if (day?.bounty && (p.team === 'black' || p.role === 'maniac' || p.role === 'arsonist')) {
      s.pendingBonusLeak = true;
    }
    if (winOf(p.role, s.config.rules) === 'executed') {
      s.personalWinners.push(p.id);
      const role: RoleId = p.role;
      p.revealed = true;
      emit(ctx, 'personalWin', { targets: [p.id], data: { role }, visibility: ALL });
    }
    if (hasPassive(p.role, 'blast')) {
      s.pending.push({ kind: 'bomberBlast', playerId: p.id, voters });
    }
  }
  s.transition = 'toNight';
  advance(ctx);
}

/** Казнить приговорённого и продолжить игру. */
export function execute(ctx: Ctx, condemnedId: PlayerId): void {
  executeMany(ctx, [condemnedId]);
}

// ───────────────────────────── отложенные решения ─────────────────────────────

/** Из кого может выбирать тот, от кого ждут решения. */
export function pendingOptions(state: GameState, pending: PendingDecision): PlayerId[] {
  switch (pending.kind) {
    case 'hunterShot':
      return alivePlayers(state)
        .filter((p) => p.id !== pending.playerId)
        .map((p) => p.id);
    case 'bomberBlast':
      return alivePlayers(state)
        .filter((p) => pending.voters.includes(p.id))
        .map((p) => p.id);
    case 'judgeVeto':
      return [];
  }
}

function pendingValid(state: GameState, pending: PendingDecision): boolean {
  switch (pending.kind) {
    case 'hunterShot':
    case 'bomberBlast':
      return pendingOptions(state, pending).length > 0;
    case 'judgeVeto': {
      const judge = findPlayer(state, pending.playerId);
      if (!judge?.alive || judge.vetoUsed) return false;
      if (pending.condemnedList && pending.condemnedList.length > 0) {
        const current = state.day?.condemnedList;
        return Boolean(
          current &&
            current.length === pending.condemnedList.length &&
            pending.condemnedList.every((id) => current.includes(id) && findPlayer(state, id)?.alive),
        );
      }
      const condemned = findPlayer(state, pending.condemned);
      return Boolean(condemned?.alive && state.day?.condemned === pending.condemned);
    }
  }
}

/** Решение, которого сейчас ждёт игра, или null. */
export function currentDecision(state: GameState): (ViewDecision & { playerId: PlayerId }) | null {
  const head = state.pending[0];
  if (!head || state.phase === 'ended') return null;
  return {
    kind: head.kind,
    playerId: head.playerId,
    options: pendingOptions(state, head),
    condemned: head.kind === 'judgeVeto' ? head.condemned : null,
    ...(head.kind === 'judgeVeto' && head.condemnedList ? { condemnedList: [...head.condemnedList] } : {}),
  };
}

/** Принять решение игрока (выстрел Охотника, взрыв Подрывника, отмена Судьи). */
export function submitDecision(state: GameState, playerId: PlayerId, decision: Decision): StepResult {
  if (state.phase === 'ended') throw new EngineError('WRONG_PHASE', 'Игра уже закончилась');
  const head = state.pending[0];
  if (!head) throw new EngineError('NO_DECISION', 'Сейчас игра не ждёт ничьего решения');
  if (head.playerId !== playerId) throw new EngineError('NO_DECISION', 'Сейчас решение принимает другой игрок');
  if (head.kind !== decision.kind) {
    throw new EngineError('INVALID_ACTION', `Ожидается решение «${head.kind}», получено «${decision.kind}»`);
  }

  const ctx = begin(state);
  const s = ctx.state;
  const pending = s.pending[0] as PendingDecision;
  const options = pendingOptions(s, pending);

  if (decision.kind === 'hunterShot') {
    if (decision.target !== null && !options.includes(decision.target)) {
      throw new EngineError('INVALID_TARGET', 'В этого игрока стрелять нельзя');
    }
    s.pending.shift();
    if (decision.target !== null) strike(ctx, playerId, decision.target, 'hunterShot');
    advance(ctx);
  } else if (decision.kind === 'bomberBlast') {
    if (!options.includes(decision.target)) {
      throw new EngineError('INVALID_TARGET', 'Забрать можно только живого игрока, голосовавшего против');
    }
    s.pending.shift();
    strike(ctx, playerId, decision.target, 'bomberBlast');
    advance(ctx);
  } else {
    const judgePending = pending as Extract<PendingDecision, { kind: 'judgeVeto' }>;
    const condemned = judgePending.condemned;
    const targets = judgePending.condemnedList && judgePending.condemnedList.length > 0 ? judgePending.condemnedList : [condemned];
    s.pending.shift();
    if (decision.veto) {
      getPlayer(s, playerId).vetoUsed = true;
      if (s.day) {
        s.day.condemned = null;
        s.day.condemnedList = undefined;
      }
      for (const target of targets) {
        emit(ctx, 'voteCancelled', {
          actors: [playerId],
          targets: [target],
          data: {},
          visibility: toPlayers(playerId),
          stealth: stealthAll({ targets: true }),
        });
      }
      s.transition = 'toNight';
      advance(ctx);
    } else {
      dropInvalidPending(s);
      const next = s.pending[0];
      const anotherJudge = next?.kind === 'judgeVeto' && next.condemned === condemned;
      if (!anotherJudge) executeMany(ctx, targets);
    }
  }
  return finish(ctx);
}

/**
 * Решение по умолчанию для таймаута: Охотник не стреляет, Судья не отменяет,
 * Подрывник забирает случайного из голосовавших против.
 */
export function resolvePendingDefault(state: GameState): StepResult {
  const head = currentDecision(state);
  if (!head) throw new EngineError('NO_DECISION', 'Сейчас игра не ждёт ничьего решения');
  if (head.kind === 'hunterShot') return submitDecision(state, head.playerId, { kind: 'hunterShot', target: null });
  if (head.kind === 'judgeVeto') return submitDecision(state, head.playerId, { kind: 'judgeVeto', veto: false });
  // случайный выбор должен продвинуть ГСЧ состояния: тянем число здесь и сохраняем сдвиг
  const ctx = begin(state);
  const target = ctx.rng.pick(head.options);
  const advanced = finish(ctx).state;
  return submitDecision(advanced, head.playerId, { kind: 'bomberBlast', target });
}

function dropInvalidPending(state: GameState): void {
  while (state.pending.length > 0 && !pendingValid(state, state.pending[0] as PendingDecision)) {
    state.pending.shift();
  }
}

// ───────────────────────────── смена фаз ─────────────────────────────

/**
 * Продвинуть игру, когда очередной шаг завершён: если никто не должен принять решение,
 * проверить победу и перейти к следующей фазе.
 */
export function advance(ctx: Ctx): void {
  const s = ctx.state;
  if (s.phase === 'ended') return;
  if (
    s.config.rules.jesterWinEndsGame &&
    s.personalWinners.some((id) => findPlayer(s, id)?.role === 'jester')
  ) {
    const jesterWin = checkWin(s);
    if (jesterWin) {
      endGame(ctx, jesterWin);
      return;
    }
  }
  dropInvalidPending(s);
  if (s.pending.length > 0) return;
  const result = checkWin(s);
  if (result) {
    endGame(ctx, result);
    return;
  }
  if (s.transition === 'toDay') startDay(ctx);
  else if (s.transition === 'toNight') startNight(ctx);
}

function startDay(ctx: Ctx): void {
  const s = ctx.state;
  const night = s.night;
  const lastNightVisitors = night?.visitors ?? [];
  // временные бронежилеты действуют только 1 ночь
  for (const p of s.players) {
    if (p.tempArmor) p.tempArmor = false;
  }
  const stillAlive = (id: PlayerId): boolean => findPlayer(s, id)?.alive ?? false;
  s.day = {
    stage: 'vote',
    candidates: null,
    votes: {},
    silenced: (night?.silenced ?? []).filter(stillAlive),
    protected: (night?.blessed ?? []).filter(stillAlive),
    ...(night?.blessedBy ? { protectedBy: night.blessedBy } : {}),
    condemned: null,
  };
  s.night = null;
  s.phase = 'day';
  s.transition = null;
  emit(ctx, 'dayStarted', { data: {}, visibility: ALL });
  triggerMorningCityEvent(ctx, lastNightVisitors);
}

function startNight(ctx: Ctx): void {
  const s = ctx.state;
  // «Главная тема выпуска»: если игрока не казнили днём, на ночь выдаём ему щит
  const headlineId = s.day?.headlineTarget;
  if (headlineId) {
    const target = findPlayer(s, headlineId);
    if (target?.alive) {
      target.tempArmor = true;
      emit(ctx, 'shieldGranted', { targets: [headlineId], data: { source: 'headlineShield' }, visibility: ALL });
    }
  }
  const fx = s.nextNightEffects;
  s.nextNightEffects = undefined;
  let volunteerId: PlayerId | null = null;
  if (fx?.volunteer) {
    if (typeof fx.volunteer === 'string' && findPlayer(s, fx.volunteer)?.alive) {
      volunteerId = fx.volunteer;
    } else {
      const aliveCivs = alivePlayers(s).filter((p) => p.role === 'civilian');
      if (aliveCivs.length > 0) volunteerId = ctx.rng.pick(aliveCivs).id;
    }
  }
  s.round += 1;
  s.day = null;
  s.night = {
    actions: {},
    blocked: [],
    silenced: [],
    blessed: [],
    ...(fx?.thickFog ? { thickFog: true } : {}),
    ...(fx?.fullMoon ? { fullMoon: true } : {}),
    ...(fx?.swappedAddresses ? { swappedAddresses: true } : {}),
    ...(fx?.truceNight ? { truceNight: true } : {}),
    ...(volunteerId ? { volunteer: volunteerId } : {}),
    ...(fx?.mercyNight ? { mercyNight: true } : {}),
  };
  s.phase = 'night';
  s.transition = null;
  emit(ctx, 'nightStarted', { data: {}, visibility: ALL });
}

function endGame(ctx: Ctx, result: GameResult): void {
  const s = ctx.state;
  s.phase = 'ended';
  s.transition = null;
  s.pending = [];
  s.result = result;
  const roles: Record<PlayerId, RoleId> = {};
  for (const p of s.players) {
    roles[p.id] = p.role;
    p.revealed = true;
  }
  emit(ctx, 'gameEnded', {
    targets: result.winners,
    data: { outcome: result.outcome, reason: result.reason, winners: result.winners, roles },
    visibility: ALL,
  });
}
