/**
 * Эффект голограммы для карточки: наклон за пальцем и за гироскопом (если доступен), блик,
 * радужная «плёнка» и параллакс слоёв (`.holo-layer` с --depth). Всё — transform и opacity.
 * Без ввода карточка медленно «дышит», чтобы голограмма жила и на скриншоте.
 */
import { motion, useMotionTemplate, useMotionValue, useMotionValueEvent, useSpring, useTransform } from 'framer-motion';
import { type ReactNode, useEffect, useRef } from 'react';
import { cx } from './ui';

const MAX_X = 12;
const MAX_Y = 9;

export function HoloCard({
  children,
  width,
  disabled = false,
  locked = false,
  idle = true,
  tilt,
  className,
}: {
  children: ReactNode;
  width: number;
  disabled?: boolean;
  /** Держать карту строго ровно (0°) во время переворота/укладки. */
  locked?: boolean;
  /** Медленное покачивание без ввода. */
  idle?: boolean;
  /** Принудительный наклон (−1…1), например для превью и тестов. */
  tilt?: { x: number; y: number } | null;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const tx = useMotionValue(tilt?.x ?? 0);
  const ty = useMotionValue(tilt?.y ?? 0);
  const sx = useSpring(tx, { stiffness: 140, damping: 16, mass: 0.6 });
  const sy = useSpring(ty, { stiffness: 140, damping: 16, mass: 0.6 });
  const rotateY = useTransform(sx, (v) => v * MAX_X);
  const rotateX = useTransform(sy, (v) => -v * MAX_Y);
  const glareX = useTransform(sx, (v) => `${50 + v * 45}%`);
  const glareY = useTransform(sy, (v) => `${40 + v * 45}%`);
  const foilShift = useTransform(sx, (v) => `${50 + v * 60}%`);
  const glare = useMotionTemplate`radial-gradient(60% 45% at ${glareX} ${glareY}, rgba(255,255,255,0.38), rgba(255,255,255,0) 70%)`;
  const foil = useMotionTemplate`linear-gradient(115deg, transparent 38%, rgba(255,120,180,0.5) 44%, rgba(255,230,140,0.5) 48%, rgba(120,255,210,0.5) 52%, rgba(120,160,255,0.5) 56%, transparent 62%) ${foilShift} 50% / 260% 260%`;

  const syncVars = (x: number, y: number) => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--tilt-x', x.toFixed(3));
    el.style.setProperty('--tilt-y', y.toFixed(3));
    el.style.setProperty('--glare-x', `${(50 + x * 52).toFixed(1)}%`);
    el.style.setProperty('--glare-y', `${(42 + y * 48).toFixed(1)}%`);
    el.style.setProperty('--foil-x', `${(50 + x * 75).toFixed(1)}%`);
    el.style.setProperty('--tilt-mag', Math.min(1, Math.hypot(x, y)).toFixed(3));
  };

  // параллакс и блик слоёв: CSS-переменные для .holo-layer и .char-glare-* внутри
  useMotionValueEvent(sx, 'change', (v) => syncVars(v, sy.get()));
  useMotionValueEvent(sy, 'change', (v) => syncVars(sx.get(), v));

  useEffect(() => {
    if (!tilt) {
      syncVars(sx.get(), sy.get());
      return;
    }
    tx.jump(tilt.x);
    ty.jump(tilt.y);
    sx.jump(tilt.x);
    sy.jump(tilt.y);
    syncVars(tilt.x, tilt.y);
  }, [tilt, tx, ty, sx, sy]);

  const input = useRef<'none' | 'pointer' | 'gyro'>('none');
  const gyroBaseRef = useRef<{ beta: number; gamma: number } | null>(null);

  useEffect(() => {
    if (locked) {
      input.current = 'none';
      gyroBaseRef.current = null;
      tx.set(0);
      ty.set(0);
      syncVars(0, 0);
    }
  }, [locked, tx, ty]);

  // гироскоп
  useEffect(() => {
    if (disabled || locked || tilt) return;
    gyroBaseRef.current = null;
    const onOrient = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null || input.current === 'pointer') return;
      gyroBaseRef.current ??= { beta: event.beta, gamma: event.gamma };
      input.current = 'gyro';
      tx.set(Math.max(-1, Math.min(1, (event.gamma - gyroBaseRef.current.gamma) / 35)));
      ty.set(Math.max(-1, Math.min(1, (event.beta - gyroBaseRef.current.beta) / 35)));
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [disabled, locked, tilt, tx, ty]);

  // «дыхание» без ввода
  useEffect(() => {
    if (disabled || locked || !idle || tilt) return;
    let frame = 0;
    const start = performance.now();
    const loop = (now: number) => {
      if (input.current === 'none') {
        const s = (now - start) / 1000;
        tx.set(Math.sin(s * 0.7) * 0.18);
        ty.set(Math.sin(s * 0.9 + 1) * 0.12);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [disabled, locked, idle, tilt, tx, ty]);

  const onPointer = (event: React.PointerEvent) => {
    if (disabled || locked || tilt) return;
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    input.current = 'pointer';
    tx.set(Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1)));
    ty.set(Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1)));
  };
  const onLeave = () => {
    if (locked || tilt || input.current !== 'pointer') return;
    input.current = 'none';
    tx.set(0);
    ty.set(0);
  };
  const askGyro = () => {
    // iOS разрешает гироскоп только после жеста пользователя
    const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined;
    if (D?.requestPermission) void D.requestPermission().catch(() => undefined);
  };

  return (
    <div className={cx('relative', className)} style={{ width, height: width * 1.5, perspective: 900 }}>
      <motion.div
        ref={ref}
        className="holo-card relative h-full w-full"
        style={{ rotateX: disabled ? 0 : rotateX, rotateY: disabled ? 0 : rotateY, transformStyle: 'preserve-3d' }}
        onPointerMove={onPointer}
        onPointerDown={(e) => {
          askGyro();
          onPointer(e);
        }}
        onPointerLeave={onLeave}
        onPointerUp={onLeave}
      >
        {children}
        {!disabled ? (
          <>
            <motion.div
              aria-hidden
              className="holo-surface-glare pointer-events-none absolute inset-0 overflow-hidden mix-blend-screen"
              style={{ borderRadius: Math.max(8, width * 0.08), background: foil, opacity: 0.14 }}
            />
            <motion.div
              aria-hidden
              className="holo-surface-glare pointer-events-none absolute inset-0 overflow-hidden mix-blend-soft-light"
              style={{ borderRadius: Math.max(8, width * 0.08), background: glare }}
            />
          </>
        ) : null}
      </motion.div>
    </div>
  );
}
