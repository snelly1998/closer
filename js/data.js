/*
 * CLOSER — game data.
 *
 * Everything you might want to tweak lives in this file:
 *   - PITCH_TYPES      what each pitch does (speed, break, strengths)
 *   - ATTRIBUTES       the pitcher ratings and their ranges
 *   - DEFAULT_PITCHER  the closer you start with
 *   - LINEUP_PROFILES  what kind of hitter bats in each lineup spot
 *   - TUNING           the knobs the simulation uses (swing rates, contact, etc.)
 *
 * Coordinates: the strike zone runs from -1 to 1 on both axes, seen from the
 * catcher's view. +x is the catcher's right (first-base side), +y is up.
 */
window.CLOSER = window.CLOSER || {};

(function (C) {
  'use strict';

  /*
   * Pitch types.
   *   speedPct   share of the pitcher's top velocity
   *   breakX     sideways break in zone units; + is glove side, - is arm side
   *   breakY     vertical break in zone units; + is "rise", - is drop
   *   veloW      how much this pitch benefits from velocity (0..1)
   *   moveW      how much this pitch benefits from the movement rating (0..1)
   *   platoon    + = better against same-handed hitters, - = better against opposite-handed
   *   gb         ground-ball tendency (+ more grounders, - more fly balls)
   *   command    >1 makes it harder to locate
   */
  C.PITCH_TYPES = {
    FF: { name: 'Four-Seam Fastball', short: '4-Seam', speedPct: 1.00, breakX: 0.15, breakY: 0.35, veloW: 1.0, moveW: 0.3, platoon: 0.0, gb: -0.10, command: 0.95, color: '#ff6b6b' },
    SI: { name: 'Sinker', short: 'Sinker', speedPct: 0.975, breakX: -0.75, breakY: -0.45, veloW: 0.8, moveW: 0.7, platoon: 0.3, gb: 0.18, command: 1.0, color: '#ffa94d' },
    FC: { name: 'Cutter', short: 'Cutter', speedPct: 0.935, breakX: 0.45, breakY: 0.0, veloW: 0.7, moveW: 0.6, platoon: 0.1, gb: 0.02, command: 1.0, color: '#ffd43b' },
    SL: { name: 'Slider', short: 'Slider', speedPct: 0.88, breakX: 1.15, breakY: -0.35, veloW: 0.4, moveW: 1.0, platoon: 0.6, gb: 0.04, command: 1.1, color: '#69db7c' },
    CU: { name: 'Curveball', short: 'Curve', speedPct: 0.82, breakX: 0.55, breakY: -1.45, veloW: 0.1, moveW: 1.0, platoon: 0.4, gb: 0.06, command: 1.2, color: '#4dabf7' },
    CH: { name: 'Changeup', short: 'Change', speedPct: 0.885, breakX: -0.65, breakY: -0.75, veloW: 0.2, moveW: 0.8, platoon: -0.5, gb: 0.10, command: 1.1, color: '#b197fc' },
    FS: { name: 'Splitter', short: 'Splitter', speedPct: 0.90, breakX: -0.15, breakY: -1.15, veloW: 0.3, moveW: 0.9, platoon: -0.3, gb: 0.14, command: 1.2, color: '#f783ac' },
  };

  /* Pitcher ratings. min/max are the editor's slider ranges. */
  C.ATTRIBUTES = {
    velocity: { label: 'Velocity', min: 85, max: 104, unit: 'mph', desc: 'Top fastball speed. Every pitch is a share of this.' },
    control: { label: 'Control', min: 1, max: 99, desc: 'How close pitches land to where you aim.' },
    movement: { label: 'Movement', min: 1, max: 99, desc: 'How much your pitches break and how hard they are to square up.' },
    stamina: { label: 'Stamina', min: 1, max: 99, desc: 'How many pitches before velocity, command and stuff fade.' },
    composure: { label: 'Composure', min: 1, max: 99, desc: 'How well you keep command with runners on and the game on the line.' },
  };

  C.MAX_PITCHES_IN_REPERTOIRE = 5;

  C.DEFAULT_PITCHER = {
    name: 'Rookie Closer',
    throws: 'R',
    attributes: { velocity: 97, control: 55, movement: 60, stamina: 45, composure: 55 },
    // rating 1..99 = how good that pitch is on its own
    repertoire: [
      { type: 'FF', rating: 70 },
      { type: 'SL', rating: 65 },
      { type: 'CH', rating: 45 },
    ],
  };

  C.PLAYER_TEAM = { name: 'Harbor City Gulls', abbr: 'HCG', color: '#3bc9db' };

  C.OPPONENTS = [
    { name: 'Red Rock Coyotes', abbr: 'RRC', color: '#ff8787' },
    { name: 'Lakeside Loons', abbr: 'LAK', color: '#74c0fc' },
    { name: 'Prairie City Bison', abbr: 'PCB', color: '#e8b673' },
    { name: 'Granite Falls Miners', abbr: 'GFM', color: '#adb5bd' },
    { name: 'Bayport Pelicans', abbr: 'BAY', color: '#ffd43b' },
    { name: 'Northwood Owls', abbr: 'NWO', color: '#9775fa' },
    { name: 'Capital City Senators', abbr: 'CCS', color: '#f06595' },
    { name: 'Desert Sun Scorpions', abbr: 'DSS', color: '#ffa94d' },
  ];

  /* Average ratings for each lineup spot (1..9). Real hitters vary around these. */
  C.LINEUP_PROFILES = [
    { contact: 62, power: 42, eye: 60, speed: 70 },
    { contact: 64, power: 52, eye: 58, speed: 55 },
    { contact: 62, power: 64, eye: 58, speed: 45 },
    { contact: 55, power: 72, eye: 52, speed: 40 },
    { contact: 55, power: 62, eye: 50, speed: 45 },
    { contact: 52, power: 52, eye: 48, speed: 50 },
    { contact: 50, power: 46, eye: 46, speed: 50 },
    { contact: 46, power: 42, eye: 44, speed: 48 },
    { contact: 44, power: 36, eye: 42, speed: 55 },
  ];

  C.NAMES = {
    first: ['Marcus', 'Tyler', 'Jose', 'Luis', 'Devin', 'Kenji', 'Andre', 'Cody', 'Rafael', 'Brandon', 'Eli', 'Mateo', 'Darnell', 'Hunter', 'Shohei', 'Nico', 'Trevor', 'Carlos', 'Jalen', 'Wyatt', 'Ramon', 'Garrett', 'Yuki', 'Owen', 'Isaiah', 'Diego', 'Colby', 'Max', 'Victor', 'Reggie'],
    last: ['Alvarez', 'Brooks', 'Castillo', 'Dawson', 'Ellison', 'Fuentes', 'Garrison', 'Holt', 'Ibarra', 'Jennings', 'Kowalski', 'Lindqvist', 'Moreno', 'Nakamura', 'Ortega', 'Pruitt', 'Quinlan', 'Ramos', 'Sutherland', 'Tanaka', 'Underwood', 'Valdez', 'Whitaker', 'Yates', 'Zamora', 'Beckett', 'Calloway', 'Delgado', 'Mercer', 'Santos'],
  };

  /*
   * Simulation knobs. These were balanced so an average closer gets results
   * close to real late-inning relievers (about 27% K, 9% BB, .220 average against).
   */
  C.TUNING = {
    // command
    commandBase: 0.92,        // base miss distance in zone units
    meterFloor: 0.55,         // miss multiplier with a perfect meter
    meterWeight: 1.15,        // extra miss multiplier per point of meter error
    pressureCommand: 0.45,    // extra miss when pressure is maxed and composure is 0
    fatigueCommand: 0.9,      // extra miss when fully gassed

    // fatigue: pitches before you tire = staminaBase + stamina * staminaPerPoint
    staminaBase: 14,
    staminaPerPoint: 0.28,
    fatigueRamp: 15,          // pitches past that point to reach full fatigue
    fatigueVeloLoss: 3.5,     // mph lost when fully gassed
    fatigueStuff: 0.15,

    // stuff (0..~1.1) makes hitters miss and make weak contact
    stuffRatingW: 0.55,
    stuffMoveW: 0.25,
    stuffVeloW: 0.25,
    platoonW: 0.07,
    speedChangeW: 0.07,       // bonus for changing speeds from the last pitch
    repeatPenalty: 0.05,      // penalty per repeat of the same pitch in a row
    meterStuffW: 0.10,

    // zone
    ballRadius: 0.17,
    hbpInside: 2.5,           // how far inside before a pitch can hit the batter

    // swing decisions
    zoneSwing: 0.66,
    chaseSwing: 0.40,
    chaseDecay: 1.5,

    // contact
    zoneContact: 1.03,
    chaseContact: 0.81,
    stuffWhiff: 0.46,
    zoneFoul: 0.47,
    chaseFoul: 0.55,

    // balls in play
    bipBase: 0.66,
    bipNoise: 0.2,
    stuffContactQ: 0.32,

    // after the top of the 9th: chance your team wins it
    walkOffWhenTied: 0.30,
    winInExtras: 0.5,
    comebackPerRun: 0.14,

    animScale: 1.25,          // slows the ball flight so it reads on screen
  };
})(window.CLOSER);
