[![make.fun](https://make.fun/badge/best-kart-racer-game-20261222-1600.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![rank](https://make.fun/badge/best-kart-racer-game-20261222-1600/l3300127770-creator/pinecove-grand-prix/rank.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)
[![reward](https://make.fun/badge/best-kart-racer-game-20261222-1600/l3300127770-creator/pinecove-grand-prix/reward.svg)](https://make.fun/bounty/best-kart-racer-game-20261222-1600)

# Pinecove Grand Prix

A pseudo-3D kart racer set on a pine-lined coastal circuit. You line up against seven AI rivals over three laps, threading bends, holding drifts to charge a boost, and grabbing item boxes to swing the race — a burst of speed, a protective bubble, a slippery slick for whoever is behind you, or a seeker that hunts the kart ahead. Clean lines and well-timed items decide the podium.

Entered in the make.fun bounty: [best-kart-racer-game-20261222-1600](https://make.fun/bounty/best-kart-racer-game-20261222-1600)

## How to play

Open `game/index.html` in a desktop browser — no server, build step, or network connection needed. It runs fully offline.

- **Arrow keys / WASD** — drive: accelerate, brake/reverse, and steer.
- **Shift / Space** — drift; hold through a bend and release for a drift boost.
- **E / X / F** — use the item you are holding.
- **P** — pause / resume.
- **M** — mute / unmute sound.
- **R** — restart the race.

## Features

- **8 karts** on the grid: you plus seven AI rivals, each racing for position.
- **3 laps** around the Pinecove circuit, with live position and lap tracking.
- **Item boxes** scattered on track, granting one of four items:
  - **Turbo Tonic** — an instant burst of speed.
  - **Aegis Bubble** — a shield that protects you from incoming trouble.
  - **Kelp Slick** — drop a slippery patch behind you for rivals to hit.
  - **Seeker Bubble** — a homing bubble that chases the kart ahead.
- **Drift boost** — hold a drift through corners and release for extra speed on exit.
- **AI rivals** that jostle for position, use items, and keep the pack honest.
- **Results screen** with final standings once the chequered flag falls.

## Tech

- Canvas-based pseudo-3D rendering, drawn entirely in code — no image, audio, or font assets.
- Self-contained under `game/`; no libraries and no network requests.
- Sound is synthesised in the browser; press **M** to mute.

## License

MIT — see [LICENSE](LICENSE).
