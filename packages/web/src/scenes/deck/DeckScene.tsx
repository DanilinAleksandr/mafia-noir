/**
 * Сцена «Колода» — получение роли за столом выбранной локации.
 *
 * На столе лежит карта рубашкой вверх (`theme.dayImage`). По нажатию запускается видео
 * вытягивания карты (`theme.pickupVideos`), затем карту подхватывает `HoloCard` и переворачивает
 * лицом. По «Я ознакомился с ролью» карта переворачивается обратно и ложится на стол
 * через видео укладки (`theme.putdownVideos`, ровно или с броском) или быстрым переходом.
 */
import type { PlayerId } from '@mafia/engine';
import { gsap } from 'gsap';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HoloCard } from '../../components/HoloCard';
import { CardBack, CardFace } from '../../components/RoleCard';
import { TableBackdrop, TableBackdropOwnedContext } from '../../components/TableStage';
import { TableThemeContext, applyVideoDuration, pickRandom } from '../../components/tableThemes';
import { roleName, t } from '../../i18n';
import { vibrate } from '../../settings/haptics';
import { usePrefs } from '../../settings/prefs';
import { TEAM_PALETTE } from '../../theme/tokens';
import { sfx } from '../audio/sfx';
import type { SceneOf } from '../types';
import { useSceneTimeline } from '../useSceneTimeline';

/** Опорные моменты таймлайна, с. */
const T = {
  wait: 1.0,
  lift: 1.02,
  fly: 1.06,
  land: 4.95,
  flip: 5.02,
  flash: 5.3,
  name: 5.5,
  shown: 6.6,
};

export default function DeckScene({ view, name, quality, onComplete }: SceneOf<'roleReveal'>) {
  const backdropOwned = useContext(TableBackdropOwnedContext);
  const theme = useContext(TableThemeContext);
  const prefs = usePrefs();
  const you = view.you;
  const root = useRef<HTMLDivElement>(null);
  const pickupVideoRef = useRef<HTMLVideoElement>(null);
  const putdownVideoRef = useRef<HTMLVideoElement>(null);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);
  const [size] = useState(() => ({ w: Math.min(window.innerWidth, 480), h: window.innerHeight }));
  const [pickupUrl] = useState(() => pickRandom(theme.pickupVideos));
  const [putdownUrl] = useState(() => pickRandom(theme.putdownVideos));
  const [pickupActive, setPickupActive] = useState(false);
  const [putdownActive, setPutdownActive] = useState(false);
  const reduced = quality === 'reduced';
  const teammates = useMemo(
    () => (you?.team === 'black' ? view.players.filter((p) => p.team === 'black' && p.id !== you.id) : []),
    [view.players, you],
  );

  // Компоновка подогнана к позиции поднятой карты в конце `card-pickup.mp4` (~18.2%–58.8% высоты экрана)
  const TOP = Math.round(size.h * 0.182);
  const TITLE_H = 108;
  const MATES_H = teammates.length > 0 ? 104 : 0;
  const BUTTON_H = 88;
  const maxFitH = size.h - TOP - TITLE_H - MATES_H - BUTTON_H - 12;
  const idealH = Math.round(size.h * 0.406);
  const cardH = Math.max(180, Math.round(Math.min(idealH, maxFitH, size.w * 0.65 * 1.5)));
  const cardW = Math.round(cardH / 1.5);
  const centerY = TOP + cardH / 2;
  const titleTop = TOP + cardH + 10;
  // Подсказка под картой на столе (~41.5%–57% высоты в `dayImage`)
  const promptTop = Math.round(size.h * 0.62);

  const team = you?.team ?? 'red';
  const palette = TEAM_PALETTE[team];
  const roleTitle = you ? roleName(you.role) : '';
  const letters = useMemo(() => Array.from(roleTitle), [roleTitle]);
  const hiding = useRef(false);
  const taken = useRef(false);
  const completedRef = useRef(false);
  const pickupTimerRef = useRef<number | null>(null);
  const putdownTimerRef = useRef<number | null>(null);
  const putdownFrameCleanupRef = useRef<(() => void) | null>(null);

  const pausePickupAtEnd = useCallback(() => {
    if (pickupTimerRef.current !== null) {
      window.clearTimeout(pickupTimerRef.current);
      pickupTimerRef.current = null;
    }
    const v = pickupVideoRef.current;
    if (v && typeof v.pause === 'function') v.pause();
  }, []);

  const stopPickupVideo = useCallback(() => {
    pausePickupAtEnd();
    setPickupActive(false);
  }, [pausePickupAtEnd]);

  const stopPutdownVideo = useCallback(() => {
    if (putdownFrameCleanupRef.current) {
      putdownFrameCleanupRef.current();
      putdownFrameCleanupRef.current = null;
    }
    if (putdownTimerRef.current !== null) {
      window.clearTimeout(putdownTimerRef.current);
      putdownTimerRef.current = null;
    }
    const v = putdownVideoRef.current;
    if (v && typeof v.pause === 'function') v.pause();
    setPutdownActive(false);
  }, []);

  const coverTableForReveal = useCallback(() => {
    const pv = putdownVideoRef.current;
    if (pv && pv.readyState >= 2) {
      if (pv.currentTime !== 0) pv.currentTime = 0;
      if (typeof pv.pause === 'function') pv.pause();
      setPutdownActive(true);
      setPickupActive(false);
    }
  }, []);

  const finishPutdown = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    stopPutdownVideo();
    onComplete();
  }, [onComplete, stopPutdownVideo]);

  const finishVideoToFlip = useCallback(() => {
    pausePickupAtEnd();
    const pv = pickupVideoRef.current;
    if (!prefs.pickupAnim || !pv || pv.readyState < 2) {
      coverTableForReveal();
    }
    const tl = timelineRef.current;
    if (tl && tl.time() < T.land) {
      tl.time(T.land);
      tl.play();
    }
  }, [coverTableForReveal, pausePickupAtEnd, prefs.pickupAnim]);

  const startPickupVideo = useCallback(() => {
    const v = pickupVideoRef.current;
    if (!prefs.pickupAnim || reduced || !v || typeof v.play !== 'function') {
      stopPickupVideo();
      coverTableForReveal();
      const tl = timelineRef.current;
      if (tl && tl.time() < T.land - 0.35) tl.time(T.land - 0.35);
      return;
    }
    setPickupActive(true);
    v.currentTime = 0;
    v.muted = !prefs.sound;
    applyVideoDuration(v, prefs.videoDuration);
    const p = v.play();
    if (!p || typeof p.catch !== 'function') {
      finishVideoToFlip();
      return;
    }
    p.catch(() => {
      v.muted = true;
      const retry = v.play();
      if (retry && typeof retry.catch === 'function') retry.catch(() => finishVideoToFlip());
      else finishVideoToFlip();
    });
    if (pickupTimerRef.current !== null) window.clearTimeout(pickupTimerRef.current);
    pickupTimerRef.current = window.setTimeout(finishVideoToFlip, Math.round(prefs.videoDuration * 1000) + 1200);
  }, [coverTableForReveal, finishVideoToFlip, prefs.pickupAnim, prefs.sound, prefs.videoDuration, reduced, stopPickupVideo]);

  const startPutdownVideo = useCallback(() => {
    const v = putdownVideoRef.current;
    if (!v || typeof v.play !== 'function') {
      finishPutdown();
      return;
    }
    setPutdownActive(true);
    if (v.currentTime !== 0) v.currentTime = 0;
    v.muted = !prefs.sound;
    applyVideoDuration(v, prefs.videoDuration);

    const handoffToVideo = () => {
      if (putdownFrameCleanupRef.current) {
        putdownFrameCleanupRef.current();
        putdownFrameCleanupRef.current = null;
      }
      const flyer = root.current?.querySelectorAll('.dk-flyer');
      if (flyer && flyer.length > 0) gsap.set(flyer, { autoAlpha: 0 });
      setPickupActive(false);
    };

    type VideoWithFrameCb = HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    const vf = v as VideoWithFrameCb;
    let frameHandle: number | null = null;
    let rafHandle: number | null = null;
    let done = false;
    const onFirstFrame = () => {
      if (done) return;
      done = true;
      handoffToVideo();
    };
    const onPlaying = () => {
      rafHandle = window.requestAnimationFrame(onFirstFrame);
    };
    const safetyFrameTimer = window.setTimeout(onFirstFrame, 160);
    if (typeof vf.requestVideoFrameCallback === 'function') {
      frameHandle = vf.requestVideoFrameCallback(onFirstFrame);
    } else {
      v.addEventListener('playing', onPlaying, { once: true });
    }
    putdownFrameCleanupRef.current = () => {
      done = true;
      window.clearTimeout(safetyFrameTimer);
      if (frameHandle !== null && typeof vf.cancelVideoFrameCallback === 'function') {
        vf.cancelVideoFrameCallback(frameHandle);
      }
      v.removeEventListener('playing', onPlaying);
      if (rafHandle !== null) window.cancelAnimationFrame(rafHandle);
    };

    const p = v.play();
    if (!p || typeof p.catch !== 'function') {
      finishPutdown();
      return;
    }
    p.catch(() => {
      v.muted = true;
      const retry = v.play();
      if (retry && typeof retry.catch === 'function') retry.catch(() => finishPutdown());
      else finishPutdown();
    });
    if (putdownTimerRef.current !== null) window.clearTimeout(putdownTimerRef.current);
    putdownTimerRef.current = window.setTimeout(finishPutdown, Math.round(prefs.videoDuration * 1000) + 1200);
  }, [finishPutdown, prefs.sound, prefs.videoDuration]);

  useEffect(
    () => () => {
      stopPickupVideo();
      stopPutdownVideo();
    },
    [stopPickupVideo, stopPutdownVideo],
  );

  useSceneTimeline(root, (tl) => {
    timelineRef.current = tl;
    const q = (sel: string) => root.current?.querySelectorAll(sel) ?? [];
    const restY = Math.round(size.h * 0.492) - centerY;
    const restScale = Math.round(size.h * 0.168) / cardW;

    // До взятия физическая карта уже нарисована на столе (`dayImage`), 3D-карта скрыта
    tl.set('.dk-flyer', { x: 0, y: restY, scale: restScale, rotationX: 52, rotation: 0, autoAlpha: 0 }, 0);
    tl.set('.dk-flipper', { rotationY: 0 }, 0);
    tl.set(['.dk-flash', '.dk-ring'], { autoAlpha: 0 }, 0);
    tl.set(['.dk-letter', '.dk-desc', '.dk-team', '.dk-buttons', '.dk-mate'], { autoAlpha: 0 }, 0);

    // 1. появление заголовка и приглашения взять карту со стола
    tl.fromTo('.dk-title', { autoAlpha: 0, y: -10 }, { autoAlpha: 1, y: 0, duration: 0.45, ease: 'power2.out' }, 0.05);
    tl.fromTo('.dk-prompt', { autoAlpha: 0, y: 6 }, { autoAlpha: 1, y: 0, duration: 0.35 }, 0.35);
    tl.addPause(T.wait);

    // 2. вытягивание карты: играет `pickupUrl`, затем в точке `T.land` карту подхватывает `.dk-flyer`
    tl.to(['.dk-prompt', '.dk-subtitle'], { autoAlpha: 0, duration: 0.2 }, T.lift);
    tl.call(
      () => {
        taken.current = true;
        sfx.play('deal');
        vibrate('tap');
        startPickupVideo();
      },
      undefined,
      T.fly,
    );
    // Без видео плавно поднимаем 3D-карту сами в конце окна `[T.land - 0.35 .. T.land]`
    const dimOpacity = prefs.pickupAnim && !reduced ? 0.6 : 0.88;
    tl.to('.dk-dim', { autoAlpha: dimOpacity, duration: 0.5, ease: 'power2.out' }, T.land - 0.5);
    if (reduced || !prefs.pickupAnim) {
      tl.set('.dk-flyer', { autoAlpha: 1 }, T.land - 0.34);
      tl.to('.dk-flyer', { x: 0, y: 0, scale: 1, rotationX: 0, duration: 0.34, ease: 'power2.out' }, T.land - 0.34);
    } else {
      tl.set('.dk-flyer', { x: 0, y: 0, scale: 1, rotationX: 0, autoAlpha: 1 }, T.land);
    }

    // 3. переворот со вспышкой
    tl.call(
      () => {
        sfx.play('flip');
        vibrate('flip');
      },
      undefined,
      T.flip,
    );
    tl.to('.dk-flipper', { rotationY: 180, duration: reduced ? 0.28 : 0.52, ease: 'power2.inOut' }, T.flip);
    if (!reduced) {
      tl.call(() => sfx.play('reveal'), undefined, T.flash - 0.05);
      tl.fromTo('.dk-flash', { autoAlpha: 0 }, { autoAlpha: 0.85, duration: 0.08, ease: 'power1.out' }, T.flash);
      tl.to('.dk-flash', { autoAlpha: 0, duration: 0.5, ease: 'power2.out' }, T.flash + 0.08);
      tl.fromTo('.dk-ring', { autoAlpha: 0.85, scale: 0.5 }, { autoAlpha: 0, scale: 2.1, duration: 0.75, ease: 'power2.out' }, T.flash);
    }

    // 4. название роли, описание, напарники, кнопка
    if (reduced) {
      tl.to(['.dk-letter', '.dk-team', '.dk-desc'], { autoAlpha: 1, duration: 0.25 }, T.name);
    } else {
      tl.to('.dk-team', { autoAlpha: 1, duration: 0.35 }, T.name - 0.08);
      tl.fromTo(
        q('.dk-letter'),
        { autoAlpha: 0, y: 12, rotationX: -70 },
        { autoAlpha: 1, y: 0, rotationX: 0, duration: 0.36, ease: 'back.out(1.8)', stagger: 0.045 },
        T.name,
      );
      for (let i = 0; i < letters.length; i += 2) tl.call(() => sfx.play('tick', { volume: 0.32 }), undefined, T.name + i * 0.045);
      tl.fromTo('.dk-desc', { autoAlpha: 0, y: 8 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: 'power2.out' }, T.name + letters.length * 0.045 + 0.08);
    }
    tl.fromTo(q('.dk-mate'), { autoAlpha: 0, y: 24 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: 'back.out(1.4)', stagger: 0.1 }, T.shown - 0.5);
    tl.fromTo('.dk-buttons', { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: 0.35 }, T.shown - 0.3);
    tl.set({}, {}, T.shown);

    return {
      skip: () => {
        if (hiding.current) return;
        const time = tl.time();
        const started = taken.current || time > T.wait + 0.01;
        if (time < T.wait - 0.001) tl.seek(T.wait);
        else if (!started) {
          taken.current = true;
          tl.play(T.wait + 0.001);
        } else if (time < T.shown) {
          stopPickupVideo();
          coverTableForReveal();
          tl.progress(1);
        }
      },
    };
  }, []);

  useLayoutEffect(() => {
    sfx.preload(['deal', 'whoosh', 'flip', 'reveal', 'tick', 'hide']);
  }, []);

  const hide = useCallback(() => {
    if (hiding.current) return;
    hiding.current = true;
    pausePickupAtEnd();
    sfx.play('hide');
    vibrate('tap');
    const q = gsap.utils.selector(root);
    const pv = putdownVideoRef.current;
    const canPutdownVideo = prefs.putdownAnim && !reduced && Boolean(pv && typeof pv.play === 'function');

    if (canPutdownVideo && pv) {
      if (pv.currentTime !== 0) pv.currentTime = 0;
      if (typeof pv.pause === 'function') pv.pause();
      setPutdownActive(true);
      const back = gsap.timeline();
      back.to(q('.dk-buttons, .dk-desc, .dk-letter, .dk-team, .dk-mate, .dk-title'), { autoAlpha: 0, duration: 0.16 }, 0);
      back.to(q('.dk-dim'), { autoAlpha: 0, duration: 0.24 }, 0.04);
      back.to(q('.dk-flipper'), { rotationY: 360, duration: 0.28, ease: 'power2.inOut' }, 0.04);
      back.call(() => startPutdownVideo(), undefined, 0.28);
      return;
    }

    stopPickupVideo();
    const restY = Math.round(size.h * 0.492) - centerY;
    const restScale = Math.round(size.h * 0.168) / cardW;
    const back = gsap.timeline({ onComplete: finishPutdown });
    back.to(q('.dk-buttons, .dk-desc, .dk-letter, .dk-team, .dk-mate, .dk-title'), { autoAlpha: 0, duration: 0.18 }, 0);
    back.to(q('.dk-dim'), { autoAlpha: 0, duration: 0.35 }, 0.05);
    back.to(q('.dk-flipper'), { rotationY: 360, duration: reduced ? 0.18 : 0.38, ease: 'power2.inOut' }, 0.05);
    back.to(q('.dk-flyer'), { x: 0, y: restY, scale: restScale, rotationX: 52, duration: reduced ? 0.22 : 0.46, ease: 'power3.inOut' }, 0.12);
    back.to(root.current, { autoAlpha: 0, duration: 0.2 }, reduced ? 0.38 : 0.56);
  }, [cardW, centerY, finishPutdown, pausePickupAtEnd, prefs.putdownAnim, reduced, size.h, startPutdownVideo, stopPickupVideo]);

  if (!you) return null;
  return (
    <div ref={root} data-testid="role-reveal" data-scene="deck" className="fixed inset-0 z-30 overflow-hidden select-none">
      {!backdropOwned ? <TableBackdrop lit transition={false} /> : null}

      {/* Видео вытягивания карты со стола */}
      <div
        className={`pointer-events-none fixed inset-0 overflow-hidden ${
          pickupActive ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
          <video
            ref={pickupVideoRef}
            src={pickupUrl}
            playsInline
            preload="auto"
            muted={!prefs.sound}
            onLoadedMetadata={(e) => applyVideoDuration(e.currentTarget, prefs.videoDuration)}
            onEnded={finishVideoToFlip}
            onError={finishVideoToFlip}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
          <div className="absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black to-transparent" />
          <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black to-transparent" />
        </div>
      </div>

      {/* Видео обратной укладки карты на стол */}
      <div
        className={`pointer-events-none fixed inset-0 overflow-hidden ${
          putdownActive ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
          <video
            ref={putdownVideoRef}
            src={putdownUrl}
            playsInline
            preload="auto"
            muted={!prefs.sound}
            onLoadedMetadata={(e) => applyVideoDuration(e.currentTarget, prefs.videoDuration)}
            onEnded={finishPutdown}
            onError={finishPutdown}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
          <div className="absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black to-transparent" />
          <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black to-transparent" />
        </div>
      </div>

      <div className="dk-dim pointer-events-none fixed inset-0 bg-black/70 opacity-0" />

      {/* мягкий ореол и вспышка раскрытия */}
      <div
        className="dk-flash pointer-events-none fixed inset-0"
        style={{ background: `radial-gradient(45% 32% at 50% ${(centerY / size.h) * 100}%, #ffffffee, ${palette.primary}aa 45%, transparent 75%)` }}
      />

      <header className="dk-title safe-top fixed inset-x-0 top-0 pt-2 text-center">
        <p className="text-[11px] font-bold tracking-[0.4em] text-gold-300/85 uppercase">{t.game.yourRole}</p>
        <p className="dk-subtitle mt-16 font-display text-xl text-paper/90 italic">Ваша карта на столе</p>
      </header>

      <p className="dk-prompt pointer-events-none fixed inset-x-0 text-center" style={{ top: promptTop }}>
        <span className="inline-flex animate-pulse items-center gap-2 rounded-full border border-gold-400/40 bg-black/75 px-4 py-1.5 text-sm font-medium text-gold-100 backdrop-blur-sm">
          Возьмите вашу карту
        </span>
      </p>

      {/* кольцо вспышки */}
      <div
        className="dk-ring pointer-events-none fixed left-1/2 rounded-full border-2"
        style={{
          top: centerY - cardW * 0.55,
          width: cardW * 1.1,
          height: cardW * 1.1,
          marginLeft: -cardW * 0.55,
          borderColor: palette.trim,
          boxShadow: `0 0 36px ${palette.primary}`,
        }}
      />

      {/* главная карта: подхватывает видео в точке остановки и переворачивается */}
      <div
        className="dk-flyer fixed left-1/2"
        style={{
          top: centerY - cardH / 2,
          marginLeft: -cardW / 2,
          width: cardW,
          height: cardH,
          perspective: 1100,
        }}
      >
        <HoloCard width={cardW} disabled={reduced}>
          <div className="dk-flipper relative h-full w-full" style={{ transformStyle: 'preserve-3d' }}>
            <div className="absolute inset-0" style={{ backfaceVisibility: 'hidden' }}>
              <CardBack width={cardW} />
            </div>
            <div className="absolute inset-0" style={{ transform: 'rotateY(180deg)', backfaceVisibility: 'hidden' }}>
              <CardFace role={you.role} team={you.team} width={cardW} holo />
            </div>
          </div>
        </HoloCard>
      </div>

      {/* название и описание — снаружи под картой */}
      <div className="fixed inset-x-0 px-6 text-center" style={{ top: titleTop }}>
        <p className="dk-team text-[11px] font-bold tracking-[0.32em] uppercase" style={{ color: palette.trim }}>
          {t.teams[team].name} · {t.teams[team].plural}
        </p>
        <h2
          className="mt-1 font-display text-[32px] leading-tight font-bold"
          style={{ perspective: 400, textShadow: `0 0 24px ${palette.primary}` }}
          data-testid="revealed-role"
          aria-label={roleTitle}
        >
          {letters.map((ch, i) => (
            <span key={i} className="dk-letter inline-block" aria-hidden style={{ whiteSpace: 'pre' }}>
              {ch}
            </span>
          ))}
        </h2>
        <p className="dk-desc mx-auto mt-1 max-w-xs text-[14px] leading-snug text-paper/80">{t.roles[you.role].short}</p>
      </div>

      {/* напарники мафии */}
      {teammates.length > 0 ? (
        <div className="fixed inset-x-0 flex justify-center gap-3" style={{ top: titleTop + TITLE_H }}>
          {teammates.map((p) => (
            <Mate key={p.id} id={p.id} name={name(p.id)} role={p.role} />
          ))}
        </div>
      ) : null}

      <div className="dk-buttons safe-bottom fixed inset-x-0 bottom-0 mx-auto flex max-w-md gap-3 px-5 pb-4" onPointerDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          data-testid="role-ok"
          onClick={hide}
          className="h-14 flex-1 rounded-2xl bg-gradient-to-b from-gold-300 to-gold-500 font-semibold text-ink shadow-[0_8px_24px_-10px_rgb(212_173_79/0.7)] active:scale-[0.98]"
        >
          Я ознакомился с ролью
        </button>
      </div>
    </div>
  );
}

function Mate({ id, name, role }: { id: PlayerId; name: string; role: import('@mafia/engine').RoleId | null }) {
  return (
    <div className="dk-mate flex w-20 flex-col items-center text-center" data-testid="teammate" data-id={id}>
      <div className="relative" style={{ width: 52, height: 78 }}>
        {role ? <CardFace role={role} team="black" width={52} /> : <CardBack width={52} />}
      </div>
      <span className="mt-1 w-full truncate text-xs font-semibold text-paper/90">{name}</span>
      {role ? <span className="text-[10px] text-team-black-gold">{roleName(role)}</span> : null}
    </div>
  );
}
