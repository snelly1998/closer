/*
 * The living league: every hitter and pitcher in the pro game is a real person with a career.
 *
 * Each org has a team at every pro level (Rookie to the Pro League), and every team has nine
 * hitters, a bullpen and a five-man rotation drawn from one registry (career.people). Every
 * offseason players age, get better or worse, move up and down their farm system, change clubs,
 * retire, and the draft refills the bottom. The hitters you face and the arms beside you in the
 * pen are those people, so a kid you struck out in Rookie ball can turn up years later in the
 * Pro League, and your scouting report and rivalry go with him.
 *
 * No DOM: runs in node for the career sim.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const gauss = (rng) => { let u = 0; for (let i = 0; i < 6; i++) u += rng(); return u - 3; };
  const PRO = ['R', 'A', 'HA', 'AA', 'AAA', 'MLB'];
  const LVL = (id) => C.CAREER_LEVELS.find((l) => l.id === id);
  const r1 = (v) => Math.round(v * 10) / 10;

  // the knobs
  const P = (C.PEOPLE = {
    nine: 9,
    rotation: 5,
    // age range when the league is first filled, by level
    seedAge: { R: [18, 21], A: [19, 23], HA: [20, 24], AA: [21, 26], AAA: [23, 31], MLB: [24, 35] },
    // a hitter's yearly change in rating points by age (pitchers use pitchScale times this, in talent points)
    grow: [[20, 2.2], [21, 2.0], [22, 1.8], [23, 1.5], [24, 1.2], [25, 0.9], [26, 0.6], [27, 0.3], [28, 0], [29, -0.3], [30, -0.6], [31, -1.0], [32, -1.4], [33, -1.8], [99, -2.5]],
    pitchScale: 1.9,
    potential: 0.5,      // per sd of potential, under 27
    yearSd: 0.6,         // one player's good or bad winter
    ratingSd: 0.8,       // one rating against the others
    speedDrop: 0.8,      // speed lost a year from 28
    maxUp: 2, maxDown: 2, // levels a player can move in one winter
    // how sure an org is of what it has: the same player can be rated a level apart by two clubs,
    // so every level keeps a mix of stars and strugglers
    judge: { h: 10, r: 3, s: 3 },
    // a player keeps his spot unless someone is clearly better: this much value per level he's at
    hold: { h: 10, r: 3, s: 3 },
    // cross-org moves at the top two levels each winter (trades and free agency)
    moves: { MLB: 0.14, AAA: 0.08 },
    moveGap: 5,          // only between players this close in value
    retire: { from: 33, per: 0.13, max: 40, stuckLow: 25, stuckMid: 29 },
    draft: { hsShare: 0.45 },
    keepRetired: 200,    // retired people you knew, kept for their career cards
    news: 8,             // headlines in the season popup
    lines: 8,            // seasons kept on a card (saves stay small)
  });

  const FIELDS = ['id', 'k', 'n', 'a', 'o', 'l', 'ty', 'pos', 'b', 'c', 'p', 'e', 's', 'th', 't', 'pt', 'tr', 'y', 'dy', 'j', 'm', 'ret', 'why', 'cs', 'ch'];
  const NUMS = new Set(['id', 'a', 'o', 'c', 'p', 'e', 's', 't', 'pt', 'dy', 'j', 'm', 'ret', 'cs', 'ch']);
  const growAt = (age) => { for (const [a, g] of P.grow) if (age <= a) return g; return -2.8; };
  const hitterValue = (h) => h.c + h.p * 0.9 + h.e * 0.6; // the same sort the lineup card uses
  const typeIdx = (id) => Math.max(0, C.HITTER_TYPES.findIndex((t) => t.id === id));
  const zoneStr = (z) => z.map((v) => (v > 0 ? '+' : v < 0 ? '-' : '0')).join('');
  const zoneArr = (s) => [...(s || '000000000')].map((ch) => (ch === '+' ? 1 : ch === '-' ? -1 : 0));

  // a card's seasons are saved as one short string (base 36), to keep saves small
  const packLines = (rows) => rows.map((r) => r.map((v) => Math.round(v).toString(36)).join(',')).join(';');
  const unpackLines = (s) => (Array.isArray(s) ? s : s ? s.split(';').map((r) => r.split(',').map((v) => parseInt(v, 36))) : []);
  const pushLine = (x, ln) => { const rows = unpackLines(x.y); rows.push(ln); if (rows.length > P.lines) rows.splice(0, rows.length - P.lines); x.y = packLines(rows); };

  const L = (C.People = {
    lines: (x) => unpackLines(x.y),
    PRO,
    has(career) { return !!(career && career.people && career.people.list); },
    get(career, id) { return L.has(career) ? career.people.list[String(id).replace(/^p/, '')] || null : null; },
    orgIdx(name) { return C.ORGS.findIndex((o) => o.name === name); },
    // the org behind a team at your level (the club itself in the Pro League, its parent club below)
    orgOfTeam(team) { return L.orgIdx((team && (team.org || team.name)) || ''); },
    teamOf(o, lv) {
      if (o < 0 || o >= C.ORGS.length) return null;
      return lv === 'MLB' ? C.ORGS[o] : C.Career.farmTeam(o, lv);
    },
    teamName(o, lv) { const t = L.teamOf(o, lv); return t ? t.name : 'Free agent'; },

    /* ---------- the index: who plays where (rebuilt on load, never saved) ---------- */
    index(career) {
      const pp = career.people;
      if (pp._ix && pp._ix.n === pp.rev) return pp._ix;
      const ix = { n: pp.rev, h: {}, r: {}, s: {} };
      for (const id in pp.list) {
        const x = pp.list[id];
        if (x.ret || x.o < 0) continue;
        const k = x.o + '|' + x.l;
        const box = x.k === 'h' ? ix.h : x.k === 'r' ? ix.r : ix.s;
        (box[k] = box[k] || []).push(x);
      }
      Object.defineProperty(pp, '_ix', { value: ix, enumerable: false, configurable: true, writable: true });
      return ix;
    },
    touch(career) { career.people.rev = (career.people.rev || 0) + 1; },
    hitters(career, o, lv) { return (L.index(career).h[o + '|' + lv] || []).slice(); },
    relievers(career, o, lv) { return (L.index(career).r[o + '|' + lv] || []).slice().sort((a, b) => b.t - a.t); },
    starters(career, o, lv) { return (L.index(career).s[o + '|' + lv] || []).slice().sort((a, b) => b.t - a.t); },

    /* ---------- filling the league the first time ---------- */
    // Builds the registry from the hitters you'd have faced anyway (same names, same habits, so old
    // scouting carries over), the history sim's last Pro League bullpens, and your current pen.
    ensure(career) {
      if (L.has(career)) return career.people;
      if (!C.Career.isPro(career) && !career.draft) return null;
      C.Bullpen.apply(career);
      const year = (career.season && career.season.year) || 1;
      const pp = { v: 1, rev: 1, next: 1, year, list: {}, news: [], target: {} };
      career.people = pp;
      const rng = C.makeRng(hash(career.seed + '|people'));
      const slots = C.Bullpen.staffSlots(career);
      const idMap = {}; // old hitter id (rosterKey#name) -> registry id
      const used = new Set();
      const add = (rec) => { rec.id = pp.next++; pp.list[rec.id] = rec; used.add(rec.n); return rec; };
      const ageIn = (lv) => { const [a, b] = P.seedAge[lv]; return Math.round(a + (b - a) * (rng() + rng()) / 2); };
      const final = career.history && career.history.final; // the history sim's last Pro League pens
      for (let o = 0; o < C.ORGS.length; o++) {
        for (const lv of PRO) {
          const team = L.teamOf(o, lv), lvl = LVL(lv);
          const key = [career.seed, lv, team.name].join('|');
          C.teamLineup(key, lvl.hitterAdj).forEach((b) => {
            const age = ageIn(lv);
            const x = add({ k: 'h', n: b.name, a: age, o, l: lv, ty: b.type, pos: b.pos, b: b.bats, c: b.contact, p: b.power, e: b.eye, s: b.speed,
              pt: r1(clamp(gauss(rng) * 1.1 + (24 - age) * 0.08, -2.5, 2.5)), tr: [zoneStr(b.traits.zones), b.traits.strong, b.traits.weak, b.traits.app], y: '' });
            idMap[b.id] = x.id;
            L.backfill(career, x, rng, year);
          });
          // the bullpen: your own pen as it stands, the history sim's arms in the Pro League, or fresh ones
          const mine = career.pen && career.pen.team === team.name && career.pen.level === lv ? career.pen.arms.filter((a) => !a.me) : null;
          const hist = lv === 'MLB' && final && final[o] ? final[o] : null;
          const arms = L.freshPen(rng, slots, lv);
          arms.forEach((t, i) => {
            const src = mine ? mine[i] : hist ? hist[i] : null;
            const name = src && src.name && !used.has(src.name) ? src.name : L.newName(rng, used);
            const age = src && src.age ? clamp(src.age, 20, 40) : ageIn(lv);
            const x = add({ k: 'r', n: name, a: age, o, l: lv, th: rng() < 0.7 ? 'R' : 'L', t: r1(mine && mine[i] ? mine[i].a + lvl.bar : t + lvl.bar),
              pt: r1(clamp(gauss(rng) * 1.1 + (24 - age) * 0.08, -2.5, 2.5)), y: '' });
            if (src && src.csv) x.cs = src.csv; // career saves from the history sim
            if (src && src.chld) x.ch = src.chld;
            if (mine && mine[i]) { mine[i].pid = x.id; x.m = 1; }
            L.backfill(career, x, rng, year);
          });
          for (let i = 0; i < P.rotation; i++) {
            const age = ageIn(lv);
            const x = add({ k: 's', n: L.newName(rng, used), a: age, o, l: lv, th: rng() < 0.72 ? 'R' : 'L', t: r1(lvl.bar + 2 - i + gauss(rng) * 2), pt: r1(gauss(rng)), y: '' });
            L.backfill(career, x, rng, year);
          }
        }
      }
      if (career.history) delete career.history.final;
      // remember where the league started, so drafts keep it there
      for (const lv of PRO) {
        const hs = [], ps = [];
        for (let o = 0; o < C.ORGS.length; o++) { L.hitters(career, o, lv).forEach((h) => hs.push(hitterValue(h))); L.relievers(career, o, lv).forEach((r) => ps.push(r.t)); }
        pp.target[lv] = { h: r1(hs.reduce((a, b) => a + b, 0) / Math.max(1, hs.length)), r: r1(ps.reduce((a, b) => a + b, 0) / Math.max(1, ps.length)) };
      }
      // scouting reports and rivalries now follow the person, not the team
      L.calibrate(career);
      // the orgs already think each player is about where he is, so the first winter isn't a shake-up
      for (const id in pp.list) {
        const x = pp.list[id], t = pp.target[x.l];
        if (!t) continue;
        x.j = x.k === 'h' ? r1(t.h - hitterValue(x)) : x.k === 'r' ? r1(t.r - x.t) : 0;
      }
      L.rekey(career, idMap);
      L.markMet(career);
      return pp;
    },
    // Each level plays at the strength it was built with: a player's ratings are how he stacks up
    // against the people at his level, so a league that gets older or younger never gets easier or harder.
    corr(career, lv) { const c = career && career.people && career.people.corr; return (c && c[lv]) || { h: 0, r: 0 }; },
    calibrate(career) {
      const pp = career.people;
      pp.corr = {};
      for (const lv of PRO) {
        let hs = 0, hn = 0, rs = 0, rn = 0;
        for (const id in pp.list) {
          const x = pp.list[id];
          if (x.ret || x.l !== lv) continue;
          if (x.k === 'h') { hs += hitterValue(x); hn++; } else if (x.k === 'r') { rs += x.t; rn++; }
        }
        const t = pp.target[lv] || {};
        pp.corr[lv] = { h: hn && t.h ? r1((t.h - hs / hn) / 2.5) : 0, r: rn && t.r ? r1(t.r - rs / rn) : 0 };
      }
    },
    newName(rng, used) {
      let n, k = 0;
      const N = C.NAMES_MORE || C.NAMES;
      do n = N.first[Math.floor(rng() * N.first.length)] + ' ' + N.last[Math.floor(rng() * N.last.length)];
      while (used.has(n) && k++ < 50);
      used.add(n);
      return n;
    },
    // a pen's abilities against the level bar, best first, the way bullpen.js deals them
    freshPen(rng, slots, lv) {
      const BP = C.BULLPEN, count = {}, out = [];
      slots.forEach((role) => {
        const k = (count[role] = (count[role] || 0) + 1) - 1;
        const abil = (BP.ability[role] || [0])[Math.min(k, (BP.ability[role] || [0]).length - 1)];
        const spread = role === 'CL' && lv === 'MLB' ? 6 : 4;
        out.push(abil + gauss(rng) * spread / 2);
      });
      return out.sort((a, b) => b - a);
    },
    rekey(career, idMap) {
      const move = (obj) => {
        if (!obj) return;
        for (const old in idMap) {
          if (!(old in obj)) continue;
          const nk = 'p' + idMap[old];
          obj[nk] = obj[old];
          if (obj[nk] && typeof obj[nk] === 'object' && !Array.isArray(obj[nk]) && obj[nk].id) obj[nk].id = nk;
          delete obj[old];
        }
      };
      move(career.scout);
      move(career.foes);
    },

    /* ---------- a made-up past for the people already in the league ---------- */
    backfill(career, x, rng, year) {
      const top = PRO.indexOf(x.l);
      const years = clamp(x.a - (x.k === 'h' ? 19 : 20), 0, 7);
      for (let k = years; k >= 1; k--) {
        const li = clamp(top - Math.ceil(k * (top + 0.5) / Math.max(1, years)) + (rng() < 0.3 ? 1 : 0), 0, top);
        const lv = PRO[li];
        const back = k * (x.k === 'h' ? 1.4 : 2.6);
        pushLine(x, L.line(x, lv, rng, year - k, x.o, back, career));
      }
    },

    /* ---------- a season's line on the back of the card ---------- */
    // hitter: [year, org, level, avg x1000, hr, ops x1000]; pitcher: [year, org, level, g, sv, era x100, (w, l for starters)]
    line(x, lv, rng, year, o, back, career) {
      const li = PRO.indexOf(lv), adj = LVL(lv).hitterAdj;
      const cr = L.corr(career, lv);
      if (x.k === 'h') {
        const v = (r) => r + cr.h - (back || 0);
        const st = C.batterStats(v(x.c), v(x.p), v(x.e), adj, rng);
        return [year, o, li, Math.round(st.avg * 1000), st.hr, Math.round(st.ops * 1000)];
      }
      const a = x.t + (x.k === 'r' ? cr.r : 0) - (back || 0) - LVL(lv).bar;
      const era = clamp(4.1 - a * 0.22 + gauss(rng) * 0.8, 0.8, 9.5);
      if (x.k === 's') {
        const gs = Math.round(C.MONEY.seasonGames / 5);
        const w = clamp(Math.round(gs * (0.42 + a * 0.012) + gauss(rng) * 1.6), 0, gs), l = clamp(Math.round(gs * (0.36 - a * 0.01) + gauss(rng) * 1.6), 0, gs - w);
        return [year, o, li, gs, 0, Math.round(era * 100), w, l];
      }
      const g = Math.round(C.MONEY.seasonGames * (0.36 + rng() * 0.12));
      return [year, o, li, g, 0, Math.round(era * 100)];
    },

    /* ---------- a lineup for the engine ---------- */
    // the nine a team at this level sends out, as engine batters (ratings shifted by team strength)
    lineup(career, team, hitterAdj) {
      if (!L.ensure(career)) return null;
      const o = L.orgOfTeam(team), lv = career.level;
      if (o < 0 || !PRO.includes(lv)) return null;
      const lvl = LVL(lv);
      const shift = (hitterAdj == null ? lvl.hitterAdj : hitterAdj) - lvl.hitterAdj;
      const T = C.TUNING;
      const capAt = lvl.hitterAdj <= T.hitterCapAdj; // nobody hits like a big leaguer below High-A
      const cr = L.corr(career, lv).h;
      const pool = L.hitters(career, o, lv).map((x) => {
        const ty = C.HITTER_TYPES[typeIdx(x.ty)];
        const cap = (m, v) => Math.round(capAt ? Math.min(v + cr, m - T.hitterCapBelow) : v + cr);
        const b = { name: x.n, type: x.ty, pos: x.pos, bats: x.b, pid: x.id, id: 'p' + x.id, age: x.a,
          contact: cap(ty.contact, x.c), power: cap(ty.power, x.p), eye: cap(ty.eye, x.e), speed: x.s };
        if (capAt) {
          const over = (b.contact + b.power + b.eye) / 3 - T.hitterCapOverall;
          if (over > 0) for (const k of ['contact', 'power', 'eye']) b[k] = Math.max(5, Math.round(b[k] - over));
        }
        for (const k of ['contact', 'power', 'eye', 'speed']) b[k] = Math.round(clamp(b[k] + (k === 'speed' ? 0 : shift), 5, 99));
        b.adj = lvl.hitterAdj + shift;
        // the numbers on his card: his last season at this level, or what scouts expect
        const ln = unpackLines(x.y).reverse().find((r) => r[2] === PRO.indexOf(lv)) || L.line(x, lv, C.makeRng(hash('proj|' + x.id)), 0, x.o, 0, career);
        b.avg = ln[3] / 1000; b.hr = ln[4]; b.ops = ln[5] / 1000;
        b.traits = { zones: zoneArr(x.tr[0]), strong: x.tr[1] || null, weak: x.tr[2] || null, app: x.tr[3] || null };
        return b;
      });
      if (pool.length < 9) return null;
      return L.order(pool.slice(0, 9));
    },
    // batting order the way a real manager writes the card (same as engine makeLineup), one at each position
    order(pool) {
      const overall = (b) => b.contact + b.power * 0.9 + b.eye * 0.6;
      const take = (score) => { let best = 0; pool.forEach((b, i) => { if (score(b) > score(pool[best])) best = i; }); return pool.splice(best, 1)[0]; };
      const order = Array(9);
      order[3] = take((b) => b.power * 1.2 + b.contact * 0.3);
      order[2] = take(overall);
      order[0] = take((b) => b.eye + b.contact * 0.8 + b.speed * 0.7 - b.power * 0.2);
      order[1] = take((b) => b.contact + b.eye * 0.6 + b.power * 0.4 + b.speed * 0.2);
      order[4] = take((b) => b.power + b.contact * 0.3);
      for (let i = 5; i < 9; i++) order[i] = take(overall);
      const ALL = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
      const taken = new Set();
      const dup = [];
      order.forEach((b) => { if (taken.has(b.pos)) dup.push(b); else taken.add(b.pos); });
      dup.forEach((b) => { const open = ALL.find((p) => !taken.has(p)); if (open) { b.pos = open; taken.add(open); } });
      order.forEach((b, i) => { b.slot = i + 1; });
      return order;
    },

    /* ---------- team strength from the real rosters ---------- */
    // Sets off (lineup), pit (rotation + pen) and str (both) on a season's teams, each on the old
    // 50 +/- 7 scale: a club's numbers come from who actually plays there, ranked against the
    // other clubs at that level, so the standings follow the talent.
    strengths(career, teams, lv) {
      if (!L.ensure(career) || !PRO.includes(lv)) return false;
      const rows = teams.map((t) => {
        const o = L.orgOfTeam(t);
        if (o < 0) return null;
        const h = L.hitters(career, o, lv).map(hitterValue).sort((a, b) => b - a).slice(0, 9);
        const sp = L.starters(career, o, lv).slice(0, 5).map((x) => x.t);
        const rp = L.relievers(career, o, lv).slice(0, 7).map((x) => x.t);
        const avg = (a) => (a.length ? a.reduce((u, v) => u + v, 0) / a.length : null);
        if (h.length < 9 || !sp.length) return null;
        return { t, off: avg(h), pit: avg(sp) * 0.6 + (avg(rp) != null ? avg(rp) : avg(sp)) * 0.4 };
      });
      if (rows.some((r) => !r)) return false;
      const z = (k) => {
        const v = rows.map((r) => r[k]), m = v.reduce((u, x) => u + x, 0) / v.length;
        const sd = Math.sqrt(v.reduce((u, x) => u + (x - m) * (x - m), 0) / v.length) || 1;
        return v.map((x) => (x - m) / sd);
      };
      const zo = z('off'), zp = z('pit');
      const zb = zo.map((v, i) => v + zp[i]);
      const sb = Math.sqrt(zb.reduce((u, x) => u + x * x, 0) / zb.length) || 1;
      const scale = (v) => Math.round(clamp(50 + v * 7, 34, 66));
      rows.forEach((r, i) => { r.t.off = scale(zo[i]); r.t.pit = scale(zp[i]); r.t.str = scale(zb[i] / sb); });
      return true;
    },

    /* ---------- your bullpen ---------- */
    // the registry arms on your team, as pen arms (ability against the level bar), best first
    penArms(career, team, lv, slots) {
      if (!L.ensure(career)) return null;
      const o = L.orgOfTeam(team);
      if (o < 0) return null;
      const bar = (LVL(lv).bar || 0) - L.corr(career, lv).r;
      const list = L.relievers(career, o, lv);
      if (list.length < slots.length - 1) return null;
      return list.slice(0, slots.length - 1).map((x) => ({ pid: x.id, name: x.n, age: x.a, a: r1(x.t - bar), th: x.th }));
    },
    // the winter changed your team: arms who left are replaced by who's there now
    syncPen(career) {
      const pen = career.pen;
      if (!pen || !L.has(career)) return;
      const team = career.team;
      const o = L.orgOfTeam(team), lv = career.level;
      if (o < 0 || pen.team !== team.name || pen.level !== lv) return;
      const bar = (LVL(lv).bar || 0) - L.corr(career, lv).r;
      const here = L.relievers(career, o, lv);
      const ids = new Set(here.map((x) => x.id));
      const BP = C.BULLPEN;
      const pro = lv === 'MLB';
      let arrivals = here.filter((x) => !pen.arms.some((a) => a.pid === x.id));
      pen.arms.forEach((a) => {
        if (a.me) return;
        if (a.pid && ids.has(a.pid)) {
          const x = L.get(career, a.pid);
          a.a = r1(x.t - bar); a.age = x.a; a.name = x.n;
        } else {
          const x = arrivals.shift();
          if (!x) return;
          Object.assign(a, { pid: x.id, name: x.n, age: x.a, a: r1(x.t - bar), il: 0, form: [], chances: [], log: {}, last: null, since: career.games || 0,
            tt: Math.round(clamp((pro ? BP.anchorPro : BP.anchorMinor) + (x.t - bar) * BP.anchorPerA, 5, 90)) });
        }
        a.st = { g: 0, sv: 0, hld: 0, bs: 0, r: 0, outs: 0, k: 0, bb: 0 };
        x2met(career, a.pid);
      });
      void arrivals;
    },

    /* ---------- the winter ---------- */
    offseason(career, year) {
      const pp = L.ensure(career);
      if (!pp || pp.year >= year + 1) return null;
      const rng = C.makeRng(hash(career.seed + '|winter|' + year));
      L.markMet(career);
      const before = {};
      for (const id in pp.list) { const x = pp.list[id]; if (!x.ret) before[id] = { o: x.o, l: x.l }; }
      // 1. the season that just ended goes on everyone's card
      L.writeLines(career, rng, year);
      // 2. a year older, better or worse
      for (const id in pp.list) {
        const x = pp.list[id];
        if (x.ret) continue;
        L.develop(x, rng, pp.drift);
        x.a++;
      }
      // 3. retirements and releases
      const news = [];
      for (const id in pp.list) {
        const x = pp.list[id];
        if (x.ret) continue;
        const R = P.retire, li = PRO.indexOf(x.l);
        let why = null;
        if (x.a >= R.max) why = 'retired';
        else if (x.a >= R.from && rng() < R.per * (x.a - R.from + 1) * (li >= 4 ? 0.8 : 1.6)) why = 'retired';
        else if (li <= 1 && x.a >= R.stuckLow && rng() < 0.55) why = 'released';
        else if (li <= 3 && x.a >= R.stuckMid && rng() < 0.35) why = 'released';
        if (why) { x.ret = year + 1; x.why = why; }
      }
      L.touch(career);
      // 4. each org sorts its people into its teams, then the draft fills the holes
      for (let o = 0; o < C.ORGS.length; o++) L.sortOrg(career, o, rng, year);
      // 5. trades and free agency at the top
      L.crossOrg(career, rng);
      L.touch(career);
      // 6. keep the league from drifting: next year's draft leans toward the starting level
      L.drift(career);
      L.calibrate(career);
      // 7. who moved, as news about people you know
      for (const id in pp.list) {
        const x = pp.list[id], b = before[id];
        if (!b) continue;
        const item = L.newsFor(career, x, b, year);
        delete x.mv;
        if (item) news.push(item);
      }
      // your rivals moved too: keep their team on the rivals card
      for (const k in career.foes || {}) {
        const x = L.get(career, k);
        const f = career.foes[k];
        if (!x || !f) continue;
        if (x.ret) { f.ret = x.ret; continue; }
        f.team = L.teamName(x.o, x.l); f.lv = x.l;
      }
      L.prune(career);
      delete pp._used;
      pp.year = year + 1;
      news.sort((a, b) => b.w - a.w);
      pp.news = news.slice(0, 40).map((n) => ({ yr: year + 1, id: n.id, text: n.text }));
      L.syncPen(career);
      return news;
    },
    develop(x, rng, d) {
      const age = x.a;
      const up = growAt(age) + (age < 27 ? (x.pt || 0) * P.potential * (27 - age) / 6 : 0);
      // growth speeds up or slows down to keep the league's level steady; decline is decline
      const g = d ? (x.k === 'h' ? d.gh || 1 : d.gr || 1) : 1;
      const base = (up > 0 ? up * g : up) + gauss(rng) * P.yearSd;
      if (x.k === 'h') {
        for (const k of ['c', 'p', 'e']) x[k] = Math.round(clamp(x[k] + base + gauss(rng) * P.ratingSd, 5, 99));
        if (age >= 28) x.s = Math.round(clamp(x.s - P.speedDrop + gauss(rng) * 0.6, 5, 99));
      } else x.t = r1(clamp(x.t + base * P.pitchScale, 30, 140));
    },
    // everyone in an org goes where his ability puts him, a level or two at a time
    sortOrg(career, o, rng, year) {
      const pp = career.people;
      const slots = C.Bullpen.staffSlots(career);
      const need = { h: P.nine, r: slots.length, s: P.rotation };
      for (const kind of ['h', 'r', 's']) {
        const all = Object.values(pp.list).filter((x) => !x.ret && x.o === o && x.k === kind);
        const n = need[kind];
        // the draft: fill the org to strength (high schoolers to Rookie ball, college kids to Single-A)
        while (all.length < n * PRO.length) all.push(L.draftee(career, kind, o, rng, year));
        // the org's opinion of each player drifts slowly, so nobody yo-yos between levels every winter
        all.forEach((x) => { x.j = r1(x.j == null ? gauss(rng) * P.judge[kind] : x.j * 0.8 + gauss(rng) * P.judge[kind] * 0.4); });
        const seen = new Map(all.map((x) => [x, (kind === 'h' ? hitterValue(x) : x.t) + x.j + (x.fresh ? 0 : P.hold[kind] * PRO.indexOf(x.l))]));
        const val = (x) => seen.get(x);
        const rank = all.slice().sort((a, b) => val(b) - val(a));
        // where each one belongs by rank, held to a couple of levels' move
        const want = new Map();
        rank.forEach((x, i) => {
          const li = PRO.length - 1 - Math.floor(i / n);
          const cur = PRO.indexOf(x.l);
          want.set(x, x.fresh ? clamp(li, 0, PRO.indexOf(x.l)) : clamp(li, cur - P.maxDown, cur + P.maxUp));
        });
        // then every team gets exactly its count: overflow drops a level, holes pull up the best below
        const at = PRO.map(() => []);
        rank.forEach((x) => at[want.get(x)].push(x));
        for (let li = PRO.length - 1; li > 0; li--) {
          while (at[li].length > n) at[li - 1].push(at[li].pop());
          at[li - 1].sort((a, b) => val(b) - val(a));
          while (at[li].length < n && at[li - 1].length) at[li].push(at[li - 1].shift());
        }
        // anyone left over at the bottom is let go
        while (at[0].length > n) { const x = at[0].pop(); x.ret = year + 1; x.why = 'released'; }
        at.forEach((list, li) => list.forEach((x) => { x.l = PRO[li]; delete x.fresh; }));
      }
    },
    draftee(career, kind, o, rng, year) {
      const pp = career.people;
      if (!pp._used) Object.defineProperty(pp, '_used', { value: new Set(Object.values(pp.list).map((x) => x.n)), enumerable: false, configurable: true, writable: true });
      const used = pp._used;
      const hs = rng() < P.draft.hsShare;
      const age = hs ? 18 + Math.floor(rng() * 2) : 21 + Math.floor(rng() * 2);
      const lv = hs ? 'R' : 'A';
      const d = pp.drift || { h: 0, r: 0 };
      const pt = r1(clamp(gauss(rng) * 1.1 + (hs ? 0.5 : 0), -2.5, 2.8));
      let x;
      if (kind === 'h') {
        const b = C.makeBatter(rng, Math.floor(rng() * C.HITTER_TYPES.length), new Set(), LVL('R').hitterAdj + (hs ? -1.5 : 1) + d.h);
        x = { k: 'h', n: L.newName(rng, used), a: age, o, l: lv, ty: b.type, pos: b.pos, b: b.bats, c: b.contact, p: b.power, e: b.eye, s: b.speed, pt,
          tr: [zoneStr(b.traits.zones), b.traits.strong, b.traits.weak, b.traits.app], y: '' };
      } else {
        const bar = LVL('R').bar;
        x = { k: kind, n: L.newName(rng, used), a: age, o, l: lv, th: rng() < 0.7 ? 'R' : 'L', t: r1(bar - 4 + (hs ? -2 : 1) + gauss(rng) * 3 + d.r), pt, y: '' };
      }
      x.id = pp.next++;
      x.dy = year + 1; x.fresh = 1;
      pp.list[x.id] = x;
      return x;
    },
    // a few players change clubs at the top every winter, for someone of about the same value
    crossOrg(career, rng) {
      const pp = career.people;
      const n = C.ORGS.length;
      if (n < 2) return;
      for (const lv of ['MLB', 'AAA']) {
        for (const kind of ['h', 'r']) {
          const pool = Object.values(pp.list).filter((x) => !x.ret && x.l === lv && x.k === kind);
          const val = (x) => (kind === 'h' ? hitterValue(x) : x.t * 1.5);
          const moves = Math.round(pool.length * P.moves[lv] / 2);
          for (let m = 0; m < moves; m++) {
            const a = pool[Math.floor(rng() * pool.length)];
            const cands = pool.filter((b) => b.o !== a.o && Math.abs(val(b) - val(a)) < P.moveGap);
            if (!cands.length) continue;
            const b = cands[Math.floor(rng() * cands.length)];
            [a.o, b.o] = [b.o, a.o];
            const how = rng() < 0.5 ? 'traded' : 'signed';
            a.mv = how; b.mv = how;
          }
        }
      }
    },
    // keep the league where it started: the draft class aims at Rookie ball's level, and how fast
    // players grow aims at the Pro League's
    drift(career) {
      const pp = career.people;
      const mean = (lv, k) => {
        let s = 0, n = 0;
        for (const id in pp.list) { const x = pp.list[id]; if (!x.ret && x.l === lv && x.k === k) { s += k === 'h' ? hitterValue(x) : x.t; n++; } }
        return n ? s / n : null;
      };
      const d = pp.drift || { h: 0, r: 0, gh: 1, gr: 1 };
      const tR = pp.target.R, tM = pp.target.MLB;
      const hR = mean('R', 'h'), rR = mean('R', 'r'), hM = mean('MLB', 'h'), rM = mean('MLB', 'r');
      if (tR && hR != null) d.h = r1(clamp(d.h + (tR.h - hR) / 2.5 * 0.4, -6, 10));
      if (tR && rR != null) d.r = r1(clamp(d.r + (tR.r - rR) * 0.4, -6, 10));
      if (tM && hM != null) d.gh = Math.round(clamp((d.gh || 1) + (tM.h - hM) / 2.5 * 0.01, 0.4, 1.6) * 100) / 100;
      if (tM && rM != null) d.gr = Math.round(clamp((d.gr || 1) + (tM.r - rM) * 0.01, 0.4, 1.6) * 100) / 100;
      pp.drift = d;
    },
    writeLines(career, rng, year) {
      const pp = career.people;
      const pen = career.pen;
      for (const id in pp.list) {
        const x = pp.list[id];
        if (x.ret) continue;
        const ln = L.line(x, x.l, rng, year, x.o, 0, career);
        // the arms in your pen: their real numbers
        const arm = pen && x.k === 'r' ? pen.arms.find((a) => a.pid === x.id) : null;
        if (arm && arm.st && arm.st.g) {
          ln[3] = arm.st.g; ln[4] = arm.st.sv || 0; ln[5] = arm.st.outs ? Math.round((arm.st.r * 27 / arm.st.outs) * 100) : 0;
        } else if (x.k === 'r') {
          // saves go to whoever closes for his team
          const mates = L.relievers(career, x.o, x.l);
          const rk = mates.indexOf(x);
          ln[4] = rk === 0 ? Math.round(C.MONEY.seasonGames * (0.22 + rng() * 0.12)) : rk <= 2 ? Math.round(rng() * 3) : 0;
        }
        if (x.k === 'r' && x.l === 'MLB' && ln[4]) x.cs = (x.cs || 0) + ln[4];
        pushLine(x, ln);
      }
    },

    /* ---------- people you know ---------- */
    met(career, id) { x2met(career, id); },
    // everyone on your team right now, and anyone you've faced
    markMet(career) {
      if (!L.has(career)) return;
      for (const k in career.foes || {}) x2met(career, k);
      if (career.pen) career.pen.arms.forEach((a) => a.pid && x2met(career, a.pid));
      const team = career.team, o = L.orgOfTeam(team);
      if (o >= 0 && PRO.includes(career.level)) L.hitters(career, o, career.level).forEach((x) => { x.m = 1; });
    },
    // what a person means to you, in a few words
    knownAs(career, x) {
      const f = career.foes && career.foes['p' + x.id];
      if (f && f.pa >= 3) {
        const ab = f.pa - f.bb - (f.hbp || 0);
        return ab > 0 ? `${f.h}-for-${ab} off you` : `${f.pa} PA against you`;
      }
      if (x.k !== 'h' && x.m) return 'your old bullpen mate';
      if (x.m) return 'your old teammate';
      return null;
    },
    newsFor(career, x, b, year) {
      const known = L.knownAs(career, x);
      // news is about people who matter to you: hitters you've really faced, teammates, big names retiring
      const legend = x.k === 'r' && (x.cs || 0) >= 150 && x.ret;
      if (!known && !legend) return null;
      const who = `${x.n}${known ? ` (${known})` : ''}`;
      const lvName = (lv) => LVL(lv).name;
      let text = null, w = 1;
      const f = career.foes && career.foes['p' + x.id];
      if (f && C.Career.isRival && C.Career.isRival(f)) w += 3;
      if (x.ret) {
        if (x.why === 'released') { text = `${who} was released by the ${L.teamName(b.o, 'MLB')} organization.`; w += 0; }
        else { text = `${who} retired${x.k === 'r' && x.cs ? ` with ${x.cs} career saves` : ''}.`; w += 1; }
      } else if (x.o !== b.o) {
        const mine = career.team && L.teamName(x.o, x.l) === career.team.name;
        text = mine ? `${who} ${x.mv === 'traded' ? 'was traded to' : 'signed with'} your club, the ${career.team.name}.`
          : `${who} ${x.mv === 'traded' ? 'was traded to' : 'signed with'} the ${L.teamName(x.o, x.l)}.`;
        w += mine ? 4 : 2;
      } else if (x.l === 'MLB' && b.l !== 'MLB') {
        text = `${who} made it to the Pro League with the ${L.teamName(x.o, 'MLB')}.`; w += 2;
      } else if (PRO.indexOf(x.l) > PRO.indexOf(b.l)) {
        text = `${who} was promoted to ${lvName(x.l)} (${L.teamName(x.o, x.l)}).`;
      } else if (PRO.indexOf(x.l) < PRO.indexOf(b.l)) {
        text = `${who} was sent down to ${lvName(x.l)}.`;
      }
      delete x.mv;
      return text ? { id: x.id, text, w } : null;
    },
    // forget the retired people you never crossed paths with
    prune(career) {
      const pp = career.people;
      const gone = Object.values(pp.list).filter((x) => x.ret);
      gone.forEach((x) => { if (!x.m) delete pp.list[x.id]; });
      const kept = gone.filter((x) => x.m).sort((a, b) => a.ret - b.ret);
      while (kept.length > P.keepRetired) { const x = kept.shift(); if (!(career.foes && career.foes['p' + x.id])) delete pp.list[x.id]; }
      L.touch(career);
    },

    /* ---------- saving: one short string per person ---------- */
    pack(pp) {
      const out = {};
      for (const k in pp) if (k !== 'list') out[k] = pp[k];
      out.packed = Object.values(pp.list).map((x) => FIELDS.map((f) => {
        const v = x[f];
        if (v == null) return '';
        if (f === 'tr') return v.map((t) => t || '').join('/');
        return String(v);
      }).join('|').replace(/\|+$/, ''));
      return out;
    },
    unpack(career) {
      const pp = career.people;
      if (!pp || !pp.packed) return;
      const list = {};
      pp.packed.forEach((row) => {
        const v = row.split('|'), x = {};
        FIELDS.forEach((f, i) => {
          const s = v[i];
          if (s == null || s === '') return;
          if (f === 'tr') { const t = s.split('/'); x.tr = [t[0], t[1] || null, t[2] || null, t[3] || null]; }
          else x[f] = NUMS.has(f) ? Number(s) : s;
        });
        list[x.id] = x;
      });
      pp.list = list;
      delete pp.packed;
    },
    // JSON.stringify(career, C.People.replacer) saves the league packed
    replacer(k, v) { return k === 'people' && v && v.list ? L.pack(v) : v; },

    /* ---------- the career card ---------- */
    card(career, id) {
      const x = L.get(career, id);
      if (!x) return null;
      const lvShort = (li) => (LVL(PRO[li]) || {}).short || '';
      const abbr = (o, li) => { const t = L.teamOf(o, PRO[li]); return t ? t.abbr : '-'; };
      const rows = unpackLines(x.y).map((r) => (x.k === 'h'
        ? { yr: r[0], team: abbr(r[1], r[2]), lv: lvShort(r[2]), a: (r[3] / 1000).toFixed(3).replace(/^0/, ''), b: r[4], c: (r[5] / 1000).toFixed(3).replace(/^0/, '') }
        : { yr: r[0], team: abbr(r[1], r[2]), lv: lvShort(r[2]), a: r[3], b: x.k === 's' ? `${r[6] || 0}-${r[7] || 0}` : r[4], c: (r[5] / 100).toFixed(2) }));
      const f = career.foes && career.foes['p' + x.id];
      return {
        id: x.id, name: x.n, kind: x.k, age: x.a, pos: x.k === 'h' ? x.pos : x.k === 'r' ? 'RP' : 'SP', hand: x.k === 'h' ? x.b : x.th,
        team: x.ret ? null : L.teamName(x.o, x.l), level: x.ret ? null : LVL(x.l).name, retired: x.ret || null, why: x.why || null,
        drafted: x.dy || null, saves: x.k === 'r' ? x.cs || 0 : null,
        cols: x.k === 'h' ? ['AVG', 'HR', 'OPS'] : x.k === 's' ? ['GS', 'W-L', 'ERA'] : ['G', 'SV', 'ERA'],
        rows, vs: f ? { pa: f.pa, h: f.h, hr: f.hr, k: f.k, bb: f.bb } : null, known: L.knownAs(career, x),
      };
    },
    // find a person by name on the current lists (the rotation and old pens have no ids in older saves)
    byName(career, name) {
      if (!L.has(career)) return null;
      return Object.values(career.people.list).find((x) => x.n === name && !x.ret) || null;
    },
  });

  function x2met(career, id) {
    const x = L.get(career, id);
    if (x) x.m = 1;
  }
})(window.CLOSER);
