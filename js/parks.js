/*
 * Ballparks and weather.
 *
 * Every Pro League city plays in a park with its real big-league outfield:
 * distances down the lines, to the gaps and to centre, and the wall height at
 * each of those five points (Statcast's 2026 park dimensions). Parks only show
 * the city and a made-up name. Minor-league, college and high school parks use
 * generic dimensions, a little different from town to town.
 *
 * Each game also gets weather: temperature (by city and time of year), wind
 * and, where there is one, whether the roof is open. Warm, thin air carries fly
 * balls farther and takes a little bite off breaking balls; wind blowing out
 * helps, blowing in hurts.
 *
 * Spray angles are in degrees from straight away centre: -45 is the left field
 * line, 0 is centre, +45 is the right field line.
 */
(function (C) {
  'use strict';

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const KEYS = [-45, -22.5, 0, 22.5, 45]; // LF line, LF gap, CF, RF gap, RF line

  // abbr: [LF, LG, CF, RG, RF] distances (ft), [same five] wall heights (ft), altitude (ft), roof, climate
  // climate: night temperature (°F) early in the season and at midsummer, and how windy it gets
  // roof: 'dome' always closed, 'retract' closed for heat, cold or rain
  const PRO = {
    NY: { dist: [318, 392, 408, 364, 313], wall: [8, 8, 8, 8, 8], alt: 55, clim: [55, 80, 8], suffix: 'Stadium' },
    NYB: { dist: [334, 368, 407, 372, 330], wall: [8, 8, 8, 8, 10], alt: 20, clim: [55, 80, 9], suffix: 'Field' },
    BOS: { dist: [309, 345, 388, 378, 299], wall: [37, 37, 17, 4, 4], alt: 20, clim: [50, 78, 10], suffix: 'Park',
      deep: [14, 417], note: 'a 37-foot wall in left, a deep triangle in right-center and a short porch down the right field line' },
    PHI: { dist: [328, 375, 402, 370, 330], wall: [11, 10, 6, 12, 12], alt: 20, clim: [57, 82, 8], suffix: 'Park' },
    TOR: { dist: [328, 381, 400, 373, 328], wall: [14, 10, 8, 11, 12], alt: 300, clim: [46, 76, 9], roof: 'retract', suffix: 'Centre' },
    ATL: { dist: [335, 386, 400, 379, 326], wall: [5, 8, 8, 15, 15], alt: 1050, clim: [64, 84, 6], suffix: 'Park' },
    MIA: { dist: [344, 387, 396, 384, 335], wall: [11, 11, 8, 8, 11], alt: 10, clim: [77, 86, 9], roof: 'retract', suffix: 'Park' },
    SEA: { dist: [331, 379, 401, 382, 327], wall: [8, 8, 8, 8, 8], alt: 15, clim: [52, 68, 8], roof: 'retract', suffix: 'Field' },
    LA: { dist: [327, 372, 395, 372, 326], wall: [4, 8, 8, 8, 3], alt: 500, clim: [62, 74, 5], suffix: 'Stadium' },
    DEN: { dist: [347, 408, 415, 385, 351], wall: [12, 8, 8, 16, 16], alt: 5200, clim: [52, 80, 8], suffix: 'Field',
      note: 'a mile high: the thin air carries fly balls and flattens breaking balls' },
    HOU: { dist: [315, 367, 409, 378, 325], wall: [18, 24, 9, 10, 6], alt: 40, clim: [72, 88, 7], roof: 'retract', suffix: 'Park',
      note: 'a short, tall left field wall with seats hanging over it' },
    SF: { dist: [340, 377, 391, 411, 304], wall: [8, 8, 9, 7, 24], alt: 10, clim: [56, 61, 13], windFrom: 'RF', suffix: 'Park',
      note: 'a 24-foot brick wall in right, a huge right-center gap and wind off the bay' },
    CHI: { dist: [354, 356, 397, 379, 349], wall: [11, 11, 11, 11, 11], alt: 595, clim: [50, 78, 12], windSwing: true, suffix: 'Field',
      note: 'ivy on brick, and the lake wind decides whether it is blowing out or in' },
    CHE: { dist: [328, 379, 400, 380, 335], wall: [7, 7, 7, 7, 7], alt: 595, clim: [50, 78, 10], suffix: 'Field' },
    WSH: { dist: [336, 377, 402, 370, 335], wall: [9, 8, 7, 14, 16], alt: 25, clim: [58, 84, 7], suffix: 'Park' },
    DET: { dist: [343, 384, 412, 391, 327], wall: [8, 7, 7, 7, 9], alt: 585, clim: [50, 76, 9], suffix: 'Park' },
    STL: { dist: [335, 390, 400, 391, 335], wall: [7, 7, 7, 7, 7], alt: 455, clim: [58, 84, 7], suffix: 'Stadium' },
    DAL: { dist: [328, 381, 406, 373, 321], wall: [8, 8, 8, 6, 8], alt: 550, clim: [68, 90, 10], roof: 'retract', suffix: 'Field' },
    SD: { dist: [335, 381, 396, 389, 322], wall: [4, 6, 7, 7, 10], alt: 20, clim: [62, 71, 7], suffix: 'Park' },
    MIN: { dist: [338, 382, 404, 373, 328], wall: [8, 8, 8, 23, 20], alt: 815, clim: [50, 78, 10], suffix: 'Field' },
    BAL: { dist: [333, 371, 400, 386, 318], wall: [6, 6, 6, 6, 20], alt: 20, clim: [57, 82, 8], suffix: 'Park' },
    PIT: { dist: [324, 400, 398, 378, 319], wall: [5, 5, 10, 10, 22], alt: 730, clim: [52, 76, 7], suffix: 'Park' },
    CLE: { dist: [325, 368, 400, 375, 325], wall: [20, 20, 8, 8, 12], alt: 650, clim: [50, 75, 10], suffix: 'Field' },
    CIN: { dist: [328, 376, 404, 368, 324], wall: [11, 11, 8, 8, 12], alt: 490, clim: [56, 80, 7], suffix: 'Park' },
    TB: { dist: [313, 383, 404, 384, 320], wall: [5, 11, 9, 11, 9], alt: 15, clim: [72, 72, 0], roof: 'dome', suffix: 'Field' },
    MIL: { dist: [341, 371, 399, 377, 345], wall: [15, 7, 7, 7, 7], alt: 635, clim: [47, 75, 10], roof: 'retract', suffix: 'Field' },
    KC: { dist: [325, 384, 410, 384, 326], wall: [8, 7, 8, 7, 8], alt: 750, clim: [58, 84, 10], suffix: 'Stadium' },
    PHX: { dist: [329, 389, 406, 389, 334], wall: [8, 7, 24, 7, 8], alt: 1080, clim: [80, 100, 6], roof: 'retract', suffix: 'Field' },
    ANA: { dist: [330, 386, 398, 369, 330], wall: [3, 7, 7, 7, 3], alt: 160, clim: [63, 76, 6], suffix: 'Stadium' },
  };
  // the second Los Angeles club shares the first one's park, like Los Angeles clubs once did
  PRO.LAS = Object.assign({}, PRO.LA, { shared: 'LA' });

  // generic parks below the Pro League: [LF, LG, CF, RG, RF], wall height, how much they vary
  const GENERIC = {
    HS: { dist: [315, 355, 385, 355, 315], wall: 6, vary: 15, alt: 300, clim: [62, 74, 8], name: 'High School Field' },
    COL: { dist: [330, 370, 400, 370, 330], wall: 9, vary: 10, alt: 300, clim: [62, 76, 8], name: 'Field' },
    MINOR: { dist: [330, 375, 400, 375, 330], wall: 10, vary: 10, alt: 400, clim: [56, 80, 8], name: 'Park' },
  };

  // Hash a string to a 32-bit seed
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  function nickname(team) {
    if (!team || !team.name) return '';
    const words = team.name.split(' ');
    // the nickname is the last word, or the last two for "Red Sox"-style names we don't use; keep it simple
    return words[words.length - 1];
  }
  function cityOf(team) {
    if (!team || !team.name) return '';
    const w = team.name.split(' ');
    return w.slice(0, -1).join(' ') || team.name;
  }

  function proPark(team) {
    const d = PRO[team.abbr];
    if (!d) return null;
    const host = d.shared ? (C.ORGS.concat(C.ORGS_MORE || []).find((o) => o.abbr === d.shared) || team) : team;
    return {
      key: 'pro:' + (d.shared || team.abbr),
      pro: true,
      city: cityOf(host),
      name: `${nickname(host)} ${d.suffix}`,
      shared: d.shared ? host.name : null,
      dist: d.dist.slice(), wall: d.wall.slice(), deep: d.deep || null,
      alt: d.alt, roof: d.roof || null, clim: d.clim, windFrom: d.windFrom || null, windSwing: !!d.windSwing,
      note: d.note || null,
    };
  }

  function genericPark(team, level) {
    const g = level === 'HS' ? GENERIC.HS : level === 'COL' ? GENERIC.COL : GENERIC.MINOR;
    const rng = C.makeRng(hash((team && team.name) || level));
    const v = () => Math.round((rng() - 0.5) * g.vary);
    const lines = v(), gaps = v(), cf = v();
    const wall = [0, 0, 0, 0, 0].map(() => g.wall);
    // one wall that stands out, now and then
    if (rng() < 0.35) wall[Math.floor(rng() * 5)] = g.wall + 6 + Math.round(rng() * 10);
    const city = team && team.name ? cityOf(team) : '';
    return {
      key: (level || 'X') + ':' + ((team && team.name) || ''),
      pro: false,
      city,
      name: level === 'HS' ? (city ? city + ' ' : '') + g.name : `${nickname(team) || 'Municipal'} ${g.name}`,
      dist: [g.dist[0] + lines + v() / 3, g.dist[1] + gaps, g.dist[2] + cf, g.dist[3] + gaps, g.dist[4] + lines + v() / 3].map(Math.round),
      wall, deep: null, alt: g.alt, roof: null, clim: g.clim, note: null,
    };
  }

  // a neutral, average big-league park (quick play fallbacks, tournaments abroad)
  const NEUTRAL = { key: 'neutral', pro: true, city: '', name: 'Neutral Site', dist: [330, 377, 402, 377, 328], wall: [8, 8, 8, 8, 8], deep: null, alt: 300, roof: null, clim: [60, 78, 8], note: null };

  /* ---------- shape ---------- */

  // smooth curve through the five points (Catmull-Rom in angle), plus a deep corner where a park has one
  function wallDist(park, deg) {
    const d = park.dist;
    const a = clamp(deg, -45, 45);
    const i = clamp(Math.floor((a + 45) / 22.5), 0, 3);
    const t = (a - KEYS[i]) / 22.5;
    const p0 = d[Math.max(0, i - 1)], p1 = d[i], p2 = d[i + 1], p3 = d[Math.min(4, i + 2)];
    const t2 = t * t, t3 = t2 * t;
    let r = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
    // keep the curve from overshooting past the points either side
    r = clamp(r, Math.min(p1, p2) - 4, Math.max(p1, p2) + 4);
    if (park.deep) {
      const [da, dd] = park.deep, w = 9;
      const k = Math.max(0, 1 - Math.abs(a - da) / w);
      if (k > 0) r = Math.max(r, lerp(r, dd, k * k * (3 - 2 * k)));
    }
    return r;
  }
  // wall height: each of the five points owns the stretch of wall around it
  function wallHeight(park, deg) {
    const i = clamp(Math.round((clamp(deg, -45, 45) + 45) / 22.5), 0, 4);
    return park.wall[i];
  }
  // league-average outfield, to compare a park against
  const AVG = { dist: [331, 380, 403, 377, 328], wall: [9, 9, 9, 9, 9], deep: null };

  /* ---------- weather ---------- */

  const WIND_NAMES = [
    [-45, 'out to left'], [0, 'out to center'], [45, 'out to right'],
    [90, 'left to right'], [135, 'in from left'], [180, 'in from center'], [-135, 'in from right'], [-90, 'right to left'],
  ];
  function windName(toward) {
    let best = WIND_NAMES[0], bd = 999;
    for (const w of WIND_NAMES) {
      let d = Math.abs(((toward - w[0]) % 360 + 540) % 360 - 180);
      if (d < bd) { bd = d; best = w; }
    }
    return best[1];
  }

  // seasonFrac 0 = opening day, 1 = the last day of the regular season (null: any time)
  function makeWeather(park, rng, seasonFrac) {
    const f = seasonFrac == null ? rng() : clamp(seasonFrac, 0, 1.15);
    const summer = clamp(1 - Math.pow((f - 0.6) / 0.6, 2), 0, 1);
    const [cold, hot, windy] = park.clim;
    let temp = Math.round(lerp(cold, hot, summer) + (rng() + rng() + rng() - 1.5) * 9);
    const rain = rng() < 0.12;
    let roof = null;
    if (park.roof === 'dome') roof = 'closed';
    else if (park.roof === 'retract') roof = temp < 60 || temp > 84 || rain ? 'closed' : 'open';
    let windMph = 0, toward = 0;
    if (roof !== 'closed') {
      windMph = Math.max(0, Math.round(windy * (0.25 + rng() * 1.1) + (rng() < 0.1 ? 6 : 0)));
      toward = Math.round(rng() * 8) * 45 - 180;
      // off the bay: mostly blowing in from right and across toward left
      if (park.windFrom === 'RF' && rng() < 0.65) toward = [-90, -135, -135, 180][Math.floor(rng() * 4)];
      // by the lake: usually blowing straight out or straight in
      if (park.windSwing && rng() < 0.7) toward = rng() < 0.5 ? [-45, 0, 45][Math.floor(rng() * 3)] : 180;
      if (windMph < 3) windMph = 0;
    } else temp = 72;
    return {
      temp, roof, rain: rain && roof !== 'closed' && !park.roof, windMph, toward: ((toward + 540) % 360) - 180,
      wind: windMph ? `${windMph} mph ${windName(toward)}` : roof === 'closed' ? 'roof closed' : 'calm',
    };
  }

  // air density against a 70°F night at sea level (dry air: pressure falls with altitude, density with heat)
  function airRatio(alt, temp) {
    return Math.exp(-alt / 27000) * (530 / (460 + temp));
  }

  /* ---------- effects on the ball ---------- */

  const T = {
    carryPerThin: 140, // feet of carry on a deep fly for air 100% thinner (Denver gets about +24 ft)
    windFt: 3, // feet of carry per mph of wind straight out
    wallFt: 1.1, // a foot of wall is worth about a foot of distance on a ball coming down at that angle
    hrPerFt: 0.02, // home run chance changes ~2% per foot of extra carry over the fence
    hrNorm: 1.23, // divides out the league-wide average so the 30 parks average out to 1 (set below)
    breakPerThin: 0.8, // break scales with air density
    simNorm: { hr: 0.912, s2: 1.054, s3: 1.005 }, // league-wide averages of simFactors, divided out
  };
  // extra feet a deep fly carries today toward this spray angle
  function carry(env, deg) {
    const w = env.weather;
    const thin = 1 - airRatio(env.park.alt, w.temp);
    let ft = thin * T.carryPerThin;
    if (w.windMph) ft += w.windMph * T.windFt * Math.cos(((w.toward - deg) * Math.PI) / 180);
    return ft;
  }
  // how much easier (positive) or harder a home run is toward this angle than in an average park on a calm 70° night
  function hrMargin(env, deg) {
    const p = env.park;
    const fence = wallDist(p, deg) - wallDist(AVG, deg);
    const wall = (wallHeight(p, deg) - 9) * T.wallFt;
    return carry(env, deg) - fence - wall;
  }

  C.Parks = {
    PRO, GENERIC, NEUTRAL, AVG, T,
    wallDist, wallHeight, makeWeather, airRatio, carry, hrMargin, windName,
    hrMult: (env, deg) => clamp(Math.exp(hrMargin(env, deg) * T.hrPerFt) / T.hrNorm, 0.3, 2.6),
    breakMult: (env) => 1 - (1 - airRatio(env.park.alt, env.weather.temp)) * T.breakPerThin,

    /*
     * For the background game sim, which has no spray angles: how this park and tonight's weather
     * scale home runs, doubles and triples against the league, averaged over where fly balls go
     * (right- and left-handed hitters, pull-heavy). Normalized so the 30 parks average about 1.
     */
    simFactors(env) {
      if (!env || !env.park || !env.weather) return null;
      let hr = 0, s2 = 0, s3 = 0, wsum = 0;
      for (let d = -44; d <= 44; d += 4) {
        // half the hitters pull to left, half to right: spread about 21 degrees around +/-13
        const w = Math.exp(-((d + 13) ** 2) / 882) + Math.exp(-((d - 13) ** 2) / 882);
        const deep = (wallDist(env.park, d) - wallDist(AVG, d)) / 150;
        const short = Math.max(0, -deep * 150) * (wallHeight(env.park, d) >= 12 ? 1.5 : 1);
        hr += w * C.Parks.hrMult(env, d);
        s2 += w * (1 + clamp(deep, -0.08, 0.15) * 1.2 + short * 0.012 + (wallHeight(env.park, d) >= 14 ? 0.08 : 0));
        s3 += w * (1 + clamp(deep, -0.08, 0.15) * 7);
        wsum += w;
      }
      const N = T.simNorm;
      return { hr: +(hr / wsum / N.hr).toFixed(3), s2: +(s2 / wsum / N.s2).toFixed(3), s3: +(s3 / wsum / N.s3).toFixed(3) };
    },

    parkFor(team, level) {
      if (!team) return NEUTRAL;
      if (level === 'MLB' || level == null) return proPark(team) || (level == null ? NEUTRAL : genericPark(team, 'MINOR'));
      return genericPark(team, level === 'HS' || level === 'COL' ? level : 'MINOR');
    },

    // Where this game is played and the weather there. opts: us, them, level, seed, seasonFrac, neutral, venue ('us'|'them')
    forGame(opts) {
      opts = opts || {};
      const rng = C.makeRng(opts.seed == null ? null : (opts.seed ^ 0x5eed1) >>> 0);
      let home = opts.venue || (rng() < 0.5 ? 'us' : 'them');
      let park;
      if (opts.neutral && opts.level === 'WBC') {
        // the international tournament is played in big-league parks
        home = null;
        const hosts = ['MIA', 'HOU', 'TOR', 'PHX', 'SD', 'LA'];
        const abbr = hosts[Math.floor(rng() * hosts.length)];
        park = proPark((C.ORGS.concat(C.ORGS_MORE || []).find((o) => o.abbr === abbr)) || { name: 'Host Park', abbr });
      } else if (opts.neutral) {
        home = null;
        park = opts.level === 'HS' || opts.level === 'COL' ? Object.assign(genericPark({ name: 'Championship ' + opts.level }, opts.level), { city: '' }) : NEUTRAL;
        if (opts.level === 'HS') park = Object.assign({}, park, { name: 'State Championship Field' });
        if (opts.level === 'COL') park = Object.assign({}, park, { name: 'Tournament Park' });
      } else park = C.Parks.parkFor(home === 'us' ? opts.us : opts.them, opts.level);
      const weather = makeWeather(park, rng, opts.seasonFrac);
      return { park, weather, home };
    },

    // one-line summary for a card
    summary(env) {
      const w = env.weather, p = env.park;
      const bits = [`${w.temp}°F`, w.wind];
      if (p.roof === 'dome') bits[1] = 'indoors';
      if (w.rain) bits.push('light rain');
      if (p.alt >= 3000) bits.push(`${p.alt.toLocaleString()} ft up`);
      return bits.join(' · ');
    },
    // carry today vs. an average night, as a word for the card
    carryWord(env) {
      const c = carry(env, 0);
      return c > 14 ? 'Ball flying' : c > 5 ? 'Carrying well' : c < -10 ? 'Knocking it down' : c < -4 ? 'Holding it up' : 'Neutral air';
    },
  };
})((window.CLOSER = window.CLOSER || {}));
