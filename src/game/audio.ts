// Tiny chiptune-style SFX synthesized with WebAudio (no asset files).
let ctx: AudioContext | null = null;
let muted = false;

function ac() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

export function setMuted(m: boolean) {
  muted = m;
}
export const isMuted = () => muted;

function tone(freq: number, dur: number, type: OscillatorType, vol = 0.08, slide = 0) {
  if (muted) return;
  try {
    const a = ac();
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, a.currentTime);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), a.currentTime + dur);
    g.gain.setValueAtTime(vol, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    o.connect(g).connect(a.destination);
    o.start();
    o.stop(a.currentTime + dur);
  } catch {
    /* audio blocked until user gesture */
  }
}

function noise(dur: number, vol = 0.12) {
  if (muted) return;
  try {
    const a = ac();
    const buf = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
    const s = a.createBufferSource();
    const g = a.createGain();
    g.gain.value = vol;
    s.buffer = buf;
    s.connect(g).connect(a.destination);
    s.start();
  } catch {
    /* ignore */
  }
}

export const sfx = {
  jump: () => tone(420, 0.12, 'square', 0.04, 300),
  land: () => tone(120, 0.05, 'triangle', 0.05),
  shoot: () => tone(880, 0.08, 'square', 0.03, -500),
  boom: () => { noise(0.45, 0.2); tone(90, 0.35, 'sawtooth', 0.08, -60); },
  die: () => tone(500, 0.35, 'square', 0.06, -420),
  spawn: () => { tone(520, 0.08, 'square', 0.04); setTimeout(() => tone(780, 0.1, 'square', 0.04), 70); },
  mod: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.14, 'square', 0.05), i * 80)),
  tick: () => tone(660, 0.06, 'square', 0.04),
  go: () => tone(990, 0.25, 'square', 0.06),
  win: () => [392, 523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.2, 'triangle', 0.07), i * 110)),
  click: () => tone(700, 0.04, 'square', 0.03),
  potato: () => tone(300, 0.1, 'sawtooth', 0.05, 200),
  pickup: () => { tone(880, 0.06, 'square', 0.04); setTimeout(() => tone(1320, 0.08, 'square', 0.04), 50); },
  quiz: () => [660, 880, 660].forEach((f, i) => setTimeout(() => tone(f, 0.08, 'triangle', 0.05), i * 90)),
};
