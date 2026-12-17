/**
 * Личные настройки устройства: звук, вибрация, скорость анимаций, локация стола.
 */
import { useState } from 'react';
import { CinemaPreview } from '../scenes/cinema/CinemaPreview';
import { type TableThemePref, type VideoDuration, setPrefs, usePrefs, weakDevice } from '../settings/prefs';
import { Button, Sheet, Toggle, cx } from './ui';

const DURATIONS: readonly { value: VideoDuration; label: string }[] = [
  { value: 2, label: '2 с' },
  { value: 3, label: '3 с' },
  { value: 4, label: '4 с' },
];

const THEMES: readonly { value: TableThemePref; label: string }[] = [
  { value: 'auto', label: 'Случайная' },
  { value: 'granite', label: 'Гранит' },
  { value: 'casino', label: 'Казино' },
];

function SegmentedRow<T extends string | number>({
  label,
  description,
  value,
  options,
  onChange,
}: {
  label: string;
  description: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="py-3.5">
      <div className="mb-2">
        <p className="text-[15px] font-medium text-paper">{label}</p>
        <p className="text-xs text-muted">{description}</p>
      </div>
      <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-black/35 p-1">
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={String(opt.value)}
              type="button"
              onClick={() => onChange(opt.value)}
              aria-pressed={active}
              className={cx(
                'rounded-lg px-2 py-1.5 text-xs font-semibold transition',
                active
                  ? 'border border-gold-300/60 bg-gold-400/20 text-gold-100 shadow-sm'
                  : 'border border-transparent text-muted hover:text-paper',
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function PrefsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const prefs = usePrefs();
  const [cinemaOpen, setCinemaOpen] = useState(false);
  return (
    <>
      <Sheet open={open} onClose={onClose} title="Эффекты и звук">
      <div className="divide-y divide-white/6 pb-2">
        <Toggle checked={prefs.sound} onChange={(sound) => setPrefs({ sound })} label="Звук" description="Звуки сцен: карты, выстрелы, печати." />
        <Toggle checked={prefs.vibration} onChange={(vibration) => setPrefs({ vibration })} label="Вибрация" description="Отклик на ключевых моментах и о новых записях в блокноте." />
        <SegmentedRow
          label="Скорость переходов"
          description="Длительность смены света и видео с картой."
          value={prefs.videoDuration}
          options={DURATIONS}
          onChange={(videoDuration) => setPrefs({ videoDuration })}
        />
        <SegmentedRow
          label="Локация стола"
          description="Какой стол показывать в игре (случайный меняется каждую партию)."
          value={prefs.tableTheme}
          options={THEMES}
          onChange={(tableTheme) => setPrefs({ tableTheme })}
        />
        <Toggle
          checked={prefs.pickupAnim}
          onChange={(pickupAnim) => setPrefs({ pickupAnim })}
          label="Анимация взятия карты"
          description="Видео вытягивания карты со стола при получении роли."
        />
        <Toggle
          checked={prefs.putdownAnim}
          onChange={(putdownAnim) => setPrefs({ putdownAnim })}
          label="Анимация укладки карты"
          description="Видео возвращения карты на стол после знакомства с ролью."
        />
        <Toggle
          checked={prefs.reduceMotion}
          onChange={(reduceMotion) => setPrefs({ reduceMotion })}
          label="Уменьшить анимацию"
          description="Короткие простые переходы вместо полных сцен."
        />
        <Toggle
          checked={prefs.softEffects}
          onChange={(softEffects) => setPrefs({ softEffects })}
          label="Мягкие эффекты"
          description="Без крови: вместо неё чернила, дым и ткань."
        />
        <Toggle
          checked={prefs.quickPeek}
          onChange={(quickPeek) => setPrefs({ quickPeek })}
          label="Быстрый просмотр роли"
          description="Сразу открывать свою карту без плавного подъёма со стола."
        />
      </div>
      <div className="pt-2 pb-1">
        <Button tone="quiet" block size="sm" onClick={() => setCinemaOpen(true)}>
          Проверить эффекты кинорежима
        </Button>
      </div>
      {weakDevice() ? <p className="pb-3 text-xs text-muted">На этом устройстве эффекты автоматически облегчены.</p> : null}
    </Sheet>
    {cinemaOpen ? <CinemaPreview onClose={() => setCinemaOpen(false)} /> : null}
    </>
  );
}
