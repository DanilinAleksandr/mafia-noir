/**
 * Кинорежим v2: эффекты происходят прямо поверх поднятой вертикальной карточки персонажа.
 * Реквизит (шприц, нож, брызги/искры/пластырь) живёт в отдельном верхнем overlay вне preserve-3d,
 * чтобы на мобильных браузерах (iOS Safari / Android) никогда не исчезал и не обрезался.
 */
import type { RoleId, Team } from '@mafia/engine';
import { motion } from 'framer-motion';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import knifeUrl from '../../assets/cinema/knife.webp';
import syringeUrl from '../../assets/cinema/syringe.webp';
import { RoleCard } from '../../components/RoleCard';
import { vibrate } from '../../settings/haptics';
import { sfx } from '../audio/sfx';

export type CinemaEffect = 'mafia' | 'maniac' | 'doctor' | 'poisoner' | 'arsonist';

export const CINEMA_EFFECTS: readonly { id: CinemaEffect; label: string; caption: string }[] = [
  { id: 'mafia', label: 'Мафия', caption: '5 выстрелов: плечи, грудь и контрольный в лоб' },
  { id: 'maniac', label: 'Маньяк', caption: '3 удара выкидухой с хрустом: сердце и живот' },
  { id: 'doctor', label: 'Доктор', caption: 'Укол шприцем, исцеление и пластырь' },
  { id: 'poisoner', label: 'Отравитель', caption: 'Кипящая кислота разъедает и стекает по карте' },
  { id: 'arsonist', label: 'Поджигатель', caption: 'Бензин и медленное органическое тление карты' },
];

/** 5 размашистых точек выстрелов Мафии: плечо, грудь, живот, второе плечо, контрольный в лоб. */
const BULLET_SHOTS = [
  { x: 24, y: 60, scale: 0.95, rotate: -18, rx: 8, ry: -11, at: 320 },
  { x: 74, y: 49, scale: 1.05, rotate: 24, rx: -5, ry: 12, at: 540 },
  { x: 41, y: 77, scale: 0.92, rotate: -34, rx: 10, ry: -5, at: 760 },
  { x: 76, y: 31, scale: 0.98, rotate: 14, rx: -9, ry: 11, at: 1000 },
  { x: 50, y: 22, scale: 1.15, rotate: -8, rx: -15, ry: 0, at: 1320 },
] as const;

/** 3 ножевых удара Маньяка: сердце + два удара в живот. */
const STAB_STRIKES = [
  { x: 55, y: 45, angle: -8, len: 28, at: 420 },
  { x: 39, y: 67, angle: 14, len: 24, at: 960 },
  { x: 58, y: 74, angle: -15, len: 26, at: 1460 },
] as const;

/** 7 кислотных подтёков Отравителя. */
const ACID_STREAKS = [
  { left: 16, width: 11, maxH: 250, delay: 0.12, dur: 1.75 },
  { left: 29, width: 15, maxH: 310, delay: 0.04, dur: 1.55 },
  { left: 42, width: 9, maxH: 220, delay: 0.34, dur: 1.65 },
  { left: 53, width: 17, maxH: 340, delay: 0.18, dur: 1.48 },
  { left: 66, width: 12, maxH: 275, delay: 0.28, dur: 1.7 },
  { left: 77, width: 14, maxH: 295, delay: 0.09, dur: 1.6 },
  { left: 86, width: 8, maxH: 210, delay: 0.42, dur: 1.8 },
] as const;

const ACID_BUBBLES = [
  { left: 30, top: 26, size: 11, delay: 0.45 },
  { left: 55, top: 38, size: 14, delay: 0.65 },
  { left: 67, top: 52, size: 10, delay: 0.85 },
  { left: 51, top: 68, size: 13, delay: 1.05 },
  { left: 28, top: 58, size: 9, delay: 0.92 },
  { left: 76, top: 44, size: 11, delay: 1.15 },
] as const;

function BulletHoleMark({ x, y, scale, rotate, smoke }: { x: number; y: number; scale: number; rotate: number; smoke: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <motion.div
      initial={{ scale: 0.2, opacity: 0 }}
      animate={{ scale, opacity: 1 }}
      transition={{ duration: 0.07, ease: 'easeOut' }}
      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      {/* Разлёт горячих искр при ударе пули */}
      {[0, 55, 115, 175, 235, 295].map((deg, idx) => {
        const rad = ((deg + rotate) * Math.PI) / 180;
        const dist = 24 + (idx % 3) * 12;
        return (
          <motion.span
            key={deg}
            initial={{ x: 0, y: 0, opacity: 1, scale: 1.1 }}
            animate={{ x: Math.cos(rad) * dist, y: Math.sin(rad) * dist, opacity: 0, scale: 0.2 }}
            transition={{ duration: 0.26, ease: 'easeOut' }}
            className="absolute top-1/2 left-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-300 shadow-[0_0_6px_#ff8a1f]"
          />
        );
      })}
      <svg viewBox="0 0 80 80" width={60} height={60} style={{ transform: `rotate(${rotate}deg)` }} aria-hidden>
        <defs>
          <radialGradient id={`burn-${id}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#050304" />
            <stop offset="38%" stopColor="#1b0d09" />
            <stop offset="70%" stopColor="#461e0d" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#000" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="40" cy="40" r="32" fill={`url(#burn-${id})`} />
        <g stroke="#e0d6c6" strokeWidth="1.35" strokeOpacity="0.72" fill="none" strokeLinecap="round">
          <path d="M40 40 L18 19 M40 40 L63 23 M40 40 L65 50 M40 40 L48 67 M40 40 L16 53 M40 40 L37 12" />
        </g>
        <circle cx="40" cy="40" r="10.5" fill="#060405" stroke="#ff7a2b" strokeOpacity="0.6" strokeWidth="1.3" />
        <circle cx="40" cy="40" r="6.5" fill="#000" />
      </svg>
      {smoke ? (
        <motion.span
          initial={{ y: 0, opacity: 0.55, scale: 0.5 }}
          animate={{ y: -58, x: 10, opacity: 0, scale: 2 }}
          transition={{ duration: 1.5, ease: 'easeOut' }}
          className="pointer-events-none absolute top-0 left-1/2 h-8 w-8 -translate-x-1/2 rounded-full bg-white/20 blur-md"
        />
      ) : null}
    </motion.div>
  );
}

/** Узкая рваная щель («полосочка») от удара ножом. */
function StabSlitMark({ x, y, angle, len }: { x: number; y: number; angle: number; len: number }) {
  return (
    <motion.div
      initial={{ scaleX: 0.25, opacity: 0 }}
      animate={{ scaleX: 1, opacity: 1 }}
      transition={{ duration: 0.08, ease: 'easeOut' }}
      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${x}%`, top: `${y}%`, transform: `translate(-50%, -50%) rotate(${angle}deg)` }}
    >
      <svg width={len + 16} height={24} viewBox={`0 0 ${len + 16} 24`} aria-hidden>
        {/* тёмный надорванный ореол */}
        <ellipse cx={(len + 16) / 2} cy="12" rx={len / 2 + 2} ry="5" fill="#180408" fillOpacity="0.7" />
        {/* светлый надрыв картона по верхнему краю */}
        <path
          d={`M7 12 Q ${(len + 16) / 2} 8 ${len + 9} 12`}
          stroke="#dcd3c2"
          strokeOpacity="0.72"
          strokeWidth="1.2"
          fill="none"
          strokeLinecap="round"
        />
        {/* глубокий чёрный разрез («полосочка») */}
        <path
          d={`M8 12 Q ${(len + 16) / 2} 14.5 ${len + 8} 12 Q ${(len + 16) / 2} 10 8 12 Z`}
          fill="#040203"
          stroke="#4c0916"
          strokeWidth="0.9"
        />
      </svg>
    </motion.div>
  );
}

/** Аккуратный нуарный пластырь после укола Доктора. */
function BandAidProp({ x, y }: { x: number; y: number }) {
  return (
    <motion.div
      initial={{ scale: 1.55, opacity: 0, rotate: -26 }}
      animate={{ scale: 1, opacity: 1, rotate: -18 }}
      transition={{ duration: 0.22, ease: [0.22, 0.8, 0.2, 1] }}
      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_6px_12px_rgba(0,0,0,0.75)]"
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      <svg viewBox="0 0 88 32" width={72} height={26} aria-hidden>
        <rect x="1" y="1" width="86" height="30" rx="14" fill="#dfbd96" stroke="#8c6742" strokeWidth="1.5" />
        <rect x="29" y="4.5" width="30" height="23" rx="4" fill="#f3dfc4" stroke="#cfa97e" strokeWidth="0.8" />
        {[36, 44, 52].map((px) =>
          [11, 16, 21].map((py) => <circle key={`${px}-${py}`} cx={px} cy={py} r="1" fill="#c0956c" />),
        )}
        {[12, 19, 69, 76].map((px) =>
          [11, 21].map((py) => <circle key={`${px}-${py}`} cx={px} cy={py} r="0.9" fill="#b48960" />),
        )}
      </svg>
    </motion.div>
  );
}

/** Прогресс 0..1 с requestAnimationFrame начиная с delayMs за durationMs. */
function useRafProgress(active: boolean, delayMs: number, durationMs: number, key: number): number {
  const [p, setP] = useState(0);
  useEffect(() => {
    setP(0);
    if (!active) return;
    let raf = 0;
    const start = performance.now() + delayMs;
    const tick = (now: number) => {
      const t = (now - start) / durationMs;
      if (t <= 0) {
        raf = requestAnimationFrame(tick);
        return;
      }
      if (t >= 1) {
        setP(1);
        return;
      }
      setP(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, delayMs, durationMs, key]);
  return p;
}

export function CardCinemaScene({
  effect,
  role,
  team,
  playKey = 1,
  onComplete,
  hintText,
}: {
  effect: CinemaEffect;
  role: RoleId;
  team: Team;
  playKey?: number;
  onComplete?: () => void;
  hintText?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const cardWidth = 236;
  const cardHeight = Math.round(cardWidth * 1.5);
  const completedRef = useRef(onComplete);
  completedRef.current = onComplete;

  const [shotCount, setShotCount] = useState(0);
  const [stabCount, setStabCount] = useState(0);
  const [flashBurst, setFlashBurst] = useState(0);
  const [docPhase, setDocPhase] = useState<'idle' | 'inject' | 'healed'>('idle');

  const acidProgress = useRafProgress(effect === 'poisoner', 420, 2100, playKey);
  const smolder = useRafProgress(effect === 'arsonist', 480, 2300, playKey);

  useEffect(() => {
    setShotCount(0);
    setStabCount(0);
    setFlashBurst(0);
    setDocPhase('idle');

    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, fn: () => void) => {
      timers.push(setTimeout(fn, ms));
    };

    if (effect === 'mafia') {
      sfx.preload(['shot']);
      BULLET_SHOTS.forEach((b, idx) => {
        at(b.at, () => {
          sfx.play('shot', { rate: 0.92 + (idx % 3) * 0.06 });
          vibrate('impact');
          setShotCount(idx + 1);
          setFlashBurst((v) => v + 1);
        });
      });
      at(2600, () => completedRef.current?.());
    } else if (effect === 'maniac') {
      sfx.preload(['stab', 'slash']);
      STAB_STRIKES.forEach((s, idx) => {
        at(s.at, () => {
          sfx.play('stab', { rate: 0.95 + idx * 0.07 });
          vibrate('impact');
          setStabCount(idx + 1);
          setFlashBurst((v) => v + 1);
        });
      });
      at(2550, () => completedRef.current?.());
    } else if (effect === 'doctor') {
      sfx.preload(['pop', 'sparkle']);
      at(780, () => {
        sfx.play('pop');
        sfx.play('sparkle');
        vibrate('notify');
        setDocPhase('inject');
      });
      at(1680, () => {
        sfx.play('pop', { rate: 1.15 });
        setDocPhase('healed');
      });
      at(2750, () => completedRef.current?.());
    } else if (effect === 'poisoner') {
      sfx.preload(['poison', 'sizzle']);
      at(280, () => {
        sfx.play('poison');
        sfx.play('sizzle', { volume: 0.55 });
        vibrate('impact');
      });
      at(2800, () => completedRef.current?.());
    } else if (effect === 'arsonist') {
      sfx.preload(['fire', 'sizzle']);
      at(460, () => {
        sfx.play('fire');
        sfx.play('sizzle', { volume: 0.65 });
        vibrate('impact');
      });
      at(2950, () => completedRef.current?.());
    }

    return () => {
      for (const id of timers) clearTimeout(id);
    };
  }, [effect, playKey]);

  const embers = useMemo(
    () =>
      Array.from({ length: 20 }, (_, i) => ({
        id: i,
        left: 6 + ((i * 29) % 88),
        delay: (i % 7) * 0.16,
        drift: (i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 6),
        size: 2.5 + (i % 3) * 1.4,
      })),
    [],
  );

  // Реактивная физика карточки (отдача от выстрелов / ударов)
  const lastShot = shotCount > 0 ? BULLET_SHOTS[shotCount - 1] : null;
  const cardPhysics =
    effect === 'mafia' && lastShot
      ? shotCount >= 5
        ? { y: 46, scale: 0.91, rotateX: -18, rotateY: 4, rotate: -3.5, opacity: 0.8 }
        : {
            scale: 0.92,
            rotateX: lastShot.rx,
            rotateY: lastShot.ry,
            rotate: shotCount % 2 === 0 ? 3.2 : -3.2,
            x: (50 - lastShot.x) * 0.25,
            y: 6,
          }
      : effect === 'maniac' && stabCount > 0
        ? stabCount >= 3
          ? { y: 34, scale: 0.92, rotateX: 12, rotate: -2.5, opacity: 0.82 }
          : { scale: 0.93, rotateX: 10, rotate: stabCount % 2 === 0 ? 2.5 : -2.5, y: 7 }
        : effect === 'doctor'
          ? {
              scale: docPhase === 'inject' ? 0.97 : 1,
              y: 0,
              filter:
                docPhase === 'idle'
                  ? 'saturate(0.45) brightness(0.76)'
                  : 'saturate(1.12) brightness(1.06)',
            }
          : effect === 'poisoner'
            ? {
                y: acidProgress * 26,
                opacity: Math.max(0.14, 1 - Math.pow(acidProgress, 2.3) * 0.86),
              }
            : {};

  // Органическое тление Поджигателя: неровный фронт через SVG mask + светящаяся кромка углей
  const burnFrontY = cardHeight * (1.12 - smolder * 1.32); // идёт снизу вверх от ~396 до -70
  const smolderMask = effect === 'arsonist' && smolder > 0 ? `url(#burn-mask-${uid})` : undefined;

  // Кислотная коррозия Отравителя
  const acidScale = Math.round(Math.pow(acidProgress, 1.45) * 46);
  const acidFilter =
    effect === 'poisoner' && acidProgress > 0
      ? `url(#acid-melt-${uid}) brightness(${(1 - acidProgress * 0.42).toFixed(2)}) saturate(${(1 + acidProgress * 0.4).toFixed(2)})`
      : undefined;

  // Тряска всей сцены в момент попадания пуль или ножа
  const screenShake =
    flashBurst > 0 && (effect === 'mafia' || effect === 'maniac')
      ? { x: [0, -8, 7, -4, 3, 0], y: [0, 5, -5, 3, 0] }
      : { x: 0, y: 0 };

  // Координаты кончика иглы и лезвия для верхнего слоя реквизитов (cardWidth=236, cardHeight=354)
  // syringe.webp (w=192, h=213) — кончик иглы в левом нижнем углу (~x:12, y:201 от верха картинки).
  // Цель укола: центр-левая грудь карты (112, 168) -> left: 100, top: -33.
  // knife.webp (w=172, h=206) — остриё в левом нижнем углу (~x:10, y:194).
  const activeStab = STAB_STRIKES[Math.min(stabCount, STAB_STRIKES.length - 1)]!;

  return (
    <motion.div
      key={playKey}
      animate={screenShake}
      transition={{ duration: 0.22, ease: 'easeOut' }}
      className="relative flex w-full flex-col items-center justify-center select-none"
      style={{ minHeight: cardHeight + 130 }}
    >
      {/* Фоновый кино-свет */}
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-500"
        style={{
          background:
            effect === 'doctor'
              ? docPhase === 'idle'
                ? 'radial-gradient(circle at 50% 48%, rgba(220,40,60,0.16), transparent 64%)'
                : 'radial-gradient(circle at 50% 48%, rgba(45,212,175,0.28), transparent 65%)'
              : effect === 'poisoner'
                ? 'radial-gradient(circle at 50% 50%, rgba(120,255,68,0.22), transparent 64%)'
                : effect === 'arsonist'
                  ? 'radial-gradient(circle at 50% 62%, rgba(255,105,25,0.3), transparent 66%)'
                  : effect === 'mafia' && flashBurst > 0
                    ? 'radial-gradient(circle at 50% 46%, rgba(255,180,80,0.32), transparent 62%)'
                    : 'radial-gradient(circle at 50% 48%, rgba(200,170,120,0.08), transparent 64%)',
        }}
        aria-hidden
      />

      {/* SVG-фильтры и органическая маска тления */}
      <svg className="pointer-events-none absolute h-0 w-0" aria-hidden>
        <defs>
          <filter id={`acid-melt-${uid}`} x="-12%" y="-8%" width="124%" height="136%">
            <feTurbulence type="fractalNoise" baseFrequency="0.025 0.055" numOctaves="3" seed="11" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale={acidScale} xChannelSelector="R" yChannelSelector="G" />
          </filter>

          <filter id={`char-edge-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feTurbulence type="fractalNoise" baseFrequency="0.032" numOctaves="4" seed="5" result="burnNoise" />
            <feDisplacementMap in="SourceGraphic" in2="burnNoise" scale="48" xChannelSelector="R" yChannelSelector="G" />
          </filter>

          <mask id={`burn-mask-${uid}`} maskUnits="userSpaceOnUse" x="-40" y="-40" width={cardWidth + 80} height={cardHeight + 80}>
            <rect x="-40" y="-40" width={cardWidth + 80} height={cardHeight + 80} fill="black" />
            {/* неровная зубчатая граница тления, ползущая снизу вверх */}
            <g filter={`url(#char-edge-${uid})`}>
              <rect x="-40" y="-60" width={cardWidth + 80} height={Math.max(0, burnFrontY + 60)} fill="white" />
            </g>
          </mask>
        </defs>
      </svg>

      {/* Контейнер карты (perspective без смешивания внешнего реквизита) */}
      <div className="relative" style={{ width: cardWidth, height: cardHeight, perspective: 1100 }}>
        <motion.div
          className="relative h-full w-full"
          initial={{ scale: 0.92, opacity: 0, y: 18 }}
          animate={{ scale: 1, opacity: 1, y: 0, ...cardPhysics }}
          transition={{ duration: (effect === 'mafia' || effect === 'maniac') && flashBurst > 0 ? 0.08 : 0.42, ease: [0.22, 0.8, 0.2, 1] }}
        >
          <div
            className="relative h-full w-full"
            style={{
              filter: acidFilter,
              mask: smolderMask,
              WebkitMask: smolderMask,
            }}
          >
            <RoleCard role={role} team={team} faceUp width={cardWidth} />

            {/* ═══ МАФИЯ: 5 пробоин + мощные вспышки на лице ═══ */}
            {effect === 'mafia' ? (
              <>
                {BULLET_SHOTS.slice(0, shotCount).map((hole, idx) => (
                  <BulletHoleMark key={idx} {...hole} smoke={shotCount >= 3} />
                ))}
                {flashBurst > 0 ? (
                  <motion.div
                    key={flashBurst}
                    initial={{ opacity: 0.92 }}
                    animate={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    className="pointer-events-none absolute inset-0 rounded-[19px]"
                    style={{
                      background: `radial-gradient(circle at ${lastShot?.x ?? 50}% ${lastShot?.y ?? 50}%, rgba(255,245,200,0.95), rgba(255,115,20,0.55) 45%, transparent 78%)`,
                      mixBlendMode: 'screen',
                    }}
                  />
                ) : null}
              </>
            ) : null}

            {/* ═══ МАНЬЯК: узкие щелевые порезы («полосочки») + тёмная тень ═══ */}
            {effect === 'maniac' ? (
              <>
                {STAB_STRIKES.slice(0, stabCount).map((slit, idx) => (
                  <StabSlitMark key={idx} {...slit} />
                ))}
                {flashBurst > 0 ? (
                  <motion.div
                    key={flashBurst}
                    initial={{ opacity: 0.5 }}
                    animate={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    className="pointer-events-none absolute inset-0 rounded-[19px] bg-white/35"
                    style={{ mixBlendMode: 'overlay' }}
                  />
                ) : null}
              </>
            ) : null}

            {/* ═══ ДОКТОР: волна исцеления ═══ */}
            {effect === 'doctor' && docPhase !== 'idle' ? (
              <>
                <motion.div
                  initial={{ scale: 0.15, opacity: 0.95 }}
                  animate={{ scale: 2.3, opacity: 0 }}
                  transition={{ duration: 0.95, ease: 'easeOut' }}
                  className="pointer-events-none absolute top-[48%] left-[48%] h-40 w-40 -translate-x-1/2 -translate-y-1/2 rounded-full"
                  style={{
                    background: 'radial-gradient(circle, rgba(167,243,208,0.9) 0%, rgba(16,185,129,0.5) 45%, transparent 72%)',
                    mixBlendMode: 'screen',
                  }}
                />
                <div
                  className="pointer-events-none absolute inset-0 rounded-[19px] ring-2 ring-emerald-300/75"
                  style={{ boxShadow: 'inset 0 0 28px rgba(52,211,153,0.45)' }}
                />
              </>
            ) : null}

            {/* ═══ ОТРАВИТЕЛЬ: подтекающая и разъедающая кислота поверх портрета ═══ */}
            {effect === 'poisoner' ? (
              <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[19px]">
                {/* Разъеденные вертикальные дорожки */}
                {ACID_STREAKS.map((s, idx) => (
                  <motion.div
                    key={idx}
                    initial={{ height: 0, opacity: 0.4 }}
                    animate={{ height: s.maxH, opacity: 0.94 }}
                    transition={{ delay: s.delay, duration: s.dur, ease: [0.3, 0.1, 0.25, 1] }}
                    className="absolute top-0 rounded-b-full"
                    style={{
                      left: `${s.left}%`,
                      width: s.width,
                      background:
                        'linear-gradient(180deg, rgba(12,48,16,0.95) 0%, rgba(54,196,48,0.88) 60%, rgba(190,255,90,0.98) 93%, #eaff9e 100%)',
                      boxShadow: '0 0 12px rgba(145,255,60,0.7), inset 2px 0 4px rgba(0,0,0,0.55)',
                    }}
                  />
                ))}
                {/* Кипящие кислотные пузыри */}
                {ACID_BUBBLES.map((b, idx) => (
                  <motion.span
                    key={idx}
                    initial={{ scale: 0, opacity: 0 }}
                    animate={{ scale: [0, 1.25, 0.85, 1.4, 0], opacity: [0, 0.95, 0.9, 1, 0] }}
                    transition={{ delay: b.delay, duration: 1.05, repeat: 1 }}
                    className="absolute rounded-full border border-lime-200/80 bg-lime-400/65 shadow-[0_0_10px_#84ff3b]"
                    style={{ left: `${b.left}%`, top: `${b.top}%`, width: b.size, height: b.size }}
                  />
                ))}
              </div>
            ) : null}

            {/* ═══ ПОДЖИГАТЕЛЬ: бензин и раскалённое неровное тление ═══ */}
            {effect === 'arsonist' ? (
              <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[19px]">
                {/* Масляный блеск бензина */}
                <motion.div
                  initial={{ y: '-100%', opacity: 0 }}
                  animate={{ y: '8%', opacity: [0, 0.65, 0.3] }}
                  transition={{ duration: 0.6, ease: 'easeOut' }}
                  className="absolute inset-0"
                  style={{
                    background: 'linear-gradient(180deg, rgba(255,190,85,0.2) 0%, rgba(16,10,6,0.5) 60%, rgba(255,130,30,0.25) 100%)',
                    mixBlendMode: 'multiply',
                  }}
                />
                {/* Полоса подпала + раскалённые угли прямо перед зубчатым краем */}
                {smolder > 0 ? (
                  <div
                    className="absolute inset-x-[-20%]"
                    style={{
                      top: burnFrontY - 36,
                      height: 58,
                      filter: `url(#char-edge-${uid})`,
                      background:
                        'linear-gradient(180deg, transparent 0%, rgba(35,14,6,0.85) 32%, rgba(210,55,8,0.95) 62%, rgba(255,180,45,1) 82%, rgba(255,248,205,1) 96%, transparent 100%)',
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        </motion.div>

        {/* ═══════════════════════════════════════════════════════════════════
            ВЕРХНИЙ СЛОЙ РЕКВИЗИТОВ И ЭФФЕКТОВ (вне 3D-перспективы и вне масок!)
            ═══════════════════════════════════════════════════════════════════ */}
        <div className="pointer-events-none absolute inset-0 z-40 overflow-visible">
          {/* ДОКТОР: реальный стеклянный шприц + пластырь */}
          {effect === 'doctor' ? (
            <>
              <motion.img
                src={syringeUrl}
                alt=""
                draggable={false}
                initial={{ x: 145, y: -130, opacity: 0, rotate: 6, scale: 0.94 }}
                animate={{
                  x: [145, 22, 0, 12, 160],
                  y: [-130, -18, 4, -8, -140],
                  rotate: [6, 0, -4, 0, 8],
                  opacity: [0, 1, 1, 1, 0],
                  scale: [0.94, 1, 0.96, 1, 0.92],
                }}
                transition={{ duration: 1.75, times: [0, 0.28, 0.48, 0.72, 1], ease: [0.22, 0.8, 0.2, 1] }}
                className="absolute drop-shadow-[0_18px_28px_rgba(0,0,0,0.88)]"
                style={{ left: 96, top: -32, width: 192, height: 'auto' }}
              />
              {docPhase === 'healed' ? <BandAidProp x={48} y={50} /> : null}
            </>
          ) : null}

          {/* МАНЬЯК: 3 быстрых удара выкидухой в сердце и живот */}
          {effect === 'maniac' ? (
            <motion.img
              src={knifeUrl}
              alt=""
              draggable={false}
              initial={{ x: 165, y: -150, opacity: 0, rotate: 8 }}
              animate={{
                // Замах -> Удар 1 (сердце) -> Замах -> Удар 2 (живот слева) -> Замах -> Удар 3 (живот справа) -> Уход
                x: [165, 118, 56, 72, 16, 48, 62, 175],
                y: [-150, -68, -28, 22, 48, 34, 72, -135],
                rotate: [8, 4, -6, 6, 8, -4, -12, 12],
                opacity: [0, 1, 1, 1, 1, 1, 1, 0],
                scale: [0.95, 1, 0.94, 1, 0.94, 1, 0.93, 0.92],
              }}
              transition={{
                duration: 2.05,
                times: [0, 0.14, 0.22, 0.36, 0.48, 0.6, 0.72, 1],
                ease: [0.3, 0.05, 0.2, 1],
              }}
              className="absolute drop-shadow-[0_20px_32px_rgba(0,0,0,0.92)]"
              style={{ left: 64, top: -6, width: 174, height: 'auto' }}
            />
          ) : null}

          {/* Искры ножа в точке каждого удара */}
          {effect === 'maniac' && stabCount > 0 ? (
            <motion.span
              key={`stab-flash-${stabCount}`}
              initial={{ scale: 0.3, opacity: 0.9 }}
              animate={{ scale: 1.8, opacity: 0 }}
              transition={{ duration: 0.22 }}
              className="absolute h-10 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-200/75 blur-sm"
              style={{ left: `${activeStab.x}%`, top: `${activeStab.y}%` }}
            />
          ) : null}

          {/* ОТРАВИТЕЛЬ: поднимающийся ядовитый зелёный пар */}
          {effect === 'poisoner' ? (
            <div className="absolute inset-0">
              {[22, 48, 72].map((left, i) => (
                <motion.span
                  key={left}
                  initial={{ y: 120 + i * 30, opacity: 0, scale: 0.7 }}
                  animate={{ y: -40, opacity: [0, 0.42, 0], scale: 2 }}
                  transition={{ delay: 0.45 + i * 0.25, duration: 1.6, ease: 'easeOut' }}
                  className="absolute h-16 w-16 rounded-full bg-lime-400/25 blur-xl"
                  style={{ left: `${left}%` }}
                />
              ))}
            </div>
          ) : null}

          {/* ПОДЖИГАТЕЛЬ: сизый дым и тлеющие угли над фронтом тления */}
          {effect === 'arsonist' && smolder > 0 ? (
            <div className="absolute inset-0 overflow-visible">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: [0, 0.45, 0.28] }}
                transition={{ duration: 1.5 }}
                className="absolute inset-x-4 h-24 rounded-full bg-neutral-400/20 blur-2xl"
                style={{ top: Math.max(-40, burnFrontY - 105) }}
              />
              {embers.map((e) => (
                <motion.span
                  key={e.id}
                  initial={{ y: cardHeight - 10, x: 0, opacity: 0 }}
                  animate={{ y: -95, x: e.drift, opacity: [0, 1, 0.85, 0] }}
                  transition={{ delay: e.delay, duration: 1.55, ease: 'easeOut' }}
                  className="absolute rounded-full bg-amber-300 shadow-[0_0_8px_#ff7b1a]"
                  style={{ left: `${e.left}%`, width: e.size, height: e.size }}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {hintText ? (
        <motion.p
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35, duration: 0.35 }}
          className="mt-6 max-w-xs text-center font-display text-lg text-paper/90"
        >
          {hintText}
        </motion.p>
      ) : null}
    </motion.div>
  );
}
