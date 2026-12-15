// Pure Web Audio API synth sounds (zero external MP3/WAV assets, works 100% offline)
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

export type SoundEffect = 'tap' | 'move' | 'pop' | 'win' | 'lose' | 'alert' | 'shoot' | 'bounce';

export function playSound(effect: SoundEffect, enabled = true): void {
  if (!enabled) return;
  const ctx = getCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const beep = (freq: number, dur: number, type: OscillatorType = 'sine', gainVal = 0.08, delay = 0) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + delay);
    gain.gain.setValueAtTime(gainVal, now + delay);
    gain.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + delay);
    osc.stop(now + delay + dur + 0.02);
  };

  switch (effect) {
    case 'tap':
      beep(520, 0.05, 'triangle', 0.07);
      break;
    case 'move':
      beep(380, 0.07, 'sine', 0.08);
      break;
    case 'pop':
      beep(660, 0.08, 'sine', 0.08);
      beep(880, 0.08, 'sine', 0.06, 0.04);
      break;
    case 'bounce':
      beep(320, 0.06, 'triangle', 0.09);
      break;
    case 'shoot':
      beep(240, 0.09, 'sawtooth', 0.05);
      break;
    case 'alert':
      beep(780, 0.12, 'square', 0.05);
      break;
    case 'win':
      beep(523, 0.12, 'triangle', 0.09, 0);
      beep(659, 0.12, 'triangle', 0.09, 0.1);
      beep(784, 0.18, 'triangle', 0.1, 0.2);
      beep(1046, 0.28, 'triangle', 0.1, 0.32);
      break;
    case 'lose':
      beep(420, 0.14, 'sawtooth', 0.06, 0);
      beep(330, 0.16, 'sawtooth', 0.06, 0.12);
      beep(240, 0.25, 'sawtooth', 0.06, 0.26);
      break;
  }
}
