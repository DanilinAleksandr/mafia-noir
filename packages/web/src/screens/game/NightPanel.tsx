/**
 * Ночь. На экране явно показаны ваша роль, смысл выбора и все действия этой ночи:
 *  - для мафии (2+ живых чёрных): согласование жертвы на сетке — жёлтый (предложение),
 *    зелёный (все выбрали одного) → кнопка «Принять»;
 *  - для чёрных со способностью (Адвокат, Шантажист, Консильери, Отравитель): отдельная карточка
 *    способности сразу под голосованием мафии, где подсвечены только допустимые цели;
 *  - для активных красных и нейтральных: выбор способности и понятное описание, что она делает;
 *  - для мирных без способности: явная подпись, что выбор ни на что не влияет, и кнопка «Завершить ночь».
 * Автоматически «Блокнот» больше не открывается — он доступен по кнопке сверху.
 */
import { CITY_EVENTS, type AbilityId, type AbilityOption, type PlayerId } from '@mafia/engine';
import { motion } from 'framer-motion';
import { useState } from 'react';
import { RoleCard } from '../../components/RoleCard';
import { IconCheck, IconMoon } from '../../components/icons';
import { PlayerPicker } from '../../components/players';
import { Button, Panel, Progress, SectionTitle, Segmented, cx } from '../../components/ui';
import { roleName, t } from '../../i18n';
import { useRoomState, useStore } from '../../store/context';
import { TEAM_PALETTE } from '../../theme/tokens';
import { useNames } from './useNames';

export function NightPanel() {
  const { game } = useRoomState();
  const view = game!.view;
  const you = view.you;
  const options = view.night?.options ?? null;
  const progress = game!.progress;

  const nightEvents = view.night?.cityEvents ?? [];
  const isVolunteer = Boolean(view.night?.isVolunteer);

  if (!you || !you.alive || !options) return <Sleeping />;
  return (
    <div className="space-y-4">
      <NightTitle />
      <RoleHeader />
      {you.tempArmor ? (
        <div
          className="rounded-2xl border border-gold-300/45 bg-gold-400/12 px-3.5 py-2 text-center text-xs leading-snug text-gold-100"
          data-testid="temp-armor-banner"
        >
          <span className="font-semibold text-gold-200">Бронежилет до утра</span> — защитит от одного ночного нападения.
        </div>
      ) : null}
      {isVolunteer ? (
        <div className="rounded-2xl border border-gold-300/50 bg-gold-400/12 px-3.5 py-2.5 text-center text-xs leading-snug text-gold-100" data-testid="volunteer-banner">
          <p className="font-bold tracking-wider uppercase text-gold-300">Доброволец полиции</p>
          <p className="mt-0.5">Только этой ночью вы тайно получили разовую проверку Комиссара.</p>
        </div>
      ) : null}
      {nightEvents.length > 0 ? (
        <div className="space-y-1.5" data-testid="night-city-events">
          {nightEvents.map((id) => (
            <div key={id} className="rounded-xl border border-gold-400/30 bg-black/55 px-3 py-2 text-center text-xs backdrop-blur-sm">
              <span className="font-semibold text-gold-200">{CITY_EVENTS[id].name}:</span>{' '}
              <span className="text-paper/80">{CITY_EVENTS[id].description}</span>
            </div>
          ))}
        </div>
      ) : null}
      {options.mafiaVote ? (
        <>
          <MafiaVoteCard candidates={options.mafiaVote.candidates} />
          {options.abilities.map((option) => (
            <AbilityCard key={option.id} option={option} side />
          ))}
        </>
      ) : options.abilities.length > 0 ? (
        <SingleAbilityCard options={options.abilities} />
      ) : (
        <PassiveCard />
      )}
      {progress ? <Progress done={progress.done} total={progress.total} label={t.game.night.progress(progress.done, progress.total)} /> : null}
    </div>
  );
}

function NightTitle() {
  const { game } = useRoomState();
  return (
    <div className="pt-2 pb-1 text-center">
      <motion.div
        className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-phase-soft text-phase-accent"
        animate={{ boxShadow: ['0 0 0 0 rgba(169,189,224,0.0)', '0 0 36px 6px rgba(169,189,224,0.22)', '0 0 0 0 rgba(169,189,224,0.0)'] }}
        transition={{ duration: 4, repeat: Infinity }}
      >
        <IconMoon size={24} />
      </motion.div>
      <h2 className="font-display text-3xl">{t.game.night.title(game!.view.round)}</h2>
      <p className="font-display text-muted italic">{t.game.night.subtitle}</p>
    </div>
  );
}

function RoleHeader() {
  const { game } = useRoomState();
  const you = game!.view.you!;
  const palette = TEAM_PALETTE[you.team];
  return (
    <div
      className="flex items-center gap-3 rounded-2xl border bg-black/55 px-3 py-2.5 backdrop-blur-sm"
      style={{ borderColor: `${palette.trim}55` }}
      data-testid="night-role-header"
    >
      <div className="shrink-0">
        <RoleCard role={you.role} team={you.team} faceUp width={34} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-bold tracking-[0.22em] uppercase" style={{ color: palette.trim }}>
          {t.teams[you.team].name} · {t.teams[you.team].plural}
        </p>
        <p className="truncate font-display text-lg font-bold leading-tight text-paper">{roleName(you.role)}</p>
      </div>
    </div>
  );
}

function Sleeping() {
  const { game } = useRoomState();
  const progress = game!.progress;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
      <NightTitle />
      <p className="text-muted">{t.game.night.sleeping}…</p>
      {progress ? (
        <div className="w-full">
          <Progress done={progress.done} total={progress.total} label={t.game.night.progress(progress.done, progress.total)} />
        </div>
      ) : null}
    </div>
  );
}

/** Голосование мафии за ночную жертву. При 2+ живых чёрных работает строгое согласие. */
function MafiaVoteCard({ candidates }: { candidates: PlayerId[] }) {
  const store = useStore();
  const { game } = useRoomState();
  const view = game!.view;
  const you = view.you!;
  const night = view.night!;
  const name = useNames();
  const aliveBlack = view.players.filter((p) => p.alive && p.team === 'black');
  const isTeam = aliveBlack.length >= 2;
  const [selected, setSelected] = useState<PlayerId[]>([]);
  const [editingSolo, setEditingSolo] = useState(false);
  const [busy, setBusy] = useState(false);

  const teamVotes = night.teamVotes ?? {};
  const teamConfirmed = new Set(night.teamConfirmed ?? []);
  const submitted = night.submitted;
  const soloDone = submitted.mafiaVote !== undefined && !submitted.mafiaDraft;

  const sendSolo = async (skip: boolean) => {
    setBusy(true);
    const reply = await store.night({
      kind: 'mafiaVote',
      target: skip ? null : (selected[0] ?? null),
      confirm: true,
    });
    setBusy(false);
    if (reply.ok) {
      setEditingSolo(false);
      setSelected([]);
    }
  };

  if (!isTeam) {
    if (soloDone && !editingSolo) {
      const label = submitted.mafiaVote ? `Убить: ${name(submitted.mafiaVote)}` : 'Не убивать этой ночью';
      return (
        <Panel>
          <SectionTitle>Убийство мафии</SectionTitle>
          <div className="flex items-center gap-3" data-testid="move-done">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-phase-soft text-phase-accent">
              <IconCheck size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{label}</p>
              <p className="truncate text-sm text-muted">{t.game.night.waiting}</p>
            </div>
            <Button
              tone="quiet"
              size="sm"
              onClick={() => {
                setSelected(submitted.mafiaVote && candidates.includes(submitted.mafiaVote) ? [submitted.mafiaVote] : []);
                setEditingSolo(true);
              }}
            >
              {t.game.night.change}
            </Button>
          </div>
        </Panel>
      );
    }

    return (
      <Panel>
        <div data-testid="night-mafia-vote">
          <SectionTitle>Убийство мафии</SectionTitle>
          <p className="mb-3 text-[14px] leading-snug text-paper/90">
            Вы остались одни в мафии. Выберите, кого убить этой ночью.
          </p>
          <PlayerPicker
            players={view.players}
            candidates={candidates}
            selected={selected}
            max={1}
            onChange={setSelected}
            me={you.id}
          />
          <div className="mt-4 flex flex-col gap-2.5">
            <Button block disabled={busy || selected.length !== 1} onClick={() => void sendSolo(false)}>
              Убить выбранного
            </Button>
            <Button tone="quiet" block disabled={busy} onClick={() => void sendSolo(true)}>
              Не убивать этой ночью
            </Button>
          </div>
        </div>
      </Panel>
    );
  }

  // Режим команды (2+ живых чёрных): жёлтый (предложение) → зелёный (единогласно) → «Принять»
  const votesByTarget = new Map<PlayerId | null, PlayerId[]>();
  let votedCount = 0;
  for (const mate of aliveBlack) {
    const target = teamVotes[mate.id];
    if (target === undefined) continue;
    votedCount++;
    votesByTarget.set(target, [...(votesByTarget.get(target) ?? []), mate.id]);
  }
  const allVoted = votedCount === aliveBlack.length;
  const unanimous = allVoted && votesByTarget.size === 1;
  const unanimousTarget: PlayerId | null | undefined = unanimous ? [...votesByTarget.keys()][0] : undefined;
  const myConfirmed = unanimousTarget !== undefined && teamConfirmed.has(you.id) && submitted.mafiaVote === unanimousTarget && !submitted.mafiaDraft;

  const tones: Partial<Record<PlayerId, 'yellow' | 'green'>> = {};
  const marks: Partial<Record<PlayerId, string>> = {};
  for (const mate of aliveBlack) {
    if (mate.id !== you.id) marks[mate.id] = 'Свой';
  }
  for (const [target, voters] of votesByTarget.entries()) {
    if (target === null) continue;
    tones[target] = unanimous && unanimousTarget === target ? 'green' : 'yellow';
    marks[target] = voters
      .map((voterId) => `${teamConfirmed.has(voterId) ? '✓ ' : ''}${name(voterId)}`)
      .join(', ');
  }

  const skipVoters = votesByTarget.get(null) ?? [];
  const skipUnanimous = unanimous && unanimousTarget === null;

  const propose = async (target: PlayerId | null) => {
    setBusy(true);
    await store.night({ kind: 'mafiaVote', target, confirm: false });
    setBusy(false);
  };

  const accept = async () => {
    if (unanimousTarget === undefined) return;
    setBusy(true);
    await store.night({ kind: 'mafiaVote', target: unanimousTarget, confirm: true });
    setBusy(false);
  };

  return (
    <Panel>
      <div data-testid="night-mafia-vote">
        <SectionTitle>Убийство мафии · команда ({aliveBlack.length})</SectionTitle>
        <p className="mb-3 text-[13.5px] leading-snug text-paper/90">
          Вас {aliveBlack.length} в команде — договоритесь об одной жертве. Нажмите на игрока (
          <span className="font-semibold text-amber-300">жёлтый</span>), а когда все выберут одного (
          <span className="font-semibold text-emerald-300">зелёный</span>), нажмите «Принять».
        </p>
        <PlayerPicker
          players={view.players}
          candidates={candidates}
          selected={[]}
          max={1}
          onChange={(next) => {
            const target = next[0];
            if (target !== undefined) void propose(target);
          }}
          disabled={busy}
          marks={marks}
          tones={tones}
          me={you.id}
        />

        <div
          className={cx(
            'mt-3 rounded-xl border px-3 py-2 text-center text-xs font-medium',
            unanimous
              ? 'border-emerald-400/50 bg-emerald-400/12 text-emerald-200'
              : votedCount > 0
                ? 'border-amber-400/45 bg-amber-400/10 text-amber-200'
                : 'border-white/10 bg-black/30 text-muted',
          )}
          data-testid="mafia-consensus-status"
        >
          {unanimous && unanimousTarget !== undefined
            ? unanimousTarget === null
              ? 'Все согласны: не убивать этой ночью! Нажмите «Принять».'
              : `Все согласны: ${name(unanimousTarget)}! Нажмите «Принять».`
            : votedCount > 0
              ? `Ждём согласия команды… Выбрано ${votedCount} из ${aliveBlack.length}.`
              : 'Нажмите на игрока, чтобы предложить жертву команде.'}
        </div>

        <div className="mt-3 flex flex-col gap-2">
          {myConfirmed ? (
            <div
              className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-emerald-400/50 bg-emerald-400/15 px-4 text-sm font-semibold text-emerald-200"
              data-testid="mafia-accepted"
            >
              <IconCheck size={16} /> Вы приняли (ждём остальных)
            </div>
          ) : (
            <Button
              block
              disabled={busy || unanimousTarget === undefined}
              onClick={() => void accept()}
              data-testid="mafia-accept"
            >
              Принять
            </Button>
          )}
          <Button
            tone="quiet"
            block
            disabled={busy}
            onClick={() => void propose(null)}
            className={cx(
              skipUnanimous
                ? 'border border-emerald-400/50 bg-emerald-400/15 text-emerald-200'
                : skipVoters.length > 0
                  ? 'border border-amber-400/45 bg-amber-400/10 text-amber-200'
                  : undefined,
            )}
          >
            {skipVoters.length > 0
              ? `Не убивать (${skipVoters.map(name).join(', ')})`
              : 'Предложить: не убивать'}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

/** Одиночная (или переключаемая, как у Ведьмы/Поджигателя) карточка способности для не-чёрных ролей. */
function SingleAbilityCard({ options }: { options: AbilityOption[] }) {
  const store = useStore();
  const { game, nightChoice, events } = useRoomState();
  const view = game!.view;
  const you = view.you!;
  const alive = view.players.filter((p) => p.alive).map((p) => p.id);
  const option = options.find((o) => o.id === nightChoice) ?? options[0]!;
  const [igniteBusy, setIgniteBusy] = useState(false);

  // Поджигатель: живые облитые игроки из личных событий
  let aliveDoused: PlayerId[] = [];
  if (you.role === 'arsonist') {
    const dousedSet = new Set<PlayerId>();
    for (const ev of events) {
      if (ev.type === 'doused') for (const id of ev.targets) dousedSet.add(id);
      if (ev.type === 'ignited') dousedSet.clear();
    }
    aliveDoused = [...dousedSet].filter((id) => alive.includes(id));
  }
  const hasIgnite = options.some((a) => a.id === 'ignite');

  return (
    <AbilityCard
      key={option.id}
      option={option}
      switcher={
        options.length > 1 ? (
          <div className="mb-3">
            <Segmented<AbilityId>
              label={t.game.night.yourMove}
              value={option.id}
              onChange={(id) => store.setNightChoice(id)}
              options={options.map((o) => ({ value: o.id, label: t.abilities[o.id].label }))}
            />
          </div>
        ) : null
      }
      extra={
        you.role === 'arsonist' ? (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/35 px-3 py-2 text-xs text-muted">
            <span>{t.game.notebook.dousedList(aliveDoused.map((id) => view.players.find((p) => p.id === id)?.name ?? id).join(', '))}</span>
            {hasIgnite ? (
              <Button
                size="sm"
                tone="wine"
                disabled={igniteBusy}
                onClick={() => {
                  setIgniteBusy(true);
                  void store.night({ kind: 'ability', ability: 'ignite', targets: [you.id] }).finally(() => setIgniteBusy(false));
                }}
              >
                {t.game.notebook.igniteNow}
              </Button>
            ) : null}
          </div>
        ) : null
      }
    />
  );
}

/** Карточка применения способности (используется и для обычных ролей, и для спецспособности чёрных). */
function AbilityCard({
  option,
  side = false,
  switcher,
  extra,
}: {
  option: AbilityOption;
  side?: boolean;
  switcher?: React.ReactNode;
  extra?: React.ReactNode;
}) {
  const store = useStore();
  const { game } = useRoomState();
  const view = game!.view;
  const you = view.you!;
  const night = view.night!;
  const name = useNames();
  const [selected, setSelected] = useState<PlayerId[]>([]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitted = night.submitted;
  const done = submitted.ability !== undefined;
  const abilityText = t.abilities[option.id];

  const send = async (skip: boolean) => {
    setBusy(true);
    const reply = skip
      ? await store.night({ kind: 'pass' })
      : await store.night({ kind: 'ability', ability: option.id, targets: selected });
    setBusy(false);
    if (reply.ok) {
      setEditing(false);
      setSelected([]);
    }
  };

  if (done && !editing) {
    const label = submitted.ability
      ? `${t.abilities[submitted.ability.id].label}: ${submitted.ability.targets.map(name).join(', ')}`
      : 'Пропущено';
    return (
      <Panel>
        <SectionTitle>{side ? `Способность: ${abilityText.label}` : abilityText.label}</SectionTitle>
        <div className="flex items-center gap-3" data-testid={side ? 'side-ability-done' : 'move-done'}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-phase-soft text-phase-accent">
            <IconCheck size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{label}</p>
            <p className="truncate text-sm text-muted">{t.game.night.waiting}</p>
          </div>
          <Button
            tone="quiet"
            size="sm"
            onClick={() => {
              const prev = submitted.ability;
              const prefill =
                prev && prev.id === option.id && prev.targets.every((id) => option.candidates.includes(id))
                  ? [...prev.targets]
                  : [];
              setSelected(prefill);
              setEditing(true);
            }}
          >
            {t.game.night.change}
          </Button>
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      <div data-testid={side ? 'side-ability' : 'night-move'}>
        <SectionTitle>{side ? `Способность: ${abilityText.label}` : abilityText.label}</SectionTitle>
        {switcher}
        <p className="mb-3 text-[13.5px] leading-snug text-paper/90">
          {abilityText.prompt}
          {option.usesLeft !== null ? <span className="ml-1.5 text-xs text-gold-300">{t.game.night.usesLeft(option.usesLeft)}</span> : null}
        </p>
        {extra}
        <PlayerPicker
          players={view.players}
          candidates={option.candidates}
          selected={selected}
          max={option.targets}
          onChange={setSelected}
          me={you.id}
        />
        <div className="mt-4 flex flex-col gap-2.5">
          <Button block disabled={busy || selected.length !== option.targets} onClick={() => void send(false)}>
            {abilityText.label}
          </Button>
          <Button tone="quiet" block disabled={busy} onClick={() => void send(true)}>
            {t.game.night.skip}
          </Button>
        </div>
      </div>
    </Panel>
  );
}

/** Пассивная роль (Мирный житель, Мэр, Судья, Охотник, Герой, Шут, Выживший, Подрывник). */
function PassiveCard() {
  const store = useStore();
  const { game } = useRoomState();
  const night = game!.view.night!;
  const done = night.submitted.ability !== undefined;
  const [busy, setBusy] = useState(false);

  const finishNight = async () => {
    setBusy(true);
    await store.night({ kind: 'pass' });
    setBusy(false);
  };

  if (done) {
    return (
      <Panel>
        <SectionTitle>Спокойная ночь</SectionTitle>
        <div className="flex items-center gap-3" data-testid="move-done">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-phase-soft text-phase-accent">
            <IconCheck size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Вы готовы к утру</p>
            <p className="truncate text-sm text-muted">{t.game.night.waiting}</p>
          </div>
        </div>
      </Panel>
    );
  }

  return (
    <Panel>
      <div data-testid="night-passive" className="space-y-3 text-center">
        <SectionTitle>Ночного действия нет</SectionTitle>
        <p className="text-[14px] leading-snug text-paper/85">
          Ваш выбор этой ночью ни на что не повлияет. Нажмите кнопку ниже, чтобы перейти к утру — пока ждёте остальных, можно открыть «Блокнот» сверху и ставить метки по игрокам.
        </p>
        <Button block disabled={busy} onClick={() => void finishNight()}>
          Завершить ночь
        </Button>
      </div>
    </Panel>
  );
}
