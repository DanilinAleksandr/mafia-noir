import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  assignRolesWeighted,
  createGame,
  createRng,
  roleAffinityWeight,
  seedToState,
  type PlayerInit,
  type RoleId,
} from '../src/index';

const PLAYERS: PlayerInit[] = Array.from({ length: 8 }, (_, i) => ({
  id: `p${i + 1}`,
  name: `Игрок ${i + 1}`,
}));

const CLASSIC_8: RoleId[] = [
  'don',
  'mafia',
  'commissioner',
  'doctor',
  'civilian',
  'civilian',
  'civilian',
  'civilian',
];

describe('roleAffinityWeight: веса анти-повторов', () => {
  it('без истории вес всех ролей равен 1', () => {
    expect(roleAffinityWeight('civilian', [], DEFAULT_RULES)).toBe(1);
    expect(roleAffinityWeight('commissioner', [], DEFAULT_RULES)).toBe(1);
    expect(roleAffinityWeight('mafia', [], DEFAULT_RULES)).toBe(1);
  });

  it('мирный подряд уменьшается вдвое, а играющие роли усиливаются ×2, ×4, ×8', () => {
    expect(roleAffinityWeight('civilian', ['civilian'], DEFAULT_RULES)).toBeCloseTo(0.5);
    expect(roleAffinityWeight('civilian', ['civilian', 'civilian'], DEFAULT_RULES)).toBeCloseTo(0.25);
    expect(roleAffinityWeight('civilian', ['civilian', 'civilian', 'civilian'], DEFAULT_RULES)).toBeCloseTo(0.125);

    expect(roleAffinityWeight('doctor', ['civilian'], DEFAULT_RULES)).toBeCloseTo(2);
    expect(roleAffinityWeight('doctor', ['civilian', 'civilian'], DEFAULT_RULES)).toBeCloseTo(4);
    expect(roleAffinityWeight('doctor', ['civilian', 'civilian', 'civilian'], DEFAULT_RULES)).toBeCloseTo(8);
  });

  it('комиссар подряд снижается мягче (×0.65), чёрная команда подряд тоже снижается (×0.6)', () => {
    expect(roleAffinityWeight('commissioner', ['commissioner'], DEFAULT_RULES)).toBeCloseTo(0.65);
    expect(roleAffinityWeight('commissioner', ['commissioner', 'commissioner'], DEFAULT_RULES)).toBeCloseTo(0.65 ** 2);
    // чёрная серия из 2 (×0.6²) + недавняя та же роль 'mafia' вне хвоста серии (×0.85)
    expect(roleAffinityWeight('mafia', ['mafia', 'don'], DEFAULT_RULES)).toBeCloseTo(0.6 ** 2 * 0.85);
  });

  it('вес никогда не падает до нуля', () => {
    const longMafia: RoleId[] = Array.from({ length: 15 }, () => 'mafia');
    expect(roleAffinityWeight('mafia', longMafia, DEFAULT_RULES)).toBeGreaterThanOrEqual(0.02);
  });
});

describe('assignRolesWeighted: распределение ролей с учётом истории', () => {
  it('детерминировано по seed и истории', () => {
    const history: Record<string, RoleId[]> = { p1: ['civilian', 'civilian'], p2: ['commissioner'] };
    const a = createGame({ composition: { preset: CLASSIC_8 } }, PLAYERS, 'det-seed', { roleHistory: history });
    const b = createGame({ composition: { preset: CLASSIC_8 } }, PLAYERS, 'det-seed', { roleHistory: history });
    expect(a.state.players.map((p) => p.role)).toEqual(b.state.players.map((p) => p.role));
  });

  it('статистика за 500 партий: анти-серии работают мягко, без полного запрета', () => {
    const history: Record<string, RoleId[]> = {
      p1: ['civilian', 'civilian'],
      p2: ['commissioner', 'commissioner'],
      p3: ['mafia', 'mafia'],
    };
    const runs = 500;
    let p1Active = 0;
    let p2Commissioner = 0;
    let p3Black = 0;
    let baselineCommissioner = 0;
    let baselineBlack = 0;

    for (let i = 0; i < runs; i++) {
      const roles = assignRolesWeighted(PLAYERS, CLASSIC_8, DEFAULT_RULES, createRng(seedToState(`stat-${i}`)), history);
      if (roles[0] !== 'civilian') p1Active++;
      if (roles[1] === 'commissioner') p2Commissioner++;
      if (roles[2] === 'mafia' || roles[2] === 'don') p3Black++;
      if (roles[4] === 'commissioner') baselineCommissioner++;
      if (roles[4] === 'mafia' || roles[4] === 'don') baselineBlack++;
    }

    // p1 после 2 мирных подряд почти всегда получает играющую роль (> 75% против базовых 50%)
    expect(p1Active / runs).toBeGreaterThan(0.75);
    // p2 после 2 комиссаров подряд получает комиссара реже базового, но всё ещё > 0 раз
    expect(p2Commissioner).toBeGreaterThan(0);
    expect(p2Commissioner).toBeLessThan(baselineCommissioner);
    // p3 после 2 мафий подряд попадает в чёрную команду реже базового, но всё ещё > 0 раз
    expect(p3Black).toBeGreaterThan(0);
    expect(p3Black).toBeLessThan(baselineBlack);
  });
});
