/**
 * Кнопка «Моя карта» и быстрый просмотр своей роли по ходу игры.
 *
 * Видео вытягивания карты со стола играет в начале партии (`DeckScene`);
 * в самой игре «Моя карта» открывает роль сразу с плавным переворотом `HoloCard`.
 */
import type { RoleId, Team, ViewPlayer } from '@mafia/engine';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { roleName, t } from '../i18n';
import { vibrate } from '../settings/haptics';
import { usePrefs } from '../settings/prefs';
import { TEAM_PALETTE } from '../theme/tokens';
import { IconX } from './icons';
import { HoloCard } from './HoloCard';
import { CardBack, CardFace } from './RoleCard';
import { IconButton, useBodyScrollLock } from './ui';

function useCardSize() {
  const calc = () => {
    const vh = typeof window !== 'undefined' ? (window.visualViewport?.height ?? window.innerHeight) : 800;
    const width = Math.min(228, Math.max(150, Math.round((vh - 290) / 1.5)));
    return { width, height: Math.round(width * 1.5) };
  };
  const [size, setSize] = useState(calc);
  useEffect(() => {
    const onResize = () => setSize(calc());
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, []);
  return size;
}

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
  const { width: cardW, height: cardH } = useCardSize();
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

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
            className="flex items-center gap-2 rounded-xl border border-gold-400/50 bg-[#110f14]/92 px-5 py-2 text-xs font-semibold tracking-[0.18em] text-gold-200 uppercase shadow-[0_8px_24px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(241,223,168,0.16)] backdrop-blur-sm transition outline-none hover:border-gold-300 active:scale-95 focus-visible:ring-2 focus-visible:ring-gold-300"
          >
            Моя карта
          </button>
        </div>
      ) : null}

      <AnimatePresence>
        {open ? (
          <motion.div
            key="my-card-peek"
            role="dialog"
            aria-modal="true"
            aria-label={t.game.myRole}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: fast ? 0.16 : 0.22 }}
            onClick={closeCard}
            className="fixed inset-0 z-40 flex flex-col items-center justify-center overflow-y-auto bg-black/78 px-5 pt-[max(env(safe-area-inset-top),1.5rem)] pb-[max(env(safe-area-inset-bottom),1.5rem)] backdrop-blur-[3px]"
            data-testid="my-card-peek"
          >
            <div className="fixed top-[max(env(safe-area-inset-top),0.75rem)] right-3 z-50">
              <IconButton label={t.common.close} onClick={(e) => { e.stopPropagation(); closeCard(); }}>
                <IconX />
              </IconButton>
            </div>
            <motion.div
              className="my-auto flex flex-col items-center text-center"
              onClick={(e) => e.stopPropagation()}
              initial={fast ? { opacity: 0, scale: 0.94, y: 16 } : { opacity: 0.6, y: 40, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={fast ? { opacity: 0, scale: 0.94, y: 16 } : { opacity: 0, y: 40, scale: 0.92 }}
              transition={fast ? { duration: 0.16 } : { duration: 0.28, ease: [0.22, 0.8, 0.2, 1] }}
              style={{ perspective: 1100 }}
            >
              <p className="mb-3 flex w-full max-w-[260px] items-center justify-center gap-2 text-[11px] font-bold tracking-[0.3em] text-gold-300/90 uppercase">
                <span className="h-px flex-1 bg-gradient-to-r from-transparent to-gold-400/50" aria-hidden />
                <span className="text-[10px] text-gold-300/80" aria-hidden>◇</span>
                <span className="shrink-0">Ваша роль</span>
                <span className="text-[10px] text-gold-300/80" aria-hidden>◇</span>
                <span className="h-px flex-1 bg-gradient-to-l from-transparent to-gold-400/50" aria-hidden />
              </p>
              <motion.div
                className="relative"
                style={{ width: cardW, height: cardH, transformStyle: 'preserve-3d' }}
                initial={{ rotateY: fast ? 180 : 0 }}
                animate={{ rotateY: 180 }}
                exit={{ rotateY: 0 }}
                transition={fast ? { duration: 0.16 } : { duration: 0.36, ease: [0.22, 0.8, 0.2, 1] }}
              >
                <div className="absolute inset-0" style={{ backfaceVisibility: 'hidden' }}>
                  <CardBack width={cardW} />
                </div>
                <div className="absolute inset-0" style={{ transform: 'rotateY(180deg)', backfaceVisibility: 'hidden' }}>
                  <HoloCard width={cardW} disabled={prefs.reduceMotion}>
                    <CardFace role={role} team={team} width={cardW} holo />
                  </HoloCard>
                </div>
              </motion.div>

              <motion.div
                className="mt-3 max-w-xs"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: fast ? 0.03 : 0.12, duration: 0.22 }}
              >
                <p className="text-[11px] font-bold tracking-[0.28em] uppercase" style={{ color: palette.trim }}>
                  {t.teams[team].name} · {t.teams[team].plural}
                </p>
                <h2 className="gold-text mt-0.5 font-display text-2xl font-bold">{roleName(role)}</h2>
                <p className="mt-1.5 text-sm leading-snug text-paper/85">{t.roles[role].long}</p>
                {teammates.length > 0 ? (
                  <p className="mt-2 rounded-xl border border-gold-400/40 bg-[#171310]/88 px-4 py-2 text-xs font-medium text-gold-200">
                    {t.game.teammates}: {teammates.map((p) => `${p.name}${p.role ? ` (${roleName(p.role)})` : ''}`).join(', ')}
                  </p>
                ) : null}
                {lovers.length > 0 ? <p className="mt-2 text-sm text-team-red">Вы связаны с: {lovers.join(', ')}</p> : null}
                <p className="mt-3 text-xs tracking-wide text-muted">Нажмите в любое место, чтобы закрыть</p>
              </motion.div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
