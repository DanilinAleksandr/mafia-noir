/**
 * Мобильный тест-просмотрщик эффектов Кинорежима поверх вертикальной карты.
 */
import { DEFAULT_RULES, ROLE_IDS, type RoleId, teamOf } from '@mafia/engine';
import { useState } from 'react';
import { IconRefresh, IconX } from '../../components/icons';
import { Button, cx } from '../../components/ui';
import { roleName } from '../../i18n';
import { CINEMA_EFFECTS, CardCinemaScene, type CinemaEffect } from './CardCinemaScene';

const SAMPLE_ROLES: readonly RoleId[] = [
  'commissioner',
  'magician',
  'sniper',
  'poisoner',
  'arsonist',
  'doctor',
  'maniac',
  'jester',
  'civilian',
];

export function CinemaPreview({ onClose }: { onClose: () => void }) {
  const [effect, setEffect] = useState<CinemaEffect>('mafia');
  const [role, setRole] = useState<RoleId>('commissioner');
  const [playKey, setPlayKey] = useState(1);

  const active = CINEMA_EFFECTS.find((e) => e.id === effect)!;
  const replay = (nextEffect = effect) => {
    setEffect(nextEffect);
    setPlayKey((k) => k + 1);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-black/95 px-4 py-4 backdrop-blur-md">
      <div className="safe-top flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold tracking-[0.24em] text-gold-300/85 uppercase">Тест кинорежима</p>
          <p className="text-xs text-muted">{active.caption}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button tone="quiet" size="sm" onClick={() => replay()}>
            <IconRefresh size={15} /> Ещё раз
          </Button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть тест"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/5 text-paper"
          >
            <IconX size={18} />
          </button>
        </div>
      </div>

      <div className="my-auto flex flex-col items-center justify-center">
        <CardCinemaScene
          key={`${effect}-${role}-${playKey}`}
          effect={effect}
          role={role}
          team={teamOf(role, DEFAULT_RULES)}
          playKey={playKey}
        />
      </div>

      <div className="safe-bottom space-y-2.5">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {SAMPLE_ROLES.concat(ROLE_IDS.filter((r) => !SAMPLE_ROLES.includes(r))).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setRole(id);
                setPlayKey((k) => k + 1);
              }}
              className={cx(
                'shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                role === id ? 'border-gold-300/70 bg-gold-400/20 text-gold-100' : 'border-white/10 bg-white/5 text-muted',
              )}
            >
              {roleName(id)}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {CINEMA_EFFECTS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => replay(item.id)}
              className={cx(
                'rounded-xl border px-1.5 py-2.5 text-center text-[11px] font-semibold transition active:scale-95',
                effect === item.id
                  ? 'border-wine-400 bg-wine-700/45 text-paper'
                  : 'border-white/12 bg-white/5 text-muted hover:text-paper',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
