/*
 * CLOSER — screens, drawing and input.
 */
(function (C) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const STORAGE_KEY = 'closer.pitcher.v1';
  const Sound = C.Sound;
  // touch screens get tap wording instead of keyboard hints
  const TOUCH = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);

  /* ---------- pitcher storage ---------- */

  function loadPitcher() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (saved) return sanitizePitcher(saved);
    } catch (e) { /* fall through */ }
    return JSON.parse(JSON.stringify(C.DEFAULT_PITCHER));
  }

  function sanitizePitcher(p) {
    const d = C.DEFAULT_PITCHER;
    const out = {
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 24) : d.name,
      throws: p.throws === 'L' ? 'L' : 'R',
      celeb: C.CELEBS[p.celeb] ? p.celeb : 'fist',
      attributes: {},
      repertoire: [],
    };
    for (const key in C.ATTRIBUTES) {
      const info = C.ATTRIBUTES[key];
      const v = p.attributes && Number(p.attributes[key]);
      out.attributes[key] = Number.isFinite(v) ? clamp(Math.round(v), info.min, info.max) : d.attributes[key];
    }
    const seen = new Set();
    (Array.isArray(p.repertoire) ? p.repertoire : []).forEach((r) => {
      if (r && C.PITCH_TYPES[r.type] && !seen.has(r.type) && out.repertoire.length < C.MAX_PITCHES_IN_REPERTOIRE) {
        seen.add(r.type);
        out.repertoire.push(Object.assign({ type: r.type, rating: clamp(Math.round(Number(r.rating) || 50), 1, 99) }, Number.isFinite(Number(r.move)) && r.move != null ? { move: clamp(Math.round(Number(r.move)), 1, 99) } : {}));
      }
    });
    if (!out.repertoire.length) out.repertoire = JSON.parse(JSON.stringify(d.repertoire));
    return out;
  }

  function savePitcher(p) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); } catch (e) { /* storage may be blocked */ }
  }

  let pitcher = loadPitcher();

  /* ---------- career storage ---------- */

  const CAREER_KEY = 'closer.career.v1';
  let career = null;
  let inCareer = false; // is the current game a career game?
  let careerOut = null; // what the last career game earned
  let decisionNote = null; // the answer to the last hub decision, shown once
  // save slots: slot 1 keeps the original key so old saves carry over
  const SLOTS = 3;
  const SLOT_KEY = 'closer.slot';
  const slotKey = (i) => (i === 1 ? CAREER_KEY : CAREER_KEY + '.s' + i);
  let activeSlot = 1;
  try { activeSlot = Math.min(SLOTS, Math.max(1, Number(localStorage.getItem(SLOT_KEY)) || 1)); } catch (e) { /* storage blocked */ }
  let newSlot = 1; // where the career being created will go
  function readSlot(i) {
    try {
      const c = JSON.parse(localStorage.getItem(slotKey(i)));
      if (c && c.v === 1 && c.pitcher && C.CAREER_LEVELS.some((l) => l.id === c.level)) return C.Career.migrate(c);
    } catch (e) { /* empty or broken slot */ }
    return null;
  }
  function useSlot(i) {
    activeSlot = i;
    try { localStorage.setItem(SLOT_KEY, String(i)); } catch (e) { /* storage blocked */ }
    career = readSlot(i);
  }
  function firstEmptySlot() {
    for (let i = 1; i <= SLOTS; i++) if (!readSlot(i)) return i;
    return 0;
  }
  career = readSlot(activeSlot);
  // what you've learned about quick-play hitters (career keeps its own in the save)
  const SCOUT_KEY = 'closer.scout.v1';
  let quickScout = {};
  try { quickScout = JSON.parse(localStorage.getItem(SCOUT_KEY)) || {}; } catch (e) { quickScout = {}; }
  function saveScout() {
    if (inCareer) return saveCareer();
    try { localStorage.setItem(SCOUT_KEY, JSON.stringify(quickScout)); } catch (e) { /* storage may be blocked */ }
  }

  function saveCareer() {
    try { localStorage.setItem(slotKey(activeSlot), JSON.stringify(career, C.People ? C.People.replacer : undefined)); } catch (e) { /* storage may be blocked */ }
  }

  /* ---------- picking a career game back up after leaving mid-game ----------
     The engine is deterministic from its seed, so we keep what the game started from plus every
     call you made into it (pitches, rosin, visits, pickoffs, the coach's question). Replaying them
     rebuilds the exact game. Cleared once the game is recorded. */
  const resumeKey = (i) => 'closer.resume.' + i;
  let resumeRec = null; // the live game's record (career games only)
  const nextSig = (c) => JSON.stringify([c.seed, c.games, c.next]);
  function readResume() {
    if (!career || !career.next) return null;
    try {
      const r = JSON.parse(localStorage.getItem(resumeKey(activeSlot)));
      if (r && r.v === 1 && r.sig === nextSig(career) && Array.isArray(r.acts)) return r;
    } catch (e) { /* none or broken */ }
    return null;
  }
  // a game worth dropping you back into: you'd thrown at least one pitch, or the manager had come out
  const hasResume = () => { const r = readResume(); return !!(r && r.acts.length); };
  function saveResume() {
    if (!resumeRec) return;
    try { localStorage.setItem(resumeKey(activeSlot), JSON.stringify(resumeRec)); } catch (e) { /* storage may be blocked */ }
  }
  function clearResume(i) {
    if (i == null || i === activeSlot) resumeRec = null;
    try { localStorage.removeItem(resumeKey(i == null ? activeSlot : i)); } catch (e) { /* storage blocked */ }
  }
  function logAct(a) {
    if (!inCareer || !resumeRec || !game || resumeRec.game !== game.resumeId) return;
    resumeRec.acts.push(a);
    saveResume();
  }
  // rebuild the game from its record; returns null if the replay doesn't hold together
  function replayGame(rec, opts) {
    const g = C.newGame(rec.pitcher, Object.assign({}, opts, { scout: JSON.parse(JSON.stringify(rec.scout || {})), foes: rec.foes }));
    let lastPitch = null, sinceAb = [];
    for (const a of rec.acts) {
      if (g.over) return null;
      if (a[0] === 't') { lastPitch = C.throwPitch(g, a[1]); sinceAb.push(lastPitch); if (lastPitch.paEnded) sinceAb = []; }
      else if (a[0] === 'r') C.useRosin(g);
      else if (a[0] === 'f') C.useSig(g);
      else if (a[0] === 'v') C.moundVisit(g);
      else if (a[0] === 'p') C.pickoff(g);
      else if (a[0] === 'c') C.coachAnswer(g, !!a[1]);
      else return null;
    }
    // what you learned in the first part of the game is already in your save; keep both
    const sc = career.scout = career.scout || {};
    Object.keys(g.scout || {}).forEach((id) => { sc[id] = Array.from(new Set((sc[id] || []).concat(g.scout[id]))); });
    g.scout = sc;
    g.reveals = [];
    g.halfNews = null;
    return { game: g, marks: sinceAb, lastPitch };
  }

  /* ---------- 3D view (js/field3d.js loads as a module and calls back when ready) ---------- */

  const use3D = () => !!(C.Field3D && C.Field3D.ready);
  const wrapEl = document.querySelector('.canvas-wrap');
  function on3DChange() {
    wrapEl.classList.toggle('use3d', use3D());
  }
  // the loading screen (index.html) covers the page until the ballpark is built and its shaders are compiled
  const Loading = window.CLOSER_LOADING || { stage() {}, show() {}, hide() {}, open: false };
  let booted = false;
  C.onField3DReady = () => {
    C.Field3D.onFail = on3DChange;
    on3DChange();
    setNote('');
    if (booted) return;
    booted = true;
    Loading.stage(96, 'Warming up the arms');
    const warm = C.Field3D.prepare ? C.Field3D.prepare(null) : Promise.resolve();
    warm.then(() => Loading.hide());
  };
  C.onField3DPause = (msg) => setNote(msg);
  // the line over the field while 3D loads or recovers, or the card that says why it couldn't start
  function setNote(text, failed) {
    let el = $('mode-note');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mode-note';
      el.className = 'mode-note';
      wrapEl.appendChild(el);
    }
    el.textContent = text;
    el.classList.toggle('fail', !!failed);
    if (!el.dataset.wired) {
      el.dataset.wired = '1';
      // tapping the card reloads the page for another go at 3D
      el.addEventListener('pointerdown', (e) => {
        if (!el.classList.contains('fail')) return;
        e.stopPropagation();
        try { localStorage.removeItem('closer.gfx.boot'); sessionStorage.removeItem('closer.gfx.reloads'); } catch (err) { /* blocked */ }
        location.reload();
      });
    }
  }
  C.field3DFail = (reason, opts) => {
    on3DChange();
    booted = true;
    Loading.hide(); // the title screen still works; the card over the field says what went wrong
    if (opts && opts.blocked) setNote(`The 3D view is blocked. ${reason}`, true);
    else setNote(`The 3D view couldn't start: ${reason.replace(/[.\s]+$/, '')}. Tap here to try again.`, true);
  };
  setTimeout(() => {
    if (use3D() || $('mode-note').classList.contains('fail')) return;
    C.field3DFail(C.Field3D
      ? 'it loaded but did not start'
      : 'the 3D engine has not loaded after 15 seconds (old cached page, or cdn.jsdelivr.net blocked?)');
  }, 15000);

  /* ---------- screens ---------- */

  function show(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
    if (id !== 'screen-game' && Sound.crowd) Sound.crowd(0);
  }

  function renderTitle() {
    renderSlots();
    if (career) {
      $('btn-career').textContent = hasResume() ? 'Continue career (back to your game)' : 'Continue career';
      $('btn-newcareer').hidden = false;
    } else {
      $('btn-career').textContent = 'Start a career';
      $('btn-newcareer').hidden = true;
    }
    const a = pitcher.attributes;
    const pitches = pitcher.repertoire.map((r) => C.PITCH_TYPES[r.type].short).join(', ');
    $('title-pitcher').innerHTML =
      `<div class="tp-name">${esc(pitcher.name)} <span class="muted">(${pitcher.throws}HP)</span></div>` +
      `<div class="tp-attrs"><span>VEL <b>${a.velocity}</b></span><span>CON <b>${a.control}</b></span><span>STA <b>${a.stamina}</b></span><span>CMP <b>${a.composure}</b></span></div>` +
      `<div class="tp-attrs">${esc(pitches)}</div>`;
  }

  /* ---------- save backups: a career as a file you keep ---------- */
  let slotNote = '';
  function exportCareer(i) {
    let raw = null;
    try { raw = localStorage.getItem(slotKey(i)); } catch (e) { /* storage blocked */ }
    if (i === activeSlot && career) raw = JSON.stringify(career, C.People ? C.People.replacer : undefined);
    if (!raw) return;
    const c = JSON.parse(raw);
    const day = new Date().toISOString().slice(0, 10);
    const name = String((c.pitcher && c.pitcher.name) || 'career').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'career';
    const blob = new Blob([JSON.stringify({ closerSave: 1, savedAt: new Date().toISOString(), career: c })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `closer-${name}-${day}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function importCareer(file) {
    const r = new FileReader();
    r.onload = () => {
      let c = null;
      try { const d = JSON.parse(r.result); c = d && d.closerSave ? d.career : d; } catch (e) { c = null; }
      const ok = c && c.v === 1 && c.pitcher && C.CAREER_LEVELS.some((l) => l.id === c.level);
      if (!ok) { slotNote = 'That file isn\'t a Closer career backup.'; renderTitle(); return; }
      const slot = firstEmptySlot();
      if (!slot) { slotNote = 'All three slots are full. Delete one first, then import.'; renderTitle(); return; }
      try { localStorage.setItem(slotKey(slot), JSON.stringify(c)); } catch (e) { slotNote = 'Couldn\'t save it: browser storage is blocked or full.'; renderTitle(); return; }
      clearResume(slot);
      useSlot(slot);
      slotNote = career ? `Imported ${career.pitcher.name} into slot ${slot}.` : 'That backup couldn\'t be loaded.';
      renderTitle();
    };
    r.readAsText(file);
  }

  // the three save slots on the title screen
  function renderSlots() {
    let html = '';
    let any = false;
    for (let i = 1; i <= SLOTS; i++) {
      const c = i === activeSlot ? career : readSlot(i);
      if (c) any = true;
      const on = i === activeSlot ? ' on' : '';
      if (c) {
        const lv = C.Career.level(c);
        const t = C.Career.totals(c);
        html += `<div class="slot${on}" data-slot="${i}"><div class="slot-n">${i}</div><div class="slot-body">` +
          `<div class="tc-name">${esc(c.pitcher.name)} <span class="muted">(${c.pitcher.throws}HP)</span>${c.retired ? ' <span class="muted">· retired</span>' : ''}</div>` +
          `<div class="tc-sub">${esc(lv.name)} · ${esc(c.team.name)} · ${t.sv} SV, ${t.bs} BS in ${t.g} game${t.g === 1 ? '' : 's'} · ${C.Career.money(C.Career.netWorth(c))}</div></div>` +
          `<button class="btn small ghost slot-save" data-backup="${i}" title="Download a backup file of this career">⤓</button>` +
          `<button class="btn small ghost slot-del" data-del="${i}" title="Delete this career">✕</button></div>`;
      } else {
        html += `<div class="slot empty${on}" data-slot="${i}"><div class="slot-n">${i}</div><div class="slot-body"><div class="tc-sub">Empty slot</div></div></div>`;
      }
    }
    const box = $('title-career');
    box.innerHTML = (any ? `<div class="slot-head">Save slots</div>` + html : '') +
      `<div class="slot-io"><button class="btn small ghost" id="slot-import" title="Load a career from a backup file into an empty slot">Import a backup</button><input type="file" id="slot-file" accept=".json,application/json" hidden>` +
      (slotNote ? `<span class="slot-note">${esc(slotNote)}</span>` : '') + `</div>`;
    slotNote = '';
    box.querySelectorAll('[data-backup]').forEach((b) => b.addEventListener('click', () => exportCareer(Number(b.dataset.backup))));
    $('slot-import').addEventListener('click', () => $('slot-file').click());
    $('slot-file').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) importCareer(f); });
    box.querySelectorAll('[data-slot]').forEach((el) => el.addEventListener('click', (e) => {
      if (e.target.closest('[data-del]') || e.target.closest('[data-backup]')) return;
      const i = Number(el.dataset.slot);
      if (i !== activeSlot) { useSlot(i); renderTitle(); }
    }));
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
      // two taps to delete: the first arms the button
      if (!b.classList.contains('armed')) { b.classList.add('armed'); b.textContent = 'Delete?'; return; }
      const i = Number(b.dataset.del);
      try { localStorage.removeItem(slotKey(i)); } catch (e) { /* storage blocked */ }
      clearResume(i);
      if (i === activeSlot) career = null;
      renderTitle();
    }));
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------- editor ---------- */

  let draft = null;

  function openEditor() {
    draft = JSON.parse(JSON.stringify(pitcher));
    renderEditor();
    show('screen-editor');
  }

  function renderEditor() {
    $('ed-name').value = draft.name;
    $('ed-throws').value = draft.throws;
    $('ed-celeb').innerHTML = Object.keys(C.CELEBS).map((k) => `<option value="${k}" ${(draft.celeb || 'fist') === k ? 'selected' : ''}>${esc(C.CELEBS[k])}</option>`).join('');
    const attrs = $('ed-attrs');
    attrs.innerHTML = '';
    for (const key in C.ATTRIBUTES) {
      const info = C.ATTRIBUTES[key];
      const row = document.createElement('div');
      row.className = 'ed-item';
      row.innerHTML =
        `<div class="ed-label">${info.label}<small>${info.desc}</small></div>` +
        `<input type="range" min="${info.min}" max="${info.max}" value="${draft.attributes[key]}">` +
        `<div class="ed-val">${draft.attributes[key]}${info.unit ? ' ' + info.unit : ''}</div>`;
      const input = row.querySelector('input');
      input.addEventListener('input', () => {
        draft.attributes[key] = Number(input.value);
        row.querySelector('.ed-val').textContent = input.value + (info.unit ? ' ' + info.unit : '');
      });
      attrs.appendChild(row);
    }
    renderEditorPitches();
  }

  function renderEditorPitches() {
    const box = $('ed-pitches');
    box.innerHTML = '';
    const count = draft.repertoire.length;
    $('ed-pitch-count').textContent = `(${count} of ${C.MAX_PITCHES_IN_REPERTOIRE} max)`;
    for (const type in C.PITCH_TYPES) {
      const pt = C.PITCH_TYPES[type];
      const rep = draft.repertoire.find((r) => r.type === type);
      const row = document.createElement('div');
      row.className = 'ed-item' + (rep ? '' : ' off');
      const rating = rep ? rep.rating : 50;
      const disableCheck = (!rep && count >= C.MAX_PITCHES_IN_REPERTOIRE) || (rep && count === 1);
      row.innerHTML =
        `<label class="ed-check"><input type="checkbox" ${rep ? 'checked' : ''} ${disableCheck ? 'disabled' : ''}>` +
        `<span class="ed-label">${pt.name}<small>~${Math.round(draft.attributes.velocity * pt.speedPct)} mph</small></span></label>` +
        `<input type="range" min="1" max="99" value="${rating}" ${rep ? '' : 'disabled'}>` +
        `<div class="ed-val">${rating}</div>`;
      row.querySelector('input[type=checkbox]').addEventListener('change', (e) => {
        if (e.target.checked) draft.repertoire.push({ type, rating: 50 });
        else draft.repertoire = draft.repertoire.filter((r) => r.type !== type);
        // keep the editor order the same as PITCH_TYPES
        const order = Object.keys(C.PITCH_TYPES);
        draft.repertoire.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
        renderEditorPitches();
      });
      const slider = row.querySelector('input[type=range]');
      slider.addEventListener('input', () => {
        const r = draft.repertoire.find((x) => x.type === type);
        if (r) r.rating = Number(slider.value);
        row.querySelector('.ed-val').textContent = slider.value;
      });
      box.appendChild(row);
      if (rep) {
        // each pitch's own Movement (60 = big-league average)
        if (rep.move == null) rep.move = C.pitchMove(draft, type);
        const mrow = document.createElement('div');
        mrow.className = 'ed-item';
        mrow.innerHTML = `<div class="ed-label" style="padding-left:26px">${pt.short} movement<small>60 = average</small></div>` +
          `<input type="range" min="1" max="99" value="${rep.move}"><div class="ed-val">${rep.move}</div>`;
        const ms = mrow.querySelector('input');
        ms.addEventListener('input', () => { rep.move = Number(ms.value); mrow.querySelector('.ed-val').textContent = ms.value; });
        box.appendChild(mrow);
      }
    }
  }

  /* ---------- game state ---------- */

  let game = null;
  let selected = null; // pitch type
  let aim = null; // {x, y} in zone units
  let phase = 'aim'; // aim | meter | flight | result | over
  let marks = []; // pitches of the current at-bat for drawing
  let flight = null;
  let meterStart = 0;
  let bannerTimer = null;
  let hit3d = null; // the batted ball the 3D view should animate
  let shownBases = [false, false, false]; // bases as of the last pitch that landed
  let boardSnap = null; // scoreboard as of the last pitch that landed
  let exciteUntil = 0;

  function startGame(asCareer) {
    inCareer = asCareer === true && !!career;
    careerOut = null;
    decisionNote = null;
    const opts = inCareer ? C.Career.nextGame(career) : {};
    if (inCareer) saveCareer();
    // left in the middle of this game? drop back in where you were
    const old = inCareer ? readResume() : null;
    const back = old && old.acts.length ? replayGame(old, opts) : null;
    if (back) {
      game = back.game;
      resumeRec = old;
    } else {
      const scout = inCareer ? (career.scout = career.scout || {}) : quickScout;
      const gp = inCareer ? C.Career.gamePitcher(career) : pitcher;
      const foes = inCareer ? C.Career.foeMap(career) : null;
      game = C.newGame(gp, Object.assign({}, opts, { scout, foes }));
      resumeRec = null;
      if (inCareer) {
        resumeRec = { v: 1, sig: nextSig(career), game: Date.now(), pitcher: JSON.parse(JSON.stringify(gp)), foes, scout: JSON.parse(JSON.stringify(scout)), acts: [] };
        saveResume();
      }
    }
    if (resumeRec) game.resumeId = resumeRec.game;
    celebNow = null; visitNow = null; visitUntil = 0;
    selected = back && back.lastPitch ? back.lastPitch.type : game.pitcher.repertoire[0].type;
    aim = null;
    marks = back ? back.marks : [];
    flight = null;
    phase = 'aim';
    hit3d = null;
    shownBases = game.bases.map(Boolean);
    slideStep = false;
    // a ballpark that isn't built yet gets a loading screen first, so the walk-out isn't a frozen frame
    withBallpark(back ? resumeGame : introGame);
  }

  // build the park and warm its shaders behind the loading screen, then start the broadcast
  function withBallpark(next) {
    const park = game.venue ? game.venue.park : null;
    if (!use3D() || !C.Field3D.needsPrep || !C.Field3D.needsPrep(park)) { Loading.hide(); next(); return; }
    const g0 = game;
    const v = game.venue;
    const t0 = performance.now();
    Loading.show({
      venue: true,
      kicker: game.start ? (game.start.title || 'Big game') : 'Tonight',
      title: park ? park.name : `${game.them.name} at ${game.us.name}`,
      sub: park ? [park.city, `${game.them.name} at ${game.us.name}`].filter(Boolean).join(' · ') : '',
      status: v && C.Parks ? `Building the ballpark · ${C.Parks.summary(v)}` : 'Building the ballpark',
      target: 60,
    });
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    // two frames so the card paints before the build blocks the page
    frame().then(frame)
      .then(() => C.Field3D.prepare(park))
      .then(() => {
        if (game !== g0) return null;
        Loading.stage(92, 'Taking the field');
        show('screen-game'); // the first real frames (texture uploads) draw behind the card
        renderPitchButtons();
        renderAll();
        return frame().then(frame);
      })
      .then(() => {
        if (game !== g0) return;
        // keep the card up long enough to read, so it doesn't just flash
        setTimeout(() => { if (game !== g0) return; Loading.hide(); next(); }, Math.max(0, 900 - (performance.now() - t0)));
      })
      .catch((e) => { console.warn('ballpark load failed', e); Loading.hide(); if (game === g0) next(); });
  }

  function introGame() {
    $('end-modal').classList.remove('show');
    $('btn-again').textContent = inCareer ? 'Continue' : 'Next save chance';
    show('screen-game');
    renderPitchButtons();
    renderAll();
    const lead = C.lead(game);
    const due = [0, 1, 2].map((i) => game.lineup[(game.batterIdx + i) % 9].name.split(' ').slice(-1)[0]).join(', ');
    const need = 3 - game.outs;
    parkOpen = false;
    const tail = (game.outs || game.inheritedRunners ? `${situationText(game.bases.map(Boolean), game.outs)}. Get ${need === 1 ? 'one more out' : need + ' outs'}.` : `Due up for ${esc(game.them.name)}: ${esc(due)}. Get three outs.`) +
      (game.twoInn ? ' Then you stay out for the next inning.' : '') + parkLine();
    // the broadcast: your entrance and your song, then the situation, then the first hitter
    replay = null;
    lowerThird(pitcherLT(), 2600);
    Sound.walkout(songOf(game.pitcher));
    const g0 = game;
    $('banner').classList.remove('show');
    const intro = game.story && game.story.banner
      ? `${esc(game.story.banner)}<small>${esc(game.story.sub || '')}${game.story.sub ? ' ' : ''}${lead > 0 ? `${esc(game.us.abbr)} lead by ${lead}` : lead === 0 ? 'Tied game' : `${esc(game.us.abbr)} trail by ${-lead}`}. ${tail}</small>`
      : game.start
      ? `First pitch of the ${esc(game.start.title || 'big game')}.<small>You're starting for ${esc(game.us.name)}. Go as deep as you can. Leading off for ${esc(game.them.name)}: ${esc(due)}.${parkLine()}</small>`
      : null;
    setTimeout(() => { if (game === g0 && !game.pitchCount) flashBanner(intro || `Top of the ${C.ordinal(game.innings)}. ${lead > 0 ? `${esc(game.us.abbr)} lead by ${lead}` : lead === 0 ? 'Tied game' : `${esc(game.us.abbr)} trail by ${-lead}`}.<small>${tail}</small>`, 'neutral', game.start ? 3400 : 3000); }, 2700);
    setTimeout(() => {
      if (game !== g0 || game.pitchCount) return;
      // walking into a jam: the manager may come out before the first pitch
      if (managerVisit()) setTimeout(() => { if (game === g0 && !game.pitchCount) lowerThird(batterLT()); }, 3100);
      else lowerThird(batterLT());
    }, 5800);
    updateCrowd();
  }

  // the UI side of dropping back in: no walk-out, just the situation and on with the game
  function resumeGame() {
    $('end-modal').classList.remove('show');
    $('btn-again').textContent = 'Continue';
    show('screen-game');
    parkOpen = false;
    replay = null;
    renderPitchButtons();
    renderAll();
    if (game.over) { phase = 'over'; renderAll(); setTimeout(showEnd, 300); return; }
    const lead = C.lead(game);
    const cnt = `${game.balls}-${game.strikes}, ${game.outs} out${game.outs === 1 ? '' : 's'}`;
    flashBanner(`Picking up where you left off<small>${C.ordinal(game.innings)} inning, ${lead > 0 ? `${esc(game.us.abbr)} lead by ${lead}` : lead === 0 ? 'tied game' : `${esc(game.us.abbr)} trail by ${-lead}`}. ${esc(C.currentBatter(game).name)} at the plate, ${cnt}.</small>`, 'neutral', 3000);
    const g0 = game;
    setTimeout(() => {
      if (game !== g0 || phase !== 'aim') return;
      if (coachVisit()) return;
      if (!game.abPitches.length && managerVisit()) return;
      lowerThird(batterLT());
    }, 1200);
    updateCrowd();
  }

  /* ---------- the broadcast: graphics, crowd, replays ---------- */

  function songOf(p) {
    if (p.song != null && C.SONGS[p.song]) return C.SONGS[p.song];
    if (inCareer && career) return C.SONGS[career.seed % C.SONGS.length];
    return null;
  }
  let ltTimer = null;
  function lowerThird(html, ms) {
    const el = $('lower-third');
    el.innerHTML = html;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(ltTimer);
    ltTimer = setTimeout(() => el.classList.remove('show'), ms || C.BROADCAST.lowerThirdMs);
  }
  function pitcherLT() {
    const p = game.pitcher;
    let line = game.start ? 'Starting pitcher' : game.role ? C.Bullpen.roleName(game.role) : 'Closer';
    if (inCareer && game.start) {
      const st = career.stats.HS;
      line = `Starting pitcher · ${['Freshman', 'Sophomore', 'Junior', 'Senior'][(career.hsYear || 4) - 1] || 'Senior'} year` + (st && st.gs ? ` · ${st.gs} GS, ${C.Career.era(st)} ERA` : '');
    } else if (inCareer) {
      const lv = C.Career.level(career), st = career.stats[lv.id];
      const rl = game.role ? (C.BULLPEN.roles[game.role] || {}).short + ' · ' : '';
      line = st && st.g ? `${rl}${lv.short}: ${st.sv} SV${st.hld ? ' · ' + st.hld + ' HLD' : ''} · ${C.Career.era(st)} ERA · ${C.inningsPitched(st.outs)} IP` : `${rl}${lv.short} debut`;
    }
    const song = songOf(p);
    return `<div class="lt-tag">Now pitching</div><div class="lt-main">${p.number != null ? `<span class="lt-no">#${esc(p.number)}</span>` : ''}${esc(p.name)}</div>` +
      `<div class="lt-sub">${esc(line)}</div>${song ? `<div class="lt-song">♪ "${esc(song.name)}" · ${esc(song.artist)}</div>` : ''}`;
  }
  function batterLT() {
    const b = C.currentBatter(game);
    const f = inCareer && career && career.foes ? career.foes[b.id] : null;
    const m = f ? C.Career.foeMood(f) : {};
    const vs = f && f.pa ? `Vs you: ${foeLine(f)}` : inCareer ? 'First time facing you' : '';
    const flag = m.mood === 'owns' ? '<span class="lt-flag bad">Rival</span>' : m.mood === 'owned' ? '<span class="lt-flag good">You own him</span>' : m.fired ? '<span class="lt-flag bad">Fired up</span>' : '';
    return `<div class="lt-tag">Now batting · ${C.ordinal(b.slot)}</div><div class="lt-main">${esc(b.name)} <small>${esc(b.pos || '')} · Bats ${b.bats}</small>${flag}</div>` +
      `<div class="lt-sub">${b.avg.toFixed(3).replace(/^0/, '')} AVG · ${b.hr} HR${vs ? ' · ' + esc(vs) : ''}</div>`;
  }
  // the crowd gets louder as the pressure builds, and a crowd that loves you is louder still
  function updateCrowd() {
    if (!Sound.crowd || !game || game.over) return;
    const fans = inCareer && career ? C.Career.rep(career).fans : 50;
    Sound.crowd(0.25 + C.pressure(game) * 0.6 + (fans - 50) / 250);
  }
  // slow-motion replay of a big strikeout, from behind the plate (3D only)
  let replay = null;
  function startReplay(pitch, batter) {
    const ms = C.Field3D.deliveryTime ? C.Field3D.deliveryTime(pitch.slide ? 'slide' : game.pitcher.delivery || 'three') : 900;
    const t0 = performance.now();
    replay = { batter, t0, slow: C.BROADCAST.replaySlow, flight: { pitch, start: t0 + ms + 250, dur: pitch.flightDur || 450 } };
    replay.end = replay.flight.start + replay.flight.dur + 900;
    wrapEl.classList.add('replaying');
    return (replay.end - t0) * replay.slow;
  }

  /* ---------- rendering panels ---------- */

  function renderAll() {
    renderScoreboard();
    renderSituation();
    renderPitcherCard();
    renderBatterCard();
    renderPitchLog();
    renderPaLog();
    renderControls();
  }

  function renderScoreboard() {
    const ls = game.lineScore;
    const b = C.currentBatter(game);
    boardSnap = {
      them: { abbr: game.them.abbr, color: game.them.color, runs: game.them.runs },
      us: { abbr: game.us.abbr, color: game.us.color, runs: game.us.runs },
      lsThem: ls.them, lsUs: ls.us, them9: ls.them9 || 0, us9: game.over ? ls.us9 : '', innings: game.innings,
      balls: game.balls, strikes: game.strikes, outs: Math.min(game.outs, 2),
      speed: marks.length ? marks[marks.length - 1].speed : (boardSnap && boardSnap.speed) || 0,
      batter: (game.over ? 'FINAL' : 'NOW BATTING  #' + b.slot + '  ' + b.name.toUpperCase()),
      batterLine: game.over ? '' : b.avg.toFixed(3).replace(/^0/, '') + ' AVG   ' + b.hr + ' HR   ' + b.ops.toFixed(3).replace(/^0/, '') + ' OPS',
    };
    const head = Array.from({ length: game.innings }, (_, i) => `<th>${i + 1}</th>`).join('');
    const row = (team, arr, ninth, isCur) =>
      `<tr><td class="team" style="color:${team.color}">${team.abbr}</td>` +
      arr.map((r) => `<td>${r}</td>`).join('') +
      `<td class="${isCur ? 'cur' : ''}">${ninth}</td><td class="r">${team.runs}</td></tr>`;
    const lead = C.lead(game);
    const leadText = lead > 0 ? `${game.us.abbr} +${lead}` : lead === 0 ? 'Tied' : `${game.them.abbr} +${-lead}`;
    $('scoreboard').innerHTML =
      `<div class="inning-tag">${game.over ? 'FINAL' : '▲ ' + C.ordinal(game.innings).toUpperCase()}</div>` +
      `<table class="linescore"><tr><th></th>${head}<th>R</th></tr>` +
      row(game.them, ls.them, ls.them9 || 0, !game.over) +
      row(game.us, ls.us, game.over ? ls.us9 : '', false) +
      `</table><div class="lead-tag">${leadText}</div>` +
      parkTagHtml() +
      `<div class="count-tag">${game.over ? '' : `${game.balls}-${game.strikes}, ${Math.min(game.outs, 2)} out${Math.min(game.outs, 2) === 1 ? '' : 's'}${game.bases.some(Boolean) ? ' · on ' + ['1st', '2nd', '3rd'].filter((_, i) => game.bases[i]).join(', ') : ''}`}</div>`;
  }

  /* ---------- the ballpark and the weather ---------- */

  let parkOpen = false;
  function parkTagHtml() {
    const v = game.venue;
    if (!v || !C.Parks) return '';
    const p = v.park, w = v.weather;
    const wind = w.roof === 'closed' ? (p.roof === 'dome' ? 'dome' : 'roof shut') : w.windMph
      ? `<span class="wind-arrow" style="transform:rotate(${w.toward}deg)">↑</span>${w.windMph}`
      : 'calm';
    return `<button class="park-tag" id="park-tag" type="button" aria-expanded="${parkOpen}" title="Ballpark and weather">` +
      `${esc(p.city || p.name)} · ${w.temp}° · ${wind}</button>` + (parkOpen ? parkCardHtml() : '');
  }
  // the outfield from above: wall distance and height, the wind, and what it means for fly balls
  function parkDiagram(p, w) {
    const S = 0.16, pts = [];
    for (let a = -45; a <= 45; a += 3) {
      const r = C.Parks.wallDist(p, a) * S, t = (a * Math.PI) / 180;
      pts.push([r * Math.sin(t), -r * Math.cos(t), C.Parks.wallHeight(p, a)]);
    }
    const ox = 80, oy = 78;
    const segs = pts.slice(1).map((q, i) => {
      const a = pts[i], h = Math.max(a[2], q[2]);
      const col = h >= 20 ? '#51cf66' : h >= 12 ? '#94d82d' : '#3b7a57';
      return `<line x1="${(ox + a[0]).toFixed(1)}" y1="${(oy + a[1]).toFixed(1)}" x2="${(ox + q[0]).toFixed(1)}" y2="${(oy + q[1]).toFixed(1)}" stroke="${col}" stroke-width="${(1.5 + h / 7).toFixed(1)}" stroke-linecap="round"/>`;
    }).join('');
    const lab = [-45, -22.5, 0, 22.5, 45].map((a, i) => {
      const r = C.Parks.wallDist(p, a) * S + 9, t = (a * Math.PI) / 180;
      return `<text x="${(ox + r * Math.sin(t)).toFixed(1)}" y="${(oy - r * Math.cos(t) + 3).toFixed(1)}">${p.dist[i]}</text>`;
    }).join('');
    const inf = `<path d="M${ox},${oy} L${ox - 14},${oy - 14} L${ox},${oy - 28} L${ox + 14},${oy - 14} Z" fill="#7a5a3a" opacity=".7"/>` +
      `<line x1="${ox}" y1="${oy}" x2="${ox - 52}" y2="${oy - 52}" stroke="#fff" stroke-opacity=".35"/><line x1="${ox}" y1="${oy}" x2="${ox + 52}" y2="${oy - 52}" stroke="#fff" stroke-opacity=".35"/>`;
    const wind = w.windMph ? `<g transform="translate(${ox},${oy - 36}) rotate(${w.toward})"><line x1="0" y1="9" x2="0" y2="-9" stroke="#74c0fc" stroke-width="2"/><path d="M-4,-5 L0,-11 L4,-5" fill="none" stroke="#74c0fc" stroke-width="2"/></g>` : '';
    return `<svg class="park-map" viewBox="0 0 160 88" aria-hidden="true">${inf}${segs}${wind}${lab}</svg>`;
  }
  // "Walls: 37 ft in left, 17 ft in center, 4 ft in right"
  function wallText(p) {
    const names = ['left', 'left-center', 'center', 'right-center', 'right'];
    const parts = [];
    p.wall.forEach((h, i) => {
      const last = parts[parts.length - 1];
      if (last && last.h === h) last.names.push(names[i]); else parts.push({ h, names: [names[i]] });
    });
    if (parts.length === 1) return `Wall: ${parts[0].h} ft all the way around.`;
    return 'Wall: ' + parts.map((x) => `${x.h} ft in ${x.names.length > 1 ? x.names[0] + ' to ' + x.names[x.names.length - 1] : x.names[0]}`).join(', ') + '.';
  }
  function parkCardHtml() {
    const v = game.venue, p = v.park, w = v.weather;
    const host = v.home === 'us' ? `home of the ${esc(game.us.name)}` : v.home === 'them' ? `home of the ${esc(game.them.name)}` : p.city ? `neutral site, ${esc(p.city)}` : 'neutral site';
    const shared = p.shared ? ` (shared with the ${esc(p.shared)})` : '';
    const roof = p.roof === 'dome' ? 'Indoors.' : p.roof ? `Roof ${w.roof}.` : '';
    const brk = C.Parks.breakMult(v);
    const brkTxt = brk < 0.95 ? ` Breaking balls bite about ${Math.round((1 - brk) * 100)}% less.` : brk > 1.03 ? ' Heavy air: a little extra bite on the breaking stuff.' : '';
    return `<div class="park-card" role="dialog">` +
      `<div class="pk-name">${esc(p.name)}</div><div class="pk-sub">${host}${shared}</div>` +
      parkDiagram(p, w) +
      `<div class="pk-walls">${wallText(p)}</div>` +
      `<div class="pk-wx">${esc(C.Parks.summary(v))}. ${roof} <b>${C.Parks.carryWord(v)}.</b>${brkTxt}</div>` +
      (p.note ? `<div class="pk-note">${esc(p.note[0].toUpperCase() + p.note.slice(1))}.</div>` : '') +
      `</div>`;
  }
  document.addEventListener('click', (e) => {
    const tag = e.target.closest && e.target.closest('#park-tag');
    if (tag) { parkOpen = !parkOpen; renderScoreboard(); return; }
    if (parkOpen && !(e.target.closest && e.target.closest('.park-card'))) { parkOpen = false; if (game) renderScoreboard(); }
  });
  // one line for the opening banner
  function parkLine() {
    const v = game.venue;
    if (!v || !C.Parks) return '';
    const where = v.park.city ? `${v.park.name}, ${v.park.city}` : v.park.name;
    return `<br>${esc(where)}: ${esc(C.Parks.summary(v))}. ${C.Parks.carryWord(v)}.`;
  }

  function renderSituation() {
    const dots = (sel, n) => document.querySelectorAll('.dot.' + sel).forEach((d, i) => d.classList.toggle('on', i < n));
    dots('b', game.balls);
    dots('s', game.strikes);
    dots('o', Math.min(game.outs, 2));
    [0, 1, 2].forEach((i) => $('base' + (i + 1)).classList.toggle('on', !!game.bases[i]));
  }

  function statTable(line) {
    return (
      '<tr><th>IP</th><th>H</th><th>R</th><th>BB</th><th>K</th><th>P</th></tr>' +
      `<tr><td>${C.inningsPitched(line.outs)}</td><td>${line.h}</td><td>${line.r}</td><td>${line.bb}</td><td>${line.k}</td><td>${line.pitches}</td></tr>`
    );
  }

  function renderPitcherCard() {
    const p = game.pitcher;
    $('pc-name').textContent = p.name;
    const juiced = inCareer && career && C.Career.peds(career).cycle > 0;
    const lost = Math.round(C.fatigue(game) * C.TUNING.fatigueVeloLoss);
    $('pc-sub').textContent = `${p.throws}HP · ${p.attributes.velocity} mph top speed` + (lost ? ` · tiring, about −${lost} mph` : '') + (juiced ? ' · juiced' : '') +
      (p.energy != null && p.energy < 100 ? ` · started at ${p.energy}% energy` : '');
    const e = C.energy(game);
    const bar = $('pc-energy');
    bar.style.width = Math.round(e * 100) + '%';
    bar.style.background = e > 0.5 ? 'var(--good)' : e > 0.25 ? 'var(--warn)' : 'var(--bad)';
    $('pc-pitches').textContent = `${game.pitchCount} pitch${game.pitchCount === 1 ? '' : 'es'}`;
    const pr = C.pressure(game);
    $('pc-pressure').style.width = Math.round(pr * 100) + '%';
    $('pc-pressure-text').textContent = pr >= 0.7 ? 'High' : pr >= 0.35 ? 'Rising' : 'Calm';
    renderPressureAlert();
    $('pc-line').innerHTML = statTable(game.line);
  }

  // On-field warning when the moment is getting to you
  function renderPressureAlert() {
    const fx = C.pressureEffect(game);
    const el = $('pressure-alert');
    const level = game.over || fx.missPct < 3 ? '' : fx.press >= 0.7 ? 'high' : fx.press >= 0.35 ? 'rising' : '';
    el.className = 'pressure-alert ' + level;
    $('meter-wrap').classList.toggle('tense', level === 'high');
    if (!level) return;
    const faster = Math.round((fx.meterSpeed - 1) * 100);
    el.innerHTML = (level === 'high' ? '<b>High pressure</b>' : '<b>Pressure rising</b>') +
      `<span>Accuracy −${fx.missPct}%${faster >= 5 ? ` · Meter +${faster}% faster` : ''}</span>`;
  }

  function renderBatterCard() {
    const b = C.currentBatter(game);
    const side = C.batterSide(b, game.pitcher);
    const known = !b.traits || C.scoutReport(b, game.scout).attrKnown;
    const tags = known ? C.describeBatter(b) : [];
    const today = game.batterLog[game.batterIdx];
    const rating = (label, v) =>
      `<div class="rating"><span>${label}</span><div class="bar"><div class="bar-fill" style="width:${v}%;background:${v >= 65 ? 'var(--bad)' : v >= 45 ? 'var(--warn)' : 'var(--good)'}"></div></div><span class="num">${v}</span></div>`;
    const next = game.lineup[(game.batterIdx + 1) % 9];
    const tyingRun = (!game.start || game.innings >= game.gameLen - 1) && game.bases.filter(Boolean).length + 1 >= C.lead(game) && C.lead(game) > 0;
    $('batter-card').innerHTML =
      `<div class="card-label">At bat ${tyingRun ? '<span class="tag" style="color:var(--bad);border-color:rgba(255,107,107,.4);background:rgba(255,107,107,.1)">Tying run</span>' : ''}</div>` +
      `<div class="bc-top"><div class="card-title">${esc(b.name)}</div><div class="bc-slot">#${b.slot} · ${b.pos || ''} · ${b.bats === 'S' ? 'S (bats ' + side + ')' : 'Bats ' + b.bats}</div></div>` +
      `<div class="bc-stats"><b>${b.avg.toFixed(3).replace(/^0/, '')}</b> AVG · <b>${b.hr}</b> HR · <b>${b.ops.toFixed(3).replace(/^0/, '')}</b> OPS</div>` +
      `<div class="tags">${tags.map((t) => `<span class="tag">${t}</span>`).join('')}</div>` +
      rivalHtml(b) +
      `<div class="bc-ratings${known ? '' : ' unknown-all'}">` + (known
        ? ((rr) => rating('Contact', rr.contact) + rating('Power', rr.power) + rating('Eye', rr.eye) + rating('Speed', rr.speed))(C.relativeRatings(b))
        : ['Contact', 'Power', 'Eye', 'Speed'].map((l) => `<div class="rating unknown"><span>${l}</span><div class="bar"></div><span class="num">?</span></div>`).join('') +
          '<div class="muted bc-unlock" style="font-size:12px;margin-top:2px">Ratings unlock once he\'s fully scouted' + (inCareer ? ', or scout him on an off day.' : '.') + '</div>') + `</div>` +
      scoutHtml(b) +
      `<div class="ondeck">On deck: ${esc(next.name)}, ${next.pos || ''} (${next.bats})${today.length ? '' : ''}</div>`;
  }

  // what this hitter has done against you before, and what he remembers
  function rivalHtml(b) {
    if (!inCareer || !career || !career.foes) return '';
    const f = career.foes[b.id];
    if (!f || !f.pa) return '';
    const m = C.Career.foeMood(f);
    const tags = [];
    if (m.mood === 'owns') tags.push(['bad', 'Rival: he owns you']);
    if (m.mood === 'owned') tags.push(['good', 'You own him']);
    if (m.fired) tags.push(['bad', f.why === 'hbp' ? 'Fired up: you hit him' : 'Fired up: you talked trash']);
    if (m.sits) tags.push(['warn', `Sitting on your ${C.PITCH_TYPES[m.sits].name.toLowerCase()}`]);
    return `<div class="rival-line${m.mood || m.fired ? ' hot' : ''}"><span>Vs you: ${foeLine(f)}</span>${tags.map(([k, t]) => `<span class="tag rv-${k}">${esc(t)}</span>`).join('')}</div>`;
  }
  function foeLine(f) {
    const ab = f.pa - f.bb - f.hbp;
    const bits = [`${f.h}-for-${ab}`];
    if (f.hr) bits.push(`${f.hr} HR`);
    if (f.k) bits.push(`${f.k} K`);
    if (f.bb) bits.push(`${f.bb} BB`);
    if (f.hbp) bits.push(`${f.hbp} HBP`);
    return bits.join(', ');
  }

  // Scouting report: a 3x3 zone map from the pitcher's side plus any tendencies you've found
  function scoutHtml(b) {
    if (!b.traits) return '';
    const rep = C.scoutReport(b, game.scout);
    let cells = '';
    for (let row = 0; row < 3; row++)
      for (let col = 2; col >= 0; col--) {
        const v = rep.zones[row * 3 + col];
        cells += `<i class="${v == null ? 'unk' : v > 0 ? 'hot' : v < 0 ? 'cold' : 'meh'}"></i>`;
      }
    const tags = rep.tags.map((t) => `<span class="tag st-${t.kind}"${t.how ? ` title="${esc(t.how)}"` : ''}>${esc(t.text)}</span>`).join('');
    const left = rep.hidden
      ? `<span class="sc-left">${rep.hidden} unknown tendenc${rep.hidden === 1 ? 'y' : 'ies'}</span>`
      : '<span class="sc-left done">Fully scouted</span>';
    return `<div class="scout"><div class="sc-grid" title="Hot (red) and cold (blue) zones, from your side">${cells}</div>` +
      `<div class="sc-body"><div class="sc-head">Scouting report</div>${tags || '<span class="sc-none">Nothing found yet. Pitch to him to learn more.</span>'}${left}</div></div>`;
  }

  function renderPitchButtons() {
    const box = $('pitch-buttons');
    box.innerHTML = '';
    game.pitcher.repertoire.forEach((r, i) => {
      const pt = C.PITCH_TYPES[r.type];
      const btn = document.createElement('button');
      btn.className = 'pitch-btn';
      btn.dataset.type = r.type;
      btn.innerHTML =
        `<span class="key">${i + 1}</span>` +
        `<span class="pn"><i style="background:${pt.color}"></i><span class="full">${pt.name}</span><span class="short">${pt.short}</span></span>` +
        `<span class="pv">~${Math.round(game.pitcher.attributes.velocity * pt.speedPct)} mph<br>${r.rating} grade · ${C.pitchMove(game.pitcher, r.type)} mov</span>`;
      btn.addEventListener('click', () => selectPitch(r.type));
      box.appendChild(btn);
    });
  }

  function renderPitchLog() {
    const list = $('pitch-log');
    list.innerHTML = marks
      .map((p) =>
        `<li><span style="color:${C.PITCH_TYPES[p.type].color}">${p.speed} ${p.short}</span> ${callWord(p.call)}` +
        (p.paEnded ? '' : `<span class="ct">${p.countAfter.balls}-${p.countAfter.strikes}</span>`) +
        (p.outcome ? `<div class="pl-out">${esc(p.outcome.text)}</div>` : '') +
        '</li>')
      .join('');
  }

  function callWord(call) {
    return { ball: 'Ball', called_strike: 'Called strike', swinging_strike: 'Swinging strike', foul: 'Foul', in_play: 'In play', hbp: 'HBP' }[call] || call;
  }

  function renderPaLog() {
    $('pa-log').innerHTML = game.log.slice(game.logFrom || 0)
      .map((e) => {
        const cls = e.runs ? 'run' : /walk|hbp|single|double|triple/.test(e.kind) ? 'on' : 'out';
        return `<li class="${cls}">${esc(e.text)}</li>`;
      })
      .join('');
    $('pa-log').scrollTop = 1e6;
  }

  function renderControls() {
    renderSign();
    document.querySelectorAll('.pitch-btn').forEach((b) => {
      b.classList.toggle('sel', b.dataset.type === selected);
      b.classList.toggle('called', !!(game && game.sign && !game.over && b.dataset.type === game.sign.type));
      b.disabled = phase !== 'aim';
    });
    const btn = $('btn-throw');
    btn.disabled = !(phase === 'meter' || (phase === 'aim' && selected && aim && performance.now() >= visitUntil));
    const key = TOUCH ? '' : ' <kbd>Space</kbd>';
    btn.innerHTML = (phase === 'meter' ? 'Release' : 'Throw') + key;
    $('meter').classList.toggle('idle', phase !== 'meter');
    const sweet = sweetHalf() * 2 * 100;
    const s = $('meter-sweet');
    s.style.left = 50 - sweet / 2 + '%';
    s.style.width = sweet + '%';
    let hint = '';
    if (phase === 'aim') hint = !aim ? (TOUCH ? 'Tap the zone to set your target' : 'Click the zone to set your target') : (TOUCH ? 'Tap Throw to start your delivery' : 'Press Space to start your delivery');
    else if (phase === 'meter') hint = TOUCH ? 'Tap Release when the marker is in the green' : 'Press Space again to release. Stop the marker in the green.';
    $('hint').textContent = hint;
    // holding runners
    const on = game && !game.over && game.bases.some(Boolean);
    $('hold-btns').classList.toggle('show', !!(game && !game.over));
    $('btn-slide').style.display = on ? '' : 'none';
    $('btn-pickoff').style.display = on ? '' : 'none';
    if (game && !game.over) {
      $('btn-rosin').disabled = phase !== 'aim' || !C.canRosin(game);
      $('btn-rosin').classList.toggle('on', game.rosin > 0);
      $('btn-rosin').innerHTML = game.rosin > 0 ? `Rosin: ${game.rosin} left` : `Rosin bag <kbd>R</kbd>`;
      // signature move: the Focus meter fills on the button itself
      const sb = $('btn-sig'), M = game.sig && C.SIGS[game.sig];
      sb.style.display = M ? '' : 'none';
      if (M) {
        // the meter only moves once the call is shown, so it can't give away a strike mid-flight
        if (phase !== 'flight' && phase !== 'result') shownFocus = game.focus;
        const pct = Math.round(shownFocus / C.SIG.full * 100);
        const ready = C.canSig(game) && shownFocus >= C.SIG.full;
        sb.disabled = phase !== 'aim' || !ready;
        sb.classList.toggle('on', !!game.sigArmed);
        sb.classList.toggle('ready', ready);
        sb.style.setProperty('--focus', pct + '%');
        sb.title = `${M.name}: ${M.desc} Strikes and outs fill your Focus; once it's full, use it once this outing.`;
        sb.innerHTML = game.sigArmed ? `${esc(M.name)}: next pitch` : game.sigUsed ? `${esc(M.name)} used` : ready ? `${esc(M.name)} <kbd>F</kbd>` : `Focus ${pct}%`;
      }
    }
    if (on) {
      $('btn-slide').classList.toggle('on', slideStep);
      $('btn-slide').disabled = phase !== 'aim';
      $('btn-pickoff').disabled = phase !== 'aim' || !C.canPickoff(game);
    }
  }

  let slideStep = false;
  function toggleSlide() {
    if (phase !== 'aim' || !game.bases.some(Boolean)) return;
    slideStep = !slideStep;
    renderControls();
  }
  let shownFocus = 0; // what the Focus button shows (catches up when the call is announced)
  function doSig() {
    if (phase !== 'aim' || !game || shownFocus < C.SIG.full) return;
    const r = C.useSig(game);
    if (!r) return;
    logAct(['f']);
    flashBanner(`${esc(C.SIGS[r.id].name)}<small>${esc(r.now ? r.text : C.SIGS[r.id].desc)}</small>`, 'good', 1800);
    renderControls();
  }
  let rosinAt = 0;
  function doRosin() {
    if (phase !== 'aim' || !C.useRosin(game)) return;
    logAct(['r']);
    rosinAt = performance.now();
    flashBanner(`Rosin bag<small>Better grip: tighter control, about ${C.TUNING.rosin.velo} mph slower for the next ${C.TUNING.rosin.pitches} pitches.</small>`, 'neutral', 1800);
    renderControls();
  }
  // the manager's call: with the game on the line and his closer under pressure, he jogs out (once an inning)
  // 3D moments: a strikeout celebration and the manager's walk to the mound
  let celebNow = null, visitNow = null, visitUntil = 0;
  const VISIT_MS = { visit: 2200 + 1900 + 1700, pull: 2200 + 1100 + 2600 };
  function startCelebration(pitch) {
    const style = game.pitcher.celeb || 'fist';
    if (!use3D() || style === 'none') return 0;
    const f = inCareer && career && career.foes && pitch.batterRef ? career.foes[pitch.batterRef.id] : null;
    const rival = f && C.Career.isRival(f);
    // how big: the pressure he pitched under, more for the last out or a rival
    const amt = clamp((pitch.press != null ? pitch.press : C.pressure(game)) * 1.15 + (game.over ? 0.35 : 0) + (rival ? 0.2 : 0), 0, 1);
    const dur = Math.round(1500 + amt * 900);
    celebNow = { at: performance.now() + 120, style, amt, dur };
    return dur + 120;
  }
  // a start: your half of the inning is simmed, and the board tells you what your hitters did
  function halfBanner(h) {
    const lead = h.lead;
    const st = lead > 0 ? `${esc(game.us.abbr)} lead ${game.us.runs}-${game.them.runs}` : lead === 0 ? `Tied ${game.us.runs}-${game.them.runs}` : `${esc(game.us.abbr)} trail ${game.us.runs}-${game.them.runs}`;
    const did = h.us ? `Your hitters score ${h.us} in the bottom of the ${C.ordinal(h.inning)}.` : `Your hitters go down quietly in the bottom of the ${C.ordinal(h.inning)}.`;
    flashBanner(`${did}<small>${st}. Top of the ${C.ordinal(game.innings)}: ${esc(C.currentBatter(game).name)} leads off.</small>`, h.us ? 'good' : 'neutral', 2800);
    game.logFrom = game.log.length; // "This inning" starts fresh
    renderScoreboard();
    renderPaLog();
    if (h.us && Sound.cheer) Sound.cheer(0.3 + 0.15 * Math.min(h.us, 3));
  }
  // a start: when your arm runs low the pitching coach jogs out and asks if you can still go
  let coachG = null;
  function coachVisit() {
    if (phase !== 'aim' || !game || !C.coachDue(game)) return false;
    coachG = game;
    phase = 'coach';
    const first = (game.start || game.relief).tiredAsk === 0;
    const pct = Math.round(C.energy(game) * 100);
    $('coach-head').textContent = first ? 'The pitching coach jogs out' : 'The coach is back, and he looks worried';
    $('coach-text').innerHTML = `${game.pitchCount} pitches, ${C.inningsPitched(game.line.outs)} innings, arm at ${pct}%. ` +
      (first ? '"You\'re starting to tire. Can you still go?"' : '"You\'re running on fumes. Your velocity and control will slip, and pushing a tired arm is how elbows get hurt."') +
      ` <small class="coach-sc">${esc(game.us.abbr)} ${game.us.runs}, ${esc(game.them.abbr)} ${game.them.runs} · ${C.ordinal(game.innings)} inning</small>`;
    if (use3D()) { visitNow = { at: performance.now(), kind: 'visit' }; visitUntil = performance.now() + VISIT_MS.visit; }
    setTimeout(() => { if (game === coachG && phase === 'coach') $('coach-modal').classList.add('show'); }, use3D() ? 1400 : 200);
    renderControls();
    return true;
  }
  function coachAnswer(stay) {
    if (phase !== 'coach' || game !== coachG) return;
    $('coach-modal').classList.remove('show');
    C.coachAnswer(game, stay);
    logAct(['c', stay ? 1 : 0]);
    phase = 'aim';
    if (game.over) {
      phase = 'over';
      renderAll();
      if (use3D()) { visitNow = { at: performance.now(), kind: 'pull' }; setTimeout(showEnd, VISIT_MS.pull + 300); } else setTimeout(showEnd, 600);
      return;
    }
    flashBanner(`You stay in.<small>The coach pats you on the back and heads to the dugout.</small>`, 'neutral', 1800);
    renderAll();
    const g0 = game;
    if (performance.now() < visitUntil) setTimeout(() => { if (game === g0) renderControls(); }, visitUntil - performance.now() + 30);
    setTimeout(() => { if (game === coachG && !game.over && !game.abPitches.length) lowerThird(batterLT()); }, 600);
  }
  function managerVisit() {
    if (phase !== 'aim' || !C.canVisit(game)) return false;
    if (C.pressure(game) < C.TUNING.visit.minPressure && (game.rattle || 0) < C.TUNING.visit.minRattle) return false;
    const v = C.moundVisit(game);
    if (!v) return;
    logAct(['v']);
    flashBanner(`Mound visit<small>The manager jogs out: ${esc(v.line)} Much less pressure on you for this hitter.</small>` +
      (v.tip ? `<small class="extra">His tip: ${esc(v.tip)}</small>` : ''), 'good', v.tip ? 4200 : 3000);
    if (v.tip) { game.scoutChanged = false; saveScout(); }
    if (use3D()) { visitNow = { at: performance.now(), kind: 'visit' }; visitUntil = performance.now() + VISIT_MS.visit; setTimeout(renderControls, VISIT_MS.visit + 30); }
    if (Sound.cheer) Sound.cheer(0.4);
    updateCrowd();
    renderAll();
    return true;
  }
  function doPickoff() {
    if (phase !== 'aim' || !C.canPickoff(game)) return;
    const r = C.pickoff(game);
    logAct(['p']);
    if (!r) return;
    shownBases = game.bases.map(Boolean);
    flashBanner(esc(r.text), r.out ? 'good' : 'neutral', 1800);
    Sound.thud && Sound.thud();
    renderAll();
    if (game.over) { phase = 'over'; setTimeout(showEnd, 1200); }
  }

  function selectPitch(type) {
    if (phase !== 'aim') return;
    selected = type;
    renderControls();
  }

  // the catcher's sign: is your pitch and target on his call?
  const onSign = () => !!(game && game.sign && selected === game.sign.type && aim && Math.hypot(aim.x - game.sign.x, aim.y - game.sign.y) <= C.SIGNS.radius);
  function takeSign() {
    if (phase !== 'aim' || !game || !game.sign) return;
    selected = game.sign.type;
    aim = { x: game.sign.x, y: game.sign.y };
    renderControls();
  }
  function renderSign() {
    const el = $('sign-row');
    if (!el) return;
    const sg = game && !game.over && game.sign;
    if (!sg) { el.innerHTML = ''; return; }
    const pt = C.PITCH_TYPES[sg.type];
    const on = onSign();
    el.className = 'sign-row' + (on ? ' on' : '');
    el.innerHTML = `<span class="sg-lab">Catcher calls</span><span class="sg-call"><i style="background:${pt.color}"></i>${esc(pt.name)}, ${esc(sg.where)}</span>${sg.why ? `<span class="sg-why">${esc(sg.why)}</span>` : ''}` +
      (on ? `<span class="sg-ok">On his call · +${Math.round(C.SIGNS.bonus * 100)}% accuracy</span>` : `<button class="btn small" id="btn-sign" ${phase === 'aim' ? '' : 'disabled'}>Take sign${TOUCH ? '' : ' <kbd>C</kbd>'}</button>`);
    const b = $('btn-sign');
    if (b) b.addEventListener('click', (e) => { takeSign(); e.currentTarget.blur(); });
  }

  /* ---------- banner ---------- */

  // radar gun: this pitch's speed, and how far your best of that pitch has dropped
  let radarTimer = null;
  function showRadar(pitch) {
    game.topVelo = game.topVelo || {};
    const top = Math.max(game.topVelo[pitch.type] || 0, pitch.speed);
    game.topVelo[pitch.type] = top;
    const drop = top - pitch.speed;
    const el = $('radar');
    el.innerHTML = `<b>${pitch.speed}</b><span>MPH · ${esc(pitch.short)}</span>` +
      (drop >= 2 ? `<i class="down">▼${drop} from ${top}</i>` : pitch.slide ? '<i>slide step</i>' : '');
    el.className = 'radar show' + (drop >= 2 ? ' tired' : '');
    clearTimeout(radarTimer);
    radarTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // after each at-bat: the pitches he saw, in order, from your side
  let replayTimer = null;
  function showReplay(ms) {
    if (!ms.length) return;
    const X = (x) => 50 - x * 22, Y = (y) => 54 - y * 26; // pitcher's view
    let dots = '';
    ms.forEach((m, i) => {
      const col = C.PITCH_TYPES[m.type].color;
      dots += `<g class="rp-dot" style="animation-delay:${0.25 + i * 0.35}s"><circle cx="${X(m.loc.x)}" cy="${Y(m.loc.y)}" r="6" fill="${col}" stroke="#071018" stroke-width="1"/>` +
        `<text x="${X(m.loc.x)}" y="${Y(m.loc.y) + 3}" text-anchor="middle" font-size="8" font-weight="700" fill="#071018">${i + 1}</text></g>`;
    });
    const rows = ms.map((m, i) => `<div class="rp-row" style="animation-delay:${0.25 + i * 0.35}s"><i style="background:${C.PITCH_TYPES[m.type].color}"></i>${i + 1}. ${m.speed} ${esc(m.short)} <span>${callWord(m.call)}</span></div>`).join('');
    const el = $('ab-replay');
    el.innerHTML = `<div class="rp-head">At-bat replay</div><div class="rp-body"><svg viewBox="16 14 68 80" width="96" height="113">` +
      `<rect x="28" y="28" width="44" height="52" fill="rgba(255,255,255,.06)" stroke="rgba(255,255,255,.8)" stroke-width="1.2"/>` +
      `<path d="M42.7 28V80M57.3 28V80M28 45.3H72M28 62.7H72" stroke="rgba(255,255,255,.2)" stroke-width=".6"/>${dots}</svg><div class="rp-list">${rows}</div></div>`;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    clearTimeout(replayTimer);
    replayTimer = setTimeout(() => el.classList.remove('show'), 1400 + ms.length * 350 + 1100);
  }

  let scoutTimer = null;
  function showScoutNote(lines) {
    const el = $('scout-note');
    el.innerHTML = lines.map((t) => `<div><b>Scouting:</b> ${esc(t)}</div>`).join('');
    el.classList.add('show');
    clearTimeout(scoutTimer);
    scoutTimer = setTimeout(() => el.classList.remove('show'), 3000);
  }

  function flashBanner(html, tone, ms) {
    $('lower-third').classList.remove('show'); // one graphic at a time
    const el = $('banner');
    el.className = 'banner show ' + (tone || 'neutral');
    el.innerHTML = html;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => el.classList.remove('show'), ms || 1400);
  }

  /* ---------- aiming ---------- */

  // how far off the plate a target can go, in strike-zone units
  const AIM_X = 2.4;
  const AIM_Y = 2.1;

  function markColor(call) {
    if (call === 'ball' || call === 'hbp') return '#51cf66';
    if (call === 'in_play') return '#4dabf7';
    return '#ff6b6b';
  }

  function view3d() {
    const b = displayBatter();
    let preview = null;
    if (selected && aim) {
      const pt = C.PITCH_TYPES[selected];
      const hand = game.pitcher.throws === 'R' ? 1 : -1;
      // the pitch's expected path (its own average movement, no variation) for the 3D path preview
      const sp = C.spinOf(game.pitcher, selected, C.venueBreak(game));
      preview = { type: selected, x: sp.x, y: sp.y / C.zoneH(b), speed: Math.round(game.pitcher.attributes.velocity * pt.speedPct), late: C.lateBreak(game.pitcher, selected) };
    }
    return {
      phase, aim, meterStart, flight, marks, preview,
      hit: hit3d,
      pitchColor: selected ? C.PITCH_TYPES[selected].color : '#ffffff',
      batterSide: C.batterSide(b, game.pitcher),
      batterName: b.name,
      zoneH: C.zoneH(b),
      pitcherHand: game.pitcher.throws === 'R' ? 1 : -1,
      look: game.pitcher.number != null ? Object.assign({}, game.pitcher.look || {}, { number: game.pitcher.number }) : game.pitcher.look || null,
      rosinAt,
      delivery: (flight && flight.pitch.slide) || (phase === 'meter' && slideStep) ? 'slide' : game.pitcher.delivery || 'three',
      themColor: game.them.color,
      usColor: game.us.color,
      park: game.venue ? game.venue.park : null,
      bases: shownBases,
      board: boardSnap,
      excite: performance.now() < exciteUntil ? 1 : 0,
      celeb: celebNow,
      timing: phase === 'meter' ? { d: Math.abs(meterPos(performance.now()) - 0.5), sw: sweetHalf() } : null,
      visit: visitNow,
    };
  }

  /* ---------- K-zone box: the strike zone as the TV shows it, from the pitcher's side ---------- */

  const kz = $('kzone');
  const kctx = kz.getContext('2d');
  const KZ_KY = (200 / (2 * 1.95)) * (11.4 / 8.5); // true inches: a zone unit is 8.5" across, 11.4" tall (average hitter)
  const KZ = { w: 200, h: 236, cx: 100, cy: 108, kx: 200 / (2 * 1.95), ky: KZ_KY }; // ky follows the hitter's zone height
  const kzX = (x) => KZ.cx - x * KZ.kx; // mirrored: we're looking in from centre field
  const kzY = (y) => KZ.cy - y * KZ.ky;
  function kzToZone(clientX, clientY) {
    const r = kz.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * KZ.w;
    const py = ((clientY - r.top) / r.height) * KZ.h;
    return { x: (KZ.cx - px) / KZ.kx, y: (KZ.cy - py) / KZ.ky };
  }

  function drawKZone(now) {
    const g = kctx;
    KZ.ky = KZ_KY * C.zoneH(displayBatter());
    g.clearRect(0, 0, KZ.w, KZ.h);
    g.fillStyle = 'rgba(6,10,20,.72)';
    g.beginPath(); g.roundRect(0, 0, KZ.w, KZ.h, 14); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 2; g.stroke();
    // batter on his side of the plate
    const b = displayBatter();
    const side = C.batterSide(b, game.pitcher);
    const bx = kzX(side === 'R' ? -1.68 : 1.68);
    g.fillStyle = 'rgba(180,186,196,.22)';
    g.beginPath(); g.roundRect(bx - 11, 34, 22, 150, 11); g.fill();
    g.beginPath(); g.arc(bx, 26, 11, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.55)'; g.font = 'bold 11px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText(side + 'HB', bx, 206);
    // zone and grid
    const x0 = kzX(1), x1 = kzX(-1), y0 = kzY(1), y1 = kzY(-1);
    g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(x0, y0, x1 - x0, y1 - y0);
    // known hot and cold zones (not mid-flight, so the ball's result isn't spoiled)
    if (b.traits && phase !== 'flight') {
      const rep = C.scoutReport(b, game.scout);
      rep.zones.forEach((v, i) => {
        if (v == null || v === 0) return;
        const cx0 = kzX(-1 + (i % 3) * (2 / 3)), cx1 = kzX(-1 + ((i % 3) + 1) * (2 / 3));
        const cy0 = kzY(1 - Math.floor(i / 3) * (2 / 3)), cy1 = kzY(1 - (Math.floor(i / 3) + 1) * (2 / 3));
        g.fillStyle = v > 0 ? 'rgba(255,90,90,.42)' : 'rgba(80,150,255,.42)';
        g.fillRect(Math.min(cx0, cx1), Math.min(cy0, cy1), Math.abs(cx1 - cx0), Math.abs(cy1 - cy0));
      });
    }
    g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 1;
    for (let i = 1; i < 3; i++) {
      const gx = x0 + ((x1 - x0) * i) / 3, gy = y0 + ((y1 - y0) * i) / 3;
      g.beginPath(); g.moveTo(gx, y0); g.lineTo(gx, y1); g.moveTo(x0, gy); g.lineTo(x1, gy); g.stroke();
    }
    g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 2; g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    // plate
    g.fillStyle = 'rgba(255,255,255,.7)';
    g.beginPath(); g.moveTo(x0, 212); g.lineTo(x1, 212); g.lineTo(x1, 218); g.lineTo(KZ.cx, 224); g.lineTo(x0, 218); g.closePath(); g.fill();
    // the catcher's target
    if (game.sign && !game.over && (phase === 'aim' || phase === 'meter')) {
      const sx = kzX(game.sign.x), sy = kzY(game.sign.y);
      const on = onSign();
      g.save();
      g.strokeStyle = on ? '#51cf66' : '#ffd43b'; g.lineWidth = 2; g.setLineDash(on ? [] : [3, 3]);
      g.beginPath(); g.arc(sx, sy, KZ.kx * C.SIGNS.radius, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);
      g.fillStyle = on ? '#51cf66' : '#ffd43b'; g.font = 'bold 10px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('C', sx, sy + 0.5);
      g.restore();
    }
    // earlier pitches this at-bat
    marks.forEach((m, i) => {
      const last = i === marks.length - 1;
      g.globalAlpha = last ? 1 : 0.7;
      g.fillStyle = markColor(m.call);
      g.beginPath(); g.arc(kzX(m.loc.x), kzY(m.loc.y), last ? 9 : 7.5, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#071018'; g.font = `bold ${last ? 11 : 10}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(i + 1), kzX(m.loc.x), kzY(m.loc.y) + 0.5);
      g.textBaseline = 'alphabetic';
    });
    g.globalAlpha = 1;
    // target with the break preview
    if (aim && (phase === 'aim' || phase === 'meter')) {
      const col = selected ? C.PITCH_TYPES[selected].color : '#fff';
      const ax = kzX(aim.x), ay = kzY(aim.y);
      const pulse = 1;
      g.strokeStyle = col; g.lineWidth = 2.5;
      g.beginPath(); g.arc(ax, ay, 10 * pulse, 0, Math.PI * 2); g.stroke();

      g.beginPath(); g.moveTo(ax - 15, ay); g.lineTo(ax - 6, ay); g.moveTo(ax + 6, ay); g.lineTo(ax + 15, ay);
      g.moveTo(ax, ay - 15); g.lineTo(ax, ay - 6); g.moveTo(ax, ay + 6); g.lineTo(ax, ay + 15); g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,.45)'; g.font = '10px system-ui, sans-serif'; g.textAlign = 'left';
    g.fillText(phase === 'aim' ? (TOUCH ? 'TAP / DRAG TO AIM' : 'CLICK / DRAG TO AIM') : 'PITCHER VIEW', 10, 230);
  }

  // the release meter, on your target: a ring that closes in and lights green in the window
  function drawTimingRing(g, x, y, now, r0, span) {
    const d = Math.abs(meterPos(now) - 0.5); // 0 = dead centre of the green
    const sw = sweetHalf();
    const inWin = d <= sw;
    const rWin = r0 + sw * 2 * span; // the window's edge
    const r = r0 + d * 2 * span;
    g.save();
    g.lineWidth = 2;
    g.strokeStyle = 'rgba(81,207,102,.55)'; g.setLineDash([3, 3]);
    g.beginPath(); g.arc(x, y, rWin, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
    g.lineWidth = inWin ? 4 : 2.5;
    g.strokeStyle = inWin ? '#51cf66' : d < sw * 2.2 ? '#ffd43b' : '#ff6b6b';
    if (inWin) { g.shadowColor = '#51cf66'; g.shadowBlur = 10; }
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    if (inWin) { g.fillStyle = 'rgba(81,207,102,.22)'; g.fill(); }
    g.restore();
  }

  function draw(now) {
    if (!game) return;
    if (replay) {
      const rn = replay.t0 + (now - replay.t0) / replay.slow;
      if (rn > replay.end || !use3D()) { replay = null; wrapEl.classList.remove('replaying'); }
      else {
        const v = Object.assign(view3d(), { phase: 'replay', flight: replay.flight, marks: [], hit: null, aim: null, preview: null, rosinAt: 0, excite: 0,
          batterSide: C.batterSide(replay.batter, game.pitcher), batterName: replay.batter.name, replayCam: true });
        C.Field3D.render(rn, v);
        return;
      }
    }
    if (use3D()) {
      // the camera cuts to the mound for a celebration or a visit: hide the pitching graphics
      const cut = !!(visitNow && now >= visitNow.at && now < visitNow.at + VISIT_MS[visitNow.kind]);
      const cel = !!(celebNow && now >= celebNow.at - 150 && now < celebNow.at + celebNow.dur);
      if (cel !== wrapEl.classList.contains('celebrating')) wrapEl.classList.toggle('celebrating', cel);
      if (cut !== wrapEl.classList.contains('cutaway')) wrapEl.classList.toggle('cutaway', !!cut);
      C.Field3D.render(now, view3d());
      drawKZone(now);
    }
  }

  // keep drawing the hitter who just batted until the result banner clears
  let batterHold = null;
  function displayBatter() {
    return batterHold || C.currentBatter(game);
  }

  /* ---------- meter ---------- */

  const METER_SWEEP_MS = 720;

  function sweetHalf() {
    const control = game ? game.pitcher.attributes.control : 50;
    const fat = game ? C.fatigue(game) : 0;
    return (0.035 + control * 0.0007) * (1 - fat * 0.35);
  }

  let meterSpeed = 1;
  function meterPos(now) {
    const cyc = (((now - meterStart) * meterSpeed) / METER_SWEEP_MS) % 2;
    return cyc < 1 ? cyc : 2 - cyc;
  }

  function meterQuality(pos) {
    const d = Math.abs(pos - 0.5);
    const s = sweetHalf();
    if (d <= s) return 0.92 + 0.08 * (1 - d / s);
    return 0.9 * clamp(1 - (d - s) / (0.5 - s), 0, 1);
  }

  // starting your delivery clears what's left on screen from the last pitch
  function clearOverlays() {
    ['radar', 'ab-replay', 'scout-note', 'lower-third', 'banner'].forEach((id) => { const el = $(id); if (el) el.classList.remove('show'); });
  }
  function startMeter() {
    if (phase !== 'aim' || !selected || !aim) return;
    if (performance.now() < visitUntil) return; // wait for the manager to get off the mound
    clearOverlays();
    phase = 'meter';
    meterStart = performance.now();
    meterSpeed = C.pressureEffect(game).meterSpeed;
    renderControls();
  }

  function releaseMeter() {
    if (phase !== 'meter') return;
    const now = performance.now();
    const pos = meterPos(now);
    const q = meterQuality(pos);
    $('meter-marker').style.left = pos * 100 + '%';
    throwIt(q);
  }

  /* ---------- throwing ---------- */

  function throwIt(meter) {
    batterHold = C.currentBatter(game);
    const risp = !!(game.bases[1] || game.bases[2]);
    const press = C.pressure(game);
    const input = { type: selected, aimX: aim.x, aimY: aim.y, meter, slide: slideStep };
    const pitch = C.throwPitch(game, input);
    logAct(['t', input]);
    pitch.press = press;
    if (!game.bases.some(Boolean)) slideStep = false;
    pitch.meter = meter;
    phase = 'flight';
    flight = {
      pitch,
      start: performance.now() + (use3D() ? (C.Field3D.deliveryTime ? C.Field3D.deliveryTime(slideStep ? 'slide' : game.pitcher.delivery || 'three') : C.Field3D.deliveryMs) : 0), // 3D: the windup plays before release
      dur: 430 * (95 / pitch.speed) * C.TUNING.animScale,
    };
    pitch.flightDur = flight.dur;
    pitch.risp = risp;
    pitch.batterRef = batterHold;
    renderControls();
  }

  function onPitchArrived(pitch) {
    marks.push(pitch);
    if (pitch.outcome && pitch.call === 'in_play') pitch.bb = pitch.outcome.bb || null;
    // in 3D a ball in play is acted out first; the call comes when the play is decided
    const playOut = use3D() && pitch.call === 'in_play' && !!pitch.outcome;
    const basesBefore = shownBases.slice();
    if (pitch.call === 'foul' || pitch.call === 'in_play') {
      hit3d = { pitch, before: basesBefore, after: game.bases.map(Boolean), runs: pitch.outcome ? pitch.outcome.runs : 0 };
      // how it sounds off the bat: barrels ring, jams and tips thock
      const Q = { homer: 1.2, triple: 1.05, double: 1.05, lineout: 0.95, single: 0.9, flyout: 0.85, groundout: 0.6, popout: 0.5 };
      Sound.crack(pitch.call === 'foul' ? 0.35 + Math.random() * 0.3 : (Q[pitch.outcome && pitch.outcome.kind] || 0.8));
    } else if (pitch.call === 'hbp') Sound.thud();
    else {
      if (pitch.call === 'swinging_strike') Sound.whiff();
      Sound.pop(pitch.speed);
      // the umpire rings up a called strike; strike three gets the full punch-out
      if (pitch.call === 'called_strike' && Sound.ump) setTimeout(() => Sound.ump(pitch.outcome && pitch.outcome.kind === 'strikeout_looking' ? 'k' : 'strike'), 220);
    }
    phase = 'result';
    renderControls();
    let called = false;
    const callIt = () => {
      if (called) return;
      called = true;
      C.onPlayResult = null;
      announce(pitch, playOut);
    };
    if (playOut) {
      wrapEl.classList.add('live-play');
      C.onPlayResult = callIt;
      setTimeout(callIt, 9500); // in case the 3D view stops mid-play
    } else callIt();
  }

  function announce(pitch, playOut) {
    shownBases = game.bases.map(Boolean);
    shownFocus = game.focus;
    if (pitch.outcome) {
      const k = pitch.outcome.kind;
      if (pitch.outcome.runs > 0) Sound.groan();
      else if (k === 'strikeout' || k === 'strikeout_looking') Sound.cheer(game.outs >= 3 ? 1.4 : 0.8);
      if (pitch.outcome.runs === 0 && /out/.test(k)) exciteUntil = performance.now() + (game.outs >= 3 ? 3500 : 1500);
      else if (/out/.test(k)) Sound.cheer(game.outs >= 3 ? 1.4 : 0.5);
      // a crowd that doesn't like you lets you hear it
      const fans = inCareer && career ? C.Career.rep(career).fans : 50;
      if (fans < 36 && ['single', 'double', 'triple', 'homer', 'walk', 'hbp'].includes(k)) Sound.boo();
    } else if (game.strikes === 2 && C.pressure(game) >= 0.5) Sound.clap(4); // two strikes, everybody up
    updateCrowd();
    const phoneNote = window.innerWidth <= 640;
    if (pitch.reveals && pitch.reveals.length && !phoneNote) showScoutNote(pitch.reveals.map((r) => r.text));
    if (game.scoutChanged) { game.scoutChanged = false; saveScout(); }
    const meterWord = pitch.meter >= 0.92 ? 'Perfect release' : pitch.meter >= 0.6 ? 'Good release' : 'Missed the release';
    let tone = 'neutral';
    let html = esc(pitch.text) + `<small>${meterWord}</small>`;
    if (pitch.call === 'called_strike' || pitch.call === 'swinging_strike') tone = 'good';
    if (pitch.outcome) {
      const o = pitch.outcome;
      const goodKinds = ['strikeout', 'strikeout_looking', 'groundout', 'flyout', 'lineout', 'popout'];
      tone = o.runs > 0 ? 'bad' : goodKinds.includes(o.kind) ? 'good' : 'bad';
      html = esc(o.text) + `<small>${esc(pitch.text)} · ${meterWord}</small>`;
    }
    const extras = [];
    if (pitch.framed) extras.push('Framed! Your catcher stole a strike.');
    if (pitch.seq && pitch.seq.length && pitch.call !== 'in_play') extras.push(pitch.seq.join(' · '));
    if (pitch.hint) extras.push(pitch.hint);
    if (pitch.steal) { extras.push(pitch.steal.text); if (!pitch.steal.safe) tone = 'good'; }
    if (phoneNote && pitch.reveals && pitch.reveals.length) extras.push('Scouting: ' + pitch.reveals.map((r) => r.text).join(' · '));
    if (extras.length) html += `<small class="extra">${esc(extras.join(' · '))}</small>`;
    showRadar(pitch);
    const abMarks = pitch.paEnded ? marks.slice() : null;
    const longPause = use3D() && pitch.call === 'in_play' && !playOut;
    flashBanner(html, tone, pitch.paEnded ? (longPause ? 3000 : 2300) : (extras.length ? 1900 : 1300));
    // update panels now, except clear the at-bat marks after the pause
    renderScoreboard();
    renderSituation();
    renderPitcherCard();
    renderPaLog();
    renderPitchLog();
    renderControls();

    // strikeouts: your celebration first, then the big ones get a slow-motion replay
    let replayMs = 0;
    const isK = pitch.paEnded && pitch.outcome && /^strikeout/.test(pitch.outcome.kind);
    const celebMs = isK ? startCelebration(pitch) : 0;
    if (use3D() && isK && pitch.batterRef) {
      const f = inCareer && career && career.foes ? career.foes[pitch.batterRef.id] : null;
      const rival = f && C.Career.isRival(f);
      if (game.over || pitch.risp || rival) {
        const wait = Math.max(1300, celebMs + 150);
        replayMs = wait + 200;
        setTimeout(() => { replayMs = startReplay(pitch, pitch.batterRef); }, wait);
        replayMs += ((C.Field3D.deliveryTime ? C.Field3D.deliveryTime(game.pitcher.delivery || 'three') : 900) + 250 + (pitch.flightDur || 450) + 900) * C.BROADCAST.replaySlow;
      }
    }
    // the at-bat recap waits until the celebration (and any slow-motion replay) is over
    if (abMarks) {
      const abWait = replayMs ? replayMs - 200 : celebMs ? celebMs + 100 : 0;
      if (abWait) { const g0 = game; setTimeout(() => { if (game === g0) showReplay(abMarks); }, abWait); } else showReplay(abMarks);
    }
    if (!replayMs && celebMs) replayMs = Math.max(pitch.paEnded ? 1900 : 750, celebMs + 200);
    // the hook: the manager walks out and takes the ball before the final screen
    if (game.over && game.pulled && use3D()) {
      setTimeout(() => { visitNow = { at: performance.now(), kind: 'pull' }; }, 1500);
      replayMs = Math.max(replayMs, 1500 + VISIT_MS.pull + 300);
    }
    setTimeout(() => {
      hit3d = null;
      wrapEl.classList.remove('live-play');
      if (pitch.paEnded) {
        marks = [];
        batterHold = null;
      }
      if (game.over) {
        phase = 'over';
        renderAll();
        showEnd();
        return;
      }
      phase = 'aim';
      renderAll();
      if (pitch.paEnded) {
        const g0 = game;
        const half = game.halfNews;
        game.halfNews = null;
        const next = () => {
          if (game !== g0 || game.over || phase === 'flight') return;
          if (coachVisit()) return;
          if (managerVisit()) setTimeout(() => { if (game === g0 && phase !== 'flight' && !game.abPitches.length) lowerThird(batterLT()); }, use3D() ? VISIT_MS.visit + 200 : 3100);
          else lowerThird(batterLT());
        };
        if (half) { halfBanner(half); setTimeout(next, 2900); } else setTimeout(next, 450);
      }
    }, replayMs || (pitch.paEnded ? (longPause ? 3200 : playOut ? 2300 : 1900) : use3D() && pitch.call === 'foul' ? 1300 : 750));
  }

  function showEnd() {
    if (inCareer && game.sim && game.result && game.result.pending) { C.Career.resolveGame(career, game); renderScoreboard(); } // the sim plays out the rest of the game
    const r = game.result;
    if (r.decision === 'SV' || r.kind === 'HLD') Sound.roar();
    Sound.crowd(0);
    const d = $('end-decision');
    d.textContent = r.decision;
    const k = r.kind != null ? r.kind : r.decision === 'SV' ? 'SV' : 'BS';
    const good = k === 'SV' || k === 'HLD' || k === 'W' || (!k && game.line.r === 0);
    d.className = 'end-decision ' + (good ? 'sv' : k === 'BS' || k === 'L' ? 'bs' : 'nd');
    $('end-headline').textContent = r.headline;
    $('end-detail').textContent = r.detail;
    $('end-line').innerHTML = statTable(game.line);
    $('end-career').innerHTML = '';
    if (inCareer) {
      const lvBefore = C.Career.level(career);
      careerOut = C.Career.record(career, game);
      saveCareer();
      clearResume();
      const o = careerOut;
      let html = o.wbc ? `<div class="ec-xp"><span>National-team game: no paycheck, all pride.</span></div>` : o.parts.length
        ? `<div class="ec-xp">${o.parts.map(([k, v]) => `<span>${esc(k)} ${v < 0 ? '-' : '+'}${C.Career.money(Math.abs(v))}</span>`).join('')}<span><b>${C.Career.money(o.money)}</b></span></div>`
        : `<div class="ec-xp"><span>No paycheck in high school.</span></div>`;
      if (o.season) html += `<div class="ec-news">Season ${o.season.season} is over: ${o.season.sv} saves, ${o.season.era} ERA. New contract (${esc(o.season.kind)}): ${C.Career.money(o.season.salary)} a year (${C.Career.money(Math.round(o.season.salary / C.MONEY.seasonGames))} a day).</div>`;
      if (game.line.ir) html += `<div class="ec-prog">${game.line.ir} inherited runner${game.line.ir > 1 ? 's' : ''} scored (charged to the pitcher before you).</div>`;
      if (o.caught) {
        html += `<div class="ec-news bad">Drug test: positive. ` + (o.caught.banned
          ? 'Third strike. You are banned from baseball for life.'
          : `Suspended ${o.caught.games} games (${esc(o.caught.label)}). Fined ${C.Career.money(o.caught.cashLost)}` + (o.caught.ratingLoss ? `, ${o.caught.ratingLoss} off your ratings` : '') + (o.caught.demotedTo ? `, sent down to ${esc(o.caught.demotedTo.name)}` : '') + '.') + `</div>`;
        const cg = o.caught, bits = [];
        if (cg.rep && C.Career.fxText(cg.rep)) bits.push(C.Career.fxText(cg.rep));
        if (bits.length) html += `<div class="ec-news bad">The fallout: ${esc(bits.join(', '))}.</div>`;
      }
      if (o.startEnergy != null && !lvBefore.rounds) html += `<div class="ec-prog">Arm energy: ${o.startEnergy}% → ${o.energy}%. It comes back a little each day off, or all the way with an ice bath.</div>`;
      if (o.arm) html += `<div class="ec-news bad">Injury: ${esc(o.arm.label)}. ${o.arm.games} games on the injured list${o.arm.tj ? ". It's a long rehab, but you'll pitch again, about " + o.arm.velo + ' mph slower' : ''}.</div>`;
      if (o.injury) html += o.injury.hs ? `<div class="ec-news bad">Your elbow barked after all those tired pitches. A winter of rehab costs you ${o.injury.veloLoss} mph and some stamina.</div>` : `<div class="ec-news bad">You felt something pop in your elbow. Surgery costs you ${o.injury.veloLoss} mph for good.</div>`;
      (o.records || []).forEach((t) => { html += `<div class="ec-news">${esc(t)}</div>`; });
      if (o.wbc) {
        const w = o.wbc;
        html += `<div class="ec-news${w.over && !w.champion ? ' bad' : ''}">` + (w.champion ? `${esc(w.country)} win the ${esc(w.name)}! You're a world champion.`
          : w.over ? `${esc(w.country)} are out (${w.out === 'pool' ? 'pool play' : esc(w.out.toLowerCase())}).`
          : w.advanced ? `${esc(w.country)} are through to the knockouts! Next: ${esc(w.next.toLowerCase())}.`
          : `${esc(w.country)} ${w.won ? 'win' : 'lose'}. Next: ${esc(w.next.toLowerCase())}.`) + `</div>`;
      }
      if (o.staff) html += `<div class="ec-news plain">${esc(o.staff)}</div>`;
      if (o.rep && C.Career.fxText(o.rep)) html += `<div class="ec-news plain rep-news">${o.talked === 'burned' ? 'You talked big and then blew it. ' : o.talked === 'backed' ? 'You backed up the talk. ' : ''}${esc(C.Career.fxText(o.rep))}</div>`;
      (o.rivals || []).filter((f) => f.fresh).forEach((f) => {
        const t = f.mood === 'owns' ? `${f.name} has your number.` : f.mood === 'owned' ? `You own ${f.name}.` : `You hit ${f.name}, and he won't forget it.`;
        html += `<div class="ec-news plain">Rivalry: ${esc(t)}</div>`;
      });
      if (o.media) html += `<div id="end-media">${mediaHtml(career)}</div>`;
      (o.perks || []).forEach((n) => { html += `<div ${perkTip(n.id, /bad|trendBad/.test(n.kind) ? 'bad' : 'good')} class="ec-news perk-news ${/bad|lost|slipping/.test(n.kind) ? 'bad' : ''}${/trend|slipping/.test(n.kind) ? ' plain' : ''}">${esc(n.text)}</div>`; });
      if (o.series) html += `<div class="ec-news${o.series.over && !o.series.won ? ' bad' : ''}">${esc(o.series.name)}: ` +
        (o.series.over ? (o.series.won ? `you win the series ${o.series.my}-${o.series.their}!` : `you lose the series ${o.series.their}-${o.series.my}.`) : o.series.my === o.series.their ? `tied ${o.series.my}-${o.series.their}.` : o.series.my > o.series.their ? `you lead ${o.series.my}-${o.series.their}.` : `you trail ${o.series.their}-${o.series.my}.`) + `</div>`;
      if (o.hs) {
        const gs = game.result.start || {};
        html += `<div class="ec-news${o.hs.delta < 0 ? ' bad' : ''}">${esc(o.hs.yrName)} year: game score ${o.hs.gscore}. Draft stock ${o.hs.delta >= 0 ? '+' : ''}${o.hs.delta} (now ${o.hs.total >= 0 ? '+' : ''}${o.hs.total}).</div>`;
        html += `<div class="ec-news${o.hs.won ? '' : ' bad'}">${o.hs.won ? `State champions! ${esc(game.us.name)} win the title.` : `${esc(game.us.name)} lose the state final.`}</div>`;
        if (gs.cg) html += `<div class="ec-prog">${gs.sho ? 'A complete-game shutout.' : 'A complete game.'}</div>`;
        else if (gs.why) html += `<div class="ec-prog">${gs.why === 'tired' ? 'You asked out' : gs.why === 'gassed' ? 'The coach took the ball: you were out of gas' : 'The manager pulled you'} after ${C.inningsPitched(game.line.outs)} innings and ${game.line.pitches} pitches.${gs.stayed ? ` You talked your way into staying ${gs.stayed === 1 ? 'once' : 'twice'}.` : ''}</div>`;
      }
      if (o.stock) html += `<div class="ec-news${o.stock.delta < 0 ? ' bad' : ''}">${o.stock.wins} tournament win${o.stock.wins === 1 ? '' : 's'}, expected ${o.stock.expect}. Draft stock ${o.stock.delta >= 0 ? '+' : ''}${o.stock.delta} (now ${o.stock.total >= 0 ? '+' : ''}${o.stock.total}).</div>`;
      if (o.tournament && !o.caught) {
        const t = o.tournament;
        if (t.champion) html += `<div class="ec-news">Champions! ${esc(career.titles.length && C.CAREER_LEVELS.find((l) => l.id === career.titles[career.titles.length - 1]).id === 'HS' ? 'State' : 'National')} title won.</div>`;
        else if (!t.won) html += `<div class="ec-news bad">${esc(game.us.name)} are knocked out in the ${esc(t.round.toLowerCase())}.</div>`;
        else html += `<div class="ec-news">${esc(game.us.name)} advance to the ${esc(t.next.toLowerCase())}.</div>`;
      }
      if (o.caught) { /* nothing else matters today */ }
      else if (o.decision === 'hs') html += `<div class="ec-news">High school is over. Decide on the career screen: enter the draft at 18 or pick a college.</div>`;
      else if (o.decision === 'col') html += `<div class="ec-news">Year done. Decide on the career screen: declare for the draft or go back to school.</div>`;
      else if (o.draft) html += `<div class="ec-news">That was year ${C.COLLEGE_MAX_YEARS}. Draft day is next.</div>`;
      else if (o.promoted) html += `<div class="ec-news">Moving up: ${esc(o.promoted.level.name)}, ${esc(o.promoted.team.name)}.</div>`;
      else if (o.notReady) html += `<div class="ec-news bad">You've earned the saves, but the front office won't move you up to ${esc(o.notReady.level)} until your stuff is ${o.notReady.need} (now ${o.notReady.have}). Keep training.</div>`;
      else if (o.demoted) html += `<div class="ec-news bad">${o.demoted.option ? 'Optioned' : 'Sent down'} to ${esc(o.demoted.level.name)}, ${esc(o.demoted.team.name)}.</div>`;
      else if (o.waiting) html += `<div class="ec-news">The front office says you're ready. Now you need a spot in the big-league pen.</div>`;
      const roleUp = o.role && ['LR', 'MID', 'SET', 'CL'].indexOf(o.role.to) > ['LR', 'MID', 'SET', 'CL'].indexOf(o.role.from);
      if (o.role) html += `<div class="ec-news${roleUp ? '' : ' bad'}">${roleUp ? 'Moving up' : 'Moving down'} the bullpen: you're the ${esc(C.Bullpen.roleName(o.role.to).toLowerCase())} now.</div>`;
      if (o.trust && !lvBefore.rounds && !o.wbc) {
        const me = C.Bullpen.me(career);
        html += `<div class="ec-prog">Manager's trust ${o.trust.tt >= 0 ? '+' : ''}${o.trust.tt}${me ? ` (now ${Math.round(me.tt)})` : ''} · Org trust ${Math.round(C.Bullpen.ot(career))}${o.review ? ' · front office review done' : ''}.</div>`;
      }
      $('end-career').innerHTML = html;
      bindMedia($('end-career'), () => { const m = $('end-media'); if (m) { m.innerHTML = mediaHtml(career); bindMedia(m); } });
    }
    $('end-modal').classList.add('show');
  }

  /* ---------- career screens ---------- */

  // the reporter's question, or what you said
  function mediaHtml(c) {
    const q = c.mediaQ;
    if (!q) {
      const l = c.mediaLast;
      return l ? `<div class="media-card done"><div class="mc-said">"${esc(l.said)}"</div><div class="mc-fx">${esc(l.text)}</div></div>` : '';
    }
    return `<div class="media-card"><div class="mc-who">🎤 ${esc(q.outlet.charAt(0).toUpperCase() + q.outlet.slice(1))}</div><div class="mc-q">${esc(q.q)}</div>` +
      q.a.map((a, i) => `<button class="btn mc-a" data-media="${i}">"${esc(a.text)}"</button>`).join('') +
      `<div class="mc-skip">Skip it and the press notices (Media -2).</div></div>`;
  }
  function bindMedia(box, after) {
    box.querySelectorAll('[data-media]').forEach((b) => b.addEventListener('click', () => {
      if (C.Career.answerMedia(career, +b.dataset.media)) { saveCareer(); (after || renderHub)(); }
    }));
  }
  function repBars(c) {
    const r = C.Career.rep(c), L = C.MEDIA.label;
    return ['fans', 'media', 'chem'].map((k) => {
      const v = r[k];
      const col = v >= 65 ? 'var(--good)' : v >= 36 ? 'var(--warn)' : 'var(--bad)';
      return `<div class="rep-row"><div class="rep-top"><b>${L[k]}</b><span>${esc(C.Career.repWord(k, v))}</span><span class="num">${v}</span></div>` +
        `<div class="bar"><div class="bar-fill" style="width:${Math.max(3, v)}%;background:${col}"></div></div></div>`;
    }).join('');
  }
  function renderRep() {
    const c = career, M = C.MEDIA;
    const rc = C.Career.repComposure(c);
    const endo = C.Career.endorsement(c);
    const sign = (n) => (n > 0 ? '+' : '') + n;
    let html = `<div class="card-label">Reputation</div>` + repBars(c) +
      `<div class="muted rep-fx">` +
      `<div><b>Fans</b> are the home crowd: love you and they lift you (composure ${sign(rc.fans)} right now), turn on you and they boo. They also vote for the All-Star team.</div>` +
      `<div><b>Media</b> is how the press writes you up. Good press means bigger contract offers and Hall of Fame votes.</div>` +
      `<div><b>Teammates</b> is clubhouse chemistry: composure ${sign(rc.chem)} right now. A bad clubhouse gets you traded.</div>` +
      `<div>${C.Career.isPro(c) ? (endo ? `Endorsements pay ${fmt(endo)} a game while Fans and Media average over ${M.endorseFloor}.` : `Endorsements start once Fans and Media average over ${M.endorseFloor}.`) : 'Endorsement deals start in pro ball.'}</div>` +
      `<div>Saves win people over, blown saves cost you, and what you say to reporters after games matters. Off days: sign autographs (Fans) or buy the team dinner (Teammates).</div></div>`;
    if (c.mediaQ) html += `<div style="margin-top:10px">${mediaHtml(c)}</div>`;
    $('hub-rep').innerHTML = html;
    bindMedia($('hub-rep'));
    // rivals at this level first
    const rv = C.Career.rivals(c);
    const here = rv.filter((f) => f.lv === c.level);
    const list = (here.length ? here : rv).slice(0, 10);
    let r2 = `<div class="card-label">Rivals</div>`;
    if (!list.length) r2 += `<div class="muted" style="font-size:13px">No rivals yet. Hitters remember you: one who hits you hard gets confident, one you keep striking out starts pressing, and a hitter you plunk (or talk trash about) comes up fired up. Throw a hitter the same pitch too often and he starts sitting on it.</div>`;
    else r2 += `<div class="muted" style="font-size:12px;margin-bottom:6px">${here.length ? 'At this level' : 'From earlier levels'}. Hitters who own you hit you harder, ones you own chase more, and fired-up hitters swing at everything.</div>` +
      list.map((f) => {
        const m = C.Career.foeMood(f);
        const tag = m.mood === 'owns' ? '<span class="tag rv-bad">Owns you</span>' : m.mood === 'owned' ? '<span class="tag rv-good">You own him</span>' : '';
        return `<div class="rv-row"><div><b>${plName(f.name, f.id)}</b> <small class="muted">${f.ret ? 'retired' : esc(f.team)}</small></div><div class="rv-line">${foeLine(f)} ${tag}${m.fired ? '<span class="tag rv-bad">Fired up</span>' : ''}${m.sits ? `<span class="tag rv-warn">Sits on ${esc(C.PITCH_TYPES[m.sits].short || m.sits)}</span>` : ''}</div></div>`;
      }).join('');
    $('hub-rivals').innerHTML = r2;
  }

  function situationText(bases, outs) {
    const on = [];
    if (bases[0]) on.push('first');
    if (bases[1]) on.push('second');
    if (bases[2]) on.push('third');
    const runners = !on.length ? 'Bases empty' : on.length === 3 ? 'Bases loaded' : 'Runner' + (on.length > 1 ? 's' : '') + ' on ' + on.join(' and ');
    return `${runners}, ${['nobody', 'one', 'two'][outs]} out`;
  }

  let newArch = 'power';
  let newLook = null;
  const starsTxt = (n) => '★'.repeat(Math.floor(n)) + (n % 1 ? '½' : '');
  function countryNote() {
    const ct = C.country($('cn-country').value), need = C.WBC.need(ct.stars);
    $('cn-country-note').textContent = `${ct.name} (${starsTxt(ct.stars)}): every four years you can be picked for the ${C.WBC.name}. ` +
      (ct.stars <= 0.5 ? 'Half-star country: if you get drafted, you make the team.' : `To make the team you need stuff of about ${need}` + (ct.stars >= C.WBC.proOnly ? ' and a Pro League job.' : ' once you are drafted.') + ' More stars means a stronger team that is harder to make.');
  }
  $('cn-country').innerHTML = C.COUNTRIES.slice().sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<option value="${x.id}">${esc(x.name)} ${starsTxt(x.stars)}</option>`).join('');
  $('cn-country').value = 'USA';
  $('cn-country').addEventListener('change', countryNote);
  function routeNote() {
    $('cn-route-note').textContent = $('cn-route').value === 'intl'
      ? `International: no high school or college. At ${C.START_AGE}, ${C.INTL.offers} clubs offer you a minor league contract with no signing bonus. Pick one and start in Rookie ball.`
      : 'High school: a senior-year tournament, then pick a college or enter the draft.';
  }
  $('cn-route').addEventListener('change', routeNote);

  let legacyPick = null; // starting your retired player's kid
  function openNewCareer(leg) {
    legacyPick = leg && leg.name ? leg : null;
    // a legacy kid takes over the parent's slot; a fresh career goes to an empty slot if there is one
    newSlot = !career || legacyPick ? activeSlot : (firstEmptySlot() || activeSlot);
    $('cn-name').value = legacyPick ? C.Career.legacyName(legacyPick) : career ? '' : (pitcher.name !== C.DEFAULT_PITCHER.name ? pitcher.name : '');
    $('cn-country').disabled = !!legacyPick;
    if (legacyPick) $('cn-country').value = legacyPick.country;
    countryNote();
    $('cn-route').value = 'hs';
    routeNote();
    $('cn-throws').value = pitcher.throws;
    const target = newSlot === activeSlot ? career : readSlot(newSlot);
    $('cn-warn').textContent = target ? `Slot ${newSlot} is full. This replaces ${target.pitcher.name} (${C.Career.level(target).name}). Delete a career on the title screen to free a slot.` : (career ? `Goes in save slot ${newSlot}. Your other careers stay saved.` : '');
    if (legacyPick) {
      const P = C.Career.legacyPerks(legacyPick);
      $('cn-warn').innerHTML = `<b>Legacy career:</b> the kid of ${esc(legacyPick.name)}${legacyPick.hof ? ', Hall of Famer' : ''}${legacyPick.sv ? ` (${legacyPick.sv} Pro League saves)` : ''}. ` +
        `Head start: +${P.attr} control, movement and composure${P.velo ? ', +1 mph' : ''}, ${fmt(P.cash)} from the family, a little draft buzz, and ${legacyPick.banned ? 'a name the press hasn\'t forgotten (Media ' + P.fame.media + ')' : `a famous name (Fans +${P.fame.fans}, Media +${P.fame.media})`}. Same country as your parent.`;
    }
    renderLeagueOpts(legacyPick && career ? career.settings : null);
    renderArchetypes();
    newLook = { look: Object.assign({}, C.DEFAULT_LOOK), delivery: 'three', archetype: newArch };
    lookEditor($('cn-look'), newLook, '#3bc9db');
    show('screen-career-new');
  }

  // season length, league size and bullpen size; the recommended staff follows the season length
  function renderLeagueOpts(prev) {
    const O = C.LEAGUE_OPTS, d = Object.assign({}, O.defaults, prev || {});
    $('cn-games').innerHTML = O.games.map((g) => `<option value="${g.v}"${g.v === d.games ? ' selected' : ''}>${esc(g.label)}</option>`).join('');
    $('cn-teams').innerHTML = O.teams.map((t) => `<option value="${t.v}"${t.v === d.teams ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
    staffPicked = prev ? d.staff : null;
    renderStaffOpts();
  }
  let staffPicked = null;
  function renderStaffOpts() {
    const games = Number($('cn-games').value), rec = C.Bullpen.recommendedStaff(games);
    const pick = staffPicked || rec;
    $('cn-staff').innerHTML = Object.keys(C.BULLPEN.staffs).map((k) => {
      const S = C.BULLPEN.staffs[k];
      return `<option value="${k}"${k === pick ? ' selected' : ''}>${esc(S.label)}${k === rec ? ' (recommended)' : ''}</option>`;
    }).join('');
    const S = C.BULLPEN.staffs[pick], teams = Number($('cn-teams').value);
    const fmtP = (C.PLAYOFFS[teams] || C.PLAYOFFS[12]).perConf * 2;
    $('cn-league-note').textContent = `${S.slots.length} arms: ${S.desc}. You take one of those spots. ${teams} clubs in two conferences${teams >= 18 ? ' of three divisions' : ''}; ${fmtP} make the playoffs. League records come from 50 simulated seasons of this league.`;
  }
  $('cn-games').addEventListener('change', () => { staffPicked = null; renderStaffOpts(); });
  $('cn-teams').addEventListener('change', renderStaffOpts);
  $('cn-staff').addEventListener('change', () => { staffPicked = $('cn-staff').value; renderStaffOpts(); });

  function renderArchetypes() {
    const box = $('cn-arch');
    box.innerHTML = '';
    for (const id in C.ARCHETYPES) {
      const a = C.ARCHETYPES[id];
      const at = a.attributes;
      const b = document.createElement('button');
      b.className = 'arch' + (id === newArch ? ' sel' : '');
      b.innerHTML =
        `<div class="an">${esc(a.label)}</div><div class="ad">${esc(a.desc)}</div>` +
        `<div class="aa"><span>VEL <b>${at.velocity}</b></span><span>CON <b>${at.control}</b></span><span>MOV <b>${Math.round(a.repertoire.reduce((s, r) => s + C.derivedMove(at.movement, r.rating), 0) / a.repertoire.length)}</b></span><span>STA <b>${at.stamina}</b></span><span>CMP <b>${at.composure}</b></span></div>` +
        `<div class="aa" style="margin-top:4px">${a.repertoire.map((r) => esc(C.PITCH_TYPES[r.type].short) + ' <b>' + r.rating + '</b>').join(' · ')}</div>`;
      if (a.blank) {
        b.innerHTML = `<div class="an">${esc(a.label)}</div><div class="ad">${esc(a.desc)}</div>` +
          `<div class="aa"><span>${a.points} points to spend</span><span>Pick 2 pitches (${a.repertoire[0].rating})</span></div>`;
      }
      if (a.perks) b.innerHTML += `<div class="aa" style="margin-top:4px"><span class="perk-good" ${perkTip(a.perks.good, 'good')}>+ ${esc(C.PERKS[a.perks.good].good)} ⓘ</span><span class="perk-bad" ${perkTip(a.perks.bad, 'bad')}>− ${esc(C.PERKS[a.perks.bad].bad)} ⓘ</span></div>`;
      if (a.delivery) b.innerHTML += `<div class="aa" style="margin-top:4px"><span>${esc(C.DELIVERIES[a.delivery].label)} delivery only</span></div>`;
      b.addEventListener('click', () => {
        newArch = id; renderArchetypes();
        if (newLook) { newLook.archetype = id; lookEditor($('cn-look'), newLook, '#3bc9db'); }
      });
      box.appendChild(b);
    }
    renderBlank();
  }

  // blank slate: spread the points and pick two pitches
  let blankSpec = null;
  function renderBlank() {
    let box = $('cn-blank');
    if (!box) { box = document.createElement('div'); box.id = 'cn-blank'; $('cn-arch').after(box); }
    const B = C.ARCHETYPES.blank;
    if (!B || newArch !== 'blank') { box.innerHTML = ''; return; }
    if (!blankSpec) blankSpec = { attributes: Object.assign({}, B.attributes), pitches: B.repertoire.map((r) => r.type), perks: { good: 'memory', bad: 'hold' } };
    const built = C.Career.blankBuild(blankSpec) || { spent: 0 };
    const left = B.points - built.spent;
    const A = C.ATTRIBUTES;
    let html = `<div class="blank-tuner"><div class="bt-head"><b>Build your pitcher</b><span class="${left ? '' : 'muted'}">${left} point${left === 1 ? '' : 's'} left</span></div>`;
    for (const k in B.attributes) {
      const v = blankSpec.attributes[k], base = B.attributes[k];
      const cost = k === 'velocity' ? B.veloCost : 1;
      const max = k === 'velocity' ? base + B.veloMax : B.attrMax;
      html += `<div class="bt-row"><span>${esc(A[k] ? A[k].label : 'Pitch movement (all pitches)')}${k === 'velocity' ? ` <small class="muted">(${cost} pts per mph)</small>` : ''}</span>` +
        `<button class="btn small" data-bt="${k}" data-d="-1" ${v <= base ? 'disabled' : ''}>−</button><b>${v}${k === 'velocity' ? ' mph' : ''}</b>` +
        `<button class="btn small" data-bt="${k}" data-d="1" ${v >= max || left < cost ? 'disabled' : ''}>+</button></div>`;
    }
    const opts = (sel, other) => Object.keys(C.PITCH_TYPES).map((t) => `<option value="${t}" ${t === sel ? 'selected' : ''} ${t === other ? 'disabled' : ''}>${esc(C.PITCH_TYPES[t].name)}</option>`).join('');
    html += `<div class="bt-row"><span>Pitches <small class="muted">(both start at ${B.repertoire[0].rating})</small></span>` +
      `<select data-bp="0">${opts(blankSpec.pitches[0], blankSpec.pitches[1])}</select><select data-bp="1">${opts(blankSpec.pitches[1], blankSpec.pitches[0])}</select></div>` +
      `<div class="bt-row"><span>Starting perk</span><select data-bk="good">${Object.keys(C.PERKS).map((k) => `<option value="${k}" ${k === blankSpec.perks.good ? 'selected' : ''} ${k === blankSpec.perks.bad ? 'disabled' : ''}>${esc(C.PERKS[k].good)}</option>`).join('')}</select></div>` +
      `<div class="bt-row"><span>Starting weakness</span><select data-bk="bad">${Object.keys(C.PERKS).map((k) => `<option value="${k}" ${k === blankSpec.perks.bad ? 'selected' : ''} ${k === blankSpec.perks.good ? 'disabled' : ''}>${esc(C.PERKS[k].bad)}</option>`).join('')}</select></div>` +
      `<div class="muted" style="font-size:12px">${esc(C.PERKS[blankSpec.perks.good].good)}: ${esc(C.PERKS[blankSpec.perks.good].goodDesc)} ${esc(C.PERKS[blankSpec.perks.bad].bad)}: ${esc(C.PERKS[blankSpec.perks.bad].badDesc)} They must be on different tracks.</div>` +
      `<div class="muted" style="font-size:12px">A blank slate starts with less total talent than the ready-made builds. You can learn more pitches on off days.</div></div>`;
    box.innerHTML = html;
    box.querySelectorAll('[data-bt]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.bt;
      const next = Object.assign({}, blankSpec, { attributes: Object.assign({}, blankSpec.attributes, { [k]: blankSpec.attributes[k] + Number(b.dataset.d) }) });
      if (C.Career.blankBuild(next)) blankSpec = next;
      renderBlank();
    }));
    box.querySelectorAll('[data-bk]').forEach((sel) => sel.addEventListener('change', () => { blankSpec.perks[sel.dataset.bk] = sel.value; renderBlank(); }));
    box.querySelectorAll('[data-bp]').forEach((sel) => sel.addEventListener('change', () => { blankSpec.pitches[Number(sel.dataset.bp)] = sel.value; renderBlank(); }));
  }

  $('cn-start').addEventListener('click', () => {
    career = C.Career.create({ name: $('cn-name').value, throws: $('cn-throws').value, archetype: newArch, look: newLook && newLook.look, delivery: newLook && newLook.delivery, blank: blankSpec, country: legacyPick ? legacyPick.country : $('cn-country').value, number: $('cn-number').value, route: $('cn-route').value,
      settings: { games: Number($('cn-games').value), teams: Number($('cn-teams').value), staff: $('cn-staff').value } });
    if (legacyPick) { C.Career.applyLegacy(career, legacyPick); legacyPick = null; }
    career.sigMoves = $('cn-sig').value !== 'off';
    activeSlot = newSlot;
    try { localStorage.setItem(SLOT_KEY, String(activeSlot)); } catch (e) { /* storage blocked */ }
    saveCareer();
    openHub();
  });
  $('cn-cancel').addEventListener('click', () => { renderTitle(); show('screen-title'); });

  // hub tabs
  function setTab(t) {
    $('hub-grid').dataset.show = t;
    document.querySelectorAll('#hub-tabs .tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  }
  document.querySelectorAll('#hub-tabs .tab').forEach((b) => b.addEventListener('click', () => { setTab(b.dataset.tab); window.scrollTo(0, 0); }));

  function openHub() {
    setTab('today');
    renderHub();
    show('screen-career');
    window.scrollTo(0, 0);
  }

  function statRow(label, st) {
    const S = C.Career;
    return `<tr${label === 'Career' ? ' class="tot"' : ''}><td>${esc(label)}</td><td>${st.g}</td><td>${st.sv}</td><td>${st.hld || 0}</td><td>${st.bs}</td><td>${st.w}-${st.l}</td><td>${S.era(st)}</td><td>${C.inningsPitched(st.outs)}</td><td>${st.h}</td><td>${st.bb}</td><td>${st.k}</td><td>${S.whip(st)}</td></tr>`;
  }

  // The back of the baseball card: one row per season, level and team, then career totals.
  function yearByYearHtml(c) {
    const S = C.Career, D = '<span class="muted">–</span>';
    const short = (id) => (C.CAREER_LEVELS.find((l) => l.id === id) || { short: id }).short;
    const yr = (r) => r.part === 'all' ? 'All' : r.n == null ? D : r.kind === 'hs' ? (['Fr', 'So', 'Jr', 'Sr'][r.n - 1] || 'Sr') : r.kind === 'col' ? `Col ${r.n}` : `Yr ${r.n}`;
    const k9 = (t) => t.outs ? ((t.k * 27) / t.outs).toFixed(1) : '-.-';
    const nums = (t) => [t.g, t.w, t.l, t.sv, t.bs, t.hld || 0, C.inningsPitched(t.outs), t.h, t.r, t.hr || 0, t.bb, t.k, S.era(t), S.whip(t), k9(t)];
    const cells = (a) => a.map((v) => `<td>${v}</td>`).join('');
    const team = (r) => r.team ? `<span class="yby-team" data-tip-title="${esc(r.team)}" data-tip="${esc((C.CAREER_LEVELS.find((l) => l.id === r.lv) || { name: r.lv }).name)}${r.role && C.BULLPEN.roles[r.role] ? ' · ' + esc(C.BULLPEN.roles[r.role].name) : ''}">${r.color ? `<i style="background:${esc(r.color)}"></i>` : ''}${esc(r.abbr || r.team)}</span>` : D;
    const head = '<tr><th>Age</th><th>Yr</th><th>Team</th><th>Lvl</th><th>G</th><th>W</th><th>L</th><th>SV</th><th>BS</th><th>HLD</th><th>IP</th><th>H</th><th>R</th><th>HR</th><th>BB</th><th>K</th><th>ERA</th><th>WHIP</th><th>K/9</th></tr>';
    const ys = c.years || [];
    let old = false;
    let rows = ys.map((r) => {
      const mark = r.old ? '<sup>†</sup>' : '';
      if (r.old) old = true;
      if (r.part === 'sum') return `<tr class="sub"><td>${D}</td><td>All${mark}</td><td>${D}</td><td>${esc(short(r.lv))}</td>${cells(nums(r))}</tr>`;
      const lead = `<td>${r.age != null ? r.age : D}</td><td>${yr(r)}${mark}</td><td>${team(r)}</td><td>${esc(short(r.lv))}</td>`;
      if (r.part === 'dec') return `<tr class="old">${lead}${cells([D, D, D, r.sv, r.bs, r.hld || 0, D, D, D, D, D, D, r.era != null ? Number(r.era).toFixed(2) : D, D, D])}</tr>`;
      return `<tr${r.old ? ' class="old"' : ''}>${lead}${cells(nums(r))}</tr>`;
    }).join('');
    if (!rows) return `<div class="muted">No games yet.</div>`;
    const tot = (label, t) => `<tr class="tot"><td colspan="4">${label}</td>${cells(nums(t))}</tr>`;
    const minors = C.CAREER_LEVELS.filter((l) => !l.rounds && l.id !== 'MLB').map((l) => l.id).filter((id) => c.stats[id]);
    rows += tot('Career', S.totals(c));
    if (c.stats.MLB) rows += tot('Pro League', S.totals(c, ['MLB']));
    if (minors.length) rows += tot('Minors', S.totals(c, minors));
    if (c.stats.COL) rows += tot('College', S.totals(c, ['COL']));
    let note = 'Includes playoff games. Tap a team for its full name.';
    if (old) note += ' † Rebuilt from games played before year-by-year stats were kept: those seasons only kept saves, blown saves and holds (and Pro League ERA), so an "All" row holds the full line for every game at that level from those years.';
    return `<div class="table-scroll"><table class="career-stats yby">${head}${rows}</table></div><div class="muted yby-note">${note}</div>`;
  }

  // Every pitcher rating and pitch grade in one place. base = ratings before today's boosts.
  function ratingsHtml(p, base) {
    const A = C.ATTRIBUTES;
    const row = (label, v, pct, desc, delta) =>
      `<div class="rt-row"><div class="rt-top"><span class="rt-name">${label}</span>` +
      (delta ? `<span class="rt-delta ${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '+' : ''}${delta}</span>` : '') +
      `<span class="rt-val">${v}</span></div>` +
      `<div class="bar"><div class="bar-fill" style="width:${Math.max(3, Math.min(100, pct))}%"></div></div>` +
      (desc ? `<div class="rt-desc">${esc(desc)}</div>` : '') + `</div>`;
    let html = '';
    Object.keys(A).forEach((k) => {
      const a = A[k], v = p.attributes[k];
      const pct = k === 'velocity' ? ((v - 80) / (a.max - 80)) * 100 : v;
      const d = base ? v - base.attributes[k] : 0;
      html += row(a.label, k === 'velocity' ? v + ' mph' : v, pct, a.desc, d);
    });
    html += `<div class="rt-sub">Pitch grades <small>how nasty each pitch is, and how sharp its break</small></div>`;
    p.repertoire.forEach((r) => {
      const pt = C.PITCH_TYPES[r.type];
      const d = base ? r.rating - ((base.repertoire.find((x) => x.type === r.type) || r).rating) : 0;
      html += row(`<i class="rt-dot" style="background:${pt.color}"></i>${esc(pt.name)}`, r.rating, r.rating,
        `About ${Math.round(p.attributes.velocity * pt.speedPct)} mph` + (pt.moveW >= 0.6 ? ` · ${((l) => l >= 0.66 ? 'late, sharp break' : l >= 0.33 ? 'average break' : 'early, loopy break')(C.lateBreak(p, r.type))}` : ''), d);
    });
    // each pitch's own Movement: how far it bends (40 = the least in the Pro League, 60 = average, 99 = the most)
    html += `<div class="rt-sub">Pitch movement <small>how far each pitch bends: 40 is the least in the Pro League, 60 average, 99 the most</small></div>`;
    p.repertoire.forEach((r) => {
      const pt = C.PITCH_TYPES[r.type], m = C.pitchMove(p, r.type), b = C.spinOf(p, r.type);
      const d = base && base.repertoire.find((x) => x.type === r.type) ? m - C.pitchMove(base, r.type) : 0;
      const ax = Math.round(Math.abs(b.x) * 8.5), up = Math.round(b.y * 11.4);
      const side = (b.x > 0) === (p.throws === 'R') ? 'glove side' : 'arm side';
      html += row(`<i class="rt-dot" style="background:${pt.color}"></i>${esc(pt.short)} movement`, m, m,
        `${ax}" ${side}, ${up >= 0 ? up + '" of ride' : -up + '" of drop'} (beyond gravity)`, d);
    });
    return html;
  }

  function openRatings() {
    if (!game) return;
    const base = inCareer && career ? career.pitcher : null;
    $('ratings-body').innerHTML =
      `<div class="muted" style="margin-bottom:8px">${esc(game.pitcher.name)} · ${game.pitcher.throws}HP` +
      (base ? ' · green and red numbers are today\'s changes from off-day prep or the clubhouse' : '') + `</div>` +
      ratingsHtml(game.pitcher, base);
    $('ratings-modal').classList.add('show');
  }

  function renderHub() {
    const c = career;
    const lv = C.Career.level(c);
    const levels = C.CAREER_LEVELS;
    const cur = levels.indexOf(lv);
    $('hub-head').innerHTML =
      `<div class="hh-name">${c.pitcher.number != null ? `<span class="jersey-no">#${esc(c.pitcher.number)}</span> ` : ''}${esc(c.pitcher.name)}</div>` +
      `<div class="hh-level">${esc(lv.name)}</div>` +
      `<div class="hh-team"><i style="background:${c.team.color}"></i>${esc(c.team.name)}` + (c.org && lv.id !== 'MLB' ? ` <small class="muted">(${esc(c.org.name)} farm team)</small>` : '') + ` · ${c.pitcher.throws}HP ${esc(roleWord(c))} · Age ${c.age || 18}` +
      (c.draft ? ` · ${draftLine(c.draft)}` : '') +
      (c.legacy ? ` · Kid of ${esc(c.legacy.name)}${c.legacy.hof ? ' (Hall of Famer)' : ''}` : '') + `</div>` +
      `<div class="hh-rep">` + ['fans', 'media', 'chem'].map((k) => { const v = C.Career.rep(c)[k]; return `<span class="rep-chip ${v >= 65 ? 'good' : v >= 36 ? 'mid' : 'bad'}" title="${esc(C.Career.repWord(k, v))}">${C.MEDIA.label[k]} ${v}</span>`; }).join('') + `</div>`;

    const pd = C.Career.peds(c);
    if (pd.banned) {
      $('hub-next').innerHTML = `<div class="card-label">Career over</div><div class="nc-vs">Banned for life</div>` +
        `<div class="nc-sit">Three failed drug tests. Your stats stay in the books, with an asterisk.</div>` +
        `<div class="modal-buttons" style="justify-content:flex-start"><button class="btn primary" id="hub-legacy">Play as your kid</button><button class="btn" id="hub-restart">Start a new career</button></div>`;
      $('hub-restart').addEventListener('click', () => openNewCareer());
      $('hub-legacy').addEventListener('click', () => openNewCareer(C.Career.legacyFrom(c)));
    }
    const n = pd.banned ? null : C.Career.nextGame(c);
    saveCareer();
    if (!pd.banned && c.pending) renderDecision(c);
    if (c.retired) {
      const h = c.retired.hof;
      $('hub-next').innerHTML = `<div class="card-label">Career over</div><div class="nc-vs">Retired at ${c.retired.age}</div>` +
        `<div class="nc-sit">${h.sv} Pro League saves, ${h.era} ERA.</div>` +
        `<div class="ec-news${h.elected ? '' : ' plain'}">${h.elected ? `Hall of Famer! Elected with ${h.pct}% of the vote.` : `Hall of Fame vote: ${h.pct}%. You needed 75%.`}${h.strikes ? ' The failed drug tests cost you votes.' : ''}</div>` +
        `<div class="modal-buttons" style="justify-content:flex-start;margin-top:10px"><button class="btn primary" id="hub-legacy">Play as your kid</button><button class="btn" id="hub-restart">Start a new career</button></div>` +
        `<div class="muted" style="font-size:12px;margin-top:6px">Legacy: start over in high school as ${esc(C.Career.legacyName(C.Career.legacyFrom(c)))}, with a small head start from the family name.</div>`;
      $('hub-restart').addEventListener('click', () => openNewCareer());
      $('hub-legacy').addEventListener('click', () => openNewCareer(C.Career.legacyFrom(c)));
    }
    if (n) {
    const runnersOn = (n.bases || []).filter(Boolean).length;
    $('hub-next').innerHTML =
      `<div class="card-label">Next game</div>` +
      (decisionNote ? `<div class="ec-news">${esc(decisionNote)}</div>` : '') + wbcNoteHtml(c) +
      (c.mediaQ ? `<div id="hub-media">${mediaHtml(c)}</div>` : '') +
      (n.wbc ? wbcBracket(c) : '') +
      (n.round ? `<div class="nc-round">${esc(n.round)}</div>` : '') +
      (n.day ? `<div class="nc-round">Game ${n.day} of ${C.MONEY.seasonGames} · Year ${c.season.year}</div>` : '') +
      `<div class="nc-vs">vs ${esc(n.them.name)}${n.day ? ` <span class="ovr">${C.Career.teamOvr(c.season.teams.find((t) => t.name === n.them.name) || { str: 50 })}</span>` : ''}</div>` +
      simSummary(c) +
      (n.sim ? `<div class="nc-role">${roleChip(n.role)} The manager calls for ${esc(C.Bullpen.roleName(n.want || n.role).toLowerCase())}${n.want && n.want !== n.role ? ` (you're filling in)` : ''}.${n.reliefTwo && n.inning < n.innings ? ' You come in mid-inning, so the next inning is yours too.' : ''}</div>` : '') +
      (n.start ? `<div class="nc-sit">${['Freshman', 'Sophomore', 'Junior', 'Senior'][n.hsYear - 1] || 'Senior'} year. You get the ball to start the title game: ${n.innings} innings, and you pitch as long as you can. Your hitters handle the bottom halves.</div>`
        : `<div class="nc-sit">Top of the ${C.ordinal(n.inning || n.innings)}, ${esc(n.us.abbr)} ${leadText(n.lead)}. ${situationText(n.bases, n.outs)}.` +
      (runnersOn && n.lead > 3 ? ' The tying run is on deck.' : '') + (n.multi ? ' Coach wants two innings from you: the 8th and the 9th.' : '') + `</div>`) + armHtml(c) + overHtml(c, n) +
      `<button class="btn primary big" id="hub-play">Take the mound</button>`;
    $('hub-play').addEventListener('click', () => startGame(true));
    if (c.mediaQ) bindMedia($('hub-next'));
    }

    let prog = `<div class="card-label">The road to the Pro League</div><div class="ladder">` +
      levels.map((l, i) => `<span class="${i < cur ? 'done' : i === cur ? 'cur' : ''}" title="${esc(l.name)}">${esc(l.short)}</span>`).join('') + `</div>`;
    if (lv.rounds) {
      prog += `<div class="bracket">` + lv.rounds.map((r, i) => `<span class="${i < c.levelGames ? 'done' : i === c.levelGames ? 'cur' : ''}">${esc(r)}</span>`).join('<i>›</i>') + `</div>`;
      prog += lv.id === 'HS' ? `<div class="muted">Senior year: the state tournament, three games. You close every one. Lose and you're out, and then it's the draft or college.</div>` : collegeText(c);
    } else {
      prog += frontOfficeHtml(c);
    }
    $('hub-progress').innerHTML = prog + goalsHtml(c);
    $('hub-bullpen').innerHTML = bullpenHtml(c);
    $('hub-bullpen').style.display = $('hub-bullpen').innerHTML ? '' : 'none';
    stepHistory();
    renderStandings();

    let rows = '<tr><th>Level</th><th>G</th><th>SV</th><th>HLD</th><th>BS</th><th>W-L</th><th>ERA</th><th>IP</th><th>H</th><th>BB</th><th>K</th><th>WHIP</th></tr>';
    let any = false;
    levels.forEach((l) => { if (c.stats[l.id]) { rows += statRow(l.short, c.stats[l.id]); any = true; } });
    rows += any ? statRow('Career', C.Career.totals(c)) : '<tr><td colspan="12" class="muted" style="text-align:left">No games yet.</td></tr>';
    $('hub-stats').innerHTML = rows;

    $('hub-ratings').innerHTML = `<div class="card-label">Perks</div>` + perksHtml(c) + `<div class="card-label" style="margin-top:12px">Your ratings</div>` + ratingsHtml(c.pitcher);

    $('hub-timeline').innerHTML = c.events.slice().reverse().slice(0, 30).map((e) => `<li class="${e.big ? "big" : ""}${e.bad ? " bad" : ""}">${esc(e.text)}</li>`).join('');
    renderOffday();
    renderMoney();
    renderClubhouse();
    renderRep();
    showPopups();
  }

  /* ---------- bullpen roles: the manager (team trust) and the front office (org trust) ---------- */
  function roleWord(c) {
    if (C.Career.level(c).id === 'HS') return 'starter';
    if (!C.Career.isPro(c) || !c.role) return 'closer';
    return C.Bullpen.roleName(c.role).toLowerCase().replace('middle relief', 'middle reliever').replace('long relief', 'long reliever');
  }
  function roleChip(r) {
    if (!r) return '';
    const R = C.BULLPEN.roles[r] || {};
    return `<span class="role-chip role-${esc(r)}" title="${esc(R.name || r)}: ${esc(R.inning || '')}">${esc(R.short || r)}</span>`;
  }
  function leadText(lead) {
    return lead > 0 ? `up ${lead}` : lead === 0 ? 'tied' : `down ${-lead}`;
  }
  function meter(v, cls) {
    return `<div class="bar trust-bar"><div class="bar-fill ${cls || ''}" style="width:${Math.max(0, Math.min(100, v))}%"></div></div>`;
  }
  // org trust, the evaluation and the five promotion checks
  function frontOfficeHtml(c) {
    const B = C.Bullpen;
    const lv = C.Career.level(c);
    const ot = Math.round(B.ot(c));
    const ev = B.evalScore(c);
    let html = `<div class="fo-head"><span>Front office: <b>${esc(B.otWord(ot))}</b></span><span>Org trust ${ot}</span></div>` + meter(ot, 'org') +
      `<div class="muted fo-eval">Evaluation ${ev.e} (50 is average here)` + (ev.n ? ` · last ${ev.n} outing${ev.n === 1 ? '' : 's'}: ${ev.ra9} RA/9, ${ev.k}% K, ${ev.bb}% BB, ${ev.whip} WHIP` : ' · no outings at this level yet') + `</div>`;
    const chk = B.promoChecks(c, true);
    if (chk) {
      const row = (ok, label, val) => `<li class="${ok === true ? 'ok' : ok === false ? 'no' : 'wait'}"><span>${ok === true ? '✓' : ok === false ? '✗' : '…'}</span>${esc(label)}<em>${esc(val)}</em></li>`;
      html += `<div class="card-label" style="margin-top:10px">What it takes to reach ${esc(chk.nextName)}</div><ul class="fo-checks">` +
        row(chk.outings.ok, 'Outings at this level', `${chk.outings.have} / ${chk.outings.need}`) +
        row(chk.stuff.ok, 'Stuff', `${chk.stuff.have} / ${chk.stuff.need}`) +
        row(chk.eval.ok, 'Evaluation', `${chk.eval.have} / ${chk.eval.need}`) +
        row(chk.score.ok, 'Promotion score (evaluation, org trust, age, stuff)', `${chk.score.have} / ${chk.score.need}`) +
        (chk.next === 'MLB' ? row(null, 'An opening in the big-league pen', chk.opening.text) : '') + `</ul>` +
        `<div class="muted" style="font-size:12px">Once you've made the minimum outings, the front office looks at a promotion after every outing. Every ${C.ORGTRUST.every} outings they also update their trust in you, and if you've pitched badly for long enough, they send you down.</div>`;
    } else {
      const m = C.Career.totals(c, ['MLB']);
      html += `<div class="muted" style="margin-top:6px">You made it. ${m.sv} big-league save${m.sv === 1 ? '' : 's'} and ${m.hld || 0} hold${m.hld === 1 ? '' : 's'} so far.` +
        (C.Career.service(c) < C.PROMO.protectService && C.Career.contract(c).kind !== 'fa' ? ` Until you have ${C.PROMO.protectService} years of service or a free-agent deal, a long slump can get you optioned to Triple-A.` : '') + `</div>`;
    }
    return html;
  }
  // the depth chart: who has which job, and how much the manager trusts each arm
  function bullpenHtml(c) {
    if (!C.Career.isPro(c) || !c.team) return '';
    const pen = C.Bullpen.pen(c);
    if (!pen) return '';
    const R = C.BULLPEN.roles;
    const me = C.Bullpen.me(c);
    const rows = pen.arms.map((p) => {
      const form = (p.form || []).map((x) => `<i class="${x ? 'g' : 'b'}"></i>`).join('');
      const st = p.me ? '' : `${p.st.sv ? p.st.sv + ' SV · ' : ''}${p.st.hld ? p.st.hld + ' HLD · ' : ''}${p.st.outs ? ((p.st.r * 27) / p.st.outs).toFixed(2) + ' ERA' : '-'}`;
      return `<div class="pen-row${p.me ? ' me' : ''}${p.il > 0 ? ' hurt' : ''}">${roleChip(p.role)}<span class="pen-name">${p.me ? 'You' : plName(p.name, p.pid)}${p.il > 0 ? ' <small>(IL)</small>' : ''}</span>` +
        `<span class="pen-form">${form}</span><span class="pen-st">${esc(st)}</span><span class="pen-tt">${meter(p.tt, p.me ? 'mine' : '')}<b>${Math.round(p.tt)}</b></span></div>`;
    }).join('');
    const pr = c.promise && c.promise.left > 0 ? `<div class="ec-news plain">Promised the ${esc(R[c.promise.role].name.toLowerCase())} job: it's yours for ${c.promise.left} more outing${c.promise.left === 1 ? '' : 's'} no matter what.</div>` : '';
    return `<div class="card-label">${esc(c.team.name)} bullpen</div>` +
      `<div class="muted" style="font-size:12px;margin-bottom:6px">You're the ${esc(R[me.role].name.toLowerCase())} (${esc(R[me.role].inning)}). The manager hands out jobs by team trust: to take a job you need ${C.BULLPEN.incumbency} more than the arm who has it. Saves, holds and clean innings build it; runs, walks and blown leads cost it, more so in big spots.</div>` +
      pr + `<div class="pen-list">${rows}</div>`;
  }
  // league history for the record book, a season at a time while you're on the career screen
  let histTimer = null;
  function stepHistory() {
    const c = career;
    if (!c || !c.history || c.history.done || histTimer) return;
    histTimer = setTimeout(() => {
      histTimer = null;
      if (career !== c || !c.history || c.history.done) return;
      C.Bullpen.historyStep(c, c.history, 1);
      if (c.history.done) saveCareer();
      if (!c.history.done) stepHistory();
    }, 120);
  }

  function renderClubhouse() {
    const c = career;
    const pd = C.Career.peds(c);
    const box = $('hub-clubhouse');
    const P = C.PEDS;
    const pct = (r) => (r < 0.02 ? (r * 100).toFixed(1) : Math.round(r * 100)) + '%';
    const boostOf = (B) => Object.keys(B).map((k) => `${C.attrLabel(k)} ${B[k] > 0 ? '+' : ''}${B[k]}`).join(', ');
    let html = peopleHtml(c) + `<div class="card-label">Clubhouse</div>`;
    if (pd.banned) {
      html += `<div class="muted">Banned.</div>`;
    } else if (!P.testRate[c.level]) {
      html += `<div class="muted">A guy at the gym says he can help you once you're in pro ball. Not yet.</div>`;
    } else if (pd.cycle > 0) {
      const T = C.Career.pedTier(c);
      html += `<div class="juice on">On a ${esc(T.name)} cycle: ${pd.cycle} game${pd.cycle === 1 ? '' : 's'} left.</div>` +
        `<div class="muted" style="font-size:12px">${boostOf(T.boost)}. Test risk ${pct(C.Career.pedTestRate(c, pd.tier || 'test'))} per game, injury risk ${Math.round(T.injury * 100)}%.</div>`;
    } else {
      if (pd.clear > 0) html += `<div class="juice">Still in your system for ${pd.clear} more game${pd.clear === 1 ? '' : 's'}. Test risk ${pct(C.Career.pedTestRate(c, pd.tier || 'test', true))}.</div>`;
      const pen = P.penalties[Math.min(pd.strikes, P.penalties.length - 1)];
      html += `<div class="muted" style="font-size:12px;margin:4px 0 8px">A guy can sell you a ${P.games}-game cycle. The better stuff is harder to catch and costs a lot more. ` +
        `If you're caught now: ${pen.banned ? '<b style="color:var(--bad)">banned for life</b>' : `${pen.games}-game suspension, a fine of ${Math.round(pen.cashLoss * 100)}% of your cash, ${pen.ratingLoss ? `, and ${pen.ratingLoss} off your ratings` : ''}, plus a hit with the fans, the press and your teammates`}.</div><div class="ped-list">`;
      for (const id in P.tiers) {
        const T = P.tiers[id], price = C.Career.pedPrice(c, id);
        html += `<div class="od-row"><div class="od-text"><b>${esc(T.name)}</b><small>${esc(T.desc)} ${boostOf(T.boost)}. Test ${pct(C.Career.pedTestRate(c, id))} a game, elbow risk ${Math.round(T.injury * 100)}%.</small></div>` +
          `<button class="btn danger" data-ped="${id}" ${c.cash < price ? 'disabled' : ''}>${fmt(price)}</button></div>`;
      }
      html += `</div>`;
    }
    if (pd.strikes) html += `<div class="muted" style="font-size:12px;margin-top:6px">Failed tests: ${pd.strikes} of 3.</div>`;
    box.innerHTML = html;
    box.querySelectorAll('[data-ped]').forEach((b) => b.addEventListener('click', () => {
      if (C.Career.startCycle(c, b.dataset.ped)) { saveCareer(); renderHub(); }
    }));
  }

  // your people: catcher, manager, coach, agent and the arm next to you, with their bonds (story.js)
  function peopleHtml(c) {
    if (!C.Story) return '';
    const list = C.Story.people(c);
    if (!list.length) return '';
    return `<div class="card-label">Your people</div><div class="people-list">` + list.map((x) =>
      `<div class="od-row person"><div class="od-text"><b>${x.pid ? plName(x.name, x.pid) : esc(x.name)}</b> <span class="muted">${esc(x.role)}</span>${x.tag ? ` <span class="tier-tag" style="--tc:#3bc9db">${esc(x.tag)}</span>` : ''}<small>${esc(x.what || '')}</small></div>` +
      `<div class="bond" title="Bond ${x.bond} of 100"><i style="width:${x.bond}%;background:${x.bond >= 60 ? 'var(--good)' : x.bond < 25 ? 'var(--bad)' : '#fcc419'}"></i><span>${x.bond}</span></div></div>`).join('') + `</div>`;
  }

  // Quiet Pro to Showman (persona.js)
  function personaHtml(c) {
    if (!C.Persona) return '';
    const v = C.Persona.value(c);
    return `<div class="card persona-card"><div class="card-label">Persona</div>` +
      `<div class="persona-row"><span>Quiet Pro</span><div class="persona-bar"><i style="left:${(v + 100) / 2}%"></i></div><span>Showman</span></div>` +
      `<div><b>${esc(C.Persona.label(c))}</b> <span class="muted">(${v > 0 ? '+' : ''}${v})</span></div><small class="muted">${esc(C.Persona.perks(c))}</small></div>`;
  }
  // the trophy room: a bigger house, more shelf space (persona.js)
  function trophyHtml(c) {
    if (!C.Trophies) return '';
    const all = C.Trophies.list(c), cap = C.Trophies.shelf(c);
    const house = (C.ASSETS.house[c.house || 0] || {}).name || 'your place';
    const shown = all.slice(0, cap);
    return `<div class="card trophy-card"><div class="card-label">Trophy room</div>` +
      (all.length ? `<div class="trophy-shelf">${shown.map((t) => `<span class="trophy" tabindex="0" data-tip="${esc(t.text + (t.when ? ' · ' + t.when : ''))}"><i>${t.icon}</i><small>${esc(t.text)}</small></span>`).join('')}</div>` : `<div class="muted">Nothing on the shelves yet. Awards, records, title rings and story keepsakes end up here.</div>`) +
      `<small class="muted">${esc(house)}: room for ${cap >= 999 ? 'everything' : cap} on the shelves.${all.length > cap ? ` ${all.length - cap} more in boxes in the garage until you buy a bigger place.` : ''}</small></div>`;
  }

  // this season's goals (goals.js)
  function goalsHtml(c) {
    const g = C.Goals && c.goals;
    if (!g || !c.season || g.year !== c.season.year || !g.list.length) return '';
    return `<div class="card-label" style="margin-top:14px">Season goals</div><div class="goal-list">` + g.list.map((x) => {
      const pr = C.Goals.progress(c, x);
      const bar = pr.n ? `<div class="goal-bar"><i style="width:${Math.round(pr.cur / pr.n * 100)}%"></i><span>${pr.cur} / ${pr.n}</span></div>` : `<div class="goal-state ${pr.met ? 'ok' : ''}">${pr.met ? 'On track' : 'Not yet'}</div>`;
      return `<div class="od-row goal"><div class="od-text"><b>${esc(x.text)}</b><small>${esc(x.who)} · ${esc(x.reward)}</small></div>${bar}</div>`;
    }).join('') + `</div>`;
  }

  // gear with small real effects that wears out (goals.js)
  function gearHtml(c) {
    if (!C.Gear || !C.Career.isPro(c)) return '';
    let html = `<div class="card-label" style="margin-top:14px">Gear</div><div class="muted" style="font-size:12px;margin-bottom:6px">Small edges that wear out over a season or two of games.</div>`;
    for (const k in C.GEAR.items) {
      const I = C.GEAR.items[k], t = C.Gear.tier(c, k), g = c.gear && c.gear[k];
      html += `<div class="od-row gear"><div class="od-text"><b>${esc(I.name)}</b>${t ? ` <span class="tier-tag" style="--tc:#51cf66">${esc(I.tiers[t - 1])}</span> <span class="muted">${g.left} games left</span>` : ''}<small>${esc(C.Gear.desc(k, Math.max(1, t)))}</small></div><div class="gear-buy">` +
        [1, 2, 3].map((n) => { const pr = C.Gear.price(c, k, n); return `<button class="btn" data-gear="${k}:${n}" title="${esc(I.tiers[n - 1])}: ${esc(C.Gear.desc(k, n))}" ${c.cash < pr ? 'disabled' : ''}>${'★'.repeat(n)} ${fmt(pr)}</button>`; }).join('') + `</div></div>`;
    }
    return html;
  }

  // big-money training: facilities and staff you keep, plus a winter camp once a season
  function staffHtml(c) {
    let html = `<div class="card-label" style="margin-top:14px">Training investments</div>` +
      `<div class="muted" style="font-size:12px;margin-bottom:6px">Spent so far: ${fmt(c.spentTraining || 0)}. These don't use your off day.</div>`;
    for (const k in C.STAFF) {
      const S = C.STAFF[k], t = C.Career.staffTier(c, k), cur = S.tiers[t - 1], next = S.tiers[t];
      html += `<div class="od-row"><div class="od-text"><b>${esc(S.label)}</b>${cur ? ` <span class="tier-tag" style="--tc:#51cf66">${esc(cur.name)}</span>` : ''}<small>${esc(S.desc)}${next ? ` Next: ${esc(next.name)}.` : ' Maxed out.'}</small></div>` +
        (next ? `<button class="btn" data-staff="${k}" ${c.cash < next.price ? 'disabled' : ''}>${fmt(next.price)}</button>` : `<span class="muted">Top tier</span>`) + `</div>`;
    }
    const K = C.CAMP, can = C.Career.canCamp(c);
    html += `<div class="od-row"><div class="od-text"><b>Elite training camp</b><small>Once a season. +${K.stamina} stamina, every pitch +${K.gradeAll} (up to ${K.cap}), and a shot at +1 mph.</small></div>` +
      (can ? `<button class="btn" id="buy-camp" ${c.cash < K.price ? 'disabled' : ''}>${fmt(K.price)}</button>` : `<span class="muted">Done this season</span>`) + `</div>`;
    return html;
  }

  const fmt = (n) => C.Career.money(n);

  // one offseason program between seasons
  function offseasonHtml(c) {
    const o = c.offseason;
    if (!o) return '';
    let html = `<div class="offseason"><div class="card-label">Offseason workouts</div>`;
    if (o.done) return html + `<div class="od-done"><b>${esc(o.done.tier)}</b>${o.done.price ? ` <span class="muted">(${fmt(o.done.price)})</span>` : ''}<div>${esc(o.done.text)}.</div></div></div>`;
    const p = c.pitcher;
    const L = C.PITCH_LAB, PT = C.PITCH_TYPES;
    const learn = p.repertoire.length < C.MAX_PITCHES_IN_REPERTOIRE ? C.Career.learnable(c) : [];
    const shapes = C.Career.reshapes(c);
    const opts = `<optgroup label="Work on">` + ['control', 'composure', 'stamina'].map((k) => `<option value="${k}">${esc(C.attrLabel(k))} (${p.attributes[k]})</option>`)
      .concat(p.repertoire.map((r) => `<option value="pitch:${r.type}">${esc(PT[r.type].name)} (${r.rating})</option>`))
      .concat(p.repertoire.map((r) => `<option value="move:${r.type}">${esc(PT[r.type].name)} movement (${C.pitchMove(p, r.type)})</option>`)).join('') + `</optgroup>` +
      (learn.length ? `<optgroup label="Learn a new pitch">` + learn.map((t) => `<option value="learn:${t}">Learn: ${esc(PT[t].name)}</option>`).join('') + `</optgroup>` : '') +
      (shapes.length ? `<optgroup label="Reshape a pitch">` + shapes.map((x) => `<option value="shape:${x.from}>${x.to}">${esc(PT[x.from].name)} → ${esc(PT[x.to].name)}${x.how ? ` (${esc(x.how)})` : ''}</option>`).join('') + `</optgroup>` : '');
    html += `<div class="muted" style="font-size:13px;margin-bottom:6px">One program before your next game. Work on <select id="os-pick">${opts}</select></div>`;
    html += `<div class="muted" style="font-size:12px;margin-bottom:8px">` + (C.Career.pitchLocked(c) ? 'Your build throws one pitch, so the pitch lab is closed to you.'
      : (learn.length ? `A new pitch starts at ${L.start.home} at home, ${L.start.facility} at a facility or ${L.start.academy} at the academy. ` : p.repertoire.length >= C.MAX_PITCHES_IN_REPERTOIRE ? `Your arsenal is full (${C.MAX_PITCHES_IN_REPERTOIRE} pitches), but you can still reshape one. ` : '') +
        `A reshaped pitch keeps ${Math.round(L.keep.home * 100)}% of its grade at home, ${Math.round(L.keep.facility * 100)}% at a facility, all of it at the academy. Stamina and velocity extras still apply.`) + `</div>`;
    for (const t of C.OFFSEASON.tiers) {
      const price = C.Career.offseasonPrice(c, t.id);
      html += `<div class="od-row"><div class="od-text"><b>${esc(t.name)}</b><small>${esc(t.desc)}</small></div>` +
        `<button class="btn${t.mult ? '' : ' primary'}" data-os="${t.id}" ${c.cash < price ? 'disabled' : ''}>${price ? fmt(price) : 'Free'}</button></div>`;
    }
    return html + `</div>`;
  }

  function renderOffday() {
    const c = career;
    const box = $('hub-upgrades');
    let html = offseasonHtml(c) + `<div class="card-label">Off day</div>`;
    if (c.offday) {
      html += `<div class="od-done"><b>${esc(c.offday.label)}</b>${c.offday.cost ? ` <span class="muted">(${fmt(c.offday.cost)})</span>` : ''}<div>${esc(c.offday.text)}</div></div>` +
        `<div class="muted" style="font-size:12px;margin-top:6px">That's your day. Next stop: the ballpark.</div>`;
      box.innerHTML = html;
    box.querySelectorAll('[data-os]').forEach((b) => b.addEventListener('click', () => {
      if (C.Career.doOffseason(c, b.dataset.os, $('os-pick').value)) { saveCareer(); renderHub(); }
    }));
      return;
    }
    html += `<div class="muted" style="font-size:12px;margin-bottom:8px">Pick one thing to do before the next game. Paid options come out of your cash (${fmt(c.cash)}).</div>`;
    const opts = C.Career.offdayOptions(c);
    const p = c.pitcher;
    opts.forEach((o) => {
      let pick = '';
      let cost = o.cost;
      if (o.pick === 'pitch') pick = `<select data-for="${o.id}">` + p.repertoire.map((r) => `<option value="${r.type}">${esc(C.PITCH_TYPES[r.type].name)} (${r.rating})</option>`).join('') + `</select>`;
      if (o.pick === 'coach' || o.pick === 'gym') {
        pick = `<select data-for="${o.id}">` + Object.keys(o.costs).map((k) => {
          const label = k.startsWith('pitch:')
            ? C.PITCH_TYPES[k.slice(6)].name + ' (' + p.repertoire.find((r) => r.type === k.slice(6)).rating + ')'
            : k.startsWith('move:') ? C.PITCH_TYPES[k.slice(5)].name + ' movement (' + C.pitchMove(p, k.slice(5)) + ')'
            : C.attrLabel(k) + ' (' + p.attributes[k] + ')';
          return `<option value="${k}" ${o.costs[k] > c.cash ? 'disabled' : ''}>${esc(label)} · ${fmt(o.costs[k])}</option>`;
        }).join('') + `</select>`;
        cost = Math.min(...Object.values(o.costs));
      }
      if (o.pick === 'hitter') {
        if (!o.hitters) return; // no lineup to scout yet
        const seen = c.scout || {};
        pick = `<select data-for="${o.id}">` + o.hitters.map((h) => {
          const rep = C.scoutReport(h, seen);
          return `<option value="${esc(h.id)}">${h.slot}. ${esc(h.name)}, ${h.pos}${rep.hidden ? '' : ' (scouted)'}</option>`;
        }).join('') + `</select>`;
      }
      if (o.pick === 'learn') pick = `<select data-for="${o.id}">` + o.learnable.map((t) => `<option value="${t}">${esc(C.PITCH_TYPES[t].name)}</option>`).join('') + `</select>`;
      const afford = cost <= c.cash;
      html += `<div class="od-row"><div class="od-text"><b>${esc(o.label)}</b>${o.cost ? ` <span class="muted">${fmt(o.cost)}</span>` : ''}<small>${esc(o.desc)}</small>${o.id === 'gym' ? `<div class="velo-bar" title="Velocity bar: full means a guaranteed +1 mph"><span style="width:${c.veloBar || 0}%"></span><em>Velocity bar ${c.veloBar || 0}%</em></div>` : ''}${pick}</div>` +
        `<button class="btn${afford ? ' primary' : ''}" data-od="${o.id}" ${afford ? '' : 'disabled'}>Do it</button></div>`;
    });
    box.innerHTML = html;
    box.querySelectorAll('[data-os]').forEach((b) => b.addEventListener('click', () => {
      if (C.Career.doOffseason(c, b.dataset.os, $('os-pick').value)) { saveCareer(); renderHub(); }
    }));
    box.querySelectorAll('[data-od]').forEach((b) => b.addEventListener('click', () => {
      const sel = box.querySelector(`select[data-for="${b.dataset.od}"]`);
      const res = C.Career.doOffday(c, b.dataset.od, sel ? sel.value : null);
      if (res) { saveCareer(); renderHub(); } else b.textContent = 'Not enough cash';
    }));
  }

  function renderMoney() {
    const c = career;
    const M = C.MONEY;
    const lv = C.Career.level(c);
    let pay;
    if (lv.id === 'MLB') pay = `${fmt(C.Career.dayPay(c))} a day (${fmt(c.mlb.salary)} a year prorated over ${M.seasonGames} days, paid whether you pitch or not) + ${fmt(M.saveBonus.MLB)} per save`;
    else if (lv.id === 'COL') pay = `${fmt(C.Career.nilPay(c))} a game (NIL deal: ${esc(C.COLLEGE_TIERS[(c.school && c.school.tier) || 'mid'].label.toLowerCase())} programs pay ${C.COLLEGE_TIERS[(c.school && c.school.tier) || 'mid'].nil}x) + ${fmt(M.saveBonus.COL)} per save`;
    else if (M.pay[lv.id]) pay = `${fmt(C.Career.dayPay(c))} a day, every day on the schedule + ${fmt(M.saveBonus[lv.id])} per save`;
    else pay = "Nothing. You're in high school.";
    let html = `<div class="card-label">Money</div>` +
      `<div class="money-top"><div><small>Cash</small><b>${fmt(c.cash)}</b></div><div><small>Net worth</small><b>${fmt(C.Career.netWorth(c))}</b></div><div><small>Career earnings</small><b>${fmt(c.earned || 0)}</b></div></div>` +
      `<div class="muted" style="font-size:12px;margin:6px 0 10px">Pay: ${esc(pay)}</div>`;
    const agentText = `Takes ${M.agentCut * 100}% of everything you earn, but gets you ${M.agentBoost * 100}% more on your signing bonus and big-league contracts.`;
    html += `<div class="od-row"><div class="od-text"><b>Agent</b><small>${c.agent ? 'Signed. ' + agentText : agentText + ' ' + fmt(M.agentFee) + ' to sign.'}</small></div>` +
      (c.agent ? `<span class="muted">Hired</span>` : `<button class="btn${c.cash >= M.agentFee ? ' primary' : ''}" id="buy-agent" ${c.cash >= M.agentFee ? '' : 'disabled'}>Hire</button>`) + `</div>`;
    for (const kind of ['house', 'car']) {
      const list = C.ASSETS[kind];
      const cur = c[kind] || 0;
      const back = kind === 'house' ? list[cur].price : c.carValue || 0;
      const perk = (it) => kind === 'house' ? (it.recovery > 1 ? `+${Math.round((it.recovery - 1) * 100)}% arm recovery` : 'no recovery bonus') : (it.fans ? `+${it.fans} Fans` : 'no Fans bonus');
      html += `<div class="od-row"><div class="od-text"><b>${kind === 'house' ? 'Home' : 'Car'}</b><small>${esc(list[cur].name)}${kind === 'car' && back ? ` (worth ${fmt(back)})` : ''} · ${perk(list[cur])}</small>` +
        `<select data-asset="${kind}"><option value="" selected disabled>${kind === 'house' ? 'Move to...' : 'Switch to...'}</option>` + list.map((it, i) => (i === cur ? '' : `<option value="${i}" ${c.cash + back < it.price ? 'disabled' : ''}>${esc(it.name)} · ${it.price ? fmt(it.price) : 'free'} · ${perk(it)}</option>`)).join('') + `</select></div>` +
        `<button class="btn" data-buy="${kind}">${kind === 'house' ? 'Move' : 'Switch'}</button></div>`;
    }
    // trade request through the agent
    if (lv.id === 'MLB') {
      const can = C.Career.canRequestTrade(c);
      html += `<div class="od-row"><div class="od-text"><b>Request a trade</b><small>${can.ok
        ? `Your agent asks the front office to move you. About a ${Math.round(can.chance * 100)}% chance they agree, and either way the story gets out: Fans, Media and Teammates take a hit. Once a season.`
        : esc(can.why)}${c.tradeNote ? `<br><i>${esc(c.tradeNote)}</i>` : ''}</small></div>` +
        `<button class="btn" id="ask-trade" ${can.ok ? '' : 'disabled'}>Ask</button></div>`;
    }
    const box = $('hub-money');
    html += gearHtml(c) + staffHtml(c);
    box.innerHTML = html;
    box.querySelectorAll('[data-gear]').forEach((b) => b.addEventListener('click', () => { const [k, n] = b.dataset.gear.split(':'); if (C.Gear.buy(c, k, Number(n))) { saveCareer(); renderHub(); } }));
    const tb = $('ask-trade');
    if (tb) tb.addEventListener('click', () => {
      const r = C.Career.requestTrade(c);
      if (r) { c.tradeNote = r.text; c.next = null; saveCareer(); renderHub(); }
    });
    const ab = $('buy-agent');
    if (ab) ab.addEventListener('click', () => { if (C.Career.buy(c, 'agent')) { saveCareer(); renderHub(); } });
    box.querySelectorAll('[data-staff]').forEach((b) => b.addEventListener('click', () => { if (C.Career.buyStaff(c, b.dataset.staff)) { saveCareer(); renderHub(); } }));
    const cb = $('buy-camp');
    if (cb) cb.addEventListener('click', () => { const t = C.Career.doCamp(c); if (t) { saveCareer(); renderHub(); } });
    box.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => {
      const sel = box.querySelector(`select[data-asset="${b.dataset.buy}"]`);
      if (sel && sel.value !== '' && C.Career.buy(c, b.dataset.buy, Number(sel.value))) { saveCareer(); renderHub(); } else b.textContent = 'Not enough cash';
    }));
  }

  // promotions, trades and season recaps: one popup at a time on the career screen
  function showPopups() {
    const c = career;
    if (!c || !c.popups || !c.popups.length) return;
    if ($('draft-modal').classList.contains('show') || $('pop-modal').classList.contains('show')) return;
    const p = c.popups[0];
    const col = (p.team && p.team.color) || p.color || 'var(--accent)';
    let html = '';
    if (p.kind === 'promo') {
      const head = p.id === 'MLB' ? 'Called up!' : p.id === 'COL' ? 'Off to college' : 'Promoted!';
      const pay = p.id === 'MLB' ? `${fmt(p.pay)} a year, paid by the day` : p.pay ? `${fmt(p.pay)} a game` : '';
      html = `<div class="dk">${head}</div><div class="dr">${esc(p.level)}</div>` +
        `<div class="dt" style="margin-top:8px"><b style="color:${col}">${esc(p.team.name)}</b></div>` +
        `<ul class="pop-list">` +
        (p.id === 'MLB' ? `<li>You made it to the Pro League. Every save from here counts toward the Hall of Fame.</li>` : '') +
        (pay ? `<li>Pay: ${esc(pay)}.</li>` : '') +
        (p.role ? `<li>Your role: ${esc(C.Bullpen.roleName(p.role).toLowerCase())}. The manager decides by team trust, and it starts from what the front office thinks of you.</li>` : '') +
        (p.next && p.id !== 'COL' && p.id !== 'MLB' ? `<li>Make the minimum outings here and the front office looks at you for ${esc(p.next)} after every outing.</li>` : '') +
        (p.bar ? `<li>Hitters here expect stuff around ${p.bar}. Yours: ${Math.round(C.talent(c.pitcher))}.</li>` : '') +
        `</ul>`;
    } else if (p.kind === 'trade') {
      html = `<div class="dk">${p.when ? 'Traded' : 'Trade request granted'}</div><div class="dr" style="color:${col}">${esc(p.team.name)}</div>` +
        `<ul class="pop-list"><li>The ${esc(p.from)} ${p.when === 'deadline' ? 'moved you at the deadline' : p.when ? 'moved you in the offseason' : 'sent you where you asked to go'}.</li>` +
        `<li>New city, new clubhouse: your Fans and Teammates ratings start over closer to 50.</li></ul>`;
    } else if (p.kind === 'role') {
      const R = C.BULLPEN.roles[p.to] || {};
      html = `<div class="dk">${p.up ? 'New role' : 'Lost your job'}</div><div class="dr">${esc(R.name || p.to)}</div>` +
        `<ul class="pop-list"><li>${p.up ? 'The manager trusts you with more:' : 'The manager has lost some faith:'} ${esc(R.inning || '')}, moved from ${esc(C.Bullpen.roleName(p.from).toLowerCase())}.</li>` +
        `<li>${p.up ? 'Keep it: someone below you needs to out-pitch you by a clear margin to take it back.' : 'Win it back with clean innings. The arm above you has to slip, or you have to clearly out-pitch him.'}</li></ul>`;
    } else if (p.kind === 'demote') {
      html = `<div class="dk">${p.option ? 'Optioned' : 'Sent down'}</div><div class="dr">${esc(p.level)}</div>` +
        `<div class="dt" style="margin-top:8px"><b style="color:${col}">${esc(p.team.name)}</b></div>` +
        `<ul class="pop-list"><li>The front office didn't like what it saw at ${esc(p.from)}. Org trust takes a hit.</li>` +
        (p.role ? `<li>Your role here: ${esc(C.Bullpen.roleName(p.role).toLowerCase())}.</li>` : '') +
        `<li>Pitch well and the next review can send you right back up.</li></ul>`;
    } else if (p.kind === 'season') {
      const po = p.champion ? '<b style="color:var(--good)">Champions!</b>' : p.playoffs === 'final' ? 'Lost in the Championship Series.' : p.playoffs === 'semis' ? 'Out in the playoffs.' : 'Missed the playoffs.';
      html = `<div class="dk">Year ${p.year} in the books</div><div class="dr">${p.sv} saves${p.hld ? `, ${p.hld} holds` : ''}</div><div class="muted">${p.bs} blown · ${esc(p.level)}${p.role ? ' · ' + esc(C.Bullpen.roleName(p.role).toLowerCase()) : ''}</div>` +
        `<ul class="pop-list">` +
        `<li><b style="color:${col}">${esc(p.team)}</b>: ${p.w}-${p.l}, ${C.ordinal(p.place)} of ${p.teams} in the ${esc(p.conf || '')}. ${po}</li>` +
        (p.allStar ? `<li>All-Star this year.</li>` : '') +
        (p.award === 1 ? `<li><b style="color:var(--good)">Reliever of the Year!</b></li>` : p.award && p.award <= 3 ? `<li>${C.ordinal(p.award)} in Reliever of the Year voting.</li>` : '') +
        (p.contract ? `<li>Contract: ${esc(p.contract.kind)}, ${fmt(p.contract.salary)} a year.</li>` : '') +
        `<li>Fans ${p.rep.fans} · Media ${p.rep.media} · Teammates ${p.rep.chem}</li>` +
        `<li>You're ${p.age} now.${p.pending === 'arb' ? ' Arbitration is up next.' : p.pending === 'fa' ? ' Free agency is up next.' : p.pending === 'retire' ? ' Time to think about retirement.' : ''}</li>` +
        `</ul>` +
        (p.goals && p.goals.length ? `<div class="card-label" style="margin-top:10px">Season goals</div><ul class="pop-list goals">${p.goals.map((g) => `<li class="${g.ok ? 'ok' : 'miss'}">${g.ok ? '✓' : '✗'} ${esc(g.text)}</li>`).join('')}</ul>` : '') +
        (p.news && p.news.length ? `<div class="card-label" style="margin-top:10px">Around the league</div><ul class="pop-list news">${p.news.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '');
    }
    html += `<div class="modal-buttons"><button class="btn primary" id="pop-ok">${c.popups.length > 1 ? 'Next' : 'Continue'}</button></div>`;
    $('pop-card').innerHTML = html;
    $('pop-card').style.borderTopColor = col;
    $('pop-modal').classList.add('show');
    $('pop-ok').addEventListener('click', () => {
      c.popups.shift();
      saveCareer();
      $('pop-modal').classList.remove('show');
      renderHub();
    });
  }

  function draftLine(d) {
    return d.intl ? `Signed as an international free agent by ${esc(d.org)}` : `Drafted round ${d.round} (#${d.overall}) by ${esc(d.org)}`;
  }
  function showDraft(d) {
    if (d.intl) {
      $('draft-card').innerHTML =
        `<div class="dk">Signing day</div>` +
        `<div class="dr">International free agent</div>` +
        `<div class="dt" style="margin-top:12px">The <b style="color:${d.org.color}">${esc(d.org.name)}</b> sign ${esc(career.pitcher.name)}.</div>` +
        `<p>A minor league contract at age ${d.age}, no signing bonus. You report to the ${esc(d.startTeam.name)}, the ${esc(d.org.name)} ${esc(C.CAREER_LEVELS.find((l) => l.id === d.startLevel).name.toLowerCase())} club.</p>` +
        `<div class="modal-buttons"><button class="btn primary" id="draft-ok">Let's go</button></div>`;
      $('draft-modal').classList.add('show');
      $('draft-ok').addEventListener('click', () => { $('draft-modal').classList.remove('show'); renderHub(); });
      return;
    }
    $('draft-card').innerHTML =
      `<div class="dk">Draft day</div>` +
      `<div class="dr">Round ${d.round}, pick ${d.pick}</div>` +
      `<div class="muted">#${d.overall} overall</div>` +
      `<div class="dt" style="margin-top:12px">The <b style="color:${d.org.color}">${esc(d.org.name)}</b> select ${esc(career.pitcher.name)}.</div>` +
      `<p>Taken ${esc(d.from)} at age ${d.age}. You sign for ${esc(d.bonus)} and report to the ${esc(d.startTeam.name)}, the ${esc(d.org.name)} ${esc(C.CAREER_LEVELS.find((l) => l.id === d.startLevel).name.toLowerCase())} club.</p>` +
      `<div class="modal-buttons"><button class="btn primary" id="draft-ok">Let's go</button></div>`;
    $('draft-modal').classList.add('show');
    $('draft-ok').addEventListener('click', () => { $('draft-modal').classList.remove('show'); renderHub(); });
  }

  /* ---------- your look ---------- */

  // A head-and-shoulders portrait from your look settings
  function avatarSvg(look, color, size) {
    const L = Object.assign({}, C.DEFAULT_LOOK, look || {});
    const col = color || '#3bc9db';
    const w = { lean: 30, average: 36, big: 44 }[L.build] || 36;
    let back = '', front = '';
    if (L.hair === 'long') back += `<path d="M38 44 Q34 78 42 92 L78 92 Q86 78 82 44 Z" fill="${L.hairColor}"/>`;
    if (L.hair === 'mullet') back += `<path d="M40 50 Q38 74 46 84 L74 84 Q82 74 80 50 Z" fill="${L.hairColor}"/>`;
    if (L.hair === 'short' || L.hair === 'long' || L.hair === 'mullet') back += `<ellipse cx="60" cy="50" rx="23" ry="21" fill="${L.hairColor}"/>`;
    if (L.hair === 'buzz') back += `<ellipse cx="60" cy="49" rx="21.5" ry="19" fill="${L.hairColor}"/>`;
    if (L.facial === 'beard') front += `<path d="M41 58 Q42 84 60 88 Q78 84 79 58 Q76 70 60 72 Q44 70 41 58 Z" fill="${L.hairColor}"/>`;
    if (L.facial === 'stubble') front += `<path d="M41 58 Q42 84 60 88 Q78 84 79 58 Q76 70 60 72 Q44 70 41 58 Z" fill="${L.hairColor}" opacity=".35"/>`;
    if (L.facial === 'mustache' || L.facial === 'beard') front += `<path d="M51 68 Q60 63 69 68 Q60 66 51 68 Z" fill="${L.hairColor}" stroke="${L.hairColor}" stroke-width="2.5"/>`;
    if (L.facial === 'goatee') front += `<ellipse cx="60" cy="81" rx="6" ry="6.5" fill="${L.hairColor}"/>`;
    return `<svg class="avatar" viewBox="0 0 120 120" width="${size || 96}" height="${size || 96}" role="img" aria-label="Your pitcher">
      <circle cx="60" cy="60" r="58" fill="${col}" opacity=".18"/>
      <path d="M${60 - w - 10} 120 Q${60 - w - 6} 96 ${60 - w + 8} 94 L${60 + w - 8} 94 Q${60 + w + 6} 96 ${60 + w + 10} 120 Z" fill="#f3f3ee"/>
      <path d="M50 94 L60 104 L70 94" fill="none" stroke="${col}" stroke-width="3"/>
      <rect x="53" y="76" width="14" height="20" rx="5" fill="${L.skin}"/>
      ${back}
      <ellipse cx="60" cy="60" rx="20" ry="23" fill="${L.skin}"/>
      <circle cx="52" cy="58" r="2.2" fill="#1a1a1a"/><circle cx="68" cy="58" r="2.2" fill="#1a1a1a"/>
      <path d="M54 75 Q60 78 66 75" stroke="#5a2e20" stroke-width="1.6" fill="none" opacity=".7"/>
      ${front}
      <path d="M38 47 Q40 26 60 25 Q80 26 82 47 Z" fill="${col}"/>
      <path d="M40 46 Q60 41 86 49 Q74 52 40 49 Z" fill="${col}" opacity=".85"/>
    </svg>`;
  }

  // Pickers for look and delivery. state = { look, delivery }; calls onChange after each pick.
  function lookEditor(box, state, color, onChange) {
    const O = C.LOOK_OPTIONS;
    const draw = () => {
      const p3 = C.Field3D && C.Field3D.portrait;
      let html = `<div class="look-wrap"><div class="look-preview">${avatarSvg(state.look, color, 120)}` +
        (p3 ? `<div class="look-3d"><canvas class="l3-face" width="150" height="150"></canvas><canvas class="l3-body" width="150" height="230"></canvas><small class="muted">How you look in 3D</small></div>` : '') +
        `</div><div class="look-opts">`;
      for (const k in O) {
        const o = O[k];
        html += `<div class="look-row"><span>${o.label}</span><div class="look-choices">` + o.values.map((v, i) =>
          o.names
            ? `<button class="chip${state.look[k] === v ? ' on' : ''}" data-k="${k}" data-v="${v}">${esc(o.names[i])}</button>`
            : `<button class="swatch${state.look[k] === v ? ' on' : ''}" data-k="${k}" data-v="${v}" style="background:${v}" aria-label="${o.label} ${i + 1}"></button>`).join('') + `</div></div>`;
      }
      // the submarine delivery is the submariner's alone, and he can't use any other
      const lock = C.ARCHETYPES[state.archetype] && C.ARCHETYPES[state.archetype].delivery;
      const dels = lock ? [lock] : Object.keys(C.DELIVERIES).filter((d) => !C.DELIVERIES[d].only);
      if (!dels.includes(state.delivery)) state.delivery = dels[0];
      html += `<div class="look-row"><span>Delivery</span><div class="look-choices">` + dels.map((d) =>
        `<button class="chip${state.delivery === d ? ' on' : ''}" data-d="${d}" title="${esc(C.DELIVERIES[d].desc)}">${esc(C.DELIVERIES[d].label)}</button>`).join('') +
        `</div></div><div class="muted look-note">${esc(C.DELIVERIES[state.delivery].desc)} Your delivery and look show on the mound in 3D. They don't change your ratings.</div></div></div>`;
      box.innerHTML = html;
      if (p3) { try { C.Field3D.portrait(box.querySelector('.l3-face'), box.querySelector('.l3-body'), state.look, color); } catch (e) { const d = box.querySelector('.look-3d'); if (d) d.remove(); } }
      box.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => { state.look[b.dataset.k] = b.dataset.v; draw(); if (onChange) onChange(); }));
      box.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => { state.delivery = b.dataset.d; draw(); if (onChange) onChange(); }));
    };
    draw();
  }

  /* ---------- standings and rosters ---------- */

  // the games your team played without a save chance since your last outing
  // tooltip text for one side of a perk track
  function perkTip(id, side) {
    const P = C.PERKS[id];
    if (!P) return '';
    return `data-tip-title="${esc(side === 'good' ? P.good : P.bad)} (${side === 'good' ? 'perk' : 'weakness'})" data-tip="${esc((side === 'good' ? P.goodDesc : P.badDesc) + ' Comes and goes with: ' + P.how.toLowerCase() + '. The other side of this track is ' + (side === 'good' ? P.bad : P.good) + '.')}"`;
  }

  // earned perks, weaknesses and what's trending
  function perksHtml(c) {
    const T = c.perkTrack || {}, S = c.perkState || {};
    const chip = (cls, name, desc, id, side) => `<span class="perk ${cls}" ${perkTip(id, side)}><b>${esc(name)}</b><small>${esc(desc)}</small></span>`;
    let good = '', bad = '', trend = '';
    for (const k in C.PERKS) {
      const P = C.PERKS[k], v = T[k] || 0;
      if (S[k] === 'good') good += chip('good', P.good, P.goodDesc + (v < C.PERK_EARN ? ' (slipping)' : ''), k, 'good');
      else if (S[k] === 'bad') bad += chip('bad', P.bad, P.badDesc, k, 'bad');
      else if (v >= 40) trend += chip('trend', '↗ ' + P.good, 'Trending: ' + P.how.toLowerCase(), k, 'good');
      else if (v <= -40) trend += chip('trend bad', '↘ ' + P.bad, 'Warning: ' + P.how.toLowerCase(), k, 'bad');
    }
    if (!good && !bad && !trend) return `<div class="perks"><div class="muted" style="font-size:12px">No perks yet. They're earned (and lost) by how you pitch.</div></div>`;
    return `<div class="perks">${good}${bad}${trend}</div><div class="muted" style="font-size:12px;margin-top:4px">Perks come and go with how you pitch over your last 10 to 15 outings.</div>`;
  }

  // a warning when your stuff isn't good enough for this level yet
  function overHtml(c, n) {
    if (!n.levelBar) return '';
    const p = C.Career.gamePitcher(c);
    const over = C.overmatch(p, n.levelBar);
    if (!over) return '';
    return `<div class="ec-news bad" style="font-size:12px">Overmatched: hitters at this level are ahead of your stuff, so they'll hit you harder than usual (stuff ${Math.round(C.talent(p))}, this level expects ${n.levelBar}). Train velocity, control, movement and your pitches to close the gap.</div>`;
  }

  // how fresh your arm is going into the next game
  function armHtml(c) {
    if (C.Career.level(c).rounds) return ''; // high school and college: always fresh
    const e = Math.round(C.Career.energy(c));
    const col = e >= 85 ? 'var(--good)' : e >= 60 ? 'var(--warn)' : 'var(--bad)';
    const lost = Math.round((100 - e) * C.ARM.staminaPerEnergy);
    const ng = c.nag && c.nag.games > 0 && !(c.il > 0)
      ? `<div class="ec-news bad" style="font-size:12px">Still feeling ${esc(c.nag.label)}: ${['velocity', 'control', 'stamina', 'composure'].filter((k) => c.nag[k]).map((k) => `${C.attrLabel(k)} ${c.nag[k]}${k === 'velocity' ? ' mph' : ''}`).join(', ')} for ${c.nag.games === 1 ? 'one more game' : `${c.nag.games} more games`} on the schedule, pitched or not.</div>` : '';
    return ng + `<div class="arm-row"><div class="bar-label"><span>Arm energy</span><span>${e}%</span></div>` +
      `<div class="bar"><div class="bar-fill" style="width:${e}%;background:${col}"></div></div>` +
      `<small class="muted">${e >= 100 ? 'Fresh.' : `Not fully recovered: −${lost} stamina today` + (e < 85 && !C.Career.level(c).rounds ? ', and a higher injury risk' : '') + '. An ice bath on the off day gets you back to 100%.'}</small></div>`;
  }

  const EXPECT = { 3: 'win the national title', 2: 'reach the national championship game', 1: 'win a tournament game' };
  function collegeText(c) {
    const sch = c.school || { tier: 'mid', name: c.team.name };
    const tier = C.COLLEGE_TIERS[sch.tier];
    return `<div class="muted">Year ${c.colYears || 1} of up to ${C.COLLEGE_MAX_YEARS} at ${esc(sch.name)} <span class="tier-tag" style="--tc:${tier.color}">${esc(tier.label)}</span>. ` +
      `Expectations: ${EXPECT[tier.expect]}. Beat them and your draft stock goes up; fall short and it drops. Draft stock so far: <b>${(c.stock || 0) >= 0 ? '+' : ''}${c.stock || 0}</b>.</div>`;
  }
  function projText(pr) {
    return `Scouts project you in round ${pr.lo === pr.hi ? pr.lo : pr.lo + '-' + pr.hi} (round ${pr.round} pays about ${C.Career.money(Math.round(pr.bonus / 1000) * 1000)}).`;
  }

  // a choice that has to be made before the next game: draft or college, arbitration, free agency
  function renderDecision(c) {
    const p = c.pending;
    const M = C.Career.money;
    let html = '';
    if (p.type === 'intl') {
      const rk = C.CAREER_LEVELS.find((l) => l.id === C.INTL.startLevel);
      html = `<div class="card-label">International signing</div><div class="nc-vs">Pick your club</div>` +
        `<div class="nc-sit">You're ${c.age} and skipping the high school route. ${p.offers.length} clubs offered a minor league contract. There's no signing bonus: you start in ${esc(rk.name.toLowerCase())} on ${M(C.MONEY.pay[C.INTL.startLevel] || 0)} an outing and earn the rest.</div><div class="dec-opts">` +
        p.offers.map((o, i) => `<div class="dec-opt"><div class="do-head"><b><i class="team-dot" style="background:${o.color}"></i>${esc(o.org)}</b>${o.conf ? `<span class="muted">${esc(o.conf)}</span>` : ''}</div>` +
          `<small>Minor league deal, no bonus. Report to the ${esc(o.rookie)} (${esc(rk.name)}).</small><button class="btn${i === 0 ? ' primary' : ''}" data-dec="${i}">Sign</button></div>`).join('') + `</div>`;
    } else if (p.type === 'hs') {
      html = `<div class="card-label">Decision time</div><div class="nc-vs">Draft or college?</div>` +
        `<div class="nc-sit">High school is over and you're 18. ${projText(p.proj)} Or pick a college: it adds a year of growth and a tournament with scouts watching, and you can declare after any year.</div>` +
        `<div class="dec-opts"><div class="dec-opt"><div class="do-head"><b>Enter the draft</b><span class="tier-tag" style="--tc:#51cf66">Age 18</span></div>` +
        `<small>Go pro now. Young draftees develop fastest in the minors, but high school arms usually go in later rounds.</small><button class="btn primary" data-dec="draft">Enter the draft</button></div>` +
        p.schools.map((sc, i) => { const t = C.COLLEGE_TIERS[sc.tier]; return `<div class="dec-opt"><div class="do-head"><b>${esc(sc.name)}</b><span class="tier-tag" style="--tc:${t.color}">${esc(t.label)}</span></div>` +
          `<small>${esc(t.desc)} Expected to ${EXPECT[t.expect]}. NIL: ${C.Career.money(Math.round(C.MONEY.pay.COL * t.nil))} a game.</small><button class="btn" data-dec="${i}">Commit</button></div>`; }).join('') + `</div>`;
    } else if (p.type === 'col') {
      const g = C.COLLEGE_GROWTH;
      html = `<div class="card-label">Decision time</div><div class="nc-vs">Declare or go back?</div>` +
        `<div class="nc-sit">Year ${p.year} at ${esc(c.school ? c.school.name : c.team.name)} is done. You're ${c.age}. Draft stock: <b>${c.stock >= 0 ? '+' : ''}${c.stock}</b>. ${projText(p.proj)}</div>` +
        `<div class="dec-opts"><div class="dec-opt"><div class="do-head"><b>Declare for the draft</b></div><small>Turn pro now.</small><button class="btn primary" data-dec="draft">Declare</button></div>` +
        `<div class="dec-opt"><div class="do-head"><b>Return for year ${p.year + 1}</b><span class="muted">${C.COLLEGE_MAX_YEARS - p.year} left</span></div>` +
        `<small>Another tournament run, with more off days to train at college prices. But scouts like younger players, and a bad year drops your stock.</small><button class="btn" data-dec="return">Go back</button></div>` +
        `<div class="dec-opt"><div class="do-head"><b>Enter the transfer portal</b><span class="muted">no way back</span></div>` +
        `<small>See which schools want you. Good stock and college numbers can land a bigger program and a bigger NIL deal. Moving costs ${C.TRANSFER.stock} draft stock, you start over with new teammates, and you can't return to ${esc(c.school ? c.school.name : c.team.name)}.</small><button class="btn" data-dec="portal">Enter the portal</button></div></div>`;
    } else if (p.type === 'portal') {
      html = `<div class="card-label">Transfer portal</div><div class="nc-vs">Pick your new school</div>` +
        `<div class="nc-sit">You're in the portal after year ${p.year} at ${esc(p.from)}. These programs made offers. Draft stock: <b>${c.stock >= 0 ? '+' : ''}${c.stock}</b> (−${C.TRANSFER.stock} when you move).</div><div class="dec-opts">` +
        p.schools.map((sc, i) => { const t = C.COLLEGE_TIERS[sc.tier]; return `<div class="dec-opt"><div class="do-head"><b>${esc(sc.name)}</b><span class="tier-tag" style="--tc:${t.color}">${esc(t.label)}</span></div>` +
          `<small>${esc(t.desc)} Expected to ${EXPECT[t.expect]}. NIL: ${C.Career.money(Math.round(C.MONEY.pay.COL * t.nil))} a game.</small><button class="btn${i === 0 ? ' primary' : ''}" data-dec="${i}">Transfer</button></div>`; }).join('') + `</div>`;
    } else if (p.type === 'arb') {
      const pdy = (v) => M(Math.round(v / C.MONEY.seasonGames));
      html = `<div class="card-label">Salary arbitration · year ${p.yr}</div><div class="nc-vs">The club offers ${M(p.offer)}</div>` +
        `<div class="nc-sit">Take it, or file your own number and go to a hearing. The panel picks whichever number (yours or the club's) is closer to what they think you're worth. Ask too much and you get the club's offer.</div>` +
        `<div class="dec-opts"><div class="dec-opt"><div class="do-head"><b>Accept ${M(p.offer)}</b></div><small>No risk. One year, ${pdy(p.offer)} a day.</small><button class="btn primary" data-dec="accept">Accept</button></div>` +
        p.asks.map((a, i) => `<div class="dec-opt"><div class="do-head"><b>File at ${M(a)}</b></div><small>${pdy(a)} a day. ${i ? 'A bold ask. Big raise if you win, but more likely to lose.' : 'A fair ask. Good odds at the hearing.'}</small><button class="btn" data-dec="${i}">Go to a hearing</button></div>`).join('') + `</div>`;
    } else if (p.type === 'fa') {
      html = `<div class="card-label">Free agency</div><div class="nc-vs">Pick your next club</div>` +
        `<div class="nc-sit">Six years of service: you're a free agent. Clubs have made offers. A no-trade clause means you can't be dealt.</div><div class="dec-opts">` +
        p.offers.map((o, i) => `<div class="dec-opt"><div class="do-head"><b><i class="team-dot" style="background:${o.team.color}"></i>${esc(o.team.name)}</b>${o.current ? '<span class="tier-tag" style="--tc:#3bc9db">Your club</span>' : ''}</div>` +
          `<small>${o.years} year${o.years === 1 ? '' : 's'}, ${M(o.salary)} a year, ${M(Math.round(o.salary / C.MONEY.seasonGames))} a day (${M(o.salary * o.years)} total)${o.noTrade ? ' · no-trade clause' : ''} · ${esc(o.team.conf || '')}</small><button class="btn${i === 0 ? ' primary' : ''}" data-dec="${i}">Sign</button></div>`).join('') + `</div>`;
    }
    if (p.type === 'story') {
      html = `<div class="card-label">${esc(p.kicker || 'Your story')}</div><div class="nc-vs">${esc(p.title)}</div>` +
        `<div class="nc-sit story-text">${esc(p.text)}</div><div class="dec-opts">` +
        p.choices.map((ch, i) => `<div class="dec-opt"><div class="do-head"><b>${esc(ch.label)}</b></div>${ch.sub ? `<small>${esc(ch.sub)}</small>` : ''}<button class="btn${i === 0 ? ' primary' : ''}" data-dec="${i}">Choose</button></div>`).join('') + `</div>`;
    }
    if (p.type === 'retire') {
      const h = p.hof;
      html = `<div class="card-label">${p.farewell ? 'Farewell tour' : p.released ? 'Released' : p.forced ? 'No offers' : 'Decision time'}</div><div class="nc-vs">${p.forced ? 'Time to hang them up' : 'Keep going or retire?'}</div>` +
        `<div class="nc-sit">${p.farewell ? `You're ${c.age}, and you said this was the last one. Every park said goodbye.` : p.released ? `You're ${c.age}. After ${c.lowYears} seasons in Rookie ball and Single-A, the club let you go, and nobody else called.` : p.old ? `You're ${c.age}. Nobody pitches forever.` : p.forced ? `You're ${c.age}, and no club made an offer this winter.` : `You're ${c.age}. Your arm isn't what it was, and it'll keep slipping every year from here.`} ` +
        `If you retired today, the Hall of Fame vote would come in around <b>${h.pct}%</b> (75% gets you in)${h.strikes ? '. Your failed drug tests are costing you votes' : ''}.</div>` +
        `<div class="dec-opts"><div class="dec-opt"><div class="do-head"><b>Retire</b></div><small>End your career and face the Hall of Fame vote.</small><button class="btn primary" data-dec="retire">Retire</button></div>` +
        (p.forced ? '' : `<div class="dec-opt"><div class="do-head"><b>One more season</b></div><small>Chase more saves and records. You'll be asked again next winter.</small><button class="btn" data-dec="stay">Keep pitching</button></div>`) + `</div>`;
    } else if ((p.type === 'arb' || p.type === 'fa') && (c.age || 0) >= 33) {
      html = html.replace(/<\/div>$/, `<div class="dec-opt"><div class="do-head"><b>Retire instead</b></div><small>Hall of Fame vote if you stop now: about ${C.Career.hofVote(c).pct}%.</small><button class="btn" data-dec="retire">Retire</button></div></div>`);
    }
    const box = $('hub-next');
    box.innerHTML = html + simSummary(c);
    box.querySelectorAll('[data-dec]').forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset.dec;
      const res = C.Career.decide(c, /^\d+$/.test(v) ? Number(v) : v);
      if (!res) return;
      decisionNote = res.draft ? null : res.text;
      c.lastSim = null;
      saveCareer();
      renderHub();
      window.scrollTo(0, 0);
      if (res.draft) showDraft(res.draft);
    }));
  }

  // the World Baseball Championship ended without you on the mound: say so once
  function wbcNoteHtml(c) {
    if (!c.wbcNote) return '';
    const t = c.wbcNote;
    c.wbcNote = null;
    return `<div class="ec-news${/win the/.test(t) ? '' : ' bad'}">${esc(t)}</div>`;
  }
  function wbcBracket(c) {
    const W = c.wbc;
    if (!W) return '';
    const ct = C.country(W.country);
    return `<div class="bracket wbc-bracket"><b>${esc(ct.name)} ${starsTxt(ct.stars)}</b>` + C.WBC.rounds.map((r, i) => `<span class="${i < W.g ? 'done' : i === W.g ? 'cur' : ''}">${esc(r.replace('Pool game ', 'P'))}</span>`).join('<i>›</i>') +
      `<small class="muted">Pool record ${Math.min(W.w, C.WBC.poolGames)}-${Math.min(W.l, C.WBC.poolGames)} (win ${C.WBC.poolWins} of ${C.WBC.poolGames} to reach the knockouts). No pay for national-team games.</small></div>`;
  }

  function simSummary(c) {
    const ls = c.lastSim;
    if (!ls || (!ls.games.length && !ls.ends.length && !ls.trade && !ls.allStar)) return '';
    let html = '';
    ls.ends.forEach((e) => {
      const po = { champion: ' Won the championship!', final: ' Lost in the Championship Series.', semis: ' Out in the playoffs.', missed: ' Missed the playoffs.' }[e.playoffs] || '';
      html += `<div class="ec-news">Year ${e.year} is over: ${e.w}-${e.l}, ${C.ordinal(e.place)} of ${e.teams} in the ${esc(e.conf || '')}.${po} You had ${e.sv} saves${e.hld ? ` and ${e.hld} holds` : ''}.` +
        (e.growth && Object.keys(e.growth).length ? ` Age ${c.age}: ${Object.keys(e.growth).map((k) => `${k === 'pitches' ? 'every pitch' : C.attrLabel(k)} ${e.growth[k] > 0 ? '+' : ''}${e.growth[k]}`).join(', ')}.` : '') +
        (e.contract && !/arbitration|free agency/.test(e.contract.kind) ? ` Contract (${esc(e.contract.kind)}): ${C.Career.money(e.contract.salary)} a year.` : '') + `</div>`;
      if (e.awards) {
        const a = e.awards;
        html += `<div class="ec-news${a.place === 1 ? '' : ' plain'}">Reliever of the Year: ` + a.rely.map((x, i) => `${i + 1}. ${esc(x.name)} (${esc(x.team)}, ${x.sv} SV, ${x.era} ERA)${x.me ? ' ← you' : ''}`).join(' · ') +
          (a.place > 3 ? ` · You finished ${C.ordinal(a.place)}.` : '') + `</div>`;
      }
      if (e.contract && e.contract.trade) html += `<div class="ec-news">${esc(e.contract.trade.text)}</div>`;
    });
    if (ls.allStar) html += `<div class="ec-news${ls.allStar.made ? '' : ' plain'}">All-Star break. ${ls.allStar.made ? "You're an All-Star!" : 'Your conference picked ' + ls.allStar.picks.map((x) => `${esc(x.name)} (${x.sv} SV)`).join(' and ') + '.'}</div>`;
    if (ls.trade) html += `<div class="ec-news">${esc(ls.trade.text)}</div>`;
    const g = ls.games.slice(-8);
    if (g.length) html += `<div class="sim-games"><small>Since your last outing (the manager didn't call you):</small>` +
      g.map((x) => `<span class="${x.won ? 'w' : 'l'}">${x.won ? 'W' : 'L'} ${x.score[0]}-${x.score[1]} ${esc(x.opp)}${x.note ? ' *' : ''}</span>`).join('') +
      (ls.games.length > 8 ? `<small>+${ls.games.length - 8} more</small>` : '') + `</div>`;
    return html;
  }

  function renderStandings() {
    const box = $('hub-standings');
    const lvNow = C.Career.level(career);
    if (lvNow.rounds) {
      // amateur ball is a tournament; the league table starts once you turn pro
      box.style.display = '';
      box.innerHTML = `<div class="card-label">Standings</div><div class="muted">${lvNow.id === 'HS' ? 'High school is one title-game start a year' : 'College is a three-round tournament'}, so there's no league table yet. Standings start when you're drafted and your first 60-game pro season begins.</div>`;
      return;
    }
    // careers saved before seasons existed get their league here
    const sea = C.Career.ensureSeason(career);
    if (!sea || !sea.teams) { box.style.display = 'none'; return; }
    box.style.display = '';
    const lv = C.Career.level(career);
    const mine = (sea.teams.find((t) => t.me) || {}).conf;
    const confs = C.CONFERENCES.slice().sort((x, y) => (x === mine ? -1 : y === mine ? 1 : 0));
    const divOf = (t) => C.Bullpen.division(career, t);
    const table = (conf) => C.Career.standings(sea, conf).map((t, i) =>
      `<tr class="${t.me ? 'me clickable' : 'clickable'}" data-team="${esc(t.name)}">` +
      `<td>${i + 1}</td><td class="tn"><i style="background:${t.color}"></i>${esc(t.name)}${t.me ? ' <small>(you)</small>' : ''}${divOf(t) ? ` <small class="muted">${esc(divOf(t))}</small>` : ''}</td>` +
      `<td><span class="ovr">${C.Career.teamOvr(t)}</span></td><td>${t.w}</td><td>${t.l}</td><td>${t.w + t.l ? (t.w / (t.w + t.l)).toFixed(3).replace(/^0/, '') : '-'}</td><td>${t.gb ? t.gb.toFixed(1).replace(/\.0$/, '') : '-'}</td></tr>`).join('');
    box.innerHTML = `<div class="card-label">${esc(lv.name)} standings · Year ${sea.year} · ${sea.post ? 'Playoffs' : `Game ${Math.min(sea.day + 1, C.MONEY.seasonGames)} of ${C.MONEY.seasonGames}`}</div>` + bracketHtml(sea) +
      confs.map((cf) => `<div class="conf-name">${esc(cf)} Conference</div><div class="table-scroll"><table class="standings"><tr><th></th><th>Team</th><th title="Team strength">OVR</th><th>W</th><th>L</th><th>PCT</th><th>GB</th></tr>${table(cf)}</table></div>`).join('') +
      `<div class="muted" style="font-size:12px;margin-top:6px">${standingsNote(sea)} OVR is team strength. Tap any team, yours included, to see its roster.</div>` +
      `<button class="btn small" id="my-roster" style="margin-top:8px">My team's roster</button>`;
    $('my-roster').addEventListener('click', openMyRoster);
    box.querySelectorAll('[data-team]').forEach((r) => r.addEventListener('click', () => openRoster(r.dataset.team)));
  }

  function standingsNote(sea) {
    const n = sea.teams.length, F = C.PLAYOFFS[n] || C.PLAYOFFS[12];
    if (!F.divWinners) return `${n} clubs, two conferences of ${n / 2}. The top ${F.perConf} in each conference make the playoffs.`;
    return `${n} clubs, two conferences of ${n / 2} in three divisions. ${F.perConf} per conference make the playoffs: the division winners plus the best records${F.byes ? `, and the top ${F.byes} seeds skip the wild card round` : ''}.`;
  }
  // the playoff picture, round by round
  function bracketHtml(sea) {
    if (!sea.post) return '';
    const me = C.Career.myName(sea);
    const ab = (n) => (sea.teams.find((t) => t.name === n) || { abbr: n }).abbr;
    const line = (x) => {
      const w = C.Career.seriesWinner(x);
      const tm = (n, i) => `<span class="${w === n ? 'win' : w ? 'out' : ''}${n === me ? ' me' : ''}">${esc(ab(n))} ${x.wins[i]}</span>`;
      return `<div class="br-series"><small>${esc(x.name)} · best of ${x.need * 2 - 1}</small><div>${tm(x.a, 0)}<i>vs</i>${tm(x.b, 1)}</div></div>`;
    };
    const P = sea.post;
    return `<div class="bracket-po">` + P.rounds.map((r) => r.map(line).join('')).join('') +
      (P.done ? `<div class="br-champ">${esc(P.champion)} win the championship${P.champion === me ? '. That\'s you!' : '.'}</div>` : '') +
      (!P.made ? `<div class="muted" style="font-size:12px">Your team missed the playoffs.</div>` : '') + `</div>`;
  }

  function openRoster(name) {
    const t = career.season.teams.find((x) => x.name === name);
    const table = C.Career.standings(career.season, t.conf);
    const row = table.find((x) => x.name === name);
    const lineup = C.Career.rosterFor(career, t);
    const seen = career.scout || {};
    if (t.me) return openMyTeam(t, table, row, lineup);
    let html = `<h2 style="margin-bottom:2px"><i class="team-dot" style="background:${t.color}"></i>${esc(t.name)}</h2>` +
      `<div class="muted" style="margin-bottom:10px">OVR ${C.Career.teamOvr(t)} · ${row.w}-${row.l} · ${C.ordinal(table.indexOf(row) + 1)} in the ${esc(t.conf || '')}${t.org ? ' · ' + esc(t.org) + ' farm club' : ''}</div><div class="roster">`;
    lineup.forEach((b) => {
      const rep = C.scoutReport(b, seen);
      const grid = [0, 1, 2].map((r) => [2, 1, 0].map((c) => { const v = rep.zones[r * 3 + c]; return `<i class="${v == null ? 'unk' : v > 0 ? 'hot' : v < 0 ? 'cold' : 'meh'}"></i>`; }).join('')).join('');
      const rr = C.relativeRatings(b);
      html += `<div class="ro-row"><div class="ro-main"><div class="ro-name"><b>${b.slot}.</b> ${plName(b.name, b.pid)} <span class="muted">${b.pos} · ${b.bats}${b.age ? ' · ' + b.age : ''}</span></div>` +
        `<div class="ro-stats">${b.avg.toFixed(3).replace(/^0/, '')} AVG · ${b.hr} HR · ${b.ops.toFixed(3).replace(/^0/, '')} OPS</div>` +
        `<div class="ro-tags">${rep.tags.map((x) => `<span class="tag st-${x.kind}">${esc(x.text)}</span>`).join('')}` +
        (rep.attrKnown ? `<span class="ro-attr">CON ${rr.contact} · POW ${rr.power} · EYE ${rr.eye} · SPD ${rr.speed}</span>` : `<span class="muted ro-left">${rep.hidden} unknown</span>`) + `</div></div>` +
        `<div class="sc-grid small">${grid}</div></div>`;
    });
    html += `</div><div class="muted" style="font-size:12px;margin-top:8px">Pitch to these hitters to learn their zones and habits, or scout one on an off day before you face them.</div>`;
    $('roster-body').innerHTML = html;
    $('roster-modal').classList.add('show');
  }
  $('btn-roster-close').addEventListener('click', () => $('roster-modal').classList.remove('show'));

  /* ---------- a player's career card (the living league, people.js) ---------- */
  // a name you can tap for his career, when he's a real person in the league
  function plName(name, pid) {
    if (!pid || !career || !C.People || !C.People.get(career, pid)) return esc(name);
    return `<a class="pl-link" data-pid="${String(pid).replace(/^p/, '')}">${esc(name)}</a>`;
  }
  function openPlayer(pid) {
    const d = C.People.card(career, pid);
    if (!d) return;
    const now = career.people.year;
    const where = d.retired ? `${d.why === 'released' ? 'Released' : 'Retired'} at ${d.age - (now - d.retired)}` : `${esc(d.team)} · ${esc(d.level)}`;
    let html = `<h2 style="margin-bottom:2px">${esc(d.name)}</h2>` +
      `<div class="muted" style="margin-bottom:8px">${esc(d.pos)} · ${d.kind === 'h' ? 'bats' : 'throws'} ${esc(d.hand)} · age ${d.age}${d.retired ? '' : ''} · ${where}</div>` +
      (d.known ? `<div class="ec-news plain" style="margin-bottom:8px">${esc(d.known[0].toUpperCase() + d.known.slice(1))}.</div>` : '') +
      (d.vs && d.vs.pa ? `<div class="muted" style="font-size:12px;margin-bottom:8px">Against you: ${d.vs.pa} PA, ${d.vs.h} H, ${d.vs.hr} HR, ${d.vs.k} K, ${d.vs.bb} BB</div>` : '') +
      (d.saves ? `<div class="muted" style="font-size:12px;margin-bottom:8px">${d.saves} career saves in the Pro League</div>` : '');
    if (d.rows.length) {
      html += `<div class="card-label">Year by year</div><div style="overflow-x:auto"><table class="career-stats yby"><tr><th>Age</th><th>Team</th><th>Lvl</th>${d.cols.map((c) => `<th>${c}</th>`).join('')}</tr>` +
        d.rows.map((r) => `<tr><td>${d.age - (now - r.yr)}</td><td>${esc(r.team)}</td><td>${esc(r.lv)}</td><td>${r.a}</td><td>${r.b}</td><td>${r.c}</td></tr>`).join('') + `</table></div>`;
    } else html += `<div class="muted" style="font-size:13px">No pro seasons on record yet.</div>`;
    if (d.drafted && !d.retired) html += `<div class="muted" style="font-size:12px;margin-top:8px">Drafted at ${d.age - (now - d.drafted) }.</div>`;
    $('player-body').innerHTML = html;
    $('player-modal').classList.add('show');
  }
  $('btn-player-close').addEventListener('click', () => $('player-modal').classList.remove('show'));
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('.pl-link');
    if (!a) return;
    e.preventDefault();
    openPlayer(a.dataset.pid);
  });

  // Your own club: the lineup behind you, the pitching staff, and you at the back of the bullpen
  function openMyTeam(t, table, row, lineup) {
    const c = career;
    const lv = C.Career.level(c);
    const st = c.stats[lv.id] || { g: 0, sv: 0, bs: 0, w: 0, l: 0, outs: 0, h: 0, r: 0, bb: 0, k: 0 };
    const rng = C.makeRng([...t.name].reduce((a, ch) => a * 31 + ch.charCodeAt(0), c.seed) >>> 0);
    const nm = () => C.NAMES.first[Math.floor(rng() * C.NAMES.first.length)] + ' ' + C.NAMES.last[Math.floor(rng() * C.NAMES.last.length)];
    const g = Math.max(1, (c.season && c.season.day) || 1);
    const staff = [];
    const rot = C.Bullpen.rotation(c, t);
    for (let i = 1; i <= 5; i++) { const sp = rot[i - 1] || {}; staff.push({ role: 'SP' + i, name: sp.name || nm(), pid: sp.pid, t: sp.th || (rng() < 0.75 ? 'R' : 'L'), era: (3.1 + rng() * 2.2 + i * 0.12).toFixed(2), line: `${Math.max(0, Math.round(g / 5 * (0.45 + rng() * 0.2)))}-${Math.max(0, Math.round(g / 5 * (0.3 + rng() * 0.2)))}` }); }
    const pen = C.Bullpen.pen(c);
    (pen ? pen.arms.filter((a) => !a.me) : []).forEach((a) => staff.push({ role: (C.BULLPEN.roles[a.role] || {}).short || a.role, name: a.name, pid: a.pid, age: a.age, t: (a.pid && C.People.get(c, a.pid) || {}).th || (rng() < 0.7 ? 'R' : 'L'), era: a.st.outs ? ((a.st.r * 27) / a.st.outs).toFixed(2) : '-.--', line: `${a.st.g} G${a.st.sv ? ' · ' + a.st.sv + ' SV' : ''}${a.st.hld ? ' · ' + a.st.hld + ' HLD' : ''}` }));
    let html = `<h2 style="margin-bottom:2px"><i class="team-dot" style="background:${t.color}"></i>${esc(t.name)} <small class="muted">(your team)</small></h2>` +
      `<div class="muted" style="margin-bottom:10px">OVR ${C.Career.teamOvr(t)} · ${row.w}-${row.l} · ${C.ordinal(table.indexOf(row) + 1)} in the ${esc(t.conf || '')}${t.org ? ' · ' + esc(t.org) + ' farm club' : ''}</div>` +
      `<div class="card-label">You</div><div class="ro-row me"><div class="ro-main"><div class="ro-name"><b>${esc((C.BULLPEN.roles[c.role] || C.BULLPEN.roles.CL).short)}</b> ${c.pitcher.number != null ? `#${esc(c.pitcher.number)} ` : ''}${esc(c.pitcher.name)} <span class="muted">${c.pitcher.throws}HP · you</span></div>` +
      `<div class="ro-stats">${st.g} G · ${st.sv} SV · ${st.hld || 0} HLD · ${st.bs} BS · ${C.Career.era(st)} ERA · ${st.k} K${c.season && c.season.mySv != null ? ` · this year ${c.season.mySv} SV` : ''}</div></div></div>` +
      `<div class="card-label" style="margin-top:12px">Pitching staff</div>` +
      staff.map((p) => `<div class="ro-row"><div class="ro-main"><div class="ro-name"><b>${esc(p.role)}</b> ${plName(p.name, p.pid)} <span class="muted">${p.t}HP${p.age ? ' · ' + p.age : ''}</span></div><div class="ro-stats">${p.role.startsWith('SP') ? p.line + ' W-L' : p.line} · ${p.era} ERA</div></div></div>`).join('') +
      `<div class="card-label" style="margin-top:12px">Lineup</div>`;
    lineup.forEach((b) => {
      const rr = C.relativeRatings(b);
      html += `<div class="ro-row"><div class="ro-main"><div class="ro-name"><b>${b.slot}.</b> ${plName(b.name, b.pid)} <span class="muted">${b.pos} · ${b.bats}${b.age ? ' · ' + b.age : ''}</span></div>` +
        `<div class="ro-stats">${b.avg.toFixed(3).replace(/^0/, '')} AVG · ${b.hr} HR · ${b.ops.toFixed(3).replace(/^0/, '')} OPS</div>` +
        `<div class="ro-tags"><span class="ro-attr">CON ${rr.contact} · POW ${rr.power} · EYE ${rr.eye} · SPD ${rr.speed}</span></div></div></div>`;
    });
    $('roster-body').innerHTML = html;
    $('roster-modal').classList.add('show');
  }
  function openMyRoster() {
    const sea = C.Career.ensureSeason(career);
    if (!sea || !sea.teams) return;
    const me = sea.teams.find((x) => x.me);
    if (me) openRoster(me.name);
  }

  /* ---------- player profile ---------- */

  function renderProfile() {
    const c = career;
    const p = c.pitcher;
    const lv = C.Career.level(c);
    const arch = C.ARCHETYPES[c.archetype];
    const tot = C.Career.totals(c);
    const pro = C.Career.totals(c, ['MLB']);
    const titles = (c.titles || []).map((id) => {
      const l = C.CAREER_LEVELS.find((x) => x.id === id);
      return id === 'HS' ? 'State champion' : id === 'COL' ? 'National champion' : `${l.name} champion`;
    });
    const aw = c.awards || [];
    const nAS = aw.filter((a) => a.type === 'AS').length, nROY = aw.filter((a) => a.type === 'ROY').length;
    if (nAS) titles.unshift(nAS > 1 ? `${nAS}× All-Star` : 'All-Star');
    if (nROY) titles.unshift(nROY > 1 ? `${nROY}× Reliever of the Year` : 'Reliever of the Year');
    if (c.retired && c.retired.hof.elected) titles.unshift('Hall of Famer');
    let html = `<header class="prof-head">${avatarSvg(p.look, c.team.color, 112)}<div class="prof-id">` +
      `<div class="hh-name">${p.number != null ? `<span class="jersey-no">#${esc(p.number)}</span> ` : ''}${esc(p.name)}</div>` +
      `<div class="hh-level">${esc(lv.name)} ${esc(roleWord(c))} · ${esc(c.team.name)}</div>` +
      `<div class="muted">${p.throws === 'L' ? 'Left' : 'Right'}-handed ${esc(arch ? arch.label || c.archetype : '')} · ${esc(C.DELIVERIES[p.delivery || 'three'].label)} delivery` +
      (c.draft ? ` · ${draftLine(c.draft)}` : ' · Undrafted') + `</div>` +
      (titles.length ? `<div class="prof-titles">${titles.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : '') +
      `<div class="prof-btns"><label class="prof-num">Name <input id="prof-name" type="text" maxlength="24" value="${esc(p.name)}" style="width:150px"></label><label class="prof-num">Number <input id="prof-number" type="number" min="0" max="99" inputmode="numeric" value="${esc(p.number != null ? p.number : '')}"></label><label class="prof-num">Walk-out song <select id="prof-song">${C.SONGS.map((sg, i) => `<option value="${i}" ${songOf(p) === sg ? 'selected' : ''}>${esc(sg.name)} · ${esc(sg.artist)}</option>`).join('')}</select></label><button class="btn" id="prof-song-play" title="Play it">♪</button><label class="prof-num" title="Plays on a strikeout in 3D. The bigger the moment, the bigger it gets.">Strikeout celebration <select id="prof-celeb">${Object.keys(C.CELEBS).map((k) => `<option value="${k}" ${(p.celeb || 'fist') === k ? 'selected' : ''}>${esc(C.CELEBS[k])}</option>`).join('')}</select></label>${C.SIG && C.SIG.byArch[c.archetype] ? `<label class="prof-num" title="${esc(C.SIGS[C.SIG.byArch[c.archetype]].desc)}">Signature move: ${esc(C.SIGS[C.SIG.byArch[c.archetype]].name)} <select id="prof-sig"><option value="on" ${c.sigMoves !== false ? 'selected' : ''}>On</option><option value="off" ${c.sigMoves === false ? 'selected' : ''}>Off</option></select></label>` : ''}<button class="btn" id="prof-look">Edit look and delivery</button><button class="btn" id="prof-backup" title="Download a backup file of this career. Import it from the title screen.">Download backup</button><button class="btn primary" id="prof-back">Back to career</button></div></div></header>`;
    html += `<div class="prof-kpis">` +
      [['Saves', tot.sv], ['Blown', tot.bs], ['ERA', C.Career.era(tot)], ['WHIP', C.Career.whip(tot)], ['Strikeouts', tot.k], ['Pro League saves', pro.sv]]
        .map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('') + `</div>`;
    html += `<div class="card yby-card"><div class="card-label">Year by year</div>${yearByYearHtml(c)}</div>`;
    html += personaHtml(c) + trophyHtml(c);
    html += `<div class="hub-grid"><div class="hub-col">`;
    // stats by level
    let rows = '<tr><th>Level</th><th>G</th><th>SV</th><th>HLD</th><th>BS</th><th>W-L</th><th>ERA</th><th>IP</th><th>H</th><th>BB</th><th>K</th><th>WHIP</th></tr>';
    let any = false;
    C.CAREER_LEVELS.forEach((l) => { if (c.stats[l.id]) { rows += statRow(l.short, c.stats[l.id]); any = true; } });
    rows += any ? statRow('Career', tot) : '<tr><td colspan="12" class="muted" style="text-align:left">No games yet.</td></tr>';
    html += `<div class="card"><div class="card-label">Stats by level</div><div class="table-scroll"><table class="career-stats">${rows}</table></div></div>`;
    // seasons
    const seasons = c.seasons || [];
    html += `<div class="card"><div class="card-label">Pro seasons</div>` + (seasons.length
      ? `<div class="table-scroll"><table class="career-stats"><tr><th>Year</th><th>Level</th><th>Team W-L</th><th>Place</th><th>Playoffs</th><th>SV</th><th>BS</th></tr>` +
        seasons.map((s) => `<tr><td>${s.year}</td><td>${esc(C.CAREER_LEVELS.find((l) => l.id === s.level).short)}</td><td>${s.w}-${s.l}</td><td>${C.ordinal(s.place)} of ${s.teams}</td><td>${{ champion: 'Champions', final: 'Lost final', semis: 'Lost conf. final', missed: '-' }[s.playoffs] || '-'}</td><td>${s.sv}</td><td>${s.bs}</td></tr>`).join('') + `</table></div>`
      : `<div class="muted">No full pro seasons yet.</div>`) + `</div>`;
    // contract history
    const hist = (c.mlb && c.mlb.history) || [];
    const wl = c.wbcLog || [];
    if (wl.length) {
      const R = { champion: 'World champions', final: 'Lost the final', semifinal: 'Lost the semifinal', quarterfinal: 'Lost the quarterfinal', sf: 'Lost the semifinal', qf: 'Lost the quarterfinal', pool: 'Out in pool play' };
      html += `<div class="card"><div class="card-label">${esc(C.WBC.name)}</div><div class="table-scroll"><table class="career-stats"><tr><th>Age</th><th>Team</th><th>Result</th><th>G</th><th>SV</th><th>BS</th><th>IP</th><th>ERA</th><th>K</th></tr>` +
        wl.map((x) => { const L = x.line || {}; return `<tr><td>${x.age}</td><td>${esc(C.country(x.country).abbr)}</td><td>${x.picked ? esc(R[x.result] || x.result) : `<span class="muted">Not picked (${esc(x.why)})</span>`}</td>` +
          (x.picked ? `<td>${L.g || 0}</td><td>${L.sv || 0}</td><td>${L.bs || 0}</td><td>${C.inningsPitched(L.outs || 0)}</td><td>${C.Career.era(L)}</td><td>${L.k || 0}</td>` : '<td>-</td>'.repeat(6)) + `</tr>`; }).join('') + `</table></div><div class="muted yby-note">Kept apart from your career totals.</div>`;
    }
    if (hist.length) html += `<div class="card"><div class="card-label">Pro League contracts</div><table class="career-stats"><tr><th>Season</th><th>SV</th><th>ERA</th><th>Salary</th></tr>` +
      hist.map((h) => `<tr><td>${h.season}</td><td>${h.sv}</td><td>${h.era}</td><td>${fmt(h.salary)}</td></tr>`).join('') + `</table></div>`;
    {
      const R = C.Bullpen.records(c), rec = c.records || { best: 0, streak: 0 };
      const proS = (c.seasons || []).filter((x) => x.level === 'MLB');
      const mine = { season: Math.max(0, ...proS.map((x) => x.sv)), career: pro.sv, streak: rec.best, seasonHld: Math.max(0, ...proS.map((x) => x.hld || 0)), careerHld: pro.hld || 0 };
      html += `<div class="card"><div class="card-label">Pro League records</div><table class="career-stats"><tr><th>Record</th><th>Holder</th><th>You</th></tr>` +
        Object.keys(R).map((k) => `<tr><td>${esc(R[k].label)}</td><td>${mine[k] > R[k].value ? '<b>You</b> (' + mine[k] + ')' : esc(R[k].holder) + ' (' + R[k].value + (R[k].year ? ', ' + R[k].year : '') + ')'}</td><td>${mine[k]}</td></tr>`).join('') +
        `</table>${rec.streak ? `<div class="muted" style="font-size:12px;margin-top:6px">Current streak: ${rec.streak} saves in a row.</div>` : ''}</div>`;
    }
    html += `<div class="card"><div class="card-label">Career timeline</div><ol class="timeline">` +
      c.events.slice().reverse().map((e) => `<li class="${e.big ? 'big' : ''}${e.bad ? ' bad' : ''}">${esc(e.text)}</li>`).join('') + `</ol></div>`;
    html += `</div><div class="hub-col">`;
    html += `<div class="card"><div class="card-label">Perks</div>${perksHtml(c)}</div>`;
    html += `<div class="card ratings-card"><div class="card-label">Ratings</div>${ratingsHtml(p)}</div>`;
    const salary = lv.id === 'MLB' ? `${fmt(C.Career.dayPay(c))} a day (${fmt(c.mlb.salary)} a year)` : C.MONEY.pay[lv.id] ? `${fmt(Math.round(C.MONEY.pay[lv.id] * (lv.rounds ? 1 : C.MONEY.dayPayShare)))} a ${lv.rounds ? 'game' : 'day'}` : 'None';
    const pd = C.Career.peds(c);
    html += `<div class="card"><div class="card-label">Off the field</div><dl class="prof-dl">` +
      `<dt>Cash</dt><dd>${fmt(c.cash)}</dd><dt>Net worth</dt><dd>${fmt(C.Career.netWorth(c))}</dd><dt>Career earnings</dt><dd>${fmt(c.earned || 0)}</dd>` +
      `<dt>Age</dt><dd>${c.age || 18}</dd>` +
      `<dt>Country</dt><dd>${c.country ? `${esc(C.country(c.country).name)} ${starsTxt(C.country(c.country).stars)}` : `<select id="prof-country">${C.COUNTRIES.slice().sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<option value="${x.id}" ${x.id === C.country(c.country).id ? 'selected' : ''}>${esc(x.name)} ${starsTxt(x.stars)}</option>`).join('')}</select> <small class="muted">Pick once: it can't be changed later.</small>`}</dd>` +
      (c.school ? `<dt>College</dt><dd>${esc(c.school.name)} (${esc(C.COLLEGE_TIERS[c.school.tier].label)}, ${c.colYears} yr${c.colYears === 1 ? '' : 's'})</dd>` : '') +
      (c.org ? `<dt>Organization</dt><dd>${esc(c.org.name)} (${esc(c.org.conf || '')})</dd>` : '') +
      (c.contract && c.level === 'MLB' ? `<dt>Contract</dt><dd>${fmt(c.contract.salary)} a year, ${c.contract.years} yr${c.contract.years === 1 ? '' : 's'} left (${c.contract.kind === 'pre' ? 'pre-arbitration' : c.contract.kind === 'arb' ? 'arbitration' : 'free agent deal'})${c.contract.noTrade ? ', no-trade' : ''}</dd>` +
        `<dt>Service time</dt><dd>${C.Career.service(c).toFixed(1)} yrs (arbitration at ${C.MONEY.arbYears}, free agency at ${C.MONEY.faYears})</dd>` : '') +
      `<dt>Pay</dt><dd>${esc(salary)}</dd>` + (c.draft ? `<dt>Signing bonus</dt><dd>${fmt(c.draft.bonus || 0)}</dd>` : '') +
      `<dt>Agent</dt><dd>${c.agent ? 'Signed' : 'None'}</dd><dt>Home</dt><dd>${esc(C.ASSETS.house[c.house || 0].name)}</dd><dt>Car</dt><dd>${esc(C.ASSETS.car[c.car || 0].name)}</dd>` +
      `<dt>Repertoire</dt><dd>${p.repertoire.map((r) => esc(C.PITCH_TYPES[r.type].short)).join(', ')}</dd>` +
      (pd.strikes ? `<dt>Failed tests</dt><dd>${pd.strikes}</dd>` : '') + `</dl></div>`;
    html += `</div></div>`;
    $('profile').innerHTML = html;
    $('prof-back').addEventListener('click', openHub);
    $('prof-name').addEventListener('change', (e) => {
      const v = e.target.value.trim().slice(0, 24);
      if (v && v !== p.name) { career.events.push({ g: career.games, text: `Now going by ${v}.` }); p.name = v; saveCareer(); }
      renderProfile();
    });
    $('prof-song').addEventListener('change', (e) => { p.song = +e.target.value; saveCareer(); });
    $('prof-celeb').addEventListener('change', (e) => { p.celeb = e.target.value; saveCareer(); });
    $('prof-song-play').addEventListener('click', () => Sound.walkout(C.SONGS[+$('prof-song').value]));
    $('prof-number').addEventListener('change', (e) => { p.number = C.Career.jerseyNumber(e.target.value); saveCareer(); renderProfile(); });
    const pc = $('prof-country');
    if (pc) pc.addEventListener('change', () => { c.country = pc.value; saveCareer(); renderProfile(); });
    $('prof-look').addEventListener('click', () => openLookEditor(renderProfile));
    $('prof-backup').addEventListener('click', () => { saveCareer(); exportCareer(activeSlot); });
    const ps = $('prof-sig');
    if (ps) ps.addEventListener('change', () => { c.sigMoves = ps.value !== 'off'; if (c.next && !hasResume()) c.next.sig = C.Career.sigOf(c); saveCareer(); });
  }

  function openProfile() { renderProfile(); show('screen-profile'); window.scrollTo(0, 0); }
  $('hub-profile').addEventListener('click', openProfile);

  let lookState = null, lookDone = null;
  function openLookEditor(done) {
    lookState = { look: Object.assign({}, C.DEFAULT_LOOK, career.pitcher.look || {}), delivery: career.pitcher.delivery || 'three', archetype: career.archetype };
    lookDone = done;
    lookEditor($('look-body'), lookState, career.team.color);
    $('look-modal').classList.add('show');
  }
  $('btn-look-save').addEventListener('click', () => {
    career.pitcher.look = lookState.look;
    career.pitcher.delivery = lookState.delivery;
    saveCareer();
    $('look-modal').classList.remove('show');
    if (lookDone) lookDone();
  });
  $('btn-look-cancel').addEventListener('click', () => $('look-modal').classList.remove('show'));


  $('hub-menu').addEventListener('click', () => { renderTitle(); show('screen-title'); });

  /* ---------- loop ---------- */

  function frame(now) {
    if (flight && now >= flight.start + flight.dur) {
      const done = flight;
      flight = null;
      onPitchArrived(done.pitch);
    }
    if (phase === 'meter') {
      $('meter-marker').style.left = meterPos(now) * 100 + '%';
      // let go automatically after two full sweeps, which is never good
      if (now - meterStart > METER_SWEEP_MS * 4) releaseMeter();
    }
    draw(now);
    requestAnimationFrame(frame);
  }

  /* ---------- input ---------- */

  let aiming = false;
  function aimFromPointer(e) {
    if (!game || phase !== 'aim') return;
    let x, y;
    if (!use3D()) return;
    if (e.target === kz || aiming === 'kz') {
      ({ x, y } = kzToZone(e.clientX, e.clientY));
    } else {
      const z = C.Field3D.toZone(e.clientX, e.clientY);
      if (!z) return;
      x = z.x;
      y = z.y;
    }
    aim = { x: clamp(x, -AIM_X, AIM_X), y: clamp(y, -AIM_Y, AIM_Y) };
    renderControls();
  }
  wrapEl.addEventListener('pointerdown', (e) => {
    if (!game || phase !== 'aim') return;
    aiming = e.target === kz ? 'kz' : 'field';
    try { e.target.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
    aimFromPointer(e);
  });
  wrapEl.addEventListener('pointermove', (e) => { if (aiming) aimFromPointer(e); });
  const stopAim = () => { aiming = false; };
  wrapEl.addEventListener('pointerup', stopAim);
  wrapEl.addEventListener('pointercancel', stopAim);

  $('btn-slide').addEventListener('click', toggleSlide);
  $('btn-pickoff').addEventListener('click', doPickoff);
  $('btn-rosin').addEventListener('click', doRosin);
  $('btn-sig').addEventListener('click', doSig);
  $('btn-throw').addEventListener('click', () => {
    if (phase === 'aim') startMeter();
    else if (phase === 'meter') releaseMeter();
  });

  $('btn-coach-stay').addEventListener('click', () => coachAnswer(true));
  $('btn-coach-out').addEventListener('click', () => coachAnswer(false));
  document.addEventListener('keydown', (e) => {
    if (!$('screen-game').classList.contains('active')) return;
    if ($('ratings-modal').classList.contains('show')) {
      if (e.code === 'Escape' || e.code === 'Space') { e.preventDefault(); $('ratings-modal').classList.remove('show'); }
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (e.repeat) return; // holding Space must not release the meter on its own
      if (phase === 'aim') startMeter();
      else if (phase === 'meter') releaseMeter();
      return;
    }
    if (e.key === 's' || e.key === 'S') { toggleSlide(); return; }
    if (e.key === 'p' || e.key === 'P') { doPickoff(); return; }
    if (e.key === 'r' || e.key === 'R') { doRosin(); return; }
    if (e.key === 'f' || e.key === 'F') { doSig(); return; }
    if (e.key === 'c' || e.key === 'C') { takeSign(); return; }
    if (e.key === 'm' || e.key === 'M') {
      Sound.setMuted(!Sound.isMuted());
      renderSoundBtn();
      return;
    }
    const n = Number(e.key);
    if (n >= 1 && n <= game.pitcher.repertoire.length) {
      selectPitch(game.pitcher.repertoire[n - 1].type);
      return;
    }
    const nudge = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
    if (nudge && phase === 'aim') {
      e.preventDefault();
      aim = aim || { x: 0, y: 0 };
      // the 3D broadcast camera looks in from centre field, so screen-right is the zone's -x
      const sx = use3D() && C.Field3D.mirrorX ? -1 : 1;
      aim = { x: clamp(aim.x + nudge[0] * sx, -AIM_X, AIM_X), y: clamp(aim.y + nudge[1], -AIM_Y, AIM_Y) };
      renderControls();
    }
  });

  function renderSoundBtn() {
    const b = $('btn-sound');
    b.textContent = Sound.isMuted() ? '🔇 Sound off' : '🔊 Sound on';
    b.classList.toggle('off', Sound.isMuted());
  }
  $('btn-sound').addEventListener('click', (e) => {
    Sound.setMuted(!Sound.isMuted());
    renderSoundBtn();
    e.currentTarget.blur();
  });
  renderSoundBtn();

  $('btn-start').addEventListener('click', () => startGame(false));
  $('btn-again').addEventListener('click', () => {
    if (!inCareer) return startGame(false);
    $('end-modal').classList.remove('show');
    openHub();
    if (careerOut && careerOut.draft) showDraft(careerOut.draft);
  });
  $('btn-newcareer').addEventListener('click', () => openNewCareer());
  $('btn-career').addEventListener('click', () => (!career ? openNewCareer() : hasResume() ? startGame(true) : openHub()));
  $('btn-menu').addEventListener('click', () => {
    $('end-modal').classList.remove('show');
    renderTitle();
    show('screen-title');
  });
  $('btn-edit').addEventListener('click', openEditor);
  $('btn-howto').addEventListener('click', () => $('howto-modal').classList.add('show'));
  $('btn-howto-close').addEventListener('click', () => $('howto-modal').classList.remove('show'));
  $('btn-ratings').addEventListener('click', openRatings);
  $('btn-ratings-close').addEventListener('click', () => $('ratings-modal').classList.remove('show'));

  $('ed-name').addEventListener('input', (e) => { draft.name = e.target.value; });
  $('ed-throws').addEventListener('change', (e) => { draft.throws = e.target.value; });
  $('ed-celeb').addEventListener('change', (e) => { draft.celeb = e.target.value; });
  $('ed-save').addEventListener('click', () => {
    pitcher = sanitizePitcher(draft);
    savePitcher(pitcher);
    renderTitle();
    show('screen-title');
  });
  $('ed-cancel').addEventListener('click', () => show('screen-title'));
  $('ed-reset').addEventListener('click', () => {
    draft = JSON.parse(JSON.stringify(C.DEFAULT_PITCHER));
    renderEditor();
  });

  // graphics setting: saved, then a reload starts the 3D view fresh at that tier
  (function () {
    // the 2D view is gone: anyone who had picked it (or been stepped down to it) gets light 3D
    try {
      if (localStorage.getItem('closer.gfx') === 'off') localStorage.setItem('closer.gfx', 'light');
      if (localStorage.getItem('closer.gfx.auto') === 'off') localStorage.setItem('closer.gfx.auto', 'light');
    } catch (e) { /* blocked */ }
    const sel = $('gfx-select');
    if (!sel) return;
    try { sel.value = localStorage.getItem('closer.gfx') || 'auto'; } catch (e) { /* blocked */ }
    sel.addEventListener('change', () => {
      try {
        localStorage.setItem('closer.gfx', sel.value);
        localStorage.removeItem('closer.gfx.auto');
        localStorage.removeItem('closer.gfx.boot');
        sessionStorage.removeItem('closer.gfx.reloads');
      } catch (e) { /* blocked */ }
      location.reload();
    });
  })();

  renderTitle();
  on3DChange();
  requestAnimationFrame(frame);

  /* ---------- tooltips: hover with a mouse, tap on a phone ---------- */
  {
    const tip = document.createElement('div');
    tip.className = 'tip';
    document.body.appendChild(tip);
    let cur = null;
    const showTip = (el) => {
      cur = el;
      tip.innerHTML = (el.dataset.tipTitle ? `<b>${esc(el.dataset.tipTitle)}</b>` : '') + esc(el.dataset.tip);
      tip.classList.add('show');
      const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
      let x = r.left + r.width / 2 - t.width / 2;
      x = Math.max(10, Math.min(window.innerWidth - t.width - 10, x));
      let y = r.top - t.height - 8;
      if (y < 8) y = r.bottom + 8;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    };
    const hideTip = () => { cur = null; tip.classList.remove('show'); };
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const el = e.target.closest && e.target.closest('[data-tip]');
      if (el) showTip(el); else if (cur) hideTip();
    });
    document.addEventListener('click', (e) => {
      const el = e.target.closest && e.target.closest('[data-tip]');
      if (el && el.closest('.arch-grid')) e.stopPropagation(); // reading a perk doesn't pick the archetype
      if (el) { if (el !== cur || e.pointerType === 'mouse') setTimeout(() => { if (document.body.contains(el)) showTip(el); }, 0); else hideTip(); }
      else hideTip();
    }, true);
    window.addEventListener('scroll', hideTip, { passive: true });
  }
})(window.CLOSER);
