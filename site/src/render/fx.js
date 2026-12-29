// Graphics flags. The original 1/2/4/8 bits remain compatible with old links.
// New bits can be combined in ?fx=<mask>; ?fx=0 is a low-cost fallback.
export const FX = Object.freeze({
  BLOOM: 1,
  POST: 2,
  WET: 4,
  GRADE: 8,
  MATERIALS: 16,
  AO: 32,
  REFLECTION: 64,
  SSS: 128,
  PARTICLES: 256,
  VOLUMETRIC: 512,
  MOTION: 1024,
  SOFT_SHADOWS: 2048,
});
export const ALL_FX = Object.values(FX).reduce((a, b) => a | b, 0);
export const NEEDS_COMPOSER = FX.BLOOM | FX.POST | FX.GRADE | FX.AO | FX.VOLUMETRIC | FX.MOTION;

// null means absent or invalid; zero is a valid, explicitly requested mask.
export function explicitFx(search) {
  const raw = new URLSearchParams(search).get("fx");
  if (raw !== null && /^(0|[1-9][0-9]*)$/.test(raw)) {
    const mask = Number(raw);
    if (Number.isSafeInteger(mask) && mask <= ALL_FX) return mask;
  }
  return null;
}

// Legacy diagnostic callers retain their historical full-effects fallback.
export function parseFx(search) { return explicitFx(search) ?? ALL_FX; }
