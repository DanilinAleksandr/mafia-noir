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
      className="relative inline-flex items-center justify-center rounded-2xl bg-white p-3 shadow-[0_0_46px_-6px_rgba(235,205,130,0.34),0_18px_40px_-14px_rgba(0,0,0,0.92)] ring-1 ring-gold-300/35"
      data-testid="qr-code"
    >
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
  );
}
