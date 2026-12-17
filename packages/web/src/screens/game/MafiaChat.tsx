/**
 * «Блокнот» — одна и та же кнопка и один и тот же вид у всех игроков, чтобы по экрану нельзя
 * было понять, кто мафия. У живых чёрных за ним чат команды (писать — только ночью) и голоса
 * команды за жертву; у остальных — личные заметки, которые хранятся только на этом устройстве.
 * Ведущий читает чат мафии без права писать (MafiaChat с readOnly).
 */
import { ROLE_LIST, type AbilityId, type AbilityOption, type PlayerId, type RoleId, type Team } from '@mafia/engine';
import { LIMITS } from '@mafia/protocol';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { PlayerPicker } from '../../components/players';
import { Button, Segmented, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
import { useRoomState, useStore } from '../../store/context';
import type { SuspectTag } from '../../store/roomStore';
import { TEAM_CLASS } from '../../theme/tokens';
import { mainMove, sideAbilities } from './nightPlan';
import { useNames } from './useNames';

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

/** Голоса чёрной команды за жертву — с 1-тап поддержкой без клавиатуры. */
function TeamVotes({
  votes,
  me,
  myVote,
  onFollow,
}: {
  votes: Record<PlayerId, PlayerId | null>;
  me: PlayerId;
  myVote: PlayerId | null | undefined;
  onFollow: (target: PlayerId) => void;
}) {
  const name = useNames();
  const entries = Object.entries(votes);
  if (entries.length === 0) return null;
  return (
    <div className="rounded-2xl border border-white/10 bg-black/30 px-3 py-2 text-sm" data-testid="team-votes">
      <p className="mb-1.5 text-xs font-bold tracking-[0.16em] text-muted uppercase">{t.game.night.teamVotes}</p>
      <ul className="space-y-1.5 text-paper/85">
        {entries.map(([voter, target]) => {
          const same = target !== null && myVote === target;
          return (
            <li key={voter} className="flex items-center justify-between gap-2">
              <span className="truncate">
                {name(voter)} → {target ? name(target) : t.game.night.abstain.toLowerCase()}
              </span>
              {target !== null && voter !== me ? (
                same ? (
                  <span className="shrink-0 rounded-full border border-ok/40 bg-ok/15 px-2 py-0.5 text-[11px] font-semibold text-ok">
                    {t.game.notebook.followingVote}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onFollow(target)}
                    className="shrink-0 rounded-full border border-gold-400/40 bg-gold-400/10 px-2.5 py-0.5 text-[11px] font-semibold text-gold-300 transition active:scale-95"
                  >
                    {t.game.notebook.followVote}
                  </button>
                )
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Своя способность чёрного (вдобавок к голосу в общей панели) — выполняется здесь. */
function SideAbility({ option }: { option: AbilityOption }) {
  const store = useStore();
  const { game } = useRoomState();
  const view = game!.view;
  const submitted = view.night!.submitted;
  const name = useNames();
  const [selected, setSelected] = useState<PlayerId[]>([]);
  const done = submitted.ability !== undefined;
  const send = async (pass: boolean) => {
    const reply = pass
      ? await store.night({ kind: 'pass' })
      : await store.night({ kind: 'ability', ability: option.id, targets: selected });
    if (reply.ok) setSelected([]);
  };
  return (
    <div className="rounded-2xl border border-white/10 bg-black/30 p-3" data-testid="side-ability" data-done={done ? '1' : '0'}>
      <p className="mb-2 text-sm">
        {t.abilities[option.id].prompt}
        {done ? (
          <span className="block text-xs text-ok">
            {submitted.ability ? `${t.abilities[submitted.ability.id].label}: ${submitted.ability.targets.map(name).join(', ')}` : t.game.night.skip}
          </span>
        ) : null}
      </p>
      <PlayerPicker players={view.players} candidates={option.candidates} selected={selected} max={option.targets} onChange={setSelected} me={view.you?.id ?? null} />
      <div className="mt-3 flex gap-2">
        <Button tone="quiet" size="sm" block onClick={() => void send(true)}>
          {t.game.night.skip}
        </Button>
        <Button tone="ghost" size="sm" block data-testid="side-apply" disabled={selected.length !== option.targets} onClick={() => void send(false)}>
          {t.abilities[option.id].label}
        </Button>
      </div>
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
              <span className={cx('truncate max-w-28', !p.alive && 'line-through')}>{p.name}</span>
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

/** Ночная памятка: что значит выбор в общей панели и всё, что зависит от роли. */
function NightBrief() {
  const store = useStore();
  const { game, nightChoice, events } = useRoomState();
  const view = game?.view;
  const name = useNames();
  const options = view?.night?.options;
  if (!view?.you?.alive || game?.stage !== 'night' || !options || !view.night) return null;
  const alive = view.players.filter((p) => p.alive).map((p) => p.id);
  const move = mainMove(options, nightChoice, alive, view.you.id);
  const submitted = view.night.submitted;
  const mine =
    move.kind === 'vote'
      ? submitted.mafiaVote !== undefined
        ? `${t.game.night.mafiaVote}: ${submitted.mafiaVote ? name(submitted.mafiaVote) : t.game.night.abstain.toLowerCase()}`
        : null
      : submitted.ability !== undefined
        ? submitted.ability
          ? `${t.abilities[submitted.ability.id].label}: ${submitted.ability.targets.map(name).join(', ')}`
          : t.game.night.skip
        : null;

  // Поджигатель: актуальный список живых облитых игроков из личных событий
  let aliveDoused: PlayerId[] = [];
  if (view.you.role === 'arsonist') {
    const dousedSet = new Set<PlayerId>();
    for (const ev of events) {
      if (ev.type === 'doused') for (const id of ev.targets) dousedSet.add(id);
      if (ev.type === 'ignited') dousedSet.clear();
    }
    aliveDoused = [...dousedSet].filter((id) => alive.includes(id));
  }
  const canIgnite = options.abilities.some((a) => a.id === 'ignite');

  return (
    <div className="space-y-2 rounded-2xl border border-gold-400/25 bg-gold-400/5 p-3" data-testid="night-brief">
      <p className="text-xs font-bold tracking-[0.16em] text-gold-300 uppercase">{t.game.notebook.tonight}</p>
      {move.kind === 'vote' ? <p className="text-sm">{t.game.notebook.voteMeaning}</p> : null}
      {move.kind === 'plain' ? <p className="text-sm">{t.game.notebook.plainMeaning}</p> : null}
      {move.kind === 'ability' ? (
        <>
          {options.abilities.length > 1 ? (
            <Segmented<AbilityId>
              label={t.game.night.yourMove}
              value={move.option.id}
              onChange={(id) => store.setNightChoice(id)}
              options={options.abilities.map((o) => ({ value: o.id, label: t.abilities[o.id].label }))}
            />
          ) : null}
          <p className="text-sm">
            {t.game.notebook.abilityMeaning(t.abilities[move.option.id].prompt)}
            {move.option.usesLeft !== null ? <span className="text-muted"> {t.game.night.usesLeft(move.option.usesLeft)}</span> : null}
          </p>
        </>
      ) : null}
      {view.you.role === 'arsonist' ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted">
          <span>{t.game.notebook.dousedList(aliveDoused.map(name).join(', '))}</span>
          {canIgnite ? (
            <Button
              size="sm"
              tone="wine"
              onClick={() => void store.night({ kind: 'ability', ability: 'ignite', targets: [view.you!.id] })}
            >
              {t.game.notebook.igniteNow}
            </Button>
          ) : null}
        </div>
      ) : null}
      {mine ? <p className="text-sm text-ok">{t.game.notebook.yourMove(mine)}</p> : null}
      {sideAbilities(options).map((option) => (
        <SideAbility key={option.id} option={option} />
      ))}
      {move.kind === 'vote' && view.night.teamVotes ? (
        <TeamVotes
          votes={view.night.teamVotes}
          me={view.you.id}
          myVote={submitted.mafiaVote}
          onFollow={(target) => void store.night({ kind: 'mafiaVote', target })}
        />
      ) : null}
    </div>
  );
}

/** Блокнот игрока: памятка ночи + визуальные заметки у всех, чат команды у чёрных или заметки у остальных. */
export function Notebook({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const store = useStore();
  const { chat, memberId, game, notes } = useRoomState();
  const you = game?.view.you;
  const team = you?.team === 'black';

  useEffect(() => {
    onOpenChange?.(true);
    return () => onOpenChange?.(false);
  }, [onOpenChange]);

  const header = (
    <>
      <NightBrief />
      <SuspectNotes />
    </>
  );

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
