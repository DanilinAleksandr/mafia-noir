/**
 * Чистое утро за сланцевым столом (без мультяшных вставок):
 * показывает карточки погибших этой ночью (или «Этой ночью никто не погиб»),
 * личные итоги («Это видите только вы») в выбранном режиме приватности и кнопку «Готов».
 */
import type { PlayerId } from '@mafia/engine';
import { teamOf } from '@mafia/engine';
import { useContext, useMemo, useRef, useState } from 'react';
import { TONE_CLASS } from '../../components/Journal';
import { CardBack, RoleCard } from '../../components/RoleCard';
import { TableBackdrop, TableBackdropOwnedContext } from '../../components/TableStage';
import { IconEye, IconMute } from '../../components/icons';
import { Button, Ornament, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
import { describeBeat } from '../../lib/describe';
import type { Beat } from '../../presenter/digest';
import { CardCinemaScene, type CinemaEffect } from '../cinema/CardCinemaScene';
import type { SceneOf } from '../types';
import { useSceneTimeline } from '../useSceneTimeline';
import { morningPlan } from './plan';

function personalCinemaEffect(
  report: SceneOf<'nightReport'>['presentation']['report'],
  me: PlayerId | null,
): { effect: CinemaEffect; hint: string } | null {
  if (!me) return null;
  const myDeath = report.public.find((b): b is Extract<Beat, { kind: 'death' }> => b.kind === 'death' && b.player === me);
  if (myDeath) {
    if (myDeath.cause === 'maniacKill') return { effect: 'maniac', hint: 'Ночью к вам пришёл Маньяк…' };
    if (myDeath.cause === 'delayedPoison' || myDeath.cause === 'witchPoison') return { effect: 'poisoner', hint: 'Смертельный яд подействовал…' };
    if (myDeath.cause === 'arsonBurn') return { effect: 'arsonist', hint: 'Ваша карта вспыхнула в огне…' };
    return { effect: 'mafia', hint: 'Этой ночью вас не стало…' };
  }
  const healed = report.private.find(
    (b): b is Extract<Beat, { kind: 'scene' }> =>
      b.kind === 'scene' && (b.scene.ability === 'heal' || b.scene.ability === 'potionHeal'),
  );
  if (healed) {
    return {
      effect: 'doctor',
      hint: healed.scene.saved ? 'Вас вытащили с того света!' : 'Этой ночью вас лечили.',
    };
  }
  return null;
}

export default function TableMorningScene({ presentation, view, name, display, quality, live, onComplete }: SceneOf<'nightReport'>) {
  const backdropOwned = useContext(TableBackdropOwnedContext);
  const root = useRef<HTMLDivElement>(null);
  const me = view.you?.id ?? null;
  const reduced = quality === 'reduced';
  const report = presentation.report;

  const cinemaTarget = useMemo(
    () => (display === 'cinema' && !reduced && view.you ? personalCinemaEffect(report, me) : null),
    [display, reduced, view.you, report, me],
  );
  const [cinemaDone, setCinemaDone] = useState(false);
  const showCinema = cinemaTarget !== null && !cinemaDone && view.you !== null;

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
      if (showCinema) return;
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
    [reduced, showCinema],
  );

  const playerTeam = (id: PlayerId) => {
    const found = view.players.find((p) => p.id === id);
    if (found?.team) return found.team;
    return null;
  };

    return (
    <div ref={root} data-scene="morning" data-testid="night-report" className="fixed inset-0 z-30 overflow-y-auto select-none">
      {!backdropOwned ? <TableBackdrop lit transition={false} dim /> : <div className="pointer-events-none fixed inset-0 bg-black/45" aria-hidden />}
      {showCinema ? (
        <div className="relative min-h-dvh w-full">
          <div className="absolute inset-0 z-10">
            <CardCinemaScene
              effect={cinemaTarget.effect}
              role={view.you!.role}
              team={view.you!.team}
              hintText={cinemaTarget.hint}
              onComplete={() => setCinemaDone(true)}
            />
          </div>
          <div className="pointer-events-none relative z-20 mx-auto flex min-h-dvh w-full max-w-md flex-col justify-between">
            <p className="safe-top bg-gradient-to-b from-black/80 to-transparent px-4 pt-5 pb-8 text-center text-[11px] font-bold tracking-[0.28em] text-gold-300/80 uppercase">
              {t.log.night(plan.round)}
            </p>
            <div className="safe-bottom pointer-events-auto flex justify-center bg-gradient-to-t from-black/85 to-transparent px-4 pt-8 pb-5">
              <Button tone="quiet" size="sm" onClick={() => setCinemaDone(true)}>
                Дальше
              </Button>
            </div>
          </div>
        </div>
      ) : (
      <div className="safe-top safe-bottom relative z-10 mx-auto flex min-h-dvh w-full max-w-md flex-col justify-between px-4 py-6">
        <header className="tm-head text-center">
          <p className="text-[11px] font-bold tracking-[0.32em] text-gold-300/85 uppercase">
            Итоги ночи · {t.log.night(plan.round)}
          </p>
          <h2 className="mt-1 font-display text-3xl font-bold text-paper">День {plan.round}</h2>
          <Ornament className="mt-3" />
        </header>

        <div className="tm-body my-auto space-y-4 py-4">
          {deaths.length > 0 ? (
            <div className="rounded-2xl border border-wine-400/30 bg-gradient-to-b from-wine-950/35 to-black/70 p-4 backdrop-blur-md">
              <p className="mb-3 text-center text-[11px] font-bold tracking-[0.22em] text-[#f7a8ac] uppercase">
                {deaths.length === 1 ? 'Этой ночью погиб' : 'Этой ночью погибли'}
              </p>
              <div className="flex flex-wrap justify-center gap-4">
                {deaths.map((death) => {
                  const role = death.role;
                  const team = role ? teamOf(role, view.rules) : playerTeam(death.player);
                  return (
                    <div key={death.player} className="flex flex-col items-center text-center">
                      <div className="relative" style={{ width: 84, height: 126 }}>
                        {role && team ? <RoleCard role={role} team={team} faceUp width={84} /> : <CardBack width={84} />}
                      </div>
                      <span className="mt-2.5 font-display text-xl font-bold text-paper">{name(death.player)}</span>
                      {role ? (
                        <span className="mt-1 rounded-full border border-gold-400/35 bg-gold-400/10 px-2.5 py-0.5 text-xs font-medium text-gold-200">
                          {roleName(role)}
                        </span>
                      ) : null}
                      {death.cause ? <span className="mt-1 text-xs text-muted">{t.deathCauses[death.cause]}</span> : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-ok/25 bg-gradient-to-b from-ok/10 to-black/65 px-5 py-6 text-center backdrop-blur-md">
              <p className="text-[11px] font-bold tracking-[0.25em] text-ok/85 uppercase">Спокойная ночь</p>
              <p className="mt-1.5 font-display text-xl text-paper">{t.game.morning.nobodyDied}</p>
            </div>
          )}

          {silenced.length > 0 ? (
            <div className="flex flex-wrap justify-center gap-2">
              {silenced.map((s) => (
                <span
                  key={s.player}
                  className="inline-flex items-center gap-2 rounded-full border border-gold-400/30 bg-black/70 px-3.5 py-1.5 text-sm text-gold-100 backdrop-blur-sm"
                >
                  <IconMute size={14} className="text-gold-300" />
                  {t.game.morning.silenced(name(s.player))}
                </span>
              ))}
            </div>
          ) : null}

          {privateLines.length > 0 ? (
            <div className="rounded-2xl border border-gold-400/40 bg-gradient-to-b from-gold-400/12 to-black/75 p-4 shadow-[0_0_24px_-12px_rgba(212,173,79,0.45)] backdrop-blur-md">
              <p className="mb-2.5 flex items-center gap-1.5 border-b border-gold-400/20 pb-2 text-[11px] font-bold tracking-[0.22em] text-gold-300 uppercase">
                <IconEye size={14} />
                {t.game.morning.privateTitle}
              </p>
              <ul className="space-y-1.5">
                {privateLines.map((line, i) => (
                  <li key={i} className={cx('text-sm leading-snug', TONE_CLASS[line.tone])}>
                    {line.text}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="tm-ready pb-2" onPointerDown={(e) => e.stopPropagation()}>
          <Button block size="lg" onClick={onComplete} data-testid="report-ready">
            {live ? t.game.ready : view.phase === 'ended' ? 'Дальше' : t.common.close}
          </Button>
        </div>
      </div>
      )}
    </div>
  );
}
