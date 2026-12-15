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

    create({ name, throws, archetype, seed, look, delivery }) {
      const arch = C.ARCHETYPES[archetype] || C.ARCHETYPES.power;
      const s = seed || Math.floor(Math.random() * 1e9);
      const rng = C.makeRng(s);
      const career = {
        v: 1,
        assetsV: 2,
        seed: s,
        games: 0,
        pitcher: {
          name: (name || '').trim().slice(0, 24) || 'Rookie Closer',
          throws: throws === 'L' ? 'L' : 'R',
          attributes: Object.assign({}, arch.attributes),
          repertoire: arch.repertoire.map((r) => Object.assign({}, r)),
          look: Object.assign({}, C.DEFAULT_LOOK, look || {}),
          delivery: C.DELIVERIES[delivery] ? delivery : 'three',
        },
        seasons: [], // finished pro seasons
        archetype,
        level: 'HS',
        levelGames: 0,
        titles: [],
        progress: 0, // net saves at this level
        cash: C.MONEY.startCash,
        earned: 0,
        agent: false,
        house: 0,
        car: 0,
        carValue: 0,
        offday: null,   // what you did on the off day before the next game
        prep: null,     // one-game boosts from film study or rest
        learning: null, // { type, sessions } while a coach teaches you a pitch
        mlb: { seasons: 0, games: 0, salary: 0, sv: 0, r: 0, outs: 0, history: [] },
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

    // fill in fields added since a save was made (old saves used XP)
    migrate(career) {
      if (career.cash == null) {
        career.cash = C.MONEY.startCash + Math.round((career.xp || 0) * 40);
        career.earned = 0;
        career.agent = false; career.house = 0; career.car = 0; career.carValue = 0;
        career.offday = null; career.prep = null; career.learning = null;
        if (career.draft && career.level !== 'HS' && career.level !== 'COL') career.cash += C.MONEY.draftBonus(career.draft.round);
        career.events.push({ g: career.games, text: 'Switched from XP to a salary. Your XP was cashed out.' });
      }
      if (!career.mlb) career.mlb = { seasons: 0, games: 0, salary: career.level === 'MLB' ? C.MONEY.mlbMin : 0, sv: 0, r: 0, outs: 0, history: [] };
      delete career.xp;
      if ((career.assetsV || 1) < 2) {
        // more house and car tiers were added; keep what you already own
        career.house = [0, 1, 3, 4, 6][career.house || 0];
        career.car = [0, 1, 2, 4, 5][career.car || 0];
      }
      career.assetsV = 2;
      return career;
    },

    money(n) {
      const a = Math.abs(n), sign = n < 0 ? '-' : '';
      if (a >= 1e6) return sign + '$' + (a / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, '') + 'M';
      if (a >= 1e4) return sign + '$' + Math.round(a / 1000) + 'K';
      return sign + '$' + Math.round(a).toLocaleString('en-US');
    },

    netWorth(career) {
      return career.cash + C.ASSETS.house[career.house || 0].price + (career.carValue || 0);
    },

    // pay someone: the agent takes a cut of what you earn once you have one
    earn(career, gross) {
      const cut = career.agent ? Math.round(gross * C.MONEY.agentCut) : 0;
      career.cash += gross - cut;
      career.earned = (career.earned || 0) + gross;
      return cut;
    },

    /* ----- off day: one thing before each game ----- */

    offdayOptions(career) {
      const lv = career.level;
      const P = C.OFFDAY.price;
      const p = career.pitcher;
      const learnable = Object.keys(C.PITCH_TYPES).filter((t) => !p.repertoire.some((r) => r.type === t));
      const canLearn = p.repertoire.length < C.MAX_PITCHES_IN_REPERTOIRE && learnable.length;
      // coaching gets pricier as a rating climbs
      const coachCost = (v) => Math.round(P.coach[lv] * Math.pow(1.06, Math.max(0, v - 40)));
      const gymCost = (v, velo) => Math.round(P.gym[lv] * (velo ? 2 * Math.pow(1.25, Math.max(0, v - 88)) : Math.pow(1.06, Math.max(0, v - 40))));
      const opts = [
        { id: 'bullpen', label: 'Bullpen session', cost: 0, desc: 'Free. Work on one pitch: a good chance of +1 grade.', pick: 'pitch' },
        { id: 'film', label: 'Scout a hitter', cost: 0, desc: 'Free. Watch film on one hitter in the next lineup: his hot and cold zones, what he hits, what he misses, his approach and his ratings.', pick: 'hitter',
          hitters: C.Career.nextLineup(career) },
        { id: 'rest', label: 'Rest and recover', cost: 0, desc: `Free. Fresh arm: +${C.OFFDAY.prep.rest.stamina} stamina next game, and half the injury risk on a cycle.` },
        { id: 'coach', label: 'Pitching coach', cost: null, desc: '+1 to control, movement or composure, or +2 to a pitch grade. Costs more the better you get.', pick: 'coach',
          costs: Object.assign({ control: coachCost(p.attributes.control), movement: coachCost(p.attributes.movement), composure: coachCost(p.attributes.composure) },
            Object.fromEntries(p.repertoire.map((r) => ['pitch:' + r.type, coachCost(r.rating)]))) },
        { id: 'gym', label: 'Strength trainer', cost: null, desc: '+1 stamina, or a shot at +1 mph (harder the faster you throw).', pick: 'gym',
          costs: { stamina: gymCost(p.attributes.stamina), velocity: gymCost(p.attributes.velocity, true) } },
      ];
      if (canLearn || career.learning) {
        const t = career.learning ? career.learning.type : null;
        opts.push({ id: 'learn', label: t ? `Keep learning the ${C.PITCH_TYPES[t].name.toLowerCase()}` : 'Learn a new pitch', cost: Math.round(P.coach[lv] * 1.5), pick: t ? null : 'learn',
          desc: t ? `Session ${career.learning.sessions + 1} of ${C.OFFDAY.learnSessions} with the coach.` : `${C.OFFDAY.learnSessions} coaching sessions, then it's yours at ${C.OFFDAY.newPitchRating}.`, learnable });
      }
      return opts;
    },

    // returns a line describing what happened, or null if it couldn't be done
    doOffday(career, id, choice) {
      if (career.offday) return null;
      const opt = C.Career.offdayOptions(career).find((o) => o.id === id);
      if (!opt) return null;
      const cost = opt.costs ? opt.costs[choice] : opt.cost;
      if (cost == null || cost > career.cash) return null;
      const rng = C.makeRng(career.seed + career.games * 31 + id.length * 977);
      const p = career.pitcher;
      const bump = (key, n) => {
        if (key.startsWith('pitch:')) {
          const r = p.repertoire.find((x) => x.type === key.slice(6));
          if (!r) return false;
          r.rating = Math.min(99, r.rating + n);
          return `${C.PITCH_TYPES[r.type].name} +${n} (now ${r.rating})`;
        }
        const info = C.ATTRIBUTES[key];
        if (p.attributes[key] >= info.max) return false;
        p.attributes[key] = Math.min(info.max, p.attributes[key] + n);
        return `${info.label} +${n} (now ${p.attributes[key]})`;
      };
      let text = null;
      if (id === 'bullpen') {
        text = rng() < 0.65 ? bump('pitch:' + choice, 1) : `Worked on the ${C.PITCH_TYPES[choice].name.toLowerCase()}. It didn't click today.`;
      } else if (id === 'film') {
        const h = (C.Career.nextLineup(career) || []).find((b) => b.id === choice);
        if (!h) return null;
        career.scout = career.scout || {};
        career.scout[h.id] = C.allScoutKeys();
        text = `Full scouting report on ${h.name} (${h.pos}, batting ${C.ordinal(h.slot)}).`;
      } else if (id === 'rest') {
        career.prep = Object.assign({ rested: true }, C.OFFDAY.prep.rest);
        text = 'Iced the arm and slept in. You feel fresh.';
      } else if (id === 'coach') {
        text = bump(choice, choice.startsWith('pitch:') ? 2 : 1);
      } else if (id === 'gym') {
        if (choice === 'velocity') {
          const v = p.attributes.velocity;
          const chance = v < 93 ? 0.6 : v < 97 ? 0.4 : v < 100 ? 0.2 : 0.08;
          text = rng() < chance ? bump('velocity', 1) : 'Heavy lifting, but no extra velocity this time.';
        } else text = bump('stamina', 1);
      } else if (id === 'learn') {
        if (!career.learning) {
          if (!C.PITCH_TYPES[choice] || p.repertoire.some((r) => r.type === choice)) return null;
          career.learning = { type: choice, sessions: 0 };
        }
        career.learning.sessions++;
        const t = career.learning.type;
        if (career.learning.sessions >= C.OFFDAY.learnSessions) {
          p.repertoire.push({ type: t, rating: C.OFFDAY.newPitchRating });
          career.learning = null;
          career.events.push({ g: career.games, text: `Added a ${C.PITCH_TYPES[t].name.toLowerCase()}.`, big: true });
          text = `New pitch: ${C.PITCH_TYPES[t].name}!`;
        } else text = `${C.PITCH_TYPES[t].name} lesson ${career.learning.sessions} of ${C.OFFDAY.learnSessions}.`;
      }
      if (text === false || text == null) return null;
      career.cash -= cost;
      career.offday = { id, label: opt.label, text, cost };
      return career.offday;
    },

    /* ----- things to buy ----- */

    buy(career, kind, tier) {
      if (kind === 'agent') {
        if (career.agent || career.cash < C.MONEY.agentFee) return false;
        career.cash -= C.MONEY.agentFee;
        career.agent = true;
        career.events.push({ g: career.games, text: 'Hired an agent.' });
        return true;
      }
      const list = C.ASSETS[kind];
      if (!list || !list[tier] || tier === career[kind]) return false;
      // trading in: get back what the old one is worth
      const back = kind === 'house' ? list[career[kind]].price : career.carValue || 0;
      const price = list[tier].price;
      if (career.cash + back < price) return false;
      career.cash += back - price;
      career[kind] = tier;
      if (kind === 'car') career.carValue = price;
      if (price > 0) career.events.push({ g: career.games, text: `${kind === 'house' ? 'Moved into' : 'Bought'}: ${list[tier].name}.`, big: price >= 150000 });
      return true;
    },

    peds(career) {
      return (career.peds = career.peds || { cycle: 0, clear: 0, strikes: 0, banned: false, cycles: 0, injuries: 0 });
    },
    canJuice(career) {
      const pd = C.Career.peds(career);
      return !pd.banned && pd.cycle === 0 && !!C.PEDS.testRate[career.level];
    },
    startCycle(career) {
      if (!C.Career.canJuice(career)) return false;
      const price = C.PEDS.price[career.level];
      if (career.cash < price) return false;
      career.cash -= price;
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
      if (career.prep) {
        for (const k in career.prep) if (C.ATTRIBUTES[k]) p.attributes[k] = clamp(p.attributes[k] + career.prep[k], C.ATTRIBUTES[k].min, C.ATTRIBUTES[k].max);
      }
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
      else {
        // pro ball: play the schedule out until the closer gets the call
        C.Career.simToSave(career);
        const sea = career.season;
        them = sea.teams.find((t) => t.name === sea.pending.opp);
      }
      const sea = lv.rounds ? null : career.season;

      career.next = {
        round: lv.rounds ? lv.rounds[career.levelGames] : null,
        seed: career.seed + career.games * 104729 + 17,
        lead, bases, outs,
        theirRuns: pick(rng, [0, 1, 1, 2, 2, 3, 3, 4, 5]),
        innings: lv.innings,
        hitterAdj: lv.hitterAdj + (sea ? Math.round((them.str - 50) * 0.3) : 0),
        day: sea ? sea.day + 1 : null,
        us: Object.assign({}, career.team),
        them: { name: them.name, abbr: them.abbr, color: them.color },
        // same team, same level, same nine hitters (and the same scouting report)
        rosterKey: [career.seed, lv.id, them.name].join('|'),
      };
      return career.next;
    },

    // the nine you'll face next game, built the same way the game builds them
    nextLineup(career) {
      const n = career.next;
      return n && n.rosterKey ? C.teamLineup(n.rosterKey, n.hitterAdj) : null;
    },

    // a club's nine at your level, for the standings roster view
    rosterFor(career, team) {
      const lv = C.Career.level(career);
      const key = [career.seed, lv.id, team.name].join('|');
      return C.teamLineup(key, lv.hitterAdj + Math.round(((team.str || 50) - 50) * 0.3));
    },

    /* ---------- pro seasons ---------- */

    // The league for your level, with team strength and records. Starts a new one when you change level.
    ensureSeason(career) {
      const lv = C.Career.level(career);
      if (lv.rounds) return null;
      if (!career.season || career.season.level !== lv.id) C.Career.startSeason(career, career.season ? career.season.day : 0);
      return career.season;
    },

    startSeason(career, day) {
      const lv = C.Career.level(career);
      const year = career.season ? career.season.year : 1;
      const rng = C.makeRng(career.seed + year * 7777 + levelIdx(lv.id) * 131);
      const others = lv.id === 'MLB'
        ? [C.PLAYER_TEAM].concat(C.OPPONENTS).filter((t) => t.name !== career.team.name)
        : C.Career.league(career, lv.id);
      const g = () => { let u = 0; for (let i = 0; i < 6; i++) u += rng(); return u - 3; };
      const teams = [Object.assign({ me: true }, career.team)].concat(others).map((t) => ({
        name: t.name, abbr: t.abbr, color: t.color, me: !!t.me,
        str: Math.round(clamp(50 + g() * 7, 34, 66)), w: 0, l: 0,
      }));
      career.season = { level: lv.id, year, day: 0, teams, log: [], payDue: 0, payDays: 0, pending: null, mySv: 0, myBs: 0 };
      // joining mid-season: everyone already has a record
      for (let d = 0; d < (day || 0); d++) C.Career.simDay(career, false);
      return career.season;
    },

    // overall rating shown in the standings
    teamOvr: (t) => Math.round(t.str + 25),

    // Simulates one day. When mine is true and my team's game turns into a save chance,
    // it is left for you to pitch and returned; every other game gets a final score.
    simDay(career, mine) {
      const s = career.season;
      const rng = C.makeRng(career.seed + s.year * 4241 + s.day * 613 + levelIdx(s.level) * 7);
      const order = s.teams.slice().sort(() => rng() - 0.5);
      const meIdx = order.findIndex((t) => t.me);
      // my opponent first, then pair the rest
      const me = order.splice(meIdx, 1)[0];
      const opp = order.splice(Math.floor(rng() * order.length), 1)[0];
      const winP = (a, b) => clamp(0.5 + (a.str - b.str) * 0.02, 0.2, 0.8);
      const final = (rng, close) => {
        const lose = Math.floor(rng() * rng() * 7);
        const margin = close ? 1 + Math.floor(rng() * 3) : 1 + Math.floor(rng() * rng() * 8);
        return [lose + margin, lose];
      };
      const play = (a, b, close) => {
        const aWins = rng() < winP(a, b);
        const [w, l] = final(rng, close);
        (aWins ? a : b).w++; (aWins ? b : a).l++;
        return { aWins, score: [w, l] };
      };
      for (let i = 0; i + 1 < order.length; i += 2) play(order[i], order[i + 1], false);
      // my team's game
      const saveChance = rng() < clamp(0.33 + (me.str - opp.str) * 0.006, 0.2, 0.46);
      const out = career.suspended > 0;
      if (mine && saveChance && !out) {
        s.pending = { opp: opp.name };
        return s.pending;
      }
      // not a save spot (or you're suspended): it just goes in the books
      const close = saveChance; // a save chance you missed still ends close
      const r = play(me, opp, false);
      if (out) {
        career.suspended--;
        if (saveChance) r.aWins = rng() < 0.75;
      }
      s.log.push({ day: s.day + 1, opp: opp.abbr, won: r.aWins, score: r.score, note: out ? 'suspended' : null });
      if (s.log.length > 12) s.log = s.log.slice(-12);
      C.Career.payDay(career, !out);
      s.day++;
      return null;
    },

    // a day's salary goes into the next paycheck
    payDay(career, paid) {
      const s = career.season;
      const lv = C.Career.level(career);
      if (!paid) return;
      const amt = lv.id === 'MLB'
        ? Math.round((career.mlb.salary || C.MONEY.mlbMin) / C.MONEY.seasonGames)
        : Math.round((C.MONEY.pay[lv.id] || 0) * C.MONEY.dayPayShare);
      s.payDue += amt;
      s.payDays++;
    },

    // Plays the schedule forward until your team has a save chance. Returns what happened on the way.
    simToSave(career) {
      let s = C.Career.ensureSeason(career);
      const before = s.log.length ? s.log[s.log.length - 1] : null;
      career.lastSim = { games: [], ends: [] };
      for (let guard = 0; guard < 400; guard++) {
        if (s.day >= C.MONEY.seasonGames) {
          career.lastSim.ends.push(C.Career.finishSeason(career));
          s = career.season;
          continue;
        }
        const n = C.Career.simDay(career, true);
        if (n) break;
        career.lastSim.games.push(s.log[s.log.length - 1]);
      }
      return career.lastSim;
    },

    // standings, best record first
    standings(season) {
      const pct = (t) => (t.w + t.l ? t.w / (t.w + t.l) : 0.5);
      const list = season.teams.slice().sort((a, b) => pct(b) - pct(a) || b.w - a.w);
      const top = list[0];
      return list.map((t) => Object.assign({}, t, { pct: pct(t), gb: ((top.w - t.w) + (t.l - top.l)) / 2 }));
    },

    // 60 games are in: summary, titles, contracts, then a fresh season at the same level
    finishSeason(career) {
      const s = career.season;
      const table = C.Career.standings(s);
      const mine = table.find((t) => t.me);
      const place = table.indexOf(mine) + 1;
      const lv = C.Career.level(career);
      const res = { year: s.year, level: lv.name, w: mine.w, l: mine.l, place, teams: table.length, sv: s.mySv, bs: s.myBs, champion: place === 1, contract: null };
      career.events.push({ g: career.games, text: `Year ${s.year} over (${lv.short}): ${mine.name} went ${mine.w}-${mine.l}, ${C.ordinal(place)} of ${table.length}. You: ${s.mySv} saves, ${s.myBs} blown.`, big: true });
      career.seasons = (career.seasons || []).concat([{ year: s.year, level: lv.id, w: mine.w, l: mine.l, place, teams: table.length, sv: s.mySv, bs: s.myBs }]);
      if (place === 1) {
        career.titles = (career.titles || []).concat(lv.id);
        career.events.push({ g: career.games, text: lv.id === 'MLB' ? `${mine.name} win the pennant!` : `${mine.name} win the ${lv.name} title!`, big: true });
      }
      if (lv.id === 'MLB') res.contract = C.Career.endSeason(career);
      else career.carValue = Math.round((career.carValue || 0) * (1 - C.ASSETS.carDepreciation));
      career.season = { year: s.year + 1 }; // startSeason reads the year from here
      C.Career.startSeason(career, 0);
      return res;
    },

    // The other five clubs in a minor league. Fixed for the whole career, so you see them again.
    league(career, levelId) {
      const rng = C.makeRng(career.seed + 7 * (LEVELS().findIndex((l) => l.id === levelId) + 1) * 1013);
      const teams = [];
      while (teams.length < 5) teams.push(makeTeam(rng, 'minor', teams.concat([career.team])));
      return teams;
    },

    // Fold a finished game into the career. Returns { money, parts, promoted, draft, ... }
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

      // pay day
      const M = C.MONEY;
      const parts = [];
      const sea = lv.rounds ? null : career.season;
      if (sea) {
        // today's game counts on the schedule too
        C.Career.payDay(career, true);
        if (sea.payDue) parts.push([`Paychecks (${sea.payDays} game${sea.payDays === 1 ? '' : 's'})`, sea.payDue]);
        sea.payDue = 0; sea.payDays = 0;
        const me = sea.teams.find((t) => t.me), opp = sea.teams.find((t) => t.name === game.them.name);
        const won = game.result.teamWon;
        if (won) me.w++; else me.l++;
        if (opp) { if (won) opp.l++; else opp.w++; } // a game set up before seasons existed may be vs a team outside the league
        if (saved) sea.mySv++; else sea.myBs++;
        sea.log.push({ day: sea.day + 1, opp: game.them.abbr, won, score: [game.us.runs, game.them.runs].sort((a, b) => b - a), you: saved ? 'SV' : 'BS' });
        if (sea.log.length > 12) sea.log = sea.log.slice(-12);
        sea.day++;
        sea.pending = null;
      } else {
        const base = M.pay[lv.id] || 0;
        if (base) parts.push([lv.id === 'COL' ? 'NIL deal' : 'Game check', base]);
      }
      if (saved && M.saveBonus[lv.id]) parts.push(['Save bonus', M.saveBonus[lv.id]]);
      if (saved && line.h + line.bb + line.hbp === 0 && line.outs >= 3 && M.cleanBonus[lv.id]) parts.push(['Perfect inning bonus', M.cleanBonus[lv.id]]);
      const gross = parts.reduce((a, p) => a + p[1], 0);
      const cut = C.Career.earn(career, gross);
      if (cut) parts.push(['Agent', -cut]);
      const pd = C.Career.peds(career);
      const juiced = pd.cycle > 0;
      const rested = career.prep && career.prep.rested;
      career.prep = null;
      career.offday = null;
      career.games++;
      career.levelGames++;
      career.next = null;
      career.lastSim = null;
      if (lv.id === 'MLB') {
        const m = career.mlb;
        m.games++;
        if (saved) m.sv++;
        m.r += line.r; m.outs += line.outs;
      }

      const out = { money: gross - cut, parts, promoted: null, draft: null, demoted: false, lines: [], caught: null, injury: null };
      const vs = (lv.rounds ? `in the ${lv.rounds[career.levelGames - 1].toLowerCase()} ` : '') + `vs ${game.them.name}`;
      if (saved) career.events.push({ g: career.games, text: `${lv.short}: save ${vs}${line.k ? `, ${line.k} K` : ''}.` });
      else career.events.push({ g: career.games, text: `${lv.short}: blown save ${vs}.` });
      if (lv.id === 'MLB') {
        const tot = C.Career.totals(career, ['MLB']).sv;
        if (saved && tot === 1) career.events.push({ g: career.games, text: 'First big-league save!', big: true });
        if (saved && [10, 25, 50, 100, 200, 300, 400, 500].includes(tot)) career.events.push({ g: career.games, text: `${tot} career Pro League saves.`, big: true });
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
        if (juiced && rng() < C.PEDS.injuryRate * (rested ? 0.5 : 1)) {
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

    // a big-league season is over: new contract, the car loses value
    endSeason(career) {
      const m = career.mlb;
      const era = m.outs ? (m.r * 27) / m.outs : 4.5;
      const tot = C.Career.totals(career, ['MLB']).sv;
      m.history.push({ season: m.seasons + 1, sv: m.sv, era: +era.toFixed(2), salary: m.salary });
      m.seasons++;
      let salary = C.MONEY.contract(m.seasons, m.sv, era, tot);
      if (career.agent && m.seasons >= 2) salary = Math.round(salary * (1 + C.MONEY.agentBoost));
      salary = Math.max(C.MONEY.mlbMin, salary);
      const res = { season: m.seasons, sv: m.sv, era: era.toFixed(2), oldSalary: m.salary, salary, kind: m.seasons < 2 ? 'pre-arbitration' : m.seasons < 5 ? 'arbitration' : 'free agency' };
      m.salary = salary;
      m.games = 0; m.sv = 0; m.r = 0; m.outs = 0;
      career.carValue = Math.round((career.carValue || 0) * (1 - C.ASSETS.carDepreciation));
      career.events.push({ g: career.games, text: `Season ${res.season} done: ${res.sv} saves, ${res.era} ERA. New deal (${res.kind}): ${C.Career.money(salary)} a year.`, big: true });
      return res;
    },

    punish(career) {
      const pd = C.Career.peds(career);
      const pen = C.PEDS.penalties[Math.min(pd.strikes, C.PEDS.penalties.length - 1)];
      pd.strikes++;
      pd.cycle = 0;
      pd.clear = 0;
      const lv = C.Career.level(career);
      const res = { label: pen.label, games: pen.games, banned: !!pen.banned, cashLost: 0, demotedTo: null, ratingLoss: pen.ratingLoss || 0 };
      if (pen.banned) {
        pd.banned = true;
        career.events.push({ g: career.games, text: `Failed a third drug test. Banned from baseball for life.`, big: true, bad: true });
        return res;
      }
      res.cashLost = Math.max(0, Math.round(career.cash * pen.cashLoss));
      career.suspended = pen.games; // you sit while the schedule plays on
      career.cash -= res.cashLost;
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
        if (toId === 'MLB') {
          career.mlb = career.mlb || { seasons: 0, games: 0, salary: 0, sv: 0, r: 0, outs: 0, history: [] };
          if (!career.mlb.salary) career.mlb.salary = C.MONEY.mlbMin;
          career.events.push({ g: career.games, text: `Called up to the Pro League with the ${career.org.name}! Salary: ${C.Career.money(career.mlb.salary)}.`, big: true });
        }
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
      let bonusAmt = C.MONEY.draftBonus(round);
      if (career.agent) bonusAmt = Math.round(bonusAmt * (1 + C.MONEY.agentBoost));
      C.Career.earn(career, bonusAmt);
      const bonus = `a ${C.Career.money(bonusAmt)} signing bonus` + (career.agent ? ' (your agent squeezed out extra)' : '');
      career.draft = { round, pick: pickNo, overall, org: career.org.name, bonus: bonusAmt };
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

  };
})(window.CLOSER);
