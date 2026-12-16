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
    // ball into the catcher's mitt: a sharp leather snap, a thump, and the park echoing it back
    pop(speed) {
      const k = Math.min(1.15, Math.max(0.4, ((speed || 90) - 75) / 22));
      noise({ dur: 0.025, type: 'highpass', freq: 3000, gain: 0.7 * k, attack: 0.001 });
      noise({ dur: 0.08, type: 'bandpass', freq: 1100, q: 1.2, gain: 1.0 * k, attack: 0.001 });
      tone({ freq: 190, to: 65, dur: 0.11, gain: 0.6 * k });
      noise({ dur: 0.25, type: 'bandpass', freq: 900, q: 2, gain: 0.08 * k, attack: 0.01, delay: 0.09 }); // echo off the stands
    },
    // bat on ball: q 0..1.2. Barrels ring like wood; jams and tips are a dull thock
    crack(q) {
      const s = q == null ? 1 : q;
      if (s >= 0.85) {
        noise({ dur: 0.035, type: 'highpass', freq: 2600, gain: 1.0 * Math.min(1.2, s), attack: 0.001 });
        tone({ freq: 1650, to: 1500, dur: 0.12, type: 'triangle', gain: 0.18 * s });  // the wood rings
        tone({ freq: 980, to: 900, dur: 0.16, type: 'sine', gain: 0.14 * s });
        tone({ freq: 240, to: 120, dur: 0.09, gain: 0.35 * s });
        noise({ dur: 0.4, type: 'bandpass', freq: 1500, q: 3, gain: 0.06 * s, attack: 0.01, delay: 0.1 });
      } else {
        noise({ dur: 0.05, type: 'bandpass', freq: 900 + s * 900, q: 1.5, gain: 0.8 * Math.max(0.4, s), attack: 0.001 });
        tone({ freq: 420 + s * 300, to: 200, dur: 0.07, type: 'triangle', gain: 0.25 * Math.max(0.4, s) });
        tone({ freq: 160, to: 90, dur: 0.08, gain: 0.25 * s });
      }
    },
    // the plate umpire: a synthesized bark. 'strike', 'k' (strike three, with the punch-out), 'out', 'safe', 'foul'
    ump(call) {
      const a = audio();
      if (!a) return;
      const t0 = a.currentTime + 0.05;
      const voice = (start, dur, f0a, f0b, forms, gain) => {
        const o = a.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f0a, start);
        o.frequency.linearRampToValueAtTime(f0b, start + dur);
        const out = a.createGain();
        out.gain.setValueAtTime(0.0001, start);
        out.gain.exponentialRampToValueAtTime(gain, start + 0.03);
        out.gain.setValueAtTime(gain, start + dur * 0.7);
        out.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        forms.forEach(([fa, fb, q, g]) => {
          const f = a.createBiquadFilter();
          f.type = 'bandpass'; f.Q.value = q;
          f.frequency.setValueAtTime(fa, start); f.frequency.linearRampToValueAtTime(fb, start + dur);
          const fg = a.createGain(); fg.gain.value = g;
          o.connect(f).connect(fg).connect(out);
        });
        out.connect(a.destination);
        o.start(start); o.stop(start + dur + 0.05);
      };
      const hiss = (start, dur, freq, gain) => noise({ dur, type: 'highpass', freq, gain, attack: 0.01, delay: start - a.currentTime });
      const click = (start, gain) => noise({ dur: 0.02, type: 'bandpass', freq: 2500, q: 1, gain, attack: 0.001, delay: start - a.currentTime });
      const g = 0.5;
      if (call === 'strike' || call === 'k') {
        // "Steeee-rike!"
        hiss(t0, 0.09, 4500, 0.12);
        click(t0 + 0.09, 0.2);
        const long = call === 'k' ? 0.5 : 0.28;
        voice(t0 + 0.11, long, 150, 175, [[420, 430, 6, 1], [2200, 2300, 8, 0.5], [2900, 2900, 10, 0.25]], g);       // eee
        voice(t0 + 0.11 + long, 0.24, 175, 120, [[560, 700, 5, 1], [1700, 1100, 6, 0.6], [2500, 2400, 10, 0.2]], g); // -rike (r into "ai")
        click(t0 + 0.37 + long, 0.25);
        if (call === 'k') noise({ dur: 0.12, type: 'bandpass', freq: 700, q: 0.8, gain: 0.25, attack: 0.002, delay: 0.95 }); // the punch-out
      } else if (call === 'out') {
        // "Yer OUT!"
        voice(t0, 0.12, 130, 140, [[300, 500, 5, 1], [2000, 1500, 6, 0.4]], g * 0.8);
        voice(t0 + 0.14, 0.32, 160, 115, [[650, 450, 5, 1], [1100, 900, 6, 0.6], [2400, 2300, 10, 0.2]], g);
        click(t0 + 0.47, 0.25);
      } else if (call === 'foul') {
        hiss(t0, 0.08, 1800, 0.1);
        voice(t0 + 0.08, 0.3, 140, 120, [[500, 430, 5, 1], [900, 800, 6, 0.6]], g * 0.8);
      } else if (call === 'safe') {
        hiss(t0, 0.12, 4500, 0.12);
        voice(t0 + 0.12, 0.3, 150, 120, [[700, 600, 5, 1], [1800, 2100, 7, 0.5]], g * 0.8);
      }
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
