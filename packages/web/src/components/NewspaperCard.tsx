/**
 * Газетная карточка «Экстренный выпуск» в виде стопки винтажных листов.
 */
import { cx } from './ui';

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
