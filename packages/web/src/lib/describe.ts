/**
 * События и такты — человеческим языком. Только пересказ того, что прислал сервер.
 */
import { CITY_EVENTS, type CityEventId, type PlayerId, type RoleId, type ViewEvent } from '@mafia/engine';
import { plural, roleName, t } from '../i18n';
import type { Beat } from '../presenter/digest';

export type NameOf = (id: PlayerId) => string;

function list(ids: readonly PlayerId[], name: NameOf): string {
  return ids.map(name).join(', ');
}

/** Тон строки: для подсветки в журнале и отчётах. */
export type Tone = 'death' | 'save' | 'info' | 'private' | 'vote' | 'win' | 'plain';

export interface Line {
  text: string;
  tone: Tone;
}

/** Заголовок газетного выпуска по категории и постоянному номеру события (1..30). */
export function formatCityEventKicker(eventId: CityEventId, bonus?: boolean): string {
  const def = CITY_EVENTS[eventId];
  const label =
    def.category === 'vote'
      ? 'Дневной выпуск'
      : def.category === 'night'
        ? 'Ночной выпуск'
        : 'Экстренный выпуск';
  return `${label} №${def.issue}${bonus ? ' · Награда' : ''}`;
}

/** Человекочитаемый текст утреннего события города (для журнала, газетной карточки и баннеров). */
export function describeCityEvent(
  eventId: CityEventId,
  targets: readonly PlayerId[],
  data: { role?: RoleId; roles?: [RoleId, RoleId]; count?: number; flag?: boolean; bonus?: boolean },
  name: NameOf,
): string {
  switch (eventId) {
    case 'pressLeak': {
      const r = data.role ? roleName(data.role) : '?';
      return data.bonus
        ? `Премия за поимку! Внеплановая утечка: среди живых точно есть ${r}.`
        : `Среди живых точно есть роль: ${r}.`;
    }
    case 'twoAlibi':
      return `Свидетель подтверждает: среди ${list(targets, name)} минимум один точно красный.`;
    case 'doorstepTracks': {
      const who = targets[0] ? name(targets[0]) : '?';
      return data.flag ? `${who} этой ночью выходил(а) из дома.` : `${who} этой ночью никуда не выходил(а).`;
    }
    case 'precinctReport': {
      const n = data.count ?? 0;
      const verb = n % 10 === 1 && n % 100 !== 11 ? 'осталась' : 'осталось';
      return `В городе ${verb} ${n} ${plural(n, ['угроза', 'угрозы', 'угроз'])} (чёрные, маньяк и поджигатель).`;
    }
    case 'threeSuspects':
      return `Среди ${list(targets, name)} точно есть хотя бы один не-красный.`;
    case 'voteArchive': {
      const who = targets[0] ? name(targets[0]) : '?';
      return data.flag
        ? `Среди голосовавших против ${who} был хотя бы один чёрный.`
        : `Среди голосовавших против ${who} не было ни одного чёрного.`;
    }
    case 'streetFootsteps': {
      const n = data.count ?? 0;
      if (n === 0) return 'Прошлой ночью никто не выходил из дома.';
      return `Прошлой ночью из дома ${n === 1 ? 'выходил' : 'выходили'} ${n} ${plural(n, ['игрок', 'игрока', 'игроков'])}.`;
    }
    case 'twoVersions': {
      const pair = data.roles ? `${roleName(data.roles[0])} или ${roleName(data.roles[1])}` : '?';
      return `Ровно одна из ролей точно есть среди живых: ${pair}.`;
    }
    case 'morgueRumors': {
      const who = targets[0] ? name(targets[0]) : '?';
      const r = data.role ? roleName(data.role) : '?';
      return `Вскрыта роль ранее погибшего: ${who} — ${r}.`;
    }
    case 'mandate':
      return `${targets[0] ? name(targets[0]) : '?'} получает двойной голос на сегодняшнем суде.`;
    case 'dayImmunity':
      return `${targets[0] ? name(targets[0]) : '?'} сегодня неприкосновенен на голосовании.`;
    case 'jury':
      return `Сегодня голосуют только присяжные: ${list(targets, name)}.`;
    case 'headlineShield':
      return `${targets[0] ? name(targets[0]) : '?'} в центре внимания: если не казнят сегодня, на ночь получит щит.`;
    case 'noVoteToday':
      return `${targets[0] ? name(targets[0]) : '?'} сегодня лишён права голоса (говорить можно).`;
    default:
      return CITY_EVENTS[eventId].description;
  }
}

/** Строка журнала для события; null — событие служебное и в журнал не идёт. */
export function describeEvent(event: ViewEvent, name: NameOf, me?: PlayerId | null): Line | null {
  const target = event.targets[0];
  const who = target ? name(target) : '';
  const actor = event.actors[0] ? name(event.actors[0]) : '';
  const isMe = (id: PlayerId | undefined) => Boolean(me && id === me);
  switch (event.type) {
    case 'gameStarted':
      return { text: `Партия началась: ${t.common.players(event.data.playerCount ?? 0)}.`, tone: 'plain' };
    case 'roleAssigned':
      if (!event.data.role) return null;
      return isMe(target)
        ? { text: `Ваша роль — ${roleName(event.data.role)}.`, tone: 'private' }
        : { text: `${who}: роль — ${roleName(event.data.role)}.`, tone: 'private' };
    case 'teamRevealed': {
      const roles = event.data.roles ?? {};
      const members = Object.entries(roles).map(([id, role]) => `${name(id)} (${roleName(role as RoleId)})`);
      return { text: `Чёрная команда: ${members.join(', ')}.`, tone: 'private' };
    }
    case 'nightStarted':
    case 'dayStarted':
      return null;
    case 'abilityUsed': {
      const ability = event.data.ability;
      if (!ability || event.redacted) return null;
      if (ability === 'ignite') return { text: `${actor}: поджечь всех.`, tone: 'private' };
      return { text: `${actor}: ${t.abilities[ability].label.toLowerCase()} → ${list(event.targets, name)}.`, tone: 'private' };
    }
    case 'loversLinked':
      return event.redacted || !isMe(event.actors[0])
        ? { text: `Купидон связал судьбы: ${list(event.targets, name)}.`, tone: 'private' }
        : { text: `Вы связали судьбы: ${list(event.targets, name)}.`, tone: 'private' };
    case 'blocked':
      if (event.redacted) {
        return isMe(target)
          ? { text: 'Этой ночью вашу способность заблокировали.', tone: 'private' }
          : { text: `${who}: способность заблокирована.`, tone: 'private' };
      }
      return isMe(event.actors[0])
        ? { text: `Вы провели ночь с игроком ${who}.`, tone: 'private' }
        : { text: `${actor} заблокировал(а) игрока ${who}.`, tone: 'private' };
    case 'swapped':
      return isMe(event.actors[0])
        ? { text: `Вы поменяли цели: ${list(event.targets, name)}.`, tone: 'private' }
        : { text: `${actor} поменял(а) цели: ${list(event.targets, name)}.`, tone: 'private' };
    case 'poisoned':
      return { text: `Отравитель подсыпал яд игроку ${who}.`, tone: 'private' };
    case 'doused':
      return isMe(event.actors[0])
        ? { text: `Вы облили бензином игрока ${who}.`, tone: 'private' }
        : { text: `${actor} облил(а) бензином игрока ${who}.`, tone: 'private' };
    case 'ignited':
      return { text: `Пожар унёс цели: ${list(event.targets, name) || 'никого'}.`, tone: 'private' };
    case 'blessed':
      return { text: `${who} под благословением на завтра.`, tone: 'private' };
    case 'mafiaTargetChosen':
      return { text: `Мафия выбрала жертву: ${who || 'никого'}.`, tone: 'private' };
    case 'saved':
      if (event.redacted) {
        return {
          text: event.phase === 'day' ? 'Кого-то спасли от гибели.' : 'Кого-то этой ночью спасли.',
          tone: 'save',
        };
      }
      return {
        text: `Спасение: ${who}${event.data.by ? ` (${event.data.tempArmor ? 'бронежилет' : t.saveKinds[event.data.by]})` : ''}.`,
        tone: 'save',
      };
    case 'death': {
      const cause = event.data.cause ? t.deathCauses[event.data.cause] : 'смерть';
      const by = !event.redacted && event.actors.length > 0 ? ` (${list(event.actors, name)})` : '';
      return { text: `${who} выбывает: ${cause}${by}.`, tone: 'death' };
    }
    case 'roleRevealed':
      return event.data.role ? { text: `Роль игрока ${who}: ${roleName(event.data.role)}.`, tone: 'info' } : null;
    case 'covered':
      return { text: `Адвокат прикрыл игрока ${who}.`, tone: 'private' };
    case 'silenced':
      return { text: `${who} молчит на следующем обсуждении.`, tone: 'info' };
    case 'checked':
      return {
        text: `Проверка: ${who} — ${event.data.isMafia ? 'мафия' : 'не мафия'}.`,
        tone: 'private',
      };
    case 'roleLearned':
      return event.data.role ? { text: `Разведано: ${who} — ${roleName(event.data.role)}.`, tone: 'private' } : null;
    case 'visitorsSeen': {
      const visitors = event.data.visitors ?? [];
      return {
        text: visitors.length > 0 ? `К игроку ${who} приходили: ${list(visitors, name)}.` : `К игроку ${who} никто не приходил.`,
        tone: 'private',
      };
    }
    case 'teamsCompared':
      return {
        text: `${list(event.targets, name)}: ${event.data.sameTeam ? 'в одной команде' : 'в разных командах'}.`,
        tone: 'private',
      };
    case 'voteResult': {
      const tally = event.data.tally ?? {};
      const parts = Object.entries(tally)
        .sort((a, b) => b[1] - a[1])
        .map(([id, n]) => `${name(id)} — ${n}`);
      const head =
        event.data.mode === 'shield'
          ? 'Охрана мэрии'
          : event.data.stage === 'revote'
            ? 'Переголосование'
            : 'Голосование';
      const ghost = event.data.ghostChoice ? ` (голос призраков +1: ${name(event.data.ghostChoice)})` : '';
      return { text: `${head}: ${parts.length > 0 ? parts.join(', ') : 'голосов нет'}${ghost}.`, tone: 'vote' };
    }
    case 'ballotsRevealed': {
      const ballots = event.data.ballots ?? {};
      const parts = Object.entries(ballots).map(([voter, choice]) => `${name(voter)} → ${choice ? name(choice) : 'воздержание'}`);
      return { text: `Голоса: ${parts.join('; ')}.`, tone: 'vote' };
    }
    case 'revoteStarted':
      return { text: `Ничья — переголосование между: ${list(event.targets, name)}.`, tone: 'vote' };
    case 'noExecution':
      if (event.data.mode === 'shield') {
        return {
          text:
            event.data.reason === 'tie'
              ? 'Голоса разделились — бронежилет никому не достался.'
              : event.data.reason === 'abstained'
                ? 'Большинство воздержалось — бронежилет никому не достался.'
                : 'Никто не голосовал — бронежилет никому не достался.',
          tone: 'vote',
        };
      }
      return {
        text:
          event.data.reason === 'tie'
            ? 'Голоса разделились — казни нет.'
            : event.data.reason === 'abstained'
              ? 'Большинство воздержалось — казни нет.'
              : event.data.reason === 'amnesty'
                ? 'День амнистии: не хватило строгого большинства — казни нет.'
                : event.data.reason === 'appeal'
                  ? 'Апелляция: перевес всего в 1 голос — приговор отменён.'
                  : 'Никто не голосовал — казни нет.',
        tone: 'vote',
      };
    case 'cityEvent': {
      const id = event.data.eventId;
      if (!id) return null;
      return {
        text: `${formatCityEventKicker(id, event.data.bonus)} «${CITY_EVENTS[id].name}»: ${describeCityEvent(id, event.targets, event.data, name)}`,
        tone: 'private',
      };
    }
    case 'shieldGranted':
      return {
        text: `${who} получает бронежилет на ближайшую ночь.`,
        tone: 'save',
      };
    case 'addressesSwapped':
      return {
        text: `В тумане этой ночью перепутали адреса: ${list(event.targets, name)}.`,
        tone: 'info',
      };
    case 'executionPrevented':
      return { text: `Благословение спасло игрока ${who} от казни.`, tone: 'save' };
    case 'voteCancelled':
      return { text: `Казнь игрока ${who} отменена.`, tone: 'save' };
    case 'personalWin':
      return { text: `Личная победа: ${who}${event.data.role ? ` (${roleName(event.data.role)})` : ''}!`, tone: 'win' };
    case 'gameEnded':
      return event.data.outcome ? { text: `${t.outcomes[event.data.outcome].title}.`, tone: 'win' } : null;
    default:
      return null;
  }
}

/** Строка такта для отчётов (утро, вечер). */
export function describeBeat(beat: Beat, name: NameOf): Line | null {
  switch (beat.kind) {
    case 'death': {
      const cause = beat.cause ? t.deathCauses[beat.cause] : 'смерть';
      const role = beat.role ? ` Роль: ${roleName(beat.role)}.` : '';
      const by = beat.by.length > 0 ? ` (${list(beat.by, name)})` : '';
      return { text: `${name(beat.player)} — ${cause}${by}.${role}`, tone: 'death' };
    }
    case 'quietNight':
      return { text: t.game.morning.nobodyDied, tone: 'save' };
    case 'saved':
      if (beat.mine && beat.by === 'armor') {
        return { text: 'Ваш щит спас вас от нападения и разбился.', tone: 'save' };
      }
      return beat.mine && beat.target
        ? { text: `Вы спасли игрока ${name(beat.target)}.`, tone: 'save' }
        : { text: beat.phase === 'day' ? 'Этим днём кого-то спасли.' : t.game.morning.someoneSaved, tone: 'save' };
    case 'silenced':
      return { text: t.game.morning.silenced(name(beat.player)), tone: 'info' };
    case 'roleRevealed':
      return { text: `${name(beat.player)} — ${roleName(beat.role)}.`, tone: 'info' };
    case 'blockedMe':
      return { text: 'Этой ночью вас заблокировали — способность не сработала.', tone: 'private' };
    case 'myAction': {
      if (beat.ability === 'ignite') return { text: 'Ваш ход: поджечь всех.', tone: 'private' };
      const label = t.abilities[beat.ability].label.toLowerCase();
      return { text: `Ваш ход: ${label} — ${list(beat.targets, name)}.`, tone: 'private' };
    }
    case 'checked':
      return {
        text: `${name(beat.target)} — ${beat.isMafia ? 'МАФИЯ' : 'не мафия'}.`,
        tone: 'private',
      };
    case 'roleLearned':
      return {
        text: `${beat.byTeam ? 'Консильери узнал' : 'Вы узнали'}: ${name(beat.target)} — ${roleName(beat.role)}.`,
        tone: 'private',
      };
    case 'visitors':
      return {
        text:
          beat.visitors.length > 0
            ? `К игроку ${name(beat.target)} приходили: ${list(beat.visitors, name)}.`
            : `К игроку ${name(beat.target)} никто не приходил.`,
        tone: 'private',
      };
    case 'compared':
      return {
        text: `${list(beat.targets, name)} — ${beat.sameTeam ? 'в одной команде' : 'в разных командах'}.`,
        tone: 'private',
      };
    case 'lovers':
      return { text: `Купидон связал судьбы: ${list(beat.targets, name)}.`, tone: 'private' };
    case 'mafiaTarget':
      return { text: `Мафия выбрала: ${beat.target ? name(beat.target) : 'никого'}.`, tone: 'private' };
    case 'covered':
      return { text: `Адвокат прикрыл игрока ${name(beat.target)}.`, tone: 'private' };
    case 'poisoned':
      return { text: `Отравитель подсыпал яд игроку ${name(beat.target)}.`, tone: 'private' };
    case 'blessedBy':
      return { text: `${name(beat.target)} под вашим благословением на завтра.`, tone: 'private' };
    case 'scene': {
      if (beat.scene.role === null) {
        // «Скрытный»: только сам факт, без роли
        const anon = t.game.scenesAnon as Record<string, ((saved: boolean) => string) | undefined>;
        const fn = anon[beat.scene.ability] ?? t.game.scenesAnon.generic;
        return { text: fn(beat.scene.saved), tone: beat.scene.saved ? 'save' : 'private' };
      }
      const role = roleName(beat.scene.role);
      const scenes = t.game.scenes as Record<string, ((role: string, saved: boolean) => string) | undefined>;
      const fn = scenes[beat.scene.ability] ?? t.game.scenes.generic;
      return { text: fn(role, beat.scene.saved), tone: beat.scene.saved ? 'save' : 'private' };
    }
    case 'voteResult':
      return null; // рисуется отдельно: столбцы голосов
    case 'ballots':
      return null;
    case 'revote':
      return { text: t.game.evening.revote, tone: 'vote' };
    case 'noExecution':
      if (beat.mode === 'shield') {
        return {
          text:
            beat.reason === 'tie'
              ? 'Голоса снова разделились — бронежилет никому не достался.'
              : beat.reason === 'abstained'
                ? 'Большинство воздержалось — бронежилет никому не достался.'
                : 'Никто не голосовал — бронежилет никому не достался.',
          tone: 'vote',
        };
      }
      return {
        text:
          beat.reason === 'tie'
            ? t.game.evening.tie
            : beat.reason === 'abstained'
              ? t.game.evening.abstainedWin
              : beat.reason === 'amnesty'
                ? 'День амнистии: не набралось строгого большинства — казни нет.'
                : beat.reason === 'appeal'
                  ? 'Апелляция: перевес всего в 1 голос — приговор отменён.'
                  : t.game.evening.noVotes,
        tone: 'vote',
      };
    case 'cityEvent':
      return {
        text: `«${CITY_EVENTS[beat.eventId].name}»: ${describeCityEvent(beat.eventId, beat.targets, beat, name)}`,
        tone: 'private',
      };
    case 'shieldGranted':
      return {
        text: `${name(beat.target)} получает бронежилет на 1 ночь.`,
        tone: 'save',
      };
    case 'addressesSwapped':
      return {
        text: `В тумане перепутали адреса: ${list(beat.targets, name)}.`,
        tone: 'info',
      };
    case 'prevented':
      return { text: t.game.evening.blessed(name(beat.target)), tone: 'save' };
    case 'cancelled':
      return { text: t.game.evening.cancelled(name(beat.target)), tone: 'save' };
    case 'personalWin':
      return { text: t.game.evening.personalWin(name(beat.player), beat.role ? roleName(beat.role) : '?'), tone: 'win' };
    case 'gameEnded':
      return { text: t.outcomes[beat.result.outcome].title, tone: 'win' };
    default:
      return null;
  }
}
