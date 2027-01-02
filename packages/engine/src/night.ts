/**
 * Ночь: приём действий и их разрешение.
 *
 * Порядок разрешения:
 *   1. Купидон (первая ночь)
 *   2. блокировки (Любовница)
 *   3. защиты (Доктор, зелье спасения Ведьмы, Телохранитель, Священник)
 *   4. атаки (мафия, Маньяк, зелье убийства Ведьмы)
 *   5. эффекты (Адвокат, Шантажист)
 *   6. информационные роли
 *   7. цепочки смертей (Бомж с хозяином, влюблённые), предсмертный выстрел Охотника
 *
 * Все действия одной ночи одновременны: убитый этой ночью всё равно успевает применить способность.
 */
import { advance, applyDeaths, closeDeaths, saveStealth, type Kill } from './flow';
import { ROLES, hasPassive } from './roles';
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
  AbilityDef,
  AbilityId,
  AbilityOption,
  DeathCause,
  GameState,
  NightAction,
  NightEntry,
  NightOptions,
  PlayerId,
  PlayerState,
  SaveKind,
  StepResult,
} from './types';

/** Способности, которые в «Ночь перемирия» не тратятся и не применяются (сохраняя заряды, бензин и повтор). */
const TRUCE_INERT_ABILITIES = new Set<AbilityId>([
  'kill',
  'snipe',
  'potionKill',
  'potionHeal',
  'ignite',
  'heal',
  'guard',
  'poison',
]);

function nightOpen(state: GameState): boolean {
  return state.phase === 'night' && state.night !== null && state.transition === null && state.pending.length === 0;
}

function assertNightOpen(state: GameState): void {
  if (state.phase !== 'night' || !state.night) throw new EngineError('WRONG_PHASE', 'Сейчас не ночь');
  if (state.transition !== null || state.pending.length > 0) {
    throw new EngineError('DECISION_PENDING', 'Ночь уже разрешена: игра ждёт решения игрока');
  }
}

/** Что игрок может сделать этой ночью. null — сейчас не ночь или игрок мёртв. */
export function nightOptions(state: GameState, playerId: PlayerId): NightOptions | null {
  if (!nightOpen(state)) return null;
  const p = findPlayer(state, playerId);
  if (!p || !p.alive) return null;
  const rules = state.config.rules;
  const alive = alivePlayers(state);
  const abilities: AbilityOption[] = [];

  for (const a of ROLES[p.role].abilities) {
    if (a.firstNightOnly && state.round !== 1) continue;
    const used = p.uses[a.id] ?? 0;
    if (a.uses !== null && used >= a.uses) continue;
    const allowSelf = a.id === 'heal' ? rules.doctorSelfHeal || Boolean(state.night?.mercyNight) : a.self;
    const last = p.last[a.id];
    const mercySkipNoRepeat = Boolean(state.night?.mercyNight) && (a.id === 'heal' || a.id === 'guard');
    const banned =
      a.noRepeat && !mercySkipNoRepeat && last && last.round === state.round - 1 ? last.targets : [];
    const shownDoused = state.dousedShown ?? state.doused ?? [];
    let candidates: PlayerId[];
    if (a.filter === 'selfOnly') {
      const hasAliveDoused = shownDoused.some((id) => id !== p.id && findPlayer(state, id)?.alive);
      candidates = hasAliveDoused ? [p.id] : [];
    } else {
      candidates = alive
        .filter(
          (t) =>
            (allowSelf || t.id !== p.id) &&
            (a.filter !== 'blackOnly' || t.team === 'black') &&
            (a.filter !== 'notBlack' || t.team !== 'black') &&
            (a.filter !== 'notDoused' || !shownDoused.includes(t.id)) &&
            !banned.includes(t.id),
        )
        .map((t) => t.id);
    }
    if (candidates.length < a.targets) continue;
    abilities.push({
      id: a.id,
      targets: a.targets,
      candidates,
      usesLeft: a.uses === null ? null : a.uses - used,
    });
  }

  // Доброволец полиции: случайный Мирный житель получает разовую проверку Комиссара
  if (state.night?.volunteer === p.id && !abilities.some((a) => a.id === 'check')) {
    const candidates = alive.filter((t) => t.id !== p.id).map((t) => t.id);
    if (candidates.length >= 1) {
      abilities.push({ id: 'check', targets: 1, candidates, usesLeft: 1 });
    }
  }

  const mafiaVote =
    p.team === 'black' ? { candidates: alive.filter((t) => t.team !== 'black').map((t) => t.id) } : null;
  return { abilities, mafiaVote };
}

/** Остался ли Консильери последним живым чёрным (тогда за ночь можно либо убить, либо разведать). */
export function isSoloConsigliere(state: GameState, playerId: PlayerId): boolean {
  const p = findPlayer(state, playerId);
  if (!p || !p.alive || p.role !== 'consigliere') return false;
  return alivePlayers(state).filter((x) => x.team === 'black').length === 1;
}

/**
 * Принять ночное действие игрока. До разрешения ночи действие можно менять сколько угодно раз.
 * За ночь применяется одна способность; чёрные дополнительно голосуют за жертву.
 * Исключение: одинокий Консильери выбирает что-то одно — убить или разведать.
 */
export function submitNightAction(state: GameState, playerId: PlayerId, action: NightAction): StepResult {
  assertNightOpen(state);
  const player = getPlayer(state, playerId);
  if (!player.alive) throw new EngineError('PLAYER_DEAD', 'Мёртвые ночью не действуют');
  const options = nightOptions(state, playerId) as NightOptions;

  const ctx = begin(state);
  const night = ctx.state.night as NonNullable<GameState['night']>;
  const entry: NightEntry = night.actions[playerId] ?? {};
  const soloConsigliere = isSoloConsigliere(ctx.state, playerId);

  switch (action.kind) {
    case 'ability': {
      const option = options.abilities.find((o) => o.id === action.ability);
      if (!option) {
        throw new EngineError('INVALID_ACTION', `Способность «${action.ability}» вам сейчас недоступна`);
      }
      const targets = action.targets;
      if (!Array.isArray(targets) || targets.length !== option.targets) {
        throw new EngineError('INVALID_TARGET', `Нужно выбрать целей: ${option.targets}`);
      }
      if (new Set(targets).size !== targets.length) {
        throw new EngineError('INVALID_TARGET', 'Цели должны быть разными');
      }
      for (const t of targets) {
        if (!option.candidates.includes(t)) {
          throw new EngineError('INVALID_TARGET', `Игрока «${t}» выбрать нельзя`);
        }
      }
      entry.ability = { id: action.ability, targets: [...targets] };
      if (soloConsigliere) {
        entry.mafiaVote = null;
        delete entry.mafiaDraft;
      }
      break;
    }
    case 'mafiaVote': {
      if (!options.mafiaVote) throw new EngineError('INVALID_ACTION', 'Вы не участвуете в голосовании мафии');
      if (action.target !== null && !options.mafiaVote.candidates.includes(action.target)) {
        throw new EngineError('INVALID_TARGET', `Игрока «${action.target}» мафия убить не может`);
      }
      const isDraft = action.confirm === false;
      const aliveBlack = alivePlayers(ctx.state).filter((p) => p.team === 'black');
      entry.mafiaVote = action.target;
      if (isDraft) entry.mafiaDraft = true;
      else delete entry.mafiaDraft;
      if (soloConsigliere) {
        if (!isDraft && (action.target !== null || entry.ability === undefined)) {
          entry.ability = null;
        }
      } else if (aliveBlack.length >= 2) {
        // любое голосование чёрного сбрасывает в черновик чужие подтверждения на иную цель,
        // чтобы двое не смогли остаться подтверждёнными на разных целях (дедлок ночи)
        for (const mate of aliveBlack) {
          if (mate.id === playerId) continue;
          const mateEntry = night.actions[mate.id];
          if (mateEntry && mateEntry.mafiaVote !== undefined && mateEntry.mafiaVote !== action.target) {
            mateEntry.mafiaDraft = true;
          }
        }
      }
      break;
    }
    case 'pass':
      entry.ability = null;
      if (soloConsigliere) {
        entry.mafiaVote = null;
        delete entry.mafiaDraft;
      }
      break;
    default:
      throw new EngineError('INVALID_ACTION', 'Неизвестное ночное действие');
  }

  night.actions[playerId] = entry;
  return finish(ctx);
}

/** Получено ли от игрока всё, что от него требуется этой ночью. */
export function entryComplete(options: NightOptions, entry: NightEntry | undefined): boolean {
  if (options.abilities.length > 0 && entry?.ability === undefined) return false;
  if (options.mafiaVote && (entry?.mafiaVote === undefined || entry?.mafiaDraft)) return false;
  return true;
}

/** Согласованность голосов живых чёрных игроков этой ночью. */
export function mafiaConsensus(state: GameState): {
  aliveCount: number;
  unanimous: boolean;
  target: PlayerId | null | undefined;
  allConfirmed: boolean;
} {
  if (!state.night) return { aliveCount: 0, unanimous: true, target: undefined, allConfirmed: true };
  const aliveBlack = alivePlayers(state).filter((p) => p.team === 'black');
  if (aliveBlack.length === 0) return { aliveCount: 0, unanimous: true, target: undefined, allConfirmed: true };
  const firstEntry = state.night.actions[aliveBlack[0]!.id];
  if (firstEntry?.mafiaVote === undefined) {
    return { aliveCount: aliveBlack.length, unanimous: false, target: undefined, allConfirmed: false };
  }
  const target = firstEntry.mafiaVote;
  let unanimous = true;
  let allConfirmed = !firstEntry.mafiaDraft;
  for (let i = 1; i < aliveBlack.length; i++) {
    const entry = state.night.actions[aliveBlack[i]!.id];
    if (entry?.mafiaVote === undefined || entry.mafiaVote !== target) unanimous = false;
    if (!entry || entry.mafiaDraft || entry.mafiaVote === undefined) allConfirmed = false;
  }
  return {
    aliveCount: aliveBlack.length,
    unanimous,
    target: unanimous ? target : undefined,
    allConfirmed: unanimous && allConfirmed,
  };
}

/** Игроки, от которых ещё ждут ночного действия. Только для сервера: клиентам не показывать. */
export function pendingNightActors(state: GameState): PlayerId[] {
  if (!nightOpen(state)) return [];
  const night = state.night as NonNullable<GameState['night']>;
  return alivePlayers(state)
    .filter((p) => !entryComplete(nightOptions(state, p.id) as NightOptions, night.actions[p.id]))
    .map((p) => p.id);
}

/**
 * Сделал ли игрок ночной ход — включая «пустой» ход тех, кому делать нечего
 * (для них ходом считается `{ kind: 'pass' }`).
 * Нужен серверу, чтобы по скорости ответа нельзя было вычислить роль: ждут всех живых.
 */
export function nightMoveDone(state: GameState, playerId: PlayerId): boolean {
  if (!nightOpen(state)) return false;
  const options = nightOptions(state, playerId);
  if (!options) return false;
  const entry = (state.night as NonNullable<GameState['night']>).actions[playerId];
  return entry !== undefined && entryComplete(options, entry);
}

/** Сделали ли ход все живые игроки, включая «пустые» ходы и единогласное подтверждение мафии. */
export function allNightMovesDone(state: GameState): boolean {
  return nightOpen(state) && alivePlayers(state).every((p) => nightMoveDone(state, p.id)) && mafiaConsensus(state).allConfirmed;
}

/** Все ли, кому есть что делать ночью, ответили (способность или отказ; голос мафии). */
export function allNightActionsIn(state: GameState): boolean {
  return nightOpen(state) && pendingNightActors(state).length === 0;
}

// ───────────────────────────── разрешение ─────────────────────────────

interface Act {
  actor: PlayerState;
  def: AbilityDef;
  targets: PlayerId[];
  originalTargets: PlayerId[];
}

interface Attack {
  attacker: PlayerId;
  target: PlayerId;
  shownTarget: PlayerId;
  cause: DeathCause;
  bypassGuard?: boolean;
}

/** Разрешить ночь. Неответившие считаются отказавшимися. */
export function resolveNight(state: GameState): StepResult {
  assertNightOpen(state);
  const ctx = begin(state);
  const s = ctx.state;
  const night = s.night as NonNullable<GameState['night']>;
  const rules = s.config.rules;
  const bySeat = (a: PlayerId, b: PlayerId): number => getPlayer(s, a).seat - getPlayer(s, b).seat;

  // собрать применённые способности (в порядке мест)
  const acts: Act[] = [];
  for (const p of alivePlayers(s)) {
    const chosen = night.actions[p.id]?.ability;
    if (!chosen) continue;
    // защитная проверка: одинокий Консильери не может одновременно убивать и разведывать
    if (chosen.id === 'scout' && isSoloConsigliere(s, p.id) && night.actions[p.id]?.mafiaVote) continue;
    const def =
      ROLES[p.role].abilities.find((a) => a.id === chosen.id) ??
      (chosen.id === 'check' && night.volunteer === p.id ? ROLES.commissioner.abilities[0] : undefined);
    if (def) acts.push({ actor: p, def, targets: chosen.targets, originalTargets: [...chosen.targets] });
  }
  const markUse = (act: Act, recordedTargets: PlayerId[] = act.targets): void => {
    act.actor.uses[act.def.id] = (act.actor.uses[act.def.id] ?? 0) + 1;
    act.actor.last[act.def.id] = { round: s.round, targets: [...recordedTargets] };
    emit(ctx, 'abilityUsed', {
      actors: [act.actor.id],
      targets: [...recordedTargets],
      data: { ability: act.def.id },
      visibility: toPlayers(act.actor.id),
    });
  };
  const ofStep = (list: Act[], step: AbilityDef['step']): Act[] => list.filter((a) => a.def.step === step);

  /** Визиты: [гость, хозяин]. */
  const visits: [PlayerId, PlayerId][] = [];
  /** Игроки, выходившие из дома, но не создающие визит к другому (например, самовыстрел мафии при перепутанных адресах). */
  const extraVisitors: PlayerId[] = [];
  const addVisits = (act: Act): void => {
    if (!act.def.visit) return;
    for (const t of act.targets) if (t !== act.actor.id) visits.push([act.actor.id, t]);
  };

  // ── 1. Купидон ──
  for (const act of ofStep(acts, 'link')) {
    const [a, b] = act.targets as [PlayerId, PlayerId];
    s.lovers.push([a, b]);
    markUse(act);
    addVisits(act);
    emit(ctx, 'loversLinked', {
      actors: [act.actor.id],
      targets: [a, b],
      data: {},
      visibility: toPlayers(act.actor.id),
      stealth: { visibility: toPlayers(a, b), actors: false, targets: true, data: [] },
    });
  }

  // ── 1.5. событие «Перепутанные адреса» (перенаправляет в том числе Любовницу) ──
  const citySwapMap = new Map<PlayerId, PlayerId>();
  if (night.swappedAddresses) {
    const aliveIds = alivePlayers(s).map((p) => p.id);
    if (aliveIds.length >= 2) {
      const [a, b] = ctx.rng.shuffle(aliveIds).slice(0, 2) as [PlayerId, PlayerId];
      citySwapMap.set(a, b);
      citySwapMap.set(b, a);
      emit(ctx, 'addressesSwapped', {
        targets: [a, b].sort(bySeat),
        data: {},
        visibility: ALL,
      });
    }
  }
  const applyCitySwap = (id: PlayerId): PlayerId => citySwapMap.get(id) ?? id;

  // ── 2. блокировки (все Любовницы действуют одновременно; в Полнолуние не действуют) ──
  const blocked = new Set<PlayerId>();
  for (const act of ofStep(acts, 'block')) {
    if (night.fullMoon) continue;
    const origTarget = act.originalTargets[0] as PlayerId;
    const target = applyCitySwap(origTarget);
    act.targets = [target];
    markUse(act, act.originalTargets);
    if (target !== act.actor.id) addVisits(act);
    else if (origTarget !== act.actor.id && act.def.visit) extraVisitors.push(act.actor.id);
    blocked.add(target);
    emit(ctx, 'blocked', {
      actors: [act.actor.id],
      targets: [target],
      data: {},
      visibility: toPlayers(act.actor.id),
      stealth: { visibility: toPlayers(target), actors: false, targets: true, data: [] },
    });
  }
  night.blocked = [...blocked].sort(bySeat);

  // дальше действуют только незаблокированные
  const liveAll = acts.filter((a) => a.def.step !== 'link' && a.def.step !== 'block' && !blocked.has(a.actor.id));

  // ── 2.5. Фокусник (последовательная композиция подмен — всегда биекция) ──
  const magicianSwaps: [PlayerId, PlayerId][] = [];
  for (const act of ofStep(liveAll, 'swap')) {
    const [a, b] = act.targets as [PlayerId, PlayerId];
    markUse(act, act.originalTargets);
    addVisits(act);
    magicianSwaps.push([a, b]);
    emit(ctx, 'swapped', {
      actors: [act.actor.id],
      targets: [a, b],
      data: {},
      visibility: toPlayers(act.actor.id),
    });
  }
  const redirect = (id: PlayerId): PlayerId => {
    let cur = id;
    for (const [a, b] of magicianSwaps) {
      if (cur === a) cur = b;
      else if (cur === b) cur = a;
    }
    return applyCitySwap(cur);
  };

  const live = liveAll.filter((a) => {
    if (a.def.step === 'swap') return false;
    if (night.fullMoon && a.def.id === 'cover') return false;
    if (night.truceNight && TRUCE_INERT_ABILITIES.has(a.def.id)) return false;
    return true;
  });
  for (const act of live) {
    if (act.def.id !== 'ignite') {
      act.targets = act.originalTargets.map(redirect);
      if (act.def.visit) {
        for (let i = 0; i < act.targets.length; i++) {
          if (act.originalTargets[i] !== act.actor.id && act.targets[i] === act.actor.id) {
            extraVisitors.push(act.actor.id);
          }
        }
      }
    }
    markUse(act, act.originalTargets);
    addVisits(act);
  }

  // ── 3. защиты ──
  const healed = new Map<PlayerId, { by: SaveKind; actor: PlayerId; shownTarget: PlayerId }>();
  const guards = new Map<PlayerId, { actor: PlayerId; shownTarget: PlayerId }[]>();
  const blessed: PlayerId[] = [];
  const blessedBy: Record<PlayerId, PlayerId[]> = {};
  for (const act of ofStep(live, 'protect')) {
    const target = act.targets[0] as PlayerId;
    const shownTarget = applyCitySwap(act.originalTargets[0] as PlayerId);
    if (act.def.id === 'heal') {
      healed.set(target, { by: 'heal', actor: act.actor.id, shownTarget });
    } else if (act.def.id === 'potionHeal') {
      // лечение Доктора имеет приоритет в отчёте, зелье всё равно потрачено
      if (!healed.has(target)) healed.set(target, { by: 'potion', actor: act.actor.id, shownTarget });
    } else if (act.def.id === 'guard') {
      // после подмены целей Телохранитель не может охранять сам себя
      if (target !== act.actor.id) {
        const guardShownTarget =
          shownTarget === act.actor.id ? (act.originalTargets[0] as PlayerId) : shownTarget;
        guards.set(target, [...(guards.get(target) ?? []), { actor: act.actor.id, shownTarget: guardShownTarget }]);
      }
    } else if (act.def.id === 'bless') {
      blessed.push(target);
      blessedBy[target] = [...(blessedBy[target] ?? []), act.actor.id];
      emit(ctx, 'blessed', {
        actors: [act.actor.id],
        targets: [shownTarget],
        data: {},
        visibility: toPlayers(act.actor.id),
      });
    }
  }

  // ── 4. атаки ──
  const attacks: Attack[] = [];

  // мафия: голосование живых незаблокированных чёрных (в Ночь перемирия мафия не выходит из дома)
  if (!night.truceNight) {
    const voters = alivePlayers(s).filter((p) => p.team === 'black' && !blocked.has(p.id));
    const votes: Record<PlayerId, PlayerId | null> = {};
    const tally = new Map<PlayerId, number>();
    for (const v of voters) {
      const vote = night.actions[v.id]?.mafiaVote ?? null;
      votes[v.id] = vote;
      if (vote !== null && findPlayer(s, vote)?.alive) tally.set(vote, (tally.get(vote) ?? 0) + 1);
    }
    if (tally.size > 0) {
      const top = Math.max(...tally.values());
      const tied = [...tally.entries()]
        .filter(([, count]) => count === top)
        .map(([id]) => id)
        .sort(bySeat);
      let victim: PlayerId;
      let decidedBy: 'votes' | 'don' | 'random';
      if (tied.length === 1) {
        victim = tied[0] as PlayerId;
        decidedBy = 'votes';
      } else {
        const don = voters.find((v) => hasPassive(v.role, 'donTiebreak') && tied.includes(votes[v.id] as PlayerId));
        if (don) {
          victim = votes[don.id] as PlayerId;
          decidedBy = 'don';
        } else {
          victim = ctx.rng.pick(tied);
          decidedBy = 'random';
        }
      }
      // исполнитель — случайный из голосовавших за выбранную жертву; он и «приходит» к фактической цели
      const killer = ctx.rng.pick(voters.filter((v) => votes[v.id] === victim)).id;
      const actualVictim = redirect(victim);
      if (actualVictim !== killer) visits.push([killer, actualVictim]);
      else extraVisitors.push(killer);
      attacks.push({ attacker: killer, target: actualVictim, shownTarget: victim, cause: 'mafiaKill' });
      emit(ctx, 'mafiaTargetChosen', {
        actors: [killer],
        targets: [victim],
        data: { votes, decidedBy },
        visibility: toTeam('black'),
      });
    }
  }

  // созревший отложенный яд Отравителя (действует на следующую ночь, если цель жива; в Ночь перемирия ждёт)
  if (!night.truceNight) {
    const poisonedQueue = s.poisoned ?? [];
    const duePoisons = poisonedQueue.filter((entry) => entry.round < s.round);
    s.poisoned = poisonedQueue.filter((entry) => entry.round >= s.round);
    for (const entry of duePoisons) {
      if (!entry.neutralized && findPlayer(s, entry.target)?.alive) {
        attacks.push({
          attacker: entry.by,
          target: entry.target,
          shownTarget: entry.shownTarget ?? entry.target,
          cause: 'delayedPoison',
          bypassGuard: true,
        });
      }
    }
  }

  if (!night.truceNight) {
    for (const act of ofStep(live, 'attack')) {
      if (act.def.id === 'ignite') {
        const burned = (s.doused ?? []).filter((id) => id !== act.actor.id && findPlayer(s, id)?.alive);
        const shownBurned = (s.dousedShown ?? s.doused ?? []).filter((id) => id !== act.actor.id && findPlayer(s, id)?.alive);
        s.doused = [];
        s.dousedShown = [];
        for (const id of burned) {
          attacks.push({ attacker: act.actor.id, target: id, shownTarget: id, cause: 'arsonBurn', bypassGuard: true });
        }
        emit(ctx, 'ignited', {
          actors: [act.actor.id],
          targets: shownBurned,
          data: {},
          visibility: toPlayers(act.actor.id),
        });
        continue;
      }
      const cause: DeathCause =
        act.def.id === 'potionKill' ? 'witchPoison' : act.def.id === 'snipe' ? 'sniperShot' : 'maniacKill';
      attacks.push({
        attacker: act.actor.id,
        target: act.targets[0] as PlayerId,
        shownTarget: act.originalTargets[0] as PlayerId,
        cause,
        ...(cause === 'witchPoison' ? { bypassGuard: true } : {}),
      });
    }
  }

  const dying = new Map<PlayerId, Kill>();
  const sniperHits: { attacker: PlayerId; victim: PlayerId }[] = [];
  const saveCauseHidden = Boolean(night.thickFog) || undefined;
  if (!night.truceNight) {
    for (const attack of attacks) {
      let victim = attack.target;
      // Телохранитель закрывает собой: удар переходит на него (не действует на яд и пожар)
      const guardEntry = attack.bypassGuard
        ? undefined
        : (guards.get(victim) ?? []).find((g) => g.actor !== attack.attacker && g.actor !== victim);
      if (guardEntry) {
        emit(ctx, 'saved', {
          actors: [guardEntry.actor],
          targets: [guardEntry.shownTarget],
          data: {
            by: 'guard',
            attack: attack.cause,
            ...(saveCauseHidden ? { causeHidden: true } : {}),
            ...(guardEntry.shownTarget !== victim ? { publicTarget: victim } : {}),
          },
          visibility: toPlayers(guardEntry.actor),
          stealth: saveStealth(s),
        });
        victim = guardEntry.actor;
      }
      if (dying.has(victim)) {
        if (attack.cause === 'sniperShot') sniperHits.push({ attacker: attack.attacker, victim });
        continue;
      }
      const heal = healed.get(victim);
      if (heal) {
        emit(ctx, 'saved', {
          actors: [heal.actor],
          targets: [heal.shownTarget],
          data: {
            by: heal.by,
            attack: attack.cause,
            ...(saveCauseHidden ? { causeHidden: true } : {}),
            ...(heal.shownTarget !== victim ? { publicTarget: victim } : {}),
          },
          visibility: toPlayers(heal.actor),
          stealth: saveStealth(s),
        });
        continue;
      }
      const target = getPlayer(s, victim);
      if (target.tempArmor) {
        target.tempArmor = false;
        emit(ctx, 'saved', {
          actors: [victim],
          targets: [victim],
          data: { by: 'armor', attack: attack.cause, tempArmor: true, ...(saveCauseHidden ? { causeHidden: true } : {}) },
          visibility: toPlayers(victim),
          stealth: saveStealth(s),
        });
        continue;
      }
      if (target.armor) {
        target.armor = false;
        emit(ctx, 'saved', {
          actors: [victim],
          targets: [victim],
          data: { by: 'armor', attack: attack.cause, ...(saveCauseHidden ? { causeHidden: true } : {}) },
          visibility: toPlayers(victim),
          stealth: saveStealth(s),
        });
        continue;
      }
      dying.set(victim, { victim, cause: attack.cause, killer: attack.attacker });
      if (attack.cause === 'sniperShot') sniperHits.push({ attacker: attack.attacker, victim });
    }
  }

  // вина Снайпера: не зависит от порядка мест/атак — если его выстрел не был заблокирован/вылечен/принят щитом
  // и красный игрок погиб этой ночью, Снайпер тоже погибает
  for (const hit of sniperHits) {
    if (!dying.has(hit.victim)) continue;
    if (getPlayer(s, hit.victim).team === 'red' && findPlayer(s, hit.attacker)?.alive && !dying.has(hit.attacker)) {
      dying.set(hit.attacker, { victim: hit.attacker, cause: 'sniperGuilt', killer: hit.attacker });
    }
  }

  // кто погибнет этой ночью с учётом цепочек (применяется на шаге 7)
  const hoboHosts = new Map<PlayerId, PlayerId[]>();
  for (const act of live) {
    if (act.def.id !== 'stay') continue;
    const host = act.targets[0] as PlayerId;
    hoboHosts.set(host, [...(hoboHosts.get(host) ?? []), act.actor.id]);
  }
  const kills = closeDeaths(s, [...dying.values()], hoboHosts);
  const willDie = new Set(kills.map((k) => k.victim));

  // ── 5. эффекты ──
  const covered = new Set<PlayerId>();
  const silenced: PlayerId[] = [];
  for (const act of ofStep(live, 'effect')) {
    const target = act.targets[0] as PlayerId;
    const shownTarget = applyCitySwap(act.originalTargets[0] as PlayerId);
    if (act.def.id === 'cover') {
      if (!night.fullMoon) {
        covered.add(target);
        emit(ctx, 'covered', {
          actors: [act.actor.id],
          targets: [shownTarget],
          data: {},
          visibility: toTeam('black'),
        });
      }
    } else if (act.def.id === 'silence') {
      silenced.push(target);
      emit(ctx, 'silenced', {
        actors: [act.actor.id],
        targets: [willDie.has(target) ? shownTarget : target],
        data: {},
        visibility: toTeam('black'),
        // погибшему этой ночью молчать уже незачем — объявление не нужно
        stealth: willDie.has(target) ? null : stealthAll({ targets: true }),
      });
    } else if (act.def.id === 'poison') {
      // если Доктор/Ведьма лечили фактическую цель в ночь отравления — яд нейтрализован,
      // но запись сохраняем с `neutralized: true`, чтобы не раскрыть лечение мафии на следующую ночь.
      // То же самое, если реальная подменённая цель погибла, а видимая мафии цель (shownTarget) осталась жива.
      const realDead = willDie.has(target);
      const fakeAlive = shownTarget !== target && !willDie.has(shownTarget);
      if (!realDead || fakeAlive) {
        const neutralized = realDead || healed.has(target);
        const list = (s.poisoned ??= []);
        const existing = list.find((p) => p.target === target);
        if (!existing) {
          list.push({
            target,
            ...(shownTarget !== target ? { shownTarget } : {}),
            by: act.actor.id,
            round: s.round,
            ...(neutralized ? { neutralized: true } : {}),
          });
        } else if (existing.neutralized && !neutralized) {
          existing.by = act.actor.id;
          existing.round = s.round;
          if (shownTarget !== target) existing.shownTarget = shownTarget;
          else delete existing.shownTarget;
          delete existing.neutralized;
        }
      }
      emit(ctx, 'poisoned', {
        actors: [act.actor.id],
        targets: [shownTarget],
        data: {},
        visibility: toTeam('black'),
      });
    } else if (act.def.id === 'douse') {
      const list = (s.doused ??= []);
      const shownList = (s.dousedShown ??= [...list]);
      if (!list.includes(target)) list.push(target);
      if (!shownList.includes(shownTarget)) shownList.push(shownTarget);
      emit(ctx, 'doused', {
        actors: [act.actor.id],
        targets: [shownTarget],
        data: {},
        visibility: toPlayers(act.actor.id),
      });
    }
  }

  // ── 6. информационные роли (результат берётся с фактической цели, но показывается исходная — тайна Фокусника) ──
  const visitorsOf = (host: PlayerId, except: PlayerId): PlayerId[] =>
    [...new Set(visits.filter(([guest, h]) => h === host && guest !== except).map(([guest]) => guest))].sort(bySeat);
  const faction = (p: PlayerState): string => (p.team === 'neutral' ? `neutral:${p.id}` : p.team);

  for (const act of ofStep(live, 'info')) {
    const actor = act.actor.id;
    // погибший этой ночью не успевает получить результат проверки/слежки, чтобы не спойлерить живым
    if (willDie.has(actor)) continue;
    const target = getPlayer(s, act.targets[0] as PlayerId);
    switch (act.def.id) {
      case 'check': {
        let isMafia = target.team === 'black';
        if (target.role === 'don') isMafia = rules.commissionerSeesDonAsMafia;
        if (target.role === 'maniac') isMafia = rules.commissionerSeesManiacAsMafia;
        if (covered.has(target.id)) isMafia = false;
        emit(ctx, 'checked', {
          actors: [actor],
          targets: [applyCitySwap(act.originalTargets[0] as PlayerId)],
          data: { isMafia },
          visibility: toPlayers(actor),
        });
        break;
      }
      case 'investigate':
        emit(ctx, 'roleLearned', {
          actors: [actor],
          targets: [applyCitySwap(act.originalTargets[0] as PlayerId)],
          data: { role: target.role },
          visibility: toPlayers(actor),
        });
        break;
      case 'scout':
        emit(ctx, 'roleLearned', {
          actors: [actor],
          targets: [applyCitySwap(act.originalTargets[0] as PlayerId)],
          data: { role: target.role },
          visibility: toTeam('black'),
        });
        break;
      case 'compare': {
        const other = getPlayer(s, act.targets[1] as PlayerId);
        emit(ctx, 'teamsCompared', {
          actors: [actor],
          targets: [
            applyCitySwap(act.originalTargets[0] as PlayerId),
            applyCitySwap(act.originalTargets[1] as PlayerId),
          ],
          data: { sameTeam: faction(target) === faction(other) },
          visibility: toPlayers(actor),
        });
        break;
      }
      case 'watch':
      case 'stay':
        emit(ctx, 'visitorsSeen', {
          actors: [actor],
          targets: [applyCitySwap(act.originalTargets[0] as PlayerId)],
          data: { visitors: visitorsOf(target.id, actor) },
          visibility: toPlayers(actor),
        });
        break;
      default:
        break;
    }
  }

  // ── 7. смерти и цепочки ──
  applyDeaths(ctx, kills);

  night.visitors = [...new Set([...visits.map(([guest]) => guest), ...extraVisitors])].sort(bySeat);
  night.silenced = silenced;
  night.blessed = blessed;
  night.blessedBy = blessedBy;
  s.transition = 'toDay';
  advance(ctx);
  return finish(ctx);
}
