/**
 * Создание игры: состав, раздача ролей (с учётом истории анти-повторов), первая ночь.
 */
import { generateComposition } from './composition';
import { resolveConfig } from './config';
import { createRng, type Rng, seedToState } from './rng';
import { hasPassive, isRoleId, teamOf } from './roles';
import { ALL, EngineError, type Ctx, emit, finish, toPlayers, toTeam } from './state';
import type {
  CreateGameOptions,
  GameConfigInput,
  GameState,
  PlayerId,
  PlayerInit,
  RoleId,
  Rules,
  StepResult,
} from './types';

const MIN_ROLE_WEIGHT = 0.02;

/**
 * Вес шанса выпадения `role` игроку с учётом его прошлых ролей `history` (от старых к новым):
 * - Мирный житель: ×0.5 за каждую игру подряд на мирном (сильно помогает пересесть на играющую роль).
 * - Играющие роли: ×2 за каждую игру подряд на мирном (до ×16), мягкий спад ×0.65 за ту же роль подряд
 *   (условно 15% → 10% → 7%), дополнительный спад ×0.6 за подряд идущую игру за чёрную команду.
 * - Никогда не опускается до 0 (минимум 0.02), чтобы нельзя было «вычислить» отсутствие роли.
 */
export function roleAffinityWeight(role: RoleId, history: readonly RoleId[], rules: Rules): number {
  if (history.length === 0) return 1;

  let sameRoleStreak = 0;
  for (let i = history.length - 1; i >= 0 && history[i] === role; i--) sameRoleStreak++;

  let civilianStreak = 0;
  for (let i = history.length - 1; i >= 0 && history[i] === 'civilian'; i--) civilianStreak++;

  let blackStreak = 0;
  for (let i = history.length - 1; i >= 0 && teamOf(history[i] as RoleId, rules) === 'black'; i--) blackStreak++;

  const recentStart = Math.max(0, history.length - 4);
  const trailingEnd = Math.max(recentStart, history.length - sameRoleStreak);
  let recentSameCount = 0;
  for (let i = recentStart; i < trailingEnd; i++) {
    if (history[i] === role) recentSameCount++;
  }

  let weight = 1;
  if (role === 'civilian') {
    if (civilianStreak > 0) weight *= Math.pow(0.5, Math.min(civilianStreak, 5));
  } else {
    if (civilianStreak > 0) weight *= Math.pow(2, Math.min(civilianStreak, 4));
    if (sameRoleStreak > 0) weight *= Math.pow(0.65, Math.min(sameRoleStreak, 5));
    if (teamOf(role, rules) === 'black' && blackStreak > 0) weight *= Math.pow(0.6, Math.min(blackStreak, 5));
    if (recentSameCount > 0) weight *= Math.pow(0.85, recentSameCount);
  }
  return Math.max(MIN_ROLE_WEIGHT, weight);
}

/**
 * Раздать `compositionRoles` игрокам с весами из `roleHistory`.
 * Сначала в случайном порядке раздаются играющие (не мирные) роли — так игроки, застрявшие на мирном,
 * с сильно повышенным шансом получают активную роль. Оставшимся достаётся `civilian`.
 */
export function assignRolesWeighted(
  players: readonly PlayerInit[],
  compositionRoles: readonly RoleId[],
  rules: Rules,
  rng: Rng,
  roleHistory: Readonly<Record<PlayerId, readonly RoleId[]>>,
): RoleId[] {
  const nonCivilians = rng.shuffle(compositionRoles.filter((r) => r !== 'civilian'));
  const remaining = players.map((_, i) => i);
  const assigned: RoleId[] = new Array(players.length).fill('civilian');

  for (const role of nonCivilians) {
    if (remaining.length === 0) break;
    const weights = remaining.map((idx) => roleAffinityWeight(role, roleHistory[players[idx]!.id] ?? [], rules));
    const total = weights.reduce((sum, w) => sum + w, 0);
    let pickPos = remaining.length - 1;
    if (total > 0) {
      let roll = rng.next() * total;
      for (let i = 0; i < weights.length; i++) {
        roll -= weights[i]!;
        if (roll < 0) {
          pickPos = i;
          break;
        }
      }
    } else {
      pickPos = rng.int(remaining.length);
    }
    const [playerIdx] = remaining.splice(pickPos, 1);
    assigned[playerIdx!] = role;
  }

  return assigned;
}

/**
 * Создать игру.
 *
 * Роли раздаются одним из трёх способов:
 *   - у каждого игрока задана `role` — берётся как есть (ручная раздача, тесты; баланс не проверяется);
 *   - в конфиге задан `composition.preset` — список проверяется и перемешивается;
 *   - иначе состав генерируется по квотам и перемешивается.
 *
 * Если передана `options.roleHistory` (непустая хотя бы для одного игрока), раздача использует веса анти-повторов.
 * Порядок игроков во входном массиве — это порядок мест за столом.
 * Один и тот же seed при тех же входных данных всегда даёт ту же игру.
 */
export function createGame(
  config: GameConfigInput,
  players: readonly PlayerInit[],
  seed: string | number,
  options?: CreateGameOptions,
): StepResult {
  const cfg = resolveConfig(config);
  if (!Array.isArray(players) || players.length === 0) {
    throw new EngineError('INVALID_CONFIG', 'Нужен непустой список игроков');
  }
  const FORBIDDEN_PLAYER_IDS = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty']);
  const ids = new Set<PlayerId>();
  for (const p of players) {
    if (typeof p.id !== 'string' || p.id === '') throw new EngineError('INVALID_CONFIG', 'У игрока пустой id');
    if (FORBIDDEN_PLAYER_IDS.has(p.id)) throw new EngineError('INVALID_CONFIG', `Недопустимый id игрока: «${p.id}»`);
    if (ids.has(p.id)) throw new EngineError('INVALID_CONFIG', `Повторяющийся id игрока: «${p.id}»`);
    ids.add(p.id);
  }

  const rng = createRng(seedToState(seed));
  const explicit = players.filter((p) => p.role !== undefined).length;
  let roles: RoleId[];
  if (explicit === players.length) {
    roles = players.map((p) => {
      if (!isRoleId(p.role)) throw new EngineError('INVALID_CONFIG', `Неизвестная роль: «${String(p.role)}»`);
      return p.role;
    });
  } else if (explicit > 0) {
    throw new EngineError('INVALID_CONFIG', 'Роль должна быть задана либо у всех игроков, либо ни у кого');
  } else {
    const composition = generateComposition(players.length, cfg, `${seed}/composition`);
    if (!composition.ok) {
      throw new EngineError(
        'INVALID_COMPOSITION',
        `Не удалось собрать состав: ${composition.errors.map((e) => e.message).join('; ')}`,
      );
    }
    const history = options?.roleHistory;
    const hasHistory = Boolean(history && players.some((p) => (history[p.id]?.length ?? 0) > 0));
    roles = hasHistory
      ? assignRolesWeighted(players, composition.roles, cfg.rules, rng, history!)
      : rng.shuffle(composition.roles);
  }

  const state: GameState = {
    version: 1,
    config: cfg,
    rng: rng.state,
    phase: 'night',
    round: 1,
    players: players.map((p, seat) => {
      const role = roles[seat] as RoleId;
      return {
        id: p.id,
        name: p.name,
        seat,
        role,
        team: teamOf(role, cfg.rules),
        alive: true,
        death: null,
        revealed: false,
        uses: {},
        last: {},
        armor: hasPassive(role, 'armor'),
        vetoUsed: false,
      };
    }),
    night: { actions: {}, blocked: [], silenced: [], blessed: [] },
    day: null,
    pending: [],
    transition: null,
    lovers: [],
    personalWinners: [],
    doused: [],
    poisoned: [],
    log: [],
    result: null,
  };

  const ctx: Ctx = { state, events: [], rng };
  emit(ctx, 'gameStarted', { data: { playerCount: players.length }, visibility: ALL, phase: 'setup' });
  for (const p of state.players) {
    emit(ctx, 'roleAssigned', {
      targets: [p.id],
      data: { role: p.role },
      visibility: toPlayers(p.id),
      phase: 'setup',
    });
  }
  const black = state.players.filter((p) => p.team === 'black');
  if (black.length > 0) {
    const teamRoles: Record<PlayerId, RoleId> = {};
    for (const p of black) teamRoles[p.id] = p.role;
    emit(ctx, 'teamRevealed', {
      targets: black.map((p) => p.id),
      data: { roles: teamRoles },
      visibility: toTeam('black'),
      phase: 'setup',
    });
  }
  emit(ctx, 'nightStarted', { data: {}, visibility: ALL });
  return finish(ctx);
}
