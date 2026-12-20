/*
 * BUMP DAY — career mode logic (no DOM, so it can run in node for testing).
 *
 * High school game -> college game -> the draft -> Rookie ball -> Single-A -> High-A ->
 * Double-A -> Triple-A -> the Pro League. Pro games are simulated batter by batter
 * (league.js) and you pitch when the manager calls your bullpen role (bullpen.js).
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
  const LEVELS = () => C.CAREER_LEVELS;
  const levelIdx = (id) => LEVELS().findIndex((l) => l.id === id);

  function emptyStats() {
    return { g: 0, sv: 0, bs: 0, hld: 0, w: 0, l: 0, outs: 0, h: 0, r: 0, bb: 0, k: 0, hr: 0, pitches: 0 };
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

  const FARM = ['R', 'A', 'HA', 'AA', 'AAA'];
  const shuffled = (arr, seed) => {
    const rng = C.makeRng(seed), a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const farmCache = {};
  // A club's farm team at a minor level. The same for everyone, every career.
  function farmTeam(orgIdx, levelId) {
    const key = orgIdx + '|' + levelId;
    if (farmCache[key]) return farmCache[key];
    const li = FARM.indexOf(levelId);
    if (orgIdx >= 12) {
      // clubs added for bigger leagues: their own towns, so the first twelve farm systems never change
      const F = C.FARM_MORE, o = C.ORGS[orgIdx], k = orgIdx - 12;
      const nm = `${F.prefix[k % F.prefix.length]}${F.suffix[li]} ${F.nick[(k * 5 + li * 7) % F.nick.length]}`;
      return (farmCache[key] = { name: nm, abbr: abbrFor(nm), color: o.color, conf: o.conf, org: o.name });
    }
    const towns = shuffled(C.TEAM_WORDS.farmTowns, 424242).slice(li * 12, li * 12 + 12);
    const nicks = shuffled(C.TEAM_WORDS.minor, 9001 + li * 17);
    const org = C.ORGS[orgIdx];
    const name = `${towns[orgIdx]} ${nicks[orgIdx]}`;
    return (farmCache[key] = { name, abbr: abbrFor(name), color: org.color, conf: org.conf, org: org.name });
  }
  const orgIdx = (name) => C.ORGS.findIndex((o) => o.name === name);
  const orgCopy = (o) => ({ name: o.name, abbr: o.abbr, color: o.color, conf: o.conf });

  C.Career = {
    LEVELS,
    farmTeam,
    FARM,
    clearFarmCache() { Object.keys(farmCache).forEach((k) => delete farmCache[k]); },

    // join a big-league organization and its farm system
    setOrg(career, org) {
      const i = orgIdx(org.name);
      career.org = orgCopy(C.ORGS[i]);
      career.affiliates = {};
      FARM.forEach((id) => { career.affiliates[id] = Object.assign({}, farmTeam(i, id)); });
      if (C.Career.isPro(career)) career.team = career.level === 'MLB' ? Object.assign({}, career.org) : Object.assign({}, career.affiliates[career.level]);
    },

    // a jersey number from 0 to 99 ('00' allowed); anything else gets a random reliever number
    jerseyNumber(n) {
      const t = String(n == null ? '' : n).trim();
      if (/^(\d|[0-9]\d)$/.test(t) && Number(t) <= 99) return t === '00' ? '00' : String(Number(t));
      return String([34, 38, 47, 49, 51, 54, 57, 58, 62, 99][Math.floor(Math.random() * 10)]);
    },
    isPro(career) { return career.level !== 'HS' && career.level !== 'COL'; },

    // a blank slate build is legal if it spends no more than its points
    blankBuild(spec) {
      const B = C.ARCHETYPES.blank;
      const a = Object.assign({}, B.attributes);
      let spent = 0;
      const want = (spec && spec.attributes) || {};
      for (const k in a) {
        const add = Math.max(0, Math.round(want[k] - a[k]) || 0);
        const cap = k === 'velocity' ? B.veloMax : B.attrMax - a[k];
        const n = Math.min(add, cap);
        spent += k === 'velocity' ? n * B.veloCost : n;
        a[k] += n;
      }
      if (spent > B.points) return null;
      const types = ((spec && spec.pitches) || []).filter((t, i, arr) => C.PITCH_TYPES[t] && arr.indexOf(t) === i).slice(0, 2);
      if (types.length < 2) return null;
      return { attributes: a, repertoire: types.map((type) => ({ type, rating: B.repertoire[0].rating })), spent };
    },

    create({ name, throws, archetype, seed, look, delivery, blank, country, number, settings }) {
      let arch = C.ARCHETYPES[archetype] || C.ARCHETYPES.power;
      if (arch.blank) arch = C.Career.blankBuild(blank) || C.ARCHETYPES.blank;
      const s = seed || Math.floor(Math.random() * 1e9);
      const rng = C.makeRng(s);
      const career = {
        v: 1,
        assetsV: 2,
        leagueV: 3,
        roleV: 1,
        seed: s,
        settings: C.Career.cleanSettings(settings),
        country: C.COUNTRIES.some((x) => x.id === country) ? country : 'USA',
        games: 0,
        pitcher: {
          name: (name || '').trim().slice(0, 24) || 'Rookie Closer',
          throws: throws === 'L' ? 'L' : 'R',
          number: C.Career.jerseyNumber(number),
          attributes: Object.assign({}, arch.attributes),
          repertoire: arch.repertoire.map((r) => Object.assign({}, r)),
          look: Object.assign({}, C.DEFAULT_LOOK, look || {}),
          // the submarine delivery belongs to the submariner, and he always throws it
          delivery: arch.delivery || (C.DELIVERIES[delivery] && !C.DELIVERIES[delivery].only ? delivery : 'three'),
        },
        seasons: [], // finished pro seasons
        archetype,
        age: C.START_AGE,
        hsYear: 1,      // freshman: one championship start a year
        stock: 0,       // draft stock from beating (or missing) expectations in college
        colYears: 0,
        school: null,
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
        years: [],      // one stat line per season, team and level (the back of the baseball card)
        events: [],
        next: null,
        peds: { cycle: 0, clear: 0, strikes: 0, banned: false, cycles: 0, injuries: 0 },
        rep: Object.assign({}, C.MEDIA.start), // fans, media, teammates (0-100)
        foes: {},       // hitters who remember you
        mediaQ: null,   // the reporter's question after the last game, if you haven't answered
      };
      C.Career.initPerks(career, archetype, blank);
      career.events.push({ g: 0, text: `Named closer for ${career.team.name}.` });
      C.Bullpen.apply(career);
      // 50 seasons of league history, played a little at a time until draft day
      career.history = C.Bullpen.historyStart(career);
      C.fillMoves(career.pitcher);
      return career;
    },
    // season length, league size and staff size, picked when the career starts
    cleanSettings(s) {
      const O = C.LEAGUE_OPTS, d = O.defaults;
      s = s || {};
      const games = O.games.some((x) => x.v === +s.games) ? +s.games : d.games;
      const teams = O.teams.some((x) => x.v === +s.teams) ? +s.teams : d.teams;
      const staff = C.BULLPEN.staffs[s.staff] ? s.staff : C.Bullpen.recommendedStaff(games);
      return { games, teams, staff };
    },

    level(career) { return LEVELS()[levelIdx(career.level)]; },

    // fill in fields added since a save was made (old saves used XP)
    migrate(career) {
      if (!career.settings) career.settings = C.Career.cleanSettings(null);
      C.Bullpen.apply(career);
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
      if (!career.perkTrack) C.Career.initPerks(career, career.archetype);
      // high school became one championship start a year: an old high schooler is a senior
      if (career.level === 'HS' && !career.hsYear) { career.hsYear = C.HS_YEARS; career.levelGames = 0; career.next = null; }
      // an old bug pushed everyone toward Wild Thing for missing spots, even with no walks: undo it
      if (!career.paintFix) {
        career.paintFix = 1;
        const arch = C.ARCHETYPES[career.archetype] || {};
        const startBad = arch.blank || (arch.perks && arch.perks.bad === 'paint');
        if (!startBad && career.perkTrack && career.perkTrack.paint < 0) {
          const had = career.perkState && career.perkState.paint === 'bad';
          career.perkTrack.paint = 0;
          if (had) { career.perkState.paint = null; (career.events = career.events || []).push({ g: career.games || 0, text: 'Wild Thing removed: it came from a bug that counted missed spots as wildness, even with no walks.', big: true }); }
        }
      }
      if (!career.rep) career.rep = Object.assign({}, C.MEDIA.start);
      if (!career.foes) career.foes = {};
      if (C.Career.level(career).rounds) career.energy = 100; // amateurs always start fresh
      if ((career.leagueV || 1) < 2) {
        // 12-club league with real cities and fixed farm systems; Rookie ball added
        if (career.age == null) career.age = career.level === 'HS' ? C.START_AGE : career.level === 'COL' ? 19 : 22 + (career.seasons || []).length;
        if (career.stock == null) career.stock = 0;
        if (career.colYears == null) career.colYears = career.level === 'HS' ? 0 : 1;
        if (career.level === 'COL' && !career.school) career.school = { name: career.team.name, tier: 'mid' };
        if (career.org) {
          let i = orgIdx(career.org.name);
          if (i < 0) i = Math.max(0, C.OLD_ORGS.indexOf(career.org.name));
          const oldName = career.org.name;
          C.Career.setOrg(career, C.ORGS[i]);
          if (career.draft && career.draft.org === oldName) career.draft.org = career.org.name;
          const p = career.pending;
          if (p && p.type === 'fa') p.offers.forEach((o) => { let j = orgIdx(o.team.name); if (j < 0) j = Math.max(0, C.OLD_ORGS.indexOf(o.team.name)); o.team = orgCopy(C.ORGS[j]); });
        }
        if (career.season && career.season.teams && C.Career.isPro(career)) {
          const old = career.season;
          career.season = { year: old.year };
          C.Career.startSeason(career, Math.min(old.day || 0, C.MONEY.seasonGames - 1));
          Object.assign(career.season, { mySv: old.mySv || 0, myBs: old.myBs || 0, log: old.log || [], deadlineDone: old.deadlineDone });
          career.next = null;
        } else if (C.Career.isPro(career)) career.next = null;
        career.leagueV = 2;
      }
      if ((career.leagueV || 1) < 3) {
        // every Pro League club now plays in a real big-league city: rename the old clubs by position
        let j = JSON.stringify(career);
        C.ORGS_V2.forEach(([name, abbr], i) => {
          const o = C.ORGS[i];
          if (name === o.name) return;
          j = j.split(name).join(o.name).replace(new RegExp(`"(abbr|opp)":"${abbr}"`, 'g'), `"$1":"${o.abbr}"`);
        });
        const fresh = JSON.parse(j);
        Object.keys(career).forEach((k) => delete career[k]);
        Object.assign(career, fresh, { leagueV: 3 });
        career.next = null; // the renamed clubs bring new lineups
      }
      if ((career.roleV || 0) < 1) {
        // bullpen roles: an established Pro League closer keeps the job, everyone else gets a fresh depth chart
        career.roleV = 1;
        career.progress = 0;
        career.next = null;
        if (career.season && career.season.pending) career.season.pending = null;
        if (career.level === 'MLB') career.wasPro = true;
        if (C.Career.isPro(career) && career.team) {
          // you were the closer before roles existed: the front office and the manager both start there
          career.ot = Math.max(C.Bullpen.ot(career), career.level === 'MLB' ? 70 : 60);
          C.Bullpen.makePen(career, career.level === 'MLB' ? 80 : career.ot);
          {
            const me = C.Bullpen.me(career), pen = career.pen;
            const top = pen.arms.filter((p) => !p.me).reduce((m, p) => Math.max(m, p.tt), 0);
            me.tt = Math.max(career.level === 'MLB' ? 80 : 70, top + C.BULLPEN.incumbency + 1);
            pen.arms.sort((a, b) => b.tt - a.tt);
            C.Bullpen.assign(career);
          }
        }
        career.events.push({ g: career.games || 0, text: 'Bullpen roles are here: the manager now decides when you pitch.', big: true });
      }
      if (career.season && career.season.teams && career.season.teams.length !== C.ORGS.length && C.Career.isPro(career)) {
        career.season = { year: career.season.year }; C.Career.startSeason(career, 0);
      }
      if (!career.history) career.history = C.Bullpen.historyStart(career);
      if (C.Career.isPro(career) && career.history && !career.history.done) C.Bullpen.historyFinish(career);
      if (!career.years) C.Career.backfillYears(career); // year-by-year stats arrived in v85
      if (C.People) C.People.unpack(career); // saved packed (people.js)
      if (C.People && C.Career.isPro(career) && C.People.ensure(career)) {
        // the living league arrived in v89: a game already lined up gets the real nine too
        const n = career.next;
        if (n && !n.lineup && n.them && n.level === career.level && !n.wbc) { const real = C.People.lineup(career, n.them, n.hitterAdj); if (real) n.lineup = real; }
        // and since v90 the season's team strength comes from the rosters
        const sea = career.season;
        if (sea && !sea.realStr && sea.level === career.level && C.People.strengths(career, sea.teams, sea.level)) sea.realStr = true;
      }
      if (C.Goals && career.season && career.season.teams) C.Goals.start(career); // season goals arrived in v94
      C.fillMoves(career.pitcher); // every pitch has its own Movement (v70)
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
      const learnable = C.Career.learnable(career);
      const canLearn = p.repertoire.length < C.MAX_PITCHES_IN_REPERTOIRE && learnable.length;
      // coaching gets pricier as a rating climbs
      const coachCost = (v) => Math.round(P.coach[lv] * Math.pow(1.06, Math.max(0, v - 40)) * (C.Story ? C.Story.coachPrice(career) : 1));
      const gymCost = (v, velo) => Math.round(P.gym[lv] * (velo ? 3 * Math.pow(1.25, Math.max(0, v - 88)) : Math.pow(1.06, Math.max(0, v - 40))));
      const opts = [
        { id: 'bullpen', label: 'Bullpen session', cost: 0, desc: 'Free. Work on one pitch: +1 grade, sometimes +2.', pick: 'pitch' },
        { id: 'film', label: 'Scout a hitter', cost: 0, desc: 'Free. Watch film on one hitter in the next lineup: his hot and cold zones, what he hits, what he misses, his approach and his ratings.', pick: 'hitter',
          hitters: C.Career.nextLineup(career) },
...(C.Career.level(career).rounds ? [] : [{ id: 'rest', label: 'Ice bath', cost: 0, desc: `Free. Your arm is back to 100% energy for the next game (now ${Math.round(C.Career.energy(career))}%), and half the injury risk on a steroid cycle.` }]),
        { id: 'coach', label: 'Pitching coach', cost: null, desc: '+2 to control or composure, +2 to one pitch\'s movement, or +3 to a pitch grade. Costs more the better you get.', pick: 'coach',
          costs: Object.assign({ control: coachCost(p.attributes.control), composure: coachCost(p.attributes.composure) },
            Object.fromEntries(p.repertoire.map((r) => ['pitch:' + r.type, coachCost(r.rating)])),
            Object.fromEntries(p.repertoire.map((r) => ['move:' + r.type, coachCost(C.pitchMove(p, r.type))]))) },
        { id: 'gym', label: 'Strength trainer', cost: null, desc: `+2 stamina, or velocity work: a ${Math.round(C.Career.veloChance(p.attributes.velocity, 1) * 100)}% chance at +1 mph (lower the harder you throw). A miss fills your velocity bar (now ${career.veloBar || 0}%) by ${C.Career.veloFill(p.attributes.velocity, 1)}%, and a full bar is a guaranteed +1 mph.`, pick: 'gym', veloBar: career.veloBar || 0,
          costs: { stamina: gymCost(p.attributes.stamina), velocity: gymCost(p.attributes.velocity, true) } },
      ];
      const RP = C.Career.rep(career), MD = C.MEDIA;
      opts.push({ id: 'fans', label: 'Sign autographs', cost: 0, desc: `Free. Fans +${MD.autographs.fans} (now ${RP.fans}).` });
      opts.push({ id: 'dinner', label: 'Pick up the team dinner', cost: MD.dinner.price[lv] || 0, desc: `Teammates +${MD.dinner.chem} (now ${RP.chem}). Good chemistry steadies your composure.` });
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
        if (key.startsWith('move:')) {
          const r = p.repertoire.find((x) => x.type === key.slice(5));
          if (!r) return false;
          r.move = Math.min(99, C.pitchMove(p, r.type) + n);
          return `${C.PITCH_TYPES[r.type].name} movement +${n} (now ${r.move})`;
        }
        const info = C.ATTRIBUTES[key];
        if (p.attributes[key] >= info.max) return false;
        p.attributes[key] = Math.min(info.max, p.attributes[key] + n);
        return `${info.label} +${n} (now ${p.attributes[key]})`;
      };
      let text = null;
      const cat = C.Career.staffFx(career, 'catcher');
      if (id === 'bullpen') {
        // a private catcher adds a little, but a free session never out-earns a paid coaching one
        text = bump('pitch:' + choice, (rng() < 0.4 ? 2 : 1) + (cat && rng() < cat.extra ? 1 : 0));
        if (text && cat && cat.control && p.attributes.control < 75 && rng() < cat.control) text += ', ' + bump('control', 1);
      } else if (id === 'film') {
        const h = (C.Career.nextLineup(career) || []).find((b) => b.id === choice);
        if (!h) return null;
        career.scout = career.scout || {};
        career.scout[h.id] = C.allScoutKeys();
        text = `Full scouting report on ${h.name} (${h.pos}, batting ${C.ordinal(h.slot)}).`;
      } else if (id === 'fans') {
        const fx = C.Career.bumpRep(career, C.MEDIA.autographs);
        text = `An hour signing along the rail. ${C.Career.fxText(fx) || 'The fans already love you.'}.`;
      } else if (id === 'dinner') {
        const fx = C.Career.bumpRep(career, { chem: C.MEDIA.dinner.chem });
        text = `Steaks on you. ${C.Career.fxText(fx) || 'The guys already love you.'}.`;
      } else if (id === 'rest') {
        career.prep = Object.assign({ rested: true }, C.OFFDAY.prep.rest);
        career.energy = 100;
        text = 'Ice bath and a long sleep. Your arm is at 100%.';
      } else if (id === 'coach') {
        text = bump(choice, choice.startsWith('pitch:') ? 3 : 2);
        if (C.Story) { const co = C.Story.coach(career); if (co) C.Story.bump(career, co.key, C.STORY.bond.coachSession); }
      } else if (id === 'gym') {
        if (choice === 'velocity') {
          text = C.Career.addVelo(career, 1);
        } else text = bump('stamina', 2);
      } else if (id === 'learn') {
        if (!career.learning) {
          if (!C.PITCH_TYPES[choice] || p.repertoire.some((r) => r.type === choice)) return null;
          career.learning = { type: choice, sessions: 0 };
        }
        career.learning.sessions++;
        const t = career.learning.type;
        if (career.learning.sessions >= C.OFFDAY.learnSessions) {
          p.repertoire.push({ type: t, rating: C.OFFDAY.newPitchRating, move: C.PITCH_MOVE.learn });
          career.learning = null;
          career.events.push({ g: career.games, text: `Added a ${C.PITCH_TYPES[t].name.toLowerCase()}.`, big: true });
          text = `New pitch: ${C.PITCH_TYPES[t].name}!`;
        } else text = `${C.PITCH_TYPES[t].name} lesson ${career.learning.sessions} of ${C.OFFDAY.learnSessions}.`;
      }
      if (text === false || text == null) return null;
      const lab = C.Career.staffFx(career, 'lab');
      if (lab && ['bullpen', 'coach', 'gym'].includes(id) && !(id === 'gym' && choice === 'velocity') && rng() < lab.extra) {
        const key = id === 'bullpen' ? 'pitch:' + choice : id === 'gym' ? 'stamina' : choice;
        const more = bump(key, 1);
        if (more) text += `. Lab work: ${more}`;
      }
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
        if (C.Story) C.Story.agent(career); // your agent gets a name (story.js)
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
      const oldFans = kind === 'car' ? (list[career.car || 0] || {}).fans || 0 : 0;
      career[kind] = tier;
      if (kind === 'car') {
        career.carValue = price;
        // a nicer ride gets noticed right away (half its pull, once); a cheaper one loses it
        const r = C.Career.rep(career);
        r.fans = Math.max(0, Math.min(100, r.fans + Math.round(((list[tier].fans || 0) - oldFans) / 2)));
      }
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
    pedTier(career) { return C.PEDS.tiers[C.Career.peds(career).tier] || C.PEDS.tiers.test; },
    pedPrice(career, tier) { return Math.round((C.PEDS.price[career.level] || 0) * C.PEDS.tiers[tier].mult); },
    // chance of a positive test per game with this tier at this level
    pedTestRate(career, tier, clearing) {
      const T = C.PEDS.tiers[tier] || C.PEDS.tiers.test;
      const base = C.PEDS.testRate[career.level] || 0;
      if (!base) return 0;
      const r = T.abs != null ? T.abs : base * T.test;
      return clearing ? r * C.PEDS.clearTestMult : r;
    },
    startCycle(career, tier) {
      tier = C.PEDS.tiers[tier] ? tier : 'test';
      if (!C.Career.canJuice(career)) return false;
      const price = C.Career.pedPrice(career, tier);
      if (career.cash < price) return false;
      career.cash -= price;
      const pd = C.Career.peds(career);
      pd.cycle = C.PEDS.games;
      pd.clear = 0;
      pd.cycles++;
      pd.tier = tier;
      career.events.push({ g: career.games, text: `Started a ${C.PEDS.tiers[tier].name} cycle.` });
      return true;
    },

    /* ----- training investments ----- */
    staffTier(career, kind) { return (career.staff && career.staff[kind]) || 0; },
    staffFx(career, kind) {
      const t = C.Career.staffTier(career, kind);
      return t ? C.STAFF[kind].tiers[t - 1] : null;
    },
    buyStaff(career, kind) {
      const S = C.STAFF[kind];
      if (!S) return false;
      const t = C.Career.staffTier(career, kind);
      const next = S.tiers[t];
      if (!next || career.cash < next.price) return false;
      career.cash -= next.price;
      career.staff = Object.assign({}, career.staff, { [kind]: t + 1 });
      career.spentTraining = (career.spentTraining || 0) + next.price;
      career.events.push({ g: career.games, text: `Invested ${C.Career.money(next.price)}: ${next.name}.`, big: next.price >= 1000000 });
      return true;
    },
    // Velocity: every strength session has a chance at +1 mph (lower the harder you throw),
    // and a miss still fills a bar. A full bar guarantees the +1, so bad luck can't last forever.
    veloBase(v) { return v < 90 ? 75 : v < 93 ? 55 : v < 97 ? 35 : v < 100 ? 18 : 7; },
    veloChance(v, mult) { return Math.min(0.95, (C.Career.veloBase(v) / 100) * (mult || 1)); },
    veloFill(v, mult) { return Math.max(2, Math.round((C.Career.veloBase(v) / 2) * (mult || 1))); },
    addVelo(career, mult) {
      const a = career.pitcher.attributes;
      if (a.velocity >= C.ATTRIBUTES.velocity.max) return 'Already at max velocity';
      const v = a.velocity;
      const rng = C.makeRng(career.seed * 29 + career.games * 53 + (career.veloBar || 0) * 7 + v);
      const hit = rng() < C.Career.veloChance(v, mult);
      if (!hit) career.veloBar = Math.min(100, (career.veloBar || 0) + C.Career.veloFill(v, mult));
      if (hit || career.veloBar >= 100) {
        const pity = !hit;
        career.veloBar = 0;
        a.velocity++;
        career.events.push({ g: career.games, text: pity ? `The work finally paid off: +1 mph (now ${a.velocity}).` : `+1 mph in the weight room (now ${a.velocity}).`, big: true });
        return `+1 mph${pity ? ' (velocity bar full)' : ''}! Now ${a.velocity}`;
      }
      return `No extra velocity this time, but your velocity bar is at ${career.veloBar}%`;
    },
    // some builds are locked to their pitches (the Flamethrower throws one pitch, on purpose)
    pitchLocked(career) { return !!(C.ARCHETYPES[career.archetype] || {}).pitchLock; },
    learnable(career) {
      if (C.Career.pitchLocked(career)) return [];
      const p = career.pitcher;
      return Object.keys(C.PITCH_TYPES).filter((t) => !p.repertoire.some((r) => r.type === t));
    },
    // the offseason pitch lab: [{from, to, how}] for each pitch you could reshape
    reshapes(career) {
      if (C.Career.pitchLocked(career)) return [];
      const p = career.pitcher, L = C.PITCH_LAB;
      const out = [];
      p.repertoire.forEach((r) => (L.reshape[r.type] || []).forEach((t) => {
        if (!p.repertoire.some((x) => x.type === t)) out.push({ from: r.type, to: t, how: L.how[r.type + '>' + t] || '' });
      }));
      return out;
    },
    offseasonPrice(career, tier) {
      const o = career.offseason;
      const T = C.OFFSEASON.tiers.find((t) => t.id === tier);
      return o && T ? Math.round((C.OFFSEASON.price[o.level] || 0) * T.mult) : null;
    },
    // one offseason program: choice is an attribute key or 'pitch:XX'
    doOffseason(career, tier, choice) {
      const o = career.offseason;
      const T = C.OFFSEASON.tiers.find((t) => t.id === tier);
      if (!o || o.done || !T) return null;
      const price = C.Career.offseasonPrice(career, tier);
      if (career.cash < price) return null;
      const p = career.pitcher, a = p.attributes, cap = C.OFFSEASON.cap;
      const got = [];
      const L = C.PITCH_LAB;
      if (choice && choice.startsWith('learn:')) {
        // a winter learning a new pitch: it starts rough, and the better the program the better it starts
        const t = choice.slice(6);
        if (!C.Career.learnable(career).includes(t) || p.repertoire.length >= C.MAX_PITCHES_IN_REPERTOIRE) return null;
        p.repertoire.push({ type: t, rating: L.start[tier], move: C.PITCH_MOVE.learn });
        if (career.learning && career.learning.type === t) career.learning = null;
        got.push(`learned a ${C.PITCH_TYPES[t].name.toLowerCase()} (${L.start[tier]} grade)`);
      } else if (choice && choice.startsWith('shape:')) {
        // reshape a pitch you have into a related one, keeping most of its grade
        const [from, to] = choice.slice(6).split('>');
        if (!C.Career.reshapes(career).some((x) => x.from === from && x.to === to)) return null;
        const r = p.repertoire.find((x) => x.type === from);
        const was = r.rating;
        r.type = to;
        r.rating = Math.max(30, Math.round(was * L.keep[tier]));
        if (career.learning && career.learning.type === to) career.learning = null;
        got.push(`reshaped the ${C.PITCH_TYPES[from].name.toLowerCase()} into a ${C.PITCH_TYPES[to].name.toLowerCase()} (${was} → ${r.rating})`);
      } else if (choice && choice.startsWith('pitch:')) {
        const r = p.repertoire.find((x) => x.type === choice.slice(6));
        if (!r) return null;
        const n = Math.max(0, Math.min(T.gain + 1, cap - r.rating));
        r.rating += n;
        got.push(`${C.PITCH_TYPES[r.type].name} +${n}`);
      } else if (choice && choice.startsWith('move:')) {
        const r = p.repertoire.find((x) => x.type === choice.slice(5));
        if (!r) return null;
        const cur = C.pitchMove(p, r.type), n = Math.max(0, Math.min(T.gain, cap - cur));
        r.move = cur + n;
        got.push(`${C.PITCH_TYPES[r.type].name} movement +${n}`);
      } else {
        if (!['control', 'composure', 'stamina'].includes(choice)) return null;
        const n = Math.max(0, Math.min(T.gain, cap - a[choice]));
        a[choice] += n;
        got.push(`${C.attrLabel(choice)} +${n}`);
      }
      if (T.stamina && a.stamina < cap) { const n = Math.min(T.stamina, cap - a.stamina); a.stamina += n; got.push(`stamina +${n}`); }
      if (T.grades) { p.repertoire.forEach((r) => { if (r.rating < cap) r.rating++; }); got.push('every pitch +1'); }
      if (T.velo) {
        const v = a.velocity;
        got.push(C.Career.addVelo(career, T.velo).replace(/^No extra/, 'no extra'));
      }
      career.cash -= price;
      o.done = { tier: T.name, text: got.join(', '), price };
      career.events.push({ g: career.games, text: `Offseason: ${T.name} (${got.join(', ')}).`, big: tier !== 'home' });
      return o.done;
    },
    canCamp(career) {
      const yr = career.season ? career.season.year : career.games;
      return career.campYear !== yr;
    },
    // a winter camp: once a season
    doCamp(career) {
      if (!C.Career.canCamp(career) || career.cash < C.CAMP.price) return null;
      const K = C.CAMP, p = career.pitcher, a = p.attributes;
      const rng = C.makeRng(career.seed * 13 + career.games * 71 + 5);
      career.cash -= K.price;
      career.spentTraining = (career.spentTraining || 0) + K.price;
      career.campYear = career.season ? career.season.year : career.games;
      const got = [];
      if (a.stamina < K.cap) { a.stamina = Math.min(K.cap, a.stamina + K.stamina); got.push(`stamina +${K.stamina}`); }
      const v = a.velocity;
      got.push(C.Career.addVelo(career, K.veloChance).replace(/^No extra/, 'no extra'));
      p.repertoire.forEach((r) => { if (r.rating < K.cap) r.rating = Math.min(K.cap, r.rating + K.gradeAll); });
      got.push(`every pitch +${K.gradeAll} (up to ${K.cap})`);
      const text = `Elite training camp: ${got.join(', ')}.`;
      career.events.push({ g: career.games, text, big: true });
      return text;
    },
    // the coaching staff works with you after every game
    staffWork(career) {
      const fx = C.Career.staffFx(career, 'staff');
      if (!fx) return null;
      const rng = C.makeRng(career.seed * 17 + career.games * 53 + 3);
      if (rng() >= fx.chance) return null;
      const p = career.pitcher;
      const cands = ['control', 'composure', 'stamina'].map((k) => ({ k, v: p.attributes[k] }))
        .concat(p.repertoire.map((r) => ({ k: 'pitch:' + r.type, v: r.rating })))
        .concat(p.repertoire.map((r) => ({ k: 'move:' + r.type, v: C.pitchMove(p, r.type) }))).filter((x) => x.v < fx.cap);
      if (!cands.length) return null;
      cands.sort((x, y) => x.v - y.v);
      const w = cands[0];
      if (w.k.startsWith('move:')) { const r = p.repertoire.find((x) => x.type === w.k.slice(5)); r.move = C.pitchMove(p, r.type) + 1; return `Your coaching staff worked on your ${C.PITCH_TYPES[r.type].name.toLowerCase()}'s movement (+1, now ${r.move}).`; }
      if (w.k.startsWith('pitch:')) { const r = p.repertoire.find((x) => x.type === w.k.slice(6)); r.rating++; return `Your coaching staff sharpened your ${C.PITCH_TYPES[r.type].name.toLowerCase()} (+1, now ${r.rating}).`; }
      p.attributes[w.k]++;
      return `Your coaching staff worked on your ${C.attrLabel(w.k).toLowerCase()} (+1, now ${p.attributes[w.k]}).`;
    },
    energy(career) { return career.energy == null ? 100 : career.energy; },

    // the pitcher who actually takes the mound, with any boost applied
    gamePitcher(career) {
      const p = JSON.parse(JSON.stringify(career.pitcher));
      const tired = Math.round((100 - C.Career.energy(career)) * C.ARM.staminaPerEnergy);
      if (tired > 0) p.attributes.stamina = clamp(p.attributes.stamina - tired, 1, 99);
      p.energy = Math.round(C.Career.energy(career));
      p.perks = C.Career.perks(career);
      // still feeling the last injury for a few games after coming back
      if (career.nag && career.nag.games > 0 && !(career.il > 0)) {
        for (const k of ['velocity', 'control', 'movement', 'composure', 'stamina']) {
          if (career.nag[k]) C.adjustRating(p, k, career.nag[k]);
        }
      }
      // the clubhouse and the crowd get in your head, for better or worse
      const rc = C.Career.repComposure(career);
      if (rc.total) p.attributes.composure = clamp(p.attributes.composure + rc.total, C.ATTRIBUTES.composure.min, C.ATTRIBUTES.composure.max);
      if (career.prep) {
        for (const k in career.prep) if (C.ATTRIBUTES[k] || k === 'movement') C.adjustRating(p, k, career.prep[k]);
      }
      if (C.Career.peds(career).cycle > 0) {
        const B = C.Career.pedTier(career).boost;
        for (const k in B) C.adjustRating(p, k, B[k], k === 'velocity' ? 3 : 0);
      }
      if (C.Gear) C.Gear.apply(career, p); // glove and cleats (goals.js)
      return p;
    },

    // your signature move, unless you turned them off (new-career option, or the profile)
    sigOf(career) { return career.sigMoves === false ? null : (C.SIG && C.SIG.byArch[career.archetype]) || null; },

    // The save situation for the next game. Stored so a reload shows the same one.
    nextGame(career) {
      if (career.pending || career.retired) return null;
      if (career.next) return career.next;
      if (career.wbcCheck) C.Career.wbcSelect(career);
      if (career.wbc && !career.wbc.over) {
        // knocked out in games you didn't pitch: the season picks up where it was
        const w = C.Career.wbcGame(career);
        if (w) return w;
      }
      const rng = C.makeRng(career.seed + career.games * 7919 + 1);
      const lv = C.Career.level(career);
      const r = rng();
      let lead, bases = [false, false, false], outs = 0;
      if (r < 0.55) lead = pick(rng, [1, 1, 2, 2, 3]);
      else if (r < 0.75) { lead = pick(rng, [2, 3]); bases = [true, false, false]; outs = pick(rng, [0, 1]); }
      else if (r < 0.88) { lead = pick(rng, [1, 2]); bases = [rng() < 0.5, true, false]; outs = 1; }
      else if (r < 0.96) { lead = 4; bases = [true, true, false]; outs = pick(rng, [1, 2]); }
      else { lead = 5; bases = [true, true, true]; outs = 2; }
      const tier = lv.id === 'COL' && career.school ? C.COLLEGE_TIERS[career.school.tier] : null;
      if (tier) lead = Math.max(1, lead + tier.lead);
      // an underdog never has a cushion: always one run, and sometimes the coach wants two innings
      let twoInn = false;
      if (tier && tier.fixedLead) {
        lead = tier.fixedLead;
        if (rng() < (tier.twoInning || 0)) { twoInn = true; bases = [false, false, false]; outs = 0; }
      }
      const runnersOn = bases.filter(Boolean).length;
      if (!C.isSaveSituation(lead, runnersOn)) lead = 3;

      let them, pause = null;
      if (lv.id === 'HS') {
        // high school: you start the state championship game
        them = makeTeam(rng, 'hs', [career.team]);
        career.next = {
          round: 'State Championship', start: true, hsYear: career.hsYear || 1, level: 'HS', neutral: true, seasonFrac: 0.15,
          seed: career.seed + career.games * 104729 + 17,
          innings: lv.innings, hitterAdj: lv.hitterAdj, levelBar: lv.bar || 0,
          us: Object.assign({}, career.team), them: { name: them.name, abbr: them.abbr, color: them.color },
          rosterKey: [career.seed, lv.id, them.name].join('|'),
        };
        career.next.sig = C.Career.sigOf(career);
        return career.next;
      }
      else if (lv.id === 'COL') them = makeTeam(rng, 'col', [career.team]);
      else {
        // pro ball: play the schedule out until the closer gets the call
        C.Career.simToSave(career);
        if (career.pending) return null;
        const sea = career.season;
        them = sea.teams.find((t) => t.name === sea.pending.opp);
        pause = sea.pending.sim && sea.pending.sim.pause;
        if (pause) { lead = pause.lead; bases = pause.bases.slice(); outs = pause.outs; }
      }
      const sea = lv.rounds ? null : career.season;
      // the arm comes back a bit on the days in between
      if (lv.rounds) career.energy = 100; // pro arms recover day by day in simDay

      career.next = {
        round: lv.rounds ? lv.rounds[career.levelGames] : sea && sea.pending && sea.pending.playoff ? C.Career.seriesLabel(sea) : null,
        // the park (home or away) and the time of year, for the weather
        level: lv.id,
        seasonFrac: sea ? (sea.pending && sea.pending.playoff ? 1.05 : sea.day / C.MONEY.seasonGames) : 0.25,
        seed: career.seed + career.games * 104729 + 17,
        lead, bases, outs,
        theirRuns: pause ? pause.them : pick(rng, [0, 1, 1, 2, 2, 3, 3, 4, 5]),
        innings: lv.innings,
        // pro ball: the inning the manager calls you in, and what happened before it
        inning: pause ? pause.inning : twoInn ? lv.innings - 1 : null,
        multi: twoInn,
        batterIdx: pause ? pause.batterIdx : null,
        lineScore: pause ? pause.ls : null,
        sim: !!pause,
        // a simulated game you come into: pitch it in the park (and weather) the sim used
        venueEnv: sea && sea.pending && sea.pending.sim ? sea.pending.sim.venue || null : null,
        role: pause ? pause.role : null,
        want: pause ? pause.want : null,
        // middle and long men brought in mid-inning stay out for the next inning too
        reliefTwo: !!pause && (pause.role === 'MID' || pause.role === 'LR') && pause.outs > 0,
        hitterAdj: lv.hitterAdj + (sea && !sea.realStr ? Math.round((them.str - 50) * 0.3) : 0) + (tier ? tier.opp : 0),
        levelBar: lv.bar || 0,
        day: sea && !(sea.pending && sea.pending.playoff) ? sea.day + 1 : null,
        us: Object.assign({}, career.team),
        them: { name: them.name, abbr: them.abbr, color: them.color },
        // same team, same level, same nine hitters (and the same scouting report)
        rosterKey: [career.seed, lv.id, them.name].join('|'),
      };
      // pro ball: the real nine from the living league, who age and move (people.js)
      if (C.People && C.Career.isPro(career)) {
        const real = C.People.lineup(career, them, career.next.hitterAdj);
        if (real) career.next.lineup = real;
      }
      // a catcher you trust, and a story outing waiting for this game (story.js)
      if (C.Story && C.Career.isPro(career)) {
        career.next.signBonus = Math.round(C.Story.signBonus(career) * 1000) / 1000;
        C.Story.attach(career, career.next);
        if (pause && pause.noHit && pause.inning >= 9 && !career.next.story) C.Story.noHitter(career, career.next, pause);
      }
      career.next.sig = C.Career.sigOf(career); // signature move (engine C.useSig)
      return career.next;
    },

    // the nine you'll face next game, built the same way the game builds them
    nextLineup(career) {
      const n = career.next;
      if (n && n.lineup) return n.lineup.map((b) => Object.assign({}, b));
      return n && n.rosterKey ? C.teamLineup(n.rosterKey, n.hitterAdj) : null;
    },

    // a club's nine at your level, for the standings roster view
    rosterFor(career, team) {
      const lv = C.Career.level(career);
      const key = [career.seed, lv.id, team.name].join('|');
      const adj = lv.hitterAdj + (career.season && career.season.realStr ? 0 : Math.round(((team.str || 50) - 50) * 0.3));
      const real = C.People && C.Career.isPro(career) ? C.People.lineup(career, team, adj) : null;
      return real || C.teamLineup(key, adj);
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
      const clubs = lv.id === 'MLB' ? C.ORGS : C.ORGS.map((o, i) => farmTeam(i, lv.id));
      const g = () => { let u = 0; for (let i = 0; i < 6; i++) u += rng(); return u - 3; };
      const teams = clubs.map((t) => ({
        name: t.name, abbr: t.abbr, color: t.color, conf: t.conf, org: t.org || null, me: t.name === career.team.name,
        str: Math.round(clamp(50 + g() * 7, 34, 66)), w: 0, l: 0,
      }));
      if (!teams.some((t) => t.me)) teams[0].me = true; // shouldn't happen
      // pro ball: strength comes from the real rosters (people.js); the real nine already carry it,
      // so their games get no extra strength adjustment
      const realStr = !!(C.People && C.People.strengths(career, teams, lv.id));
      career.season = { level: lv.id, year, day: 0, teams, log: [], payDue: 0, payDays: 0, pending: null, mySv: 0, myBs: 0, realStr };
      // joining mid-season: everyone already has a record
      // (you weren't there yet: no pay, and injured-list or suspension days don't tick)
      career.season.catchup = true;
      for (let d = 0; d < (day || 0); d++) C.Career.simDay(career, false);
      delete career.season.catchup;
      if (C.Goals) C.Goals.start(career); // this year's goals (goals.js)
      return career.season;
    },

    ageGrowth(age) {
      const T = C.AGE_CURVE;
      for (const row of T) if (age <= row.upTo) return row.change;
      return {};
    },

    // overall rating shown in the standings
    teamOvr: (t) => Math.round(t.str + 25),

    // Simulates one day. Every game is played out batter by batter (C.Sim). When mine is true
    // and the manager calls your number, your game pauses there and is returned for you to pitch.
    simDay(career, mine) {
      const s = career.season;
      const rng = C.makeRng(career.seed + s.year * 4241 + s.day * 613 + levelIdx(s.level) * 7);
      const order = s.teams.slice().sort(() => rng() - 0.5);
      const meIdx = order.findIndex((t) => t.me);
      // my opponent first, then pair the rest
      const me = order.splice(meIdx, 1)[0];
      const opp = order.splice(Math.floor(rng() * order.length), 1)[0];
      const frac = s.day / C.MONEY.seasonGames;
      const venue = (home, away, seed, frac2) => (C.Parks ? C.Parks.forGame({ us: home, them: away, venue: 'us', level: s.level, seed, seasonFrac: frac2 }) : null);
      for (let i = 0; i + 1 < order.length; i += 2) {
        const [h, a] = C.Sim.quickGame(rng, order[i], order[i + 1], venue(order[i], order[i + 1], (career.seed + s.day * 977 + i * 131) >>> 0, frac));
        (h > a ? order[i] : order[i + 1]).w++; (h > a ? order[i + 1] : order[i]).l++;
      }
      if (order.length % 2) { const t = order[order.length - 1]; if (rng() < 0.5) t.w++; else t.l++; } // odd league: the extra club plays a team from the other league
      // my team's game, with the real bullpen
      C.Bullpen.pen(career);
      C.Bullpen.tick(career);
      const day = C.Career.simDayIdx(s);
      const ctx = C.Bullpen.ctx(career, opp, day, (career.seed * 31 + day * 7919) >>> 0);
      // home or away, and the weather: the same park your inning is pitched in
      if (C.Parks) ctx.venue = C.Parks.forGame({ us: me, them: opp, level: s.level, seed: ctx.seed, seasonFrac: frac });
      const meArm = C.Bullpen.me(career);
      if (!mine || s.catchup) meArm.out = true;
      const st = C.Sim.start(ctx);
      meArm.out = false;
      if (st.pause) {
        s.pending = { opp: opp.name, sim: st };
        return s.pending;
      }
      C.Career.teamGameDone(career, st, opp.name, null);
      return null;
    },
    simDayIdx(s) { return (s.year || 1) * 400 + (s.post ? C.MONEY.seasonGames + (s.post.day || 0) : s.day); },

    // your team's game is final: standings, the bullpen's day, the schedule moves on.
    // x = the playoff series it counts in (null in the regular season)
    teamGameDone(career, st, oppName, x) {
      const s = career.season;
      const me = s.teams.find((t) => t.me), opp = s.teams.find((t) => t.name === oppName);
      const mine = st.apps.find((a) => a.mine);
      const won = st.us > st.them;
      const score = [st.us, st.them].sort((a, b) => b - a);
      const change = C.Bullpen.afterGame(career, st);
      if (change) C.Career.roleChange(career, change);
      // you sat out: injured list, suspension, or a day of rest for the arm
      const hurt = !s.catchup && career.il > 0;
      const susp = !s.catchup && !hurt && career.suspended > 0;
      if (hurt) {
        career.il--;
        if (career.il === 0) { career.energy = 100; career.events.push({ g: career.games, text: 'Activated off the injured list.', big: true }); }
      } else if (susp) career.suspended--;
      // still feeling a past injury: every schedule day you're active counts toward shaking it off, pitched or not
      if (!s.catchup && !hurt && career.nag && career.nag.games > 0) { career.nag.games--; if (!career.nag.games) career.nag = null; }
      if (!mine && !s.catchup) C.Career.restDay(career, 1);
      if (!s.catchup && C.Gear) C.Gear.wear(career);
      if (x) {
        C.Career.seriesGame(career, x, (x.a === me.name) === won, () => 0.5);
        x.games[x.games.length - 1].score = score;
        s.post.lastMine = { day: s.day, opp: (opp || {}).abbr, won, score, note: x.name };
        return;
      }
      if (won) me.w++; else me.l++;
      if (opp) { if (won) opp.l++; else opp.w++; }
      const note = hurt ? 'IL' : susp ? 'suspended' : null;
      s.log.push({ day: s.day + 1, opp: (opp || {}).abbr, won, score, note, you: mine ? mine.kind || 'ND' : null });
      if (s.log.length > 12) s.log = s.log.slice(-12);
      if (!mine) C.Career.payDay(career, !susp); // the injured list still pays
      s.day++;
    },
    // a day without pitching: the arm comes back a little
    restDay(career, days) {
      const home = (C.ASSETS.house[career.house || 0] || {}).recovery || 1; // a better place to sleep
      const back = days * C.ARM.perDayOff * C.armPerk(C.Career.perks(career)).recovery * ((C.Career.staffFx(career, 'recovery') || {}).recovery || 1) * home * (C.Gear ? C.Gear.recoveryMult(career) : 1);
      career.energy = Math.min(100, C.Career.energy(career) + back);
    },
    // the manager moved you on the depth chart
    roleChange(career, ch) {
      // a call-up or send-down already told you your new role: no extra job news that day
      if (career.moveQuiet === career.games) return;
      const R = C.BULLPEN.roles;
      const order = ['LR', 'MID', 'SET', 'CL'];
      const up = order.indexOf(ch.to) > order.indexOf(ch.from);
      const text = up ? `The manager moves you up: ${R[ch.to].name.toLowerCase()} (was ${R[ch.from].name.toLowerCase()}).` : `You lose your spot: now ${R[ch.to].name.toLowerCase()} (was ${R[ch.from].name.toLowerCase()}).`;
      career.events.push({ g: career.games, text, big: true, bad: !up, role: true });
      C.Career.popup(career, { kind: 'role', from: ch.from, to: ch.to, up, team: Object.assign({}, career.team) });
    },

    // after you pitch your inning: the sim plays out the rest of the game and fills in the result
    resolveGame(career, game) {
      const s = career.season;
      const p = s && s.pending;
      if (!game.sim || !p || !p.sim || !p.sim.pause) return game.result;
      const st = p.sim;
      const opp = s.teams.find((t) => t.name === p.opp) || { str: 50 };
      const ctx = C.Bullpen.ctx(career, opp, st.day, 0);
      const pulled = game.outs < 3;
      const ls = { them: game.lineScore.them.concat([game.lineScore.them9 || 0]), us: game.lineScore.us.slice() };
      C.Sim.resume(st, ctx, { us: game.us.runs, them: game.them.runs, outs: game.outs, bases: game.bases.map(Boolean), pulled, line: game.line,
        ls, inning: game.innings, batterIdx: game.batterIdx, blew: !!game.blewIt, wentAhead: !!game.wentAhead });
      const ap = st.apps.find((a) => a.mine) || {};
      const won = st.us > st.them;
      const usN = game.us.name, themN = game.them.name;
      const fin = `${won ? usN + ' win' : themN + ' win'} ${Math.max(st.us, st.them)}-${Math.min(st.us, st.them)}`;
      const res = ap.res || '';
      const k = ap.kind || '';
      let headline, detail;
      const L = game.line, clean = L.r === 0 && !(L.h + L.bb + L.hbp);
      if (k === 'SV') { headline = 'SAVE!'; detail = `You slam the door. ${fin}.`; }
      else if (k === 'HLD') { headline = 'HOLD!'; detail = `You hand the lead to the next man. ${fin}.`; }
      else if (k === 'BS') { headline = /W/.test(res) ? 'Blown save, but you get the win' : /L/.test(res) ? 'Blown save, and the loss' : 'Blown save'; detail = `You let the lead slip. ${fin}.`; }
      else if (k === 'W') { headline = 'WIN!'; detail = `You keep it close and the bats pick you up. ${fin}.`; }
      else if (k === 'L') { headline = 'Loss'; detail = `They get to you. ${fin}.`; }
      else { headline = L.r === 0 ? (clean ? 'Clean inning' : 'Scoreless inning') : L.r >= 3 ? 'Rough outing' : 'Job done'; detail = `${L.r === 0 ? 'You keep them off the board.' : `${L.r} run${L.r > 1 ? 's' : ''} against you.`} ${fin}.`; }
      if (game.pulled === 'tired') detail = `You tell the pitching coach you're done. ` + detail;
      else if (game.pulled) detail = `${themN} take the lead, and the manager comes out to get the ball. ` + detail;
      game.result = { decision: res || 'ND', kind: k, headline, detail, teamWon: won, role: ap.role, final: { us: st.us, them: st.them, ls: st.ls } };
      game.simApp = { role: ap.role, kind: k, pulled: !!ap.pulled, o: Object.assign({}, ap.o), save: !!ap.save };
      game.us.runs = st.us; game.them.runs = st.them;
      // the scoreboard shows the whole game now
      const n = Math.max(st.ls.them.length, st.ls.us.length, game.innings);
      const col = (arr, i) => (arr[i] == null ? 0 : arr[i]);
      game.pitchedInning = game.innings;
      game.innings = n;
      game.lineScore = {
        them: Array.from({ length: n - 1 }, (_, i) => col(st.ls.them, i)), them9: col(st.ls.them, n - 1),
        us: Array.from({ length: n - 1 }, (_, i) => col(st.ls.us, i)), us9: st.ls.us[n - 1] == null ? 'X' : st.ls.us[n - 1],
      };
      return game.result;
    },

    // a day's salary goes into the next paycheck
    payDay(career, paid) {
      const s = career.season;
      const lv = C.Career.level(career);
      if (!paid || s.catchup) return;
      if (lv.id === 'MLB') career.mlb.days = (career.mlb.days || 0) + 1; // service time
      const amt = C.Career.dayPay(career);
      // paid every day, straight into your account
      s.payCut = (s.payCut || 0) + C.Career.earn(career, amt);
      s.payDue += amt;
      s.payDays++;
    },
    // your salary for one day on the schedule (Pro League contracts are prorated over the season)
    dayPay(career) {
      const lv = C.Career.level(career);
      if (lv.rounds) return 0;
      return lv.id === 'MLB'
        ? Math.round((career.mlb.salary || C.MONEY.mlbMin) / C.MONEY.seasonGames)
        : Math.round((C.MONEY.pay[lv.id] || 0) * C.MONEY.dayPayShare);
    },

    // Plays the schedule forward until your team has a save chance. Returns what happened on the way.
    simToSave(career) {
      let s = C.Career.ensureSeason(career);
      career.lastSim = { games: [], ends: [] };
      if (s.pending && s.pending.sim && s.pending.sim.pause) return career.lastSim; // a game is already waiting on you
      for (let guard = 0; guard < 400; guard++) {
        if (s.day >= C.MONEY.seasonGames) {
          // the top two in each conference go to the playoffs
          if (!s.post) C.Career.startPlayoffs(career);
          if (!s.post.done) {
            const n = C.Career.simPlayoffDay(career, true);
            if (n) break;
            if (s.post.lastMine) career.lastSim.games.push(s.post.lastMine);
            continue;
          }
          career.lastSim.ends.push(C.Career.finishSeason(career));
          C.Career.restDay(career, 3); // the offseason
          s = career.season;
          if (career.pending) return career.lastSim; // a contract decision comes first
          continue;
        }
        if (s.level === 'MLB' && !s.allStarDone && s.day >= C.MONEY.seasonGames / 2) {
          s.allStarDone = true;
          const as = C.Career.allStars(career);
          career.lastSim.allStar = as;
        }
        if (s.level === 'MLB' && !s.deadlineDone && s.day >= C.MONEY.tradeDeadline) {
          s.deadlineDone = true;
          const tr = C.Career.maybeTrade(career, 'deadline');
          if (tr) career.lastSim.trade = tr;
        }
        const n = C.Career.simDay(career, true);
        if (n) break;
        career.lastSim.games.push(s.log[s.log.length - 1]);
      }
      return career.lastSim;
    },

    /* ---------- perks ---------- */

    /* ---------- fans, media and teammates ---------- */

    rep(career) { return career.rep || (career.rep = Object.assign({}, C.MEDIA.start)); },
    // apply changes; returns the ones that actually moved
    bumpRep(career, fx, mult) {
      const r = C.Career.rep(career), done = {};
      for (const k of ['fans', 'media', 'chem']) {
        if (!fx || !fx[k]) continue;
        const before = r[k];
        const pm = C.Persona ? C.Persona.repMult(career, k, fx[k] * (mult || 1)) : 1; // Showman or Quiet Pro (persona.js)
        r[k] = clamp(Math.round(r[k] + fx[k] * (mult || 1) * pm), 0, 100);
        if (r[k] !== before) done[k] = r[k] - before;
      }
      return done;
    },
    addFx(a, b, mult) {
      for (const k in b) if (typeof b[k] === 'number') a[k] = (a[k] || 0) + b[k] * (mult || 1);
      return a;
    },
    repWord(k, v) {
      if (k === 'fans') return v >= 85 ? 'Fan favorite' : v >= 65 ? 'Fans like you' : v >= 36 ? 'Fans are neutral' : v >= 16 ? 'Fans are on you' : 'Booed every night';
      if (k === 'media') return v >= 85 ? 'Media darling' : v >= 65 ? 'Good press' : v >= 36 ? 'Mixed press' : v >= 16 ? 'Bad press' : 'Tabloid villain';
      return v >= 85 ? 'Team leader' : v >= 65 ? 'Well liked' : v >= 36 ? 'Fits in' : v >= 16 ? 'Some friction' : 'Clubhouse cancer';
    },
    // composure from chemistry and the home crowd
    repComposure(career) {
      const r = C.Career.rep(career), K = C.MEDIA.composure;
      const chem = Math.round((r.chem - 50) / K.chemPer);
      const fans = r.fans >= K.fansHi[2] ? K.fansHi[3] : r.fans >= K.fansHi[0] ? K.fansHi[1] : r.fans <= K.fansLo[2] ? K.fansLo[3] : r.fans <= K.fansLo[0] ? K.fansLo[1] : 0;
      return { chem, fans, total: chem + fans };
    },
    // endorsement money per game in pro ball
    endorsement(career) {
      const r = C.Career.rep(career), M = C.MEDIA;
      if (!C.Career.isPro(career)) return 0;
      const avg = (r.fans + r.media) / 2;
      if (avg <= M.endorseFloor) return 0;
      return Math.round((M.endorse[career.level] || 0) * Math.pow((avg - M.endorseFloor) / (100 - M.endorseFloor), 1.5) * (C.Persona ? C.Persona.endorseMult(career) : 1));
    },
    fxText(fx) {
      const L = C.MEDIA.label;
      return ['fans', 'media', 'chem'].filter((k) => fx[k]).map((k) => `${L[k]} ${fx[k] > 0 ? '+' : ''}${fx[k]}`).join(', ');
    },

    // the reporter's question after a game
    interview(career, ctx, foe) {
      const Q = C.MEDIA.questions[ctx];
      if (!Q) return null;
      const trash = foe ? (foe.mood === 'owns' ? 'He got lucky. It won\'t happen again.' : foe.mood === 'owned' ? 'I own him. Everybody knows it.' : 'He knows what\'s coming and he still can\'t hit it.') : '';
      const mph = career.veloAsk ? career.veloAsk.mph : 3;
      const fill = (t) => t.replace('{name}', foe ? foe.name : '').replace('{trash}', trash).replace('{mph}', `${mph} mph`);
      career.mediaQ = { ctx, q: fill(Q.q), a: Q.a.map(([tone, text]) => ({ tone, text: fill(text) })), outlet: C.MEDIA.outlet[career.level] || 'reporters', foe: foe ? foe.id : null, g: career.games };
      return career.mediaQ;
    },
    answerMedia(career, i) {
      const q = career.mediaQ;
      if (!q || !q.a[i]) return null;
      const a = q.a[i];
      const T = C.MEDIA.tones[a.tone] || {};
      if (C.Persona) C.Persona.tone(career, a.tone); // what you say is who you become (persona.js)
      const fx = C.Career.bumpRep(career, T);
      const f = q.foe && career.foes[q.foe];
      let extra = '';
      if (T.talk) career.talked = true;
      if (T.fire && f) { f.talk = C.RIVAL.fireGames; f.why = 'talk'; extra = ` ${f.name} will hear about that.`; }
      if (a.tone === 'respect' && f) { f.talk = 0; extra = ` Whatever was between you and ${f.name} cools off.`; }
      career.mediaQ = null;
      const res = { said: a.text, fx, text: (C.Career.fxText(fx) || 'Nobody reads much into it.') + '.' + extra + (T.talk ? ' You talked big: now back it up.' : '') };
      career.mediaLast = res;
      return res;
    },

    /* ---------- rivalries ---------- */

    foeMood(f) {
      const R = C.RIVAL;
      const ab = f.pa - f.bb - f.hbp;
      let mood = null;
      if (f.pa >= R.minPa) {
        if ((f.hr >= R.ownsHr && f.hr / f.pa >= R.ownsHrRate) || (f.h >= R.ownsHits && ab > 0 && f.h / ab >= R.ownsAvg)) mood = 'owns';
        else if (f.k >= R.ownedK && ab > 0 && f.h / ab <= R.ownedAvg) mood = 'owned';
      }
      const tot = Object.values(f.types || {}).reduce((a, b) => a + b, 0);
      let sits = null;
      if (tot >= R.sitsMin) {
        const top = Object.keys(f.types).sort((a, b) => f.types[b] - f.types[a])[0];
        if (f.types[top] / tot >= R.sitsShare) sits = top;
      }
      return { mood, sits, fired: (f.talk || 0) > 0 };
    },
    // how well he remembers your stuff, by pitch group: a little per pitch seen, fading with time
    foeFam(career, f) {
      const RD = C.TUNING.read;
      const fade = Math.exp(-Math.max(0, (career.games || 0) - (f.last || 0)) / RD.careerFade);
      const fam = {};
      let any = false;
      for (const t in f.types || {}) {
        const g = C.groupOf(t);
        if (!g) continue;
        fam[g] = Math.min(RD.careerMax, (fam[g] || 0) + f.types[t] * RD.careerPer * fade);
        any = any || fam[g] > 0.005;
      }
      return any ? fam : null;
    },
    isRival(f) { const m = C.Career.foeMood(f); return !!(m.mood || m.fired); },
    foeMap(career) {
      const map = {};
      for (const id in career.foes || {}) {
        const m = C.Career.foeMood(career.foes[id]);
        const fam = C.Career.foeFam(career, career.foes[id]);
        if (fam) m.fam = fam;
        if (m.mood || m.sits || m.fired || fam) map[id] = m;
      }
      return map;
    },
    // what each hitter saw today goes into his memory
    trackFoes(career, game, lvId) {
      const F = (career.foes = career.foes || {});
      const faced = new Set();
      const before = {};
      (game.paLog || []).forEach((pa) => { if (!(pa.id in before)) { const f0 = F[pa.id]; const m = f0 ? C.Career.foeMood(f0) : {}; before[pa.id] = (m.mood || '') + (m.fired ? '!' : ''); } });
      (game.paLog || []).forEach((pa) => {
        const f = (F[pa.id] = F[pa.id] || { id: pa.id, name: pa.name, team: game.them.name, lv: lvId, pa: 0, h: 0, hr: 0, k: 0, bb: 0, hbp: 0, types: {}, talk: 0 });
        f.pa++;
        if (['single', 'double', 'triple', 'homer'].includes(pa.kind)) f.h++;
        if (pa.kind === 'homer') f.hr++;
        if (/^strikeout/.test(pa.kind)) f.k++;
        if (pa.kind === 'walk') f.bb++;
        if (pa.kind === 'hbp') { f.hbp++; f.talk = Math.max(f.talk || 0, C.RIVAL.fireGames); f.plunked = true; f.why = 'hbp'; }
        pa.types.forEach((t) => { f.types[t] = (f.types[t] || 0) + 1; });
        f.last = career.games;
        faced.add(pa.id);
      });
      // trash talk wears off a game at a time against him
      faced.forEach((id) => { const f = F[id]; if (f.talk > 0 && !f.plunked) f.talk--; f.plunked = false; });
      // keep the memory small: drop quiet hitters you haven't seen in a long time
      const ids = Object.keys(F);
      if (ids.length > 400) ids.sort((a, b) => F[a].last - F[b].last).slice(0, ids.length - 400).forEach((id) => { if (!C.Career.isRival(F[id])) delete F[id]; });
      return [...faced].map((id) => F[id]).filter((f) => C.Career.isRival(f)).map((f) => {
        const m = C.Career.foeMood(f);
        // fresh: this game started (or changed) the rivalry
        return Object.assign({ id: f.id, name: f.name, fresh: before[f.id] !== (m.mood || '') + (m.fired ? '!' : '') && (m.mood || (m.fired && f.why === 'hbp')) }, m);
      });
    },
    rivals(career) {
      return Object.values(career.foes || {}).filter((f) => C.Career.isRival(f)).sort((a, b) => b.pa - a.pa);
    },

    initPerks(career, archetype, blank) {
      career.perkTrack = {};
      career.perkState = {};
      Object.keys(C.PERKS).forEach((k) => { career.perkTrack[k] = 0; });
      const arch = C.ARCHETYPES[archetype] || {};
      let start = arch.perks;
      if (arch.blank) {
        const b = blank && blank.perks;
        start = b && C.PERKS[b.good] && C.PERKS[b.bad] && b.good !== b.bad ? b : { good: 'memory', bad: 'hold' };
      }
      if (start) {
        career.perkTrack[start.good] = C.PERK_START; career.perkState[start.good] = 'good';
        career.perkTrack[start.bad] = -C.PERK_START; career.perkState[start.bad] = 'bad';
      }
    },

    // perk id -> 'good' | 'bad' for every track that has one
    perks(career) {
      const out = {};
      const st = career.perkState || {};
      for (const k in st) if (st[k]) out[k] = st[k];
      return out;
    },

    // move tracks; returns news: earned, lost, trending
    bumpPerks(career, deltas) {
      const T = career.perkTrack || (career.perkTrack = {});
      const S = career.perkState || (career.perkState = {});
      const news = [];
      for (const k in deltas) {
        if (!deltas[k] || !C.PERKS[k]) continue;
        const before = T[k] || 0;
        const v = clamp(before + deltas[k], -100, 100);
        T[k] = v;
        const P = C.PERKS[k];
        const st = S[k] || null;
        if (st !== 'good' && v >= C.PERK_EARN) { S[k] = 'good'; news.push({ kind: 'earned', id: k, name: P.good, text: `Perk earned: ${P.good}. ${P.goodDesc}` }); }
        else if (st !== 'bad' && v <= -C.PERK_EARN) { S[k] = 'bad'; news.push({ kind: 'bad', id: k, name: P.bad, text: `New weakness: ${P.bad}. ${P.badDesc}` }); }
        else if (st === 'good' && v < C.PERK_EARN - 20) { S[k] = null; news.push({ kind: 'lost', id: k, name: P.good, text: `Perk lost: ${P.good}.` }); }
        else if (st === 'bad' && v > -C.PERK_EARN + 20) { S[k] = null; news.push({ kind: 'shed', id: k, name: P.bad, text: `Weakness gone: ${P.bad}.` }); }
        else if (!st && before < 40 && v >= 40) news.push({ kind: 'trend', id: k, name: P.good, text: `Trending toward ${P.good}.` });
        else if (!st && before > -40 && v <= -40) news.push({ kind: 'trendBad', id: k, name: P.bad, text: `Warning: trending toward ${P.bad}.` });
        else if (st === 'good' && before >= C.PERK_EARN && v < C.PERK_EARN) news.push({ kind: 'slipping', id: k, name: P.good, text: `Your ${P.good} perk is slipping.` });
      }
      news.forEach((n) => career.events.push({ g: career.games, text: n.text, big: n.kind !== 'trend' && n.kind !== 'slipping', bad: /bad|lost|trendBad|slipping/.test(n.kind) }));
      return news;
    },

    // what this outing teaches each track
    perkProgress(career, game, startEnergy, rested, juiced) {
      const d = {};
      const add = (k, v) => { d[k] = (d[k] || 0) + v; };
      const HIT = ['single', 'double', 'triple', 'homer'];
      const REACH = HIT.concat(['walk', 'hbp']);
      const pas = game.log.filter((e) => !['sb', 'cs', 'po', 'e'].includes(e.kind));
      pas.forEach((e, i) => {
        const k = e.kind.startsWith('strikeout');
        if (e.two) { if (k) add('whiff', 2.5); else if (HIT.includes(e.kind)) add('whiff', -5); }
        if (e.bb === 'ground') add('gb', 2); else if (e.bb === 'fly') add('gb', e.kind === 'homer' ? -4 : -2);
        if (e.kind === 'walk') add('paint', C.PAINT.walk);
        if (e.kind === 'hbp') add('paint', C.PAINT.hbp);
        if (i === 0) add('starter', REACH.includes(e.kind) ? -5 : k ? 3 : 2);
        if (i > 0 && REACH.includes(pas[i - 1].kind)) add('memory', REACH.includes(e.kind) ? -4 : 2.5);
        if (e.same) add('platoon', REACH.includes(e.kind) ? -2.5 : 1);
      });
      game.log.forEach((e) => { if (e.kind === 'sb') add('hold', -5); if (e.kind === 'cs') add('hold', 5); if (e.kind === 'po') add('hold', 6); });
      const P = game.pk || {};
      if (P.pitches) {
        const wild = pas.some((e) => e.kind === 'walk' || e.kind === 'hbp');
        let cmd = clamp((P.onSpot / P.pitches - C.PAINT.base) * C.PAINT.scale, C.PAINT.min, C.PAINT.max);
        if (cmd < 0 && !wild) cmd = 0;
        add('paint', Math.round(cmd));
        const types = Object.keys(P.types || {}).length;
        add('decept', types >= 3 ? 3 : types === 2 ? 0 : -4);
        if (P.maxRun >= 3) add('decept', -3);
      }
      if ((P.maxPress || 0) >= 0.7) add('clutch', game.result.decision === 'SV' ? 3 : -9);
      add('iron', startEnergy >= 90 ? 1.5 : startEnergy < 40 ? -8 : startEnergy < 60 ? -5 : 0);
      if (juiced) add('iron', -6);
      if (rested) add('rubber', 2); else if (startEnergy < 60) add('rubber', -5);
      return C.Career.bumpPerks(career, d);
    },

    /* ---------- retirement and the Hall of Fame ---------- */

    /* ---------- World Baseball Championship ---------- */

    wbcNeed(career) {
      const ct = C.country(career.country);
      return { stars: ct.stars, talent: C.WBC.need(ct.stars), pro: ct.stars >= C.WBC.proOnly };
    },
    // the national team picks its roster (only once you've been drafted)
    wbcSelect(career) {
      const age = career.wbcCheck;
      career.wbcCheck = null;
      const ct = C.country(career.country);
      const nd = C.Career.wbcNeed(career);
      const stuff = Math.round(C.talent(career.pitcher));
      const drafted = C.Career.isPro(career);
      const out = !drafted ? 'not drafted' : C.Career.peds(career).banned || career.suspended > 0 ? 'suspended' : career.il > 0 ? 'hurt'
        : nd.pro && career.level !== 'MLB' ? 'not in the Pro League' : stuff < nd.talent ? 'not good enough' : C.Story && C.Story.snubbed(career) ? 'you turned them down last time' : null;
      career.wbcLog = career.wbcLog || [];
      if (out) {
        if (drafted) {
          career.wbcLog.push({ age, country: ct.id, picked: false, why: out });
          career.events.push({ g: career.games, text: `Left off ${ct.name}'s ${C.WBC.name} roster (${out === 'not good enough' ? `they wanted stuff of ${nd.talent}, you're ${stuff}` : out}).`, bad: true });
        }
        return null;
      }
      const rng = C.makeRng(career.seed * 7 + age * 997);
      const others = C.COUNTRIES.filter((x) => x.id !== ct.id);
      const draw = (pool) => pool.splice(Math.floor(rng() * pool.length), 1)[0];
      const left = others.slice();
      const pool = [draw(left), draw(left), draw(left)];
      // knockout opponents get tougher: from the stronger half of whoever's left
      const strong = () => { const s = left.slice().sort((a, b) => b.stars - a.stars).slice(0, Math.max(3, Math.ceil(left.length / 2))); const t = s[Math.floor(rng() * s.length)]; left.splice(left.indexOf(t), 1); return t; };
      const ko = [strong(), strong(), strong()];
      // the club would rather you stayed home after arm trouble (story.js)
      if (C.Story && C.Story.wbcConflict(career, ct)) { career.wbcCheck = age; return null; }
      career.wbc = { age, country: ct.id, opps: pool.concat(ko).map((x) => x.id), g: 0, w: 0, l: 0, over: false, result: null, line: { g: 0, sv: 0, bs: 0, outs: 0, r: 0, k: 0, h: 0, bb: 0, hr: 0 } };
      career.energy = 100;
      career.events.push({ g: career.games, text: `Named to ${ct.name}'s ${C.WBC.name} roster!`, big: true });
      return career.wbc;
    },
    // plays the tournament forward: games without a save chance are simmed (the better
    // country usually wins), and the first save chance is returned for you to pitch
    wbcGame(career) {
      const W = career.wbc;
      const ct = C.country(W.country);
      const sims = [];
      for (;;) {
        const op = C.country(W.opps[W.g]);
        const rng = C.makeRng(career.seed + W.age * 3571 + W.g * 7919);
        if (rng() < C.WBC.saveChance) {
          career.lastSim = { games: sims, ends: [] };
          return C.Career.wbcSetup(career, rng, ct, op);
        }
        const winP = clamp(0.5 + (ct.stars - op.stars) * 0.12, 0.12, 0.88);
        const won = rng() < winP;
        const lose = Math.floor(rng() * rng() * 6), margin = 1 + Math.floor(rng() * rng() * 7);
        sims.push({ opp: op.abbr, won, score: [lose + margin, lose] });
        career.events.push({ g: career.games, text: `${ct.abbr} ${won ? 'beat' : 'lose to'} ${op.name}, ${lose + margin}-${lose} (${C.WBC.rounds[W.g]}). No save chance.`, bad: !won });
        const res = C.Career.wbcAdvance(career, won);
        if (res.over) {
          career.wbcNote = res.text;
          career.lastSim = null;
          return null;
        }
      }
    },
    wbcSetup(career, rng, ct, op) {
      const W = career.wbc;
      const r = rng();
      let lead, bases = [false, false, false], outs = 0;
      if (r < 0.55) lead = pick(rng, [1, 1, 2, 2, 3]);
      else if (r < 0.8) { lead = pick(rng, [1, 2, 3]); bases = [true, false, false]; outs = pick(rng, [0, 1]); }
      else { lead = pick(rng, [1, 2]); bases = [rng() < 0.5, true, false]; outs = 1; }
      const gap = ct.stars - op.stars;
      if (gap >= 1.5) lead++;
      if (gap <= -1.5) lead = Math.max(1, lead - 1);
      if (!C.isSaveSituation(lead, bases.filter(Boolean).length)) lead = 3;
      if (W.pitched) career.energy = Math.min(100, C.Career.energy(career) + C.ARM.tournamentRest);
      const team = (x) => ({ name: x.name, abbr: x.abbr, color: x.color });
      career.next = {
        wbc: true,
        level: 'WBC', neutral: true, seasonFrac: 0,
        round: `${C.WBC.name} · ${C.WBC.rounds[W.g]}`,
        seed: career.seed + W.age * 104729 + W.g * 31 + 5,
        lead, bases, outs,
        theirRuns: pick(rng, [0, 1, 1, 2, 2, 3, 4]),
        innings: 9,
        hitterAdj: C.WBC.adj(op.stars),
        levelBar: C.WBC.bar(op.stars),
        day: null,
        us: team(ct),
        them: team(op),
        rosterKey: [career.seed, 'WBC', op.id].join('|'),
      };
      return career.next;
    },
    // a game's result moves the tournament along
    wbcAdvance(career, won) {
      const W = career.wbc;
      const ct = C.country(W.country);
      const round = C.WBC.rounds[W.g];
      if (won) W.w++; else W.l++;
      W.g++;
      const res = { round, won, next: null, over: false, champion: false, out: null, name: C.WBC.name, country: ct.name };
      if (W.g <= C.WBC.poolGames) {
        if (W.l > C.WBC.poolGames - C.WBC.poolWins) { W.over = true; res.out = 'pool'; }
        else { res.next = C.WBC.rounds[W.g]; if (W.g === C.WBC.poolGames) res.advanced = true; }
      } else if (!won) { W.over = true; res.out = round; }
      else if (W.g >= C.WBC.rounds.length) { W.over = true; res.champion = true; }
      else res.next = C.WBC.rounds[W.g];
      res.over = W.over;
      res.pool = { w: W.w - Math.max(0, W.g - C.WBC.poolGames), l: Math.min(W.l, C.WBC.poolGames) };
      if (W.over) {
        const L = W.line;
        W.result = res.champion ? 'champion' : res.out === 'pool' ? 'pool' : res.out === 'Final' ? 'final' : res.out.toLowerCase();
        career.wbcLog = (career.wbcLog || []).concat([{ age: W.age, country: W.country, picked: true, result: W.result, line: L }]);
        res.text = res.champion ? `${ct.name} win the ${C.WBC.name}!` : `${ct.name} are out of the ${C.WBC.name} (${res.out === 'pool' ? 'pool play' : res.out.toLowerCase()}). You: ${L.sv} save${L.sv === 1 ? '' : 's'}, ${L.bs} blown.`;
        career.events.push({ g: career.games, text: res.text, big: true, bad: !res.champion });
        career.wbc = null;
        career.energy = 100; // spring training is next
      }
      return res;
    },
    // one World Baseball Championship game you pitched: no pay, no promotion, but it counts for history
    wbcRecord(career, game) {
      const W = career.wbc;
      const line = game.line;
      const saved = game.result.decision === 'SV';
      const won = game.result.teamWon;
      const L = W.line;
      L.g++; L.outs += line.outs; L.r += line.r; L.k += line.k; L.h = (L.h || 0) + line.h; L.bb = (L.bb || 0) + line.bb; L.hr = (L.hr || 0) + line.hr;
      if (saved) L.sv++; else L.bs++;
      W.pitched = true;
      const ct = C.country(W.country), op = C.country(W.opps[W.g]);
      const startEnergy = C.Career.energy(career);
      career.energy = Math.max(0, startEnergy - (C.ARM.outingCost + line.pitches * C.ARM.perPitch) * C.armPerk(C.Career.perks(career)).cost);
      const rested = career.prep && career.prep.rested;
      career.prep = null; career.offday = null; career.next = null;
      career.games++;
      career.events.push({ g: career.games, text: `${ct.abbr} (${C.WBC.rounds[W.g]}): ${saved ? 'save' : 'blown save'} vs ${op.name}${line.k ? `, ${line.k} K` : ''}.`, bad: !saved });
      const res = C.Career.wbcAdvance(career, won);
      const out = { wbc: res, parts: [], money: 0, lines: [], energy: Math.round(career.energy), startEnergy: Math.round(startEnergy) };
      out.perks = C.Career.perkProgress(career, game, startEnergy, !!rested, false);
      return out;
    },

    hofVote(career) {
      const H = C.HOF;
      const pro = C.Career.totals(career, ['MLB']);
      const aw = career.awards || [];
      const era = pro.outs ? (pro.r * 27) / pro.outs : 5;
      const recs = Object.keys(((career.records || {}).broke) || {}).length;
      let score = pro.sv * H.perSave + (pro.hld || 0) * H.perHold + aw.filter((a) => a.type === 'ROY').length * H.roy + aw.filter((a) => a.type === 'AS').length * H.allStar +
        (career.titles || []).filter((t) => t === 'MLB').length * H.title + recs * H.record - Math.max(0, era - 3) * H.eraPenalty;
      const strikes = C.Career.peds(career).strikes || 0;
      const wl = (career.wbcLog || []).filter((x) => x.picked);
      score += wl.length * C.WBC.hofPlayed + wl.filter((x) => x.result === 'champion').length * C.WBC.hofTitle;
      score += (C.Career.rep(career).media - 50) * C.MEDIA.hofPerMedia; // the writers vote
      if (C.Story) score += C.Story.hofAdj(career); // the beat writer's ballot (story.js)
      score *= Math.max(0, 1 - strikes * H.pedCut);
      const pct = Math.round(clamp(score, 0, 99) * 10) / 10;
      return { pct, elected: pct >= H.need, strikes, sv: pro.sv, era: era.toFixed(2) };
    },

    retire(career) {
      const hof = C.Career.hofVote(career);
      career.pending = null;
      career.next = null;
      career.retired = { age: career.age, year: career.season ? career.season.year : 0, hof };
      career.events.push({ g: career.games, text: `Retired at ${career.age}.`, big: true });
      career.events.push({ g: career.games, text: hof.elected ? `Elected to the Hall of Fame with ${hof.pct}% of the vote!` : `Hall of Fame vote: ${hof.pct}% (75% needed).`, big: true, bad: !hof.elected });
      return hof.elected ? `Retired. Elected to the Hall of Fame with ${hof.pct}% of the vote!` : `Retired. You got ${hof.pct}% in the Hall of Fame vote (75% needed).`;
    },

    /* ---------- legacy careers ---------- */

    legacyFrom(career) {
      const pro = C.Career.totals(career, ['MLB']);
      const hof = career.retired && career.retired.hof;
      const parts = career.pitcher.name.trim().split(/\s+/);
      return {
        name: career.pitcher.name, first: parts[0], last: parts.length > 1 ? parts.slice(1).join(' ').replace(/\s+(Jr\.|Sr\.|II|III|IV|V|VI)$/, '') : parts[0],
        country: career.country || 'USA', sv: pro.sv, hof: !!(hof && hof.elected), banned: !!C.Career.peds(career).banned,
        gen: ((career.legacy && career.legacy.gen) || 1) + 1, worth: Math.max(0, C.Career.netWorth(career)), number: career.pitcher.number,
        line: career.legacy ? [career.legacy.name].concat(career.legacy.line || []).slice(0, 4) : [],
      };
    },
    legacyName(L) {
      const suf = ['', '', 'Jr.', 'III', 'IV', 'V', 'VI'][Math.min(6, L.gen)] || 'Jr.';
      return `${L.first} ${L.last} ${suf}`.trim().slice(0, 24);
    },
    legacyPerks(L) {
      const G = C.LEGACY;
      const attr = L.hof ? G.hofAttr : L.sv >= G.starSaves ? G.starAttr : G.attr;
      const fame = L.banned ? G.shame : L.hof ? G.hofFame : L.sv >= G.starSaves ? G.starFame : G.fame;
      const cash = Math.min(G.inheritMax, Math.round(L.worth * G.inherit));
      return { attr, velo: L.hof ? 1 : 0, fame, cash, stock: G.stock };
    },
    applyLegacy(career, L) {
      const P = C.Career.legacyPerks(L);
      career.legacy = L;
      const a = career.pitcher.attributes;
      for (const k of ['control', 'movement', 'composure']) C.adjustRating(career.pitcher, k, P.attr);
      if (P.velo) a.velocity = clamp(a.velocity + P.velo, C.ATTRIBUTES.velocity.min, C.ATTRIBUTES.velocity.max);
      career.cash += P.cash;
      career.stock = (career.stock || 0) + P.stock;
      C.Career.bumpRep(career, P.fame);
      career.country = L.country;
      career.events.push({ g: 0, text: `${L.banned ? 'The kid of the banned' : L.hof ? 'The kid of Hall of Famer' : 'The kid of'} ${L.name}${L.sv ? ` (${L.sv} Pro League saves)` : ''}. Everybody knows the name.`, big: true, bad: L.banned });
      return P;
    },

    /* ---------- awards and records ---------- */

    // the other clubs' closers, for All-Star and Reliever of the Year voting. frac = share of the season played
    rivalClosers(career, frac) {
      const s = career.season;
      const rng = C.makeRng(career.seed + s.year * 6007 + 3);
      const nm = () => C.NAMES.first[Math.floor(rng() * C.NAMES.first.length)] + ' ' + C.NAMES.last[Math.floor(rng() * C.NAMES.last.length)];
      return s.teams.filter((t) => !t.me).map((t) => {
        const g = () => { let u = 0; for (let i = 0; i < 4; i++) u += rng(); return u - 2; };
        const name = nm();
        const lm = C.MONEY.seasonGames / 60;
        const sv = Math.max(0, Math.round(frac * lm * (16 + (t.str - 50) * 0.15 + g() * 4)));
        const bs = Math.max(0, Math.round(frac * lm * (2.5 + g() * 1.5)));
        const era = Math.max(0.8, 2.6 + g() * 1.0);
        return { name, team: t.name, conf: t.conf, sv, bs, era };
      });
    },
    voteScore: (c) => (c.sv + 0.5 * (c.hld || 0) - 1.5 * c.bs) * 60 / C.MONEY.seasonGames - 2 * (c.era - 3),
    myLine(career) {
      const s = career.season, m = career.mlb;
      return { name: career.pitcher.name, team: career.team.name, conf: (s.teams.find((t) => t.me) || {}).conf, sv: s.mySv, bs: s.myBs, hld: s.myHld || 0, era: m.outs ? (m.r * 27) / m.outs : 4.5, me: true };
    },

    // mid-season: the top two closers in each conference are All-Stars
    allStars(career) {
      const s = career.season;
      const all = C.Career.rivalClosers(career, s.day / C.MONEY.seasonGames).concat([C.Career.myLine(career)]);
      const me = all.find((x) => x.me);
      // the fans vote too
      const fanBonus = (C.Career.rep(career).fans - 50) * C.MEDIA.allStarFans;
      const score = (x) => C.Career.voteScore(x) + (x.me ? fanBonus : 0);
      const conf = all.filter((x) => x.conf === me.conf).sort((a, b) => score(b) - score(a));
      const picked = conf.slice(0, (C.PLAYOFFS.allStarsPerConf[s.teams.length] || 2));
      const made = picked.includes(me);
      if (made) {
        C.Bullpen.bumpOT(career, C.ORGTRUST.events.allStar);
        career.awards = (career.awards || []).concat([{ year: s.year, type: 'AS', label: 'All-Star' }]);
        career.events.push({ g: career.games, text: `Named to the ${me.conf} All-Star team!`, big: true });
      }
      return { made, picks: picked.map((x) => ({ name: x.name, team: x.team, sv: x.sv, me: !!x.me })) };
    },

    // end of season: Reliever of the Year, top three in the vote
    seasonAwards(career) {
      const s = career.season;
      const all = C.Career.rivalClosers(career, 1).concat([C.Career.myLine(career)]).sort((a, b) => C.Career.voteScore(b) - C.Career.voteScore(a));
      const top = all.slice(0, 3).map((x) => ({ name: x.name, team: x.team, sv: x.sv, era: x.era.toFixed(2), me: !!x.me }));
      const place = all.findIndex((x) => x.me) + 1;
      if (place === 1) {
        C.Bullpen.bumpOT(career, C.ORGTRUST.events.roy);
        career.awards = (career.awards || []).concat([{ year: s.year, type: 'ROY', label: 'Reliever of the Year' }]);
        career.events.push({ g: career.games, text: `Won Reliever of the Year!`, big: true });
      } else if (place <= 3) career.events.push({ g: career.games, text: `Finished ${C.ordinal(place)} in Reliever of the Year voting.`, big: true });
      if (s.post && s.post.champion === C.Career.myName(s)) career.awards = (career.awards || []).concat([{ year: s.year, type: 'CH', label: 'Champion' }]);
      return { rely: top, place };
    },

    // Pro League records (generated from 50 seasons of this league's history): saves and holds
    checkRecords(career, saved, tot, blown, held, totHld) {
      const R = C.Bullpen.records(career);
      const rec = (career.records = career.records || { streak: 0, best: 0, broke: {} });
      if (saved) rec.streak++;
      else if (blown) rec.streak = 0;
      rec.best = Math.max(rec.best, rec.streak);
      const s = career.season;
      const reg = s && !(s.post && !s.post.done);
      const now = { season: reg ? s.mySv : 0, career: tot, streak: rec.streak, seasonHld: reg ? s.myHld || 0 : 0, careerHld: totHld || 0 };
      const hits = [];
      for (const k in R) {
        if (!R[k] || now[k] == null) continue;
        const key = k + (/^season/.test(k) ? s.year : '');
        if (now[k] > R[k].value && !rec.broke[key]) {
          rec.broke[key] = true;
          const text = `Record! ${R[k].label}: you passed ${R[k].holder} (${R[k].value}).`;
          career.events.push({ g: career.games, text, big: true });
          hits.push(text);
        }
      }
      return hits;
    },

    /* ---------- playoffs: format by league size (C.PLAYOFFS), series length by season length ---------- */

    // playoff seeds for one conference: division winners first (18 and 30 teams), then the best records
    seeds(career, s, cf) {
      const F = C.PLAYOFFS[s.teams.length] || C.PLAYOFFS[12];
      const table = C.Career.standings(s, cf);
      if (!F.divWinners) return table.slice(0, F.perConf).map((t) => t.name);
      const winners = [];
      C.DIVISIONS.forEach((dv) => { const w = table.find((t) => C.Bullpen.division(career, t) === dv); if (w) winners.push(w); });
      const rest = table.filter((t) => !winners.includes(t));
      return winners.concat(rest).slice(0, F.perConf).map((t) => t.name);
    },
    startPlayoffs(career) {
      const s = career.season;
      const F = C.PLAYOFFS[s.teams.length] || C.PLAYOFFS[12];
      const seeds = {};
      C.CONFERENCES.forEach((cf) => { seeds[cf] = C.Career.seeds(career, s, cf); });
      s.post = { round: 0, plan: F.rounds.slice(), seeds, rounds: [], done: false, champion: null };
      s.post.rounds.push(C.Career.buildRound(career, s.post, 0, null));
      const me = C.Career.myName(s);
      s.post.made = C.CONFERENCES.some((cf) => seeds[cf].includes(me));
      career.events.push({ g: career.games, text: s.post.made ? `${me} make the playoffs!` : `${me} miss the playoffs.`, big: s.post.made });
      return s.post;
    },
    // one round of series; prev = the round before it
    buildRound(career, P, r, prev) {
      const type = P.plan[r];
      const need = (C.PLAYOFFS.need[C.MONEY.seasonGames] || C.PLAYOFFS.need[60])[type];
      const nm = C.PLAYOFFS.names[type];
      const seedOf = (cf, name) => P.seeds[cf].indexOf(name);
      const ser = (cf, a, b) => {
        const [x, y] = seedOf(cf, a) <= seedOf(cf, b) ? [a, b] : [b, a];
        return { name: type === 'final' ? nm : `${cf} ${nm}`, type, conf: cf, a: x, b: y, wins: [0, 0], need, games: [] };
      };
      const won = (cf) => (prev || []).filter((x) => x.conf === cf).map((x) => C.Career.seriesWinner(x));
      if (type === 'final') {
        const w = (prev || []).map((x) => C.Career.seriesWinner(x));
        return [Object.assign(ser(C.CONFERENCES[0], w[0], w[1]), { conf: null })];
      }
      return C.CONFERENCES.flatMap((cf) => {
        const sd = P.seeds[cf];
        if (r === 0) {
          if (type === 'conf') return [ser(cf, sd[0], sd[1])];
          if (type === 'div') return [ser(cf, sd[0], sd[3]), ser(cf, sd[1], sd[2])];
          if (type === 'wc') return [ser(cf, sd[2], sd[5]), ser(cf, sd[3], sd[4])];
        }
        let alive = won(cf);
        if (type === 'div') {
          // the top two seeds had a bye: the best seed plays the worst one left
          alive = alive.sort((a, b) => seedOf(cf, a) - seedOf(cf, b));
          return [ser(cf, sd[0], alive[alive.length - 1]), ser(cf, sd[1], alive[0])];
        }
        return [ser(cf, alive[0], alive[1])];
      });
    },

    seriesLabel(s) {
      const x = C.Career.mySeries(s);
      if (!x) return 'Playoffs';
      const me = C.Career.myName(s);
      const [m, t] = x.a === me ? x.wins : [x.wins[1], x.wins[0]];
      return `${x.name}, game ${m + t + 1} (best of ${x.need * 2 - 1}) · ` + (m === t ? `tied ${m}-${t}` : m > t ? `you lead ${m}-${t}` : `you trail ${m}-${t}`);
    },

    myName(s) { return (s.teams.find((t) => t.me) || {}).name; },

    // the series your team is playing right now, if any
    mySeries(s) {
      if (!s.post || s.post.done) return null;
      const me = C.Career.myName(s);
      return s.post.rounds[s.post.round].find((x) => (x.a === me || x.b === me) && !C.Career.seriesWinner(x)) || null;
    },
    seriesWinner: (x) => (x.wins[0] >= x.need ? x.a : x.wins[1] >= x.need ? x.b : null),

    // one day of playoff games. Your series is played out by the game sim; returns your game when the manager calls you.
    simPlayoffDay(career, mine) {
      const s = career.season, P = s.post;
      const rng = C.makeRng(career.seed + s.year * 9341 + (P.day = (P.day || 0) + 1) * 271);
      const team = (n) => s.teams.find((t) => t.name === n);
      const me = C.Career.myName(s);
      P.lastMine = null;
      let chance = null;
      for (const x of P.rounds[P.round]) {
        if (C.Career.seriesWinner(x)) continue;
        const A = team(x.a), B = team(x.b);
        if (x.a === me || x.b === me) {
          const opp = x.a === me ? B : A;
          C.Bullpen.pen(career);
          C.Bullpen.tick(career);
          const day = C.Career.simDayIdx(s);
          const ctx = C.Bullpen.ctx(career, opp, day, (career.seed * 37 + day * 7919) >>> 0);
          if (C.Parks) ctx.venue = C.Parks.forGame({ us: team(me), them: opp, level: s.level, seed: ctx.seed, seasonFrac: 1.05 });
          const meArm = C.Bullpen.me(career);
          if (!mine) meArm.out = true;
          const st = C.Sim.start(ctx);
          meArm.out = false;
          if (st.pause) { chance = { opp: opp.name, playoff: true, series: x.name, sim: st }; continue; }
          C.Career.teamGameDone(career, st, opp.name, x);
          continue;
        }
        const [h, a] = C.Sim.quickGame(rng, A, B, C.Parks ? C.Parks.forGame({ us: A, them: B, venue: 'us', level: s.level, seed: (career.seed + P.day * 271 + x.games.length * 31) >>> 0, seasonFrac: 1.05 }) : null);
        C.Career.seriesGame(career, x, h > a, rng);
        x.games[x.games.length - 1].score = [Math.max(h, a), Math.min(h, a)];
      }
      if (chance) { s.pending = chance; return chance; }
      C.Career.advancePlayoffs(career);
      return null;
    },

    seriesGame(career, x, aWins, rng) {
      const lose = Math.floor(rng() * rng() * 6), margin = 1 + Math.floor(rng() * rng() * 6);
      x.wins[aWins ? 0 : 1]++;
      x.games.push({ aWins, score: [lose + margin, lose] });
    },

    // when every series in a round is over, set up the next one or crown a champion
    advancePlayoffs(career) {
      const s = career.season, P = s.post;
      const cur = P.rounds[P.round];
      if (!cur.every((x) => C.Career.seriesWinner(x))) return;
      const me = C.Career.myName(s);
      cur.forEach((x) => {
        const w = C.Career.seriesWinner(x);
        if (x.a === me || x.b === me) career.events.push({ g: career.games, text: w === me ? `Won the ${x.name}, ${Math.max(...x.wins)}-${Math.min(...x.wins)}!` : `Lost the ${x.name}, ${Math.min(...x.wins)}-${Math.max(...x.wins)}.`, big: true, bad: w !== me });
      });
      if (!P.plan) P.plan = ['conf', 'final']; // a playoff started before formats existed
      if (P.round < P.plan.length - 1) {
        P.rounds.push(C.Career.buildRound(career, P, P.round + 1, cur));
        P.round++;
      } else {
        P.done = true;
        P.champion = C.Career.seriesWinner(cur[0]);
      }
    },
    // how far your team got: 'champion', 'final', 'semis' (lost before the final) or 'missed'
    playoffResult(P, name) {
      if (!P || !P.made) return 'missed';
      if (P.champion === name) return 'champion';
      const last = P.rounds && P.rounds[P.rounds.length - 1];
      const inFinal = P.done && last && last.length === 1 && (last[0].a === name || last[0].b === name);
      return inFinal ? 'final' : 'semis';
    },

    // standings, best record first
    standings(season, conf) {
      const pct = (t) => (t.w + t.l ? t.w / (t.w + t.l) : 0.5);
      const list = season.teams.filter((t) => !conf || t.conf === conf).sort((a, b) => pct(b) - pct(a) || b.w - a.w);
      const top = list[0];
      return list.map((t) => Object.assign({}, t, { pct: pct(t), gb: ((top.w - t.w) + (t.l - top.l)) / 2 }));
    },

    // 60 games are in: summary, titles, contracts, then a fresh season at the same level
    finishSeason(career) {
      const s = career.season;
      const conf = (s.teams.find((t) => t.me) || {}).conf;
      const table = C.Career.standings(s, conf);
      const mine = table.find((t) => t.me);
      const place = table.indexOf(mine) + 1;
      const lv = C.Career.level(career);
      const res = { year: s.year, level: lv.name, conf, w: mine.w, l: mine.l, place, teams: table.length, sv: s.mySv, bs: s.myBs, champion: place === 1, contract: null };
      career.events.push({ g: career.games, text: `Year ${s.year} over (${lv.short}): ${mine.name} went ${mine.w}-${mine.l}, ${C.ordinal(place)} of ${table.length} in the ${conf}. You: ${s.mySv} saves, ${s.myHld || 0} holds, ${s.myBs} blown.`, big: true });
      career.seasons = (career.seasons || []).concat([{ year: s.year, level: lv.id, team: mine.name, conf, w: mine.w, l: mine.l, place, teams: table.length, sv: s.mySv, bs: s.myBs, hld: s.myHld || 0, role: career.role || null, age: career.age }]);
      const P = s.post || {};
      res.playoffs = C.Career.playoffResult(P, mine.name);
      res.champion = P.champion === mine.name;
      res.leagueChampion = P.champion || null;
      if (res.champion) {
        career.titles = (career.titles || []).concat(lv.id);
        career.events.push({ g: career.games, text: `${mine.name} win the ${lv.name} championship!`, big: true });
      }
      career.seasons[career.seasons.length - 1].playoffs = res.playoffs;
      // young arms keep developing in pro ball; veterans start to slip
      const grow = C.Career.ageGrowth(career.age || 22);
      const a = career.pitcher.attributes;
      for (const k in grow) {
        if (k === 'pitches') career.pitcher.repertoire.forEach((r) => { r.rating = clamp(r.rating + grow[k], 20, 99); });
        else C.adjustRating(career.pitcher, k, grow[k]);
      }
      res.growth = grow;
      if ((career.age || 0) >= 30) C.Career.bumpPerks(career, { iron: -8, rubber: -8 }); // the arm wears down with age
      career.age = (career.age || 22) + 1;
      if (career.age % C.WBC.everyAge === C.WBC.atAge) career.wbcCheck = career.age;
      career.offseason = { level: lv.id };
      career.nag = null; // a whole winter off heals the lingering stuff
      if (lv.id === 'MLB') {
        res.awards = C.Career.seasonAwards(career);
        res.contract = C.Career.endSeason(career);
      }
      else career.carValue = Math.round((career.carValue || 0) * (1 - C.ASSETS.carDepreciation));
      // nobody pitches forever; from your mid-30s you're asked whether to keep going
      const tour = C.Story && career.story && career.story.flags.farewell != null;
      if (tour && !career.pending) career.pending = { type: 'retire', forced: true, farewell: true, hof: C.Career.hofVote(career) };
      else if ((career.age || 0) >= C.RETIRE.maxAge) career.pending = { type: 'retire', forced: true, old: true, hof: C.Career.hofVote(career) };
      else if (!career.pending && (career.age || 0) >= C.RETIRE.askAge) career.pending = { type: 'retire', hof: C.Career.hofVote(career) };
      // stuck in the low minors for years: the organisation lets you go
      career.lowYears = C.RETIRE.releaseLevels.includes(lv.id) ? (career.lowYears || 0) + 1 : 0;
      if (!career.pending && career.lowYears >= C.RETIRE.releaseYears) {
        career.pending = { type: 'retire', forced: true, released: true, hof: C.Career.hofVote(career) };
        career.events.push({ g: career.games, text: `Released by the ${career.org ? career.org.name : career.team.name} after ${career.lowYears} seasons in the low minors.`, big: true, bad: true });
      }
      // the rest of the league has a winter too: everyone ages, moves, retires, and the draft refills it
      const news = C.People && C.People.has(career) ? C.People.offseason(career, s.year) || [] : [];
      news.slice(0, 8).forEach((n) => career.events.push({ g: career.games, text: n.text }));
      res.news = news.slice(0, C.PEOPLE.news).map((n) => n.text);
      // season goals: pay out and settle up (goals.js)
      const goals = C.Goals ? C.Goals.finish(career) : [];
      goals.forEach((t) => career.events.push({ g: career.games, text: t, big: true }));
      const r = C.Career.rep(career);
      C.Career.popup(career, { kind: 'season', news: res.news, year: s.year, level: lv.name, team: mine.name, color: (career.team || {}).color, w: mine.w, l: mine.l, place, teams: table.length, conf,
        sv: s.mySv, bs: s.myBs, hld: s.myHld || 0, role: career.role || null, playoffs: res.playoffs, champion: res.champion, allStar: (career.awards || []).some((a) => a.type === 'AS' && a.year === s.year),
        award: res.awards ? res.awards.place : null, contract: res.contract ? { kind: res.contract.kind, salary: res.contract.salary } : null,
        rep: { fans: r.fans, media: r.media, chem: r.chem }, age: career.age, pending: career.pending ? career.pending.type : null, goals: career.goals && career.goals.year === s.year ? career.goals.list.map((x) => ({ text: x.text, ok: !!x.ok })) : null });
      career.season = { year: s.year + 1 }; // startSeason reads the year from here
      C.Career.startSeason(career, 0);
      if (C.Story) C.Story.seasonOver(career);
      return res;
    },

    // Fold a finished game into the career. Returns { money, parts, promoted, draft, ... }
    record(career, game) {
      career.offseason = null; // the offseason ends with your first game back
      const lv = C.Career.level(career);
      // the hitters remember how you pitched them
      const rivalsFaced = C.Career.trackFoes(career, game, lv.id);
      // you walked past the reporters last time
      if (career.mediaQ) { C.Career.bumpRep(career, C.MEDIA.result.skipped); career.mediaQ = null; }
      career.mediaLast = null;
      if (career.wbc && !career.wbc.over) return C.Career.wbcRecord(career, game);
      game.playoff = !!(career.next && career.next.round && C.Career.isPro(career)); // for the story (sticky stuff)
      // Reach back costs a little energy and wear on the arm
      if (game.sigReach && C.SIGS) { career.energy = Math.max(0, C.Career.energy(career) - C.SIGS.reach.energy * game.sigReach); C.Career.bumpPerks(career, { iron: C.SIGS.reach.iron * game.sigReach }); }
      const d = game.result.decision;
      const line = game.line;
      const st = (career.stats[lv.id] = career.stats[lv.id] || emptyStats());
      const yl = C.Career.yearLine(career, lv); // this season's line on the back of the card
      for (const t of [st, yl]) {
        t.g++;
        t.outs += line.outs; t.h += line.h; t.r += line.r; t.bb += line.bb; t.k += line.k; t.hr += line.hr; t.pitches += line.pitches;
      }
      // pro games come from the sim: save, hold, blown save, win, loss or no decision
      const kind = game.result.kind != null ? game.result.kind : d === 'SV' ? 'SV' : 'BS';
      const saved = kind === 'SV';
      const blown = /BS/.test(d) || kind === 'BS';
      const held = kind === 'HLD';
      const app = game.simApp || null;
      const role = (app && app.role) || (C.Career.isPro(career) ? career.role : 'CL') || 'CL';
      const RF = C.BULLPEN.roles[role] || C.BULLPEN.roles.CL;
      const decs = String(d || '').split(/,\s*/);
      // a good day: a save, a hold, or a scoreless outing that cost nobody anything
      const good = game.start ? (decs.includes('W') || (!decs.includes('L') && line.r <= 2)) : saved || held || (!blown && !decs.includes('L') && line.r === 0);
      const hooked = game.pulled && game.pulled !== 'tired' && !(game.start && game.pulled !== 'hook'); // a starter who runs out of gas isn't being yanked
      const dec = String(d || '').split(/,\s*/);
      for (const t of [st, yl]) {
        if (saved) t.sv++;
        if (blown) t.bs++;
        if (held) t.hld = (t.hld || 0) + 1;
        if (dec.includes('W')) t.w++;
        if (dec.includes('L')) t.l++;
      }
      if (C.Career.isPro(career) && career.role) yl.role = career.role;

      // pay day
      const M = C.MONEY;
      const parts = [];
      const sea = lv.rounds ? null : career.season;
      const out0 = {};
      if (sea) {
        // today's game counts on the schedule too
        C.Career.payDay(career, true);
        if (sea.payDue) parts.push([`Salary (${sea.payDays} day${sea.payDays === 1 ? '' : 's'} × ${C.Career.money(C.Career.dayPay(career))})`, sea.payDue, true]);
        var dayCut = sea.payCut || 0;
        sea.payDue = 0; sea.payDays = 0; sea.payCut = 0;
        const me = sea.teams.find((t) => t.me);
        const won = game.result.teamWon;
        const pend = sea.pending || {};
        const x = pend.playoff ? C.Career.mySeries(sea) : null;
        const simSt = pend.sim && pend.sim.done ? pend.sim : null;
        // the whole game, as the sim finished it (an old save's game without one gets a stand-in)
        const fake = { us: game.us.runs, them: game.them.runs, apps: [{ mine: true, id: 'me', kind, role, o: { r: line.r, outs: line.outs, k: line.k, bb: line.bb, on: line.h + line.bb + line.hbp }, pitches: line.pitches }], day: C.Career.simDayIdx(sea) };
        sea.pending = null;
        C.Career.teamGameDone(career, simSt || fake, game.them.name, x);
        if (x) {
          // a playoff game: it counts in the series, not the standings
          const [mw, tw] = x.a === me.name ? x.wins : [x.wins[1], x.wins[0]];
          const w = C.Career.seriesWinner(x);
          out0.series = { name: x.name, my: mw, their: tw, over: !!w, won: w === me.name };
          if (saved) sea.postSv = (sea.postSv || 0) + 1;
          C.Career.advancePlayoffs(career);
        } else {
          if (saved) sea.mySv++;
          if (blown) sea.myBs++;
          if (held) sea.myHld = (sea.myHld || 0) + 1;
        }
      } else {
        const base = M.pay[lv.id] || 0;
        if (base) parts.push(lv.id === 'COL' ? ['NIL deal', C.Career.nilPay(career)] : ['Game check', base]);
      }
      if (saved && M.saveBonus[lv.id]) parts.push(['Save bonus', M.saveBonus[lv.id]]);
      if (held && M.saveBonus[lv.id]) parts.push(['Hold bonus', Math.round(M.saveBonus[lv.id] * C.BULLPEN.holdBonus)]);
      // a perfect inning pays more the higher the leverage of your role
      if (!blown && line.h + line.bb + line.hbp === 0 && line.outs >= 3 && M.cleanBonus[lv.id] && RF.clean) parts.push(['Perfect inning bonus', Math.round(M.cleanBonus[lv.id] * (lv.rounds ? 1 : RF.clean))]);
      const endorse = C.Career.endorsement(career);
      if (endorse) parts.push(['Endorsements', endorse]);
      const gross = parts.reduce((a, p) => a + (p[2] ? 0 : p[1]), 0); // salary is already in the bank
      const cut = C.Career.earn(career, gross) + (dayCut || 0);
      if (cut) parts.push(['Agent', -cut]);
      const startEnergy = C.Career.energy(career);
      career.energy = Math.max(0, startEnergy - (C.ARM.outingCost + line.pitches * C.ARM.perPitch) * C.armPerk(C.Career.perks(career)).cost);
      if (lv.rounds) career.energy = 100; // high school and college: a fresh arm every game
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
        if (held) m.hld = (m.hld || 0) + 1;
        m.r += line.r; m.outs += line.outs;
      }

      const out = { series: out0.series || null, money: parts.reduce((a, p) => a + p[1], 0), parts, promoted: null, draft: null, demoted: false, lines: [], caught: null, injury: null, energy: Math.round(career.energy), startEnergy: Math.round(startEnergy) };
      if (!lv.rounds) out.arm = C.Career.armCheck(career, startEnergy, line.pitches);
      out.perks = C.Career.perkProgress(career, game, startEnergy, !!rested, juiced);
      out.staff = C.Career.staffWork(career);
      // what the fans, the press and your teammates make of it
      {
        const MR = C.MEDIA.result, fx = {};
        // memories fade: every rating slides a little back toward the middle
        const R0 = C.Career.rep(career);
        const carFans = (C.ASSETS.car[career.car || 0] || {}).fans || 0; // fans notice the ride: your Fans rating settles higher
        for (const k of ['fans', 'media', 'chem']) fx[k] = (50 + (k === 'fans' ? carFans : 0) - R0[k]) * C.MEDIA.drift;
        // a save or a blown save moves them most; a hold a bit less; a low-leverage inning barely at all
        const weight = saved || blown || game.start ? 1 : held ? 0.6 : role === 'LR' ? 0.3 : 0.45;
        C.Career.addFx(fx, good ? MR.sv : MR.bs, weight);
        if (good && line.h + line.bb + line.hbp === 0) C.Career.addFx(fx, MR.clean, weight);
        if (hooked) C.Career.addFx(fx, MR.pulled);
        if (career.talked) { C.Career.addFx(fx, good ? MR.talkedSv : MR.talkedBs); out.talked = good ? 'backed' : 'burned'; career.talked = false; }
        out.rep = C.Career.bumpRep(career, fx, out0.series ? MR.playoffMult : 1);
        out.rivals = rivalsFaced;
      }
      const evBefore = career.events.length;
      const vs = (lv.rounds ? `in the ${lv.rounds[career.levelGames - 1].toLowerCase()} ` : '') + `vs ${game.them.name}`;
      const kTxt = line.k ? `, ${line.k} K` : '';
      const what = saved ? 'save' : held ? 'hold' : blown ? 'blown save' : dec.includes('W') ? 'win' : dec.includes('L') ? 'loss' : `${C.inningsPitched(line.outs)} IP, ${line.r} R`;
      career.events.push({ g: career.games, text: `${lv.short}${lv.rounds ? '' : ' (' + RF.short + ')'}: ${what} ${vs}${kTxt}.` });
      if (lv.id === 'MLB') {
        const T = C.Career.totals(career, ['MLB']);
        const tot = T.sv;
        if (saved && tot === 1) career.events.push({ g: career.games, text: 'First big-league save!', big: true });
        if (held && T.hld === 1) career.events.push({ g: career.games, text: 'First big-league hold!', big: true });
        if (saved && [10, 25, 50, 100, 200, 300, 400, 500].includes(tot)) career.events.push({ g: career.games, text: `${tot} career Pro League saves.`, big: true });
        if (held && [25, 50, 100, 150, 200, 250].includes(T.hld)) career.events.push({ g: career.games, text: `${T.hld} career Pro League holds.`, big: true });
        out.records = C.Career.checkRecords(career, saved, tot, blown, held, T.hld);
      }
      // your manager and the front office: team trust, your role, the evaluation
      if (!lv.rounds && app) {
        out.trust = C.Bullpen.myOuting(career, app, line, lv.id);
        const ch = C.Bullpen.assign(career);
        if (ch) { C.Career.roleChange(career, ch); out.role = ch; }
      }

      // steroids: tests while on a cycle and for a while after, and injury risk while on it
      if (juiced || pd.clear > 0) {
        const rng = C.makeRng(career.seed * 3 + career.games * 7);
        const rate = C.Career.pedTestRate(career, pd.tier || 'test', !juiced);
        if (rng() < rate) {
          out.caught = C.Career.punish(career);
          out.media = C.Career.interview(career, 'caught');
          return out;
        }
        const rec = C.Career.staffFx(career, 'recovery');
        if (juiced && rng() < C.Career.pedTier(career).injury * (rested ? 0.5 : 1) * (rec ? rec.injury : 1)) {
          out.injury = C.Career.injure(career);
        }
        if (juiced) { pd.cycle--; if (pd.cycle === 0) pd.clear = C.PEDS.clearGames; }
        else pd.clear--;
      }

      // high school: one championship start a year
      if (lv.id === 'HS' && game.start) {
        const S = C.START, r = game.result, ls = r.start || {};
        for (const t of [st, yl]) {
          t.gs = (t.gs || 0) + 1;
          if (ls.cg) t.cg = (t.cg || 0) + 1;
          if (ls.sho) t.sho = (t.sho || 0) + 1;
        }
        // the scouts' game score: length, strikeouts, and not much else on the bases
        const full = Math.max(0, Math.floor(line.outs / 3) - 4);
        const gscore = 50 + line.outs + 2 * full + line.k - 2 * line.h - 4 * line.r - line.bb - line.hbp;
        const delta = Math.round((gscore - S.stock.base) / S.stock.per) + (r.teamWon ? S.stock.win : 0);
        career.stock = (career.stock || 0) + delta;
        career.hsStock = (career.hsStock || 0) + delta;
        const yr = career.hsYear || 1;
        const yrName = ['Freshman', 'Sophomore', 'Junior', 'Senior'][yr - 1] || 'Senior';
        out.hs = { year: yr, yrName, gscore, delta, total: career.stock, won: r.teamWon };
        out.stock = null;
        if (r.teamWon) {
          career.titles = (career.titles || []).concat('HS');
          career.events.push({ g: career.games, text: `${yrName} year: ${career.team.name} win the state title! (${C.inningsPitched(line.outs)} IP, ${line.k} K)`, big: true });
        } else career.events.push({ g: career.games, text: `${yrName} year: state final lost to ${game.them.name}.`, big: true, bad: true });
        // an arm pushed past empty can give
        const rng = C.makeRng(career.seed * 5 + career.games * 31);
        if (ls.strain > 0 && rng() < ls.strain * S.injuryPerStrain * ({ good: 0.6, bad: 1.5 }[C.Career.perks(career).iron] || 1)) {
          const a = career.pitcher.attributes;
          a.velocity = clamp(a.velocity - 1, C.ATTRIBUTES.velocity.min, C.ATTRIBUTES.velocity.max);
          a.stamina = clamp(a.stamina - 2, 1, 99);
          out.injury = { hs: true, veloLoss: 1 };
          career.events.push({ g: career.games, text: 'Your elbow barked after all those tired pitches. A winter of rehab cost 1 mph and some stamina.', big: true, bad: true });
        }
        career.offseason = { level: 'HS' };
        career.levelGames = 0;
        if (yr >= C.HS_YEARS) {
          career.age = 18;
          career.pending = { type: 'hs', schools: C.Career.schoolOffers(career), proj: C.Career.projection(career) };
          out.decision = 'hs';
        } else {
          career.hsYear = yr + 1;
          career.age = (career.age || C.START_AGE) + 1;
        }
      } else if (lv.rounds) {
      // college is a three-round tournament: lose and you're out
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
          const wins = out.tournament.champion ? lv.rounds.length : career.levelGames - 1;
          career.offseason = { level: lv.id };
          if (lv.id === 'HS') {
            career.age = C.START_AGE + 1;
            career.pending = { type: 'hs', schools: C.Career.schoolOffers(career), proj: C.Career.projection(career) };
            out.decision = 'hs';
          } else {
            const tier = C.COLLEGE_TIERS[(career.school && career.school.tier) || 'mid'];
            const over = wins - tier.expect;
            const delta = tier.exposure + over * (over >= 0 ? tier.up : tier.down);
            career.stock = (career.stock || 0) + delta;
            career.colYears = (career.colYears || 1);
            out.stock = { wins, expect: tier.expect, delta, total: career.stock };
            career.events.push({ g: career.games, text: `College year ${career.colYears}: ${wins} tournament win${wins === 1 ? '' : 's'} (expected ${tier.expect}). Draft stock ${delta >= 0 ? 'up' : 'down'} ${Math.abs(delta)}.`, big: true, bad: delta < 0 });
            career.age = (career.age || 18) + 1;
            if (career.colYears >= C.COLLEGE_MAX_YEARS) {
              out.draft = C.Career.runDraft(career);
              out.promoted = C.Career.promote(career, out.draft.startLevel);
            } else {
              career.pending = { type: 'col', year: career.colYears, proj: C.Career.projection(career) };
              out.decision = 'col';
            }
          }
        }
      } else {
        // every few outings the front office looks at you: org trust, then up, down or stay
        const rv = C.Bullpen.review(career);
        out.review = !!(career.levelGames % C.ORGTRUST.every === 0) || (career.levelGames || 0) >= C.Bullpen.minOutings(career, lv);
        if (rv && rv.promote) {
          C.Bullpen.bumpOT(career, C.ORGTRUST.events.promoted);
          out.promoted = C.Career.promote(career, rv.promote);
        } else if (rv && rv.demote) {
          out.demoted = C.Career.demote(career, rv.demote);
        } else if (rv && rv.waiting && career.waiting !== career.level) {
          career.waiting = career.level;
          out.waiting = true;
          career.events.push({ g: career.games, text: `The front office says you're ready for the Pro League. You're waiting on a spot in the big-league pen.`, big: true });
        }
      }
      // the radar gun: a big jump in velocity since your last outing gets people talking
      {
        const gv = game.pitcher.attributes.velocity, VJ = C.MEDIA.veloJump;
        if (career.veloSeen != null && gv - career.veloSeen >= VJ.mph) career.veloAsk = { games: VJ.games, mph: gv - career.veloSeen };
        career.veloSeen = gv;
      }
      // the reporters are waiting
      {
        const rng = C.makeRng(career.seed + career.games * 53 + 3);
        const big = career.events.slice(evBefore + 1).some((e) => e.big && !e.bad) || (out.records && out.records.length);
        const clean = good && line.h + line.bb + line.hbp === 0;
        const foe = rivalsFaced.sort((a, b) => (b.mood ? 1 : 0) - (a.mood ? 1 : 0))[0];
        let ctx = null;
        if (out0.series && (saved || blown)) ctx = saved ? 'playoffSv' : 'playoffBs';
        else if (hooked) ctx = 'pulled';
        else if (career.veloAsk && career.veloAsk.games > 0 && rng() < C.MEDIA.veloJump.chance) { ctx = 'velo'; career.veloAsk.games = 0; }
        else if (!good) ctx = rng() >= C.MEDIA.blownChance * (blown || RF.leverage >= 1 ? 1 : 0.4) ? null : foe && rng() < 0.35 ? 'rival' : 'blown';
        else if (!saved && !held && role === 'LR') ctx = clean && rng() < 0.15 ? 'clean' : null; // nobody asks the mop-up man much
        else if (big) ctx = 'milestone';
        else if (foe && rng() < 0.5) ctx = 'rival';
        else if (clean && rng() < 0.6) ctx = 'clean';
        else if ((saved || held) && rng() < C.MEDIA.interviewChance) ctx = 'save';
        if (ctx) out.media = C.Career.interview(career, ctx, ctx === 'rival' ? foe : null);
        if (career.veloAsk) { if (ctx !== 'velo') career.veloAsk.games--; if (career.veloAsk.games <= 0) career.veloAsk = null; }
      }
      // your people and your story: bonds, story outings, and the next scene (story.js)
      if (C.Story) C.Story.afterGame(career, game);
      if (C.Goals) C.Goals.afterGame(career, kind);
      if (career.events.length > 60) career.events = career.events.slice(-60);
      return out;
    },

    /* ---------- Pro League contracts and trades ---------- */

    contract(career) {
      const m = career.mlb;
      if (!career.contract) career.contract = { salary: m.salary || C.MONEY.mlbMin, years: 1, kind: 'pre', noTrade: false };
      return career.contract;
    },

    service(career) { return +(((career.mlb && career.mlb.service) || 0)).toFixed(2); },

    // a big-league season is over: service time, then a contract decision or an automatic one
    endSeason(career) {
      const m = career.mlb;
      const M = C.MONEY;
      const era = m.outs ? (m.r * 27) / m.outs : 4.5;
      const T = C.Career.totals(career, ['MLB']);
      const tot = T.sv + 0.4 * (T.hld || 0);
      m.service = (m.service || 0) + Math.min(1, (m.days || 0) / M.seasonGames);
      m.days = 0;
      m.history.push({ season: m.seasons + 1, sv: m.sv, hld: m.hld || 0, era: +era.toFixed(2), salary: m.salary, team: career.team.name, role: career.role || null, e: C.Bullpen.evalScore(career).e });
      m.seasons++;
      const c = C.Career.contract(career);
      const svc = m.service;
      // per-season numbers count as if the season were 60 games, so longer seasons don't inflate pay
      const per = 60 / M.seasonGames;
      const value = Math.min(M.maxSalary, M.value(m.sv * per, era, tot * per, (m.hld || 0) * per));
      const res = { season: m.seasons, sv: m.sv, hld: m.hld || 0, era: era.toFixed(2), oldSalary: m.salary, salary: m.salary, kind: '', service: svc.toFixed(1) };
      m.games = 0; m.sv = 0; m.hld = 0; m.r = 0; m.outs = 0;
      career.carValue = Math.round((career.carValue || 0) * (1 - C.ASSETS.carDepreciation));
      // an agent and good press both get you paid
      const boost = (career.agent ? 1 + M.agentBoost : 1) * (1 + (C.Career.rep(career).media - 50) * C.MEDIA.contractPerMedia) * (C.Story ? C.Story.agentMult(career) : 1);
      c.years--;
      if (c.years > 0) {
        res.kind = `year ${c.total - c.years + 1} of ${c.total}`;
        career.events.push({ g: career.games, text: `Season ${res.season} done: ${res.sv} saves, ${res.era} ERA. Still under contract: ${C.Career.money(c.salary)} a year, ${c.years} more year${c.years === 1 ? '' : 's'}.`, big: true });
      } else if (svc < M.arbYears) {
        // pre-arbitration: the club renews you near the minimum
        const salary = Math.round(M.mlbMin + M.preArbRaise * Math.floor(svc));
        Object.assign(c, { salary, years: 1, total: 1, kind: 'pre', noTrade: false });
        res.kind = 'pre-arbitration renewal'; res.salary = salary;
        career.events.push({ g: career.games, text: `Season ${res.season} done: ${res.sv} saves, ${res.era} ERA. Renewed at ${C.Career.money(salary)} (pre-arbitration, ${svc.toFixed(1)} years of service).`, big: true });
      } else if (svc < M.faYears) {
        // arbitration: the club offers, you accept or file a number
        const yr = Math.min(2, Math.floor(svc) - M.arbYears);
        const fair = Math.round(Math.max(M.mlbMin * 1.3, value * M.arbShare[yr]) * boost / 10000) * 10000;
        career.pending = { type: 'arb', fair, offer: Math.round(fair * 0.82 / 10000) * 10000, asks: [Math.round(fair * 1.08 / 10000) * 10000, Math.round(fair * 1.3 / 10000) * 10000], yr: yr + 1 };
        res.kind = 'arbitration';
        career.events.push({ g: career.games, text: `Season ${res.season} done: ${res.sv} saves, ${res.era} ERA. Eligible for arbitration (year ${yr + 1}).`, big: true });
      } else {
        // free agency: offers from around the league
        const rng = C.makeRng(career.seed + m.seasons * 919);
        const teams = C.ORGS;
        const mix = teams.slice().sort(() => rng() - 0.5);
        const mine = teams.find((t) => t.name === career.org.name) || teams[0];
        const pool = [mine].concat(mix.filter((t) => t !== mine)).slice(0, 4);
        const age = career.age || 30;
        const maxYears = age >= 36 ? 1 : age >= 33 ? 2 : 5;
        const ageCut = Math.max(0.35, 1 - Math.max(0, age - 32) * 0.1);
        const offers = pool.map((t, i) => {
          const f = 0.85 + rng() * 0.3;
          const years = Math.max(1, Math.min(maxYears, Math.round(1 + rng() * 2 + (value > 8e6 ? 1.5 : 0) - (era > 4.5 ? 1 : 0))));
          // each club promises a role: closer only if you beat the closer they have
          const role = C.Bullpen.offerRole(career, t);
          const rolePay = C.FA_ROLE.pay[role.role] || 0.5;
          const salary = Math.min(M.maxSalary, Math.max(M.mlbMin, Math.round((value * ageCut * f * boost * rolePay * (1 - (years - 1) * 0.03)) / 10000) * 10000));
          return { team: orgCopy(t), years, salary, noTrade: years >= 3 && rng() < 0.55, current: i === 0, role: role.role, why: role.why };
        });
        const washed = age >= C.RETIRE.noOffersAge && C.talent(career.pitcher) < C.CAREER_LEVELS.find((l) => l.id === 'MLB').bar - C.RETIRE.noOffersGap;
        career.pending = washed ? { type: 'retire', forced: true, hof: C.Career.hofVote(career) } : { type: 'fa', offers };
        res.kind = 'free agency';
        career.events.push({ g: career.games, text: `Season ${res.season} done: ${res.sv} saves, ${res.era} ERA. You're a free agent with ${svc.toFixed(1)} years of service!`, big: true });
      }
      m.salary = c.salary;
      // offseason trades (not while you're deciding a contract)
      if (!career.pending) res.trade = C.Career.maybeTrade(career, 'offseason');
      return res;
    },

    // answer an arbitration or free agency decision. choice: 'accept' | 0 | 1 (arb asks) | offer index (fa)
    decide(career, choice) {
      const p = career.pending;
      if (!p) return null;
      if (p.type === 'story') return C.Story.choose(career, choice);
      if (choice === 'retire' || p.type === 'retire') {
        if (choice === 'retire' || p.forced) return { text: C.Career.retire(career) };
        career.pending = null;
        const text = `Back for another season at ${career.age}.`;
        career.events.push({ g: career.games, text, big: true });
        return { text };
      }
      if (p.type === 'portal') {
        const sch = p.schools[choice];
        if (!sch) return null;
        career.pending = null;
        const g = C.COLLEGE_GROWTH;
        const a = career.pitcher.attributes;
        for (const k in g) C.adjustRating(career.pitcher, k, g[k]);
        career.school = sch;
        career.team = { name: sch.team, abbr: abbrFor(sch.name), color: sch.color };
        career.colYears++;
        career.levelGames = 0;
        career.next = null;
        career.stock = (career.stock || 0) - C.TRANSFER.stock;
        if (career.rep) career.rep.chem = Math.min(career.rep.chem, C.TRANSFER.chem);
        career.transfers = (career.transfers || 0) + 1;
        const text = `Transferred to ${sch.name} (${C.COLLEGE_TIERS[sch.tier].label.toLowerCase()}) for year ${career.colYears}.`;
        career.events.push({ g: career.games, text, big: true });
        return { text, gains: g };
      }
      if (p.type === 'hs' || p.type === 'col') {
        career.pending = null;
        if (choice === 'draft') {
          const draft = C.Career.runDraft(career);
          C.Career.promote(career, draft.startLevel);
          return { text: `Drafted by the ${draft.org.name}.`, draft };
        }
        if (p.type === 'hs') {
          const sch = p.schools[choice];
          if (!sch) { career.pending = p; return null; }
          career.school = sch;
          career.colYears = 1;
          C.Career.promote(career, 'COL');
          return { text: `Committed to ${sch.name}.` };
        }
        if (choice === 'portal') {
          career.pending = { type: 'portal', year: p.year, from: career.school ? career.school.name : career.team.name, schools: C.Career.transferOffers(career), proj: p.proj };
          career.events.push({ g: career.games, text: 'Entered the transfer portal.', big: true });
          return { text: 'You entered the transfer portal.' };
        }
        // back for another college year: a bit stronger, and another shot at the tournament
        const g = C.COLLEGE_GROWTH;
        const a = career.pitcher.attributes;
        for (const k in g) C.adjustRating(career.pitcher, k, g[k]);
        career.colYears++;
        career.levelGames = 0;
        career.next = null;
        const text = `Back at ${career.team.name} for year ${career.colYears}.`;
        career.events.push({ g: career.games, text, big: true });
        return { text, gains: g };
      }
      const c = C.Career.contract(career);
      const m = career.mlb;
      let text;
      if (p.type === 'arb') {
        let salary;
        if (choice === 'accept') { salary = p.offer; text = `Took the club's ${C.Career.money(salary)} offer.`; }
        else {
          const ask = p.asks[choice];
          const rng = C.makeRng(career.seed + m.seasons * 131 + choice);
          const panel = p.fair * (1 + (rng() - 0.5) * 0.3);
          const win = Math.abs(ask - panel) < Math.abs(p.offer - panel);
          salary = win ? ask : p.offer;
          text = win ? `Won your arbitration hearing: ${C.Career.money(ask)}.` : `Lost your arbitration hearing. The panel sided with the club: ${C.Career.money(p.offer)}.`;
        }
        Object.assign(c, { salary, years: 1, total: 1, kind: 'arb', noTrade: false });
      } else {
        const o = p.offers[choice];
        if (!o) return null;
        Object.assign(c, { salary: o.salary, years: o.years, total: o.years, kind: 'fa', noTrade: o.noTrade });
        const roleTxt = o.role ? `, promised the ${C.BULLPEN.roles[o.role].name.toLowerCase()} job` : '';
        if (o.current) text = `Re-signed with the ${o.team.name}: ${o.years} year${o.years === 1 ? '' : 's'}, ${C.Career.money(o.salary)} a year${o.noTrade ? ', no-trade clause' : ''}${roleTxt}.`;
        else {
          C.Career.joinTeam(career, o.team, 'fa');
          text = `Signed with the ${o.team.name}: ${o.years} year${o.years === 1 ? '' : 's'}, ${C.Career.money(o.salary)} a year${o.noTrade ? ', no-trade clause' : ''}${roleTxt}.`;
        }
        if (o.role) { C.Bullpen.keepPromise(career, o.role); C.Bullpen.pen(career); C.Bullpen.applyPromise(career); }
      }
      m.salary = c.salary;
      career.pending = null;
      career.events.push({ g: career.games, text, big: true });
      return { text };
    },

    // move to a new big-league club (signing or trade): new farm system too
    joinTeam(career, team, how) {
      // who you leave behind, for the story (story.js)
      const left = { how: how || 'trade', fromTeam: career.team && career.team.name, fromOrg: career.org && career.org.name,
        fromOrgIdx: C.People ? C.People.orgIdx((career.org && career.org.name) || '') : -1,
        oldPen: career.pen ? career.pen.arms.map((a) => ({ name: a.name, pid: a.pid, me: a.me, since: a.since })) : [],
        catcher: C.Story && C.Story.catcher(career) ? C.Story.catcher(career).n : null };
      C.Career.setOrg(career, team);
      // a new front office and a new manager: org trust from your record and how you got here
      C.Bullpen.seedOT(career, how || 'trade');
      if (career.promise && career.promise.team !== career.org.name) career.promise = null;
      if (career.season && career.season.pending) career.season.pending = null; // today's game gets played with your new club
      C.Bullpen.makePen(career, C.Bullpen.startTT(career, 'join'));
      // new city, new clubhouse: the fans and your teammates don't know you yet
      const r = C.Career.rep(career), k = C.MEDIA.newCity;
      r.fans = Math.round(50 + (r.fans - 50) * k);
      r.chem = Math.round(50 + (r.chem - 50) * k);
      // in-season: your new club is now "you" in the standings
      const s = career.season;
      if (s && s.teams) s.teams.forEach((t) => { t.me = t.name === career.team.name; });
      career.next = null;
      if (C.Story) C.Story.moved(career, left);
    },

    // deadline or offseason trade. Losing clubs and big salaries move players.
    maybeTrade(career, when) {
      if (career.level !== 'MLB' || !career.org) return null;
      const c = C.Career.contract(career);
      if (c.noTrade) return null;
      const s = career.season;
      const rng = C.makeRng(career.seed + career.games * 37 + (when === 'deadline' ? 5 : 9));
      let p = 0.06;
      if (s && s.teams && when === 'deadline') {
        const me = s.teams.find((t) => t.me);
        const pct = me.w + me.l ? me.w / (me.w + me.l) : 0.5;
        if (pct < 0.45) p += 0.25; // sellers move their closer to a contender
        else if (pct > 0.55) p = 0.02;
      }
      if (c.salary > 10e6) p += 0.1;
      if (c.kind === 'arb') p += 0.05;
      if (C.Career.rep(career).chem < C.MEDIA.tradeLowChem) p += C.MEDIA.tradeLowChemAdd; // the clubhouse wants you gone
      if (rng() >= p) return null;
      // who gets you: a contender at the deadline, anyone in the offseason
      let pool = C.ORGS.filter((t) => t.name !== career.org.name);
      if (when === 'deadline' && s && s.teams) {
        const table = C.Career.standings(s).filter((t) => !t.me).slice(0, 5).map((t) => t.name);
        const top = pool.filter((t) => table.includes(t.name));
        if (top.length) pool = top;
      }
      const to = pool[Math.floor(rng() * pool.length)];
      const from = career.org.name;
      C.Career.joinTeam(career, to, when === 'deadline' ? 'deadline' : 'trade');
      const text = when === 'deadline' ? `Traded at the deadline! The ${from} send you to the ${to.name}.` : `Traded in the offseason from the ${from} to the ${to.name}.`;
      career.events.push({ g: career.games, text, big: true });
      C.Career.popup(career, { kind: 'trade', from, team: Object.assign({}, career.team), when });
      return { from, to: to.name, when, text };
    },

    punish(career) {
      const pd = C.Career.peds(career);
      const pen = C.PEDS.penalties[Math.min(pd.strikes, C.PEDS.penalties.length - 1)];
      pd.strikes++;
      pd.cycle = 0;
      pd.clear = 0;
      const repHit = C.Career.bumpRep(career, C.MEDIA.result.caught);
      const lv = C.Career.level(career);
      const res = { rep: repHit, label: pen.label, games: pen.games, banned: !!pen.banned, cashLost: 0, demotedTo: null, ratingLoss: pen.ratingLoss || 0 };
      if (pen.banned) {
        pd.banned = true;
        career.events.push({ g: career.games, text: `Failed a third drug test. Banned from baseball for life.`, big: true, bad: true });
        return res;
      }
      res.cashLost = Math.max(0, Math.round(career.cash * pen.cashLoss));
      career.suspended = pen.games; // you sit while the schedule plays on
      career.cash -= res.cashLost;
      for (const k of ['velocity', 'control', 'movement', 'composure']) C.adjustRating(career.pitcher, k, -res.ratingLoss);
      const floor = levelIdx('R');
      const to = Math.max(floor, levelIdx(lv.id) - pen.demote);
      career.progress = 0;
      career.levelGames = 0;
      // Jared: the club doesn't think you got worse, so a failed test doesn't touch team or org trust or your role
      if (career.season && career.season.pending) career.season.pending = null;
      if (to !== levelIdx(lv.id)) {
        career.level = LEVELS()[to].id;
        career.team = career.affiliates[career.level];
        res.demotedTo = LEVELS()[to];
        C.Bullpen.makePen(career, C.Bullpen.startTT(career, 'demote'));
      }
      career.next = null;
      career.events.push({ g: career.games, text: `Failed a drug test (${pen.label}): suspended ${pen.games} games` + (res.demotedTo ? `, sent down to ${res.demotedTo.name}.` : '.'), big: true, bad: true });
      return res;
    },

    // after a pro outing: did something give? Tired arms and long outings break down.
    armCheck(career, startEnergy, pitches) {
      const A = C.ARM;
      const rng = C.makeRng(career.seed * 5 + career.games * 389 + 11);
      const iron = C.Career.perks(career).iron;
      // the non-arm stuff first: blisters, obliques, hamstrings, ankles, comebackers
      {
        const r2 = C.makeRng(career.seed * 7 + career.games * 211 + 5);
        const pOther = (A.otherBase + Math.max(0, pitches - 25) * A.blisterPerPitch) * ((C.Career.staffFx(career, 'recovery') || {}).injury || 1);
        if (r2() < pOther) {
          let x = r2(), inj = A.other[0], acc = 0;
          for (const o of A.other) { acc += o.p; if (x < acc) { inj = o; break; } }
          career.il = inj.games;
          career.nag = Object.assign({ label: inj.label }, inj.nag || {});
          if (!career.nag.games) career.nag = null;
          career.next = null;
          career.events.push({ g: career.games, text: `Injured: ${inj.label}. On the injured list for ${inj.games} games.`, big: true, bad: true });
          return { label: inj.label, games: inj.games, velo: 0, tj: false, minor: true, chance: pOther };
        }
      }
      const chance = (A.injuryBase + Math.max(0, (85 - startEnergy) / 100) * A.injuryTired + Math.max(0, pitches - 30) * A.injuryLongOuting) * (iron === 'good' ? 0.5 : iron === 'bad' ? 2 : 1) * ((C.Career.staffFx(career, 'recovery') || {}).injury || 1) * (C.Gear ? C.Gear.injuryMult(career) : 1);
      if (rng() >= chance) return null;
      let r = rng(), sev = A.severity[0];
      if (startEnergy < 50) r *= 0.75; // a tired arm is more likely to tear
      let acc = 0;
      for (const s of A.severity.slice().reverse()) { acc += s.p; if (r < acc) { sev = s; break; } }
      const left = career.season ? C.MONEY.seasonGames - career.season.day : 0;
      const games = sev.tj ? Math.max(sev.games, left + 20) : sev.games;
      career.il = games;
      career.nag = sev.nag && sev.nag.games ? Object.assign({ label: sev.label }, sev.nag) : null;
      const a = career.pitcher.attributes;
      if (sev.velo) a.velocity = clamp(a.velocity - sev.velo, C.ATTRIBUTES.velocity.min, C.ATTRIBUTES.velocity.max);
      if (sev.tj) { a.control = clamp(a.control - 2, 1, 99); career.tj = (career.tj || 0) + 1; }
      career.progress = Math.max(0, career.progress - (sev.tj ? 2 : 0));
      career.next = null;
      career.events.push({ g: career.games, text: `Injured: ${sev.label}. On the injured list for ${games} games.` + (sev.velo ? ` You'll be back, but about ${sev.velo} mph slower.` : ''), big: true, bad: true });
      return { label: sev.label, games, velo: sev.velo, tj: !!sev.tj, chance };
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
        if (LEVELS()[i].id === 'COL' && toId !== 'COL') continue; // drafted out of high school: no college year
        const g = LEVELS()[i].growth || {};
        for (const k in g) gains[k] = (gains[k] || 0) + g[k];
      }
      const a = career.pitcher.attributes;
      for (const k in gains) C.adjustRating(career.pitcher, k, gains[k]);
      career.level = toId;
      career.levelGames = 0; // outings at the new level
      career.progress = 0;
      career.waiting = null;
      if (career.season && career.season.pending) career.season.pending = null;
      if (toId === 'COL') {
        const sch = career.school || C.Career.schoolOffers(career)[1];
        career.school = sch;
        career.team = { name: sch.team, abbr: abbrFor(sch.name), color: sch.color };
        career.events.push({ g: career.games, text: `Committed to ${sch.name} (${C.COLLEGE_TIERS[sch.tier].label.toLowerCase()}).`, big: true });
      } else if (career.org) {
        C.Career.quietRoleNews(career);
        career.team = toId === 'MLB' ? Object.assign({}, career.org) : career.affiliates[toId];
        // a new clubhouse: where you slot in depends on how much the front office trusts you
        C.Bullpen.makePen(career, C.Bullpen.startTT(career, 'promote'));
        const roleLine = C.Career.roleLine(career);
        if (toId === 'MLB') {
          career.mlb = career.mlb || { seasons: 0, games: 0, salary: 0, sv: 0, r: 0, outs: 0, history: [] };
          if (!career.mlb.salary) career.mlb.salary = C.MONEY.mlbMin;
          if (!career.contract) career.contract = { salary: career.mlb.salary, years: 1, total: 1, kind: 'pre', noTrade: false };
          career.events.push({ g: career.games, text: `Called up to the Pro League with the ${career.org.name}! Salary: ${C.Career.money(career.mlb.salary)}.${roleLine}`, big: true });
        }
        else if (career.games > 0 && from >= levelIdx('R')) career.events.push({ g: career.games, text: `Promoted to ${to.name}: ${career.team.name}.${roleLine}`, big: true });
        else career.events.push({ g: career.games, text: `Assigned to ${career.team.name} (${to.name}).${roleLine}`, big: true });
        if (toId === 'MLB') career.wasPro = true;
      }
      // a popup for every step up the ladder (the draft has its own)
      if (toId === 'COL' || from >= levelIdx('R')) {
        const nxt = LEVELS()[levelIdx(toId) + 1];
        C.Career.popup(career, { kind: 'promo', level: to.name, short: to.short, id: toId, team: Object.assign({}, career.team), from: LEVELS()[from].name,
          pay: toId === 'MLB' ? career.mlb.salary : C.MONEY.pay[toId] || 0, need: to.savesToPromote || 0, next: nxt ? nxt.name : null, bar: to.bar || 0, age: career.age, role: career.role || null });
      }
      return { level: to, gains, team: career.team };
    },

    // the front office sends you down (or options you to Triple-A)
    demote(career, dem) {
      const from = C.Career.level(career);
      const to = LEVELS()[levelIdx(dem.to)];
      C.Bullpen.bumpOT(career, C.ORGTRUST.events.demoted);
      career.level = to.id;
      career.levelGames = 0;
      career.waiting = null;
      career.team = Object.assign({}, career.affiliates[to.id]);
      if (career.season && career.season.pending) career.season.pending = null;
      C.Career.quietRoleNews(career);
      C.Bullpen.makePen(career, C.Bullpen.startTT(career, 'demote'));
      const text = (dem.option ? `Optioned to ${to.name}: ${career.team.name}. Pitch your way back.` : `Sent down to ${to.name}: ${career.team.name}.`) + C.Career.roleLine(career);
      career.events.push({ g: career.games, text, big: true, bad: true });
      C.Career.popup(career, { kind: 'demote', level: to.name, from: from.name, team: Object.assign({}, career.team), option: !!dem.option, role: career.role || null });
      return { level: to, team: career.team, option: !!dem.option };
    },

    // popups the career screen shows one at a time (promotions, season recaps)
    popup(career, p) {
      career.popups = (career.popups || []).concat([Object.assign({ g: career.games }, p)]).slice(-6);
    },
    // moving levels: drop today's job news from the old club, so the move is one clear message
    quietRoleNews(career) {
      const g = career.games;
      career.moveQuiet = g;
      career.popups = (career.popups || []).filter((p) => !(p.kind === 'role' && p.g === g));
      career.events = (career.events || []).filter((e) => !(e.g === g && e.role));
    },
    roleLine(career) {
      const r = career.role && C.BULLPEN.roles[career.role];
      return r ? ` Your role: ${r.name.toLowerCase()}.` : '';
    },

    // ask your agent to get you moved. Once a season, Pro League only, and no promises.
    canRequestTrade(career) {
      if (!career.agent) return { ok: false, why: 'You need an agent to ask for a trade.' };
      if (career.level !== 'MLB' || !career.org) return { ok: false, why: 'Trade requests are for the Pro League.' };
      const yr = career.season ? career.season.year : 0;
      if (career.tradeAsked === yr) return { ok: false, why: 'Your agent already asked this season. Try again next year.' };
      if (career.season && career.season.post && !career.season.post.done) return { ok: false, why: 'Not during the playoffs.' };
      return { ok: true, chance: C.Career.tradeChance(career) };
    },
    tradeChance(career) {
      const T = C.TRADE_REQUEST;
      const r = C.Career.rep(career);
      const c = C.Career.contract(career);
      let p = T.base;
      if (r.chem < 40) p += T.lowChem;           // the clubhouse is happy to see you go
      if (c.salary > 10e6) p -= T.bigSalary;     // a big contract is hard to move
      if (c.noTrade) p += T.noTrade;             // you can waive your own no-trade clause
      const tal = C.talent(career.pitcher), bar = LEVELS()[levelIdx('MLB')].bar || 0;
      p += clamp((tal - bar) * T.perTalent, -0.15, 0.15); // a good closer has buyers
      return clamp(p, T.min, T.max);
    },
    requestTrade(career) {
      const can = C.Career.canRequestTrade(career);
      if (!can.ok) return null;
      const T = C.TRADE_REQUEST;
      career.tradeAsked = career.season ? career.season.year : 0;
      // asking out is never quiet: the fans and the clubhouse hear about it
      const fx = C.Career.bumpRep(career, T.fx);
      const rng = C.makeRng(career.seed + career.games * 61 + 7);
      if (rng() >= can.chance) {
        C.Bullpen.bumpOT(career, C.ORGTRUST.events.tradeAsk);
        const text = `Your agent asked the ${career.org.name} for a trade. They said no, and the story leaked. ${C.Career.fxText(fx)}.`;
        career.events.push({ g: career.games, text, big: true, bad: true });
        return { traded: false, text, chance: can.chance };
      }
      const pool = C.ORGS.filter((t) => t.name !== career.org.name);
      const to = pool[Math.floor(rng() * pool.length)];
      const from = career.org.name;
      C.Bullpen.bumpOT(career, C.ORGTRUST.events.tradeAsk);
      C.Career.joinTeam(career, to, 'requested');
      const text = `Trade request granted: the ${from} send you to the ${to.name}.`;
      career.events.push({ g: career.games, text, big: true });
      C.Career.popup(career, { kind: 'trade', from, team: Object.assign({}, career.team) });
      return { traded: true, text, to: to.name, chance: can.chance };
    },

    // Three programs want you out of high school: one of each kind
    // NIL money per college game: the big programs' collectives pay the most
    nilPay(career) {
      const t = C.COLLEGE_TIERS[(career.school && career.school.tier) || 'mid'];
      return Math.round((C.MONEY.pay.COL || 0) * ((t && t.nil) || 1));
    },
    // who wants you in the portal: your draft stock and college numbers decide how high you can go
    transferOffers(career) {
      const T = C.TRANSFER;
      const rng = C.makeRng(career.seed + 7717 + (career.colYears || 1) * 31);
      const st = C.Career.totals(career, ['COL']);
      const score = (career.stock || 0) + (st.sv - st.bs) * 1.5 + st.k * 0.3 - (st.h + st.bb) * 0.3;
      const cur = career.school ? career.school.name : '';
      const W = C.TEAM_WORDS;
      const out = [];
      const add = (tier) => {
        const names = C.COLLEGE_NAMES[tier].filter((n) => n !== cur && !out.some((o) => o.name === n));
        if (!names.length) return;
        const name = pick(rng, names);
        out.push({ tier, name, team: `${name} ${pick(rng, W.mascots)}`, color: pick(rng, W.colors) });
      };
      if (score >= T.blueAt && rng() < T.blueChance) add('blue');
      if (score >= T.midAt && rng() < T.midChance) add('mid');
      add('under');
      if (out.length < 2) add('under');
      return out;
    },
    schoolOffers(career) {
      const rng = C.makeRng(career.seed + 4049);
      const W = C.TEAM_WORDS;
      return ['blue', 'mid', 'under'].map((tier) => {
        const name = pick(rng, C.COLLEGE_NAMES[tier]);
        return { tier, name, team: `${name} ${pick(rng, W.mascots)}`, color: pick(rng, W.colors) };
      });
    },

    // Draft score: ratings, amateur results, titles, college draft stock and age (younger = more upside)
    draftScore(career, rng) {
      const a = career.pitcher.attributes;
      const am = C.Career.totals(career, ['COL']); // high school counts through draft stock
      const best = Math.max(...career.pitcher.repertoire.map((r) => r.rating));
      let score = (a.velocity - 85) * 4 + (a.control + C.avgMove(career.pitcher) + a.composure) / 3 + best / 3;
      const per = 2 / Math.max(1, am.g);
      score += (am.sv * 12 - am.bs * 6 + am.k * 3 - (am.h + am.bb) * 2) * per + Math.min(am.g, 6) * 1.5 + Math.min(12, (career.titles || []).length * 6);
      score += (career.stock || 0) * 0.35;
      score += (career.hsStock || 0) * C.START.stock.draftW; // the high school starts the scouts watched
      // age: high schoolers are projectable, college seniors have no leverage
      const age = career.age || 22;
      score += age <= 18 ? 9 : age <= 21 ? (21 - age) * 1.5 : -(age - 21) * 4;
      if (rng) score += (rng() - 0.5) * 16;
      return score;
    },
    roundFor: (score) => clamp(Math.round(16 - (score - 104) / 3), 1, 20),

    // where the scouts have you going, before the draft's luck
    projection(career) {
      const r = C.Career.roundFor(C.Career.draftScore(career));
      const lo = Math.max(1, r - 2), hi = Math.min(20, r + 2);
      return { round: r, lo, hi, bonus: C.MONEY.draftBonus(r) * C.Career.stockMult(career) };
    },
    stockMult(career) { return clamp(1 + (career.stock || 0) * 0.02, 0.7, 1.6); },

    runDraft(career) {
      const rng = C.makeRng(career.seed + 97 + (career.colYears || 0) * 13);
      const round = C.Career.roundFor(C.Career.draftScore(career, rng));
      const pickNo = Math.floor(rng() * C.ORGS.length) + 1;
      const org = pick(rng, C.ORGS);
      C.Career.setOrg(career, org);
      const overall = (round - 1) * C.ORGS.length + pickNo;
      const startLevel = career.level === 'COL' && round <= C.PROMO.collegeStartRounds ? C.PROMO.collegeStart : 'R';
      C.Bullpen.historyFinish(career);
      let bonusAmt = Math.round(C.MONEY.draftBonus(round) * C.Career.stockMult(career) / 1000) * 1000;
      if (career.agent) bonusAmt = Math.round(bonusAmt * (1 + C.MONEY.agentBoost));
      C.Career.earn(career, bonusAmt);
      const bonus = `a ${C.Career.money(bonusAmt)} signing bonus` + (career.agent ? ' (your agent squeezed out extra)' : '');
      const from = career.level === 'HS' ? 'out of high school' : `after ${career.colYears} year${career.colYears === 1 ? '' : 's'} at ${career.school ? career.school.name : 'college'}`;
      career.draft = { round, pick: pickNo, overall, org: career.org.name, bonus: bonusAmt, age: career.age, from };
      career.events.push({ g: career.games, text: `Drafted ${from} at ${career.age}: round ${round} (#${overall} overall) by the ${career.org.name}.`, big: true });
      return { round, pick: pickNo, overall, org: career.org, bonus, startLevel, startTeam: career.affiliates[startLevel], from, age: career.age };
    },

    // The season this game belongs to: one row per season, level and team, like the back of a
    // baseball card. High school and college go by class year, pro ball by pro season.
    yearLine(career, lv) {
      const ys = (career.years = career.years || []);
      const team = career.team || { name: '?' };
      const kind = lv.id === 'HS' ? 'hs' : lv.id === 'COL' ? 'col' : 'pro';
      const n = kind === 'hs' ? Math.min(career.hsYear || C.HS_YEARS, C.HS_YEARS) : kind === 'col' ? (career.colYears || 1) : ((career.season && career.season.year) || 1);
      let y = ys.find((r) => !r.old && r.lv === lv.id && r.kind === kind && r.n === n && r.team === team.name);
      if (!y) {
        y = Object.assign(emptyStats(), { lv: lv.id, kind, n, age: career.age != null ? career.age : null, team: team.name, abbr: team.abbr || abbrFor(team.name), color: team.color || null });
        if (lv.id === 'HS') Object.assign(y, { gs: 0, cg: 0, sho: 0 });
        ys.push(y);
      }
      return y;
    },

    // Saves from before v85 kept only totals per level. Rebuild what we honestly can:
    // finished pro seasons have saves, holds and blown saves (and Pro League ERA from the
    // contract log); the full line for each level is kept as a total for those years.
    backfillYears(career) {
      const ys = (career.years = []);
      const seasons = career.seasons || [];
      const hist = (career.mlb && career.mlb.history) || [];
      LEVELS().forEach((lv) => {
        const S = career.stats && career.stats[lv.id];
        if (!S || !S.g) return;
        const mine = seasons.filter((x) => x.level === lv.id).sort((a, b) => a.year - b.year);
        const cur = career.level === lv.id;
        const kind = lv.id === 'HS' ? 'hs' : lv.id === 'COL' ? 'col' : 'pro';
        const teamOf = (name) => {
          const known = [career.team, career.org].concat(C.ORGS, Object.values(career.affiliates || {}));
          const t = known.find((x) => x && x.name === name) || null;
          return { team: name, abbr: (t && t.abbr) || abbrFor(name), color: (t && t.color) || null };
        };
        const full = (extra) => Object.assign(emptyStats(), S, extra, { lv: lv.id, kind, old: true });
        if (!mine.length) {
          // nothing per season: the whole level is one line
          let who = { team: null, abbr: null, color: null };
          const aff = career.affiliates && career.affiliates[lv.id];
          const sameOrg = career.draft && career.org && career.draft.org === career.org.name; // never traded: the farm club is known
          if (cur && career.team) who = teamOf(career.team.name);
          else if (aff && sameOrg) who = { team: aff.name, abbr: aff.abbr || abbrFor(aff.name), color: aff.color || null };
          else if (lv.id === 'COL' && career.school) who = { team: career.school.name, abbr: abbrFor(career.school.name), color: null };
          ys.push(full(Object.assign(who, { part: 'all', age: null, n: null })));
          return;
        }
        const sum = mine.reduce((a, x) => a + (x.sv || 0) + (x.bs || 0) + (x.hld || 0), 0);
        const mlbHist = lv.id === 'MLB' && hist.length === mine.length ? hist : null;
        if (mine.length === 1 && !cur && sum === S.sv + S.bs + (S.hld || 0)) {
          // one season holds every decision at this level: the whole line is that season's
          const x = mine[0];
          ys.push(full(Object.assign(teamOf(x.team), { part: 'full', age: x.age != null ? x.age : null, n: x.year, role: x.role || null })));
          return;
        }
        mine.forEach((x, i) => {
          const row = Object.assign(teamOf(x.team), { lv: lv.id, kind, n: x.year, age: x.age != null ? x.age : null, old: true, part: 'dec', role: x.role || null, sv: x.sv || 0, bs: x.bs || 0, hld: x.hld || 0 });
          if (mlbHist && mlbHist[i] && mlbHist[i].era != null) row.era = mlbHist[i].era;
          ys.push(row);
        });
        ys.push(full({ part: 'sum', team: null, abbr: null, color: null, age: null, n: null }));
      });
      return ys;
    },

    totals(career, ids) {
      const t = emptyStats();
      for (const id in career.stats) {
        if (ids && !ids.includes(id)) continue;
        for (const k in t) t[k] += career.stats[id][k] || 0;
      }
      return t;
    },

    era(st) { return st.outs ? ((st.r * 27) / st.outs).toFixed(2) : '-.--'; },
    whip(st) { return st.outs ? (((st.h + st.bb) * 3) / st.outs).toFixed(2) : '-.--'; },

  };
})(window.CLOSER);
