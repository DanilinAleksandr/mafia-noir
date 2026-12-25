/**
 * Компактный SVG QR-код на основе zero-dep библиотеки `uqr`.
 * Контрастная белая карточка с тихой зоной, чтобы камеры iOS и Android
 * считывали код даже в тёмной комнате.
 */
import { useMemo } from 'react';
import { encode } from 'uqr';

const QUIET = 4;

export function QrCode({
  value,
  size = 224,
  label = 'QR-код для входа в комнату',
}: {
  value: string;
  size?: number;
  label?: string;
}) {
  const { viewSize, path } = useMemo(() => {
    const { size: modules, data } = encode(value, { ecc: 'M' });
    const parts: string[] = [];
    for (let y = 0; y < modules; y++) {
      const row = data[y]!;
      for (let x = 0; x < modules; x++) {
        if (row[x]) parts.push(`M${x + QUIET} ${y + QUIET}h1v1h-1z`);
      }
    }
    return { viewSize: modules + QUIET * 2, path: parts.join('') };
  }, [value]);

  return (
    <div
      className="relative inline-flex items-center justify-center rounded-2xl bg-white p-2.5 shadow-[0_14px_40px_-10px_rgba(0,0,0,0.9),0_0_32px_-12px_rgba(212,173,79,0.35)] ring-1 ring-gold-400/50"
      data-testid="qr-code"
    >
      <div className="relative rounded-xl border border-gold-500/55 p-1.5">
        <span aria-hidden className="pointer-events-none absolute -top-1 -left-1 h-2 w-2 rotate-45 border border-gold-500/75 bg-white" />
        <span aria-hidden className="pointer-events-none absolute -top-1 -right-1 h-2 w-2 rotate-45 border border-gold-500/75 bg-white" />
        <span aria-hidden className="pointer-events-none absolute -bottom-1 -left-1 h-2 w-2 rotate-45 border border-gold-500/75 bg-white" />
        <span aria-hidden className="pointer-events-none absolute -bottom-1 -right-1 h-2 w-2 rotate-45 border border-gold-500/75 bg-white" />
        <svg
          role="img"
          aria-label={label}
          width={size}
          height={size}
          viewBox={`0 0 ${viewSize} ${viewSize}`}
          shapeRendering="crispEdges"
        >
          <rect width={viewSize} height={viewSize} fill="#ffffff" />
          <path d={path} fill="#111111" />
        </svg>
      </div>
    </div>
  );
}
