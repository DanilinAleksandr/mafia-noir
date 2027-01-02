/**
 * Экран ведущего-наблюдателя: все роли, чужие ходы и голоса в реальном времени («закулисье»),
 * журнал целиком и кнопки ведения партии.
 */
import type { NightEntry, PlayerId } from '@mafia/engine';
import { useEffect, useRef, useState } from 'react';
import { Countdown } from '../../components/Countdown';
import { Journal } from '../../components/Journal';
import { PrefsSheet } from '../../components/PrefsSheet';
import { RoleReference } from '../../components/RoleReference';
import { PlayerRow } from '../../components/players';
import { IconBook, IconCog, IconCrown } from '../../components/icons';
import { Button, IconButton, Panel, Progress, SectionTitle, Segmented, Sheet, useConfirm } from '../../components/ui';
import { t } from '../../i18n';
import { PresenterHost } from '../../presenter/PresenterHost';
import { useRoomState, useStore } from '../../store/context';
import { FinalPanel } from './FinalPanel';
import { phaseOf } from './GameScreen';
import { useNames } from './useNames';

type Tab = 'table' | 'log';

function useDesktopLayout(): boolean {
  const query = '(min-width: 1024px)';
  const read = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false);
  const [desktop, setDesktop] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const onChange = (e: MediaQueryListEvent) => setDesktop(e.matches);
    setDesktop(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  return desktop;
}

export function NarratorScreen() {
  const store = useStore();
  const state = useRoomState();
  const game = state.game!;
  const view = game.view;
  const backstage = view.backstage!;
  const name = useNames();
  const desktop = useDesktopLayout();
  const [tab, setTab] = useState<Tab>('table');
  const [sheet, setSheet] = useState<'roles' | 'prefs' | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const advancingRef = useRef(false);
  const [confirmNode, confirm] = useConfirm();
  const isHost = state.room?.hostId === state.memberId;
  const advance = t.game.advance[game.stage];
  const presentationId = state.presentation?.id ?? null;
  useEffect(() => {
    if (presentationId !== null) setSheet(null);
  }, [presentationId]);
  useEffect(() => {
    if (game.stage === 'ended') setTab('table');
  }, [game.stage]);

  const moveText = (entry: NightEntry | undefined): string | null => {
    if (!entry) return null;
    const parts: string[] = [];
    if (entry.ability === null) parts.push('пропуск');
    else if (entry.ability) {
      parts.push(
        entry.ability.id === 'ignite'
          ? t.abilities.ignite.label
          : `${t.abilities[entry.ability.id].label}: ${entry.ability.targets.map(name).join(', ')}`,
      );
    }
    if (entry.mafiaVote !== undefined) {
      parts.push(`голос мафии: ${entry.mafiaVote ? name(entry.mafiaVote) : 'воздержание'}${entry.mafiaDraft ? ' (черновик)' : ''}`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  };
  const voteText = (id: PlayerId): string | null => {
    if (!(id in backstage.votes)) return null;
    const target = backstage.votes[id];
    return `голос: ${target ? name(target) : 'воздержание'}`;
  };

  const tableBlock =
    game.stage === 'ended' ? (
      <FinalPanel isHost={isHost} />
    ) : (
      <div className="space-y-4">
        {game.progress ? <Progress done={game.progress.done} total={game.progress.total} label={`${t.stages[game.stage]}: ${game.progress.done} из ${game.progress.total}`} /> : null}
        {backstage.decision ? (
          <div className="rounded-xl border border-gold-400/40 bg-gold-400/10 px-4 py-3 text-sm">
            Ждём решения: <b>{name(backstage.decision.playerId)}</b> (
            {backstage.decision.kind === 'hunterShot'
              ? 'выстрел Охотника'
              : backstage.decision.kind === 'bomberBlast'
                ? 'взрыв Подрывника'
                : `отмена Судьи: ${
                    (
                      backstage.decision.condemnedList ??
                      (backstage.decision.condemned ? [backstage.decision.condemned] : [])
                    )
                      .map(name)
                      .join(' и ') || '—'
                  }`}
            )
          </div>
        ) : null}
        <Panel>
          <SectionTitle>{t.game.players}</SectionTitle>
          <ul className="divide-y divide-white/6">
            {view.players.map((p) => {
              const note = game.stage === 'night' ? moveText(backstage.nightMoves[p.id]) : game.stage === 'day' ? voteText(p.id) : null;
              return <PlayerRow key={p.id} player={p} me={false} revealAlive note={note ? <span className="text-gold-200">{note}</span> : null} />;
            })}
          </ul>
          {backstage.lovers.length > 0 ? (
            <p className="mt-2 text-xs text-team-red">
              Влюблённые: {backstage.lovers.map(([a, b]) => `${name(a)} и ${name(b)}`).join('; ')}
            </p>
          ) : null}
        </Panel>
      </div>
    );

  const logBlock = (
    <Panel>
      <SectionTitle>{t.game.journal}</SectionTitle>
      <Journal events={state.events} name={name} />
    </Panel>
  );

  return (
    <div data-phase={phaseOf(game.stage, view.phase)} className="scene-bg min-h-dvh" data-testid="narrator">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-28 lg:max-w-5xl">
        <header className="safe-top flex items-center gap-2 pb-2">
          <IconCrown className="shrink-0 text-gold-300" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-display text-xl leading-tight">
              {t.game.narratorTitle} · {t.stages[game.stage]}
            </div>
            <div className="text-[11px] tracking-[0.16em] text-muted uppercase">{t.game.round(view.round)}</div>
          </div>
          <Countdown deadline={game.deadline} clockOffset={state.clockOffset} />
          <IconButton label={t.game.reference} onClick={() => setSheet('roles')}>
            <IconBook />
          </IconButton>
          <IconButton label="Эффекты и звук" onClick={() => setSheet('prefs')}>
            <IconCog />
          </IconButton>
        </header>

        {desktop ? (
          <div className="mt-4 grid grid-cols-12 items-start gap-6">
            <div className="col-span-6">{tableBlock}</div>
            <div className="col-span-6">{logBlock}</div>
          </div>
        ) : (
          <>
            <Segmented<Tab>
              label="Разделы"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'table', label: t.game.players },
                { value: 'log', label: t.game.journal },
              ]}
            />
            <div className="mt-4 space-y-4">
              {tab === 'table' ? tableBlock : logBlock}
            </div>
          </>
        )}
      </div>

      {isHost && game.stage !== 'ended' ? (
        <footer className="safe-bottom fixed inset-x-0 bottom-0 z-10 bg-gradient-to-t from-ink via-ink/95 to-transparent px-4 pt-6">
          <div className="mx-auto flex max-w-md gap-2 lg:max-w-5xl">
            <Button tone="wine" size="lg" onClick={() => confirm(t.game.confirmToLobby, () => void store.toLobby())}>
              Лобби
            </Button>
            {advance ? (
              <Button
                block
                size="lg"
                disabled={advancing}
                onClick={() => {
                  if (advancingRef.current) return;
                  advancingRef.current = true;
                  setAdvancing(true);
                  void store.advance().finally(() => {
                    advancingRef.current = false;
                    setAdvancing(false);
                  });
                }}
                data-testid="narrator-advance"
              >
                {advance}
              </Button>
            ) : null}
          </div>
        </footer>
      ) : null}
      <Sheet open={sheet === 'roles'} onClose={() => setSheet(null)} title={t.game.reference} size="lg">
        <RoleReference rules={view.rules} composition={game.composition} />
      </Sheet>
      <PrefsSheet open={sheet === 'prefs'} onClose={() => setSheet(null)} />
      <PresenterHost />
      {confirmNode}
    </div>
  );
}
