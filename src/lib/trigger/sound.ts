/**
 * The "lock" sound when your cover's payout locks: synthesised here with Web Audio, no audio file and nothing
 * borrowed. A short latch click, a low thunk, then two soft bell partials (E6, then B6), about 0.7 s in all.
 *
 * Browsers refuse sound before the visitor has used the page (autoplay rules), so it plays only once a tap, click
 * or key press has happened here; before that the moment is silent. The mute setting is the visitor's
 * (./store `alertPrefs`).
 */

/** One voice of the sound: when it starts, how long it rings, what it is and how loud. */
export interface LockVoice {
  at: number;
  dur: number;
  type: "noise" | OscillatorType;
  /** Start and end frequency (Hz); a noise burst uses `from` as its band-pass centre. */
  from: number;
  to: number;
  gain: number;
}

/** The whole sound, as data (the unit test checks its length and level). */
export const LOCK_SOUND: readonly LockVoice[] = [
  { at: 0, dur: 0.03, type: "noise", from: 2600, to: 2600, gain: 0.22 },
  { at: 0.012, dur: 0.12, type: "sine", from: 190, to: 85, gain: 0.32 },
  { at: 0.09, dur: 0.5, type: "sine", from: 1318.5, to: 1318.5, gain: 0.11 },
  { at: 0.16, dur: 0.54, type: "sine", from: 1975.5, to: 1975.5, gain: 0.08 },
];

/** Seconds from the first voice to the end of the last. */
export const lockSoundLength = (voices: readonly LockVoice[] = LOCK_SOUND): number => Math.max(...voices.map((v) => v.at + v.dur));

type AudioCtor = typeof AudioContext;
let ctx: AudioContext | null = null;
let used = false;
let armed = false;

const audioCtor = (): AudioCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
};

/** True once the visitor has tapped, clicked or pressed a key on this page. */
export function hasUsedPage(): boolean {
  if (used) return true;
  const ua = typeof navigator !== "undefined" ? (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation : undefined;
  return Boolean(ua?.hasBeenActive);
}

/**
 * Listen for the visitor's first use of the page, and make the audio context then (inside the gesture, which is
 * when browsers let it start). Safe to call more than once.
 */
export function armSound(): void {
  if (armed || typeof window === "undefined") return;
  armed = true;
  const onUse = () => {
    used = true;
    try {
      const C = audioCtor();
      if (C && !ctx) ctx = new C();
      void ctx?.resume?.();
    } catch {
      // No audio on this browser: the moment stays silent.
    }
    window.removeEventListener("pointerdown", onUse, true);
    window.removeEventListener("keydown", onUse, true);
  };
  window.addEventListener("pointerdown", onUse, true);
  window.addEventListener("keydown", onUse, true);
}

/** Play the lock sound. Returns false (and plays nothing) before the visitor has used the page, or without audio. */
export function playLock(): boolean {
  if (!hasUsedPage()) return false;
  try {
    const C = audioCtor();
    if (!C) return false;
    ctx ??= new C();
    if (ctx.state === "suspended") void ctx.resume();
    const t0 = ctx.currentTime + 0.02;
    const out = ctx.createGain();
    out.gain.value = 0.9;
    out.connect(ctx.destination);
    for (const v of LOCK_SOUND) voice(ctx, out, v, t0);
    return true;
  } catch {
    return false;
  }
}

function voice(c: AudioContext, out: AudioNode, v: LockVoice, t0: number): void {
  const start = t0 + v.at;
  const end = start + v.dur;
  const g = c.createGain();
  // A 4 ms attack (no click from the step), then an exponential fall to silence.
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(v.gain, start + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  g.connect(out);
  if (v.type === "noise") {
    const len = Math.ceil(c.sampleRate * v.dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = v.from;
    bp.Q.value = 1.4;
    src.connect(bp).connect(g);
    src.start(start);
    src.stop(end);
    return;
  }
  const o = c.createOscillator();
  o.type = v.type;
  o.frequency.setValueAtTime(v.from, start);
  if (v.to !== v.from) o.frequency.exponentialRampToValueAtTime(v.to, end);
  o.connect(g);
  o.start(start);
  o.stop(end + 0.02);
}
