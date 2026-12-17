/**
 * Игровой экран: шапка со стадией и таймером, панель текущей стадии, представления (PresenterHost)
 * и листы: моя роль, журнал, справочник, чат мафии, меню хоста.
 */
import type { GameStage } from '@mafia/protocol';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Countdown } from '../../components/Countdown';
import { Journal } from '../../components/Journal';
import { MyCardDock } from '../../components/MyCardDock';
import { PrefsSheet } from '../../components/PrefsSheet';
import { RoleReference } from '../../components/RoleReference';
import { TableBackdrop, TableBackdropOwnedContext } from '../../components/TableStage';
import { IconBook, IconChat, IconCog, IconCrown, IconMoon, IconScroll, IconSun } from '../../components/icons';
import { Button, IconButton, Sheet, Spinner, useConfirm } from '../../components/ui';
import { t } from '../../i18n';
import { PresenterHost } from '../../presenter/PresenterHost';
import { useRoomState, useStore } from '../../store/context';
import { DecisionPanel } from './DecisionPanel';
import { DiscussionPanel, VotePanel } from './DayPanels';
import { FinalPanel } from './FinalPanel';
import { Notebook } from './MafiaChat';
import { NarratorScreen } from './NarratorScreen';
import { NightPanel } from './NightPanel';
import { SyncPanel } from './SyncPanel';
import { useNames } from './useNames';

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
  if (!game.view.you && game.view.backstage) return <NarratorScreen />;
  return <PlayerGame />;
}

function PlayerGame() {
  const store = useStore();
  const state = useRoomState();
  const game = state.game!;
  const view = game.view;
  const you = view.you;
  const name = useNames();
  const isHost = state.room?.hostId === state.memberId;
  const phase = phaseOf(game.stage, view.phase);
  const [sheet, setSheet] = useState<'journal' | 'roles' | 'chat' | 'host' | 'prefs' | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [lampTransition, setLampTransition] = useState<'off' | 'on' | null>(null);
  const skipLampRef = useRef<(() => void) | null>(null);
  const [confirmNode, confirm] = useConfirm();
  const setChatOpen = useCallback((open: boolean) => store.setChatOpen(open), [store]);
  // после ночного хода «Блокнот» открывается у всех одинаково
  const notebookRequest = state.notebookRequest;
  // (только пока идёт ночь и нет сцены: последний ход разрешает ночь, и утро может прийти раньше ответа)
  const canOpenNotebook = game.stage === 'night' && state.presentation === null;
  useEffect(() => {
    if (notebookRequest > 0 && canOpenNotebook) {
      setCardOpen(false);
      setSheet('chat');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookRequest]);
  // началась сцена — открытые листы и карта закрываются, чтобы не перекрывать её
  const presentationId = state.presentation?.id ?? null;
  useEffect(() => {
    if (presentationId !== null) {
      setSheet(null);
      setCardOpen(false);
    }
  }, [presentationId]);

  const openSheet = (next: 'journal' | 'roles' | 'chat' | 'host' | 'prefs') => {
    setCardOpen(false);
    setSheet(next);
  };

  const teammates = view.players.filter((p) => p.team === 'black' && p.id !== you?.id && you?.team === 'black');
  const sceneOpen = state.presentation !== null;
  const isRoleReveal = state.presentation?.kind === 'roleReveal';
  const lit = isRoleReveal || phase !== 'night';
  const dimTable = sheet !== null || cardOpen || game.stage === 'ended' || (game.stage === 'night' && !isRoleReveal && lampTransition === null);

  return (
    <TableBackdropOwnedContext.Provider value={true}>
      <div data-phase={phase} className="relative min-h-dvh bg-[#040507]" data-stage={game.stage}>
        <TableBackdrop
          lit={lit}
          dim={dimTable}
          onTransitionState={setLampTransition}
          skipRef={skipLampRef}
        />
        <div className="pointer-events-none relative z-10 mx-auto flex min-h-dvh w-full max-w-md flex-col px-4">
          <header
            className={`safe-top sticky top-0 z-20 -mx-4 bg-gradient-to-b from-black/80 via-black/45 to-transparent px-3 pb-2 transition-opacity duration-200 ${
              sceneOpen || lampTransition !== null ? 'pointer-events-none opacity-0' : 'pointer-events-auto opacity-100'
            }`}
          >
          <div className="flex items-center gap-1">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="text-phase-accent">{phase === 'night' ? <IconMoon /> : <IconSun />}</span>
              <div className="min-w-0">
                <div className="truncate font-display text-xl leading-tight" data-testid="stage-title">
                  {game.stage === 'decision' && view.decision ? 'Ваше решение' : t.stages[game.stage]}
                </div>
                <div className="text-[11px] tracking-[0.16em] text-muted uppercase">{t.game.round(view.round)}</div>
              </div>
            </div>
            <Countdown deadline={game.deadline} clockOffset={state.clockOffset} />
            {/* блокнот — у всех: у чёрных за ним чат команды, у остальных заметки */}
            {you && game.stage !== 'ended' ? (
              <IconButton label={t.game.notebook.title} onClick={() => openSheet('chat')}>
                <IconChat />
              </IconButton>
            ) : null}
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
        </header>

        {you && !you.alive && game.stage !== 'ended' && !sceneOpen && lampTransition === null ? (
          <div className="pointer-events-auto relative z-10 mt-1 rounded-2xl border border-white/10 bg-black/55 px-4 py-3 text-center backdrop-blur-sm" data-testid="spectator">
            <p className="font-display text-lg">{t.game.spectator}</p>
            <p className="text-xs text-muted">{t.game.spectatorHint}</p>
          </div>
        ) : null}

        <main
          className={`flex flex-1 flex-col pt-2 pb-28 transition-opacity duration-200 ${
            cardOpen || lampTransition !== null || sceneOpen
              ? 'pointer-events-none opacity-0'
              : game.stage === 'discussion' || game.stage === 'day'
                ? 'pointer-events-none opacity-100'
                : 'pointer-events-auto opacity-100'
          }`}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={`${game.stage}-${game.step}`}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3 }}
              className="flex flex-1 flex-col"
            >
              <StagePanel isHost={isHost} />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {you && game.stage !== 'ended' && lampTransition === null && !sceneOpen ? (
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
      <Sheet open={sheet === 'journal'} onClose={() => setSheet(null)} title={t.game.journal}>
        <Journal events={state.events} name={name} />
      </Sheet>
      <Sheet open={sheet === 'roles'} onClose={() => setSheet(null)} title={t.game.reference}>
        <RoleReference rules={view.rules} composition={game.composition} highlight={you?.role ?? null} />
      </Sheet>
      <Sheet open={sheet === 'chat'} onClose={() => setSheet(null)} title={t.game.notebook.title}>
        <Notebook onOpenChange={setChatOpen} />
      </Sheet>
      <PrefsSheet open={sheet === 'prefs'} onClose={() => setSheet(null)} />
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
          <motion.button
            key={lampTransition}
            type="button"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={() => skipLampRef.current?.()}
            className="fixed inset-0 z-[25] flex flex-col items-center justify-start bg-transparent pt-20 text-center"
            data-testid="lamp-transition-overlay"
          >
            <span className="rounded-full border border-white/10 bg-black/60 px-5 py-2 font-display text-xl tracking-wide text-paper shadow-lg backdrop-blur-sm">
              {lampTransition === 'off' ? 'Город засыпает…' : 'Город просыпается…'}
            </span>
            <span className="mt-2 text-[11px] uppercase tracking-[0.2em] text-paper/65">
              Нажмите, чтобы пропустить
            </span>
          </motion.button>
        ) : null}
      </AnimatePresence>
      <PresenterHost holdNightReport={lampTransition === 'on'} />
      {confirmNode}
      </div>
    </TableBackdropOwnedContext.Provider>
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
      <Button tone="danger" block onClick={onLobby}>
        {t.game.toLobby}
      </Button>
    </div>
  );
}
