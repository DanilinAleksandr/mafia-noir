/**
 * Отложенное решение (Охотник, Подрывник, Судья) — только у того, от кого его ждут.
 * Остальные видят нейтральное ожидание: ни чьё решение, ни какого вида.
 */
import type { PlayerId } from '@mafia/engine';
import { motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { PlayerPicker, TagPill } from '../../components/players';
import { Button, Panel } from '../../components/ui';
import { t } from '../../i18n';
import { usePrefs } from '../../settings/prefs';
import { useRoomState, useStore } from '../../store/context';
import { useNames } from './useNames';

export function DecisionPanel() {
  const { game } = useRoomState();
  const decision = game!.view.decision;
  if (!decision) return <Waiting />;
  if (decision.kind === 'judgeVeto') return <JudgeDecision condemned={decision.condemned} condemnedList={decision.condemnedList} />;
  return <TargetDecision kind={decision.kind} options={decision.options} />;
}

function ArtDecoHourglass() {
  return (
    <svg width="62" height="82" viewBox="0 0 62 82" fill="none" aria-hidden>
      <defs>
        <linearGradient id="hg-brass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f4e0a6" />
          <stop offset="50%" stopColor="#d4ad4f" />
          <stop offset="100%" stopColor="#8a6823" />
        </linearGradient>
        <linearGradient id="hg-sand" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fae7b2" />
          <stop offset="100%" stopColor="#c79734" />
        </linearGradient>
        <radialGradient id="hg-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#e5c878" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#e5c878" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="31" cy="41" r="30" fill="url(#hg-glow)" />
      {/* верхняя и нижняя латунные крышки */}
      <rect x="8" y="4" width="46" height="6" rx="2" fill="url(#hg-brass)" />
      <rect x="12" y="10" width="38" height="3.5" rx="1" fill="#8a6823" />
      <rect x="8" y="72" width="46" height="6" rx="2" fill="url(#hg-brass)" />
      <rect x="12" y="68.5" width="38" height="3.5" rx="1" fill="#8a6823" />
      {/* боковые стойки */}
      <rect x="11" y="10" width="3" height="62" rx="1.5" fill="url(#hg-brass)" />
      <rect x="48" y="10" width="3" height="62" rx="1.5" fill="url(#hg-brass)" />
      {/* угловые заклёпки */}
      <circle cx="12.5" cy="7" r="1.4" fill="#fff3cc" />
      <circle cx="49.5" cy="7" r="1.4" fill="#fff3cc" />
      <circle cx="12.5" cy="75" r="1.4" fill="#fff3cc" />
      <circle cx="49.5" cy="75" r="1.4" fill="#fff3cc" />
      {/* стеклянные колбы */}
      <path
        d="M17 13.5 H45 C45 27 36.5 34.5 32.5 41 C36.5 47.5 45 55 45 68.5 H17 C17 55 25.5 47.5 29.5 41 C25.5 34.5 17 27 17 13.5 Z"
        fill="rgba(255,245,220,0.06)"
        stroke="url(#hg-brass)"
        strokeWidth="1.5"
      />
      {/* золотой песок */}
      <path d="M21 21 H41 C39.5 29 34 34 31 38.5 C28 34 22.5 29 21 21 Z" fill="url(#hg-sand)" opacity="0.85" />
      <line x1="31" y1="39" x2="31" y2="57" stroke="#f5dfa0" strokeWidth="1.5" strokeLinecap="round" opacity="0.85" />
      <path d="M20 67.5 C22 59.5 26.8 55 31 54 C35.2 55 40 59.5 42 67.5 Z" fill="url(#hg-sand)" />
    </svg>
  );
}

export function Waiting() {
  const prefs = usePrefs();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-2 text-center" data-testid="decision-waiting">
      <motion.div
        animate={prefs.reduceMotion ? undefined : { rotate: [0, 0, 180, 180, 360] }}
        transition={{ duration: 4.8, repeat: Infinity, ease: 'easeInOut', times: [0, 0.35, 0.5, 0.85, 1] }}
        className="drop-shadow-[0_0_24px_rgba(212,173,79,0.38)]"
      >
        <ArtDecoHourglass />
      </motion.div>
      <div className="w-full max-w-sm rounded-xl border border-gold-400/35 bg-black/72 px-5 py-4 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.9)] backdrop-blur-md">
        <h2 className="gold-text font-display text-2xl font-bold">{t.game.decision.waiting}</h2>
        <p className="mt-1.5 text-sm leading-snug text-paper/85">{t.game.decision.waitingHint}</p>
      </div>
    </div>
  );
}

function TargetDecision({ kind, options }: { kind: 'hunterShot' | 'bomberBlast'; options: PlayerId[] }) {
  const store = useStore();
  const { game, tags } = useRoomState();
  const view = game!.view;
  const [selected, setSelected] = useState<PlayerId[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const hunter = kind === 'hunterShot';
  const optionsKey = options.join(',');
  useEffect(() => {
    setSelected([]);
  }, [kind, optionsKey]);

  const send = async (target: PlayerId | null) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (hunter) await store.decision({ kind: 'hunterShot', target });
      else if (target) await store.decision({ kind: 'bomberBlast', target });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const marks: Record<PlayerId, import('react').ReactNode> = {};
  for (const [pid, tag] of Object.entries(tags)) {
    marks[pid] = <TagPill tag={tag} compact />;
  }

  return (
    <Panel className="mt-2 border-wine-300/55 bg-gradient-to-b from-[#2b1016]/92 to-[#120b0e]/95">
      <div data-testid="decision">
        <h2 className="gold-text font-display text-2xl font-bold">{hunter ? t.game.decision.hunterTitle : t.game.decision.bomberTitle}</h2>
        <p className="mt-1 mb-4 text-[15px] text-paper/85">{hunter ? t.game.decision.hunterText : t.game.decision.bomberText}</p>
        <PlayerPicker players={view.players} candidates={options} selected={selected} max={1} disabled={busy} marks={marks} onChange={setSelected} />
        <div className="mt-4 flex flex-wrap gap-2.5 sm:flex-nowrap sm:gap-3">
          {hunter ? (
            <Button
              tone="quiet"
              disabled={busy}
              onClick={() => void send(null)}
              className="min-w-0 flex-1 basis-[120px] px-3 text-sm sm:px-5 sm:text-[15px]"
            >
              {t.game.decision.hunterSkip}
            </Button>
          ) : null}
          <Button
            tone="wine"
            disabled={busy || selected.length !== 1}
            onClick={() => void send(selected[0] ?? null)}
            className="min-w-0 flex-1 basis-[120px] px-3 text-sm sm:px-5 sm:text-[15px]"
          >
            {hunter ? t.game.decision.shoot : t.game.decision.blast}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function JudgeDecision({ condemned, condemnedList }: { condemned: PlayerId | null; condemnedList?: PlayerId[] }) {
  const store = useStore();
  const name = useNames();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const send = async (veto: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await store.decision({ kind: 'judgeVeto', veto });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const label =
    condemnedList && condemnedList.length > 1
      ? condemnedList.map(name).join(' и ')
      : condemned
        ? name(condemned)
        : '?';
  const prompt =
    condemnedList && condemnedList.length > 1
      ? `Город приговорил: ${label}. Отменить обе казни? Отменить можно только раз за игру.`
      : t.game.decision.judgeText(label);
  return (
    <Panel className="mt-2 border-gold-400/40">
      <div data-testid="decision">
        <h2 className="gold-text font-display text-2xl font-bold">{t.game.decision.judgeTitle}</h2>
        <p className="mt-1 mb-5 text-[15px] text-paper/85">{prompt}</p>
        <div className="flex flex-wrap gap-2.5 sm:flex-nowrap sm:gap-3">
          <Button
            tone="quiet"
            disabled={busy}
            onClick={() => void send(false)}
            className="min-w-0 flex-1 basis-[120px] px-3 text-sm sm:px-5 sm:text-[15px]"
          >
            {t.game.decision.noVeto}
          </Button>
          <Button
            disabled={busy}
            onClick={() => void send(true)}
            className="min-w-0 flex-1 basis-[120px] px-3 text-sm sm:px-5 sm:text-[15px]"
          >
            {t.game.decision.veto}
          </Button>
        </div>
      </div>
    </Panel>
  );
}
