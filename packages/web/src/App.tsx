import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { Component, type ErrorInfo, type ReactNode, Suspense, lazy, useEffect } from 'react';
import { Button, Spinner } from './components/ui';
import { type Route, useRoute } from './router';
import { Home } from './screens/Home';
import { usePrefs } from './settings/prefs';

const CreateRoom = lazy(() => import('./screens/CreateRoom').then((m) => ({ default: m.CreateRoom })));
const JoinRoom = lazy(() => import('./screens/JoinRoom').then((m) => ({ default: m.JoinRoom })));
const GuidePage = lazy(() => import('./screens/GuidePage').then((m) => ({ default: m.GuidePage })));
const RolesPage = lazy(() => import('./screens/RolesPage').then((m) => ({ default: m.RolesPage })));
const RoomScreen = lazy(() => import('./screens/RoomScreen').then((m) => ({ default: m.RoomScreen })));

/** Витрина сцен — только в разработке; в сборку не попадает. */
const ScenesLab = import.meta.env.DEV ? lazy(() => import('./dev/ScenesLab')) : null;

const CANONICAL_ORIGIN = 'https://mafia-noir.danilin.workers.dev';

function metaForRoute(route: Route): { title: string; canonicalPath: string | null } {
  switch (route.name) {
    case 'home':
      return { title: 'Mafia-noir — Мафия для компании друзей', canonicalPath: '/' };
    case 'create':
      return { title: 'Новая комната — Mafia-noir', canonicalPath: '/create' };
    case 'join':
      return { title: 'Вход в комнату — Mafia-noir', canonicalPath: '/join' };
    case 'roles':
      return { title: 'Справочник ролей — Mafia-noir', canonicalPath: '/roles' };
    case 'guide':
      return { title: 'Как играть — Mafia-noir', canonicalPath: '/guide' };
    case 'room':
      return { title: `Комната ${route.code} — Mafia-noir`, canonicalPath: null };
    case 'devScenes':
      return { title: 'Сцены — Mafia-noir', canonicalPath: null };
  }
}

class ErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  { hasError: boolean; prevResetKey?: string }
> {
  override state = { hasError: false, prevResetKey: this.props.resetKey };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  static getDerivedStateFromProps(
    props: { resetKey?: string },
    state: { hasError: boolean; prevResetKey?: string },
  ): { hasError: boolean; prevResetKey?: string } | null {
    if (props.resetKey !== state.prevResetKey) {
      return { hasError: false, prevResetKey: props.resetKey };
    }
    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Ошибка отображения экрана:', error, info);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center px-6 text-center">
          <div className="max-w-sm space-y-4 rounded-2xl border border-gold-400/25 bg-[#120f15]/95 p-6 shadow-2xl">
            <h1 className="gold-text font-display text-2xl font-bold">Не удалось загрузить экран</h1>
            <p className="text-sm text-muted">Возможно, вышло обновление игры или пропала сеть.</p>
            <Button tone="gold" block onClick={() => window.location.reload()}>
              Обновить страницу
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function RouteFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <Spinner className="h-8 w-8" />
    </div>
  );
}

function screenFor(route: Route): { key: string; node: ReactNode } {
  switch (route.name) {
    case 'home':
      return { key: 'home', node: <Home /> };
    case 'create':
      return { key: 'create', node: <CreateRoom /> };
    case 'join':
      return { key: 'join', node: <JoinRoom initialCode={route.code} /> };
    case 'roles':
      return { key: 'roles', node: <RolesPage /> };
    case 'guide':
      return { key: 'guide', node: <GuidePage /> };
    case 'room':
      return { key: `room-${route.code}`, node: <RoomScreen code={route.code} /> };
    case 'devScenes':
      return { key: 'dev-scenes', node: ScenesLab ? <ScenesLab /> : null };
  }
}

export function App() {
  const route = useRoute();
  const prefs = usePrefs();
  const screen = screenFor(route);

  useEffect(() => {
    const { title, canonicalPath } = metaForRoute(route);
    document.title = title;
    const selector = 'link[rel="canonical"]';
    const existing = document.head.querySelector<HTMLLinkElement>(selector);
    if (canonicalPath) {
      const href = `${CANONICAL_ORIGIN}${canonicalPath}`;
      if (existing) {
        existing.href = href;
      } else {
        const link = document.createElement('link');
        link.rel = 'canonical';
        link.href = href;
        document.head.appendChild(link);
      }
    } else if (existing) {
      existing.remove();
    }
  }, [route]);

  return (
    <MotionConfig reducedMotion={prefs.reduceMotion ? 'always' : 'user'}>
      <div className="scene-bg grain min-h-dvh">
        <ErrorBoundary resetKey={screen.key}>
          <Suspense fallback={<RouteFallback />}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={screen.key}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="min-h-dvh"
              >
                {screen.node}
              </motion.div>
            </AnimatePresence>
          </Suspense>
        </ErrorBoundary>
      </div>
    </MotionConfig>
  );
}

/** Колонка экрана: на телефоне — во всю ширину, на ПК — центрированная колонка (или широкий макет с `wide`). */
export function Screen({
  children,
  className = '',
  wide = false,
}: {
  children: ReactNode;
  className?: string;
  wide?: boolean;
}) {
  return (
    <div
      className={`mx-auto flex min-h-dvh w-full flex-col px-4 ${
        wide ? 'max-w-md lg:max-w-5xl lg:px-8' : 'max-w-md'
      } ${className}`}
    >
      {children}
    </div>
  );
}
