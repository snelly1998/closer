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

  // adj shifts every rating (negative = weaker league); the card stats are relative to the league
  function makeBatter(rng, slot, usedNames, adj) {
    adj = adj || 0;
    const prof = C.LINEUP_PROFILES[slot];
    const r = (m) => Math.round(clamp(m + adj + gauss(rng) * 9, 5, 99));
    let name;
    do name = pick(rng, C.NAMES.first) + ' ' + pick(rng, C.NAMES.last);
    while (usedNames.has(name));
    usedNames.add(name);
    const b = {
      name,
      slot: slot + 1,
      bats: weighted(rng, [['R', 0.58], ['L', 0.33], ['S', 0.09]]),
      contact: r(prof.contact),
      power: r(prof.power),
      eye: r(prof.eye),
      speed: r(prof.speed),
    };
    // flavour stats for the batter card
    b.adj = adj; // the card shows ratings relative to this level
    const rel = { contact: b.contact - adj, power: b.power - adj, eye: b.eye - adj };
    b.avg = clamp(0.195 + (rel.contact - 50) * 0.0017 + gauss(rng) * 0.012, 0.17, 0.34);
    b.hr = Math.round(clamp((rel.power - 28) * 0.62 + gauss(rng) * 3, 0, 48) * (adj < -15 ? 0.3 : adj < -8 ? 0.55 : 1));
    b.ops = clamp(0.55 + (b.avg - 0.2) * 1.6 + (rel.power - 50) * 0.0045 + (rel.eye - 50) * 0.002, 0.5, 1.05);
    return b;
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
   */
  C.newGame = function (pitcher, opts) {
    opts = opts || {};
    const rng = C.makeRng(opts.seed);
    const used = new Set();
    const lineup = C.LINEUP_PROFILES.map((_, i) => makeBatter(rng, i, used, opts.hitterAdj));
    const lead = opts.lead || weighted(rng, [[1, 0.42], [2, 0.33], [3, 0.25]]);
    const theirRuns = opts.theirRuns != null ? opts.theirRuns : weighted(rng, [[0, 0.12], [1, 0.2], [2, 0.24], [3, 0.2], [4, 0.14], [5, 0.1]]);
    const batterIdx = Math.floor(rng() * 9);
    // inherited runners are the hitters just ahead in the order
    const bases = [null, null, null];
    (opts.bases || []).forEach((on, i) => {
      if (on) bases[i] = Object.assign({}, lineup[(batterIdx + 8 - i) % 9], { inherited: true });
    });
    const game = {
      rng,
      pitcher: JSON.parse(JSON.stringify(pitcher)),
      us: Object.assign({}, opts.us || C.PLAYER_TEAM, { runs: theirRuns + lead }),
      them: Object.assign({}, opts.them || pick(rng, C.OPPONENTS), { runs: theirRuns }),
      startLead: lead,
      innings: opts.innings || 9,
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
      abPitches: [],
      log: [],
      over: false,
      result: null,
    };
    game.lineScore = makeLineScore(rng, game);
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
  C.lead = (game) => game.us.runs - game.them.runs;

  C.fatigue = function (game) {
    const t = T();
    const budget = t.staminaBase + game.pitcher.attributes.stamina * t.staminaPerPoint;
    return clamp((game.pitchCount - budget) / t.fatigueRamp, 0, 1);
  };

  C.energy = function (game) {
    // 1 = fresh, 0 = gassed (for the UI bar)
    const t = T();
    const budget = t.staminaBase + game.pitcher.attributes.stamina * t.staminaPerPoint;
    return clamp(1 - game.pitchCount / (budget + t.fatigueRamp), 0, 1);
  };

  C.pressure = function (game) {
    const lead = C.lead(game);
    const onBase = game.bases.filter(Boolean).length;
    let p = 0;
    if (game.bases[1] || game.bases[2]) p += 0.35;
    if (onBase + 1 >= lead) p += 0.35; // tying run on base or at the plate
    if (lead <= 0) p += 0.2;
    if (game.outs === 2 && onBase > 0) p += 0.1;
    return clamp(p, 0, 1);
  };

  /* ---------- a single pitch ---------- */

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

    // velocity
    let speed = a.velocity * pt.speedPct - fat * t.fatigueVeloLoss + gauss(rng) * 0.6 + (meter > 0.92 ? 0.5 : 0);
    speed = Math.round(speed);

    // command: where the ball actually ends up
    const sigma =
      t.commandBase *
      (1.25 - (a.control / 100) * 0.85) *
      (t.meterFloor + (1 - meter) * t.meterWeight) *
      (1 + fat * t.fatigueCommand) *
      (1 + (1 - a.composure / 100) * press * t.pressureCommand) *
      pt.command;
    const aim = { x: input.aimX, y: input.aimY };
    const loc = { x: aim.x + gauss(rng) * sigma, y: aim.y + gauss(rng) * sigma };

    // visual break (the ball starts here and bends to loc)
    const moveScale = 0.6 + (a.movement / 100) * 0.8;
    const brk = { x: pt.breakX * hand * moveScale, y: pt.breakY * moveScale };

    // stuff: how nasty the pitch is
    const veloScore = clamp((speed - 84) / 16, 0, 1.1);
    let stuff =
      (rep.rating / 100) * t.stuffRatingW +
      (a.movement / 100) * pt.moveW * t.stuffMoveW +
      veloScore * pt.veloW * t.stuffVeloW;
    stuff += (side === pitcher.throws ? pt.platoon : -pt.platoon) * t.platoonW;
    if (last) {
      stuff += (Math.min(Math.abs(speed - last.speed), 12) / 12) * t.speedChangeW;
      let repeats = 0;
      for (let i = game.abPitches.length - 1; i >= 0 && game.abPitches[i].type === input.type; i--) repeats++;
      stuff -= repeats * t.repeatPenalty;
    }
    stuff += (meter - 0.7) * t.meterStuffW;
    stuff -= fat * t.fatigueStuff;
    stuff = clamp(stuff, 0, 1.2);

    // zone geometry
    const R = t.ballRadius;
    const inZone = Math.abs(loc.x) <= 1 + R && Math.abs(loc.y) <= 1 + R;
    const outDist = Math.max(0, Math.abs(loc.x) - 1 - R, Math.abs(loc.y) - 1 - R);
    const heart = clamp(1 - Math.max(Math.abs(loc.x), Math.abs(loc.y)), 0, 1);
    const insideX = side === 'R' ? -loc.x : loc.x; // how far toward the batter

    const pitch = {
      n: game.pitchCount + 1,
      type: input.type,
      name: pt.name,
      short: pt.short,
      speed,
      aim,
      loc,
      brk,
      inZone,
      stuff,
      batterName: batter.name,
      countBefore: { balls: game.balls, strikes: game.strikes },
    };

    game.pitchCount++;
    game.line.pitches++;

    // hit by pitch
    if (insideX > t.hbpInside && rng() < clamp((insideX - t.hbpInside) * 1.6, 0, 0.9)) {
      pitch.call = 'hbp';
      return finishPitch(game, pitch, batter, 'hbp');
    }

    // swing decision
    const eye = (batter.eye - 50) / 50;
    const con = (batter.contact - 50) / 50;
    let pSwing = inZone
      ? t.zoneSwing + heart * 0.12 + eye * 0.03
      : (t.chaseSwing - eye * 0.1 + stuff * 0.12) * Math.exp(-outDist * t.chaseDecay);
    if (game.strikes === 2) pSwing += inZone ? 0.2 : 0.12;
    if (game.balls === 3 && game.strikes === 0) pSwing *= 0.3;
    else if (game.balls >= 2 && game.strikes === 0) pSwing *= 0.85;
    if (game.balls === 0 && game.strikes === 0) pSwing *= 0.85;
    pSwing = clamp(pSwing, 0, 0.97);
    pitch.swing = rng() < pSwing;

    if (!pitch.swing) {
      // umpires miss a few on the edges
      const edge = Math.max(Math.abs(loc.x), Math.abs(loc.y)) - (1 + R);
      let called = inZone;
      if (Math.abs(edge) < 0.12 && rng() < 0.18) called = !called;
      pitch.call = called ? 'called_strike' : 'ball';
      return finishPitch(game, pitch, batter);
    }

    let pContact = inZone
      ? t.zoneContact + con * 0.08 + heart * 0.05 - stuff * t.stuffWhiff
      : t.chaseContact + con * 0.08 - stuff * t.stuffWhiff - outDist * 0.35;
    if (game.strikes === 2) pContact += 0.03;
    pContact = clamp(pContact, 0.05, 0.97);
    if (rng() >= pContact) {
      pitch.call = 'swinging_strike';
      return finishPitch(game, pitch, batter);
    }

    const pFoul = (inZone ? t.zoneFoul : t.chaseFoul) + (game.strikes === 2 ? 0.05 : 0);
    if (rng() < pFoul) {
      pitch.call = 'foul';
      return finishPitch(game, pitch, batter);
    }

    pitch.call = 'in_play';
    const play = ballInPlay(game, batter, pt, loc, stuff, heart, outDist);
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

  function ballInPlay(game, batter, pt, loc, stuff, heart, outDist) {
    const t = T();
    const rng = game.rng;
    const con = (batter.contact - 50) / 50;
    const pow = (batter.power - 50) / 50;
    const q = clamp(
      t.bipBase + con * 0.06 + heart * 0.18 - stuff * t.stuffContactQ - outDist * 0.25 + gauss(rng) * t.bipNoise,
      0,
      1.1
    );
    const gbProb = clamp(0.43 + pt.gb + -loc.y * 0.12 - pow * 0.06, 0.15, 0.8);

    if (rng() < gbProb) {
      const pHit = clamp(0.16 + q * 0.22 + (batter.speed - 50) * 0.0015, 0.05, 0.4);
      if (rng() < pHit) return { kind: rng() < 0.08 + q * 0.06 ? 'double' : 'single', bb: 'ground', q };
      return { kind: 'groundout', bb: 'ground', q };
    }
    // in the air
    if (q < 0.3 && rng() < 0.45) return { kind: 'popout', bb: 'pop', q };
    if (rng() < clamp(0.08 + q * 0.3, 0.05, 0.4)) {
      // line drive
      if (rng() < 0.66) return { kind: rng() < 0.25 + q * 0.1 ? 'double' : 'single', bb: 'line', q };
      return { kind: 'lineout', bb: 'line', q };
    }
    // fly ball
    const pHR = clamp((q - 0.4) * 0.55 * (1 + pow * 1.0), 0, 0.55);
    if (rng() < pHR) return { kind: 'homer', bb: 'fly', q };
    const pFlyHit = clamp(0.08 + q * 0.16, 0.03, 0.25);
    if (rng() < pFlyHit) {
      const r = rng();
      return { kind: r < 0.08 + (batter.speed - 50) * 0.002 ? 'triple' : r < 0.6 ? 'double' : 'single', bb: 'fly', q };
    }
    return { kind: 'flyout', bb: 'fly', q };
  }

  /* ---------- bookkeeping ---------- */

  function finishPitch(game, pitch, batter, play) {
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
    pitch.text = pitchText(pitch);
    game.abPitches.push(pitch);

    if (paEnd) {
      const outcome = resolvePlay(game, batter, paEnd);
      pitch.outcome = outcome;
      game.log.push({ batter: batter.name, text: outcome.text, runs: outcome.runs, outs: game.outs, kind: paEnd.kind, pitches: game.abPitches.length });
      game.batterLog[game.batterIdx].push(paEnd.kind);
      line.bf++;
      game.batterIdx = (game.batterIdx + 1) % 9;
      game.balls = 0;
      game.strikes = 0;
      game.abPitches = [];
      if (game.outs >= 3) endGame(game);
    }
    pitch.paEnded = !!paEnd;
    return pitch;
  }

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
        text = `${last} singles to ${fielder(FIELD.hit)}.`;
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
        text = `${last} doubles to ${fielder(FIELD.hit)}${play.bb === 'ground' ? ' down the line' : ''}!`;
        break;
      }

      case 'triple':
        line.h++;
        b.forEach(score);
        game.bases = [null, null, batter];
        text = `${last} triples into the gap!`;
        break;

      case 'homer': {
        line.h++;
        line.hr++;
        b.forEach(score);
        score(batter);
        game.bases = [null, null, null];
        const kinds = ['', 'Solo shot', 'Two-run homer', 'Three-run homer', 'Grand slam'];
        text = `${kinds[runs]}! ${last} goes deep to ${fielder(FIELD.hit)}.`;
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
        const pos = fielder(FIELD.fly);
        game.outs++;
        text = `${last} flies out to ${pos}.`;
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
    return { kind: play.kind, bb: play.bb || null, text, runs, outs: game.outs };
  }

  function endGame(game) {
    const t = T();
    const rng = game.rng;
    const lead = C.lead(game);
    game.over = true;
    game.lineScore.them9 = game.lineScore.them9 || 0;
    let decision, headline, detail, bottom9 = null;
    const inn = C.ordinal(game.innings);
    if (lead > 0) {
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
