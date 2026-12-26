/**
 * Чистое утро за сланцевым столом (без мультяшных вставок):
 * показывает карточки погибших этой ночью (или «Этой ночью никто не погиб»),
 * личные итоги («Это видите только вы») в выбранном режиме приватности и кнопку «Готов».
 */
import { CITY_EVENTS, teamOf, type PlayerId, type ViewEvent } from '@mafia/engine';
import { useContext, useMemo, useRef } from 'react';
import { TONE_CLASS } from '../../components/Journal';
import { NewspaperStack, type NewspaperIssue } from '../../components/NewspaperCard';
import { CardBack, RoleCard } from '../../components/RoleCard';
import { TableBackdrop, TableBackdropOwnedContext } from '../../components/TableStage';
import { IconLock, IconMute } from '../../components/icons';
import { Button, Ornament, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
import { describeBeat, describeCityEvent, formatCityEventKicker } from '../../lib/describe';
import type { Beat } from '../../presenter/digest';
import type { SceneOf } from '../types';
import { useSceneTimeline } from '../useSceneTimeline';
import { morningPlan } from './plan';

export default function TableMorningScene({ presentation, view, events = [], name, display, quality, live, onComplete }: SceneOf<'nightReport'>) {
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
  const cityEvents = useMemo(
    () => report.public.filter((b): b is Extract<Beat, { kind: 'cityEvent' }> => b.kind === 'cityEvent'),
    [report.public],
  );
  const newspaperIssues = useMemo<NewspaperIssue[]>(() => {
    if (cityEvents.length === 0) return [];
    const today = cityEvents.map((ev, i) => ({
      id: `morning-${plan.round}-${ev.eventId}-${i}`,
      kicker: formatCityEventKicker(ev.eventId, ev.bonus),
      headline: CITY_EVENTS[ev.eventId].name,
      body: describeCityEvent(ev.eventId, ev.targets, ev, name),
      dayLabel: `День ${plan.round}`,
    }));
    const past = events
      .filter(
        (e): e is Extract<ViewEvent, { type: 'cityEvent' }> =>
          e.type === 'cityEvent' && e.round < plan.round && Boolean(e.data.eventId),
      )
      .reverse()
      .map((e) => ({
        id: `archive-${e.id}`,
        kicker: formatCityEventKicker(e.data.eventId!, e.data.bonus),
        headline: CITY_EVENTS[e.data.eventId!].name,
        body: describeCityEvent(e.data.eventId!, e.targets, e.data, name),
        dayLabel: `День ${e.round}`,
      }));
    return [...today, ...past];
  }, [cityEvents, events, plan.round, name]);
  const swapped = useMemo(
    () => report.public.filter((b): b is Extract<Beat, { kind: 'addressesSwapped' }> => b.kind === 'addressesSwapped'),
    [report.public],
  );
  const hasPublicSave = useMemo(() => report.public.some((b) => b.kind === 'saved'), [report.public]);
  const iDiedTonight = me !== null && deaths.some((d) => d.player === me);
  const privateLines = useMemo(() => {
    const hasBlockedMe = report.private.some((p) => p.kind === 'blockedMe');
    const hasLovers = report.private.some((p) => p.kind === 'lovers');
    const hasCoveredMe = me !== null && report.private.some((p) => p.kind === 'covered' && p.target === me);
    const hasSilencedMe = me !== null && silenced.some((s) => s.player === me);
    const seen = new Set<string>();
    const out: NonNullable<ReturnType<typeof describeBeat>>[] = [];
    for (const b of report.private) {
      if (b.kind === 'myAction') continue;
      if (b.kind === 'scene') {
        if (b.scene.ability === 'block' && hasBlockedMe) continue;
        if (b.scene.ability === 'link' && hasLovers) continue;
        if (b.scene.ability === 'cover' && hasCoveredMe) continue;
        if (b.scene.ability === 'silence' && hasSilencedMe) continue;
      }
      const line = describeBeat(b, name);
      if (!line || seen.has(line.text)) continue;
      seen.add(line.text);
      out.push(line);
    }
    return out;
  }, [report.private, silenced, me, name]);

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
      <div className="safe-top safe-bottom relative z-10 mx-auto flex min-h-dvh w-full max-w-md flex-col justify-between px-4 pt-14 pb-6">
        <header className="tm-head text-center">
          <p className="text-[11px] font-bold tracking-[0.32em] text-gold-300/85 uppercase">
            Итоги ночи · {t.log.night(plan.round)}
          </p>
          <h2 className="gold-text mt-1 font-display text-4xl font-bold">День {plan.round}</h2>
          <Ornament className="mt-3" />
        </header>

        <div className="tm-body my-auto space-y-4 py-4">
          {iDiedTonight ? (
            <div
              className="rounded-2xl border border-danger/60 bg-gradient-to-b from-wine-900/80 to-black/80 px-4 py-3.5 text-center shadow-[0_0_24px_-10px_rgba(226,72,79,0.6)] backdrop-blur-md"
              data-testid="died-tonight-banner"
            >
              <p className="font-display text-xl font-bold text-[#ffb0b4]">Вы погибли этой ночью</p>
              <p className="mt-1 text-xs leading-snug text-paper/85">
                Вы выбыли из игры. Не подсказывайте живым и не раскрывайте то, что знали.
              </p>
            </div>
          ) : null}

          {deaths.length > 0 ? (
            <div className="rounded-xl border border-wine-300/50 bg-gradient-to-b from-[#380c15]/90 to-[#16070a]/95 p-4 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.9)] backdrop-blur-md">
              <p className="mb-3 flex items-center justify-center gap-2 text-center text-[11px] font-bold tracking-[0.22em] text-[#f7a8ac] uppercase">
                <span className="h-px w-8 bg-gradient-to-r from-transparent to-[#f7a8ac]/50" aria-hidden />
                <span className="text-[8px] text-[#f7a8ac]/75" aria-hidden>◆</span>
                {deaths.length === 1 ? 'Этой ночью погиб' : 'Этой ночью погибли'}
                <span className="text-[8px] text-[#f7a8ac]/75" aria-hidden>◆</span>
                <span className="h-px w-8 bg-gradient-to-l from-transparent to-[#f7a8ac]/50" aria-hidden />
              </p>
              <div className="flex flex-wrap justify-center gap-4">
                {deaths.map((death) => {
                  const role = death.role;
                  const team = role ? teamOf(role, view.rules) : playerTeam(death.player);
                  return (
                    <div key={death.player} className="flex flex-col items-center text-center">
                      <div className="relative" style={{ width: 84, height: 126 }}>
                        <div
                          aria-hidden
                          className="pointer-events-none absolute -inset-3 rounded-full blur-xl"
                          style={{ background: 'radial-gradient(circle, rgba(226, 72, 79, 0.34) 0%, rgba(212, 173, 79, 0.22) 55%, transparent 78%)' }}
                        />
                        <div className="relative h-full w-full">
                          {role && team ? <RoleCard role={role} team={team} faceUp width={84} /> : <CardBack width={84} />}
                        </div>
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

          {hasPublicSave ? (
            <div
              className="rounded-xl border border-ok/35 bg-gradient-to-b from-ok/12 to-black/72 px-4 py-3 text-center text-sm font-medium text-[#8fd6b4] backdrop-blur-sm"
              data-testid="public-save-banner"
            >
              {t.game.morning.someoneSaved}
            </div>
          ) : null}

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

          {swapped.length > 0 ? (
            <div className="rounded-2xl border border-gold-400/35 bg-black/70 px-4 py-3 text-center text-sm text-gold-100 backdrop-blur-sm">
              {swapped.map((sw, i) => (
                <p key={i}>В тумане этой ночью перепутали адреса: {sw.targets.map(name).join(' и ')}.</p>
              ))}
            </div>
          ) : null}

          {newspaperIssues.length > 0 ? (
            <NewspaperStack issues={newspaperIssues} testId="city-event-card" />
          ) : null}

          {!iDiedTonight && privateLines.length > 0 ? (
            <div className="rounded-xl border border-gold-400/40 bg-gradient-to-b from-gold-400/12 to-black/78 p-4 shadow-[0_0_24px_-12px_rgba(212,173,79,0.45)] backdrop-blur-md">
              <p className="mb-2.5 flex items-center gap-1.5 border-b border-gold-400/20 pb-2 text-[11px] font-bold tracking-[0.22em] text-gold-300 uppercase">
                <IconLock size={14} />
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
    </div>
  );
}
