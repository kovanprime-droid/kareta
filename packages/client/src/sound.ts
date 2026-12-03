/// <reference types="vite/client" />
// Звуки игры. Свои файлы: папка sounds/ в корне репозитория (имена — в sounds/README.md).
// Нет файла — играет встроенный звук, сгенерированный в браузере.
import { useState } from 'react';

export type SoundName = 'turn' | 'trade' | 'attack' | 'gameover';

const files = import.meta.glob('../../../sounds/*.{mp3,ogg,wav,MP3,OGG,WAV}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
const FILE: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) FILE[path.split('/').pop()!.replace(/\.[^.]+$/, '')] = url;

const KEY = 'kareta.muted';
let muted = (() => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
})();

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}
// Браузер разрешает звук только после первого клика на странице.
if (typeof window !== 'undefined') window.addEventListener('pointerdown', () => audio(), { once: true });

function tone(c: AudioContext, freq: number, start: number, dur: number, type: OscillatorType = 'sine', vol = 0.18) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t = c.currentTime + start;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(c: AudioContext, start: number, dur: number, vol = 0.25) {
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * dur), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'highpass';
  f.frequency.value = 1800;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + start);
}

const SYNTH: Record<SoundName, (c: AudioContext) => void> = {
  // Начало хода: мягкий колокольчик из двух нот.
  turn: (c) => {
    tone(c, 784, 0, 0.5, 'sine', 0.2);
    tone(c, 1175, 0.12, 0.7, 'sine', 0.16);
  },
  // Предложили обмен: два коротких «тук-тук».
  trade: (c) => {
    tone(c, 330, 0, 0.12, 'triangle', 0.3);
    tone(c, 330, 0.16, 0.12, 'triangle', 0.3);
  },
  // Атака: два удара клинков, второй выше первого.
  attack: (c) => {
    const clash = (at: number, base: number) => {
      noise(c, at, 0.25, 0.28);
      tone(c, base, at, 0.45, 'square', 0.045);
      tone(c, base * 1.34, at + 0.01, 0.4, 'sine', 0.08);
    };
    clash(0, 1175);
    clash(0.22, 1568);
  },
  // Конец партии: короткие фанфары.
  gameover: (c) => {
    [523, 659, 784].forEach((f, i) => tone(c, f, i * 0.14, 0.25, 'triangle', 0.2));
    tone(c, 1047, 0.45, 0.9, 'triangle', 0.22);
  },
};

export function play(name: SoundName): void {
  if (muted) return;
  const url = FILE[name];
  if (url) {
    try {
      const a = new Audio(url);
      a.volume = 0.7;
      void a.play().catch(() => {});
    } catch {
      /* без звука */
    }
    return;
  }
  const c = audio();
  if (c) SYNTH[name](c);
}

/** Кнопка 🔊/🔇: выбор запоминается в этом браузере. */
export function useMuted(): [boolean, () => void] {
  const [m, setM] = useState(muted);
  const toggle = () => {
    muted = !muted;
    try {
      localStorage.setItem(KEY, muted ? '1' : '0');
    } catch {
      /* не запомнится — не страшно */
    }
    setM(muted);
    if (!muted) play('turn');
  };
  return [m, toggle];
}
