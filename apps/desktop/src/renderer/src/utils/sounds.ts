/**
 * Short notification tones made with Web Audio, so no sound files ship with the app.
 * Completed: two rising notes. Error: two low falling notes.
 */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(ac: AudioContext, freq: number, start: number, duration: number, volume: number): void {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  // Soft attack and decay: a chime, not a beep.
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(ac.destination);
  osc.start(start);
  osc.stop(start + duration + 0.05);
}

export function playCompleteSound(): void {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime + 0.02;
  tone(ac, 880, t, 0.35, 0.18); // A5
  tone(ac, 1318.5, t + 0.13, 0.5, 0.16); // E6
}

export function playErrorSound(): void {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime + 0.02;
  tone(ac, 392, t, 0.3, 0.18); // G4
  tone(ac, 294, t + 0.16, 0.45, 0.18); // D4
}
