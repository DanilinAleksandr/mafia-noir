/**
 * Интерактивный гайд «Как играть»:
 *  - Как играть: пошаговый тур из 5 этапов с наглядными мини-карточками;
 *  - Попробуй сам: 7 интерактивных сценариев (Классика: 3, Городская: 2, Интриги: 2);
 *  - По ролям: тактические карточки для всех 29 ролей с фильтром по режимам.
 */
import { ROLE_LIST, type RoleId, type Rules, teamOf } from '@mafia/engine';
import { DEFAULT_ROOM_RULES } from '@mafia/protocol';
import { AnimatePresence, motion } from 'framer-motion';
import { useRef, useState } from 'react';
import {
  GUIDE_MODE_LABELS,
  type GuideMode,
  ROLE_GUIDES,
  SCENARIOS,
  TOUR_STEPS,
  type TourStep,
} from '../data/guideData';
import { roleName, t } from '../i18n';
import { TEAM_CLASS, TEAM_PALETTE } from '../theme/tokens';
import { RoleCard } from './RoleCard';
import { IconCheck, IconLock } from './icons';
import { Button, Segmented, cx } from './ui';

type GuideTab = 'tour' | 'scenarios' | 'roles';
type RoleFilter = GuideMode | 'all';

const MODES: GuideMode[] = ['classic', 'urban', 'intrigue'];

const QUALITY_STYLE = {
  best: {
    border: 'border-emerald-400/55 bg-emerald-400/12',
    badge: 'bg-emerald-400/25 text-emerald-200 border-emerald-400/40',
    label: 'Лучший ход',
  },
  ok: {
    border: 'border-gold-400/50 bg-gold-400/10',
    badge: 'bg-gold-400/20 text-gold-200 border-gold-400/40',
    label: 'Рабочий вариант',
  },
  risky: {
    border: 'border-[#f08a8f]/55 bg-wine-950/50',
    badge: 'bg-[#f08a8f]/20 text-[#f7a8ac] border-[#f08a8f]/40',
    label: 'Рискованно',
  },
} as const;

export function GameGuide({
  initialTab = 'tour',
  rules,
}: {
  initialTab?: GuideTab;
  rules?: Rules;
}) {
  const [tab, setTab] = useState<GuideTab>(initialTab);
  return (
    <div className="space-y-4" data-testid="game-guide">
      <Segmented<GuideTab>
        label="Разделы гайда"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'tour', label: 'Как играть' },
          { value: 'scenarios', label: 'Попробуй сам' },
          { value: 'roles', label: 'По ролям' },
        ]}
      />
      <AnimatePresence mode="wait">
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
        >
          {tab === 'tour' ? <TourTab onOpenScenarios={() => setTab('scenarios')} /> : null}
          {tab === 'scenarios' ? <ScenariosTab /> : null}
          {tab === 'roles' ? <RolesGuideTab rules={rules} /> : null}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

// ───────────────────────────── вкладка 1: тур ─────────────────────────────

function TourVisual({ id }: { id: TourStep['id'] }) {
  switch (id) {
    case 'deal':
      return (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-white/10 bg-black/45 p-4">
          <div className="flex flex-col items-center gap-1">
            <RoleCard role="commissioner" team="red" faceUp width={56} />
            <span className="text-[10px] font-bold tracking-wider text-team-red uppercase">Город</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <RoleCard role="don" team="black" faceUp width={64} />
            <span className="text-[10px] font-bold tracking-wider text-gold-300 uppercase">Мафия</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <RoleCard role="jester" team="neutral" faceUp width={56} />
            <span className="text-[10px] font-bold tracking-wider text-team-neutral uppercase">Сам за себя</span>
          </div>
        </div>
      );
    case 'night':
      return (
        <div className="space-y-2 rounded-2xl border border-white/10 bg-black/45 p-3.5 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-amber-400/70 bg-amber-400/15 px-3 py-2 text-center">
              <p className="font-semibold text-amber-200">Макс</p>
              <p className="text-[10px] text-amber-200/80">Анна предложила</p>
            </div>
            <div className="rounded-xl border border-emerald-400/70 bg-emerald-400/18 px-3 py-2 text-center">
              <p className="font-semibold text-emerald-200">Макс ✓</p>
              <p className="text-[10px] text-emerald-200/85">Все согласны → «Принять»</p>
            </div>
          </div>
          <p className="text-center text-[11px] text-muted">Жёлтый (предложение) → Зелёный (совпали) → «Принять»</p>
        </div>
      );
    case 'morning':
      return (
        <div className="space-y-2 rounded-2xl border border-gold-400/40 bg-gradient-to-b from-gold-400/12 to-black/50 p-3.5">
          <div className="flex items-center gap-2 text-[11px] font-bold tracking-[0.16em] text-gold-300 uppercase">
            <IconLock size={14} /> Это видите только вы
          </div>
          <p className="text-sm text-paper/90">Проверка: Катя — <span className="font-semibold text-[#f7a8ac]">мафия</span>.</p>
          <p className="text-xs text-muted">Прикрой экран от соседей, когда открываешь личный итог утра.</p>
        </div>
      );
    case 'day':
      return (
        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-white/10 bg-black/45 p-3.5 text-center text-xs">
          <div className="rounded-xl border border-white/10 bg-white/5 p-2">
            <p className="font-semibold text-paper">Обсуждение</p>
            <p className="mt-0.5 text-[10px] text-muted">Ищите логику</p>
          </div>
          <div className="rounded-xl border border-gold-400/40 bg-gold-400/10 p-2">
            <p className="font-semibold text-gold-200">Голос</p>
            <p className="mt-0.5 text-[10px] text-muted">Или «Воздержаться»</p>
          </div>
          <div className="rounded-xl border border-wine-300/45 bg-wine-950/45 p-2">
            <p className="font-semibold text-[#f7a8ac]">Итог</p>
            <p className="mt-0.5 text-[10px] text-muted">Казнь / переголосование</p>
          </div>
        </div>
      );
    case 'win':
      return (
        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-white/10 bg-black/45 p-3 text-center text-[11px]">
          <div className="rounded-xl border border-team-red/40 bg-team-red/10 p-2">
            <p className="font-bold text-[#f7a8ac]">Город</p>
            <p className="mt-0.5 text-paper/80">Нет мафии и убийц</p>
          </div>
          <div className="rounded-xl border border-gold-400/45 bg-gold-400/10 p-2">
            <p className="font-bold text-gold-200">Мафия</p>
            <p className="mt-0.5 text-paper/80">Не меньше остальных</p>
          </div>
          <div className="rounded-xl border border-team-neutral-emerald/45 bg-team-neutral-deep/50 p-2">
            <p className="font-bold text-emerald-200">Нейтрал</p>
            <p className="mt-0.5 text-paper/80">Своя личная цель</p>
          </div>
        </div>
      );
  }
}

function TourTab({ onOpenScenarios }: { onOpenScenarios: () => void }) {
  const [index, setIndex] = useState(0);
  const step = TOUR_STEPS[index]!;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-center gap-2" role="tablist" aria-label="Шаги гайда">
        {TOUR_STEPS.map((s, i) => {
          const active = i === index;
          const passed = i < index;
          return (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setIndex(i)}
              className={cx(
                'flex h-9 w-9 items-center justify-center rounded-full border text-sm font-bold transition',
                active
                  ? 'border-gold-300 bg-gold-400 text-ink shadow-[0_0_16px_-4px_rgba(212,173,79,0.8)]'
                  : passed
                    ? 'border-gold-400/45 bg-gold-400/15 text-gold-200'
                    : 'border-white/15 bg-black/30 text-muted hover:text-paper',
              )}
            >
              {passed ? <IconCheck size={14} strokeWidth={2.5} /> : i + 1}
            </button>
          );
        })}
      </div>

      <section className="panel space-y-4 p-4 lg:p-6" data-testid="tour-step">
        <div className="text-center">
          <p className="text-[11px] font-bold tracking-[0.22em] text-gold-300/90 uppercase">
            Шаг {index + 1} из {TOUR_STEPS.length}
          </p>
          <h3 className="mt-1 font-display text-2xl font-bold text-paper">{step.title}</h3>
          <p className="mt-1 text-sm text-muted">{step.subtitle}</p>
        </div>

        <TourVisual id={step.id} />

        <ul className="space-y-2 text-[14px] leading-snug text-paper/90">
          {step.points.map((point) => (
            <li key={point} className="flex gap-2.5">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gold-400" />
              <span>{point}</span>
            </li>
          ))}
        </ul>

        <div className="rounded-xl border border-gold-400/25 bg-gold-400/8 px-3.5 py-2.5 text-xs leading-snug text-gold-100">
          {step.highlight}
        </div>
      </section>

      <div className="flex gap-3">
        <Button tone="quiet" block disabled={index === 0} onClick={() => setIndex((i) => Math.max(0, i - 1))}>
          Назад
        </Button>
        {index < TOUR_STEPS.length - 1 ? (
          <Button block onClick={() => setIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}>
            Далее
          </Button>
        ) : (
          <Button block onClick={onOpenScenarios}>
            Попробовать сценарии
          </Button>
        )}
      </div>
    </div>
  );
}

// ───────────────────────────── вкладка 2: сценарии ─────────────────────────────

function ScenariosTab() {
  const [mode, setMode] = useState<GuideMode>('classic');
  const modeScenarios = SCENARIOS.filter((s) => s.mode === mode);
  const [scenarioId, setScenarioId] = useState<string>(SCENARIOS[0]!.id);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [completed, setCompleted] = useState<Record<string, boolean>>({});

  const active = modeScenarios.find((s) => s.id === scenarioId) ?? modeScenarios[0]!;
  const chosen = active.choices.find((c) => c.id === chosenId) ?? null;

  const switchMode = (next: GuideMode) => {
    setMode(next);
    const first = SCENARIOS.find((s) => s.mode === next);
    if (first) setScenarioId(first.id);
    setChosenId(null);
  };

  const selectScenario = (id: string) => {
    setScenarioId(id);
    setChosenId(null);
  };

  const pickChoice = (id: string) => {
    setChosenId(id);
    setCompleted((prev) => ({ ...prev, [active.id]: true }));
  };

  const nextScenario = () => {
    const idx = SCENARIOS.findIndex((s) => s.id === active.id);
    const next = SCENARIOS[(idx + 1) % SCENARIOS.length]!;
    setMode(next.mode);
    setScenarioId(next.id);
    setChosenId(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {MODES.map((m) => {
          const count = SCENARIOS.filter((s) => s.mode === m).length;
          return (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => switchMode(m)}
              className={cx(
                'rounded-full border px-3.5 py-1.5 text-xs font-semibold transition',
                mode === m
                  ? 'border-gold-400 bg-gold-400/20 text-gold-200'
                  : 'border-white/12 bg-black/30 text-muted hover:text-paper',
              )}
            >
              {GUIDE_MODE_LABELS[m]} ({count})
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
        {/* список сценариев режима */}
        <div className="flex flex-wrap gap-2 lg:col-span-4 lg:flex-col">
          {modeScenarios.map((s) => {
            const on = s.id === active.id;
            const done = Boolean(completed[s.id]);
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                onClick={() => selectScenario(s.id)}
                data-testid={`scenario-btn-${s.id}`}
                className={cx(
                  'flex items-center gap-2.5 rounded-2xl border px-3 py-2 text-left text-sm transition lg:w-full',
                  on
                    ? 'border-gold-300/80 bg-gold-400/14 text-paper shadow-[0_0_22px_-6px_rgba(212,173,79,0.6)]'
                    : 'border-white/10 bg-black/25 text-muted hover:text-paper',
                )}
              >
                <RoleCard role={s.role} team={s.team} faceUp width={26} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold leading-tight">{s.title}</span>
                  <span className="block text-[11px] text-muted">
                    {roleName(s.role)} · {s.roundLabel}
                  </span>
                </span>
                {done ? <IconCheck size={15} className="shrink-0 text-ok" /> : null}
              </button>
            );
          })}
        </div>

        {/* активная карточка сценария */}
        <section className="panel space-y-4 p-4 lg:col-span-8 lg:p-5" data-testid="active-scenario">
          <div className="flex items-center gap-3">
            <RoleCard role={active.role} team={active.team} faceUp width={48} />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold tracking-[0.2em] uppercase" style={{ color: TEAM_PALETTE[active.team].trim }}>
                {GUIDE_MODE_LABELS[active.mode]} · {active.roundLabel}
              </p>
              <h3 className="font-display text-xl font-bold text-paper">{active.title}</h3>
              <p className="text-xs text-muted">Роль: {roleName(active.role)}</p>
            </div>
          </div>

          <p className="text-[14px] leading-snug text-paper/90">{active.situation}</p>

          <div className="flex flex-wrap gap-1.5">
            {active.tablePlayers.map((p) => (
              <span
                key={p.id}
                className={cx(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
                  p.tone === 'green'
                    ? 'border-emerald-400/70 bg-emerald-400/18 text-emerald-100'
                    : p.tone === 'yellow'
                      ? 'border-amber-400/70 bg-amber-400/15 text-amber-100'
                      : p.tone === 'muted' || p.dead
                        ? 'border-white/8 bg-white/4 text-muted line-through'
                        : 'border-white/12 bg-black/35 text-paper/85',
                )}
              >
                <span className="font-semibold">{p.name}</span>
                {p.tag ? <span className="opacity-80">· {p.tag}</span> : null}
              </span>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold tracking-[0.16em] text-gold-300 uppercase">{active.prompt}</p>
            {active.choices.map((choice) => {
              const selected = chosenId === choice.id;
              const style = QUALITY_STYLE[choice.quality];
              return (
                <button
                  key={choice.id}
                  type="button"
                  onClick={() => pickChoice(choice.id)}
                  className={cx(
                    'w-full rounded-2xl border p-3 text-left transition active:scale-[0.99]',
                    selected ? style.border : 'border-white/10 bg-black/30 hover:border-gold-400/45',
                  )}
                >
                  <span className="block text-sm font-semibold text-paper">{choice.label}</span>
                  {choice.detail ? <span className="mt-0.5 block text-xs text-muted">{choice.detail}</span> : null}
                </button>
              );
            })}
          </div>

          <AnimatePresence>
            {chosen ? (
              <motion.div
                key={chosen.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className={cx('space-y-2 rounded-2xl border p-3.5', QUALITY_STYLE[chosen.quality].border)}
                data-testid="scenario-result"
              >
                <span
                  className={cx(
                    'inline-block rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wider uppercase',
                    QUALITY_STYLE[chosen.quality].badge,
                  )}
                >
                  {QUALITY_STYLE[chosen.quality].label}
                </span>
                <p className="text-sm font-semibold text-paper">{chosen.outcome}</p>
                <p className="text-xs leading-snug text-paper/85">{chosen.explanation}</p>
                <div className="flex gap-2 pt-1">
                  <Button tone="quiet" size="sm" block onClick={() => setChosenId(null)}>
                    Другой вариант
                  </Button>
                  <Button size="sm" block onClick={nextScenario}>
                    Следующий сценарий
                  </Button>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </section>
      </div>
    </div>
  );
}

// ───────────────────────────── вкладка 3: по ролям ─────────────────────────────

function RolesGuideTab({ rules }: { rules?: Rules }) {
  const effective: Rules = rules ?? DEFAULT_ROOM_RULES;
  const [filter, setFilter] = useState<RoleFilter>('classic');
  const [selectedRole, setSelectedRole] = useState<RoleId>('don');
  const detailRef = useRef<HTMLElement | null>(null);

  const visibleRoles = ROLE_LIST.filter((r) => filter === 'all' || ROLE_GUIDES[r.id].modes.includes(filter));
  const activeRole = visibleRoles.find((r) => r.id === selectedRole) ?? visibleRoles[0]!;
  const guide = ROLE_GUIDES[activeRole.id];
  const activeTeam = teamOf(activeRole.id, effective);

  const pickFilter = (next: RoleFilter) => {
    setFilter(next);
    const list = ROLE_LIST.filter((r) => next === 'all' || ROLE_GUIDES[r.id].modes.includes(next));
    if (list.length > 0 && !list.some((r) => r.id === selectedRole)) setSelectedRole(list[0]!.id);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(['classic', 'urban', 'intrigue', 'all'] as RoleFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => pickFilter(f)}
            className={cx(
              'rounded-full border px-3 py-1.5 text-xs font-semibold transition',
              filter === f
                ? 'border-gold-400 bg-gold-400/20 text-gold-200'
                : 'border-white/12 bg-black/30 text-muted hover:text-paper',
            )}
          >
            {f === 'all' ? `Все ${ROLE_LIST.length}` : GUIDE_MODE_LABELS[f]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:col-span-5 lg:grid-cols-2">
          {visibleRoles.map((r) => {
            const on = r.id === activeRole.id;
            const team = teamOf(r.id, effective);
            return (
              <button
                key={r.id}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setSelectedRole(r.id);
                  if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                    detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  }
                }}
                data-testid={`guide-role-${r.id}`}
                className={cx(
                  'flex items-center gap-2 rounded-2xl border p-2 text-left transition',
                  on ? 'border-gold-400/70 bg-gold-400/12' : 'border-white/8 bg-black/25 hover:border-white/20',
                )}
              >
                <div className="shrink-0">
                  <RoleCard role={r.id} team={team} faceUp width={32} />
                </div>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-paper">{roleName(r.id)}</span>
                  <span className={cx('mt-0.5 inline-block rounded-full border px-1.5 py-0 text-[9px] font-semibold', TEAM_CLASS[team])}>
                    {t.teams[team].name}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <section ref={detailRef} className="panel space-y-4 p-4 lg:sticky lg:top-16 lg:col-span-7 lg:p-5" data-testid="role-guide-detail">
          <div className="flex items-start gap-4">
            <div className="shrink-0">
              <RoleCard role={activeRole.id} team={activeTeam} faceUp width={88} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold tracking-[0.22em] uppercase" style={{ color: TEAM_PALETTE[activeTeam].trim }}>
                {t.teams[activeTeam].name} · {t.teams[activeTeam].plural}
              </p>
              <h3 className="font-display text-2xl font-bold text-paper">{roleName(activeRole.id)}</h3>
              <p className="mt-1.5 text-sm leading-snug text-paper/90">{guide.goal}</p>
            </div>
          </div>

          <div className="space-y-2.5 text-sm">
            <div className="rounded-xl border border-white/8 bg-black/30 p-3">
              <p className="mb-1 text-[11px] font-bold tracking-[0.16em] text-gold-300 uppercase">Ночью</p>
              <ul className="space-y-1 text-paper/90">
                {guide.nightSteps.map((s) => (
                  <li key={s} className="flex gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-phase-accent" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-white/8 bg-black/30 p-3">
              <p className="mb-1 text-[11px] font-bold tracking-[0.16em] text-gold-300 uppercase">Днём</p>
              <p className="text-paper/90">{guide.dayTip}</p>
            </div>

            <div className="rounded-xl border border-gold-400/25 bg-gold-400/8 p-3">
              <p className="mb-1 text-[11px] font-bold tracking-[0.16em] text-gold-300 uppercase">Совет новичку</p>
              <p className="text-gold-100">{guide.beginnerTip}</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
