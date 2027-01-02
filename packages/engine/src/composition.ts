/**
 * Генератор состава: раскладывает роли по слотам так, чтобы выполнялись квоты по категориям.
 */
import { CIVILIANS_SHARE_FROM_PLAYERS, DEFAULT_CIVILIANS_SHARE, MIN_PLAYERS, resolveConfig } from './config';
import { createRng, seedToState } from './rng';
import { ROLE_LIST, ROLES, categoryOf, isRoleId, teamOf } from './roles';
import type { Category, GameConfigInput, Quota, QuotaKey, RoleId, Rules } from './types';
import { ROLE_IDS } from './types';

export type CompositionIssueCode =
  | 'TOO_FEW_PLAYERS'
  | 'QUOTA_INVALID'
  | 'QUOTA_UNSATISFIABLE'
  | 'RED_QUOTA_CONFLICT'
  | 'TOO_MANY_REQUIRED'
  | 'NOT_ENOUGH_ROLES'
  | 'PRESET_INVALID'
  | 'NO_BLACK'
  | 'BLACK_NOT_MINORITY'
  | 'ROLE_USELESS'
  | 'NO_INFO_ROLES'
  | 'ROLE_SKIPPED'
  | 'SHARE_INVALID'
  | 'CIVILIAN_SHARE_UNMET';

export interface CompositionIssue {
  code: CompositionIssueCode;
  /** Понятное человеку объяснение по-русски. */
  message: string;
  /** К какой квоте относится. */
  key?: QuotaKey;
  role?: RoleId;
}

export type CompositionResult =
  | {
      ok: true;
      /** Роли в порядке каталога (по местам их раскладывает createGame). */
      roles: RoleId[];
      counts: Record<Category, number>;
      warnings: CompositionIssue[];
    }
  | { ok: false; errors: CompositionIssue[] };

const LEAVES: Category[] = ['black', 'neutral', 'redInfo', 'redDefense', 'redActive', 'redPlain'];
const RED_LEAVES: Category[] = ['redInfo', 'redDefense', 'redActive', 'redPlain'];

export const CATEGORY_LABELS: Record<QuotaKey, string> = {
  red: 'Красные',
  redInfo: 'Красные информационные',
  redDefense: 'Красные защитные',
  redActive: 'Красные активные',
  redPlain: 'Мирные жители',
  black: 'Чёрные',
  neutral: 'Нейтральные',
};

/** Одиночные убийцы (независимая угроза городу). */
export const SOLO_KILLER_ROLES: readonly RoleId[] = ['maniac', 'arsonist'];

/** Роли с дополнительными/разовыми убийствами, которые могут ускорять партию. */
export const EXTRA_LETHAL_ROLES: readonly RoleId[] = ['hunter', 'witch', 'sniper', 'poisoner', 'bomber', 'cupid'];

/** Защитные роли, помогающие удерживать темп игры (~4 ночи) при нескольких убийцах. */
const CORE_DEFENSE_ROLES: readonly RoleId[] = ['doctor', 'bodyguard', 'hero'];

/**
 * Базовые веса выпадения ролей в генераторе состава.
 * Сильные роли (Консильери, Отравитель, Ведьма, Снайпер, Охотник, Фокусник, Судья, Подрывник)
 * выпадают реже обычных; Поджигатель — лишь слегка ниже обычного.
 */
export const ROLE_SPAWN_WEIGHTS: Readonly<Partial<Record<RoleId, number>>> = {
  consigliere: 0.55,
  poisoner: 0.55,
  witch: 0.6,
  sniper: 0.6,
  hunter: 0.6,
  magician: 0.6,
  judge: 0.65,
  bomber: 0.65,
  arsonist: 0.88,
};

/** Базовый вес выпадения роли в генераторе состава (1.0 для обычных ролей). */
export function roleSpawnWeight(role: RoleId): number {
  return ROLE_SPAWN_WEIGHTS[role] ?? 1;
}

/**
 * Рассчитать бюджет источников убийств на `playerCount` игроков.
 * `null` — без ограничений (например, режим «Хаос»).
 */
export function effectiveKillerBudget(
  playerCount: number,
  maxKillers: 'auto' | number | null | undefined,
): { permanent: number; extra: number } | null {
  if (maxKillers === null || maxKillers === undefined) return null;
  if (maxKillers === 'auto') {
    if (playerCount <= 7) return { permanent: 1, extra: 0 };
    if (playerCount <= 9) return { permanent: 1, extra: 1 };
    if (playerCount <= 11) return { permanent: 2, extra: 1 };
    return { permanent: 2, extra: 2 };
  }
  if (maxKillers <= 1) return { permanent: 1, extra: playerCount >= 8 ? 1 : 0 };
  if (maxKillers === 2) return { permanent: 2, extra: playerCount >= 10 ? 1 : 0 };
  return { permanent: maxKillers, extra: Infinity };
}

/** Сколько чёрных ставится по умолчанию, если квота не задана. */
export function defaultBlackCount(playerCount: number): number {
  return Math.max(1, Math.floor((playerCount - 1) / 3));
}

/** Сколько нейтральных допускается по умолчанию, если квота не задана. */
export function defaultNeutralMax(playerCount: number): number {
  return Math.floor(playerCount / 5);
}

function emptyCounts(): Record<Category, number> {
  return { redInfo: 0, redDefense: 0, redActive: 0, redPlain: 0, black: 0, neutral: 0 };
}

function fmt(n: number): string {
  return Number.isFinite(n) ? String(n) : 'без ограничения';
}

/**
 * Проверки готового состава: баланс (ошибки) и подсказки (предупреждения).
 * Используется и генератором, и для состава, собранного хостом вручную.
 */
export function validateComposition(
  roles: readonly RoleId[],
  rules: Rules,
  options?: { allowSoloKillerWithoutMafia?: boolean },
): { errors: CompositionIssue[]; warnings: CompositionIssue[]; counts: Record<Category, number> } {
  const errors: CompositionIssue[] = [];
  const warnings: CompositionIssue[] = [];
  const counts = emptyCounts();
  for (const r of roles) counts[categoryOf(r, rules)]++;
  const n = roles.length;

  if (n < MIN_PLAYERS) {
    errors.push({
      code: 'TOO_FEW_PLAYERS',
      message: `Нужно минимум ${MIN_PLAYERS} игрока, а в составе ${n}`,
    });
  }
  const black = roles.filter((r) => teamOf(r, rules) === 'black').length;
  const soloKillers = roles.filter((r) => SOLO_KILLER_ROLES.includes(r)).length;
  const soloAllowed = Boolean(options?.allowSoloKillerWithoutMafia && soloKillers > 0);
  if (black === 0 && !soloAllowed) {
    errors.push({ code: 'NO_BLACK', key: 'black', message: 'В составе нет ни одного чёрного: играть не с кем' });
  }
  if (black > 0 && black >= n - black) {
    errors.push({
      code: 'BLACK_NOT_MINORITY',
      key: 'black',
      message: `Чёрных (${black}) должно быть меньше, чем остальных (${n - black}), иначе мафия побеждает сразу`,
    });
  }

  for (const r of new Set(roles)) {
    const missing = ROLES[r].needs.filter((need) => !roles.includes(need));
    if (missing.length > 0) {
      warnings.push({
        code: 'ROLE_USELESS',
        role: r,
        message: `${ROLES[r].name} бесполезен без роли: ${missing.map((m) => ROLES[m].name).join(', ')}`,
      });
    }
  }
  if (n >= 6 && counts.redInfo === 0) {
    warnings.push({
      code: 'NO_INFO_ROLES',
      key: 'redInfo',
      message: 'У красных нет ни одной информационной роли: мирным будет трудно',
    });
  }
  return { errors, warnings, counts };
}

interface Bounds {
  lo: number;
  hi: number;
}

function normalizeQuota(
  key: QuotaKey,
  quota: Quota | undefined,
  errors: CompositionIssue[],
): { min: number | undefined; max: number | undefined } {
  if (!quota) return { min: undefined, max: undefined };
  const min = quota.exact ?? quota.min;
  const max = quota.exact ?? quota.max;
  for (const v of [min, max]) {
    if (v !== undefined && (!Number.isInteger(v) || v < 0)) {
      errors.push({
        code: 'QUOTA_INVALID',
        key,
        message: `${CATEGORY_LABELS[key]}: квота должна быть целым неотрицательным числом`,
      });
      return { min: undefined, max: undefined };
    }
  }
  if (min !== undefined && max !== undefined && min > max) {
    errors.push({
      code: 'QUOTA_INVALID',
      key,
      message: `${CATEGORY_LABELS[key]}: минимум (${min}) больше максимума (${max})`,
    });
    return { min: undefined, max: undefined };
  }
  return { min, max };
}

function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 19) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

/**
 * Сгенерировать состав на playerCount игроков.
 *
 * 1. Минимумы квот закрываются случайными ролями соответствующих категорий.
 * 2. Остаток добирается случайными включёнными ролями со свободным лимитом (в пределах максимумов квот),
 *    а когда такие кончаются — Мирными жителями.
 * 3. Если квоты выполнить нельзя, возвращается список ошибок с объяснением, что именно не сходится.
 */
export function generateComposition(
  playerCount: number,
  config: GameConfigInput = {},
  seed: string | number = 0,
): CompositionResult {
  const cfg = resolveConfig(config);
  const rules = cfg.rules;
  const n = playerCount;
  const errors: CompositionIssue[] = [];

  if (!Number.isInteger(n) || n < MIN_PLAYERS) {
    return {
      ok: false,
      errors: [{ code: 'TOO_FEW_PLAYERS', message: `Нужно минимум ${MIN_PLAYERS} игрока, а игроков ${n}` }],
    };
  }

  // ── состав задан хостом вручную ──
  if (cfg.composition.preset) {
    const preset = cfg.composition.preset;
    const unknown = preset.filter((r) => !isRoleId(r));
    if (unknown.length > 0) {
      return {
        ok: false,
        errors: [{ code: 'PRESET_INVALID', message: `Неизвестные роли в составе: ${unknown.join(', ')}` }],
      };
    }
    if (preset.length !== n) {
      return {
        ok: false,
        errors: [
          {
            code: 'PRESET_INVALID',
            message: `В составе ${preset.length} ${pluralRu(preset.length, 'роль', 'роли', 'ролей')}, а игроков ${n}`,
          },
        ],
      };
    }
    const check = validateComposition(preset, rules, {
      allowSoloKillerWithoutMafia: cfg.composition.allowSoloKillerWithoutMafia,
    });
    if (check.errors.length > 0) return { ok: false, errors: check.errors };
    const roles = [...preset].sort((a, b) => ROLE_IDS.indexOf(a) - ROLE_IDS.indexOf(b));
    return { ok: true, roles, counts: check.counts, warnings: check.warnings };
  }

  // ── доля Мирных жителей ──
  const rawShare = cfg.composition.minCiviliansShare;
  if (rawShare !== null && (typeof rawShare !== 'number' || !(rawShare >= 0 && rawShare <= 1))) {
    return {
      ok: false,
      errors: [
        {
          code: 'SHARE_INVALID',
          key: 'redPlain',
          message: 'Доля Мирных жителей должна быть числом от 0 до 1',
        },
      ],
    };
  }
  const share = effectiveCiviliansShare(n, rawShare);
  /** Сколько Мирных нужно при данном числе красных мест. */
  const civiliansTarget = (redTotal: number): number => Math.round(share * redTotal);

  const allowSolo = Boolean(cfg.composition.allowSoloKillerWithoutMafia);
  const budget = effectiveKillerBudget(n, cfg.composition.maxKillers);

  // ── какие роли доступны, сколько копий и какие обязательны (min) ──
  const warnings: CompositionIssue[] = [];
  const settings = cfg.composition.roles;
  const isEnabled = (id: RoleId): boolean => {
    const s = settings[id];
    if (s?.enabled === false) return false;
    const max = s?.max === undefined ? ROLES[id].maxCopies : s.max;
    return max === null || max > 0;
  };
  const limit: Partial<Record<RoleId, number>> = {};
  const requiredByRole: Partial<Record<RoleId, number>> = {};
  const requiredByCat: Record<Category, number> = emptyCounts();
  const pools: Record<Category, RoleId[]> = {
    redInfo: [],
    redDefense: [],
    redActive: [],
    redPlain: [],
    black: [],
    neutral: [],
  };
  for (const def of ROLE_LIST) {
    const s = settings[def.id];
    const reqMin = s?.min ?? 0;
    if (!Number.isInteger(reqMin) || reqMin < 0) {
      errors.push({
        code: 'QUOTA_INVALID',
        role: def.id,
        message: `${def.name}: минимум копий должен быть целым неотрицательным числом`,
      });
      continue;
    }
    if (s?.max !== undefined && s.max !== null && (!Number.isInteger(s.max) || s.max < 0)) {
      errors.push({
        code: 'QUOTA_INVALID',
        role: def.id,
        message: `${def.name}: максимум копий должен быть целым неотрицательным числом`,
      });
      continue;
    }
    if (!isEnabled(def.id)) {
      if (reqMin > 0) {
        errors.push({
          code: 'QUOTA_INVALID',
          role: def.id,
          message: `${def.name}: роль отмечена обязательной (${reqMin}), но выключена или имеет лимит 0`,
        });
      }
      continue;
    }
    const missing = def.needs.filter((need) => !isEnabled(need));
    if (missing.length > 0) {
      if (reqMin > 0) {
        errors.push({
          code: 'QUOTA_UNSATISFIABLE',
          role: def.id,
          message: `${def.name}: роль отмечена обязательной, но выключена зависимость ${missing.map((m) => ROLES[m].name).join(', ')}`,
        });
      } else {
        warnings.push({
          code: 'ROLE_SKIPPED',
          role: def.id,
          message: `${def.name} не попадёт в состав: выключена роль ${missing.map((m) => ROLES[m].name).join(', ')}`,
        });
      }
      continue;
    }
    const max = s?.max === undefined ? def.maxCopies : s.max;
    const cap = max === null ? Infinity : max;
    if (reqMin > cap) {
      errors.push({
        code: 'QUOTA_INVALID',
        role: def.id,
        message: `${def.name}: минимум копий (${reqMin}) больше максимума (${fmt(cap)})`,
      });
      continue;
    }
    limit[def.id] = cap;
    const cat = categoryOf(def.id, rules);
    pools[cat].push(def.id);
    if (reqMin > 0) {
      requiredByRole[def.id] = reqMin;
      requiredByCat[cat] += reqMin;
    }
  }
  const capacity = (cat: Category): number => pools[cat].reduce((sum, id) => sum + (limit[id] ?? 0), 0);

  // ── RNG и возможное решение «одиночный убийца вместо мафии» ──
  const rng = createRng(seedToState(seed));
  const quotas = cfg.composition.quotas;
  const quotaMax = (q?: Quota): number | undefined => q?.exact ?? q?.max;
  const redLeafMaxSum = RED_LEAVES.reduce(
    (sum, cat) => sum + Math.min(quotaMax(quotas[cat]) ?? Infinity, capacity(cat)),
    0,
  );
  const redMaxForSolo = Math.min(quotaMax(quotas.red) ?? Infinity, redLeafMaxSum);
  const soloEnabled = SOLO_KILLER_ROLES.filter((id) => limit[id] !== undefined);
  const blackQuotaNorm = normalizeQuota('black', quotas.black, errors);
  const neutralQuotaNorm = normalizeQuota('neutral', quotas.neutral, errors);
  const reqSoloNeutral = SOLO_KILLER_ROLES.reduce((sum, id) => sum + (requiredByRole[id] ?? 0), 0);
  const reqNonSoloNeutral = requiredByCat.neutral - reqSoloNeutral;
  const neededNeutralForSolo = reqNonSoloNeutral + Math.max(1, reqSoloNeutral);
  const neutralCap = capacity('neutral');
  const neutralUnconstrainedMax = Math.max(defaultNeutralMax(n), neededNeutralForSolo, Math.max(0, n - redMaxForSolo));
  const neutralMaxForSolo = Math.min(neutralQuotaNorm.max ?? neutralUnconstrainedMax, neutralCap);
  const canPickSoloInstead =
    allowSolo &&
    soloEnabled.length > 0 &&
    requiredByCat.black === 0 &&
    (blackQuotaNorm.min ?? 0) === 0 &&
    neutralMaxForSolo >= neededNeutralForSolo;
  const balanceCap = Math.ceil(n / 2) - 1; // чёрных должно быть меньше остальных
  const qMin = (q?: Quota): number => q?.exact ?? q?.min ?? 0;
  const redLeafMinSum = RED_LEAVES.reduce((sum, cat) => sum + Math.max(qMin(quotas[cat]), requiredByCat[cat]), 0);
  const redMinEst = Math.max(qMin(quotas.red), redLeafMinSum);
  const neutralMinEst = Math.max(neutralQuotaNorm.min ?? 0, requiredByCat.neutral);
  const blackCap = capacity('black');
  const blackLoIfMafia = !quotas.black
    ? Math.max(Math.min(defaultBlackCount(n), blackCap), requiredByCat.black)
    : Math.max(1, blackQuotaNorm.min ?? 1, requiredByCat.black);
  const blackHiIfMafia = !quotas.black
    ? Math.min(blackLoIfMafia, balanceCap)
    : Math.min(blackQuotaNorm.max ?? Math.max(blackLoIfMafia, defaultBlackCount(n)), balanceCap, blackCap);
  const neutralHiIfMafia = Math.min(neutralQuotaNorm.max ?? Math.max(neutralMinEst, defaultNeutralMax(n)), neutralCap);
  const mafiaCannotFit =
    blackLoIfMafia > balanceCap ||
    blackLoIfMafia > blackCap ||
    redMinEst + neutralMinEst + blackLoIfMafia > n ||
    redMaxForSolo + blackHiIfMafia + neutralHiIfMafia < n;
  const soloMinFits = redMinEst + Math.max(neutralMinEst, neededNeutralForSolo) <= n;
  const blackAllowsZero =
    (quotas.black?.min === undefined || quotas.black.min === 0) && quotas.black?.exact === undefined;
  const soloCanFillSeats = redMaxForSolo + neutralMaxForSolo >= n;
  const soloRequired = reqSoloNeutral > 0;
  let soloOnlyMode = false;
  if (canPickSoloInstead && errors.length === 0) {
    if (blackQuotaNorm.max === 0 || blackCap === 0) {
      soloOnlyMode = true;
    } else if (soloCanFillSeats && soloMinFits && mafiaCannotFit && blackAllowsZero) {
      soloOnlyMode = true;
    } else if (budget !== null && budget.permanent === 1 && soloCanFillSeats) {
      if (soloRequired) soloOnlyMode = true;
      else if (blackAllowsZero && rng.int(3) === 0) {
        soloOnlyMode = true;
      }
    }
  }

  // ── границы по категориям ──
  const bounds = {} as Record<Category, Bounds>;

  for (const cat of LEAVES) {
    const q = cat === 'black' ? blackQuotaNorm : cat === 'neutral' ? neutralQuotaNorm : normalizeQuota(cat, quotas[cat], errors);
    const cap = capacity(cat);
    const reqCat = requiredByCat[cat];
    let lo: number;
    let max: number;
    if (cat === 'black') {
      if (soloOnlyMode) {
        lo = 0;
        max = 0;
      } else {
        const def = defaultBlackCount(n);
        if (!quotas.black) {
          lo = Math.max(Math.min(def, cap), reqCat);
          max = lo;
        } else {
          lo = Math.max(1, q.min ?? 1, reqCat);
          max = q.max ?? Math.max(lo, def);
        }
        if (lo > balanceCap) {
          errors.push({
            code: 'BLACK_NOT_MINORITY',
            key: 'black',
            message: `Чёрные: по квоте нужно минимум ${lo}, но при ${n} игроках их может быть не больше ${balanceCap} — чёрных должно быть меньше, чем остальных`,
          });
          max = lo;
        } else {
          max = Math.min(max, balanceCap);
        }
      }
    } else if (cat === 'neutral') {
      lo = Math.max(q.min ?? 0, soloOnlyMode ? neededNeutralForSolo : reqCat);
      max = q.max ?? Math.max(lo, defaultNeutralMax(n), soloOnlyMode ? Math.max(0, n - redMaxForSolo) : 0);
    } else {
      lo = Math.max(q.min ?? 0, reqCat);
      max = q.max ?? Infinity;
    }
    const hi = Math.min(max, cap);
    if (lo > hi) {
      errors.push({
        code: cat === 'black' && (cap === 0 || hi === 0) ? 'NO_BLACK' : 'QUOTA_UNSATISFIABLE',
        key: cat,
        message:
          cap === 0
            ? `${CATEGORY_LABELS[cat]}: по квоте нужно минимум ${lo}, но в этой категории не включено ни одной роли`
            : `${CATEGORY_LABELS[cat]}: по квоте нужно минимум ${lo}, а включённые роли и их лимиты копий дают максимум ${fmt(cap)}`,
      });
    }
    bounds[cat] = { lo, hi };
  }
  if (!soloOnlyMode && bounds.black.hi === 0 && !errors.some((e) => e.key === 'black')) {
    errors.push({ code: 'NO_BLACK', key: 'black', message: 'Чёрные: не включено ни одной чёрной роли' });
  }

  const redQ = normalizeQuota('red', quotas.red, errors);
  const redLeafLo = RED_LEAVES.reduce((sum, c) => sum + bounds[c].lo, 0);
  const redLeafHi = RED_LEAVES.reduce((sum, c) => sum + bounds[c].hi, 0);
  const redLo = Math.max(redQ.min ?? 0, redLeafLo);
  const redHi = Math.min(redQ.max ?? Infinity, redLeafHi);
  if (errors.length === 0) {
    if (redQ.max !== undefined && redLeafLo > redQ.max) {
      errors.push({
        code: 'RED_QUOTA_CONFLICT',
        key: 'red',
        message: `Красные: минимумы по красным категориям в сумме дают ${redLeafLo}, а красных разрешено не больше ${redQ.max}`,
      });
    } else if (redLo > redHi) {
      errors.push({
        code: 'RED_QUOTA_CONFLICT',
        key: 'red',
        message: `Красные: по квоте нужно минимум ${redLo}, а включённые красные роли с учётом лимитов и максимумов дают не больше ${fmt(redHi)}`,
      });
    }
  }

  if (errors.length === 0) {
    const minTotal = redLo + bounds.black.lo + bounds.neutral.lo;
    const maxTotal = redHi + bounds.black.hi + bounds.neutral.hi;
    if (minTotal > n) {
      errors.push({
        code: 'TOO_MANY_REQUIRED',
        message: `Квоты требуют минимум ${minTotal} игроков (чёрные ${bounds.black.lo} + нейтральные ${bounds.neutral.lo} + красные ${redLo}), а игроков ${n}`,
      });
    } else if (maxTotal < n) {
      const maxLabel = Number.isFinite(maxTotal)
        ? `${maxTotal} ${pluralRu(maxTotal, 'роль', 'роли', 'ролей')}`
        : `${fmt(maxTotal)} ролей`;
      errors.push({
        code: 'NOT_ENOUGH_ROLES',
        message: `Квоты и лимиты ролей позволяют раздать максимум ${maxLabel} (чёрные ${fmt(bounds.black.hi)} + нейтральные ${fmt(bounds.neutral.hi)} + красные ${fmt(redHi)}), а игроков ${n}. Включите Мирного жителя, поднимите лимиты копий или ослабьте максимумы квот`,
      });
    }
  }
  if (errors.length > 0) return { ok: false, errors };

  // ── раскладка ──
  const counts = emptyCounts();
  const taken: Partial<Record<RoleId, number>> = {};
  const roles: RoleId[] = [];
  const free = (id: RoleId): boolean => (taken[id] ?? 0) < (limit[id] ?? 0);
  const add = (id: RoleId): void => {
    roles.push(id);
    taken[id] = (taken[id] ?? 0) + 1;
    counts[categoryOf(id, rules)]++;
  };
  const redCount = (): number => RED_LEAVES.reduce((sum, c) => sum + counts[c], 0);
  const permanentKillersCount = (): number =>
    (counts.black > 0 ? 1 : 0) + SOLO_KILLER_ROLES.reduce((sum, id) => sum + (taken[id] ?? 0), 0);
  const extraLethalsCount = (): number =>
    EXTRA_LETHAL_ROLES.reduce((sum, id) => sum + (taken[id] ?? 0), 0);
  const fitsBudget = (id: RoleId): boolean => {
    if (!budget) return true;
    const isSolo = SOLO_KILLER_ROLES.includes(id);
    const isBlack = categoryOf(id, rules) === 'black';
    const isExtra = EXTRA_LETHAL_ROLES.includes(id);
    const permNow = permanentKillersCount();
    const extraNow = extraLethalsCount();

    if (isSolo) {
      const soloNow = SOLO_KILLER_ROLES.reduce((sum, s) => sum + (taken[s] ?? 0), 0);
      // не берём двух разных одиночных убийц одновременно при лимите <= 2
      if (budget.permanent <= 2 && soloNow >= 1) return false;
      if (permNow + 1 > budget.permanent) return false;
      // при переходе к 2 постоянным убийцам на 8–11 игроках extraCap падает до 0
      if (budget.permanent === 2 && permNow + 1 >= 2 && n <= 11 && extraNow > 0) return false;
    } else if (isBlack && counts.black === 0) {
      if (permNow + 1 > budget.permanent) return false;
      if (budget.permanent === 2 && permNow + 1 >= 2 && n <= 11 && extraNow > 0) return false;
    }
    if (isExtra) {
      // при 2 постоянных убийцах на 8–11 игроках не добавляем ещё и разовые/ответные убийства
      const extraCap = budget.permanent === 2 && permNow >= 2 && n <= 11 ? 0 : budget.extra;
      if (extraNow + 1 > extraCap) return false;
    }
    return true;
  };
  const pickWeighted = (candidates: readonly RoleId[]): RoleId => {
    if (candidates.length === 1) return candidates[0]!;
    let total = 0;
    for (const id of candidates) total += roleSpawnWeight(id);
    if (total <= 0) return rng.pick(candidates);
    let roll = rng.next() * total;
    for (const id of candidates) {
      roll -= roleSpawnWeight(id);
      if (roll < 0) return id;
    }
    return candidates[candidates.length - 1]!;
  };
  const pickWithBudget = (candidates: RoleId[]): RoleId => {
    const within = candidates.filter(fitsBudget);
    return pickWeighted(within.length > 0 ? within : candidates);
  };

  // 0. обязательные роли (RoleSetting.min)
  for (const def of ROLE_LIST) {
    const req = requiredByRole[def.id] ?? 0;
    for (let i = 0; i < req; i++) add(def.id);
  }
  // если игра идёт в режиме «только одиночный убийца без мафии» — гарантируем 1 соло-убийцу
  if (soloOnlyMode && SOLO_KILLER_ROLES.every((id) => (taken[id] ?? 0) === 0)) {
    const soloPool = soloEnabled.filter(free);
    if (soloPool.length > 0 && roles.length < n) add(pickWeighted(soloPool));
  }

  // 1. минимумы категорий
  for (const cat of LEAVES) {
    while (counts[cat] < bounds[cat].lo) {
      const candidates = pools[cat].filter(free);
      add(pickWithBudget(candidates));
    }
  }
  // 2. остаток: случайные особые роли (с приоритетом защиты при 2+ убийцах), затем Мирные
  const specialIds = ROLE_LIST.map((d) => d.id).filter((id) => id !== 'civilian' && limit[id] !== undefined);
  while (roles.length < n) {
    const remaining = n - roles.length;
    const redNow = redCount();
    const redDeficit = Math.max(0, redLo - redNow);
    const fits = (id: RoleId): boolean => {
      const cat = categoryOf(id, rules);
      if (!free(id) || counts[cat] >= bounds[cat].hi) return false;
      const isRed = RED_LEAVES.includes(cat);
      // красным нужен запас под их минимум, красных не больше максимума
      return isRed ? redNow < redHi : remaining > redDeficit;
    };
    // Доля Мирных: особую роль берём, только если оставшихся мест ещё хватит Мирным.
    // Лучший для Мирных исход — отдать им все остальные места; если и его мало, роль не берём.
    const leavesRoomForCivilians = (id: RoleId): boolean => {
      if (share <= 0) return true;
      const isRed = RED_LEAVES.includes(categoryOf(id, rules));
      const redAfterPick = redNow + (isRed ? 1 : 0);
      const maxMoreRed = Math.min(remaining - 1, Math.max(0, redHi - redAfterPick));
      const maxMoreCiv = Math.min(maxMoreRed, Math.max(0, bounds.redPlain.hi - counts.redPlain));
      const redTotal = redAfterPick + maxMoreRed;
      return counts.redPlain + maxMoreCiv >= civiliansTarget(redTotal);
    };
    const fitting = specialIds.filter(fits);
    const budgetedFitting = fitting.filter(fitsBudget);
    const specialPool = budgetedFitting.filter(leavesRoomForCivilians);
    const civilianFits = limit.civilian !== undefined && fits('civilian');
    // если уже 2+ постоянных убийцы и защиты ещё нет — сначала добавляем 1 защитную роль для темпа ~4 ночей
    const needsDefense = budget !== null && permanentKillersCount() >= 2 && counts.redDefense === 0;
    const defensePick = needsDefense ? specialPool.filter((id) => CORE_DEFENSE_ROLES.includes(id)) : [];
    if (defensePick.length > 0) {
      add(pickWeighted(defensePick));
    } else if (specialPool.length > 0) {
      add(pickWeighted(specialPool));
    } else if (civilianFits) {
      add('civilian');
    } else if (budgetedFitting.length > 0) {
      // Мирных добавить нельзя (выключены или упёрлись в квоту) — доля уступает квотам
      add(pickWeighted(budgetedFitting));
    } else if (fitting.length > 0) {
      // роли в рамках бюджета кончились — добираем оставшимися включёнными
      add(pickWeighted(fitting));
    } else {
      // недостижимо после проверок выше; оставлено как страховка
      return {
        ok: false,
        errors: [
          {
            code: 'NOT_ENOUGH_ROLES',
            message: `Не удалось заполнить ${remaining} ${pluralRu(remaining, 'место', 'места', 'мест')}: не осталось ролей, подходящих под квоты`,
          },
        ],
      };
    }
  }

  // 3. роли с зависимостями: Адвокат бесполезен без Комиссара.
  //    Замены идут внутри одной категории, поэтому квоты и доля Мирных не нарушаются.
  const swap = (from: RoleId, to: RoleId): void => {
    roles[roles.indexOf(from)] = to;
    taken[from] = (taken[from] ?? 0) - 1;
    taken[to] = (taken[to] ?? 0) + 1;
  };
  const inComposition = (id: RoleId): boolean => (taken[id] ?? 0) > 0;
  const isNeeded = (id: RoleId): boolean => roles.some((r) => ROLES[r].needs.includes(id));
  const isRequiredMore = (id: RoleId): boolean => (taken[id] ?? 0) <= (requiredByRole[id] ?? 0);
  for (const def of ROLE_LIST) {
    if (!inComposition(def.id)) continue;
    for (const need of def.needs) {
      if (inComposition(need)) continue;
      // а) нужная роль встаёт на место другой роли своей категории (не трогая обязательные)
      const needCat = categoryOf(need, rules);
      const replaceable = [...new Set(roles)].filter(
        (r) =>
          categoryOf(r, rules) === needCat &&
          ROLES[r].needs.length === 0 &&
          !isNeeded(r) &&
          !isRequiredMore(r),
      );
      if (free(need) && replaceable.length > 0) {
        swap(rng.pick(replaceable), need);
        continue;
      }
      // б) иначе сама роль уступает место другой роли своей категории (все лишние копии)
      const ownCat = categoryOf(def.id, rules);
      while (inComposition(def.id) && !isRequiredMore(def.id)) {
        const alternatives = pools[ownCat].filter(
          (r) => r !== def.id && free(r) && ROLES[r].needs.every(inComposition),
        );
        if (alternatives.length === 0) break;
        swap(def.id, pickWithBudget(alternatives));
      }
      // в) заменить нечем — роль остаётся, validateComposition добавит предупреждение
    }
  }

  const check = validateComposition(roles, rules, { allowSoloKillerWithoutMafia: allowSolo });
  if (roles.length !== n) {
    return {
      ok: false,
      errors: [
        {
          code: 'NOT_ENOUGH_ROLES',
          message: `Внутренняя ошибка состава: ожидалось ${n} ролей, получено ${roles.length}`,
        },
      ],
    };
  }
  if (check.errors.length > 0) return { ok: false, errors: check.errors };
  const wanted = civiliansTarget(redCount());
  if (counts.redPlain < wanted) {
    warnings.push({
      code: 'CIVILIAN_SHARE_UNMET',
      key: 'redPlain',
      message: `Мирных жителей получилось ${counts.redPlain}, а по доле ${Math.round(share * 100)}% от красных нужно ${wanted}: мешают квоты или лимит Мирных`,
    });
  }
  roles.sort((a, b) => ROLE_IDS.indexOf(a) - ROLE_IDS.indexOf(b));
  return { ok: true, roles, counts, warnings: [...warnings, ...check.warnings] };
}

/** Какая доля красных мест отводится Мирным при данном числе игроков и конфиге. */
export function effectiveCiviliansShare(playerCount: number, minCiviliansShare: number | null): number {
  if (minCiviliansShare !== null) return minCiviliansShare;
  return playerCount >= CIVILIANS_SHARE_FROM_PLAYERS ? DEFAULT_CIVILIANS_SHARE : 0;
}
