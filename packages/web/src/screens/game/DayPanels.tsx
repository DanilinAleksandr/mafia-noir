/**
 * День: обсуждение (голоса ещё не принимаются) и голосование.
 */
import type { PlayerId, Team, ViewPlayer } from '@mafia/engine';
import { type ReactNode, useEffect, useState } from 'react';
import { PlayerPicker, PlayerRow } from '../../components/players';
import { IconCheck, IconMute } from '../../components/icons';
import { Button, Panel, Progress, SectionTitle, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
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
}: {
  players: ViewPlayer[];
  me: PlayerId | null;
  marks?: Partial<Record<PlayerId, boolean>>;
  tags?: Record<PlayerId, SuspectTag>;
}) {
  const alive = players.filter((p) => p.alive);
  const dead = players.filter((p) => !p.alive);
  return (
    <Panel>
      <SectionTitle aside={<span className="text-xs text-muted">{alive.length}</span>}>{t.game.alive}</SectionTitle>
      <ul className="divide-y divide-white/6">
        {alive.map((p) => (
          <PlayerRow
            key={p.id}
            player={p}
            me={p.id === me}
            note={tags?.[p.id] ? <TagPill tag={tags[p.id]!} /> : undefined}
            aside={marks?.[p.id] ? <IconCheck size={18} className="text-ok" aria-label={t.game.day.voted} /> : null}
          />
        ))}
      </ul>
      {dead.length > 0 ? (
        <>
          <div className="mt-3">
            <SectionTitle>{t.game.dead}</SectionTitle>
          </div>
          <ul className="divide-y divide-white/6">
            {dead.map((p) => (
              <PlayerRow key={p.id} player={p} me={p.id === me} note={tags?.[p.id] ? <TagPill tag={tags[p.id]!} /> : undefined} />
            ))}
          </ul>
        </>
      ) : null}
    </Panel>
  );
}

export function DiscussionPanel({ isHost }: { isHost: boolean }) {
  const store = useStore();
  const { game, tags } = useRoomState();
  const view = game!.view;
  return (
    <div className={cx('space-y-3', isHost && 'pb-16 lg:pb-0')}>
      <DayTitle subtitle={t.game.day.discussionHint} />
      {view.you?.alive && view.you.silenced ? (
        <div className="flex items-center gap-3 rounded-2xl border border-wine-400/40 bg-wine-700/30 px-4 py-3 text-sm" data-testid="silenced-me">
          <IconMute size={20} className="shrink-0" /> {t.game.day.silencedYou}
        </div>
      ) : null}
      <Table players={view.players} me={view.you?.id ?? null} tags={tags} />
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
  const candidates = (day.candidates ?? view.players.filter((p) => p.alive).map((p) => p.id)).filter((id) => id !== me);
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
    if (tag && vn) {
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
      <DayTitle subtitle={revote ? t.game.day.revote : t.game.day.vote} />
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
            <SectionTitle>{t.game.day.votePrompt}</SectionTitle>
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
              <Button tone="quiet" block disabled={busy} onClick={() => void send(null)}>
                {t.game.day.abstain}
              </Button>
              <Button tone="wine" block disabled={busy || selected.length !== 1} onClick={() => void send(selected[0] ?? null)}>
                {t.game.day.castVote}
              </Button>
            </div>
          </Panel>
        )
      ) : (
        <p className="text-center text-sm text-muted">{t.game.day.cannotVote}</p>
      )}

      {game.progress ? (
        <Progress done={game.progress.done} total={game.progress.total} label={t.game.day.progress(game.progress.done, game.progress.total)} />
      ) : null}
      <Table players={view.players} me={me} marks={voted} tags={state.tags} />
      {isHost ? (
        <Button tone="ghost" block onClick={() => void store.advance()}>
          {t.game.advance.day}
        </Button>
      ) : null}
    </div>
  );
}
