import { describe, expect, it } from 'vitest';
import {
  type Category,
  type GameConfigInput,
  type RoleId,
  type RoleSetting,
  CITY_EVENT_IDS,
  CITY_EVENT_LIST,
  DEFAULT_RULES,
  EngineError,
  ROLES,
  ROLE_IDS,
  ROLE_SPAWN_WEIGHTS,
  categoryOf,
  cityEventIssue,
  createGame,
  defaultBlackCount,
  effectiveCiviliansShare,
  generateComposition,
  roleSpawnWeight,
  validateComposition,
} from '../src/index';

const SEEDS = Array.from({ length: 40 }, (_, i) => `seed-${i}`);

function count(roles: RoleId[], cats: Category[]): number {
  return roles.filter((r) => cats.includes(categoryOf(r, DEFAULT_RULES))).length;
}

/** Выключить все роли, кроме перечисленных. */
function only(...enabled: RoleId[]): Partial<Record<RoleId, RoleSetting>> {
  const roles: Partial<Record<RoleId, RoleSetting>> = {};
  for (const id of ROLE_IDS) roles[id] = { enabled: enabled.includes(id) };
  return roles;
}

function expectOk(result: ReturnType<typeof generateComposition>) {
  if (!result.ok) throw new Error(`Ожидался состав, получены ошибки: ${result.errors.map((e) => e.message).join('; ')}`);
  return result;
}

function expectErrors(result: ReturnType<typeof generateComposition>) {
  if (result.ok) throw new Error(`Ожидалась ошибка, получен состав: ${result.roles.join(', ')}`);
  return result.errors;
}

describe('generateComposition: квоты', () => {
  it('пример из задания: 6 игроков — 1 чёрный, 1 нейтральный, 4 красных, из них минимум 1 информационный и 1 защитный', () => {
    const config: GameConfigInput = {
      composition: {
        quotas: {
          black: { exact: 1 },
          neutral: { exact: 1 },
          red: { exact: 4 },
          redInfo: { min: 1 },
          redDefense: { min: 1 },
        },
      },
    };
    for (const seed of SEEDS) {
      const { roles, counts } = expectOk(generateComposition(6, config, seed));
      expect(roles).toHaveLength(6);
      expect(count(roles, ['black'])).toBe(1);
      expect(count(roles, ['neutral'])).toBe(1);
      expect(count(roles, ['redInfo', 'redDefense', 'redActive', 'redPlain'])).toBe(4);
      expect(count(roles, ['redInfo'])).toBeGreaterThanOrEqual(1);
      expect(count(roles, ['redDefense'])).toBeGreaterThanOrEqual(1);
      expect(counts.black).toBe(1);
      expect(counts.neutral).toBe(1);
    }
  });

  it('минимум, максимум и «ровно» соблюдаются одновременно', () => {
    const config: GameConfigInput = {
      composition: {
        quotas: {
          black: { min: 2, max: 3 },
          neutral: { max: 1 },
          redInfo: { exact: 2 },
          redDefense: { min: 1, max: 2 },
          redActive: { max: 1 },
          redPlain: { min: 2 },
        },
      },
    };
    for (const seed of SEEDS) {
      const { roles } = expectOk(generateComposition(12, config, seed));
      expect(roles).toHaveLength(12);
      expect(count(roles, ['black'])).toBeGreaterThanOrEqual(2);
      expect(count(roles, ['black'])).toBeLessThanOrEqual(3);
      expect(count(roles, ['neutral'])).toBeLessThanOrEqual(1);
      expect(count(roles, ['redInfo'])).toBe(2);
      expect(count(roles, ['redDefense'])).toBeGreaterThanOrEqual(1);
      expect(count(roles, ['redDefense'])).toBeLessThanOrEqual(2);
      expect(count(roles, ['redActive'])).toBeLessThanOrEqual(1);
      expect(count(roles, ['redPlain'])).toBeGreaterThanOrEqual(2);
    }
  });

  it('без квот: чёрных по умолчанию, они в меньшинстве, лимиты копий соблюдены', () => {
    for (let n = 4; n <= 20; n++) {
      for (const seed of SEEDS.slice(0, 10)) {
        const { roles } = expectOk(generateComposition(n, {}, seed));
        expect(roles).toHaveLength(n);
        const black = count(roles, ['black']);
        expect(black).toBe(defaultBlackCount(n));
        expect(black).toBeLessThan(n - black);
        expect(count(roles, ['neutral'])).toBeLessThanOrEqual(Math.floor(n / 5));
        for (const id of ROLE_IDS) {
          const max = ROLES[id].maxCopies;
          if (max !== null) expect(roles.filter((r) => r === id).length, id).toBeLessThanOrEqual(max);
        }
      }
    }
  });

  it('рекомендованное число чёрных', () => {
    expect([4, 5, 6, 7, 9, 10, 12, 13, 16].map(defaultBlackCount)).toEqual([1, 1, 1, 2, 2, 3, 3, 4, 5]);
  });
});

describe('generateComposition: включение ролей и лимиты', () => {
  it('выключенные роли в состав не попадают', () => {
    const config: GameConfigInput = {
      composition: { roles: { maniac: { enabled: false }, witch: { enabled: false }, don: { max: 0 } } },
    };
    for (const seed of SEEDS) {
      const { roles } = expectOk(generateComposition(14, config, seed));
      expect(roles).not.toContain('maniac');
      expect(roles).not.toContain('witch');
      expect(roles).not.toContain('don');
    }
  });

  it('сначала добираются особые роли, а когда они кончаются — Мирные жители', () => {
    const config: GameConfigInput = {
      composition: { roles: only('mafia', 'commissioner', 'doctor', 'civilian') },
    };
    const { roles } = expectOk(generateComposition(8, config, 'x'));
    expect(roles).toEqual(['commissioner', 'doctor', 'civilian', 'civilian', 'civilian', 'civilian', 'mafia', 'mafia']);
  });

  it('лимит копий можно поднять', () => {
    const config: GameConfigInput = {
      composition: {
        roles: { ...only('mafia', 'doctor', 'civilian'), doctor: { enabled: true, max: 2 } },
      },
    };
    const { roles } = expectOk(generateComposition(7, config, 'x'));
    expect(roles.filter((r) => r === 'doctor')).toHaveLength(2);
    expect(roles.filter((r) => r === 'civilian')).toHaveLength(3);
  });

  it('лимит можно задать и безлимитным ролям', () => {
    const config: GameConfigInput = {
      composition: {
        roles: { ...only('mafia', 'don', 'civilian'), mafia: { enabled: true, max: 1 } },
        quotas: { black: { exact: 2 } },
      },
    };
    const { roles } = expectOk(generateComposition(7, config, 'x'));
    expect(roles.filter((r) => r === 'mafia')).toHaveLength(1);
    expect(roles.filter((r) => r === 'don')).toHaveLength(1);
  });

  it('Адвокат не берётся, если Комиссар выключен', () => {
    const config: GameConfigInput = { composition: { roles: { commissioner: { enabled: false } } } };
    for (const seed of SEEDS) {
      const result = expectOk(generateComposition(13, config, seed));
      expect(result.roles).not.toContain('lawyer');
      expect(result.warnings.some((w) => w.code === 'ROLE_SKIPPED' && w.role === 'lawyer')).toBe(true);
    }
  });

  it('Любовница в красном режиме считается красной активной, в нейтральном — нейтральной', () => {
    const composition = {
      roles: only('mafia', 'mistress', 'civilian'),
      quotas: { redActive: { exact: 1 }, neutral: { exact: 0 } },
    };
    const red = expectOk(generateComposition(6, { composition, rules: { mistressMode: 'red' } }, 'x'));
    expect(red.roles).toContain('mistress');
    expect(red.counts.redActive).toBe(1);

    const errors = expectErrors(generateComposition(6, { composition }, 'x'));
    expect(errors[0]?.code).toBe('QUOTA_UNSATISFIABLE');
    expect(errors[0]?.key).toBe('redActive');
  });
});

describe('generateComposition: невыполнимые квоты', () => {
  it('минимум категории больше, чем в ней есть ролей', () => {
    const errors = expectErrors(
      generateComposition(8, {
        composition: {
          roles: { detective: { enabled: false }, patrol: { enabled: false }, journalist: { enabled: false }, hobo: { enabled: false } },
          quotas: { redInfo: { min: 2 } },
        },
      }),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'QUOTA_UNSATISFIABLE', key: 'redInfo' });
    expect(errors[0]?.message).toBe(
      'Красные информационные: по квоте нужно минимум 2, а включённые роли и их лимиты копий дают максимум 1',
    );
  });

  it('в категории не включено ни одной роли', () => {
    const errors = expectErrors(
      generateComposition(8, {
        composition: { roles: only('mafia', 'civilian', 'doctor'), quotas: { neutral: { min: 1 } } },
      }),
    );
    expect(errors[0]).toMatchObject({ code: 'QUOTA_UNSATISFIABLE', key: 'neutral' });
    expect(errors[0]?.message).toContain('не включено ни одной роли');
  });

  it('минимумы в сумме требуют больше игроков, чем есть', () => {
    const errors = expectErrors(
      generateComposition(6, {
        composition: { quotas: { black: { exact: 2 }, neutral: { exact: 2 }, red: { min: 5 } } },
      }),
    );
    expect(errors[0]?.code).toBe('TOO_MANY_REQUIRED');
    expect(errors[0]?.message).toBe(
      'Квоты требуют минимум 9 игроков (чёрные 2 + нейтральные 2 + красные 5), а игроков 6',
    );
  });

  it('ролей не хватает на всех игроков', () => {
    const errors = expectErrors(
      generateComposition(8, { composition: { roles: only('mafia', 'commissioner', 'doctor', 'hunter') } }),
    );
    expect(errors[0]?.code).toBe('NOT_ENOUGH_ROLES');
    expect(errors[0]?.message).toContain('максимум 5 ролей');
    expect(errors[0]?.message).toContain('Включите Мирного жителя');
  });

  it('максимумы квот не дают заполнить все места', () => {
    const errors = expectErrors(
      generateComposition(10, { composition: { quotas: { red: { max: 4 }, neutral: { max: 1 }, black: { exact: 2 } } } }),
    );
    expect(errors[0]?.code).toBe('NOT_ENOUGH_ROLES');
  });

  it('минимум больше максимума', () => {
    const errors = expectErrors(generateComposition(8, { composition: { quotas: { redDefense: { min: 3, max: 1 } } } }));
    expect(errors[0]).toMatchObject({ code: 'QUOTA_INVALID', key: 'redDefense' });
  });

  it('минимумы красных категорий больше максимума красных', () => {
    const errors = expectErrors(
      generateComposition(10, {
        composition: { quotas: { red: { max: 3 }, redInfo: { min: 2 }, redDefense: { min: 2 } } },
      }),
    );
    expect(errors[0]).toMatchObject({ code: 'RED_QUOTA_CONFLICT', key: 'red' });
    expect(errors[0]?.message).toContain('в сумме дают 4');
  });

  it('сообщает сразу обо всех несходящихся категориях', () => {
    const errors = expectErrors(
      generateComposition(10, {
        composition: {
          roles: only('mafia', 'civilian', 'commissioner', 'doctor'),
          quotas: { redInfo: { min: 2 }, redDefense: { min: 2 } },
        },
      }),
    );
    expect(errors.map((e) => e.key)).toEqual(['redInfo', 'redDefense']);
  });
});

describe('generateComposition: баланс', () => {
  it('чёрных должно быть меньше остальных', () => {
    const errors = expectErrors(generateComposition(6, { composition: { quotas: { black: { exact: 3 } } } }));
    expect(errors[0]).toMatchObject({ code: 'BLACK_NOT_MINORITY', key: 'black' });
  });

  it('максимум чёрных автоматически ограничен балансом', () => {
    for (const seed of SEEDS) {
      const { roles } = expectOk(generateComposition(7, { composition: { quotas: { black: { min: 1, max: 6 } } } }, seed));
      expect(count(roles, ['black'])).toBeLessThanOrEqual(3);
    }
  });

  it('нужен хотя бы один чёрный', () => {
    const noRoles = expectErrors(generateComposition(6, { composition: { roles: only('civilian', 'doctor') } }));
    expect(noRoles[0]?.code).toBe('NO_BLACK');
    const zeroQuota = expectErrors(generateComposition(6, { composition: { quotas: { black: { exact: 0 } } } }));
    expect(zeroQuota[0]?.code).toBe('NO_BLACK');
  });

  it('нужно минимум четыре игрока', () => {
    expect(expectErrors(generateComposition(3))[0]?.code).toBe('TOO_FEW_PLAYERS');
  });

  it('validateComposition предупреждает о бесполезных ролях и отсутствии информационных', () => {
    const { errors, warnings } = validateComposition(
      ['mafia', 'lawyer', 'doctor', 'civilian', 'civilian', 'civilian', 'civilian'],
      DEFAULT_RULES,
    );
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.code).sort()).toEqual(['NO_INFO_ROLES', 'ROLE_USELESS']);
  });
});

describe('generateComposition: ручной состав', () => {
  it('принимает корректный список', () => {
    const preset: RoleId[] = ['civilian', 'mafia', 'doctor', 'commissioner', 'civilian'];
    const result = expectOk(generateComposition(5, { composition: { preset } }));
    expect(result.roles).toEqual(['commissioner', 'doctor', 'civilian', 'civilian', 'mafia']);
  });

  it('отклоняет список неверной длины и несбалансированный', () => {
    expect(expectErrors(generateComposition(6, { composition: { preset: ['mafia', 'civilian'] } }))[0]?.code).toBe(
      'PRESET_INVALID',
    );
    const noBlack = expectErrors(
      generateComposition(4, { composition: { preset: ['civilian', 'civilian', 'doctor', 'civilian'] } }),
    );
    expect(noBlack[0]?.code).toBe('NO_BLACK');
    const tooBlack = expectErrors(
      generateComposition(4, { composition: { preset: ['mafia', 'mafia', 'doctor', 'civilian'] } }),
    );
    expect(tooBlack[0]?.code).toBe('BLACK_NOT_MINORITY');
  });
});

describe('generateComposition: детерминированность', () => {
  it('один seed — один состав, разные seed — разные составы', () => {
    const a = expectOk(generateComposition(12, {}, 'same'));
    const b = expectOk(generateComposition(12, {}, 'same'));
    expect(a.roles).toEqual(b.roles);
    const variants = new Set(SEEDS.map((seed) => expectOk(generateComposition(12, {}, seed)).roles.join(',')));
    expect(variants.size).toBeGreaterThan(10);
  });
});

describe('createGame и состав', () => {
  const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `Игрок ${i + 1}` }));

  it('раздаёт сгенерированный состав игрокам', () => {
    const config: GameConfigInput = { composition: { quotas: { black: { exact: 2 }, neutral: { exact: 1 } } } };
    const { state } = createGame(config, players(9), 'deal');
    expect(state.players).toHaveLength(9);
    expect(state.players.filter((p) => p.team === 'black')).toHaveLength(2);
    expect(state.players.filter((p) => p.team === 'neutral')).toHaveLength(1);
    expect(state.players.map((p) => p.seat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('раздаёт ручной состав, перемешивая его', () => {
    const preset: RoleId[] = ['mafia', 'commissioner', 'doctor', 'civilian', 'civilian', 'civilian'];
    const deals = new Set<string>();
    for (const seed of SEEDS) {
      const { state } = createGame({ composition: { preset } }, players(6), seed);
      expect(state.players.map((p) => p.role).sort()).toEqual([...preset].sort());
      deals.add(state.players.map((p) => p.role).join(','));
    }
    expect(deals.size).toBeGreaterThan(5);
  });

  it('бросает понятную ошибку, если состав собрать нельзя', () => {
    const config: GameConfigInput = { composition: { quotas: { black: { exact: 4 } } } };
    expect(() => createGame(config, players(6), 'x')).toThrow(EngineError);
    expect(() => createGame(config, players(6), 'x')).toThrow(/Не удалось собрать состав: Чёрные/);
  });

  it('проверяет список игроков', () => {
    expect(() => createGame({}, [], 'x')).toThrow(EngineError);
    expect(() => createGame({}, [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }], 'x')).toThrow(/Повторяющийся id/);
    expect(() =>
      createGame({}, [{ id: 'a', name: 'A', role: 'mafia' }, { id: 'b', name: 'B' }], 'x'),
    ).toThrow(/либо у всех игроков, либо ни у кого/);
  });
});

describe('generateComposition: доля Мирных жителей', () => {
  const civilians = (roles: RoleId[]) => roles.filter((r) => r === 'civilian').length;
  const reds = (roles: RoleId[]) => count(roles, ['redInfo', 'redDefense', 'redActive', 'redPlain']);

  it('по умолчанию при 8+ игроках Мирным остаётся около 30% красных мест', () => {
    for (let n = 8; n <= 20; n++) {
      for (const seed of SEEDS.slice(0, 15)) {
        const { roles, warnings } = expectOk(generateComposition(n, {}, seed));
        expect(civilians(roles), `${n} игроков, ${seed}`).toBeGreaterThanOrEqual(Math.round(0.3 * reds(roles)));
        expect(warnings.some((w) => w.code === 'CIVILIAN_SHARE_UNMET')).toBe(false);
      }
    }
    expect(effectiveCiviliansShare(8, null)).toBe(0.3);
    expect(effectiveCiviliansShare(7, null)).toBe(0);
    expect(effectiveCiviliansShare(5, 0.5)).toBe(0.5);
  });

  it('Мирных ровно столько, сколько требует доля: остальное — особые роли', () => {
    // при всех включённых ролях особых хватает на любые места, так что Мирных — минимум по доле
    for (const seed of SEEDS) {
      const { roles } = expectOk(generateComposition(12, {}, seed));
      expect(civilians(roles)).toBe(Math.round(0.3 * reds(roles)));
    }
  });

  it('при меньшем числе игроков доля по умолчанию не действует', () => {
    const zero = SEEDS.filter((seed) => civilians(expectOk(generateComposition(7, {}, seed)).roles) === 0);
    expect(zero.length).toBe(SEEDS.length);
  });

  it('долю можно отключить и можно задать свою — тогда она действует при любом числе игроков', () => {
    const off = SEEDS.map((seed) => expectOk(generateComposition(12, { composition: { minCiviliansShare: 0 } }, seed)).roles);
    expect(off.every((roles) => civilians(roles) === 0)).toBe(true);

    for (const seed of SEEDS) {
      const half = expectOk(generateComposition(10, { composition: { minCiviliansShare: 0.5 } }, seed)).roles;
      expect(civilians(half)).toBeGreaterThanOrEqual(Math.round(0.5 * reds(half)));
      const small = expectOk(generateComposition(6, { composition: { minCiviliansShare: 0.5 } }, seed)).roles;
      expect(civilians(small)).toBeGreaterThanOrEqual(Math.round(0.5 * reds(small)));
    }
    const all = expectOk(generateComposition(10, { composition: { minCiviliansShare: 1 } }, 'x')).roles;
    expect(civilians(all)).toBe(reds(all));
  });

  it('доля складывается с квотами: минимумы категорий важнее', () => {
    const config: GameConfigInput = {
      composition: { quotas: { redInfo: { min: 2 }, redDefense: { min: 2 }, black: { exact: 2 }, neutral: { exact: 0 } } },
    };
    for (const seed of SEEDS) {
      const { roles } = expectOk(generateComposition(10, config, seed));
      expect(count(roles, ['redInfo'])).toBeGreaterThanOrEqual(2);
      expect(count(roles, ['redDefense'])).toBeGreaterThanOrEqual(2);
      expect(civilians(roles)).toBe(2); // round(0.3 * 8)
    }
  });

  it('если квоты не оставляют места Мирным, состав собирается с предупреждением', () => {
    const config: GameConfigInput = {
      composition: {
        quotas: { redInfo: { exact: 3 }, redDefense: { exact: 3 }, black: { exact: 2 }, neutral: { exact: 0 }, red: { exact: 6 } },
      },
    };
    const result = expectOk(generateComposition(8, config, 'x'));
    expect(civilians(result.roles)).toBe(0);
    const warning = result.warnings.find((w) => w.code === 'CIVILIAN_SHARE_UNMET');
    expect(warning?.message).toContain('получилось 0');
    expect(warning?.message).toContain('нужно 2');
  });

  it('если Мирный житель выключен, доля уступает: состав из особых ролей и предупреждение', () => {
    const config: GameConfigInput = { composition: { roles: { civilian: { enabled: false } } } };
    const result = expectOk(generateComposition(10, config, 'x'));
    expect(civilians(result.roles)).toBe(0);
    expect(result.warnings.some((w) => w.code === 'CIVILIAN_SHARE_UNMET')).toBe(true);
  });

  it('некорректная доля — понятная ошибка', () => {
    for (const bad of [-0.1, 1.5, Number.NaN]) {
      const errors = expectErrors(generateComposition(10, { composition: { minCiviliansShare: bad } }));
      expect(errors[0]).toMatchObject({ code: 'SHARE_INVALID' });
    }
  });
});

describe('generateComposition: роли с зависимостями', () => {
  it('Адвокат попадает в состав, только если в нём уже есть Комиссар', () => {
    let withLawyer = 0;
    for (let n = 6; n <= 16; n++) {
      for (const seed of SEEDS) {
        const { roles, warnings } = expectOk(generateComposition(n, {}, seed));
        if (roles.includes('lawyer')) {
          withLawyer++;
          expect(roles, `${n} игроков, ${seed}`).toContain('commissioner');
        }
        expect(warnings.some((w) => w.code === 'ROLE_USELESS')).toBe(false);
      }
    }
    // при этом Адвокат в составах встречается
    expect(withLawyer).toBeGreaterThan(10);
  });

  it('если Комиссара поставить некуда, Адвоката заменяет другая чёрная роль', () => {
    // красных информационных в составе нет вовсе — Комиссару нет места
    const config: GameConfigInput = { composition: { quotas: { redInfo: { exact: 0 } } } };
    for (const seed of SEEDS) {
      const { roles, warnings } = expectOk(generateComposition(12, config, seed));
      expect(roles).not.toContain('lawyer');
      expect(roles).not.toContain('commissioner');
      expect(warnings.some((w) => w.code === 'ROLE_USELESS')).toBe(false);
      expect(count(roles, ['black'])).toBe(defaultBlackCount(12));
    }
  });

  it('если иначе квоту не закрыть, роль берётся и без пары — с предупреждением', () => {
    const config: GameConfigInput = {
      composition: {
        roles: { ...only('lawyer', 'commissioner', 'doctor', 'civilian') },
        quotas: { black: { exact: 1 }, redInfo: { exact: 0 } },
      },
    };
    const result = expectOk(generateComposition(6, { composition: { roles: { ...only('lawyer', 'commissioner', 'doctor', 'civilian') }, quotas: { black: { exact: 1 }, redInfo: { exact: 0 } } } }, 'x'));
    expect(result.roles).toContain('lawyer');
    expect(result.roles).not.toContain('commissioner');
    expect(result.warnings.some((w) => w.code === 'ROLE_USELESS' && w.role === 'lawyer')).toBe(true);
  });
});

describe('generateComposition: обязательные роли, бюджет убийц и соло-режим', () => {
  it('обязательная роль (min: 1) гарантированно попадает в состав', () => {
    const config: GameConfigInput = {
      composition: {
        roles: {
          don: { min: 1 },
          commissioner: { min: 1 },
          doctor: { min: 1 },
        },
        maxKillers: 'auto',
      },
    };
    for (const seed of SEEDS) {
      const { roles } = expectOk(generateComposition(8, config, seed));
      expect(roles).toContain('don');
      expect(roles).toContain('commissioner');
      expect(roles).toContain('doctor');
    }
  });

  it('обязательная, но выключенная роль даёт понятную ошибку', () => {
    const errors = expectErrors(
      generateComposition(8, { composition: { roles: { doctor: { enabled: false, min: 1 } } } }),
    );
    expect(errors[0]?.code).toBe('QUOTA_INVALID');
    expect(errors[0]?.role).toBe('doctor');
  });

  it('Городской пресет на 7–9 игроков с maxKillers: auto не ставит Маньяка к мафии и без Охотника', () => {
    const urbanRoles = [
      'commissioner', 'detective', 'patrol', 'doctor', 'bodyguard', 'priest', 'hero', 'mayor', 'civilian',
      'mafia', 'don', 'lawyer', 'blackmailer', 'consigliere', 'maniac', 'jester', 'survivor',
    ] as RoleId[];
    const rolesCfg: Partial<Record<RoleId, RoleSetting>> = {};
    for (const id of ROLE_IDS) {
      if (!urbanRoles.includes(id)) rolesCfg[id] = { enabled: false };
      else if (id === 'don' || id === 'commissioner' || id === 'doctor') rolesCfg[id] = { min: 1 };
    }
    const config: GameConfigInput = {
      composition: { roles: rolesCfg, minCiviliansShare: 0.3, maxKillers: 'auto', allowSoloKillerWithoutMafia: false },
    };
    for (const n of [7, 8, 9]) {
      for (const seed of SEEDS) {
        const { roles } = expectOk(generateComposition(n, config, seed));
        expect(roles).toHaveLength(n);
        expect(roles).not.toContain('hunter');
        expect(roles).not.toContain('maniac');
        expect(roles.filter((r) => categoryOf(r, DEFAULT_RULES) === 'black').length).toBeGreaterThanOrEqual(1);
      }
    }
    // на 10+ игроках Маньяк уже допускается
    const tenManiac = SEEDS.some((seed) => expectOk(generateComposition(10, config, seed)).roles.includes('maniac'));
    expect(tenManiac).toBe(true);
  });

  it('allowSoloKillerWithoutMafia позволяет партию только с Маньяком без мафии', () => {
    const config: GameConfigInput = {
      composition: {
        roles: { ...only('maniac', 'commissioner', 'doctor', 'civilian'), maniac: { min: 1 } },
        maxKillers: 'auto',
        allowSoloKillerWithoutMafia: true,
      },
    };
    const { roles } = expectOk(generateComposition(6, config, 'solo-1'));
    expect(roles).toContain('maniac');
    expect(count(roles, ['black'])).toBe(0);
  });

  it('веса редкости снижают частоту сильных ролей (Консильери, Ведьма, Снайпер, Охотник)', () => {
    expect(roleSpawnWeight('consigliere')).toBeLessThan(roleSpawnWeight('lawyer'));
    expect(roleSpawnWeight('arsonist')).toBeGreaterThan(ROLE_SPAWN_WEIGHTS.witch!);
    expect(roleSpawnWeight('civilian')).toBe(1);

    let consCount = 0;
    let lawyerCount = 0;
    let witchCount = 0;
    let priestCount = 0;
    const cfg: GameConfigInput = {
      composition: { roles: {}, minCiviliansShare: 0, maxKillers: null },
    };
    for (let i = 0; i < 600; i++) {
      const { roles } = expectOk(generateComposition(9, cfg, `rarity-${i}`));
      if (roles.includes('consigliere')) consCount++;
      if (roles.includes('lawyer')) lawyerCount++;
      if (roles.includes('witch')) witchCount++;
      if (roles.includes('priest')) priestCount++;
    }
    expect(consCount).toBeLessThan(lawyerCount);
    expect(witchCount).toBeLessThan(priestCount);
  });

  it('soloOnlyMode учитывает обязательного не-убийственного нейтрала (Шут) и вместимость n мест', () => {
    // 1) Выключенные чёрные + Маньяк + обязательный Шут: нет ложного NO_BLACK
    const noBlackCfg: GameConfigInput = {
      composition: {
        allowSoloKillerWithoutMafia: true,
        maxKillers: 1,
        roles: {
          mafia: { enabled: false },
          don: { enabled: false },
          lawyer: { enabled: false },
          blackmailer: { enabled: false },
          consigliere: { enabled: false },
          poisoner: { enabled: false },
          maniac: { min: 1 },
          jester: { min: 1 },
        },
      },
    };
    const r1 = expectOk(generateComposition(6, noBlackCfg, 'solo-jester-1'));
    expect(r1.roles).toContain('maniac');
    expect(r1.roles).toContain('jester');

    // 2) Включённые чёрные + maxKillers: 1 + обязательные Маньяк и Шут: без мафии (не нарушает maxKillers)
    const maxOneCfg: GameConfigInput = {
      composition: {
        allowSoloKillerWithoutMafia: true,
        maxKillers: 1,
        roles: {
          maniac: { min: 1 },
          jester: { min: 1 },
        },
      },
    };
    for (let i = 0; i < 10; i++) {
      const r2 = expectOk(generateComposition(6, maxOneCfg, `solo-max1-${i}`));
      expect(r2.roles).toContain('maniac');
      expect(r2.roles).toContain('jester');
      expect(r2.roles.some((id) => ROLES[id].team === 'black')).toBe(false);
    }

    // 3) 7 игроков, ограниченная квота красных (max: 5), allowSoloKillerWithoutMafia: 30 сидов без NOT_ENOUGH_ROLES
    const sevenCfg: GameConfigInput = {
      composition: {
        allowSoloKillerWithoutMafia: true,
        maxKillers: 1,
        quotas: { red: { max: 5 } },
      },
    };
    for (let i = 0; i < 30; i++) {
      const r3 = expectOk(generateComposition(7, sevenCfg, `solo-7-${i}`));
      expect(r3.roles).toHaveLength(7);
    }

    // 4) Детерминизм soloOnlyMode: если мафия не помещается в квоты, соло-режим выбирается без случайного броска
    const tightRedCfg: GameConfigInput = {
      composition: {
        allowSoloKillerWithoutMafia: true,
        maxKillers: 1,
        quotas: { red: { min: 6 } },
      },
    };
    for (let i = 0; i < 20; i++) {
      const r4 = expectOk(generateComposition(7, tightRedCfg, `solo-tight-${i}`));
      expect(r4.roles).toHaveLength(7);
      expect(r4.roles.some((id) => ROLES[id].team === 'black')).toBe(false);
    }

    // 5) Явная квота black: { min: 0, max: 2 }: детерминированный soloOnlyMode при нехватке мест на мафию
    const explicitZeroTightCfg: GameConfigInput = {
      composition: {
        allowSoloKillerWithoutMafia: true,
        maxKillers: 1,
        quotas: { red: { min: 6 }, neutral: { min: 1 }, black: { min: 0, max: 2 } },
      },
    };
    for (let i = 0; i < 20; i++) {
      const r5 = expectOk(generateComposition(7, explicitZeroTightCfg, `solo-zero-tight-${i}`));
      expect(r5.roles).toHaveLength(7);
      expect(r5.roles.some((id) => ROLES[id].team === 'black')).toBe(false);
    }

    // При 6 красных и black: { min: 0, max: 2 } допустимы и 1 мафия, и соло-убийца без мафии
    const explicitZeroMixedCfg: GameConfigInput = {
      composition: {
        allowSoloKillerWithoutMafia: true,
        maxKillers: 1,
        quotas: { red: { min: 6 }, black: { min: 0, max: 2 } },
      },
    };
    let sawSolo = false;
    for (let i = 0; i < 30; i++) {
      const r6 = expectOk(generateComposition(7, explicitZeroMixedCfg, `solo-zero-mix-${i}`));
      expect(r6.roles).toHaveLength(7);
      if (!r6.roles.some((id) => ROLES[id].team === 'black')) sawSolo = true;
    }
    expect(sawSolo).toBe(true);
  });

  it('soloOnlyMode детерминированно собирается при нехватке мест сверху в мафиозном режиме (maxKillers: 1 и null)', () => {
    for (const maxKillers of [1, null] as const) {
      const cfg: GameConfigInput = {
        composition: {
          allowSoloKillerWithoutMafia: true,
          maxKillers,
          quotas: { red: { max: 4 } },
        },
      };
      for (let i = 0; i < 30; i++) {
        const res = expectOk(generateComposition(8, cfg, `solo-upper-${maxKillers}-${i}`));
        expect(res.roles).toHaveLength(8);
        expect(res.roles.some((id) => ROLES[id].team === 'black')).toBe(false);
      }
    }
  });

  it('leavesRoomForCivilians учитывает потолок redHi и bounds.redPlain.hi (нет ложного CIVILIAN_SHARE_UNMET)', () => {
    const customCfg: GameConfigInput = {
      composition: {
        quotas: { red: { max: 4 }, neutral: { max: 4 }, black: { exact: 2 } },
        minCiviliansShare: 0.5,
      },
    };
    for (let i = 0; i < 20; i++) {
      const res = expectOk(generateComposition(10, customCfg, `civ-cap-custom-${i}`));
      expect(res.counts.redPlain).toBeGreaterThanOrEqual(2);
      expect(res.warnings.some((w) => w.code === 'CIVILIAN_SHARE_UNMET')).toBe(false);
    }

    const defaultCfg: GameConfigInput = {
      composition: {
        quotas: { red: { max: 6 }, neutral: { max: 3 } },
      },
    };
    for (let i = 0; i < 20; i++) {
      const res = expectOk(generateComposition(12, defaultCfg, `civ-cap-default-${i}`));
      expect(res.counts.redPlain).toBeGreaterThanOrEqual(2);
      expect(res.warnings.some((w) => w.code === 'CIVILIAN_SHARE_UNMET')).toBe(false);
    }
  });

  it('у всех 30 событий города уникальные постоянные номера выпусков 1..30', () => {
    expect(CITY_EVENT_LIST).toHaveLength(30);
    const issues = CITY_EVENT_LIST.map((ev) => ev.issue);
    expect(new Set(issues).size).toBe(30);
    expect(Math.min(...issues)).toBe(1);
    expect(Math.max(...issues)).toBe(30);
    expect(cityEventIssue(CITY_EVENT_IDS[0])).toBe(1);
    expect(cityEventIssue(CITY_EVENT_IDS[29])).toBe(30);
  });
});
