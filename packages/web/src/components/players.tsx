/**
 * Игроки: аватар, плитки для выбора цели, строки списка.
 */
import type { PlayerId, RoleId, Team, ViewPlayer } from '@mafia/engine';
import { motion } from 'framer-motion';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { roleName, t } from '../i18n';
import { TEAM_CLASS } from '../theme/tokens';
import { IconCheck, IconCrown, IconHeart, IconMute, IconSkull } from './icons';
import { cx } from './ui';

const AVATAR_TONES = [
  'from-[#6b2333] to-[#2a0c14]',
  'from-[#7a5f24] to-[#2b2010]',
  'from-[#33465f] to-[#11182a]',
  'from-[#2f5e50] to-[#0f2520]',
  'from-[#5a3a62] to-[#1f1224]',
  'from-[#6e4a2a] to-[#26180c]',
];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return Array.from(parts[0] as string)[0]!.toUpperCase();
  return (Array.from(parts[0] as string)[0]! + Array.from(parts[1] as string)[0]!).toUpperCase();
}

function toneOf(key: string): string {
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length] as string;
}

export function Avatar({
  name,
  id,
  size = 40,
  dead = false,
  online,
}: {
  name: string;
  id: string;
  size?: number;
  dead?: boolean;
  online?: boolean;
}) {
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      <span
        className={cx(
          'flex h-full w-full items-center justify-center rounded-full border border-gold-300/55 bg-gradient-to-br font-display font-bold text-paper/90 ring-1 ring-gold-400/20 shadow-[inset_0_1px_4px_rgba(255,255,255,0.14)]',
          toneOf(id),
          dead && 'grayscale opacity-55',
        )}
        style={{ fontSize: size * 0.38 }}
      >
        {dead ? <IconSkull size={size * 0.5} /> : initials(name)}
      </span>
      {online !== undefined ? (
        <span
          aria-label={online ? t.common.online : t.common.offline}
          className={cx(
            'absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-coal',
            online ? 'bg-ok' : 'bg-faint',
          )}
        />
      ) : null}
    </span>
  );
}

export function TeamBadge({ team, role }: { team: Team | null; role: RoleId | null }) {
  if (!role) return null;
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap',
        team ? TEAM_CLASS[team] : 'border-white/15 text-muted',
      )}
    >
      {roleName(role)}
    </span>
  );
}

export interface PlayerTag {
  team: Team;
  role: RoleId | null;
}

const TAG_TEAM_LABEL: Record<Team, string> = {
  red: t.game.notebook.teamRed,
  black: t.game.notebook.teamBlack,
  neutral: t.game.notebook.teamNeutral,
};

export function TagPill({ tag, compact = false }: { tag: PlayerTag; compact?: boolean }) {
  return (
    <span
      className={cx(
        'inline-flex items-center rounded-full border font-semibold',
        compact ? 'px-1.5 py-px text-[10px] leading-tight' : 'px-2 py-0.5 text-[11px]',
        TEAM_CLASS[tag.team],
      )}
    >
      {tag.role ? roleName(tag.role) : TAG_TEAM_LABEL[tag.team]}
    </span>
  );
}

/** Строка игрока в списке стола. */
export function PlayerRow({
  player,
  me,
  aside,
  note,
  host,
  revealAlive = false,
  onClick,
  expanded,
  triggerTestId,
  footer,
}: {
  player: ViewPlayer;
  me: boolean;
  aside?: ReactNode;
  note?: ReactNode;
  host?: boolean;
  /**
   * Показывать роли живых. По умолчанию — нет: телефон лежит на столе, и своя роль или роли
   * сообщников не должны попадаться на глаза соседям. Роли живых — в «Моей роли» по удержанию.
   */
  revealAlive?: boolean;
  onClick?: () => void;
  expanded?: boolean;
  triggerTestId?: string;
  footer?: ReactNode;
}) {
  const content = (
    <>
      <Avatar name={player.name} id={player.id} dead={!player.alive} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className={cx('truncate text-[15px] font-semibold', !player.alive && 'line-through decoration-white/30')}>
            {player.name}
          </span>
          {me ? <span className="shrink-0 whitespace-nowrap text-xs text-gold-300">({t.common.you})</span> : null}
          {host ? <IconCrown size={14} className="shrink-0 text-gold-300" /> : null}
          {player.lover ? <IconHeart size={14} className="shrink-0 text-team-red" aria-label={t.game.lover} /> : null}
          {player.silenced && player.alive ? (
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/8 px-1.5 text-[11px] text-muted">
              <IconMute size={12} /> {t.game.silenced}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
          {revealAlive || !player.alive ? <TeamBadge team={player.team} role={player.role} /> : null}
          {!player.alive && player.deathCause ? <span>{t.deathCauses[player.deathCause]}</span> : null}
          {note}
        </div>
      </div>
      {aside}
    </>
  );

  if (onClick) {
    return (
      <li data-testid="player-row">
        <button
          type="button"
          onClick={onClick}
          aria-expanded={expanded}
          data-testid={triggerTestId}
          className={cx(
            'flex w-full items-center gap-3 py-2 text-left transition active:opacity-80',
            !player.alive && 'opacity-70',
          )}
        >
          {content}
        </button>
        {footer}
      </li>
    );
  }

  return (
    <li className={cx('flex items-center gap-3 py-2', !player.alive && 'opacity-70')} data-testid="player-row">
      {content}
    </li>
  );
}

/** Плитки игроков для выбора цели. */
export function PlayerPicker({
  players,
  candidates,
  selected,
  max,
  onChange,
  disabled,
  marks,
  tones,
  me,
  uniform = false,
}: {
  players: ViewPlayer[];
  /** Кого можно выбрать; остальные видны, но неактивны. */
  candidates: readonly PlayerId[];
  selected: readonly PlayerId[];
  max: number;
  onChange: (next: PlayerId[]) => void;
  disabled?: boolean;
  /** Подписи под плитками (голоса команды, «проголосовал»). */
  marks?: Partial<Record<PlayerId, ReactNode>>;
  /** Цветовая подсветка плитки (например, жёлтый — предложение мафии, зелёный — согласие команды). */
  tones?: Partial<Record<PlayerId, 'yellow' | 'green'>>;
  me?: PlayerId | null;
  /**
   * Одинаковый вид для всех ролей (ночь): недоступные игроки не затемняются и не помечаются,
   * нажатие на них лишь слегка встряхивает плитку. Так по экрану не видно, кого нельзя выбрать.
   */
  uniform?: boolean;
}) {
  const [shake, setShake] = useState<PlayerId | null>(null);
  const shakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
  }, []);
  const toggle = (id: PlayerId) => {
    if (disabled) return;
    if (!candidates.includes(id)) {
      if (uniform) {
        setShake(id);
        if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
        shakeTimerRef.current = setTimeout(() => {
          shakeTimerRef.current = null;
          setShake((s) => (s === id ? null : s));
        }, 400);
      }
      return;
    }
    if (selected.includes(id)) onChange(selected.filter((x) => x !== id));
    else if (max === 1) onChange([id]);
    else if (selected.length < max) onChange([...selected, id]);
    else onChange([...selected.slice(1), id]);
  };
  const shown = players.filter((p) => p.alive);
  const rem = shown.length % 3;
  return (
    <div className="grid grid-cols-6 gap-2.5" role="listbox" aria-multiselectable={max > 1}>
      {shown.map((p, i) => {
        const can = candidates.includes(p.id);
        const on = selected.includes(p.id);
        const tone = tones?.[p.id];
        const span =
          rem === 1 && i === shown.length - 1
            ? 'col-span-6'
            : rem === 2 && i >= shown.length - 2
              ? 'col-span-3'
              : 'col-span-2';
        return (
          <motion.button
            key={p.id}
            type="button"
            role="option"
            disabled={disabled}
            aria-selected={on}
            aria-disabled={disabled || (uniform ? undefined : !can)}
            aria-label={p.name}
            data-tone={tone ?? undefined}
            whileTap={(can || uniform) && !disabled ? { scale: 0.95 } : undefined}
            animate={shake === p.id ? { x: [0, -6, 6, -4, 4, 0] } : { x: 0 }}
            transition={{ duration: 0.35 }}
            onClick={() => toggle(p.id)}
            className={cx(
              'relative flex flex-col items-center gap-1.5 rounded-xl border px-1.5 pt-3 pb-2.5 text-center transition',
              span,
              tone === 'green'
                ? 'border-emerald-400 bg-emerald-400/20 shadow-[0_0_20px_-6px_rgba(52,211,153,0.75)]'
                : tone === 'yellow'
                  ? 'border-amber-400 bg-amber-400/18 shadow-[0_0_18px_-6px_rgba(251,191,36,0.7)]'
                  : on
                    ? 'border-gold-300/90 bg-gold-400/14 shadow-[0_0_16px_-6px_rgba(212,173,79,0.65)]'
                    : 'border-gold-400/16 bg-[#171417]/88 hover:border-gold-400/38',
              !can && !uniform && 'opacity-35',
            )}
          >
            <Avatar name={p.name} id={p.id} size={44} />
            <span className="w-full truncate text-[13px] leading-tight font-semibold">
              {p.name}
              {me === p.id ? <span className="text-gold-300"> •</span> : null}
            </span>
            {marks?.[p.id] ? (
              <span
                className={cx(
                  'max-w-full truncate text-[11px] leading-tight',
                  tone === 'green' ? 'font-semibold text-emerald-200' : tone === 'yellow' ? 'font-semibold text-amber-200' : 'text-muted',
                )}
              >
                {marks[p.id]}
              </span>
            ) : null}
            {on || tone === 'green' ? (
              <span
                className={cx(
                  'absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full text-ink shadow',
                  tone === 'green'
                    ? 'bg-emerald-400'
                    : 'bg-gradient-to-b from-[#f4e6be] to-[#c9a353]',
                )}
              >
                <IconCheck size={13} strokeWidth={3} />
              </span>
            ) : null}
          </motion.button>
        );
      })}
    </div>
  );
}
