/*
 * CLOSER — sound effects, synthesised with Web Audio so there are no files to load.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const KEY = 'closer.muted';
  let ac = null;
  let muted = false;
  try { muted = localStorage.getItem(KEY) === '1'; } catch (e) { /* storage may be blocked */ }

  function audio() {
    if (muted) return null;
    if (!ac) {
      try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }

  let noiseBuf = null;
  let bed = null; // the crowd murmur
  function noiseBuffer(a) {
    if (!noiseBuf) {
      noiseBuf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return noiseBuf;
  }

  // a burst of filtered noise with an attack/decay envelope
  function noise({ dur, type = 'lowpass', freq = 1000, q = 1, gain = 0.5, attack = 0.002, delay = 0 }) {
    const a = audio();
    if (!a) return;
    const t0 = a.currentTime + delay;
    const src = a.createBufferSource();
    src.buffer = noiseBuffer(a);
    const f = a.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(a.destination);
    src.start(t0, Math.random());
    src.stop(t0 + dur + 0.05);
  }

  function tone({ freq, to, dur, type = 'sine', gain = 0.3, delay = 0 }) {
    const a = audio();
    if (!a) return;
    const t0 = a.currentTime + delay;
    const o = a.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    const g = a.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(a.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  C.Sound = {
    isMuted: () => muted,
    setMuted(m) {
      muted = !!m;
      if (muted && bed) bed.g.gain.value = 0;
      try { localStorage.setItem(KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
    },
    // ball into the catcher's mitt; harder pitches pop louder
    pop(speed) {
      const k = Math.min(1, Math.max(0.4, ((speed || 90) - 75) / 25));
      noise({ dur: 0.07, type: 'bandpass', freq: 1400, q: 0.8, gain: 0.9 * k });
      tone({ freq: 160, to: 70, dur: 0.09, gain: 0.5 * k });
    },
    crack(strength) {
      const s = strength == null ? 1 : strength;
      noise({ dur: 0.06, type: 'highpass', freq: 2200, gain: 0.9 * s });
      tone({ freq: 2400, to: 900, dur: 0.05, type: 'triangle', gain: 0.25 * s });
      tone({ freq: 220, to: 110, dur: 0.08, gain: 0.3 * s });
    },
    whiff() {
      noise({ dur: 0.22, type: 'bandpass', freq: 700, q: 0.7, gain: 0.18, attack: 0.08 });
    },
    thud() {
      tone({ freq: 120, to: 60, dur: 0.12, gain: 0.6 });
      noise({ dur: 0.08, type: 'lowpass', freq: 500, gain: 0.5 });
    },
    // home crowd swells after outs, groans when runs score
    cheer(level) {
      const l = level || 1;
      noise({ dur: 1.4 * l, type: 'bandpass', freq: 900, q: 0.5, gain: 0.12 * l, attack: 0.25, delay: 0.1 });
      noise({ dur: 1.2 * l, type: 'bandpass', freq: 2200, q: 0.8, gain: 0.05 * l, attack: 0.3, delay: 0.15 });
    },
    // the crowd turns on you
    boo() {
      const a = audio();
      if (!a) return;
      const t0 = a.currentTime + 0.15;
      for (let v = 0; v < 6; v++) {
        const o = a.createOscillator();
        o.type = 'sawtooth';
        const f0 = 110 + Math.random() * 60;
        o.frequency.setValueAtTime(f0, t0);
        o.frequency.linearRampToValueAtTime(f0 * 0.85, t0 + 1.6);
        const f = a.createBiquadFilter();
        f.type = 'bandpass'; f.frequency.value = 380; f.Q.value = 2.5;
        const g = a.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.012, t0 + 0.35 + Math.random() * 0.2);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.7 + Math.random() * 0.3);
        o.connect(f).connect(g).connect(a.destination);
        o.start(t0); o.stop(t0 + 2.1);
      }
      noise({ dur: 1.8, type: 'bandpass', freq: 400, q: 1.5, gain: 0.05, attack: 0.4, delay: 0.15 });
    },
    // the crowd on its feet: rhythmic clapping
    clap(n) {
      for (let i = 0; i < (n || 4); i++) {
        noise({ dur: 0.09, type: 'bandpass', freq: 1500, q: 0.6, gain: 0.09, attack: 0.004, delay: 0.25 + i * 0.36 });
        noise({ dur: 0.08, type: 'highpass', freq: 2600, gain: 0.04, attack: 0.004, delay: 0.27 + i * 0.36 });
      }
    },
    roar() {
      noise({ dur: 3.2, type: 'bandpass', freq: 850, q: 0.4, gain: 0.22, attack: 0.3, delay: 0.05 });
      noise({ dur: 2.8, type: 'bandpass', freq: 2400, q: 0.7, gain: 0.08, attack: 0.4, delay: 0.1 });
      this.clap(8);
    },
    // a steady crowd murmur; level 0..1 (louder when the pressure is on)
    crowd(level) {
      const a = audio();
      if (!a) { if (bed) { bed.g.gain.value = 0; } return; }
      if (!bed) {
        const src = a.createBufferSource();
        src.buffer = noiseBuffer(a); src.loop = true;
        const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700; f.Q.value = 0.5;
        const g = a.createGain(); g.gain.value = 0;
        src.connect(f).connect(g).connect(a.destination);
        src.start();
        bed = { src, f, g };
      }
      const L = Math.max(0, Math.min(1, level || 0));
      bed.g.gain.setTargetAtTime(L * 0.05, a.currentTime, 0.6);
      bed.f.frequency.setTargetAtTime(600 + L * 500, a.currentTime, 0.6);
    },
    // the walk-out song: a few bars of a synthesized riff, fading out
    walkout(song) {
      const a = audio();
      if (!a || !song) return;
      const beat = 60 / song.bpm, t0 = a.currentTime + 0.1, bars = 4;
      const out = a.createGain();
      out.gain.setValueAtTime(0.0001, t0);
      out.gain.exponentialRampToValueAtTime(0.5, t0 + 0.2);
      out.gain.setValueAtTime(0.5, t0 + beat * 4 * (bars - 1));
      out.gain.exponentialRampToValueAtTime(0.0001, t0 + beat * 4 * bars);
      out.connect(a.destination);
      const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
      const note = (m, t, d, type, gain) => {
        const o = a.createOscillator(); o.type = type; o.frequency.value = hz(m);
        const g = a.createGain();
        g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g).connect(out); o.start(t); o.stop(t + d + 0.05);
      };
      const hit = (t, freq, d, gain, type) => {
        const src = a.createBufferSource(); src.buffer = noiseBuffer(a);
        const f = a.createBiquadFilter(); f.type = type || 'lowpass'; f.frequency.value = freq;
        const g = a.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        src.connect(f).connect(g).connect(out); src.start(t, Math.random()); src.stop(t + d + 0.05);
      };
      const kick = (t) => {
        const o = a.createOscillator(); o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
        const g = a.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        o.connect(g).connect(out); o.start(t); o.stop(t + 0.2);
      };
      const lead = song.feel === 'electro' ? 'square' : song.feel === 'country' ? 'triangle' : 'sawtooth';
      const steps = bars * 8;
      for (let i = 0; i < steps; i++) {
        const t = t0 + i * beat / 2;
        const r = song.riff[i % song.riff.length];
        if (i % 2 === 0) { if (song.feel === 'hiphop' ? i % 8 === 0 || i % 8 === 6 : true) kick(t); }
        if (i % 4 === 2) hit(t, 3000, 0.16, 0.25, 'bandpass');
        if (song.feel !== 'hiphop' || i % 2 === 0) hit(t, 8000, 0.04, 0.06, 'highpass');
        note(song.root + r, t, beat / 2 * 0.9, 'sawtooth', song.feel === 'metal' || song.feel === 'punk' ? 0.07 : 0.05);
        if (song.feel !== 'hiphop') note(song.root + 12 + r, t, beat / 2 * 0.8, lead, 0.03);
        if (song.feel === 'metal' || song.feel === 'punk') note(song.root + 19 + r, t, beat / 2 * 0.8, 'sawtooth', 0.02);
      }
    },
    groan() {
      noise({ dur: 1.1, type: 'lowpass', freq: 450, gain: 0.16, attack: 0.2, delay: 0.1 });
      tone({ freq: 210, to: 140, dur: 0.9, type: 'sawtooth', gain: 0.02, delay: 0.15 });
    },
  };
})(window.CLOSER);
