# Flight Sim

A browser-based 3D flight simulator built with Three.js and Vite. It runs as a static site with no backend. Aircraft, terrain, textures and instruments are generated in code; the HDRI skies come from Poly Haven (CC0, see `public/sky/README.md`).

Live build: https://coder-4847.github.io/Flightsim/

Project status, decisions and the file map live in [`memory.md`](memory.md).

Version 1.8.2. New in this version: restarting a flight gives you back an aircraft as good as new, whatever broke before, with the fences, the other traffic and the time of day back as they were.

From 1.8.1: other aircraft now fly properly from runway to runway: a real take-off run and climb, banked turns, a steady approach with a flare, a landing roll, then taxiing to a stand and leaving again later.

From 1.8.0: the dashboard is now one low panel across the whole bottom edge of the screen (under a fifth of its height, half of what it was), rearranged for each of the 24 aircraft with every switch, lever and gauge still on it.

From 1.6.0: a new interface from start to finish (menus with pictures from the game, slim HUD or full dashboard (F10), results with medals), four new modes (9 races through rings, gorges and cities against your own ghost; 12 landing challenges; 8 speed runs up to Mach 10; a flight school with 9 lessons), a daily challenge, pilot ranks, an endless career job board, VIP requests, and emergencies that point to the best runway.

Also included: buffet, ground effect, rough ground and G effects you can feel, five moving cameras, approach gates and a scored landing report, a full flight replay (F1) with a timeline and director camera, and a chart that plans routes with altitudes and approaches which the autopilot flies down to a full stop. 24 aircraft, all remodelled in detail with every flap, door, inlet and nozzle moving, a damage model tuned to each one, and crashes you may survive, now with Concorde, the Space Shuttle, X-15, SR-71, B-2, F-22, F-35B, F-14, V-22 and an original Mach 10 design (Nightfall), each with its own instrument panel and its own special switches (swing wings, vertical landing, drag chutes, boosters, inlet spikes, engine cycles and more), and an autopilot that takes off, lands and goes around by itself. Living world with dense forests, photographed ground textures, road traffic, trains, boats and birds; HDR renderer with ray-marched volumetric clouds, HDRI skies, cloud shadows, screen-space reflections, ambient occlusion, bloom, sun shafts, motion blur and a full graphics page (Potato to Ultra). A cinematic 3D main menu and a showroom hangar (scroll through all 24 aircraft as 3D models, compare stats, pick a paint) front the game. Highlights: four generated 60 km maps (grasslands, desert, snow and a tropical archipelago) with 11-13 airports each, 25 flyable aircraft (chase, orbit, fly-by, wing and tower cameras), an autopilot with automatic take-off and landing, time compression up to 16x, a full-screen chart with waypoints, crash sequences, weather and day/night, arcade / simulation / custom modes, ATC with AI airport traffic, failures and checklists, a full mouse- and controller-operable HUD, and the game modes: Quick Flight, Free Flight, a 37-mission Career, seeded Emergency Landing scenarios and VIP Escort, with an economy (one aircraft of every category unlocked from the start, the rest bought; liveries, pilot perks and per-aircraft upgrades (6 tracks x 5 levels for each aircraft: engine, drag, weight, controls, gear and brakes, fuel economy); a short hop in the starter plane pays about 3,000 cr, big aircraft on long flights 15,000+), three save slots and JSON export/import. Full keyboard, mouse, controller and touch (phone and tablet) control (menus included), complete remapping, synthesized audio, accessibility options (text size, high contrast, colour-blind colours, subtitles, reduced motion) and adaptive resolution.

```
npm ci
npm run dev                     # local dev server
npm run build                   # static bundle in dist/
node scripts/simtest.mjs        # headless flight-model checks (all aircraft, or pass an id)
node scripts/kbtest.mjs         # keyboard-pilot takeoff check
node scripts/handsoff.mjs       # hands-off drift and knife-edge checks (all aircraft, or pass an id)
node scripts/autoland.mjs       # automatic take-off and landing (all aircraft; MAP=desert, ONLY=land)
node scripts/specialtest.mjs    # every special switch of every aircraft
node scripts/damagetest.mjs      # landing gear, belly landings, crashes: what breaks and who survives
node foundry/bake.mjs jumbo     # rebuild one aircraft model into public/airframes
node scripts/modetest.mjs       # economy, saves, aircraft upgrades, missions, VIP, seeded emergencies and full mode flows
node scripts/eventtest.mjs race  # a test pilot completes every race (also: landing, speed, school; add an id for one)
node scripts/restarttest.mjs    # wreck every aircraft, restart, and compare it with a new one
node scripts/traffictest.mjs    # other aircraft: smooth flights, landings on runways, terrain clearance (or pass a map)
node scripts/tuningtest.mjs     # every aircraft stock vs fully upgraded (take-off, climb, top speed, roll, brakes)
```

Developer tools: `npm run dev`, then open `/models.html?id=jumbo&yaw=35` to inspect an aircraft model.
