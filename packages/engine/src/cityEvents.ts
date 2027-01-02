/**
 * События города: 30 опциональных утренних модификаторов (выходят утром после ночи, с 1-го дня;
 * события с зависимостью от истории вроде архива голосования или слухов из морга срабатывают при наличии условий).
 * Каждый эффект применяется чисто к состоянию партии и рассылается публичным событием `cityEvent`
 * (без раскрытия секретных владельцев ролей).
 */
import { ALL, alivePlayers, emit, type Ctx } from './state';
import { ROLE_IDS, type PlayerId, type RoleId } from './types';

export const CITY_EVENT_IDS = [
  'pressLeak',
  'twoAlibi',
  'doorstepTracks',
  'lastNote',
  'openCourt',
  'doubleVerdict',
  'mandate',
  'amnesty',
  'curfew',
  'thickFog',
  'precinctReport',
  'threeSuspects',
  'voteArchive',
  'streetFootsteps',
  'twoVersions',
  'morgueRumors',
  'mayorShield',
  'dayImmunity',
  'jury',
  'appeal',
  'noAbstain',
  'headlineShield',
  'ghostVote',
  'fullMoon',
  'swappedAddresses',
  'truceNight',
  'volunteer',
  'mercyNight',
  'noVoteToday',
  'bounty',
] as const;

export type CityEventId = (typeof CITY_EVENT_IDS)[number];

export type CityEventCategory = 'info' | 'vote' | 'night';

export interface CityEventDef {
  id: CityEventId;
  /** Постоянный номер выпуска события (1..30). */
  issue: number;
  category: CityEventCategory;
  name: string;
  description: string;
}

const CITY_EVENT_SET: ReadonlySet<string> = new Set(CITY_EVENT_IDS);

export function isCityEventId(value: unknown): value is CityEventId {
  return typeof value === 'string' && CITY_EVENT_SET.has(value);
}

/** Постоянный номер газетного выпуска события (1..30). */
export function cityEventIssue(id: CityEventId): number {
  return CITY_EVENTS[id].issue;
}

const RAW_CITY_EVENTS: Record<CityEventId, Omit<CityEventDef, 'issue'>> = {
  pressLeak: {
    id: 'pressLeak',
    category: 'info',
    name: 'Утечка в прессе',
    description: 'Газета называет одну случайную роль, которая точно есть среди живых (без имени владельца).',
  },
  twoAlibi: {
    id: 'twoAlibi',
    category: 'info',
    name: 'Алиби на двоих',
    description: 'Названы двое живых игроков: как минимум один из них точно красный.',
  },
  doorstepTracks: {
    id: 'doorstepTracks',
    category: 'info',
    name: 'Следы под дверью',
    description: 'Сообщается про одного живого игрока: выходил ли он этой ночью из дома (без роли).',
  },
  lastNote: {
    id: 'lastNote',
    category: 'vote',
    name: 'Посмертная записка',
    description: 'Роль казнённого сегодня игрока обязательно раскроется всем, даже если вскрытие выключено.',
  },
  openCourt: {
    id: 'openCourt',
    category: 'vote',
    name: 'Открытый суд',
    description: 'Сегодня голосование становится открытым: все видят, кто за кого голосует.',
  },
  doubleVerdict: {
    id: 'doubleVerdict',
    category: 'vote',
    name: 'Двойной приговор',
    description: 'Если два лидера набрали поровну, переголосования нет — казнят сразу обоих.',
  },
  mandate: {
    id: 'mandate',
    category: 'vote',
    name: 'Народный мандат',
    description: 'Случайный живой игрок сегодня получает двойной голос на суде.',
  },
  amnesty: {
    id: 'amnesty',
    category: 'vote',
    name: 'День амнистии',
    description: 'Для казни сегодня нужно строгое большинство (больше половины живых), иначе никто не уходит.',
  },
  curfew: {
    id: 'curfew',
    category: 'vote',
    name: 'Комендантский час',
    description: 'Обсуждение сегодня ускорено вдвое (если таймер выключен — 35 секунд).',
  },
  thickFog: {
    id: 'thickFog',
    category: 'night',
    name: 'Густой туман',
    description: 'Ближайшей ночью причины смертей и публичные спасения скрыты от города.',
  },
  precinctReport: {
    id: 'precinctReport',
    category: 'info',
    name: 'Сводка из участка',
    description: 'Газета сообщает, сколько всего угроз осталось в живых (чёрные + маньяк + поджигатель).',
  },
  threeSuspects: {
    id: 'threeSuspects',
    category: 'info',
    name: 'Трое под подозрением',
    description: 'Полиция называет троих живых игроков: среди них точно есть хотя бы один не-красный.',
  },
  voteArchive: {
    id: 'voteArchive',
    category: 'info',
    name: 'Архив голосования',
    description: 'Газета сообщает, был ли хотя бы один чёрный среди голосовавших против последней казнённой цели.',
  },
  streetFootsteps: {
    id: 'streetFootsteps',
    category: 'info',
    name: 'Следы на мостовой',
    description: 'Объявляется общее число игроков, которые выходили из дома прошлой ночью (без имён).',
  },
  twoVersions: {
    id: 'twoVersions',
    category: 'info',
    name: 'Две версии следствия',
    description: 'Называются две роли: ровно одна из них точно есть среди живых, а второй нет.',
  },
  morgueRumors: {
    id: 'morgueRumors',
    category: 'info',
    name: 'Слухи из морга',
    description: 'Раскрывается роль одного случайного ранее погибшего игрока со скрытой ролью.',
  },
  mayorShield: {
    id: 'mayorShield',
    category: 'vote',
    name: 'Охрана мэрии',
    description: 'Вместо казни город сегодня голосует, кому выдать бронежилет (щит на 1 ночь).',
  },
  dayImmunity: {
    id: 'dayImmunity',
    category: 'vote',
    name: 'Иммунитет дня',
    description: 'Один случайный живой игрок сегодня неприкосновенен на дневном голосовании.',
  },
  jury: {
    id: 'jury',
    category: 'vote',
    name: 'Суд присяжных',
    description: 'Сегодня голосуют только случайные ~65% живых игроков (коллегия присяжных).',
  },
  appeal: {
    id: 'appeal',
    category: 'vote',
    name: 'Апелляция',
    description: 'Если лидер опережает второго кандидата всего на 1 голос, приговор отменяется.',
  },
  noAbstain: {
    id: 'noAbstain',
    category: 'vote',
    name: 'Без права на пас',
    description: 'Сегодня нельзя воздержаться: каждый голосующий обязан выбрать кандидата.',
  },
  headlineShield: {
    id: 'headlineShield',
    category: 'vote',
    name: 'Главная тема выпуска',
    description: 'Назван случайный живой игрок: если его не казнят сегодня, на ночь он получит щит.',
  },
  ghostVote: {
    id: 'ghostVote',
    category: 'vote',
    name: 'Голос призраков',
    description: 'Выбывшие игроки молча выбирают кандидата на телефоне: их лидер получает +1 голос на суде.',
  },
  fullMoon: {
    id: 'fullMoon',
    category: 'night',
    name: 'Полнолуние',
    description: 'Ближайшей ночью не работают блокировка Любовницы и прикрытие Адвоката.',
  },
  swappedAddresses: {
    id: 'swappedAddresses',
    category: 'night',
    name: 'Перепутанные адреса',
    description: 'Ближайшей ночью город тайно поменяет местами двух случайных игроков (даже для мафии!), а утром сообщит об этом.',
  },
  truceNight: {
    id: 'truceNight',
    category: 'night',
    name: 'Ночь перемирия',
    description: 'Ближайшей ночью никто не погибнет от ночных атак и яда; проверки и прочие эффекты сработают.',
  },
  volunteer: {
    id: 'volunteer',
    category: 'night',
    name: 'Доброволец полиции',
    description: 'Один случайный живой Мирный житель тайно получает разовую проверку Комиссара на эту ночь.',
  },
  mercyNight: {
    id: 'mercyNight',
    category: 'night',
    name: 'Ночь милосердия',
    description: 'Ближайшей ночью Доктор может лечить себя и повторять цель, Телохранитель — повторять цель.',
  },
  noVoteToday: {
    id: 'noVoteToday',
    category: 'vote',
    name: 'Подписка о невыезде',
    description: 'Один случайный живой игрок сегодня лишён права голоса (говорить можно).',
  },
  bounty: {
    id: 'bounty',
    category: 'vote',
    name: 'Премия за поимку',
    description: 'Если сегодня казнят чёрного, маньяка или поджигателя — завтра выйдет внеочередная утечка в прессе.',
  },
};

export const CITY_EVENTS: Record<CityEventId, CityEventDef> = Object.fromEntries(
  CITY_EVENT_IDS.map((id, idx) => [id, { ...RAW_CITY_EVENTS[id], issue: idx + 1 }]),
) as Record<CityEventId, CityEventDef>;

export const CITY_EVENT_LIST: CityEventDef[] = CITY_EVENT_IDS.map((id) => CITY_EVENTS[id]);

function pickPressLeakRole(ctx: Ctx): RoleId | null {
  const alive = alivePlayers(ctx.state);
  if (alive.length === 0) return null;
  const nonCiv = alive.filter((p) => p.role !== 'civilian');
  const pool = nonCiv.length > 0 ? nonCiv : alive;
  return ctx.rng.pick(pool).role;
}

/** Внеочередная «Утечка в прессе» (например, награда за «Премию за поимку»). */
export function emitBonusPressLeak(ctx: Ctx): boolean {
  const role = pickPressLeakRole(ctx);
  if (!role) return false;
  emit(ctx, 'cityEvent', {
    data: { eventId: 'pressLeak', role, bonus: true },
    visibility: ALL,
  });
  return true;
}

function isRoleEnabledInConfig(ctx: Ctx, role: RoleId): boolean {
  const comp = ctx.state.config.composition;
  if (comp.preset) return comp.preset.includes(role);
  const s = comp.roles[role];
  if (s?.enabled === false) return false;
  return s?.max === undefined || s.max === null || s.max > 0;
}

function twoVersionsAbsentPool(ctx: Ctx): RoleId[] {
  const aliveRoles = new Set(alivePlayers(ctx.state).map((p) => p.role));
  const comp = ctx.state.config.composition;
  if (comp.preset !== null) return ROLE_IDS.filter((r) => !aliveRoles.has(r));
  return ROLE_IDS.filter((r) => !aliveRoles.has(r) && isRoleEnabledInConfig(ctx, r));
}

function isEligible(ctx: Ctx, id: CityEventId, _lastNightVisitors: readonly PlayerId[]): boolean {
  const s = ctx.state;
  const rules = s.config.rules;
  const alive = alivePlayers(s);
  const dead = s.players.filter((p) => !p.alive);

  switch (id) {
    case 'pressLeak':
      return alive.length >= 2;
    case 'twoAlibi':
      return alive.length >= 2 && alive.some((p) => p.team === 'red');
    case 'doorstepTracks':
      return alive.length >= 2;
    case 'threeSuspects':
      return alive.length >= 6 && alive.some((p) => p.team !== 'red');
    case 'voteArchive':
      return Boolean(s.lastExecution);
    case 'twoVersions': {
      const aliveRoles = new Set(alive.map((p) => p.role));
      return aliveRoles.size > 0 && twoVersionsAbsentPool(ctx).length > 0;
    }
    case 'morgueRumors':
      return dead.some((p) => !p.revealed);
    case 'lastNote':
      return !rules.revealRoleOnDeath;
    case 'openCourt':
      return rules.votingMode !== 'open';
    case 'thickFog':
      return rules.revealDeathCause || rules.announceSaves;
    case 'fullMoon':
      return s.config.composition.preset !== null || isRoleEnabledInConfig(ctx, 'mistress') || isRoleEnabledInConfig(ctx, 'lawyer');
    case 'mercyNight':
      return s.config.composition.preset !== null || isRoleEnabledInConfig(ctx, 'doctor') || isRoleEnabledInConfig(ctx, 'bodyguard');
    case 'dayImmunity':
      return alive.length >= 3;
    case 'jury':
      return alive.length >= 5;
    case 'ghostVote':
      return dead.length >= 1 && !rules.deadSeeAllRoles;
    case 'swappedAddresses':
      return alive.length >= 2;
    case 'volunteer':
      return alive.some((p) => p.role === 'civilian');
    case 'noVoteToday':
      return alive.length >= 3;
    default:
      return true;
  }
}

function applyCityEvent(ctx: Ctx, id: CityEventId, lastNightVisitors: readonly PlayerId[]): void {
  const s = ctx.state;
  const day = s.day;
  const alive = alivePlayers(s);
  const dead = s.players.filter((p) => !p.alive);
  const nextNight = () => (s.nextNightEffects ??= {});

  switch (id) {
    case 'pressLeak': {
      const role = pickPressLeakRole(ctx);
      if (!role) return;
      emit(ctx, 'cityEvent', { data: { eventId: id, role }, visibility: ALL });
      return;
    }
    case 'twoAlibi': {
      const reds = alive.filter((p) => p.team === 'red');
      const oneRed = ctx.rng.pick(reds);
      const others = alive.filter((p) => p.id !== oneRed.id);
      const second = ctx.rng.pick(others);
      const pair = ctx.rng.shuffle([oneRed.id, second.id]);
      emit(ctx, 'cityEvent', { targets: pair, data: { eventId: id }, visibility: ALL });
      return;
    }
    case 'doorstepTracks': {
      const target = ctx.rng.pick(alive);
      const wentOut = lastNightVisitors.includes(target.id);
      emit(ctx, 'cityEvent', { targets: [target.id], data: { eventId: id, flag: wentOut }, visibility: ALL });
      return;
    }
    case 'lastNote':
      if (day) day.revealExecutedRole = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'openCourt':
      if (day) day.votingModeOverride = 'open';
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'doubleVerdict':
      if (day) day.doubleVerdict = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'mandate': {
      const target = ctx.rng.pick(alive);
      if (day) day.doubleVotePlayer = target.id;
      emit(ctx, 'cityEvent', { targets: [target.id], data: { eventId: id }, visibility: ALL });
      return;
    }
    case 'amnesty':
      if (day) day.strictMajority = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'curfew':
      if (day) day.curfew = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'thickFog':
      nextNight().thickFog = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'precinctReport': {
      const threats = alive.filter((p) => p.team === 'black' || p.role === 'maniac' || p.role === 'arsonist').length;
      emit(ctx, 'cityEvent', { data: { eventId: id, count: threats }, visibility: ALL });
      return;
    }
    case 'threeSuspects': {
      const nonReds = alive.filter((p) => p.team !== 'red');
      const one = ctx.rng.pick(nonReds);
      const rest = ctx.rng.shuffle(alive.filter((p) => p.id !== one.id)).slice(0, 2);
      const trio = ctx.rng.shuffle([one.id, ...rest.map((p) => p.id)]);
      emit(ctx, 'cityEvent', { targets: trio, data: { eventId: id }, visibility: ALL });
      return;
    }
    case 'voteArchive': {
      const last = s.lastExecution;
      if (!last) return;
      emit(ctx, 'cityEvent', {
        targets: [last.target],
        data: { eventId: id, flag: last.hadBlackVoter },
        visibility: ALL,
      });
      return;
    }
    case 'streetFootsteps': {
      const uniqueCount = new Set(lastNightVisitors).size;
      emit(ctx, 'cityEvent', { data: { eventId: id, count: uniqueCount }, visibility: ALL });
      return;
    }
    case 'twoVersions': {
      const aliveRoles = [...new Set(alive.map((p) => p.role))];
      const absentRoles = twoVersionsAbsentPool(ctx);
      if (absentRoles.length === 0) return;
      const nonCiv = aliveRoles.filter((r) => r !== 'civilian');
      const present = ctx.rng.pick(nonCiv.length > 0 ? nonCiv : aliveRoles);
      const absent = ctx.rng.pick(absentRoles);
      const pair = ctx.rng.shuffle([present, absent]) as [RoleId, RoleId];
      emit(ctx, 'cityEvent', { data: { eventId: id, roles: pair }, visibility: ALL });
      return;
    }
    case 'morgueRumors': {
      const hidden = dead.filter((p) => !p.revealed);
      const target = ctx.rng.pick(hidden);
      target.revealed = true;
      emit(ctx, 'cityEvent', { targets: [target.id], data: { eventId: id, role: target.role }, visibility: ALL });
      return;
    }
    case 'mayorShield':
      if (day) day.mode = 'shield';
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'dayImmunity': {
      const target = ctx.rng.pick(alive);
      if (day) day.immune = [target.id];
      emit(ctx, 'cityEvent', { targets: [target.id], data: { eventId: id }, visibility: ALL });
      return;
    }
    case 'jury': {
      const size = Math.max(3, Math.ceil(alive.length * 0.65));
      const picked = ctx.rng
        .shuffle(alive.map((p) => p.id))
        .slice(0, size);
      if (day) day.allowedVoters = picked;
      emit(ctx, 'cityEvent', { targets: picked, data: { eventId: id }, visibility: ALL });
      return;
    }
    case 'appeal':
      if (day) day.appeal = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'noAbstain':
      if (day) day.allowAbstain = false;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'headlineShield': {
      const target = ctx.rng.pick(alive);
      if (day) day.headlineTarget = target.id;
      emit(ctx, 'cityEvent', { targets: [target.id], data: { eventId: id }, visibility: ALL });
      return;
    }
    case 'ghostVote':
      if (day) {
        day.ghostVote = true;
        day.ghostVotes = {};
      }
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'fullMoon':
      nextNight().fullMoon = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'swappedAddresses':
      nextNight().swappedAddresses = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'truceNight':
      nextNight().truceNight = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'volunteer': {
      // конкретный живой Мирный житель выбирается при наступлении ночи (после дневной казни)
      nextNight().volunteer = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    }
    case 'mercyNight':
      nextNight().mercyNight = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
    case 'noVoteToday': {
      const target = ctx.rng.pick(alive);
      if (day) day.bannedVoter = target.id;
      emit(ctx, 'cityEvent', { targets: [target.id], data: { eventId: id }, visibility: ALL });
      return;
    }
    case 'bounty':
      if (day) day.bounty = true;
      emit(ctx, 'cityEvent', { data: { eventId: id }, visibility: ALL });
      return;
  }
}

/**
 * Проверить и применить утреннее событие города.
 * Вызывается в `startDay` сразу после `dayStarted`.
 */
export function triggerMorningCityEvent(ctx: Ctx, lastNightVisitors: readonly PlayerId[]): void {
  const s = ctx.state;
  let bonusLeakEmitted = false;
  if (s.pendingBonusLeak) {
    s.pendingBonusLeak = false;
    bonusLeakEmitted = emitBonusPressLeak(ctx);
  }

  const chance = s.config.rules.cityEventsChance ?? 0;
  if (chance <= 0) return;
  if (ctx.rng.next() * 100 >= chance) return;

  const disabled = new Set<CityEventId>(s.config.rules.disabledCityEvents ?? []);
  const eligible = CITY_EVENT_IDS.filter(
    (id) => !disabled.has(id) && !(bonusLeakEmitted && id === 'pressLeak') && isEligible(ctx, id, lastNightVisitors),
  );
  if (eligible.length === 0) return;

  const history = (s.cityEventsHistory ??= []);
  const unseen = eligible.filter((id) => !history.includes(id));
  const last = history[history.length - 1];
  const pool = unseen.length > 0 ? unseen : eligible.filter((id) => id !== last);
  const chosen = ctx.rng.pick(pool.length > 0 ? pool : eligible);

  history.push(chosen);
  if (s.day) s.day.cityEvent = chosen;
  applyCityEvent(ctx, chosen, lastNightVisitors);
}
