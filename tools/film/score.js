// "For Markus" — the score. Original music, written here note by note and
// synthesised in the browser's audio engine: a warm piano, a string pad that
// rises at the page turn, and the workshop's own room tone underneath.
// Nothing is sampled, so nothing needs a licence.
//
// D major, 80 bpm (one beat = 0.75 s, one bar = 3 s), ten bars = 30 s, each
// phrase placed on the film's scenes:
//   0–6 s   the album opens          D add9 → Bm7, sparse arpeggios
//   6–15 s  the question, the answer  G maj7 → A → F#m7 → Bm, the melody enters
//   15–21 s he reads                  Em9, almost nothing — a full second of quiet
//                                     for his reaction — then A sus4 → A
//   21–27 s the page turns            strings enter, G → D/F# → Em7 → A, the climb
//   27–30 s the last frame            D major, held, and let go

const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);

export async function sound(seconds) {
  const sr = 48000;
  const ctx = new OfflineAudioContext(2, sr * seconds, sr);

  // ---------------------------------------------------------- bus & room
  const master = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
  master.connect(comp).connect(ctx.destination);
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(1.2, 0.35);
  master.gain.setValueAtTime(1.2, seconds - 1.6);
  master.gain.linearRampToValueAtTime(0, seconds - 0.05);

  // A small hall: stereo decaying noise as the impulse response.
  const irLen = Math.floor(sr * 2.6);
  const ir = ctx.createBuffer(2, irLen, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3.2) * (i < 240 ? i / 240 : 1);
  }
  const verb = ctx.createConvolver(); verb.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.32;
  const dry = ctx.createGain(); dry.gain.value = 0.82;
  const music = ctx.createGain(); music.gain.value = 1;
  music.connect(dry).connect(master);
  music.connect(verb).connect(wet).connect(master);

  // ---------------------------------------------------------- piano
  // A struck-string tone: harmonics falling off, brightness that fades as the
  // note decays, a hair of detune for body, a soft hammer at the attack.
  const harm = new Float32Array([0, 1, 0.48, 0.26, 0.16, 0.09, 0.06, 0.035, 0.02]);
  const wave = ctx.createPeriodicWave(harm, new Float32Array(harm.length), { disableNormalization: false });
  function piano(t, midi, vel, dur, pan = 0) {
    const f = midiHz(midi);
    const out = ctx.createGain();
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.4;
    const bright = Math.min(9000, 1800 + f * 6);
    lp.frequency.setValueAtTime(bright * (0.6 + vel * 0.6), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(500, f * 1.6), t + Math.min(2.5, dur + 0.6));
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    // low notes ring longer, high notes shorter — like a real instrument
    const ring = Math.max(1.2, 5.5 - (midi - 40) * 0.07);
    const end = t + dur + 0.9;
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(vel, t + 0.006);
    out.gain.exponentialRampToValueAtTime(vel * 0.45, t + 0.35);
    out.gain.exponentialRampToValueAtTime(Math.max(0.0002, vel * 0.45 * Math.exp(-dur / ring)), t + dur);
    out.gain.exponentialRampToValueAtTime(0.0001, end);
    for (const [det, g] of [[0, 1], [1.0007, 0.5], [0.9994, 0.35]]) {
      const o = ctx.createOscillator(); o.setPeriodicWave(wave);
      o.frequency.value = det ? f * det : f;
      const og = ctx.createGain(); og.gain.value = g * 0.5;
      o.connect(og).connect(lp);
      o.start(t); o.stop(end + 0.05);
    }
    // hammer: a very short filtered click
    const nb = ctx.createBuffer(1, Math.floor(sr * 0.03), sr), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / nd.length, 4);
    const ns = ctx.createBufferSource(); ns.buffer = nb;
    const nf = ctx.createBiquadFilter(); nf.type = "bandpass"; nf.frequency.value = Math.min(6000, f * 4); nf.Q.value = 0.8;
    const ng = ctx.createGain(); ng.gain.value = vel * 0.18;
    ns.connect(nf).connect(ng).connect(lp);
    ns.start(t);
    lp.connect(out).connect(p).connect(music);
  }
  const chord = (t, notes, vel, dur, spread = 0.018) => notes.forEach((n, i) => piano(t + i * spread, n, vel * (i === 0 ? 1 : 0.8), dur, (i / Math.max(1, notes.length - 1) - 0.5) * 0.5));
  const arp = (t, notes, step, vel, dur) => notes.forEach((n, i) => piano(t + i * step, n, vel * (0.85 + 0.15 * Math.sin(i)), dur, (i % 2 ? 0.25 : -0.25)));

  // ---------------------------------------------------------- strings
  function strings(t, notes, dur, level, attack = 1.6, release = 1.8) {
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1500; lp.Q.value = 0.3;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.setValueAtTime(level, t + dur);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + release);
    notes.forEach((n, k) => {
      for (const det of [-6, 5]) {
        const o = ctx.createOscillator(); o.type = "sawtooth";
        o.frequency.value = midiHz(n); o.detune.value = det + (k * 1.5);
        const vib = ctx.createOscillator(); vib.frequency.value = 4.6 + k * 0.2;
        const vg = ctx.createGain(); vg.gain.value = 3;
        vib.connect(vg).connect(o.detune);
        const og = ctx.createGain(); og.gain.value = 0.06;
        const pn = ctx.createStereoPanner(); pn.pan.value = det < 0 ? -0.35 : 0.35;
        o.connect(og).connect(pn).connect(lp);
        o.start(t); o.stop(t + dur + release + 0.1); vib.start(t); vib.stop(t + dur + release + 0.1);
      }
    });
    lp.connect(g).connect(music);
  }

  // ---------------------------------------------------------- the piece
  const B = 0.75;            // one beat
  // bar 1 (0–3): D add9 — the album opens
  piano(0.15, 50, 0.32, 5.6, -0.2);
  arp(0.55, [57, 64, 66, 69], B, 0.2, 2.2);
  // bar 2 (3–6): Bm7
  piano(3.0, 47, 0.3, 2.9, -0.2);
  arp(3.0 + B * 0.5, [54, 57, 62, 64], B, 0.19, 2.0);
  // bar 3 (6–9): G maj7 — "we asked his team one question"; melody enters
  piano(6.0, 43, 0.3, 2.9, -0.2);
  arp(6.0 + B * 0.5, [50, 59, 62, 66], B, 0.18, 2.0);
  piano(7.5, 69, 0.34, 1.4, 0.1);                       // A4
  piano(8.25, 71, 0.3, 0.7, 0.1);                       // B4
  // bar 4 (9–12): A — "what did he teach you?"
  piano(9.0, 45, 0.32, 2.9, -0.2);
  arp(9.0 + B * 0.5, [52, 57, 61, 64], B, 0.17, 2.0);
  piano(9.0, 66, 0.36, 0.7, 0.1);                       // F#4
  piano(9.75, 64, 0.32, 0.7, 0.1);                      // E4
  piano(10.5, 62, 0.34, 1.45, 0.1);                     // D4
  // bar 5 (12–15): F#m7 → Bm — the answer, rising
  piano(12.0, 42, 0.3, 1.45, -0.2);
  chord(12.0, [54, 57, 61, 64], 0.15, 1.4);
  piano(13.5, 47, 0.3, 1.5, -0.2);
  chord(13.5, [54, 59, 62, 66], 0.15, 1.5);
  piano(12.0, 69, 0.36, 0.7, 0.12);                     // A4
  piano(12.75, 71, 0.37, 0.7, 0.12);                    // B4
  piano(13.5, 73, 0.4, 0.7, 0.12);                      // C#5
  piano(14.25, 74, 0.42, 1.2, 0.12);                    // D5
  // bar 6 (15–18): Em9 — he scans; then almost nothing while he reads
  piano(15.2, 40, 0.24, 5.0, -0.2);
  piano(15.6, 59, 0.13, 3.5, 0.2);
  piano(16.5, 66, 0.12, 3.0, 0.25);                     // and then a held breath
  // bar 7 (18–21): A sus4 → A
  piano(18.7, 45, 0.24, 2.3, -0.2);
  chord(18.7, [62, 64, 69], 0.12, 1.3, 0.05);
  chord(20.0, [61, 64, 69], 0.13, 1.1, 0.05);
  piano(19.6, 76, 0.24, 1.3, 0.15);                     // E5, quietly
  // bar 8 (21–24): G — the page turns; strings enter
  strings(21.0, [43, 55, 59, 62], 2.8, 0.55, 1.4, 0.9);
  piano(21.15, 43, 0.4, 2.8, -0.2);
  chord(21.15, [59, 62, 67], 0.2, 2.6);
  piano(21.6, 71, 0.42, 0.7, 0.12);                     // B4
  piano(22.35, 74, 0.45, 0.7, 0.12);                    // D5
  piano(23.1, 76, 0.48, 0.85, 0.12);                    // E5
  // bar 9 (24–27): D/F# → Em7 → A — the jetty
  strings(24.0, [42, 54, 57, 62], 1.4, 0.6, 0.5, 0.4);
  strings(25.5, [40, 52, 59, 62], 0.7, 0.55, 0.3, 0.3);
  strings(26.25, [45, 52, 57, 61], 0.7, 0.55, 0.3, 0.5);
  piano(24.0, 42, 0.4, 1.4, -0.2);
  chord(24.0, [57, 62, 66], 0.2, 1.4);
  piano(25.5, 40, 0.38, 0.7, -0.2);
  chord(25.5, [55, 59, 62], 0.18, 0.7);
  piano(26.25, 45, 0.38, 0.7, -0.2);
  chord(26.25, [55, 61, 64], 0.18, 0.7);
  piano(24.0, 78, 0.5, 1.4, 0.12);                      // F#5
  piano(25.5, 76, 0.45, 0.7, 0.12);                     // E5
  piano(26.25, 73, 0.42, 0.7, 0.12);                    // C#5
  // bar 10 (27–30): D — "one gift, a story from everyone"
  strings(27.0, [38, 50, 57, 62, 66], 1.6, 0.55, 0.4, 1.2);
  piano(27.0, 38, 0.42, 2.8, -0.25);
  piano(27.02, 50, 0.32, 2.8, -0.15);
  chord(27.05, [62, 66, 69], 0.22, 2.7, 0.03);
  piano(27.0, 74, 0.46, 2.8, 0.12);                     // D5, held
  piano(28.2, 81, 0.16, 1.6, 0.3);                      // a last high A, like light

  // ---------------------------------------------------------- the workshop
  const noise = (color) => {
    const b = ctx.createBuffer(2, sr * seconds, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let last = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        if (color === "brown") { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
      }
    }
    const s = ctx.createBufferSource(); s.buffer = b; return s;
  };
  // room tone under the first half, gone at 15 s so his reaction has quiet
  const room = noise("brown"), rf = ctx.createBiquadFilter(), rg = ctx.createGain();
  rf.type = "lowpass"; rf.frequency.value = 380;
  rg.gain.setValueAtTime(0.14, 0); rg.gain.setValueAtTime(0.14, 14.8); rg.gain.linearRampToValueAtTime(0.0, 16.5);
  room.connect(rf).connect(rg).connect(master); room.start();
  // small metal sounds from across the room
  for (const [at, hz, pan] of [[5.3, 2890, -0.5], [7.9, 3410, 0.4], [11.2, 2540, 0.6]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(), pn = ctx.createStereoPanner();
    o.frequency.value = hz; pn.pan.value = pan;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.008, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.5);
    o.connect(g).connect(pn).connect(master); o.start(at); o.stop(at + 0.6);
  }
  // paper: the album opening, and the last page turning
  const paper = (from, to, level) => {
    const s = noise("white"), hp = ctx.createBiquadFilter(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    hp.type = "highpass"; hp.frequency.value = 1800; bp.type = "bandpass"; bp.frequency.value = 4200; bp.Q.value = 0.6;
    g.gain.setValueAtTime(0, 0);
    const steps = Math.round((to - from) * 40);
    for (let i = 0; i <= steps; i++) {
      const u = i / steps, env = Math.pow(Math.sin(Math.PI * u), 1.5);
      g.gain.linearRampToValueAtTime(level * env * (0.35 + Math.random() * 0.65), from + u * (to - from));
    }
    g.gain.linearRampToValueAtTime(0, to + 0.05);
    s.connect(hp).connect(bp).connect(g).connect(master); s.start();
  };
  paper(0.2, 1.5, 0.09); paper(22.35, 23.75, 0.11);
  // still water at the jetty
  const lake = noise("brown"), lf = ctx.createBiquadFilter(), lg = ctx.createGain();
  lf.type = "bandpass"; lf.frequency.value = 650; lf.Q.value = 0.4;
  lg.gain.setValueAtTime(0, 0); lg.gain.setValueAtTime(0, 22.6); lg.gain.linearRampToValueAtTime(0.09, 24.2);
  lake.connect(lf).connect(lg).connect(master); lake.start();

  return ctx.startRendering();
}
