import { type ComponentProps, type ComponentType, createElement, lazy } from 'react';

/**
 * Обёртка над React.lazy с внешним сбросом: отклонённый import() не обнуляется внутри .catch(),
 * чтобы React 19 не уходил в бесконечный цикл повторов и корректно пробросил ошибку в ErrorBoundary.
 * Сброс выполняется из ErrorBoundary.onError, чтобы следующая попытка повторила import().
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createRetryableLazy<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): { Component: ComponentType<ComponentProps<T>>; reset: () => void };
export function createRetryableLazy<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
): { Component: ComponentType<P>; reset: () => void };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createRetryableLazy(loader: () => Promise<{ default: ComponentType<any> }>) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let inner: ReturnType<typeof lazy<ComponentType<any>>> | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const Component: ComponentType<any> = function RetryableLazy(props: any) {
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
