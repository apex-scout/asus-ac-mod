# ASUS, a Mini JCW track car for Assetto Corsa

**Beta. The mod runs in the game, tested by [Kyrex](https://kyrex.me/). More testers are welcome.** It is built and checked on a Mac, without Assetto Corsa. It can still have faults. If you try it, [tell us what happened](TESTING.md).

![The car in its livery, seen from the front left](docs/asus.jpg)

*Drawn by the renderer of this project, not by the game.*

A car mod of one real car: a 2013 Mini John Cooper Works R56 built for track days, with GP2 wing and diffuser, carbon bonnet parts, half cage and harnesses. Its owner calls it ASUS, after the number plate AS 33 US. Two skins: the car's own livery, and plain Pepper White with a black roof.

## What you need

- Assetto Corsa on a Windows PC
- [Content Manager](https://acstuff.ru/app/)
- **Custom Shaders Patch 0.2.6 or later**

**Why the patch is required:** the headlight beam, the high beam, the reverse lamp and the indicators need it, and the game tests so far used it (version 0.2.12-preview1).

**Sound:** Engine and car sound: No Hesi (nohesi.gg), used with their permission. Not covered by the licences of this project: do not reuse it.

## Install

1. Get `asus_mini_jcw_r56-v0.1.2-beta.zip` from the [releases page](https://github.com/apex-scout/asus-ac-mod/releases), or build it yourself (below).
2. Drag the ZIP onto the Content Manager window and confirm the install.
3. Pick **MINI JCW R56 ASUS**.

To remove it, delete `content/cars/asus_mini_jcw_r56` in the game folder.

## Known limits

- It runs in the game, but these have not been checked one by one: paint and glass, lamps, mirrors, needle and steering wheel direction, sound, force feedback and handling.
- No driver figure, and no hands on the wheel. The game needs a driver file, so the mod has one that hides the figure: a seated pose is not made yet. Doors and bonnet do not open. No engine under the bonnet.
- No body damage, dirt or working wipers.
- At full steering lock the front tie rods let go of the hubs. You only see it from close behind the wheel.
- The sound is that of the No Hesi Mini JCW GP, with the same sound identifiers. If one of the two cars goes silent, do not use both in the same session.
- Which part of the tail lamp brakes is a guess. There are no rear indicators and no working rear fog lamp.
- The oil gauge and the other small cabin displays do not move.
- The setup screen has tyre pressures, springs, dampers, rear anti-roll bar, brake balance and fuel. No camber, toe or ride height, and no gear sets.
- The main model is heavy for a mod: about 700,000 triangles. There is one distance model and no more.
- Close up: simplified cage welds, lamp bezels and rings with visible corners, a drawn pattern in the red lenses, faint streaks beside the fuel cap and headlamps. The distance model, from 70 m, has dents and rough lamps.
- The cabin may look too dark or too flat in the game. Nobody could check its light yet.
- All four tyres carry the same date code.
- The shape comes from a 3D scan, photos and a tape measure. Expect errors of several millimetres or more. Do not make real parts from it.

## How the physics were made

They are estimates, worked out from **one track log of one session**, corner scales, maker data sheets and a lot of informed guessing. Not a dyno sheet, and not validated against the game.

| What | Where it comes from |
|---|---|
| Weight, 1,205 kg without driver | Corner scales |
| Power, 300 hp (metric) and 450 Nm | The owner's figures on 98 octane with water-methanol injection. The shape of the curve is estimated. The log of one session supports only about 240 hp |
| Gears and final drive | Maker data sheets, checked against speed and revs in the log |
| Boost, idle | The log |
| Front springs and camber | What is fitted to the car |
| Rear springs, dampers, anti-roll bars, pick-up points, tyres, brakes, aero | Estimates |

Every number is in [`car.config.json`](car.config.json) with a mark saying where it comes from (`M` measured, `O` owner, `S:` named source, listed in [docs/SOURCES.md](docs/SOURCES.md), `E` estimated, `P` choice of this project, `C` calculated from other values). `node tools/sim.mjs` is a flat road calculation on the data files. It checks them, among other things that the car rests above the minimum ride height, and reports the acceleration next to what the log shows. `node tools/sim.mjs --power=log` holds the log curve to all of the log targets. It is not the game's simulation.

The shipped curve is the owner's figure, not what the log shows. To build the curve of the log instead, write `["log", "P"]` for `options.power` in `car.config.json` (options hold a value and its mark). The description text of the car in `ui/ui_car.json` names the owner's figures and does not change with it.

## Build it yourself

You need [Node.js](https://nodejs.org) 24 or newer, Python 3.8 or newer (as `python3`) and [ImageMagick](https://imagemagick.org) 7 (as `magick`). The build has only been run on macOS.

```sh
npm ci
npm run build
npm test
```

The sound is not part of this repository. With `ASUS_SOUND_DIR` set to the `sfx` folder of the No Hesi Mini, `npm run build` puts it into the car (`tools/sound.mjs`). Without it the build still works, ships no sound file and asks the patch to borrow a sound from your own game (Abarth 500, or Alfa Romeo Giulietta QV).

The ZIP and its checksum land in `build/`. Apart from the sound, `npm run build` needs nothing private: it works from the committed `mesh/` and `textures/`.

Some steps are not part of the build, because they need files that are not published or a Mac:

| Command | What it redraws | Needs |
|---|---|---|
| `npm run import` | `mesh/`, `geometry.json`, `parts-map.json` | **Private:** the full resolution parts of the 3D viewer project (set `ASUS_3D_DIR`) |
| `node tools/textures.mjs --bake` | Livery, stickers, plate, carbon | **Private:** the livery artwork (set `ASUS_3D`) |
| `node tools/tyre.mjs` | `mesh/tyre.glb`, tyre and disc pictures | Nothing private, but the fonts that come with macOS |

If you change a painted body panel in `mesh/`, the build stops until the livery is baked again.

## Credits

- **Testing in Assetto Corsa:** [Kyrex](https://kyrex.me/)
- **Engine and car sound:** [No Hesi](https://nohesi.gg), used with their permission

## Licences

| What | Licence |
|---|---|
| Code: `tools/`, `package.json` and the other setup files | [MIT](LICENSE) |
| The car: `mesh/`, `textures/`, `skins/`, `ui/`, `docs/`, the physics data (`car.config.json`), the geometry files and everything built from them | [CC BY-NC 4.0](LICENSE-MODELS) |
| Livery design, sponsor logos, stickers, maker names and marks | **No licence.** They belong to their owners |
| Engine and car sound (No Hesi, nohesi.gg) | **No licence.** Used with their permission, do not reuse it |

Use this line when you share the car or something made from it:

> "ASUS, Mini JCW R56 track car" by Apex Scout, CC BY-NC 4.0. Livery, logos and marks belong to their owners.

Not made or approved by Kunos Simulazioni, BMW, MINI, ASUSTeK or any other company whose name is on the car. ASUS is the car's nickname, from its plate. No game file is included, and no file of another mod apart from the sound. See [NOTICE](NOTICE). The game's own licence has rules about public and promotional use of game footage, so read it before you post videos.
