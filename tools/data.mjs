// Writes data/, driver_base_pos.knh and extension/ext_config.ini from car.config.json.
// Usage: node tools/data.mjs [--power=wmi|log] [--out=<car folder>]
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HIDDEN_DRIVER, writeKnh } from './knh.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const loadConfig = (root = ROOT) => JSON.parse(readFileSync(join(root, 'car.config.json'), 'utf8'));
export const carDir = (config, root = ROOT) => join(root, 'build', 'content', 'cars', config.car.id[0]);

/** geometry.json, or null. It keeps each hub with its wheel: { wheels: { LF: { hub: [x, y, z] } } }. */
export function readParts(root = ROOT) {
  const path = join(root, 'geometry.json');
  if (!existsSync(path)) return null;
  const parts = JSON.parse(readFileSync(path, 'utf8'));
  if (parts.wheels && !parts.hubs) parts.hubs = Object.fromEntries(Object.entries(parts.wheels).map(([w, { hub }]) => [w, hub]));
  return parts;
}

/** Scripts delete old output before they write. That is safe inside build/ only: any other folder must be new or empty. */
export function checkOut(out, root = ROOT) {
  const real = (p) => (existsSync(p) ? realpathSync(p) : join(real(dirname(p)), basename(p)));
  const inside = relative(real(join(root, 'build')), real(resolve(out)));
  if (inside !== '..' && !inside.startsWith('..' + sep) && !isAbsolute(inside)) return;
  if (!existsSync(out) || (statSync(out).isDirectory() && !readdirSync(out).length)) return;
  throw new Error(`${resolve(out)} is outside build/ and is not an empty folder: nothing was changed. Give a new or empty folder.`);
}

const round = (x, d = 4) => Number(x.toFixed(d));
const WHEELS = ['LF', 'RF', 'LR', 'RR'];

/** Geometry values from car.config.json, without the marks. geometry.json (the parts job) wins for the hubs. */
export function geometry(config, parts = null) {
  const g = Object.fromEntries(Object.entries(config.geometry).map(([k, [v]]) => [k, v]));
  const hub = (short, long) => parts?.hubs?.[short] ?? parts?.hubs?.[long] ?? null;
  const fl = hub('fl', 'LF'), fr = hub('fr', 'RF'), rl = hub('rl', 'LR'), rr = hub('rr', 'RR');
  if (fl && fr && rl && rr) {
    g.wheelbase = round((fl[2] + fr[2]) / 2 - (rl[2] + rr[2]) / 2);
    g.track_front = round(fl[0] - fr[0]);
    g.track_rear = round(rl[0] - rr[0]);
    g.hub_height_front = round((fl[1] + fr[1]) / 2);
    g.hub_height_rear = round((rl[1] + rr[1]) / 2);
  }
  return g;
}

/** Where the model origin (ground, mid wheelbase) sits seen from the centre of gravity. */
export function graphicsOffset(g, basey, cgFront) {
  return [0, round(basey - g.hub_height_front), round(-(cgFront - 0.5) * g.wheelbase)];
}

/** All meshes of a KN5 scene with the names of the dummies above them. */
export function meshes(scene) {
  const out = [];
  const walk = (node, parents) => {
    if (node.type === 2) out.push({ node, parents });
    for (const child of node.children ?? []) walk(child, [...parents, node.name]);
  };
  walk(scene.root, []);
  return out;
}

/** The turning disc mesh of each wheel: brakes.ini makes it glow, so it needs a mesh name, not a node name. */
function discName(wheel, scene) {
  if (scene) {
    const found = meshes(scene)
      .filter((m) => m.parents.includes(`DISC_${wheel}`) && scene.materials[m.node.material]?.shader === 'ksBrakeDisc')
      .sort((a, b) => b.node.indices.length - a.node.indices.length);
    if (found.length) return found[0].node.name;
  }
  return `DISC_${wheel}_disc_EXT_Disc_${wheel[1]}`;
}

const num = (v) => {
  if (typeof v !== 'number') return String(v);
  if (!Number.isFinite(v)) throw new Error('not a finite number');
  const s = String(v);
  return s.includes('e') ? v.toFixed(10).replace(/0+$/, '') : s;
};

export function iniText(sections) {
  const out = [];
  for (const [section, keys] of Object.entries(sections)) {
    out.push(`[${section}]`);
    if (keys.__comment) out.push(`; ${keys.__comment}`);
    for (const [key, value] of Object.entries(keys)) if (key !== '__comment') out.push(`${key}=${num(value)}`);
    out.push('');
  }
  return out.join('\r\n');
}

const lutText = (points) => points.map(([x, y]) => `${num(x)}|${num(y)}`).join('\r\n') + '\r\n';

/**
 * Builds every text file. Pure: no disk access.
 * options: power, sound (the car has its own bank in sfx/), parts (geometry.json), scene (main KN5), lodFiles (names that exist, or null when nothing is built yet).
 */
export function generate(config, { power = config.options.power[0], parts = null, scene = null, lodFiles = null, sound = false } = {}) {
  if (!config.power_curves[power]) throw new Error(`unknown power setting "${power}", use wmi or log`);
  const g = geometry(config, parts);
  const id = config.car.id[0];
  const cgFront = config.files['suspensions.ini'].BASIC.CG_LOCATION[0];
  const basey = config.files['suspensions.ini'].FRONT.BASEY[0];
  const offset = graphicsOffset(g, basey, cgFront);
  const toBody = (p) => p.map((v, i) => round(v + offset[i]));
  const vec = (p) => p.join(', ');
  const lods = [`${id}.kn5`, `${id}_lod_b.kn5`].filter((f, i) => i === 0 || lodFiles === null || lodFiles.includes(f));

  const resolveValue = (value) => {
    if (typeof value !== 'string' || !value.startsWith('@')) return value;
    const [name, arg] = value.slice(1).split(':');
    switch (name) {
      case 'graphics_offset': return vec(offset);
      case 'wheelbase': case 'track_front': case 'track_rear': case 'tyre_radius':
      case 'shadow_half_width': case 'shadow_half_length': return g[name];
      case 'body': return vec(toBody(arg.split(',').map(Number)));
      // ride height reference of the setup screen: the underside of the car, seen from the centre of gravity
      case 'pickup': return round(offset[1] + g.floor_clearance);
      // thin floor box, its underside floor_clearance above the ground, under the middle of the car
      case 'floor_centre': return vec(toBody([0, g.floor_clearance + config.files['colliders.ini'].COLLIDER_0.SIZE[0].split(',').map(Number)[1] / 2, 0]));
      case 'disc': return discName(arg, scene);
      case 'lod': return lods[Number(arg)];
      case 'lodout': return lods.length > 1 ? config.files['lods.ini'].LOD_1.IN[0] : 2000;
      default: throw new Error(`unknown calculated value ${value}`);
    }
  };

  const plain = (sections) => Object.fromEntries(Object.entries(sections).map(([section, keys]) => [
    section,
    Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, k === '__comment' ? v : resolveValue(v[0])])),
  ]));

  const data = new Map();
  for (const [name, sections] of Object.entries(config.files)) {
    const out = plain(sections);
    if (name === 'lods.ini' && lods.length < 2) delete out.LOD_1;
    data.set(name, iniText(out));
  }
  data.set('power.lut', lutText(config.power_curves[power][0]));
  for (const [name, [points]] of Object.entries(config.luts)) data.set(name, lutText(points));

  const ext = plain(config.ext_config);
  if (sound) delete ext.AUDIO_REDIRECT;
  if (!config.options.csp_headlight[0]) delete ext.LIGHT_HEADLIGHT_0;
  // The light starts at the projector lens of the model, moved forward to clear the cover in front of it.
  else if (parts?.lamps?.headlight) {
    const [x, y, z] = parts.lamps.headlight.centre;
    // CSP makes a pair of it: MIRROR is the distance of each lamp from the middle.
    ext.LIGHT_HEADLIGHT_0.POSITION = vec([0, y, z + 0.15].map((v) => round(v, 3)));
    ext.LIGHT_HEADLIGHT_0.MIRROR = round(Math.abs(x), 3);
  }
  return { data, ext: iniText(ext), pose: writeKnh(HIDDEN_DRIVER) };
}

async function main(argv) {
  const arg = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const config = loadConfig();
  const out = arg('out') ? resolve(arg('out')) : carDir(config);
  const id = config.car.id[0];
  checkOut(out);
  const parts = readParts();
  let scene = null;
  const main5 = join(out, `${id}.kn5`);
  if (existsSync(main5)) {
    const { readKn5 } = await import('./kn5.mjs');
    scene = readKn5(readFileSync(main5));
  }
  const lodFiles = scene ? [`${id}_lod_b.kn5`].filter((f) => existsSync(join(out, f))) : null;

  const { data, ext, pose } = generate(config, { power: arg('power'), parts, scene, lodFiles, sound: existsSync(join(out, 'sfx', `${id}.bank`)) });
  const dataDir = join(out, 'data');
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  for (const [name, text] of data) writeFileSync(join(dataDir, name), text);
  writeFileSync(join(out, 'driver_base_pos.knh'), pose);
  mkdirSync(join(out, 'extension'), { recursive: true });
  writeFileSync(join(out, 'extension', 'ext_config.ini'), ext);
  console.log(`data: ${data.size} files, driver_base_pos.knh and extension/ext_config.ini, power "${arg('power') ?? config.options.power[0]}", ${scene ? 'names taken from the built KN5' : 'no KN5 built yet, mesh names assumed'}`);

  const { lintCar, report } = await import('./lint.mjs');
  if (!report(lintCar(out, { config, parts }))) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
