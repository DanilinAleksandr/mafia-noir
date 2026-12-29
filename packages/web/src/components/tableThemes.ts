/**
 * Реестр локаций стола (Гранит и Казино) и утилиты для видео-переходов.
 */
import { createContext } from 'react';
import granitePickupUrl from '../assets/table/card-pickup.mp4';
import granitePutdownSpinUrl from '../assets/table/card-putdown-spin.mp4';
import granitePutdownStraightUrl from '../assets/table/card-putdown-straight.mp4';
import graniteLampOffUrl from '../assets/table/lamp-off.mp4';
import graniteLampOnUrl from '../assets/table/lamp-on.mp4';
import graniteDayUrl from '../assets/table/table-day.webp';
import graniteEmptyUrl from '../assets/table/table-empty.webp';
import graniteNightUrl from '../assets/table/table-night.webp';
import casinoPickupUrl from '../assets/table/casino/card-pickup.mp4';
import casinoPutdownUrl from '../assets/table/casino/card-putdown.mp4';
import casinoLampOffUrl from '../assets/table/casino/lamp-off.mp4';
import casinoLampOnUrl from '../assets/table/casino/lamp-on.mp4';
import casinoDayUrl from '../assets/table/casino/table-day.webp';
import casinoEmptyUrl from '../assets/table/casino/table-empty.webp';
import casinoNightUrl from '../assets/table/casino/table-night.webp';
import marblePickupUrl from '../assets/table/marble/card-pickup.mp4';
import marblePutdownUrl from '../assets/table/marble/card-putdown.mp4';
import marbleLampOffUrl from '../assets/table/marble/lamp-off.mp4';
import marbleLampOnUrl from '../assets/table/marble/lamp-on.mp4';
import marbleDayUrl from '../assets/table/marble/table-day.webp';
import marbleEmptyUrl from '../assets/table/marble/table-empty.webp';
import marbleNightUrl from '../assets/table/marble/table-night.webp';
import mahoganyPickupUrl from '../assets/table/mahogany/card-pickup.mp4';
import mahoganyPutdownUrl from '../assets/table/mahogany/card-putdown.mp4';
import mahoganyLampOffUrl from '../assets/table/mahogany/lamp-off.mp4';
import mahoganyLampOnUrl from '../assets/table/mahogany/lamp-on.mp4';
import mahoganyDayUrl from '../assets/table/mahogany/table-day.webp';
import mahoganyEmptyUrl from '../assets/table/mahogany/table-empty.webp';
import mahoganyNightUrl from '../assets/table/mahogany/table-night.webp';
import type { TableThemeId, TableThemeSetting } from '@mafia/protocol';
import type { VideoDuration } from '../settings/prefs';

export type { TableThemeId, TableThemeSetting };

export interface TableThemeAssets {
  id: TableThemeId;
  dayImage: string;
  nightImage: string;
  emptyImage: string;
  /** Координаты поднятой карты в конце `card-pickup.mp4` (доля высоты видеокадра 9:16). */
  liftedCard: { top: number; height: number };
  lampOffVideos: readonly string[];
  lampOnVideos: readonly string[];
  pickupVideos: readonly string[];
  putdownVideos: readonly string[];
  /** Секунды статичной паузы в начале `card-putdown.mp4`, которые нужно пропустить. */
  putdownStartOffset?: number;
}

export const TABLE_THEMES: Record<TableThemeId, TableThemeAssets> = {
  granite: {
    id: 'granite',
    dayImage: graniteDayUrl,
    nightImage: graniteNightUrl,
    emptyImage: graniteEmptyUrl,
    liftedCard: { top: 0.181, height: 0.408 },
    lampOffVideos: [graniteLampOffUrl],
    lampOnVideos: [graniteLampOnUrl],
    pickupVideos: [granitePickupUrl],
    putdownVideos: [granitePutdownStraightUrl, granitePutdownSpinUrl],
  },
  casino: {
    id: 'casino',
    dayImage: casinoDayUrl,
    nightImage: casinoNightUrl,
    emptyImage: casinoEmptyUrl,
    liftedCard: { top: 0.209, height: 0.409 },
    lampOffVideos: [casinoLampOffUrl],
    lampOnVideos: [casinoLampOnUrl],
    pickupVideos: [casinoPickupUrl],
    putdownVideos: [casinoPutdownUrl],
  },
  marble: {
    id: 'marble',
    dayImage: marbleDayUrl,
    nightImage: marbleNightUrl,
    emptyImage: marbleEmptyUrl,
    liftedCard: { top: 0.178, height: 0.408 },
    lampOffVideos: [marbleLampOffUrl],
    lampOnVideos: [marbleLampOnUrl],
    pickupVideos: [marblePickupUrl],
    putdownVideos: [marblePutdownUrl],
    putdownStartOffset: 1.2,
  },
  mahogany: {
    id: 'mahogany',
    dayImage: mahoganyDayUrl,
    nightImage: mahoganyNightUrl,
    emptyImage: mahoganyEmptyUrl,
    liftedCard: { top: 0.176, height: 0.412 },
    lampOffVideos: [mahoganyLampOffUrl],
    lampOnVideos: [mahoganyLampOnUrl],
    pickupVideos: [mahoganyPickupUrl],
    putdownVideos: [mahoganyPutdownUrl],
    putdownStartOffset: 1.55,
  },
};

export const TABLE_THEME_OPTIONS: readonly { value: TableThemeSetting; label: string }[] = [
  { value: 'auto', label: 'Случайная' },
  { value: 'granite', label: 'Гранит' },
  { value: 'casino', label: 'Казино' },
  { value: 'marble', label: 'Мрамор' },
  { value: 'mahogany', label: 'Дерево' },
];

export function tableThemeLabel(value: TableThemeSetting | undefined): string {
  return TABLE_THEME_OPTIONS.find((opt) => opt.value === value)?.label ?? 'Случайная';
}

export const TableThemeContext = createContext<TableThemeAssets>(TABLE_THEMES.granite);

export function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)] ?? items[0]!;
}

export function resolveTableTheme(id: TableThemeId | undefined): TableThemeAssets {
  if (id && id in TABLE_THEMES) return TABLE_THEMES[id];
  return TABLE_THEMES.granite;
}

/**
 * Подгоняет скорость воспроизведения `<video>` под выбранную пользователем длительность (2 / 3 / 4 с)
 * и возвращает фактическое время проигрывания активной части (после `startOffset`) в секундах.
 */
export function applyVideoDuration(video: HTMLVideoElement, targetSec: VideoDuration, startOffset = 0): number {
  const totalDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
  const activeDur = Math.max(0.5, totalDur - startOffset);
  const rate = Math.max(0.75, Math.min(2.6, activeDur / targetSec));
  if (typeof video.playbackRate === 'number') {
    try {
      video.playbackRate = rate;
    } catch {
      // jsdom или среда без поддержки playbackRate
    }
  }
  return activeDur / rate;
}
