/**
 * Инфраструктура сцен: частицы как функция времени, часы сцен, сцена «Колода», «Блокнот».
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { gsap } from 'gsap';
import { describe, expect, it, vi } from 'vitest';
import { NightPanel } from '../screens/game/NightPanel';
import { GameScreen } from '../screens/game/GameScreen';
import { getPrefs } from '../settings/prefs';
import { newGame, renderWith, room, snapshot, storeWith } from '../test/fixtures';
import { applyVideoDuration } from '../components/tableThemes';
import { sceneClock } from './clock';
import { SceneStage } from './SceneStage';
import DeckScene from './deck/DeckScene';
import { Suspense } from 'react';
import { LocalErrorBoundary } from '../components/ui';
import { createRetryableLazy } from './registry';
import { type Burst, drawBursts } from './fx/particles';

/** Холст-подделка: считает нарисованные частицы и запоминает их положения. */
function fakeCtx() {
  const points: [number, number][] = [];
  let tx = 0;
  let ty = 0;
  const ctx = {
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: () => {
      tx = 0;
      ty = 0;
    },
    translate: (x: number, y: number) => {
      tx = x;
      ty = y;
      points.push([Math.round(tx), Math.round(ty)]);
    },
    rotate: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    createRadialGradient: () => ({ addColorStop: vi.fn() }),
    globalAlpha: 1,
    fillStyle: '#fff',
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, points };
}

const BURST: Burst = { at: 1, x: 0.5, y: 0.5, count: 20, colors: ['#f00'], shape: 'spark', speed: 1, gravity: 0.5, life: 1, size: 0.01, seed: 4 };

describe('Частицы', () => {
  it('до начала вспышки ничего не рисуется, после — частицы на месте', () => {
    const before = fakeCtx();
    expect(drawBursts(before.ctx, 400, 800, [BURST], 0.5)).toBe(false);
    expect(before.points).toHaveLength(0);
    const during = fakeCtx();
    expect(drawBursts(during.ctx, 400, 800, [BURST], 1.4)).toBe(true);
    expect(during.points.length).toBeGreaterThan(5);
  });

  it('положение частиц — функция времени: одинаковое время даёт одинаковый кадр', () => {
    const a = fakeCtx();
    const b = fakeCtx();
    drawBursts(a.ctx, 400, 800, [BURST], 1.3);
    drawBursts(b.ctx, 400, 800, [BURST], 1.3);
    expect(a.points).toEqual(b.points);
  });

  it('зацикленная пыль жива всегда', () => {
    const dust: Burst = { ...BURST, at: 0, loop: true, life: 3 };
    for (const time of [0.1, 5, 37.2]) expect(drawBursts(fakeCtx().ctx, 400, 800, [dust], time)).toBe(true);
  });
});

describe('Часы сцен', () => {
  it('скорость, пауза, покадровый шаг, перемотка и пропуск', () => {
    const tl = gsap.timeline({ paused: true });
    const target = { x: 0 };
    tl.to(target, { x: 100, duration: 2, ease: 'none' });
    const skip = vi.fn();
    const off = sceneClock.register({ timeline: tl, skip });
    sceneClock.setSpeed(0.25);
    expect(tl.timeScale()).toBe(0.25);
    sceneClock.seek(0.5);
    expect(target.x).toBeCloseTo(50);
    expect(sceneClock.paused).toBe(true);
    sceneClock.step(1 / 60);
    expect(tl.time()).toBeCloseTo(1 + 1 / 60);
    sceneClock.seekTime(2);
    expect(target.x).toBeCloseTo(100);
    sceneClock.skip();
    expect(skip).toHaveBeenCalled();
    off();
    expect(sceneClock.current).toBeNull();
    sceneClock.reset();
  });
});

describe('Сцена «Колода»', () => {
  const props = (role: 'mafia' | 'civilian') => {
    const state = newGame(role === 'mafia' ? ['mafia', 'don', 'commissioner', 'civilian', 'doctor'] : ['civilian', 'don', 'commissioner', 'mafia', 'doctor']);
    const view = snapshot(state, 'm1', 'night').view;
    return {
      presentation: { id: 1, kind: 'roleReveal' as const },
      view,
      name: (id: string) => ({ m1: 'Аня', m2: 'Борис', m3: 'Вера', m4: 'Гоша', m5: 'Даша' })[id] ?? id,
      display: 'stealth' as const,
      prefs: getPrefs(),
      quality: 'full' as const,
      live: false,
    };
  };

  it('первый тап берёт карту и сразу скрывает подсказку; повторные тапы НЕ пропускают анимацию', async () => {
    const onComplete = vi.fn();
    render(<DeckScene {...props('mafia')} onComplete={onComplete} />);
    const deck = screen.getByTestId('role-reveal');
    const prompt = screen.getByTestId('deck-prompt');
    const tl = sceneClock.current!.timeline;

    expect(prompt).toHaveAttribute('data-hidden', 'false');
    const tweenSpy = vi.spyOn(gsap, 'to');
    fireEvent.pointerDown(deck);
    expect(prompt).toHaveAttribute('data-hidden', 'true');
    expect(tweenSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ autoAlpha: 0, duration: 0.2, ease: 'power2.out', overwrite: true }),
    );
    tweenSpy.mockRestore();
    expect(tl.paused()).toBe(false);

    // повторные тапы по экрану не перематывают таймлайн к концу
    fireEvent.pointerDown(deck);
    fireEvent.pointerDown(deck);
    expect(tl.progress()).toBeLessThan(1);

    // программный пропуск (например, из PresenterHost или витрины) продолжает работать
    act(() => sceneClock.skip());
    expect(tl.progress()).toBe(1);
    expect(screen.getByTestId('revealed-role')).toHaveAttribute('aria-label', 'Мафия');
    expect(screen.getAllByTestId('teammate')).toHaveLength(1);
    expect(screen.getByText('Борис')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('role-ok'));
    await waitFor(() => expect(onComplete).toHaveBeenCalled(), { timeout: 4000 });
  });

  it('SceneStage не пропускает сцену при тапе по экрану', () => {
    const spy = vi.spyOn(sceneClock, 'skip');
    render(
      <SceneStage hostSkip={null}>
        <div data-testid="stage-child">Сцена</div>
      </SceneStage>,
    );
    fireEvent.pointerDown(screen.getByTestId('stage-child'));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('у мирного напарников нет', () => {
    render(<DeckScene {...props('civilian')} onComplete={() => {}} />);
    expect(screen.queryAllByTestId('teammate')).toHaveLength(0);
    expect(screen.getByTestId('revealed-role')).toHaveAttribute('aria-label', 'Мирный житель');
  });

  it('applyVideoDuration подгоняет скорость под выбранную длительность (2 / 3 / 4 с)', () => {
    const fakeVideo = { duration: 3, playbackRate: 1 } as unknown as HTMLVideoElement;
    const playedSec = applyVideoDuration(fakeVideo, 2);
    expect(fakeVideo.playbackRate).toBeCloseTo(1.5, 2);
    expect(playedSec).toBeCloseTo(2, 2);
  });
});

describe('Шапка игры без кнопки «Блокнот» и чата мафии', () => {
  const state = newGame(['mafia', 'don', 'commissioner', 'civilian', 'doctor']);

  it('кнопки «Блокнот» и «Чат мафии» отсутствуют и у мафии, и у мирного', () => {
    for (const id of ['m1', 'm4']) {
      const store = storeWith({ memberId: id, room: room(5, 'm1', { stage: 'game' }), game: snapshot(state, id, 'night') });
      const { unmount } = renderWith(store, <GameScreen />);
      expect(screen.queryByRole('button', { name: 'Блокнот' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Чат мафии' })).toBeNull();
      unmount();
    }
  });

  it('у мафии — согласование голосов на основной панели ночи', async () => {
    const { submitNightAction } = await import('@mafia/engine');
    const voted = submitNightAction(state, 'm2', { kind: 'mafiaVote', target: 'm4', confirm: false }).state;
    const store = storeWith({ memberId: 'm1', room: room(5, 'm1', { stage: 'game' }), game: snapshot(voted, 'm1', 'night') });
    renderWith(store, <NightPanel />);
    expect(screen.getByTestId('mafia-consensus-status')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Гоша' })).toHaveAttribute('data-tone', 'yellow');
  });
});

describe('createRetryableLazy + LocalErrorBoundary (React 19)', () => {
  it('при ошибке import() вызывает loader ровно 1 раз, показывает fallback и позволяет повторить после reset', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    let shouldFail = true;
    const entry = createRetryableLazy<{ label: string }>(async () => {
      attempts += 1;
      if (shouldFail) throw new Error('chunk load failed');
      return { default: ({ label }: { label: string }) => <div data-testid="loaded-scene">{label}</div> };
    });

    const { rerender } = render(
      <LocalErrorBoundary resetKey={1} onError={entry.reset} title="Не удалось загрузить сцену">
        <Suspense fallback={<div data-testid="suspense-fallback" />}>
          <entry.Component label="OK" />
        </Suspense>
      </LocalErrorBoundary>,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить сцену');
    });
    expect(attempts).toBe(1);

    shouldFail = false;
    rerender(
      <LocalErrorBoundary resetKey={2} onError={entry.reset} title="Не удалось загрузить сцену">
        <Suspense fallback={<div data-testid="suspense-fallback" />}>
          <entry.Component label="OK" />
        </Suspense>
      </LocalErrorBoundary>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('loaded-scene')).toHaveTextContent('OK');
    });
    expect(attempts).toBe(2);
    errSpy.mockRestore();
  });
});
