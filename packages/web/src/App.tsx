import { AnimatePresence, motion } from 'framer-motion';
import { type ReactNode, Suspense, lazy } from 'react';
import { type Route, useRoute } from './router';
import { CreateRoom } from './screens/CreateRoom';
import { GuidePage } from './screens/GuidePage';
import { Home } from './screens/Home';
import { JoinRoom } from './screens/JoinRoom';
import { RolesPage } from './screens/RolesPage';
import { RoomScreen } from './screens/RoomScreen';

/** Витрина сцен — только в разработке; в сборку не попадает. */
const ScenesLab = import.meta.env.DEV ? lazy(() => import('./dev/ScenesLab')) : null;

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
      return {
        key: 'dev-scenes',
        node: ScenesLab ? (
          <Suspense fallback={null}>
            <ScenesLab />
          </Suspense>
        ) : null,
      };
  }
}

export function App() {
  const route = useRoute();
  const screen = screenFor(route);
  return (
    <div className="scene-bg grain min-h-dvh">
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
    </div>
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
