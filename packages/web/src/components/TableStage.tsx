/**
 * Живой сланцевый стол и места игроков по дуге перспективы.
 *
 * TableBackdrop — неподвижная основа под углом 45° (день и ночь + видео-переходы лампы).
 * TableSeats — мини-карточки игроков по дальнему и боковым краям стола.
 */
import type { PlayerId, ViewPlayer } from '@mafia/engine';
import { useEffect, useRef, useState } from 'react';
import lampOffUrl from '../assets/table/lamp-off.mp4';
import lampOnUrl from '../assets/table/lamp-on.mp4';
import tableDayUrl from '../assets/table/table-day.webp';
import tableNightUrl from '../assets/table/table-night.webp';
import { roleName } from '../i18n';
import { usePrefs } from '../settings/prefs';
import { IconCheck } from './icons';
import { CardBack, CardFace } from './RoleCard';
import { cx } from './ui';

export function TableBackdrop({
  lit,
  dim = false,
  transition = true,
}: {
  /** Горит ли лампа (день/обсуждение/финал — true, ночь — false). */
  lit: boolean;
  /** Лёгкое затемнение поверх стола, чтобы текстовые панели читались контрастнее. */
  dim?: boolean;
  /** Проигрывать ли видео-переход лампы при смене `lit`. */
  transition?: boolean;
}) {
  const prefs = usePrefs();
  const prevLit = useRef(lit);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoKind, setVideoKind] = useState<'off' | 'on' | null>(null);

  useEffect(() => {
    if (prevLit.current === lit) return;
    prevLit.current = lit;
    if (!transition || prefs.reduceMotion) {
      setVideoKind(null);
      return;
    }
    setVideoKind(lit ? 'on' : 'off');
  }, [lit, transition, prefs.reduceMotion]);

  useEffect(() => {
    if (!videoKind) return;
    const video = videoRef.current;
    if (video) {
      video.currentTime = 0;
      const attempt = video.play?.();
      if (attempt && typeof attempt.catch === 'function') {
        attempt.catch(() => {
          // политика автозапуска без жеста: повторяем без звука, чтобы анимация точно прошла
          video.muted = true;
          const retry = video.play?.();
          if (retry && typeof retry.catch === 'function') retry.catch(() => setVideoKind(null));
        });
      }
    }
    const fallback = window.setTimeout(() => setVideoKind(null), 4500);
    return () => window.clearTimeout(fallback);
  }, [videoKind]);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#040507]" aria-hidden>
      <div className="relative mx-auto h-full w-full max-w-[540px]">
        <img
          src={tableNightUrl}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-500"
          style={{ opacity: lit ? 0 : 1 }}
          draggable={false}
        />
        <img
          src={tableDayUrl}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-500"
          style={{ opacity: lit ? 1 : 0 }}
          draggable={false}
        />
        {videoKind ? (
          <video
            key={videoKind}
            ref={videoRef}
            src={videoKind === 'off' ? lampOffUrl : lampOnUrl}
            playsInline
            preload="auto"
            muted={!prefs.sound}
            onEnded={() => setVideoKind(null)}
            onError={() => setVideoKind(null)}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        ) : null}
        {/* мягкое растворение боковых краёв на широких экранах */}
        <div className="absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-[#040507] to-transparent" />
        <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#040507] to-transparent" />
      </div>
      <div
        className={cx(
          'absolute inset-0 bg-black/50 transition-opacity duration-300',
          dim ? 'opacity-100' : 'opacity-0',
        )}
      />
    </div>
  );
}

/** Расположение карточек других игроков по дуге перспективы над столом. */
export function TableSeats({
  players,
  me,
  selected = [],
  candidates,
  voted = {},
  onToggle,
  showNames = true,
  className,
}: {
  players: ViewPlayer[];
  me: PlayerId | null;
  selected?: PlayerId[];
  candidates?: Set<PlayerId>;
  voted?: Partial<Record<PlayerId, boolean>>;
  onToggle?: (id: PlayerId) => void;
  showNames?: boolean;
  className?: string;
}) {
  const others = players.filter((p) => p.id !== me);
  if (others.length === 0) return null;

  const selectedSet = new Set(selected);
  const count = others.length;
  const cardW = count <= 5 ? 46 : count <= 9 ? 40 : count <= 14 ? 34 : 28;
  const startDeg = count <= 3 ? 215 : count <= 7 ? 190 : 172;
  const endDeg = count <= 3 ? 325 : count <= 7 ? 350 : 368;

  return (
    <div className={cx('pointer-events-none relative mx-auto w-full max-w-[540px]', className)} data-testid="table-seats">
      {others.map((p, idx) => {
        const tRatio = count === 1 ? 0.5 : idx / (count - 1);
        const deg = startDeg + tRatio * (endDeg - startDeg);
        const rad = (deg * Math.PI) / 180;
        // лёгкий шахматный сдвиг радиуса, если игроков больше 11, чтобы подписи не слипались
        const radialOffset = count > 11 ? (idx % 2 === 0 ? 1.03 : 0.87) : 1;
        const xPct = 50 + Math.cos(rad) * 39 * radialOffset;
        const yPct = 62 + Math.sin(rad) * 33 * radialOffset;
        const isSelected = selectedSet.has(p.id);
        const canPick = Boolean(onToggle && candidates?.has(p.id));
        const hasVoted = Boolean(voted[p.id]);
        const revealed = !p.alive && p.role && p.team;

        return (
          <div
            key={p.id}
            className="absolute -translate-x-1/2 -translate-y-1/2 transition-transform duration-200"
            style={{
              left: `${xPct.toFixed(1)}%`,
              top: `${yPct.toFixed(1)}%`,
              zIndex: Math.round(yPct),
            }}
          >
            <button
              type="button"
              disabled={!canPick}
              onClick={() => canPick && onToggle?.(p.id)}
              aria-pressed={canPick ? isSelected : undefined}
              data-testid={`seat-${p.id}`}
              className={cx(
                'pointer-events-auto group flex flex-col items-center rounded-xl p-1 transition',
                canPick ? 'cursor-pointer active:scale-95' : 'cursor-default',
                isSelected && '-translate-y-1.5',
                !p.alive && 'opacity-55',
              )}
            >
              <div
                className={cx(
                  'relative transition-all duration-200',
                  isSelected && 'ring-2 ring-gold-300 shadow-[0_0_20px_rgba(212,173,79,0.55)]',
                  canPick && !isSelected && 'group-hover:-translate-y-0.5',
                )}
                style={{
                  width: cardW,
                  height: Math.round(cardW * 1.5),
                  borderRadius: Math.max(6, cardW * 0.08),
                  transform: 'perspective(500px) rotateX(34deg)',
                  boxShadow: '0 10px 18px -6px rgba(0,0,0,0.92)',
                }}
              >
                {revealed ? (
                  <CardFace role={p.role!} team={p.team!} width={cardW} />
                ) : (
                  <CardBack width={cardW} />
                )}
              </div>
              {showNames ? (
                <>
                  <span
                    className={cx(
                      'mt-1 flex max-w-[74px] items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] leading-none font-semibold backdrop-blur-sm',
                      isSelected
                        ? 'border-gold-300/70 bg-gold-400/25 text-gold-100'
                        : 'border-white/10 bg-black/75 text-paper/90',
                      !p.alive && 'line-through text-muted',
                    )}
                  >
                    <span className="truncate">{p.name}</span>
                    {hasVoted ? <IconCheck size={10} className="shrink-0 text-ok" /> : null}
                  </span>
                  {revealed ? <span className="mt-0.5 text-[9px] leading-none font-medium text-gold-200/90">{roleName(p.role!)}</span> : null}
                </>
              ) : null}
            </button>
          </div>
        );
      })}
    </div>
  );
}
