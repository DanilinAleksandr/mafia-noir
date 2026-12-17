/**
 * Пилот Кинорежима: эффекты происходят прямо поверх поднятой вертикальной карточки персонажа.
 * 1 эффект работает на любую из 29+ карт (и на любые будущие кастомные скины).
 */
import type { RoleId, Team } from '@mafia/engine';
import { motion } from 'framer-motion';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { RoleCard } from '../../components/RoleCard';
import { vibrate } from '../../settings/haptics';
import { sfx } from '../audio/sfx';
import knifeUrl from '../../assets/cinema/knife.webp';
import syringeUrl from '../../assets/cinema/syringe.webp';

export type CinemaEffect = 'mafia' | 'maniac' | 'doctor' | 'poisoner' | 'arsonist';

export const CINEMA_EFFECTS: readonly { id: CinemaEffect; label: string; caption: string }[] = [
  { id: 'mafia', label: 'Мафия', caption: 'Выстрелы прямо в карту' },
  { id: 'maniac', label: 'Маньяк', caption: 'Удар ножом и разрез пополам' },
  { id: 'doctor', label: 'Доктор', caption: 'Укол и волна исцеления' },
  { id: 'poisoner', label: 'Отравитель', caption: 'Лицо плавится от яда' },
  { id: 'arsonist', label: 'Поджигатель', caption: 'Облили бензином и сожгли' },
];

const BULLET_HOLES = [
  { x: 56, y: 42, scale: 1.05, rotate: -12, at: 420 },
  { x: 40, y: 55, scale: 0.92, rotate: 24, at: 640 },
  { x: 63, y: 67, scale: 1, rotate: -38, at: 860 },
] as const;

function BulletHoleMark({ x, y, scale, rotate, smoke }: { x: number; y: number; scale: number; rotate: number; smoke: boolean }) {
  return (
    <motion.div
      initial={{ scale: 0.2, opacity: 0 }}
      animate={{ scale, opacity: 1 }}
      transition={{ duration: 0.08, ease: 'easeOut' }}
      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      <svg viewBox="0 0 80 80" width={64} height={64} style={{ transform: `rotate(${rotate}deg)` }} aria-hidden>
        <defs>
          <radialGradient id={`burn-${x}-${y}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#050304" />
            <stop offset="38%" stopColor="#1b0d09" />
            <stop offset="68%" stopColor="#461e0d" stopOpacity="0.8" />
            <stop offset="100%" stopColor="#000" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* тёмный ореол ожога */}
        <circle cx="40" cy="40" r="32" fill={`url(#burn-${x}-${y})`} />
        {/* трещины и рваные края бумаги */}
        <g stroke="#d8cfc0" strokeWidth="1.2" strokeOpacity="0.65" fill="none" strokeLinecap="round">
          <path d="M40 40 L20 20 M40 40 L61 24 M40 40 L64 49 M40 40 L48 66 M40 40 L18 52 M40 40 L37 14" />
        </g>
        {/* тлеющий край */}
        <circle cx="40" cy="40" r="10.5" fill="#060405" stroke="#ff7a2b" strokeOpacity="0.55" strokeWidth="1.2" />
        <circle cx="40" cy="40" r="6.5" fill="#000" />
      </svg>
      {smoke ? (
        <motion.span
          initial={{ y: 0, opacity: 0.55, scale: 0.5 }}
          animate={{ y: -56, x: 10, opacity: 0, scale: 1.9 }}
          transition={{ duration: 1.5, ease: 'easeOut' }}
          className="pointer-events-none absolute top-0 left-1/2 h-8 w-8 -translate-x-1/2 rounded-full bg-white/20 blur-md"
        />
      ) : null}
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

  // Тайминг фаз сцены
  const [shotCount, setShotCount] = useState(0);
  const [flashBurst, setFlashBurst] = useState(0);
  const [slashed, setSlashed] = useState(false);
  const [healed, setHealed] = useState(false);

  const melt = useRafProgress(effect === 'poisoner', 480, 1850, playKey);
  const burn = useRafProgress(effect === 'arsonist', 560, 1750, playKey);

  useEffect(() => {
    setShotCount(0);
    setFlashBurst(0);
    setSlashed(false);
    setHealed(false);

    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, fn: () => void) => {
      timers.push(setTimeout(fn, ms));
    };

    if (effect === 'mafia') {
      sfx.preload(['shot', 'thud']);
      BULLET_HOLES.forEach((b, idx) => {
        at(b.at, () => {
          sfx.play('shot', { rate: 0.96 + idx * 0.05 });
          vibrate('impact');
          setShotCount(idx + 1);
          setFlashBurst((v) => v + 1);
        });
      });
      at(2300, () => completedRef.current?.());
    } else if (effect === 'maniac') {
      sfx.preload(['slash', 'thud']);
      at(620, () => {
        sfx.play('slash');
        vibrate('impact');
        setSlashed(true);
      });
      at(2300, () => completedRef.current?.());
    } else if (effect === 'doctor') {
      sfx.preload(['pop', 'sparkle']);
      at(780, () => {
        sfx.play('pop');
        sfx.play('sparkle');
        vibrate('notify');
        setHealed(true);
      });
      at(2500, () => completedRef.current?.());
    } else if (effect === 'poisoner') {
      sfx.preload(['poison']);
      at(320, () => {
        sfx.play('poison');
        vibrate('impact');
      });
      at(2550, () => completedRef.current?.());
    } else if (effect === 'arsonist') {
      sfx.preload(['fire']);
      at(500, () => {
        sfx.play('fire');
        vibrate('impact');
      });
      at(2550, () => completedRef.current?.());
    }

    return () => {
      for (const id of timers) clearTimeout(id);
    };
  }, [effect, playKey]);

  const embers = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => ({
        id: i,
        left: 8 + ((i * 37) % 84),
        delay: (i % 6) * 0.14,
        drift: ((i % 2 === 0 ? 1 : -1) * (10 + (i % 4) * 7)),
        size: 3 + (i % 3) * 1.5,
      })),
    [],
  );

  // Реактивная физика самой карты
  const mafiaRecoil =
    effect === 'mafia' && shotCount > 0
      ? shotCount >= 3
        ? { y: 42, scale: 0.94, rotate: -3.5, opacity: 0.85 }
        : {
            scale: 0.96,
            rotate: shotCount % 2 === 0 ? 2.8 : -2.6,
            x: shotCount % 2 === 0 ? 6 : -6,
            y: 5,
          }
      : {};

  // Маска сгорания Поджигателя (снизу вверх)
  const burnPct = Math.round(burn * 125); // 0..125 чтобы сгорела целиком с краем
  const burnMask =
    effect === 'arsonist' && burn > 0
      ? `linear-gradient(to top, transparent ${Math.max(0, burnPct - 18)}%, rgba(0,0,0,0.45) ${Math.max(0, burnPct - 8)}%, black ${burnPct}%)`
      : undefined;

  // Настройки SVG-плавления Отравителя
  const meltScale = Math.round(Math.pow(melt, 1.35) * 84);
  const meltFilter =
    effect === 'poisoner' && melt > 0
      ? `url(#melt-${uid}) brightness(${(1 - melt * 0.48).toFixed(2)}) saturate(${(1 + melt * 0.45).toFixed(2)})`
      : undefined;

  return (
    <div
      key={playKey}
      className="relative flex w-full flex-col items-center justify-center overflow-hidden select-none"
      style={{ minHeight: cardHeight + 120, perspective: 1100 }}
    >
      {/* Фоновый кино-свет под конкретный эффект */}
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-500"
        style={{
          background:
            effect === 'doctor'
              ? 'radial-gradient(circle at 50% 48%, rgba(45,212,175,0.22), transparent 64%)'
              : effect === 'poisoner'
                ? 'radial-gradient(circle at 50% 50%, rgba(74,222,128,0.18), transparent 64%)'
                : effect === 'arsonist'
                  ? 'radial-gradient(circle at 50% 60%, rgba(255,120,30,0.28), transparent 66%)'
                  : effect === 'mafia' && flashBurst > 0
                    ? 'radial-gradient(circle at 50% 46%, rgba(255,175,75,0.28), transparent 62%)'
                    : 'radial-gradient(circle at 50% 48%, rgba(200,170,120,0.08), transparent 64%)',
        }}
        aria-hidden
      />

      {/* SVG-фильтр живого плавления карты */}
      <svg className="pointer-events-none absolute h-0 w-0" aria-hidden>
        <defs>
          <filter id={`melt-${uid}`} x="-15%" y="-10%" width="130%" height="145%">
            <feTurbulence type="fractalNoise" baseFrequency="0.018 0.045" numOctaves="3" seed="7" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale={meltScale} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>

      {/* Главная вертикальная сцена с картой */}
      <motion.div
        className="relative"
        style={{ width: cardWidth, height: cardHeight, transformStyle: 'preserve-3d' }}
        initial={{ scale: 0.92, opacity: 0, y: 18 }}
        animate={{
          scale: 1,
          opacity: effect === 'poisoner' ? Math.max(0.08, 1 - Math.pow(melt, 2.2) * 0.9) : 1,
          y: effect === 'poisoner' ? melt * 44 : 0,
          ...mafiaRecoil,
        }}
        transition={{ duration: effect === 'mafia' && shotCount > 0 && shotCount < 3 ? 0.09 : 0.45, ease: [0.22, 0.8, 0.2, 1] }}
      >
        {/* ═══ МАНЬЯК: карта физически разрезается на две половинки ═══ */}
        {effect === 'maniac' ? (
          <>
            {/* Нижняя половинка */}
            <motion.div
              className="absolute inset-0"
              style={{ clipPath: 'polygon(0 65%, 100% 33%, 100% 100%, 0 100%)' }}
              animate={slashed ? { x: 8, y: 14, rotate: 2, opacity: 0.72 } : { x: 0, y: 0, rotate: 0, opacity: 1 }}
              transition={{ delay: 0.16, duration: 0.8, ease: [0.22, 0.8, 0.2, 1] }}
            >
              <RoleCard role={role} team={team} faceUp width={cardWidth} />
            </motion.div>
            {/* Верхняя половинка съезжает вниз-влево */}
            <motion.div
              className="absolute inset-0"
              style={{ clipPath: 'polygon(0 0, 100% 0, 100% 33%, 0 65%)' }}
              animate={slashed ? { x: -24, y: 38, rotate: -7.5, opacity: 0.2 } : { x: 0, y: 0, rotate: 0, opacity: 1 }}
              transition={{ delay: 0.16, duration: 0.9, ease: [0.4, 0, 0.8, 0.6] }}
            >
              <RoleCard role={role} team={team} faceUp width={cardWidth} />
            </motion.div>
            {/* Блеск стального разреза */}
            {slashed ? (
              <motion.svg
                viewBox="0 0 236 354"
                className="pointer-events-none absolute inset-0 z-20 h-full w-full"
                initial={{ opacity: 0 }}
                animate={{ opacity: [0, 1, 0.35, 0] }}
                transition={{ duration: 0.65 }}
                aria-hidden
              >
                <line x1="-10" y1="234" x2="246" y2="112" stroke="#f0f7ff" strokeWidth="4" strokeLinecap="round" />
                <line x1="-10" y1="234" x2="246" y2="112" stroke="#7cc7ff" strokeWidth="10" strokeOpacity="0.35" strokeLinecap="round" />
              </motion.svg>
            ) : null}
          </>
        ) : (
          /* ═══ ОСТАЛЬНЫЕ ЭФФЕКТЫ (с единой картой, маской плавления или сгорания) ═══ */
          <div
            className="relative h-full w-full"
            style={{
              filter: meltFilter,
              WebkitMaskImage: burnMask,
              maskImage: burnMask,
              transform: effect === 'poisoner' ? `scaleY(${(1 + melt * 0.16).toFixed(3)})` : undefined,
              transformOrigin: 'top center',
            }}
          >
            <RoleCard role={role} team={team} faceUp width={cardWidth} />

            {/* Отравитель: кислотный оттенок поверх портрета */}
            {effect === 'poisoner' && melt > 0 ? (
              <div
                className="pointer-events-none absolute inset-0 rounded-[19px]"
                style={{
                  background: `linear-gradient(to bottom, rgba(74,222,128,${(melt * 0.48).toFixed(2)}) 0%, rgba(16,85,36,${(melt * 0.58).toFixed(2)}) 100%)`,
                  mixBlendMode: 'color',
                }}
              />
            ) : null}

            {/* Поджигатель: масляный блеск бензина -> раскалённая кромка пламени */}
            {effect === 'arsonist' ? (
              <>
                <motion.div
                  initial={{ y: '-100%', opacity: 0 }}
                  animate={{ y: '10%', opacity: [0, 0.7, 0.35] }}
                  transition={{ duration: 0.65, ease: 'easeOut' }}
                  className="pointer-events-none absolute inset-0 rounded-[19px]"
                  style={{
                    background: 'linear-gradient(180deg, rgba(255,190,90,0.22) 0%, rgba(18,12,8,0.45) 55%, rgba(255,140,40,0.18) 100%)',
                    mixBlendMode: 'multiply',
                  }}
                />
                {burn > 0 ? (
                  <div
                    className="pointer-events-none absolute inset-x-0 rounded-full"
                    style={{
                      bottom: `${Math.max(-6, burnPct - 14)}%`,
                      height: 44,
                      background:
                        'radial-gradient(ellipse at 50% 60%, rgba(255,245,190,0.95) 0%, rgba(255,135,28,0.9) 42%, rgba(190,45,10,0.55) 75%, transparent 100%)',
                      filter: 'blur(4px)',
                    }}
                  />
                ) : null}
              </>
            ) : null}

            {/* Мафия: вспышки выстрелов на лице + пулевые пробоины + дым */}
            {effect === 'mafia' ? (
              <>
                {BULLET_HOLES.slice(0, shotCount).map((hole, idx) => (
                  <BulletHoleMark key={idx} {...hole} smoke={shotCount >= 3} />
                ))}
                {flashBurst > 0 ? (
                  <motion.div
                    key={flashBurst}
                    initial={{ opacity: 0.85 }}
                    animate={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    className="pointer-events-none absolute inset-0 rounded-[19px]"
                    style={{
                      background: 'radial-gradient(circle at 52% 52%, rgba(255,235,175,0.85), rgba(255,110,20,0.45) 55%, transparent 80%)',
                      mixBlendMode: 'screen',
                    }}
                  />
                ) : null}
              </>
            ) : null}

            {/* Доктор: волна исцеления снизу вверх */}
            {effect === 'doctor' && healed ? (
              <>
                <motion.div
                  initial={{ y: '100%', opacity: 0.9 }}
                  animate={{ y: '-110%', opacity: 0 }}
                  transition={{ duration: 1.05, ease: 'easeOut' }}
                  className="pointer-events-none absolute inset-0 rounded-[19px]"
                  style={{
                    background: 'linear-gradient(to top, transparent, rgba(72,240,185,0.68) 45%, rgba(220,255,244,0.85) 52%, transparent)',
                    mixBlendMode: 'screen',
                  }}
                />
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: [0, 0.45, 0.18] }}
                  transition={{ duration: 1.1 }}
                  className="pointer-events-none absolute inset-0 rounded-[19px] ring-2 ring-emerald-300/75"
                  style={{ boxShadow: 'inset 0 0 32px rgba(52,211,153,0.55)' }}
                />
              </>
            ) : null}
          </div>
        )}

        {/* ═══ ВЫРЕЗАННЫЕ РЕКВИЗИТЫ ПОВЕРХ КАРТЫ ═══ */}
        {effect === 'doctor' ? (
          <motion.img
            src={syringeUrl}
            alt=""
            draggable={false}
            initial={{ x: 150, y: -145, rotate: 6, opacity: 0, scale: 0.9 }}
            animate={{
              x: [150, 56, 36, 46, 165],
              y: [-145, -18, 4, -8, -145],
              rotate: [6, 0, -3, 0, 8],
              opacity: [0, 1, 1, 1, 0],
              scale: [0.9, 1, 0.97, 1, 0.92],
            }}
            transition={{ duration: 2.1, times: [0, 0.24, 0.42, 0.72, 1], ease: [0.22, 0.8, 0.2, 1] }}
            className="pointer-events-none absolute top-4 right-[-20px] z-30 w-44 drop-shadow-[0_18px_28px_rgba(0,0,0,0.85)]"
          />
        ) : null}

        {effect === 'maniac' ? (
          <motion.img
            src={knifeUrl}
            alt=""
            draggable={false}
            initial={{ x: 170, y: -130, rotate: 18, opacity: 0 }}
            animate={{
              x: [170, 96, -155, -180],
              y: [-130, -38, 128, 155],
              rotate: [18, 10, -24, -28],
              opacity: [0, 1, 1, 0],
            }}
            transition={{ duration: 1.15, times: [0, 0.42, 0.68, 1], ease: [0.3, 0, 0.2, 1] }}
            className="pointer-events-none absolute top-6 right-[-10px] z-30 w-48 drop-shadow-[0_20px_30px_rgba(0,0,0,0.9)]"
          />
        ) : null}

        {/* Отравитель: капли яда сверху */}
        {effect === 'poisoner' ? (
          <div className="pointer-events-none absolute inset-x-4 top-0 z-30 flex justify-around">
            {[0.12, 0.28, 0.44, 0.6].map((delay, i) => (
              <motion.span
                key={i}
                initial={{ y: -16, opacity: 0, scaleY: 0.6 }}
                animate={{ y: [0, 90, 210], opacity: [0, 0.95, 0], scaleY: [0.6, 1.5, 1.8] }}
                transition={{ delay, duration: 1.45, ease: 'easeIn' }}
                className="block h-6 w-2 rounded-full bg-gradient-to-b from-lime-300 to-emerald-500 shadow-[0_0_12px_rgba(110,255,130,0.9)]"
              />
            ))}
          </div>
        ) : null}

        {/* Поджигатель: летящие вверх угли и искры */}
        {effect === 'arsonist' && burn > 0 ? (
          <div className="pointer-events-none absolute inset-0 z-30 overflow-visible">
            {embers.map((e) => (
              <motion.span
                key={e.id}
                initial={{ y: cardHeight - 20, x: 0, opacity: 0 }}
                animate={{ y: -90, x: e.drift, opacity: [0, 1, 0.9, 0] }}
                transition={{ delay: e.delay, duration: 1.4, ease: 'easeOut' }}
                className="absolute rounded-full bg-amber-300 shadow-[0_0_8px_#ff7b1a]"
                style={{ left: `${e.left}%`, width: e.size, height: e.size }}
              />
            ))}
          </div>
        ) : null}
      </motion.div>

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
    </div>
  );
}
