/**
 * Справочник ролей: все роли по командам и категориям, с описаниями. Доступен всегда.
 */
import { ROLE_LIST } from '@mafia/engine';
import type { Category, RoleId, Rules } from '@mafia/engine';
import { categoryOf, teamOf } from '@mafia/engine';
import { DEFAULT_ROOM_RULES, type RoleCount } from '@mafia/protocol';
import { useState } from 'react';
import { t } from '../i18n';
import { IconSearch, IconX } from './icons';
import { RoleCard } from './RoleCard';
import { cx } from './ui';

const ORDER: Category[] = ['redInfo', 'redDefense', 'redActive', 'redPlain', 'black', 'neutral'];

const CATEGORY_HEADING_CLASS: Record<Category, string> = {
  redInfo: 'text-[#e67f88]',
  redDefense: 'text-[#e67f88]',
  redActive: 'text-[#e67f88]',
  redPlain: 'text-[#e67f88]',
  black: 'text-gold-300',
  neutral: 'text-[#5ec9ab]',
};

const TEAM_CARD_STYLE: Record<'red' | 'black' | 'neutral', { border: string; background: string; boxShadow: string }> = {
  red: {
    border: 'rgba(212, 173, 79, 0.25)',
    background:
      'radial-gradient(85% 60% at 50% 108%, rgba(226, 48, 63, 0.26) 0%, transparent 72%), linear-gradient(180deg, rgba(24, 20, 22, 0.92) 0%, rgba(13, 11, 13, 0.96) 100%)',
    boxShadow: 'inset 0 -1px 0 rgba(226, 48, 63, 0.45), 0 10px 24px -18px rgba(0, 0, 0, 0.9)',
  },
  black: {
    border: 'rgba(212, 173, 79, 0.34)',
    background:
      'radial-gradient(85% 60% at 50% 108%, rgba(214, 178, 90, 0.24) 0%, transparent 72%), linear-gradient(180deg, rgba(22, 19, 16, 0.94) 0%, rgba(11, 10, 10, 0.98) 100%)',
    boxShadow: 'inset 0 -1px 0 rgba(214, 178, 90, 0.45), 0 10px 24px -18px rgba(0, 0, 0, 0.9)',
  },
  neutral: {
    border: 'rgba(47, 158, 123, 0.4)',
    background:
      'radial-gradient(85% 60% at 50% 108%, rgba(47, 158, 123, 0.28) 0%, transparent 72%), linear-gradient(180deg, rgba(16, 24, 22, 0.94) 0%, rgba(10, 14, 13, 0.98) 100%)',
    boxShadow: 'inset 0 -1px 0 rgba(47, 158, 123, 0.52), 0 10px 24px -18px rgba(0, 0, 0, 0.9)',
  },
};

export function RoleReference({
  rules,
  composition,
  highlight,
  compact = false,
}: {
  rules?: Rules;
  /** Состав партии (режимы «Открытый» и «Кино»): роли из него отмечаются. */
  composition?: RoleCount[] | null;
  /** Своя роль. */
  highlight?: RoleId | null;
  /** Узкая колонка (боковая панель на ПК): одна карточка в ряд. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState<RoleId | null>(highlight ?? null);
  const [query, setQuery] = useState('');
  const effective: Rules = rules ?? DEFAULT_ROOM_RULES;
  const inGame = new Map((composition ?? []).map((c) => [c.role, c.count]));
  const needle = query.trim().toLowerCase();
  const sections = ORDER.map((category) => ({
    category,
    roles: ROLE_LIST.filter(
      (r) =>
        categoryOf(r.id, effective) === category &&
        (!needle || t.roles[r.id].name.toLowerCase().includes(needle)),
    ),
  })).filter((s) => s.roles.length > 0);
  return (
    <div className="space-y-5">
      <div className="relative flex items-center">
        <IconSearch size={16} className="pointer-events-none absolute left-3.5 text-gold-300/65" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Поиск роли по названию…"
          aria-label="Поиск роли по названию"
          data-testid="reference-search"
          className="h-11 w-full rounded-xl border border-gold-400/28 bg-black/45 pr-10 pl-10 text-base text-paper outline-none transition placeholder:text-sm placeholder:text-faint focus:border-gold-400/75 focus:shadow-[0_0_0_3px_rgba(212,173,79,0.12)] [&::-webkit-search-cancel-button]:hidden"
        />
        {query ? (
          <button
            type="button"
            aria-label="Очистить поиск"
            onClick={() => setQuery('')}
            className="absolute right-2 flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-white/10 hover:text-paper"
          >
            <IconX size={14} />
          </button>
        ) : null}
      </div>
      {composition ? (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-xs font-bold tracking-[0.18em] text-gold-300/95 uppercase">
            <span>{t.game.composition}</span>
            <span className="text-[10px] text-gold-400/70" aria-hidden>◇</span>
            <span className="h-px flex-1 bg-gradient-to-r from-gold-400/40 to-transparent" aria-hidden />
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {composition.map((c) => (
              <span key={c.role} className="rounded-full border border-gold-400/25 bg-black/40 px-2.5 py-1 text-sm">
                {t.roles[c.role].name}
                {c.count > 1 ? <span className="text-muted"> ×{c.count}</span> : null}
              </span>
            ))}
          </div>
        </section>
      ) : null}
      {sections.length === 0 ? (
        <p
          data-testid="reference-empty"
          className="rounded-xl border border-gold-400/20 bg-black/35 px-4 py-6 text-center text-sm text-muted"
        >
          Роль не найдена
        </p>
      ) : (
        sections.map(({ category, roles }) => (
          <section key={category}>
            <h3
              className={cx(
                'mb-2.5 flex items-center gap-2 text-xs font-bold tracking-[0.18em] uppercase',
                CATEGORY_HEADING_CLASS[category],
              )}
            >
              <span className="shrink-0">{t.categories[category]}</span>
              <span className="shrink-0 text-[10px] text-gold-300/75" aria-hidden>◇</span>
              <span className="h-px min-w-4 flex-1 bg-gradient-to-r from-gold-400/40 to-transparent" aria-hidden />
            </h3>
            <ul className={compact ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 gap-2.5 lg:grid-cols-2 lg:gap-3'}>
              {roles.map((r) => {
                const team = teamOf(r.id, effective);
                const expanded = open === r.id;
                const cardStyle = TEAM_CARD_STYLE[team];
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpen(expanded ? null : r.id)}
                      style={{
                        borderColor: expanded ? 'rgba(229, 200, 120, 0.58)' : cardStyle.border,
                        background: cardStyle.background,
                        boxShadow: cardStyle.boxShadow,
                      }}
                      className={cx(
                        'flex w-full items-start gap-3 rounded-xl border p-2.5 text-left transition hover:brightness-110',
                        highlight === r.id && 'ring-1 ring-gold-300/70',
                      )}
                    >
                      <div className="shrink-0">
                        <RoleCard role={r.id} team={team} faceUp width={expanded ? 104 : 50} lazy />
                      </div>
                      <span className="min-w-0 flex-1 pt-0.5">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-display text-lg leading-tight font-semibold text-paper">{t.roles[r.id].name}</span>
                          {inGame.has(r.id) ? (
                            <span className="shrink-0 whitespace-nowrap rounded-full border border-gold-300/35 bg-gold-400/18 px-1.5 text-[11px] text-gold-200">
                              в игре{(inGame.get(r.id) ?? 0) > 1 ? ` ×${inGame.get(r.id)}` : ''}
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block text-[13px] leading-snug text-paper/78">
                          {expanded ? t.roles[r.id].long : t.roles[r.id].short}
                        </span>
                        {expanded ? (
                          <span className="mt-2 block text-xs text-muted">
                            {t.teams[team].name} · {t.teams[team].plural}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
