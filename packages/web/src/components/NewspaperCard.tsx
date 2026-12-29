/**
 * Газетная карточка выпуска в виде стопки винтажных листов.
 * Поддерживает физическое перелистывание стопки свайпом вбок и кнопками `‹ / ›`:
 * верхний лист уезжает в сторону и подкладывается под низ стопки, открывая настоящий следующий выпуск.
 */
import { motion, useMotionValue, useTransform, type PanInfo } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { vibrate } from '../settings/haptics';
import { usePrefs } from '../settings/prefs';
import { cx } from './ui';

export interface NewspaperIssue {
  id: string;
  kicker: string;
  headline: string;
  body?: string;
  /** Необязательная подпись дня (показывается в навигации стопки, когда выпусков несколько). */
  dayLabel?: string;
}

function playPaperRustle(): void {
  vibrate('tap');
  void import('../scenes/audio/sfx')
    .then((m) => m.sfx.play('paper'))
    .catch(() => {});
}

function PaperBody({
  issue,
  compact,
}: {
  issue: NewspaperIssue;
  compact: boolean;
}) {
  return (
    <>
      <div className="border-y border-[#9a7d4a]/55 py-1">
        <p className="text-[10px] font-bold tracking-[0.24em] text-[#6a522c] uppercase">{issue.kicker}</p>
      </div>
      <h3 className={cx('font-display font-bold text-[#1a120b]', compact ? 'mt-1.5 text-lg leading-tight' : 'mt-2 text-xl leading-tight')}>
        {issue.headline}
      </h3>
      {issue.body ? (
        <p className={cx('leading-snug text-[#2d2217]', compact ? 'mt-1 text-xs' : 'mt-1.5 text-sm')}>
          {issue.body}
        </p>
      ) : null}
    </>
  );
}

export function NewspaperCard({
  kicker,
  headline,
  body,
  compact = false,
  testId,
}: {
  kicker: string;
  headline: string;
  body?: string;
  compact?: boolean;
  testId?: string;
}) {
  return (
    <div className="relative mx-0.5 py-1" data-testid={testId}>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-1.5 inset-y-0.5 -rotate-[1.1deg] rounded-[4px] border border-[#b9a072]/70 bg-[#d5c198] shadow-md"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0.5 inset-y-0.5 rotate-[0.7deg] rounded-[4px] border border-[#c6b083]/80 bg-[#e6d6b5] shadow-md"
      />
      <article
        className={cx(
          'relative rounded-[4px] border border-[#c8b284] bg-gradient-to-b from-[#f6ecd7] via-[#eee0be] to-[#e2cea3] text-center text-[#1e160f] shadow-[0_14px_28px_-10px_rgba(0,0,0,0.85)]',
          compact ? 'px-3.5 py-2.5' : 'px-4 py-3.5',
        )}
      >
        <PaperBody issue={{ id: 'single', kicker, headline, body }} compact={compact} />
      </article>
    </div>
  );
}

interface TuckState {
  issue: NewspaperIssue;
  /** -1 — лист уходит влево; +1 — вправо. */
  dir: 1 | -1;
  phase: 'out' | 'under';
}

/**
 * Стопка газетных выпусков (самый свежий сверху).
 * При свайпе под верхним листом проглядывает реальный следующий выпуск;
 * после порога верхний лист выезжает в сторону и подкладывается под низ стопки.
 */
export function NewspaperStack({
  issues,
  compact = false,
  testId,
}: {
  issues: readonly NewspaperIssue[];
  compact?: boolean;
  testId?: string;
}) {
  const { reduceMotion } = usePrefs();
  const [index, setIndex] = useState(0);
  const [tucking, setTucking] = useState<TuckState | null>(null);
  const timersRef = useRef<number[]>([]);
  const dragX = useMotionValue(0);

  // Физический отклик стопки при перетягивании верхнего листа
  const topRotate = useTransform(dragX, [-160, 0, 160], [-8.5, 0, 8.5]);
  const topLiftY = useTransform(dragX, [-160, 0, 160], [-8, 0, -8]);
  const dragProgress = useTransform(dragX, (v) => Math.min(1, Math.abs(v) / 140));
  const peekRotate = useTransform(dragProgress, [0, 1], [1.4, 0]);
  const peekScale = useTransform(dragProgress, [0, 1], [0.965, 1]);
  const peekY = useTransform(dragProgress, [0, 1], [4, 0]);

  const topId = issues[0]?.id ?? '';

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  }, []);

  useEffect(() => {
    clearTimers();
    setTucking(null);
    setIndex(0);
    dragX.set(0);
  }, [clearTimers, dragX, topId]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  if (issues.length === 0) return null;
  if (issues.length === 1) {
    const only = issues[0]!;
    return (
      <NewspaperCard
        kicker={only.kicker}
        headline={only.headline}
        body={only.body}
        compact={compact}
        testId={testId}
      />
    );
  }

  const safeIndex = index % issues.length;
  const active = issues[safeIndex]!;
  const nextIssue = issues[(safeIndex + 1) % issues.length]!;
  const showPeek = nextIssue.id !== active.id && nextIssue.id !== tucking?.issue.id;

  const flip = (delta: 1 | -1, swipeDir?: 1 | -1) => {
    const departing = active;
    const exitDir: 1 | -1 = swipeDir ?? (delta > 0 ? -1 : 1);
    playPaperRustle();
    dragX.set(0);
    setIndex((cur) => (cur + delta + issues.length) % issues.length);

    if (reduceMotion) return;

    clearTimers();
    setTucking({ issue: departing, dir: exitDir, phase: 'out' });
    const t1 = window.setTimeout(() => {
      setTucking((cur) => (cur && cur.issue.id === departing.id ? { ...cur, phase: 'under' } : cur));
    }, 165);
    const t2 = window.setTimeout(() => {
      setTucking((cur) => (cur && cur.issue.id === departing.id ? null : cur));
    }, 360);
    timersRef.current = [t1, t2];
  };

  const handleDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.x < -48 || info.velocity.x < -260) {
      flip(1, -1);
    } else if (info.offset.x > 48 || info.velocity.x > 260) {
      flip(-1, 1);
    } else {
      dragX.set(0);
    }
  };

  const paperClass = cx(
    'rounded-[4px] border border-[#c8b284] bg-gradient-to-b from-[#f6ecd7] via-[#eee0be] to-[#e2cea3] text-center text-[#1e160f]',
    compact ? 'px-3.5 pt-2.5 pb-2' : 'px-4 pt-3.5 pb-2.5',
  );

  return (
    <div className="-mx-4 overflow-x-clip px-4 py-2 select-none" data-testid={testId}>
      <div className="relative mx-0.5">
        {/* Нижний декоративный слой стопки */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-2 inset-y-1 z-0 -rotate-[2.1deg] rounded-[4px] border border-[#b09668]/75 bg-[#c9b386] shadow-md"
        />
        {issues.length >= 3 ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-1.5 inset-y-0.5 z-[1] rotate-[1.8deg] rounded-[4px] border border-[#bea577]/75 bg-[#d9c59d] shadow-md"
          />
        ) : null}

        {/* Уходящий лист, который выезжает вбок и подкладывается под низ стопки */}
        {tucking ? (
          <motion.div
            key={`tuck-${tucking.issue.id}-${tucking.dir}`}
            aria-hidden
            data-testid="newspaper-tucking"
            initial={{ x: 0, y: 0, rotate: 0, scale: 1, opacity: 1 }}
            animate={
              tucking.phase === 'out'
                ? { x: tucking.dir * 185, y: -12, rotate: tucking.dir * 9, scale: 0.97, opacity: 1 }
                : { x: 0, y: 6, rotate: -1.8, scale: 0.93, opacity: 0.55 }
            }
            transition={
              tucking.phase === 'out'
                ? { duration: 0.16, ease: [0.32, 0, 0.67, 0] }
                : { duration: 0.19, ease: [0.22, 1, 0.36, 1] }
            }
            className={cx(
              paperClass,
              'pointer-events-none absolute inset-0 overflow-hidden shadow-[0_18px_34px_-12px_rgba(0,0,0,0.85)]',
              tucking.phase === 'out' ? 'z-30' : 'z-[5]',
            )}
          >
            <PaperBody issue={tucking.issue} compact={compact} />
          </motion.div>
        ) : null}

        {/* Настоящий следующий выпуск под верхним листом — плавно выравнивается при свайпе */}
        {showPeek ? (
          <motion.div
            aria-hidden
            data-testid="newspaper-next"
            style={{
              rotate: reduceMotion ? 1.1 : peekRotate,
              scale: reduceMotion ? 0.975 : peekScale,
              y: reduceMotion ? 3 : peekY,
            }}
            className={cx(
              paperClass,
              'pointer-events-none absolute inset-0 z-10 overflow-hidden opacity-95 shadow-[0_10px_22px_-10px_rgba(0,0,0,0.75)]',
            )}
          >
            <PaperBody issue={nextIssue} compact={compact} />
          </motion.div>
        ) : null}

        {/* Верхний активный лист */}
        <motion.article
          key={active.id}
          data-testid="newspaper-active"
          drag={reduceMotion ? false : 'x'}
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.62}
          dragSnapToOrigin
          onDragEnd={handleDragEnd}
          style={{
            x: reduceMotion ? 0 : dragX,
            rotate: reduceMotion ? 0 : topRotate,
            y: reduceMotion ? 0 : topLiftY,
          }}
          initial={reduceMotion ? { opacity: 0 } : { scale: 0.975, y: 4, opacity: 0.94 }}
          animate={{ scale: 1, y: 0, opacity: 1 }}
          transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          className={cx(
            paperClass,
            'relative z-20 cursor-grab touch-pan-y shadow-[0_14px_28px_-10px_rgba(0,0,0,0.85)] active:cursor-grabbing',
          )}
        >
          <PaperBody issue={active} compact={compact} />
          <div
            className="mt-2.5 flex items-center justify-between border-t border-[#9a7d4a]/35 pt-1.5 text-[10px] font-semibold tracking-[0.14em] text-[#6a522c]/90 uppercase"
            data-testid="newspaper-stack-nav"
          >
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                flip(-1);
              }}
              aria-label="Предыдущий выпуск"
              className="flex h-6 w-7 items-center justify-center rounded border border-[#9a7d4a]/40 bg-[#e8d8b6]/70 text-sm leading-none text-[#4a381d] hover:bg-[#dec89b]"
            >
              ‹
            </button>
            <span className="px-1">
              {safeIndex + 1} / {issues.length}
              {active.dayLabel ? ` · ${active.dayLabel}` : ' · свайп'}
            </span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                flip(1);
              }}
              aria-label="Следующий выпуск"
              className="flex h-6 w-7 items-center justify-center rounded border border-[#9a7d4a]/40 bg-[#e8d8b6]/70 text-sm leading-none text-[#4a381d] hover:bg-[#dec89b]"
            >
              ›
            </button>
          </div>
        </motion.article>
      </div>
    </div>
  );
}
