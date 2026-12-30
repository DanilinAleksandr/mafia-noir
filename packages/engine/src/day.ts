/**
 * День: тайное одновременное голосование.
 *
 * - побеждает кандидат с наибольшей суммой голосов (голос Мэра считается за два);
 * - при равенстве — одно переголосование среди набравших поровну; снова равенство — никто не уходит;
 * - защищённого Священником казнить нельзя;
 * - Судья один раз за игру может отменить итог;
 * - казнь Шута — его личная победа; казнь Подрывника забирает одного из голосовавших против.
 */
import { advance, execute, executeMany } from './flow';
import { hasPassive } from './roles';
import {
  ALL,
  EngineError,
  NOBODY,
  alivePlayers,
  begin,
  emit,
  finish,
  getPlayer,
  stealthAll,
  toPlayers,
} from './state';
import type { GameState, PlayerId, StepResult } from './types';

function assertDayOpen(state: GameState): void {
  if (state.phase !== 'day' || !state.day) throw new EngineError('WRONG_PHASE', 'Сейчас не день');
  if (state.transition !== null || state.pending.length > 0) {
    throw new EngineError('DECISION_PENDING', 'Голосование завершено: игра ждёт решения игрока');
  }
}

/** Может ли этот игрок голосовать сегодня (живые с учётом присяжных и подписки о невыезде). */
function canLiveVote(day: NonNullable<GameState['day']>, playerId: PlayerId): boolean {
  if (day.bannedVoter === playerId) return false;
  if (day.allowedVoters && !day.allowedVoters.includes(playerId)) return false;
  return true;
}

/** Отдать голос. targetId = null — воздержаться. До подсчёта голос можно менять. */
export function castVote(state: GameState, voterId: PlayerId, targetId: PlayerId | null): StepResult {
  assertDayOpen(state);
  const voter = getPlayer(state, voterId);
  const day = state.day as NonNullable<GameState['day']>;

  // Голос призраков: выбывшие могут молча выбрать кандидата
  if (!voter.alive) {
    if (!day.ghostVote) throw new EngineError('PLAYER_DEAD', 'Мёртвые не голосуют');
    if (targetId !== null) {
      const target = getPlayer(state, targetId);
      if (!target.alive) throw new EngineError('INVALID_TARGET', 'Нельзя голосовать против мёртвого');
      if (day.immune?.includes(targetId)) throw new EngineError('INVALID_TARGET', 'У этого игрока сегодня иммунитет');
      if (day.candidates && !day.candidates.includes(targetId)) {
        throw new EngineError('INVALID_TARGET', 'При переголосовании можно выбрать только из набравших поровну');
      }
    }
    const ctx = begin(state);
    const d = ctx.state.day as NonNullable<GameState['day']>;
    (d.ghostVotes ??= {})[voterId] = targetId;
    return finish(ctx);
  }

  if (day.allowedVoters && !day.allowedVoters.includes(voterId)) {
    throw new EngineError('INVALID_ACTION', 'Сегодня вы не в коллегии присяжных');
  }
  if (day.bannedVoter === voterId) {
    throw new EngineError('INVALID_ACTION', 'Сегодня вы лишены права голоса');
  }
  if (targetId === null && day.allowAbstain === false) {
    throw new EngineError('INVALID_TARGET', 'Сегодня нельзя воздержаться');
  }
  if (targetId !== null) {
    const target = getPlayer(state, targetId);
    if (!target.alive) throw new EngineError('INVALID_TARGET', 'Нельзя голосовать против мёртвого');
    if (targetId === voterId) throw new EngineError('INVALID_TARGET', 'Нельзя голосовать против себя');
    if (day.immune?.includes(targetId)) throw new EngineError('INVALID_TARGET', 'У этого игрока сегодня иммунитет');
    if (day.candidates && !day.candidates.includes(targetId)) {
      throw new EngineError('INVALID_TARGET', 'При переголосовании можно выбрать только из набравших поровну');
    }
  }
  const ctx = begin(state);
  (ctx.state.day as NonNullable<GameState['day']>).votes[voterId] = targetId;
  return finish(ctx);
}

/** Все ли живые, имеющие право голоса, проголосовали (или воздержались). */
export function allVotesIn(state: GameState): boolean {
  if (state.phase !== 'day' || !state.day || state.transition !== null || state.pending.length > 0) return false;
  const day = state.day;
  const votes = day.votes;
  return alivePlayers(state)
    .filter((p) => canLiveVote(day, p.id))
    .every((p) => votes[p.id] !== undefined);
}

/** Подвести итог голосования. Неголосовавшие считаются воздержавшимися. */
export function resolveVote(state: GameState): StepResult {
  assertDayOpen(state);
  const ctx = begin(state);
  const s = ctx.state;
  const day = s.day as NonNullable<GameState['day']>;
  const bySeat = (a: PlayerId, b: PlayerId): number => getPlayer(s, a).seat - getPlayer(s, b).seat;

  const tally: Record<PlayerId, number> = {};
  const ballots: Record<PlayerId, PlayerId | null> = {};
  const explicitVotes = Object.keys(day.votes).length;
  let abstained = 0;
  for (const voter of alivePlayers(s)) {
    if (!canLiveVote(day, voter.id)) continue;
    const vote = day.votes[voter.id] ?? null;
    ballots[voter.id] = vote;
    day.votes[voter.id] = vote;
    if (vote === null) {
      abstained++;
      continue;
    }
    const weight = (hasPassive(voter.role, 'doubleVote') ? 2 : 1) + (day.doubleVotePlayer === voter.id ? 1 : 0);
    tally[vote] = (tally[vote] ?? 0) + weight;
  }

  // Голос призраков: лидер среди голосов выбывших добавляет +1 голос
  let ghostChoice: PlayerId | null = null;
  if (day.ghostVote && day.ghostVotes) {
    const gTally = new Map<PlayerId, number>();
    for (const [id, choice] of Object.entries(day.ghostVotes)) {
      if (!choice) continue;
      if (getPlayer(s, id).alive) continue;
      const target = getPlayer(s, choice);
      if (!target.alive || day.immune?.includes(choice)) continue;
      if (day.candidates && !day.candidates.includes(choice)) continue;
      gTally.set(choice, (gTally.get(choice) ?? 0) + 1);
    }
    if (gTally.size > 0) {
      const gTop = Math.max(...gTally.values());
      const gLeaders = [...gTally.entries()]
        .filter(([, count]) => count === gTop)
        .map(([id]) => id)
        .sort(bySeat);
      ghostChoice = gLeaders.length === 1 ? gLeaders[0]! : ctx.rng.pick(gLeaders);
      tally[ghostChoice] = (tally[ghostChoice] ?? 0) + 1;
    }
  }

  const top = Math.max(0, ...Object.values(tally));
  const rawLeaders = Object.keys(tally)
    .filter((id) => tally[id] === top)
    .sort(bySeat);
  const outcome =
    rawLeaders.length === 0
      ? explicitVotes > 0
        ? 'abstained'
        : 'noVotes'
      : abstained > top
        ? 'abstained'
        : rawLeaders.length === 1
          ? 'condemned'
          : 'tie';
  const leaders = outcome === 'abstained' ? [] : rawLeaders;

  const priestsFor = (id: PlayerId): PlayerId[] => {
    const mapped = day.protectedBy?.[id];
    if (mapped && mapped.length > 0) return mapped;
    return s.players.filter((p) => p.last.bless?.round === s.round && p.last.bless.targets.includes(id)).map((p) => p.id);
  };

  const votingMode = day.votingModeOverride ?? s.config.rules.votingMode;
  emit(ctx, 'voteResult', {
    targets: leaders,
    data: {
      stage: day.stage,
      tally,
      abstained,
      outcome,
      ...(day.mode === 'shield' ? { mode: 'shield' as const } : {}),
      ...(ghostChoice ? { ghostChoice } : {}),
    },
    visibility: ALL,
  });
  emit(ctx, 'ballotsRevealed', {
    data: { ballots },
    visibility: votingMode === 'secret' ? NOBODY : ALL,
  });

  const endDay = (): void => {
    s.transition = 'toNight';
    advance(ctx);
  };

  if (outcome === 'noVotes' || outcome === 'abstained') {
    emit(ctx, 'noExecution', {
      data: { reason: outcome, ...(day.mode === 'shield' ? { mode: 'shield' as const } : {}) },
      visibility: ALL,
    });
    endDay();
    return finish(ctx);
  }
  if (outcome === 'tie') {
    // «Двойной приговор»: при ничьей двух лидеров казнят обоих без переголосования
    if (day.doubleVerdict && day.mode !== 'shield' && leaders.length === 2) {
      const unprotected: PlayerId[] = [];
      for (const id of leaders) {
        if (day.protected.includes(id)) {
          const priests = priestsFor(id);
          emit(ctx, 'executionPrevented', {
            actors: priests,
            targets: [id],
            data: { reason: 'blessing' },
            visibility: toPlayers(...priests),
            stealth: stealthAll({ targets: true, data: ['reason'] }),
          });
        } else {
          unprotected.push(id);
        }
      }
      if (unprotected.length > 0) {
        const judges = alivePlayers(s).filter((p) => hasPassive(p.role, 'veto') && !p.vetoUsed);
        if (judges.length > 0) {
          day.condemned = unprotected[0] as PlayerId;
          day.condemnedList = unprotected;
          for (const judge of judges) {
            s.pending.push({
              kind: 'judgeVeto',
              playerId: judge.id,
              condemned: unprotected[0] as PlayerId,
              condemnedList: unprotected,
            });
          }
          return finish(ctx);
        }
        executeMany(ctx, unprotected);
      } else {
        endDay();
      }
      return finish(ctx);
    }
    if (day.stage === 'vote') {
      day.stage = 'revote';
      day.candidates = leaders;
      day.votes = {};
      if (day.ghostVotes) day.ghostVotes = {};
      emit(ctx, 'revoteStarted', { targets: leaders, data: {}, visibility: ALL });
    } else {
      emit(ctx, 'noExecution', {
        targets: leaders,
        data: { reason: 'tie', ...(day.mode === 'shield' ? { mode: 'shield' as const } : {}) },
        visibility: ALL,
      });
      endDay();
    }
    return finish(ctx);
  }

  const condemned = leaders[0] as PlayerId;

  // «Охрана мэрии»: вместо казни выдаём бронежилет на 1 ночь
  if (day.mode === 'shield') {
    const winner = getPlayer(s, condemned);
    winner.tempArmor = true;
    emit(ctx, 'shieldGranted', { targets: [condemned], data: { source: 'mayorShield' }, visibility: ALL });
    endDay();
    return finish(ctx);
  }

  // «День амнистии»: нужно строгое большинство живых
  if (day.strictMajority && top <= alivePlayers(s).length / 2) {
    emit(ctx, 'noExecution', { targets: [condemned], data: { reason: 'amnesty' }, visibility: ALL });
    endDay();
    return finish(ctx);
  }

  // «Апелляция»: перевес всего в 1 голос отменяет приговор
  if (day.appeal) {
    const others = Object.entries(tally)
      .filter(([id]) => id !== condemned)
      .map(([, count]) => count);
    const secondTop = others.length > 0 ? Math.max(...others) : 0;
    if (secondTop > 0 && top - secondTop <= 1) {
      emit(ctx, 'noExecution', { targets: [condemned], data: { reason: 'appeal' }, visibility: ALL });
      endDay();
      return finish(ctx);
    }
  }

  if (day.protected.includes(condemned)) {
    const priests = priestsFor(condemned);
    emit(ctx, 'executionPrevented', {
      actors: priests,
      targets: [condemned],
      data: { reason: 'blessing' },
      visibility: toPlayers(...priests),
      stealth: stealthAll({ targets: true, data: ['reason'] }),
    });
    endDay();
    return finish(ctx);
  }

  // Судьи (если есть неиспользованная отмена) решают по очереди, по местам
  const judges = alivePlayers(s).filter((p) => hasPassive(p.role, 'veto') && !p.vetoUsed);
  if (judges.length > 0) {
    day.condemned = condemned;
    for (const judge of judges) s.pending.push({ kind: 'judgeVeto', playerId: judge.id, condemned });
    return finish(ctx);
  }

  execute(ctx, condemned);
  return finish(ctx);
}
