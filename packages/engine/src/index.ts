/**
 * @mafia/engine — игровой движок «Мафии».
 * Чистые функции, неизменяемое состояние, детерминированность по seed.
 */
export * from './types';
export {
  CITY_EVENTS,
  CITY_EVENT_IDS,
  CITY_EVENT_LIST,
  cityEventIssue,
  isCityEventId,
  type CityEventCategory,
  type CityEventDef,
  type CityEventId,
} from './cityEvents';

export { createGame, roleAffinityWeight, assignRolesWeighted } from './game';
export {
  generateComposition,
  validateComposition,
  defaultBlackCount,
  defaultNeutralMax,
  effectiveCiviliansShare,
  effectiveKillerBudget,
  ROLE_SPAWN_WEIGHTS,
  roleSpawnWeight,
  SOLO_KILLER_ROLES,
  EXTRA_LETHAL_ROLES,
  CATEGORY_LABELS,
  type CompositionIssue,
  type CompositionIssueCode,
  type CompositionResult,
} from './composition';
export {
  CIVILIANS_SHARE_FROM_PLAYERS,
  DEFAULT_CIVILIANS_SHARE,
  DEFAULT_RULES,
  MIN_PLAYERS,
  resolveConfig,
} from './config';

export {
  nightOptions,
  submitNightAction,
  allNightActionsIn,
  allNightMovesDone,
  nightMoveDone,
  pendingNightActors,
  mafiaConsensus,
  isSoloConsigliere,
  resolveNight,
} from './night';
export { castVote, allVotesIn, resolveVote } from './day';
export { currentDecision, submitDecision, resolvePendingDefault } from './flow';
export { checkWin } from './win';
export { viewFor, projectEvent, projectEvents } from './view';

export { ROLES, ROLE_LIST, isRoleId, hasPassive, teamOf, categoryOf, winOf, findAbility } from './roles';
export { EngineError, type EngineErrorCode } from './state';
export { createRng, seedToState, rngStep, type Rng } from './rng';
