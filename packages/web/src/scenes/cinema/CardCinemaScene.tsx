/**
 * Кинорежим: полноэкранные 3-секундные ролики со звуком поверх парящей карты над столом.
 */
import type { RoleId, Team } from '@mafia/engine';
import { useEffect, useRef, useState } from 'react';
import arsonistVideoUrl from '../../assets/cinema/arsonist.mp4';
import doctorVideoUrl from '../../assets/cinema/doctor.mp4';
import mafiaVideoUrl from '../../assets/cinema/mafia.mp4';
import maniacVideoUrl from '../../assets/cinema/maniac.mp4';
import poisonerVideoUrl from '../../assets/cinema/poisoner.mp4';
import { vibrate } from '../../settings/haptics';
import { usePrefs } from '../../settings/prefs';

export type CinemaEffect = 'mafia' | 'maniac' | 'doctor' | 'poisoner' | 'arsonist';

export const CINEMA_EFFECTS: readonly { id: CinemaEffect; label: string; caption: string; video: string }[] = [
  { id: 'mafia', label: 'Мафия', caption: '5 выстрелов и пороховой дым', video: mafiaVideoUrl },
  { id: 'maniac', label: 'Маньяк', caption: 'Удар кинжалом насквозь сзади', video: maniacVideoUrl },
  { id: 'doctor', label: 'Доктор', caption: 'Укол сыворотки и исцеление', video: doctorVideoUrl },
  { id: 'poisoner', label: 'Отравитель', caption: 'Кислота разъедает карту изнутри', video: poisonerVideoUrl },
  { id: 'arsonist', label: 'Поджигатель', caption: 'Карта сгорает в пламени', video: arsonistVideoUrl },
];

const END_HOLD_MS = 900;
const FALLBACK_END_MS = 6500;

export function CardCinemaScene({
  effect,
  playKey = 1,
  onComplete,
  hintText,
  onTapStage,
}: {
  effect: CinemaEffect;
  playKey?: number;
  onComplete?: () => void;
  hintText?: string;
  role?: RoleId;
  team?: Team;
  onTapStage?: () => void;
}) {
  const prefs = usePrefs();
  const item = CINEMA_EFFECTS.find((e) => e.id === effect) ?? CINEMA_EFFECTS[0]!;
  const videoRef = useRef<HTMLVideoElement>(null);
  const completedRef = useRef(onComplete);
  completedRef.current = onComplete;

  const doneRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const [ready, setReady] = useState(false);

  const clearTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
  };

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    clearTimers();
    completedRef.current?.();
  };

  useEffect(() => {
    setReady(false);
    doneRef.current = false;
    clearTimers();

    const addTimer = (ms: number, fn: () => void) => {
      const id = window.setTimeout(fn, ms);
      timersRef.current.push(id);
    };

    const video = videoRef.current;
    if (!video || typeof video.play !== 'function') {
      addTimer(150, finish);
      return clearTimers;
    }

    video.currentTime = 0;
    video.playbackRate = 1;
    video.muted = !prefs.sound;

    const attempt = video.play();
    if (!attempt || typeof attempt.catch !== 'function') {
      addTimer(150, finish);
      return clearTimers;
    }

    attempt.catch(() => {
      video.muted = true;
      const retry = video.play();
      if (retry && typeof retry.catch === 'function') retry.catch(() => finish());
      else finish();
    });

    if (effect === 'mafia' || effect === 'maniac') {
      addTimer(450, () => vibrate('impact'));
    } else if (effect === 'poisoner' || effect === 'arsonist') {
      addTimer(600, () => vibrate('impact'));
    } else if (effect === 'doctor') {
      addTimer(1200, () => vibrate('notify'));
    }

    addTimer(FALLBACK_END_MS, finish);

    return clearTimers;
  }, [effect, playKey, prefs.sound]);

  const handleEnded = () => {
    if (doneRef.current) return;
    const id = window.setTimeout(finish, END_HOLD_MS);
    timersRef.current.push(id);
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-black select-none"
      onClick={onTapStage}
      data-testid={`cinema-scene-${effect}`}
    >
      <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
        <video
          key={`${effect}-${playKey}`}
          ref={videoRef}
          src={item.video}
          playsInline
          preload="auto"
          muted={!prefs.sound}
          onLoadedData={() => setReady(true)}
          onPlaying={() => setReady(true)}
          onEnded={handleEnded}
          onError={finish}
          className="absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-300"
          style={{ opacity: ready ? 1 : 0 }}
        />
        <div className="pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black to-transparent" aria-hidden />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black to-transparent" aria-hidden />
      </div>

      {hintText ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-20 z-10 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-6 pt-8 pb-3 text-center">
          <p className="mx-auto max-w-xs font-display text-lg text-paper/95 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
            {hintText}
          </p>
        </div>
      ) : null}
    </div>
  );
}
