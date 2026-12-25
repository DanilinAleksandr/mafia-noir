import type { ReactNode } from 'react';
import { t } from '../i18n';
import { IconBack } from './icons';
import { IconButton, Ornament } from './ui';

export function TopBar({ title, onBack, aside }: { title: ReactNode; onBack?: () => void; aside?: ReactNode }) {
  return (
    <header className="safe-top sticky top-0 z-20 -mx-4 bg-gradient-to-b from-ink/95 via-ink/75 to-ink/0 px-2 pb-2 backdrop-blur-[2px]">
      <div className="relative flex min-h-12 items-center justify-center px-12">
        {onBack ? (
          <div className="absolute left-1">
            <IconButton label={t.common.back} onClick={onBack}>
              <IconBack />
            </IconButton>
          </div>
        ) : null}
        <h1 className="gold-text max-w-full truncate text-center font-display text-[30px] leading-tight font-bold sm:text-[34px]">
          {title}
        </h1>
        {aside ? <div className="absolute right-1">{aside}</div> : null}
      </div>
      <Ornament className="mt-2 px-4" />
    </header>
  );
}
