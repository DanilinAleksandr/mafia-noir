/**
 * Чистое утро за сланцевым столом (без мультяшных вставок):
 * показывает карточки погибших этой ночью (или «Этой ночью никто не погиб»),
 * личные итоги («Только для вас») в выбранном режиме приватности и кнопку «Готов».
 */
import type { PlayerId } from '@mafia/engine';
import { teamOf } from '@mafia/engine';
import { useContext, useMemo, useRef } from 'react';
import { TONE_CLASS } from '../../components/Journal';
import { CardBack, RoleCard } from '../../components/RoleCard';
import { TableBackdrop, TableBackdropOwnedContext } from '../../components/TableStage';
import { Button, Panel, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
import { describeBeat } from '../../lib/describe';
import type { Beat } from '../../presenter/digest';
import type { SceneOf } from '../types';
import { useSceneTimeline } from '../useSceneTimeline';
import { morningPlan } from './plan';

export default function TableMorningScene({ presentation, view, name, display, quality, onComplete }: SceneOf<'nightReport'>) {
  const backdropOwned = useContext(TableBackdropOwnedContext);
  const root = useRef<HTMLDivElement>(null);
  const me = view.you?.id ?? null;
  const reduced = quality === 'reduced';
  const report = presentation.report;

  const plan = useMemo(() => morningPlan(report, presentation.round, me, display), [report, presentation.round, me, display]);

  const deaths = useMemo(
    () => report.public.filter((b): b is Extract<Beat, { kind: 'death' }> => b.kind === 'death'),
    [report.public],
  );
  const silenced = useMemo(
    () => report.public.filter((b): b is Extract<Beat, { kind: 'silenced' }> => b.kind === 'silenced'),
    [report.public],
  );
  const privateLines = useMemo(
    () =>
      report.private
        .filter((b) => b.kind !== 'myAction')
        .map((b) => describeBeat(b, name))
        .filter((line): line is NonNullable<typeof line> => line !== null),
    [report.private, name],
  );

  useSceneTimeline(
    root,
    (tl) => {
      if (reduced) {
        tl.set(['.tm-head', '.tm-body', '.tm-ready'], { autoAlpha: 1 }, 0);
        tl.set({}, {}, 0.15);
        return { skip: () => tl.progress(1) };
      }
      tl.fromTo('.tm-head', { autoAlpha: 0, y: -8 }, { autoAlpha: 1, y: 0, duration: 0.35, ease: 'power2.out' }, 0);
      tl.fromTo('.tm-body', { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: 'power2.out' }, 0.15);
      tl.fromTo('.tm-ready', { autoAlpha: 0, y: 10 }, { autoAlpha: 1, y: 0, duration: 0.3, ease: 'power2.out' }, 0.4);
      tl.set({}, {}, 0.75);
      return { skip: () => tl.progress(1) };
    },
    [reduced],
  );

  const playerTeam = (id: PlayerId) => {
    const found = view.players.find((p) => p.id === id);
    if (found?.team) return found.team;
    return null;
  };

  return (
    <div ref={root} data-scene="morning" data-testid="night-report" className="fixed inset-0 z-30 overflow-y-auto select-none">
      {!backdropOwned ? <TableBackdrop lit transition={false} dim /> : <div className="pointer-events-none fixed inset-0 bg-black/45" aria-hidden />}
      <div className="safe-top safe-bottom relative z-10 mx-auto flex min-h-dvh w-full max-w-md flex-col justify-between px-4 py-6">
        <header className="tm-head text-center">
          <p className="text-[11px] font-bold tracking-[0.35em] text-gold-300/85 uppercase">{t.game.morning.title}</p>
          <h2 className="mt-1 font-display text-3xl font-bold text-paper">День {plan.round}</h2>
        </header>

        <div className="tm-body my-auto space-y-4 py-4">
          {deaths.length > 0 ? (
            <div className="flex flex-wrap justify-center gap-4">
              {deaths.map((death) => {
                const role = death.role;
                const team = role ? teamOf(role, view.rules) : playerTeam(death.player);
                return (
                  <div key={death.player} className="flex flex-col items-center text-center">
                    <div className="relative" style={{ width: 84, height: 126 }}>
                      {role && team ? <RoleCard role={role} team={team} faceUp width={84} /> : <CardBack width={84} />}
                    </div>
                    <span className="mt-2 rounded-full border border-white/15 bg-black/75 px-3 py-0.5 text-sm font-semibold text-paper">
                      {name(death.player)}
                    </span>
                    {role ? <span className="mt-0.5 text-xs font-medium text-gold-200/90">{roleName(role)}</span> : null}
                    <span className="text-[11px] text-team-red">{death.cause ? t.deathCauses[death.cause] : 'погиб'}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <Panel className="text-center">
              <p className="font-display text-xl text-ok">{t.game.morning.nobodyDied}</p>
            </Panel>
          )}

          {silenced.length > 0 ? (
            <div className="space-y-1 text-center">
              {silenced.map((s) => (
                <p key={s.player} className="text-sm text-gold-200">
                  {t.game.morning.silenced(name(s.player))}
                </p>
              ))}
            </div>
          ) : null}

          {privateLines.length > 0 ? (
            <Panel>
              <p className="mb-1.5 text-[11px] font-bold tracking-[0.2em] text-gold-300/85 uppercase">{t.game.morning.privateTitle}</p>
              <ul className="space-y-1.5">
                {privateLines.map((line, i) => (
                  <li key={i} className={cx('text-sm leading-snug', TONE_CLASS[line.tone])}>
                    {line.text}
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>

        <div className="tm-ready pb-2" onPointerDown={(e) => e.stopPropagation()}>
          <Button block size="lg" onClick={onComplete} data-testid="report-ready">
            Готов
          </Button>
        </div>
      </div>
    </div>
  );
}
