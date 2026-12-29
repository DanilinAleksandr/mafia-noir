/**
 * Наборы ролей: готовые (сбалансированные под темп ~4 ночи) и сохранённые хостом (localStorage).
 */
import { ROLE_IDS } from '@mafia/engine';
import type { CompositionConfig, RoleId, RoleSetting, Rules } from '@mafia/engine';
import type { DisplayMode, RoomSettings, SettingsPatch, TimerSettings } from '@mafia/protocol';

export interface RoleSet {
  name: string;
  description?: string;
  display?: DisplayMode;
  timers?: TimerSettings;
  rules?: Partial<Rules>;
  composition: Pick<
    CompositionConfig,
    'roles' | 'quotas' | 'minCiviliansShare' | 'maxKillers' | 'allowSoloKillerWithoutMafia'
  > & { preset?: RoleId[] | null };
}

function only(roles: RoleId[], required: RoleId[] = []): Partial<Record<RoleId, RoleSetting>> {
  const out: Partial<Record<RoleId, RoleSetting>> = {};
  for (const id of ROLE_IDS) {
    if (!roles.includes(id)) out[id] = { enabled: false };
    else if (required.includes(id)) out[id] = { min: 1 };
  }
  return out;
}

export const BUILT_IN_SETS: RoleSet[] = [
  {
    name: 'Классика',
    description: 'Мафия, Дон, Комиссар, Доктор и мирные. 1 убийство за ночь — идеально для старта.',
    composition: {
      roles: only(['mafia', 'don', 'commissioner', 'doctor', 'civilian'], ['don', 'commissioner', 'doctor']),
      quotas: {},
      minCiviliansShare: null,
      maxKillers: 1,
      allowSoloKillerWithoutMafia: false,
    },
  },
  {
    name: 'Городская',
    description: 'Больше ролей у города и мафии, без Охотника (~4 ночи). Маньяк включается от 10 игроков.',
    composition: {
      roles: only(
        [
          'commissioner', 'detective', 'patrol', 'doctor', 'bodyguard', 'priest', 'hero', 'mayor', 'civilian',
          'mafia', 'don', 'lawyer', 'blackmailer', 'consigliere', 'maniac', 'jester', 'survivor',
        ],
        ['don', 'commissioner', 'doctor'],
      ),
      quotas: {},
      minCiviliansShare: 0.3,
      maxKillers: 'auto',
      allowSoloKillerWithoutMafia: false,
    },
  },
  {
    name: 'Интриги',
    description: 'Любовница, Купидон, Судья, Фокусник и Отравитель — с контролем числа убийств.',
    composition: {
      roles: only(
        [
          'commissioner', 'patrol', 'journalist', 'hobo', 'doctor', 'bodyguard', 'witch', 'judge', 'cupid', 'magician', 'civilian',
          'mafia', 'don', 'consigliere', 'blackmailer', 'poisoner', 'mistress', 'survivor', 'bomber', 'maniac',
        ],
        ['don', 'commissioner', 'doctor'],
      ),
      quotas: {},
      minCiviliansShare: 0.25,
      maxKillers: 'auto',
      allowSoloKillerWithoutMafia: false,
    },
  },
  {
    name: 'Хаос',
    description: 'Все 29 ролей без лимита убийств. Никто ни в чём не уверен.',
    composition: {
      roles: {},
      quotas: {},
      minCiviliansShare: 0.15,
      maxKillers: null,
      allowSoloKillerWithoutMafia: false,
    },
  },
];

const SAVED_KEY = 'mafia.sets';

export function loadSavedSets(): RoleSet[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed.filter((s) => s && typeof s.name === 'string' && s.composition) as RoleSet[]) : [];
  } catch {
    return [];
  }
}

export function saveSets(sets: RoleSet[]): void {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(sets));
  } catch {
    // нет места или приватный режим
  }
}

/** Снимок текущих настроек как набор. */
export function setFromSettings(name: string, settings: RoomSettings): RoleSet {
  return {
    name,
    display: settings.display,
    timers: { ...settings.timers },
    rules: { ...settings.rules },
    composition: {
      roles: { ...settings.composition.roles },
      quotas: { ...settings.composition.quotas },
      minCiviliansShare: settings.composition.minCiviliansShare,
      maxKillers: settings.composition.maxKillers ?? null,
      allowSoloKillerWithoutMafia: settings.composition.allowSoloKillerWithoutMafia ?? false,
      preset: settings.composition.preset ? [...settings.composition.preset] : null,
    },
  };
}

/** Изменение настроек, которое применяет набор. */
export function patchFromSet(set: RoleSet): SettingsPatch {
  const patch: SettingsPatch = {
    composition: {
      roles: set.composition.roles,
      quotas: set.composition.quotas,
      minCiviliansShare: set.composition.minCiviliansShare,
      maxKillers: set.composition.maxKillers ?? null,
      allowSoloKillerWithoutMafia: set.composition.allowSoloKillerWithoutMafia ?? false,
      preset: set.composition.preset ?? null,
    },
  };
  if (set.display) patch.display = set.display;
  if (set.timers) patch.timers = set.timers;
  if (set.rules) patch.rules = set.rules;
  return patch;
}
