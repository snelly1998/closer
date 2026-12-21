/*
 * CLOSER — game data.
 *
 * Everything you might want to tweak lives in this file:
 *   - PITCH_TYPES      what each pitch does (speed, break, strengths)
 *   - ATTRIBUTES       the pitcher ratings and their ranges
 *   - DEFAULT_PITCHER  the closer you start with
 *   - HITTER_TYPES     the nine kinds of hitter on every team
 *   - PITCH_GROUPS, APPROACHES, HITTER_TRAIT_FX  hidden hitter tendencies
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
   *              (break is measured against a four-seamer, the way a hitter sees it; a zone unit is
   *              8.5" across and 11.4" tall. Set from 2025 Statcast so a 60/60 pitch, a typical Pro League arm, is MLB average)
   *   veloW      how much this pitch benefits from velocity (0..1)
   *   moveW      how much this pitch benefits from the movement rating (0..1)
   *   platoon    + = better against same-handed hitters, - = better against opposite-handed
   *   gb         ground-ball tendency (+ more grounders, - more fly balls)
   *   command    >1 makes it harder to locate
   */
  C.PITCH_TYPES = {
    FF: { name: 'Four-Seam Fastball', short: '4-Seam', speedPct: 1.00, breakX: 0.15, breakY: 0.35, veloW: 1.0, moveW: 0.3, platoon: 0.0, gb: -0.10, command: 0.95, color: '#ff6b6b' },
    SI: { name: 'Sinker', short: 'Sinker', speedPct: 0.975, breakX: -0.54, breakY: -0.26, veloW: 0.8, moveW: 0.7, platoon: 0.3, gb: 0.18, command: 1.0, color: '#ffa94d' },
    FC: { name: 'Cutter', short: 'Cutter', speedPct: 0.935, breakX: 1.84, breakY: -0.61, veloW: 0.7, moveW: 0.6, platoon: 0.1, gb: 0.02, command: 1.0, color: '#ffd43b' },
    SL: { name: 'Slider', short: 'Slider', speedPct: 0.88, breakX: 2.56, breakY: -1.58, veloW: 0.4, moveW: 1.0, platoon: 0.6, gb: 0.04, command: 1.1, color: '#69db7c' },
    CU: { name: 'Curveball', short: 'Curve', speedPct: 0.82, breakX: 2.93, breakY: -2.94, veloW: 0.1, moveW: 1.0, platoon: 0.4, gb: 0.06, command: 1.2, color: '#4dabf7' },
    CH: { name: 'Changeup', short: 'Change', speedPct: 0.885, breakX: -1.1, breakY: -1.4, veloW: 0.2, moveW: 0.8, platoon: -0.5, gb: 0.10, command: 1.1, color: '#b197fc' },
    FS: { name: 'Splitter', short: 'Splitter', speedPct: 0.90, breakX: -0.48, breakY: -1.43, veloW: 0.3, moveW: 0.9, platoon: -0.3, gb: 0.14, command: 1.2, color: '#f783ac' },
    FT: { name: 'Two-Seam Fastball', short: '2-Seam', speedPct: 0.98, breakX: -0.42, breakY: 0.01, veloW: 0.9, moveW: 0.5, platoon: 0.2, gb: 0.10, command: 1.0, color: '#ff8c69' },
    ST: { name: 'Sweeper', short: 'Sweeper', speedPct: 0.85, breakX: 3.83, breakY: -1.43, veloW: 0.3, moveW: 1.0, platoon: 0.75, gb: -0.02, command: 1.15, color: '#38d9a9' },
    SV: { name: 'Slurve', short: 'Slurve', speedPct: 0.83, breakX: 3.47, breakY: -2.33, veloW: 0.15, moveW: 0.95, platoon: 0.5, gb: 0.05, command: 1.2, color: '#20c997' },
    KC: { name: 'Knuckle Curve', short: 'Knuckle CB', speedPct: 0.85, breakX: 2.62, breakY: -2.6, veloW: 0.2, moveW: 1.0, platoon: 0.3, gb: 0.08, command: 1.2, color: '#339af0' },
    C6: { name: '12-6 Curveball', short: '12-6 CB', speedPct: 0.80, breakX: 1.48, breakY: -3.16, veloW: 0.05, moveW: 1.0, platoon: 0.25, gb: 0.07, command: 1.25, color: '#91a7ff' },
    CC: { name: 'Circle Changeup', short: 'Circle CH', speedPct: 0.86, breakX: -1.3, breakY: -1.36, veloW: 0.2, moveW: 0.85, platoon: -0.55, gb: 0.12, command: 1.12, color: '#cc5de8' },
    KH: { name: 'Kick Change', short: 'Kick CH', speedPct: 0.87, breakX: -0.63, breakY: -1.7, veloW: 0.2, moveW: 0.9, platoon: -0.45, gb: 0.14, command: 1.15, color: '#e599f7' },
    FO: { name: 'Forkball', short: 'Forkball', speedPct: 0.85, breakX: 0.09, breakY: -1.74, veloW: 0.2, moveW: 0.95, platoon: -0.3, gb: 0.16, command: 1.3, color: '#faa2c1' },
  };

  // Real movement: inches the pitch moves against a ball thrown at the same speed with no spin
  // (gravity alone), 2025 Statcast averages. [across, up]; across + = glove side, up + = rides.
  // Each pitch's own Movement rating scales it: 40 = smallest in the Pro League, 60 = average,
  // 99 = the most. Gravity is added on top in flight; where the pitch lands is your aim and command.
  C.MOVE_IN = {
    FF: [-7.5, 16], SI: [-15, 8], FT: [-13, 11], FC: [2.5, 8], SL: [6, 1.5], ST: [14.5, 1], SV: [11, -4],
    CU: [9.5, -10], KC: [8.5, -11], C6: [3, -14], CH: [-14, 6], CC: [-15, 5], KH: [-10, 3], FS: [-10, 2], FO: [-5, -1],
  };
  // each pitch's signature break against a gravity-only pitch, inches, from real Statcast pitcher
// averages: [Movement 40 = about the smallest in the big leagues, 60 = average, 99 = the most].
// x = sideways (+ glove side), y = up/down (+ rides). An axis that isn't listed stays at the
// league-average gap from your own four-seamer. Below 40 the break keeps shrinking at half the
// 40-60 rate.
C.MOVE_RANGE = {
  FF: { y: [11, 16, 21] },
  SI: { x: [-10, -15, -19.5] }, FT: { x: [-9, -13, -17.5] },
  FC: { x: [0, 2.5, 6.5] }, SL: { x: [1, 6, 10] }, ST: { x: [10, 14.5, 20] },
  SV: { x: [7, 11, 16], y: [-1, -4, -10] },
  CU: { y: [-4, -10, -17] }, KC: { y: [-5, -11, -17] }, C6: { y: [-8, -14, -20] },
  CH: { x: [-9, -14, -18.5] }, CC: { x: [-10, -15, -19] }, KH: { x: [-7, -10, -14] },
  FS: { y: [7, 2, -5] }, FO: { y: [4, -1, -7] },
};
C.PITCH_MOVE = { min: 40, avg: 60, below: 0.0225, above: 0.435 / 39, floor: 0.15, ceil: 1.45, toOld: 60 / 70, learn: 25, ver: 3 };

  /* Pitcher ratings. min/max are the editor's slider ranges. */
  C.ATTRIBUTES = {
    velocity: { label: 'Velocity', min: 85, max: 104, unit: 'mph', desc: 'Top fastball speed. Every pitch is a share of this.' },
    control: { label: 'Control', min: 1, max: 99, desc: 'How close pitches land to where you aim.' },
    stamina: { label: 'Stamina', min: 1, max: 99, desc: 'How many pitches before velocity, command and stuff fade.' },
    composure: { label: 'Composure', min: 1, max: 99, desc: 'How well you keep command with runners on and the game on the line.' },
  };

  C.MAX_PITCHES_IN_REPERTOIRE = 5;

  /*
   * How your pitcher looks and throws. Deliveries change the animation and the
   * release point you see in 3D; they don't change the numbers.
   */
  C.DELIVERIES = {
    three: { label: 'Three-quarter', desc: 'The classic arm slot, halfway between over the top and sidearm.' },
    over: { label: 'Over the top', desc: 'Straight over the top, releasing high above your head.' },
    side: { label: 'Sidearm', desc: 'Low arm slot that slings the ball from out wide.' },
    kick: { label: 'High leg kick', desc: 'A big, dramatic knee lift before you stride.' },
    slide: { label: 'Slide step', desc: 'A quick, low lift, like you always have a runner on.' },
    hesi: { label: 'Hesitation', desc: 'Lift, a dead stop at the top, then everything fires at once. Wrecks hitters\' timing.' },
    drop: { label: 'Drop and drive', desc: 'Sink deep into the back leg and drive off the rubber with a long, low stride.' },
    tall: { label: 'Tall and fall', desc: 'Stay upright, take a short stride and come straight over the top.' },
    cross: { label: 'Crossfire', desc: 'Step across your body and sling it from a low three-quarter slot.' },
    short: { label: 'Short arm', desc: 'A compact arm swing that never reaches far behind you. Quick to the plate.' },
    sub: { label: 'Submarine', desc: 'Knuckles nearly scrape the dirt. Only the submariner throws like this.', only: 'submariner' },
  };
  C.LOOK_OPTIONS = {
    skin: { label: 'Skin tone', values: ['#f1c7a5', '#e0b394', '#c99572', '#a8734f', '#7d5137', '#5b3a28'] },
    hair: { label: 'Hair', values: ['bald', 'buzz', 'short', 'long', 'mullet'], names: ['Bald', 'Buzz cut', 'Short', 'Long', 'Mullet'] },
    hairColor: { label: 'Hair colour', values: ['#1b1512', '#4a2f1d', '#8a5a2b', '#d9b26a', '#a2452a', '#9a9a9a'] },
    facial: { label: 'Facial hair', values: ['none', 'stubble', 'mustache', 'goatee', 'beard'], names: ['Clean shaven', 'Stubble', 'Mustache', 'Goatee', 'Full beard'] },
    build: { label: 'Build', values: ['lean', 'average', 'big'], names: ['Lean', 'Average', 'Big'] },
    glove: { label: 'Glove', values: ['#b07a3e', '#7a4620', '#1c1c1f', '#b3262d', '#1f4fa8', '#e8e2d2'] },
    cleats: { label: 'Cleats', values: ['#111318', '#f2f2ee', '#b3262d', '#1f4fa8', '#d4a72c'] },
  };
  C.DEFAULT_LOOK = { skin: '#c99572', hair: 'short', hairColor: '#4a2f1d', facial: 'none', build: 'average', glove: '#7a4620', cleats: '#111318' };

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

  /*
   * The Pro League: 12 clubs in two conferences of 6. Real cities, made-up
   * nicknames (no real club names). Each club runs its own farm system below it.
   */
  C.CONFERENCES = ['East', 'West'];
  C.ORGS = [
    { name: 'New York Skyliners', abbr: 'NY', color: '#4dabf7', conf: 'East' },
    { name: 'Boston Harbormen', abbr: 'BOS', color: '#adb5bd', conf: 'East' },
    { name: 'Philadelphia Founders', abbr: 'PHI', color: '#f06595', conf: 'East' },
    { name: 'Toronto Voyageurs', abbr: 'TOR', color: '#ffa94d', conf: 'East' },
    { name: 'Atlanta Firebirds', abbr: 'ATL', color: '#ffd43b', conf: 'East' },
    { name: 'Miami Barracudas', abbr: 'MIA', color: '#9775fa', conf: 'East' },
    { name: 'Seattle Squall', abbr: 'SEA', color: '#63e6be', conf: 'West' },
    { name: 'Los Angeles Sunsets', abbr: 'LA', color: '#e8b673', conf: 'West' },
    { name: 'Denver Peaks', abbr: 'DEN', color: '#74c0fc', conf: 'West' },
    { name: 'Houston Gushers', abbr: 'HOU', color: '#ff8787', conf: 'West' },
    { name: 'San Francisco Foghorns', abbr: 'SF', color: '#3bc9db', conf: 'West' },
    { name: 'Chicago Gales', abbr: 'CHI', color: '#a9e34b', conf: 'West' },
  ];
  // the clubs before every city had a big-league team (saves are renamed by position)
  C.ORGS_V2 = [['Montreal Voyageurs', 'MTL'], ['Brooklyn Ferrymen', 'BKN'], ['Philadelphia Founders', 'PHI'], ['Charlotte Copperheads', 'CLT'], ['Nashville Fiddlers', 'NSH'], ['Orlando Comets', 'ORL'],
    ['Portland Timberhawks', 'POR'], ['Las Vegas Jackpots', 'LV'], ['Salt Lake Summits', 'SLC'], ['Austin Armadillos', 'AUS'], ['Vancouver Orcas', 'VAN'], ['Sacramento Prospectors', 'SAC']];
  // quick play: you pitch for the first club against any of the others
  C.PLAYER_TEAM = C.ORGS[0];
  C.OPPONENTS = C.ORGS.slice(1);
  // clubs from before the league had 12 teams, mapped to the new ones in old saves
  C.OLD_ORGS = ['Harbor City Gulls', 'Red Rock Coyotes', 'Lakeside Loons', 'Prairie City Bison', 'Granite Falls Miners', 'Bayport Pelicans', 'Northwood Owls', 'Capital City Senators', 'Desert Sun Scorpions'];

  /*
   * Hitter types. Every team has one of each (two regulars, two glove-first
   * players). Ratings vary around these, then the lineup is ordered like a real
   * manager would: on-base and speed leading off, the best hitter third, the
   * biggest power bat cleanup, weakest bats at the bottom.
   */
  C.HITTER_TYPES = [
    { id: 'leadoff', pos: ['CF'], contact: 60, power: 38, eye: 64, speed: 76 },
    { id: 'contact', pos: ['2B'], contact: 68, power: 46, eye: 58, speed: 56 },
    { id: 'star', pos: ['RF', '3B'], contact: 66, power: 68, eye: 62, speed: 50 },
    { id: 'slugger', pos: ['1B'], contact: 50, power: 76, eye: 52, speed: 34 },
    { id: 'power', pos: ['DH'], contact: 52, power: 66, eye: 48, speed: 40 },
    { id: 'regular', pos: ['LF'], contact: 54, power: 52, eye: 50, speed: 52 },
    { id: 'regular', pos: ['3B', 'RF'], contact: 53, power: 50, eye: 48, speed: 48 },
    { id: 'glove', pos: ['SS'], contact: 46, power: 38, eye: 44, speed: 60 },
    { id: 'glove', pos: ['C'], contact: 44, power: 42, eye: 42, speed: 30 },
  ];

  /*
   * Hidden hitter tendencies. Each hitter gets some of these when his team is
   * created and keeps them for good. You find them by pitching to him:
   *   zones      1-2 hot and 1-2 cold cells of the 3x3 zone, found when he swings at a pitch there
   *   strength   a pitch group he hits well, found when he gets a hit off it
   *   weakness   a pitch group he struggles with, found when he strikes out on it
   *   approach   how he hits, found when he does the thing
   * Effects are added to the at-bat model in engine.js throwPitch.
   */
  C.PITCH_GROUPS = {
    FB: { types: ['FF', 'SI', 'FC', 'FT'], strong: 'Fastball hitter', weak: 'Late on fastballs' },
    SL: { types: ['SL', 'ST', 'SV'], strong: 'Sits on sliders', weak: "Can't hit the slider" },
    CU: { types: ['CU', 'KC', 'C6'], strong: 'Hammers curveballs', weak: 'Fooled by curveballs' },
    OFF: { types: ['CH', 'FS', 'CC', 'KH', 'FO'], strong: 'Waits on off-speed', weak: 'Out in front of off-speed' },
  };
  // strikeout celebrations (3D): picked on the profile, bigger the more the moment matters
  C.CELEBS = { fist: 'Fist pump', roar: 'Roar', point: 'Point to the sky', glove: 'Glove pop', none: 'None (stay cool)' };
  // catcher's signs: follow the call (that pitch, within radius of his target) for tighter command
  C.SIGNS = {
    bonus: 0.05, // +5% accuracy: spread shrinks by 5%
    radius: 0.3, // how close to his target your aim must be (zone half-width = 1)
    // how he weighs a call (engine C.catcherCall); higher temps = more variety, fewer "best" calls
    spotTemp: 0.18, typeTemp: 0.3, edgeCap: 0.75, leanCap: 0.75, // edges pull a call out to here (aiming the very edge throws half your misses off the plate)
    rateW: 0.4, weakW: 0.5, strongW: 0.4, repeatW: 0.35, speedW: 0.3, sameSpotW: 0.5,
    twoSpinW: 0.3, behindHeatW: 0.4, coldW: 0.8, hotW: 1.1, tunnelW: 0.7, eyeW: 0.25,
    lookStrikeW: 0.35, earlyW: 2.0, // chase pitches should look like strikes out of the hand
    hangFrom: -0.1, hangW: 2.0,     // breakers and changeups above this height start to hang
    // per count: [value of a strike, heart penalty, cost of a ball (both by his odds of landing it), chase-window bonus]
    count: {
      first: [0.6, 1.5, 0.8, 0], even: [0.5, 1.4, 0.7, 0.15], ahead: [0.4, 1.0, 0.5, 0.35],
      two: [0.1, 1.4, 0.3, 1.0], behind: [0.6, 0.5, 1.4, 0], three: [0.6, 0.4, 2.2, 0],
    },
    // where each pitch plays (catcher's view, glove side +): up/glove lean, edge pull, how badly
    // it hangs up in the zone, and how well it chases in the dirt / up / off the glove or arm side
    shape: {
      FB: { up: 0.35, glove: 0, edge: 0.3, hang: 0, dirt: 0, high: 1, gloveOff: 0.3, armOff: 0.3 },
      SI: { up: -0.3, glove: -0.25, edge: 0.3, hang: 0, dirt: 0.3, high: 0, gloveOff: 0, armOff: 0.8 },
      FT: { up: -0.25, glove: -0.25, edge: 0.3, hang: 0, dirt: 0.3, high: 0, gloveOff: 0, armOff: 0.8 },
      FC: { up: -0.05, glove: 0.3, edge: 0.3, hang: 0.3, dirt: 0.2, high: 0.3, gloveOff: 0.7, armOff: 0 },
      SL: { up: -0.35, glove: 0.35, edge: 0.3, hang: 1, dirt: 0.7, high: 0, gloveOff: 1, armOff: 0 },
      CU: { up: -0.55, glove: 0.1, edge: 0.25, hang: 1.5, dirt: 1, high: 0, gloveOff: 0.4, armOff: 0 },
      OFF: { up: -0.5, glove: -0.2, edge: 0.25, hang: 1.1, dirt: 1, high: 0, gloveOff: 0, armOff: 0.6 },
    },
  };

  C.groupOf = (type) => Object.keys(C.PITCH_GROUPS).find((g) => C.PITCH_GROUPS[g].types.includes(type));

  // how a count changes a hitter's swings: [balls][strikes] = [in-zone multiplier, chase multiplier]
  // (shaped on MLB swing rates by count: patient early and ahead, protecting with two strikes)
  C.COUNT_SWING = [
    [[0.42, 0.4], [0.94, 1.0], [1.14, 1.3]],
    [[0.87, 0.8], [1.0, 1.05], [1.17, 1.35]],
    [[0.87, 0.7], [1.03, 1.0], [1.19, 1.4]],
    [[0.2, 0.1], [1.04, 0.9], [1.25, 1.5]],
  ];

  // how aggressive each kind of hitter is (hidden): + swings more, in the zone and especially out of it
  C.HITTER_AGG = { leadoff: -0.16, contact: -0.04, star: -0.07, slugger: 0.1, power: 0.16, regular: 0, glove: 0.06 };

  C.APPROACHES = {
    first: { label: 'First-pitch swinger', how: 'Swings early. Ambush threat on 0-0.' },
    chase: { label: 'Chases out of the zone', how: 'Expands the zone, so make him chase.' },
    patient: { label: 'Takes his walks', how: 'Rarely chases. Make him earn it in the zone.' },
    battler: { label: 'Two-strike battler', how: 'Shortens up and fouls pitches off with two strikes.' },
  };

  C.HITTER_TRAIT_FX = {
    hotContact: 0.08, hotQuality: 0.14, hotSwing: 0.05,
    coldContact: -0.11, coldQuality: -0.14,
    strongContact: 0.06, strongQuality: 0.12,
    weakContact: -0.13, weakQuality: -0.1, weakChase: 0.08,
    firstSwing: 1.75, firstQuality: 0.05,
    chaseSwing: 0.13, patientChase: -0.1,
    battlerContact: 0.07, battlerFoul: 0.12,
  };

  C.NAMES = {
    first: ['Marcus', 'Tyler', 'Jose', 'Luis', 'Devin', 'Kenji', 'Andre', 'Cody', 'Rafael', 'Brandon', 'Eli', 'Mateo', 'Darnell', 'Hunter', 'Shohei', 'Nico', 'Trevor', 'Carlos', 'Jalen', 'Wyatt', 'Ramon', 'Garrett', 'Yuki', 'Owen', 'Isaiah', 'Diego', 'Colby', 'Max', 'Victor', 'Reggie'],
    last: ['Alvarez', 'Brooks', 'Castillo', 'Dawson', 'Ellison', 'Fuentes', 'Garrison', 'Holt', 'Ibarra', 'Jennings', 'Kowalski', 'Lindqvist', 'Moreno', 'Nakamura', 'Ortega', 'Pruitt', 'Quinlan', 'Ramos', 'Sutherland', 'Tanaka', 'Underwood', 'Valdez', 'Whitaker', 'Yates', 'Zamora', 'Beckett', 'Calloway', 'Delgado', 'Mercer', 'Santos'],
  };
  // a much bigger name pool for the living league's new people (people.js); C.NAMES stays as it was so
  // the hitters and arms in existing saves keep their names
  C.NAMES_MORE = {
    first: C.NAMES.first.concat(['Aaron', 'Adrian', 'Alex', 'Alonso', 'Amari', 'Angel', 'Anthony', 'Antonio', 'Arturo', 'Austin', 'Beau', 'Ben', 'Blake', 'Bo', 'Brady', 'Brayden', 'Bryce', 'Caleb', 'Cam', 'Carter', 'Cesar', 'Chase', 'Chris', 'Cole', 'Connor', 'Corey', 'Dalton', 'Damian', 'Danny', 'Dante', 'Darius', 'Dean', 'Deion', 'Derek', 'Dominic', 'Drew', 'Dylan', 'Eddie', 'Edwin', 'Elias', 'Emilio', 'Emmanuel', 'Enrique', 'Eric', 'Evan', 'Felix', 'Fernando', 'Francisco', 'Gabe', 'Gavin', 'Gio', 'Grant', 'Greg', 'Hector', 'Henry', 'Hiro', 'Ian', 'Ivan', 'Jace', 'Jack', 'Jake', 'James', 'Jared', 'Jasper', 'Javier', 'Jay', 'Jesse', 'Joel', 'Jonah', 'Jordan', 'Juan', 'Julian', 'Junior', 'Kai', 'Kaleb', 'Keon', 'Kevin', 'Kyle', 'Lance', 'Landon', 'Leo', 'Logan', 'Lorenzo', 'Lucas', 'Malik', 'Manny', 'Mario', 'Mason', 'Matt', 'Micah', 'Miguel', 'Miles', 'Nate', 'Nathan', 'Noah', 'Omar', 'Oscar', 'Pablo', 'Pedro', 'Preston', 'Quinn', 'Rashad', 'Reed', 'Rhys', 'Ricky', 'Riley', 'Rob', 'Roberto', 'Rodrigo', 'Ryan', 'Ryo', 'Sam', 'Santiago', 'Sean', 'Sergio', 'Seth', 'Simon', 'Taj', 'Takumi', 'Tanner', 'Teo', 'Terrell', 'Theo', 'Tomas', 'Trey', 'Troy', 'Tucker', 'Ty', 'Vince', 'Wade', 'Wes', 'Will', 'Xavier', 'Zach', 'Zane']),
    last: C.NAMES.last.concat(['Abreu', 'Acosta', 'Adler', 'Akers', 'Aldana', 'Alston', 'Archer', 'Arroyo', 'Ashby', 'Avila', 'Baez', 'Baird', 'Banks', 'Barrera', 'Bauer', 'Becker', 'Bell', 'Benitez', 'Blanco', 'Booker', 'Bowman', 'Boyd', 'Bradley', 'Brennan', 'Bridges', 'Burke', 'Bush', 'Cabrera', 'Caldwell', 'Camacho', 'Cannon', 'Carrillo', 'Carver', 'Chang', 'Chavez', 'Choi', 'Clarke', 'Coleman', 'Conley', 'Contreras', 'Cooper', 'Cortez', 'Crane', 'Cruz', 'Dalton', 'Daniels', 'Darby', 'Dixon', 'Dominguez', 'Doyle', 'Duarte', 'Duncan', 'Durant', 'Easton', 'Escobar', 'Espinoza', 'Estrada', 'Farrell', 'Felder', 'Fischer', 'Fleming', 'Flores', 'Ford', 'Foster', 'Fowler', 'Franco', 'Gallagher', 'Garza', 'Gibson', 'Gomez', 'Grady', 'Graves', 'Guerra', 'Hale', 'Hammond', 'Harper', 'Hayes', 'Hendricks', 'Herrera', 'Hicks', 'Hoffman', 'Huang', 'Hughes', 'Ingram', 'Jacobs', 'Jimenez', 'Kaplan', 'Keller', 'Kendrick', 'Kim', 'Knox', 'Lam', 'Landry', 'Lawson', 'Leal', 'Lopez', 'Lowe', 'Lucero', 'Maddox', 'Maldonado', 'Marsh', 'Medina', 'Meyer', 'Molina', 'Morrow', 'Murphy', 'Nash', 'Navarro', 'Nguyen', 'Nolan', 'Novak', 'Okafor', 'Olsen', 'Osborne', 'Pacheco', 'Padilla', 'Park', 'Paxton', 'Pena', 'Perry', 'Pham', 'Pierce', 'Quintero', 'Ramirez', 'Reyes', 'Rhodes', 'Rios', 'Rivera', 'Rojas', 'Ross', 'Ruiz', 'Salazar', 'Sandoval', 'Serrano', 'Shaw', 'Silva', 'Soto', 'Stanton', 'Strickland', 'Suarez', 'Tate', 'Torres', 'Tran', 'Tucker', 'Vargas', 'Vega', 'Wagner', 'Walsh', 'Ward', 'Watts', 'Webb', 'Wolfe', 'Wong', 'Yamamoto', 'Young', 'Zhang']),
  };


  /*
   * Career mode. One high school game, one college game, the draft, then up
   * the minors to the majors. Every game is a save situation.
   *   hitterAdj        added to every hitter rating at this level
   *   innings          game length (you pitch the top of the last inning)
   *   savesToPromote   net saves (saves minus blown saves) to move up
   *   minOutings       ...and at least this many outings at the level first
   *   growth           automatic attribute gains when you reach the level (you're still growing)
   *   bar              the stuff (C.talent) the level expects; below it, hitters hit you harder
   */
  C.CAREER_LEVELS = [
    { id: 'HS', bar: 0, name: 'High School', short: 'HS', innings: 7, hitterAdj: -24, rounds: ['Quarterfinal', 'Semifinal', 'State Championship'], growth: {} },
    { id: 'COL', bar: 60, name: 'College', short: 'COL', innings: 9, hitterAdj: -15, rounds: ['Regional', 'National Semifinal', 'National Championship'], growth: {} },
    { id: 'R', bar: 68, name: 'Rookie Ball', short: 'ROK', innings: 9, hitterAdj: -13, savesToPromote: 2, minOutings: 5, growth: {} },
    { id: 'A', bar: 72, name: 'Single-A', short: 'A', innings: 9, hitterAdj: -11, savesToPromote: 3, minOutings: 6, growth: {} },
    { id: 'HA', bar: 77, name: 'High-A', short: 'A+', innings: 9, hitterAdj: -8, savesToPromote: 3, minOutings: 6, growth: {} },
    { id: 'AA', bar: 82, name: 'Double-A', short: 'AA', innings: 9, hitterAdj: -5, savesToPromote: 4, minOutings: 8, growth: {} },
    { id: 'AAA', bar: 88, name: 'Triple-A', short: 'AAA', innings: 9, hitterAdj: -2, savesToPromote: 4, minOutings: 8, growth: {} },
    { id: 'MLB', bar: 95, name: 'Pro League', short: 'PRO', innings: 9, hitterAdj: 0, growth: {} },
  ];

  // Starting builds for a high school closer. Balanced in simulation so each
  // one saves about as many games as the others.
  C.ARCHETYPES = {
    power: { perks: { good: 'whiff', bad: 'paint' }, label: 'Power arm', desc: 'Big fastball, wild at times.', attributes: { velocity: 89, control: 36, movement: 41, stamina: 40, composure: 38 }, repertoire: [{ type: 'FF', rating: 58 }, { type: 'SL', rating: 43 }] },
    finesse: { perks: { good: 'paint', bad: 'whiff' }, label: 'Finesse', desc: 'Hits spots and changes speeds.', attributes: { velocity: 84, control: 50, movement: 48, stamina: 46, composure: 45 }, repertoire: [{ type: 'FF', rating: 43 }, { type: 'CU', rating: 46 }, { type: 'CH', rating: 41 }] },
    sinker: { perks: { good: 'gb', bad: 'starter' }, label: 'Sinkerballer', desc: 'Heavy sinker, lots of grounders.', attributes: { velocity: 86, control: 42, movement: 44, stamina: 45, composure: 40 }, repertoire: [{ type: 'SI', rating: 45 }, { type: 'SL', rating: 40 }] },
    breaking: { perks: { good: 'decept', bad: 'iron' }, label: 'Breaking artist', desc: 'A fastball and changeup that set up a big, sharp curveball.', attributes: { velocity: 85, control: 43, movement: 48, stamina: 44, composure: 43 }, repertoire: [{ type: 'FF', rating: 44 }, { type: 'CH', rating: 42 }, { type: 'CU', rating: 55 }] },
    workhorse: { perks: { good: 'rubber', bad: 'gb' }, label: 'Workhorse', desc: 'Built for volume: big stamina, and his arm bounces back fast between games.', attributes: { velocity: 86, control: 42, movement: 42, stamina: 62, composure: 40 }, repertoire: [{ type: 'FT', rating: 46 }, { type: 'SL', rating: 42 }, { type: 'CH', rating: 38 }] },
    iceveins: { perks: { good: 'clutch', bad: 'platoon' }, label: 'Ice veins', desc: 'Nothing rattles him. Keeps his command when the bases are loaded and the crowd is screaming.', attributes: { velocity: 86, control: 45, movement: 45, stamina: 42, composure: 62 }, repertoire: [{ type: 'FF', rating: 50 }, { type: 'SL', rating: 49 }] },
    submariner: { perks: { good: 'platoon', bad: 'hold' }, label: 'Submariner', desc: 'Throws from under his belt. Slow, but the ball rises and runs from an angle hitters never see.', delivery: 'sub', attributes: { velocity: 84, control: 42, movement: 46, stamina: 44, composure: 42 }, repertoire: [{ type: 'FT', rating: 44 }, { type: 'SL', rating: 44 }, { type: 'CC', rating: 42 }] },
    flamethrower: { perks: { good: 'whiff', bad: 'paint' }, label: 'Flamethrower (Not Recommended)', desc: 'Throws 98 out of high school and nothing else. One pitch, no control, no feel. High risk, on purpose.', unbalanced: true, pitchLock: true,
      attributes: { velocity: 98, control: 1, movement: 1, stamina: 1, composure: 1 }, repertoire: [{ type: 'FF', rating: 55 }] },
    blank: { label: 'Blank slate', desc: 'Build your own: spread the points and pick two pitches. Less total talent than the other builds.', blank: true,
      attributes: { velocity: 84, control: 33, movement: 33, stamina: 33, composure: 33 }, repertoire: [{ type: 'FF', rating: 38 }, { type: 'SL', rating: 38 }],
      points: 22, veloCost: 3, veloMax: 4, attrMax: 55 },
  };
  /*
   * Perks: mirrored tracks that run bad <- neutral -> good. Each track has a hidden value
   * from -100 to 100 that moves with how you actually pitch. At +60 you earn the good perk,
   * at -60 you're stuck with the bad one. Each archetype starts with one of each.
   */
  C.PERKS = {
    whiff: { good: 'Whiff Artist', bad: 'Hittable', goodDesc: 'Nastier with two strikes.', badDesc: 'Hitters put the ball in play with two strikes.', how: 'Strikeouts with two strikes vs hits with two strikes' },
    clutch: { good: 'Big Game', bad: 'Chokes', goodDesc: 'Pressure barely touches your command, and you shake off traffic.', badDesc: 'Pressure wrecks your command.', how: 'Saves vs blown saves with the game on the line' },
    gb: { good: 'Groundballer', bad: 'Flyballer', goodDesc: 'More grounders, fewer homers.', badDesc: 'More fly balls, more homers.', how: 'Ground balls vs fly balls' },
    decept: { good: 'Deceptive', bad: 'Tipping Pitches', goodDesc: 'Every pitch plays up a bit.', badDesc: 'Hitters see it coming.', how: 'Mixing pitches vs being predictable' },
    paint: { good: 'Painter', bad: 'Wild Thing', goodDesc: 'Tighter command.', badDesc: 'Wider misses.', how: 'Hitting your spots vs walks' },
    iron: { good: 'Iron Arm', bad: 'Glass Arm', goodDesc: 'Half the injury risk.', badDesc: 'Double the injury risk.', how: 'Pitching fresh vs pitching tired (and steroids)' },
    rubber: { good: 'Rubber Arm', bad: 'Slow Recovery', goodDesc: 'Less energy per outing and faster recovery.', badDesc: 'Your arm takes longer to bounce back.', how: 'Ice baths and rest vs pitching on a tired arm' },
    hold: { good: 'Pickoff Artist', bad: 'Lead Feet', goodDesc: 'Runners rarely steal, and your pickoffs work.', badDesc: 'Runners run on you.', how: 'Pickoffs and caught stealing vs stolen bases' },
    starter: { good: 'Closer Mentality', bad: 'Slow Starter', goodDesc: 'Sharp from the first batter.', badDesc: 'Shaky against the first batter.', how: 'Retiring the first batter you face' },
    memory: { good: 'Short Memory', bad: 'Rattled', goodDesc: 'Hits roll off you.', badDesc: 'One hit turns into three.', how: 'Getting the next batter out after a hit' },
    platoon: { good: 'Same-Side Killer', bad: 'Platoon Split', goodDesc: 'Better against same-side hitters.', badDesc: 'Worse against opposite-side hitters.', how: 'Results against same-side hitters' },
  };
  // Painter / Wild Thing: walks and HBPs push toward Wild Thing; command only nudges the track,
  // and missing spots can't hurt you in an outing with no walk or HBP
  C.PAINT = { spot: 0.5, base: 0.3, scale: 12, min: -1.5, max: 3, walk: -5, hbp: -3 };
  C.PERK_EARN = 60;      // track value to earn a perk (or -60 to get stuck with the bad one)
  C.PERK_START = 70;     // where an archetype's starting perks begin
  // energy use and recovery, from the Rubber Arm / Slow Recovery perk
  C.armPerk = (perks) => {
    const v = perks && perks.rubber;
    return v === 'good' ? { cost: 0.75, recovery: 1.5 } : v === 'bad' ? { cost: 1.15, recovery: 0.7 } : { cost: 1, recovery: 1 };
  };

  /*
   * Money. You get paid every outing, bonuses for saves, a signing bonus when
   * you're drafted, and real contracts in the majors. Spend it on off-day
   * training, an agent, a house and a car.
   */
  C.MONEY = {
    startCash: 200,                    // summer-job savings in high school
    pay: { HS: 0, COL: 1000, R: 900, A: 1200, HA: 1600, AA: 2200, AAA: 3500 }, // per outing (college is an NIL deal)
    saveBonus: { HS: 0, COL: 500, R: 500, A: 600, HA: 800, AA: 1200, AAA: 2000, MLB: 25000 },
    cleanBonus: { HS: 0, COL: 250, R: 250, A: 300, HA: 400, AA: 600, AAA: 1000, MLB: 10000 }, // perfect outing
    // signing bonus after taxes, so a first-rounder can't buy the big house on day one
    draftBonus: (round) => Math.round(round <= 1 ? 1200000 : round <= 2 ? 600000 : round <= 3 ? 350000 : round <= 5 ? 200000 : round <= 10 ? 100000 : 40000),
    // pro seasons (A ball to the majors) are this many games; most are simulated and
    // you only pitch the ones that turn into save chances
    seasonGames: 60,
    // minor-league pay is per game on the schedule (you're paid whether you pitch or not)
    dayPayShare: 0.35,  // of the old per-outing number in pay{}
    mlbMin: 780000,
    // Pro League contracts. Service time is counted in seasons on the big-league roster
    // (a day on the roster is 1/60 of a year).
    arbYears: 3,        // service years before you can go to salary arbitration
    faYears: 6,         // service years before free agency
    preArbRaise: 40000, // per service year on top of the minimum
    // what a closer is worth for a season, from last season and the career
    // a season's saves and holds (as if 60 games), career saves + 0.4 x career holds, and ERA
    value: (sv, era, tot, hld) => Math.max(900000, 2000000 + sv * 350000 + (hld || 0) * 150000 + tot * 20000 - Math.max(0, era - 3) * 700000),
    arbShare: [0.4, 0.6, 0.8], // arbitration pays this share of full value in years 1, 2, 3
    maxSalary: 30000000,
    tradeDeadline: 40,  // game of the season
    agentCut: 0.05,     // of everything you earn after you hire one
    agentBoost: 0.2,    // on contracts and the signing bonus
    agentFee: 5000,
  };

  // What you can do on the off day before each game (one per day)
  C.OFFDAY = {
    // cost per level for the paid ones
    price: {
      coach: { HS: 300, COL: 800, R: 1200, A: 1500, HA: 2000, AA: 3000, AAA: 5000, MLB: 40000 },
      gym: { HS: 200, COL: 600, R: 800, A: 1000, HA: 1400, AA: 2000, AAA: 3500, MLB: 30000 },
    },
    learnSessions: 3,   // coaching sessions to learn a new pitch
    newPitchRating: 40,
    prep: {
      film: { composure: 8, control: 4 },  // next game only
      rest: {},
    },
  };


  /* ---------- bullpen roles, trust and promotions ---------- */
  // Eight or ten arms in every bullpen (staff size): you take one slot. Order = the depth chart, best first.
  C.BULLPEN = {
    // staff size, picked at career start: small for 60-game seasons, large for 81 and 162
    staffs: {
      small: { label: 'Small staff', desc: '1 closer, 1 setup man, 3 middle relievers, 3 long relievers', slots: ['CL', 'SET', 'MID', 'MID', 'MID', 'LR', 'LR', 'LR'], rec: [60] },
      large: { label: 'Large staff', desc: '1 closer, 2 setup men, 4 middle relievers, 3 long relievers', slots: ['CL', 'SET', 'SET', 'MID', 'MID', 'MID', 'MID', 'LR', 'LR', 'LR'], rec: [81, 162] },
    },
    roles: {
      CL: { name: 'Closer', short: 'CL', inning: '9th inning', leverage: 1.25, bonus: 1, clean: 1 },
      SET: { name: 'Setup man', short: 'SU', inning: '8th inning', leverage: 1.1, bonus: 0.4, clean: 0.75 },
      MID: { name: 'Middle relief', short: 'MR', inning: '6th-7th innings', leverage: 1.0, bonus: 0.4, clean: 0.5 },
      LR: { name: 'Long relief', short: 'LR', inning: 'blowouts and early exits', leverage: 0.6, bonus: 0, clean: 0.25 },
    },
    // teammates by role (1st, 2nd... arm in that role): ability vs the level's bar, starting team trust (minors / Pro League)
    ability: { CL: [6], SET: [3, 2], MID: [1, 0, -1, -1.5], LR: [-4, -4, -5] },
    trustMinor: { CL: [70], SET: [58, 54], MID: [48, 46, 44, 42], LR: [32, 28, 26] },
    trustPro: { CL: [80], SET: [66, 62], MID: [52, 50, 48, 46], LR: [34, 30, 28] },
    proCloserSpread: 10,   // some clubs have a shaky closer: that's where a rookie can close
    incumbency: 6,         // a challenger must beat the holder by this much team trust
    step: 0.7,             // team trust per outing = (raw - center) x leverage x step
    center: 1.5,
    drift: 0.05,           // team trust slides this share toward org trust (teammates: their anchor) per outing
    anchorMinor: 55, anchorPro: 68, anchorPerA: 3,
    injury: 0.012,         // teammate injury chance per appearance
    rookieCap: 70,         // team trust ceiling on your first Pro League call-up
    restPitches: 30,       // 30+ pitches yesterday: needs a day
    holdBonus: 0.4,        // a hold pays this share of the level's save bonus
    minEnergy: 40,         // the manager sits you below this much arm energy
    // the rotation: starter pitch limits
    starterLimit: { MLB: 95, minor: 88 }, starterSpread: 8,
  };
  // the front office: org trust and the rolling evaluation
  C.ORGTRUST = {
    pedigree: (round) => (round <= 1 ? 70 : round <= 2 ? 62 : round <= 3 ? 56 : round <= 5 ? 50 : round <= 10 ? 44 : 38),
    every: 4,             // reviews every this many outings
    pull: 0.25,           // org trust moves this share toward its target per review
    typicalAge: { R: 19, A: 20, HA: 21, AA: 22, AAA: 24, MLB: 26 },
    events: { promoted: 4, demoted: -6, allStar: 3, roy: 5, caught: -15, tradeAsk: -8, brokenPromise: -4 },
    evalWindow: 12,
  };
  C.PROMO = {
    gap: { R: 12, A: 12, HA: 10, AA: 10, AAA: 8 },          // talent >= next bar - gap
    score: { R: 58, A: 60, HA: 62, AA: 64, AAA: 68 },        // promotion score threshold
    minEval: 55,
    opening: 0.45, openingPerIL: 0.15, septOpening: 0.7, septAt: 50 / 60,
    demote: 20, demotePro: 25, demoteMinOutings: 8, optionDays: 10,
    protectService: 5,     // years of service (or a free-agent deal) and you can't be optioned
    collegeStart: 'A',     // college picks from these rounds start in Single-A
    collegeStartRounds: 10,
  };
  // free agency: the role a club promises, and what it pays for it
  C.FA_ROLE = { margin: 5, unsettled: 65, pay: { CL: 1, SET: 0.75, MID: 0.5 }, window: 10 };

  /* ---------- league setup: season length and league size (picked at career start) ---------- */
  C.LEAGUE_OPTS = {
    games: [{ v: 60, label: '60 games (recommended)' }, { v: 81, label: '81 games' }, { v: 162, label: '162 games' }],
    teams: [{ v: 12, label: '12 teams' }, { v: 18, label: '18 teams' }, { v: 30, label: '30 teams' }],
    defaults: { games: 60, teams: 12, staff: 'small' },
  };
  // more Pro League clubs for bigger leagues: real big-league cities, made-up nicknames.
  // div18 / div30: division inside the conference for those league sizes
  C.ORGS_MORE = [
    { name: 'Washington Monuments', abbr: 'WSH', color: '#e03131', conf: 'East' },
    { name: 'Detroit Ironworks', abbr: 'DET', color: '#5c7cfa', conf: 'East' },
    { name: 'St. Louis Archers', abbr: 'STL', color: '#ff6b6b', conf: 'East' },
    { name: 'Dallas Stampede', abbr: 'DAL', color: '#228be6', conf: 'West' },
    { name: 'San Diego Sea Lions', abbr: 'SD', color: '#c0a16b', conf: 'West' },
    { name: 'Minneapolis Lumberjacks', abbr: 'MIN', color: '#40c057', conf: 'West' },
    { name: 'Baltimore Harbor Hawks', abbr: 'BAL', color: '#fd7e14', conf: 'East' },
    { name: 'Pittsburgh Bridgemen', abbr: 'PIT', color: '#fab005', conf: 'East' },
    { name: 'Cleveland Shoremen', abbr: 'CLE', color: '#1c7ed6', conf: 'East' },
    { name: 'Cincinnati Riverboats', abbr: 'CIN', color: '#f03e3e', conf: 'East' },
    { name: 'Tampa Bay Manatees', abbr: 'TB', color: '#22b8cf', conf: 'East' },
    { name: 'New York Boroughs', abbr: 'NYB', color: '#748ffc', conf: 'East' },
    { name: 'Milwaukee Millers', abbr: 'MIL', color: '#ffd8a8', conf: 'West' },
    { name: 'Kansas City Plainsmen', abbr: 'KC', color: '#4c6ef5', conf: 'West' },
    { name: 'Phoenix Scorpions', abbr: 'PHX', color: '#e8590c', conf: 'West' },
    { name: 'Anaheim Surf', abbr: 'ANA', color: '#d6336c', conf: 'West' },
    { name: 'Chicago Elevated', abbr: 'CHE', color: '#94d82d', conf: 'West' },
    { name: 'Los Angeles Starlights', abbr: 'LAS', color: '#be4bdb', conf: 'West' },
  ];
  C.DIVISIONS = ['North', 'Central', 'South'];
  // division by abbreviation, for the 18- and 30-team leagues
  C.DIVS = {
    18: { BOS: 'North', TOR: 'North', DET: 'North', NY: 'Central', PHI: 'Central', WSH: 'Central', ATL: 'South', MIA: 'South', STL: 'South',
      SEA: 'North', SF: 'North', MIN: 'North', CHI: 'Central', DEN: 'Central', DAL: 'Central', LA: 'South', HOU: 'South', SD: 'South' },
    30: { BOS: 'North', TOR: 'North', DET: 'North', CLE: 'North', PIT: 'North', NY: 'Central', NYB: 'Central', PHI: 'Central', WSH: 'Central', BAL: 'Central',
      ATL: 'South', MIA: 'South', STL: 'South', CIN: 'South', TB: 'South',
      SEA: 'North', SF: 'North', MIN: 'North', MIL: 'North', CHE: 'North', CHI: 'Central', DEN: 'Central', DAL: 'Central', KC: 'Central', LAS: 'Central',
      LA: 'South', HOU: 'South', SD: 'South', PHX: 'South', ANA: 'South' },
  };
  // farm towns for the extra clubs: prefix by club, suffix by level (Rookie..Triple-A)
  C.FARM_MORE = {
    prefix: ['Ash', 'Birch', 'Cedar', 'Elm', 'Fern', 'Hazel', 'Iron', 'Kings', 'Laurel', 'Marble', 'Oak', 'Pine', 'Quarry', 'Raven', 'Stone', 'Thorn', 'Willow', 'Amber'],
    suffix: ['ford', 'field', 'ton', 'brook', 'dale'],
    nick: ['Hornets', 'Rivermen', 'Pioneers', 'Grizzlies', 'Mudcats', 'Lumberkings', 'Whippets', 'Bluejays', 'Mariners', 'Rattlers', 'Owls', 'Coyotes', 'Trappers', 'Badgers', 'Kestrels', 'Bison', 'Pelicans', 'Sluggers', 'Herons', 'Wranglers', 'Foxes', 'Ospreys', 'Drillers', 'Muskrats', 'Ferrets', 'Comets', 'Prowlers', 'Larks', 'Thunder', 'Mallards'],
  };
  // playoff formats by league size; series lengths (wins needed) by season length
  C.PLAYOFFS = {
    12: { perConf: 2, divWinners: false, rounds: ['conf', 'final'] },
    18: { perConf: 4, divWinners: true, rounds: ['div', 'conf', 'final'] },
    30: { perConf: 6, divWinners: true, byes: 2, rounds: ['wc', 'div', 'conf', 'final'] },
    need: {
      60: { wc: 2, div: 2, conf: 2, final: 3 },
      81: { wc: 2, div: 3, conf: 3, final: 4 },
      162: { wc: 2, div: 3, conf: 4, final: 4 },
    },
    names: { wc: 'Wild Card Series', div: 'Division Series', conf: 'Final', final: 'Championship Series' },
    allStarsPerConf: { 12: 2, 18: 3, 30: 5 },
  };

  /* ---------- fans, the media and the clubhouse ---------- */
  // Three 0-100 ratings: Fans (do the fans like you), Media (how the press writes you up)
  // and Teammates (clubhouse chemistry). Results move them a little, interviews and
  // off-day choices move them more.
  C.MEDIA = {
    start: { fans: 50, media: 50, chem: 50 },
    // a sudden jump in velocity gets noticed: the press may ask about it over the next few games (it never changes test odds)
    veloJump: { mph: 3, games: 3, chance: 0.4 },
    label: { fans: 'Fans', media: 'Media', chem: 'Teammates' },
    // after every game
    result: {
      sv: { fans: 2, media: 1, chem: 1 },
      bs: { fans: -4, media: -2, chem: -1 },
      clean: { fans: 1 },          // a save with nobody on base
      pulled: { fans: -3, chem: -1 },
      playoffMult: 2,              // the fans care twice as much in October
      talkedBs: { fans: -4, media: -3 }, // you talked big last time and then blew it
      talkedSv: { fans: 1, media: 1 },
      caught: { fans: -15, media: -20, chem: -10 },
      skipped: { media: -2 },      // walked past the reporters
    },
    interviewChance: 0.3,          // after a routine save
    blownChance: 0.75,             // after a blown save (playoffs and getting pulled always get one)
    drift: 0.04,                   // every game each rating slides this share of the way back toward 50
    // what the meters do
    composure: { chemPer: 12, fansHi: [70, 2, 85, 3], fansLo: [30, -2, 15, -3] },
    allStarFans: 0.12,             // fan vote: saves of credit per point of Fans over 50
    contractPerMedia: 0.0025,      // contract offers +/- 0.25% per point of Media from 50
    hofPerMedia: 0.1,
    tradeLowChem: 30, tradeLowChemAdd: 0.15,
    // endorsements: paid per game in pro ball when Fans and Media average over 60
    endorse: { R: 150, A: 250, HA: 400, AA: 800, AAA: 1500, MLB: 90000 },
    endorseFloor: 60,
    // off days
    autographs: { fans: 4 },
    dinner: { chem: 6, price: { HS: 150, COL: 400, R: 600, A: 800, HA: 1000, AA: 1500, AAA: 2500, MLB: 25000 } },
    newCity: 0.5,                  // a trade pulls Fans and Teammates halfway back to 50
    outlet: { HS: 'the local paper', COL: 'the campus paper', R: 'the beat writer', A: 'the beat writer', HA: 'the beat writer', AA: 'the beat writer', AAA: 'the beat writer', MLB: 'reporters at your locker' },
    // what you can say, by tone. fx are changes to fans/media/chem.
    tones: {
      team: { fans: 1, media: 1, chem: 3 },
      thanks: { fans: 4, media: 1 },
      cocky: { fans: 3, media: 2, chem: -1, talk: true },
      cliche: { media: -1 },
      own: { fans: 2, media: 2, chem: 3 },
      blame: { fans: -1, media: -3, chem: -6 },
      angry: { fans: 1, media: -2, chem: -4 },
      respect: { fans: 1, media: 2 },
      trash: { fans: 3, media: 3, chem: -1, fire: true },
      sorry: { fans: 4, media: 5, chem: 3 },
      deny: { fans: -2, media: -6 },
      nocomment: { media: -2 },
      work: { fans: 2, media: 1 },
    },
    questions: {
      save: { q: 'Another one in the books. What was working tonight?', a: [['team', 'Credit to the catcher. He called a great game.'], ['cocky', "Nobody's touching me right now."], ['cliche', 'Just trying to throw strikes and get outs.']] },
      clean: { q: 'Nobody reached base. Did you feel unhittable out there?', a: [['cocky', 'Honestly? Yeah. Good luck to whoever is next.'], ['thanks', 'That crowd had me fired up. They were incredible.'], ['cliche', 'One pitch at a time.']] },
      blown: { q: 'Rough night. What happened out there?', a: [['own', "That's on me. I'll be better tomorrow."], ['blame', "The defense didn't help me, and that zone was tiny."], ['cliche', "Baseball's a funny game."]] },
      pulled: { q: 'The manager came to get you. Were you upset?', a: [['own', "He made the right call. I didn't have it."], ['angry', 'I wanted the ball. Go ask him why he took it.'], ['cliche', "It's his call. I'll be ready next time."]] },
      playoffSv: { q: 'Huge save with everything on the line. How does that feel?', a: [['thanks', 'This place was shaking. The fans carried us.'], ['cocky', "This is what I'm here for. Give me the ball."], ['team', 'Twenty-five guys won that game, not me.']] },
      playoffBs: { q: 'You had the series in your hands. What went wrong?', a: [['own', "I let the guys down. I'll own it."], ['blame', "I made my pitches. They didn't get called."], ['cliche', "We'll regroup and come back tomorrow."]] },
      milestone: { q: 'Big milestone tonight. What does it mean to you?', a: [['thanks', 'I owe it to the fans. They have been there every night.'], ['team', "It's for the guys in this room."], ['cocky', "It's the first of a lot more."]] },
      rival: { q: 'You and {name} again. What is going on between you two?', a: [['respect', "He's a great hitter. I respect him."], ['trash', '{trash}'], ['cliche', 'He is just another guy in the lineup.']] },
      velo: { q: "You're throwing {mph} harder than you were. People are asking questions. What changed?", a: [['work', 'Hard work. I lived in the weight room.'], ['angry', "If you're asking if I'm clean, just ask."], ['nocomment', "I'm not getting into that."]] },
      caught: { q: 'You failed a drug test. Anything to say?', a: [['sorry', 'I made a mistake. I apologize to my teammates and the fans.'], ['deny', "I've never taken anything. The test is wrong."], ['nocomment', 'No comment.']] },
    },
  };

  /* ---------- broadcast ---------- */
  // Walk-out songs: made-up bands, synthesized riffs (bpm, minor-ish scale steps, feel)
  C.SONGS = [
    { name: 'Lights Out', artist: 'The Night Shift', bpm: 140, root: 41, riff: [0, 0, 3, 5, 0, 0, 7, 5], feel: 'rock' },
    { name: 'Ninth Inning Heat', artist: 'Bullpen Phone', bpm: 150, root: 40, riff: [0, 12, 10, 7, 0, 3, 5, 3], feel: 'metal' },
    { name: 'Close It Down', artist: 'Dead Arm', bpm: 128, root: 43, riff: [0, 3, 0, 5, 7, 5, 3, 0], feel: 'rock' },
    { name: 'Glass Jaw', artist: 'Low Hanging Fruit', bpm: 96, root: 38, riff: [0, 0, 0, 3, 0, 0, 5, 3], feel: 'hiphop' },
    { name: 'Gas Can', artist: 'Two-Seam Theory', bpm: 165, root: 45, riff: [0, 7, 0, 10, 0, 7, 12, 10], feel: 'punk' },
    { name: 'Door Slammer', artist: 'Mercy Rule', bpm: 120, root: 36, riff: [0, 0, 7, 0, 5, 0, 3, 0], feel: 'hiphop' },
    { name: 'Sirens', artist: 'Code Red Club', bpm: 132, root: 42, riff: [0, 12, 0, 12, 10, 12, 7, 12], feel: 'electro' },
    { name: 'Thunder Road Trip', artist: 'The Pine Tar Kids', bpm: 112, root: 40, riff: [0, 4, 7, 4, 9, 7, 4, 2], feel: 'country' },
    { name: 'Game Over', artist: 'Extra Innings', bpm: 140, root: 44, riff: [0, 3, 7, 10, 7, 3, 0, -2], feel: 'electro' },
    { name: 'Fireballer', artist: 'Radar Gun', bpm: 156, root: 39, riff: [0, 0, 1, 0, 0, 0, 6, 5], feel: 'metal' },
  ];
  C.BROADCAST = {
    replaySlow: 2.6,       // replays run this many times slower
    lowerThirdMs: 3600,
  };

  // asking your agent for a trade: a chance, never a promise
  C.TRADE_REQUEST = { base: 0.35, lowChem: 0.2, bigSalary: 0.15, noTrade: 0.05, perTalent: 0.01, min: 0.1, max: 0.75, fx: { fans: -5, media: -3, chem: -6 } };

  // legacy careers: your retired player's kid gets a small head start
  C.LEGACY = {
    attr: 1, starAttr: 2, hofAttr: 3,   // + control, movement and composure (HOF parent: +1 mph too)
    starSaves: 200,                      // career Pro League saves for a "star" parent
    inherit: 0.02, inheritMax: 250000,   // a slice of the family fortune
    stock: 2,                            // scouts know the name: draft stock
    fame: { fans: 6, media: 6 }, starFame: { fans: 10, media: 10 }, hofFame: { fans: 15, media: 12 },
    shame: { fans: -5, media: -10 },     // the parent was banned
  };

  /* ---------- rivalries ---------- */
  // Hitters remember you. After a few at-bats one of them may own you, or you own him.
  C.RIVAL = {
    minPa: 4,
    ownsHr: 2, ownsHrRate: 0.15, ownsHits: 3, ownsAvg: 0.45, // he owns you: homers in 15% of trips, or 3+ hits batting .450
    ownedK: 3, ownedAvg: 0.1,      // you own him: 3+ strikeouts and batting .100 or worse
    sitsMin: 6, sitsShare: 0.45,   // he sits on a pitch you've thrown him this much
    sits: { contact: 0.05, quality: 0.06 },
    owns: { contact: 0.03, quality: 0.03 },      // he's had your number
    owned: { chase: 0.05, contact: -0.03 },      // he's pressing against you
    fired: { swing: 0.04, quality: 0.03, contact: -0.02 }, // you hit him or talked trash
    fireGames: 3,                  // talking trash fires him up for this many games against him
  };

  /*
   * Training investments: bought with cash, kept for the rest of your career.
   * Each tier replaces the one before (you pay the full price of the new tier).
   * Returns shrink as you get better, so money can't buy a 99.
   */
  C.STAFF = {
    recovery: { label: 'Recovery', tiers: [
      { name: 'Cryotherapy chamber', price: 150000, recovery: 1.2, injury: 0.85 },
      { name: 'Private recovery suite', price: 750000, recovery: 1.4, injury: 0.7 },
      { name: 'Personal medical staff', price: 3000000, recovery: 1.6, injury: 0.55 },
    ], desc: 'Your arm bounces back faster between games and gets hurt less.' },
    lab: { label: 'Pitching lab', tiers: [
      { name: 'Motion-capture lab pass', price: 250000, extra: 0.25 },
      { name: 'Private lab membership', price: 1000000, extra: 0.45 },
      { name: 'Your own biomechanics lab', price: 4000000, extra: 0.65 },
    ], desc: 'High-speed cameras and pitch tracking. Bullpens, coaching and strength work have a chance at an extra +1.' },
    staff: { label: 'Personal coaching staff', tiers: [
      { name: 'Personal pitching coach', price: 400000, chance: 0.2, cap: 65 },
      { name: 'Full-time coaching staff', price: 1500000, chance: 0.3, cap: 72 },
      { name: 'Elite coaching staff', price: 6000000, chance: 0.4, cap: 78 },
    ], desc: 'Works with you every day: after each game, a chance at +1 to your weakest rating or pitch below their ceiling.' },
    catcher: { label: 'Private catcher', tiers: [
      { name: 'Bullpen catcher on retainer', price: 120000, pen: 1, extra: 0.5, control: 0 },
      { name: 'Ex-pro catcher on staff', price: 600000, pen: 2, extra: 1, control: 0.5 },
    ], desc: 'Someone to throw to whenever you want. Bullpen sessions give more: a shot at +1, then +1 every time and sometimes +1 control (up to 75). Still less than a paid coaching session.' },
  };
  /*
   * Offseason workouts: one pick every offseason (after the high school tournament,
   * each college year and each pro season). Home workouts are free; the rest cost
   * mult x the price for the level you just finished.
   */
  C.OFFSEASON = {
    price: { HS: 150, COL: 1500, R: 8000, A: 10000, HA: 14000, AA: 20000, AAA: 35000, MLB: 250000 },
    cap: 85, // workouts won't push a rating past this
    tiers: [
      { id: 'home', name: 'Home workouts', mult: 0, gain: 1, stamina: 0, velo: 0, grades: 0,
        desc: 'Free. Lift in the garage and throw into a net: +1 to one rating.' },
      { id: 'facility', name: 'Training facility', mult: 1, gain: 2, stamina: 2, velo: 0.25, grades: 0,
        desc: '+2 to one rating, +2 stamina, and a small shot at +1 mph.' },
      { id: 'academy', name: 'Elite pitching academy', mult: 4, gain: 3, stamina: 3, velo: 0.5, grades: 1,
        desc: '+3 to one rating, +3 stamina, every pitch +1, and a good shot at +1 mph.' },
    ],
  };

  // the offseason pitch lab: learn a new pitch, or reshape one you have into a related pitch
  C.PITCH_LAB = {
    start: { home: 32, facility: 40, academy: 48 }, // a new pitch's grade after a winter of work
    keep: { home: 0.85, facility: 0.93, academy: 1 }, // how much of a reshaped pitch's grade carries over
    reshape: {
      FF: ['FT', 'FC'], FT: ['FF', 'SI'], SI: ['FT'], FC: ['SL', 'FF'],
      SL: ['FC', 'ST', 'SV'], ST: ['SL', 'SV'], SV: ['SL', 'CU'],
      CU: ['KC', 'C6', 'SV'], KC: ['CU', 'C6'], C6: ['CU', 'KC'],
      CH: ['CC', 'KH'], CC: ['CH', 'KH'], KH: ['CH', 'CC'], FS: ['FO', 'KH'], FO: ['FS'],
    },
    // how each change reads on the menu
    how: {
      'FF>FT': 'add run', 'FF>FC': 'cut it', 'FT>FF': 'straighten it out', 'FT>SI': 'more sink', 'SI>FT': 'less sink', 'FC>SL': 'more sweep', 'FC>FF': 'straighten it out',
      'SL>FC': 'tighten it', 'SL>ST': 'more sweep', 'SL>SV': 'more depth', 'ST>SL': 'tighten it', 'ST>SV': 'more depth', 'SV>SL': 'tighten it', 'SV>CU': 'more depth',
      'CU>KC': 'harder', 'CU>C6': 'straight down', 'CU>SV': 'more sweep', 'KC>CU': 'softer', 'KC>C6': 'straight down', 'C6>CU': 'more sweep', 'C6>KC': 'harder',
      'CH>CC': 'more fade', 'CH>KH': 'more drop', 'CC>CH': 'straighter', 'CC>KH': 'more drop', 'KH>CH': 'straighter', 'KH>CC': 'more fade',
      'FS>FO': 'deeper drop', 'FS>KH': 'firmer', 'FO>FS': 'harder',
    },
  };

  // once a year: a winter at an elite training camp
  C.CAMP = { price: 500000, stamina: 3, veloChance: 0.5, gradeAll: 1, cap: 80 };

  /*
   * Countries and the World Baseball Championship (every 4 years, before the season).
   * stars (0.5 to 5): how strong the national team is and how hard it is to make.
   * Half a star: you make it as long as you've been drafted.
   */
  C.COUNTRIES = [
    { id: 'USA', name: 'United States', abbr: 'USA', stars: 5, color: '#1c3f94' },
    { id: 'JPN', name: 'Japan', abbr: 'JPN', stars: 5, color: '#e03131' },
    { id: 'DOM', name: 'Dominican Republic', abbr: 'DOM', stars: 4.5, color: '#1864ab' },
    { id: 'VEN', name: 'Venezuela', abbr: 'VEN', stars: 4, color: '#f59f00' },
    { id: 'PUR', name: 'Puerto Rico', abbr: 'PUR', stars: 4, color: '#c92a2a' },
    { id: 'KOR', name: 'South Korea', abbr: 'KOR', stars: 3.5, color: '#364fc7' },
    { id: 'MEX', name: 'Mexico', abbr: 'MEX', stars: 3.5, color: '#2b8a3e' },
    { id: 'CUB', name: 'Cuba', abbr: 'CUB', stars: 3.5, color: '#1971c2' },
    { id: 'CAN', name: 'Canada', abbr: 'CAN', stars: 3, color: '#e03131' },
    { id: 'TPE', name: 'Taiwan', abbr: 'TPE', stars: 3, color: '#1c7ed6' },
    { id: 'NED', name: 'Netherlands', abbr: 'NED', stars: 2.5, color: '#f76707' },
    { id: 'PAN', name: 'Panama', abbr: 'PAN', stars: 2.5, color: '#c2255c' },
    { id: 'COL', name: 'Colombia', abbr: 'COL', stars: 2, color: '#fab005' },
    { id: 'AUS', name: 'Australia', abbr: 'AUS', stars: 2, color: '#2f9e44' },
    { id: 'ITA', name: 'Italy', abbr: 'ITA', stars: 2, color: '#0c8599' },
    { id: 'ISR', name: 'Israel', abbr: 'ISR', stars: 1.5, color: '#339af0' },
    { id: 'NCA', name: 'Nicaragua', abbr: 'NCA', stars: 1.5, color: '#1c7ed6' },
    { id: 'GBR', name: 'Great Britain', abbr: 'GBR', stars: 1.5, color: '#364fc7' },
    { id: 'CHN', name: 'China', abbr: 'CHN', stars: 1, color: '#c92a2a' },
    { id: 'GER', name: 'Germany', abbr: 'GER', stars: 1, color: '#495057' },
    { id: 'CZE', name: 'Czech Republic', abbr: 'CZE', stars: 1, color: '#1864ab' },
    { id: 'BRA', name: 'Brazil', abbr: 'BRA', stars: 1, color: '#2b8a3e' },
    { id: 'FRA', name: 'France', abbr: 'FRA', stars: 0.5, color: '#1c3f94' },
    { id: 'ESP', name: 'Spain', abbr: 'ESP', stars: 0.5, color: '#e8590c' },
    { id: 'RSA', name: 'South Africa', abbr: 'RSA', stars: 0.5, color: '#2f9e44' },
    { id: 'NZL', name: 'New Zealand', abbr: 'NZL', stars: 0.5, color: '#212529' },
  ];
  C.country = (id) => C.COUNTRIES.find((c) => c.id === id) || C.COUNTRIES[0];
  C.WBC = {
    name: 'World Baseball Championship',
    everyAge: 4, atAge: 2,         // held the spring you turn 22, 26, 30, 34...
    need: (stars) => (stars <= 0.5 ? 0 : 58 + stars * 10), // stuff (C.talent) to make the roster
    proOnly: 4,                    // from this many stars you also have to be in the Pro League
    rounds: ['Pool game 1', 'Pool game 2', 'Pool game 3', 'Quarterfinal', 'Semifinal', 'Final'],
    saveChance: 0.55,              // share of games that come down to a save; the rest are simmed
    poolGames: 3, poolWins: 2,     // win 2 of 3 to get out of the pool
    adj: (stars) => Math.round(-14 + stars * 3),   // opposing hitters
    bar: (stars) => Math.round(66 + stars * 6),
    hofTitle: 3, hofPlayed: 1,
  };

  // Things to buy. value = what it adds to net worth (cars lose value each season)
  C.ASSETS = {
    // the top two of each only come with a big-league contract
    // house: recovery = arm energy back on off days (x); car: fans = where your Fans rating settles (+)
    house: [
      { name: 'Living with your parents', price: 0, recovery: 1 },
      { name: 'Studio apartment', price: 15000, recovery: 1.03 },
      { name: 'Two-bedroom apartment', price: 60000, recovery: 1.06 },
      { name: 'Condo downtown', price: 450000, recovery: 1.1 },
      { name: 'House in the suburbs', price: 1600000, recovery: 1.14 },
      { name: 'Gated estate', price: 6000000, recovery: 1.18 },
      { name: 'Lakefront mansion', price: 18000000, recovery: 1.22 },
    ],
    car: [
      { name: 'Hand-me-down sedan', price: 0, fans: 0 },
      { name: 'Used pickup', price: 22000, fans: 1 },
      { name: 'New SUV', price: 70000, fans: 2 },
      { name: 'Luxury sedan', price: 140000, fans: 4 },
      { name: 'Sports car', price: 320000, fans: 6 },
      { name: 'Supercar', price: 900000, fans: 8 },
      { name: 'Hypercar', price: 3000000, fans: 10 },
    ],
    carDepreciation: 0.15,
  };

  /*
   * Steroids (career mode, pro ball only). You buy a cycle; it lasts `games`
   * outings and boosts your ratings for those games only. Every game on a cycle, and for
   * `clearGames` after it, there's a drug test. Getting caught costs you.
   */
  C.PEDS = {
    games: 5,
    clearGames: 3,
    boost: { velocity: 4, stamina: 15, movement: 8, composure: -6 },
    price: { R: 2500, A: 3000, HA: 4000, AA: 6000, AAA: 10000, MLB: 60000 },
    testRate: { R: 0.035, A: 0.04, HA: 0.045, AA: 0.05, AAA: 0.055, MLB: 0.07 }, // per game (halved at Jared's ask, v62)
    clearTestMult: 0.5,
    injuryRate: 0.05,       // per game on a cycle
    injuryVeloLoss: 2,      // permanent, after surgery
    // tiers: price = level price x mult; test = share of the level's test rate (abs = flat rate at every level)
    tiers: {
      test: { name: 'Test', mult: 1, test: 1, injury: 0.05, boost: { velocity: 4, stamina: 15, movement: 8, composure: -6 },
        desc: 'Plain testosterone. Cheap and strong, and the easiest thing to catch.' },
      hgh: { name: 'HGH', mult: 4, test: 0.75, injury: 0.045, boost: { velocity: 3, stamina: 18, movement: 7, composure: -5 },
        desc: 'Growth hormone. Harder to find in a urine test.' },
      epo: { name: 'EPO', mult: 12, test: 0.5, injury: 0.04, boost: { velocity: 3, stamina: 24, movement: 6, composure: -4 },
        desc: 'Blood booster. Big on stamina.' },
      designer: { name: 'Designer steroid', mult: 35, test: 0.25, injury: 0.05, boost: { velocity: 4, stamina: 15, movement: 8, composure: -5 },
        desc: 'A lab-built compound the testers barely know to look for.' },
      clear: { name: 'The Cream and The Clear', mult: 90, abs: 0.005, injury: 0.05, boost: { velocity: 4, stamina: 15, movement: 8, composure: -6 },
        desc: 'A rub and a few drops under the tongue. About a half-percent chance of a positive test each game.' },
    },
    penalties: [
      { label: 'first offense', games: 50, cashLoss: 0.25, demote: 0, ratingLoss: 0 },
      { label: 'second offense', games: 100, cashLoss: 0.5, demote: 0, ratingLoss: 3 },
      { label: 'third offense', games: 0, banned: true },
    ],
  };

  // Names for the teams you play for and against below the majors
  /*
   * College programs. You pick one coming out of high school.
   *   expect   tournament wins the program expects (3 = national title)
   *   exposure draft stock just for pitching there (scouts follow the big programs)
   *   up/down  draft stock per win above / below expectations
   *   lead     added to the lead you inherit (good teams score more)
   *   opp      added to opposing hitters (a weak program faces better teams than itself)
   */
  C.COLLEGE_TIERS = {
    blue: { label: 'Blue blood', nil: 2.5, expect: 3, exposure: 6, up: 0, down: 5, lead: 1, opp: -2, color: '#ffd43b',
      desc: 'A powerhouse. Great team, big leads, scouts at every game. Anything short of a national title is a letdown.' },
    mid: { label: 'Mid-major', nil: 1, expect: 2, exposure: 2, up: 6, down: 5, lead: 0, opp: 0, color: '#74c0fc',
      desc: 'A solid program. An okay team. Reaching the national championship game is the goal.' },
    under: { label: 'Underdog', nil: 0.5, expect: 1, exposure: 0, up: 7, down: 2, lead: -1, opp: 3, color: '#ff8787',
      fixedLead: 1, twoInning: 0.35, // every save is a one-run game, and some start in the 8th
      desc: 'A small school nobody expects much from. A weak team, every save is a one-run game and sometimes you go two innings, but every upset sends your draft stock and signing bonus up.' },
  };
  C.COLLEGE_NAMES = {
    blue: ['Coastal State', 'Crimson Valley', 'Pacific Tech', 'Southern Plains'],
    mid: ['Riverbend State', 'Western Lakes', 'Mid-Valley', 'Northern Pines'],
    under: ['St. Ambrose College', 'Dry Creek A&M', 'Little Falls Tech', 'Eastbrook College'],
  };
  C.COLLEGE_MAX_YEARS = 4;
  // the transfer portal: after any college year short of the last. Offers depend on your
  // draft stock and college numbers; moving costs a little stock and a new locker room.
  C.TRANSFER = { stock: 2, chem: 45, blueAt: 12, midAt: -4, blueChance: 0.75, midChance: 0.85 };
  // you can be promoted once your stuff (C.talent) is within this many points of the next level's bar
  C.PROMOTE_GAP = 12;

  // Pro League records to chase (made-up record holders)
  C.RECORDS = {
    season: { label: 'Most saves in a season', value: 27, holder: 'Hank Delgado' },
    career: { label: 'Most career saves', value: 352, holder: 'Rollie Fairbanks' },
    streak: { label: 'Most saves in a row', value: 38, holder: 'Eddie Sato' },
  };

  /*
   * Arm health. Energy (0-100) drops with every outing and only partly comes back
   * on days you don't pitch. An ice bath on the off day brings it all the way back.
   * Taking the mound tired costs stamina and raises the injury risk.
   */
  C.ARM = {
    outingCost: 18,        // energy for warming up and getting in
    perPitch: 1.3,         // plus this per pitch thrown
    perDayOff: 20,         // energy back per day you don't pitch (pro schedule)
    tournamentRest: 22,    // energy back between tournament games
    staminaPerEnergy: 0.5, // stamina lost per point of energy under 100
    // injury chance per outing (pro ball only)
    injuryBase: 0.003,
    injuryTired: 0.02,     // times how far under 85 energy you start, as a fraction (was 0.09: ~1.3 Tommy Johns a career without ice baths)
    injuryLongOuting: 0.002, // per pitch over 30
    // how bad it is: [chance, label, games on the IL, permanent velocity loss]
    // arm injuries: from pitching tired and long outings
    severity: [
      { p: 0.38, label: 'a sore shoulder', games: 6, velo: 0, nag: { control: -2, games: 2 } },
      { p: 0.2, label: 'elbow inflammation', games: 8, velo: 0, nag: { velocity: -1, games: 3 } },
      { p: 0.22, label: 'a forearm strain', games: 15, velo: 0, nag: { velocity: -1, games: 4 } },
      { p: 0.08, label: 'shoulder impingement', games: 22, velo: 0, nag: { velocity: -1, control: -2, games: 5 } },
      { p: 0.12, label: 'a torn UCL. Tommy John surgery', games: 75, velo: 1, tj: true },
    ],
    // everything else that can put a reliever on the shelf (pro ball): any outing, tired or not
    otherBase: 0.01,        // per outing
    blisterPerPitch: 0.0006, // per pitch over 25: blisters come from long outings
    other: [
      { p: 0.28, id: 'blister', label: 'a blister on your pitching finger', games: 4, nag: { control: -4, games: 3 } },
      { p: 0.22, id: 'oblique', label: 'an oblique strain', games: 12, nag: { velocity: -1, games: 4 } },
      { p: 0.18, id: 'hamstring', label: 'hamstring tightness', games: 7, nag: { stamina: -4, games: 3 } },
      { p: 0.14, id: 'ankle', label: 'a rolled ankle covering first', games: 5, nag: { control: -2, games: 2 } },
      { p: 0.1, id: 'comebacker', label: 'a bone bruise from a comebacker off your forearm', games: 3, nag: {} },
      { p: 0.08, id: 'back', label: 'back spasms', games: 4, nag: { composure: -3, stamina: -3, games: 2 } },
    ],
  };
  // going back for another college year
  C.COLLEGE_GROWTH = {}; // no natural growth; another year means more games and off days to train
  // after each pro season, by age at the end of it: young arms grow, old ones fade
  C.AGE_CURVE = [
    // no natural growth: you only get better by training. From 30 the arm starts to go.
    { upTo: 29, change: {} },
    { upTo: 32, change: { velocity: -1, stamina: -1, pitches: -1 } },
    { upTo: 35, change: { velocity: -2, movement: -1, stamina: -1, pitches: -2 } },
    { upTo: 99, change: { velocity: -2, movement: -1, stamina: -2, control: -1, pitches: -3 } },
  ];
  // retirement: you're asked after each season from this age; clubs stop calling when you're old and well below the bar
  C.RETIRE = { askAge: 34, noOffersAge: 35, noOffersGap: 12, maxAge: 42, releaseYears: 5, releaseLevels: ['R', 'A'] }; // 5 straight seasons in Rookie/Single-A: released
  // Hall of Fame vote (75% to get in)
  C.HOF = { perSave: 0.12, perHold: 0.04, roy: 10, allStar: 3, title: 4, record: 8, eraPenalty: 12, pedCut: 0.35, need: 75 };
  C.START_AGE = 17; // a high school senior: one 3-game state tournament, then the draft or college
  C.HS_YEARS = 1;
  // international route (picked at career start): skip high school, pick one of three minor league offers at 17, no bonus
  C.INTL = { offers: 3, startLevel: 'R' };
  // starter mode (engine game.start): high school used it until v100; kept for the engine
  C.START = {
    base: 25, perStamina: 0.8, ramp: 30, // pitch budget before you tire, then how fast it gets bad
    maxFatigue: 1.5,      // you can push past empty, and it shows (velocity, command, stuff)
    askAt: [0.3, 0.8],    // the pitching coach comes out to ask at these fatigue levels
    forcedFatigue: 1.3,   // past this the manager takes the ball whatever you say
    hookRuns: 6,          // runs allowed in the game before the manager has seen enough
    hookInning: 5,        // ...or this many in one inning
    offense: 0.62, bullpen: 0.6, // runs per inning: your team, and the relievers after you
    inheritedScore: 0.35, // chance each runner you leave on base comes around
    winOuts: 12,          // 4 innings to qualify for the win
    maxExtras: 3,
    dugoutCalm: 0.5,      // rattle left after sitting in the dugout between innings
    strainFrom: 0.6,      // pitches past this fatigue add injury strain
    injuryPerStrain: 0.012, // chance of an arm injury per point of strain (rolled after the game)
    stock: { base: 50, per: 6, win: 2, draftW: 2 }, // draft stock from your game score
  };

  C.TEAM_WORDS = {
    // farm teams: 12 towns for each of the 5 minor levels
    farmTowns: ['Cedar Falls', 'Maple Grove', 'Riverton', 'Oak Hollow', 'Pine Ridge', 'Lakeview', 'Brookside', 'Fairmont', 'Westfield', 'Kingsport', 'Millbrook', 'Ashland',
      'Clearwater', 'Stonebridge', 'Elm Park', 'Fox Run', 'Harper', 'Silver Lake', 'Willow Bend', 'Northgate', 'Granby', 'Port Haven', 'Red Bluff', 'Summit',
      'Iron Gate', 'Bramble Hill', 'Copper Ridge', 'Deer Crossing', 'Eagle Pass', 'Falcon Point', 'Glen Haven', 'Hollis', 'Juniper', 'Kettle Creek', 'Larkspur', 'Mesa Verde',
      'New Brighton', 'Ocean Bluff', 'Pembrook', 'Quail Run', 'Rosedale', 'Sandy Hook', 'Thornbury', 'Union Mills', 'Valley Forge', 'Whitmore', 'Yarrow', 'Zephyr Hills',
      'Amber Lake', 'Bellmont', 'Carver City', 'Dunmore', 'Easton Bay', 'Fern Gully', 'Gold Hill', 'Hartwell', 'Indigo Springs', 'Jasper', 'Kinross', 'Lone Oak'],
    towns: ['Cedar Falls', 'Maple Grove', 'Riverton', 'Oak Hollow', 'Pine Ridge', 'Lakeview', 'Brookside', 'Fairmont', 'Westfield', 'Kingsport', 'Millbrook', 'Ashland', 'Clearwater', 'Stonebridge', 'Elm Park', 'Fox Run', 'Harper', 'Silver Lake', 'Willow Bend', 'Northgate', 'Granby', 'Port Haven', 'Red Bluff', 'Summit'],
    mascots: ['Hawks', 'Panthers', 'Wildcats', 'Eagles', 'Bulldogs', 'Rams', 'Falcons', 'Tigers', 'Knights', 'Spartans', 'Mustangs', 'Hornets', 'Cougars', 'Raiders', 'Bears', 'Lions'],
    minor: ['Lamplighters', 'Paddlers', 'Tumbleweeds', 'Foghorns', 'Ridgebacks', 'Switchmen', 'Quarrymen', 'Stormbirds', 'Riveters', 'Tugboats', 'Gravel Kings', 'Sandpipers', 'Boxcars', 'Haymakers', 'Lanterns', 'Night Owls', 'Copper Hawks', 'Coal Haulers', 'Timber Wolves', 'Harvesters'],
    colors: ['#ff8787', '#74c0fc', '#e8b673', '#adb5bd', '#ffd43b', '#9775fa', '#f06595', '#ffa94d', '#63e6be', '#a9e34b', '#4dabf7', '#ff922b'],
  };

  /*
   * Simulation knobs. These were balanced so an average closer gets results
   * close to real late-inning relievers (about 27% K, 9% BB, .220 average against).
   */
  // Signature moves: a Focus meter fills with strikes and outs; once an outing, spend it on your
  // archetype's move for one pitch (engine C.useSig). Sim-tuned to keep save rates within ~3 points.
  C.SIG = {
    full: 100,
    fill: { strike: 14, out: 22, k: 10 }, // per strike (fouls with fewer than 2 strikes count), per out, extra for a strikeout
    byArch: { power: 'reach', flamethrower: 'reach', finesse: 'paint', sinker: 'bowling', breaking: 'hammer', iceveins: 'breath', workhorse: 'wind', submariner: 'ghost', blank: 'breath' },
  };
  C.SIGS = {
    reach: { name: 'Reach back', desc: '+2 mph on this pitch. It costs a little arm energy and wear.', velo: 2, energy: 3, iron: -2 },
    paint: { name: 'Paint the black', desc: 'Your scatter is halved on this pitch.', sigma: 0.5 },
    bowling: { name: 'Bowling ball', desc: 'Heavy sink: nastier, and if he hits it, it\'s much more likely on the ground.', stuff: 0.05, gb: 0.18 },
    hammer: { name: 'The hammer', desc: 'All the break comes late. Release it in the green or it hangs.', stuff: 0.09, hang: 0.12 },
    breath: { name: 'Deep breath', desc: 'Pressure can\'t touch you for the rest of this at-bat.' },
    wind: { name: 'Second wind', desc: 'Shake off fatigue: about 10% of your tank back.', refund: 0.1 },
    ghost: { name: 'Ghost ball', desc: 'Rides up past his read: he swings under it. More whiffs and pop-ups.', rise: 0.28, pop: 0.06 },
  };

  C.TUNING = {
    // command
    commandBase: 0.92,        // base miss distance in zone units
    meterFloor: 0.55,         // miss multiplier with a perfect meter
    meterWeight: 1.15,        // extra miss multiplier per point of meter error
    pressureCommand: 0.45,
    pressureMeter: 0.9,
    // level bars: below a level's bar (C.talent), hitters get this much better per point short
    overmatchPerPoint: 1.2,
    overmatchMax: 32,
    // rattled: baserunners pile up nerves (scaled by low composure and being overmatched)
    pullBehind: true, // pulled only once the save is blown and the other team leads
    rattle: { on: { single: 0.3, double: 0.4, triple: 0.4, homer: 0.5, walk: 0.3, hbp: 0.3 }, perRun: 0.1, settle: 0.1, overmatchW: 0.1, command: 0.3, stuff: 0.6 },       // how much faster the release meter gets under max pressure with 0 composure
    fatigueCommand: 0.9,      // extra miss when fully gassed

    // fatigue: pitches before you tire = staminaBase + stamina * staminaPerPoint
    staminaBase: 14,
    staminaPerPoint: 0.28,
    reliefAskAt: [0.3, 0.8],  // two-inning relief: the pitching coach asks if you want out at these fatigue levels
    fatigueRamp: 15,          // pitches past that point to reach full fatigue
    fatigueVeloLoss: 3.5,     // mph lost when fully gassed
    fatigueStuff: 0.15,

    // stuff (0..~1.1) makes hitters miss and make weak contact
    stuffRatingW: 0.55,
    lateStuff: 0.12,   // late, sharp break (high grade + movement) adds nastiness; early, loopy break takes it away
    stuffMoveW: 0.25,
    stuffVeloW: 0.25,
    platoonW: 0.07,
    speedChangeW: 0.07,       // bonus for changing speeds from the last pitch
    repeatPenalty: 0.05,      // penalty per repeat of the same pitch in a row
    // sequencing and tunneling (within an at-bat)
    timingW: 0.10,            // speed far from what he's been timing (average of pitches seen)
    eyeLevelW: 0.06,          // up then down (or down then up) after a different pitch
    sameSpotPenalty: 0.12,    // same pitch, same spot as earlier in the at-bat: stuff down...
    sameSpotQuality: 0.12,    // ...and he squares it up more
    breakMiss: 0.1,           // per zone unit of break past breakMissFrom: wider misses (fades out as control nears 85)
    breakMissFrom: 1.0,
    hang: { from: 0.2, span: 0.7, drop: 1.2, stuff: 0.12, quality: 0.1 }, // a breaker/changeup finishing up in the zone hangs (scaled by how much it drops)
    tunnelW: 0.09,            // looked the same out of the hand, ended up somewhere else
    tunnelLook: 0.37,           // ...within this far apart at the hitter's decision point
    spinBreak: 0.6,           // breaking/offspeed keep this share of the real drop vs the four-seamer (Jared: curves bent too much)
    // release timing and break (replaces the old random moveVary): meter quality >= breakGreen is the
    // green window (full break, up to +breakGreenBonus at dead centre); below it the break shrinks
    // by up to breakHang and comes earlier (a hanging breaker)
    breakGreen: 0.92, breakGreenBonus: 0.05, breakHang: 0.45,
    // hitters: overall talent sd (Pro League) and how much wider it gets per point of level drop;
    // per-rating shape noise on top (was 7 per rating with no shared talent)
    hitterTalentSd: 5, hitterTalentSdPerLevel: 0.2, hitterTalentSdMax: 10, hitterShapeSd: 5,
    // levels at or below this hitterAdj (Single-A, Rookie, college, HS) cap every rating this far under the Pro League average for that hitter type
    hitterCapAdj: -11, hitterCapBelow: 4, hitterCapOverall: 45, // overall cap sits under the Pro League's bottom quarter (about 47)           // each pitch bends a little more or less than the last (share, 1 sd)
    tunnelSplit: 0.15,        // ...and at least this far apart at the plate (and farther than they looked)
    // fatigue you can see
    fatigueRelease: 0.55,     // feet the release point sags when fully gassed
    // catcher framing on borderline takes
    frameBase: 0.14,          // chance a borderline ball is called a strike with an average catcher
    frameRange: 0.14,         // + up to this much for a great framer
    // running game
    stealBase: 0.13,          // chance a fast runner goes on a given pitch
    stealSuccess: 0.74,
    rosin: { pitches: 2, velo: 1.5, command: 0.85 }, // rosin bag: next 2 pitches, once per batter
    visit: { pressure: 0.4, rattle: 0.5, perInning: 1, minPressure: 0.6, minRattle: 0.45 }, // mound visit: the next hitter feels 40% of the pressure, half the rattle gone
    slideVelo: 1.5,           // mph lost on a slide step
    slideSteal: 0.4,          // steal attempts are multiplied by this on a slide step
    slideSuccess: 0.16,       // and the success chance drops by this
    pickoffOut: 0.05,
    pickoffMax: 2,            // throws over per batter
    meterStuffW: 0.10,

    // zone
    ballRadius: 0.17,
    hbpInside: 2.5,           // how far inside before a pitch can hit the batter

    // swing decisions (on where the hitter THINKS the pitch will finish: see read)
    zoneSwing: 0.84,
    chaseSwing: 1.12,
    chaseDecay: 0.8,
    // the hitter's read: at his decision point he sees the ball's path so far and guesses the rest
    read: {
      base: 0.55, visionW: 0.25,      // share of the remaining break he sees coming (Vision 50 = 0.55)
      stuffMid: 0.55, stuffW: 0.4,    // nasty, late stuff hides the break
      min: 0.05, max: 0.95,
      noise: 0.16, eyeNoise: 0.45,    // zone-unit wobble on his judgment; Eye tightens it
      heartSwing: 0.12, eyeZone: 0.05, eyeChase: 0.3, stuffChase: 0.04,
      aggZone: 0.6, aggChase: 2.2,    // a hitter type's aggression (C.HITTER_AGG) on zone swings and chases
      earlyFrom: 0.3, earlyDecay: 5,  // clearly a ball out of the hand: almost never chased
      chaseCap: 0.55, capDecay: 0.9,   // a perfect chase pitch still tops out near real rates
      misreadWhiff: 0.16, misreadQuality: 0.15, // swung on a bad read: more whiffs, weaker contact
      sitChance: 0.45,                // how often he's sitting on a pitch group at all
      expectHit: 0.08, expectMiss: -0.06, expectContact: 0.03, expectQuality: 0.05, // small nudges only
      abPer: 0.06, abMax: 0.18,       // learning: this at-bat...
      gamePer: 0.015, gameMax: 0.08,  // ...what the dugout saw today...
      careerPer: 0.005, careerMax: 0.08, careerFade: 40, // ...and a fading memory of facing you
      hintChance: 0.35,               // how often a tell gets mentioned
      huntNorm: 0.5, huntPrior: 4,    // pound the zone and hitters notice: zone share vs a normal 50%
      huntSwing: 0.35, huntChase: 0.15, huntQuality: 0.4, // ...they swing earlier and square up strikes
    },
    heartPunish: 0.3,        // extra contact quality on middle-middle (heart squared)

    // contact
    zoneContact: 1.03,
    chaseContact: 0.81,
    stuffWhiff: 0.38,
    zoneFoul: 0.47,
    chaseFoul: 0.55,

    // balls in play
    bipBase: 0.64,
    bipNoise: 0.2,
    stuffContactQ: 0.32,

    // after the top of the 9th: chance your team wins it
    walkOffWhenTied: 0.30,
    winInExtras: 0.5,
    comebackPerRun: 0.14,

    animScale: 1.25,          // slows the ball flight so it reads on screen
  };
})(window.CLOSER);
