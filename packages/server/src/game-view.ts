/**
 * Чистые функции, которые собирают из состояния комнаты то, что уходит клиентам.
 */
import { ROLE_IDS, findAbility } from '@mafia/engine';
import type { AbilityId, GameEvent, GameState, PlayerId, RoleId } from '@mafia/engine';
import type { DisplayMode, GameStage, RoleCount, Scene } from '@mafia/protocol';
import type { RoomState } from './state';

/** Стадия партии с точки зрения сервера. */
export function stageOf(room: Pick<RoomState, 'game' | 'sync' | 'discussion'>): GameStage {
  const game = room.game as GameState;
  if (game.phase === 'ended') return 'ended';
  if (game.pending.length > 0) return 'decision';
  if (room.sync) return room.sync.kind;
  if (game.phase === 'day' && room.discussion) return 'discussion';
  return game.phase;
}

/** Список ролей в партии без владельцев, в порядке каталога (не в порядке мест). */
export function compositionOf(game: GameState): RoleCount[] {
  const counts = new Map<RoleId, number>();
  for (const p of game.players) counts.set(p.role, (counts.get(p.role) ?? 0) + 1);
  return ROLE_IDS.filter((role) => counts.has(role)).map((role) => ({ role, count: counts.get(role) as number }));
}

/** Способности, которые в режиме «Скрытный» сценами не становятся: они выдали бы информационные роли или подмену. */
export const STEALTH_HIDDEN: readonly AbilityId[] = ['check', 'investigate', 'scout', 'compare', 'stay', 'swap'];

/** Подготовительные/скрытые способности, которые не становятся личными сценами ни в одном режиме. */
export const NO_SCENE_ABILITIES: readonly AbilityId[] = ['poison', 'douse'];

/** Защитные и скрытные способности, которые в режиме «Скрытный» видны только при реальном спасении. */
export const STEALTH_SAVE_ONLY_ABILITIES: readonly AbilityId[] = ['heal', 'potionHeal', 'guard', 'bless', 'cover'];

/** Способности, на которые не распространяется подмена целей Фокусником или «Перепутанными адресами». */
const NO_REDIRECT_ABILITIES: readonly AbilityId[] = ['link', 'swap', 'ignite'];

/** Только подмена от события «Перепутанные адреса» (применяется к Любовнице `block`). */
function citySwapForRound(log: readonly GameEvent[], round: number): (id: PlayerId) => PlayerId {
  const citySwapMap = new Map<PlayerId, PlayerId>();
  for (const e of log) {
    if (e.round !== round || e.phase !== 'night' || e.type !== 'addressesSwapped' || e.targets.length < 2) continue;
    const [a, b] = e.targets as [PlayerId, PlayerId];
    citySwapMap.set(a, b);
    citySwapMap.set(b, a);
  }
  if (citySwapMap.size === 0) return (id) => id;
  return (id) => citySwapMap.get(id) ?? id;
}

/** Функция перенаправления целей в раунде `round` с учётом Фокусника и «Перепутанных адресов». */
function redirectForRound(log: readonly GameEvent[], round: number): (id: PlayerId) => PlayerId {
  const magicianSwaps: [PlayerId, PlayerId][] = [];
  for (const e of log) {
    if (e.round !== round || e.phase !== 'night' || e.type !== 'swapped' || e.targets.length < 2) continue;
    magicianSwaps.push([e.targets[0]!, e.targets[1]!]);
  }
  const citySwap = citySwapForRound(log, round);
  if (magicianSwaps.length === 0) return citySwap;
  return (id) => {
    let cur = id;
    for (const [a, b] of magicianSwaps) {
      if (cur === a) cur = b;
      else if (cur === b) cur = a;
    }
    return citySwap(cur);
  };
}

/**
 * Личные сцены игрока: какие роли ночью подействовали на него.
 *
 * Сцена строится по событию `abilityUsed`, если игрок — цель способности, а не её автор.
 * В сцену попадает роль применившего (в «Скрытном» — null), но не его id. Нападения (Маньяк,
 * яд Ведьмы, Снайпер, Поджигатель, Отравитель) и убийство мафии сценами не становятся никогда:
 * убийца не раскрывается. Наблюдение Патрульного — тоже: он следит со стороны и к игроку не приходит.
 * В режиме «Скрытный» пустые визиты защиты (`saved === false`) скрываются, остаётся только реальное спасение.
 * Временные способности из событий города, которых нет у самой роли (например, «Доброволец полиции»,
 * выдающий мирному разовую проверку `check`), личной сцены с чужой ролью намеренно не создают.
 *
 * @param events события, по которым строить сцены (шаг или весь журнал)
 */
export function personalScenes(
  game: GameState,
  events: readonly GameEvent[],
  playerId: PlayerId,
  display: DisplayMode = 'cinema',
): Scene[] {
  const scenes: Scene[] = [];
  const redirectByRound = new Map<number, (id: PlayerId) => PlayerId>();
  const citySwapByRound = new Map<number, (id: PlayerId) => PlayerId>();
  const redirectOf = (round: number) => {
    let fn = redirectByRound.get(round);
    if (!fn) {
      fn = redirectForRound(game.log, round);
      redirectByRound.set(round, fn);
    }
    return fn;
  };
  const citySwapOf = (round: number) => {
    let fn = citySwapByRound.get(round);
    if (!fn) {
      fn = citySwapForRound(game.log, round);
      citySwapByRound.set(round, fn);
    }
    return fn;
  };
  for (const event of events) {
    if (event.type !== 'abilityUsed') continue;
    const actorId = event.actors[0];
    if (actorId === undefined || actorId === playerId) continue;
    const actor = game.players.find((p) => p.id === actorId);
    const ability = actor ? findAbility(actor.role, event.data.ability) : undefined;
    if (!actor || !ability || ability.step === 'attack' || !ability.visit || NO_SCENE_ABILITIES.includes(ability.id)) continue;
    const effectiveTargets = NO_REDIRECT_ABILITIES.includes(ability.id)
      ? event.targets
      : ability.id === 'block'
        ? event.targets.map(citySwapOf(event.round))
        : event.targets.map(redirectOf(event.round));
    if (!effectiveTargets.includes(playerId)) continue;
    if (ability.id === 'silence') {
      const diedThatNight = game.log.some(
        (e) => e.type === 'death' && e.phase === 'night' && e.round === event.round && e.targets.includes(playerId),
      );
      if (diedThatNight) continue;
    }
    const hideRoles = display !== 'cinema';
    if (hideRoles && STEALTH_HIDDEN.includes(ability.id)) continue;
    const saved = game.log.some((e) => {
      if (e.type !== 'saved' || e.round !== event.round || e.phase !== 'night' || e.actors[0] !== actorId) return false;
      const actualTarget = e.data.publicTarget ?? e.targets[0];
      return actualTarget === playerId;
    });
    if (hideRoles && STEALTH_SAVE_ONLY_ABILITIES.includes(ability.id) && !saved) continue;
    scenes.push({
      id: event.id,
      round: event.round,
      ability: event.data.ability,
      role: hideRoles ? null : actor.role,
      saved,
    });
  }
  return scenes;
}
