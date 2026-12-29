/**
 * Газетная карточка выпуска в виде стопки винтажных листов.
 * Поддерживает листание прошлых выпусков свайпом вбок и кнопками `‹ / ›`.
 */
import { AnimatePresence, motion, type PanInfo } from 'framer-motion';
import { useEffect, useState } from 'react';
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

let sfxMod: typeof import('../scenes/audio/sfx') | null = null;
let sfxPromise: Promise<typeof import('../scenes/audio/sfx') | null> | null = null;

function warmSfx(): Promise<typeof import('../scenes/audio/sfx') | null> {
  if (sfxMod) return Promise.resolve(sfxMod);
  if (!sfxPromise) {
    sfxPromise = import('../scenes/audio/sfx')
      .then((m) => {
        sfxMod = m;
        return m;
      })
      .catch(() => {
        sfxPromise = null;
        return null;
      });
  }
  return sfxPromise;
}

function playPaperRustle(): void {
  vibrate('tap');
  if (sfxMod) {
    sfxMod.sfx.play('paper');
    return;
  }
  void warmSfx().then((m) => m?.sfx.play('paper'));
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
        <div className="border-y border-[#9a7d4a]/55 py-1">
          <p className="text-[10px] font-bold tracking-[0.24em] text-[#6a522c] uppercase">{kicker}</p>
        </div>
        <h3 className={cx('font-display font-bold text-[#1a120b]', compact ? 'mt-1.5 text-lg leading-tight' : 'mt-2 text-xl leading-tight')}>
          {headline}
        </h3>
        {body ? (
          <p className={cx('leading-snug text-[#2d2217]', compact ? 'mt-1 text-xs' : 'mt-1.5 text-sm')}>
            {body}
          </p>
        ) : null}
      </article>
    </div>
  );
}

/**
 * Стопка газетных выпусков (самый свежий сверху).
 * Свайп вбок или клик по стрелкам перекладывает верхний лист под низ стопки.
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
  const [direction, setDirection] = useState<1 | -1>(1);
  const topId = issues[0]?.id ?? '';

  useEffect(() => {
    setIndex(0);
    setDirection(1);
  }, [topId]);

  useEffect(() => {
    if (issues.length > 1) void warmSfx();
  }, [issues.length]);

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

  const step = (delta: 1 | -1) => {
    playPaperRustle();
    setDirection(delta);
    setIndex((cur) => (cur + delta + issues.length) % issues.length);
  };

  const handleDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    const absX = Math.abs(info.offset.x);
    const absY = Math.abs(info.offset.y);
    if (absX <= absY) return;
    if (info.offset.x < -50 || (info.velocity.x < -300 && absX >= 24)) step(1);
    else if (info.offset.x > 50 || (info.velocity.x > 300 && absX >= 24)) step(-1);
  };

  const variants = {
    enter: (dir: 1 | -1) =>
      reduceMotion
        ? { opacity: 0 }
        : { x: dir > 0 ? 48 : -48, opacity: 0, rotate: dir > 0 ? 2 : -2 },
    center: { x: 0, opacity: 1, rotate: 0 },
    exit: (dir: 1 | -1) =>
      reduceMotion
        ? { opacity: 0 }
        : { x: dir > 0 ? -90 : 90, opacity: 0, rotate: dir > 0 ? -3.5 : 3.5 },
  };

  return (
    <div className="relative mx-0.5 py-1 select-none" data-testid={testId}>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-2 inset-y-0.5 -rotate-[1.6deg] rounded-[4px] border border-[#b9a072]/70 bg-[#c9b386] shadow-md"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-1 inset-y-0.5 rotate-[1deg] rounded-[4px] border border-[#c6b083]/80 bg-[#e6d6b5] shadow-md"
      />
      <div className="relative -mx-2 overflow-x-clip px-2 py-1">
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.article
            key={active.id}
            data-testid="newspaper-active"
            custom={direction}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
            drag="x"
            dragDirectionLock
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.4}
            onDragEnd={handleDragEnd}
            transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] }}
            className={cx(
              'relative cursor-grab touch-pan-y rounded-[4px] border border-[#c8b284] bg-gradient-to-b from-[#f6ecd7] via-[#eee0be] to-[#e2cea3] text-center text-[#1e160f] shadow-[0_14px_28px_-10px_rgba(0,0,0,0.85)] active:cursor-grabbing',
              compact ? 'px-3.5 pt-2.5 pb-2' : 'px-4 pt-3.5 pb-2.5',
            )}
          >
            <div className="border-y border-[#9a7d4a]/55 py-1">
              <p className="text-[10px] font-bold tracking-[0.24em] text-[#6a522c] uppercase">{active.kicker}</p>
            </div>
            <h3 className={cx('font-display font-bold text-[#1a120b]', compact ? 'mt-1.5 text-lg leading-tight' : 'mt-2 text-xl leading-tight')}>
              {active.headline}
            </h3>
            {active.body ? (
              <p className={cx('leading-snug text-[#2d2217]', compact ? 'mt-1 text-xs' : 'mt-1.5 text-sm')}>
                {active.body}
              </p>
            ) : null}
            <div
              className="mt-2.5 flex items-center justify-between border-t border-[#9a7d4a]/35 pt-1.5 text-[10px] font-semibold tracking-[0.14em] text-[#6a522c]/90 uppercase"
              data-testid="newspaper-stack-nav"
            >
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  step(-1);
                }}
                aria-label="Предыдущий выпуск"
                className="flex h-9 w-9 items-center justify-center rounded border border-[#9a7d4a]/40 bg-[#e8d8b6]/70 text-base leading-none text-[#4a381d] hover:bg-[#dec89b]"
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
                  step(1);
                }}
                aria-label="Следующий выпуск"
                className="flex h-9 w-9 items-center justify-center rounded border border-[#9a7d4a]/40 bg-[#e8d8b6]/70 text-base leading-none text-[#4a381d] hover:bg-[#dec89b]"
              >
                ›
              </button>
            </div>
          </motion.article>
        </AnimatePresence>
      </div>
    </div>
  );
}
