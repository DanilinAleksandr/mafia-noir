/**
 * Обёртка любой сцены: повторные тапы по экрану НЕ пропускают анимации (чтобы случайно не
 * обрывать показ и можно было касаться экрана, чтобы он не гас).
 * У хоста во время общих сцен доступна кнопка «Пропустить у всех» (продвигает игру).
 */
import type { ReactNode } from 'react';

export function SceneStage({ children, hostSkip }: { children: ReactNode; hostSkip: (() => void) | null }) {
  return (
    <div>
      {children}
      {hostSkip ? (
        <button
          type="button"
          data-testid="host-skip"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={hostSkip}
          className="fixed top-[max(env(safe-area-inset-top),0.5rem)] right-3 z-[45] rounded-xl border border-gold-400/45 bg-[#120f0d]/88 px-3 py-1.5 text-xs font-semibold text-gold-200 shadow-[0_6px_18px_rgba(0,0,0,0.7)] backdrop-blur-md transition hover:border-gold-300/75"
        >
          Пропустить у всех
        </button>
      ) : null}
    </div>
  );
}
