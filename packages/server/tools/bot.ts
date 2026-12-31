/**
 * «Мозг» бота: по снимку партии и журналу событий решает, какое сообщение отправить.
 * Чистая функция без сети — используется и в интеграционных тестах, и в скрипте `npm run bots`.
 * Бот знает ровно то, что знает обычный клиент: свой снимок и свои события (без подглядывания).
 */
import type { AbilityOption, PlayerId, RoleId, ViewEvent } from '@mafia/engine';
import type { ClientMessage, GameSnapshot } from '@mafia/protocol';

/** Источник случайности: число в [0, 1). */
export type Random = () => number;

/** Простой воспроизводимый генератор (mulberry32) для ботов. */
export function seededRandom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: Random, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)] as T;
}

function shuffled<T>(random: Random, items: readonly T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

export interface BotMemory {
  /** Номер партии, к которой относится память. */
  matchId: number | null;
  /** Шаг, на котором бот уже отправил «готов». */
  readyStep: number;
  /** Круг, в котором бот-мафиози уже написал в чат. */
  chatRound: number;
  /** Шаг, на котором бот-хост уже открыл голосование. */
  voteStep: number;
  /** Последний обработанный id события. */
  processedEventId: number;
  /** Игроки, о которых бот точно (или по проверке) знает, что они мафия. */
  knownMafia: Set<PlayerId>;
  /** Проверенные/спасённые/мирные игроки, которым бот доверяет. */
  knownClean: Set<PlayerId>;
  /** Точно известные роли других игроков. */
  knownRoles: Map<PlayerId, RoleId>;
  /** Кого бот уже проверял/разведывал. */
  checked: Set<PlayerId>;
  /** Кого бот-поджигатель уже облил бензином. */
  doused: Set<PlayerId>;
  /** Оценка подозрительности (чем выше, тем вероятнее угроза). */
  suspicion: Map<PlayerId, number>;
  /** Гости игроков по ночам (раунд -> хозяин -> гости) для анализа слежки. */
  roundVisitors: Map<number, Map<PlayerId, PlayerId[]>>;
}

export function newBotMemory(): BotMemory {
  return {
    matchId: null,
    readyStep: -1,
    chatRound: 0,
    voteStep: -1,
    processedEventId: 0,
    knownMafia: new Set(),
    knownClean: new Set(),
    knownRoles: new Map(),
    checked: new Set(),
    doused: new Set(),
    suspicion: new Map(),
    roundVisitors: new Map(),
  };
}

export function resetBotMemory(memory: BotMemory): void {
  Object.assign(memory, newBotMemory());
}

/** Глубокая копия памяти бота (для проверочного просчёта хода без мутации). */
export function cloneBotMemory(memory: BotMemory): BotMemory {
  const roundVisitors = new Map<number, Map<PlayerId, PlayerId[]>>();
  for (const [round, hosts] of memory.roundVisitors) {
    const hostCopy = new Map<PlayerId, PlayerId[]>();
    for (const [host, guests] of hosts) hostCopy.set(host, [...guests]);
    roundVisitors.set(round, hostCopy);
  }
  return {
    matchId: memory.matchId,
    readyStep: memory.readyStep,
    chatRound: memory.chatRound,
    voteStep: memory.voteStep,
    processedEventId: memory.processedEventId,
    knownMafia: new Set(memory.knownMafia),
    knownClean: new Set(memory.knownClean),
    knownRoles: new Map(memory.knownRoles),
    checked: new Set(memory.checked),
    doused: new Set(memory.doused),
    suspicion: new Map(memory.suspicion),
    roundVisitors,
  };
}

const CHAT_LINES = ['кого берём?', 'берём активного', 'поддержу голос', 'аккуратнее днём', 'тихо, работаем'];

const RED_PRIORITY_ROLES: ReadonlySet<RoleId> = new Set([
  'commissioner',
  'doctor',
  'detective',
  'sniper',
  'bodyguard',
  'witch',
  'magician',
  'patrol',
  'priest',
]);

function addSuspicion(memory: BotMemory, id: PlayerId, delta: number): void {
  memory.suspicion.set(id, (memory.suspicion.get(id) ?? 0) + delta);
}

/** Прочитать новые собственные события и обновить дедукцию бота. */
function ingestEvents(game: GameSnapshot, memory: BotMemory, events: readonly ViewEvent[]): void {
  const lastEvent = events[events.length - 1];
  if (
    (game.matchId !== undefined && memory.matchId !== null && game.matchId !== memory.matchId) ||
    (lastEvent && lastEvent.id < memory.processedEventId)
  ) {
    resetBotMemory(memory);
  }
  if (game.matchId !== undefined) memory.matchId = game.matchId;
  const view = game.view;
  const me = view.you?.id ?? null;

  for (const p of view.players) {
    if (p.team === 'black') {
      memory.knownMafia.add(p.id);
      memory.knownClean.delete(p.id);
    } else if (p.team === 'red' && !memory.knownMafia.has(p.id)) {
      memory.knownClean.add(p.id);
    }
    if (p.role) memory.knownRoles.set(p.id, p.role);
    if (p.lover) memory.knownClean.add(p.id);
  }

  for (const event of events) {
    if (event.id <= memory.processedEventId) continue;
    memory.processedEventId = event.id;

    switch (event.type) {
      case 'gameStarted':
        memory.readyStep = -1;
        memory.chatRound = 0;
        memory.voteStep = -1;
        memory.knownMafia.clear();
        memory.knownClean.clear();
        memory.knownRoles.clear();
        memory.checked.clear();
        memory.doused.clear();
        memory.suspicion.clear();
        memory.roundVisitors.clear();
        for (const p of view.players) {
          if (p.team === 'black') memory.knownMafia.add(p.id);
          else if (p.team === 'red') memory.knownClean.add(p.id);
          if (p.role) memory.knownRoles.set(p.id, p.role);
        }
        break;
      case 'checked': {
        const target = event.targets[0];
        if (!target) break;
        memory.checked.add(target);
        if (event.data.isMafia) {
          memory.knownMafia.add(target);
          memory.knownClean.delete(target);
          addSuspicion(memory, target, 10);
        } else {
          memory.knownClean.add(target);
          addSuspicion(memory, target, -5);
        }
        break;
      }
      case 'roleLearned': {
        const target = event.targets[0];
        const role = event.data.role;
        if (!target || !role) break;
        memory.checked.add(target);
        memory.knownRoles.set(target, role);
        const vp = view.players.find((p) => p.id === target);
        if (vp?.team === 'black' || role === 'mafia' || role === 'don' || role === 'lawyer' || role === 'blackmailer' || role === 'consigliere' || role === 'poisoner') {
          memory.knownMafia.add(target);
          memory.knownClean.delete(target);
          addSuspicion(memory, target, 10);
        } else if (role === 'maniac' || role === 'arsonist') {
          memory.knownMafia.add(target); // для города тоже приоритетная цель на казнь
          memory.knownClean.delete(target);
          addSuspicion(memory, target, 10);
        } else if (role === 'jester' || role === 'bomber') {
          addSuspicion(memory, target, -3);
        } else {
          memory.knownClean.add(target);
          addSuspicion(memory, target, -5);
        }
        break;
      }
      case 'saved': {
        const target = event.targets[0];
        if (!event.redacted && target && me && event.actors.includes(me)) {
          memory.knownClean.add(target);
          addSuspicion(memory, target, -3);
        }
        break;
      }
      case 'doused':
        for (const id of event.targets) memory.doused.add(id);
        break;
      case 'ignited':
        memory.doused.clear();
        break;
      case 'visitorsSeen': {
        const host = event.targets[0];
        if (!host) break;
        let byHost = memory.roundVisitors.get(event.round);
        if (!byHost) {
          byHost = new Map();
          memory.roundVisitors.set(event.round, byHost);
        }
        byHost.set(host, [...(event.data.visitors ?? [])]);
        break;
      }
      case 'death': {
        const victim = event.targets[0];
        if (!victim) break;
        const visitors = memory.roundVisitors.get(event.round)?.get(victim);
        if (visitors) {
          for (const guest of visitors) addSuspicion(memory, guest, 3);
        }
        break;
      }
      case 'teamsCompared': {
        const [a, b] = event.targets;
        if (!a || !b || event.data.sameTeam === undefined) break;
        if (event.data.sameTeam) {
          if (memory.knownMafia.has(a)) {
            memory.knownMafia.add(b);
            memory.knownClean.delete(b);
          } else if (memory.knownMafia.has(b)) {
            memory.knownMafia.add(a);
            memory.knownClean.delete(a);
          } else if (memory.knownClean.has(a)) memory.knownClean.add(b);
          else if (memory.knownClean.has(b)) memory.knownClean.add(a);
        } else {
          if (memory.knownClean.has(a)) addSuspicion(memory, b, 2);
          else if (memory.knownClean.has(b)) addSuspicion(memory, a, 2);
        }
        break;
      }
      case 'cityEvent': {
        if (event.data.eventId === 'twoAlibi' && event.targets.length === 2) {
          const [a, b] = event.targets as [PlayerId, PlayerId];
          if (memory.knownMafia.has(a) && !memory.knownMafia.has(b)) memory.knownClean.add(b);
          else if (memory.knownMafia.has(b) && !memory.knownMafia.has(a)) memory.knownClean.add(a);
        } else if (event.data.eventId === 'threeSuspects') {
          for (const id of event.targets) {
            if (!memory.knownClean.has(id)) addSuspicion(memory, id, 1.5);
          }
        }
        break;
      }
      default:
        break;
    }
  }
}

function scoreMax(random: Random, ids: readonly PlayerId[], score: (id: PlayerId) => number): PlayerId {
  let best = ids[0] as PlayerId;
  let bestScore = -Infinity;
  for (const id of shuffled(random, ids)) {
    const val = score(id);
    if (val > bestScore) {
      bestScore = val;
      best = id;
    }
  }
  return best;
}

function pickAbilityMove(game: GameSnapshot, memory: BotMemory, random: Random, options: AbilityOption[]): ClientMessage {
  const view = game.view;
  const me = view.you!;
  const isLover = (id: PlayerId): boolean => view.players.find((p) => p.id === id)?.lover ?? false;
  const isJester = (id: PlayerId): boolean => {
    const role = memory.knownRoles.get(id);
    return role === 'jester' || role === 'bomber';
  };
  const truce = Boolean(view.night?.cityEvents?.includes('truceNight'));

  // Поджигатель: сжигает, если облиты ≥ 2 живых или облиты почти все остальные живые (не в ночь перемирия)
  if (me.role === 'arsonist') {
    const ignite = options.find((o) => o.id === 'ignite');
    const douse = options.find((o) => o.id === 'douse');
    const aliveOthers = view.players.filter((p) => p.alive && p.id !== me.id).length;
    const aliveDoused = [...memory.doused].filter((id) => id !== me.id && view.players.some((p) => p.alive && p.id === id));
    if (!truce && ignite && (aliveDoused.length >= 2 || (aliveDoused.length >= 1 && aliveOthers <= 2))) {
      return { t: 'night', action: { kind: 'ability', ability: 'ignite', targets: [me.id] } };
    }
    if (douse && douse.candidates.length > 0) {
      const target = scoreMax(random, douse.candidates, (id) => (isLover(id) ? -10 : 0) + (isJester(id) ? -2 : 1));
      return { t: 'night', action: { kind: 'ability', ability: 'douse', targets: [target] } };
    }
    if (truce) return { t: 'night', action: { kind: 'pass' } };
  }

  // Ведьма: в ночь перемирия не тратит одноразовые зелья; яд при наличии известного врага, зелье спасения со 2-й ночи на проверенного
  if (me.role === 'witch') {
    if (truce) return { t: 'night', action: { kind: 'pass' } };
    const killOpt = options.find((o) => o.id === 'potionKill');
    const healOpt = options.find((o) => o.id === 'potionHeal');
    if (killOpt) {
      const knownEnemy = killOpt.candidates.find((id) => memory.knownMafia.has(id) && !isLover(id));
      if (knownEnemy) {
        return { t: 'night', action: { kind: 'ability', ability: 'potionKill', targets: [knownEnemy] } };
      }
    }
    if (healOpt && view.round >= 2) {
      const clean = healOpt.candidates.filter((id) => memory.knownClean.has(id) && !memory.knownMafia.has(id));
      if (clean.length > 0) {
        return { t: 'night', action: { kind: 'ability', ability: 'potionHeal', targets: [pick(random, clean)] } };
      }
      if (random() < 0.35) {
        return { t: 'night', action: { kind: 'ability', ability: 'potionHeal', targets: [pick(random, healOpt.candidates)] } };
      }
    }
    if (killOpt && view.round >= 3) {
      const suspect = scoreMax(random, killOpt.candidates, (id) => (memory.knownClean.has(id) || isLover(id) ? -10 : memory.suspicion.get(id) ?? 0));
      if ((memory.suspicion.get(suspect) ?? 0) >= 2) {
        return { t: 'night', action: { kind: 'ability', ability: 'potionKill', targets: [suspect] } };
      }
    }
    return { t: 'night', action: { kind: 'pass' } };
  }

  // Снайпер: в ночь перемирия и в 1-ю ночь не стреляет вслепую; стреляет в известную мафию или самого подозрительного
  if (me.role === 'sniper') {
    if (truce) return { t: 'night', action: { kind: 'pass' } };
    const snipe = options.find((o) => o.id === 'snipe');
    if (!snipe || snipe.candidates.length === 0) return { t: 'night', action: { kind: 'pass' } };
    const knownEnemy = snipe.candidates.find((id) => memory.knownMafia.has(id) && !isLover(id));
    if (knownEnemy) {
      return { t: 'night', action: { kind: 'ability', ability: 'snipe', targets: [knownEnemy] } };
    }
    if (view.round === 1) return { t: 'night', action: { kind: 'pass' } };
    const best = scoreMax(random, snipe.candidates, (id) =>
      memory.knownClean.has(id) || isLover(id) ? -100 : memory.suspicion.get(id) ?? 0,
    );
    const aliveCount = view.players.filter((p) => p.alive).length;
    if ((memory.suspicion.get(best) ?? 0) >= 2 || aliveCount <= 5) {
      return { t: 'night', action: { kind: 'ability', ability: 'snipe', targets: [best] } };
    }
    return { t: 'night', action: { kind: 'pass' } };
  }

  // Фокусник: меняет местами себя/чистого с мафией/подозрительным
  if (me.role === 'magician') {
    const swap = options.find((o) => o.id === 'swap');
    if (swap && swap.candidates.length >= 2) {
      const targetA = scoreMax(random, swap.candidates, (id) =>
        id === me.id ? 6 : memory.knownClean.has(id) ? 5 : memory.knownMafia.has(id) ? -5 : 0,
      );
      const rest = swap.candidates.filter((id) => id !== targetA);
      const targetB = scoreMax(random, rest, (id) =>
        memory.knownMafia.has(id) ? 10 : (memory.suspicion.get(id) ?? 0) - (memory.knownClean.has(id) ? 5 : 0),
      );
      return { t: 'night', action: { kind: 'ability', ability: 'swap', targets: [targetA, targetB] } };
    }
  }

  const opt = options[0];
  if (!opt) return { t: 'night', action: { kind: 'pass' } };

  // Информационные роли: не проверять уже проверенных
  if (opt.id === 'check' || opt.id === 'investigate' || opt.id === 'scout') {
    const unchecked = opt.candidates.filter((id) => !memory.checked.has(id) && !memory.knownRoles.has(id) && !memory.knownMafia.has(id));
    const pool = unchecked.length > 0 ? unchecked : opt.candidates;
    if (opt.id === 'investigate' && pool.length === 0) return { t: 'night', action: { kind: 'pass' } };
    const target = scoreMax(random, pool, (id) => (memory.suspicion.get(id) ?? 0) + random());
    return { t: 'night', action: { kind: 'ability', ability: opt.id, targets: [target] } };
  }

  // Защитные роли: предпочитать известных мирных, не лечить мафию
  if (opt.id === 'heal' || opt.id === 'guard' || opt.id === 'bless') {
    const safePool = opt.candidates.filter((id) => !memory.knownMafia.has(id));
    const pool = safePool.length > 0 ? safePool : opt.candidates;
    const target = scoreMax(random, pool, (id) =>
      (memory.knownClean.has(id) ? 5 : 0) + (id === me.id ? 2 : 0) - (memory.suspicion.get(id) ?? 0),
    );
    return { t: 'night', action: { kind: 'ability', ability: opt.id, targets: [target] } };
  }

  // Отравитель: травит красного (желательно важного), стараясь не совпасть с текущей целью мафии
  if (opt.id === 'poison') {
    const teamTargets = new Set(Object.values(view.night?.teamVotes ?? {}).filter(Boolean));
    const target = scoreMax(random, opt.candidates, (id) => {
      const role = memory.knownRoles.get(id);
      const priority = role && RED_PRIORITY_ROLES.has(role) ? 6 : 1;
      const duplicatePenalty = teamTargets.has(id) ? -4 : 0;
      const jesterPenalty = isJester(id) ? -3 : 0;
      return priority + duplicatePenalty + jesterPenalty;
    });
    return { t: 'night', action: { kind: 'ability', ability: 'poison', targets: [target] } };
  }

  // По умолчанию для остальных способностей (Патрульный, Бомж, Журналист, Купидон, Маньяк, Любовница, Адвокат, Шантажист)
  if (opt.targets === 2) {
    const sorted = shuffled(random, opt.candidates).sort(
      (a, b) => (memory.suspicion.get(b) ?? 0) - (memory.suspicion.get(a) ?? 0),
    );
    return { t: 'night', action: { kind: 'ability', ability: opt.id, targets: sorted.slice(0, 2) } };
  }

  if (opt.id === 'kill') {
    const target = scoreMax(random, opt.candidates, (id) =>
      (isLover(id) ? -50 : 0) + (isJester(id) ? -5 : 0) + (memory.suspicion.get(id) ?? 0) * 0.5 + random(),
    );
    return { t: 'night', action: { kind: 'ability', ability: opt.id, targets: [target] } };
  }

  const target = scoreMax(random, opt.candidates, (id) => {
    if (me.team === 'black' && opt.id === 'silence') {
      return isLover(id) ? -10 : memory.knownRoles.get(id) === 'commissioner' ? 5 : 1 + random();
    }
    if (opt.id === 'block') {
      return (memory.knownMafia.has(id) ? 6 : 0) + (memory.suspicion.get(id) ?? 0) + random();
    }
    return random();
  });
  return { t: 'night', action: { kind: 'ability', ability: opt.id, targets: [target] } };
}

const isMafiaAlly = (p: { ally?: boolean; team: string | null }): boolean => p.ally ?? p.team === 'black';

function pickMafiaVote(game: GameSnapshot, memory: BotMemory, random: Random, candidates: readonly PlayerId[]): PlayerId | null {
  if (candidates.length === 0) return null;
  const view = game.view;
  const me = view.you?.id ?? null;
  const teamVotes = view.night?.teamVotes ?? {};
  const aliveBlack = view.players
    .filter((p) => p.alive && isMafiaAlly(p))
    .sort((a, b) => a.seat - b.seat);

  // 1. Если Дон уже проголосовал за допустимую цель — поддерживаем Дона (детерминированно)
  const don = aliveBlack.find((p) => p.role === 'don');
  if (don && teamVotes[don.id] !== undefined) {
    const donTarget = teamVotes[don.id]!;
    if (donTarget === null || candidates.includes(donTarget)) return donTarget;
  }

  // 2. Иначе если кто-то из мафии уже проголосовал — выбираем самую популярную цель, при равенстве — самого младшего по месту
  const votedBlack = aliveBlack.filter((p) => teamVotes[p.id] !== undefined && p.id !== me);
  if (votedBlack.length > 0) {
    const firstSeatByTarget = new Map<PlayerId | null, number>();
    const tally = new Map<PlayerId | null, number>();
    for (const voter of aliveBlack) {
      if (teamVotes[voter.id] === undefined) continue;
      const target = teamVotes[voter.id]!;
      if (target !== null && !candidates.includes(target)) continue;
      tally.set(target, (tally.get(target) ?? 0) + 1);
      if (!firstSeatByTarget.has(target)) firstSeatByTarget.set(target, voter.seat);
    }
    if (tally.size > 0) {
      return [...tally.entries()].sort(
        (a, b) => b[1] - a[1] || (firstSeatByTarget.get(a[0]) ?? 999) - (firstSeatByTarget.get(b[0]) ?? 999),
      )[0]![0];
    }
  }

  // 3. Выбираем наиболее опасную для мафии цель (избегаем влюблённых, уже отравленных и известных Шутов/Подрывников)
  const poisoned = new Set(view.night?.poisonedTargets ?? []);
  return scoreMax(random, candidates, (id) => {
    const vp = view.players.find((p) => p.id === id);
    if (vp?.lover) return -50;
    const poisonPenalty = poisoned.has(id) ? -25 : 0;
    const role = memory.knownRoles.get(id);
    if (role && RED_PRIORITY_ROLES.has(role)) return 10 + poisonPenalty;
    if (role === 'jester' || role === 'bomber' || role === 'survivor') return -3 + poisonPenalty;
    return random() + poisonPenalty;
  });
}

function pickDayVote(game: GameSnapshot, memory: BotMemory, random: Random, candidates: readonly PlayerId[]): PlayerId | null {
  if (candidates.length === 0) return null;
  const view = game.view;
  const me = view.you!;

  // «Охрана мэрии»: голосуем за выдачу бронежилета, а не за казнь
  if (view.day?.mode === 'shield') {
    if (me.team === 'black') {
      const mates = candidates.filter((id) => {
        const vp = view.players.find((p) => p.id === id);
        return vp ? isMafiaAlly(vp) : false;
      });
      if (mates.length > 0) return pick(random, mates);
      const nonComm = candidates.filter((id) => memory.knownRoles.get(id) !== 'commissioner');
      return pick(random, nonComm.length > 0 ? nonComm : candidates);
    }
    if (me.team === 'neutral') {
      const safe = candidates.filter((id) => !memory.knownMafia.has(id));
      const pool = safe.length > 0 ? safe : candidates;
      return scoreMax(random, pool, (id) => (view.players.find((p) => p.id === id)?.lover ? 20 : 0) + random());
    }
    return scoreMax(random, candidates, (id) => {
      const vp = view.players.find((p) => p.id === id);
      if (memory.knownMafia.has(id)) return -100;
      const role = memory.knownRoles.get(id);
      const keyBonus = role && RED_PRIORITY_ROLES.has(role) ? 10 : 0;
      const cleanBonus = memory.knownClean.has(id) ? 8 : 0;
      const loverBonus = vp?.lover ? 15 : 0;
      return keyBonus + cleanBonus + loverBonus - (memory.suspicion.get(id) ?? 0) + random();
    });
  }

  // Любовники никогда не голосуют друг против друга; известного Шута тоже берегут
  const safeScore = (id: PlayerId): number => {
    const vp = view.players.find((p) => p.id === id);
    const loverPenalty = vp?.lover ? -100 : 0;
    const role = memory.knownRoles.get(id);
    const jesterPenalty = role === 'jester' || role === 'bomber' ? -20 : 0;
    return loverPenalty + jesterPenalty;
  };

  if (me.team === 'black') {
    const nonBlack = candidates.filter((id) => {
      const vp = view.players.find((p) => p.id === id);
      return !vp || !isMafiaAlly(vp);
    });
    const pool = nonBlack.length > 0 ? nonBlack : candidates;
    // в открытом голосовании поддерживаем голос напарника
    const ballots = view.day?.ballots ?? {};
    for (const p of view.players) {
      if (p.alive && isMafiaAlly(p) && ballots[p.id] && pool.includes(ballots[p.id] as PlayerId)) {
        return ballots[p.id] as PlayerId;
      }
    }
    return scoreMax(random, pool, (id) => safeScore(id) + (memory.knownRoles.get(id) === 'commissioner' ? 5 : 0) + random());
  }

  if (me.role === 'arsonist') {
    // Поджигатель старается голосовать в необлитых, чтобы не сжечь свои уже облитые цели на казни
    return scoreMax(random, candidates, (id) => safeScore(id) + (memory.doused.has(id) ? -3 : 2) + random());
  }

  if (me.team === 'neutral') {
    return random() < 0.85 ? scoreMax(random, candidates, (id) => safeScore(id) + random()) : null;
  }

  // Красная команда: точное знание мафии -> максимальное подозрение -> случайность
  const knownEnemy = candidates.find((id) => memory.knownMafia.has(id) && !(view.players.find((p) => p.id === id)?.lover));
  if (knownEnemy) return knownEnemy;

  const nonClean = candidates.filter((id) => !memory.knownClean.has(id));
  const pool = nonClean.length > 0 ? nonClean : candidates;
  if (pool.length === 0 || (view.round === 1 && random() < 0.15)) return null;

  return scoreMax(random, pool, (id) => safeScore(id) + (memory.suspicion.get(id) ?? 0) + random());
}

/**
 * Следующее сообщение бота или null, если сейчас от него ничего не требуется.
 * После отправки сообщения функцию вызывают снова — уже с новым снимком.
 */
export function botMove(
  game: GameSnapshot,
  memory: BotMemory,
  random: Random,
  options: { isHost?: boolean; events?: readonly ViewEvent[] } = {},
): ClientMessage | null {
  if (options.events) ingestEvents(game, memory, options.events);
  const view = game.view;

  // обсуждение днём: голосование открывает хост
  if (game.stage === 'discussion') {
    if (!options.isHost || memory.voteStep === game.step) return null;
    memory.voteStep = game.step;
    return { t: 'advance', step: game.step };
  }

  // утро и вечер: клиент «досмотрел» итоги ночи или приговор
  if (game.stage === 'morning' || game.stage === 'evening') {
    if (memory.readyStep === game.step) return null;
    memory.readyStep = game.step;
    return { t: 'ready', step: game.step };
  }

  // решение ждут именно от нас
  if (game.stage === 'decision') {
    const decision = view.decision;
    if (!decision) return null;
    if (decision.kind === 'hunterShot') {
      if (decision.options.length === 0) return { t: 'decision', decision: { kind: 'hunterShot', target: null } };
      const enemy = decision.options.find((id) => memory.knownMafia.has(id));
      if (enemy) return { t: 'decision', decision: { kind: 'hunterShot', target: enemy } };
      const best = scoreMax(random, decision.options, (id) => {
        const vp = view.players.find((p) => p.id === id);
        if (vp?.lover || memory.knownClean.has(id)) return -50;
        return (memory.suspicion.get(id) ?? 0) + random();
      });
      return { t: 'decision', decision: { kind: 'hunterShot', target: best } };
    }
    if (decision.kind === 'bomberBlast') {
      const target = scoreMax(random, decision.options, (id) => (view.players.find((p) => p.id === id)?.lover ? -50 : random()));
      return { t: 'decision', decision: { kind: 'bomberBlast', target } };
    }
    // Судья отменяет казнь, если среди приговорённых есть возлюбленный или проверенный мирный (без известной мафии)
    const targets =
      decision.condemnedList && decision.condemnedList.length > 0
        ? decision.condemnedList
        : decision.condemned
          ? [decision.condemned]
          : [];
    const hasLover = targets.some((id) => Boolean(view.players.find((p) => p.id === id)?.lover));
    const hasKnownEnemy = targets.some((id) => memory.knownMafia.has(id));
    const hasKnownClean = targets.some((id) => !memory.knownMafia.has(id) && memory.knownClean.has(id));
    return { t: 'decision', decision: { kind: 'judgeVeto', veto: hasLover || (hasKnownClean && !hasKnownEnemy) } };
  }

  if (game.stage === 'day' && view.day) {
    if (!view.you || !view.day.canVote || view.day.myVote !== undefined) return null;
    const immune = new Set(view.day.immune ?? []);
    const pool = (view.day.candidates ?? view.players.filter((p) => p.alive).map((p) => p.id)).filter(
      (id) => id !== view.you?.id && !immune.has(id),
    );
    if (view.day.isGhostVoter) {
      if (pool.length === 0) return { t: 'vote', target: null };
      const shieldMode = view.day.mode === 'shield';
      let target: PlayerId;
      if (view.you?.team === 'black') {
        const blackPool = pool.filter((id) => {
          const vp = view.players.find((p) => p.id === id);
          return vp ? isMafiaAlly(vp) : false;
        });
        const nonBlackPool = pool.filter((id) => {
          const vp = view.players.find((p) => p.id === id);
          return !vp || !isMafiaAlly(vp);
        });
        target = shieldMode
          ? pick(random, blackPool.length > 0 ? blackPool : pool)
          : pick(random, nonBlackPool.length > 0 ? nonBlackPool : pool);
      } else {
        target = pickDayVote(game, memory, random, pool) ?? pick(random, pool);
      }
      return { t: 'vote', target };
    }
    const chosen = pickDayVote(game, memory, random, pool);
    if (chosen === null && view.day.allowAbstain === false && pool.length > 0) {
      return { t: 'vote', target: pick(random, pool) };
    }
    return { t: 'vote', target: chosen };
  }

  if (!view.you || !view.you.alive) return null;

  if (game.stage === 'night' && view.night) {
    const { options: nightOpts, submitted } = view.night;
    if (!nightOpts) return null;
    // мафия иногда переговаривается в ночном чате (не чаще раза за ночь)
    if (view.you.team === 'black' && memory.chatRound !== view.round && random() < 0.35) {
      memory.chatRound = view.round;
      return { t: 'chat', text: pick(random, CHAT_LINES) };
    }
    // Одинокий Консильери выбирает что-то одно: убить или разведать (предпочитаем убийство)
    const aliveBlackList = view.players.filter((p) => p.alive && isMafiaAlly(p));
    if (
      view.you.role === 'consigliere' &&
      aliveBlackList.length === 1 &&
      nightOpts.mafiaVote &&
      nightOpts.abilities.some((a) => a.id === 'scout')
    ) {
      if (submitted.mafiaVote === undefined && submitted.ability === undefined) {
        const desired = pickMafiaVote(game, memory, random, nightOpts.mafiaVote.candidates);
        return { t: 'night', action: { kind: 'mafiaVote', target: desired, confirm: true } };
      }
      return null;
    }
    if (nightOpts.abilities.length > 0 && submitted.ability === undefined) {
      return pickAbilityMove(game, memory, random, nightOpts.abilities);
    }
    if (nightOpts.mafiaVote) {
      const aliveBlack = view.players
        .filter((p) => p.alive && isMafiaAlly(p))
        .sort((a, b) => a.seat - b.seat);
      const desired = pickMafiaVote(game, memory, random, nightOpts.mafiaVote.candidates);
      if (aliveBlack.length < 2) {
        if (submitted.mafiaVote === undefined || Boolean(submitted.mafiaDraft)) {
          return { t: 'night', action: { kind: 'mafiaVote', target: desired, confirm: true } };
        }
      } else {
        const teamVotes = view.night.teamVotes ?? {};
        const teamConfirmed = new Set(view.night.teamConfirmed ?? []);
        const isValid = (id: PlayerId | null | undefined): id is PlayerId | null =>
          id === null || (typeof id === 'string' && nightOpts.mafiaVote!.candidates.includes(id));

        if (teamConfirmed.size > 0) {
          const confirmedMate = aliveBlack.find((p) => teamConfirmed.has(p.id) && isValid(teamVotes[p.id]));
          if (confirmedMate) {
            const confirmedTarget = teamVotes[confirmedMate.id]!;
            if (submitted.mafiaVote !== confirmedTarget || Boolean(submitted.mafiaDraft)) {
              return { t: 'night', action: { kind: 'mafiaVote', target: confirmedTarget, confirm: true } };
            }
          } else if (submitted.mafiaVote === undefined || Boolean(submitted.mafiaDraft)) {
            return { t: 'night', action: { kind: 'mafiaVote', target: desired, confirm: true } };
          }
        } else {
          // никто ещё не подтвердил (либо живой напарник предложил жёлтый черновик и сбросил подтверждения)
          const proposer =
            aliveBlack.find(
              (p) =>
                p.id !== view.you!.id &&
                isValid(teamVotes[p.id]) &&
                (submitted.mafiaVote === undefined || teamVotes[p.id] !== submitted.mafiaVote),
            ) ?? aliveBlack.find((p) => p.id !== view.you!.id && isValid(teamVotes[p.id]));
          if (proposer && (submitted.mafiaVote === undefined || Boolean(submitted.mafiaDraft))) {
            return { t: 'night', action: { kind: 'mafiaVote', target: teamVotes[proposer.id]!, confirm: true } };
          }
          if (submitted.mafiaVote === undefined || Boolean(submitted.mafiaDraft)) {
            return { t: 'night', action: { kind: 'mafiaVote', target: desired, confirm: true } };
          }
        }
      }
    }
    // «пустой» ход: делать нечего, но ход сделать нужно
    if (nightOpts.abilities.length === 0 && !nightOpts.mafiaVote && submitted.ability === undefined) {
      return { t: 'night', action: { kind: 'pass' } };
    }
    return null;
  }

  return null;
}
