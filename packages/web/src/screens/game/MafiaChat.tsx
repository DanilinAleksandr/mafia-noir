/**
 * «Блокнот» — доступен по кнопке сверху в любое время: визуальные заметки по игрокам
 * (для всех, включая мафию), чат команды у живых чёрных (писать — только ночью) или
 * личные текстовые заметки у остальных. Ведущий читает чат мафии без права писать.
 */
import { ROLE_LIST, type PlayerId, type RoleId, type Team } from '@mafia/engine';
import { LIMITS } from '@mafia/protocol';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
import { useRoomState, useStore } from '../../store/context';
import type { SuspectTag } from '../../store/roomStore';
import { TEAM_CLASS } from '../../theme/tokens';

interface Bubble {
  id: number;
  author: string | null;
  text: string;
  mine: boolean;
}

/** Общий вид блокнота: лента и поле ввода. */
function Pad({
  bubbles,
  empty,
  header,
  canWrite,
  onSend,
}: {
  bubbles: Bubble[];
  empty: string;
  header?: ReactNode;
  canWrite: boolean;
  onSend?: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [bubbles.length]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const clean = text.trim();
    if (!clean || !onSend) return;
    if (await onSend(clean)) setText('');
  };
  return (
    <div className="flex flex-col gap-3">
      {header}
      <div className="min-h-40 space-y-2" data-testid="notebook-log">
        {bubbles.length === 0 ? <p className="py-6 text-center text-sm text-muted">{empty}</p> : null}
        {bubbles.map((b) => (
          <div key={b.id} className={cx('flex flex-col', b.mine ? 'items-end' : 'items-start')}>
            {b.author ? <span className="mb-0.5 text-[11px] text-muted">{b.author}</span> : null}
            <span
              className={cx(
                'max-w-[85%] rounded-2xl px-3 py-2 text-[15px] leading-snug whitespace-pre-wrap',
                b.mine ? 'rounded-br-md bg-ash' : 'rounded-bl-md bg-white/8',
              )}
            >
              {b.text}
            </span>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      {onSend ? (
        <form onSubmit={submit} className="sticky bottom-0 flex gap-2 bg-coal pt-1">
          <input
            value={text}
            maxLength={LIMITS.chatMax}
            disabled={!canWrite}
            onChange={(e) => setText(e.target.value)}
            placeholder={t.game.notebook.placeholder}
            aria-label={t.game.notebook.placeholder}
            className="h-12 min-w-0 flex-1 rounded-2xl border border-white/10 bg-black/40 px-4 outline-none focus:border-gold-400/70 disabled:opacity-50"
          />
          <Button type="submit" tone="ghost" disabled={!canWrite || !text.trim()}>
            {t.game.notebook.send}
          </Button>
        </form>
      ) : null}
    </div>
  );
}

const TEAM_LABEL: Record<Team, string> = {
  red: t.game.notebook.teamRed,
  black: t.game.notebook.teamBlack,
  neutral: t.game.notebook.teamNeutral,
};

const TEAM_ORDER: Team[] = ['red', 'black', 'neutral'];

function tagLabel(tag: SuspectTag): string {
  return tag.role ? roleName(tag.role) : TEAM_LABEL[tag.team];
}

/** Визуальные личные заметки по игрокам без клавиатуры — для всех ролей, включая мафию. */
function SuspectNotes() {
  const store = useStore();
  const { game, tags } = useRoomState();
  const players = game?.view.players ?? [];
  const me = game?.view.you?.id ?? null;
  const others = players.filter((p) => p.id !== me);
  const [editing, setEditing] = useState<PlayerId | null>(null);

  if (others.length === 0) return null;
  const activeTag = editing ? tags[editing] : undefined;
  const activeTeam: Team | null = activeTag?.team ?? null;

  const pickTeam = (playerId: PlayerId, team: Team) => {
    if (activeTeam === team && !activeTag?.role) {
      setEditing(null);
      return;
    }
    store.setTag(playerId, { team, role: null });
  };

  const pickRole = (playerId: PlayerId, team: Team, role: RoleId) => {
    store.setTag(playerId, { team, role });
    setEditing(null);
  };

  return (
    <div className="space-y-2.5 rounded-2xl border border-white/10 bg-black/30 p-3" data-testid="suspect-notes">
      <div>
        <p className="text-xs font-bold tracking-[0.16em] text-muted uppercase">{t.game.notebook.tagsTitle}</p>
        <p className="mt-0.5 text-xs text-muted">{t.game.notebook.tagsHint}</p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {others.map((p) => {
          const tag = tags[p.id];
          const open = editing === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setEditing(open ? null : p.id)}
              data-testid={`tag-player-${p.id}`}
              className={cx(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95',
                !p.alive && 'opacity-55',
                tag ? TEAM_CLASS[tag.team] : 'border-white/12 bg-white/5 text-paper/85',
                open && 'ring-2 ring-gold-400/60',
              )}
            >
              <span className={cx('max-w-28 truncate', !p.alive && 'line-through')}>{p.name}</span>
              {tag ? <span className="opacity-80">· {tagLabel(tag)}</span> : null}
            </button>
          );
        })}
      </div>

      {editing ? (
        <div className="space-y-2 rounded-xl border border-white/10 bg-black/45 p-2.5" data-testid="tag-editor">
          <div className="flex flex-wrap items-center gap-1.5">
            {TEAM_ORDER.map((team) => {
              const selected = activeTeam === team;
              return (
                <button
                  key={team}
                  type="button"
                  onClick={() => pickTeam(editing, team)}
                  className={cx(
                    'rounded-full border px-3 py-1 text-xs font-semibold transition',
                    selected ? TEAM_CLASS[team] : 'border-white/15 bg-white/5 text-paper/80',
                  )}
                >
                  {TEAM_LABEL[team]}
                </button>
              );
            })}
            {activeTag ? (
              <button
                type="button"
                onClick={() => {
                  store.setTag(editing, null);
                  setEditing(null);
                }}
                className="ml-auto rounded-full border border-white/15 px-2.5 py-1 text-xs text-muted hover:text-paper"
              >
                {t.game.notebook.clearTag}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="rounded-full border border-gold-400/35 px-2.5 py-1 text-xs text-gold-300"
            >
              {t.game.notebook.doneTag}
            </button>
          </div>
          {activeTeam ? (
            <div className="flex flex-wrap gap-1 pt-0.5" data-testid="tag-roles">
              {ROLE_LIST.filter((r) => r.team === activeTeam).map((r) => {
                const chosen = activeTag?.role === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => pickRole(editing, activeTeam, r.id)}
                    className={cx(
                      'rounded-lg border px-2 py-0.5 text-[11px] font-medium transition',
                      chosen
                        ? 'border-gold-400 bg-gold-400/20 text-gold-200'
                        : 'border-white/10 bg-white/5 text-paper/80 hover:bg-white/10',
                    )}
                  >
                    {roleName(r.id)}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Блокнот игрока: визуальные заметки у всех, чат команды у чёрных или заметки у остальных. */
export function Notebook({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const store = useStore();
  const { chat, memberId, game, notes } = useRoomState();
  const you = game?.view.you;
  const team = you?.team === 'black';

  useEffect(() => {
    onOpenChange?.(true);
    return () => onOpenChange?.(false);
  }, [onOpenChange]);

  const header = <SuspectNotes />;

  if (team) {
    const night = game?.stage === 'night';
    const canWrite = night && Boolean(you?.alive);
    return (
      <Pad
        header={header}
        bubbles={chat.map((m) => ({ id: m.id, author: m.from === memberId ? null : m.name, text: m.text, mine: m.from === memberId }))}
        empty={t.game.notebook.empty}
        canWrite={canWrite}
        onSend={async (text) => (await store.chat(text)).ok}
      />
    );
  }
  return (
    <Pad
      header={header}
      bubbles={notes.map((n) => ({ id: n.id, author: null, text: n.text, mine: true }))}
      empty={t.game.notebook.empty}
      canWrite
      onSend={async (text) => {
        store.addNote(text);
        return true;
      }}
    />
  );
}

/** Чат мафии для ведущего: только чтение. */
export function MafiaChat({ readOnly = true }: { readOnly?: boolean }) {
  const { chat } = useRoomState();
  return (
    <>
      {readOnly ? <p className="mb-2 text-xs text-muted">{t.game.night.chatReadOnly}</p> : null}
      <Pad
        bubbles={chat.map((m) => ({ id: m.id, author: m.name, text: m.text, mine: false }))}
        empty={t.game.night.chatEmpty}
        canWrite={false}
      />
    </>
  );
}
