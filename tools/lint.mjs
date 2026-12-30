// Checks the data folder and ext_config.ini. The game reads a missing key as 0, so a missing key is an error.
// The key lists below are written apart from car.config.json on purpose: they say what the game's loaders read
// (public key references: rustyAC, ACJP LABS, the CSP config wiki).
// Usage: node tools/lint.mjs [car folder]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { carDir, geometry, loadConfig, meshes, readParts } from './data.mjs';
import { readKn5 as kn5Reader } from './kn5.mjs';
import { readKnh } from './knh.mjs';

const words = (s) => s.trim().split(/\s+/);
const WHEELS = ['LF', 'RF', 'LR', 'RR'];

const DAMPERS = 'DAMP_BUMP DAMP_REBOUND DAMP_FAST_BUMP DAMP_FAST_REBOUND DAMP_FAST_BUMPTHRESHOLD DAMP_FAST_REBOUNDTHRESHOLD';
const CORNER = `TYPE BASEY RIM_OFFSET TRACK HUB_MASS WBCAR_BOTTOM_FRONT WBCAR_BOTTOM_REAR WBTYRE_BOTTOM WBCAR_STEER WBTYRE_STEER
  TOE_OUT STATIC_CAMBER SPRING_RATE PROGRESSIVE_SPRING_RATE ROD_LENGTH BUMP_STOP_RATE BUMPSTOP_UP BUMPSTOP_DN PACKER_RANGE ${DAMPERS}`;
const TYRE = `NAME SHORT_NAME TYPE_HINT WIDTH RADIUS RIM_RADIUS FLEX XMU ANGULAR_INERTIA RATE DAMP FZ0 DX_REF DY_REF LS_EXPX LS_EXPY
  FRICTION_LIMIT_ANGLE FLEX_GAIN FALLOFF_LEVEL FALLOFF_SPEED CX_MULT RADIUS_ANGULAR_K BRAKE_DX_MOD COMBINED_FACTOR
  SPEED_SENSITIVITY RELAXATION_LENGTH CAMBER_GAIN DCAMBER_0 DCAMBER_1 ROLLING_RESISTANCE_0 ROLLING_RESISTANCE_1
  ROLLING_RESISTANCE_SLIP PRESSURE_STATIC PRESSURE_IDEAL PRESSURE_SPRING_GAIN PRESSURE_FLEX_GAIN PRESSURE_RR_GAIN
  PRESSURE_D_GAIN WEAR_CURVE`;
const THERMAL = `SURFACE_TRANSFER PATCH_TRANSFER CORE_TRANSFER INTERNAL_CORE_TRANSFER FRICTION_K ROLLING_K SURFACE_ROLLING_K
  COOL_FACTOR PERFORMANCE_CURVE GRAIN_GAMMA GRAIN_GAIN BLISTER_GAMMA BLISTER_GAIN`;
const WING = `NAME CHORD SPAN POSITION LUT_AOA_CL LUT_GH_CL CL_GAIN LUT_AOA_CD LUT_GH_CD CD_GAIN ANGLE ZONE_FRONT_CL ZONE_FRONT_CD
  ZONE_REAR_CL ZONE_REAR_CD ZONE_LEFT_CL ZONE_LEFT_CD ZONE_RIGHT_CL ZONE_RIGHT_CD YAW_CL_GAIN`;
const SETUP = 'NAME TAB POS_X POS_Y MIN MAX STEP SHOW_CLICKS HELP';
const SETUP_ITEMS = [...['PRESSURE', 'SPRING_RATE', 'DAMP_BUMP', 'DAMP_REBOUND'].flatMap((n) => WHEELS.map((w) => `${n}_${w}`)), 'ARB_REAR', 'FRONT_BIAS'];

export const SCHEMA = {
  'car.ini': {
    HEADER: 'VERSION', INFO: 'SCREEN_NAME SHORT_NAME', BASIC: 'GRAPHICS_OFFSET GRAPHICS_PITCH_ROTATION TOTALMASS INERTIA',
    GRAPHICS: `DRIVEREYES ON_BOARD_PITCH_ANGLE ONBOARD_EXPOSURE OUTBOARD_EXPOSURE MIRROR_POSITION VIRTUAL_MIRROR_ENABLED SHAKE_MUL
      USE_ANIMATED_SUSPENSIONS FUEL_LIGHT_MIN_LITERS BUMPER_CAMERA_POS BUMPER_CAMERA_PITCH BONNET_CAMERA_POS BONNET_CAMERA_PITCH CHASE_CAMERA_PITCH`,
    CONTROLS: 'FFMULT STEER_ASSIST STEER_LOCK STEER_RATIO LINEAR_STEER_ROD_RATIO', FUEL: 'CONSUMPTION FUEL MAX_FUEL', FUEL_EXT: 'KG_PER_LITER',
    FUELTANK: 'POSITION', RIDE: 'PICKUP_FRONT_HEIGHT PICKUP_REAR_HEIGHT', RULES: 'MIN_HEIGHT',
    PIT_STOP: 'TYRE_CHANGE_TIME_SEC FUEL_LITER_TIME_SEC BODY_REPAIR_TIME_SEC ENGINE_REPAIR_TIME_SEC SUSP_REPAIR_TIME_SEC',
  },
  'engine.ini': {
    HEADER: 'VERSION POWER_CURVE COAST_CURVE', ENGINE_DATA: 'ALTITUDE_SENSITIVITY MINIMUM INERTIA LIMITER LIMITER_HZ DEFAULT_TURBO_ADJUSTMENT',
    COAST_REF: 'RPM TORQUE NON_LINEARITY', TURBO_0: 'LAG_DN LAG_UP MAX_BOOST WASTEGATE DISPLAY_MAX_BOOST REFERENCE_RPM GAMMA COCKPIT_ADJUSTABLE',
    BOV: 'PRESSURE_THRESHOLD', DAMAGE: 'TURBO_BOOST_THRESHOLD TURBO_DAMAGE_K RPM_THRESHOLD RPM_DAMAGE_K',
  },
  'ctrl_turbo0.ini': { CONTROLLER_0: 'INPUT COMBINATOR LUT CONST_VALUE FILTER UP_LIMIT DOWN_LIMIT' },
  'drivetrain.ini': {
    HEADER: 'VERSION', TRACTION: 'TYPE', GEARS: 'COUNT GEAR_R GEAR_1 GEAR_2 GEAR_3 GEAR_4 GEAR_5 GEAR_6 FINAL', DIFFERENTIAL: 'POWER COAST PRELOAD',
    GEARBOX: 'CHANGE_UP_TIME CHANGE_DN_TIME AUTO_CUTOFF_TIME SUPPORTS_SHIFTER VALID_SHIFT_RPM_WINDOW CONTROLS_WINDOW_GAIN INERTIA',
    CLUTCH: 'MAX_TORQUE', AUTOCLUTCH: 'UPSHIFT_PROFILE DOWNSHIFT_PROFILE USE_ON_CHANGES MIN_RPM MAX_RPM FORCED_ON',
    DOWNSHIFT_PROFILE: 'POINT_0 POINT_1 POINT_2', AUTOBLIP: 'ELECTRONIC POINT_0 POINT_1 POINT_2 LEVEL',
    AUTO_SHIFTER: 'UP DOWN SLIP_THRESHOLD GAS_CUTOFF_TIME', DOWNSHIFT_PROTECTION: 'ACTIVE DEBUG OVERREV LOCK_N', DAMAGE: 'RPM_WINDOW_K',
  },
  'suspensions.ini': {
    HEADER: 'VERSION', BASIC: 'WHEELBASE CG_LOCATION', ARB: 'FRONT REAR',
    FRONT: `${CORNER} STRUT_CAR STRUT_TYRE`, REAR: `${CORNER} WBCAR_TOP_FRONT WBCAR_TOP_REAR WBTYRE_TOP`,
    GRAPHICS_OFFSETS: [...WHEELS.map((w) => `WHEEL_${w}`), ...WHEELS.map((w) => `SUSP_${w}`)].join(' '),
    DAMAGE: 'MIN_VELOCITY GAIN MAX_DAMAGE DEBUG_LOG',
  },
  'tyres.ini': {
    HEADER: 'VERSION', COMPOUND_DEFAULT: 'INDEX', VIRTUALKM: 'USE_LOAD', ADDITIONAL1: 'BLANKETS_TEMP PRESSURE_TEMPERATURE_GAIN CAMBER_TEMP_SPREAD_K',
    EXPLOSION: 'TEMPERATURE', FRONT: TYRE, REAR: TYRE, THERMAL_FRONT: THERMAL, THERMAL_REAR: THERMAL,
  },
  'brakes.ini': {
    HEADER: 'VERSION', DATA: 'MAX_TORQUE FRONT_SHARE HANDBRAKE_TORQUE COCKPIT_ADJUSTABLE ADJUST_STEP',
    DISCS_GRAPHICS: 'DISC_LF DISC_RF DISC_LR DISC_RR FRONT_MAX_GLOW REAR_MAX_GLOW LAG_HOT LAG_COOL',
  },
  'electronics.ini': { ABS: 'SLIP_RATIO_LIMIT CURVE PRESENT ACTIVE RATE_HZ', TRACTION_CONTROL: 'SLIP_RATIO_LIMIT CURVE PRESENT ACTIVE RATE_HZ MIN_SPEED_KMH' },
  'aero.ini': { HEADER: 'VERSION', WING_0: WING, WING_1: WING, WING_2: WING },
  'colliders.ini': { COLLIDER_0: 'CENTRE SIZE' },
  'setup.ini': { DISPLAY_METHOD: 'SHOW_CLICKS', GEARS: 'USE_GEARSET', ...Object.fromEntries(SETUP_ITEMS.map((n) => [n, SETUP])) },
  'ai.ini': {
    HEADER: 'VERSION', GEARS: 'UP DOWN SLIP_THRESHOLD GAS_CUTOFF_TIME', PEDALS: 'GASGAIN BRAKE_HINT TRAIL_HINT',
    UNDERSTEER: 'HINT', TYRES: 'HINT', PHYSICS_HINTS: 'AERO_HINT',
  },
  'fuel_cons.ini': { FUEL_EVAL: 'KM_PER_LITER' },
  'damage.ini': { DAMAGE: 'INITIAL_LEVEL GLASS_THRESHOLD', OSCILLATIONS: 'ENABLED' },
  'lods.ini': { COCKPIT_HR: 'DISTANCE_SWITCH', LOD_0: 'FILE IN OUT', 'LOD_1?': 'FILE IN OUT' },
  'cameras.ini': { CAMERA_0: 'POSITION FORWARD UP FOV EXPOSURE EXTERNAL_SOUND', CAMERA_1: 'POSITION FORWARD UP FOV EXPOSURE EXTERNAL_SOUND' },
  'dash_cam.ini': { DASH_CAM: 'POS EXP' },
  'driver3d.ini': {
    MODEL: 'NAME POSITION', STEER_ANIMATION: 'NAME LOCK',
    SHIFT_ANIMATION: 'BLEND_TIME POSITIVE_TIME STATIC_TIME NEGATIVE_TIME PRELOAD_RPM INVERT_SHIFTING_HANDS',
  },
  'analog_instruments.ini': { HEADER: 'VERSION', RPM_INDICATOR: 'OBJECT_NAME ZERO STEP MIN_VALUE', SPEED_INDICATOR: 'OBJECT_NAME ZERO STEP MIN_VALUE' },
  'lights.ini': {
    HEADER: 'VERSION', BRAKE_0: 'NAME COLOR OFF_COLOR', BRAKE_1: 'NAME COLOR OFF_COLOR',
    LIGHT_0: 'NAME COLOR OFF_COLOR', LIGHT_1: 'NAME COLOR OFF_COLOR', LIGHT_2: 'NAME COLOR OFF_COLOR', LIGHT_3: 'NAME COLOR OFF_COLOR',
  },
  'mirrors.ini': { MIRROR_0: 'NAME', MIRROR_1: 'NAME', MIRROR_2: 'NAME' },
  'sounds.ini': { ENGINE: 'POSITION', BACKFIRE: 'MAXGAS MINRPM MAXRPM TRIGGERGAS' },
  'ambient_shadows.ini': { SETTINGS: 'WIDTH LENGTH' },
};
const EXT_SCHEMA = {
  'AUDIO_REDIRECT?': 'CARS',
  EMISSIVE_HIGHBEAM_0: 'NAME COLOR', EMISSIVE_REVERSE_0: 'NAME COLOR', EMISSIVE_TURNSIGNAL_LEFT_0: 'NAME COLOR', EMISSIVE_TURNSIGNAL_RIGHT_0: 'NAME COLOR',
  'LIGHT_HEADLIGHT_0?': 'POSITION MIRROR DIRECTION SPOT RANGE COLOR',
};
const LUTS = ['power.lut', 'throttle.lut', 'crs_temp.lut', 'crs_wear.lut', 'body_cl.lut', 'body_cd.lut', 'front_cl.lut', 'front_cd.lut', 'rear_cl.lut', 'rear_cd.lut'];

const TEXT_KEYS = new Set(words('SCREEN_NAME SHORT_NAME TYPE_HINT NAME POWER_CURVE COAST_CURVE TYPE INPUT COMBINATOR LUT UPSHIFT_PROFILE DOWNSHIFT_PROFILE WEAR_CURVE PERFORMANCE_CURVE CURVE TAB HELP FILE OBJECT_NAME CARS LUT_AOA_CL LUT_AOA_CD LUT_GH_CL LUT_GH_CD DISC_LF DISC_RF DISC_LR DISC_RR'));
const MAY_BE_EMPTY = new Set(words('CURVE LUT_GH_CL LUT_GH_CD'));
const VECTORS = { 'car.ini': words('GRAPHICS_OFFSET INERTIA DRIVEREYES MIRROR_POSITION BUMPER_CAMERA_POS BONNET_CAMERA_POS POSITION'), 'suspensions.ini': words('STRUT_CAR STRUT_TYRE WBCAR_TOP_FRONT WBCAR_TOP_REAR WBCAR_BOTTOM_FRONT WBCAR_BOTTOM_REAR WBTYRE_TOP WBTYRE_BOTTOM WBCAR_STEER WBTYRE_STEER'), 'aero.ini': ['POSITION'], 'colliders.ini': ['CENTRE', 'SIZE'], 'cameras.ini': ['POSITION', 'FORWARD', 'UP'], 'dash_cam.ini': ['POS'], 'driver3d.ini': ['POSITION'], 'lights.ini': ['COLOR', 'OFF_COLOR'] };

const isNumber = (s) => /^-?(\d+\.?\d*|\.\d+)$/.test(s);

export function parseIni(text, name = 'ini') {
  const sections = new Map();
  const errors = [];
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';')[0].trim();
    if (!line) continue;
    const head = line.match(/^\[([^\]]+)\]$/);
    if (head) {
      if (sections.has(head[1])) errors.push(`${name}: section [${head[1]}] twice`);
      current = new Map();
      sections.set(head[1], current);
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 1 || !current) { errors.push(`${name}: cannot read "${line}"`); continue; }
    const key = line.slice(0, eq).trim();
    if (current.has(key)) errors.push(`${name}: key ${key} twice`);
    current.set(key, line.slice(eq + 1).trim());
  }
  return { sections, errors };
}

export function parseLut(text) {
  return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('|').map((v) => (isNumber(v.trim()) ? Number(v) : NaN)));
}

function checkPoints(points, name, errors) {
  if (!points.length) errors.push(`${name}: empty table`);
  points.forEach((p, i) => {
    if (p.length !== 2 || p.some(Number.isNaN)) errors.push(`${name}: line ${i + 1} is not x|y`);
    else if (i && !(p[0] > points[i - 1][0])) errors.push(`${name}: x not ascending at line ${i + 1}`);
  });
}

function checkSections(name, parsed, schema, errors) {
  const known = new Map(Object.entries(schema).map(([s, keys]) => [s.replace(/\?$/, ''), { keys: words(keys), optional: s.endsWith('?') }]));
  for (const [section, spec] of known) if (!spec.optional && !parsed.sections.has(section)) errors.push(`${name}: section [${section}] is missing`);
  for (const [section, keys] of parsed.sections) {
    const spec = known.get(section);
    if (!spec) { errors.push(`${name}: unknown section [${section}]`); continue; }
    for (const key of spec.keys) if (!keys.has(key)) errors.push(`${name}: [${section}] ${key} is missing`);
    for (const [key, value] of keys) {
      const where = `${name}: [${section}] ${key}`;
      if (!spec.keys.includes(key)) { errors.push(`${where} is not a known key`); continue; }
      const vector = name === 'ext_config.ini' ? ['POSITION', 'DIRECTION', 'COLOR'].includes(key) : VECTORS[name]?.includes(key);
      const text = TEXT_KEYS.has(key) || (name === 'sounds.ini' && key === 'POSITION');
      if (value === '') { if (!MAY_BE_EMPTY.has(key)) errors.push(`${where} is empty`); continue; }
      if (vector) {
        const parts = value.split(',').map((v) => v.trim());
        if (parts.length < 3 || !parts.every(isNumber)) errors.push(`${where} is not a list of numbers: ${value}`);
      } else if (!text && !isNumber(value)) errors.push(`${where} is not a number: ${value}`);
    }
  }
}

function checkConfig(config, errors) {
  const marks = /^(M|O|E|P|C|S:.+)$/;
  const leaf = (v, where) => {
    if (!Array.isArray(v) || v.length !== 2 || !marks.test(v[1])) errors.push(`car.config.json: ${where} has no source mark`);
  };
  for (const group of ['car', 'options', 'geometry', 'sim', 'power_curves', 'luts']) {
    for (const [k, v] of Object.entries(config[group])) leaf(v, `${group}.${k}`);
  }
  for (const [file, sections] of Object.entries({ ...config.files, 'ext_config.ini': config.ext_config })) {
    for (const [s, keys] of Object.entries(sections)) for (const [k, v] of Object.entries(keys)) if (k !== '__comment') leaf(v, `${file} [${s}] ${k}`);
  }
}

/** Names that the data files point at, and the KN5 they must exist in. */
function checkNames(dir, id, files, ext, errors, warnings, readKn5) {
  const path = join(dir, `${id}.kn5`);
  if (!existsSync(path) || !readKn5) { warnings.push(`${id}.kn5 is not built: mesh and node names were not checked`); return; }
  const scene = readKn5(readFileSync(path));
  const all = new Set();
  const walk = (n) => { all.add(n.name); (n.children ?? []).forEach(walk); };
  walk(scene.root);
  const meshNames = new Map(meshes(scene).map((m) => [m.node.name, m.node]));
  const needNode = (name, from) => { if (!all.has(name)) errors.push(`${from}: "${name}" is not in the KN5`); };
  const needMesh = (name, from) => { if (!meshNames.has(name)) errors.push(`${from}: "${name}" is not a mesh in the KN5`); };
  for (const [file, key, check] of [['lights.ini', 'NAME', needMesh], ['mirrors.ini', 'NAME', needMesh], ['analog_instruments.ini', 'OBJECT_NAME', needNode]]) {
    for (const [section, keys] of files.get(file)?.sections ?? []) if (keys.has(key)) check(keys.get(key), `${file} [${section}]`);
  }
  for (const [section, keys] of ext.sections) {
    if (section.startsWith('EMISSIVE_')) for (const n of keys.get('NAME').split(',')) needMesh(n.trim(), `ext_config.ini [${section}]`);
  }
  for (const w of WHEELS) {
    const name = files.get('brakes.ini')?.sections.get('DISCS_GRAPHICS')?.get(`DISC_${w}`);
    if (name) {
      needMesh(name, 'brakes.ini [DISCS_GRAPHICS]');
      const mesh = meshNames.get(name);
      if (mesh && scene.materials[mesh.material]?.shader !== 'ksBrakeDisc') errors.push(`brakes.ini: "${name}" does not use ksBrakeDisc`);
    }
  }
}

export function lintCar(dir, { config = loadConfig(), parts, readKn5 = kn5Reader } = {}) {
  const errors = [], warnings = [];
  if (parts === undefined) parts = readParts();
  checkConfig(config, errors);
  const dataDir = join(dir, 'data');
  if (!existsSync(dataDir)) return { errors: [`no data folder in ${dir}`], warnings };
  if (existsSync(join(dir, 'data.acd'))) errors.push('data.acd must not be next to data/');
  const pose = join(dir, 'driver_base_pos.knh');
  if (!existsSync(pose)) errors.push('driver_base_pos.knh is missing: driver3d.ini needs it, or the car may not load');
  else try { readKnh(readFileSync(pose)); } catch (e) { errors.push('driver_base_pos.knh: ' + e.message); }

  const present = readdirSync(dataDir).sort();
  const expected = [...Object.keys(SCHEMA), ...LUTS].sort();
  for (const f of expected) if (!present.includes(f)) errors.push(`data/${f} is missing`);
  for (const f of present) if (!expected.includes(f)) errors.push(`data/${f} is not expected`);

  const files = new Map();
  for (const name of Object.keys(SCHEMA)) {
    if (!present.includes(name)) continue;
    const parsed = parseIni(readFileSync(join(dataDir, name), 'utf8'), name);
    errors.push(...parsed.errors);
    checkSections(name, parsed, SCHEMA[name], errors);
    files.set(name, parsed);
  }
  for (const name of LUTS) if (present.includes(name)) checkPoints(parseLut(readFileSync(join(dataDir, name), 'utf8')), name, errors);

  const extPath = join(dir, 'extension', 'ext_config.ini');
  let ext = { sections: new Map() };
  if (!existsSync(extPath)) errors.push('extension/ext_config.ini is missing');
  else {
    ext = parseIni(readFileSync(extPath, 'utf8'), 'ext_config.ini');
    errors.push(...ext.errors);
    checkSections('ext_config.ini', ext, EXT_SCHEMA, errors);
  }

  // the car has a sound of its own, or borrows one through the patch: exactly one of the two
  const sfx = join(dir, 'sfx'), bank = existsSync(join(sfx, `${config.car.id[0]}.bank`)), borrowed = ext.sections.has('AUDIO_REDIRECT');
  if (bank && borrowed) errors.push('ext_config.ini: [AUDIO_REDIRECT] would replace the bank in sfx/');
  if (!bank && !borrowed) errors.push('no sound: there is no bank in sfx/ and no [AUDIO_REDIRECT]');
  const allowed = bank ? [`${config.car.id[0]}.bank`, 'GUIDs.txt'] : [];
  for (const f of allowed) if (!existsSync(join(sfx, f))) errors.push(`sfx/${f} is missing`);
  if (existsSync(sfx)) for (const f of readdirSync(sfx)) if (!allowed.includes(f) && f !== '.DS_Store') errors.push(`sfx/${f} is not expected`);

  // every table a file names must exist
  for (const [file, parsed] of files) {
    for (const [section, keys] of parsed.sections) {
      for (const [key, value] of keys) {
        if (/\.lut$/.test(value) && !present.includes(value)) errors.push(`${file}: [${section}] ${key} names ${value}, which does not exist`);
        if (value.startsWith('(|')) checkPoints(parseLut(value.slice(2, -2).split('|').map((p) => p.replace('=', '|')).join('\n')), `${file} [${section}] ${key}`, errors);
      }
    }
  }

  // The game slides the steering rods sideways. Rods behind the axle need a negative ratio, or the car steers the wrong way.
  const rod = Number((files.get('suspensions.ini')?.sections.get('FRONT')?.get('WBTYRE_STEER') ?? '').split(',')[2]);
  const controls = files.get('car.ini')?.sections.get('CONTROLS'), ratio = Number(controls?.get('STEER_RATIO')) * Number(controls?.get('LINEAR_STEER_ROD_RATIO'));
  if (rod * ratio < 0) errors.push('car.ini: STEER_RATIO has the wrong sign for steering rods at z ' + rod);

  // Automatic gearbox: a change up must land well above the revs that ask for a change down, or the box hops between two gears.
  // From 2nd to 1st the game waits for much lower revs, so the change from 1st to 2nd is not at risk.
  const gear = (n) => Number(files.get('drivetrain.ini')?.sections.get('GEARS')?.get(`GEAR_${n}`));
  for (const [file, section] of [['drivetrain.ini', 'AUTO_SHIFTER'], ['ai.ini', 'GEARS']]) {
    const shift = files.get(file)?.sections.get(section), up = Number(shift?.get('UP')), down = Number(shift?.get('DOWN'));
    for (let n = 2; n < 6; n++) {
      const landing = Math.round(up * gear(n + 1) / gear(n));
      if (landing < down + 500) errors.push(`${file}: [${section}] a change up from ${n} lands at ${landing} rpm, too close to DOWN ${down}: the automatic gearbox would hop between two gears`);
    }
  }

  // agreement with the model
  const g = geometry(config, parts);
  const num = (file, section, key) => Number(files.get(file)?.sections.get(section)?.get(key));
  const near = (got, want, tol, what) => { if (!(Math.abs(got - want) <= tol)) errors.push(`${what} is ${got}, the model says ${want}`); };
  near(num('suspensions.ini', 'BASIC', 'WHEELBASE'), g.wheelbase, 0.0005, 'WHEELBASE');
  near(num('suspensions.ini', 'FRONT', 'TRACK'), g.track_front, 0.0005, 'front TRACK');
  near(num('suspensions.ini', 'REAR', 'TRACK'), g.track_rear, 0.0005, 'rear TRACK');
  for (const s of ['FRONT', 'REAR']) near(num('tyres.ini', s, 'RADIUS'), g.tyre_radius, 0.002, `${s} RADIUS`);
  const off = (files.get('car.ini')?.sections.get('BASIC')?.get('GRAPHICS_OFFSET') ?? '').split(',').map(Number);
  near(off[1], num('suspensions.ini', 'FRONT', 'BASEY') - g.hub_height_front, 0.0005, 'GRAPHICS_OFFSET y');
  near(off[2], -(num('suspensions.ini', 'BASIC', 'CG_LOCATION') - 0.5) * g.wheelbase, 0.0005, 'GRAPHICS_OFFSET z');
  if (parts?.hubs) {
    const c = geometry(config, null);
    for (const k of ['wheelbase', 'track_front', 'track_rear', 'hub_height_front', 'hub_height_rear']) near(c[k], g[k], 0.001, `car.config.json geometry.${k}`);
  } else warnings.push('geometry.json is absent or has no hubs: the geometry of car.config.json was used');

  const lods = files.get('lods.ini')?.sections ?? new Map();
  for (const [section, keys] of lods) {
    if (section.startsWith('LOD_') && !existsSync(join(dir, keys.get('FILE')))) warnings.push(`lods.ini names ${keys.get('FILE')}, which is not built yet`);
  }
  if (!existsSync(join(dir, 'collider.kn5'))) warnings.push('collider.kn5 is not built yet (the car does not load without it)');
  checkNames(dir, config.car.id[0], files, ext, errors, warnings, readKn5);
  return { errors, warnings };
}

export function report({ errors, warnings }) {
  for (const w of warnings) console.log(`lint warning: ${w}`);
  for (const e of errors) console.log(`lint ERROR: ${e}`);
  console.log(`lint: ${errors.length} errors, ${warnings.length} warnings`);
  return errors.length === 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const dir = process.argv[2] ? resolve(process.argv[2]) : carDir(config);
  if (!report(lintCar(dir, { config }))) process.exitCode = 1;
}
