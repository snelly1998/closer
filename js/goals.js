/*
 * Season goals and gear.
 *
 * Goals: at the start of each pro season you get two or three real-baseball targets. An incentive
 * clause your agent negotiated (Pro League), a role goal from your manager, and in the minors a
 * promotion target from the front office. Hitting one pays out and moves trust; missing one costs a
 * little. Checked when the season ends.
 *
 * Gear: gloves, cleats, an arm sleeve and recovery tools, each with one small real effect, in three
 * tiers priced by your level. Gear wears out over a season or two of team games.
 *
 * No DOM: runs in node for the career sim.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const RANK = { LR: 1, MID: 2, SET: 3, CL: 4 };
  const PRO = ['R', 'A', 'HA', 'AA', 'AAA', 'MLB'];

  const G = (C.GOALS = {
    // the agent's incentive clause (Pro League, with an agent): target by role, bonus as a share of salary
    incentive: { CL: { stat: 'sv', min: 10, max: 22, base: 12 }, SET: { stat: 'hld', min: 6, max: 14, base: 8 }, MID: { stat: 'g', min: 16, max: 26, base: 20 }, LR: { stat: 'g', min: 14, max: 24, base: 18 } },
    bonusShare: 0.12, bonusMin: 100000, bonusMax: 2000000,
    role: { trust: 8, bond: 10, miss: -3 },
    promo: { org: 6, payGames: 10, miss: -2 },
  });

  const GEAR = (C.GEAR = {
    // one small effect each; tiers 1-3. price = level base x mult, life in team games
    items: {
      glove: { name: 'Glove', what: 'composure', fx: [1, 2, 3], desc: 'A glove that feels like part of your hand: +{v} composure.', tiers: ['Store-bought glove', 'Pro-model glove', 'Custom kip-leather glove'] },
      cleats: { name: 'Cleats', what: 'stamina', fx: [1, 2, 3], desc: 'Better footing on the mound: +{v} stamina.', tiers: ['Molded cleats', 'Metal spikes', 'Custom-fit spikes'] },
      sleeve: { name: 'Arm sleeve', what: 'injury', fx: [0.92, 0.85, 0.78], desc: 'Keeps the arm warm: {v}% lower injury risk.', tiers: ['Compression sleeve', 'Heated sleeve', 'Smart sleeve with load tracking'] },
      recovery: { name: 'Recovery tools', what: 'recovery', fx: [1.05, 1.1, 1.15], desc: 'Bounce back faster: +{v}% arm energy back on days off.', tiers: ['Foam roller and bands', 'Massage gun', 'Compression boots and a cold tub'] },
    },
    mult: [4, 12, 30],     // x the level's per-game pay
    life: [60, 90, 120],   // team games before it's worn out
    mlbBase: 13000,        // the Pro League's per-game base for prices
  });

  const base = (lv) => (lv === 'MLB' ? GEAR.mlbBase : C.MONEY.pay[lv] || 1000);

  const Goals = (C.Goals = {
    /* ---------- season goals ---------- */
    // a new season: set this year's goals (once per year, kept through promotions)
    start(career) {
      if (!C.Career.isPro(career) || !career.season) return null;
      const year = career.season.year;
      if (career.goals && career.goals.year === year) return career.goals;
      const lv = career.level, role = career.role || 'MID';
      const list = [];
      // the agent's clause
      if (career.agent && lv === 'MLB') {
        const I = G.incentive[role] || G.incentive.MID;
        const last = (career.seasons || []).filter((x) => x.level === 'MLB').slice(-1)[0];
        const had = last ? (I.stat === 'sv' ? last.sv : I.stat === 'hld' ? last.hld : 0) : 0;
        const n = clamp(Math.round(Math.max(I.base, had * 1.1)), I.min, I.max);
        const sal = (career.contract && career.contract.salary) || C.MONEY.mlbMin;
        const pay = Math.round(clamp(sal * G.bonusShare, G.bonusMin, G.bonusMax) / 5000) * 5000;
        const label = I.stat === 'sv' ? 'saves' : I.stat === 'hld' ? 'holds' : 'appearances';
        list.push({ id: 'inc', who: 'Your agent', text: `Incentive clause: ${n} ${label}`, stat: I.stat, n, pay, reward: `${C.Career.money(pay)} bonus` });
      }
      // the manager's role goal
      if (role === 'CL') list.push({ id: 'role', who: 'Your manager', text: 'Keep the closer\'s job all season', keep: 'CL', reward: 'Team trust' });
      else {
        const up = Object.keys(RANK).find((r) => RANK[r] === RANK[role] + 1);
        list.push({ id: 'role', who: 'Your manager', text: `Earn the ${C.BULLPEN.roles[up].name.toLowerCase()} job`, need: up, reward: 'Team trust' });
      }
      // the front office in the minors
      if (lv !== 'MLB') {
        const nx = C.CAREER_LEVELS.find((l) => l.id === PRO[PRO.indexOf(lv) + 1]);
        if (nx) list.push({ id: 'promo', who: 'The front office', text: `Earn a promotion to ${nx.name}`, from: lv, pay: Math.round(base(lv) * G.promo.payGames), reward: `Org trust and ${C.Career.money(Math.round(base(lv) * G.promo.payGames))}` });
      }
      career.goals = { year, list, c: { sv: 0, hld: 0, g: 0 } };
      return career.goals;
    },
    // after every game you pitch
    afterGame(career, kind) {
      const g = career.goals;
      if (!g || !career.season || g.year !== career.season.year || !C.Career.isPro(career)) return;
      g.c.g++;
      if (kind === 'SV') g.c.sv++;
      if (kind === 'HLD') g.c.hld++;
      if (career.role !== 'CL') g.lostCL = g.lostCL || g.list.some((x) => x.keep === 'CL');
      // goals that are already done
      for (const x of g.list) if (!x.done && Goals.met(career, x)) x.done = true;
    },
    // how far along a goal is: { cur, n } for counted goals, or a met flag
    progress(career, x) {
      const g = career.goals;
      if (x.stat) return { cur: Math.min(x.n, g.c[x.stat] || 0), n: x.n };
      return { met: Goals.met(career, x) };
    },
    met(career, x) {
      const g = career.goals;
      if (x.stat) return (g.c[x.stat] || 0) >= x.n;
      if (x.keep) return career.role === x.keep && !g.lostCL;
      if (x.need) return RANK[career.role] >= RANK[x.need];
      if (x.from) return PRO.indexOf(career.level) > PRO.indexOf(x.from);
      return false;
    },
    // the season's over: pay out and settle up. Returns lines for the events log
    finish(career) {
      const g = career.goals;
      if (!g || g.settled || !career.season || g.year !== career.season.year) return [];
      g.settled = true;
      const out = [];
      const me = C.Bullpen.me(career);
      for (const x of g.list) {
        const ok = x.done || Goals.met(career, x);
        x.ok = ok;
        if (x.id === 'inc') {
          if (ok) { career.cash += x.pay; career.earned = (career.earned || 0) + x.pay; }
          out.push(ok ? `Hit your incentive (${x.text.replace('Incentive clause: ', '')}): ${C.Career.money(x.pay)} bonus.` : `Missed your incentive clause (${x.text.replace('Incentive clause: ', '')}).`);
        } else if (x.id === 'role') {
          if (me) me.tt = clamp(me.tt + (ok ? G.role.trust : G.role.miss), 0, 100);
          if (ok && C.Story) { const m = C.Story.manager(career); if (m) C.Story.bump(career, m.key, G.role.bond); }
          out.push(ok ? `Season goal met: ${x.text.toLowerCase()}. Your manager noticed.` : `Season goal missed: ${x.text.toLowerCase()}.`);
        } else if (x.id === 'promo') {
          C.Bullpen.bumpOT(career, ok ? G.promo.org : G.promo.miss);
          if (ok) { career.cash += x.pay; career.earned = (career.earned || 0) + x.pay; }
          out.push(ok ? `Season goal met: ${x.text.toLowerCase()}. Bonus ${C.Career.money(x.pay)}.` : `Season goal missed: ${x.text.toLowerCase()}.`);
        }
      }
      g.done = out;
      return out;
    },
  });

  const Gear = (C.Gear = {
    tier(career, k) { const g = career.gear && career.gear[k]; return g && g.left > 0 ? g.tier : 0; },
    price(career, k, tier) { return Math.round(base(career.level) * GEAR.mult[tier - 1] / 100) * 100; },
    fx(career, k) { const t = Gear.tier(career, k); return t ? GEAR.items[k].fx[t - 1] : null; },
    desc(k, tier) {
      const I = GEAR.items[k], v = I.fx[tier - 1];
      return I.desc.replace('{v}', I.what === 'injury' ? Math.round((1 - v) * 100) : I.what === 'recovery' ? Math.round((v - 1) * 100) : v);
    },
    buy(career, k, tier) {
      const I = GEAR.items[k];
      if (!I || !C.Career.isPro(career) || tier < 1 || tier > 3) return false;
      const cost = Gear.price(career, k, tier);
      if (career.cash < cost) return false;
      career.cash -= cost;
      career.spentTraining = (career.spentTraining || 0) + cost;
      career.gear = career.gear || {};
      career.gear[k] = { tier, left: GEAR.life[tier - 1] };
      career.events.push({ g: career.games, text: `Bought new gear: ${I.tiers[tier - 1].toLowerCase()} (${C.Career.money(cost)}).` });
      return true;
    },
    // a schedule game went by: gear wears out
    wear(career) {
      if (!career.gear) return;
      for (const k in career.gear) {
        const g = career.gear[k];
        if (g.left > 0 && --g.left === 0) career.events.push({ g: career.games, text: `Your ${GEAR.items[k].tiers[g.tier - 1].toLowerCase()} wore out.`, bad: true });
      }
    },
    // what gear adds on game day
    apply(career, p) {
      const c = Gear.fx(career, 'glove'), s = Gear.fx(career, 'cleats');
      if (c) p.attributes.composure = clamp(p.attributes.composure + c, C.ATTRIBUTES.composure.min, C.ATTRIBUTES.composure.max);
      if (s) p.attributes.stamina = clamp(p.attributes.stamina + s, C.ATTRIBUTES.stamina.min, C.ATTRIBUTES.stamina.max);
      return p;
    },
    injuryMult(career) { return Gear.fx(career, 'sleeve') || 1; },
    recoveryMult(career) { return Gear.fx(career, 'recovery') || 1; },
  });
})(window.CLOSER);
