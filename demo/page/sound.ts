/** Glass and wood, made from a few short tones. No music, and off at first. */
let audio: AudioContext | null = null;
let on = false;
let last = 0;

export const wantsSound = () => on;

export function setSound(wanted: boolean) {
  on = wanted;
  if (on) {
    audio ??= new AudioContext();
    void audio.resume();
  }
}

export function clink(kind: "land" | "glass", strength: number) {
  if (!on || !audio) return;
  const now = audio.currentTime;
  if (now - last < 0.012) return;
  last = now;
  const tones =
    kind === "glass"
      ? [2650, 4180, 6900].map((tone) => tone * (0.94 + Math.random() * 0.12))
      : [420 + Math.random() * 60, 890];

  tones.forEach((tone, i) => {
    const source = audio!.createOscillator();
    const volume = audio!.createGain();
    const loud = ((kind === "glass" ? 0.05 : 0.035) * strength) / (i + 1);
    const long = kind === "glass" ? 0.16 / (i + 1) : 0.05;
    source.frequency.value = tone;
    volume.gain.setValueAtTime(loud, now);
    volume.gain.exponentialRampToValueAtTime(0.00001, now + long);
    source.connect(volume).connect(audio!.destination);
    source.start(now);
    source.stop(now + long);
  });
}
