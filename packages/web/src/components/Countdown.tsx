/**
 * Обратный отсчёт до конца стадии — по часам сервера (deadline − serverTime), а не по часам телефона.
 */
import { useEffect, useState } from 'react';
import { IconHourglass } from './icons';
import { cx } from './ui';

export function useNow(intervalMs = 500, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, active]);
  return now;
}

export function secondsLeft(deadline: number, clockOffset: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - (now + clockOffset)) / 1000));
}

export function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function Countdown({ deadline, clockOffset, className }: { deadline: number | null; clockOffset: number; className?: string }) {
  const now = useNow(500, deadline !== null);
  if (deadline === null) return null;
  const left = secondsLeft(deadline, clockOffset, now);
  return (
    <span
      role="timer"
      className={cx(
        'inline-flex items-center gap-1.5 rounded-xl border bg-black/75 px-3 py-1 text-sm font-semibold tabular-nums shadow-[0_4px_18px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(247,232,188,0.16)] backdrop-blur-sm',
        left <= 10 ? 'border-danger/60 text-danger' : 'border-gold-400/40 text-gold-200',
        className,
      )}
    >
      <IconHourglass size={14} />
      {formatClock(left)}
    </span>
  );
}
