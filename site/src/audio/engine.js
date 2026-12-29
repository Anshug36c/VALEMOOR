// Procedural engine / tyre / wind audio (M4, P.1: no audio files —
// oscillators + filtered noise only). Parameterised by physical values so it
// can be tuned without listening: rpmToFreq() is pure and unit-tested.

/** Firing frequency in Hz for a 4-stroke engine. */
export function rpmToFreq(rpm, cylinders = 8) {
  const fire = cylinders > 0 ? cylinders / 2 : 2; // EV → synthetic 4-cyl order
  return (rpm / 60) * fire;
}

/** Engine order harmonics: [fundamental multiple, gain] */
export function harmonics() {
  return [[0.5, 0.55], [1, 1.0], [2, 0.35], [4, 0.12]];
}

// Different original synthesized voices, not recordings of actual makes.
// Harmonic weights and filter brightness vary even between two V8 profiles.
const DEFAULT_VOICE = { pitch: 1, tone: 1, gain: 1, orders: [0.55, 1, 0.35, 0.12] };
export const ENGINE_VOICES = Object.freeze({
  miravel:  { pitch: 1.04, tone: 1.13, gain: 0.92, orders: [0.34, 1.00, 0.55, 0.20] },
  aeris:    { pitch: 1.12, tone: 1.24, gain: 0.82, orders: [0.30, 0.95, 0.65, 0.29] },
  solace:   { pitch: 1.18, tone: 1.33, gain: 0.85, orders: [0.22, 1.00, 0.71, 0.33] },
  kestrel:  { pitch: 0.98, tone: 1.00, gain: 0.78, orders: [0.48, 1.00, 0.42, 0.15] },
  strada:   { pitch: 0.92, tone: 0.88, gain: 0.82, orders: [0.73, 1.00, 0.27, 0.09] },
  lumen:    { pitch: 1.06, tone: 1.00, gain: 0.72, orders: [0.52, 0.16, 0, 0] },
  bravado:  { pitch: 0.86, tone: 0.72, gain: 1.00, orders: [0.95, 0.85, 0.23, 0.07] },
  stallion: { pitch: 0.91, tone: 0.80, gain: 0.94, orders: [0.84, 0.91, 0.26, 0.08] },
  haulman:  { pitch: 0.78, tone: 0.67, gain: 0.77, orders: [0.80, 0.88, 0.20, 0.05] },
  caravan:  { pitch: 0.88, tone: 0.70, gain: 0.60, orders: [0.72, 0.95, 0.18, 0.04] },
  terra:    { pitch: 0.82, tone: 0.74, gain: 0.78, orders: [0.83, 0.90, 0.25, 0.06] },
  nimbus:   { pitch: 0.87, tone: 0.87, gain: 0.66, orders: [0.44, 0.23, 0, 0] },
});

/** Testable synthesis targets; `out` is reused by the live audio hot path. */
export function engineVoiceTargets(profile, rpm, throttle, speed, out = {}) {
  const tune = ENGINE_VOICES[profile?.id] || DEFAULT_VOICE;
  const cylinders = typeof profile === "number" ? profile : (profile?.cylinders ?? 8);
  const electric = cylinders === 0;
  const rev = Math.max(0, Number(rpm) || 0);
  const load = Math.max(0, Math.min(1, Number(throttle) || 0));
  const v = Math.max(0, Math.abs(Number(speed) || 0));
  out.electric = electric;
  out.tune = tune;
  out.frequency = electric ? (42 + Math.min(v, 75) * 8.2) * tune.pitch : rpmToFreq(rev, cylinders) * tune.pitch;
  out.filter = electric ? 3200 + load * 1300 : (400 + load * 2600 + (rev / 11000) * 1800) * tune.tone;
  out.volume = (electric ? 0.035 + load * 0.15 + Math.min(v / 60, 1) * 0.08
    : 0.1 + load * 0.5 + (rev / 11000) * 0.12) * tune.gain;
  return out;
}

export function createEngineAudio({ enabled = true } = {}) {
  let ctx = null;
  let master = null;
  let engineGain = null;
  let oscs = [];
  let motorOscs = [];
  const voice = {};
  let lowpass = null;
  let skidGain = null;
  let windGain = null;
  let running = false;
  let muted = !enabled;

  function makeNoiseBuffer(seconds = 2) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 12345;
    for (let i = 0; i < len; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      d[i] = (s / 2147483648) - 1;
    }
    return buf;
  }

  function start() {
    if (running) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC();
    } catch {
      return false;
    }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);

    // engine: 4 detuned saws through a resonant lowpass
    lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 800;
    lowpass.Q.value = 2.5;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    lowpass.connect(engineGain).connect(master);

    const mults = harmonics();
    for (let i = 0; i < mults.length; i++) {
      const o = ctx.createOscillator();
      o.type = i === 0 ? "square" : "sawtooth";
      o.frequency.value = 60;
      const g = ctx.createGain();
      g.gain.value = mults[i][1] * 0.22;
      o.connect(g).connect(lowpass);
      o.start();
      oscs.push({ o, gain: g, mult: mults[i][0] });
    }

    // EV motor: two smooth, speed-dependent orders. Cross-fade with the
    // combustion oscillators so a garage change does not restart the graph.
    for (const multiple of [1, 2.17]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = 50;
      g.gain.value = 0;
      o.connect(g).connect(lowpass);
      o.start();
      motorOscs.push({ o, gain: g, mult: multiple });
    }

    // shared noise source → skid (bandpass) + wind (lowpass)
    const noise = ctx.createBufferSource();
    noise.buffer = makeNoiseBuffer();
    noise.loop = true;

    const skid = ctx.createBiquadFilter();
    skid.type = "bandpass";
    skid.frequency.value = 900;
    skid.Q.value = 1.2;
    skidGain = ctx.createGain();
    skidGain.gain.value = 0;
    noise.connect(skid).connect(skidGain).connect(master);

    const wind = ctx.createBiquadFilter();
    wind.type = "lowpass";
    wind.frequency.value = 420;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    noise.connect(wind).connect(windGain).connect(master);
    noise.start();

    running = true;
    if (ctx.state === "suspended") ctx.resume();
    return true;
  }

  function setParam(param, v, tau = 0.06) {
    if (param) param.setTargetAtTime(v, ctx.currentTime, tau);
  }

  return {
    start,
    get running() {
      return running;
    },
    setEnabled(on) {
      muted = !on;
      if (master) setParam(master.gain, on ? 0.5 : 0, 0.05);
    },
    /** rpm, throttle, speed m/s, rear slip and the selected fleet profile. */
    update(rpm, throttle, speed, slip, profile) {
      if (!running || muted) return;
      engineVoiceTargets(profile, rpm, throttle, speed, voice);
      for (let i = 0; i < oscs.length; i++) {
        setParam(oscs[i].o.frequency, Math.max(20, voice.frequency * oscs[i].mult));
        setParam(oscs[i].gain.gain, voice.electric ? 0 : voice.tune.orders[i] * 0.22, 0.08);
      }
      for (let i = 0; i < motorOscs.length; i++) {
        setParam(motorOscs[i].o.frequency, Math.max(20, voice.frequency * motorOscs[i].mult));
        setParam(motorOscs[i].gain.gain, voice.electric ? voice.tune.orders[i] * 0.22 : 0, 0.08);
      }
      setParam(lowpass.frequency, voice.filter, 0.05);
      setParam(engineGain.gain, voice.volume, 0.05);
      setParam(skidGain.gain, Math.max(0, Math.min(0.4, (Number(slip) || 0) * 0.45)), 0.04);
      setParam(windGain.gain, Math.min(0.3, (speed / 60) * (speed / 60) * 0.5), 0.1);
    },
    dispose() {
      if (!ctx) return;
      [...oscs, ...motorOscs].forEach((s) => {
        try {
          s.o.stop();
        } catch { /* already stopped */ }
      });
      oscs = []; motorOscs = [];
      ctx.close?.();
      ctx = null;
      running = false;
    },
  };
}
