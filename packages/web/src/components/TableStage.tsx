/**
 * Живой POV-стол (гранитная поверхность у ближнего края) и видео-переходы света.
 *
 * TableBackdrop — неподвижная основа (день и ночь + случайная видео-вариация включения/выключения света).
 * TableSeats — опциональная раскладка карт по кругу (оставлена для совместимости).
 */
import type { PlayerId, ViewPlayer } from '@mafia/engine';
import { createContext, type MutableRefObject, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { roleName } from '../i18n';
import { usePrefs } from '../settings/prefs';
import { IconCheck } from './icons';
import { CardBack, CardFace } from './RoleCard';
import { TableThemeContext, applyVideoDuration, pickRandom } from './tableThemes';
import { cx } from './ui';

/** Показывает вложенным сценам (`DeckScene`, `TableMorningScene`), что общий `TableBackdrop` уже смонтирован экраном. */
export const TableBackdropOwnedContext = createContext(false);

export function TableBackdrop({
  lit,
  dim = false,
  transition = true,
  onTransitionState,
  skipRef,
}: {
  /** Включён ли свет над столом (день/обсуждение/финал — true, ночь — false). */
  lit: boolean;
  /** Лёгкое затемнение поверх стола, чтобы текстовые панели читались контрастнее. */
  dim?: boolean;
  /** Проигрывать ли видео-переход при смене `lit`. */
  transition?: boolean;
  /** Уведомляет родителя о старте и завершении видео-перехода света. */
  onTransitionState?: (kind: 'off' | 'on' | null) => void;
  /** Ссылка на функцию мгновенного пропуска текущего видео-перехода. */
  skipRef?: MutableRefObject<(() => void) | null>;
}) {
  const prefs = usePrefs();
  const theme = useContext(TableThemeContext);
  const prevLit = useRef(lit);
  const videoRef = useRef<HTMLVideoElement>(null);
  const onTransitionRef = useRef(onTransitionState);
  onTransitionRef.current = onTransitionState;

  const [videoState, setVideoState] = useState<{ kind: 'off' | 'on'; url: string } | null>(null);
  const [videoVisible, setVideoVisible] = useState(false);

  const finishTransition = useCallback(() => {
    setVideoVisible(false);
    setVideoState(null);
    onTransitionRef.current?.(null);
  }, []);

  useEffect(() => {
    if (prevLit.current === lit) return;
    prevLit.current = lit;
    if (!transition || prefs.reduceMotion) {
      finishTransition();
      return;
    }
    const nextKind = lit ? 'on' : 'off';
    const nextUrl = pickRandom(lit ? theme.lampOnVideos : theme.lampOffVideos);
    setVideoVisible(false);
    setVideoState({ kind: nextKind, url: nextUrl });
    onTransitionRef.current?.(nextKind);
  }, [lit, transition, prefs.reduceMotion, finishTransition, theme]);

  useEffect(() => {
    if (skipRef) skipRef.current = videoState ? finishTransition : null;
    if (!videoState) return;

    const video = videoRef.current;
    if (!video || typeof video.play !== 'function') {
      finishTransition();
      return;
    }

    video.currentTime = 0;
    applyVideoDuration(video, prefs.videoDuration);
    const attempt = video.play();
    if (!attempt || typeof attempt.catch !== 'function') {
      finishTransition();
      return;
    }
    attempt.catch(() => {
      // политика автозапуска без жеста: повторяем без звука, чтобы анимация точно прошла
      video.muted = true;
      const retry = video.play();
      if (retry && typeof retry.catch === 'function') retry.catch(() => finishTransition());
      else finishTransition();
    });

    const fallback = window.setTimeout(finishTransition, Math.round(prefs.videoDuration * 1000) + 1200);
    return () => {
      window.clearTimeout(fallback);
      if (skipRef) skipRef.current = null;
    };
  }, [videoState, finishTransition, skipRef, prefs.videoDuration]);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-black" aria-hidden>
      <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
        <img
          src={theme.nightImage}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-500"
          style={{ opacity: lit ? 0 : 1 }}
          draggable={false}
        />
        <img
          src={theme.dayImage}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-500"
          style={{ opacity: lit ? 1 : 0 }}
          draggable={false}
        />
        {videoState ? (
          <video
            key={`${videoState.kind}-${videoState.url}`}
            ref={videoRef}
            src={videoState.url}
            playsInline
            preload="auto"
            muted={!prefs.sound}
            onLoadedMetadata={(e) => applyVideoDuration(e.currentTarget, prefs.videoDuration)}
            onPlaying={() => setVideoVisible(true)}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              const fadeWindow = 0.32 * (el.playbackRate || 1);
              if (Number.isFinite(el.duration) && el.duration > 0 && el.currentTime >= el.duration - fadeWindow) {
                setVideoVisible(false);
              }
            }}
            onEnded={finishTransition}
            onError={finishTransition}
            className="absolute inset-0 h-full w-full object-cover object-center transition-opacity"
            style={{
              opacity: videoVisible ? 1 : 0,
              transitionDuration: videoVisible ? '180ms' : '320ms',
            }}
          />
        ) : null}
        {/* мягкое растворение боковых краёв на широких экранах */}
        <div className="absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black to-transparent" />
        <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black to-transparent" />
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

/** Расположение карточек других игроков, лежащих на каменной поверхности стола в 3D-перспективе. */
export function TableSeats({
  players,
  me,
  selected = [],
  candidates,
  voted = {},
  onToggle,
  showNames = true,
  viewportLocked = true,
  className,
}: {
  players: ViewPlayer[];
  me: PlayerId | null;
  selected?: PlayerId[];
  candidates?: Set<PlayerId>;
  voted?: Partial<Record<PlayerId, boolean>>;
  onToggle?: (id: PlayerId) => void;
  showNames?: boolean;
  /** Привязывать ли координаты строго к оверлею стола `TableBackdrop` (`fixed inset-0 z-[5]`). */
  viewportLocked?: boolean;
  className?: string;
}) {
  const others = players.filter((p) => p.id !== me);
  if (others.length === 0) return null;

  const selectedSet = new Set(selected);
  const count = others.length;
  const cardW = count <= 5 ? 46 : count <= 9 ? 40 : count <= 14 ? 34 : 28;
  const startDeg = count <= 3 ? 215 : count <= 6 ? 195 : 178;
  const endDeg = count <= 3 ? 325 : count <= 6 ? 345 : 362;

  const seatsInner = (
    <div
      className={cx(
        'pointer-events-none relative mx-auto h-full w-full max-w-[540px]',
        !viewportLocked && className,
      )}
      data-testid={viewportLocked ? undefined : 'table-seats'}
    >
      {others.map((p, idx) => {
        const tRatio = count === 1 ? 0.5 : idx / (count - 1);
        const deg = startDeg + tRatio * (endDeg - startDeg);
        const rad = (deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

        const radialOffset = count > 10 ? (idx % 2 === 0 ? 1.0 : 0.78) : 1;
        const xPct = 50 + cos * 35 * radialOffset;
        const yPct = 60.5 + sin * 14.2 * radialOffset;

        const depthFactor = 0.78 + 0.24 * (1 + sin);
        const tilt = 55 + (1 - Math.abs(sin) * 0.5) * 4 + (sin < -0.5 ? 4 : 0);
        const yaw = -cos * 16;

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
                isSelected && '-translate-y-1',
                !p.alive && 'opacity-60',
              )}
            >
              <div
                className={cx(
                  'relative overflow-hidden transition-all duration-200',
                  isSelected && 'ring-2 ring-gold-300',
                  canPick && !isSelected && 'group-hover:-translate-y-0.5',
                )}
                style={{
                  width: cardW,
                  height: Math.round(cardW * 1.5),
                  borderRadius: Math.max(6, cardW * 0.08),
                  transform: `perspective(560px) scale(${depthFactor.toFixed(2)}) rotateX(${tilt.toFixed(1)}deg) rotateZ(${yaw.toFixed(1)}deg)`,
                  transformOrigin: 'center bottom',
                  boxShadow: isSelected
                    ? '0 3px 0 #d4af37, 0 6px 14px rgba(212,173,79,0.55)'
                    : '0 2px 0 rgba(24,20,17,0.95), 0 4px 7px rgba(0,0,0,0.9)',
                }}
              >
                {revealed ? (
                  <CardFace role={p.role!} team={p.team!} width={cardW} />
                ) : (
                  <CardBack width={cardW} />
                )}
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-0 rounded-[inherit] bg-gradient-to-b from-white/10 via-transparent to-black/30"
                />
              </div>
              {showNames ? (
                <>
                  <span
                    className={cx(
                      'mt-0.5 flex max-w-[74px] items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] leading-none font-semibold backdrop-blur-sm',
                      isSelected
                        ? 'border-gold-300/70 bg-gold-400/25 text-gold-100'
                        : 'border-white/15 bg-black/80 text-paper/90',
                      !p.alive && 'line-through text-muted',
                    )}
                  >
                    <span className="truncate">{p.name}</span>
                    {hasVoted ? <IconCheck size={10} className="shrink-0 text-ok" /> : null}
                  </span>
                  {revealed ? (
                    <span className="mt-0.5 rounded bg-black/75 px-1 text-[9px] leading-tight font-medium text-gold-200/95">
                      {roleName(p.role!)}
                    </span>
                  ) : null}
                </>
              ) : null}
            </button>
          </div>
        );
      })}
    </div>
  );

  if (!viewportLocked) return seatsInner;

  return (
    <div
      className={cx('pointer-events-none fixed inset-0 z-[5] overflow-hidden', className)}
      data-testid="table-seats"
    >
      {seatsInner}
    </div>
  );
}
