import { ROLE_LIST, teamOf } from '@mafia/engine';
import { DEFAULT_ROOM_RULES } from '@mafia/protocol';
import { motion } from 'framer-motion';
import { useMemo } from 'react';
import { Screen } from '../App';
import { RoleCard } from '../components/RoleCard';
import { IconBook, IconGuide } from '../components/icons';
import { Button, Ornament } from '../components/ui';
import { t } from '../i18n';
import { lastSession } from '../net/session';
import { navigate } from '../router';

function pickTwoRandomRoles() {
  const firstIdx = Math.floor(Math.random() * ROLE_LIST.length);
  let secondIdx = Math.floor(Math.random() * (ROLE_LIST.length - 1));
  if (secondIdx >= firstIdx) secondIdx++;
  const first = ROLE_LIST[firstIdx]!;
  const second = ROLE_LIST[secondIdx]!;
  return [
    { slot: 'left', role: first.id, team: teamOf(first.id, DEFAULT_ROOM_RULES), rotate: -16, x: -70, faceUp: true },
    { slot: 'center', role: 'mafia' as const, team: 'black' as const, rotate: 0, x: 0, faceUp: false },
    { slot: 'right', role: second.id, team: teamOf(second.id, DEFAULT_ROOM_RULES), rotate: 16, x: 70, faceUp: true },
  ] as const;
}

export function Home() {
  const resume = lastSession();
  const fan = useMemo(() => pickTwoRandomRoles(), []);
  return (
    <Screen wide className="safe-top safe-bottom justify-between lg:justify-center">
      <div className="flex flex-1 flex-col justify-between lg:grid lg:flex-none lg:grid-cols-12 lg:items-center lg:gap-12">
        <div className="lg:col-span-6">
          <header className="pt-10 text-center lg:pt-0">
            <div className="mb-1 flex items-center justify-center gap-2">
              <span className="hairline w-10" aria-hidden />
              <span className="text-[10px] text-gold-300/80" aria-hidden>◇</span>
              <p className="text-[11px] font-bold tracking-[0.5em] text-gold-400/85 uppercase">Online</p>
              <span className="text-[10px] text-gold-300/80" aria-hidden>◇</span>
              <span className="hairline w-10" aria-hidden />
            </div>
            <h1 className="gold-text font-display text-[44px] leading-none font-bold tracking-[0.06em] sm:text-[54px] lg:text-[62px]">
              {t.appName.toUpperCase()}
            </h1>
            <p className="mt-3 font-display text-lg text-paper/75 italic lg:text-xl">{t.tagline}</p>
          </header>

          <div className="relative mx-auto my-6 h-[230px] w-full overflow-x-clip lg:mt-10 lg:mb-0 lg:h-[250px]" aria-hidden>
            <div
              className="pointer-events-none absolute top-1/2 left-1/2 h-56 w-72 -translate-x-1/2 -translate-y-1/2 rounded-full blur-3xl"
              style={{ background: 'radial-gradient(circle, rgba(212,173,79,0.22) 0%, rgba(122,22,40,0.16) 45%, transparent 72%)' }}
            />
            {fan.map((card, i) => (
              <motion.div
                key={card.slot}
                className="absolute top-2 left-1/2"
                style={{ marginLeft: -64, zIndex: i === 1 ? 2 : 1 }}
                initial={{ y: 40, opacity: 0, rotate: 0, x: 0 }}
                animate={{ y: i === 1 ? -6 : 8, opacity: 1, rotate: card.rotate, x: card.x }}
                transition={{ delay: 0.15 + i * 0.08, duration: 0.7, ease: [0.22, 0.8, 0.2, 1] }}
              >
                <RoleCard role={card.role} team={card.team} faceUp={card.faceUp} width={128} />
              </motion.div>
            ))}
          </div>
        </div>

        <nav className="space-y-3 pb-4 lg:col-span-6 lg:rounded-3xl lg:border lg:border-gold-400/20 lg:bg-black/45 lg:p-8 lg:shadow-[0_24px_60px_-24px_rgba(0,0,0,0.9)] lg:backdrop-blur-md">
          {resume ? (
            <Button tone="ghost" block size="lg" onClick={() => navigate(`/r/${resume.code}`)}>
              {t.home.resume(resume.code)}
            </Button>
          ) : null}
          <Button block size="lg" onClick={() => navigate('/create')}>
            {t.home.create}
          </Button>
          <Button tone="wine" block size="lg" onClick={() => navigate('/join')}>
            {t.home.join}
          </Button>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button tone="ghost" block onClick={() => navigate('/guide')}>
              <IconGuide size={18} /> {t.home.guide}
            </Button>
            <Button tone="ghost" block onClick={() => navigate('/roles')}>
              <IconBook size={18} /> {t.home.rules}
            </Button>
          </div>
          <Ornament className="pt-3" />
          <p className="text-center text-xs text-faint">{t.home.footer}</p>
        </nav>
      </div>
    </Screen>
  );
}
