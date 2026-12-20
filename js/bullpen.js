/*
 * BUMP DAY — bullpen roles, team trust, org trust, promotions, league setup
 * and generated league records. Extends C.Career (no DOM, node-testable).
 *
 * Team trust (the manager) sets your role every day and starts over with every new team.
 * Org trust (the front office) carries across one organization and decides where you
 * start after a move and when you go up or down.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const gauss = (rng) => { let u = 0; for (let i = 0; i < 6; i++) u += rng(); return u - 3; };
  const LV = () => C.CAREER_LEVELS;
  const lvIdx = (id) => LV().findIndex((l) => l.id === id);
  const BASE_ORGS = C.ORGS.slice();
  const BASE_SHARE = C.MONEY.dayPayShare;

  const B = (C.Bullpen = {
    /* ---------- league setup ---------- */
    settings(career) {
      const d = C.LEAGUE_OPTS.defaults;
      const s = (career && career.settings) || {};
      return { games: s.games || d.games, teams: s.teams || d.teams, staff: s.staff || d.staff };
    },
    // point the global tables at this career's league (one career is active at a time)
    apply(career) {
      const st = B.settings(career);
      C.ORGS = BASE_ORGS.concat(C.ORGS_MORE.slice(0, Math.max(0, st.teams - BASE_ORGS.length)));
      C.MONEY.seasonGames = st.games;
      C.MONEY.tradeDeadline = Math.round((st.games * 2) / 3);
      C.MONEY.dayPayShare = (BASE_SHARE * 60) / st.games;
      C.Career.clearFarmCache && C.Career.clearFarmCache();
      return st;
    },
    // scaled by season length: minimum outings, award minimums, training
    lenMult(career) { return B.settings(career).games / 60; },
    minOutings(career, lv) { return Math.round((lv.minOutings || 0) * B.lenMult(career)); },
    division(career, team) {
      const n = B.settings(career).teams;
      const t = C.ORGS.find((o) => o.name === (team.org || team.name)) || team;
      return n >= 18 ? (C.DIVS[n] || {})[t.abbr] || null : null;
    },
    staffSlots(career) { return (C.BULLPEN.staffs[B.settings(career).staff] || C.BULLPEN.staffs.small).slots; },
    recommendedStaff(games) { return games >= 81 ? 'large' : 'small'; },

    /* ---------- the bullpen ---------- */
    roleName: (r) => (C.BULLPEN.roles[r] || {}).name || r,

    // a fresh pen for the team you just joined; you slot in by plain rank (no incumbency against you)
    makePen(career, startTT) {
      const lv = career.level, pro = lv === 'MLB';
      const team = career.team.name;
      const year = (career.season && career.season.year) || 1;
      const rng = C.makeRng(hash(career.seed + '|' + team + '|' + year + '|' + (career.games || 0)));
      const BP = C.BULLPEN, slots = B.staffSlots(career);
      const seen = {}, arms = [];
      const nm = () => {
        let n;
        do n = C.NAMES.first[Math.floor(rng() * C.NAMES.first.length)] + ' ' + C.NAMES.last[Math.floor(rng() * C.NAMES.last.length)];
        while (seen[n] || n === career.pitcher.name);
        seen[n] = 1;
        return n;
      };
      const count = {};
      // the living league: the arms really on this team (people.js), dealt the same trust a fresh pen gets
      const real = C.People ? C.People.penArms(career, career.team, lv, slots) : null;
      if (real) {
        const k2 = {};
        slots.slice(0, real.length).forEach((role, i) => {
          const k = (k2[role] = (k2[role] || 0) + 1) - 1;
          const trs = (pro ? BP.trustPro : BP.trustMinor)[role] || [40];
          const spreadT = role === 'CL' && pro ? BP.proCloserSpread : 4;
          const r = real[i];
          arms.push({ id: 'a' + i, pid: r.pid, name: r.name, role, a: r.a, tt: Math.round(clamp(trs[Math.min(k, trs.length - 1)] + gauss(rng) * spreadT / 2, 5, 95)),
            age: r.age, il: 0, log: {}, last: null, st: { g: 0, sv: 0, hld: 0, bs: 0, r: 0, outs: 0, k: 0, bb: 0 }, form: [], since: career.games || 0 });
          C.People.met(career, r.pid);
        });
      } else slots.forEach((role, i) => {
        const k = (count[role] = (count[role] || 0) + 1) - 1;
        const abil = (BP.ability[role] || [0])[Math.min(k, (BP.ability[role] || [0]).length - 1)];
        const trs = (pro ? BP.trustPro : BP.trustMinor)[role] || [40];
        const tt = trs[Math.min(k, trs.length - 1)];
        const spreadA = role === 'CL' && pro ? 6 : 4, spreadT = role === 'CL' && pro ? BP.proCloserSpread : 4;
        arms.push({ id: 'a' + i, name: nm(), role, a: +(abil + gauss(rng) * spreadA / 2).toFixed(1), tt: Math.round(clamp(tt + gauss(rng) * spreadT / 2, 5, 95)),
          age: 23 + Math.floor(rng() * 11), il: 0, log: {}, last: null, st: { g: 0, sv: 0, hld: 0, bs: 0, r: 0, outs: 0, k: 0, bb: 0 }, form: [] });
      });
      if (!real) arms.pop(); // you take a long-relief spot
      const me = { id: 'me', me: true, name: career.pitcher.name, role: 'LR', a: 0, tt: Math.round(clamp(startTT, 0, 100)), il: 0, log: {}, last: null, form: [] };
      arms.push(me);
      // plain rank on arrival
      arms.sort((x, y) => y.tt - x.tt);
      arms.forEach((p, i) => { p.role = slots[i]; });
      career.pen = { team, level: lv, year, arms, born: career.games || 0 };
      career.role = me.role;
      return career.pen;
    },
    me(career) { return career.pen && career.pen.arms.find((p) => p.me); },
    pen(career) {
      if (!C.Career.isPro(career) || !career.team) return null;
      if (!career.pen || career.pen.team !== career.team.name || career.pen.level !== career.level) {
        B.makePen(career, B.startTT(career, 'join'));
      }
      return career.pen;
    },

    // reorder the depth chart: a challenger needs to beat the arm above him by the incumbency margin
    assign(career) {
      const pen = career.pen;
      if (!pen) return null;
      const slots = B.staffSlots(career);
      const order = pen.arms;
      const inc = C.BULLPEN.incumbency;
      const before = (B.me(career) || {}).role;
      const hurt = (p) => p.il > 0 || p.out;
      for (let pass = 0; pass < order.length; pass++) {
        for (let i = 0; i < order.length - 1; i++) {
          const up = order[i], dn = order[i + 1];
          if (hurt(up) && !hurt(dn)) { order[i] = dn; order[i + 1] = up; continue; }
          if (hurt(dn)) continue;
          // same job: just the order inside it; a different job takes beating the holder by the margin
          const need = slots[i] === slots[i + 1] ? 0 : inc;
          if (dn.tt > up.tt + need && !(up.me && B.promised(career, i))) { order[i] = dn; order[i + 1] = up; }
        }
      }
      order.forEach((p, i) => { p.role = slots[i]; });
      const me = B.me(career);
      career.role = me ? me.role : null;
      return before && me && before !== me.role ? { from: before, to: me.role } : null;
    },
    // a free-agent promise holds your slot for the first few outings
    promised(career, slotIdx) {
      const pr = career.promise;
      if (!pr || pr.left <= 0) return false;
      return B.staffSlots(career)[slotIdx] === pr.role;
    },

    // team trust change for one outing (o: r, on, k, bb, ir, irs; kind: SV/HLD/BS/W/L/'')
    outingDelta(o, role, kind, pulled) {
      const BP = C.BULLPEN;
      let raw = o.r === 0 ? 3 : o.r === 1 ? -2 : o.r === 2 ? -5 : -8;
      raw += 0.5 * (o.k || 0) - (o.bb || 0) + ((o.on || 0) === 0 ? 1 : 0) + Math.max(0, (o.ir || 0) - (o.irs || 0)) - 1.5 * (o.irs || 0);
      if (kind === 'SV') raw += 3;
      if (kind === 'HLD') raw += 2;
      if (kind === 'BS') raw -= 6;
      if (pulled) raw -= 4;
      const lev = (BP.roles[role] || BP.roles.MID).leverage;
      return clamp((raw - BP.center) * lev * BP.step, -10.5, 7);
    },

    // after every game your team plays: teammates' trust, form, injuries; then the depth chart
    afterGame(career, st, mineApp) {
      const pen = career.pen;
      if (!pen || !st) return null;
      const BP = C.BULLPEN;
      const pro = career.level === 'MLB';
      const rng = C.makeRng(hash(career.seed + '|inj|' + st.day + '|' + career.games));
      C.Sim.stamp(st, { pen: pen.arms });
      for (const ap of st.apps) {
        const arm = pen.arms.find((p) => p.id === ap.id);
        if (!arm || arm.me) continue;
        const d = B.outingDelta(ap.o, ap.role, ap.kind, ap.pulled);
        const anchor = (pro ? BP.anchorPro : BP.anchorMinor) + arm.a * BP.anchorPerA;
        arm.tt = clamp(arm.tt + d, 0, 100);
        arm.tt += (anchor - arm.tt) * BP.drift;
        arm.tt = Math.round(arm.tt * 10) / 10;
        const s = arm.st;
        s.g++; s.r += ap.o.r; s.outs += ap.o.outs; s.k += ap.o.k; s.bb += ap.o.bb;
        if (ap.kind === 'SV') s.sv++;
        if (ap.kind === 'HLD') s.hld++;
        if (ap.kind === 'BS') s.bs++;
        arm.form = (arm.form || []).concat([ap.o.r === 0 && ap.kind !== 'BS' ? 1 : 0]).slice(-5);
        // the manager loses faith fast in a closer who keeps blowing it
        B.streakRule(career, arm, ap);
        if (rng() < BP.injury) {
          arm.il = 8 + Math.floor(rng() * 13);
          (career.events = career.events || []).push({ g: career.games, text: `${arm.name} (${B.roleName(arm.role).toLowerCase()}) goes on the injured list.` });
        }
      }
      void mineApp;
      return B.assign(career);
    },
    streakRule(career, arm, ap) {
      if (!ap.save && ap.kind !== 'BS') return;
      arm.chances = (arm.chances || []).concat([ap.kind === 'BS' ? 0 : 1]).slice(-5);
      const ch = arm.chances;
      if (ch.length >= 2 && ch[ch.length - 1] === 0 && ch[ch.length - 2] === 0) arm.tt -= 10;
      if (arm.role === 'CL' && ch.filter((x) => x === 0).length >= 3) {
        const su = career.pen.arms.find((p) => p.role === 'SET');
        if (su) arm.tt = Math.min(arm.tt, su.tt - C.BULLPEN.incumbency - 1);
      }
    },
    // a day off for everyone: injuries heal
    tick(career) {
      const pen = career.pen;
      if (!pen) return;
      pen.arms.forEach((p) => { if (!p.me && p.il > 0) p.il--; });
    },

    // the context the game sim needs for your team today
    ctx(career, opp, day, seed) {
      const pen = B.pen(career);
      const me = B.me(career);
      const lv = C.Career.level(career);
      const S = C.Sim;
      const s = career.season;
      const us = s.teams.find((t) => t.me) || { str: 50 };
      // you sit if you're hurt, suspended, worn out, or need the rest
      me.out = !!(career.il > 0 || career.suspended > 0 || C.Career.energy(career) < C.BULLPEN.minEnergy || (career.pending && career.pending.type));
      me.a = C.talent(career.pitcher) - (lv.bar || 0);
      const rot = B.rotation(career, us);
      return { seed, day, pen: pen.arms, starter: rot[(s.day || 0) % rot.length], ourOff: S.edge(us.off || us.str), oppOff: S.edge(opp.off || opp.str), oppPit: S.edge(opp.pit || opp.str), level: lv.id };
    },
    rotation(career, team) {
      const rng = C.makeRng(hash(career.seed + '|rot|' + team.name + '|' + ((career.season && career.season.year) || 1)));
      const e = C.Sim.edge(team.pit || team.str);
      const real = C.People && C.People.has(career) && C.People.orgOfTeam(team) >= 0 ? C.People.starters(career, C.People.orgOfTeam(team), career.level) : [];
      // real starters: the club's edge, then each arm's own talent against the rotation's average
      const five = real.slice(0, 5), mean = five.length ? five.reduce((u, x) => u + x.t, 0) / five.length : 0;
      return [2, 1, 0, -1, -2].map((o, i) => ({ a: e + (five.length === 5 ? clamp((real[i].t - mean) * 0.35, -4, 4) : o) + gauss(rng), name: real[i] ? real[i].n : null, pid: real[i] ? real[i].id : null, th: real[i] ? real[i].th : null }));
    },

    /* ---------- your outing: trust and the front office ---------- */
    myOuting(career, app, line, lvId) {
      const me = B.me(career);
      if (!me || !app) return null;
      const BP = C.BULLPEN;
      const o = { r: line.r, on: line.h + line.bb + line.hbp, k: line.k, bb: line.bb + line.hbp, ir: app.o.ir || 0, irs: line.ir || 0 };
      let d = B.outingDelta(o, app.role, app.kind, app.pulled);
      if (C.Story) d *= C.Story.trustMult(career, d); // the manager's personality (story.js)
      const before = me.tt;
      me.tt = clamp(me.tt + d, 0, 100);
      me.form = (me.form || []).concat([o.r === 0 && app.kind !== 'BS' ? 1 : 0]).slice(-5);
      if (me.form.length === 5 && me.form.every((x) => x)) me.tt = clamp(me.tt + 1, 0, 100);
      B.streakRule(career, me, app);
      me.tt += (B.ot(career) - me.tt) * BP.drift;
      me.tt = Math.round(me.tt * 10) / 10;
      if (career.promise && career.promise.left > 0) career.promise.left--;
      // the evaluation log: last outings at this level
      career.evalLog = (career.evalLog || []).concat([{ lv: lvId, outs: line.outs, r: line.r, bf: line.bf, k: line.k, bb: line.bb + line.hbp, on: o.on }]).slice(-20);
      return { tt: Math.round(me.tt - before) };
    },

    ot(career) {
      if (career.ot == null || career.otOrg !== (career.org && career.org.name)) {
        career.ot = career.ot == null ? C.ORGTRUST.pedigree((career.draft && career.draft.round) || 10) : career.ot;
        career.otOrg = career.org && career.org.name;
      }
      return career.ot;
    },
    bumpOT(career, d) { career.ot = clamp(Math.round((B.ot(career) + d) * 10) / 10, 0, 100); return career.ot; },
    otWord(v) { return v >= 85 ? 'Org favourite' : v >= 70 ? 'Top prospect' : v >= 50 ? 'On the radar' : v >= 30 ? 'Organisational depth' : 'On thin ice'; },

    // the rolling evaluation: 50 = average for the level
    evalScore(career) {
      const all = career.evalLog || [];
      const here = all.filter((x) => x.lv === career.level);
      const W = C.ORGTRUST.evalWindow;
      let L = here.slice(-W).map((x) => Object.assign({ w: 1 }, x));
      if (L.length < W) L = all.filter((x) => x.lv !== career.level).slice(-(W - L.length)).map((x) => Object.assign({ w: 0.5 }, x)).concat(L);
      if (!L.length) return { e: 50, ra9: null, k: null, bb: null, whip: null, n: 0 };
      let outs = 0, r = 0, bf = 0, k = 0, bb = 0, on = 0;
      L.forEach((x) => { outs += x.outs * x.w; r += x.r * x.w; bf += x.bf * x.w; k += x.k * x.w; bb += x.bb * x.w; on += x.on * x.w; });
      const ip = Math.max(outs / 3, 0.1), w = ip / (ip + 6);
      const ra9 = (r * 9) / ip, kp = bf ? k / bf : 0.22, bbp = bf ? bb / bf : 0.09, whip = on / ip;
      const rr = ra9 * w + 4 * (1 - w), kk = kp * w + 0.22 * (1 - w), bbb = bbp * w + 0.09 * (1 - w), ww = whip * w + 1.3 * (1 - w);
      const e = clamp(50 + 5 * (4 - Math.min(9, rr)) + 200 * (kk - 0.22) + 267 * (0.09 - bbb) + 26.7 * (1.3 - ww), 0, 100);
      return { e: Math.round(e), ra9: +ra9.toFixed(2), k: Math.round(kp * 100), bb: Math.round(bbp * 100), whip: +whip.toFixed(2), n: here.slice(-W).length };
    },

    // every few outings: org trust moves, then promotion and demotion checks
    review(career) {
      const lv = C.Career.level(career);
      if (lv.rounds) return null;
      const n = career.levelGames || 0;
      const full = n % C.ORGTRUST.every === 0; // the full review: org trust and demotions
      const lvl = LV()[lvIdx(lv.id)];
      // once you've hit the level's minimum, they look at a promotion after every outing
      if (!full) {
        if (lv.id === 'MLB' || n < B.minOutings(career, lvl)) return null;
        if (career.season && career.season.post && !career.season.post.done) return null;
        const c2 = B.promoChecks(career);
        if (c2 && c2.all) return { promote: c2.next };
        if (c2 && c2.blocked === 'opening') return { waiting: true };
        return null;
      }
      const E = B.evalScore(career).e;
      const tal = C.talent(career.pitcher);
      const stuff = clamp(50 + 2.5 * (tal - (lv.bar || 0)), 0, 100);
      const seasons = (career.seasons || []).length;
      const seed = C.ORGTRUST.pedigree((career.draft && career.draft.round) || 10);
      const ped = 50 + (seed - 50) * Math.max(0, 1 - 0.25 * seasons);
      const ageAdj = clamp(2 * ((C.ORGTRUST.typicalAge[lv.id] || 24) - (career.age || 22)), -8, 8);
      const target = 0.55 * E + 0.25 * stuff + 0.2 * ped + ageAdj;
      const ot = B.ot(career);
      career.ot = Math.round((ot + (target - ot) * C.ORGTRUST.pull) * 10) / 10;
      if (career.season && career.season.post && !career.season.post.done) return null; // no moves in the playoffs
      const chk = B.promoChecks(career);
      if (chk && chk.all) return { promote: chk.next };
      if (chk && chk.blocked === 'opening') return { waiting: true };
      const dem = B.demoteCheck(career);
      if (dem) return { demote: dem };
      return null;
    },
    // the five promotion checks, with numbers (also what the UI shows)
    promoChecks(career, dry) {
      const lv = C.Career.level(career);
      if (lv.rounds || lv.id === 'MLB') return null;
      const nxt = LV()[lvIdx(lv.id) + 1];
      const P = C.PROMO;
      const tal = C.talent(career.pitcher);
      const E = B.evalScore(career).e;
      const ot = B.ot(career);
      const minG = B.minOutings(career, lv);
      const ageB = clamp(1.5 * ((C.ORGTRUST.typicalAge[lv.id] || 24) - (career.age || 22)), -6, 6);
      const ps = Math.round(E + 0.5 * (ot - 50) + ageB + clamp(0.5 * (tal - (lv.bar || 0)), -5, 5));
      const need = (nxt.bar || 0) - (P.gap[lv.id] || 12);
      const c = {
        next: nxt.id, nextName: nxt.name,
        outings: { have: career.levelGames || 0, need: minG, ok: (career.levelGames || 0) >= minG },
        stuff: { have: Math.round(tal), need, ok: tal >= need },
        eval: { have: E, need: P.minEval, ok: E >= P.minEval },
        score: { have: ps, need: P.score[lv.id] || 60, ok: ps >= (P.score[lv.id] || 60) },
        opening: { ok: true, text: '' },
      };
      if (nxt.id === 'MLB') {
        const s = career.season;
        const sept = s && s.day >= Math.round(C.MONEY.seasonGames * P.septAt);
        const hurt = (career.proIL || 0);
        const chance = sept ? P.septOpening : P.opening + P.openingPerIL * hurt;
        c.opening.chance = chance;
        c.opening.text = sept ? 'September call-ups: rosters expand' : hurt ? `${hurt} big-league reliever${hurt > 1 ? 's' : ''} hurt` : 'Waiting on a spot in the big-league pen';
        if (!dry) {
          const rng = C.makeRng(hash(career.seed + '|open|' + career.games));
          c.opening.ok = rng() < chance;
        } else c.opening.ok = null;
      }
      const base = c.outings.ok && c.stuff.ok && c.eval.ok && c.score.ok;
      c.all = base && c.opening.ok === true;
      if (base && !c.opening.ok) c.blocked = 'opening';
      return c;
    },
    demoteCheck(career) {
      const lv = C.Career.level(career);
      const P = C.PROMO;
      if (lv.rounds || lvIdx(lv.id) <= lvIdx('R')) return null;
      if ((career.levelGames || 0) < P.demoteMinOutings) return null;
      const E = B.evalScore(career).e;
      const me = B.me(career);
      const tt = me ? me.tt : 50;
      const D = (50 - E) + 0.5 * (25 - tt) - 0.4 * (B.ot(career) - 50);
      if (lv.id === 'MLB') {
        const c = C.Career.contract(career);
        if (C.Career.service(career) >= P.protectService || c.kind === 'fa') return null;
        return D >= P.demotePro ? { to: 'AAA', option: true, d: Math.round(D) } : null;
      }
      return D >= P.demote ? { to: LV()[lvIdx(lv.id) - 1].id, d: Math.round(D) } : null;
    },

    // starting team trust for a move
    startTT(career, kind) {
      const ot = B.ot(career);
      if (career.level === 'MLB' && !career.wasPro) return Math.min(ot - 12, C.BULLPEN.rookieCap);
      if (kind === 'promote') return ot - 3 + (ot >= 70 && career.level !== 'MLB' ? 5 : 0);
      return ot;
    },
    // new org: seed its trust from your season, contract and how you got there
    seedOT(career, how) {
      const E = B.evalScore(career).e;
      const c = C.Career.contract(career);
      let ot = 45 + 0.6 * clamp(E - 50, -15, 20);
      if (c.kind === 'arb') ot += 4;
      if (c.kind === 'fa') ot += c.salary >= 15e6 ? 15 : c.salary >= 10e6 ? 12 : c.salary >= 5e6 ? 8 : 0;
      if (how === 'requested') ot += C.ORGTRUST.events.tradeAsk;
      if (how === 'deadline') ot += 5;
      const sv = C.Career.totals(career, ['MLB']).sv;
      ot += sv >= 100 ? 5 : sv >= 50 ? 3 : 0;
      career.ot = Math.round(clamp(ot, 10, 95));
      career.otOrg = career.org && career.org.name;
      return career.ot;
    },

    /* ---------- free agency: a promised role ---------- */
    grade(career) {
      const h = (career.mlb && career.mlb.history) || [];
      const e = (x) => (x && x.e != null ? x.e : 50);
      const a = h[h.length - 1], b = h[h.length - 2];
      return b ? (2 * e(a) + e(b)) / 3 : e(a);
    },
    // what role a club would promise you, from its current pen
    offerRole(career, team) {
      const rng = C.makeRng(hash(career.seed + '|fa|' + team.name + '|' + ((career.mlb && career.mlb.seasons) || 0)));
      const g = B.grade(career);
      const F = C.FA_ROLE;
      const clA = 6 + gauss(rng) * 3, clTT = 80 + gauss(rng) * 5, clHurt = rng() < 0.06;
      const suA = 3 + gauss(rng) * 2;
      const clG = 50 + 4 * clA, suG = 50 + 4 * suA;
      const mine = career.pen && career.org && team.name === career.org.name;
      if (mine) { const me = B.me(career); const r = me ? me.role : 'MID'; return { role: r === 'LR' ? 'MID' : r, why: 'Your current role' }; }
      if (g >= clG + F.margin || clTT < F.unsettled || clHurt) return { role: 'CL', why: clHurt ? 'Their closer is hurt' : clTT < F.unsettled ? 'No settled closer' : `You grade ${Math.round(g)}, their closer ${Math.round(clG)}` };
      if (g >= suG + F.margin) return { role: 'SET', why: `Their closer grades ${Math.round(clG)} to your ${Math.round(g)}` };
      return { role: 'MID', why: `They have a closer (${Math.round(clG)}) and a setup man (${Math.round(suG)}) ahead of you` };
    },
    // a signed promise: start in that role, protected for a few outings
    keepPromise(career, role) {
      if (!role) return;
      career.promise = { role, left: C.FA_ROLE.window, team: career.org && career.org.name };
    },
    applyPromise(career) {
      const pr = career.promise;
      if (!pr || !career.pen || pr.applied) return;
      const me = B.me(career);
      const holder = career.pen.arms.find((p) => p.role === pr.role && !p.me);
      if (me && holder) me.tt = Math.max(me.tt, holder.tt + 7);
      pr.applied = true;
      B.assign(career);
    },

    /* ---------- generated league records ---------- */
    // 50 seasons of league history in the chosen league; stepped so the page never locks up
    historyStart(career) {
      const st = B.settings(career);
      const rng = C.makeRng(hash(career.seed + '|history'));
      const slots = C.BULLPEN.staffs[st.staff].slots;
      const orgs = BASE_ORGS.concat(C.ORGS_MORE.slice(0, Math.max(0, st.teams - BASE_ORGS.length)));
      let id = 0;
      const nm = () => C.NAMES.first[Math.floor(rng() * C.NAMES.first.length)] + ' ' + C.NAMES.last[Math.floor(rng() * C.NAMES.last.length)];
      const arm = (e) => ({ id: 'h' + id++, name: nm(), age: 22 + Math.floor(rng() * 8), base: e + gauss(rng) * 2, csv: 0, chld: 0, streak: 0, log: {}, il: 0, last: null });
      const teams = orgs.map((o) => ({ name: o.name, abbr: o.abbr, str: 50 }));
      teams.forEach((t) => { t.pen = slots.map(() => arm(0)); });
      return { v: 1, games: st.games, teams: teams.length, year: 0, seasons: 50, startYear: 2026 - 50, seed: hash(career.seed + '|h'), state: { teams, id }, book: { season: [], career: [], streak: [], seasonHld: [], careerHld: [] }, done: false };
    },
    historyStep(career, h, seasons) {
      if (h.done) return h;
      const slots = C.BULLPEN.staffs[B.settings(career).staff].slots;
      const S = C.Sim;
      const teams = h.state.teams;
      const top = (list, entry, n) => { list.push(entry); list.sort((a, b) => b.v - a.v); list.length = Math.min(list.length, n || 5); };
      for (let k = 0; k < (seasons || 1) && h.year < h.seasons; k++, h.year++) {
        const rng = C.makeRng(h.seed + h.year * 7919);
        const yr = h.startYear + h.year;
        teams.forEach((t) => {
          t.str = clamp(50 + gauss(rng) * 7, 34, 66);
          const e = S.edge(t.str);
          t.pen.forEach((p) => { p.a = p.base + e * 0.5 + (p.age < 27 ? 1 : p.age > 31 ? -(p.age - 31) * 1.2 : 0) + gauss(rng) * 0.8; p.ssv = 0; p.shld = 0; p.log = {}; p.last = null; });
          t.pen.sort((a, b) => b.a - a.a);
          t.pen.forEach((p, i) => { p.role = slots[i]; });
          t.rot = [2, 1, 0, -1, -2].map((o) => ({ a: e + o + gauss(rng) }));
        });
        for (let g = 0; g < h.games; g++) {
          for (const t of teams) {
            const opp = teams[Math.floor(rng() * teams.length)];
            const st = S.start({ seed: (rng() * 4294967296) >>> 0, day: g, pen: t.pen, starter: t.rot[g % 5], ourOff: S.edge(t.str), oppOff: S.edge(opp.str), oppPit: S.edge(opp.str), level: 'MLB' });
            S.stamp(st, { pen: t.pen });
            for (const ap of st.apps) {
              const p = t.pen.find((x) => x.id === ap.id);
              if (!p) continue;
              if (ap.kind === 'SV') { p.ssv++; p.csv++; p.streak++; if (p.streak > (p.best || 0)) { p.best = p.streak; p.bestYr = yr; p.bestTeam = t.name; } }
              else if (ap.kind === 'BS') p.streak = 0;
              if (ap.kind === 'HLD') { p.shld++; p.chld++; }
            }
          }
        }
        teams.forEach((t) => t.pen.forEach((p) => {
          if (p.ssv) top(h.book.season, { v: p.ssv, name: p.name, team: t.name, year: yr });
          if (p.shld) top(h.book.seasonHld, { v: p.shld, name: p.name, team: t.name, year: yr });
          p.lastTeam = t.name;
        }));
        // the offseason: age, retire, move
        teams.forEach((t) => {
          t.pen = t.pen.map((p) => {
            p.age++;
            const gone = (p.age >= 35 && rng() < 0.5) || p.age >= 39 || rng() < 0.08;
            if (!gone) return p;
            B.retireArm(h, p, yr);
            const n = { id: 'h' + h.state.id++, name: C.NAMES.first[Math.floor(rng() * C.NAMES.first.length)] + ' ' + C.NAMES.last[Math.floor(rng() * C.NAMES.last.length)], age: 22 + Math.floor(rng() * 4), base: gauss(rng) * 2, csv: 0, chld: 0, streak: 0, log: {}, il: 0, last: null };
            return n;
          });
        });
        for (let i = 0; i < teams.length; i++) {
          const a = teams[Math.floor(rng() * teams.length)], b = teams[Math.floor(rng() * teams.length)];
          const x = Math.floor(rng() * a.pen.length), z = Math.floor(rng() * b.pen.length);
          [a.pen[x], b.pen[z]] = [b.pen[z], a.pen[x]];
        }
      }
      if (h.year >= h.seasons) {
        // active arms count too
        teams.forEach((t) => t.pen.forEach((p) => B.retireArm(h, p, h.startYear + h.seasons)));
        // the arms still pitching carry into the living league (people.js takes them and drops this)
        h.final = teams.map((t) => t.pen.slice().sort((a, b) => b.a - a.a).map((p) => ({ name: p.name, age: p.age, csv: p.csv, chld: p.chld })));
        h.done = true;
        delete h.state;
      }
      return h;
    },
    retireArm(h, p, yr) {
      const top = (list, entry) => { list.push(entry); list.sort((a, b) => b.v - a.v); list.length = Math.min(list.length, 5); };
      if (p.csv) top(h.book.career, { v: p.csv, name: p.name, team: p.lastTeam, year: yr });
      if (p.chld) top(h.book.careerHld, { v: p.chld, name: p.name, team: p.lastTeam, year: yr });
      if (p.best) top(h.book.streak, { v: p.best, name: p.name, team: p.bestTeam, year: p.bestYr });
    },
    // run the whole thing now (draft day, or an old save)
    historyFinish(career) {
      if (career.history && career.history.done) return career.history;
      const h = career.history && career.history.state ? career.history : B.historyStart(career);
      while (!h.done) B.historyStep(career, h, 5);
      career.history = h;
      return h;
    },
    // the records to chase, from the history (falls back to the fixed list)
    records(career) {
      const h = career && career.history;
      const R = C.RECORDS_FIXED || C.RECORDS;
      if (!h || !h.done) return R;
      const f = (k, label, fb) => {
        const b = h.book[k][0];
        return b ? { label, value: b.v, holder: b.name, team: b.team, year: b.year } : fb;
      };
      return {
        season: f('season', 'Most saves in a season', R.season),
        career: f('career', 'Most career saves', R.career),
        streak: f('streak', 'Most saves in a row', R.streak),
        seasonHld: f('seasonHld', 'Most holds in a season', { label: 'Most holds in a season', value: 24, holder: 'Vic Moreno' }),
        careerHld: f('careerHld', 'Most career holds', { label: 'Most career holds', value: 200, holder: 'Sal Okafor' }),
      };
    },
  });
})(window.CLOSER);
