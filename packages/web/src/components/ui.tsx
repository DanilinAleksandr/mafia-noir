/**
 * Базовые элементы интерфейса. Все стили — через токены из styles.css.
 */
import { AnimatePresence, motion } from 'framer-motion';
import {
  Component,
  type ButtonHTMLAttributes,
  type ErrorInfo,
  type InputHTMLAttributes,
  type ReactNode,
  useEffect,
  useId,
  useRef,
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
  gold: 'btn-noir-gold',
  wine: 'btn-noir-wine',
  ghost: 'btn-noir-ghost',
  quiet: 'btn-noir-quiet',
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
  rightIcon,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null; rightIcon?: ReactNode }) {
  const id = useId();
  return (
    <label htmlFor={id} className="block">
      <span className="mb-1.5 block text-xs font-semibold tracking-[0.14em] text-muted uppercase">{label}</span>
      <div className="relative">
        <input
          id={id}
          {...rest}
          className={cx(
            'h-13 w-full rounded-xl border bg-black/50 px-4 text-[17px] text-paper placeholder:text-faint outline-none transition focus:border-gold-400/75 focus:bg-black/65 focus:shadow-[0_0_0_3px_rgba(212,173,79,0.12)]',
            Boolean(rightIcon) && 'pr-11',
            error ? 'border-danger/70' : 'border-white/10',
            rest.className,
          )}
        />
        {rightIcon ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-gold-300/65"
          >
            {rightIcon}
          </span>
        ) : null}
      </div>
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
          checked
            ? 'border-[#f4e4b8]/75 bg-gradient-to-r from-[#a88240] via-[#d7ba74] to-[#e9d59f] shadow-[inset_0_1px_2px_rgba(74,48,12,0.45),0_0_14px_-4px_rgba(212,173,79,0.55)]'
            : 'border-white/16 bg-white/8 shadow-[inset_0_1px_2px_rgba(0,0,0,0.65)]',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 h-[22px] w-[22px] rounded-full transition-all',
            checked
              ? 'left-[22px] shadow-[inset_0_1px_1px_rgba(255,255,255,0.85),0_2px_5px_rgba(0,0,0,0.6)]'
              : 'left-0.5 shadow-[inset_0_1px_1px_rgba(255,255,255,0.22),0_1px_4px_rgba(0,0,0,0.6)]',
          )}
          style={
            checked
              ? { background: 'radial-gradient(circle at 35% 30%, #fffaf0 0%, #f1dfb2 55%, #b8914a 100%)' }
              : { background: 'radial-gradient(circle at 35% 30%, #8e8579 0%, #5c554c 65%, #3d3833 100%)' }
          }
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
            'min-h-10 flex-1 rounded-[9px] px-2 py-1.5 text-sm leading-tight font-semibold transition disabled:opacity-50',
            value === option.value
              ? 'btn-noir-gold'
              : 'border border-transparent text-muted hover:text-paper',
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

export function CenteredTitle({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h2
      className={cx(
        'mb-3 flex items-center justify-center gap-2 text-center text-[11px] font-bold tracking-[0.2em] text-gold-300/95 uppercase',
        className,
      )}
    >
      <span className="h-px flex-1 bg-gradient-to-r from-transparent to-gold-400/45" aria-hidden />
      <span className="shrink-0 text-[10px] text-gold-300/80" aria-hidden>◇</span>
      <span className="shrink-0">{children}</span>
      <span className="shrink-0 text-[10px] text-gold-300/80" aria-hidden>◇</span>
      <span className="h-px flex-1 bg-gradient-to-l from-transparent to-gold-400/45" aria-hidden />
    </h2>
  );
}

export function Ornament({ className }: { className?: string }) {
  return (
    <div className={cx('flex items-center gap-2 text-gold-300/80', className)} aria-hidden>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent via-gold-400/55 to-gold-300/75" />
      <svg width="36" height="16" viewBox="0 0 36 16" fill="none" className="shrink-0">
        <path d="M0 8h8M28 8h8" stroke="currentColor" strokeWidth="1" strokeOpacity="0.65" />
        <path d="M18 1.5L24.5 8L18 14.5L11.5 8L18 1.5Z" stroke="currentColor" strokeWidth="1.2" />
        <path d="M18 4.8L21.2 8L18 11.2L14.8 8L18 4.8Z" fill="currentColor" fillOpacity="0.85" />
        <path d="M10.5 8L8.5 6L6.5 8L8.5 10L10.5 8Z" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.7" />
        <path d="M29.5 8L27.5 6L25.5 8L27.5 10L29.5 8Z" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.7" />
      </svg>
      <span className="h-px flex-1 bg-gradient-to-l from-transparent via-gold-400/55 to-gold-300/75" />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  const hasSize = Boolean(className && /\b(h-|w-|size-)/.test(className));
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      role="status"
      aria-label={t.common.loading}
      className={cx('inline-block shrink-0 animate-spin', !hasSize && 'h-5 w-5', className)}
    >
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="2.5" className="text-gold-400/25" />
      <circle
        cx="12"
        cy="12"
        r="9.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray="44 60"
        strokeDashoffset="14"
        className="text-gold-300"
      />
    </svg>
  );
}

export class LocalErrorBoundary extends Component<
  { children: ReactNode; onClose?: () => void; onError?: () => void; resetKey?: unknown; title?: string; overlay?: boolean },
  { hasError: boolean; prevResetKey: unknown }
> {
  override state = { hasError: false, prevResetKey: this.props.resetKey };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  static getDerivedStateFromProps(
    props: { resetKey?: unknown },
    state: { hasError: boolean; prevResetKey: unknown },
  ): { hasError: boolean; prevResetKey: unknown } | null {
    if (props.resetKey !== state.prevResetKey) {
      return { hasError: false, prevResetKey: props.resetKey };
    }
    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Ошибка загрузки блока:', error, info);
    this.props.onError?.();
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      const card = (
        <div
          role="alert"
          className="mx-auto my-4 w-full max-w-sm space-y-3 rounded-2xl border border-gold-400/25 bg-[#120f15]/95 p-5 text-center shadow-xl"
        >
          <p className="gold-text font-display text-lg font-bold">{this.props.title ?? 'Не удалось загрузить экран'}</p>
          <p className="text-xs text-muted">Проверьте интернет и попробуйте снова.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button tone="gold" size="sm" onClick={() => window.location.reload()}>
              Обновить страницу
            </Button>
            {this.props.onClose ? (
              <Button tone="quiet" size="sm" onClick={this.props.onClose}>
                {t.common.close}
              </Button>
            ) : null}
          </div>
        </div>
      );
      if (this.props.overlay) {
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 backdrop-blur-sm">
            {card}
          </div>
        );
      }
      return card;
    }
    return this.props.children;
  }
}

/** Полоса прогресса «сходили X из Y». */
export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div className="rounded-xl border border-gold-400/24 bg-black/58 px-3.5 py-2.5 backdrop-blur-sm">
      <div className="mb-1.5 text-center text-xs font-medium tracking-wide text-paper/90">
        <span>{label}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full border border-white/8 bg-white/10">
        <motion.div
          className="h-full rounded-full bg-gradient-to-r from-[#b59150] via-[#ead7a3] to-[#f7e8be] shadow-[0_0_12px_rgba(229,200,120,0.55)]"
          initial={false}
          animate={{ width: `${share * 100}%` }}
          transition={{ duration: 0.5 }}
        />
      </div>
    </div>
  );
}

// ───────────────────────────── блокировка скролла фона ─────────────────────────────

let scrollLockCount = 0;
let prevBodyOverflow = '';

export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    if (scrollLockCount === 0) {
      prevBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    scrollLockCount += 1;
    return () => {
      scrollLockCount = Math.max(0, scrollLockCount - 1);
      if (scrollLockCount === 0) document.body.style.overflow = prevBodyOverflow;
    };
  }, [active]);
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
  useBodyScrollLock(open);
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
  const firedRef = useRef(false);
  useBodyScrollLock(Boolean(state));
  useEffect(() => {
    if (!state) return;
    firedRef.current = false;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setState(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state]);
  const node = (
    <AnimatePresence>
      {state ? (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setState(null)}
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            className="panel w-full max-w-sm bg-coal p-5"
            initial={{ y: 30, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 30, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
          >
            <p className="mb-5 text-[17px] leading-snug">{state.text}</p>
            <div className="flex flex-wrap gap-2.5 sm:flex-nowrap sm:gap-3">
              <Button
                tone="quiet"
                onClick={() => setState(null)}
                className="min-w-0 flex-1 basis-[110px] px-3 text-sm sm:px-5 sm:text-[15px]"
              >
                {t.common.cancel}
              </Button>
              <Button
                tone={state.tone === 'danger' ? 'wine' : 'gold'}
                className="min-w-0 flex-1 basis-[110px] px-3 text-sm sm:px-5 sm:text-[15px]"
                onClick={() => {
                  if (firedRef.current) return;
                  firedRef.current = true;
                  const fn = state.action;
                  setState(null);
                  fn();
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
