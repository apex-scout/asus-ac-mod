// Puts the engine and car sound into the built car folder, from a folder that is not part of this project.
// The sound is No Hesi's (nohesi.gg), used with their permission. It must never be committed.
// Usage: ASUS_SOUND_DIR=<sfx folder of their car> node tools/sound.mjs
// Without ASUS_SOUND_DIR no bank is shipped, and the car borrows its sound from the player's own game.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, carDir, loadConfig } from './data.mjs';

const SOURCE = 'nohesi_mini_cooper_s_jcw_gp';
/** Written only when this step shipped a sound. pack.mjs allows the two files only with it. */
export const MARKER = join(ROOT, 'build', 'sound.json');
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** The two files under the name of our car: the bank unchanged, the list of event names renamed, line ends as they were. */
export function soundFiles(dir, id) {
  const guids = readFileSync(join(dir, 'GUIDs.txt'), 'latin1');
  if (!guids.includes(SOURCE)) throw new Error('GUIDs.txt does not name ' + SOURCE);
  return new Map([[id + '.bank', readFileSync(join(dir, SOURCE + '.bank'))], ['GUIDs.txt', Buffer.from(guids.replaceAll(SOURCE, id), 'latin1')]]);
}

function main() {
  const config = loadConfig(), id = config.car.id[0], to = join(carDir(config), 'sfx');
  // What an earlier build left behind goes first, so that a build without the sound has none.
  rmSync(to, { recursive: true, force: true });
  rmSync(MARKER, { force: true });
  const from = process.env.ASUS_SOUND_DIR;
  if (!from) return console.log('sound: ASUS_SOUND_DIR is not set, no bank shipped, the car borrows a sound through Custom Shaders Patch');
  const files = soundFiles(resolve(from), id);
  mkdirSync(to, { recursive: true });
  for (const [name, data] of files) writeFileSync(join(to, name), data);
  writeFileSync(MARKER, JSON.stringify(Object.fromEntries([...files].map(([name, data]) => [name, sha256(data)])), null, 2) + '\n');
  console.log('sound: ' + [...files].map(([name, data]) => `sfx/${name} ${data.length} bytes`).join(', '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
