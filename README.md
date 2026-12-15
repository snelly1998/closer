# Closer

A browser baseball game where you are the closer: come in for the top of the ninth and get three outs before the other team ties it.

- Pick a pitch, click (or tap) where you want it in the strike zone, then time the release meter.
- Hitters have contact, power, eye and speed ratings; control, fatigue and pressure decide how far you miss your spot.
- Rendered in 3D with Three.js (a real-scale night ballpark, animated pitcher and batter, batted-ball camera). Falls back to a 2D view if WebGL isn't available.
- Edit your pitcher's attributes and repertoire from the title screen (saved in localStorage).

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
| `js/engine.js` | The pitch-by-pitch simulation, no DOM (runs in Node with `global.window = global`) |
| `js/ui.js` | Game flow, input, panels and the 2D fallback renderer |
| `js/field3d.js` | The Three.js ballpark, players and animation |
| `js/sound.js` | Synthesized sound effects (Web Audio) |
