// Sound effects for the big screen. Files live in client/public/sounds/ so they work offline.

import { Howl, Howler } from "howler";

export type SoundName = "whoosh" | "crash" | "keep" | "bin" | "reveal";

const NAMES: SoundName[] = ["whoosh", "crash", "keep", "bin", "reveal"];
const sounds = new Map<SoundName, Howl>();

function get(name: SoundName): Howl {
  let howl = sounds.get(name);
  if (!howl) {
    howl = new Howl({ src: [`/sounds/${name}.wav`], preload: true });
    sounds.set(name, howl);
  }
  return howl;
}

/** Start loading every sound so the first crash plays on time. */
export function preloadSounds(): void {
  NAMES.forEach(get);
}

export function play(name: SoundName): void {
  get(name).play();
}

let muted = false;

/** Flip mute and return the new state. */
export function toggleMute(): boolean {
  muted = !muted;
  Howler.mute(muted);
  return muted;
}
