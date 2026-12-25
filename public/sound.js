// Small sounds made by the browser itself, so there are no files to load.
let context;
let muted = false;

export const setMuted = (value) => { muted = value; };

// Browsers only allow sound after the first tap or key press.
for (const event of ["pointerdown", "keydown"]) {
  addEventListener(event, () => { try { context ??= new AudioContext(); context.resume(); } catch { /* no sound here */ } });
}

function note(frequency, start, length, { type = "triangle", volume = 0.09, slideTo } = {}) {
  const at = context.currentTime + start;
  const tone = context.createOscillator(), level = context.createGain();
  tone.type = type;
  tone.frequency.setValueAtTime(frequency, at);
  if (slideTo) tone.frequency.exponentialRampToValueAtTime(slideTo, at + length);
  level.gain.setValueAtTime(volume, at);
  level.gain.exponentialRampToValueAtTime(0.0008, at + length);
  tone.connect(level).connect(context.destination);
  tone.start(at);
  tone.stop(at + length + 0.02);
}

const SOUNDS = {
  play: () => note(240, 0, 0.12, { slideTo: 520 }),
  draw: () => note(420, 0, 0.12, { slideTo: 210, volume: 0.07 }),
  turn: () => { note(660, 0, 0.12); note(880, 0.1, 0.18); },
  tick: () => note(980, 0, 0.07, { type: "square", volume: 0.04 }),
  uno: () => { note(523, 0, 0.12, { type: "square", volume: 0.05 }); note(784, 0.12, 0.28, { type: "square", volume: 0.05 }); },
  caught: () => note(330, 0, 0.4, { type: "sawtooth", slideTo: 90, volume: 0.06 }),
  hit: () => { note(180, 0, 0.2, { type: "square", slideTo: 80, volume: 0.07 }); },
  reverse: () => { note(300, 0, 0.14, { slideTo: 700 }); note(700, 0.14, 0.16, { slideTo: 300 }); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.13, 0.32)),
  lose: () => [440, 392, 330].forEach((f, i) => note(f, i * 0.16, 0.3, { volume: 0.06 })),
};

export function play(name) {
  if (muted || !context || context.state !== "running") return;
  SOUNDS[name]();
}
