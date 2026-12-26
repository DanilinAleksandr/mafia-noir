/**
 * Настройки партии. Хост меняет, остальные смотрят.
 *
 * Изменения сразу видны на экране (черновик) и уходят на сервер пачкой через полсекунды —
 * сервер проверяет их и присылает итоговые настройки всем. Пока своих неотправленных правок нет,
 * черновик совпадает с тем, что прислал сервер.
 */
import { CITY_EVENT_LIST, ROLES, ROLE_LIST, categoryOf, defaultBlackCount, effectiveKillerBudget, teamOf } from '@mafia/engine';
import type { Category, CityEventId, Quota, QuotaKey, RoleId, Rules } from '@mafia/engine';
import { LIMITS, QUOTA_KEYS, applySettingsPatch, defaultRoomSettings } from '@mafia/protocol';
import type { DisplayMode, HostMode, RoomSettings, RoomSnapshot, SettingsPatch, TableThemeSetting, TimerSettings } from '@mafia/protocol';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { TableThemeGrid } from '../../components/PrefsSheet';
import { RoleCard } from '../../components/RoleCard';
import { tableThemeLabel } from '../../components/tableThemes';
import { IconSearch, IconX } from '../../components/icons';
import { Button, Segmented, Sheet, Stepper, Toggle, cx } from '../../components/ui';
import { t } from '../../i18n';
import { useRoomState, useStore } from '../../store/context';
import { TEAM_CLASS } from '../../theme/tokens';
import { BUILT_IN_SETS, type RoleSet, loadSavedSets, patchFromSet, saveSets, setFromSettings } from './presets';

const CATEGORY_ORDER: Category[] = ['redInfo', 'redDefense', 'redActive', 'redPlain', 'black', 'neutral'];
const TIMER_STEPS = [null, 15, 30, 45, 60, 90, 120, 180, 300, 600] as const;
const TIMER_KEYS: (keyof TimerSettings)[] = ['night', 'discussion', 'day', 'decision'];

function mergePatch(a: SettingsPatch, b: SettingsPatch): SettingsPatch {
  return {
    ...a,
    ...b,
    timers: a.timers || b.timers ? { ...a.timers, ...b.timers } : undefined,
    rules: a.rules || b.rules ? { ...a.rules, ...b.rules } : undefined,
    composition: a.composition || b.composition ? { ...a.composition, ...b.composition } : undefined,
  };
}

function clean(patch: SettingsPatch): SettingsPatch {
  const out: SettingsPatch = {};
  for (const [key, value] of Object.entries(patch)) if (value !== undefined) (out as Record<string, unknown>)[key] = value;
  return out;
}

/** Черновик настроек с отложенной отправкой. */
function useSettingsDraft(server: RoomSettings, send: (patch: SettingsPatch) => void, open: boolean) {
  const [draft, setDraft] = useState(server);
  const pending = useRef<SettingsPatch | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!pending.current) setDraft(server);
  }, [server]);

  useEffect(() => {
    if (open && !pending.current) setDraft(server);
  }, [open, server]);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const patch = pending.current;
    pending.current = null;
    if (patch) send(clean(patch));
  }, [send]);

  useEffect(() => () => flush(), [flush]);

  const change = useCallback(
    (patch: SettingsPatch) => {
      setDraft((current) => applySettingsPatch(current, patch));
      pending.current = pending.current ? mergePatch(pending.current, patch) : patch;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, 450);
    },
    [flush],
  );
  return { draft, change, flush };
}

function roleEnabled(settings: RoomSettings, role: RoleId): boolean {
  return settings.composition.roles[role]?.enabled ?? true;
}

function roleMin(settings: RoomSettings, role: RoleId): number {
  return settings.composition.roles[role]?.min ?? 0;
}

function roleMax(settings: RoomSettings, role: RoleId): number | null {
  const setting = settings.composition.roles[role];
  return setting && setting.max !== undefined ? setting.max : ROLES[role].maxCopies;
}

export function SettingsSheet({ open, onClose, editable }: { open: boolean; onClose: () => void; editable: boolean }) {
  const store = useStore();
  const { room } = useRoomState();
  const send = useCallback((patch: SettingsPatch) => void store.settings(patch), [store]);
  const { draft, change, flush } = useSettingsDraft(room?.settings ?? defaultish(), send, open);
  if (!room) return null;
  const playerCount = room.members.filter((m) => m.playing).length;
  const close = () => {
    flush();
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      size="lg"
      title={editable ? t.settings.title : t.lobby.viewSettings}
      footer={
        <div className="space-y-2 pb-1">
          <Issues room={room} />
          <Button block onClick={close}>
            {t.settings.done}
          </Button>
        </div>
      }
    >
      {!editable ? <p className="mb-3 text-sm text-muted">{t.settings.readOnly}</p> : null}
      <div className="space-y-4 pb-4">
        {editable ? <PresetsSection settings={draft} onApply={(patch) => change(patch)} /> : null}
        <PacingSection settings={draft} editable={editable} playerCount={playerCount} onChange={change} />

        <Section title={t.settings.hostMode}>
          <Segmented<HostMode>
            label={t.settings.hostMode}
            value={draft.hostMode}
            disabled={!editable}
            onChange={(hostMode) => change({ hostMode })}
            options={[
              { value: 'player', label: t.hostModes.player.name },
              { value: 'narrator', label: t.hostModes.narrator.name },
            ]}
          />
          <p className="mt-2 text-xs text-muted">{t.hostModes[draft.hostMode].description}</p>
        </Section>

        <Section title={t.settings.display}>
          <div className="space-y-2" role="radiogroup" aria-label={t.settings.display}>
            {(['stealth', 'open', 'cinema'] as DisplayMode[]).map((mode) => {
              const unavailable = mode === 'cinema';
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={draft.display === mode}
                  disabled={!editable || unavailable}
                  onClick={() => {
                    if (!unavailable) change({ display: mode });
                  }}
                  className={cx(
                    'w-full rounded-xl border p-3 text-left transition disabled:cursor-default',
                    draft.display === mode ? 'border-gold-400/70 bg-gold-400/10' : 'border-gold-400/18 bg-black/25',
                    unavailable && 'opacity-55',
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{t.displayModes[mode].name}</span>
                    {unavailable ? (
                      <span className="rounded-full border border-white/15 bg-white/8 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-muted uppercase">
                        Временно недоступно
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted">{t.displayModes[mode].description}</span>
                </button>
              );
            })}
          </div>
        </Section>

        <RolesSection settings={draft} editable={editable} onChange={change} />
        <QuotasSection settings={draft} editable={editable} onChange={change} />
        <ManualSection settings={draft} editable={editable} onChange={change} playerCount={playerCount} presetHidden={room.presetHidden} />
        <RulesSection rules={draft.rules} editable={editable} onChange={(rules) => change({ rules })} />
        <CityEventsSection rules={draft.rules} editable={editable} onChange={(rules) => change({ rules })} />
        <TimersSection timers={draft.timers} editable={editable} onChange={(timers) => change({ timers })} />
        <TableThemeSection
          value={draft.tableTheme ?? 'auto'}
          editable={editable}
          onChange={(tableTheme) => change({ tableTheme })}
        />
      </div>
    </Sheet>
  );
}

/** Включённые роли, обязательность, лимиты, квоты и темп набора совпадают с текущими (ручной состав не задан). */
function sameRoles(set: RoleSet, settings: RoomSettings): boolean {
  if (settings.composition.preset) return false;
  if ((set.composition.maxKillers ?? null) !== (settings.composition.maxKillers ?? null)) return false;
  if (Boolean(set.composition.allowSoloKillerWithoutMafia) !== Boolean(settings.composition.allowSoloKillerWithoutMafia)) return false;
  if ((set.composition.minCiviliansShare ?? null) !== (settings.composition.minCiviliansShare ?? null)) return false;
  if (!QUOTA_KEYS.every((k) => JSON.stringify(set.composition.quotas[k] ?? null) === JSON.stringify(settings.composition.quotas[k] ?? null))) {
    return false;
  }
  return ROLE_LIST.every((r) => {
    const a = set.composition.roles[r.id];
    const b = settings.composition.roles[r.id];
    const maxA = a && a.max !== undefined ? a.max : ROLES[r.id].maxCopies;
    const maxB = b && b.max !== undefined ? b.max : ROLES[r.id].maxCopies;
    return (a?.enabled ?? true) === (b?.enabled ?? true) && (a?.min ?? 0) === (b?.min ?? 0) && maxA === maxB;
  });
}

type KillerMode = 'auto' | 'one' | 'two' | 'unlimited';

function toKillerMode(value: 'auto' | number | null | undefined): KillerMode {
  if (value === 'auto') return 'auto';
  if (value === 1) return 'one';
  if (value === 2) return 'two';
  return 'unlimited';
}

function fromKillerMode(mode: KillerMode): 'auto' | number | null {
  if (mode === 'auto') return 'auto';
  if (mode === 'one') return 1;
  if (mode === 'two') return 2;
  return null;
}

function PacingSection({
  settings,
  editable,
  playerCount,
  onChange,
}: {
  settings: RoomSettings;
  editable: boolean;
  playerCount: number;
  onChange: (patch: SettingsPatch) => void;
}) {
  const n = Math.max(4, playerCount);
  const blackCount = defaultBlackCount(n);
  const mode = toKillerMode(settings.composition.maxKillers);
  const budget = effectiveKillerBudget(n, settings.composition.maxKillers ?? null);
  const pacingHint = budget
    ? budget.extra === 0
      ? `До ${budget.permanent} ${budget.permanent === 1 ? 'постоянного убийства' : 'постоянных убийств'} за ночь, без доп. летальных ролей (оптимум ~4 ночи).`
      : `До ${budget.permanent} ${budget.permanent === 1 ? 'постоянного убийства' : 'постоянных убийств'} и не более ${budget.extra} доп. летальной роли (~3–5 ночей).`
    : 'Без ограничений: могут выпасть и мафия, и маньяк, и охотник одновременно.';

  return (
    <Section
      title={`Темп и убийства (на ${t.common.players(n)})`}
      hint="Ограничивает, сколько разных убийств одновременно может происходить за ночь, чтобы игра не кончалась за 1–2 ночи."
    >
      <div className="mb-3 rounded-xl border border-gold-400/25 bg-gold-400/6 px-3.5 py-2.5 text-xs leading-snug text-paper/90">
        <p className="font-semibold text-gold-200">
          Чёрных по умолчанию: {blackCount} · Убийств за ночь: {budget ? `до ${budget.permanent}` : 'без лимита'}
        </p>
        <p className="mt-1 text-muted">{pacingHint}</p>
      </div>
      <div className="mb-3">
        <div className="mb-1.5 text-sm">Постоянных убийств за ночь</div>
        <Segmented<KillerMode>
          label="Постоянных убийств за ночь"
          value={mode}
          disabled={!editable}
          onChange={(next) => onChange({ composition: { maxKillers: fromKillerMode(next) } })}
          options={[
            { value: 'auto', label: 'Авто' },
            { value: 'one', label: '1' },
            { value: 'two', label: '2' },
            { value: 'unlimited', label: 'Без лимита' },
          ]}
        />
      </div>
      <Toggle
        checked={Boolean(settings.composition.allowSoloKillerWithoutMafia)}
        disabled={!editable}
        onChange={(allowSoloKillerWithoutMafia) => onChange({ composition: { allowSoloKillerWithoutMafia } })}
        label="Соло-убийца вместо мафии"
        description="При лимите 1 убийство за ночь игра может выпасть только с Маньяком или Поджигателем без мафии."
      />
    </Section>
  );
}

function defaultish(): RoomSettings {
  return defaultRoomSettings();
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-gold-400/28 bg-gradient-to-b from-[#211c17]/88 to-[#121012]/94 p-3.5 shadow-[inset_0_1px_0_rgba(241,223,168,0.08)]">
      <h3 className="mb-1 text-xs font-bold tracking-[0.18em] text-gold-300/95 uppercase">{title}</h3>
      {hint ? <p className="mb-2.5 text-xs leading-snug text-muted">{hint}</p> : <div className="mb-2.5" />}
      {children}
    </section>
  );
}

function Issues({ room }: { room: RoomSnapshot }) {
  if (room.startIssues.length === 0 && room.startWarnings.length === 0) return null;
  return (
    <div className="max-h-28 overflow-y-auto text-xs leading-snug">
      {room.startIssues.map((issue) => (
        <p key={issue} className="text-danger">
          • {issue}
        </p>
      ))}
      {room.startWarnings.map((warning) => (
        <p key={warning} className="text-warn">
          • {warning}
        </p>
      ))}
    </div>
  );
}

// ───────────────────────────── наборы ─────────────────────────────

function PresetsSection({ settings, onApply }: { settings: RoomSettings; onApply: (patch: SettingsPatch) => void }) {
  const [saved, setSaved] = useState<RoleSet[]>(() => loadSavedSets());
  const [name, setName] = useState('');
  const store = useStore();
  const save = () => {
    const clean = name.trim();
    if (!clean) return;
    const next = [...saved.filter((s) => s.name !== clean), setFromSettings(clean, settings)];
    setSaved(next);
    saveSets(next);
    setName('');
    store.toast(`Набор «${clean}» сохранён`, 'success');
  };
  return (
    <Section title={t.settings.presets}>
      <div className="grid grid-cols-2 gap-2">
        {BUILT_IN_SETS.map((set) => (
          <button
            key={set.name}
            type="button"
            aria-pressed={sameRoles(set, settings)}
            onClick={() => onApply(patchFromSet(set))}
            className={cx(
              'rounded-xl border p-3 text-left transition hover:border-gold-400/50 active:scale-[0.98]',
              sameRoles(set, settings) ? 'border-gold-400/70 bg-gold-400/10' : 'border-gold-400/18 bg-black/25',
            )}
          >
            <span className="block font-display text-[17px]">{set.name}</span>
            <span className="mt-0.5 block text-[11px] leading-snug text-muted">{set.description}</span>
          </button>
        ))}
      </div>
      <h4 className="mt-4 mb-2 text-xs font-semibold text-muted">{t.settings.saved}</h4>
      {saved.length === 0 ? <p className="text-xs text-faint">{t.settings.noSaved}</p> : null}
      <ul className="space-y-1.5">
        {saved.map((set) => (
          <li key={set.name} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onApply(patchFromSet(set))}
              className="flex-1 truncate rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-left text-sm hover:border-gold-400/50"
            >
              {set.name}
            </button>
            <button
              type="button"
              aria-label={`${t.settings.deleteSet}: ${set.name}`}
              onClick={() => {
                const next = saved.filter((s) => s.name !== set.name);
                setSaved(next);
                saveSets(next);
              }}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-muted hover:bg-white/10"
            >
              <IconX size={16} />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          value={name}
          maxLength={30}
          placeholder={t.settings.saveName}
          aria-label={t.settings.saveName}
          onChange={(e) => setName(e.target.value)}
          className="h-12 w-full min-w-0 rounded-xl border border-gold-400/18 bg-black/35 px-4 text-base outline-none placeholder:text-faint focus:border-gold-400/70 sm:flex-1"
        />
        <Button tone="ghost" onClick={save} disabled={!name.trim()} className="w-full shrink-0 sm:w-auto">
          {t.settings.saveCurrent}
        </Button>
      </div>
    </Section>
  );
}

// ───────────────────────────── роли ─────────────────────────────

function RolesSection({
  settings,
  editable,
  onChange,
}: {
  settings: RoomSettings;
  editable: boolean;
  onChange: (patch: SettingsPatch) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rules = settings.rules;
  const setRole = (role: RoleId, next: { enabled?: boolean; min?: number; max?: number | null }) => {
    const roles = { ...settings.composition.roles };
    const current = { ...(roles[role] ?? {}) };
    if (next.enabled !== undefined) {
      if (next.enabled) delete current.enabled;
      else {
        current.enabled = false;
        delete current.min;
      }
    }
    if (next.min !== undefined) {
      if (next.min <= 0) delete current.min;
      else current.min = next.min;
    }
    if (next.max !== undefined) {
      if (next.max === ROLES[role].maxCopies) delete current.max;
      else current.max = next.max;
    }
    if (Object.keys(current).length === 0) delete roles[role];
    else roles[role] = current;
    onChange({ composition: { roles } });
  };
  const enabledCount = ROLE_LIST.filter((r) => roleEnabled(settings, r.id)).length;
  const needle = query.trim().toLowerCase();
  const matched = needle
    ? ROLE_LIST.filter((r) => t.roles[r.id].name.toLowerCase().includes(needle))
    : [];

  const renderRoleItem = (r: (typeof ROLE_LIST)[number]) => {
    const enabled = roleEnabled(settings, r.id);
    const min = roleMin(settings, r.id);
    const max = roleMax(settings, r.id);
    const team = teamOf(r.id, rules);
    return (
      <li key={r.id} className="py-1" data-testid={`role-${r.id}`}>
        <div className="flex items-start gap-2.5">
          <div className="mt-1.5 shrink-0">
            <RoleCard role={r.id} team={team} faceUp width={40} />
          </div>
          <div className="min-w-0 flex-1">
            <Toggle
              checked={enabled}
              disabled={!editable}
              onChange={(value) => setRole(r.id, { enabled: value })}
              label={t.roles[r.id].name}
              description={t.roles[r.id].short}
            />
          </div>
        </div>
        {enabled ? (
          <div className="mb-1.5 ml-[50px] flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <button
              type="button"
              disabled={!editable}
              aria-pressed={min > 0}
              onClick={() => setRole(r.id, { min: min > 0 ? 0 : 1 })}
              className={cx(
                'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-50',
                min > 0
                  ? 'border-gold-400/70 bg-gold-400/15 text-gold-200'
                  : 'border-white/12 bg-white/5 text-muted hover:text-paper',
              )}
            >
              {min > 0 ? '✓ Обязательно' : 'По желанию'}
            </button>
            <div className="flex items-center gap-2">
              <span>{t.settings.copies}</span>
              <Stepper
                label={`${t.settings.copies}: ${t.roles[r.id].name}`}
                value={max ?? LIMITS.countMax + 1}
                min={1}
                max={LIMITS.countMax + 1}
                disabled={!editable}
                format={(v) => (v > LIMITS.countMax ? '∞' : String(v))}
                onChange={(v) => setRole(r.id, { max: v > LIMITS.countMax ? null : v })}
              />
            </div>
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <section className="rounded-xl border border-gold-400/28 bg-gradient-to-b from-[#211c17]/88 to-[#121012]/94 p-3.5 shadow-[inset_0_1px_0_rgba(241,223,168,0.08)]">
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <h3 className="shrink-0 text-xs font-bold tracking-[0.18em] text-gold-300/95 uppercase">
          {t.settings.roles} · {enabledCount}/{ROLE_LIST.length}
        </h3>
        <div className="relative flex min-w-0 max-w-[210px] flex-1 items-center">
          <IconSearch size={14} className="pointer-events-none absolute left-2.5 text-gold-300/60" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск роли…"
            aria-label="Поиск роли"
            data-testid="roles-search"
            className="h-9 w-full rounded-xl border border-gold-400/25 bg-black/45 pl-8 pr-8 text-base text-paper outline-none placeholder:text-sm placeholder:text-faint focus:border-gold-400/75 [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              aria-label="Очистить поиск"
              onClick={() => setQuery('')}
              className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-lg text-muted hover:bg-white/10 hover:text-paper"
            >
              <IconX size={13} />
            </button>
          ) : null}
        </div>
      </div>

      {needle ? (
        matched.length > 0 ? (
          <ul
            className="divide-y divide-white/6 rounded-xl border border-gold-400/18 bg-black/25 px-3"
            data-testid="roles-search-results"
          >
            {matched.map(renderRoleItem)}
          </ul>
        ) : (
          <p className="rounded-xl border border-gold-400/18 bg-black/25 px-3.5 py-3 text-center text-xs text-muted">
            Роль не найдена
          </p>
        )
      ) : (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            data-testid="roles-toggle-list"
            className="flex w-full items-center justify-between rounded-xl border border-gold-400/18 bg-black/25 px-3.5 py-2.5 text-left text-sm font-medium text-paper hover:border-gold-400/40"
          >
            <span>Список ролей ({enabledCount}/{ROLE_LIST.length})</span>
            <span className="text-xs text-gold-300">{open ? 'Свернуть' : 'Открыть'}</span>
          </button>

          {open ? (
            <div className="mt-3 space-y-5" data-testid="roles-list">
              {CATEGORY_ORDER.map((category) => {
                const roles = ROLE_LIST.filter((r) => categoryOf(r.id, rules) === category);
                if (roles.length === 0) return null;
                return (
                  <div key={category}>
                    <h4 className="mb-1 text-xs text-muted">{t.categories[category]}</h4>
                    <ul className="divide-y divide-white/6 rounded-xl border border-gold-400/18 bg-black/25 px-3">
                      {roles.map(renderRoleItem)}
                    </ul>
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

// ───────────────────────────── квоты ─────────────────────────────

type QuotaMode = 'auto' | 'exact' | 'range';

function quotaMode(quota: Quota | undefined): QuotaMode {
  if (!quota || (quota.exact === undefined && quota.min === undefined && quota.max === undefined)) return 'auto';
  return quota.exact !== undefined ? 'exact' : 'range';
}

function QuotasSection({
  settings,
  editable,
  onChange,
}: {
  settings: RoomSettings;
  editable: boolean;
  onChange: (patch: SettingsPatch) => void;
}) {
  const [open, setOpen] = useState(false);
  const quotas = settings.composition.quotas;
  const setQuota = (key: QuotaKey, quota: Quota | null) => {
    const next = { ...quotas };
    if (quota) next[key] = quota;
    else delete next[key];
    onChange({ composition: { quotas: next } });
  };
  const share = settings.composition.minCiviliansShare;
  const customCount =
    QUOTA_KEYS.filter((key) => quotaMode(quotas[key]) !== 'auto').length + (share !== null ? 1 : 0);
  return (
    <Section title={t.settings.quotas} hint={t.settings.quotasHint}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        data-testid="quotas-toggle-list"
        className="flex w-full items-center justify-between rounded-xl border border-gold-400/18 bg-black/25 px-3.5 py-2.5 text-left text-sm font-medium text-paper hover:border-gold-400/40"
      >
        <span>{customCount > 0 ? `Изменено квот: ${customCount}` : 'Все квоты · Авто'}</span>
        <span className="text-xs text-gold-300">{open ? 'Свернуть' : 'Открыть'}</span>
      </button>

      {open ? (
        <ul className="mt-2 space-y-3" data-testid="quotas-list">
        {QUOTA_KEYS.map((key) => {
          const quota = quotas[key];
          const mode = quotaMode(quota);
          return (
            <li key={key} className="rounded-xl border border-gold-400/18 bg-black/25 p-3">
              <div className="mb-2 text-sm font-semibold">{t.categories[key]}</div>
              <Segmented<QuotaMode>
                label={t.categories[key]}
                value={mode}
                disabled={!editable}
                onChange={(m) =>
                  setQuota(key, m === 'auto' ? null : m === 'exact' ? { exact: quota?.exact ?? quota?.min ?? 1 } : { min: quota?.exact ?? quota?.min ?? 0, max: quota?.exact ?? quota?.max ?? 2 })
                }
                options={[
                  { value: 'auto', label: t.settings.quotaAuto },
                  { value: 'exact', label: t.settings.quotaExact },
                  { value: 'range', label: t.settings.quotaRange },
                ]}
              />
              {mode === 'exact' ? (
                <div className="mt-2 flex justify-end">
                  <Stepper
                    label={`${t.categories[key]}: ровно`}
                    value={quota?.exact ?? 0}
                    min={0}
                    max={LIMITS.countMax}
                    disabled={!editable}
                    onChange={(v) => setQuota(key, { exact: v })}
                  />
                </div>
              ) : null}
              {mode === 'range' ? (
                <div className="mt-2 flex items-center justify-end gap-2 text-xs text-muted">
                  от
                  <Stepper
                    label={`${t.categories[key]}: от`}
                    value={quota?.min ?? 0}
                    min={0}
                    max={quota?.max ?? LIMITS.countMax}
                    disabled={!editable}
                    onChange={(v) => setQuota(key, { ...quota, min: v })}
                  />
                  до
                  <Stepper
                    label={`${t.categories[key]}: до`}
                    value={quota?.max ?? LIMITS.countMax}
                    min={quota?.min ?? 0}
                    max={LIMITS.countMax}
                    disabled={!editable}
                    onChange={(v) => setQuota(key, { ...quota, max: v })}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
        <li className="rounded-xl border border-gold-400/18 bg-black/25 p-3">
          <div className="mb-1 text-sm font-semibold">{t.settings.civilianShare}</div>
          <p className="mb-2 text-xs text-muted">{t.settings.civilianShareHint}</p>
          <div className="flex items-center justify-between gap-2">
            <Toggle
              checked={share === null}
              disabled={!editable}
              onChange={(auto) => onChange({ composition: { minCiviliansShare: auto ? null : 0.3 } })}
              label={t.common.auto}
            />
            {share !== null ? (
              <Stepper
                label={t.settings.civilianShare}
                value={Math.round(share * 10)}
                min={0}
                max={10}
                disabled={!editable}
                format={(v) => `${v * 10}%`}
                onChange={(v) => onChange({ composition: { minCiviliansShare: v / 10 } })}
              />
            ) : null}
          </div>
        </li>
      </ul>
      ) : null}
    </Section>
  );
}

// ───────────────────────────── ручной состав ─────────────────────────────

function ManualSection({
  settings,
  editable,
  onChange,
  playerCount,
  presetHidden,
}: {
  settings: RoomSettings;
  editable: boolean;
  onChange: (patch: SettingsPatch) => void;
  playerCount: number;
  presetHidden: boolean;
}) {
  const preset = settings.composition.preset;
  if (!editable && presetHidden) {
    return (
      <Section title={t.settings.manual}>
        <p className="text-sm text-muted">{t.settings.presetHidden}</p>
      </Section>
    );
  }
  if (!editable && !preset) return null;
  const counts = new Map<RoleId, number>();
  for (const role of preset ?? []) counts.set(role, (counts.get(role) ?? 0) + 1);
  const setCount = (role: RoleId, n: number) => {
    counts.set(role, n);
    const next: RoleId[] = [];
    for (const r of ROLE_LIST) for (let i = 0; i < (counts.get(r.id) ?? 0); i++) next.push(r.id);
    onChange({ composition: { preset: next } });
  };
  return (
    <Section title={t.settings.manual} hint={t.settings.manualHint}>
      <Toggle
        checked={preset !== null}
        disabled={!editable}
        onChange={(on) => onChange({ composition: { preset: on ? defaultPreset(playerCount) : null } })}
        label={t.settings.manualOn}
      />
      {preset ? (
        <>
          <p className={cx('mt-1 mb-2 text-sm', preset.length === playerCount ? 'text-ok' : 'text-warn')}>
            {t.settings.manualSum(preset.length, playerCount)}
          </p>
          <ul className="divide-y divide-white/6 rounded-xl border border-gold-400/18 bg-black/25 px-3">
            {ROLE_LIST.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="shrink-0">
                    <RoleCard role={r.id} team={teamOf(r.id, settings.rules)} faceUp width={28} />
                  </div>
                  <span className={cx('truncate', (counts.get(r.id) ?? 0) === 0 && 'text-muted')}>{t.roles[r.id].name}</span>
                </div>
                <Stepper
                  label={`${t.settings.manual}: ${t.roles[r.id].name}`}
                  value={counts.get(r.id) ?? 0}
                  min={0}
                  max={LIMITS.maxMembers}
                  disabled={!editable}
                  onChange={(v) => setCount(r.id, v)}
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Section>
  );
}

function defaultPreset(playerCount: number): RoleId[] {
  const n = Math.max(4, playerCount);
  const black = Math.max(1, Math.floor((n - 1) / 3));
  const out: RoleId[] = ['commissioner', 'doctor'];
  for (let i = 0; i < black; i++) out.push('mafia');
  while (out.length < n) out.push('civilian');
  return out;
}

// ───────────────────────────── правила ─────────────────────────────

const BOOLEAN_RULES = [
  'revealRoleOnDeath',
  'revealDeathCause',
  'announceSaves',
  'deadSeeAllRoles',
  'doctorSelfHeal',
  'commissionerSeesDonAsMafia',
  'commissionerSeesManiacAsMafia',
  'jesterWinEndsGame',
] as const;

function RulesSection({
  rules,
  editable,
  onChange,
}: {
  rules: Rules;
  editable: boolean;
  onChange: (rules: Partial<Rules>) => void;
}) {
  return (
    <Section title={t.settings.rules}>
      <div className="mb-3">
        <div className="mb-1.5 text-sm">{t.rules.votingMode.name}</div>
        <Segmented
          label={t.rules.votingMode.name}
          value={rules.votingMode}
          disabled={!editable}
          onChange={(votingMode) => onChange({ votingMode })}
          options={(['secret', 'revealAfter', 'open'] as const).map((v) => ({ value: v, label: t.votingModes[v].name }))}
        />
        <p className="mt-1.5 text-xs text-muted">{t.votingModes[rules.votingMode].description}</p>
      </div>
      <div className="mb-2">
        <div className="mb-1.5 text-sm">{t.rules.mistressMode.name}</div>
        <Segmented
          label={t.rules.mistressMode.name}
          value={rules.mistressMode}
          disabled={!editable}
          onChange={(mistressMode) => onChange({ mistressMode })}
          options={[
            { value: 'neutral', label: 'Сама за себя' },
            { value: 'red', label: 'За красных' },
          ]}
        />
      </div>
      <div className="divide-y divide-white/6">
        {BOOLEAN_RULES.map((key) => (
          <Toggle
            key={key}
            checked={rules[key]}
            disabled={!editable}
            onChange={(value) => onChange({ [key]: value })}
            label={t.rules[key].name}
            description={t.rules[key].description}
          />
        ))}
      </div>
    </Section>
  );
}

function CityEventsSection({
  rules,
  editable,
  onChange,
}: {
  rules: Rules;
  editable: boolean;
  onChange: (rules: Partial<Rules>) => void;
}) {
  const [expanded, setExpanded] = useState<CityEventId | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const chance = rules.cityEventsChance ?? 0;
  const disabled = new Set<CityEventId>(rules.disabledCityEvents ?? []);
  const enabledCount = CITY_EVENT_LIST.length - disabled.size;

  const toggleEvent = (id: CityEventId, on: boolean) => {
    const next = new Set(disabled);
    if (on) next.delete(id);
    else next.add(id);
    onChange({ disabledCityEvents: [...next] });
  };

  return (
    <Section
      title={`События города · ${chance === 0 ? 'выкл' : `${chance}%`}`}
      hint="Случайное газетное событие, которое может произойти утром и поменять правила дня или ночи."
    >
      <div className="rounded-xl border border-gold-400/25 bg-black/25 p-3.5">
        <div className="mb-2 flex items-center justify-between text-sm">
          <span className="text-muted">Вероятность каждое утро</span>
          <span className="font-semibold text-gold-200 tabular-nums" data-testid="city-events-chance">
            {chance === 0 ? 'Выкл' : `${chance}%`}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={chance}
          disabled={!editable}
          aria-label="Вероятность событий города"
          data-testid="city-events-slider"
          style={{ '--val': `${chance}%` } as CSSProperties}
          onChange={(e) => onChange({ cityEventsChance: Number(e.target.value) })}
          className="noir-slider w-full cursor-pointer disabled:cursor-default disabled:opacity-50"
        />
        <div className="relative mt-1.5 h-4 text-[10px] text-faint select-none" data-testid="city-events-ticks">
          <button
            type="button"
            disabled={!editable}
            onClick={() => onChange({ cityEventsChance: 0 })}
            className="absolute left-0 top-0 text-[10px] text-faint hover:text-gold-300 disabled:pointer-events-none"
          >
            0%
          </button>
          <button
            type="button"
            disabled={!editable}
            onClick={() => onChange({ cityEventsChance: 15 })}
            style={{ left: 'calc(15% + 6.3px)' }}
            className="absolute top-0 -translate-x-1/2 text-[10px] text-faint hover:text-gold-300 disabled:pointer-events-none"
          >
            15%
          </button>
          <button
            type="button"
            disabled={!editable}
            onClick={() => onChange({ cityEventsChance: 50 })}
            className="absolute left-1/2 top-0 -translate-x-1/2 text-[10px] text-faint hover:text-gold-300 disabled:pointer-events-none"
          >
            50%
          </button>
          <button
            type="button"
            disabled={!editable}
            onClick={() => onChange({ cityEventsChance: 100 })}
            className="absolute right-0 top-0 text-[10px] text-faint hover:text-gold-300 disabled:pointer-events-none"
          >
            100%
          </button>
        </div>
      </div>

      <div className="mt-3">
        <button
          type="button"
          onClick={() => setListOpen((v) => !v)}
          data-testid="city-events-toggle-list"
          className="flex w-full items-center justify-between rounded-xl border border-gold-400/18 bg-black/25 px-3.5 py-2.5 text-left text-sm font-medium text-paper hover:border-gold-400/40"
        >
          <span>Список событий ({enabledCount}/{CITY_EVENT_LIST.length})</span>
          <span className="text-xs text-gold-300">{listOpen ? 'Свернуть' : 'Открыть'}</span>
        </button>

        {listOpen ? (
          <div className="mt-2 space-y-2">
            {editable ? (
              <div className="flex gap-2">
                <Button
                  tone="quiet"
                  size="sm"
                  block
                  onClick={() => onChange({ disabledCityEvents: [] })}
                >
                  Включить все
                </Button>
                <Button
                  tone="quiet"
                  size="sm"
                  block
                  onClick={() => onChange({ disabledCityEvents: CITY_EVENT_LIST.map((ev) => ev.id) })}
                >
                  Выключить все
                </Button>
              </div>
            ) : null}
            <ul className="max-h-96 divide-y divide-white/6 overflow-y-auto rounded-xl border border-gold-400/18 bg-black/25 px-3" data-testid="city-events-list">
              {CITY_EVENT_LIST.map((ev) => {
                const isOpen = expanded === ev.id;
                const enabled = !disabled.has(ev.id);
                return (
                  <li key={ev.id} className="py-1.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpanded(isOpen ? null : ev.id)}
                        aria-expanded={isOpen}
                        data-testid={`city-event-name-${ev.id}`}
                        className="min-w-0 flex-1 py-1.5 text-left text-[14px] font-medium text-paper hover:text-gold-200"
                      >
                        <span className={cx(!enabled && 'text-muted')}>{ev.name}</span>
                        <span className="ml-1.5 text-[10px] text-faint">{isOpen ? '▲' : '▼'}</span>
                      </button>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        aria-label={ev.name}
                        disabled={!editable}
                        onClick={() => toggleEvent(ev.id, !enabled)}
                        className={cx(
                          'relative h-6 w-10 shrink-0 rounded-full border transition disabled:opacity-50',
                          enabled
                            ? 'border-[#f4e4b8]/75 bg-gradient-to-r from-[#a88240] via-[#d7ba74] to-[#e9d59f] shadow-[inset_0_1px_2px_rgba(74,48,12,0.45),0_0_12px_-4px_rgba(212,173,79,0.5)]'
                            : 'border-white/16 bg-white/8 shadow-[inset_0_1px_2px_rgba(0,0,0,0.65)]',
                        )}
                      >
                        <span
                          className={cx(
                            'absolute top-0.5 h-[18px] w-[18px] rounded-full transition-all',
                            enabled
                              ? 'left-[18px] shadow-[inset_0_1px_1px_rgba(255,255,255,0.85),0_2px_4px_rgba(0,0,0,0.6)]'
                              : 'left-0.5 shadow-[inset_0_1px_1px_rgba(255,255,255,0.22),0_1px_3px_rgba(0,0,0,0.6)]',
                          )}
                          style={
                            enabled
                              ? { background: 'radial-gradient(circle at 35% 30%, #fffaf0 0%, #f1dfb2 55%, #b8914a 100%)' }
                              : { background: 'radial-gradient(circle at 35% 30%, #8e8579 0%, #5c554c 65%, #3d3833 100%)' }
                          }
                        />
                      </button>
                    </div>
                    {isOpen ? (
                      <p className="pb-1.5 pr-12 text-xs leading-snug text-muted" data-testid={`city-event-desc-${ev.id}`}>
                        {ev.description}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

// ───────────────────────────── таймеры ─────────────────────────────

function TimersSection({
  timers,
  editable,
  onChange,
}: {
  timers: TimerSettings;
  editable: boolean;
  onChange: (timers: Partial<TimerSettings>) => void;
}) {
  return (
    <Section title={t.settings.timers} hint={t.settings.timersHint}>
      <ul className="space-y-2">
        {TIMER_KEYS.map((key) => {
          const value = timers[key] ?? null;
          const index = Math.max(0, TIMER_STEPS.findIndex((s) => s === value));
          return (
            <li key={key} className="flex items-center justify-between rounded-xl border border-gold-400/18 bg-black/25 px-3 py-2">
              <span className="text-sm">{t.settings.timerNames[key]}</span>
              <Stepper
                label={t.settings.timerNames[key]}
                value={index}
                min={0}
                max={TIMER_STEPS.length - 1}
                disabled={!editable}
                format={(i) => {
                  const s = TIMER_STEPS[i] ?? null;
                  return s === null ? t.common.off : t.common.seconds(s);
                }}
                onChange={(i) => onChange({ [key]: TIMER_STEPS[i] ?? null })}
              />
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function TableThemeSection({
  value,
  editable,
  onChange,
}: {
  value: TableThemeSetting;
  editable: boolean;
  onChange: (next: TableThemeSetting) => void;
}) {
  return (
    <Section title="Локация стола" hint="Единая локация стола для всех игроков (при «Случайная» выбирается одна на всех и меняется каждую партию).">
      <TableThemeGrid value={value} disabled={!editable} onChange={onChange} />
    </Section>
  );
}

// ───────────────────────────── краткая сводка для лобби ─────────────────────────────

export function SettingsSummary({ room }: { room: RoomSnapshot }) {
  const s = room.settings;
  const enabled = ROLE_LIST.filter((r) => roleEnabled(s, r.id));
  const timers = TIMER_KEYS.filter((k) => s.timers[k] !== null && s.timers[k] !== undefined);
  const killerLabel =
    s.composition.maxKillers === 'auto'
      ? 'авто'
      : s.composition.maxKillers === 1
        ? 'до 1 убийцы'
        : s.composition.maxKillers === 2
          ? 'до 2 убийц'
          : 'без лимита';
  return (
    <div className="space-y-2.5 text-sm" data-testid="settings-summary">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
        <span>
          <span className="text-paper">{t.displayModes[s.display].name}</span> · показ
        </span>
        <span>
          <span className="text-paper">{t.hostModes[s.hostMode].name}</span>
        </span>
        <span>
          <span className="text-paper">{t.votingModes[s.rules.votingMode].name}</span> голосование
        </span>
        {!s.composition.preset ? (
          <span>
            Темп: <span className="text-paper">{killerLabel}</span>
          </span>
        ) : null}
        <span>
          События:{' '}
          <span className="text-paper">
            {(s.rules.cityEventsChance ?? 0) === 0 ? 'выкл' : `${s.rules.cityEventsChance}%`}
          </span>
        </span>
        <span>
          Стол: <span className="text-paper">{tableThemeLabel(s.tableTheme)}</span>
        </span>
      </div>
      {room.presetHidden ? (
        <p className="text-muted">{t.settings.presetHidden}</p>
      ) : s.composition.preset ? (
        <p className="text-muted">
          {t.settings.manual}: {s.composition.preset.map((r) => t.roles[r].name).join(', ')}
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {enabled.map((r) => {
            const required = roleMin(s, r.id) > 0;
            return (
              <span
                key={r.id}
                className={cx(
                  'rounded-full border px-2 py-0.5 text-xs',
                  TEAM_CLASS[teamOf(r.id, s.rules)],
                  required && 'ring-1 ring-gold-400/50',
                )}
              >
                {required ? '★ ' : ''}
                {t.roles[r.id].name}
              </span>
            );
          })}
        </div>
      )}
      <p className="text-xs text-muted">
        {t.settings.timers}:{' '}
        {timers.length === 0
          ? t.common.off.toLowerCase()
          : timers.map((k) => `${t.settings.timerNames[k].toLowerCase()} ${t.common.seconds(s.timers[k] as number)}`).join(', ')}
      </p>
    </div>
  );
}
