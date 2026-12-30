/**
 * Живой POV-стол (поверхность у ближнего края) и видео-переходы света.
 *
 * TableBackdrop — неподвижная основа (день и ночь + случайная видео-вариация включения/выключения света).
 */
import { createContext, type MutableRefObject, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { usePrefs } from '../settings/prefs';
import { TableThemeContext, applyVideoDuration, pickRandom } from './tableThemes';
import { cx } from './ui';

/** Показывает вложенным сценам (`DeckScene`, `TableMorningScene`), что общий `TableBackdrop` уже смонтирован экраном. */
export const TableBackdropOwnedContext = createContext(false);

const preloadedVideoUrls = new Set<string>();

function preloadVideoOnce(url: string | undefined): void {
  if (!url || preloadedVideoUrls.has(url) || typeof document === 'undefined') return;
  preloadedVideoUrls.add(url);
  try {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.src = url;
    v.load();
  } catch {
    // без предзагрузки
  }
}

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
  const litRef = useRef(lit);
  litRef.current = lit;
  const videoDurationRef = useRef(prefs.videoDuration);
  videoDurationRef.current = prefs.videoDuration;
  const videoRef = useRef<HTMLVideoElement>(null);
  const fallbackTimerRef = useRef<number | null>(null);
  const onTransitionRef = useRef(onTransitionState);
  onTransitionRef.current = onTransitionState;

  const [displayedLit, setDisplayedLit] = useState(lit);
  const [videoState, setVideoState] = useState<{ kind: 'off' | 'on'; url: string } | null>(null);
  const [videoVisible, setVideoVisible] = useState(false);
  const fadingOutRef = useRef(false);

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  const finishTransition = useCallback(() => {
    clearFallbackTimer();
    fadingOutRef.current = false;
    setDisplayedLit(litRef.current);
    setVideoVisible(false);
    setVideoState(null);
    onTransitionRef.current?.(null);
  }, [clearFallbackTimer]);

  // если пользователь включил reduceMotion или отключил transition во время проигрывания — сразу завершаем
  useEffect(() => {
    if (videoState && (!transition || prefs.reduceMotion)) {
      finishTransition();
    }
  }, [videoState, transition, prefs.reduceMotion, finishTransition]);

  // мягкий прогрев первых клипов текущей темы без дублей
  useEffect(() => {
    if (prefs.reduceMotion) return;
    preloadVideoOnce(theme.lampOffVideos[0]);
    preloadVideoOnce(theme.lampOnVideos[0]);
  }, [prefs.reduceMotion, theme.lampOffVideos, theme.lampOnVideos]);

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

  // смена длительности во время проигрывания обновляет playbackRate без перезапуска
  useEffect(() => {
    if (!videoState) return;
    const video = videoRef.current;
    if (video) applyVideoDuration(video, prefs.videoDuration);
  }, [videoState, prefs.videoDuration]);

  useEffect(() => {
    if (skipRef) skipRef.current = videoState ? finishTransition : null;
    if (!videoState) return;

    let cancelled = false;
    const video = videoRef.current;
    if (!video || typeof video.play !== 'function') {
      finishTransition();
      return;
    }

    video.currentTime = 0;
    applyVideoDuration(video, videoDurationRef.current);
    const attempt = video.play();
    if (!attempt || typeof attempt.catch !== 'function') {
      finishTransition();
      return;
    }
    attempt.catch(() => {
      if (cancelled) return;
      // политика автозапуска без жеста: повторяем без звука, чтобы анимация точно прошла
      video.muted = true;
      const retry = video.play();
      if (retry && typeof retry.catch === 'function') {
        retry.catch(() => {
          if (!cancelled) finishTransition();
        });
      } else {
        finishTransition();
      }
    });

    clearFallbackTimer();
    fadingOutRef.current = false;
    // таймаут на буферизацию до старта воспроизведения (не держим экран скрытым 8 с при энергосбережении)
    fallbackTimerRef.current = window.setTimeout(() => {
      if (!cancelled) finishTransition();
    }, 4000);
    return () => {
      cancelled = true;
      clearFallbackTimer();
      if (skipRef) skipRef.current = null;
    };
  }, [videoState, finishTransition, clearFallbackTimer, skipRef]);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-black" aria-hidden>
      <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
        <img
          src={theme.nightImage}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-500"
          style={{ opacity: displayedLit ? 0 : 1 }}
          draggable={false}
        />
        <img
          src={theme.dayImage}
          alt=""
          className="absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-500"
          style={{ opacity: displayedLit ? 1 : 0 }}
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
            onPlaying={() => {
              if (fadingOutRef.current) return;
              setVideoVisible(true);
              setDisplayedLit(litRef.current);
              clearFallbackTimer();
              fallbackTimerRef.current = window.setTimeout(() => {
                finishTransition();
              }, Math.round(videoDurationRef.current * 1000) + 1500);
            }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              const fadeWindow = 0.32 * (el.playbackRate || 1);
              if (Number.isFinite(el.duration) && el.duration > 0 && el.currentTime >= el.duration - fadeWindow) {
                fadingOutRef.current = true;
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
