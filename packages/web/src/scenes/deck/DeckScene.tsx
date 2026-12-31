/**
 * Сцена «Колода» — получение роли за столом выбранной локации.
 *
 * 1. На столе лежит карта рубашкой вверх (`theme.dayImage`).
 * 2. По нажатию играет `pickupUrl` (таймлайн ставится на паузу на время видео),
 *    а затем подменяется пустой стол (`theme.emptyImage`) и `HoloCard` с точной геометрией `object-cover`.
 * 3. На первом же жесте заранее прогревается `putdownVideo` для мгновенного старта на мобильных.
 * 4. По «Я ознакомился с ролью» `HoloCard` фиксируется ровно (0°), переворачивается рубашкой вверх
 *    над пустым столом, и `.dk-flyer` скрывается только после реального первого кадра `putdownVideo`.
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

function computeLiftedRect(viewW: number, viewH: number, lifted: { top: number; height: number }) {
  const cw = Math.min(viewW, 540);
  const ch = viewH;
  const videoAspect = 9 / 16;
  const renderedH = cw / ch > videoAspect ? cw / videoAspect : ch;
  const offsetY = cw / ch > videoAspect ? (ch - renderedH) / 2 : 0;
  const top = Math.round(offsetY + renderedH * lifted.top);
  const cardH = Math.round(renderedH * lifted.height);
  const cardW = Math.round(cardH / 1.5);
  if (top >= 40 && viewH - (top + cardH + 6) >= 165) {
    return {
      top,
      cardW,
      cardH,
      centerY: top + cardH / 2,
    };
  }
  const safeTop = Math.min(40, Math.round(viewH * 0.08));
  const minBottom = Math.min(180, Math.round(viewH * 0.48));
  const maxCardH = Math.max(88, viewH - safeTop - minBottom - 6);
  const nextCardH = Math.min(cardH, maxCardH);
  const nextCardW = Math.round(nextCardH / 1.5);
  return {
    top: safeTop,
    cardW: nextCardW,
    cardH: nextCardH,
    centerY: safeTop + nextCardH / 2,
  };
}

export default function DeckScene({ view, name, quality, onComplete }: SceneOf<'roleReveal'>) {
  const backdropOwned = useContext(TableBackdropOwnedContext);
  const theme = useContext(TableThemeContext);
  const prefs = usePrefs();
  const you = view.you;
  const root = useRef<HTMLDivElement>(null);
  const pickupVideoRef = useRef<HTMLVideoElement>(null);
  const putdownVideoRef = useRef<HTMLVideoElement>(null);
  const timelineRef = useRef<gsap.core.Timeline | null>(null);
  const [size, setSize] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  useEffect(() => {
    const update = () => {
      const box = root.current?.getBoundingClientRect();
      if (box && box.width > 0 && box.height > 0) {
        setSize({ w: Math.round(box.width), h: Math.round(box.height) });
      } else {
        setSize({ w: window.innerWidth, h: window.innerHeight });
      }
    };
    update();
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver !== 'undefined' && root.current ? new ResizeObserver(update) : null;
    if (ro && root.current) ro.observe(root.current);
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, []);
  const [pickupUrl] = useState(() => pickRandom(theme.pickupVideos));
  const [putdownUrl] = useState(() => pickRandom(theme.putdownVideos));
  const [pickupActive, setPickupActive] = useState(false);
  const pickupActiveRef = useRef(false);
  const putdownActiveRef = useRef(false);
  const pickupFailedRef = useRef(false);
  const putdownFailedRef = useRef(false);
  const pickupPlayTokenRef = useRef(0);
  const putdownPlayTokenRef = useRef(0);
  const exitTimelineRef = useRef<gsap.core.Timeline | null>(null);
  const [putdownReady, setPutdownReady] = useState(false);
  const [showEmptyTable, setShowEmptyTable] = useState(false);
  const [holoUnlocked, setHoloUnlocked] = useState(false);
  const [promptHidden, setPromptHidden] = useState(false);
  const reduced = quality === 'reduced';
  const canPickupVideo = prefs.pickupAnim && !reduced;
  const canPutdownVideo = prefs.putdownAnim && !reduced;
  const teammates = useMemo(
    () => (you?.team === 'black' ? view.players.filter((p) => (p.ally ?? p.team === 'black') && p.id !== you.id) : []),
    [view.players, you],
  );

  // Точные координаты поднятой карты в `object-cover` для текущей локации
  const rect = useMemo(
    () => computeLiftedRect(size.w, size.h, theme.liftedCard),
    [size.h, size.w, theme.liftedCard],
  );
  const { cardW, cardH, centerY } = rect;
  const titleTop = rect.top + cardH + 6;
  const promptTop = Math.round(size.h * 0.62);
  const compactMeta = size.h < 720 || teammates.length > 0;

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

  const stopPickupVideo = useCallback(() => {
    pickupPlayTokenRef.current += 1;
    pickupActiveRef.current = false;
    if (pickupTimerRef.current !== null) {
      window.clearTimeout(pickupTimerRef.current);
      pickupTimerRef.current = null;
    }
    const v = pickupVideoRef.current;
    if (v && typeof v.pause === 'function') v.pause();
    setPickupActive(false);
  }, []);

  const stopPutdownVideo = useCallback(() => {
    putdownPlayTokenRef.current += 1;
    putdownActiveRef.current = false;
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
    setPutdownReady(false);
  }, []);

  const finishPutdown = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    exitTimelineRef.current?.kill();
    exitTimelineRef.current = null;
    stopPutdownVideo();
    setShowEmptyTable(false);
    onComplete();
  }, [onComplete, stopPutdownVideo]);

  const finishVideoToFlip = useCallback(() => {
    setShowEmptyTable(true);
    stopPickupVideo();
    const tl = timelineRef.current;
    if (tl) {
      if (tl.time() < T.land) tl.time(T.land, true);
      tl.play();
    }
  }, [stopPickupVideo]);

  const warmPutdownVideo = useCallback(() => {
    if (!canPutdownVideo || putdownFailedRef.current) return;
    const pv = putdownVideoRef.current;
    if (!pv || typeof pv.play !== 'function') return;
    pv.muted = true;
    const token = ++putdownPlayTokenRef.current;
    try {
      const wp = pv.play();
      if (wp && typeof wp.then === 'function') {
        wp.then(() => {
          if (putdownPlayTokenRef.current === token && !completedRef.current && typeof pv.pause === 'function') {
            pv.pause();
            if (pv.currentTime > 0.05) pv.currentTime = 0;
          }
        }).catch(() => {});
      }
    } catch {
      // браузер сам предзагрузит через preload="auto"
    }
  }, [canPutdownVideo]);

  const startPickupVideo = useCallback(() => {
    if (pickupActiveRef.current) return;
    warmPutdownVideo();
    const v = pickupVideoRef.current;
    if (!canPickupVideo || pickupFailedRef.current || !v || typeof v.play !== 'function') {
      setShowEmptyTable(true);
      stopPickupVideo();
      const tl = timelineRef.current;
      if (tl && tl.time() < T.land - 0.35) tl.time(T.land - 0.35, true);
      return;
    }
    pickupActiveRef.current = true;
    setPickupActive(true);
    v.currentTime = 0;
    v.muted = !prefs.sound;
    applyVideoDuration(v, prefs.videoDuration);
    const token = ++pickupPlayTokenRef.current;
    const p = v.play();
    if (!p || typeof p.catch !== 'function') {
      finishVideoToFlip();
      return;
    }
    // Паузим GSAP на время видео, чтобы переворот не начался раньше конца вытягивания (особенно на 3 с / 4 с)
    const tl = timelineRef.current;
    if (tl && !tl.paused()) tl.pause();
    p.catch((err: unknown) => {
      if (pickupPlayTokenRef.current !== token || !pickupActiveRef.current) return;
      if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') return;
      v.muted = true;
      const retry = v.play();
      if (retry && typeof retry.catch === 'function') {
        retry.catch((retryErr: unknown) => {
          if (pickupPlayTokenRef.current !== token || !pickupActiveRef.current) return;
          if (retryErr && typeof retryErr === 'object' && 'name' in retryErr && (retryErr as { name?: string }).name === 'AbortError') return;
          finishVideoToFlip();
        });
      } else {
        finishVideoToFlip();
      }
    });
    if (pickupTimerRef.current !== null) window.clearTimeout(pickupTimerRef.current);
    pickupTimerRef.current = window.setTimeout(finishVideoToFlip, Math.round(prefs.videoDuration * 1000) + 2500);
  }, [canPickupVideo, finishVideoToFlip, prefs.sound, prefs.videoDuration, stopPickupVideo, warmPutdownVideo]);

  const runFallbackFlyDown = useCallback(() => {
    exitTimelineRef.current?.kill();
    stopPutdownVideo();
    const q = gsap.utils.selector(root);
    const restY = Math.round(size.h * 0.492) - centerY;
    const restScale = Math.round(size.h * 0.168) / cardW;
    setShowEmptyTable(true);
    const back = gsap.timeline({ onComplete: finishPutdown });
    exitTimelineRef.current = back;
    back.set(q('.dk-flyer'), { autoAlpha: 1 }, 0);
    back.to(q('.dk-flyer'), { x: 0, y: restY, scale: restScale, rotationX: 52, duration: reduced ? 0.2 : 0.42, ease: 'power3.inOut' }, 0);
    back.to(root.current, { autoAlpha: 0, duration: 0.18 }, reduced ? 0.22 : 0.36);
  }, [cardW, centerY, finishPutdown, reduced, size.h, stopPutdownVideo]);

  const startPutdownVideo = useCallback(() => {
    const v = putdownVideoRef.current;
    if (!canPutdownVideo || putdownFailedRef.current || !v || typeof v.play !== 'function') {
      runFallbackFlyDown();
      return;
    }
    putdownActiveRef.current = true;
    v.currentTime = 0;
    v.muted = !prefs.sound;
    applyVideoDuration(v, prefs.videoDuration);
    const token = ++putdownPlayTokenRef.current;

    let revealed = false;
    const revealVideoFrame = () => {
      if (revealed || completedRef.current || putdownPlayTokenRef.current !== token) return;
      revealed = true;
      if (putdownFrameCleanupRef.current) {
        putdownFrameCleanupRef.current();
        putdownFrameCleanupRef.current = null;
      }
      setPutdownReady(true);
      const flyer = root.current?.querySelectorAll('.dk-flyer');
      if (flyer && flyer.length > 0) gsap.set(flyer, { autoAlpha: 0 });
      setShowEmptyTable(false);
      pickupActiveRef.current = false;
      setPickupActive(false);
    };

    type VideoWithFrameCb = HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (handle: number) => void;
    };
    const vf = v as VideoWithFrameCb;
    let frameHandle: number | null = null;
    let rafA: number | null = null;
    let rafB: number | null = null;
    const onTimeUpdate = () => {
      if (v.currentTime > 0.01 && v.readyState >= 2) revealVideoFrame();
    };
    const onPlaying = () => {
      if (v.readyState >= 2) {
        rafA = window.requestAnimationFrame(() => {
          rafB = window.requestAnimationFrame(revealVideoFrame);
        });
      }
    };
    // Если мобильный буфер не успел отдать ни одного кадра за 1.5с — плавно опускаем 3D-карту вместо телепорта
    const stallFallbackTimer = window.setTimeout(() => {
      if (!revealed && !completedRef.current && putdownPlayTokenRef.current === token) runFallbackFlyDown();
    }, 1500);

    if (typeof vf.requestVideoFrameCallback === 'function') {
      frameHandle = vf.requestVideoFrameCallback(revealVideoFrame);
    }
    v.addEventListener('timeupdate', onTimeUpdate);
    v.addEventListener('playing', onPlaying, { once: true });

    putdownFrameCleanupRef.current = () => {
      window.clearTimeout(stallFallbackTimer);
      if (frameHandle !== null && typeof vf.cancelVideoFrameCallback === 'function') {
        vf.cancelVideoFrameCallback(frameHandle);
      }
      v.removeEventListener('timeupdate', onTimeUpdate);
      v.removeEventListener('playing', onPlaying);
      if (rafA !== null) window.cancelAnimationFrame(rafA);
      if (rafB !== null) window.cancelAnimationFrame(rafB);
    };

    const p = v.play();
    if (!p || typeof p.catch !== 'function') {
      finishPutdown();
      return;
    }
    p.catch((err: unknown) => {
      if (putdownPlayTokenRef.current !== token || completedRef.current) return;
      if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
        if (hiding.current && !completedRef.current) runFallbackFlyDown();
        return;
      }
      v.muted = true;
      const retry = v.play();
      if (retry && typeof retry.catch === 'function') {
        retry.catch((retryErr: unknown) => {
          if (putdownPlayTokenRef.current !== token || completedRef.current) return;
          if (retryErr && typeof retryErr === 'object' && 'name' in retryErr && (retryErr as { name?: string }).name === 'AbortError') {
            if (hiding.current && !completedRef.current) runFallbackFlyDown();
            return;
          }
          runFallbackFlyDown();
        });
      } else {
        runFallbackFlyDown();
      }
    });
    if (putdownTimerRef.current !== null) window.clearTimeout(putdownTimerRef.current);
    putdownTimerRef.current = window.setTimeout(finishPutdown, Math.round(prefs.videoDuration * 1000) + 2500);
  }, [canPutdownVideo, finishPutdown, prefs.sound, prefs.videoDuration, runFallbackFlyDown]);

  useEffect(
    () => () => {
      exitTimelineRef.current?.kill();
      exitTimelineRef.current = null;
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

    // 2. вытягивание карты: играет `pickupUrl`, затем в точке `T.land` пустой стол + `.dk-flyer`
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
    tl.to('.dk-dim', { autoAlpha: 0.6, duration: 0.4, ease: 'power2.out' }, T.land);
    if (reduced || !prefs.pickupAnim) {
      tl.set('.dk-flyer', { autoAlpha: 1 }, T.land - 0.34);
      tl.to('.dk-flyer', { x: 0, y: 0, scale: 1, rotationX: 0, duration: 0.34, ease: 'power2.out' }, T.land - 0.34);
    } else {
      tl.set('.dk-flyer', { x: 0, y: 0, scale: 1, rotationX: 0, autoAlpha: 1 }, T.land);
    }

    // 3. переворот со вспышкой (карта заблокирована в 0°, пока не довернётся лицом)
    tl.call(
      () => {
        sfx.play('flip');
        vibrate('flip');
      },
      undefined,
      T.flip,
    );
    tl.to('.dk-flipper', { rotationY: 180, duration: reduced ? 0.28 : 0.52, ease: 'power2.inOut' }, T.flip);
    tl.call(() => setHoloUnlocked(true), undefined, T.flip + (reduced ? 0.28 : 0.52));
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
        taken.current = true;
        setPromptHidden(true);
        if (root.current) gsap.set(root.current.querySelectorAll('.dk-prompt, .dk-subtitle'), { autoAlpha: 0 });
        setShowEmptyTable(true);
        stopPickupVideo();
        tl.progress(1, true);
        setHoloUnlocked(true);
      },
    };
  }, []);

  const takeCard = useCallback(() => {
    if (taken.current || hiding.current) return;
    taken.current = true;
    setPromptHidden(true);
    const tl = timelineRef.current;
    if (tl) {
      if (tl.time() < T.wait) tl.seek(T.wait);
      tl.play(T.wait + 0.001);
    }
    if (root.current) {
      gsap.to(root.current.querySelectorAll('.dk-prompt, .dk-subtitle'), {
        autoAlpha: 0,
        duration: 0.2,
        ease: 'power2.out',
        overwrite: true,
      });
    }
    // Запускаем видео синхронно внутри пользовательского жеста (для звука и автоплея на iOS Safari)
    sfx.play('deal');
    vibrate('tap');
    startPickupVideo();
  }, [startPickupVideo]);

  useLayoutEffect(() => {
    sfx.preload(['deal', 'flip', 'reveal', 'tick', 'hide']);
  }, []);

  const hide = useCallback(() => {
    if (hiding.current) return;
    hiding.current = true;
    timelineRef.current?.pause();
    setHoloUnlocked(false);
    setShowEmptyTable(true);
    stopPickupVideo();
    sfx.play('hide');
    vibrate('tap');
    const q = gsap.utils.selector(root);
    const pv = putdownVideoRef.current;
    const canStartPutdown = canPutdownVideo && !putdownFailedRef.current && Boolean(pv && typeof pv.play === 'function');

    if (canStartPutdown) {
      // Прогреваем putdownVideo синхронно в клике (сохраняем user gesture для iOS Safari)
      warmPutdownVideo();
      const back = gsap.timeline();
      exitTimelineRef.current = back;
      back.to(q('.dk-buttons, .dk-desc, .dk-letter, .dk-team, .dk-mate, .dk-title'), { autoAlpha: 0, duration: 0.16 }, 0);
      back.to(q('.dk-dim'), { autoAlpha: 0, duration: 0.24 }, 0.04);
      back.to(q('.dk-flipper'), { rotationY: 360, duration: 0.28, ease: 'power2.inOut' }, 0.04);
      back.call(() => startPutdownVideo(), undefined, 0.33);
      return;
    }

    const restY = Math.round(size.h * 0.492) - centerY;
    const restScale = Math.round(size.h * 0.168) / cardW;
    const back = gsap.timeline({ onComplete: finishPutdown });
    exitTimelineRef.current = back;
    back.to(q('.dk-buttons, .dk-desc, .dk-letter, .dk-team, .dk-mate, .dk-title'), { autoAlpha: 0, duration: 0.18 }, 0);
    back.to(q('.dk-dim'), { autoAlpha: 0, duration: 0.35 }, 0.05);
    back.to(q('.dk-flipper'), { rotationY: 360, duration: reduced ? 0.18 : 0.38, ease: 'power2.inOut' }, 0.05);
    back.to(q('.dk-flyer'), { x: 0, y: restY, scale: restScale, rotationX: 52, duration: reduced ? 0.22 : 0.46, ease: 'power3.inOut' }, 0.12);
    back.to(root.current, { autoAlpha: 0, duration: 0.2 }, reduced ? 0.38 : 0.56);
  }, [canPutdownVideo, cardW, centerY, finishPutdown, reduced, size.h, startPutdownVideo, stopPickupVideo, warmPutdownVideo]);

  if (!you) return null;
  return (
    <div
      ref={root}
      data-testid="role-reveal"
      data-scene="deck"
      onPointerDown={takeCard}
      className="fixed inset-0 z-30 h-dvh overflow-hidden select-none"
    >
      {!backdropOwned ? <TableBackdrop lit transition={false} /> : null}

      {/* Пустой стол без карты — скрывает лежащую на фоне карту при просмотре и обратном перевороте */}
      <div className={`pointer-events-none fixed inset-0 overflow-hidden ${showEmptyTable ? 'opacity-100' : 'opacity-0'}`}>
        <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
          <img
            src={theme.emptyImage}
            alt=""
            loading="eager"
            className="absolute inset-0 h-full w-full object-cover object-center"
            draggable={false}
          />
          <div className="absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black to-transparent" />
          <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black to-transparent" />
        </div>
      </div>

      {/* Видео вытягивания карты со стола */}
      {canPickupVideo ? (
        <div className={`pointer-events-none fixed inset-0 overflow-hidden ${pickupActive ? 'opacity-100' : 'opacity-0'}`}>
          <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
            <video
              ref={pickupVideoRef}
              src={pickupUrl}
              playsInline
              preload="auto"
              muted={!prefs.sound}
              onLoadedMetadata={(e) => applyVideoDuration(e.currentTarget, prefs.videoDuration)}
              onPlaying={() => {
                if (!putdownActiveRef.current || !hiding.current || completedRef.current) return;
                if (putdownTimerRef.current !== null) window.clearTimeout(putdownTimerRef.current);
                putdownTimerRef.current = window.setTimeout(finishPutdown, Math.round(prefs.videoDuration * 1000) + 1500);
              }}
              onEnded={() => {
                if (pickupActiveRef.current) finishVideoToFlip();
              }}
              onError={() => {
                pickupFailedRef.current = true;
                if (pickupActiveRef.current) finishVideoToFlip();
              }}
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
            <div className="absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black to-transparent" />
            <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black to-transparent" />
          </div>
        </div>
      ) : null}

      {/* Видео обратной укладки карты на стол (включается мгновенно после реального первого кадра) */}
      {canPutdownVideo ? (
        <div className={`pointer-events-none fixed inset-0 overflow-hidden ${putdownReady ? 'opacity-100' : 'opacity-0'}`}>
          <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
            <video
              ref={putdownVideoRef}
              src={putdownUrl}
              playsInline
              preload="auto"
              muted={!prefs.sound}
              onLoadedMetadata={(e) => applyVideoDuration(e.currentTarget, prefs.videoDuration)}
              onPlaying={() => {
                if (!putdownActiveRef.current || !hiding.current || completedRef.current) return;
                if (putdownTimerRef.current !== null) window.clearTimeout(putdownTimerRef.current);
                putdownTimerRef.current = window.setTimeout(finishPutdown, Math.round(prefs.videoDuration * 1000) + 1500);
              }}
              onEnded={() => {
                if (hiding.current) finishPutdown();
              }}
              onError={() => {
                putdownFailedRef.current = true;
                if (!hiding.current) return;
                if (!putdownReady) runFallbackFlyDown();
                else finishPutdown();
              }}
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
            <div className="absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black to-transparent" />
            <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black to-transparent" />
          </div>
        </div>
      ) : null}

      <div className="dk-dim pointer-events-none fixed inset-0 bg-black/70 opacity-0" />

      {/* мягкий ореол и вспышка раскрытия */}
      <div
        className="dk-flash pointer-events-none fixed inset-0"
        style={{ background: `radial-gradient(45% 32% at 50% ${(centerY / size.h) * 100}%, #ffffffee, ${palette.primary}aa 45%, transparent 75%)` }}
      />

      <header className="dk-title safe-top fixed inset-x-0 top-0 text-center">
        <p className="mx-auto flex max-w-[260px] items-center justify-center gap-2 text-[11px] font-bold tracking-[0.3em] text-gold-300/90 uppercase">
          <span className="h-px flex-1 bg-gradient-to-r from-transparent to-gold-400/50" aria-hidden />
          <span className="text-[10px] text-gold-300/80" aria-hidden>◇</span>
          <span className="shrink-0">{t.game.yourRole}</span>
          <span className="text-[10px] text-gold-300/80" aria-hidden>◇</span>
          <span className="h-px flex-1 bg-gradient-to-l from-transparent to-gold-400/50" aria-hidden />
        </p>
        <p
          data-hidden={promptHidden ? 'true' : 'false'}
          className="dk-subtitle mt-16 font-display text-xl text-paper/90 italic"
        >
          Ваша карта на столе
        </p>
      </header>

      <p
        data-testid="deck-prompt"
        data-hidden={promptHidden ? 'true' : 'false'}
        className="dk-prompt pointer-events-none fixed inset-x-0 text-center"
        style={{ top: promptTop }}
      >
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
        <HoloCard width={cardW} disabled={reduced} locked={!holoUnlocked}>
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

      {/* нижняя панель: название, описание, команда и кнопка всегда помещаются над адресной строкой Safari */}
      <div
        className={`${promptHidden ? 'pointer-events-auto overscroll-contain' : 'pointer-events-none'} fixed inset-x-0 bottom-0 mx-auto flex max-w-md flex-col justify-between overflow-y-auto px-5`}
        style={{
          top: titleTop,
          paddingBottom: 'max(env(safe-area-inset-bottom), 14px)',
        }}
      >
        <div className="text-center">
          <p className="dk-team text-[11px] font-bold tracking-[0.28em] uppercase" style={{ color: palette.trim }}>
            {t.teams[team].name} · {t.teams[team].plural}
          </p>
          <h2
            className={`mt-0.5 font-display font-bold leading-tight ${compactMeta ? 'text-[24px]' : 'text-[28px]'}`}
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
          <p className={`dk-desc mx-auto mt-1 max-w-xs leading-snug text-paper/85 ${compactMeta ? 'text-[12.5px]' : 'text-[13.5px]'}`}>
            {t.roles[you.role].short}
          </p>

          {teammates.length > 0 ? (
            <div className="mt-2">
              <p className="dk-team mb-1 text-[10px] font-bold tracking-[0.2em] text-gold-300/90 uppercase">
                Твоя команда
              </p>
              <div className="flex flex-wrap justify-center gap-1.5">
                {teammates.map((p) => (
                  <Mate key={p.id} id={p.id} name={name(p.id)} role={p.role} />
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div
          className="dk-buttons pointer-events-auto mt-2 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            data-testid="role-ok"
            onClick={hide}
            className="btn-noir-gold h-13 w-full rounded-[12px] font-semibold active:scale-[0.98]"
          >
            Я ознакомился с ролью
          </button>
        </div>
      </div>
    </div>
  );
}

function Mate({ id, name, role }: { id: PlayerId; name: string; role: import('@mafia/engine').RoleId | null }) {
  return (
    <div
      className="dk-mate inline-flex max-w-full items-center gap-2 rounded-full border border-gold-400/45 bg-black/75 py-1 pr-3 pl-1.5 text-left backdrop-blur-sm"
      data-testid="teammate"
      data-id={id}
    >
      <div className="relative shrink-0 overflow-hidden rounded" style={{ width: 22, height: 33 }}>
        {role ? <CardFace role={role} team="black" width={22} /> : <CardBack width={22} />}
      </div>
      <div className="min-w-0 leading-tight">
        <span className="block max-w-28 truncate text-xs font-semibold text-paper">{name}</span>
        {role ? <span className="block text-[10px] text-team-black-gold">{roleName(role)}</span> : null}
      </div>
    </div>
  );
}
