/**
 * Журнал партии: события в видимости игрока, по кругам и фазам.
 */
import type { PlayerId, ViewEvent } from '@mafia/engine';
import { t } from '../i18n';
import { type NameOf, type Tone, describeEvent } from '../lib/describe';
import { IconMoon, IconSun } from './icons';
import { cx } from './ui';

export const TONE_CLASS: Record<Tone, string> = {
  death: 'text-[#f08a8f]',
  save: 'text-[#8fd6b4]',
  info: 'text-paper/90',
  private: 'text-gold-200',
  vote: 'text-[#d9c3a0]',
  win: 'text-gold-300 font-semibold',
  plain: 'text-muted',
};

const PHASE_CARD_CLASS: Record<string, string> = {
  setup: 'border-gold-400/22 border-l-gold-400 bg-gradient-to-r from-[#241e15]/92 to-[#14110e]/92',
  ended: 'border-gold-400/26 border-l-gold-400 bg-gradient-to-r from-[#261f14]/94 to-[#14110e]/94',
  night: 'border-[#5a82c4]/28 border-l-[#5c86cb] bg-gradient-to-r from-[#121c30]/92 to-[#0b101b]/92',
  day: 'border-[#d9a246]/28 border-l-[#dfa74a] bg-gradient-to-r from-[#281e11]/92 to-[#15110b]/92',
};

const PHASE_TITLE_CLASS: Record<string, string> = {
  setup: 'text-gold-300',
  ended: 'text-gold-300',
  night: 'text-[#8fb2e8]',
  day: 'text-[#e8bb6c]',
};

export function Journal({ events, name, me = null }: { events: readonly ViewEvent[]; name: NameOf; me?: PlayerId | null }) {
  const groups: { key: string; title: string; phase: string; lines: { id: number; text: string; tone: Tone }[] }[] = [];
  for (const event of events) {
    const line = describeEvent(event, name, me);
    if (!line) continue;
    const isEnded = event.type === 'gameEnded' || event.phase === 'ended';
    const phase = isEnded ? 'ended' : event.phase;
    const key = isEnded ? `${event.round}-ended` : `${event.round}-${event.phase}`;
    let group = groups.at(-1);
    if (!group || group.key !== key) {
      const title = isEnded
        ? 'Финал'
        : event.phase === 'night'
          ? t.log.night(event.round)
          : event.phase === 'day'
            ? t.log.day(event.round)
            : t.log.setup;
      group = { key, title, phase, lines: [] };
      groups.push(group);
    }
    group.lines.push({ id: event.id, ...line });
  }
  if (groups.length === 0) return <p className="py-6 text-center text-muted">{t.log.empty}</p>;
  return (
    <div className="space-y-3" data-testid="journal">
      {groups.map((group) => (
        <section
          key={group.key}
          className={cx(
            'rounded-xl border border-l-[3px] px-3.5 py-3 shadow-[0_8px_22px_-16px_rgba(0,0,0,0.9)]',
            PHASE_CARD_CLASS[group.phase] ?? PHASE_CARD_CLASS.setup,
          )}
        >
          <h3
            className={cx(
              'mb-1.5 flex items-center gap-1.5 text-[11px] font-bold tracking-[0.18em] uppercase',
              PHASE_TITLE_CLASS[group.phase] ?? PHASE_TITLE_CLASS.setup,
            )}
          >
            {group.phase === 'night' ? <IconMoon size={13} /> : group.phase === 'day' ? <IconSun size={13} /> : null}
            {group.title}
          </h3>
          <ul className="space-y-1.5">
            {group.lines.map((line) => (
              <li key={line.id} className={cx('text-[14px] leading-snug', TONE_CLASS[line.tone])}>
                {line.text}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
