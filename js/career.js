/*
 * CLOSER — career mode logic (no DOM, so it can run in node for testing).
 *
 * High school game -> college game -> the draft -> Single-A -> High-A ->
 * Double-A -> Triple-A -> the majors. Every game is a save situation.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
  const LEVELS = () => C.CAREER_LEVELS;
  const levelIdx = (id) => LEVELS().findIndex((l) => l.id === id);

  function emptyStats() {
    return { g: 0, sv: 0, bs: 0, w: 0, l: 0, outs: 0, h: 0, r: 0, bb: 0, k: 0, hr: 0, pitches: 0 };
  }

  function abbrFor(name) {
    const words = name.replace(/^University of /, '').split(/\s+/);
    if (words.length >= 3) return (words[0][0] + words[1][0] + words[2][0]).toUpperCase();
    if (words.length === 2) return (words[0].slice(0, 2) + words[1][0]).toUpperCase();
    return words[0].slice(0, 3).toUpperCase();
  }

  // A team name for a level. kind: 'hs' | 'col' | 'minor'
  function makeTeam(rng, kind, avoid) {
    const W = C.TEAM_WORDS;
    let name, town;
    do {
      town = pick(rng, W.towns);
      if (kind === 'hs') name = `${town} High ${pick(rng, W.mascots)}`;
      else if (kind === 'col') name = rng() < 0.5 ? `${town} State ${pick(rng, W.mascots)}` : `${town} ${pick(rng, W.mascots)}`;
      else name = `${town} ${pick(rng, W.minor)}`;
    } while (avoid && avoid.some((t) => t && t.name.split(' ')[0] === town));
    return { name, abbr: abbrFor(name), color: pick(rng, W.colors) };
  }

  C.Career = {
    LEVELS,

    create({ name, throws, archetype, seed }) {
      const arch = C.ARCHETYPES[archetype] || C.ARCHETYPES.power;
      const s = seed || Math.floor(Math.random() * 1e9);
      const rng = C.makeRng(s);
      const career = {
        v: 1,
        seed: s,
        games: 0,
        pitcher: {
          name: (name || '').trim().slice(0, 24) || 'Rookie Closer',
          throws: throws === 'L' ? 'L' : 'R',
          attributes: Object.assign({}, arch.attributes),
          repertoire: arch.repertoire.map((r) => Object.assign({}, r)),
        },
        archetype,
        level: 'HS',
        levelGames: 0,
        titles: [],
        progress: 0, // net saves at this level
        xp: 0,
        team: makeTeam(rng, 'hs'),
        org: null,
        affiliates: null,
        draft: null,
        stats: {},
        events: [],
        next: null,
        peds: { cycle: 0, clear: 0, strikes: 0, banned: false, cycles: 0, injuries: 0 },
      };
      career.events.push({ g: 0, text: `Named closer for ${career.team.name}.` });
      return career;
    },

    level(career) { return LEVELS()[levelIdx(career.level)]; },

    peds(career) {
      return (career.peds = career.peds || { cycle: 0, clear: 0, strikes: 0, banned: false, cycles: 0, injuries: 0 });
    },
    canJuice(career) {
      const pd = C.Career.peds(career);
      return !pd.banned && pd.cycle === 0 && !!C.PEDS.testRate[career.level];
    },
    startCycle(career) {
      if (!C.Career.canJuice(career)) return false;
      const pd = C.Career.peds(career);
      pd.cycle = C.PEDS.games;
      pd.clear = 0;
      pd.cycles++;
      career.events.push({ g: career.games, text: 'Started a steroid cycle.' });
      return true;
    },
    // the pitcher who actually takes the mound, with any boost applied
    gamePitcher(career) {
      const p = JSON.parse(JSON.stringify(career.pitcher));
      if (C.Career.peds(career).cycle > 0) {
        for (const k in C.PEDS.boost) {
          const info = C.ATTRIBUTES[k];
          p.attributes[k] = clamp(p.attributes[k] + C.PEDS.boost[k], info.min, k === 'velocity' ? info.max + 3 : info.max);
        }
      }
      return p;
    },

    // The save situation for the next game. Stored so a reload shows the same one.
    nextGame(career) {
      if (career.next) return career.next;
      const rng = C.makeRng(career.seed + career.games * 7919 + 1);
      const lv = C.Career.level(career);
      const r = rng();
      let lead, bases = [false, false, false], outs = 0;
      if (r < 0.55) lead = pick(rng, [1, 1, 2, 2, 3]);
      else if (r < 0.75) { lead = pick(rng, [2, 3]); bases = [true, false, false]; outs = pick(rng, [0, 1]); }
      else if (r < 0.88) { lead = pick(rng, [1, 2]); bases = [rng() < 0.5, true, false]; outs = 1; }
      else if (r < 0.96) { lead = 4; bases = [true, true, false]; outs = pick(rng, [1, 2]); }
      else { lead = 5; bases = [true, true, true]; outs = 2; }
      const runnersOn = bases.filter(Boolean).length;
      if (!C.isSaveSituation(lead, runnersOn)) lead = 3;

      let them;
      if (lv.id === 'HS') them = makeTeam(rng, 'hs', [career.team]);
      else if (lv.id === 'COL') them = makeTeam(rng, 'col', [career.team]);
      else if (lv.id === 'MLB') them = pick(rng, [C.PLAYER_TEAM].concat(C.OPPONENTS).filter((t) => t.name !== career.team.name));
      else them = makeTeam(rng, 'minor', [career.team]);

      career.next = {
        round: lv.rounds ? lv.rounds[career.levelGames] : null,
        seed: career.seed + career.games * 104729 + 17,
        lead, bases, outs,
        theirRuns: pick(rng, [0, 1, 1, 2, 2, 3, 3, 4, 5]),
        innings: lv.innings,
        hitterAdj: lv.hitterAdj,
        us: Object.assign({}, career.team),
        them: { name: them.name, abbr: them.abbr, color: them.color },
      };
      return career.next;
    },

    // Fold a finished game into the career. Returns { xp, lines[], promoted, draft }
    record(career, game) {
      const lv = C.Career.level(career);
      const d = game.result.decision;
      const line = game.line;
      const st = (career.stats[lv.id] = career.stats[lv.id] || emptyStats());
      st.g++;
      st.outs += line.outs; st.h += line.h; st.r += line.r; st.bb += line.bb; st.k += line.k; st.hr += line.hr; st.pitches += line.pitches;
      const saved = d === 'SV';
      if (saved) st.sv++; else st.bs++;
      if (/W/.test(d)) st.w++;
      if (/L/.test(d)) st.l++;

      const X = C.XP;
      const parts = [['Appearance', X.appearance]];
      if (saved) parts.push(['Save', X.save]); else parts.push(['Battled', X.blownSave]);
      if (/W/.test(d)) parts.push(['Win', X.win]);
      if (line.k) parts.push([`${line.k} K`, line.k * X.perK]);
      if (line.outs) parts.push([`${line.outs} out${line.outs > 1 ? 's' : ''}`, line.outs * X.perOut]);
      if (saved && line.h + line.bb + line.hbp === 0 && line.outs >= 3) parts.push(['Perfect inning', X.cleanInning]);
      const pd = C.Career.peds(career);
    const juiced = pd.cycle > 0;
    let xp = parts.reduce((a, p) => a + p[1], 0);
    if (juiced) {
      const extra = Math.round(xp * (C.PEDS.xpMult - 1));
      parts.push(['Juiced recovery', extra]);
      xp += extra;
    }
      career.xp += xp;
      career.games++;
      career.levelGames++;
      career.next = null;

      const out = { xp, parts, promoted: null, draft: null, demoted: false, lines: [], caught: null, injury: null };
      const vs = (lv.rounds ? `in the ${lv.rounds[career.levelGames - 1].toLowerCase()} ` : '') + `vs ${game.them.name}`;
      if (saved) career.events.push({ g: career.games, text: `${lv.short}: save ${vs}${line.k ? `, ${line.k} K` : ''}.` });
      else career.events.push({ g: career.games, text: `${lv.short}: blown save ${vs}.` });
      if (lv.id === 'MLB') {
        const tot = C.Career.totals(career, ['MLB']).sv;
        if (saved && tot === 1) career.events.push({ g: career.games, text: 'First big-league save!', big: true });
        if (saved && [10, 25, 50, 100, 200, 300, 400, 500].includes(tot)) career.events.push({ g: career.games, text: `${tot} career MLB saves.`, big: true });
      }

      if (lv.savesToPromote) career.progress = Math.max(0, career.progress + (saved ? 1 : -1));

      // steroids: tests while on a cycle and for a while after, and injury risk while on it
      if (juiced || pd.clear > 0) {
        const rng = C.makeRng(career.seed * 3 + career.games * 7);
        const rate = (C.PEDS.testRate[lv.id] || 0) * (juiced ? 1 : C.PEDS.clearTestMult);
        if (rng() < rate) {
          out.caught = C.Career.punish(career);
          return out;
        }
        if (juiced && rng() < C.PEDS.injuryRate) {
          out.injury = C.Career.injure(career);
        }
        if (juiced) { pd.cycle--; if (pd.cycle === 0) pd.clear = C.PEDS.clearGames; }
        else pd.clear--;
      }

      // high school and college are a three-round tournament each: lose and you're out
      if (lv.rounds) {
        const round = lv.rounds[career.levelGames - 1];
        const won = game.result.teamWon;
        const done = !won || career.levelGames >= lv.rounds.length;
        out.tournament = { round, won, champion: won && career.levelGames >= lv.rounds.length, next: done ? null : lv.rounds[career.levelGames] };
        const title = lv.id === 'HS' ? 'state title' : 'national title';
        if (out.tournament.champion) {
          career.titles = (career.titles || []).concat(lv.id);
          career.events.push({ g: career.games, text: `${career.team.name} win the ${title}!`, big: true });
        } else if (!won) career.events.push({ g: career.games, text: `Knocked out in the ${round.toLowerCase()}.`, big: true, bad: true });
        if (done) {
          if (lv.id === 'HS') out.promoted = C.Career.promote(career, 'COL');
          else {
            out.draft = C.Career.runDraft(career);
            out.promoted = C.Career.promote(career, out.draft.startLevel);
          }
        }
      } else if (lv.savesToPromote && career.progress >= lv.savesToPromote) {
        out.promoted = C.Career.promote(career, LEVELS()[levelIdx(lv.id) + 1].id);
      }
      if (career.events.length > 60) career.events = career.events.slice(-60);
      return out;
    },

    punish(career) {
      const pd = C.Career.peds(career);
      const pen = C.PEDS.penalties[Math.min(pd.strikes, C.PEDS.penalties.length - 1)];
      pd.strikes++;
      pd.cycle = 0;
      pd.clear = 0;
      const lv = C.Career.level(career);
      const res = { label: pen.label, games: pen.games, banned: !!pen.banned, xpLost: 0, demotedTo: null, ratingLoss: pen.ratingLoss || 0 };
      if (pen.banned) {
        pd.banned = true;
        career.events.push({ g: career.games, text: `Failed a third drug test. Banned from baseball for life.`, big: true, bad: true });
        return res;
      }
      res.xpLost = Math.round(career.xp * pen.xpLoss);
      career.xp -= res.xpLost;
      for (const k of ['velocity', 'control', 'movement', 'composure']) {
        const info = C.ATTRIBUTES[k];
        career.pitcher.attributes[k] = clamp(career.pitcher.attributes[k] - res.ratingLoss, info.min, info.max);
      }
      const floor = levelIdx('A');
      const to = Math.max(floor, levelIdx(lv.id) - pen.demote);
      career.progress = 0;
      career.levelGames = 0;
      if (to !== levelIdx(lv.id)) {
        career.level = LEVELS()[to].id;
        career.team = career.affiliates[career.level];
        res.demotedTo = LEVELS()[to];
      }
      career.next = null;
      career.events.push({ g: career.games, text: `Failed a drug test (${pen.label}): suspended ${pen.games} games` + (res.demotedTo ? `, sent down to ${res.demotedTo.name}.` : '.'), big: true, bad: true });
      return res;
    },

    injure(career) {
      const pd = C.Career.peds(career);
      pd.injuries++;
      pd.cycle = 0;
      pd.clear = C.PEDS.clearGames;
      const a = career.pitcher.attributes;
      a.velocity = clamp(a.velocity - C.PEDS.injuryVeloLoss, C.ATTRIBUTES.velocity.min, C.ATTRIBUTES.velocity.max);
      a.stamina = clamp(a.stamina - 3, 1, 99);
      career.progress = Math.max(0, career.progress - 1);
      career.events.push({ g: career.games, text: `Elbow gave out. Surgery and rehab cost ${C.PEDS.injuryVeloLoss} mph off the fastball.`, big: true, bad: true });
      return { veloLoss: C.PEDS.injuryVeloLoss };
    },

    promote(career, toId) {
      const to = LEVELS()[levelIdx(toId)];
      // natural growth for every level you climb through
      const from = levelIdx(career.level);
      const gains = {};
      for (let i = from + 1; i <= levelIdx(toId); i++) {
        const g = LEVELS()[i].growth || {};
        for (const k in g) gains[k] = (gains[k] || 0) + g[k];
      }
      const a = career.pitcher.attributes;
      for (const k in gains) a[k] = clamp(a[k] + gains[k], C.ATTRIBUTES[k].min, C.ATTRIBUTES[k].max);
      career.level = toId;
      career.levelGames = 0;
      career.progress = 0;
      if (toId === 'COL') {
        const rng = C.makeRng(career.seed + 31);
        career.team = makeTeam(rng, 'col');
        career.events.push({ g: career.games, text: `Signed to pitch for ${career.team.name}.`, big: true });
      } else if (career.org) {
        career.team = toId === 'MLB' ? Object.assign({}, career.org) : career.affiliates[toId];
        if (toId === 'MLB') career.events.push({ g: career.games, text: `Called up to the majors with the ${career.org.name}!`, big: true });
        else if (career.games > 0 && from >= levelIdx('A')) career.events.push({ g: career.games, text: `Promoted to ${to.name}: ${career.team.name}.`, big: true });
        else career.events.push({ g: career.games, text: `Assigned to ${career.team.name} (${to.name}).`, big: true });
      }
      return { level: to, gains, team: career.team };
    },

    // Draft position comes from how good you are and how your two amateur games went
    runDraft(career) {
      const rng = C.makeRng(career.seed + 97);
      const a = career.pitcher.attributes;
      const am = C.Career.totals(career, ['HS', 'COL']);
      const best = Math.max(...career.pitcher.repertoire.map((r) => r.rating));
      let score = (a.velocity - 85) * 4 + (a.control + a.movement + a.composure) / 3 + best / 3;
      // per-game performance (scaled to two games) plus a bump for every title
      const per = 2 / Math.max(1, am.g);
      score += (am.sv * 12 - am.bs * 6 + am.k * 3 - (am.h + am.bb) * 2) * per + am.g * 1.5 + (career.titles || []).length * 6;
      score += (rng() - 0.5) * 16;
      const round = clamp(Math.round(16 - (score - 95) / 3), 1, 20);
      const pickNo = Math.floor(rng() * 30) + 1;
      const orgs = [C.PLAYER_TEAM].concat(C.OPPONENTS);
      const org = Object.assign({}, pick(rng, orgs));
      const usedTowns = [];
      const affiliates = {};
      ['A', 'HA', 'AA', 'AAA'].forEach((id) => {
        const t = makeTeam(rng, 'minor', usedTowns);
        t.color = org.color;
        usedTowns.push(t);
        affiliates[id] = t;
      });
      career.org = { name: org.name, abbr: org.abbr, color: org.color };
      career.affiliates = affiliates;
      const overall = (round - 1) * 30 + pickNo;
      const startLevel = round <= 2 ? 'HA' : 'A';
      const bonus = round <= 1 ? 'a big signing bonus' : round <= 5 ? 'a solid signing bonus' : 'a modest bonus';
      career.draft = { round, pick: pickNo, overall, org: career.org.name };
      career.xp += round <= 1 ? 40 : round <= 5 ? 20 : 10;
      career.events.push({ g: career.games, text: `Drafted in round ${round} (#${overall} overall) by the ${career.org.name}.`, big: true });
      return { round, pick: pickNo, overall, org: career.org, bonus, startLevel, startTeam: affiliates[startLevel] };
    },

    totals(career, ids) {
      const t = emptyStats();
      for (const id in career.stats) {
        if (ids && !ids.includes(id)) continue;
        for (const k in t) t[k] += career.stats[id][k];
      }
      return t;
    },

    era(st) { return st.outs ? ((st.r * 27) / st.outs).toFixed(2) : '-.--'; },
    whip(st) { return st.outs ? (((st.h + st.bb) * 3) / st.outs).toFixed(2) : '-.--'; },

    // upgrades: key is an attribute name, 'pitch:XX' to improve a pitch, or 'learn:XX' to add one
    upgradeCost(career, key) {
      const p = career.pitcher;
      if (key.startsWith('pitch:')) {
        const r = p.repertoire.find((x) => x.type === key.slice(6));
        return r && r.rating < 99 ? C.XP.pitchCost(r.rating) : null;
      }
      if (key.startsWith('learn:')) {
        const t = key.slice(6);
        if (!C.PITCH_TYPES[t] || p.repertoire.some((x) => x.type === t) || p.repertoire.length >= C.MAX_PITCHES_IN_REPERTOIRE) return null;
        return C.XP.newPitchCost;
      }
      const info = C.ATTRIBUTES[key];
      if (!info || p.attributes[key] >= info.max) return null;
      return C.XP.attrCost(key, p.attributes[key]);
    },

    upgrade(career, key) {
      const cost = C.Career.upgradeCost(career, key);
      if (cost == null || cost > career.xp) return false;
      const p = career.pitcher;
      career.xp -= cost;
      if (key.startsWith('pitch:')) {
        const r = p.repertoire.find((x) => x.type === key.slice(6));
        r.rating = Math.min(99, r.rating + 2);
      } else if (key.startsWith('learn:')) {
        p.repertoire.push({ type: key.slice(6), rating: C.XP.newPitchRating });
        career.events.push({ g: career.games, text: `Added a ${C.PITCH_TYPES[key.slice(6)].name.toLowerCase()}.` });
      } else {
        p.attributes[key] = Math.min(C.ATTRIBUTES[key].max, p.attributes[key] + 1);
      }
      return true;
    },
  };
})(window.CLOSER);
