/*
 * Persona and the trophy room.
 *
 * Persona: one axis from Quiet Pro (-100) to Showman (+100). Interview answers and story choices
 * move it. Showmen get more out of the crowd and bigger endorsement deals but less out of the
 * clubhouse; Quiet Pros get respect from teammates and the old-school press, and smaller deals.
 *
 * Trophy room: everything you've won or kept, built from the career's awards, titles, records,
 * national-team medals and story keepsakes. A bigger house has more shelf space.
 *
 * No DOM: runs in node for the career sim.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const K = (C.PERSONA = {
    // how each interview tone moves you (+ = Showman)
    tones: { cocky: 6, trash: 8, angry: 3, blame: 2, deny: 1, thanks: -1, cliche: -1, nocomment: -1, sorry: -2, respect: -3, own: -3, team: -4, work: -4 },
    at: 35, // past this either way, you are one
    show: { fans: 1.2, chem: 0.85, endorse: 1.3 },
    quiet: { chem: 1.2, media: 1.1, endorse: 0.85 },
    labels: [[-100, 'Quiet Pro'], [-35, 'Steady'], [-10, 'Down the middle'], [10, 'Has some flair'], [35, 'Showman']],
    // shelf space by house tier (index into C.ASSETS.house)
    shelves: [6, 10, 16, 24, 36, 60, 999],
  });

  const P = (C.Persona = {
    value(career) { return clamp(career.persona || 0, -100, 100); },
    move(career, d) { if (d) career.persona = clamp(Math.round((career.persona || 0) + d), -100, 100); return career.persona; },
    kind(career) { const v = P.value(career); return v >= K.at ? 'show' : v <= -K.at ? 'quiet' : null; },
    label(career) { const v = P.value(career); let l = K.labels[0][1]; for (const [at, name] of K.labels) if (v >= at) l = name; return l; },
    // what being one does: a multiplier on a reputation gain (losses are untouched)
    repMult(career, k, d) {
      if (d <= 0) return 1;
      const kd = P.kind(career);
      return (kd && K[kd][k]) || 1;
    },
    endorseMult(career) { const kd = P.kind(career); return kd ? K[kd].endorse : 1; },
    tone(career, tone) { return P.move(career, K.tones[tone] || 0); },
    perks(career) {
      const kd = P.kind(career);
      if (kd === 'show') return 'The crowd feeds you: Fans gains +20%, endorsements +30%. The clubhouse rolls its eyes: Teammates gains −15%.';
      if (kd === 'quiet') return 'Respected in the room: Teammates gains +20%, and the old-school press likes you: Media gains +10%. Endorsements −15%.';
      return 'Nobody has you figured out yet. Interview answers and story choices push you toward Showman or Quiet Pro.';
    },
  });

  const T = (C.Trophies = {
    // everything on the shelves, newest first
    list(career) {
      const out = [];
      const add = (icon, text, year, extra) => out.push(Object.assign({ icon, text, year: year || null }, extra || {}));
      const yr = (y) => (y ? `Year ${y}` : '');
      (career.awards || []).forEach((a) => add(a.type === 'CH' ? '🏆' : a.type === 'ROY' ? '🥇' : '⭐', a.type === 'AS' ? 'All-Star selection' : a.type === 'CH' ? 'Pro League championship' : a.label, a.year, { kind: a.type }));
      const LV = (id) => (C.CAREER_LEVELS.find((l) => l.id === id) || {}).name || id;
      (career.titles || []).filter((t) => t !== 'MLB').forEach((t) => add('🏆', `${LV(t)} championship`, null, { kind: 'title' }));
      const broke = ((career.records || {}).broke) || {};
      for (const k in broke) {
        const base = k.replace(/\d+$/, ''), y = k.slice(base.length);
        const R = (C.Bullpen && C.Bullpen.records ? C.Bullpen.records(career) : C.RECORDS)[base] || C.RECORDS[base];
        add('⚾', `Record ball: ${(R && R.label) || base}`, y ? Number(y) : null, { kind: 'record' });
      }
      (career.wbcLog || []).filter((w) => w.picked).forEach((w) => {
        const ct = C.country(w.country);
        const medal = w.result === 'champion' ? '🥇' : w.result === 'final' ? '🥈' : w.result === 'sf' ? '🥉' : '🎽';
        add(medal, `${C.WBC.name} with ${ct.name}` + (w.result === 'champion' ? ': champions' : w.result === 'final' ? ': runners-up' : ''), null, { kind: 'wbc', age: w.age });
      });
      const pro = C.Career.totals(career, ['MLB']);
      if (pro.sv > 0) add('⚾', 'The ball from your first Pro League save', null, { kind: 'first' });
      [100, 200, 300, 400, 500].filter((n) => pro.sv >= n).forEach((n) => add('⚾', `Save No. ${n}`, null, { kind: 'milestone' }));
      (career.trophies || []).forEach((t) => add(t.tour ? '🎁' : '⚾', t.text, t.year, { kind: t.tour ? 'gift' : 'story', age: t.age }));
      if (career.retired && career.retired.hof && career.retired.hof.elected) add('🏛️', 'Hall of Fame plaque', career.retired.year, { kind: 'hof' });
      return out.reverse().map((x) => Object.assign(x, { when: [yr(x.year), x.age ? `age ${x.age}` : ''].filter(Boolean).join(', ') }));
    },
    shelf(career) { return K.shelves[Math.min(career.house || 0, K.shelves.length - 1)]; },
  });
})(window.CLOSER);
