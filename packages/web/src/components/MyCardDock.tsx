/**
 * Кнопка «Моя карта» и кинематографичный просмотр своей роли по ходу игры.
 *
 * В обычном режиме при нажатии «Моя карта» проигрывается видео вытягивания карты с гранита
 * (`card-pickup.mp4`, можно тапнуть для мгновенного пропуска), после чего `HoloCard`
 * переворачивается лицом к игроку. При включённом «Быстром просмотре» или reduced-motion
 * роль открывается сразу.
 */
import type { RoleId, Team, ViewPlayer } from '@mafia/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import cardPickupUrl from '../assets/table/card-pickup.mp4';
import { roleName, t } from '../i18n';
import { vibrate } from '../settings/haptics';
import { usePrefs } from '../settings/prefs';
import { TEAM_PALETTE } from '../theme/tokens';
import { HoloCard } from './HoloCard';
import { CardBack, CardFace } from './RoleCard';
import { Button } from './ui';

const CARD_W = 228;
const CARD_H = Math.round(CARD_W * 1.5);

export function MyCardDock({
  role,
  team,
  teammates,
  lovers,
  open,
  onOpenChange,
}: {
  role: RoleId;
  team: Team;
  teammates: ViewPlayer[];
  lovers: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const prefs = usePrefs();
  const fast = prefs.quickPeek || prefs.reduceMotion;
  const palette = TEAM_PALETTE[team];
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stage, setStage] = useState<'video' | 'reveal'>('reveal');

  useEffect(() => {
    if (!open) {
      setStage('reveal');
      return;
    }
    if (fast) {
      setStage('reveal');
      return;
    }
    setStage('video');
  }, [open, fast]);

  useEffect(() => {
    if (!open || stage !== 'video') return;
    const v = videoRef.current;
    if (!v || typeof v.play !== 'function') {
      setStage('reveal');
      return;
    }
    v.currentTime = 0;
    const attempt = v.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(() => {
        v.muted = true;
        const retry = v.play();
        if (retry && typeof retry.catch === 'function') retry.catch(() => setStage('reveal'));
      });
    }
    const timer = window.setTimeout(() => setStage('reveal'), 4500);
    return () => window.clearTimeout(timer);
  }, [open, stage]);

  const openCard = () => {
    vibrate('tap');
    onOpenChange(true);
  };
  const closeCard = () => {
    vibrate('tap');
    onOpenChange(false);
  };

  return (
    <>
      {!open ? (
        <div className="safe-bottom fixed bottom-4 left-1/2 z-20 -translate-x-1/2">
          <button
            type="button"
            data-testid="my-card-dock"
            aria-label={t.game.myRole}
            onClick={openCard}
            className="flex items-center gap-2 rounded-full border border-gold-400/50 bg-black/85 px-5 py-2 text-xs font-semibold tracking-wider text-gold-200 uppercase shadow-[0_6px_22px_rgba(0,0,0,0.9)] backdrop-blur-sm transition outline-none hover:border-gold-300 active:scale-95 focus-visible:ring-2 focus-visible:ring-gold-300"
          >
            Моя карта
          </button>
        </div>
      ) : null}

      <AnimatePresence>
        {open && stage === 'video' ? (
          <motion.div
            key="my-card-pickup-video"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setStage('reveal')}
            className="fixed inset-0 z-40 overflow-hidden bg-black"
            data-testid="my-card-video"
          >
            <div className="relative mx-auto h-full w-full max-w-[540px] overflow-hidden">
              <video
                ref={videoRef}
                src={cardPickupUrl}
                playsInline
                preload="auto"
                muted={!prefs.sound}
                onEnded={() => setStage('reveal')}
                onError={() => setStage('reveal')}
                className="absolute inset-0 h-full w-full object-cover object-center"
              />
              <div className="absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-black to-transparent" />
              <div className="absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-black to-transparent" />
            </div>
            <span className="pointer-events-none safe-bottom fixed inset-x-0 bottom-8 text-center text-[11px] uppercase tracking-[0.2em] text-paper/65">
              Нажмите, чтобы пропустить
            </span>
          </motion.div>
        ) : null}

        {open && stage === 'reveal' ? (
          <motion.div
            key="my-card-peek"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: fast ? 0.16 : 0.24 }}
            onClick={closeCard}
            className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-black/75 px-5 py-8 backdrop-blur-[3px]"
            data-testid="my-card-peek"
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              className="flex flex-col items-center text-center"
              initial={fast ? { opacity: 0, scale: 0.94, y: 16 } : { opacity: 0.85, y: 0, scale: 1.02 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={fast ? { opacity: 0, scale: 0.94, y: 16 } : { opacity: 0, y: 120, scale: 0.55 }}
              transition={fast ? { duration: 0.18 } : { duration: 0.35, ease: [0.22, 0.8, 0.2, 1] }}
              style={{ perspective: 1100 }}
            >
              <motion.div
                className="relative"
                style={{ width: CARD_W, height: CARD_H, transformStyle: 'preserve-3d' }}
                initial={{ rotateY: fast ? 180 : 0 }}
                animate={{ rotateY: 180 }}
                exit={{ rotateY: 0 }}
                transition={fast ? { duration: 0.18 } : { duration: 0.52, ease: [0.22, 0.8, 0.2, 1] }}
              >
                <div className="absolute inset-0" style={{ backfaceVisibility: 'hidden' }}>
                  <CardBack width={CARD_W} />
                </div>
                <div className="absolute inset-0" style={{ transform: 'rotateY(180deg)', backfaceVisibility: 'hidden' }}>
                  <HoloCard width={CARD_W} disabled={prefs.reduceMotion}>
                    <CardFace role={role} team={team} width={CARD_W} holo />
                  </HoloCard>
                </div>
              </motion.div>

              <motion.div
                className="mt-4 max-w-xs"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: fast ? 0.04 : 0.2, duration: 0.28 }}
              >
                <p className="text-[11px] font-bold tracking-[0.28em] uppercase" style={{ color: palette.trim }}>
                  {t.teams[team].name} · {t.teams[team].plural}
                </p>
                <h2 className="mt-0.5 font-display text-3xl font-bold text-paper">{roleName(role)}</h2>
                <p className="mt-1.5 text-sm leading-snug text-paper/80">{t.roles[role].long}</p>
                {teammates.length > 0 ? (
                  <p className="mt-2 text-sm text-gold-200">
                    {t.game.teammates}: {teammates.map((p) => `${p.name}${p.role ? ` (${roleName(p.role)})` : ''}`).join(', ')}
                  </p>
                ) : null}
                {lovers.length > 0 ? <p className="mt-2 text-sm text-team-red">Вы связаны с: {lovers.join(', ')}</p> : null}
                <div className="mt-4">
                  <Button tone="ghost" onClick={closeCard} data-testid="my-card-put-down">
                    Положить на стол
                  </Button>
                </div>
              </motion.div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
