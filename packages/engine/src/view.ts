/**
 * Представление игры для конкретного игрока.
 *
 * Главное правило: в представлении нет чужих ролей, чужих действий и чужих результатов,
 * кроме разрешённых случаев:
 *   - чёрные знают свою команду;
 *   - роли погибших, если включено «показывать роль умершего»;
 *   - мёртвые видят всё, если включено «мёртвые видят все роли»;
 *   - после конца игры открыто всё.
 */
import type { CityEventId } from './cityEvents';
import { currentDecision } from './flow';
import { entryComplete, nightOptions } from './night';
import { teamOf } from './roles';
import { findPlayer } from './state';
import type {
  GameEvent,
  GameState,
  PlayerId,
  PlayerState,
  PlayerView,
  RoleId,
  ViewEvent,
  ViewOptions,
  ViewPlayer,
  Visibility,
} from './types';

function matches(visibility: Visibility, viewer: PlayerState | null, eventId?: number): boolean {
  if (visibility.all) return true;
  if (!viewer) return false;
  if (visibility.players.includes(viewer.id)) return true;
  if (!visibility.teams.includes(viewer.team)) return false;
  // мёртвый член команды (при deadSeeAllRoles: false) не получает командные события после своей смерти
  if (!viewer.alive && eventId !== undefined && viewer.death?.eventId !== undefined && eventId > viewer.death.eventId) {
    return false;
  }
  return true;
}

/** Видит ли зритель вообще всё: он ведущий, игра окончена или он мёртв при включённом правиле. */
function seesEverything(state: GameState, viewer: PlayerState | null, options?: ViewOptions): boolean {
  if (options?.seeAll) return true;
  if (state.phase === 'ended') return true;
  return viewer !== null && !viewer.alive && state.config.rules.deadSeeAllRoles;
}

function project(state: GameState, event: GameEvent, viewer: PlayerState | null, everything: boolean): ViewEvent | null {
  const base = { id: event.id, round: event.round, phase: event.phase, type: event.type };
  if (everything || matches(event.visibility, viewer, event.id)) {
    const data = JSON.parse(JSON.stringify(event.data)) as Record<string, unknown>;
    if (event.type === 'saved') {
      if (!everything && (!state.config.rules.revealDeathCause || data.causeHidden === true)) {
        delete data.attack;
      }
      delete data.causeHidden;
      delete data.publicTarget;
    }
    return {
      ...base,
      actors: [...event.actors],
      targets: [...event.targets],
      data,
      redacted: false,
    } as ViewEvent;
  }
  const stealth = event.stealth;
  if (stealth && matches(stealth.visibility, viewer, event.id)) {
    const source = event.data as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    for (const key of stealth.data) {
      if (key in source) data[key] = JSON.parse(JSON.stringify(source[key]));
    }
    const targets =
      event.type === 'saved' && stealth.targets && typeof source.publicTarget === 'string'
        ? [source.publicTarget as PlayerId]
        : stealth.targets
          ? [...event.targets]
          : [];
    return {
      ...base,
      actors: stealth.actors ? [...event.actors] : [],
      targets,
      data,
      redacted: true,
    } as ViewEvent;
  }
  return null;
}

/**
 * Проекция одного события для зрителя: полное событие, скрытный вид или null (не показывать).
 * viewerId = null — общий экран.
 */
export function projectEvent(
  state: GameState,
  event: GameEvent,
  viewerId: PlayerId | null,
  options?: ViewOptions,
): ViewEvent | null {
  const viewer = viewerId === null ? null : (findPlayer(state, viewerId) ?? null);
  return project(state, event, viewer, seesEverything(state, viewer, options));
}

/** Проекция списка событий (например, событий последнего шага) для зрителя. */
export function projectEvents(
  state: GameState,
  events: readonly GameEvent[],
  viewerId: PlayerId | null,
  options?: ViewOptions,
): ViewEvent[] {
  const viewer = viewerId === null ? null : (findPlayer(state, viewerId) ?? null);
  const everything = seesEverything(state, viewer, options);
  const out: ViewEvent[] = [];
  for (const event of events) {
    const projected = project(state, event, viewer, everything);
    if (projected) out.push(projected);
  }
  return out;
}

/**
 * Представление игры для игрока. viewerId = null (или неизвестный id) — общий экран:
 * только то, что известно всем.
 *
 * `options.seeAll` — представление ведущего-наблюдателя: все роли, журнал целиком и «закулисье»
 * (чужие ночные ходы и голоса в реальном времени). Игрокам его давать нельзя.
 */
export function viewFor(state: GameState, viewerId: PlayerId | null, options?: ViewOptions): PlayerView {
  const viewer = viewerId === null ? null : (findPlayer(state, viewerId) ?? null);
  const everything = seesEverything(state, viewer, options);
  const rules = state.config.rules;
  const ended = state.phase === 'ended';

  const events = projectEvents(state, state.log, viewer ? viewer.id : null, options);

  // чьи роли зритель вправе знать (и результаты проверок, включая подмену Фокусника)
  const known = new Set<PlayerId>();
  const learnedRoles = new Map<PlayerId, RoleId>();
  for (const p of state.players) {
    if (everything || p.revealed) known.add(p.id);
    if (viewer && (p.id === viewer.id || (viewer.team === 'black' && p.team === 'black'))) known.add(p.id);
  }
  for (const e of events) {
    // роли, которые зритель узнал сам (Следователь) или получил от команды (Консильери)
    if (e.type === 'roleLearned' && !e.redacted && e.data.role) {
      for (const id of e.targets) learnedRoles.set(id, e.data.role);
    }
  }

  const lovers = viewer
    ? state.lovers
        .filter((pair) => pair.includes(viewer.id))
        .map((pair) => (pair[0] === viewer.id ? pair[1] : pair[0]))
    : [];
  const silencedToday = state.phase === 'day' && state.day ? state.day.silenced : [];

  const players: ViewPlayer[] = state.players.map((p) => {
    const realKnown = known.has(p.id);
    const learnedRole = realKnown ? null : (learnedRoles.get(p.id) ?? null);
    return {
      id: p.id,
      name: p.name,
      seat: p.seat,
      alive: p.alive,
      role: realKnown ? p.role : learnedRole,
      team: realKnown ? p.team : learnedRole ? teamOf(learnedRole, rules) : null,
      ally: Boolean(viewer && viewer.team === 'black' && p.team === 'black'),
      deathCause:
        p.death && (p.death.cause === 'execution' || (rules.revealDeathCause && !p.death.causeHidden) || everything)
          ? p.death.cause
          : null,
      silenced: silencedToday.includes(p.id),
      lover: lovers.includes(p.id),
    };
  });

  let night: PlayerView['night'] = null;
  if (state.phase === 'night' && state.night) {
    const options = viewer ? nightOptions(state, viewer.id) : null;
    const submitted = viewer ? (state.night.actions[viewer.id] ?? {}) : {};
    let teamVotes: Record<PlayerId, PlayerId | null> | null = null;
    let teamConfirmed: PlayerId[] | null = null;
    const poisonedTargets: PlayerId[] = [];
    if (viewer && viewer.alive && viewer.team === 'black') {
      teamVotes = {};
      teamConfirmed = [];
      const poisonedSet = new Set<PlayerId>();
      for (const pe of state.poisoned ?? []) {
        const displayId = pe.shownTarget ?? pe.target;
        if (findPlayer(state, displayId)?.alive) poisonedSet.add(displayId);
      }
      for (const p of state.players) {
        const entry = state.night.actions[p.id];
        if (p.alive && p.team === 'black' && entry?.mafiaVote !== undefined) {
          teamVotes[p.id] = entry.mafiaVote;
          if (!entry.mafiaDraft) teamConfirmed.push(p.id);
        }
        if (p.alive && p.team === 'black' && entry?.ability?.id === 'poison') {
          for (const targetId of entry.ability.targets) {
            if (findPlayer(state, targetId)?.alive) poisonedSet.add(targetId);
          }
        }
      }
      poisonedTargets.push(...poisonedSet);
    }
    const cityEvents: CityEventId[] = [];
    if (state.night.thickFog) cityEvents.push('thickFog');
    if (state.night.fullMoon) cityEvents.push('fullMoon');
    if (state.night.swappedAddresses) cityEvents.push('swappedAddresses');
    if (state.night.truceNight) cityEvents.push('truceNight');
    if (state.night.mercyNight) cityEvents.push('mercyNight');
    night = {
      options,
      submitted: JSON.parse(JSON.stringify(submitted)),
      // Примечание: `ready` здесь отражает `entryComplete` (для пассивных ролей true сразу);
      // серверное `nightMoveDone` дополнительно требует явный `{ kind: 'pass' }`.
      ready: options ? entryComplete(options, submitted) : true,
      teamVotes,
      teamConfirmed,
      ...(poisonedTargets.length > 0 ? { poisonedTargets } : {}),
      ...(cityEvents.length > 0 ? { cityEvents } : {}),
      ...(viewer && state.night.volunteer === viewer.id ? { isVolunteer: true } : {}),
    };
  }

  let day: PlayerView['day'] = null;
  if (state.phase === 'day' && state.day) {
    const d = state.day;
    const open = state.transition === null && state.pending.length === 0;
    const juryExcluded = Boolean(viewer?.alive && d.allowedVoters && !d.allowedVoters.includes(viewer.id));
    const isBanned = Boolean(viewer?.alive && d.bannedVoter === viewer.id);
    const isGhostVoter = Boolean(viewer && !viewer.alive && d.ghostVote);
    const votingMode = d.votingModeOverride ?? rules.votingMode;
    day = {
      stage: d.stage,
      candidates: d.candidates ? [...d.candidates] : null,
      voted: state.players.filter((p) => d.votes[p.id] !== undefined).map((p) => p.id),
      ballots: votingMode === 'open' ? { ...d.votes } : null,
      canVote: open && (isGhostVoter || (Boolean(viewer?.alive) && !juryExcluded && !isBanned)),
      ...(d.cityEvent ? { cityEvent: d.cityEvent } : {}),
      ...(d.mode ? { mode: d.mode } : {}),
      ...(d.allowAbstain === false ? { allowAbstain: false } : {}),
      ...(d.immune && d.immune.length > 0 ? { immune: [...d.immune] } : {}),
      ...(d.doubleVotePlayer ? { doubleVotePlayer: d.doubleVotePlayer } : {}),
      ...(d.bannedVoter ? { bannedVoter: d.bannedVoter } : {}),
      ...(juryExcluded ? { juryExcluded: true } : {}),
      ...(isGhostVoter ? { isGhostVoter: true } : {}),
      ...(d.headlineTarget ? { headlineTarget: d.headlineTarget } : {}),
      ...(d.bounty ? { bounty: true } : {}),
      ...(d.curfew ? { curfew: true } : {}),
      ...(d.doubleVerdict ? { doubleVerdict: true } : {}),
      ...(d.strictMajority ? { strictMajority: true } : {}),
      ...(d.appeal ? { appeal: true } : {}),
    };
    if (viewer && isGhostVoter && d.ghostVotes && d.ghostVotes[viewer.id] !== undefined) {
      day.myVote = d.ghostVotes[viewer.id];
    } else if (viewer && d.votes[viewer.id] !== undefined) {
      day.myVote = d.votes[viewer.id];
    }
  }

  const head = currentDecision(state);
  const decision =
    head && viewer && head.playerId === viewer.id
      ? {
          kind: head.kind,
          options: head.options,
          condemned: head.condemned,
          ...(head.condemnedList ? { condemnedList: head.condemnedList } : {}),
        }
      : null;

  return {
    viewer: viewer ? viewer.id : null,
    phase: state.phase,
    round: state.round,
    rules: { ...rules },
    you: viewer
      ? {
          id: viewer.id,
          name: viewer.name,
          role: viewer.role,
          team: viewer.team,
          alive: viewer.alive,
          uses: { ...viewer.uses },
          armor: viewer.armor,
          ...(viewer.tempArmor ? { tempArmor: true } : {}),
          vetoUsed: viewer.vetoUsed,
          lovers,
          silenced: silencedToday.includes(viewer.id),
        }
      : null,
    players,
    night: ended ? null : night,
    day: ended ? null : day,
    waitingForDecision: !ended && state.pending.length > 0,
    decision,
    backstage: options?.seeAll
      ? {
          nightMoves: !ended && state.phase === 'night' && state.night ? JSON.parse(JSON.stringify(state.night.actions)) : {},
          votes:
            !ended && state.phase === 'day' && state.day
              ? { ...(state.day.ghostVote ? state.day.ghostVotes : {}), ...state.day.votes }
              : {},
          decision: head,
          lovers: state.lovers.map((pair) => [pair[0], pair[1]]),
        }
      : null,
    events,
    result: state.result ? { ...state.result, winners: [...state.result.winners] } : null,
  };
}
