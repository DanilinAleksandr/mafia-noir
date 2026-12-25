/**
 * Базовые элементы интерфейса. Все стили — через токены из styles.css.
 */
import { AnimatePresence, motion } from 'framer-motion';
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from 'react';
import { t } from '../i18n';
import { IconMinus, IconPlus, IconX } from './icons';

function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}
export { cx };

// ───────────────────────────── кнопки ─────────────────────────────

type ButtonTone = 'gold' | 'wine' | 'ghost' | 'quiet' | 'danger';

const TONES: Record<ButtonTone, string> = {
  gold: 'relative border border-[#f5e3b0]/70 bg-gradient-to-b from-[#efd898] via-[#d7b25a] to-[#b28931] text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.55),0_12px_28px_-12px_rgba(212,173,79,0.8)] before:pointer-events-none before:absolute before:inset-[3px] before:rounded-[8px] before:border before:border-white/35 hover:from-[#f5e2aa] hover:to-[#c1973b] disabled:border-white/10 disabled:from-ash disabled:via-ash disabled:to-ash disabled:text-faint disabled:shadow-none disabled:before:border-transparent',
  wine: 'relative border border-gold-300/50 bg-gradient-to-b from-[#962138] via-[#711326] to-[#4c0b19] text-paper shadow-[inset_0_1px_0_rgba(255,215,215,0.22),0_12px_28px_-12px_rgba(122,22,40,0.92)] before:pointer-events-none before:absolute before:inset-[3px] before:rounded-[8px] before:border before:border-gold-200/20 hover:from-[#a82741] hover:to-[#5e0f20] disabled:border-white/10 disabled:from-ash disabled:via-ash disabled:to-ash disabled:text-faint disabled:shadow-none disabled:before:border-transparent',
  ghost: 'relative border border-gold-400/45 bg-gradient-to-b from-[#231e19]/90 to-[#141214]/95 text-gold-200 shadow-[inset_0_1px_0_rgba(241,223,168,0.12)] before:pointer-events-none before:absolute before:inset-[3px] before:rounded-[8px] before:border before:border-gold-400/15 hover:border-gold-300/70 hover:bg-gold-400/12 disabled:opacity-40',
  quiet: 'border border-white/14 bg-gradient-to-b from-[#221f25]/92 to-[#161419]/95 text-paper/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] hover:border-gold-400/40 hover:text-paper disabled:opacity-40',
  danger: 'border border-danger/55 bg-danger/14 text-danger hover:bg-danger/22 disabled:opacity-40',
};

export function Button({
  tone = 'gold',
  size = 'md',
  block = false,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: ButtonTone; size?: 'sm' | 'md' | 'lg'; block?: boolean }) {
  const sizes = { sm: 'h-9 px-3.5 text-sm rounded-[10px]', md: 'h-12 px-5 text-[15px] rounded-[12px]', lg: 'h-13.5 px-6 text-base rounded-[12px]' };
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-2 font-semibold tracking-wide transition active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100',
        sizes[size],
        TONES[tone],
        block && 'w-full',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function IconButton({
  label,
  children,
  className,
  badge,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; badge?: number }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cx(
        'relative inline-flex h-10 w-10 items-center justify-center rounded-full text-gold-300/90 transition hover:bg-gold-400/10 hover:text-gold-200 active:scale-95',
        className,
      )}
    >
      {children}
      {badge ? (
        <span className="absolute -top-0.5 -right-0.5 min-w-4.5 rounded-full bg-wine-400 px-1 text-center text-[10px] leading-4.5 font-bold text-paper">
          {badge}
        </span>
      ) : null}
    </button>
  );
}

// ───────────────────────────── поля ─────────────────────────────

export function Field({
  label,
  hint,
  error,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null }) {
  const id = useId();
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1.5 block text-xs font-semibold tracking-[0.14em] text-muted uppercase">{label}</span>
      <input
        id={id}
        {...rest}
        className={cx(
          'h-13 w-full rounded-xl border bg-black/50 px-4 text-[17px] text-paper placeholder:text-faint outline-none transition focus:border-gold-400/75 focus:bg-black/65 focus:shadow-[0_0_0_3px_rgba(212,173,79,0.12)]',
          error ? 'border-danger/70' : 'border-white/10',
          rest.className,
        )}
      />
      {error ? (
        <span role="alert" className="mt-1.5 block text-sm text-danger">
          {error}
        </span>
      ) : hint ? (
        <span className="mt-1.5 block text-xs text-faint">{hint}</span>
      ) : null}
    </label>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 py-2.5 text-left disabled:opacity-50"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] text-paper">{label}</span>
        {description ? <span className="mt-0.5 block text-xs leading-snug text-muted">{description}</span> : null}
      </span>
      <span
        className={cx(
          'relative mt-0.5 h-7 w-12 shrink-0 rounded-full border transition',
          checked ? 'border-gold-300/60 bg-gradient-to-r from-[#b8913a] to-[#e5c878]' : 'border-white/15 bg-white/8',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 h-[22px] w-[22px] rounded-full shadow transition-all',
            checked ? 'left-[22px] bg-[#faf0d7] shadow-[0_1px_4px_rgba(0,0,0,0.5)]' : 'left-0.5 bg-muted',
          )}
        />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-xl border border-gold-400/22 bg-black/45 p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cx(
            'h-10 flex-1 rounded-[9px] px-2 text-sm font-semibold transition disabled:opacity-50',
            value === option.value
              ? 'bg-gradient-to-b from-[#ebd290] to-[#bf963f] text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]'
              : 'text-muted hover:text-paper',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({
  value,
  min,
  max,
  onChange,
  format,
  disabled,
  label,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-xl border border-gold-400/28 bg-black/45 p-0.5" aria-label={label}>
      <button
        type="button"
        aria-label={`${label}: меньше`}
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-paper/80 hover:bg-white/10 disabled:opacity-30"
      >
        <IconMinus size={16} />
      </button>
      <span className="min-w-9 text-center text-sm font-semibold tabular-nums">{format ? format(value) : value}</span>
      <button
        type="button"
        aria-label={`${label}: больше`}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-paper/80 hover:bg-white/10 disabled:opacity-30"
      >
        <IconPlus size={16} />
      </button>
    </div>
  );
}

// ───────────────────────────── оформление ─────────────────────────────

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx('panel p-4', className)}>{children}</section>;
}

export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-2.5 flex items-center gap-2">
      <h2 className="shrink-0 whitespace-nowrap text-xs font-bold tracking-[0.2em] text-gold-300/95 uppercase">{children}</h2>
      <span className="h-px min-w-2 flex-1 bg-gradient-to-r from-gold-400/35 to-transparent" aria-hidden />
      {aside ? <div className="shrink-0 whitespace-nowrap">{aside}</div> : null}
    </div>
  );
}

export function Ornament({ className }: { className?: string }) {
  return (
    <div className={cx('flex items-center gap-3 text-gold-400/70', className)} aria-hidden>
      <span className="hairline flex-1" />
      <svg width="14" height="14" viewBox="0 0 14 14">
        <path d="M7 0l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="currentColor" />
      </svg>
      <span className="hairline flex-1" />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label={t.common.loading}
      className={cx('inline-block h-5 w-5 animate-spin rounded-full border-2 border-gold-400/30 border-t-gold-300', className)}
    />
  );
}

/** Полоса прогресса «сходили X из Y». */
export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div className="rounded-xl border border-gold-400/20 bg-black/55 px-3.5 py-2.5 backdrop-blur-sm">
      <div className="mb-1.5 flex justify-between text-xs text-paper/85">
        <span>{label}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/12">
        <motion.div
          className="h-full rounded-full bg-gradient-to-r from-[#b8913a] via-[#d7b25a] to-[#f1dfa8]"
          initial={false}
          animate={{ width: `${share * 100}%` }}
          transition={{ duration: 0.5 }}
        />
      </div>
    </div>
  );
}

// ───────────────────────────── листы и диалоги ─────────────────────────────

/** Нижний лист на весь экран (мобильный паттерн). */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'md' | 'lg';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div className="fixed inset-0 z-40 flex flex-col" initial={{ opacity: 1 }} exit={{ opacity: 1 }}>
          <motion.div
            className="absolute inset-0 bg-black/70 backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={typeof title === 'string' ? title : undefined}
            className={cx(
              'relative mt-auto flex max-h-[92dvh] w-full flex-col rounded-t-[28px] border-t border-gold-400/35 bg-gradient-to-b from-[#1a1614] to-[#0f0d10] shadow-[0_-20px_60px_-20px_black] sm:mx-auto lg:my-auto lg:max-h-[88dvh] lg:rounded-[28px] lg:border',
              size === 'lg' ? 'sm:max-w-xl lg:max-w-4xl' : 'sm:max-w-lg lg:max-w-xl',
            )}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 320 }}
          >
            <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/20 lg:hidden" />
            <header className="flex items-center justify-between gap-2 px-5 pt-3 pb-2 lg:pt-4">
              <h2 className="gold-text font-display text-2xl">{title}</h2>
              <IconButton label={t.common.close} onClick={onClose}>
                <IconX />
              </IconButton>
            </header>
            <Ornament className="px-5 pb-2" />
            <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
            {footer ? <div className="safe-bottom border-t border-white/8 px-5 pt-3">{footer}</div> : <div className="safe-bottom lg:pb-2" />}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** Подтверждение действия. */
export function useConfirm(): [ReactNode, (text: string, action: () => void, tone?: 'danger' | 'gold') => void] {
  const [state, setState] = useState<{ text: string; action: () => void; tone: 'danger' | 'gold' } | null>(null);
  const node = (
    <AnimatePresence>
      {state ? (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            className="panel w-full max-w-sm bg-coal p-5"
            initial={{ y: 30, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 30, opacity: 0 }}
          >
            <p className="mb-5 text-[17px] leading-snug">{state.text}</p>
            <div className="flex gap-3">
              <Button tone="quiet" block onClick={() => setState(null)}>
                {t.common.cancel}
              </Button>
              <Button
                tone={state.tone === 'danger' ? 'wine' : 'gold'}
                block
                onClick={() => {
                  state.action();
                  setState(null);
                }}
              >
                {t.common.confirm}
              </Button>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
  return [node, (text, action, tone = 'danger') => setState({ text, action, tone })];
}

/** Всплывающее сообщение внизу экрана. */
export function ToastView({ toast }: { toast: { id: number; text: string; tone: 'info' | 'error' | 'success' } | null }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4">
      <AnimatePresence>
        {toast ? (
          <motion.div
            key={toast.id}
            role="status"
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            className={cx(
              'max-w-sm rounded-2xl border px-4 py-3 text-sm shadow-xl backdrop-blur',
              toast.tone === 'error' && 'border-danger/40 bg-wine-900/90 text-paper',
              toast.tone === 'success' && 'border-ok/40 bg-black/85 text-paper',
              toast.tone === 'info' && 'border-white/15 bg-black/85 text-paper',
            )}
          >
            {toast.text}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
