/**
 * Краткая сводка настроек партии для лобби (вынесена из SettingsSheet,
 * чтобы тяжёлый лист настроек грузился лениво при открытии).
 */
import { ROLE_LIST, teamOf } from '@mafia/engine';
import type { RoleId } from '@mafia/engine';
import type { RoomSettings, RoomSnapshot, TimerSettings } from '@mafia/protocol';
import { tableThemeLabel } from '../../components/tableThemes';
import { cx } from '../../components/ui';
import { t } from '../../i18n';
import { TEAM_CLASS } from '../../theme/tokens';

const TIMER_KEYS: (keyof TimerSettings)[] = ['night', 'discussion', 'day', 'decision'];

function roleEnabled(settings: RoomSettings, role: RoleId): boolean {
  return settings.composition.roles[role]?.enabled ?? true;
}

function roleMin(settings: RoomSettings, role: RoleId): number {
  return settings.composition.roles[role]?.min ?? 0;
}

export function SettingsSummary({ room }: { room: RoomSnapshot }) {
  const s = room.settings;
  const enabled = ROLE_LIST.filter((r) => roleEnabled(s, r.id));
  const timers = TIMER_KEYS.filter((k) => s.timers[k] !== null && s.timers[k] !== undefined);
  const killerLabel =
    s.composition.maxKillers === 'auto'
      ? 'авто'
      : typeof s.composition.maxKillers === 'number'
        ? `до ${s.composition.maxKillers} ${s.composition.maxKillers === 1 ? 'убийства' : 'убийств'}`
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
        {!s.composition.preset && !room.presetHidden ? (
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
