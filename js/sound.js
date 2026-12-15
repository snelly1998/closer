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
    groan() {
      noise({ dur: 1.1, type: 'lowpass', freq: 450, gain: 0.16, attack: 0.2, delay: 0.1 });
      tone({ freq: 210, to: 140, dur: 0.9, type: 'sawtooth', gain: 0.02, delay: 0.15 });
    },
  };
})(window.CLOSER);
