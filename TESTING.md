# Testing the car

Thank you. **The mod runs in the game, tested by [Kyrex](https://kyrex.me/). More testers are welcome.** This is a beta (0.1.3), so a fault you find is a useful result.

## Before you start

1. You need Content Manager and Custom Shaders Patch **0.2.6 or later**. Note your patch version (Content Manager, Settings, Custom Shaders Patch).
2. Drag `asus_mini_jcw_r56-v0.1.3-beta.zip` onto the Content Manager window and confirm.
3. For the first try, use Practice on a flat track that came with the game.

## Where the logs are

| File | Where |
|---|---|
| `log.txt` | `Documents\Assetto Corsa\logs\` |
| `custom_shaders_patch.log` | the same folder |

Copy them **right after** a problem. The next start of the game writes over them. If the folder also has an `errors.txt`, send that too. If Content Manager shows a message, take a picture of it.

Logs can contain your Windows user name. Delete it from them before you post them in public.

## Part 1: does it work at all

| # | Do this | Good | If not |
|---|---|---|---|
| 1 | Open the car in Content Manager | Name, badge and both skins show | Picture of what you see |
| 2 | Start Practice | It loads | Send both logs. Stop here |
| 3 | Look from outside | Wheels touch the ground, nothing floats, words are not mirrored | Picture from the side |
| 4 | Listen: rev the engine, drive, change gear, make the tyres slide | Engine, turbo, gear and skid sounds follow the car | Say which one is missing or wrong, or "crash" |
| 5 | Drive, turn left | The car goes left, the steering wheel in the car also turns left, all six gears work | Say what happens |
| 5b | Turn the automatic gearbox on, full throttle from a standstill | It goes up through the gears and stays in each one | Say between which two gears it hops |
| 6 | Full throttle in 3rd gear | The engine cuts at about 7,000 rpm | Write down the rpm |

## Part 2: the car

| # | Do this | Good |
|---|---|---|
| 1 | Walk around it with the free camera, near and far (it changes to a simpler model at 70 m) | No holes, no flicker, no sudden ugly change |
| 2 | Sit inside, in daylight | Eye height feels right, no holes under the windscreen. **Please send a picture:** we cannot tell from here if the cabin is too dark |
| 2b | Look at the car from outside while it drives | The seat is empty. The driver pose is **unfinished**, so the figure is hidden. If you see a figure, arms or a giant shape anywhere, send a picture |
| 3 | Watch the needles | They climb clockwise. 4000 rpm points straight up. The speed needle points straight up at 140 km/h and matches the game's speed |
| 4 | At night, try the lamps one thing at a time | Headlamps: low beam and tail lamps come on together. High beam, brake, reverse, left and right indicator then add their own lamp, and only that one |
| 5 | Look in all three mirrors | They show the track behind, the right way round |
| 6 | 3rd gear, flat road, full throttle from 80 to 140 km/h | About 4 to 4.5 seconds |
| 7 | Brake hard from 180 km/h | Stays straight, about 1.1 to 1.3 g |
| 8 | Drive a steady wide circle as fast as you can | The front slides first, gently, about 1.2 to 1.3 g |
| 9 | Lift off the throttle in a fast corner | The nose turns in, the rear does not snap |
| 10 | Five laps at a track you know | Write down your lap time, the track and its version |
| 11 | Check the tyres after three laps (tyre app) | 70 to 100 °C, 29 to 35 psi |
| 12 | Sound | Say if it sounds wrong for this car. The sound is that of the No Hesi Mini JCW GP, with the same sound identifiers. Known limit: if one of the two cars goes silent, do not use both in the same session |
| 13 | Force feedback | Say if it is too weak, too strong or backwards |

## How to report

Open a [test report](https://github.com/apex-scout/asus-ac-mod/issues/new?template=test_report.md), or just send the answers back to whoever gave you this. "Row 2 failed, here are the logs" is enough.
