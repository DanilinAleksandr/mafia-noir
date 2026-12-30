/**
 * Звуки сцен. Своих аудиофайлов нет: каждый звук синтезируется один раз через Web Audio
 * (OfflineAudioContext) в AudioBuffer и проигрывается напрямую через общий AudioContext
 * (AudioBufferSourceNode + GainNode) — без Howler и без утечек blob: URL.
 * Модуль грузится вместе со сценами (лениво).
 */
import { getPrefs, subscribePrefs } from '../../settings/prefs';

const RATE = 22050;

type Synth = (ctx: OfflineAudioContext) => void;

function noiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 1234567;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = (seed / 0x7fffffff) * 2 - 1;
  }
  return buffer;
}

function envelope(param: AudioParam, at: number, attack: number, peak: number, release: number): void {
  param.setValueAtTime(0.0001, at);
  param.exponentialRampToValueAtTime(peak, at + attack);
  param.exponentialRampToValueAtTime(0.0001, at + attack + release);
}

function tone(
  ctx: OfflineAudioContext,
  type: OscillatorType,
  freq: number,
  at: number,
  attack: number,
  peak: number,
  release: number,
  endFreq?: number,
): void {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, at + attack + release);
  const gain = ctx.createGain();
  envelope(gain.gain, at, attack, peak, release);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + attack + release + 0.05);
}

function noise(
  ctx: OfflineAudioContext,
  at: number,
  duration: number,
  filter: BiquadFilterType,
  from: number,
  to: number,
  peak: number,
  attack = 0.01,
  q = 1,
): void {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, duration + 0.1);
  const bq = ctx.createBiquadFilter();
  bq.type = filter;
  bq.Q.value = q;
  bq.frequency.setValueAtTime(from, at);
  bq.frequency.exponentialRampToValueAtTime(to, at + duration);
  const gain = ctx.createGain();
  envelope(gain.gain, at, attack, peak, Math.max(0.02, duration - attack));
  src.connect(bq).connect(gain).connect(ctx.destination);
  src.start(at);
  src.stop(at + duration + 0.05);
}

const SYNTHS = {
  /** Карта срывается с колоды. */
  deal: { seconds: 0.3, synth: (c) => noise(c, 0, 0.22, 'lowpass', 2600, 700, 0.5, 0.005) },
  /** Полёт по дуге. */
  whoosh: { seconds: 0.6, synth: (c) => noise(c, 0, 0.5, 'bandpass', 350, 2600, 0.7, 0.18, 1.4) },
  /** Обратный полёт в колоду. */
  hide: { seconds: 0.55, synth: (c) => noise(c, 0, 0.45, 'bandpass', 2400, 380, 0.55, 0.06, 1.4) },
  /** Переворот карты: шлепок и низкий удар. */
  flip: {
    seconds: 0.3,
    synth: (c) => {
      noise(c, 0, 0.07, 'highpass', 3000, 1800, 0.6, 0.002);
      tone(c, 'sine', 140, 0, 0.004, 0.55, 0.18, 70);
    },
  },
  /** Раскрытие роли: звон с искрами. */
  reveal: {
    seconds: 1.8,
    synth: (c) => {
      [523.25, 783.99, 1046.5, 1567.98, 2093].forEach((f, i) => tone(c, 'sine', f, 0.02 * i, 0.01, 0.22 / (1 + i * 0.4), 1.4 - i * 0.15));
      tone(c, 'triangle', 261.63, 0, 0.02, 0.18, 1.2);
      noise(c, 0.02, 0.9, 'highpass', 6000, 9000, 0.12, 0.05);
    },
  },
  /** Тихий тик буквы. */
  tick: { seconds: 0.05, synth: (c) => tone(c, 'square', 2200, 0, 0.001, 0.05, 0.025) },
  /** Пробуждение: мягкий вдох. */
  wake: { seconds: 1.2, synth: (c) => noise(c, 0, 1.1, 'lowpass', 300, 1400, 0.25, 0.5) },
  /** Выстрел из-за кадра — мощный панч. */
  shot: {
    seconds: 0.85,
    synth: (c) => {
      noise(c, 0, 0.22, 'lowpass', 7200, 750, 1, 0.001);
      tone(c, 'sine', 135, 0, 0.002, 0.95, 0.45, 36);
      tone(c, 'triangle', 320, 0.01, 0.002, 0.45, 0.14, 90);
    },
  },
  /** Глухой удар: карта на стол, нож в дерево. */
  thud: { seconds: 0.4, synth: (c) => tone(c, 'sine', 120, 0, 0.004, 0.7, 0.3, 55) },
  /** Грохот: рояль, КАМАЗ, кирпич. */
  crash: {
    seconds: 1.2,
    synth: (c) => {
      noise(c, 0, 1, 'lowpass', 3000, 300, 0.9, 0.005);
      tone(c, 'sine', 70, 0, 0.005, 0.8, 0.8, 35);
    },
  },
  /** Мотор грузовика. */
  engine: { seconds: 1, synth: (c) => tone(c, 'sawtooth', 55, 0, 0.15, 0.25, 0.8, 80) },
  /** Взрыв. */
  explosion: {
    seconds: 1.8,
    synth: (c) => {
      noise(c, 0, 1.6, 'lowpass', 2400, 120, 1, 0.005);
      tone(c, 'sine', 60, 0, 0.01, 0.9, 1.4, 28);
    },
  },
  /** Яд: шипение и бульканье. */
  poison: {
    seconds: 1.3,
    synth: (c) => {
      noise(c, 0, 1.2, 'bandpass', 2400, 1200, 0.25, 0.3, 4);
      [0.1, 0.35, 0.6, 0.9].forEach((at) => tone(c, 'sine', 300, at, 0.01, 0.2, 0.1, 600));
    },
  },
  /** Хлопок: пластырь, поцелуй. */
  pop: { seconds: 0.2, synth: (c) => tone(c, 'sine', 700, 0, 0.002, 0.45, 0.1, 260) },
  /** Штамп. */
  stamp: {
    seconds: 0.4,
    synth: (c) => {
      tone(c, 'sine', 160, 0, 0.002, 0.8, 0.22, 70);
      noise(c, 0, 0.06, 'highpass', 2500, 1500, 0.4, 0.002);
    },
  },
  /** Лента. */
  tape: { seconds: 0.3, synth: (c) => noise(c, 0, 0.25, 'bandpass', 1200, 3200, 0.4, 0.01, 2) },
  /** Шелест бумаги. */
  paper: { seconds: 0.5, synth: (c) => noise(c, 0, 0.45, 'highpass', 1800, 4200, 0.3, 0.05) },
  /** Искры благословения. */
  sparkle: {
    seconds: 1.4,
    synth: (c) => [1318.5, 1760, 2093, 2637].forEach((f, i) => tone(c, 'sine', f, i * 0.08, 0.01, 0.12, 1)),
  },
  /** Рассвет: тёплый аккорд. */
  dawn: {
    seconds: 2.4,
    synth: (c) => [261.63, 329.63, 392, 523.25].forEach((f, i) => tone(c, 'triangle', f, i * 0.12, 0.6, 0.09, 1.6)),
  },
} satisfies Record<string, { seconds: number; synth: Synth }>;

export type SoundId = keyof typeof SYNTHS;

const cache = new Map<SoundId, Promise<AudioBuffer | null>>();

let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let mutedState = !getPrefs().sound;
let unlockBound = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (audioCtx && audioCtx.state === 'closed') {
    audioCtx = null;
    masterGain = null;
  }
  if (!audioCtx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = mutedState ? 0 : 1;
      masterGain.connect(audioCtx.destination);
    } catch {
      return null;
    }
  }
  if (audioCtx.state !== 'running') {
    void audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

function bindUnlock(): void {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const unlock = () => {
    if (audioCtx && audioCtx.state === 'running') return;
    getAudioContext();
  };
  const onVisibility = () => {
    if (!document.hidden && audioCtx && audioCtx.state !== 'running') {
      void audioCtx.resume().catch(() => undefined);
    }
  };
  // Не снимаем слушатели навсегда: на iOS Safari контекст переходит в 'interrupted' после блокировки/сворачивания
  window.addEventListener('pointerdown', unlock, { passive: true, capture: true });
  window.addEventListener('touchstart', unlock, { passive: true, capture: true });
  window.addEventListener('touchend', unlock, { passive: true, capture: true });
  window.addEventListener('click', unlock, { passive: true, capture: true });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
}

function load(id: SoundId): Promise<AudioBuffer | null> {
  let promise = cache.get(id);
  if (promise) return promise;
  promise = (async () => {
    if (typeof OfflineAudioContext === 'undefined') return null;
    const def = SYNTHS[id];
    const ctx = new OfflineAudioContext(1, Math.ceil(def.seconds * RATE), RATE);
    def.synth(ctx);
    return await ctx.startRendering();
  })().catch(() => {
    cache.delete(id);
    return null;
  });
  cache.set(id, promise);
  return promise;
}

function applyMute(muted: boolean): void {
  mutedState = muted;
  if (masterGain && audioCtx) {
    masterGain.gain.setValueAtTime(muted ? 0 : 1, audioCtx.currentTime);
  }
}

async function ensureRunning(ctx: AudioContext, timeoutMs = 150): Promise<boolean> {
  if (ctx.state === 'running') return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      ctx.resume().catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  return (ctx.state as AudioContextState) === 'running';
}

bindUnlock();
subscribePrefs(() => applyMute(!getPrefs().sound));

export const sfx = {
  /** Подготовить звуки заранее (при появлении сцены), чтобы первый звук не запаздывал. */
  preload(ids: SoundId[]): void {
    if (!getPrefs().sound) return;
    for (const id of ids) void load(id);
  },
  play(id: SoundId, options: { rate?: number; volume?: number } = {}): void {
    if (!getPrefs().sound) return;
    bindUnlock();
    // Создаём/пробуждаем AudioContext синхронно внутри user gesture (критично для iOS Safari)
    const syncCtx = getAudioContext();
    void load(id).then(async (buffer) => {
      if (!buffer || !getPrefs().sound || mutedState) return;
      const ctx = syncCtx ?? getAudioContext();
      if (!ctx || !masterGain) return;
      if (ctx.state !== 'running') {
        const running = await ensureRunning(ctx, 250);
        if (!running || !getPrefs().sound || mutedState) return;
      }
      try {
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        if (options.rate) src.playbackRate.value = options.rate;
        const gain = ctx.createGain();
        gain.gain.value = (options.volume ?? 0.8);
        src.connect(gain).connect(masterGain);
        src.start();
      } catch {
        // игнорируем ошибку воспроизведения в ограниченных окружениях
      }
    });
  },
  mute(muted: boolean): void {
    applyMute(muted);
  },
};
