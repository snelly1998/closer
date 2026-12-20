# Bump Day

A browser baseball game where you are a relief pitcher: the manager calls your number, you come out of the bullpen and get your outs. Earn his trust and climb from long relief to closer.

- Pick a pitch, click (or tap) where you want it in the strike zone, then time the release meter.
- Hitters have contact, power, eye and speed ratings; control, fatigue and pressure decide how far you miss your spot.
- Rendered in 3D with Three.js (a real-scale night ballpark, animated pitcher and batter, batted-ball camera). If WebGL can't start, the field shows why and offers a retry; there is no 2D view.
- Edit your pitcher's attributes and repertoire from the title screen (saved in localStorage).
- Career mode: high school and college tournaments, the draft, then pro seasons (60, 81 or 162 games, in a 12, 18 or 30-team league) from Rookie ball to the Pro League. Every pro game is simulated batter by batter, and you pitch when the manager calls your bullpen role (long relief, middle relief, setup or closer). Team trust (the manager) sets your role; org trust (the front office) decides promotions and demotions. League records come from 50 simulated seasons of your league. Standings, team strength, rosters, hidden hitter scouting, a player profile, salary, and your pitcher's look and delivery.

All teams, leagues and players are fictional. Bump Day isn't affiliated with any professional or college baseball organization.

## Run it

No build step. Serve the folder over HTTP (ES modules don't load from `file://`):

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

Three.js r160 loads from jsDelivr via the import map in `index.html`.

## Layout

| File | What it does |
| --- | --- |
| `index.html` | Screens, panels and the import map |
| `css/style.css` | Layout and styling |
| `js/data.js` | Every tunable number: pitch types, attributes, lineups, simulation tuning |
| `js/parks.js` | Ballparks (real Pro League outfield distances and wall heights per city) and per-game weather (no DOM) |
| `js/league.js` | The batter-by-batter game sim and the manager's bullpen calls (no DOM) |
| `js/career.js` | Career mode: levels, seasons, standings, money, scouting (no DOM) |
| `js/bullpen.js` | Bullpen roles, team and org trust, promotions, league setup and generated records (no DOM) |
| `js/people.js` | The living league: every pro player's career, aging, farm moves, trades, retirements and the draft (no DOM) |
| `js/story.js` | Your people (catcher, manager, coach, agent, rival) with bonds, and story arcs that start from real career events (no DOM) |
| `js/goals.js` | Season goals (agent incentive, manager role goal, promotion target) and gear with small real effects that wears out (no DOM) |
| `js/persona.js` | Persona (Quiet Pro to Showman, moved by interviews and story choices) and the trophy room (no DOM) |
| `js/engine.js` | The pitch-by-pitch simulation, no DOM (runs in Node with `global.window = global`) |
| `js/ui.js` | Game flow, input, panels and the K-zone aiming box |
| `js/field3d.js` | The Three.js ballpark, players and animation |
| `js/sound.js` | Synthesized sound effects (Web Audio) |
