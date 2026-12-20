/*
 * Your people and your story.
 *
 * The cast: your catcher, your manager, your pitching coach, your agent and the reliever you're
 * fighting for a job, each with a bond (0-100) that remembers what you did. Bonds do real things:
 * a catcher you trust makes following his signs pay off more, a manager's personality changes how
 * fast he trusts you, a coach you get on with charges less, an agent who likes you fights harder.
 *
 * The story: arcs that only start when something really happens in your career (you take a
 * veteran's job, you get traded, the home crowd turns on you). Each arc is a few scenes with
 * choices, and many end in a story outing: a real game with stakes the story set.
 *
 * No DOM: runs in node for the career sim.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const pickOf = (rng, arr) => arr[Math.floor(rng() * arr.length)];
  const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m));

  const K = (C.STORY = {
    gap: 4,             // your outings between story scenes
    expire: 40,         // outings a story outing waits for before the arc quietly ends
    bond: { start: 30, followPitch: 0.25, outingCap: 4, coachSession: 3 },
    catcherBonus: 0.03, // extra accuracy for following signs, at bond 100 (the base is C.SIGNS.bonus)
    coachDiscount: 0.15, // off coaching sessions at bond 100
    agentBoost: 0.05,   // on contracts at bond 100
    styles: {
      hook: { label: 'Quick hook', desc: 'Loses faith fast after a bad outing.', down: 1.3, up: 1 },
      loyal: { label: 'Loyal', desc: 'Sticks with his guys through a rough patch.', down: 0.7, up: 1 },
      numbers: { label: 'Numbers guy', desc: 'Goes by the stats: good outings count for a little more, bad ones too.', down: 1.1, up: 1.15 },
    },
    lowFans: 36,        // the boo line
    gifts: ['rocking chair', 'cooler', 'guitar from the house band', 'painting of you on the mound', 'fishing boat', 'case of local wine', 'pair of cowboy boots', 'base from the infield'],
    lowMedia: 35,       // the beat writer smells a story
    lowChem: 35,        // the clubhouse has had enough of you
    idle: 5,            // team games in a row without you, healthy (the doghouse)
    lowTrust: 32,       // team trust that gets you in the doghouse
    losing: 8,          // games under .500 before the GM starts asking questions
    skim: 0.04,         // share of a contract a crooked agent skims
    writerHof: 3,       // Hall of Fame vote points the beat writer can swing, either way
    radio: ['The Morning Drive', 'Sports Talk Tonight', 'The Bullpen Hour', 'Drive Time with Dutch'],
    kidNames: ['Mason', 'Ava', 'Leo', 'Mia', 'Eli', 'Sofia', 'Noah', 'Lily', 'Diego', 'Nora'],
  });

  const S = (C.Story = {
    /* ---------- state ---------- */
    state(career) {
      if (!career.story) career.story = { active: {}, done: {}, flags: {}, last: -99, low: 0, outing: null };
      return career.story;
    },
    cast(career) {
      if (!career.cast) career.cast = { mgr: {}, coach: {}, agent: null, bonds: {} };
      return career.cast;
    },
    bond(career, key) { const b = S.cast(career).bonds; return b[key] != null ? b[key] : K.bond.start; },
    bump(career, key, d) {
      if (!key || !d) return 0;
      const b = S.cast(career).bonds;
      b[key] = Math.round(clamp(S.bond(career, key) + d, 0, 100) * 10) / 10;
      return b[key];
    },
    newName(career, salt) {
      const rng = C.makeRng(hash(career.seed + '|' + salt));
      const N = C.NAMES_MORE || C.NAMES;
      return pickOf(rng, N.first) + ' ' + pickOf(rng, N.last);
    },
    // the manager of a team: a name and a personality that stay with that club
    manager(career, team) {
      team = team || career.team;
      if (!team || !C.Career.isPro(career)) return null;
      const m = S.cast(career).mgr;
      if (!m[team.name]) {
        const rng = C.makeRng(hash(career.seed + '|mgr|' + team.name));
        m[team.name] = { n: S.newName(career, 'mgr|' + team.name), style: pickOf(rng, Object.keys(K.styles)) };
      }
      return Object.assign({ key: 'mgr:' + team.name, team: team.name }, m[team.name]);
    },
    coach(career, team) {
      team = team || career.team;
      if (!team) return null;
      const m = S.cast(career).coach;
      if (!m[team.name]) m[team.name] = { n: S.newName(career, 'coach|' + team.name) };
      return Object.assign({ key: 'coach:' + team.name }, m[team.name]);
    },
    agent(career) {
      if (!career.agent) return null;
      const c = S.cast(career);
      if (!c.agent) c.agent = { n: S.newName(career, 'agent' + (c.agentN ? '|' + c.agentN : '')), hired: career.level };
      return Object.assign({ key: 'agent' }, c.agent);
    },
    // your catcher: the real one on your club (the living league), if there is one
    catcher(career) {
      if (!C.People || !C.People.has(career) || !C.Career.isPro(career) || !career.team) return null;
      const nine = C.People.lineup(career, career.team);
      const c = nine && nine.find((b) => b.pos === 'C');
      return c ? { key: 'p' + c.pid, pid: c.pid, n: c.name } : null;
    },
    // the arm you're fighting for a job: the one just above you on the depth chart (or just below, if you're on top)
    rival(career) {
      const pen = career.pen;
      if (!pen || !C.Career.isPro(career)) return null;
      const arms = pen.arms.slice().sort((a, b) => b.tt - a.tt);
      const i = arms.findIndex((a) => a.me);
      const r = arms[i - 1] || arms[i + 1];
      return r && r.pid ? { key: 'p' + r.pid, pid: r.pid, n: r.name, role: r.role, above: !!arms[i - 1] } : null;
    },

    /* ---------- what bonds do ---------- */
    signBonus(career) {
      const c = S.catcher(career);
      return (C.SIGNS.bonus || 0) + (c ? K.catcherBonus * S.bond(career, c.key) / 100 : 0);
    },
    trustMult(career, d) {
      const m = S.manager(career);
      const st = m && K.styles[m.style];
      if (!st) return 1;
      return d < 0 ? st.down : st.up;
    },
    // the beat writer's ballot (arc 17): +/- a few points of the Hall of Fame vote
    hofAdj(career) {
      if (career.fixBan) return -999; // fixed a game: off the ballot
      const c = S.cast(career);
      if (c.bonds.writer == null) return 0;
      return Math.round((c.bonds.writer - 50) / 50 * K.writerHof * 10) / 10;
    },
    // a new manager (the old one was fired): new name, new style, trust starts over
    fireManager(career) {
      const team = career.team;
      if (!team) return null;
      const m = S.cast(career).mgr, old = m[team.name];
      const n = (S.cast(career).fired = (S.cast(career).fired || 0) + 1);
      const rng = C.makeRng(hash(career.seed + '|mgr|' + team.name + '|' + n));
      m[team.name] = { n: S.newName(career, 'mgr|' + team.name + '|' + n), style: pickOf(rng, Object.keys(K.styles)) };
      const me = C.Bullpen.me(career);
      if (me) me.tt = 50;
      return old;
    },
    coachPrice(career) { const c = S.coach(career); return c ? 1 - K.coachDiscount * S.bond(career, c.key) / 100 : 1; },
    agentMult(career) {
      const st = S.state(career);
      if (st.flags.badmouth != null && (career.season ? career.season.year : 0) <= st.flags.badmouth) return 0.9; // a fired agent badmouths you for a winter
      const a = S.agent(career); return a ? 1 + K.agentBoost * S.bond(career, a.key) / 100 : 1;
    },

    // the people card on the Clubhouse tab
    people(career) {
      const out = [];
      const add = (role, who, extra) => { if (who) out.push(Object.assign({ role, name: who.n, pid: who.pid || null, bond: Math.round(S.bond(career, who.key)) }, extra || {})); };
      add('Catcher', S.catcher(career), { what: 'Trust makes following his signs more accurate.' });
      const m = S.manager(career);
      if (m) add('Manager', m, { tag: K.styles[m.style].label, what: K.styles[m.style].desc });
      add('Pitching coach', S.coach(career), { what: 'Get on with him and coaching sessions cost less.' });
      add('Agent', S.agent(career), { what: 'Likes you, fights harder at the table.' });
      const r = S.rival(career);
      if (r) add(r.above ? 'Chasing his job' : 'After your job', r, { tag: (C.BULLPEN.roles[r.role] || {}).short, what: 'The arm next to you on the depth chart.' });
      return out;
    },

    /* ---------- moments: the career tells the story what happened ---------- */
    // after every game you pitch
    afterGame(career, game) {
      if (career.wbc && !career.wbc.over) return;
      if (!C.Career.isPro(career)) return;
      const st = S.state(career);
      // your catcher: following his signs builds trust (a little per pitch, capped per outing)
      const c = S.catcher(career);
      if (c && game.followN) S.bump(career, c.key, Math.min(K.bond.outingCap, game.followN * K.bond.followPitch));
      // a story outing just finished
      if (game.story && st.outing && game.story.arc === st.outing.arc) {
        const o = st.outing;
        st.outing = null;
        const ok = S.judge(game, o.rule);
        const a = st.active[o.arc];
        if (a) { a.step = ok ? o.ok : o.fail; a.wait = false; a.result = ok; }
      }
      if (st.outing && career.games - st.outing.at > K.expire) {
        const arc = st.outing.arc;
        st.outing = null;
        S.end(career, arc, 'expired');
      }
      // what the story watches: idle stretches, role moves, how you're getting on with people
      const f = st.flags, sea = career.season, m0 = C.Bullpen.me(career);
      const day = sea ? sea.day : 0;
      f.idle = f.lastDay != null && sea && day > f.lastDay ? day - f.lastDay - 1 : 0;
      f.lastDay = day;
      const R = { CL: 4, SET: 3, MID: 2, LR: 1 };
      const role = m0 ? m0.role : null, mg = S.manager(career);
      if (f.role && role && R[role] !== R[f.role] && mg) {
        if (R[role] > R[f.role]) f.upBy = mg.key; else { f.downBy = mg.key; f.downAt = career.games; }
      }
      f.role = role;
      f.big = role === 'CL' || role === 'SET' ? (f.big || 0) + 1 : 0;
      const rp = C.Career.rep(career);
      f.lowMedia = rp.media < K.lowMedia ? (f.lowMedia || 0) + 1 : 0;
      f.lowChem = rp.chem < K.lowChem ? (f.lowChem || 0) + 1 : 0;
      const r0 = game.result || {};
      f.bs = /BS/.test(r0.decision || '') || r0.kind === 'BS';
      f.sv = !f.bs && (r0.kind === 'SV' || r0.decision === 'SV');
      if (f.sv) f.svN = (f.svN || 0) + 1;
      const yr = sea ? sea.year : 0;
      // who you've been dominating this season (sticky stuff), and how long your catcher has caught you
      if (game.them && game.them.name) {
        f.dom = f.dom && f.domY === yr ? f.dom : {}; f.domY = yr;
        const d = (f.dom[game.them.name] = f.dom[game.them.name] || { sv: 0, k: 0 });
        if (f.sv) { d.sv++; d.k += (game.line && game.line.k) || 0; }
      }
      if (c) { f.cSince = f.cSince || {}; if (f.cSince[c.key] == null) f.cSince[c.key] = yr; }
      if (career.il > 0) f.hurtAge = career.age;
      // the farewell tour: every park has a gift for you
      if (f.farewell === yr && game.them && (f.gifts || 0) < 8 && career.games % 4 === 0) {
        f.gifts = (f.gifts || 0) + 1;
        const what = K.gifts[(f.gifts - 1) % K.gifts.length];
        (career.trophies = career.trophies || []).push({ text: `A ${what} from the ${game.them.name}`, what, tour: 1, year: yr, age: career.age });
      }
      // who has the ninth: remember who had it before you, for the veteran arc
      if (career.pen) {
        const cl = career.pen.arms.find((a) => a.role === 'CL');
        const cur = cl ? (cl.me ? 'me' : cl.pid || null) : null;
        if (cur && cur !== st.flags.curCL) {
          st.flags.prevCL = st.flags.curCL || null;
          st.flags.curCL = cur;
          st.flags.clAt = career.games;
        }
      }
      // the crowd: how long it's been under the boo line
      st.low = C.Career.rep(career).fans < K.lowFans ? (st.low || 0) + 1 : 0;
      // Tommy John: the long way back starts here
      if ((career.tj || 0) > (f.tj || 0)) { f.tj = career.tj; if (S.check(career, 'tj')) return; }
      S.check(career, 'game', { playoff: !!game.playoff, sv: f.sv, them: game.them && game.them.name });
    },
    // the game sim has a no-hitter going into the 9th and you're coming in (arc 13)
    noHitter(career, next, pause) {
      const st = S.state(career);
      if (st.outing || !pause.sp) return;
      const sp = pause.sp;
      delete st.done.nohit;
      st.active.nohit = { step: null, wait: true, v: { sp, key: pause.spPid ? 'p' + pause.spPid : null }, at: career.games };
      st.outing = { arc: 'nohit', rule: 'no-hit', ok: 'done', fail: 'broke', at: career.games };
      next.story = { arc: 'nohit', rule: 'no-hit', banner: sp + ' has a no-hitter going', sub: 'The crowd booed when he came out. Don\'t give up a hit, even if you get the save.' };
    },
    // the club wants you to skip the national team after arm trouble (arc 12); true while the card is up
    wbcConflict(career, ct) {
      const f = S.state(career).flags;
      if (f.wbcGo === career.age || S.state(career).done.country) return false;
      const arm = (f.hurtAge != null && career.age - f.hurtAge <= 1) || (career.energy != null && career.energy < 40);
      if (!arm || !C.Career.isPro(career)) return false;
      return !!S.check(career, 'wbc', { country: ct.name });
    },
    snubbed(career) { const f = S.state(career).flags; if (!f.wbcSnub) return false; f.wbcSnub = false; return true; },
    // you changed clubs (trade, deadline deal, free agency, or a trade you asked for)
    moved(career, info) {
      const st = S.state(career);
      st.moved = Object.assign({ at: career.games }, info);
      st.flags.curCL = st.flags.prevCL = null; // a new pen
      S.check(career, 'moved', info);
    },
    seasonOver(career) { S.check(career, 'season'); },

    // did the story outing go the way the story needed?
    judge(game, rule) {
      const r = game.result || {};
      const blown = /BS/.test(r.decision || '') || r.kind === 'BS' || (game.pulled && game.pulled !== 'tired' && C.lead(game) <= 0);
      if (rule === 'lose') return blown || C.lead(game) <= 0; // the fix: the lead has to go
      if (blown) return false;
      if (rule === 'k-last') { const pa = (game.paLog || [])[game.paLog.length - 1]; return !!(pa && /^strikeout/.test(pa.kind) && game.outs >= 3); }
      if (rule === 'no-hit') return (game.line && game.line.h) === 0;
      if (rule === 'clean') return (game.line && game.line.r) === 0;
      return true; // 'hold': keep the lead
    },

    /* ---------- the engine ---------- */
    check(career, moment, info) {
      if (!C.Career.isPro(career)) return null;
      const st = S.state(career);
      if (career.pending || career.retired) return null;
      // an arc already going: its next scene, if it's time
      for (const id in st.active) {
        const a = st.active[id];
        if (a.wait) continue;
        const arc = ARCS[id], step = arc && arc.steps[a.step];
        if (!step) { S.end(career, id, 'done'); continue; }
        if (step.when && !step.when(career, a.v, moment, info)) continue;
        return S.show(career, id);
      }
      // a new arc, when something has really happened
      if (career.games - st.last < K.gap && !['moved', 'tj', 'wbc'].includes(moment)) return null;
      for (const id of ORDER) {
        if (st.done[id] || st.active[id]) continue;
        const v = ARCS[id].start(career, moment, info || {});
        if (!v) continue;
        st.active[id] = { step: ARCS[id].first || 'start', v, at: career.games };
        return S.show(career, id);
      }
      return null;
    },
    show(career, id) {
      const st = S.state(career);
      const a = st.active[id];
      const arc = ARCS[id];
      const step = arc.steps[a.step];
      const card = step.card(career, a.v);
      if (!card) { S.end(career, id, 'skipped'); return null; }
      st.last = career.games;
      career.pending = { type: 'story', arc: id, step: a.step, kicker: arc.title, title: fill(card.title, a.v), text: fill(card.text, a.v),
        choices: card.choices.map((ch) => ({ label: fill(ch.label, a.v), sub: ch.sub ? fill(ch.sub, a.v) : '' })) };
      a.card = card; // kept until you choose (not saved: the card is rebuilt from the step if needed)
      return career.pending;
    },
    choose(career, idx) {
      const p = career.pending;
      if (!p || p.type !== 'story') return null;
      const st = S.state(career);
      const a = st.active[p.arc];
      const arc = ARCS[p.arc];
      if (!a || !arc) { career.pending = null; return null; }
      const card = arc.steps[p.step].card(career, a.v);
      const ch = card.choices[Number(idx)] || card.choices[0];
      career.pending = null;
      const done = S.apply(career, Object.assign({}, ch.fx || {}, ch.act ? { act: ch.act } : {}), a.v);
      if (ch.set) Object.assign(a.v, ch.set);
      if (ch.outing) {
        st.outing = Object.assign({ arc: p.arc, at: career.games }, ch.outing);
        a.wait = true;
        a.step = null;
      } else a.step = ch.go || null;
      if (!a.step && !a.wait) S.end(career, p.arc, ch.end || 'done');
      const text = ch.note ? fill(ch.note, a.v) : null;
      if (text) career.events.push({ g: career.games, text, big: true });
      return { text, fx: done };
    },
    end(career, id, how) {
      const st = S.state(career);
      const a = st.active[id];
      delete st.active[id];
      if (how !== 'later') st.done[id] = { how, at: career.games, v: a ? a.v : null }; // 'later': can be asked again
      if (st.outing && st.outing.arc === id) st.outing = null;
    },
    // effects: fans/media/chem, team trust, org trust, cash, bonds, perk tracks, trophies
    apply(career, fx, v) {
      const done = {};
      const rep = {};
      for (const k of ['fans', 'media', 'chem']) if (fx[k]) rep[k] = fx[k];
      Object.assign(done, C.Career.bumpRep(career, rep));
      if (fx.trust) { const me = C.Bullpen.me(career); if (me) { me.tt = clamp(me.tt + fx.trust, 0, 100); done.trust = fx.trust; } }
      if (fx.org) { C.Bullpen.bumpOT(career, fx.org); done.org = fx.org; }
      if (fx.cash) { career.cash += fx.cash; done.cash = fx.cash; }
      if (fx.perks) C.Career.bumpPerks(career, fx.perks);
      if (fx.persona && C.Persona) { C.Persona.move(career, fx.persona); done.persona = fx.persona; }
      if (fx.bond) for (const [who, d] of Object.entries(fx.bond)) S.bump(career, who === 'them' ? v.key : who in v ? v[who] : who, d);
      if (fx.act && ACTS[fx.act]) Object.assign(done, ACTS[fx.act](career, v) || {});
      if (fx.trophy) (career.trophies = career.trophies || []).push({ text: fill(fx.trophy, v), year: (career.season && career.season.year) || 1, age: career.age });
      return done;
    },
    // a story outing waiting for the right game: put its stakes on it
    attach(career, next) {
      const st = S.state(career);
      const o = st.outing;
      if (!o || !next || !C.Career.isPro(career) || next.wbc) return;
      if (o.vs && next.them && C.People && C.People.orgOfTeam(next.them) !== o.vs) return;
      next.story = { arc: o.arc, rule: o.rule, banner: o.banner, sub: o.sub || '' };
    },
  });

  /* ---------- the arcs ---------- */
  // helpers for conditions
  const proArms = (career) => (career.pen ? career.pen.arms.filter((a) => !a.me) : []);
  const me = (career) => C.Bullpen.me(career);
  const sameTeam = (career, pid) => career.pen && career.pen.arms.some((a) => a.pid === pid);

  // your team is out of the playoff race (top 2 in your conference make it)
  const eliminated = (career) => {
    const sea = career.season, us = sea && sea.teams.find((t) => t.me);
    if (!us) return false;
    const conf = sea.teams.filter((t) => t.conf === us.conf).sort((a, b) => b.w - a.w);
    const second = conf[1];
    if (!second || conf.indexOf(us) < 2) return false;
    return second.w > us.w + (C.MONEY.seasonGames - (us.w + us.l));
  };

  const ARCS = {
    /* 1. The fix */
    fix: {
      title: 'The fix',
      start(career, moment) {
        if (moment !== 'game' || !['AA', 'AAA', 'MLB'].includes(career.level)) return null;
        const sea = career.season;
        if (!sea || sea.day < 40 || !eliminated(career)) return null;
        const pay = C.MONEY.pay[career.level] || ((career.contract && career.contract.salary) || C.MONEY.mlbMin) / C.MONEY.seasonGames;
        if (career.cash > pay * 25) return null;
        const pal = proArms(career).find((a) => a.pid && career.games - (a.since || 0) >= 20);
        if (!pal) return null;
        const amt = career.level === 'MLB' ? 400000 : career.level === 'AAA' ? 60000 : 40000;
        return { pal: pal.name, key: 'p' + pal.pid, pid: pal.pid, fixer: S.newName(career, 'fixer'), amt, amtTxt: C.Career.money(amt) };
      },
      steps: {
        start: {
          card: () => ({
            title: 'A friend of a friend',
            text: '{pal} has a new truck and a watch he couldn\'t afford in April. Tonight his friend {fixer} buys you a drink at the team hotel and slides a napkin across the bar: {amtTxt} to groove one pitch in a game that doesn\'t matter. "Ask {pal}. It\'s easy money."',
            choices: [
              { label: 'Report him to the league', sub: 'The right thing. The clubhouse won\'t all see it that way, and {pal} is in on it.', fx: { media: 10, chem: -10, org: 4, bond: { them: -40 } }, note: 'You reported a fixer to the league. {pal} was suspended.', end: 'reported' },
              { label: 'Walk away and say nothing', sub: 'He\'ll find someone else. Or come back with a bigger number.', end: 'refused' },
              { label: 'Take the money', sub: 'A story outing: give up the lead on purpose. If it ever comes out, you\'re banned for life.', fx: { bond: { them: 10 } }, outing: { rule: 'lose', ok: 'paid', fail: 'crossed', banner: 'The game that doesn\'t matter', sub: '{fixer} is in the stands. You know what you agreed to.' } },
            ],
          }),
        },
        paid: {
          card: () => ({
            title: 'Easy money',
            text: 'Nobody notices. One hanging slider in a September game nobody watched. {amtTxt} lands in an account your accountant doesn\'t know about. You don\'t sleep much.',
            choices: [{ label: 'Never again', sub: 'It never really goes away.', act: 'fixPaid', note: '' }],
          }),
        },
        crossed: {
          card: () => ({
            title: 'Crossed',
            text: 'You couldn\'t do it. You got the outs. {fixer} walks out of the stands before the last pitch, and {pal} won\'t look at you in the clubhouse.',
            choices: [{ label: 'Good', sub: 'You keep your soul. {fixer} keeps your name.', act: 'fixCrossed' }],
          }),
        },
      },
    },
    // the fix comes out: a teammate who was in on it talks, or the writers dig
    fixout: {
      title: 'The fix',
      start(career, moment) {
        const fx = S.state(career).flags.fixed;
        if (!fx || fx.out || moment !== 'season') return null;
        const rec = C.People && C.People.get(career, fx.pid);
        const talks = rec && rec.ret;
        if (!talks && C.Career.rep(career).media >= 30) return null;
        return { pal: fx.pal, fixer: fx.fixer, why: talks ? 'talks' : 'dig' };
      },
      steps: {
        start: {
          card: (career, v) => ({
            title: 'It comes out',
            text: v.why === 'talks' ? 'Out of baseball and out of money, {pal} sells the story to a tabloid: the napkin, the slider, the account. The league\'s investigators are at your door by lunch.' : 'A writer who never liked you has been pulling bank records for a year. The front page has a photo of you and {fixer} at a hotel bar.',
            choices: [{ label: 'Face it', sub: 'Banned for life. Your records get an asterisk, and the Hall of Fame vote is gone.', act: 'fixBan', note: 'Banned for life for fixing a game.' }],
          }),
        },
      },
    },

    /* 4. Sticky stuff */
    sticky: {
      title: 'Sticky stuff',
      start(career, moment, info) {
        if (moment !== 'game' || !info.playoff || !info.sv) return null;
        const d = (S.state(career).flags.dom || {})[info.them];
        if (!d || d.sv < 2 || d.k < 4) return null;
        return { them: info.them, clubbie: S.newName(career, 'clubbie|' + career.team.name), team: career.team.name };
      },
      steps: {
        start: {
          card: () => ({
            title: 'The glove check',
            text: 'The {them}\' manager walks out after the save and asks the umpire to check your glove. There\'s tack on the heel. Back in the clubhouse you find out {clubbie}, the attendant who left you a bottle of wine after your first save here, mixes it for the whole pen.',
            choices: [
              { label: 'Take the suspension yourself', sub: '10 games. The clubhouse will never forget it. The press questions your command.', fx: { chem: 10, media: -5, perks: { paint: -8 } }, act: 'suspend10', note: 'Suspended 10 games for a foreign substance. You protected the clubhouse.' },
              { label: 'Name the attendant', sub: '{clubbie} is fired, and the clubhouse turns cold.', fx: { chem: -12, media: 2, perks: { paint: -6 } }, note: 'You named {clubbie}. He was fired.' },
              { label: 'Say nothing', sub: 'A league fine, and everyone wonders if your command was ever real.', fx: { media: -4, perks: { paint: -12 } }, act: 'fine', note: 'Fined for a foreign substance.' },
            ],
          }),
        },
      },
    },

    /* 6. Tommy John, the long way back */
    clinic: {
      title: 'The long way back',
      start(career, moment) {
        if (moment !== 'tj' || !career.agent) return null;
        const c = career.contract || {};
        if ((career.age || 0) < 30 && !(c.years === 1 && C.Career.isPro(career))) return null;
        const a = S.agent(career);
        return { agent: a ? a.n : 'your agent', il: career.il };
      },
      steps: {
        start: {
          card: () => ({
            title: 'Tommy John',
            text: 'The MRI is bad: a torn ligament. The surgeon says {il} games. Then {agent} calls with something else: a clinic overseas with an experimental treatment that can halve the recovery. No guarantees, no real testing, and the league doesn\'t love it.',
            choices: [
              { label: 'Standard surgery', sub: 'The normal recovery and the usual velocity loss.', go: 'back' },
              { label: 'Fly to the clinic', sub: 'Back in half the time, and some guys come back throwing harder. The press will ask questions.', act: 'clinic', fx: { media: -4 }, go: 'back' },
            ],
          }),
        },
        back: {
          when: (career, v, moment) => moment === 'game' && !career.il,
          card: (career, v) => ({
            title: 'Back on a mound',
            text: v.clinic ? 'Six months after the clinic you\'re pitching again. ' + (v.harder ? 'The radar gun says you\'re throwing harder than before. Somebody in the press box mutters about the clinic.' : 'The arm feels fine. The gun says you\'re about where you were.') : 'A year of rehab, a thousand bands and towel drills, and you\'re finally back on a mound in a real game.',
            choices: [{ label: 'Keep the ball', sub: '', fx: { fans: 3, trophy: 'The ball from your first game back from Tommy John' }, note: 'Back from Tommy John.' }],
          }),
        },
      },
    },

    /* 9. Your catcher is using */
    juice: {
      title: 'Your catcher',
      start(career, moment) {
        if (moment !== 'game' && moment !== 'season') return null;
        const c = S.catcher(career), f = S.state(career).flags;
        if (!c || S.bond(career, c.key) < 60) return null;
        const yr = (career.season && career.season.year) || 1;
        if (!f.cSince || f.cSince[c.key] == null || yr - f.cSince[c.key] < 2) return null;
        const rec = C.People.get(career, c.pid);
        const rows = rec ? C.People.lines(rec).filter((r) => r[2] === C.People.PRO.indexOf(career.level)) : [];
        if (rows.length < 2) return null;
        const a = rows[rows.length - 2], b = rows[rows.length - 1];
        if (!(b[4] >= a[4] + 5 && b[4] >= a[4] * 1.5)) return null;
        return { catcher: c.n, key: c.key, pid: c.pid, hr: b[4], was: a[4], inv: S.newName(career, 'investigator') };
      },
      steps: {
        start: {
          card: (career) => ({
            title: 'A few questions',
            text: '{catcher} hit {hr} homers last year after {was} the year before. Now a league investigator named {inv} wants ten minutes with you. "You\'re closest to him. What do you know?"' + (C.Career.peds(career).strikes ? ' He has your failed test in his folder, and makes sure you see it.' : ''),
            choices: [
              { label: 'Cover for him', sub: 'If they catch him anyway, you go down with him.', act: 'cover', go: 'covered' },
              { label: 'Tell the truth', sub: 'He\'s banned, he never speaks to you again, and some in the clubhouse call you a rat.', act: 'rat', fx: { chem: -10, media: 3, org: 3 }, note: 'You told the league about {catcher}. He was banned.' },
              { label: 'Talk to him first', sub: 'Give him the chance to come clean. How he takes it depends on how much he trusts you.', go: 'talk' },
            ],
          }),
        },
        talk: {
          card: (career, v) => (S.bond(career, v.key) >= 75 ? {
            title: 'He comes clean',
            text: '{catcher} sits in his car with you for an hour. The next day he walks into the investigator\'s office on his own. He takes a suspension, and he thanks you for it.',
            choices: [{ label: 'Be there when he\'s back', sub: '', fx: { bond: { them: 15 }, chem: 4, media: 3 }, note: '{catcher} came clean after you talked to him.' }],
          } : {
            title: 'He denies it',
            text: '"I don\'t know what you\'re talking about." {catcher} won\'t look at you for a week. The investigator is still waiting for your answer.',
            choices: [
              { label: 'Cover for him', sub: 'If they catch him, you go down too.', act: 'cover', go: 'covered' },
              { label: 'Tell the truth', sub: 'He\'s banned.', act: 'rat', fx: { chem: -10, media: 3 }, note: 'You told the league about {catcher}. He was banned.' },
            ],
          }),
        },
        covered: {
          when: (career, v, moment) => moment === 'game' && career.games - S.state(career).active.juice.at >= 8,
          card: (career, v) => (v.caught ? {
            title: 'They caught him',
            text: 'The test comes back positive, and the investigator remembers what you told him. {catcher} gets 80 games. You get 10 for lying to the league.',
            choices: [{ label: 'Take it', sub: '', fx: { media: -8, fans: -4, bond: { them: -20 } }, act: 'suspend10', note: 'Suspended 10 games for covering for {catcher}.' }],
          } : {
            title: 'It blows over',
            text: 'The investigation goes nowhere. {catcher} never mentions it, but before your next save he taps your chest protector twice with his mitt.',
            choices: [{ label: 'Tap back', sub: '', fx: { bond: { them: 15 }, chem: 3 }, note: 'You covered for {catcher}.' }],
          }),
        },
      },
    },

    /* 10. The hitter you hit */
    plunked: {
      title: 'The hitter you hit',
      start(career, moment) {
        if ((moment !== 'game' && moment !== 'moved') || !C.People || !C.People.has(career)) return null;
        const o = C.People.orgOfTeam(career.team);
        if (o < 0) return null;
        const F = career.foes || {};
        const h = C.People.hitters(career, o, career.level).find((x) => F['p' + x.id] && F['p' + x.id].plunked);
        if (!h) return null;
        return { hitter: h.n, key: 'p' + h.id, pid: h.id, team: F['p' + h.id].team || 'his old team' };
      },
      steps: {
        start: {
          card: () => ({
            title: 'Locker next to yours',
            text: 'The club just picked up {hitter}. The last time you saw him, you put a fastball in his ribs and he had to be held back at the plate. His new locker is next to yours.',
            choices: [
              { label: 'Apologize', sub: 'Clear the air on day one.', fx: { bond: { them: 25 }, chem: 3 }, set: { how: 'sorry' }, go: 'later' },
              { label: 'Ignore him', sub: 'It was baseball.', go: 'later' },
              { label: '"Stay off the plate next time."', sub: 'That won\'t help.', fx: { bond: { them: -25 }, chem: -5 }, go: 'later' },
            ],
          }),
        },
        later: {
          when: (career, v, moment) => moment === 'game' && career.games - S.state(career).active.plunked.at >= 10,
          card: (career, v) => (S.bond(career, v.key) >= 45 ? {
            title: 'He has your back',
            text: 'After a rough night a reporter asks {hitter} if the clubhouse has lost faith in its closer. "That guy hit me once. Hardest ball I ever took. I want him on the mound."',
            choices: [{ label: 'Buy him dinner', sub: '', fx: { chem: 5, fans: 2, bond: { them: 10 } }, note: '{hitter} stood up for you.' }],
          } : {
            title: 'He talks',
            text: '{hitter} tells a reporter, off the record but not really: "Ask around. Nobody in here likes that guy."',
            choices: [{ label: 'Let it go', sub: '', fx: { chem: -4, media: -4 } }],
          }),
        },
      },
    },

    /* 12. Country or club */
    country: {
      title: 'Country or club',
      start(career, moment, info) {
        if (moment !== 'wbc') return null;
        return { country: info.country, tourney: C.WBC.name, org: (career.org || career.team).name };
      },
      steps: {
        start: {
          card: () => ({
            title: 'The phone call',
            text: '{country} named you to its {tourney} roster. An hour later the {org} GM calls: after your arm trouble last year, the club would rather you stayed home. "It\'s your call. But we\'re paying you."',
            choices: [
              { label: 'Pitch for your country', sub: 'A hero at home. The front office won\'t forget you said no to them.', act: 'wbcGo', fx: { fans: 4, org: -6 } },
              { label: 'Stay home', sub: 'Your club trusts you more. The press back home turns on you, and next time {country} won\'t call.', act: 'wbcStay', fx: { org: 8, media: -4 }, note: 'You turned down {country} to protect your arm.' },
            ],
          }),
        },
      },
    },

    /* 13. The combined no-hitter (started by the game sim, see noHitter) */
    nohit: {
      title: 'No-hitter',
      start() { return null; },
      steps: {
        done: {
          card: () => ({
            title: 'Combined no-hitter',
            text: 'The last out lands in a glove and the dugout empties. {sp} is the first one to reach you, still in his jacket. Some of the crowd booed when he came out; nobody\'s booing now.',
            choices: [{ label: 'Give him the ball', sub: 'You both get one. The club makes a second.', fx: { fans: 8, media: 4, chem: 4, bond: { them: 30 }, trophy: 'Combined no-hitter ball with {sp}' }, note: 'You finished a combined no-hitter with {sp}.' }],
          }),
        },
        broke: {
          card: () => ({
            title: 'There goes the no-hitter',
            text: 'The crowd that booed you on the way in is louder now. {sp} watches from the top step with a towel over his head.',
            choices: [{ label: 'Find him after the game', sub: '', fx: { fans: -4, bond: { them: -5 } } }],
          }),
        },
      },
    },

    /* 14. The farewell tour */
    farewell: {
      title: 'The farewell tour',
      start(career, moment) {
        if (moment !== 'game' || career.level !== 'MLB' || (career.age || 0) < C.RETIRE.askAge) return null;
        const sea = career.season, f = S.state(career).flags;
        if (!sea || sea.day > 8 || f.farewellNo === sea.year) return null;
        const pro = C.Career.totals(career, ['MLB']);
        const allStar = (career.awards || []).some((a) => a.type === 'AS');
        if (!allStar && pro.sv < 150) return null;
        return { year: sea.year, sv: pro.sv };
      },
      steps: {
        start: {
          card: () => ({
            title: 'One last season?',
            text: '{sv} saves. The body is telling you something every morning. Your agent says if you\'re going to announce it, now\'s the time: every park in the league will want to say goodbye.',
            choices: [
              { label: 'Announce a farewell tour', sub: 'Gifts in every park, and your last game becomes a story outing. You retire at the end of the season.', act: 'farewell', go: 'last' },
              { label: 'Not yet', sub: 'You\'ll be asked again next spring.', act: 'notYet', end: 'later' },
            ],
          }),
        },
        last: {
          when: (career, v, moment) => moment === 'game' && career.season && career.season.day >= C.MONEY.seasonGames - 6,
          card: (career) => {
            const c = S.catcher(career);
            return {
              title: 'The last homestand',
              text: 'Every park gave you something: ' + ((career.trophies || []).filter((t) => t.tour).map((t) => t.what).slice(-4).join(', ') || 'handshakes and standing ovations') + '. Now it\'s the last week. ' + (c ? c.n + ' asks if he can catch your last one.' : '') + ' Your family has seats behind the dugout.',
              choices: [{ label: 'One more', sub: 'A story outing: your last game.', outing: { rule: 'hold', ok: 'won', fail: 'lost', banner: 'Your last game', sub: 'They\'re all here. One more time.' } }],
            };
          },
        },
        won: {
          card: () => ({
            title: 'Curtain call',
            text: 'Last out. The whole park is standing. You walk in from the mound slowly, then stop at the dugout and turn around one more time.',
            choices: [{ label: 'Tip your cap', sub: '', fx: { fans: 10, media: 5, trophy: 'The ball from your last game' }, note: 'You saved your last game.' }],
          }),
        },
        lost: {
          card: () => ({
            title: 'Not the ending you wanted',
            text: 'It gets away from you. They give you a standing ovation anyway, the longest of your career.',
            choices: [{ label: 'Tip your cap', sub: '', fx: { fans: 6, trophy: 'The cap from your last game' }, note: 'Your last game.' }],
          }),
        },
      },
    },
    /* 15. The doghouse */
    doghouse: {
      title: 'The doghouse',
      start(career, moment) {
        if (moment !== 'game') return null;
        const f = S.state(career).flags, m = me(career), mg = S.manager(career);
        if (!m || !mg) return null;
        if (!['AA', 'AAA', 'MLB'].includes(career.level)) return null;
        const benched = f.idle >= K.idle && m.tt < 45 && !career.il && !career.suspended;
        const dropped = m.tt < K.lowTrust && f.downBy === mg.key && career.games - (f.downAt || 0) <= 6;
        if (!benched && !dropped) return null;
        const co = S.coach(career);
        return { mgr: mg.n, mgrKey: mg.key, coach: co ? co.n : 'the pitching coach', coachKey: co ? co.key : null, idle: f.idle, why: benched ? 'bench' : 'drop' };
      },
      steps: {
        start: {
          card: (career, v) => ({
            title: 'Nobody\'s calling the bullpen phone',
            text: v.why === 'bench'
              ? 'That was your first time on the mound in {idle} games, and only because nobody else was warm. {mgr} walks past you in the clubhouse without a word.'
              : '{mgr} has moved you down the depth chart. Now you only pitch in blowouts. The coaches have stopped making eye contact.',
            choices: [
              { label: 'Confront {mgr} in his office', sub: 'If he still rates you at all, you\'ll get one more shot. If not, it could get ugly.', go: 'office' },
              { label: 'Have your agent call the GM', sub: 'Go over his head. The front office won\'t love it, and {mgr} will hear about it.', fx: { org: -5, trust: -4, bond: { mgrKey: -15 } }, outing: { rule: 'hold', ok: 'back', fail: 'shut', banner: 'The GM is watching', sub: 'Your agent made the call. Now prove him right.' } },
              { label: 'Keep your head down and work', sub: 'Extra bullpen sessions with {coach}, who starts lobbying for you.', fx: { trust: 4, bond: { coachKey: 12 } }, outing: { rule: 'hold', ok: 'back', fail: 'shut', banner: 'The audition', sub: '{coach} talked {mgr} into one more look.' } },
            ],
          }),
        },
        office: {
          card: (career, v) => (S.bond(career, v.mgrKey) >= 35 || (me(career) || {}).tt >= 40 ? {
            title: 'One more shot',
            text: '{mgr} hears you out, arms crossed. "Fine. Next time it\'s close, you\'re in. Don\'t make me look stupid."',
            choices: [{ label: '"You won\'t regret it."', sub: 'A story outing: a close game he expects you to win.', fx: { bond: { mgrKey: 6 } }, outing: { rule: 'hold', ok: 'back', fail: 'shut', banner: 'The audition', sub: '{mgr} gave you one more shot. Don\'t waste it.' } }],
          } : {
            title: 'Door closed',
            text: '"You want to pitch? Pitch better." {mgr} doesn\'t look up from his lineup card. By the next morning a reporter has the story that you two had words.',
            choices: [
              { label: 'Apologize the next day', sub: 'Swallow your pride.', fx: { trust: 3, bond: { mgrKey: 8 } } },
              { label: 'Ask for a trade', sub: 'The front office starts listening to offers.', fx: { org: -6, media: -2, trust: -5 }, note: 'You asked for a trade.' },
            ],
          }),
        },
        back: {
          card: () => ({
            title: 'Back in his plans',
            text: 'You get out of it. {mgr} gives you a pat on the way into the dugout, the first one in weeks. The next day your name is back on the late-inning whiteboard.',
            choices: [{ label: 'Get back to work', sub: '', fx: { trust: 12, bond: { mgrKey: 12 }, chem: 2 }, note: 'You worked your way out of {mgr}\'s doghouse.' }],
          }),
        },
        shut: {
          card: () => ({
            title: 'The door shuts',
            text: 'It gets away from you. {mgr} doesn\'t even come out to get you, he just waves to the bullpen. You know what that means.',
            choices: [{ label: 'Take it', sub: '', fx: { trust: -10, bond: { mgrKey: -10 }, org: -3 }, note: 'The doghouse door shut on you.' }],
          }),
        },
      },
    },

    /* 17. The beat writer */
    writer: {
      title: 'The beat writer',
      start(career, moment) {
        if (moment !== 'game' || S.state(career).flags.lowMedia < 3) return null;
        const team = career.team;
        const n = S.newName(career, 'writer|' + team.name);
        return { writer: n, paper: (career.org || team).name.split(' ').slice(0, -1).join(' ') + ' ' + pickOf(C.makeRng(hash(n)), ['Ledger', 'Herald', 'Post', 'Tribune', 'Courier']) };
      },
      steps: {
        start: {
          card: () => ({
            title: 'You\'re the story now',
            text: '{writer} has covered the team for twenty years. This morning the {paper} runs his column under your photo: "The closer who thinks he\'s bigger than the team." Your mom texts you a link to it.',
            choices: [
              { label: 'Freeze him out', sub: 'No quotes, no eye contact. He\'ll keep writing.', fx: { media: -4, bond: { writer: -20 }, persona: 4 }, set: { how: 'freeze' }, go: 'later' },
              { label: 'Sit down for a long interview', sub: 'Risky. If you\'re pitching well, it could flip him. If you\'re not, you hand him more material.', act: 'sitdown', go: 'later' },
              { label: 'Let the team\'s PR staff handle it', sub: 'Safe and slow.', fx: { media: 2, bond: { writer: 5 } }, set: { how: 'pr' }, go: 'later' },
            ],
          }),
        },
        later: {
          when: (career, v, moment) => moment === 'game' && career.games - S.state(career).active.writer.at >= 10,
          card: (career, v) => (S.bond(career, 'writer') >= 45 ? {
            title: 'A different tone',
            text: '{writer}\'s Sunday column is about you again, but it reads differently: "Maybe we had him wrong." He even calls you by your first name.',
            choices: [{ label: 'Send him a note', sub: 'He\'ll vote for the Hall of Fame one day.', fx: { media: 6, bond: { writer: 15 } }, note: '{writer} came around on you.' }],
          } : {
            title: 'Round two',
            text: 'The {paper} goes after your contract now: "Overpaid and under-delivering." Two other outlets pick it up by lunch.',
            choices: [
              { label: 'Make peace over coffee', sub: 'Eat some pride now; it may pay off in thirty years.', fx: { media: 3, bond: { writer: 18 } }, note: 'You buried the hatchet with {writer}.' },
              { label: 'Ignore it', sub: 'He has a long memory, and one day he\'ll have a Hall of Fame ballot.', fx: { media: -4, bond: { writer: -10 } }, note: '{writer} has it in for you.' },
            ],
          }),
        },
      },
    },

    /* 18. Clubhouse outcast */
    outcast: {
      title: 'Clubhouse outcast',
      start(career, moment) {
        if (moment !== 'game' || S.state(career).flags.lowChem < 3) return null;
        const vet = proArms(career).slice().sort((a, b) => (b.age || 0) - (a.age || 0))[0];
        if (!vet || !vet.pid) return null;
        return { vet: vet.name, key: 'p' + vet.pid, pid: vet.pid };
      },
      steps: {
        start: {
          card: (career) => ({
            title: 'Players only',
            text: 'After your last save, three guys came out to shake your hand. Today {vet} closes the clubhouse door and calls a players-only meeting. Everybody knows who it\'s about.',
            choices: [
              { label: 'Own it in front of everyone', sub: 'Say you\'ve been out of line. {vet} could become an ally.', fx: { chem: 10, bond: { them: 18 }, persona: -5 }, note: 'You owned it in the players-only meeting.' },
              { label: 'Blame {vet}', sub: 'The clubhouse splits, and your catcher picks a side.', fx: { chem: -6, bond: { them: -25 } }, act: 'catcherSides', note: 'You and {vet} split the clubhouse.' },
              { label: 'Buy your way back', sub: `A team trip for the whole pen: ${C.Career.money(Math.max(2000, Math.round((C.MEDIA.dinner.price[career.level] || 2000) * 4)))}. It only half works.`, act: 'teamTrip', fx: { chem: 5 } },
            ],
          }),
        },
      },
    },

    /* 19. The new deal */
    newdeal: {
      title: 'The new deal',
      start(career, moment, info) {
        if (moment !== 'moved' || info.how !== 'fa') return null;
        const c = career.contract || {};
        const total = (c.salary || 0) * (c.years || 1);
        return { to: career.team.name, from: info.fromTeam, vs: info.fromOrgIdx, total: C.Career.money(total), big: total >= C.MONEY.mlbMin * 12 ? 1 : 0 };
      },
      steps: {
        start: {
          card: (career, v) => ({
            title: 'The press conference',
            text: 'New jersey, new city, a podium and forty cameras. The {to} just gave you {total}. The first question: "What can fans expect?"',
            choices: [
              { label: '"A championship."', sub: 'They\'ll love you, right up to your first blown save.', fx: { fans: 6, media: 3, persona: 8 }, set: { promised: 1 }, go: 'return' },
              { label: '"Every out I\'ve got."', sub: 'Humble. The clubhouse likes it.', fx: { chem: 4, media: 2, persona: -6 }, go: 'return' },
              { label: '"Ask me in October."', sub: 'Cool. The writers can\'t decide if it\'s confidence or attitude.', fx: { media: -1, fans: 2 }, go: 'return' },
            ],
          }),
        },
        return: {
          card: (career, v) => ({
            title: 'The return',
            text: 'Your first game back in the {from}\'s park is on the schedule. You know every hitter in that lineup, and they know you.',
            choices: [{ label: 'Circle it', sub: 'A story outing: your first game against the {from}.', outing: { rule: 'hold', ok: 'won', fail: 'lost', vs: v.vs, banner: 'Back in your old park', sub: 'The {from} fans remember you. Give them something to remember.' } }],
          }),
        },
        won: {
          card: (career, v) => ({
            title: 'Cap tip',
            text: 'You close it out against your old team. Half the crowd boos, half of them cheer. ' + (v.promised ? 'Your new fans already have T-shirts with your championship quote on them.' : ''),
            choices: [
              { label: 'Tip your cap to the old crowd', sub: 'Class.', fx: { fans: 5, media: 3 }, note: 'You beat the {from} in your return.' },
              { label: 'Point to your new jersey', sub: 'Your new fans love it.', fx: { fans: 7, media: -1, persona: 4 }, note: 'You beat the {from} in your return.' },
            ],
          }),
        },
        lost: {
          card: (career, v) => ({
            title: v.big ? 'The bust' : 'Welcome back',
            text: v.big ? 'The headline writes itself: "{total} bust." ' + (v.promised ? 'Somebody prints your championship quote next to the box score.' : '') : 'Your old team got to you, and their fans let you hear it all the way to the bus.',
            choices: [{ label: 'Take the heat', sub: '', fx: { fans: v.promised ? -8 : -4, media: -3 } }],
          }),
        },
      },
    },

    /* 2. The kid who took your job */
    phenom: {
      title: 'The phenom',
      start(career, moment) {
        if (moment !== 'game' || career.level !== 'MLB' && career.level !== 'AAA') return null;
        const st = S.state(career), m = me(career);
        if (!m || (st.flags.big || 0) < 30) return null;
        const yr = career.people ? career.people.year || 0 : 0;
        const kid = proArms(career).find((a) => {
          const rec = C.People && C.People.get(career, a.pid);
          return rec && rec.dy && yr - rec.dy <= 3 && (a.age || 30) <= 24 && a.a >= m.a - 6 && career.games - (a.since || 0) <= 8;
        });
        if (!kid) return null;
        return { pid: kid.pid, key: 'p' + kid.pid, kid: kid.name, age: kid.age };
      },
      steps: {
        start: {
          card: () => ({
            title: 'Your replacement',
            text: '{kid} is {age}, throws 101 and has a sweeper nobody can hit. He walks into the bullpen on his first day and the writers are already calling him your replacement.',
            choices: [
              { label: 'Mentor him', sub: 'Teach him what you know. He\'ll get better fast, maybe fast enough to take your job sooner.', fx: { chem: 5, bond: { them: 20 } }, act: 'mentor', set: { how: 'mentor' }, go: 'duel' },
              { label: 'Freeze him out', sub: 'Make him earn it. The clubhouse notices.', fx: { chem: -5, bond: { them: -20 } }, set: { how: 'freeze' }, go: 'duel' },
              { label: 'Just do your job', sub: 'Let the depth chart decide.', go: 'duel' },
            ],
          }),
        },
        duel: {
          when: (career, v, moment) => moment === 'game' && career.games - S.state(career).active.phenom.at >= 10 && sameTeam(career, v.pid),
          card: () => ({
            title: 'Split duty',
            text: 'The manager tells you both: he\'s going to split the late innings until somebody grabs the job. {kid} converted his last one.',
            choices: [{ label: 'Grab it', sub: 'A story outing: whoever converts keeps the ninth.', outing: { rule: 'hold', ok: 'kept', fail: 'lostjob', banner: '{kid} is warming up too', sub: 'Convert this and the job is yours.' } }],
          }),
        },
        kept: {
          card: (career, v) => ({
            title: 'Still your job',
            text: v.how === 'mentor' ? '{kid} is the first one out of the dugout to shake your hand. "One day," he says, grinning.' : 'You keep the job. {kid} watches from the bullpen rail and doesn\'t say a word.',
            choices: [{ label: 'Back to work', sub: '', fx: { trust: 8, fans: 2 }, note: 'You held off {kid} for the late innings.' }],
          }),
        },
        lostjob: {
          card: (career, v) => ({
            title: 'The kid\'s turn',
            text: 'It gets away from you. The next night the manager hands {kid} the ball in the late innings, and he strikes out the side.',
            choices: [{ label: v.how === 'mentor' ? 'Be the first to congratulate him' : 'Sit and watch', sub: '', fx: v.how === 'mentor' ? { chem: 6, bond: { them: 10 } } : { chem: -2 }, act: 'kidRises', note: '{kid} is coming for your job.' }],
          }),
        },
      },
    },

    /* 11. Save his job */
    savejob: {
      title: 'Save his job',
      start(career, moment) {
        if (moment !== 'game' || career.level !== 'MLB') return null;
        const sea = career.season, us = sea && sea.teams.find((t) => t.me);
        if (!us || us.w + us.l < 20 || us.l - us.w < K.losing) return null;
        const mg = S.manager(career), f = S.state(career).flags;
        if (!mg || (f.upBy !== mg.key && f.downBy !== mg.key)) return null;
        return { mgr: mg.n, mgrKey: mg.key, owe: f.upBy === mg.key ? 1 : 0, rec: us.w + '-' + us.l };
      },
      steps: {
        start: {
          card: (career, v) => ({
            title: 'Has he lost the room?',
            text: 'The team is {rec}. The GM catches you in the parking garage. "Off the record. Has {mgr} lost the clubhouse?" ' + (v.owe ? '{mgr} is the one who gave you your job.' : '{mgr} is the one who took your job away.'),
            choices: [
              { label: 'Back him all the way', sub: 'He stays for now. If the losing goes on, the GM will remember you vouched for him.', fx: { bond: { mgrKey: 20 } }, set: { how: 'back' }, outing: { rule: 'hold', ok: 'saved', fail: 'gone', banner: 'The GM is deciding on {mgr}', sub: 'Everybody knows it. Get this one.' } },
              { label: 'Say the room is gone', sub: 'He\'s fired, and the new manager starts your trust from scratch.', act: 'fireMgr', note: '{mgr} was fired after you talked to the GM.', end: 'fired' },
              { label: '"Not my place."', sub: 'Stay out of it.', set: { how: 'out' }, outing: { rule: 'hold', ok: 'saved', fail: 'gone', banner: 'The GM is deciding on {mgr}', sub: 'Everybody knows it.' } },
            ],
          }),
        },
        saved: {
          card: (career, v) => ({
            title: 'He survives',
            text: 'The win buys {mgr} another week, then another. He doesn\'t say anything to you about it, but he leaves a bottle of good bourbon in your locker.',
            choices: [{ label: 'Keep it on the shelf', sub: '', fx: v.how === 'back' ? { trust: 8, org: 3, bond: { mgrKey: 10 } } : { trust: 4 }, note: '{mgr} kept his job.' }],
          }),
        },
        gone: {
          card: (career, v) => ({
            title: 'He\'s gone',
            text: 'The GM fires {mgr} the next morning. ' + (v.how === 'back' ? 'In the press conference he says, pointedly, that "some players vouched for a situation that wasn\'t working."' : 'You find out from the TV in the clubhouse.'),
            choices: [{ label: 'Meet the new manager', sub: 'Trust starts over.', fx: v.how === 'back' ? { org: -6 } : {}, act: 'fireMgr', note: '{mgr} was fired.' }],
          }),
        },
      },
    },

    /* 8. Your agent's secret */
    agent: {
      title: 'Your agent\'s secret',
      start(career, moment) {
        if ((moment !== 'season' && moment !== 'game') || !career.agent) return null;
        const c = career.contract || {};
        if (c.kind !== 'fa' && c.kind !== 'arb') return null;
        const total = (c.salary || 0) * (c.total || c.years || 1);
        if (total < C.MONEY.mlbMin * 4) return null;
        const a = S.agent(career);
        const friend = a.hired && a.hired !== 'MLB' ? 1 : 0;
        return { agent: a.n, skim: Math.round(total * K.skim / 1000) * 1000, skimTxt: C.Career.money(Math.round(total * K.skim / 1000) * 1000), friend };
      },
      steps: {
        start: {
          card: (career, v) => ({
            title: 'The numbers don\'t add up',
            text: 'Your accountant calls. A contract payment came in {skimTxt} short, then she found the same gap going back two years. It all runs through {agent}' + (v.friend ? ', who you\'ve known since before anyone had heard of you.' : '.') + ' The money is already out of your account.',
            choices: [
              { label: 'Sue him', sub: 'You\'ll get most of it back after a season of lawyers and court dates.', act: 'sue', note: 'You sued {agent}.' },
              { label: 'Fire him quietly', sub: 'The money\'s gone, and he\'ll badmouth you to front offices for a winter.', act: 'fireAgent', note: 'You fired {agent}.' },
              ...(v.friend ? [{ label: 'Forgive him', sub: 'He\'s your oldest friend in the game. He owes you now.', fx: { bond: { agent: 40 } }, act: 'skimmed', note: 'You forgave {agent}.' }] : []),
            ],
          }),
        },
      },
    },
    /* 5. The veteran you replaced */
    vet: {
      title: 'The veteran',
      start(career, moment) {
        if (moment !== 'game' || career.level !== 'MLB' && career.level !== 'AAA' && career.level !== 'AA') return null;
        const m = me(career);
        if (!m || m.role !== 'CL') return null;
        const st = S.state(career), f = st.flags;
        const prev = f.prevCL;
        if (f.curCL !== 'me' || !prev || prev === 'me' || career.games - (f.clAt || 0) > 6) return null;
        const arm = proArms(career).find((a) => a.pid === prev);
        if (!arm || (arm.age || 0) < 32 || career.games - (arm.since || 0) < 12) return null;
        return { pid: arm.pid, key: 'p' + arm.pid, vet: arm.name, hurt: arm.il > 0 };
      },
      first: 'start',
      steps: {
        start: {
          card: (career, v) => (v.hurt ? {
            title: '{vet} wants his job back',
            text: '{vet} had the ninth for years before he got hurt. Now he\'s off the injured list and the job is yours. He walks into the manager\'s office before batting practice, and the manager calls you in next.',
            choices: [
              { label: 'Tell the manager it\'s his job', sub: 'Teammates and {vet} will remember it. The manager trusts you a little less.', fx: { trust: -8, chem: 6, bond: { them: 15 } }, go: 'later', set: { tone: 'gave' } },
              { label: 'Tell him you\'re not giving it up', sub: 'The manager likes the fire. {vet} doesn\'t.', fx: { trust: 3, chem: -4, bond: { them: -12 } }, go: 'later', set: { tone: 'feud' } },
              { label: 'Say it\'s the manager\'s call', sub: 'Safe. Nobody\'s happy, nobody\'s hurt.', go: 'later', set: { tone: 'quiet' } },
            ],
          } : {
            title: 'Somebody talked',
            text: 'The morning after you take the ninth from {vet}, a column quotes an unnamed teammate: "The kid\'s soft. He hasn\'t been through anything yet." Everybody in the clubhouse knows who said it.',
            choices: [
              { label: 'Fire back in the scrum', sub: 'The fans love it. The clubhouse picks sides.', fx: { fans: 3, chem: -6, media: 2, bond: { them: -15 }, persona: 8 }, go: 'later', set: { tone: 'feud' } },
              { label: 'Say nothing and keep closing', sub: 'Let the saves do the talking.', fx: { media: 2, persona: -6 }, go: 'later', set: { tone: 'quiet' } },
              { label: 'Talk to him in the bullpen', sub: 'Risky, but it could clear the air.', fx: { chem: 2, bond: { them: 10 } }, go: 'later', set: { tone: 'talk' } },
            ],
          }),
        },
        later: {
          when: (career, v, moment) => moment === 'game' && career.games - (S.state(career).active.vet || {}).at >= 8 && sameTeam(career, v.pid),
          card: (career, v) => (v.tone === 'feud' ? {
            title: 'It boils over',
            text: '{vet} and you end up nose to nose by the bat rack after a loss. Two coaches step in. The beat writers saw all of it.',
            choices: [
              { label: 'Apologize in front of the team', sub: 'Swallow it. The clubhouse respects that.', fx: { chem: 6, media: 2, bond: { them: 15 } }, note: 'You buried the hatchet with {vet}.' },
              { label: 'Double down', sub: 'The front office starts to wonder if you\'re worth the trouble.', fx: { chem: -8, org: -5, fans: 2, bond: { them: -15 } }, note: 'The feud with {vet} is out in the open.' },
            ],
          } : v.tone === 'talk' ? {
            title: 'The grip',
            text: '{vet} finds you shagging flies. "You\'re telegraphing the off-speed," he says, and shows you how he used to hide his grip in the glove.',
            choices: [
              { label: 'Listen and work on it with him', sub: 'Your pitches get harder to read (Deceptive track).', fx: { perks: { decept: 10 }, bond: { them: 15 }, chem: 2 }, note: '{vet} taught you to hide your grip.' },
              { label: 'Thank him, but do it your way', sub: 'Polite. He takes the hint.', fx: { bond: { them: -5 } } },
            ],
          } : {
            title: 'A nod',
            text: '{vet} meets you at the dugout rail after a save. He doesn\'t say much. "Good. Keep it." From him, that\'s a speech.',
            choices: [
              { label: '"Learned it watching you."', sub: 'He\'ll remember that.', fx: { bond: { them: 20 }, chem: 4 }, note: '{vet} gave you his blessing.' },
              { label: 'Just nod back', sub: 'Closers don\'t talk.', fx: { bond: { them: 8 }, chem: 2 } },
            ],
          }),
        },
      },
    },

    /* 7. The promise */
    promise: {
      title: 'The promise',
      start(career, moment) {
        if (moment !== 'game' || career.level !== 'MLB') return null;
        const allStar = (career.awards || []).some((a) => a.type === 'AS' && a.year === (career.season && career.season.year));
        if (C.Career.rep(career).fans < 70 && !allStar) return null;
        const rng = C.makeRng(hash(career.seed + '|kid|' + career.games));
        return { kid: pickOf(rng, K.kidNames), age: 7 + Math.floor(rng() * 5), city: (career.org || career.team).name.split(' ').slice(0, -1).join(' ') || career.team.name };
      },
      steps: {
        start: {
          card: () => ({
            title: 'Can you strike someone out for me?',
            text: 'A video is all over town: {kid}, {age} years old, in a hospital bed in {city}, wearing your jersey. "Can you strike someone out for me?" Your phone won\'t stop buzzing.',
            choices: [
              { label: 'Promise a strikeout to end your next game', sub: 'The last out has to be a K. Big reward, big risk.', fx: { fans: 2, persona: 5 }, outing: { rule: 'k-last', ok: 'won', fail: 'lost', banner: 'You promised {kid} a strikeout', sub: 'End it with a K.' }, set: { big: 1 } },
              { label: 'Promise to hold the lead for him', sub: 'Easier. Still a promise.', fx: { fans: 1 }, outing: { rule: 'hold', ok: 'won', fail: 'lost', banner: 'You promised {kid} a win', sub: 'Hold the lead.' } },
              { label: 'Visit the hospital instead', sub: 'No pressure, just an afternoon you\'ll both remember.', fx: { fans: 6, media: 2 }, note: 'You visited {kid} in the hospital.', end: 'visit' },
            ],
          }),
        },
        won: {
          card: (career, v) => ({
            title: 'For {kid}',
            text: v.big ? 'Strike three. You point at the camera. Across town, a hospital room goes crazy, and the clip of {kid} jumping on the bed has more views than the game.' : 'You get the last out and point at the camera. {kid} watched every pitch.',
            choices: [{ label: 'Bring {kid} the ball', sub: 'He gets the ball. You get the photo.', fx: { fans: v.big ? 12 : 7, media: v.big ? 8 : 4, trophy: 'The ball you promised {kid}' }, note: 'You kept your promise to {kid}.' }],
          }),
        },
        lost: {
          card: () => ({
            title: 'Next time',
            text: 'It doesn\'t happen. The next morning {kid} posts a video anyway: "It\'s okay. Next time." The talk shows are less kind.',
            choices: [
              { label: 'Visit him anyway', sub: 'Show up when it\'s hard.', fx: { fans: 5, media: -2 }, note: 'You visited {kid} after letting him down.' },
              { label: 'Keep your head down', sub: 'Let it pass.', fx: { fans: -3, media: -4 } },
            ],
          }),
        },
      },
    },

    /* 16. Booed at home */
    booed: {
      title: 'Booed at home',
      start(career, moment) {
        if (moment !== 'game' || S.state(career).low < 3) return null;
        const rng = C.makeRng(hash(career.seed + '|radio|' + career.games));
        const host = S.newName(career, 'host|' + career.games).split(' ')[1];
        return { host, show: pickOf(rng, K.radio), city: (career.org || career.team).name.split(' ').slice(0, -1).join(' ') || 'town' };
      },
      steps: {
        start: {
          card: () => ({
            title: 'Run him out of town',
            text: '{host} on "{show}" has started a countdown: "Days until {city} runs the closer out of town." There\'s a sign in the left-field seats with your number crossed out. In the front row, one kid is still wearing your jersey.',
            choices: [
              { label: 'Tip your cap to the boos', sub: 'Own it. If you start saving games, they\'ll come around fast.', fx: { persona: -4 }, set: { how: 'tip' }, outing: { rule: 'hold', ok: 'turn', fail: 'worse', banner: 'They booed your entrance', sub: 'Turn this crowd around.' } },
              { label: 'Fire back online', sub: 'Feels great for ten minutes.', fx: { fans: -8, media: -6, org: -4, persona: 10 }, set: { how: 'fight' }, outing: { rule: 'hold', ok: 'turn', fail: 'worse', banner: 'The whole city read your post', sub: 'Now back it up.' } },
              { label: 'Go dark', sub: 'No interviews, no social media.', fx: { media: -2 }, set: { how: 'dark' }, outing: { rule: 'hold', ok: 'turn', fail: 'worse', banner: 'The boos are back', sub: 'Get the out.' } },
            ],
          }),
        },
        turn: {
          card: (career, v) => ({
            title: 'The crowd turns',
            text: 'Last out. For a second it\'s quiet, then the whole park is on its feet, singing your walk-out song back at you. {host} spends the next morning\'s show explaining he never really meant it.',
            choices: [{ label: v.how === 'tip' ? 'Tip your cap again' : 'Soak it in', sub: 'This is why you play.', fx: { fans: v.how === 'tip' ? 16 : 10, media: 4, chem: 2 }, note: 'You won the home crowd back.' }],
          }),
        },
        worse: {
          card: () => ({
            title: 'It gets worse',
            text: 'The boos start before you finish warming up. {host} plays the highlights in slow motion with circus music. Your agent calls to say the front office has been taking calls about you.',
            choices: [
              { label: 'Ask for a meeting with the manager', sub: 'Show you care. Might buy you time.', fx: { trust: 3, fans: -2 } },
              { label: 'Ride it out', sub: 'The front office takes note.', fx: { org: -4, fans: -3 } },
            ],
          }),
        },
      },
    },

    /* 20. Traded */
    traded: {
      title: 'Traded',
      start(career, moment, info) {
        if (moment !== 'moved' || info.how === 'fa') return null;
        const pen = info.oldPen || [];
        const pal = pen.filter((a) => !a.me && a.pid).sort((a, b) => S.bond(career, 'p' + b.pid) - S.bond(career, 'p' + a.pid) || (a.since || 0) - (b.since || 0))[0];
        return { from: info.fromTeam, fromOrg: info.fromOrg, vs: info.fromOrgIdx, catcher: info.catcher || 'your catcher', pal: pal ? pal.name : 'a teammate', palKey: pal ? 'p' + pal.pid : null, why: info.how, to: career.team.name };
      },
      steps: {
        start: {
          card: (career, v) => ({
            title: v.why === 'requested' ? 'You got what you asked for' : 'Pack your bags',
            text: (v.why === 'requested' ? 'The deal is done. ' : 'The manager calls you in before the game. You\'ve been traded to the {to}. ') +
              '{catcher} hands you the ball from your first save with the {from}. {pal} helps you carry your bag out to the cab.',
            choices: [
              { label: 'Thank the {from} fans on the way out', sub: 'Leave on good terms.', fx: { media: 3 }, set: { mood: 'thanks' }, go: 'revenge' },
              { label: 'Tell reporters they gave up on you', sub: 'Your new fans love it. Your old ones won\'t forget.', fx: { fans: 4, media: -3, persona: 6 }, set: { mood: 'bitter' }, go: 'revenge' },
            ],
          }),
        },
        revenge: {
          card: (career, v) => ({
            title: 'Circle the date',
            text: v.mood === 'bitter' ? 'The schedule is out, and the writers have already found the date: your first game against the {from}.' : 'Somewhere on the schedule is your first game against the {from}. You\'ll know their hitters better than anyone.',
            choices: [{ label: 'Can\'t wait', sub: 'A story outing: the first time you face the {from}.', outing: { rule: 'hold', ok: 'beat', fail: 'beaten', banner: 'Your first game against the {from}', sub: 'They traded you. Make them regret it.' } }],
          }),
        },
        beat: {
          card: (career, v) => ({
            title: 'Told you so',
            text: 'You shut the door on your old team. {pal} shakes his head at you from the other dugout and laughs.',
            choices: [{ label: v.mood === 'bitter' ? 'Stare into their dugout' : 'Tip your cap to {pal}', sub: '', fx: v.mood === 'bitter' ? { fans: 6, media: 3 } : { fans: 4, chem: 3 }, note: 'You beat the {from} in your first game against them.' }],
          }),
        },
        beaten: {
          card: () => ({
            title: 'They knew you too well',
            text: 'Your old teammates knew exactly what was coming. {catcher} still has your signs, and it showed.',
            choices: [{ label: 'Next time', sub: '', fx: { media: -3 } }],
          }),
        },
      },
    },
  };
  const ORDER = ['country', 'clinic', 'fixout', 'sticky', 'traded', 'newdeal', 'plunked', 'farewell', 'agent', 'juice', 'savejob', 'fix', 'vet', 'phenom', 'doghouse', 'booed', 'outcast', 'writer', 'promise'];

  /* ---------- one-off effects a choice can have ---------- */
  const tripCost = (career) => Math.max(2000, Math.round((C.MEDIA.dinner.price[career.level] || 2000) * 4));
  const ACTS = {
    sitdown(career, v) {
      const m = me(career);
      const good = m && m.tt >= 55;
      v.how = good ? 'flip' : 'worse';
      S.bump(career, 'writer', good ? 30 : -10);
      return C.Career.bumpRep(career, { media: good ? 6 : -5 });
    },
    catcherSides(career) { const c = S.catcher(career); if (c) S.bump(career, c.key, -15); return {}; },
    teamTrip(career) { const cost = Math.min(career.cash, tripCost(career)); career.cash -= cost; return { cash: -cost }; },
    mentor(career, v) {
      const rec = C.People && C.People.get(career, v.pid);
      if (rec) rec.t += 2;
      const arm = career.pen && career.pen.arms.find((a) => a.pid === v.pid);
      if (arm) arm.a += 2;
      return {};
    },
    kidRises(career, v) {
      const arm = career.pen && career.pen.arms.find((a) => a.pid === v.pid);
      if (arm) arm.tt = clamp(arm.tt + 10, 0, 100);
      const m = me(career);
      if (m) m.tt = clamp(m.tt - 6, 0, 100);
      return { trust: -6 };
    },
    fireMgr(career) { S.fireManager(career); return {}; },
    sue(career, v) { const loss = Math.min(career.cash, Math.round(v.skim * 0.25)); career.cash -= loss; C.Career.bumpRep(career, { media: -2 }); return { cash: -loss }; },
    fireAgent(career, v) {
      const loss = Math.min(career.cash, v.skim);
      career.cash -= loss;
      career.agent = false;
      S.cast(career).agent = null;
      S.cast(career).agentN = (S.cast(career).agentN || 0) + 1;
      delete S.cast(career).bonds.agent;
      S.state(career).flags.badmouth = career.season ? career.season.year : 0;
      return { cash: -loss };
    },
    fixPaid(career, v) {
      career.cash += v.amt;
      S.state(career).flags.fixed = { pid: v.pid, pal: v.pal, fixer: v.fixer, at: career.games };
      return { cash: v.amt };
    },
    fixCrossed(career, v) { S.bump(career, v.key, -30); return {}; },
    fixBan(career) {
      const f = S.state(career).flags;
      f.fixed.out = true;
      C.Career.peds(career).banned = true;
      career.fixBan = true;
      return C.Career.bumpRep(career, { fans: -40, media: -40, chem: -30 });
    },
    suspend10(career) { career.suspended = Math.max(career.suspended || 0, 10); return {}; },
    fine(career) { const loss = Math.min(career.cash, Math.round(career.cash * 0.05)); career.cash -= loss; return { cash: -loss }; },
    clinic(career, v) {
      v.clinic = 1;
      career.il = Math.ceil((career.il || 0) / 2);
      // some arms come back throwing harder: the clinic's coin, fixed by your career seed
      if (C.makeRng(hash(career.seed + '|clinic|' + career.games))() < 0.5) {
        v.harder = 1;
        const a = career.pitcher.attributes;
        a.velocity = clamp(a.velocity + 2, C.ATTRIBUTES.velocity.min, C.ATTRIBUTES.velocity.max);
      }
      S.state(career).flags.clinic = true;
      return {};
    },
    cover(career, v) {
      // the league catches him if it has leverage on you: your own failed test, or a front office that's soured on you
      v.caught = C.Career.peds(career).strikes > 0 || C.Bullpen.ot(career) < 40 ? 1 : 0;
      return {};
    },
    rat(career, v) {
      const rec = C.People && C.People.get(career, v.pid);
      if (rec) { rec.ret = (career.people.year || 0) + 1; rec.why = 'banned'; if (C.People.touch) C.People.touch(career); }
      S.cast(career).bonds[v.key] = 0;
      return {};
    },
    wbcGo(career, v) { S.state(career).flags.wbcGo = career.age; career.wbcCheck = career.age; return {}; },
    wbcStay(career, v) {
      const f = S.state(career).flags;
      f.wbcSnub = true;
      career.wbcCheck = null;
      (career.wbcLog = career.wbcLog || []).push({ age: career.age, country: career.country, picked: false, why: 'stayed home for the club' });
      return {};
    },
    farewell(career) { S.state(career).flags.farewell = career.season ? career.season.year : 1; return {}; },
    notYet(career) { S.state(career).flags.farewellNo = career.season ? career.season.year : 1; return {}; },
    skimmed(career, v) { const loss = Math.min(career.cash, v.skim); career.cash -= loss; return { cash: -loss }; },
  };
  S.ARCS = ARCS;
  S.ORDER = ORDER;
  // resolve the banner text once the arc's people are known
  const attach0 = S.attach;
  S.attach = function (career, next) {
    attach0(career, next);
    if (next && next.story) {
      const a = S.state(career).active[next.story.arc];
      const v = (a && a.v) || {};
      next.story.banner = fill(next.story.banner || '', v);
      next.story.sub = fill(next.story.sub || '', v);
    }
  };
})(window.CLOSER);
