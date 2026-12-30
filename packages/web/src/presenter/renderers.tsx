/**
 * Рендереры представлений. Сейчас — простые экраны с анимацией; на этапе 4 здесь появятся
 * кинематографичные сцены (колода, ночь, круглый стол). Каждый рендерер получает представление
 * и вызывает onDone, когда игрок досмотрел.
 */
import { CITY_EVENTS, teamOf } from '@mafia/engine';
import type { ClientView } from '@mafia/protocol';
import { AnimatePresence, motion } from 'framer-motion';
import { type ComponentType, useContext, useState } from 'react';
import { HoldToReveal } from '../components/HoldToReveal';
import { RoleCard, CardBack } from '../components/RoleCard';
import { TableBackdropOwnedContext } from '../components/TableStage';
import { Avatar } from '../components/players';
import { IconEye, IconLock, IconSun } from '../components/icons';
import { Button, CenteredTitle, Ornament, cx } from '../components/ui';
import { TONE_CLASS } from '../components/Journal';
import { roleName, t } from '../i18n';
import { type NameOf, describeBeat, describeCityEvent, formatCityEventKicker } from '../lib/describe';
import { MOTION } from '../theme/tokens';
import { usePrefs } from '../settings/prefs';
import type { Beat } from './digest';
import type { Presentation, PresentationKind } from './presenter';

export interface RendererProps<P extends Presentation = Presentation> {
  presentation: P;
  view: ClientView;
  name: NameOf;
  /** Шаг ещё актуален: «готов» уйдёт серверу. Иначе кнопка просто закрывает экран. */
  live: boolean;
  onDone: () => void;
}

type Registry = { [K in PresentationKind]: ComponentType<RendererProps<Extract<Presentation, { kind: K }>>> };

function SceneFrame({ phase, children }: { phase: 'night' | 'day' | 'ended'; children: React.ReactNode }) {
  return (
    <div data-phase={phase} className="scene-bg grain fixed inset-0 z-30 overflow-y-auto">
      <div className="safe-top safe-bottom mx-auto flex min-h-dvh w-full max-w-md flex-col px-5">{children}</div>
    </div>
  );
}

const item = {
  hidden: { opacity: 0, y: 14 },
  show: (i: number) => ({ opacity: 1, y: 0, transition: { delay: 0.35 + i * MOTION.stagger * 2, duration: 0.45 } }),
};

const instantItem = {
  hidden: { opacity: 1, y: 0 },
  show: { opacity: 1, y: 0, transition: { duration: 0.12, delay: 0 } },
};

// ───────────────────────────── раздача роли ─────────────────────────────

function RoleRevealScene({ view, onDone }: RendererProps<Extract<Presentation, { kind: 'roleReveal' }>>) {
  const you = view.you;
  const reduced = usePrefs().reduceMotion;
  const [seen, setSeen] = useState(false);
  if (!you) return null;
  const teammates = view.players.filter((p) => you.team === 'black' && p.team === 'black' && p.id !== you.id);
  return (
    <SceneFrame phase="night">
      <div className="flex flex-1 flex-col items-center justify-center py-6" data-testid="role-reveal" onPointerUp={() => setSeen(true)}>
        <p className="text-xs font-bold tracking-[0.3em] text-muted uppercase">{t.game.yourRole}</p>
        <h2 className="mb-6 font-display text-3xl">Карта роздана</h2>
        <motion.div
          initial={reduced ? { y: 0, opacity: 1, rotate: 0 } : { y: 60, opacity: 0, rotate: -6 }}
          animate={{ y: 0, opacity: 1, rotate: 0 }}
          transition={reduced ? { duration: 0.12, delay: 0 } : { duration: 0.7, ease: MOTION.flip.ease }}
        >
          <HoldToReveal role={you.role} team={you.team} width={210}>
            <p className="font-display text-2xl" data-testid="revealed-role">
              {roleName(you.role)}
            </p>
            <p className="mt-1 text-sm text-muted">{t.roles[you.role].long}</p>
            {teammates.length > 0 ? (
              <p className="mt-2 text-sm text-gold-200">
                {t.game.teammates}: {teammates.map((p) => `${p.name}${p.role ? ` (${roleName(p.role)})` : ''}`).join(', ')}
              </p>
            ) : null}
          </HoldToReveal>
        </motion.div>
      </div>
      <div className="pb-4">
        <Button block size="lg" tone={seen ? 'gold' : 'ghost'} onClick={onDone} data-testid="role-ok">
          {t.game.understood}
        </Button>
      </div>
    </SceneFrame>
  );
}

// ───────────────────────────── утро ─────────────────────────────

function BeatLine({ beat, name, index, view }: { beat: Beat; name: NameOf; index: number; view: ClientView }) {
  const line = describeBeat(beat, name);
  if (!line) return null;
  if (beat.kind === 'death') {
    const player = view.players.find((p) => p.id === beat.player);
    return (
      <motion.li custom={index} variants={item} initial="hidden" animate="show" className="flex items-center gap-3 rounded-2xl border border-[#f08a8f]/25 bg-black/35 p-3">
        <Avatar name={player?.name ?? '?'} id={beat.player} dead size={44} />
        <span className={cx('flex-1 text-[15px] leading-snug', TONE_CLASS.death)}>{line.text}</span>
        {beat.role ? <RoleCard role={beat.role} team={player?.team ?? null} faceUp width={44} /> : null}
      </motion.li>
    );
  }
  if (beat.kind === 'cityEvent') {
    return (
      <motion.li
        custom={index}
        variants={item}
        initial="hidden"
        animate="show"
        data-testid="city-event-card"
        className="rounded-2xl border border-gold-300/55 bg-gradient-to-b from-[#2c2317]/92 to-[#14100b]/94 px-4 py-3.5 text-center shadow-[0_0_26px_-10px_rgba(212,173,79,0.45)]"
      >
        <div className="border-y border-gold-300/35 py-1">
          <p className="text-[10px] font-bold tracking-[0.28em] text-gold-300/95 uppercase">
            {formatCityEventKicker(beat.eventId, beat.bonus)}
          </p>
        </div>
        <h3 className="mt-2 font-display text-xl font-bold text-[#f6e6c1]">{CITY_EVENTS[beat.eventId].name}</h3>
        <p className="mt-1 text-sm leading-snug text-[#e8dcc2]/92">
          {describeCityEvent(beat.eventId, beat.targets, beat, name)}
        </p>
      </motion.li>
    );
  }
  return (
    <motion.li custom={index} variants={item} initial="hidden" animate="show" className={cx('text-[15px] leading-snug', TONE_CLASS[line.tone])}>
      {line.text}
    </motion.li>
  );
}

function PrivateCard({ beats, name, index }: { beats: Beat[]; name: NameOf; index: number }) {
  const [open, setOpen] = useState(false);
  const lines = beats.map((b) => describeBeat(b, name)).filter((l): l is NonNullable<typeof l> => l !== null);
  return (
    <motion.div custom={index} variants={item} initial="hidden" animate="show">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        data-testid="private-card"
        className="w-full rounded-2xl border border-gold-400/40 bg-gradient-to-b from-gold-400/12 to-black/40 p-4 text-left"
      >
        <span className="flex items-center gap-2 text-xs font-bold tracking-[0.18em] text-gold-300 uppercase">
          {open ? <IconEye size={15} /> : <IconLock size={15} />} {t.game.morning.privateTitle}
        </span>
        <AnimatePresence initial={false} mode="wait">
          {open ? (
            <motion.ul key="open" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-2 space-y-1.5">
              {lines.length === 0 ? <li className="text-sm text-muted">{t.game.morning.privateEmpty}</li> : null}
              {lines.map((l, i) => (
                <li key={i} className={cx('text-[15px] leading-snug', TONE_CLASS[l.tone])}>
                  {l.text}
                </li>
              ))}
            </motion.ul>
          ) : (
            <motion.p key="closed" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mt-1 text-sm text-muted">
              {t.game.morning.privateTap}
            </motion.p>
          )}
        </AnimatePresence>
      </button>
    </motion.div>
  );
}

function NightReportScene({ presentation, view, name, live, onDone }: RendererProps<Extract<Presentation, { kind: 'nightReport' }>>) {
  const { report } = presentation;
  const iDiedTonight = Boolean(view.you && report.public.some((b) => b.kind === 'death' && b.player === view.you!.id));
  return (
    <SceneFrame phase="day">
      <div className="flex-1 py-6" data-testid="night-report">
        <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="mb-5 text-center">
          <motion.span
            className="mx-auto mb-2 flex h-16 w-16 items-center justify-center rounded-full bg-phase-soft text-phase-accent"
            initial={{ rotate: -30, scale: 0.6 }}
            animate={{ rotate: 0, scale: 1 }}
            transition={{ duration: 0.9 }}
          >
            <IconSun size={32} />
          </motion.span>
          <h2 className="font-display text-4xl">{t.game.morning.title}</h2>
          <p className="font-display text-muted italic">
            {t.game.morning.subtitle} · {t.log.night(presentation.round)}
          </p>
        </motion.div>
        <Ornament className="mb-5" />
        {iDiedTonight ? (
          <div
            className="mb-4 rounded-2xl border border-danger/60 bg-gradient-to-b from-wine-900/80 to-black/80 px-4 py-3.5 text-center"
            data-testid="died-tonight-banner"
          >
            <p className="font-display text-xl font-bold text-[#ffb0b4]">Вы погибли этой ночью</p>
            <p className="mt-1 text-xs leading-snug text-paper/85">
              Вы выбыли из игры. Не подсказывайте живым и не раскрывайте то, что знали.
            </p>
          </div>
        ) : null}
        <ul className="space-y-3">
          {report.public.map((beat, i) => (
            <BeatLine key={i} beat={beat} name={name} index={i} view={view} />
          ))}
        </ul>
        {view.you && !iDiedTonight ? (
          <div className="mt-6">
            <PrivateCard beats={report.private} name={name} index={report.public.length} />
          </div>
        ) : null}
      </div>
      <div className="pb-4">
        <Button block size="lg" onClick={onDone} data-testid="report-ready">
          {live ? t.game.ready : view.phase === 'ended' ? 'Дальше' : t.common.close}
        </Button>
      </div>
    </SceneFrame>
  );
}

// ───────────────────────────── вечер ─────────────────────────────

function votesWord(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'голос';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'голоса';
  return 'голосов';
}

function Tally({
  beat,
  view,
  name,
  index,
  reduced,
}: {
  beat: Extract<Beat, { kind: 'voteResult' }>;
  view: ClientView;
  name: NameOf;
  index: number;
  reduced: boolean;
}) {
  const entries = Object.entries(beat.tally).sort((a, b) => b[1] - a[1]);
  const shieldMode = beat.mode === 'shield';
  const variants = reduced ? instantItem : item;
  return (
    <motion.div
      custom={index}
      variants={variants}
      initial={reduced ? 'show' : 'hidden'}
      animate="show"
      className="panel p-4"
    >
      <CenteredTitle>
        {shieldMode ? 'Охрана мэрии · Бронежилет' : beat.stage === 'revote' ? t.game.day.revote : t.game.evening.tally}
      </CenteredTitle>
      {entries.length > 0 ? (
        <div className="grid grid-cols-1 gap-2.5 min-[380px]:grid-cols-2">
          {entries.map(([id, n], i) => {
            const leader = beat.leaders.includes(id);
            const spanLast = entries.length % 2 === 1 && i === entries.length - 1;
            return (
              <motion.div
                key={id}
                initial={reduced ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={reduced ? { duration: 0.12, delay: 0 } : { delay: 0.35 + i * 0.06, duration: 0.3 }}
                className={cx(
                  'flex min-w-0 items-center gap-2.5 overflow-hidden rounded-xl border px-3 py-2.5 text-left',
                  spanLast && 'min-[380px]:col-span-2 min-[380px]:mx-auto min-[380px]:w-full min-[380px]:max-w-[calc(50%-0.32rem)]',
                  leader
                    ? shieldMode
                      ? 'border-gold-300/70 bg-gradient-to-b from-gold-400/18 to-[#1c1610]/92 shadow-[0_0_22px_-8px_rgba(212,173,79,0.55)]'
                      : 'border-[#e2636f]/65 bg-gradient-to-b from-[#3d171d]/92 to-[#1f0d11]/94 shadow-[0_0_22px_-8px_rgba(226,48,63,0.55)]'
                    : 'border-white/12 bg-black/42',
                )}
              >
                <Avatar name={name(id)} id={id} dead={!view.players.find((p) => p.id === id)?.alive} size={38} />
                <div className="min-w-0 flex-1">
                  <span className={cx('block truncate text-sm font-semibold', leader ? 'text-paper' : 'text-paper/90')}>
                    {name(id)}
                  </span>
                  <span
                    className={cx(
                      'mt-0.5 inline-flex max-w-full items-baseline gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular-nums',
                      leader
                        ? shieldMode
                          ? 'border-gold-300/45 bg-gold-400/20 text-gold-200'
                          : 'border-[#e2636f]/45 bg-[#e2303f]/22 text-[#f7a8ac]'
                        : 'border-white/12 bg-white/6 text-muted',
                    )}
                  >
                    <strong>{n}</strong> {votesWord(n)}
                  </span>
                </div>
              </motion.div>
            );
          })}
        </div>
      ) : (
        <p className="text-center text-sm text-muted">
          {beat.abstained > 0 ? (shieldMode ? 'Голосов за выдачу щита нет' : 'Голосов за казнь нет') : 'Голосов нет'}
        </p>
      )}
      {entries.length > 0 || beat.abstained > 0 ? (
        <div className="mt-3 border-t border-white/8 pt-2.5 text-center">
          <span className="text-xs text-muted">
            {t.game.evening.abstained(beat.abstained)}
          </span>
        </div>
      ) : null}
      {beat.ghostChoice ? (
        <div className="mt-2 text-center">
          <span className="inline-block rounded-full border border-gold-400/35 bg-gold-400/10 px-3 py-0.5 text-xs font-medium text-gold-200">
            Голос призраков (+1): {name(beat.ghostChoice)}
          </span>
        </div>
      ) : null}
    </motion.div>
  );
}

function ExecutionCard({
  beat,
  view,
  name,
  index,
  reduced,
}: {
  beat: Extract<Beat, { kind: 'death' }>;
  view: ClientView;
  name: NameOf;
  index: number;
  reduced: boolean;
}) {
  const isExecution = beat.cause === 'execution';
  const heading = name(beat.player);
  const subtitle = isExecution
    ? 'Приговор города'
    : beat.cause
      ? t.deathCauses[beat.cause]
      : 'Выбыл днём';
  const variants = reduced ? instantItem : item;
  return (
    <motion.li
      custom={index}
      variants={variants}
      initial={reduced ? 'show' : 'hidden'}
      animate="show"
      className="panel flex flex-col items-center gap-3 px-5 py-6 text-center"
    >
      <div className="relative">
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-4 rounded-full blur-2xl"
          style={{ background: 'radial-gradient(circle, rgba(235, 200, 118, 0.32) 0%, transparent 72%)' }}
        />
        <div className="relative" style={{ width: 86, height: 129 }}>
          {beat.role ? (
            <RoleCard role={beat.role} team={teamOf(beat.role, view.rules)} faceUp width={86} />
          ) : (
            <CardBack width={86} />
          )}
        </div>
      </div>
      <div>
        <p className="gold-text font-display text-[26px] leading-tight font-bold">{heading}</p>
        <p className={cx('mt-1 font-display text-sm italic', isExecution ? 'text-muted' : 'text-[#f08a8f]')}>{subtitle}</p>
        {beat.role ? <p className="mt-1 text-xs font-semibold text-gold-200">{roleName(beat.role)}</p> : null}
      </div>
    </motion.li>
  );
}

function VerdictScene({ presentation, view, name, live, onDone }: RendererProps<Extract<Presentation, { kind: 'verdict' }>>) {
  const { report } = presentation;
  const backdropOwned = useContext(TableBackdropOwnedContext);
  const reduced = usePrefs().reduceMotion;
  const variants = reduced ? instantItem : item;
  const initialState = reduced ? 'show' : 'hidden';
  const inner = (
    <>
      <div className="flex-1 pt-14 pb-6" data-testid="verdict">
        <div className="mb-4 text-center">
          <p className="text-[11px] font-bold tracking-[0.24em] text-gold-300/85 uppercase">
            {t.game.evening.tally} · {t.log.day(presentation.round)}
          </p>
          <h2 className="gold-text mt-1 font-display text-4xl font-bold">{t.game.evening.title}</h2>
        </div>
        <Ornament className="mb-5" />
        <ul className="space-y-3">
          {report.public.map((beat, i) =>
            beat.kind === 'voteResult' ? (
              <li key={i}>
                <Tally beat={beat} view={view} name={name} index={i} reduced={reduced} />
              </li>
            ) : beat.kind === 'shieldGranted' ? (
              <motion.li
                key={i}
                custom={i}
                variants={variants}
                initial={initialState}
                animate="show"
                className="rounded-2xl border border-gold-300/50 bg-gradient-to-b from-gold-400/15 to-black/60 p-4 text-center"
              >
                <p className="text-[10px] font-bold tracking-[0.25em] text-gold-300 uppercase">Бронежилет на 1 ночь</p>
                <p className="mt-1 font-display text-xl font-bold text-paper">{name(beat.target)}</p>
              </motion.li>
            ) : beat.kind === 'death' ? (
              <ExecutionCard key={i} beat={beat} view={view} name={name} index={i} reduced={reduced} />
            ) : beat.kind === 'ballots' ? (
              <motion.li key={i} custom={i} variants={variants} initial={initialState} animate="show" className="text-center text-sm text-muted">
                {Object.entries(beat.ballots)
                  .map(([voter, target]) => `${name(voter)} → ${target ? name(target) : 'воздержание'}`)
                  .join(' · ')}
              </motion.li>
            ) : (
              (() => {
                const line = describeBeat(beat, name);
                if (!line) return null;
                return (
                  <motion.li
                    key={i}
                    custom={i}
                    variants={variants}
                    initial={initialState}
                    animate="show"
                    className="panel px-4 py-3 text-center"
                  >
                    {beat.kind === 'gameEnded' ? (
                      <p className="gold-text font-display text-xl font-bold">{line.text}</p>
                    ) : (
                      <p className={cx('text-[15px] leading-snug font-medium', TONE_CLASS[line.tone])}>{line.text}</p>
                    )}
                  </motion.li>
                );
              })()
            ),
          )}
        </ul>
        {report.private.length > 0 ? (
          <div className="mt-6">
            <PrivateCard beats={report.private} name={name} index={report.public.length} />
          </div>
        ) : null}
      </div>
      <div className="pb-4" onPointerDown={(e) => e.stopPropagation()}>
        <Button block size="lg" onClick={onDone} data-testid="report-ready">
          {live ? t.game.ready : view.phase === 'ended' ? 'Дальше' : t.common.close}
        </Button>
      </div>
    </>
  );

  if (backdropOwned) {
    return (
      <div data-phase="day" className="fixed inset-0 z-30 overflow-y-auto bg-black/70 backdrop-blur-[2px]">
        <div className="safe-top safe-bottom mx-auto flex min-h-dvh w-full max-w-md flex-col px-5">{inner}</div>
      </div>
    );
  }
  return <SceneFrame phase="day">{inner}</SceneFrame>;
}

// ───────────────────────────── финал ─────────────────────────────

function FinaleScene({ presentation, onDone }: RendererProps<Extract<Presentation, { kind: 'finale' }>>) {
  const outcome = t.outcomes[presentation.result.outcome];
  const reduced = usePrefs().reduceMotion;
  return (
    <SceneFrame phase="ended">
      <div className="flex flex-1 flex-col items-center justify-center text-center" data-testid="finale">
        <motion.p
          initial={reduced ? { opacity: 1, letterSpacing: '0.4em' } : { opacity: 0, letterSpacing: '0.1em' }}
          animate={{ opacity: 1, letterSpacing: '0.4em' }}
          transition={reduced ? { duration: 0.15, delay: 0 } : { duration: 1.2 }}
          className="text-xs font-bold text-muted uppercase"
        >
          {t.stages.ended}
        </motion.p>
        <motion.h2
          initial={reduced ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={reduced ? { duration: 0.15, delay: 0 } : { delay: 0.3, duration: 0.9, ease: MOTION.flip.ease }}
          className="gold-text mt-3 font-display text-[52px] leading-[1.05] font-bold"
        >
          {outcome.title}
        </motion.h2>
        <motion.p
          initial={reduced ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={reduced ? { duration: 0.15, delay: 0 } : { delay: 1 }}
          className="mt-3 font-display text-lg text-paper/80 italic"
        >
          {outcome.subtitle}
        </motion.p>
        <motion.p
          initial={reduced ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={reduced ? { duration: 0.15, delay: 0 } : { delay: 1.3 }}
          className="mt-2 max-w-xs text-sm text-muted"
        >
          {t.winReasons[presentation.result.reason]}
        </motion.p>
      </div>
      <div className="pb-4" onPointerDown={(e) => e.stopPropagation()}>
        <Button block size="lg" onClick={onDone} data-testid="finale-ok">
          Раскрыть роли
        </Button>
      </div>
    </SceneFrame>
  );
}

export const renderers: Registry = {
  roleReveal: RoleRevealScene,
  nightReport: NightReportScene,
  verdict: VerdictScene,
  finale: FinaleScene,
};
