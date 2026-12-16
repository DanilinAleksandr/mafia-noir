/**
 * Карта игрока на ближнем крае сланцевого стола.
 *
 * В покое лежит рубашкой вверх у нижнего края экрана; по нажатию плавно поднимается к центру,
 * выравнивается и переворачивается лицом к игроку (если не включён «Быстрый просмотр роли»).
 */
import type { RoleId, Team, ViewPlayer } from '@mafia/engine';
import { AnimatePresence, motion } from 'framer-motion';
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
        <div className="safe-bottom fixed bottom-0 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center">
          <button
            type="button"
            data-testid="my-card-dock"
            aria-label={t.game.myRole}
            onClick={openCard}
            className="group relative flex flex-col items-center outline-none focus-visible:ring-2 focus-visible:ring-gold-300"
          >
            <div
              className="relative -mb-10 transition-transform duration-200 group-hover:-translate-y-1.5 group-active:scale-95"
              style={{
                width: 82,
                height: 123,
                transform: 'perspective(650px) rotateX(40deg)',
                filter: 'drop-shadow(0 14px 20px rgba(0,0,0,0.9))',
              }}
            >
              <CardBack width={82} />
            </div>
            <span className="relative z-10 rounded-full border border-gold-400/45 bg-black/85 px-3.5 py-1 text-xs font-semibold tracking-wide text-gold-200 shadow-[0_6px_18px_rgba(0,0,0,0.85)] backdrop-blur-sm transition group-hover:border-gold-300">
              Моя карта
            </span>
          </button>
        </div>
      ) : null}

      <AnimatePresence>
        {open ? (
          <motion.div
            key="my-card-peek"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: fast ? 0.16 : 0.28 }}
            onClick={closeCard}
            className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-black/75 px-5 py-8 backdrop-blur-[3px]"
            data-testid="my-card-peek"
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              className="flex flex-col items-center text-center"
              initial={fast ? { opacity: 0, scale: 0.94, y: 16 } : { opacity: 0.4, y: 270, scale: 0.38 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={fast ? { opacity: 0, scale: 0.94, y: 16 } : { opacity: 0, y: 270, scale: 0.38 }}
              transition={fast ? { duration: 0.18 } : { duration: 0.56, ease: [0.22, 0.8, 0.2, 1] }}
              style={{ perspective: 1100 }}
            >
              <motion.div
                className="relative"
                style={{ width: CARD_W, height: CARD_H, transformStyle: 'preserve-3d' }}
                initial={{ rotateX: fast ? 0 : 42, rotateY: fast ? 180 : 0 }}
                animate={{ rotateX: 0, rotateY: 180 }}
                exit={{ rotateX: fast ? 0 : 42, rotateY: 0 }}
                transition={fast ? { duration: 0.18 } : { duration: 0.58, ease: [0.22, 0.8, 0.2, 1] }}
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
                transition={{ delay: fast ? 0.04 : 0.25, duration: 0.28 }}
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
