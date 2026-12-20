/*
 * BUMP DAY — the league's game sim (no DOM, runs in node for testing).
 *
 * Every pro game is played batter by batter. Your team's game runs with a real
 * bullpen: the starter goes until his pitch limit, then the manager calls the
 * role the game state needs (C.Sim.roleFor). When the role he calls is yours,
 * the sim pauses, you pitch that inning in the engine, and the sim picks up
 * from the exact state you leave behind (C.Sim.resume).
 *
 * The whole game state is plain JSON (its dice too), so a paused game survives a reload.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  // dice whose state lives in an object, so a paused game can be saved
  function dice(st) {
    return function () {
      st.r = (st.r + 0x6d2b79f5) | 0;
      let t = Math.imul(st.r ^ (st.r >>> 15), 1 | st.r);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // league rates for one plate appearance; x = hitter edge in talent points
  const RATE = { k: 0.22, bb: 0.085, hbp: 0.01, s1: 0.145, s2: 0.045, s3: 0.004, hr: 0.03 };
  const PITCHES = { k: 4.8, bb: 5.6, hbp: 3, s1: 3.3, s2: 3.3, s3: 3.3, hr: 3.3, out: 3.4 };
  // pf: the ballpark and weather (C.Parks.simFactors), scaling home runs, doubles and triples
  function pa(rng, x, pf) {
    const f = 1 + 0.02 * x, g = clamp(1 - 0.02 * x, 0.4, 1.8);
    const p = { k: RATE.k * g, bb: RATE.bb * f, hbp: RATE.hbp, s1: RATE.s1 * f, s2: RATE.s2 * f * (pf ? pf.s2 : 1), s3: RATE.s3 * f * (pf ? pf.s3 : 1), hr: RATE.hr * f * f * (pf ? pf.hr : 1) };
    let u = rng();
    for (const k in p) { if (u < p[k]) return k; u -= p[k]; }
    return 'out';
  }
  // one plate appearance on the bases. Runners are 'n' (this pitcher's) or 'i' (inherited).
  // Returns runs; st.irs counts inherited runners who scored.
  function advance(rng, st, ev) {
    const b = st.bases;
    let r = 0;
    const score = (i) => { if (b[i]) { r++; if (b[i] === 'i') st.irs++; b[i] = 0; } };
    if (ev === 'k') st.outs++;
    else if (ev === 'bb' || ev === 'hbp') { if (b[0]) { if (b[1]) { if (b[2]) score(2); b[2] = b[1]; } b[1] = b[0]; } b[0] = 'n'; }
    else if (ev === 's1') { score(2); if (b[1]) { if (rng() < 0.6) score(1); else { b[2] = b[1]; b[1] = 0; } } if (b[0]) { if (!b[2] && rng() < 0.3) b[2] = b[0]; else b[1] = b[0]; b[0] = 0; } b[0] = 'n'; }
    else if (ev === 's2') { score(2); score(1); if (b[0]) { if (rng() < 0.4) score(0); else { b[2] = b[0]; b[0] = 0; } } b[1] = 'n'; }
    else if (ev === 's3') { score(2); score(1); score(0); b[2] = 'n'; }
    else if (ev === 'hr') { score(2); score(1); score(0); r++; }
    else if (b[0] && st.outs < 2 && rng() < 0.13) { st.outs += 2; b[0] = 0; }
    else { st.outs++; if (st.outs < 3) { if (b[2] && rng() < 0.45) score(2); if (b[1] && !b[2] && rng() < 0.3) { b[2] = b[1]; b[1] = 0; } } }
    return r;
  }

  const S = (C.Sim = {
    pa, advance, dice,
    edge: (str) => ((str || 50) - 50) * 0.4,

    // can this arm pitch today? (no 3 days in a row, a day after 30+ pitches, not hurt)
    rested(arm, day) {
      if (arm.il > 0 || arm.out) return false;
      if (arm.used === day) return false;
      const log = arm.log || {};
      const d1 = log[day - 1] || 0, d2 = log[day - 2] || 0;
      if (d1 > 0 && d2 > 0) return false;
      return d1 < C.BULLPEN.restPitches;
    },

    // the role the manager wants for this spot
    roleFor(inning, lead, onBase) {
      const save = C.isSaveSituation(lead, onBase);
      if (inning <= 5) return 'LR';
      if (inning >= 9) return save || lead === 0 ? 'CL' : lead < 0 && lead >= -2 ? 'MID' : 'LR';
      if (inning === 8) return save || lead === 0 ? 'SET' : lead < 0 && lead >= -2 ? 'MID' : 'LR';
      return lead >= -2 && lead <= 4 ? 'MID' : 'LR';
    },
    fallback: { CL: ['CL', 'SET', 'MID'], SET: ['SET', 'MID', 'CL'], MID: ['MID', 'LR'], LR: ['LR', 'MID'] },

    // a whole game between two clubs nobody is watching: [home runs, away runs]
    // env: where it's played and the weather (C.Parks.forGame), optional
    quickGame(rng, home, away, env) {
      const pf = env && C.Parks ? C.Parks.simFactors(env) : null;
      let h = 0, a = 0;
      const half = (x, inn, walkoff) => {
        const st = { bases: inn >= 10 ? [0, 'n', 0] : [0, 0, 0], outs: 0, irs: 0 };
        let r = 0;
        while (st.outs < 3) {
          r += advance(rng, st, pa(rng, x, pf));
          if (walkoff && h + r > a) break;
        }
        return r;
      };
      for (let inn = 1; inn <= 20; inn++) {
        a += half(S.edge(away.off || away.str) - S.edge(home.pit || home.str), inn, false);
        if (inn >= 9 && h > a) break;
        h += half(S.edge(home.off || home.str) - S.edge(away.pit || away.str), inn, inn >= 9);
        if (inn >= 9 && h !== a) break;
      }
      if (h === a) h++; // a twenty-inning tie goes to the home side
      return [h, a];
    },

    /*
     * Your team's game. ctx: { seed, day, pen (arms, each { id, role, a, log, used, il }),
     * starter: { a }, ourOff, oppOff, oppPit, level }.
     * Returns the state; state.pause is set when the manager calls your number.
     */
    start(ctx) {
      const st = {
        r: ctx.seed >>> 0, day: ctx.day, inning: 1, half: 'top', us: 0, them: 0,
        ls: { us: [], them: [] }, bases: [0, 0, 0], outs: 0, irs: 0, opp: 0,
        ourOff: ctx.ourOff, oppOff: ctx.oppOff, oppPit: ctx.oppPit,
        sp: { a: ctx.starter.a, name: ctx.starter.name || null, pid: ctx.starter.pid || null, limit: 0, pitches: 0, ra: 0, out: false }, hAg: 0,
        cur: null, apps: [], pause: null, done: false, rec: { w: null, l: null }, used: [],
        // the ballpark and weather, kept with the game so your inning is pitched in the same place
        venue: ctx.venue || null, pf: ctx.venue && C.Parks ? C.Parks.simFactors(ctx.venue) : null,
      };
      const rng = dice(st);
      const B = C.BULLPEN;
      st.sp.limit = (ctx.level === 'MLB' ? B.starterLimit.MLB : B.starterLimit.minor) + (rng() + rng() + rng() - 1.5) * B.starterSpread;
      st.cur = { sp: true };
      return S.run(st, ctx);
    },

    // after your inning: res = { us, them, outs, bases, pulled, line }
    resume(st, ctx, res) {
      const idx = st.pause.app, ap = st.apps[idx];
      const before = st.them;
      st.them = res.them; st.us = res.us;
      if (res.ls) {
        // you may have pitched into a second inning: take the engine's whole line score
        st.ls = { them: res.ls.them.slice(), us: res.ls.us.slice() };
        st.inning = res.inning;
        if (res.wentAhead) st.rec.w = ap.id; // your hitters took the lead while you were the pitcher
      } else st.ls.them[st.inning - 1] = (st.ls.them[st.inning - 1] || 0) + (st.them - before);
      const L = res.line || {};
      Object.assign(ap.o, { r: L.r || 0, on: (L.h || 0) + (L.bb || 0) + (L.hbp || 0), bf: L.bf || 0, k: L.k || 0, bb: (L.bb || 0) + (L.hbp || 0), outs: L.outs || 0, irs: L.ir || 0, h: L.h || 0, hr: L.hr || 0 });
      ap.pitches = L.pitches || 0;
      ap.mine = true;
      st.opp = res.batterIdx != null ? res.batterIdx : (st.opp + (L.bf || 0)) % 9;
      if (ap.save && (st.us - st.them <= 0 || res.blew)) ap.lostLead = true;
      if (res.inning > ap.inning) ap.innings = res.inning - ap.inning;
      if (st.pause.lead >= 0 && st.them > st.us) st.rec.l = ap.id; // they went ahead on you
      st.pause = null;
      if (res.pulled && res.outs < 3) {
        ap.pulled = true;
        st.outs = res.outs;
        st.bases = (res.bases || [0, 0, 0]).map((b) => (b ? 'i' : 0));
        st.cur = { app: idx, id: ap.id, done: true, ra: 0, pitches: 0 };
        st.resumeHalf = true;
        if (!S.change(st, ctx)) return st; // can't be you again: you're in the used list
      } else {
        st.outs = 3;
        st.cur = { app: idx, id: ap.id, done: true, ra: 0, pitches: 0 };
        st.resumeHalf = true;
      }
      return S.run(st, ctx);
    },

    // call a reliever; returns false when the call is for you (the game pauses)
    change(st, ctx) {
      const lead = st.us - st.them, on = st.bases.filter(Boolean).length;
      const want = S.roleFor(st.inning, lead, on);
      let arm = null;
      for (const role of S.fallback[want]) {
        const c = ctx.pen.filter((p) => p.role === role && !st.used.includes(p.id) && S.rested(p, st.day));
        if (c.length) { c.sort((x, y) => (x.last == null ? -999 : x.last) - (y.last == null ? -999 : y.last)); arm = c[0]; break; }
      }
      if (!arm) { // everyone's gassed: the last arm keeps going
        if (st.cur && !st.cur.sp) { st.cur.done = false; return true; }
        arm = ctx.pen.filter((p) => !p.me && p.il <= 0).sort((x, y) => (x.log[st.day - 1] || 0) - (y.log[st.day - 1] || 0))[0];
        if (!arm) return true;
      }
      st.used.push(arm.id);
      st.bases = st.bases.map((b) => (b ? 'i' : 0)); // runners already on belong to the last pitcher
      st.irs = 0;
      const ap = { id: arm.id, role: arm.role, want, inning: st.inning, enter: lead, on, outs: st.outs, save: C.isSaveSituation(lead, on),
        o: { r: 0, on: 0, bf: 0, k: 0, bb: 0, outs: 0, irs: 0, ir: on, h: 0, hr: 0 }, pitches: 0, lostLead: false, pulled: false, innings: 0 };
      st.apps.push(ap);
      if (arm.me) {
        ap.mine = true;
        st.pause = { app: st.apps.length - 1, role: arm.role, want, inning: st.inning, lead, us: st.us, them: st.them,
          bases: st.bases.map(Boolean), outs: st.outs, batterIdx: st.opp, ls: { us: st.ls.us.slice(), them: st.ls.them.slice() },
          noHit: !st.hAg, sp: st.sp.name, spPid: st.sp.pid };
        return false;
      }
      st.cur = { app: st.apps.length - 1, id: arm.id, ra: 0, pitches: 0 };
      return true;
    },

    run(st, ctx) {
      const rng = dice(st);
      const armOf = (id) => ctx.pen.find((p) => p.id === id);
      while (!st.done) {
        if (st.half === 'top') {
          if (!st.resumeHalf) {
            st.bases = st.inning >= 10 ? [0, 'i', 0] : [0, 0, 0];
            st.outs = 0; st.irs = 0;
            st.ls.them[st.inning - 1] = st.ls.them[st.inning - 1] || 0;
            // the starter's day ends before the 8th, or before the 7th once he's past 85
            if (st.cur && st.cur.sp && (st.sp.out || st.inning >= 8 || (st.inning >= 7 && st.sp.pitches > 85))) { st.sp.out = true; st.cur = null; }
            if (st.cur && st.cur.done) st.cur = null;
            if (!st.cur && !S.change(st, ctx)) return st;
          } else st.resumeHalf = false;
          while (st.outs < 3) {
            const lead = st.us - st.them;
            // pitching changes mid-inning
            if (st.cur.sp && (st.sp.pitches >= st.sp.limit || st.sp.ra >= 5)) { st.sp.out = true; if (!S.change(st, ctx)) return st; continue; }
            if (!st.cur.sp) {
              const ap = st.apps[st.cur.app];
              if (!ap.pulled && ap.enter >= 0 && lead < 0) { ap.pulled = true; if (!S.change(st, ctx)) return st; continue; }
              if (!ap.pulled && ap.role !== 'CL' && st.cur.ra >= 2 && lead >= 0 && lead <= 1 && st.bases.filter(Boolean).length >= 2 && rng() < 0.5) { ap.pulled = true; if (!S.change(st, ctx)) return st; continue; }
            }
            const a = st.cur.sp ? st.sp.a : armOf(st.cur.id).a;
            const ev = pa(rng, st.oppOff - a, st.pf);
            const irs0 = st.irs, outs0 = st.outs, ahead = st.us - st.them;
            const r = advance(rng, st, ev);
            st.them += r; st.ls.them[st.inning - 1] += r;
            st.opp = (st.opp + 1) % 9;
            if (/s|hr/.test(ev)) st.hAg = (st.hAg || 0) + 1; // hits off our staff, for a no-hitter going
            if (st.cur.sp) { st.sp.pitches += PITCHES[ev]; st.sp.ra += r; }
            else {
              const ap = st.apps[st.cur.app], own = r - (st.irs - irs0);
              st.cur.pitches += PITCHES[ev]; st.cur.ra += own; ap.pitches += PITCHES[ev];
              ap.o.bf++; ap.o.r += own; ap.o.irs += st.irs - irs0; ap.o.outs += Math.min(3, st.outs) - outs0;
              if (ev === 'k') ap.o.k++;
              if (ev === 'bb' || ev === 'hbp') ap.o.bb++;
              if (ev !== 'k' && ev !== 'out') ap.o.on++;
              if (/s|hr/.test(ev)) ap.o.h++;
              if (ev === 'hr') ap.o.hr++;
              if (ap.save && st.us - st.them <= 0) ap.lostLead = true;
            }
            if (ahead >= 0 && st.them > st.us) st.rec.l = st.cur.sp ? 'sp' : st.cur.id;
          }
          // inning over for our side
          if (st.cur && !st.cur.sp && !st.cur.done) {
            const ap = st.apps[st.cur.app];
            ap.innings++;
            const lead = st.us - st.them;
            // a long man can stay out in a blowout or after an early knockout
            const keep = !ap.mine && !(armOf(ap.id) || {}).me && ap.role === 'LR' && (Math.abs(lead) >= 4 || st.inning <= 5) && st.cur.pitches < (st.inning <= 5 ? 50 : 30);
            if (!keep) st.cur.done = true;
          }
          if (st.inning >= 9 && st.us > st.them) { st.done = true; break; }
          st.half = 'bot';
        } else {
          const b = { bases: st.inning >= 10 ? [0, 'n', 0] : [0, 0, 0], outs: 0, irs: 0 };
          let r = 0;
          const behind = st.us <= st.them;
          while (b.outs < 3) {
            r += advance(rng, b, pa(rng, st.ourOff - st.oppPit, st.pf));
            if (st.inning >= 9 && st.us + r > st.them) break;
          }
          const was = st.us - st.them;
          st.us += r; st.ls.us[st.inning - 1] = r;
          // took the lead: whoever pitched last for us is in line for the win
          if (was <= 0 && st.us > st.them) {
            const last = st.cur && !st.cur.sp ? st.cur.id : st.cur && st.cur.sp ? 'sp' : (st.apps.length ? st.apps[st.apps.length - 1].id : 'sp');
            st.rec.w = last;
          }
          void behind;
          if (st.inning >= 9 && st.us !== st.them) { st.done = true; break; }
          st.inning++;
          st.half = 'top';
          if (st.inning > 20) { st.us++; st.done = true; }
        }
      }
      return S.finish(st, ctx);
    },

    // decisions: save, hold, blown save, win, loss
    finish(st, ctx) {
      const won = st.us > st.them;
      const lastIdx = st.apps.length - 1;
      st.apps.forEach((ap, i) => {
        const res = [];
        if (ap.save) {
          if (ap.lostLead) res.push('BS');
          else if (i === lastIdx && won) res.push('SV');
          else res.push('HLD');
        }
        if (won && st.rec.w === ap.id && !res.includes('SV')) res.push('W');
        if (!won && st.rec.l === ap.id) res.push('L');
        ap.res = res.join(', ');
        ap.kind = res.includes('SV') ? 'SV' : res.includes('BS') ? 'BS' : res.includes('HLD') ? 'HLD' : res.includes('W') ? 'W' : res.includes('L') ? 'L' : '';
      });
      st.won = won;
      st.done = true;
      return st;
    },

    // stamp a finished game on the arms (pitch counts for rest, last day used)
    stamp(st, ctx) {
      for (const ap of st.apps) {
        const arm = ctx.pen.find((p) => p.id === ap.id);
        if (!arm) continue;
        arm.log = arm.log || {};
        arm.log[st.day] = Math.round(ap.pitches) || 1;
        arm.last = st.day;
        for (const d in arm.log) if (+d < st.day - 3) delete arm.log[d];
      }
    },
  });
})(window.CLOSER);
