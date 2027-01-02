/**
 * Экран комнаты: вход (по токену или имени и паролю), состояние соединения, лобби или партия.
 */
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Screen } from '../App';
import { TopBar } from '../components/TopBar';
import { Button, Spinner, ToastView } from '../components/ui';
import { t } from '../i18n';
import { ApiError, roomInfo } from '../net/api';
import { clearInvitePasswordHash, peekInvitePasswordFromHash } from '../net/config';
import { takePendingJoin } from '../net/pending';
import {
  forgetSession,
  invitePasswordFor,
  rememberInvitePassword,
  sessionFor,
} from '../net/session';
import { navigate } from '../router';
import { RoomStoreProvider, useRoomState, useStore } from '../store/context';
import { RoomStore } from '../store/roomStore';
import { GameScreen } from './game/GameScreen';
import { JoinForm } from './JoinRoom';
import { Lobby } from './Lobby';

/** Ошибки входа по имени и паролю: показываются в форме входа. */
const JOIN_ERRORS = new Set([
  'WRONG_PASSWORD',
  'NAME_TAKEN',
  'BAD_NAME',
  'BAD_PASSWORD',
  'ROOM_FULL',
  'ROOM_STARTED',
  'TOO_MANY_ATTEMPTS',
  'ROOM_BUSY',
  'BAD_TOKEN',
]);

export function RoomScreen({ code }: { code: string }) {
  const store = useMemo(() => new RoomStore(code), [code]);
  const pendingRef = useRef<{ forCode: string; join: NonNullable<ReturnType<typeof takePendingJoin>> } | null>(null);
  if (pendingRef.current && pendingRef.current.forCode !== code) pendingRef.current = null;
  if (!pendingRef.current) {
    const taken = takePendingJoin(code);
    if (taken) pendingRef.current = { forCode: code, join: taken };
  }
  const [mode, setMode] = useState<'form' | 'room'>(() => (pendingRef.current || sessionFor(code) ? 'room' : 'form'));
  const [formError, setFormError] = useState<string | null>(null);
  const [formErrorCode, setFormErrorCode] = useState<string | null>(null);
  const [lastName, setLastName] = useState(() => pendingRef.current?.join.name ?? '');
  const [lastPassword, setLastPassword] = useState<string | null>(() => pendingRef.current?.join.password ?? null);
  const [passwordEdited, setPasswordEdited] = useState(false);
  const [invitePassword] = useState<string | null>(() => {
    const fromHash = peekInvitePasswordFromHash();
    if (fromHash) {
      rememberInvitePassword(code, fromHash);
      return fromHash;
    }
    return invitePasswordFor(code);
  });

  useEffect(() => {
    const fromHash = peekInvitePasswordFromHash();
    if (fromHash) rememberInvitePassword(code, fromHash);
    clearInvitePasswordHash();
    if (pendingRef.current?.forCode === code) {
      const join = pendingRef.current.join;
      setLastName(join.name);
      setLastPassword(join.password);
      store.connect({ name: join.name, password: join.password });
      setMode('room');
    } else {
      const session = sessionFor(code);
      if (session) {
        store.connect({ token: session.token });
        setMode('room');
      }
    }
    return () => store.disconnect();
  }, [code, store]);

  return (
    <RoomStoreProvider store={store}>
      {mode === 'form' ? (
        <Screen className="safe-bottom">
          <TopBar title={t.entry.joinTitle} onBack={() => navigate('/')} />
          <div className="mt-4 flex flex-1 flex-col">
            <JoinForm
              fixedCode={code}
              initialName={lastName}
              initialPassword={lastPassword ?? invitePassword}
              passwordFromQr={Boolean(
                invitePassword && !passwordEdited && (lastPassword === null || lastPassword === invitePassword),
              )}
              initialError={formError}
              revealPasswordOnError={
                passwordEdited || formErrorCode === 'WRONG_PASSWORD' || formErrorCode === 'BAD_PASSWORD'
              }
              onJoin={(join) => {
                setLastName(join.name);
                setLastPassword(join.password);
                if (invitePassword && join.password !== invitePassword) setPasswordEdited(true);
                setFormError(null);
                setFormErrorCode(null);
                store.connect({ name: join.name, password: join.password });
                setMode('room');
              }}
            />
          </div>
        </Screen>
      ) : (
        <RoomBody
          onJoinError={(message, errorCode) => {
            pendingRef.current = null;
            store.disconnect();
            setFormError(message);
            setFormErrorCode(errorCode);
            setMode('form');
          }}
        />
      )}
    </RoomStoreProvider>
  );
}

function RoomBody({ onJoinError }: { onJoinError: (message: string, code: string) => void }) {
  const store = useStore();
  const state = useRoomState();
  const { status, close, room } = state;

  // ошибка входа — обратно в форму
  useEffect(() => {
    if (status === 'closed' && close && JOIN_ERRORS.has(close.code)) {
      if (close.code === 'BAD_TOKEN') forgetSession(state.code, { keepInvitePassword: true });
      onJoinError(close.message, close.code);
    }
  }, [status, close, onJoinError, state.code]);

  // сокет не открывается — периодически проверяем, не закрылась ли комната
  useEffect(() => {
    if (status !== 'reconnecting' && !(status === 'connecting' && !room)) return;
    let cancelled = false;
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = (delayMs: number) => {
      if (cancelled || status !== 'reconnecting') return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void check();
      }, delayMs);
    };

    const check = async () => {
      if (cancelled || checking) return;
      checking = true;
      try {
        await roomInfo(state.code);
      } catch (e) {
        if (!cancelled && e instanceof ApiError && e.code === 'ROOM_NOT_FOUND') {
          store.markGone();
          return;
        }
      } finally {
        checking = false;
      }
      scheduleNext(8_000);
    };

    const onTrigger = () => {
      if (cancelled || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
      if (timer) clearTimeout(timer);
      timer = null;
      void check();
    };

    timer = setTimeout(() => {
      timer = null;
      void check();
    }, 4_000);
    window.addEventListener('online', onTrigger);
    document.addEventListener('visibilitychange', onTrigger);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('online', onTrigger);
      document.removeEventListener('visibilitychange', onTrigger);
    };
  }, [status, room, state.code, store]);

  if (status === 'closed' && close && !JOIN_ERRORS.has(close.code)) return <Closed />;
  if (!room) {
    return (
      <Screen className="items-center justify-center gap-4">
        <Spinner className="h-8 w-8" />
        <p className="text-muted">{status === 'reconnecting' ? t.connection.reconnecting : t.connection.connecting}</p>
      </Screen>
    );
  }

  return (
    <>
      <AnimatePresence>
        {status === 'reconnecting' ? (
          <motion.div
            role="status"
            initial={{ y: -40 }}
            animate={{ y: 0 }}
            exit={{ y: -40 }}
            className="safe-top fixed inset-x-0 top-0 z-[70] flex items-center justify-center gap-2 bg-wine-700/95 px-3 pb-2 text-sm"
          >
            <Spinner className="h-4 w-4" /> {t.connection.reconnecting}
          </motion.div>
        ) : null}
      </AnimatePresence>
      {room.stage === 'lobby' ? <Lobby /> : <GameScreen />}
      <ToastView toast={state.toast} />
    </>
  );
}

function Closed() {
  const store = useStore();
  const { close, code } = useRoomState();
  if (!close) return null;
  const replaced = close.code === 'REPLACED';
  const needReload = close.code === 'PROTOCOL_VERSION';
  const text =
    close.code === 'REPLACED'
      ? t.connection.replaced
      : close.code === 'KICKED'
        ? t.connection.kicked
        : close.code === 'LEFT'
          ? t.connection.left
          : close.code === 'ROOM_CLOSED'
            ? t.connection.closed
            : close.message;
  return (
    <Screen className="items-center justify-center gap-6 text-center">
      <p className="font-display text-2xl leading-snug">{text}</p>
      <div className="w-full space-y-3">
        {replaced ? (
          <>
            <Button
              block
              size="lg"
              onClick={() => {
                const session = sessionFor(code);
                if (session) store.connect({ token: session.token });
                else window.location.reload();
              }}
            >
              {t.connection.playHere}
            </Button>
            <Button
              tone="quiet"
              block
              onClick={() => {
                forgetSession(code);
                window.location.reload();
              }}
            >
              {t.connection.another}
            </Button>
          </>
        ) : needReload ? (
          <Button block size="lg" onClick={() => window.location.reload()}>
            Обновить страницу
          </Button>
        ) : (
          <Button block size="lg" onClick={() => navigate('/')}>
            {t.connection.home}
          </Button>
        )}
      </div>
    </Screen>
  );
}
