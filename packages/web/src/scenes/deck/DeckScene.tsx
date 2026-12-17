/**
 * Сцена «Колода» — получение роли за реальным сланцевым столом.
 *
 * Вокруг стола уже лежат карты других игроков. В центре под светом лампы лежит ваша карта
 * рубашкой вверх → по нажатию она плавно поднимается с камня к игроку и переворачивается
 * лицом → показывается голограмма роли и напарники мафии → «Положить на стол» укладывает
 * карту обратно на ближний край стола в позицию MyCardDock.
 */
import type { PlayerId } from '@mafia/engine';
import { gsap } from 'gsap';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HoloCard } from '../../components/HoloCard';
import { CardBack, CardFace } from '../../components/RoleCard';
import { TableBackdrop, TableBackdropOwnedContext, TableSeats } from '../../components/TableStage';
import { roleName, t } from '../../i18n';
import { vibrate } from '../../settings/haptics';
import { TEAM_PALETTE } from '../../theme/tokens';
import { sfx } from '../audio/sfx';
import type { SceneOf } from '../types';
import { useSceneTimeline } from '../useSceneTimeline';

const DECK_W = 86;

/** Опорные моменты таймлайна, с. */
const T = {
  wait: 1.0,
  lift: 1.02,
  fly: 1.18,
  land: 1.85,
  flip: 1.98,
  flash: 2.25,
  name: 2.45,
  shown: 3.55,
};

export default function DeckScene({ view, name, quality, onComplete }: SceneOf<'roleReveal'>) {
  const backdropOwned = useContext(TableBackdropOwnedContext);
  const you = view.you;
  const root = useRef<HTMLDivElement>(null);
  const [size] = useState(() => ({ w: Math.min(window.innerWidth, 480), h: window.innerHeight }));
  const reduced = quality === 'reduced';
  const teammates = useMemo(
    () => (you?.team === 'black' ? view.players.filter((p) => p.team === 'black' && p.id !== you.id) : []),
    [view.players, you],
  );

  // компоновка: шапка, раскрытая карта, название, напарники, кнопка
  const TOP = 84;
  const TITLE_H = 108;
  const MATES_H = teammates.length > 0 ? 104 : 0;
  const BUTTON_H = 88;
  const cardH = Math.round(Math.min(360, size.h - TOP - TITLE_H - MATES_H - BUTTON_H - 12, size.w * 0.62 * 1.5));
  const cardW = Math.round(cardH / 1.5);
  const centerY = TOP + cardH / 2;
  const titleTop = TOP + cardH + 10;
  // центр сланцевого стола под светом лампы (~63% высоты экрана)
  const tableCenterY = Math.round(size.h * 0.63);
  const team = you?.team ?? 'red';
  const palette = TEAM_PALETTE[team];
  const roleTitle = you ? roleName(you.role) : '';
  const letters = useMemo(() => Array.from(roleTitle), [roleTitle]);
  const hiding = useRef(false);
  const taken = useRef(false);

  useSceneTimeline(root, (tl) => {
    const q = (sel: string) => root.current?.querySelectorAll(sel) ?? [];
    const startY = tableCenterY - centerY;
    const startScale = DECK_W / cardW;

    // исходное положение: карта лежит на центре стола в одной плоскости с камнем
    tl.set('.dk-flyer', { x: 0, y: startY, scale: startScale, rotationX: 58, rotation: 0, autoAlpha: 0 }, 0);
    tl.set('.dk-flipper', { rotationY: 0 }, 0);
    tl.set(['.dk-flash', '.dk-ring'], { autoAlpha: 0 }, 0);
    tl.set(['.dk-letter', '.dk-desc', '.dk-team', '.dk-buttons', '.dk-mate'], { autoAlpha: 0 }, 0);

    // 1. появление стола с игроками и карты в центре
    tl.fromTo('.dk-title', { autoAlpha: 0, y: -10 }, { autoAlpha: 1, y: 0, duration: 0.55, ease: 'power2.out' }, 0.05);
    tl.fromTo('.dk-seats', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.6, ease: 'power2.out' }, 0.1);
    tl.fromTo('.dk-stack', { autoAlpha: 0, y: 18 }, { autoAlpha: 1, y: 0, duration: 0.5, ease: 'power2.out' }, 0.25);
    tl.to('.dk-flyer', { autoAlpha: 1, duration: 0.05 }, 0.45);
    tl.fromTo('.dk-prompt', { autoAlpha: 0, y: 6 }, { autoAlpha: 1, y: 0, duration: 0.35 }, 0.65);
    tl.addPause(T.wait);

    // 2. карта отрывается от стола и летит к игроку
    tl.to(['.dk-prompt', '.dk-subtitle'], { autoAlpha: 0, duration: 0.2 }, T.lift);
    tl.to('.dk-stack', { autoAlpha: 0, duration: 0.25 }, T.lift + 0.05);
    tl.call(
      () => {
        sfx.play('deal');
        vibrate('tap');
      },
      undefined,
      T.lift,
    );
    if (reduced) {
      tl.to('.dk-flyer', { x: 0, y: 0, scale: 1, rotationX: 0, duration: 0.3, ease: 'power2.out' }, T.fly);
      tl.to('.dk-seats', { autoAlpha: 0.2, duration: 0.3 }, T.fly);
    } else {
      tl.call(() => sfx.play('whoosh'), undefined, T.fly);
      const flight = T.land - T.fly;
      tl.to('.dk-seats', { autoAlpha: 0.22, duration: flight, ease: 'power2.out' }, T.fly);
      tl.to('.dk-dim', { autoAlpha: 0.65, duration: flight, ease: 'power2.out' }, T.fly);
      tl.to('.dk-flyer', { y: 0, scale: 1, rotationX: 0, duration: flight, ease: 'power3.out' }, T.fly);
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
    tl.to('.dk-flipper', { rotationY: 180, duration: reduced ? 0.3 : 0.52, ease: 'power2.inOut' }, T.flip);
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
        } else if (time < T.shown) tl.progress(1);
      },
    };
  }, []);

  useLayoutEffect(() => {
    sfx.preload(['deal', 'whoosh', 'flip', 'reveal', 'tick', 'hide']);
  }, []);

  const hide = useCallback(() => {
    if (hiding.current) return;
    hiding.current = true;
    sfx.play('hide');
    vibrate('tap');
    // укладываем карту в позицию MyCardDock у нижнего края стола
    const dockY = size.h - 46 - centerY;
    const q = gsap.utils.selector(root);
    const back = gsap.timeline({ onComplete });
    back.to(q('.dk-buttons, .dk-desc, .dk-letter, .dk-team, .dk-mate, .dk-title'), { autoAlpha: 0, duration: 0.18 }, 0);
    back.to(q('.dk-dim'), { autoAlpha: 0, duration: 0.35 }, 0.05);
    back.to(q('.dk-seats'), { autoAlpha: 1, duration: 0.35 }, 0.05);
    back.to(q('.dk-flipper'), { rotationY: 360, duration: reduced ? 0.18 : 0.38, ease: 'power2.inOut' }, 0.05);
    back.to(q('.dk-flyer'), { x: 0, y: dockY, scale: 82 / cardW, rotationX: 40, duration: reduced ? 0.22 : 0.5, ease: 'power3.inOut' }, 0.14);
    back.to(root.current, { autoAlpha: 0, duration: 0.22 }, reduced ? 0.42 : 0.68);
  }, [cardW, centerY, onComplete, reduced, size.h]);

  if (!you) return null;
  return (
    <div ref={root} data-testid="role-reveal" data-scene="deck" className="fixed inset-0 z-30 overflow-hidden select-none">
      {!backdropOwned ? <TableBackdrop lit transition={false} /> : null}
      <div className="dk-dim pointer-events-none fixed inset-0 bg-black/75 opacity-0" />

      {/* игроки вокруг стола — видны сразу с картами на камне */}
      <div className="dk-seats pointer-events-none fixed inset-0">
        <TableSeats players={view.players} me={you.id} showNames={false} />
      </div>

      {/* мягкий ореол и вспышка раскрытия */}
      <div
        className="dk-flash pointer-events-none fixed inset-0"
        style={{ background: `radial-gradient(45% 32% at 50% ${(centerY / size.h) * 100}%, #ffffffee, ${palette.primary}aa 45%, transparent 75%)` }}
      />

      <header className="dk-title safe-top fixed inset-x-0 top-0 pt-2 text-center">
        <p className="text-[11px] font-bold tracking-[0.4em] text-gold-300/85 uppercase">{t.game.yourRole}</p>
        <p className="dk-subtitle mt-28 font-display text-xl text-paper/90 italic">Карта ждёт на столе</p>
      </header>

      {/* лёгкая стопка под картой на центре стола */}
      <div
        className="dk-stack pointer-events-none fixed left-1/2"
        style={{
          top: tableCenterY - (DECK_W * 1.5) / 2,
          marginLeft: -DECK_W / 2,
          width: DECK_W,
          height: DECK_W * 1.5,
          transform: 'perspective(800px) rotateX(58deg)',
          boxShadow: '0 4px 10px rgba(0,0,0,0.92)',
        }}
      >
        {[2, 1].map((offset) => (
          <div
            key={offset}
            className="absolute inset-0 opacity-75"
            style={{ transform: `translate(${offset * 1.5}px, ${offset * 2.5}px)` }}
          >
            <CardBack width={DECK_W} />
          </div>
        ))}
      </div>

      <p className="dk-prompt pointer-events-none fixed inset-x-0 text-center" style={{ top: tableCenterY + 52 }}>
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

      {/* главная карта: с центра стола — в руку игроку */}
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
          Положить на стол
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
