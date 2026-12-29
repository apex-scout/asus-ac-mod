// Puts the skins and the ui files into the built car folder.
// Figures in ui_car.json are worked out from the data/ files that were just written, so they follow the physics.
// Usage: node tools/skins.mjs [--out=<car folder>]. Needs the built KN5 and data/.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { ROOT, carDir, checkOut, loadConfig } from './data.mjs';
import { readKn5 } from './kn5.mjs';
import { cameras, modelFromScene, render } from './render.mjs';
import { accel, powerOf, readCar } from './sim.mjs';

/** [E] Share of crank power lost on the way to the front tyres. power.lut holds torque at the wheels. */
const LOSS = 0.13;
/** [M] Corner scales, without driver. car.ini holds a different number: it adds fuel, and the game adds strut mass. */
const WEIGHT_KG = 1205;
const PAPER = [46, 50, 58];

/** The camera of the renderer leaves wide margins: draw larger and cut the middle out. */
export function preview(model, camera, width = 1022, height = 575) {
  const scale = 1.45, w = Math.round(width * scale), h = Math.round(height * scale);
  return image(render(model, camera, { width: w, height: h, paper: PAPER })).extract({ left: Math.round((w - width) / 2), top: Math.round((h - height) / 2 + height * 0.06), width, height });
}

/** Watts of one metric horsepower. */
const HP = 735.49875;

/** Crank torque and power at each engine speed, from the built data. owner: the curve is the owner's figures, not an estimate. */
export function figures(car, { owner = false } = {}) {
  const at = (rpm) => {
    const points = car.power, i = points.findIndex(([x]) => x >= rpm);
    const [x0, y0] = points[Math.max(0, i - 1)], [x1, y1] = points[i < 0 ? points.length - 1 : i];
    const wheel = x1 === x0 ? y1 : y0 + ((y1 - y0) * (rpm - x0)) / (x1 - x0);
    const torque = (wheel * (1 + car.boost(rpm))) / (1 - LOSS);
    return { rpm, torque, bhp: (torque * rpm * Math.PI) / 30 / HP };
  };
  const all = [];
  for (let rpm = 1000; rpm <= car.limiter; rpm += 25) all.push(at(rpm));
  const curve = all.filter((p) => p.rpm % 500 === 0);
  // Top speed: the fastest speed any gear still pulls at, below the limiter, on a flat road.
  let top = 0;
  for (let gear = 1; gear <= car.gears.length; gear++) {
    for (let v = 10; v < 100; v += 0.1) {
      const rpm = (v / car.radius / (1 - car.sim.drive_slip)) * car.gears[gear - 1] * car.final * (30 / Math.PI);
      if (rpm <= car.limiter && accel(car, gear, v) >= 0) top = Math.max(top, v * 3.6);
    }
  }
  const bhp = Math.round(Math.max(...all.map((p) => p.bhp)) / 5) * 5;
  const torque = Math.round(Math.max(...all.map((p) => p.torque)) / 5) * 5;
  return {
    specs: {
      bhp: bhp + 'hp' + (owner ? '' : ' (est.)'),
      torque: torque + 'Nm' + (owner ? '' : ' (est.)'),
      weight: WEIGHT_KG + 'kg',
      topspeed: Math.round(top / 5) * 5 + 'km/h (est.)',
      acceleration: '--',
      pwratio: (WEIGHT_KG / bhp).toFixed(2) + 'kg/hp (est.)',
    },
    torqueCurve: curve.map((p) => [String(p.rpm), String(Math.round(p.torque))]),
    powerCurve: curve.map((p) => [String(p.rpm), String(Math.round(p.bhp))]),
  };
}

const image = ({ w, h, rgb }) => sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length), { raw: { width: w, height: h, channels: 3 } });

async function main(argv) {
  const config = loadConfig(), id = config.car.id[0];
  const out = resolve(argv.find((a) => a.startsWith('--out='))?.slice(6) ?? carDir(config));
  checkOut(out);
  // A new folder elsewhere holds no car yet: model and data are then read from the built one.
  const from = existsSync(join(out, id + '.kn5')) ? out : carDir(config);
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const scene = readKn5(readFileSync(join(from, id + '.kn5')));

  rmSync(join(out, 'ui'), { recursive: true, force: true });
  mkdirSync(join(out, 'ui'), { recursive: true });
  const ui = JSON.parse(readFileSync(join(ROOT, 'ui', 'ui_car.json'), 'utf8'));
  Object.assign(ui, figures(readCar(from, config), { owner: config.power_curves[powerOf(from, config)][1] === 'O' }), { version: version + '-beta' });
  writeFileSync(join(out, 'ui', 'ui_car.json'), JSON.stringify(ui, null, 2) + '\n');
  await sharp(readFileSync(join(ROOT, 'ui', 'badge.svg'))).resize(128, 128).ensureAlpha().png().toFile(join(out, 'ui', 'badge.png'));
  console.log('ui: ' + Object.entries(ui.specs).map(([k, v]) => k + ' ' + v).join(', '));

  rmSync(join(out, 'skins'), { recursive: true, force: true });
  for (const skin of readdirSync(join(ROOT, 'skins'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    const to = join(out, 'skins', skin), dds = join(ROOT, 'textures', 'skins', skin);
    mkdirSync(to, { recursive: true });
    copyFileSync(join(ROOT, 'skins', skin, 'ui_skin.json'), join(to, 'ui_skin.json'));
    const files = existsSync(dds) ? readdirSync(dds).filter((f) => f.endsWith('.dds')).sort() : [];
    const names = new Set(scene.textures.map((t) => t.name));
    for (const file of files) {
      if (!names.has(file)) throw new Error('skin ' + skin + ': the car has no texture called ' + file);
      copyFileSync(join(dds, file), join(to, file));
    }
    const model = modelFromScene(scene, { skin: to });
    const views = cameras(model, { aspect: 1022 / 575 });
    await preview(model, views.front34).jpeg({ quality: 90 }).toFile(join(to, 'preview.jpg'));
    // The colour chip is our own drawing, next to the skin's ui file.
    await sharp(readFileSync(join(ROOT, 'skins', skin, 'chip.svg'))).resize(64, 64).ensureAlpha().png().toFile(join(to, 'livery.png'));
    console.log('skin ' + skin + ': ' + files.length + ' textures, preview.jpg, livery.png');
  }
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) await main(process.argv.slice(2));
