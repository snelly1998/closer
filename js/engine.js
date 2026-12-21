/*
 * CLOSER — simulation engine. No DOM code here, so it can be tested on its own.
 *
 *   const game = CLOSER.newGame(pitcher, { seed });
 *   const result = CLOSER.throwPitch(game, { type: 'SL', aimX: 0.8, aimY: -0.9, meter: 0.85 });
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const T = () => C.TUNING;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  C.makeRng = function (seed) {
    let a = seed == null ? (Math.random() * 4294967296) >>> 0 : seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  function gauss(rng) {
    let u = 0;
    while (u === 0) u = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  }
  const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
  function weighted(rng, entries) {
    const total = entries.reduce((s, e) => s + Math.max(0, e[1]), 0);
    let r = rng() * total;
    for (const [k, w] of entries) {
      r -= Math.max(0, w);
      if (r <= 0) return k;
    }
    return entries[entries.length - 1][0];
  }

  /* ---------- hitters ---------- */

  // a hitter's overall talent offset (rating points): normal, sd grows as the level drops
  C.talentSd = (adj) => Math.min(T().hitterTalentSdMax, T().hitterTalentSd + Math.max(0, -(adj || 0)) * T().hitterTalentSdPerLevel);
  C.talentDraw = (name, adj) => {
    const hash = (s) => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };
    const u1 = (hash(name + '#t1') % 100003 + 0.5) / 100003, u2 = (hash(name + '#t2') % 100019) / 100019;
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return z * C.talentSd(adj);
  };

  // A hitter's season line on his card (AVG, HR, OPS) from his ratings against his league. Pitched to
  // big-league numbers: an average regular hits about .245 with a .710 OPS, a star about .300/.900,
  // and home runs scale with the season length.
  C.batterStats = (contact, power, eye, adj, rng) => {
    const g = () => (rng ? gauss(rng) : 0);
    const c = contact - (adj || 0), p = power - (adj || 0), e = eye - (adj || 0);
    const avg = clamp(0.249 + (c - 54.5) * 0.0045 + g() * 0.012, 0.16, 0.36);
    const obp = avg + clamp(0.068 + (e - 51) * 0.0028 + g() * 0.008, 0.03, 0.15);
    const iso = clamp(0.156 + (p - 55.5) * 0.0055 + g() * 0.015, 0.03, 0.38);
    const games = (C.MONEY && C.MONEY.seasonGames) || 60;
    const hr = Math.round(Math.max(0, (iso - 0.04) * 165 + g() * 2.5) * games / 162 * ((adj || 0) < -15 ? 0.5 : (adj || 0) < -8 ? 0.85 : 1));
    return { avg, hr, ops: obp + avg + iso };
  };

  // adj shifts every rating (negative = weaker league); the card stats are relative to the league
  function makeBatter(rng, type, usedNames, adj, teamAdj) {
    adj = adj || 0;
    let name;
    do name = pick(rng, C.NAMES.first) + ' ' + pick(rng, C.NAMES.last);
    while (usedNames.has(name));
    usedNames.add(name);
    // overall talent: a bell curve per level, wider the lower the level, so a few low-level
    // prospects already hit like big leaguers and some big-league bench bats are weak. Drawn
    // from his name so nobody's lineup or scouting shifts. The archetype sets his shape.
    const tal = C.talentDraw(name, adj);
    // below High-A nobody hits like a big leaguer: every rating stays under the Pro League average for his type
    const cap = adj <= T().hitterCapAdj ? T().hitterCapBelow : -999;
    const r = (m) => Math.round(clamp(Math.min(m + adj + teamAdj + tal + gauss(rng) * T().hitterShapeSd, m - cap), 5, 99));
    const b = {
      name,
      type: type.id,
      pos: pick(rng, type.pos),
      bats: weighted(rng, [['R', 0.58], ['L', 0.33], ['S', 0.09]]),
      contact: r(type.contact),
      power: r(type.power),
      eye: r(type.eye),
      speed: r(type.speed),
    };
    // and overall (contact, power, eye) never reaches even a Pro League bench bat's level
    if (adj <= T().hitterCapAdj) {
      const over = (b.contact + b.power + b.eye) / 3 - T().hitterCapOverall;
      if (over > 0) for (const k of ['contact', 'power', 'eye']) b[k] = Math.max(5, Math.round(b[k] - over));
    }
    // flavour stats for the batter card
    b.adj = adj; // the card shows ratings relative to this level
    Object.assign(b, C.batterStats(b.contact, b.power, b.eye, adj, rng));
    b.traits = makeTraits(rng, b);
    return b;
  }

  // Hidden tendencies. Zone cells: 0..8, row 0 is the top, column 0 is the catcher's left.
  function makeTraits(rng, b) {
    const insideCol = b.bats === 'L' ? 2 : 0; // switch hitters mostly bat lefty, but keep it simple
    const awayCol = 2 - insideCol;
    const cellW = (i) => {
      const row = Math.floor(i / 3), col = i % 3;
      return { row, col };
    };
    const hotW = [], coldW = [];
    for (let i = 0; i < 9; i++) {
      const { row, col } = cellW(i);
      let h = 1, c = 1;
      if (i === 4) h += 2.2;
      if (col === insideCol) { h += b.power > b.contact ? 1.6 : 0.6; c += 0.4; }
      if (col === awayCol) { c += 1.4; h += b.contact > b.power ? 0.7 : 0; }
      if (row === 2) h += b.power > 60 ? 1.2 : 0.4;
      if (row === 0) { c += 1.0; h += b.power > 65 ? 0.6 : 0; }
      if (row === 1 && col === 1) c *= 0.15;
      hotW.push([i, h]); coldW.push([i, c]);
    }
    const zones = Array(9).fill(0);
    const nHot = rng() < 0.45 ? 2 : 1, nCold = rng() < 0.5 ? 2 : 1;
    for (let k = 0; k < nHot; k++) { const i = weighted(rng, hotW.filter(([j]) => zones[j] === 0)); zones[i] = 1; }
    for (let k = 0; k < nCold; k++) { const i = weighted(rng, coldW.filter(([j]) => zones[j] === 0)); zones[i] = -1; }
    const groups = Object.keys(C.PITCH_GROUPS);
    const strong = rng() < 0.75 ? weighted(rng, [['FB', b.power > 60 ? 0.6 : 0.4], ['SL', 0.18], ['CU', 0.14], ['OFF', 0.2]]) : null;
    const weakList = groups.filter((g) => g !== strong).map((g) => [g, g === 'FB' ? (b.power > 60 ? 0.1 : 0.2) : g === 'SL' ? 0.36 : 0.3]);
    const weak = rng() < 0.8 ? weighted(rng, weakList) : null;
    let app = null;
    if (rng() < 0.65) {
      app = weighted(rng, [
        ['first', b.eye < 52 ? 0.34 : 0.18],
        ['chase', b.eye < 50 ? 0.36 : 0.12],
        ['patient', b.eye > 56 ? 0.4 : 0.12],
        ['battler', b.contact > 58 ? 0.36 : 0.18],
      ]);
    }
    return { zones, strong, weak, app };
  }

  // A team's nine starters, ordered the way a real manager writes the card.
  function makeLineup(rosterKey, adj) {
    const rng = C.makeRng(hashStr(rosterKey));
    const used = new Set();
    const teamAdj = gauss(rng) * 2.5;
    const pool = C.HITTER_TYPES.map((t) => makeBatter(rng, t, used, adj, teamAdj));
    // make sure the nine positions are covered once each
    const taken = new Set();
    pool.forEach((b, i) => {
      const opts = C.HITTER_TYPES[i].pos.filter((p) => !taken.has(p));
      if (taken.has(b.pos)) b.pos = opts[0] || b.pos;
      taken.add(b.pos);
    });
    const overall = (b) => b.contact + b.power * 0.9 + b.eye * 0.6;
    const take = (score) => {
      let best = 0;
      pool.forEach((b, i) => { if (score(b) > score(pool[best])) best = i; });
      return pool.splice(best, 1)[0];
    };
    const order = Array(9);
    order[3] = take((b) => b.power * 1.2 + b.contact * 0.3); // cleanup: the biggest bat
    order[2] = take(overall); // best hitter bats third
    order[0] = take((b) => b.eye + b.contact * 0.8 + b.speed * 0.7 - b.power * 0.2); // gets on, runs
    order[1] = take((b) => b.contact + b.eye * 0.6 + b.power * 0.4 + b.speed * 0.2);
    order[4] = take((b) => b.power + b.contact * 0.3); // protection for the cleanup man
    for (let i = 5; i < 9; i++) order[i] = take(overall);
    order.forEach((b, i) => { b.slot = i + 1; b.id = rosterKey + '#' + b.name; });
    return order;
  }

  function hashStr(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  C.zoneCell = (loc) => {
    const R = T().ballRadius;
    if (Math.abs(loc.x) > 1 + R || Math.abs(loc.y) > 1 + R) return -1;
    const col = loc.x < -1 / 3 ? 0 : loc.x < 1 / 3 ? 1 : 2;
    const row = loc.y > 1 / 3 ? 0 : loc.y > -1 / 3 ? 1 : 2;
    return row * 3 + col;
  };

  // What the player has found out about this hitter, as display data.
  C.scoutReport = function (batter, scout) {
    const seen = (scout && scout[batter.id]) || [];
    const t = batter.traits;
    const zones = t.zones.map((v, i) => (seen.includes('z' + i) ? v : null));
    const found = [], tags = [];
    if (t.strong && seen.includes('str')) tags.push({ kind: 'good', text: C.PITCH_GROUPS[t.strong].strong });
    if (t.weak && seen.includes('weak')) tags.push({ kind: 'weak', text: C.PITCH_GROUPS[t.weak].weak });
    if (t.app && seen.includes('app')) tags.push({ kind: 'app', text: C.APPROACHES[t.app].label, how: C.APPROACHES[t.app].how });
    // his ratings are the last thing you learn, unless you scout him on an off day
    const attrKnown = seen.includes('attr');
    const total = (t.strong ? 1 : 0) + (t.weak ? 1 : 0) + (t.app ? 1 : 0) + t.zones.filter((v) => v !== 0).length + 1;
    const known = tags.length + t.zones.filter((v, i) => v !== 0 && seen.includes('z' + i)).length + (attrKnown ? 1 : 0);
    // a word on how he reads spin, once you know his ratings (not counted as its own find)
    if (attrKnown) {
      const v = C.vision(batter) - (batter.adj || 0);
      if (v >= 64) tags.push({ kind: 'good', text: 'Picks up spin early', how: 'Reads breaking balls early. Hard to fool out of the hand.' });
      else if (v <= 38) tags.push({ kind: 'weak', text: 'Slow to pick up spin', how: 'Reads breaking balls late. Start them in the zone and let them break.' });
    }
    return { zones, tags, total, known, hidden: total - known, attrKnown };
  };

  // every key there is to learn about a hitter (film study reveals them all)
  C.allScoutKeys = () => ['z0', 'z1', 'z2', 'z3', 'z4', 'z5', 'z6', 'z7', 'z8', 'str', 'weak', 'app', 'attr'];
  C.teamLineup = (rosterKey, adj) => makeLineup(rosterKey, adj);
  // for the living league (people.js): one new hitter of a type, and his hidden habits
  C.makeBatter = (rng, typeIdx, usedNames, adj) => makeBatter(rng, C.HITTER_TYPES[typeIdx], usedNames, adj, 0);
  C.makeTraits = makeTraits;
  // a lineup someone already built (living league): shifted by how badly this level overmatches you
  C.shiftLineup = (lineup, over) => lineup.map((b) => {
    if (!over) return Object.assign({}, b);
    const f = (v) => Math.round(clamp(v + over, 5, 99));
    return Object.assign({}, b, { contact: f(b.contact), power: f(b.power), eye: f(b.eye), speed: f(b.speed), adj: (b.adj || 0) + over });
  });

  function reveal(game, batter, key, text) {
    if (!game.scout || !batter.id) return;
    const list = (game.scout[batter.id] = game.scout[batter.id] || []);
    if (list.includes(key)) return;
    list.push(key);
    game.scoutChanged = true;
    if (text) game.reveals.push({ batter: batter.name, text });
  }

  C.batterSide = function (batter, pitcher) {
    if (batter.bats === 'S') return pitcher.throws === 'R' ? 'L' : 'R';
    return batter.bats;
  };

  // ratings as a scout at this level would grade them (1..99 against the league)
  C.relativeRatings = (b) => {
    const a = b.adj || 0;
    const f = (v) => Math.round(Math.max(1, Math.min(99, v - a)));
    return { contact: f(b.contact), power: f(b.power), eye: f(b.eye), speed: f(b.speed) };
  };

  C.describeBatter = function (batter) {
    const b = C.relativeRatings(batter);
    const tags = [];
    if (b.power >= 68) tags.push('Power bat');
    if (b.contact >= 66) tags.push('Contact hitter');
    if (b.eye >= 64) tags.push('Patient');
    if (b.eye <= 40) tags.push('Free swinger');
    if (b.speed >= 70) tags.push('Speedster');
    if (b.contact <= 42 && b.power <= 45) tags.push('Weak bat');
    return tags;
  };

  /* ---------- game setup ---------- */

  /*
   * opts (all optional):
   *   seed, lead, theirRuns
   *   innings    game length; you pitch the top of the last one (7 in high school)
   *   outs       outs already recorded when you come in
   *   bases      [bool, bool, bool] inherited runners on first, second, third
   *   us, them   team objects { name, abbr, color }
   *   hitterAdj  added to every hitter rating (negative for lower levels)
 *   rosterKey  names the opposing nine; the same key always builds the same hitters
 *   scout      { hitterId: [revealed trait keys] } that the game adds findings to
   */
  // one number for how good a pitcher's stuff is, for comparing against a level's bar
  // how much a pitch visibly bends: your movement rating and how well you throw that pitch
  // (a brand-new pitch has some shape, but nothing like a polished one).
  // Calibrated to 2025 Statcast: 50 movement / 50 grade = an average MLB pitch, 99/99 = elite,
  // measured against the four-seamer the way the hitter sees it.
  const FB_SHAPES = new Set(['FF', 'SI', 'FT']);
  // a pitch's own Movement (1-99) from the old single Movement rating and its grade (old saves,
  // new pitches): the same break size they had before
  C.derivedMove = (movement, grade) => {
    const base = clamp(0.64 + ((movement + grade) / 200 - 0.6) * 0.9, 0.2, 1);
    return Math.round(clamp(C.moveFromOld(70 + (base / 0.64 - 1) / 0.015), 1, 99));
  };
  // the first per-pitch scale had 70 as average (40 smallest, 99 most, 0.015 a point); convert
  // conversions go through break size: f = 1 + (M - avg) x per point
  const fToMove = (f) => { const P = C.PITCH_MOVE; return f >= 1 ? P.avg + (f - 1) / P.above : P.avg + (f - 1) / P.below; };
  C.moveFromOld = (o) => fToMove(1 + (o - 70) * 0.015);
  C.moveToOld = (m) => 70 + (C.moveFactor(m) - 1) / 0.015;
  // the 50-average scale (v76-v79): 0.0225 a point below 50, 0.435/49 above
  const moveFromV2 = (m) => fToMove(1 + (m - 50) * (m >= 50 ? 0.435 / 49 : 0.0225));
  // this pitch's Movement rating (Movement lives only on each pitch; an old overall Movement only
  // seeds pitches that don't have one yet)
  C.pitchMove = (p, type) => {
    const rep = (p.repertoire || []).find((r) => r.type === type);
    if (!rep || rep.move == null) return C.derivedMove(p.attributes && p.attributes.movement != null ? p.attributes.movement : 60, rep ? rep.rating : 50);
    return Math.round(clamp(rep.move, 1, 99));
  };
  // add to (or take from) every pitch's Movement: training, aging, injuries, steroids
  C.addMove = (p, n) => {
    (p.repertoire || []).forEach((r) => { if (r.move == null) r.move = C.pitchMove(p, r.type); r.move = Math.round(clamp(r.move + n, 1, 99)); });
    return p;
  };
  // a rating's display name ('movement' now means every pitch's Movement)
  C.attrLabel = (k) => (C.ATTRIBUTES[k] ? C.ATTRIBUTES[k].label : k === 'movement' ? 'Pitch movement' : k);
  // a rating change by key: 'movement' goes to every pitch, anything else to the attribute
  C.adjustRating = (p, k, n, maxOver) => {
    if (k === 'movement') return C.addMove(p, n);
    const info = C.ATTRIBUTES[k];
    if (info) p.attributes[k] = clamp(p.attributes[k] + n, info.min, info.max + (maxOver || 0));
    return p;
  };
  // give every pitch its own Movement and retire the old overall Movement rating
  C.fillMoves = (p) => {
    if (!p || !p.repertoire) return p;
    if (p.moveVer !== C.PITCH_MOVE.ver) {
      // older saves (70-average, then 50-average scale): same break size on the 60-average scale
      const conv = p.moveVer === 2 ? moveFromV2 : C.moveFromOld;
      p.repertoire.forEach((r) => { if (r.move != null) r.move = Math.round(clamp(conv(r.move), 1, 99)); });
      p.moveVer = C.PITCH_MOVE.ver;
    }
    const a = p.attributes || {};
    // overall Movement changes since the pitches were set (training, aging...) fold into each pitch
    if (a.movement != null && p.movRef != null && a.movement !== p.movRef) {
      const d = a.movement - p.movRef;
      p.repertoire.forEach((r) => { if (r.move != null) r.move = Math.round(clamp(r.move + d, 1, 99)); });
    }
    p.repertoire.forEach((r) => { if (r.move == null) r.move = C.pitchMove(p, r.type); });
    delete a.movement; delete p.movRef;
    return p;
  };
  // break size from Movement: 70 = Pro League average, 40 = the smallest, 99 = the most
  C.moveFactor = (m) => { const P = C.PITCH_MOVE, d = m - P.avg; return clamp(1 + d * (d >= 0 ? P.above : P.below), P.floor, P.ceil); };
  // the old break scale (gap to a four-seamer), still used for how hard a big breaker is to land
  C.moveScale = (p, type) => 0.64 * C.moveFactor(C.pitchMove(p, type)) * (FB_SHAPES.has(type) ? 1 : (T().spinBreak || 1));
  // real movement in zone units (catcher's view, x + = first-base side; y + = rides): against a
  // gravity-only pitch. This is what the 3D flight uses, with gravity added on top.
  // Movement sets the pitch's signature break straight from real ranges (C.MOVE_RANGE): a great
  // cutter cuts more, it doesn't also sink more. Sideways, a glove-side pitch never tails and an
  // arm-side pitch never tails less than a four-seamer. The other direction stays at the league-average
  // gap from this pitcher's four-seamer.
  C.moveIn = (type, m) => {
    const R = C.MOVE_RANGE[type] || {}, P = C.PITCH_MOVE, out = {};
    ['x', 'y'].forEach((k) => {
      const r = R[k];
      if (!r) return;
      let v;
      if (m >= P.avg) v = r[1] + (r[2] - r[1]) * Math.min(1, (m - P.avg) / (99 - P.avg));
      else if (m >= P.min) v = r[0] + (r[1] - r[0]) * (m - P.min) / (P.avg - P.min);
      else v = r[0] - (r[1] - r[0]) * 0.5 * (P.min - m) / (P.avg - P.min);
      if (k === 'x') v = r[1] > 0 ? Math.max(0, v) : Math.min(C.MOVE_IN.FF[0], v);
      out[k] = v;
    });
    return out;
  };
  const ownIn = (p, type, ffM) => {
    const ff = C.MOVE_IN.FF, mv = C.MOVE_IN[type] || ff;
    const ffY = ffM == null ? ff[1] : C.moveIn('FF', ffM).y;           // this pitcher's four-seamer
    if (type === 'FF') return [ff[0], ffY];
    const sig = C.moveIn(type, C.pitchMove(p, type));
    return [sig.x != null ? sig.x : mv[0], sig.y != null ? sig.y : ffY + (mv[1] - ff[1])];
  };
  const ffMove = (p) => ((p.repertoire || []).some((r) => r.type === 'FF') ? C.pitchMove(p, 'FF') : null);
  // real movement in zone units (catcher's view, x + = first-base side; y + = rides): against a
  // gravity-only pitch. This is what the 3D flight uses, with gravity added on top.
  C.spinOf = (p, type, mult) => {
    const v = ownIn(p, type, ffMove(p));
    const hand = p.throws === 'R' ? 1 : -1, m = mult == null ? 1 : mult;
    return { x: (v[0] / 8.5) * hand * m, y: (v[1] / 11.4) * m };
  };
  // the break you see on the aim preview (and the hitter's read): measured from your four-seamer,
  // so a four-seamer shows none and every other pitch shows how far it moves away from one
  C.breakOf = (p, type, mult) => {
    if (type === 'FF') return { x: 0, y: 0 };
    const s = C.spinOf(p, type, mult), f = C.spinOf(p, 'FF', mult);
    return { x: s.x - f.x, y: s.y - f.y };
  };
  // snap: how late the break comes, from the pitch's grade. 0 = a smooth, loopy arc; 1 = holds
  // the line and breaks late
  C.lateBreak = (p, type) => {
    const r = p.repertoire.find((x) => x.type === type);
    return clamp(((r ? r.rating : 40) - 35) / 55, 0, 1);
  };
  // the average Movement across your pitches (on the old 1-99 Movement scale)
  C.avgMove = (p) => {
    const reps = p.repertoire || [];
    if (!reps.length) return 60;
    return reps.reduce((s, r) => s + C.moveToOld(C.pitchMove(p, r.type)), 0) / reps.length * C.PITCH_MOVE.toOld;
  };
  C.talent = function (p) {
    const a = p.attributes;
    const g = p.repertoire.map((r) => r.rating).sort((x, y) => y - x);
    return (a.velocity - 85) * 2 + a.control * 0.35 + C.avgMove(p) * 0.35 + a.composure * 0.1 + (g[0] || 0) * 0.4 + (g[1] || 0) * 0.2;
  };
  // how much better the hitters play against you when you're out of your depth
  C.overmatch = (p, bar) => Math.round(clamp((bar - C.talent(p)) * T().overmatchPerPoint, 0, T().overmatchMax));

  // a pitcher's perk on one track: 'good', 'bad' or null (see C.PERKS)
  const perk = (game, id) => (game.pitcher.perks && game.pitcher.perks[id]) || null;
  const pk = (game, id, good, bad, none) => { const v = perk(game, id); return v === 'good' ? good : v === 'bad' ? bad : none; };
  C.perkOf = perk;

  C.newGame = function (pitcher, opts) {
    opts = opts || {};
    C.fillMoves(pitcher); // Movement lives on each pitch
    const rng = C.makeRng(opts.seed);
    const them = Object.assign({}, opts.them || pick(rng, C.OPPONENTS));
    // the same team at the same level always sends out the same nine hitters
    const rosterKey = opts.rosterKey || ['q', them.name, opts.hitterAdj || 0].join('|');
    // a pitcher whose stuff is below what this level demands gets hit harder than the ratings alone say
    const over = opts.levelBar ? C.overmatch(pitcher, opts.levelBar) : 0;
    const lineup = opts.lineup && opts.lineup.length === 9 ? C.shiftLineup(opts.lineup, over) : makeLineup(rosterKey, (opts.hitterAdj || 0) + over);
    const lead = opts.lead != null ? opts.lead : weighted(rng, [[1, 0.42], [2, 0.33], [3, 0.25]]);
    const theirRuns = opts.theirRuns != null ? opts.theirRuns : weighted(rng, [[0, 0.12], [1, 0.2], [2, 0.24], [3, 0.2], [4, 0.14], [5, 0.1]]);
    const batterIdx = opts.batterIdx != null ? ((opts.batterIdx % 9) + 9) % 9 : Math.floor(rng() * 9);
    // inherited runners are the hitters just ahead in the order
    const bases = [null, null, null];
    (opts.bases || []).forEach((on, i) => {
      if (on) bases[i] = Object.assign({}, lineup[(batterIdx + 8 - i) % 9], { inherited: true });
    });
    const game = {
      rng,
      signBonus: opts.signBonus != null ? opts.signBonus : null,
      story: opts.story || null, // a story outing: stakes set by the story (story.js)
      // signature move: which one (C.SIGS key, or null when they're off), the Focus meter, used yet
      sig: opts.sig && C.SIGS[opts.sig] ? opts.sig : null, focus: 0, sigUsed: false, sigArmed: false, wind: 0, breathBf: null,
      pitcher: JSON.parse(JSON.stringify(pitcher)),
      us: Object.assign({}, opts.us || C.PLAYER_TEAM, { runs: theirRuns + lead }),
      them: Object.assign(them, { runs: theirRuns }),
      startLead: lead,
      // the inning you pitch (bullpen roles come in from the 5th on) and the game's length
      innings: opts.inning || opts.innings || 9,
      gameLen: opts.innings || 9,
      // a pro game the career sim plays around you: it decides what happens after your inning
      sim: !!opts.sim,
      multi: !!opts.multi && !opts.sim, // a two-inning save (underdog college)
      // middle and long relief brought in mid-inning: finish it, then pitch the next one too
      twoInn: !!opts.reliefTwo && !!opts.sim && (opts.inning || 9) < (opts.innings || 9),
      relief: null,
      role: opts.role || null,
      lineScore: null,
      outs: opts.outs || 0,
      startOuts: opts.outs || 0,
      balls: 0,
      strikes: 0,
      bases,
      inheritedRunners: bases.filter(Boolean).length,
      lineup,
      batterIdx,
      pitchCount: 0,
      line: { bf: 0, outs: 0, h: 0, r: 0, ir: 0, bb: 0, k: 0, hbp: 0, hr: 0, pitches: 0, strikes: 0 },
      batterLog: lineup.map(() => []),
      framing: opts.framing != null ? opts.framing : clamp(0.5 + gauss(rng) * 0.2, 0, 1), // your catcher today
      scout: opts.scout || null, // { hitterId: [revealed keys] }, updated in place
      foes: opts.foes || null, // { hitterId: { mood, sits } }: what this lineup remembers about you
      paLog: [], // every plate appearance: who, how it ended, what you threw
      reveals: [], // new findings since the UI last looked
      abPitches: [],
      log: [],
      over: false,
      overmatch: over,
      result: null,
    };
    // the ballpark and tonight's weather (their own dice, so the at-bats play out the same)
    game.venue = opts.venueEnv || (C.Parks ? C.Parks.forGame({ us: game.us, them: game.them, level: opts.level || null, seed: opts.seed, seasonFrac: opts.seasonFrac, neutral: !!opts.neutral, venue: opts.venue }) : null);
    if (opts.start) {
      // you start: a 0-0 game from the first pitch, and you go as long as you can
      game.us.runs = 0; game.them.runs = 0; game.startLead = 0;
      game.innings = 1; game.batterIdx = 0;
      game.start = { innings: [], tiredAsk: 0, stayed: 0, strain: 0, title: opts.round || null };
      game.lineScore = { them: [], us: [], them9: 0 };
      game.themStart = 0;
      game.signRng = C.makeRng(((opts.seed || 1) * 7919 + 17) >>> 0);
      C.catcherCall(game);
      return game;
    }
    if (game.twoInn) game.relief = { tiredAsk: 0, stayed: 0 };
    game.lineScore = opts.lineScore ? { them: opts.lineScore.them.slice(0, game.innings - 1), us: opts.lineScore.us.slice(0, game.innings - 1) } : makeLineScore(rng, game);
    game.themStart = game.them.runs;
    // the catcher's signs use their own dice so the at-bat itself plays out the same
    game.signRng = C.makeRng(((opts.seed || 1) * 7919 + 17) >>> 0);
    C.catcherCall(game);
    return game;
  };

  // Innings 1-8 for the scoreboard, adding up to each team's run total.
  function makeLineScore(rng, game) {
    const spread = (runs, n) => {
      const arr = new Array(n).fill(0);
      for (let i = 0; i < runs; i++) arr[Math.floor(rng() * n)]++;
      return arr;
    };
    return { them: spread(game.them.runs, game.innings - 1), us: spread(game.us.runs, game.innings - 1) };
  }

  C.currentBatter = (game) => game.lineup[game.batterIdx];
  // each hitter's strike zone height, from his size and stance: 1 = the average zone (about 22.8"
  // tall, 1.6 to 3.5 ft), taller hitters get a taller, higher zone. Seeded by name so it never
  // shifts anyone's lineup. Calls stay in zone units (y = +-1 is always his top and bottom).
  C.zoneH = (b) => {
    if (!b) return 1;
    if (b.zh == null) {
      let h = 2166136261;
      for (const ch of String(b.name || '')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
      const u = (h % 10007) / 10006;                                  // 0..1
      b.zh = Math.round(clamp(0.88 + u * 0.24 + ((b.power || 50) - 50) * 0.0012, 0.86, 1.14) * 100) / 100;
    }
    return b.zh;
  };
  C.lead = (game) => game.us.runs - game.them.runs;

  /* ---------- how hitters read you ---------- */
  // Vision: how early a hitter picks up spin and speed out of your hand. Hidden, and seeded from
  // his name, eye and contact so it never reshuffles a lineup or anything you've scouted.
  C.vision = (b) => {
    if (!b) return 50;
    if (b.vis == null) {
      let h = 2166136261;
      for (const ch of 'v' + String(b.name || '')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
      const u = (h % 10007) / 10006;
      b.vis = Math.round(clamp((b.eye || 50) * 0.55 + (b.contact || 50) * 0.45 + (u - 0.5) * 30, 5, 99));
    }
    return b.vis;
  };
  // what he's learned about this pitch group: this at-bat, from today's dugout, and (a little,
  // fading) from facing you before. It sharpens his read; it never tells him what's coming.
  C.hitterLearn = (game, batter, grp) => {
    const RD = T().read;
    const ab = game.abPitches.filter((p) => C.groupOf(p.type) === grp).length;
    const today = Math.max(0, ((game.seen && game.seen[grp]) || 0) - ab);
    const foe = game.foes && game.foes[batter.id];
    const out = {
      ab: Math.min(ab * RD.abPer, RD.abMax),
      game: Math.min(today * RD.gamePer, RD.gameMax),
      career: Math.min((foe && foe.fam && foe.fam[grp]) || 0, RD.careerMax),
    };
    out.total = out.ab + out.game + out.career;
    return out;
  };
  // what he's sitting on (a pitch group), or null when he's just reacting. Fastball when he's
  // ahead, more spin with two strikes, whatever you've leaned on today and what he remembers.
  C.hitterExpects = (game, batter) => {
    const RD = T().read;
    const rng = game.rng;
    const groups = [...new Set(game.pitcher.repertoire.map((r) => C.groupOf(r.type)))];
    if (groups.length < 2 || rng() >= RD.sitChance) return null;
    const seen = game.seen || {};
    const foe = game.foes && game.foes[batter.id];
    const sitsGrp = foe && foe.sits ? C.groupOf(foe.sits) : null;
    const ahead = game.balls > game.strikes && game.strikes < 2;
    return weighted(rng, groups.map((g) => {
      let w = 1 + (seen[g] || 0) * 0.5;
      game.abPitches.forEach((p) => { if (C.groupOf(p.type) === g) w += 0.6; });
      if (g === 'FB') w *= ahead ? 2.2 : game.strikes === 2 ? 0.8 : 1.3;
      else if (game.strikes === 2) w *= 1.3;
      if (g === sitsGrp) w *= 1.6;
      return [g, w];
    }));
  };
  C.hitterSaw = (game, grp, inZone) => {
    game.seen = game.seen || {};
    game.seen[grp] = (game.seen[grp] || 0) + 1;
    game.seenZone = (game.seenZone || 0) + (inZone ? 1 : 0);
    game.seenN = (game.seenN || 0) + 1;
  };
  // how much you've lived in the zone today, from -1 (nibbling) to +1 (all strikes); 0 = league normal
  C.huntLevel = (game) => {
    const RD = T().read;
    const share = ((game.seenZone || 0) + RD.huntPrior * RD.huntNorm) / ((game.seenN || 0) + RD.huntPrior);
    return clamp((share - RD.huntNorm) / (1 - RD.huntNorm), -1, 1);
  };
  const GRP_WORD = { FB: 'fastball', SL: 'slider', CU: 'curveball', OFF: 'off-speed stuff' };
  // now and then the dugout (or your catcher) tells you what the hitter is doing; never numbers
  function readHint(game, pitch, batter) {
    if (!pitch.read || game.abHint || pitch.call === 'hbp') return;
    const g = C.groupOf(pitch.type);
    const ex = pitch.expect;
    const prior = game.abPitches;
    const chases = prior.filter((p) => p.swing && !p.inZone).length + (pitch.swing && !pitch.inZone ? 1 : 0);
    const layoffs = prior.filter((p) => p.read && !p.swing && !p.inZone).length + (!pitch.swing && !pitch.inZone ? 1 : 0);
    const sameGrp = prior.filter((p) => C.groupOf(p.type) === g).length;
    let text = null;
    if (ex && ex !== g && pitch.call === 'swinging_strike' && pitch.read.misread > 0.3) text = `Fooled him. He was sitting on the ${GRP_WORD[ex]}.`;
    else if (ex && ex === g && pitch.swing && pitch.call !== 'swinging_strike') text = `He was sitting on the ${GRP_WORD[ex]}.`;
    else if (pitch.swing && !pitch.inZone && pitch.call === 'swinging_strike' && pitch.read.misread > 0.45) text = `He's struggling to pick up the ${GRP_WORD[g]}.`;
    else if (!pitch.swing && !pitch.inZone && sameGrp >= 2) text = `He's starting to pick up the ${GRP_WORD[g]}.`;
    else if (chases >= 2 && pitch.swing && !pitch.inZone) text = "He's been chasing off the plate.";
    else if (layoffs >= 2 && !pitch.swing && !pitch.inZone) text = "He's getting more patient.";
    if (!text) return;
    // its own dice, so hints never change how an at-bat plays out
    let h = 2166136261 ^ (game.pitchCount * 2654435761);
    for (const ch of String(batter.name || '')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    if ((h % 1000) / 1000 >= T().read.hintChance) return;
    pitch.hint = text;
    game.abHint = true;
  }

  C.fatigue = function (game) {
    const t = T();
    if (game.start) {
      // a starter's tank: goes past 1 if you talk your way into staying out there
      const S = C.START;
      const budget = S.base + game.pitcher.attributes.stamina * S.perStamina;
      return clamp((game.pitchCount - budget) / S.ramp, 0, S.maxFatigue);
    }
    const budget = t.staminaBase + game.pitcher.attributes.stamina * t.staminaPerPoint;
    return clamp((game.pitchCount - (game.wind || 0) - budget) / t.fatigueRamp, 0, 1);
  };

  C.energy = function (game) {
    // 1 = fresh, 0 = gassed (for the UI bar)
    const t = T();
    if (game.start) {
      const S = C.START;
      const budget = S.base + game.pitcher.attributes.stamina * S.perStamina;
      return clamp(1 - game.pitchCount / (budget + S.ramp), 0, 1);
    }
    const budget = t.staminaBase + game.pitcher.attributes.stamina * t.staminaPerPoint;
    return clamp(1 - (game.pitchCount - (game.wind || 0)) / (budget + t.fatigueRamp), 0, 1);
  };

  C.pressure = function (game) {
    const lead = C.lead(game);
    const onBase = game.bases.filter(Boolean).length;
    let p = 0;
    // way ahead or way behind: nothing riding on it (a blowout or mop-up inning)
    if (lead >= onBase + 3 && lead > 3) return 0;
    if (lead <= -2) return 0;
    if (lead < 0 && onBase === 0) return 0;
    if (game.bases[1] || game.bases[2]) p += 0.35;
    if (onBase + 1 >= lead) p += 0.35; // tying run on base or at the plate
    if (lead <= 0) p += 0.2;
    if (game.outs === 2 && onBase > 0) p += 0.1;
    if (game.balls === 3 && onBase > 0) p += 0.1; // can't afford the walk
    // the manager just came out to settle you down: it holds for this hitter
    if (game.visitBf != null && game.visitBf === game.line.bf) p *= T().visit.pressure;
    if (game.breathBf != null && game.breathBf === game.line.bf) return 0; // Deep breath (signature move)
    // a start builds: the first inning of a 0-0 game isn't the ninth
    if (game.start) p *= 0.3 + 0.7 * clamp((game.innings - 1) / Math.max(1, game.gameLen - 1), 0, 1);
    return clamp(p, 0, 1);
  };

  // What pressure is doing to you right now: how much wider your misses get,
  // and how much faster the release meter sweeps. Composure shrinks both.
  C.pressureEffect = function (game) {
    const press = C.pressure(game);
    const nerves = press * (1 - game.pitcher.attributes.composure / 100);
    return {
      press,
      missPct: Math.round(nerves * T().pressureCommand * 100),
      meterSpeed: 1 + nerves * T().pressureMeter + press * 0.12,
    };
  };

  /* ---------- a single pitch ---------- */

  // The catcher puts down a sign: a pitch and a precise spot (anywhere, in the zone or off it).
  // He scores every pitch you throw at every spot and picks a good one, not always the best:
  //   - where each pitch plays: heaters up and on the edges, sinkers and changeups down and to the
  //     arm side, sliders and cutters to the glove side, curves down. Never a breaker up (a hanger).
  //   - the count: strikes when behind, edges early, and with two strikes a chase pitch that starts
  //     like a strike and finishes off the plate (slider away, back-foot slider, curve in the dirt)
  //   - the hitter: only what you've scouted (cold zones, away from hot ones, his weak pitch)
  //   - the last pitch: a tunnel off it, a speed change, a new eye level, no repeats
  C.catcherCall = function (game) {
    const S = C.SIGNS, t = T(), R = t.ballRadius;
    const rng = game.signRng || game.rng;
    const batter = C.currentBatter(game);
    if (!batter) { game.sign = null; return null; }
    const p = game.pitcher;
    const tr = batter.traits || { zones: [] };
    const seen = (game.scout && batter.id && game.scout[batter.id]) || [];
    const zoneOf = (i) => (i >= 0 && seen.includes('z' + i) ? tr.zones[i] || 0 : 0);
    const weakG = tr.weak && seen.includes('weak') ? tr.weak : null;
    const strongG = tr.strong && seen.includes('str') ? tr.strong : null;
    const side = C.batterSide(batter, p);
    const away = side === 'R' ? 1 : -1; // +x is away from a righty
    const hand = p.throws === 'R' ? 1 : -1; // +x is the glove side for a righty
    const zh = C.zoneH(batter);
    const b = game.balls, s = game.strikes;
    const two = s === 2 && b < 3, full = s === 2 && b === 3;
    const behind = !two && !full && b >= 2 && b > s;
    const ab = game.abPitches, last = ab[ab.length - 1];
    let run = 0;
    for (let i = ab.length - 1; i >= 0 && last && ab[i].type === last.type; i--) run++;
    // what each count wants: [in-zone, heart, out-of-zone, chase window]
    const need = b === 3 ? S.count.three : two ? S.count.two : behind ? S.count.behind : s > b ? S.count.ahead : b + s === 0 ? S.count.first : S.count.even;
    const types = p.repertoire.map((r) => {
      const type = r.type, grp = C.groupOf(type), shape = S.shape[type] || S.shape[grp] || S.shape.FB;
      const brk = C.breakOf(p, type, 1); brk.y /= zh;
      const late = C.lateBreak(p, type), share = 0.4 + late * 0.3;
      const speed = p.attributes.velocity * C.PITCH_TYPES[type].speedPct;
      // the pitch itself, before the spot
      let base = ((r.rating - 50) / 25) * S.rateW;
      if (weakG === grp) base += S.weakW;
      if (strongG === grp) base -= S.strongW;
      if (last && last.type === type) base -= S.repeatW * run;
      if (last) base += (Math.min(Math.abs(speed - last.speed), 12) / 12) * S.speedW;
      if (two && grp !== 'FB') base += S.twoSpinW; // put-away stuff
      if ((behind || b === 3) && grp === 'FB') base += S.behindHeatW;
      // how far this pitcher misses with it (a good release, before pressure): the catcher sets up
      // knowing an edge call lands off the plate half the time
      const sig = t.commandBase * (1.25 - (p.attributes.control / 100) * 0.85) * (t.meterFloor + 0.1 * t.meterWeight) * C.PITCH_TYPES[type].command;
      const pIn = (v, lim) => ncdf((lim - v) / sig) - ncdf((-lim - v) / sig);
      const zFull = pIn(0, 1 + R) ** 2;
      const spots = [];
      for (let x = -1.55; x <= 1.551; x += 0.1) {
        for (let y = -1.55; y <= 1.451; y += 0.1) {
          const gx = x * hand, d = Math.max(Math.abs(x), Math.abs(y));
          const inZ = d <= 1 + R, out = Math.max(0, d - 1 - R); // R: the ball nicking the edge is a strike
          let sc = base;
          // where this pitch plays
          const lean = S.leanCap;
          sc += shape.up * clamp(y, -lean, lean) + shape.glove * clamp(gx, -lean, lean) + shape.edge * Math.min(d, S.edgeCap);
          if (shape.hang && y > S.hangFrom) sc -= shape.hang * (y - S.hangFrom) * S.hangW; // a breaker up hangs
          // the count
          const heart = clamp(1 - d, 0, 1);
          const pz = pIn(x, 1 + R) * pIn(y, 1 + R) / zFull; // chance it's a strike if he throws it
          sc += pz * need[0] - (1 - pz) * need[2] - heart * heart * need[1];
          if (!inZ) {
            // the chase window: just off the plate, in the direction this pitch moves
            if (out > 0.02 && out < 0.5) sc += need[3] * chaseFit(shape, x, y, hand, R);
          }
          // does it look like a strike out of the hand? (the spot he'd see at the decision point)
          const tx = x - brk.x * share, ty = y - brk.y * share;
          const early = Math.max(0, Math.abs(tx) - 1 - R, Math.abs(ty) - 1 - R);
          if (!inZ) sc += early < 0.05 ? S.lookStrikeW * (two || s > b ? 1 : 0.4) : -early * S.earlyW;
          // a hitter's zones (scouted only); just off the plate, a miss drifts toward that zone
          const z = zoneOf(C.zoneCell({ x: clamp(x, -1, 1), y: clamp(y, -1, 1) }));
          if (z) sc += (z < 0 ? S.coldW : -S.hotW) * (inZ ? 1 : out < 0.3 ? 0.45 : 0.15);
          // sequencing off the last pitch
          let tun = false, eye = false;
          if (last) {
            if (last.type !== type && last.tunnel) {
              const td = Math.hypot(tx - last.tunnel.x, ty - last.tunnel.y);
              const ed = Math.hypot(x - last.loc.x, y - last.loc.y);
              if (td < t.tunnelLook * 0.85 && ed > t.tunnelSplit && ed > td * 1.2) { sc += S.tunnelW * clamp(ed / 0.6, 0.3, 1); tun = true; }
            }
            if (last.type !== type && Math.abs(y - last.loc.y) > 0.9 && Math.sign(y) !== Math.sign(last.loc.y)) { sc += S.eyeW; eye = true; }
          }
          for (const q of ab) if (q.type === type && Math.hypot(q.loc.x - x, q.loc.y - y) < 0.45) sc -= S.sameSpotW;
          spots.push({ x, y, sc, inZ, z, tun, eye });
        }
      }
      // how good this pitch is right now: a soft max over its spots
      const top = Math.max(...spots.map((q) => q.sc));
      const score = top + S.spotTemp * Math.log(spots.reduce((a2, q) => a2 + Math.exp((q.sc - top) / S.spotTemp), 0) / spots.length);
      return { type, grp, spots, score };
    });
    const choice = softPick(rng, types, (o) => o.score, S.typeTemp);
    const spot = softPick(rng, choice.spots, (q) => q.sc, S.spotTemp);
    const x = clamp(spot.x + (rng() - 0.5) * 0.08, -1.55, 1.55), y = clamp(spot.y + (rng() - 0.5) * 0.08, -1.55, 1.45);
    const chase = !spot.inZ;
    let why = '';
    if (spot.tun) why = `tunnels off the ${C.PITCH_TYPES[last.type].short.toLowerCase()}`;
    else if (chase && (two || s > b)) why = 'chase pitch';
    else if (spot.z < 0) why = 'his cold zone';
    else if (weakG === choice.grp) why = 'his weak spot';
    else if (spot.eye) why = 'change his eye level';
    else if (b === 3 || behind) why = 'get a strike';
    game.sign = { type: choice.type, x, y, chase, why, where: C.signWhere({ x, y }, away) };
    return game.sign;
  };
  // standard normal cumulative (Abramowitz-Stegun)
  function ncdf(z) {
    const t2 = 1 / (1 + 0.2316419 * Math.abs(z));
    const d = 0.3989423 * Math.exp((-z * z) / 2);
    const q = d * t2 * (0.3193815 + t2 * (-0.3565638 + t2 * (1.781478 + t2 * (-1.821256 + t2 * 1.330274))));
    return z > 0 ? 1 - q : q;
  }
  // how well a spot off the plate suits a pitch as a chase pitch (0..1)
  function chaseFit(shape, x, y, hand, R) {
    const gx = x * hand;
    let f = 0;
    if (y < -1 - R) f = Math.max(f, shape.dirt); // below the knees / in the dirt
    if (y > 1 + R) f = Math.max(f, shape.high); // up above the zone
    if (gx > 1 + R) f = Math.max(f, shape.gloveOff); // off the plate, glove side (slider away, back-foot slider)
    if (gx < -1 - R) f = Math.max(f, shape.armOff); // off the plate, arm side (sinker, changeup fading away)
    return f;
  }
  function softPick(rng, list, score, temp) {
    const top = Math.max(...list.map(score));
    return weighted(rng, list.map((o) => [o, Math.exp((score(o) - top) / temp)]));
  }
  C.signWhere = (spot, away) => {
    const ax = spot.x * away, y = spot.y;
    const v = y > 1.1 ? 'above the zone' : y > 0.75 ? 'at the letters' : y > 0.3 ? 'up' : y > -0.3 ? 'belt high' : y > -0.75 ? 'down' : y > -1.1 ? 'at the knees' : y > -1.35 ? 'below the knees' : 'in the dirt';
    const h = ax > 1.1 ? 'off the plate away' : ax > 0.7 ? 'on the outside corner' : ax > 0.3 ? 'away' : ax > -0.3 ? '' : ax > -0.7 ? 'in' : ax > -1.1 ? 'on the inside corner' : 'off the plate inside';
    if (!h) return v === 'belt high' ? 'middle' : v;
    return `${h}, ${v}`;
  };

  // thin, warm air takes a little bite off the break (1 = a 70-degree night at sea level)
  C.venueBreak = (game) => (game && game.venue && C.Parks ? C.Parks.breakMult(game.venue) : 1);

  /* ---------- signature moves ---------- */
  C.canSig = (game) => !!(game.sig && !game.over && !game.sigUsed && game.focus >= C.SIG.full);
  // prime the move for the next pitch (instant moves like Deep breath and Second wind fire now)
  C.useSig = (game) => {
    if (!C.canSig(game)) return null;
    const id = game.sig, M = C.SIGS[id];
    game.sigUsed = true;
    game.focus = 0;
    if (id === 'breath') { game.breathBf = game.line.bf; return { id, now: true, text: M.name + ': pressure can\'t touch you for this hitter.' }; }
    if (id === 'wind') {
      const t = T();
      game.wind = Math.round((t.staminaBase + game.pitcher.attributes.stamina * t.staminaPerPoint + t.fatigueRamp) * M.refund);
      return { id, now: true, text: M.name + ': you feel fresh again.' };
    }
    game.sigArmed = true;
    return { id, now: false, text: M.name + ' is ready for the next pitch.' };
  };
  function sigFill(game, pitch, paEnd) {
    if (!game.sig || game.sigUsed) return;
    const F = C.SIG.fill;
    let d = 0;
    if (pitch.call === 'called_strike' || pitch.call === 'swinging_strike' || (pitch.call === 'foul' && pitch.countBefore.strikes < 2)) d += F.strike;
    if (paEnd && /out|strikeout/.test(paEnd.kind)) d += F.out + (/strikeout/.test(paEnd.kind) ? F.k : 0);
    game.focus = Math.min(C.SIG.full, game.focus + d);
  }

  C.throwPitch = function (game, input) {
    if (game.over) throw new Error('The game is over.');
    const t = T();
    const { rng, pitcher } = game;
    const a = pitcher.attributes;
    const rep = pitcher.repertoire.find((r) => r.type === input.type);
    if (!rep) throw new Error('Pitcher does not throw ' + input.type);
    const pt = C.PITCH_TYPES[input.type];
    const batter = C.currentBatter(game);
    const side = C.batterSide(batter, pitcher);
    const hand = pitcher.throws === 'R' ? 1 : -1; // RHP glove side is +x from the catcher's view
    const meter = clamp(input.meter == null ? 0.75 : input.meter, 0, 1);
    const fat = C.fatigue(game);
    const press = C.pressure(game);
    const last = game.abPitches[game.abPitches.length - 1];
    // a primed signature move rides on this pitch
    const sig = game.sigArmed ? game.sig : null;
    const SM = sig ? C.SIGS[sig] : null;
    game.sigArmed = false;
    game.curSig = sig;

    // velocity
    const slide = !!input.slide && game.bases.some(Boolean);
    let speed = a.velocity * pt.speedPct - fat * t.fatigueVeloLoss + gauss(rng) * 0.6 + (meter > 0.92 ? 0.5 : 0) - (slide ? t.slideVelo : 0) - (game.rosin > 0 ? t.rosin.velo : 0);
    if (sig === 'reach') { speed += SM.velo; game.sigReach = (game.sigReach || 0) + 1; }
    speed = Math.round(speed);

    // command: where the ball actually ends up
    let sigma =
      t.commandBase *
      (1.25 - (a.control / 100) * 0.85) *
      (t.meterFloor + (1 - meter) * t.meterWeight) *
      (1 + fat * t.fatigueCommand) *
      (1 + (1 - a.composure / 100) * press * pk(game, 'clutch', 0.5, 1.5, 1) * t.pressureCommand) *
      pk(game, 'paint', 0.85, 1.2, 1) *
      (game.line.bf === 0 ? pk(game, 'starter', 0.85, 1.2, 1) : 1) *
      (1 + (game.rattle || 0) * t.rattle.command) *
      (game.rosin > 0 ? t.rosin.command : 1) *
      pt.command;
    if (game.rosin > 0) game.rosin--;
    if (sig === 'paint') sigma *= SM.sigma;
    const aim = { x: input.aimX, y: input.aimY };
    // shaking off the catcher costs you nothing; following his call buys a little command
    const sign = game.sign;
    const followed = !!(sign && sign.type === input.type && Math.hypot(aim.x - sign.x, aim.y - sign.y) <= C.SIGNS.radius);
    if (followed) sigma *= 1 - (game.signBonus != null ? game.signBonus : C.SIGNS.bonus); // a catcher you trust helps a bit more (story.js)
    if (followed) game.followN = (game.followN || 0) + 1;
    // a big breaker is harder to land: the more it bends, the wider the misses, unless control is high
    const brkMag0 = Math.hypot(pt.breakX - C.PITCH_TYPES.FF.breakX, pt.breakY - C.PITCH_TYPES.FF.breakY) * C.moveScale(pitcher, input.type);
    sigma *= 1 + Math.max(0, brkMag0 - (t.breakMissFrom || 1)) * (t.breakMiss || 0) * clamp((85 - a.control) / 60, 0, 1);
    const zh = C.zoneH(batter); // misses are in inches: the same miss is a smaller part of a tall zone
    const loc = { x: aim.x + gauss(rng) * sigma, y: aim.y + (gauss(rng) * sigma) / zh };

    // visual break (the ball starts here and bends to loc)
    const airBreak = C.venueBreak(game);
    // release timing shapes the break: in the green it's full (a touch extra at dead centre) with
    // the normal late snap; the further outside, the flatter and earlier it breaks (a hanger)
    const GREEN = t.breakGreen;
    const timing = meter >= GREEN ? 1 + ((meter - GREEN) / (1 - GREEN)) * t.breakGreenBonus : 1 - ((GREEN - meter) / GREEN) * t.breakHang;
    const vary = airBreak * timing;
    const brk = C.breakOf(game.pitcher, input.type, vary);
    const spin = C.spinOf(game.pitcher, input.type, vary); // the real movement the 3D flight draws
    brk.y /= zh; spin.y /= zh; // zone units for this hitter
    let late = C.lateBreak(game.pitcher, input.type) * (meter >= GREEN ? 1 : clamp(meter / GREEN, 0.3, 1));
    if (sig === 'hammer') late = meter >= GREEN ? 1 : late;

    // stuff: how nasty the pitch is
    const veloScore = clamp((speed - 84) / 16, 0, 1.1);
    let stuff =
      (rep.rating / 100) * t.stuffRatingW +
      (C.moveToOld(C.pitchMove(pitcher, input.type)) * C.PITCH_MOVE.toOld / 100) * pt.moveW * t.stuffMoveW * vary +
      veloScore * pt.veloW * t.stuffVeloW;
    stuff += (side === pitcher.throws ? pt.platoon : -pt.platoon) * t.platoonW;
    // late break: the hitter commits before it moves. Early, loopy break gives him time to read it
    stuff += (late - 0.5) * (t.lateStuff || 0) * pt.moveW;
    // perks
    if (game.strikes === 2) stuff += pk(game, 'whiff', 0.06, -0.06, 0);
    stuff += pk(game, 'decept', 0.04, -0.04, 0);
    if (game.line.bf === 0) stuff += pk(game, 'starter', 0.06, -0.06, 0);
    if (side === pitcher.throws) stuff += pk(game, 'platoon', 0.05, 0, 0);
    else stuff += pk(game, 'platoon', 0, -0.05, 0);
    // what the perk tracks learn from this pitch
    const P = (game.pk = game.pk || { pitches: 0, onSpot: 0, run: 0, maxRun: 0, types: {}, lastType: null, maxPress: 0 });
    P.pitches++;
    if (Math.hypot(loc.x - aim.x, loc.y - aim.y) < C.PAINT.spot) P.onSpot++;
    P.run = P.lastType === input.type ? P.run + 1 : 1; P.lastType = input.type; P.maxRun = Math.max(P.maxRun, P.run);
    P.types[input.type] = (P.types[input.type] || 0) + 1;
    P.maxPress = Math.max(P.maxPress, press);
    // sequencing: what he's seen this at-bat changes how this one plays
    const seq = [];
    let seqAdj = 0, seenQ = 0;
    const tunnelPt = { x: loc.x - brk.x * (0.4 + late * 0.3), y: loc.y - brk.y * (0.4 + late * 0.3) }; // late breakers tunnel better
    if (last) {
      seqAdj += (Math.min(Math.abs(speed - last.speed), 12) / 12) * t.speedChangeW;
      let repeats = 0;
      for (let i = game.abPitches.length - 1; i >= 0 && game.abPitches[i].type === input.type; i--) repeats++;
      seqAdj -= repeats * t.repeatPenalty;
      // timing: he's sitting on the average speed he's seen
      const seen = game.abPitches.reduce((s2, p) => s2 + p.speed, 0) / game.abPitches.length;
      const off = Math.abs(speed - seen);
      if (off >= 6) { seqAdj += Math.min(off, 14) / 14 * t.timingW; seq.push(speed < seen ? 'Changed speeds' : 'Sped him up'); }
      // eye level: up then down after a different pitch
      if (last.type !== input.type && Math.abs(loc.y - last.loc.y) > 0.9 && Math.sign(loc.y) !== Math.sign(last.loc.y)) {
        seqAdj += t.eyeLevelW; seq.push('Changed his eye level');
      }
      // tunneling: same look out of the hand as the last pitch, different place at the plate
      if (last.tunnel && last.type !== input.type) {
        const td = Math.hypot(tunnelPt.x - last.tunnel.x, tunnelPt.y - last.tunnel.y);
        const ed = Math.hypot(loc.x - last.loc.x, loc.y - last.loc.y);
        if (td < t.tunnelLook && ed > t.tunnelSplit && ed > td * 1.2) { seqAdj += t.tunnelW * clamp(ed / 0.6, 0.3, 1); seq.push('Tunneled'); }
      }
      // same pitch, same spot as before: he's seen it
      const again = game.abPitches.filter((p) => p.type === input.type && Math.hypot(p.loc.x - loc.x, p.loc.y - loc.y) < 0.45).length;
      if (again) { seqAdj -= again * t.sameSpotPenalty; seenQ = again * t.sameSpotQuality; seq.push("He's seen that one"); }
    }
    // a breaking ball or changeup that finishes up in the zone hangs there: no bite where it matters
    const hang = C.groupOf(input.type) !== 'FB' && Math.abs(loc.x) <= 1 + t.ballRadius && loc.y <= 1 + t.ballRadius ? clamp((loc.y - t.hang.from) / t.hang.span, 0, 1) * clamp(-brk.y / t.hang.drop, 0.4, 1) : 0;
    if (hang > 0) { seqAdj -= hang * t.hang.stuff; if (hang > 0.5) seq.push('Hung it'); }
    stuff += seqAdj;
    if (sig === 'bowling') stuff += SM.stuff;
    if (sig === 'hammer') stuff += meter >= GREEN ? SM.stuff : -SM.stuff;
    if (slide) stuff -= 0.03;
    stuff += (meter - 0.7) * t.meterStuffW;
    stuff -= fat * t.fatigueStuff;
    stuff -= (game.rattle || 0) * t.rattle.stuff;
    stuff = clamp(stuff, 0, 1.2);

    // zone geometry
    const R = t.ballRadius;
    const inZone = Math.abs(loc.x) <= 1 + R && Math.abs(loc.y) <= 1 + R;
    const outDist = Math.max(0, Math.abs(loc.x) - 1 - R, Math.abs(loc.y) - 1 - R);
    const heart = clamp(1 - Math.max(Math.abs(loc.x), Math.abs(loc.y)), 0, 1);
    const insideX = side === 'R' ? -loc.x : loc.x; // how far toward the batter

    // the hitter's hidden tendencies
    const fx = C.HITTER_TRAIT_FX;
    const tr = batter.traits || { zones: [] };
    const cell = C.zoneCell(loc);
    const zoneFx = cell >= 0 ? tr.zones[cell] || 0 : 0;
    const grp = C.groupOf(input.type);
    const strong = tr.strong === grp, weak = tr.weak === grp;
    const firstPitch = game.balls === 0 && game.strikes === 0;
    const twoStrikes = game.strikes === 2;
    let qAdj = 0;
    if (zoneFx > 0) qAdj += fx.hotQuality;
    if (zoneFx < 0) qAdj += fx.coldQuality;
    if (strong) qAdj += fx.strongQuality;
    if (weak) qAdj += fx.weakQuality;
    qAdj += hang * t.hang.quality;
    if (sig === 'hammer' && meter < GREEN) qAdj += SM.hang; // timing missed: it hangs
    if (sig === 'ghost') qAdj -= SM.pop;
    if (tr.app === 'first' && firstPitch) qAdj += fx.firstQuality;
    // rivalries: what this hitter remembers about you
    const RV = C.RIVAL;
    const foe = game.foes && game.foes[batter.id];
    const sitting = !!(foe && foe.sits === input.type);
    if (sitting) qAdj += RV.sits.quality;
    if (foe && foe.mood === 'owns') qAdj += RV.owns.quality;
    if (foe && foe.fired) qAdj += RV.fired.quality;

    const pitch = {
      n: game.pitchCount + 1,
      type: input.type,
      name: pt.name,
      short: pt.short,
      speed,
      aim,
      loc,
      brk,
      spin,
      late,
      followed,
      sign,
      sig,
      inZone,
      stuff,
      batterName: batter.name,
      countBefore: { balls: game.balls, strikes: game.strikes },
      cell,
      outDist,
      seq,
      tunnel: tunnelPt,
      slide,
      fatigue: fat,
      // release point sags and wanders as he tires (feet, for the 3D view)
      rel: { dx: gauss(rng) * 0.12 * fat, dy: -fat * t.fatigueRelease + gauss(rng) * 0.08 * fat },
    };

    game.pitchCount++;
    C.startStrain(game);
    game.line.pitches++;

    // hit by pitch
    if (insideX > t.hbpInside && rng() < clamp((insideX - t.hbpInside) * 1.6, 0, 0.9)) {
      pitch.call = 'hbp';
      return finishPitch(game, pitch, batter, 'hbp');
    }

    // ---------- the hitter's read ----------
    // He never sees where the ball will finish. He sees where it is when he has to commit (the
    // same point the tunnel check uses), guesses how much of the rest of the break is coming, and
    // judges that against his zone. Vision = how well he reads spin; Eye = how sharp his zone is.
    const eye = (batter.eye - 50) / 50;
    const con = (batter.contact - 50) / 50;
    const RD = t.read;
    const vis = (C.vision(batter) - 50) / 50;
    const learn = C.hitterLearn(game, batter, grp);
    const expect = C.hitterExpects(game, batter);
    pitch.expect = expect;
    const lateShare = 0.4 + late * 0.3; // share of the break still to come at his decision point
    let recog = RD.base + vis * RD.visionW + learn.total - (stuff - RD.stuffMid) * RD.stuffW + pk(game, 'decept', -0.04, 0.04, 0);
    if (expect) recog += expect === grp ? RD.expectHit : RD.expectMiss;
    recog = clamp(recog, RD.min, RD.max);
    const noise = RD.noise * (1 - clamp(eye, -0.8, 0.9) * RD.eyeNoise);
    const judged = {
      x: tunnelPt.x + brk.x * lateShare * recog + gauss(rng) * noise,
      y: tunnelPt.y + brk.y * lateShare * recog + gauss(rng) * noise - (sig === 'ghost' ? SM.rise : 0), // Ghost ball: he reads it lower than it ends up
    };
    const misread = Math.hypot(judged.x - loc.x, judged.y - loc.y);
    const seeIn = Math.abs(judged.x) <= 1 + R && Math.abs(judged.y) <= 1 + R;
    const seeOut = Math.max(0, Math.abs(judged.x) - 1 - R, Math.abs(judged.y) - 1 - R);
    const seeHeart = clamp(1 - Math.max(Math.abs(judged.x), Math.abs(judged.y)), 0, 1);
    // out of the hand: clearly a ball before any break (a changeup in the dirt from the start)
    const earlyOut = Math.max(0, Math.abs(tunnelPt.x) - 1 - R, Math.abs(tunnelPt.y) - 1 - R);
    pitch.read = { recog, misread, seeIn };

    // ---------- the swing decision, on what he thinks he sees ----------
    let pSwing = seeIn
      ? t.zoneSwing + seeHeart * RD.heartSwing - eye * RD.eyeZone
      : (t.chaseSwing - eye * RD.eyeChase + stuff * RD.stuffChase) * Math.exp(-seeOut * t.chaseDecay);
    const cnt = (C.COUNT_SWING[game.balls] || [])[game.strikes];
    if (cnt) pSwing *= seeIn ? cnt[0] : cnt[1];
    // the dugout notices a pitcher who lives in the zone: they come up hacking (and the reverse)
    const hunt = C.huntLevel(game);
    pSwing *= 1 + hunt * (seeIn ? RD.huntSwing : RD.huntChase);
    const agg = C.HITTER_AGG[batter.type] || 0;
    pSwing *= 1 + agg * (seeIn ? RD.aggZone : RD.aggChase);
    pitch.read.hunt = hunt;
    if (firstPitch && tr.app === 'first') pSwing *= fx.firstSwing;
    const chaseFade = Math.exp(-seeOut * t.chaseDecay);
    if (seeIn && zoneFx > 0) pSwing += fx.hotSwing;
    if (!seeIn) {
      if (tr.app === 'chase') pSwing += fx.chaseSwing * chaseFade;
      if (tr.app === 'patient') pSwing += fx.patientChase * chaseFade;
      if (weak) pSwing += fx.weakChase * chaseFade;
      if (foe && foe.mood === 'owned') pSwing += RV.owned.chase * chaseFade;
    }
    if (foe && foe.fired) pSwing += RV.fired.swing;
    // a ball that looked like a ball from the hand: nobody's fooled, whatever he was sitting on
    if (earlyOut > RD.earlyFrom) pSwing *= Math.exp(-(earlyOut - RD.earlyFrom) * RD.earlyDecay);
    // he still sees the last few feet: even a perfect chase pitch tops out near real rates
    if (!inZone) pSwing = Math.min(pSwing, RD.chaseCap * Math.exp(-outDist * RD.capDecay));
    pSwing = clamp(pSwing, 0, 0.97);
    pitch.swing = rng() < pSwing;
    C.hitterSaw(game, grp, inZone);

    if (!pitch.swing) {
      // umpires miss a few on the edges
      const edge = Math.max(Math.abs(loc.x), Math.abs(loc.y)) - (1 + R);
      let called = inZone;
      if (Math.abs(edge) < 0.12) {
        // a good catcher steals some of these; a bad one loses a few
        const frame = game.framing != null ? game.framing : 0.5;
        if (!inZone && rng() < t.frameBase + frame * t.frameRange) { called = true; pitch.framed = true; }
        else if (inZone && rng() < 0.16 - frame * 0.1) called = false;
      }
      pitch.call = called ? 'called_strike' : 'ball';
      return finishPitch(game, pitch, batter);
    }

    let pContact = inZone
      ? t.zoneContact + con * 0.08 + heart * 0.05 - stuff * t.stuffWhiff
      : t.chaseContact + con * 0.08 - stuff * t.stuffWhiff - outDist * 0.35;
    if (game.strikes === 2) pContact += 0.03;
    // he guessed wrong about the break and it kept going
    pContact -= Math.min(misread, 1.2) * RD.misreadWhiff;
    if (expect) pContact += expect === grp ? RD.expectContact : 0;
    if (zoneFx > 0) pContact += fx.hotContact;
    if (zoneFx < 0) pContact += fx.coldContact;
    if (strong) pContact += fx.strongContact;
    if (weak) pContact += fx.weakContact;
    if (tr.app === 'battler' && twoStrikes) pContact += fx.battlerContact;
    if (sitting) pContact += RV.sits.contact;
    if (foe && foe.mood === 'owns') pContact += RV.owns.contact;
    if (foe && foe.mood === 'owned') pContact += RV.owned.contact;
    if (foe && foe.fired) pContact += RV.fired.contact;
    pContact = clamp(pContact, 0.05, 0.97);
    if (rng() >= pContact) {
      pitch.call = 'swinging_strike';
      return finishPitch(game, pitch, batter);
    }

    const pFoul = (inZone ? t.zoneFoul : t.chaseFoul) + (game.strikes === 2 ? 0.05 : 0) + (tr.app === 'battler' && twoStrikes ? fx.battlerFoul : 0);
    if (rng() < pFoul) {
      pitch.call = 'foul';
      return finishPitch(game, pitch, batter);
    }

    pitch.call = 'in_play';
    const play = ballInPlay(game, batter, pt, loc, stuff, heart, outDist, qAdj + seenQ + (inZone ? Math.max(0, hunt) * RD.huntQuality : 0) - Math.min(misread, 1) * RD.misreadQuality + (expect === grp ? RD.expectQuality : 0));
    return finishPitch(game, pitch, batter, play);
  };

  /* ---------- balls in play ---------- */

  const FIELD = {
    ground: [['the pitcher', 0.06], ['first', 0.14], ['second', 0.25], ['short', 0.3], ['third', 0.25]],
    fly: [['left', 0.35], ['center', 0.35], ['right', 0.3]],
    line: [['short', 0.2], ['second', 0.2], ['left', 0.2], ['center', 0.2], ['right', 0.2]],
    pop: [['the catcher', 0.15], ['first', 0.2], ['second', 0.2], ['short', 0.25], ['third', 0.2]],
    hit: [['left', 0.34], ['center', 0.32], ['right', 0.34]],
  };

  function ballInPlay(game, batter, pt, loc, stuff, heart, outDist, qAdj) {
    const t = T();
    const rng = game.rng;
    const con = (batter.contact - 50) / 50;
    const pow = (batter.power - 50) / 50;
    const q = clamp(
      t.bipBase + con * 0.06 + heart * 0.18 + heart * heart * (t.heartPunish || 0) - stuff * t.stuffContactQ - outDist * 0.25 + (qAdj || 0) + gauss(rng) * t.bipNoise,
      0,
      1.1
    );
    const gbProb = clamp(0.43 + pt.gb + -loc.y * 0.12 - pow * 0.06 + pk(game, 'gb', 0.08, -0.08, 0) + (game.curSig === 'bowling' ? C.SIGS.bowling.gb : 0), 0.15, 0.9);

    if (rng() < gbProb) {
      const pHit = clamp(0.16 + q * 0.22 + (batter.speed - 50) * 0.0015, 0.05, 0.4);
      if (rng() < pHit) return { kind: rng() < 0.08 + q * 0.06 ? 'double' : 'single', bb: 'ground', q };
      return { kind: 'groundout', bb: 'ground', q };
    }
    // in the air
    if (q < 0.3 && rng() < 0.45) return { kind: 'popout', bb: 'pop', q };
    const dir = sprayDir(game, batter, q);
    if (rng() < clamp(0.08 + q * 0.3, 0.05, 0.4)) {
      // line drive
      if (rng() < 0.66) return { kind: rng() < 0.25 + q * 0.1 + gapBonus(game, dir) * 0.3 ? 'double' : 'single', bb: 'line', q, dir };
      return { kind: 'lineout', bb: 'line', q, dir };
    }
    // fly ball: the park and the weather decide how many leave the yard
    const pHR0 = clamp((q - 0.4) * 0.55 * (1 + pow * 1.0), 0, 0.55);
    const env = game.venue;
    const pHR = env && C.Parks ? clamp(pHR0 * C.Parks.hrMult(env, dir), 0, 0.75) : pHR0;
    const u = rng();
    if (u < pHR) return { kind: 'homer', bb: 'fly', q, dir };
    const wallH = env && C.Parks ? C.Parks.wallHeight(env.park, dir) : 9;
    if (u < pHR0) {
      // gone anywhere else: off a tall wall, or caught on the track in a big park or into the wind
      if (wallH >= 14 && rng() < 0.75) return { kind: rng() < 0.85 ? 'double' : 'single', bb: 'fly', q, dir, wall: true };
      if (rng() < 0.35) return { kind: 'double', bb: 'fly', q, dir, wall: true };
      return { kind: 'flyout', bb: 'fly', q, dir, track: true };
    }
    // a short fence turns some routine flies into balls off the wall
    const short = env && C.Parks ? Math.max(0, C.Parks.wallDist(C.Parks.AVG, dir) - C.Parks.wallDist(env.park, dir)) : 0;
    const pFlyHit = clamp(0.08 + q * 0.16 + (env ? short * 0.003 * (wallH >= 12 ? 1.5 : 1) - 0.016 : 0), 0.03, 0.32);
    if (rng() < pFlyHit) {
      const r = rng();
      const gap = gapBonus(game, dir);
      const pTriple = clamp(0.08 + (batter.speed - 50) * 0.002 + gap * 0.6, 0.01, 0.3);
      const kind = r < pTriple ? 'triple' : r < 0.6 + gap ? 'double' : 'single';
      return { kind, bb: 'fly', q, dir, wall: kind === 'double' && short > 8 };
    }
    return { kind: 'flyout', bb: 'fly', q, dir };
  }

  // where a ball in the air goes: right-handers pull it to left, lefties to right; hard contact is pulled more
  function sprayDir(game, batter, q) {
    const side = C.batterSide(batter, game.pitcher);
    const pull = (side === 'L' ? 1 : -1) * (6 + q * 10);
    return clamp(pull + gauss(game.rng) * 21, -44, 44);
  }
  // deeper-than-average outfield toward this angle: more room for doubles and triples (0 to ~0.15)
  function gapBonus(game, dir) {
    const env = game.venue;
    if (!env || !C.Parks) return 0;
    return clamp((C.Parks.wallDist(env.park, dir) - C.Parks.wallDist(C.Parks.AVG, dir)) / 150, -0.08, 0.15);
  }

  /* ---------- bookkeeping ---------- */

  function finishPitch(game, pitch, batter, play) {
    const steal = stealAttempt(game, pitch);
    game.bases.forEach((r) => { if (r && r.held === 'used') r.held = false; else if (r && r.held) r.held = 'used'; });
    const out = finishPitchInner(game, pitch, batter, play);
    if (steal && !game.over) resolveSteal(game, pitch, steal);
    return out;
  }

  /* ---------- the running game ---------- */

  // The lead runner may go on this pitch. Decided before the pitch is finished.
  function stealAttempt(game, pitch) {
    const t = T();
    const b = game.bases;
    let from = -1;
    if (b[1] && !b[2]) from = 1;
    else if (b[0] && !b[1]) from = 0;
    if (from < 0) return null;
    const r = b[from];
    if (!['ball', 'called_strike', 'swinging_strike'].includes(pitch.call)) return null; // in play, foul or HBP: no steal
    const spd = r.speed || 50;
    if (spd < 55) return null;
    let p = t.stealBase * ((spd - 50) / 25) * (from === 1 ? 0.45 : 1) * pk(game, 'hold', 0.7, 1.5, 1);
    if (pitch.slide) p *= t.slideSteal;
    if (r.held) p *= 0.3;
    if (C.lead(game) > 2) p *= 0.4; // nobody runs when the run doesn't matter much
    if (game.rng() >= p) return null;
    return { from, runner: r };
  }

  function resolveSteal(game, pitch, st) {
    const t = T();
    const b = game.bases;
    if (b[st.from] !== st.runner || b[st.from + 1]) return; // the at-bat moved things around
    const pt = C.PITCH_TYPES[pitch.type];
    let ok = t.stealSuccess + ((st.runner.speed || 50) - 65) * 0.008 + (pt.speedPct < 0.9 ? 0.06 : 0) - (pitch.slide ? t.slideSuccess : 0) - (st.from === 1 ? 0.06 : 0) + pk(game, 'hold', -0.15, 0.12, 0);
    ok = clamp(ok, 0.3, 0.95);
    const name = st.runner.name.split(' ').slice(-1)[0];
    const base = st.from === 0 ? 'second' : 'third';
    if (game.rng() < ok) {
      b[st.from + 1] = st.runner; b[st.from] = null;
      pitch.steal = { safe: true, text: `${name} steals ${base}.` };
    } else {
      b[st.from] = null;
      game.outs++;
      game.line.outs++;
      pitch.steal = { safe: false, text: `${name} is caught stealing ${base}!` };
      if (game.outs >= 3) halfOver(game);
    }
    game.log.push({ batter: st.runner.name, text: pitch.steal.text, runs: 0, outs: game.outs, kind: pitch.steal.safe ? 'sb' : 'cs', pitches: 0 });
  }

  // Throw over to keep the lead runner close. Returns { text, out }.
  C.pickoff = function (game) {
    const t = T();
    if (game.over) return null;
    const b = game.bases;
    const from = b[1] && !b[2] ? 1 : b[0] ? 0 : -1;
    if (from < 0) return null;
    game.pickoffs = game.pickoffs || 0;
    if (game.pickoffs >= t.pickoffMax) return null;
    game.pickoffs++;
    const r = b[from];
    const name = r.name.split(' ').slice(-1)[0];
    const base = from === 0 ? 'first' : 'second';
    const rng = game.rng;
    r.held = true; // shorter lead for the next pitch
    if (rng() < t.pickoffOut * (from === 1 ? 0.6 : 1) * ((r.speed || 50) > 65 ? 1.3 : 1) * pk(game, 'hold', 2, 0.5, 1)) {
      b[from] = null;
      game.outs++;
      game.line.outs++;
      const text = `Picked off! ${name} is out at ${base}.`;
      game.log.push({ batter: r.name, text, runs: 0, outs: game.outs, kind: 'po', pitches: 0 });
      if (game.outs >= 3) halfOver(game);
      return { text, out: true };
    }
    if (rng() < 0.02) {
      // it gets away
      if (!b[from + 1] && from + 1 < 3) { b[from + 1] = r; b[from] = null; }
      const text = `The throw gets away! ${name} takes ${from === 0 ? 'second' : 'third'}.`;
      game.log.push({ batter: r.name, text, runs: 0, outs: game.outs, kind: 'e', pitches: 0 });
      return { text, out: false };
    }
    return { text: `Throw over. ${name} dives back to ${base}.`, out: false };
  };

  // the rosin bag: a better grip (tighter command) but a touch less velocity, once per batter
  // mound visit: only when the tying or winning run is on base or at the plate, once an inning
  C.visitSpot = (game) => {
    const lead = C.lead(game);
    return lead > 0 && game.bases.filter(Boolean).length + 1 >= lead;
  };
  C.canVisit = (game) => !game.over && (game.visits || 0) < T().visit.perInning && C.visitSpot(game);
  C.moundVisit = (game) => {
    if (!C.canVisit(game)) return null;
    game.visits = (game.visits || 0) + 1;
    game.visitBf = game.line.bf;
    game.rattle = (game.rattle || 0) * T().visit.rattle;
    const lines = ['"Breathe. You\'ve done this a hundred times."', '"Forget the last guy. Make your pitch."', '"Trust your stuff. Attack him."', '"Slow it down. One pitch at a time."', '"Nobody in this park wants the ball more than you."'];
    const r = game.signRng || game.rng;
    return { line: lines[Math.floor(r() * lines.length)], tip: visitTip(game, r) };
  };
  // the manager's tip: one real thing about this hitter you haven't found yet (saved like any reveal)
  function visitTip(game, r) {
    const b = C.currentBatter(game);
    const tr = b && b.traits;
    if (!tr || !game.scout || !b.id) return null;
    const seen = game.scout[b.id] || [];
    const last = b.name.split(' ').slice(-1)[0];
    const side = C.batterSide(b, game.pitcher);
    const opts = [];
    if (tr.weak && !seen.includes('weak')) opts.push(['weak', `${last}: ${C.PITCH_GROUPS[tr.weak].weak.toLowerCase()}`, 3]);
    tr.zones.forEach((v, i) => { if (v && !seen.includes('z' + i)) opts.push(['z' + i, `${last} is ${v > 0 ? 'hot' : 'cold'} ${C.cellName(i, side)}`, v < 0 ? 2.5 : 2]); });
    if (tr.app && !seen.includes('app')) opts.push(['app', `${last}: ${C.APPROACHES[tr.app].label.toLowerCase()}`, 2]);
    if (tr.strong && !seen.includes('str')) opts.push(['str', `${last}: ${C.PITCH_GROUPS[tr.strong].strong.toLowerCase()}`, 2]);
    if (!opts.length) return null;
    const [key, text] = weighted(r, opts.map((o) => [o, o[2]]));
    const before = game.reveals.length;
    reveal(game, b, key, text);
    const rep = C.scoutReport(b, game.scout);
    if (!rep.attrKnown && rep.hidden === 1) reveal(game, b, 'attr', `${last} is fully scouted. His ratings are on the card now.`);
    game.visitReveals = game.reveals.slice(before);
    return text;
  }
  C.canRosin = (game) => !game.over && !(game.rosin > 0) && game.rosinBf !== game.line.bf;
  C.useRosin = (game) => {
    if (!C.canRosin(game)) return false;
    game.rosin = T().rosin.pitches;
    game.rosinBf = game.line.bf;
    return true;
  };
  C.canPickoff = (game) => !game.over && (game.pickoffs || 0) < T().pickoffMax && (game.bases[0] || (game.bases[1] && !game.bases[2]));

  function finishPitchInner(game, pitch, batter, play) {
    const line = game.line;
    const notBall = pitch.call !== 'ball' && pitch.call !== 'hbp';
    if (notBall) line.strikes++;

    let paEnd = null;
    if (pitch.call === 'ball') {
      game.balls++;
      if (game.balls === 4) paEnd = { kind: 'walk' };
    } else if (pitch.call === 'called_strike' || pitch.call === 'swinging_strike') {
      game.strikes++;
      if (game.strikes === 3) paEnd = { kind: pitch.call === 'called_strike' ? 'strikeout_looking' : 'strikeout' };
    } else if (pitch.call === 'foul') {
      if (game.strikes < 2) game.strikes++;
    } else if (pitch.call === 'hbp') {
      paEnd = { kind: 'hbp' };
    } else if (pitch.call === 'in_play') {
      paEnd = play;
    }

    pitch.countAfter = { balls: game.balls, strikes: game.strikes };
    sigFill(game, pitch, paEnd);
    scoutPitch(game, pitch, batter, paEnd);
    readHint(game, pitch, batter);
    pitch.text = pitchText(pitch);
    game.abPitches.push(pitch);

    if (paEnd) {
      const outcome = resolvePlay(game, batter, paEnd);
      pitch.outcome = outcome;
      game.log.push({ batter: batter.name, text: outcome.text, runs: outcome.runs, outs: game.outs, kind: paEnd.kind, pitches: game.abPitches.length,
        two: game.strikes >= 2, same: C.batterSide(batter, game.pitcher) === game.pitcher.throws, bb: paEnd.bb || null });
      game.batterLog[game.batterIdx].push(paEnd.kind);
      game.paLog.push({ id: batter.id, name: batter.name, kind: paEnd.kind, types: game.abPitches.map((p) => p.type) });
      line.bf++;
      // rough outings snowball: every baserunner rattles you a little more, outs settle you down
      {
        const R = T().rattle;
        const hit = R.on[paEnd.kind] || 0;
        const shaky = Math.pow(1.15 - game.pitcher.attributes.composure / 100, 2) * (1 + (game.overmatch || 0) * R.overmatchW);
        const nerve = pk(game, 'memory', 0.5, 1.6, 1) * pk(game, 'clutch', 0.75, 1.25, 1);
        game.rattle = clamp((game.rattle || 0) + (hit ? (hit + outcome.runs * R.perRun) * shaky * nerve : -R.settle), 0, 1);
      }
      game.batterIdx = (game.batterIdx + 1) % 9;
      game.balls = 0;
      game.strikes = 0;
      game.abPitches = [];
      game.abHint = false;
      game.pickoffs = 0;
      game.bases.forEach((r) => { if (r) r.held = false; });
      if (game.outs >= 3) halfOver(game);
      // the manager comes to get you only once the save is blown and you're losing
      else if (game.start) startHook(game);
      else if (T().pullBehind && C.lead(game) < 0 && game.startLead >= 0) { game.pulled = 'behind'; endGame(game); }
    }
    pitch.paEnded = !!paEnd;
    if (!game.over) C.catcherCall(game);
    return pitch;
  }

  // What this pitch taught you about the hitter. Only real tendencies get revealed.
  function scoutPitch(game, pitch, batter, paEnd) {
    const tr = batter.traits;
    if (!tr || !game.scout) return;
    const before = game.reveals.length;
    const last = batter.name.split(' ').slice(-1)[0];
    const swung = pitch.swing && pitch.call !== 'hbp';
    if (swung && pitch.cell >= 0) {
      const v = tr.zones[pitch.cell];
      const where = C.cellName(pitch.cell, C.batterSide(batter, game.pitcher));
      reveal(game, batter, 'z' + pitch.cell, v > 0 ? `${last} is hot ${where}` : v < 0 ? `${last} is cold ${where}` : null);
    }
    const grp = C.groupOf(pitch.type);
    const hit = paEnd && /single|double|triple|homer/.test(paEnd.kind);
    if (tr.strong === grp && hit) reveal(game, batter, 'str', `${last}: ${C.PITCH_GROUPS[grp].strong.toLowerCase()}`);
    if (tr.weak === grp && paEnd && /strikeout/.test(paEnd.kind)) reveal(game, batter, 'weak', `${last}: ${C.PITCH_GROUPS[grp].weak.toLowerCase()}`);
    const app = tr.app;
    const c0 = pitch.countBefore;
    const found =
      (app === 'first' && swung && c0.balls === 0 && c0.strikes === 0) ||
      (app === 'chase' && swung && !pitch.inZone && pitch.outDist > 0.08) ||
      (app === 'patient' && paEnd && paEnd.kind === 'walk') ||
      (app === 'battler' && pitch.call === 'foul' && c0.strikes === 2);
    if (found) reveal(game, batter, 'app', `${last}: ${C.APPROACHES[app].label.toLowerCase()}`);
    // everything else is known: his ratings come into focus
    const rep = C.scoutReport(batter, game.scout);
    if (!rep.attrKnown && rep.hidden === 1) reveal(game, batter, 'attr', `${last} is fully scouted. His ratings are on the card now.`);
    pitch.reveals = game.reveals.slice(before);
  }

  // "up and in", "low and away", "middle" ... for a zone cell, from the hitter's point of view
  C.cellName = function (cell, side) {
    const row = Math.floor(cell / 3), col = cell % 3;
    const inside = side === 'L' ? 2 : 0;
    const h = col === 1 ? 'middle' : col === inside ? 'in' : 'away';
    const v = row === 0 ? 'up' : row === 2 ? 'down' : '';
    if (!v) return h === 'middle' ? 'middle-middle' : h === 'in' ? 'middle-in' : 'middle-away';
    return h === 'middle' ? v + ' in the zone' : v + ' and ' + h;
  };

  function pitchText(p) {
    const mph = p.speed + ' mph ' + p.short.toLowerCase();
    switch (p.call) {
      case 'ball': return 'Ball. ' + mph;
      case 'called_strike': return 'Called strike! ' + mph;
      case 'swinging_strike': return 'Swing and a miss! ' + mph;
      case 'foul': return 'Fouled off. ' + mph;
      case 'hbp': return 'Hit by pitch. ' + mph;
      default: return 'In play. ' + mph;
    }
  }

  function resolvePlay(game, batter, play) {
    const rng = game.rng;
    const line = game.line;
    const b = game.bases;
    const last = batter.name.split(' ').slice(-1)[0];
    let runs = 0;
    let text = '';
    let inheritedIn = 0;
    const score = (runner) => { if (runner) { runs++; if (runner.inherited) inheritedIn++; } };
    const fielder = (list) => weighted(rng, list);
    // a ball in the air with a spray angle names the outfield it went to
    const of = (list) => (play.dir == null || play.bb === 'ground' ? fielder(list) : play.dir < -14 ? 'left' : play.dir > 14 ? 'right' : 'center');
    const gapName = play.dir == null ? 'the gap' : play.dir < -30 ? 'the left field corner' : play.dir > 30 ? 'the right field corner' : play.dir < -8 ? 'the left-center gap' : play.dir > 8 ? 'the right-center gap' : 'deep center';
    const outsBefore = game.outs;

    switch (play.kind) {
      case 'strikeout':
      case 'strikeout_looking':
        game.outs++;
        line.k++;
        text = play.kind === 'strikeout' ? `${last} strikes out swinging.` : `${last} is caught looking. Strike three!`;
        break;

      case 'walk':
      case 'hbp': {
        if (play.kind === 'walk') line.bb++; else line.hbp++;
        if (b[0]) {
          if (b[1]) { if (b[2]) score(b[2]); b[2] = b[1]; }
          b[1] = b[0];
        }
        b[0] = batter;
        text = play.kind === 'walk' ? `${last} draws a walk.` : `${last} is hit by the pitch and takes first.`;
        if (runs) text += ' A run is forced in.';
        break;
      }

      case 'single': {
        line.h++;
        score(b[2]);
        let third = null;
        if (b[1]) {
          if (rng() < 0.55 + (b[1].speed - 50) * 0.006 || game.outs === 2) score(b[1]); else third = b[1];
        }
        let second = null;
        if (b[0]) {
          if (!third && rng() < 0.28 + (b[0].speed - 50) * 0.005) third = b[0]; else second = b[0];
        }
        game.bases = [batter, second, third];
        text = play.wall ? `${last} plays it off the wall in ${of(FIELD.hit)} for a single.` : `${last} singles to ${of(FIELD.hit)}.`;
        break;
      }

      case 'double': {
        line.h++;
        score(b[2]);
        score(b[1]);
        let third = null;
        if (b[0]) {
          if (rng() < 0.4 + (b[0].speed - 50) * 0.008 || game.outs === 2) score(b[0]); else third = b[0];
        }
        game.bases = [null, batter, third];
        text = play.wall ? `${last} doubles off the wall in ${of(FIELD.hit)}!` : `${last} doubles to ${of(FIELD.hit)}${play.bb === 'ground' ? ' down the line' : ''}!`;
        break;
      }

      case 'triple':
        line.h++;
        b.forEach(score);
        game.bases = [null, null, batter];
        text = `${last} triples into ${gapName}!`;
        break;

      case 'homer': {
        line.h++;
        line.hr++;
        b.forEach(score);
        score(batter);
        game.bases = [null, null, null];
        const kinds = ['', 'Solo shot', 'Two-run homer', 'Three-run homer', 'Grand slam'];
        text = `${kinds[runs]}! ${last} goes deep to ${of(FIELD.hit)}.`;
        break;
      }

      case 'groundout': {
        const pos = fielder(FIELD.ground);
        if (b[0] && game.outs < 2 && rng() < 0.5 - (batter.speed - 50) * 0.006) {
          game.outs += 2;
          if (game.outs < 3) {
            score(b[2]);
            game.bases = [null, null, b[1]];
          }
          text = `${last} grounds into a double play, ${pos} to second to first.`;
        } else {
          game.outs++;
          if (game.outs < 3) {
            // forced runners move up, others sometimes advance
            const [r1, r2, r3] = b;
            const nb = [null, null, null];
            if (r3) {
              if ((r1 && r2) || rng() < 0.45) score(r3);
              else nb[2] = r3;
            }
            if (r2) {
              if (r1 || (!nb[2] && rng() < 0.5)) nb[2] = r2;
              else nb[1] = r2;
            }
            if (r1) nb[1] = r1;
            game.bases = nb;
          }
          text = `${last} grounds out to ${pos}.`;
        }
        break;
      }

      case 'flyout': {
        const pos = of(FIELD.fly);
        game.outs++;
        text = play.track ? `${last} drives one to the track in ${pos}... caught!` : `${last} flies out to ${pos}.`;
        if (game.outs < 3) {
          if (b[2] && rng() < 0.55) {
            score(b[2]);
            b[2] = null;
            text = `${last} hits a sacrifice fly to ${pos}. The runner tags and scores.`;
          }
          if (b[1] && !b[2] && rng() < 0.3) { b[2] = b[1]; b[1] = null; }
        }
        break;
      }

      case 'lineout':
        game.outs++;
        text = `${last} lines out to ${fielder(FIELD.line)}.`;
        break;

      case 'popout':
        game.outs++;
        text = `${last} pops out to ${fielder(FIELD.pop)}.`;
        break;
    }

    line.outs += game.outs - outsBefore;
    line.r += runs - inheritedIn; // inherited runners who score are charged to the pitcher before you
    line.ir += inheritedIn;
    game.them.runs += runs;
    game.lineScore.them9 = (game.lineScore.them9 || 0) + runs;

    const lead = C.lead(game);
    if (runs > 0) {
      if (lead === 0) text += ' The game is tied.';
      else if (lead < 0 && lead + runs > 0) text += ` ${game.them.name} take the lead!`;
    }
    return { kind: play.kind, bb: play.bb || null, dir: play.dir != null ? play.dir : null, wall: !!play.wall, text, runs, outs: game.outs };
  }

  /* ---------- starting: inning by inning ---------- */

  const poisson = (rng, mean) => { let k = 0, p = Math.exp(-mean), s = p; const u = rng(); while (u > s && k < 20) { k++; p *= mean / k; s += p; } return k; };

  // three outs: the top of the inning is over
  function halfOver(game) {
    if (!game.start && game.multi && game.innings < game.gameLen) return multiTurn(game);
    if (game.twoInn && !game.secondInn) { game.secondInn = true; game.firstInn = game.innings; return multiTurn(game); }
    if (!game.start) return endGame(game);
    const S = C.START, rng = game.rng;
    const inn = game.innings, last = inn >= game.gameLen;
    const them = game.lineScore.them9 || 0;
    const lead = C.lead(game);
    if (last && lead > 0) return finishStart(game, null, 'X'); // no need for the bottom of the last
    let ours = poisson(rng, S.offense);
    if (last && lead + ours > 0) ours = -lead + 1; // walk-off: stop at the winning run
    game.us.runs += ours;
    game.start.innings.push({ inning: inn, them, us: ours });
    if (last && C.lead(game) !== 0) return finishStart(game, null, ours);
    if (inn >= game.gameLen + S.maxExtras) return finishStart(game, null, ours, true);
    // on to the next inning, you still have the ball
    game.lineScore.them.push(them);
    game.lineScore.us.push(ours);
    game.lineScore.them9 = 0;
    game.innings++;
    game.outs = 0;
    game.bases = [null, null, null];
    game.visits = 0;
    game.visitBf = null;
    game.halfNews = { inning: inn, us: ours, lead: C.lead(game) };
    game.rattle = (game.rattle || 0) * S.dugoutCalm; // a few minutes in the dugout settle you down
  }

  // a two-inning save: your hitters bat in the bottom half, then you go back out for the last inning
  function multiTurn(game) {
    const inn = game.innings;
    const them = game.lineScore.them9 || 0;
    if (C.lead(game) <= 0) game.blewIt = true; // the lead is gone, even if your hitters get it back
    const ours = poisson(game.rng, C.TUNING.multiOffense || 0.5);
    const was = C.lead(game);
    game.us.runs += ours;
    if (was <= 0 && C.lead(game) > 0) game.wentAhead = true;
    game.lineScore.them.push(them);
    game.lineScore.us.push(ours);
    game.lineScore.them9 = 0;
    game.innings++;
    game.outs = 0;
    game.bases = [null, null, null];
    game.visits = 0;
    game.visitBf = null;
    game.halfNews = { inning: inn, us: ours, lead: C.lead(game) };
    game.rattle = (game.rattle || 0) * C.START.dugoutCalm;
  }

  // the manager's hook: a bad outing, or you're running on fumes
  function startHook(game) {
    const S = C.START;
    const inningRuns = game.lineScore.them9 || 0;
    if (game.line.r >= S.hookRuns || inningRuns >= S.hookInning) return finishStart(game, 'hook');
    if (C.fatigue(game) >= S.forcedFatigue) return finishStart(game, 'gassed');
  }
  // the pitching coach comes out when you're getting tired: stay in or come out?
  // (a reliever on a two-inning job gets the same question, earlier: his tank is smaller)
  const coachOf = (game) => game.start || game.relief;
  const S_ASK = (game) => (game.start ? C.START.askAt : C.TUNING.reliefAskAt);
  C.coachDue = (game) => { const k = coachOf(game); return !!(k && !game.over && game.abPitches.length === 0 && k.tiredAsk < S_ASK(game).length && C.fatigue(game) >= S_ASK(game)[k.tiredAsk]); };
  C.coachAnswer = (game, stay) => {
    const k = coachOf(game);
    if (!k || game.over) return;
    k.tiredAsk++;
    if (stay) { k.stayed++; return; }
    if (game.start) return finishStart(game, 'tired');
    game.pulled = 'tired';
    endGame(game);
  };
  // the dangerous pitches: tired arms are where injuries come from
  C.startStrain = (game) => { if (game.start) { const f = C.fatigue(game); if (f > C.START.strainFrom) game.start.strain += f - C.START.strainFrom; } };

  // you're done (pulled, or the game is): the bullpen and the offense play out the rest
  function finishStart(game, why, bottom, tieAtEnd) {
    const S = C.START, rng = game.rng;
    const left = { inning: game.innings, outs: game.outs, lead: C.lead(game), why };
    game.pulled = why || null;
    if (why) {
      // the reliever finishes this inning: inherited runners may score (they're on you)
      const onBase = game.bases.filter(Boolean).length;
      let inh = 0;
      for (let i = 0; i < onBase; i++) if (rng() < S.inheritedScore) inh++;
      const more = poisson(rng, S.bullpen * (3 - game.outs) / 3);
      game.line.r += inh;
      game.them.runs += inh + more;
      game.lineScore.them9 = (game.lineScore.them9 || 0) + inh + more;
      left.inh = inh;
      // then the rest of the game, inning by inning
      let inn = game.innings, them = game.lineScore.them9, minLeadAfter = 99, maxLeadAfter = -99, done = false;
      while (!done) {
        const last = inn >= game.gameLen;
        const lead = C.lead(game);
        if (last && lead > 0) { game.start.innings.push({ inning: inn, them, us: 'X' }); done = true; break; }
        let ours = poisson(rng, S.offense);
        if (last && lead + ours > 0) ours = -lead + 1;
        game.us.runs += ours;
        game.start.innings.push({ inning: inn, them, us: ours });
        const l2 = C.lead(game);
        minLeadAfter = Math.min(minLeadAfter, l2); maxLeadAfter = Math.max(maxLeadAfter, l2);
        if (last && l2 !== 0) { done = true; break; }
        if (inn >= game.gameLen + S.maxExtras) { if (l2 === 0) { game.us.runs++; game.start.innings[game.start.innings.length - 1].us++; } done = true; break; }
        inn++;
        them = poisson(rng, S.bullpen);
        game.them.runs += them;
        const l3 = C.lead(game);
        minLeadAfter = Math.min(minLeadAfter, l3); maxLeadAfter = Math.max(maxLeadAfter, l3);
      }
      left.minAfter = minLeadAfter; left.maxAfter = maxLeadAfter;
    } else {
      if (bottom === 'X') game.start.innings.push({ inning: game.innings, them: game.lineScore.them9 || 0, us: 'X' });
      if (tieAtEnd && C.lead(game) === 0) { game.us.runs++; game.start.innings[game.start.innings.length - 1].us++; }
    }
    // the scoreboard: every inning played
    const ins = game.start.innings;
    game.innings = ins.length;
    game.lineScore = { them: ins.slice(0, -1).map((x) => x.them), us: ins.slice(0, -1).map((x) => x.us), them9: ins[ins.length - 1].them, us9: ins[ins.length - 1].us };
    game.over = true;
    const won = C.lead(game) > 0;
    const cg = !why;
    const ip = C.inningsPitched(game.line.outs);
    let decision;
    if (cg) decision = won ? 'W' : 'L';
    else if (won && left.lead + (left.inh ? -left.inh : 0) > 0 && game.line.outs >= S.winOuts && left.minAfter > 0) decision = 'W';
    else if (!won && left.lead - (left.inh || 0) < 0 && left.maxAfter < 0) decision = 'L';
    else decision = 'ND';
    const sho = cg && won && game.line.r === 0;
    const title = game.start.title || 'the game';
    const final = `Final: ${game.us.name} ${game.us.runs}, ${game.them.name} ${game.them.runs}.`;
    let headline, detail;
    if (cg) {
      headline = won ? (sho ? 'Complete-game shutout!' : 'Complete game, and the win!') : 'Complete game, but a tough loss';
      detail = `You went the distance in ${title.toLowerCase()}. ${final}`;
    } else {
      const how = why === 'hook' ? `The manager has seen enough and takes the ball after ${ip} innings.`
        : why === 'gassed' ? `You're out of gas, and the manager takes the ball after ${ip} innings.`
        : `You tell the coach you're done after ${ip} innings.`;
      headline = (won ? `${game.us.name} win it` : `${game.us.name} fall short`) + (decision === 'W' ? ', and the win is yours' : decision === 'L' ? ', and the loss is yours' : '');
      detail = `${how} ${left.inh ? `${left.inh} inherited runner${left.inh === 1 ? '' : 's'} scored. ` : ''}${final}`;
    }
    game.result = { decision, kind: decision, headline, detail, teamWon: won, start: { cg, sho, ip, why, stayed: game.start.stayed, strain: game.start.strain } };
  }

  function endGame(game) {
    const t = T();
    const rng = game.rng;
    const lead = C.lead(game);
    game.over = true;
    game.lineScore.them9 = game.lineScore.them9 || 0;
    if (game.sim) {
      // the career's game sim plays out the rest and fills in the result (C.Career.resolveGame)
      game.result = { pending: true, decision: '', headline: '', detail: '', teamWon: null };
      return;
    }
    let decision, headline, detail, bottom9 = null;
    const inn = C.ordinal(game.innings);
    if (lead > 0 && game.blewIt) {
      decision = 'BS, W';
      headline = 'Blown save, but you get the win';
      detail = `You gave the lead back in the ${C.ordinal(game.innings - 1)}, your hitters took it back, and you closed it out. ${game.us.name} win ${game.us.runs}-${game.them.runs}.`;
    } else if (lead > 0) {
      decision = 'SV';
      headline = 'SAVE!';
      detail = `You slam the door. ${game.us.name} win ${game.us.runs}-${game.them.runs}.`;
    } else if (lead === 0) {
      if (rng() < t.walkOffWhenTied) {
        decision = 'BS, W';
        headline = 'Blown save, but you get the win';
        detail = `${game.us.name} walk it off in the bottom of the ${inn}, ${game.us.runs + 1}-${game.them.runs}.`;
        game.us.runs++;
        bottom9 = 1;
      } else if (rng() < t.winInExtras) {
        decision = 'BS';
        headline = 'Blown save';
        detail = `You let the lead slip. ${game.us.name} win it later in extra innings.`;
        bottom9 = 0;
      } else {
        decision = 'BS';
        headline = 'Blown save';
        detail = `You let the lead slip, and ${game.us.name} lose in extra innings.`;
        bottom9 = 0;
      }
    } else {
      const deficit = -lead;
      if (rng() < t.comebackPerRun / deficit) {
        decision = 'BS, W';
        headline = 'Blown save, bailed out by the offense';
        detail = `${game.us.name} rally for ${deficit + 1} in the bottom of the ${inn} and win ${game.them.runs + 1}-${game.them.runs}.`;
        game.us.runs = game.them.runs + 1;
        bottom9 = deficit + 1;
      } else {
        decision = 'BS, L';
        headline = 'Blown save, and the loss';
        detail = `${game.us.name} can't come back. Final: ${game.them.name} ${game.them.runs}, ${game.us.name} ${game.us.runs}.`;
        bottom9 = 0;
      }
    }
    if (game.pulled) {
      headline = 'Pulled. ' + headline;
      detail = (game.pulled === 'behind' ? `${game.them.name} take the lead, and the manager comes out to get the ball.` : `${game.them.runs - game.themStart} runs in, and the manager comes out to get the ball.`) + ' A reliever finishes the inning. ' + detail;
    }
    game.lineScore.us9 = bottom9 == null ? 'X' : bottom9;
    game.result = { decision, headline, detail, teamWon: lead > 0 || /W/.test(decision) || /win it later/.test(detail) };
  }

  C.ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

  // A save situation: lead of 3 or less, or the tying run on base, at bat or on deck
  C.isSaveSituation = (lead, runnersOn) => lead > 0 && (lead <= 3 || lead <= runnersOn + 2);

  C.inningsPitched = function (outs) {
    return Math.floor(outs / 3) + '.' + (outs % 3);
  };
})(window.CLOSER);
