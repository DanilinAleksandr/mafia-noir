/**
 * Игровой экран: шапка со стадией и таймером, панель текущей стадии, представления (PresenterHost)
 * и листы: моя роль, журнал, справочник, чат мафии, меню хоста.
 */
import type { GameStage } from '@mafia/protocol';
import { AnimatePresence, motion } from 'framer-motion';
import { Suspense, useEffect, useState } from 'react';
import { Countdown } from '../../components/Countdown';
import { Journal } from '../../components/Journal';
import { MyCardDock } from '../../components/MyCardDock';
import { TableBackdrop, TableBackdropOwnedContext } from '../../components/TableStage';
import { TableThemeContext, resolveTableTheme } from '../../components/tableThemes';
import { IconBook, IconCog, IconCrown, IconMoon, IconScroll, IconSun } from '../../components/icons';
import { Button, IconButton, LocalErrorBoundary, Segmented, Sheet, Spinner, useConfirm } from '../../components/ui';
import { t } from '../../i18n';
import { createRetryableLazy } from '../../lib/lazy';
import { PresenterHost } from '../../presenter/PresenterHost';
import { usePrefs } from '../../settings/prefs';
import { useRoomState, useStore } from '../../store/context';
import { DecisionPanel } from './DecisionPanel';
import { DiscussionPanel, VotePanel } from './DayPanels';
import { FinalPanel } from './FinalPanel';
import { NightPanel } from './NightPanel';
import { SyncPanel } from './SyncPanel';
import { useNames } from './useNames';

const guideEntry = createRetryableLazy(() => import('../../components/GameGuide').then((m) => ({ default: m.GameGuide })));
const rolesEntry = createRetryableLazy(() => import('../../components/RoleReference').then((m) => ({ default: m.RoleReference })));
const prefsEntry = createRetryableLazy(() => import('../../components/PrefsSheet').then((m) => ({ default: m.PrefsSheet })));
const narratorEntry = createRetryableLazy(() => import('./NarratorScreen').then((m) => ({ default: m.NarratorScreen })));

const GameGuide = guideEntry.Component;
const RoleReference = rolesEntry.Component;
const PrefsSheet = prefsEntry.Component;
const NarratorScreen = narratorEntry.Component;

export function phaseOf(stage: GameStage, viewPhase: string): 'night' | 'day' | 'ended' {
  if (stage === 'ended') return 'ended';
  if (stage === 'night') return 'night';
  if (stage === 'decision') return viewPhase === 'night' ? 'night' : 'day';
  return 'day';
}

export function GameScreen() {
  const state = useRoomState();
  const game = state.game;
  if (!game) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner className="h-8 w-8" />
      </div>
    );
  }
  if (!game.view.you && game.view.backstage) {
    return (
      <LocalErrorBoundary overlay onError={narratorEntry.reset}>
        <Suspense fallback={<div className="flex min-h-dvh items-center justify-center"><Spinner className="h-8 w-8" /></div>}>
          <NarratorScreen />
        </Suspense>
      </LocalErrorBoundary>
    );
  }
  return <PlayerGame />;
}

function useWideDesktop(): boolean {
  const query = '(min-width: 1280px)';
  const read = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false);
  const [wide, setWide] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setWide(e.matches);
    setWide(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return wide;
}

function PlayerGame() {
  const store = useStore();
  const state = useRoomState();
  const prefs = usePrefs();
  const game = state.game!;
  const view = game.view;
  const you = view.you;
  const name = useNames();
  const isHost = state.room?.hostId === state.memberId;
  const phase = phaseOf(game.stage, view.phase);
  const wideDesktop = useWideDesktop();
  const [sheet, setSheet] = useState<'journal' | 'roles' | 'host' | 'prefs' | null>(null);
  const [refTab, setRefTab] = useState<'roles' | 'guide'>('roles');
  const [sideTab, setSideTab] = useState<'journal' | 'roles'>('journal');
  const [cardOpen, setCardOpen] = useState(false);
  const [lampTransition, setLampTransition] = useState<'off' | 'on' | null>(null);
  const [confirmNode, confirm] = useConfirm();
  // началась сцена — открытые листы и карта закрываются, чтобы не перекрывать её
  const presentationId = state.presentation?.id ?? null;
  useEffect(() => {
    if (presentationId !== null) {
      setSheet(null);
      setCardOpen(false);
    }
  }, [presentationId]);

  const openSheet = (next: 'journal' | 'roles' | 'host' | 'prefs') => {
    setCardOpen(false);
    setSheet(next);
  };

  const teammates = view.players.filter((p) => (p.ally ?? p.team === 'black') && p.id !== you?.id && you?.team === 'black');
  const tableTheme = resolveTableTheme(game.tableTheme);
  const sceneOpen = state.presentation !== null;
  const isRoleReveal = state.presentation?.kind === 'roleReveal';
  const lit = isRoleReveal || phase !== 'night';
  const [seenLit, setSeenLit] = useState(lit);
  const lampPending = !prefs.reduceMotion && lit !== seenLit;
  useEffect(() => {
    if (seenLit !== lit) setSeenLit(lit);
  }, [lit, seenLit]);
  const hideForLamp = lampTransition !== null || lampPending;
  const hidingReveal = hideForLamp || game.stage === 'morning' || game.stage === 'evening';
  // закрываем открытые листы и карту ещё до лампы/утренней сводки, чтобы не спойлерить смерти
  useEffect(() => {
    if (hidingReveal) {
      setSheet(null);
      setCardOpen(false);
    }
  }, [hidingReveal]);
  const dimTable = sheet !== null || cardOpen || game.stage === 'ended' || (game.stage === 'night' && !isRoleReveal && !hideForLamp);

  return (
    <TableThemeContext.Provider value={tableTheme}>
      <TableBackdropOwnedContext.Provider value={true}>
      <div data-phase={phase} className="relative min-h-dvh bg-black" data-stage={game.stage}>
        <TableBackdrop
          lit={lit}
          dim={dimTable}
          onTransitionState={setLampTransition}
        />
        <div className="pointer-events-none relative z-10 mx-auto flex min-h-dvh w-full max-w-md flex-col px-4">
          <header
            className={`safe-top relative z-20 -mx-4 bg-gradient-to-b from-black/75 via-black/35 to-transparent px-3 pb-2 transition-opacity duration-200 ${
              sceneOpen || hideForLamp ? 'pointer-events-none opacity-0' : 'pointer-events-auto opacity-100'
            }`}
          >
            <div className="flex items-center gap-1">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="text-phase-accent">{phase === 'night' ? <IconMoon /> : <IconSun />}</span>
                <span className="sr-only" data-testid="stage-title">
                  {game.stage === 'decision' && view.decision ? 'Ваше решение' : t.stages[game.stage]}
                </span>
                <span className="text-xs font-semibold tracking-[0.16em] text-muted uppercase">{t.game.round(view.round)}</span>
              </div>
              <IconButton label={t.game.journal} onClick={() => openSheet('journal')}>
                <IconScroll />
              </IconButton>
              <IconButton label={t.game.reference} onClick={() => openSheet('roles')}>
                <IconBook />
              </IconButton>
              <IconButton label="Эффекты и звук" onClick={() => openSheet('prefs')}>
                <IconCog />
              </IconButton>
              {isHost ? (
                <IconButton label={t.game.hostMenu} onClick={() => openSheet('host')}>
                  <IconCrown className="text-gold-300" />
                </IconButton>
              ) : null}
            </div>
            {game.deadline !== null ? (
              <div className="mt-1 flex justify-center">
                <Countdown deadline={game.deadline} clockOffset={state.clockOffset} />
              </div>
            ) : null}
          </header>

        {you && !you.alive && game.stage !== 'ended' && !sceneOpen && !hideForLamp ? (
          <div className="pointer-events-auto relative z-10 mt-1 rounded-xl border border-gold-400/35 bg-[#121014]/88 px-4 py-3 text-center backdrop-blur-md" data-testid="spectator">
            <p className="gold-text font-display text-xl font-bold">{t.game.spectator}</p>
            <p className="text-xs text-muted">{t.game.spectatorHint}</p>
          </div>
        ) : null}

        <main
          className={`flex flex-1 flex-col pt-2 pb-28 transition-opacity duration-200 ${
            cardOpen || hideForLamp || sceneOpen
              ? 'pointer-events-none invisible opacity-0'
              : 'pointer-events-auto visible opacity-100'
          }`}
        >
          <motion.div
            key={`${game.matchId}-${game.stage}-${view.round}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
            className="flex flex-1 flex-col"
          >
            <StagePanel isHost={isHost} />
          </motion.div>
        </main>
      </div>

      {you && game.stage !== 'ended' && !hideForLamp && !sceneOpen ? (
        <MyCardDock
          role={you.role}
          team={you.team}
          teammates={teammates}
          lovers={you.lovers.map(name)}
          open={cardOpen}
          onOpenChange={(next) => {
            if (next) setSheet(null);
            setCardOpen(next);
          }}
        />
      ) : null}
      {/* боковые панели только на широких ПК-экранах (>= 1280px), стол по центру не искажается */}
      {wideDesktop && !sceneOpen && !hidingReveal && !cardOpen ? (
        <aside
          aria-label={t.game.journal}
          className="fixed top-6 right-5 bottom-6 z-10 flex w-[min(320px,calc((100vw-580px)/2))] flex-col overflow-hidden rounded-3xl border border-gold-400/20 bg-coal/85 p-4 backdrop-blur-md"
        >
          <div className="mb-3">
            <Segmented<'journal' | 'roles'>
              label="Боковая панель"
              value={sideTab}
              onChange={setSideTab}
              options={[
                { value: 'journal', label: t.game.journal },
                { value: 'roles', label: t.game.reference },
              ]}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {sideTab === 'journal' ? (
              <Journal events={state.events} name={name} me={you?.id ?? null} />
            ) : (
              <LocalErrorBoundary resetKey={sideTab} onError={rolesEntry.reset}>
                <Suspense fallback={null}>
                  <RoleReference rules={view.rules} composition={game.composition} highlight={you?.role ?? null} compact />
                </Suspense>
              </LocalErrorBoundary>
            )}
          </div>
        </aside>
      ) : null}

      <Sheet open={sheet === 'journal'} onClose={() => setSheet(null)} title={t.game.journal}>
        <Journal events={state.events} name={name} me={you?.id ?? null} />
      </Sheet>
      <Sheet open={sheet === 'roles'} onClose={() => setSheet(null)} title={refTab === 'roles' ? t.game.reference : t.home.guide} size="lg">
        <div className="mb-4">
          <Segmented<'roles' | 'guide'>
            label="Справочник и гайд"
            value={refTab}
            onChange={setRefTab}
            options={[
              { value: 'roles', label: t.game.reference },
              { value: 'guide', label: t.game.guide },
            ]}
          />
        </div>
        {sheet === 'roles' ? (
          <LocalErrorBoundary
            resetKey={`${sheet}-${refTab}`}
            onError={refTab === 'roles' ? rolesEntry.reset : guideEntry.reset}
            onClose={() => setSheet(null)}
          >
            <Suspense fallback={null}>
              {refTab === 'roles' ? (
                <RoleReference rules={view.rules} composition={game.composition} highlight={you?.role ?? null} />
              ) : (
                <GameGuide rules={view.rules} />
              )}
            </Suspense>
          </LocalErrorBoundary>
        ) : null}
      </Sheet>
      {sheet === 'prefs' ? (
        <LocalErrorBoundary overlay resetKey={sheet} onError={prefsEntry.reset} onClose={() => setSheet(null)}>
          <Suspense fallback={null}>
            <PrefsSheet open onClose={() => setSheet(null)} />
          </Suspense>
        </LocalErrorBoundary>
      ) : null}
      <Sheet open={sheet === 'host'} onClose={() => setSheet(null)} title={t.game.hostMenu}>
        <HostMenu
          onAdvance={() => {
            setSheet(null);
            void store.advance();
          }}
          onLobby={() =>
            confirm(t.game.confirmToLobby, () => {
              setSheet(null);
              void store.toLobby();
            })
          }
        />
      </Sheet>
      <AnimatePresence>
        {lampTransition ? (
          <motion.div
            key={lampTransition}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="pointer-events-none fixed inset-0 z-[25] flex flex-col items-center justify-start bg-transparent pt-16 text-center"
            data-testid="lamp-transition-overlay"
          >
            <span className="rounded-full border border-white/10 bg-black/60 px-5 py-2 font-display text-xl tracking-wide text-paper shadow-lg backdrop-blur-sm">
              {lampTransition === 'off' ? 'Город засыпает…' : 'Город просыпается…'}
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <PresenterHost holdNightReport={lampTransition === 'on' || (lampPending && lit)} />
      {confirmNode}
      </div>
    </TableBackdropOwnedContext.Provider>
    </TableThemeContext.Provider>
  );
}

function StagePanel({ isHost }: { isHost: boolean }) {
  const { game } = useRoomState();
  if (!game) return null;
  switch (game.stage) {
    case 'night':
      return <NightPanel />;
    case 'decision':
      return <DecisionPanel />;
    case 'morning':
    case 'evening':
      return <SyncPanel isHost={isHost} />;
    case 'discussion':
      return <DiscussionPanel isHost={isHost} />;
    case 'day':
      return <VotePanel isHost={isHost} />;
    case 'ended':
      return <FinalPanel isHost={isHost} />;
  }
}

export function HostMenu({ onAdvance, onLobby }: { onAdvance: () => void; onLobby: () => void }) {
  const { game } = useRoomState();
  if (!game) return null;
  const label = t.game.advance[game.stage];
  return (
    <div className="space-y-3 pb-2">
      {label ? (
        <Button block onClick={onAdvance}>
          {label}
        </Button>
      ) : null}
      <Button tone="wine" block onClick={onLobby}>
        {t.game.toLobby}
      </Button>
    </div>
  );
}
