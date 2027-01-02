import type { GameConfig, GameConfigInput, Rules } from './types';

export const DEFAULT_RULES: Rules = {
  revealRoleOnDeath: true,
  revealDeathCause: true,
  commissionerSeesDonAsMafia: true,
  commissionerSeesManiacAsMafia: false,
  mistressMode: 'neutral',
  deadSeeAllRoles: false,
  votingMode: 'secret',
  jesterWinEndsGame: false,
  announceSaves: true,
  doctorSelfHeal: true,
  cityEventsChance: 0,
  disabledCityEvents: [],
};

/** Минимальное число игроков. */
export const MIN_PLAYERS = 4;

/** Доля красных мест для Мирных жителей по умолчанию и число игроков, с которого она действует. */
export const DEFAULT_CIVILIANS_SHARE = 0.3;
export const CIVILIANS_SHARE_FROM_PLAYERS = 8;

function cloneRecordEntries<T extends object>(record: T | undefined): T {
  const out: Record<string, unknown> = {};
  if (!record) return out as T;
  for (const [key, value] of Object.entries(record)) {
    out[key] = typeof value === 'object' && value !== null ? { ...value } : value;
  }
  return out as T;
}

/** Заполняет пропуски в конфиге значениями по умолчанию. Результат — обычный JSON. */
export function resolveConfig(input: GameConfigInput = {}): GameConfig {
  return {
    rules: {
      ...DEFAULT_RULES,
      ...(input.rules ?? {}),
      disabledCityEvents: input.rules?.disabledCityEvents
        ? [...input.rules.disabledCityEvents]
        : [...DEFAULT_RULES.disabledCityEvents],
    },
    composition: {
      roles: cloneRecordEntries(input.composition?.roles),
      quotas: cloneRecordEntries(input.composition?.quotas),
      preset: input.composition?.preset ? [...input.composition.preset] : null,
      minCiviliansShare: input.composition?.minCiviliansShare ?? null,
      maxKillers: input.composition?.maxKillers ?? null,
      allowSoloKillerWithoutMafia: input.composition?.allowSoloKillerWithoutMafia ?? false,
    },
  };
}
