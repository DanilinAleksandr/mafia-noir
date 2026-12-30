/**
 * Полноэкранный тест-просмотрщик видео-сцен Кинорежима.
 */
import { useState } from 'react';
import { IconRefresh, IconX } from '../../components/icons';
import { Button, cx } from '../../components/ui';
import { CINEMA_EFFECTS, CardCinemaScene, type CinemaEffect } from './CardCinemaScene';

export function CinemaPreview({ onClose }: { onClose: () => void }) {
  const [effect, setEffect] = useState<CinemaEffect>('mafia');
  const [playKey, setPlayKey] = useState(1);

  const active = CINEMA_EFFECTS.find((e) => e.id === effect)!;
  const replay = (nextEffect = effect) => {
    setEffect(nextEffect);
    setPlayKey((k) => k + 1);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-black">
      <div className="absolute inset-0 z-10">
        <CardCinemaScene
          key={`${effect}-${playKey}`}
          effect={effect}
          playKey={playKey}
          onTapStage={() => replay()}
        />
      </div>

      <div className="pointer-events-none relative z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-4 pt-[max(env(safe-area-inset-top),1rem)] pb-8">
        <div>
          <p className="text-[11px] font-bold tracking-[0.24em] text-gold-300/85 uppercase">Кинорежим</p>
          <p className="text-xs text-muted">{active.caption}</p>
        </div>
        <div className="pointer-events-auto flex items-center gap-1.5">
          <Button tone="quiet" size="sm" onClick={() => replay()}>
            <IconRefresh size={15} /> Ещё раз
          </Button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть тест"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/50 text-paper backdrop-blur-sm"
          >
            <IconX size={18} />
          </button>
        </div>
      </div>

      <div className="pointer-events-none relative z-20 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-3 pt-10 pb-[max(env(safe-area-inset-bottom),1rem)]">
        <div className="pointer-events-auto mx-auto grid max-w-md grid-cols-5 gap-1.5">
          {CINEMA_EFFECTS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => replay(item.id)}
              className={cx(
                'rounded-xl border px-1.5 py-2.5 text-center text-[11px] font-semibold backdrop-blur-sm transition active:scale-95',
                effect === item.id
                  ? 'border-wine-400 bg-wine-700/55 text-paper'
                  : 'border-white/15 bg-black/55 text-muted hover:text-paper',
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
