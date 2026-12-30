/**
 * Финал: победитель, все роли, журнал, «Сыграть ещё раз».
 */
import { useRef, useState } from 'react';
import { Journal } from '../../components/Journal';
import { RoleCard } from '../../components/RoleCard';
import { IconCrown } from '../../components/icons';
import { Button, Ornament, Panel, SectionTitle, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
import { useRoomState, useStore } from '../../store/context';
import { useNames } from './useNames';

const TEAM_CARD_GLOW = {
  red: '0 0 18px -6px rgba(226, 48, 63, 0.55)',
  black: '0 0 18px -6px rgba(214, 178, 90, 0.6)',
  neutral: '0 0 18px -6px rgba(47, 158, 123, 0.6)',
} as const;

export function FinalPanel({ isHost }: { isHost: boolean }) {
  const store = useStore();
  const state = useRoomState();
  const game = state.game!;
  const view = game.view;
  const result = view.result;
  const name = useNames();
  const [logOpen, setLogOpen] = useState(false);
  const [busyAgain, setBusyAgain] = useState(false);
  const busyAgainRef = useRef(false);
  if (!result) return null;
  const winners = new Set(result.winners);
  const winnerNames = result.winners.map((id) => name(id));
  const outcome = t.outcomes[result.outcome];

  return (
    <div className="space-y-4" data-testid="final">
      <div className="pt-2 text-center">
        <p className="text-xs font-bold tracking-[0.3em] text-gold-300/85 uppercase">{t.stages.ended}</p>
        <h2 className="gold-text font-display text-[40px] leading-tight font-bold">{outcome.title}</h2>
        <p className="font-display text-paper/80 italic">{t.winReasons[result.reason]}</p>
      </div>
      <Ornament />
      {winnerNames.length > 0 ? (
        <div className="flex justify-center">
          <div className="inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-xl border border-gold-400/50 bg-[#1a140e]/85 px-4 py-2 text-center text-xs shadow-[0_0_24px_-10px_rgba(212,173,79,0.55)]">
            <span className="inline-flex shrink-0 items-center gap-1.5">
              <IconCrown size={15} className="shrink-0 text-gold-300" />
              <span className="font-bold tracking-[0.12em] text-gold-300 uppercase">{t.game.ended.winners}:</span>
            </span>
            <span className="font-semibold text-paper">{winnerNames.join(', ')}</span>
          </div>
        </div>
      ) : null}
      <Panel>
        <SectionTitle>{t.game.ended.allRoles}</SectionTitle>
        <ul className="grid grid-cols-3 gap-x-2 gap-y-4">
          {view.players.map((p) => (
            <li key={p.id} className={cx('flex flex-col items-center text-center', !p.alive && 'opacity-75')}>
              <div
                className="relative rounded-[10px]"
                style={p.team ? { boxShadow: TEAM_CARD_GLOW[p.team] } : undefined}
              >
                <RoleCard role={p.role} team={p.team} faceUp width={80} />
                {winners.has(p.id) ? (
                  <span
                    className="absolute -top-2 -right-2 flex h-7 w-7 items-center justify-center rounded-full border border-[#fff2cc]/70 bg-gradient-to-b from-[#f4e6be] to-[#b59150] text-ink shadow"
                    aria-label={t.game.ended.winners}
                  >
                    <IconCrown size={15} />
                  </span>
                ) : null}
              </div>
              <span className="mt-1.5 w-full truncate text-[13px] font-semibold">{p.name}</span>
              {p.role ? <span className="w-full truncate text-[11px] font-medium text-gold-200/90">{roleName(p.role)}</span> : null}
              <span className={cx('text-[11px]', p.alive ? 'text-muted' : 'text-[#f08a8f]')}>
                {p.alive ? 'в живых' : p.deathCause ? t.deathCauses[p.deathCause] : 'вне игры'}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel className="p-0">
        <button
          type="button"
          onClick={() => setLogOpen(!logOpen)}
          aria-expanded={logOpen}
          className="flex w-full items-center justify-between px-4 py-3 text-left transition hover:bg-white/4"
        >
          <span className="text-xs font-bold tracking-[0.2em] text-gold-300/95 uppercase">{t.game.ended.log}</span>
          <span className={cx('text-lg leading-none text-gold-300/80 transition-transform', logOpen && 'rotate-90')} aria-hidden>
            ›
          </span>
        </button>
        {logOpen ? (
          <div className="border-t border-white/8 p-4">
            <Journal events={state.events} name={name} me={view.you?.id ?? null} />
          </div>
        ) : null}
      </Panel>
      <div className="pb-4">
        {isHost ? (
          <Button
            block
            size="lg"
            disabled={busyAgain}
            onClick={async () => {
              if (busyAgainRef.current || busyAgain) return;
              busyAgainRef.current = true;
              setBusyAgain(true);
              try {
                await store.toLobby();
              } finally {
                busyAgainRef.current = false;
                setBusyAgain(false);
              }
            }}
            data-testid="play-again"
          >
            {t.game.ended.again}
          </Button>
        ) : (
          <p className="text-center text-sm text-muted">{t.game.ended.waitHost}</p>
        )}
      </div>
    </div>
  );
}
