/**
 * Реестр сцен: какой компонент показывает какое представление. Все сцены грузятся лениво —
 * GSAP и сами сцены не попадают в начальный бандл.
 *
 * Сцены этапа 4 появляются по подэтапам; пока сцены нет, работает простой экран этапа 3
 * (presenter/renderers.tsx) через переходник с тем же контрактом.
 */
import { type ComponentType, createElement, lazy } from 'react';
import type { Presentation, PresentationKind } from '../presenter/presenter';
import type { SceneProps } from './types';

type AnyScene = ComponentType<SceneProps<Presentation>>;

type LazyEntry = { Component: AnyScene; reset: () => void };

/**
 * Обёртка над React.lazy с внешним сбросом: отклонённый import() не обнуляется внутри .catch(),
 * чтобы React 19 не уходил в бесконечный цикл повторов и корректно пробросил ошибку в LocalErrorBoundary.
 * Сброс выполняется из LocalErrorBoundary.onError, чтобы следующая сцена попробовала загрузиться снова.
 */
export function createRetryableLazy<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
): { Component: ComponentType<P>; reset: () => void } {
  let inner: ReturnType<typeof lazy<ComponentType<P>>> | null = null;
  const Component: ComponentType<P> = function RetryableScene(props: P) {
    if (!inner) {
      inner = lazy(loader);
    }
    return createElement(inner, props);
  };
  return {
    Component,
    reset: () => {
      inner = null;
    },
  };
}

/** Простой экран этапа 3 под контрактом сцены. */
function legacy(kind: PresentationKind): LazyEntry {
  return createRetryableLazy(async () => {
    const { renderers } = await import('../presenter/renderers');
    const Renderer = renderers[kind] as ComponentType<{
      presentation: Presentation;
      view: SceneProps['view'];
      name: SceneProps['name'];
      live: boolean;
      onDone: () => void;
    }>;
    const Adapter: AnyScene = (props) =>
      createElement(Renderer, {
        presentation: props.presentation,
        view: props.view,
        name: props.name,
        live: props.live,
        onDone: props.onComplete,
      });
    return { default: Adapter };
  });
}

const ENTRIES: Record<PresentationKind, LazyEntry> = {
  roleReveal: createRetryableLazy(() => import('./deck/DeckScene') as unknown as Promise<{ default: AnyScene }>),
  nightReport: createRetryableLazy(() => import('./morning/TableMorningScene') as unknown as Promise<{ default: AnyScene }>),
  verdict: legacy('verdict'),
  finale: legacy('finale'),
};

export const SCENES: Record<PresentationKind, AnyScene> = {
  roleReveal: ENTRIES.roleReveal.Component,
  nightReport: ENTRIES.nightReport.Component,
  verdict: ENTRIES.verdict.Component,
  finale: ENTRIES.finale.Component,
};

/** Сбросить кэш загрузчика сцены после ошибки, чтобы следующая попытка повторила import(). */
export function resetSceneLoader(kind: PresentationKind): void {
  ENTRIES[kind].reset();
}

/** Названия сцен для страницы разработки. */
export const SCENE_TITLES: Record<PresentationKind, string> = {
  roleReveal: 'Колода — выдача роли',
  nightReport: 'Утро — итоги ночи',
  verdict: 'Вечер — приговор',
  finale: 'Финал',
};
