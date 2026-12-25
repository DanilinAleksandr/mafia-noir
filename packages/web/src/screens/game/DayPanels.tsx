/**
 * День: обсуждение (голоса ещё не принимаются) и голосование.
 */
import { CITY_EVENTS, ROLE_LIST, teamOf, type PlayerId, type RoleId, type Rules, type Team, type ViewEvent, type ViewPlayer } from '@mafia/engine';
import { type ReactNode, useEffect, useState } from 'react';
import { PlayerPicker, PlayerRow } from '../../components/players';
import { IconCheck, IconMute } from '../../components/icons';
import { Button, Panel, Progress, SectionTitle, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
import { describeCityEvent } from '../../lib/describe';
import { segment } from '../../presenter/digest';
import { useRoomState, useStore } from '../../store/context';
import type { SuspectTag } from '../../store/roomStore';
import { TEAM_CLASS } from '../../theme/tokens';
import { useNames } from './useNames';

const TAG_TEAM_LABEL: Record<Team, string> = {
  red: t.game.notebook.teamRed,
  black: t.game.notebook.teamBlack,
  neutral: t.game.notebook.teamNeutral,
};

const TEAM_ORDER: Team[] = ['red', 'black', 'neutral'];

function tagText(tag: SuspectTag): string {
  return tag.role ? roleName(tag.role) : TAG_TEAM_LABEL[tag.team];
}

function TagPill({ tag }: { tag: SuspectTag }) {
  return (
    <span className={cx('inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold', TEAM_CLASS[tag.team])}>
      {tagText(tag)}
    </span>
  );
}

function InlineTagEditor({
  playerId,
  tag,
  rules,
  onSetTag,
  onClose,
}: {
  playerId: PlayerId;
  tag?: SuspectTag;
  rules: Rules;
  onSetTag: (id: PlayerId, tag: SuspectTag | null) => void;
  onClose: () => void;
}) {
  const activeTeam: Team | null = tag?.team ?? null;

  const pickTeam = (team: Team) => {
    if (activeTeam === team && !tag?.role) {
      onClose();
      return;
    }
    onSetTag(playerId, { team, role: null });
  };

  const pickRole = (team: Team, role: RoleId) => {
    onSetTag(playerId, { team, role });
    onClose();
  };

  return (
    <div className="space-y-2 rounded-xl border border-white/10 bg-black/45 p-2.5" data-testid="tag-editor">
      <div className="flex flex-wrap items-center gap-1.5">
        {TEAM_ORDER.map((team) => {
          const selected = activeTeam === team;
          return (
            <button
              key={team}
              type="button"
              onClick={() => pickTeam(team)}
              className={cx(
                'rounded-full border px-3 py-1 text-xs font-semibold transition',
                selected ? TEAM_CLASS[team] : 'border-white/15 bg-white/5 text-paper/80',
              )}
            >
              {TAG_TEAM_LABEL[team]}
            </button>
          );
        })}
        {tag ? (
          <button
            type="button"
            onClick={() => {
              onSetTag(playerId, null);
              onClose();
            }}
            className="ml-auto rounded-full border border-white/15 px-2.5 py-1 text-xs text-muted hover:text-paper"
          >
            {t.game.notebook.clearTag}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          className="rounded-full border border-gold-400/35 px-2.5 py-1 text-xs text-gold-300"
        >
          {t.game.notebook.doneTag}
        </button>
      </div>
      {activeTeam ? (
        <div className="flex flex-wrap gap-1 pt-0.5" data-testid="tag-roles">
          {ROLE_LIST.filter((r) => teamOf(r.id, rules) === activeTeam).map((r) => {
            const chosen = tag?.role === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => pickRole(activeTeam, r.id)}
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
  );
}

function DayTitle({ subtitle }: { subtitle: string }) {
  const { game } = useRoomState();
  return (
    <div className="pt-1 pb-2 text-center">
      <h2 className="font-display text-3xl">{t.game.day.title(game!.view.round)}</h2>
      <p className="font-display text-muted italic">{subtitle}</p>
    </div>
  );
}

function Table({
  players,
  me,
  marks,
  tags,
  rules,
  onSetTag,
  doubleVotePlayer,
  bannedVoter,
}: {
  players: ViewPlayer[];
  me: PlayerId | null;
  marks?: Partial<Record<PlayerId, boolean>>;
  tags?: Record<PlayerId, SuspectTag>;
  rules?: Rules;
  onSetTag?: (id: PlayerId, tag: SuspectTag | null) => void;
  doubleVotePlayer?: PlayerId | null;
  bannedVoter?: PlayerId | null;
}) {
  const [editing, setEditing] = useState<PlayerId | null>(null);
  const canTag = Boolean(onSetTag && rules);
  const alive = players.filter((p) => p.alive);
  const dead = players.filter((p) => !p.alive);
  const rowNote = (p: ViewPlayer): ReactNode => {
    const tag = tags?.[p.id];
    const isDouble = p.alive && doubleVotePlayer === p.id;
    const isBanned = p.alive && bannedVoter === p.id;
    if (!tag && !isDouble && !isBanned) return undefined;
    return (
      <>
        {tag ? <TagPill tag={tag} /> : null}
        {isDouble ? (
          <span className="inline-flex items-center rounded-full border border-gold-300/50 bg-gold-400/15 px-1.5 py-0.5 text-[10px] font-bold text-gold-200">
            ×2
          </span>
        ) : null}
        {isBanned ? (
          <span className="inline-flex items-center rounded-full border border-white/15 bg-white/8 px-1.5 py-0.5 text-[10px] font-medium text-muted">
            без голоса
          </span>
        ) : null}
      </>
    );
  };
  const renderRow = (p: ViewPlayer) => {
    const taggable = canTag && p.id !== me;
    const isOpen = taggable && editing === p.id;
    const hasMark = Boolean(marks?.[p.id]);
    const cue = taggable && !hasMark ? (
      <span className="shrink-0 text-[11px] text-faint">
        {isOpen ? '▲' : tags?.[p.id] ? '✎' : p.alive ? '+ метка' : '▼'}
      </span>
    ) : null;
    return (
      <PlayerRow
        key={p.id}
        player={p}
        me={p.id === me}
        note={p.alive ? rowNote(p) : tags?.[p.id] ? <TagPill tag={tags[p.id]!} /> : undefined}
        aside={
          hasMark ? (
            <IconCheck size={18} className="text-ok" aria-label={t.game.day.voted} />
          ) : (
            cue
          )
        }
        onClick={taggable ? () => setEditing((cur) => (cur === p.id ? null : p.id)) : undefined}
        expanded={taggable ? isOpen : undefined}
        triggerTestId={taggable ? `tag-player-${p.id}` : undefined}
        footer={
          isOpen && rules && onSetTag ? (
            <div className="pb-2.5">
              <InlineTagEditor
                playerId={p.id}
                tag={tags?.[p.id]}
                rules={rules}
                onSetTag={onSetTag}
                onClose={() => setEditing(null)}
              />
            </div>
          ) : null
        }
      />
    );
  };
  return (
    <Panel>
      <SectionTitle aside={<span className="text-xs text-muted">{alive.length}</span>}>{t.game.alive}</SectionTitle>
      {canTag ? <p className="mb-1.5 text-[11px] text-muted">Нажмите на игрока, чтобы поставить метку</p> : null}
      <ul className="divide-y divide-white/6">{alive.map(renderRow)}</ul>
      {dead.length > 0 ? (
        <>
          <div className="mt-3">
            <SectionTitle>{t.game.dead}</SectionTitle>
          </div>
          <ul className="divide-y divide-white/6">{dead.map(renderRow)}</ul>
        </>
      ) : null}
    </Panel>
  );
}

function DayCityEventBanner({ compact = false }: { compact?: boolean }) {
  const { game, events } = useRoomState();
  const name = useNames();
  const view = game!.view;
  const dayEvents = events.filter(
    (e): e is Extract<ViewEvent, { type: 'cityEvent' }> =>
      e.type === 'cityEvent' && e.phase === 'day' && e.round === view.round,
  );
  const fallbackId = view.day?.cityEvent ?? null;
  if (dayEvents.length === 0 && !fallbackId) return null;

  return (
    <div className="space-y-2" data-testid="day-city-event">
      {dayEvents.length > 0 ? (
        dayEvents.map((ev) => {
          const id = ev.data.eventId;
          if (!id) return null;
          return (
            <div
              key={ev.id}
              className={cx(
                'rounded-2xl border border-gold-300/50 bg-gradient-to-b from-[#2c2317]/90 to-[#14100b]/90 text-center shadow-[0_0_20px_-10px_rgba(212,173,79,0.45)] backdrop-blur-sm',
                compact ? 'px-3 py-2' : 'px-3.5 py-2.5',
              )}
            >
              <div className="border-y border-gold-300/30 py-0.5">
                <p className="text-[10px] font-bold tracking-[0.24em] text-gold-300/95 uppercase">
                  Экстренный выпуск · {ev.data.bonus ? 'Награда' : `Выпуск №${view.round}`}
                </p>
              </div>
              <p className="mt-1 font-display text-base font-bold text-[#f6e6c1]">{CITY_EVENTS[id].name}</p>
              <p className="mt-0.5 text-xs leading-snug text-[#e8dcc2]/90">
                {describeCityEvent(id, ev.targets, ev.data, name)}
              </p>
            </div>
          );
        })
      ) : fallbackId ? (
        <div
          className={cx(
            'rounded-2xl border border-gold-300/50 bg-gradient-to-b from-[#2c2317]/90 to-[#14100b]/90 text-center backdrop-blur-sm',
            compact ? 'px-3 py-2' : 'px-3.5 py-2.5',
          )}
        >
          <div className="border-y border-gold-300/30 py-0.5">
            <p className="text-[10px] font-bold tracking-[0.24em] text-gold-300/95 uppercase">
              Экстренный выпуск · Выпуск №{view.round}
            </p>
          </div>
          <p className="mt-1 font-display text-base font-bold text-[#f6e6c1]">{CITY_EVENTS[fallbackId].name}</p>
          {!compact ? (
            <p className="mt-0.5 text-xs leading-snug text-[#e8dcc2]/85">{CITY_EVENTS[fallbackId].description}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function DiscussionPanel({ isHost }: { isHost: boolean }) {
  const store = useStore();
  const { game, tags } = useRoomState();
  const view = game!.view;
  return (
    <div className={cx('space-y-3', isHost && 'pb-16 lg:pb-0')}>
      <DayTitle subtitle={t.game.day.discussionHint} />
      <DayCityEventBanner />
      {view.you?.alive && view.you.silenced ? (
        <div className="flex items-center gap-3 rounded-2xl border border-wine-400/40 bg-wine-700/30 px-4 py-3 text-sm" data-testid="silenced-me">
          <IconMute size={20} className="shrink-0" /> {t.game.day.silencedYou}
        </div>
      ) : null}
      <Table
        players={view.players}
        me={view.you?.id ?? null}
        tags={tags}
        rules={view.rules}
        onSetTag={view.you ? (id, tag) => store.setTag(id, tag) : undefined}
        doubleVotePlayer={view.day?.doubleVotePlayer}
        bannedVoter={view.day?.bannedVoter}
      />
      {isHost ? (
        <div className="safe-bottom fixed inset-x-0 bottom-[4.5rem] z-10 mx-auto max-w-md px-4 lg:static lg:mt-3 lg:max-w-none lg:px-0 lg:pb-0">
          <Button block size="lg" onClick={() => void store.advance()} data-testid="start-vote">
            {t.game.day.startVote}
          </Button>
        </div>
      ) : (
        <p className="text-center text-sm text-muted">{game!.deadline ? t.game.day.timerStarts : t.game.day.hostStarts}</p>
      )}
    </div>
  );
}

export function VotePanel({ isHost }: { isHost: boolean }) {
  const store = useStore();
  const state = useRoomState();
  const game = state.game!;
  const view = game.view;
  const day = view.day;
  const name = useNames();
  const [selected, setSelected] = useState<PlayerId[]>([]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const dayStage = day?.stage;
  useEffect(() => {
    setSelected([]);
    setEditing(false);
  }, [dayStage, view.round]);
  if (!day) return null;

  const me = view.you?.id ?? null;
  const revote = day.stage === 'revote';
  const shieldMode = day.mode === 'shield';
  const immuneSet = new Set(day.immune ?? []);
  const allowAbstain = day.allowAbstain !== false;
  const candidates = (day.candidates ?? view.players.filter((p) => p.alive).map((p) => p.id)).filter(
    (id) => (day.isGhostVoter || id !== me) && !immuneSet.has(id),
  );
  const voted = Object.fromEntries(day.voted.map((id) => [id, true]));
  const hasVoted = day.myVote !== undefined;

  // открытое голосование: подписи «← кто голосует» + личные заметки по игрокам
  const marks: Record<PlayerId, ReactNode> = {};
  const voteNotes: Record<PlayerId, string> = {};
  for (const [voter, target] of Object.entries(day.ballots ?? {})) {
    if (!target) continue;
    voteNotes[target] = voteNotes[target] ? `${voteNotes[target]}, ${name(voter)}` : `← ${name(voter)}`;
  }
  for (const p of view.players) {
    const tag = state.tags[p.id];
    const vn = voteNotes[p.id];
    const isImmune = immuneSet.has(p.id);
    if (isImmune) {
      marks[p.id] = <span className="font-semibold text-gold-300">Иммунитет</span>;
    } else if (tag && vn) {
      marks[p.id] = (
        <span className="flex flex-col items-center gap-0.5">
          <TagPill tag={tag} />
          <span>{vn}</span>
        </span>
      );
    } else if (tag) {
      marks[p.id] = <TagPill tag={tag} />;
    } else if (vn) {
      marks[p.id] = vn;
    }
  }
  // при переголосовании — итоги первого круга
  const firstRound = revote ? segment(state.events, 'dayStarted').find((e) => e.type === 'voteResult') : undefined;

  const send = async (target: PlayerId | null) => {
    setBusy(true);
    const reply = await store.vote(target);
    setBusy(false);
    if (reply.ok) setEditing(false);
  };

  return (
    <div className="space-y-4">
      <DayTitle subtitle={shieldMode ? 'Охрана мэрии' : revote ? t.game.day.revote : t.game.day.vote} />
      <DayCityEventBanner compact />
      {day.isGhostVoter ? (
        <div className="rounded-2xl border border-gold-400/40 bg-gold-400/10 px-4 py-2.5 text-center text-sm text-gold-100" data-testid="ghost-vote-banner">
          Голос призраков: выберите кандидата молча (+1 голос на суде).
        </div>
      ) : null}
      {revote ? (
        <div className="rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm" data-testid="revote">
          {t.game.day.revoteHint}
          {firstRound && firstRound.type === 'voteResult' && firstRound.data.tally ? (
            <span className="mt-1 block text-muted">
              {Object.entries(firstRound.data.tally)
                .sort((a, b) => b[1] - a[1])
                .map(([id, n]) => `${name(id)} — ${n}`)
                .join(', ')}
            </span>
          ) : null}
        </div>
      ) : null}

      {day.canVote ? (
        hasVoted && !editing ? (
          <Panel>
            <div className="flex items-center gap-3" data-testid="vote-done">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-phase-soft text-phase-accent">
                <IconCheck size={18} />
              </span>
              <div className="flex-1">
                <p className="font-semibold">{day.myVote ? t.game.day.youVoted(name(day.myVote)) : t.game.day.youAbstained}</p>
                <p className="text-xs text-muted">{t.game.day.canChange}</p>
              </div>
              <Button
                tone="quiet"
                size="sm"
                onClick={() => {
                  setSelected(day.myVote && candidates.includes(day.myVote) ? [day.myVote] : []);
                  setEditing(true);
                }}
              >
                {t.game.night.change}
              </Button>
            </div>
          </Panel>
        ) : (
          <Panel>
            <SectionTitle>{shieldMode ? 'Кому выдать бронежилет?' : t.game.day.votePrompt}</SectionTitle>
            {!allowAbstain ? (
              <p className="mb-2 text-xs font-medium text-gold-200">Сегодня нельзя воздержаться — выберите кандидата.</p>
            ) : null}
            <PlayerPicker
              players={view.players}
              candidates={candidates}
              selected={selected}
              max={1}
              onChange={setSelected}
              marks={marks}
              me={me}
            />
            <div className="mt-4 flex gap-3">
              {allowAbstain ? (
                <Button tone="quiet" block disabled={busy} onClick={() => void send(null)}>
                  {t.game.day.abstain}
                </Button>
              ) : null}
              <Button
                tone={shieldMode ? 'gold' : 'wine'}
                block
                disabled={busy || selected.length !== 1}
                onClick={() => void send(selected[0] ?? null)}
              >
                {shieldMode ? 'Выдать щит' : t.game.day.castVote}
              </Button>
            </div>
          </Panel>
        )
      ) : (
        <p className="text-center text-sm text-muted">
          {day.juryExcluded
            ? 'Сегодня вы не в коллегии присяжных — голосование проходит без вас.'
            : day.bannedVoter === me
              ? 'У вас подписка о невыезде: сегодня вы лишены права голоса, но можете говорить.'
              : t.game.day.cannotVote}
        </p>
      )}

      {game.progress ? (
        <Progress done={game.progress.done} total={game.progress.total} label={t.game.day.progress(game.progress.done, game.progress.total)} />
      ) : null}
      <Table
        players={view.players}
        me={me}
        marks={voted}
        tags={state.tags}
        rules={view.rules}
        onSetTag={view.you ? (id, tag) => store.setTag(id, tag) : undefined}
        doubleVotePlayer={day.doubleVotePlayer}
        bannedVoter={day.bannedVoter}
      />
      {isHost ? (
        <Button tone="ghost" block onClick={() => void store.advance()}>
          {t.game.advance.day}
        </Button>
      ) : null}
    </div>
  );
}
