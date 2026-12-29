// Physics sanity calculation. Reads the written data/ files, not the config,
// so it checks what the game will read. It is a flat road hand calculation, not a simulation of the game.
// Usage: node tools/sim.mjs [car folder]        checks the data of that folder
//        node tools/sim.mjs --power=log          checks the data as car.config.json would write it with that curve
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { carDir, generate, loadConfig, readParts } from './data.mjs';
import { parseIni, parseLut } from './lint.mjs';

const G = 9.81;
/** How far above MIN_HEIGHT both axles must rest, in metres. */
const HEIGHT_MARGIN = 0.02;
const RPM = 30 / Math.PI;

const interp = (points, x) => {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points[points.length - 1][1];
};

/** The car as the data folder describes it. */
export function readCar(dir, config) {
  const read = (name) => readFileSync(join(dir, 'data', name), 'utf8');
  const ini = (name) => {
    const { sections } = parseIni(read(name), name);
    const text = (s, k) => {
      const v = sections.get(s)?.get(k);
      if (v === undefined) throw new Error(`${name}: [${s}] ${k} is missing`);
      return v;
    };
    return { text, num: (s, k) => Number(text(s, k)), vec: (s, k) => text(s, k).split(',').map(Number) };
  };
  const c = ini('car.ini'), e = ini('engine.ini'), d = ini('drivetrain.ini'), s = ini('suspensions.ini'), t = ini('tyres.ini'), b = ini('brakes.ini'), a = ini('aero.ini'), tb = ini('ctrl_turbo0.ini');
  const sim = Object.fromEntries(Object.entries(config.sim).map(([k, [v]]) => [k, v]));
  const boostLut = tb.text('CONTROLLER_0', 'LUT').slice(2, -2).split('|').map((p) => p.split('=').map(Number));

  const car = {
    sim,
    power: parseLut(read(e.text('HEADER', 'POWER_CURVE'))),
    boost: (rpm) => {
      const spool = Math.min(1, rpm / e.num('TURBO_0', 'REFERENCE_RPM')) ** e.num('TURBO_0', 'GAMMA');
      return Math.min(interp(boostLut, rpm) * spool, e.num('TURBO_0', 'WASTEGATE'));
    },
    gears: [1, 2, 3, 4, 5, 6].map((i) => d.num('GEARS', `GEAR_${i}`)),
    final: d.num('GEARS', 'FINAL'),
    shiftTime: d.num('GEARBOX', 'CHANGE_UP_TIME') / 1000,
    limiter: e.num('ENGINE_DATA', 'LIMITER'),
    idle: e.num('ENGINE_DATA', 'MINIMUM'),
    coast: (rpm) => {
      const ref = e.num('COAST_REF', 'RPM'), torque = e.num('COAST_REF', 'TORQUE'), nl = e.num('COAST_REF', 'NON_LINEARITY');
      const idle = e.num('ENGINE_DATA', 'MINIMUM'), above = rpm - idle;
      const linear = (1 - nl) * ref - idle, quad = nl * ref;
      return (linear ? (torque / linear) * above : 0) + (quad ? (torque / quad ** 2) * above ** 2 : 0);
    },
    radius: t.num('FRONT', 'RADIUS'),
    tyreRate: t.num('FRONT', 'RATE'),
    rr0: t.num('FRONT', 'ROLLING_RESISTANCE_0'),
    rr1: t.num('FRONT', 'ROLLING_RESISTANCE_1'),
    brakeTorque: b.num('DATA', 'MAX_TORQUE'),
    cda: a.num('WING_0', 'CHORD') * a.num('WING_0', 'SPAN') * parseLut(read(a.text('WING_0', 'LUT_AOA_CD')))[0][1] * a.num('WING_0', 'CD_GAIN'),
  };

  // Masses, as the game builds them: struts add 0.2 x HUB_MASS per front corner on top of TOTALMASS.
  const total = c.num('BASIC', 'TOTALMASS');
  const fuel = c.num('FUEL', 'FUEL') * c.num('FUEL_EXT', 'KG_PER_LITER');
  const hubF = s.num('FRONT', 'HUB_MASS'), hubR = s.num('REAR', 'HUB_MASS');
  const strutExtra = 2 * sim.strut_extra_mass_share * hubF;
  const sprung = total - 2 * sim.strut_hub_body_share * hubF - 2 * hubR;
  const wheelbase = s.num('BASIC', 'WHEELBASE'), cg = s.num('BASIC', 'CG_LOCATION');
  const zRear = -cg * wheelbase;
  const tankShare = (c.vec('FUELTANK', 'POSITION')[2] - zRear) / wheelbase;
  const frontSprung = sprung * cg + fuel * tankShare;
  const rearSprung = sprung * (1 - cg) + fuel * (1 - tankShare);
  car.mass = total + fuel + strutExtra;
  car.frontMass = frontSprung + 2 * sim.strut_hub_body_share * hubF + strutExtra;
  car.rearMass = rearSprung + 2 * hubR;
  car.sprungCorner = { front: frontSprung / 2, rear: rearSprung / 2 };
  car.cgHeight = -c.vec('BASIC', 'GRAPHICS_OFFSET')[1];
  car.loadedRadius = car.radius - (car.frontMass / 2) * G / car.tyreRate;

  car.springs = {
    front: { rate: s.num('FRONT', 'SPRING_RATE'), rod: s.num('FRONT', 'ROD_LENGTH') },
    rear: { rate: s.num('REAR', 'SPRING_RATE'), rod: s.num('REAR', 'ROD_LENGTH') },
  };
  car.roll = {
    front: s.num('FRONT', 'TRACK') ** 2 * ((car.springs.front.rate * sim.motion_ratio_front ** 2) / 2 + s.num('ARB', 'FRONT')),
    rear: s.num('REAR', 'TRACK') ** 2 * (car.springs.rear.rate / 2 + s.num('ARB', 'REAR')),
  };
  // Ride height as the setup screen works it out (rustyAC, telemetry.rs): pick-up point, plus tyre radius over
  // the suspension base, minus the sag of spring and tyre in series under the axle's weight, less the rod length.
  const setup = ini('setup.ini');
  car.minHeight = c.num('RULES', 'MIN_HEIGHT');
  car.rideHeight = (axle, soft = false) => {
    const sec = axle === 'front' ? 'FRONT' : 'REAR', end = axle === 'front' ? 'F' : 'R';
    let rate = car.springs[axle].rate, tyre = car.tyreRate, mass = car.mass;
    if (soft) {
      // softest springs and lowest pressure of the setup screen, full tank
      rate = Math.min(...['L', 'R'].map((side) => setup.num(`SPRING_RATE_${side}${end}`, 'MIN'))) * 1000;
      const low = Math.min(...['L', 'R'].map((side) => setup.num(`PRESSURE_${side}${end}`, 'MIN')));
      tyre = t.num(sec, 'RATE') + (low - t.num(sec, 'PRESSURE_STATIC')) * t.num(sec, 'PRESSURE_SPRING_GAIN');
      mass += (c.num('FUEL', 'MAX_FUEL') - c.num('FUEL', 'FUEL')) * c.num('FUEL_EXT', 'KG_PER_LITER');
    }
    const share = axle === 'front' ? cg : 1 - cg;
    const sag = (share * mass * 9.806) / 2 / ((tyre * rate) / (tyre + rate)) - car.springs[axle].rod;
    return c.num('RIDE', `PICKUP_${sec}_HEIGHT`) + t.num(sec, 'RADIUS') - s.num(sec, 'BASEY') - sag;
  };
  car.track = (s.num('FRONT', 'TRACK') + s.num('REAR', 'TRACK')) / 2;
  car.grip = (axle) => {
    const sec = axle === 'front' ? 'FRONT' : 'REAR';
    const ref = t.num(sec, 'DY_REF'), fz0 = t.num(sec, 'FZ0'), exp = t.num(sec, 'LS_EXPY');
    return (load) => (load > 0 ? ref * (load / fz0) ** (exp - 1) * load : 0);
  };
  return car;
}

const speedAt = (car, gear, rpm) => (rpm / RPM / (car.gears[gear - 1] * car.final)) * car.radius * (1 - car.sim.drive_slip);
const rpmAt = (car, gear, v) => (v / (car.radius * (1 - car.sim.drive_slip))) * car.gears[gear - 1] * car.final * RPM;
const drag = (car, v) => 0.5 * car.sim.air_density * car.cda * v * v;
const rolling = (car, v) => ((car.rr0 + car.rr1 * v * v) / 1000) * car.mass * G;
const inertiaMass = (car, gear) => car.mass + (car.sim.rotating_base + car.sim.rotating_gear * (car.gears[gear - 1] * car.final) ** 2) / car.loadedRadius ** 2;
const force = (car, gear, rpm) => (interp(car.power, rpm) * (1 + car.boost(rpm)) * car.gears[gear - 1] * car.final) / car.loadedRadius;

/** Full throttle acceleration in g at v (m/s). */
export const accel = (car, gear, v) => (force(car, gear, rpmAt(car, gear, v)) - drag(car, v) - rolling(car, v)) / inertiaMass(car, gear) / G;

export function liftOff(car, gear, rpm) {
  const v = speedAt(car, gear, rpm);
  const engine = (car.coast(rpm) * car.gears[gear - 1] * car.final) / car.loadedRadius;
  return (engine + drag(car, v) + rolling(car, v)) / inertiaMass(car, gear) / G;
}

/** Flat road time between two speeds in km/h, shifting where the next gear pulls harder or at the limiter. */
export function timeBetween(car, from, to) {
  let v = from / 3.6, time = 0, pause = 0;
  const top = to / 3.6, dt = 0.002;
  const usable = (g, speed) => rpmAt(car, g, speed) <= car.limiter;
  let gear = 1;
  for (let g = 1; g <= car.gears.length; g++) if (usable(g, v) && (!usable(gear, v) || accel(car, g, v) > accel(car, gear, v))) gear = g;
  while (v < top) {
    if (!pause && gear < car.gears.length && (!usable(gear, v) || accel(car, gear + 1, v) > accel(car, gear, v))) { gear++; pause = car.shiftTime; }
    let a;
    if (pause > 0) { a = -(drag(car, v) + rolling(car, v)) / car.mass; pause = Math.max(0, pause - dt); }
    else a = accel(car, gear, v) * G;
    v += a * dt;
    time += dt;
    if (time > 120) return Infinity;
  }
  return time;
}

/** Steady cornering limit of one axle in g, with load transfer split by roll stiffness. */
export function axleLimit(car, axle) {
  const mass = axle === 'front' ? car.frontMass : car.rearMass;
  const share = car.roll[axle] / (car.roll.front + car.roll.rear);
  const grip = car.grip(axle);
  const spare = (ay) => {
    const transfer = Math.min((car.mass * ay * G * car.cgHeight * share) / car.track, (mass * G) / 2);
    return grip((mass * G) / 2 + transfer) + grip((mass * G) / 2 - transfer) - mass * ay * G;
  };
  let lo = 0.5, hi = 3;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (spare(mid) > 0) lo = mid; else hi = mid;
  }
  return lo;
}

/** Every row of the pass table. */
export function simulate(car, power) {
  const rows = [];
  const add = (check, value, want, tol, unit, checked = true, digits = 3) => {
    const pass = Math.abs(value - want) <= tol + 1e-9;
    rows.push({ check, value: Number(value.toFixed(digits)), target: `${want} +-${Number(tol.toFixed(3))}`, unit, result: checked ? (pass ? 'pass' : 'FAIL') : 'reported' });
  };
  const logged = power === 'log';
  for (const [gear, kmh, want, tol] of [[3, 90, 0.35, 0.02], [3, 130, 0.26, 0.02], [4, 150, 0.195, 0.015], [5, 190, 0.11, 0.015], [5, 210, 0.08, 0.015]]) {
    add(`gear ${gear} at ${kmh} km/h`, accel(car, gear, kmh / 3.6), want, tol, 'g', logged);
  }
  for (const [gear, want, rel] of [[3, 20.44, 0.03], [4, 26.95, 0.015], [5, 32.63, 0.015]]) {
    add(`km/h per 1000 rpm, gear ${gear}`, speedAt(car, gear, 1000) * 3.6, want, want * rel, 'km/h', true, 2);
  }
  add('160 to 200 km/h, flat', timeBetween(car, 160, 200), 9.0, 0.7, 's', logged, 2);
  add('lift off, gear 3 at 3100 rpm', liftOff(car, 3, 3100), 0.095, 0.035, 'g');
  const front = axleLimit(car, 'front'), rear = axleLimit(car, 'rear');
  add('steady cornering', Math.min(front, rear), 1.25, 0.05, 'g');
  rows.push({ check: 'front gives up first', value: Number((rear - front).toFixed(3)), target: '> 0 (rear limit minus front)', unit: 'g', result: rear > front ? 'pass' : 'FAIL' });
  add('braking torque available', (2 * car.brakeTorque) / car.loadedRadius / (car.mass * G), 1.4, 0.1, 'g');
  add('total mass with driver and fuel', car.mass, 1290, 5, 'kg', true, 1);
  add('front share with driver', (100 * car.frontMass) / car.mass, 61.6, 0.5, '%', true, 2);
  for (const axle of ['front', 'rear']) {
    const need = (car.sprungCorner[axle] * G) / car.springs[axle].rate;
    add(`ROD_LENGTH against spring load, ${axle}`, car.springs[axle].rod * 1000, Number((need * 1000).toFixed(1)), 3, 'mm', true, 1);
  }
  for (const axle of ['front', 'rear']) {
    for (const [name, soft] of [['default setup', false], ['softest setup', true]]) {
      const height = car.rideHeight(axle, soft), least = car.minHeight + HEIGHT_MARGIN;
      rows.push({ check: `ride height ${axle}, ${name}`, value: Number((height * 1000).toFixed(1)), target: `>= ${Math.round(least * 1000)}`, unit: 'mm', result: height >= least ? 'pass' : 'FAIL' });
    }
  }
  return rows;
}

/** The name of the power curve a data folder holds, "log" when it is none of the configured ones. */
export function powerOf(dir, config) {
  const written = JSON.stringify(parseLut(readFileSync(join(dir, 'data', 'power.lut'), 'utf8')));
  return Object.keys(config.power_curves).find((k) => JSON.stringify(config.power_curves[k][0]) === written) ?? 'log';
}

export function table(rows) {
  const head = ['check', 'value', 'unit', 'target', 'result'];
  const width = head.map((h) => Math.max(h.length, ...rows.map((r) => String(r[h]).length)));
  const line = (cells) => cells.map((c, i) => String(c).padEnd(width[i])).join('  ').trimEnd();
  return [line(head), line(width.map((w) => '-'.repeat(w))), ...rows.map((r) => line(head.map((h) => r[h])))].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig(), args = process.argv.slice(2);
  const wanted = args.find((a) => a.startsWith('--power='))?.slice(8), folder = args.find((a) => !a.startsWith('--'));
  let dir = folder ? resolve(folder) : carDir(config), temp = null;
  if (wanted) {
    dir = temp = mkdtempSync(join(tmpdir(), 'asus-sim-'));
    mkdirSync(join(dir, 'data'));
    for (const [name, text] of generate(config, { power: wanted, parts: readParts() }).data) writeFileSync(join(dir, 'data', name), text);
  }
  const power = powerOf(dir, config);
  const car = readCar(dir, config);
  if (temp) rmSync(temp, { recursive: true, force: true });
  const rows = simulate(car, power);
  const failed = rows.filter((r) => r.result === 'FAIL').length;
  console.log(`power setting: ${power}\n\n${table(rows)}\n\nsim: ${rows.length} rows, ${failed} failed`);
  if (failed) process.exitCode = 1;
}
