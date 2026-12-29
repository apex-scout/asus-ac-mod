// Every material of the game model: shader, blend mode, numbers and pictures. The values are estimates until somebody sees them in the game.
// The pictures come from TEXTURES in tools/textures.mjs and from the two small lists of the tyre script.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TEXTURES } from './textures.mjs';

const TEX = fileURLToPath(new URL('../textures/', import.meta.url));
const json = (name) => JSON.parse(readFileSync(TEX + name, 'utf8'));
const tyre = json('tyre_place.json'), discs = json('disc_uv.json').materials;

// ksAlphaRef 0.5 only matters for the cut out shader. Zero everywhere else.
const BASE = { ksAmbient: 0.3, ksDiffuse: 0.3, ksSpecular: 0, ksSpecularEXP: 20, ksEmissive: 0, ksAlphaRef: 0 };
const FRESNEL = { fresnelC: 0, fresnelEXP: 5, fresnelMaxLevel: 0, isAdditive: 0 };
/** Every property a shader knows, with a harmless value. A property that is left out is read as nobody knows what. */
export const SHADERS = {
  ksPerPixel: BASE,
  ksPerPixelAT: { ...BASE, ksAlphaRef: 0.5 },
  ksWindscreen: BASE,
  ksPerPixelReflection: { ...BASE, ...FRESNEL },
  ksPerPixelMultiMap: { ...BASE, ...FRESNEL, nmObjectSpace: 0, useDetail: 0, detailUVMultiplier: 1, shadowBiasMult: 0, damageZones: 0, dirt: 0, sunSpecular: 0, sunSpecularEXP: 1000 },
  ksTyres: { ...BASE, ...FRESNEL, blurLevel: 0, dirtyLevel: 0 },
  ksBrakeDisc: { ...BASE, ...FRESNEL, blurLevel: 0, glowLevel: 0 },
  GL: {},
};

const M = 'ksPerPixelMultiMap', R = 'ksPerPixelReflection';
//                 shader            ambient, diffuse, specular, EXP, fresnel C, EXP, max, isAdditive
const PAINT = [M, 0.42, 0.42, 1, 50, 0.05, 3.5, 0.6, 2];
const VALUES = {
  EXT_Paint: PAINT, EXT_Paint_L: PAINT, EXT_Paint_R: PAINT, EXT_Paint_Bonnet: PAINT, EXT_Paint_Rear: PAINT, EXT_Paint_Nose: PAINT,
  EXT_Black: [M, 0.4, 0.4, 1, 80, 0.05, 3.5, 0.6, 2],
  EXT_Carbon: [M, 0.35, 0.35, 0.8, 60, 0.05, 3.5, 0.5, 0],
  EXT_Carbon_Satin: [M, 0.35, 0.35, 0.4, 40, 0.04, 4, 0.25, 0],
  EXT_Carbon_Dark: [M, 0.3, 0.3, 0.1, 20, 0.02, 5, 0.05, 0],
  EXT_Plastic: [M, 0.3, 0.3, 0.15, 20, 0.02, 5, 0.06, 0],
  EXT_Metal: [M, 0.3, 0.3, 1, 100, 0.3, 3, 0.7, 0],
  EXT_Enamel: [M, 0.35, 0.35, 0.5, 60, 0.04, 4, 0.3, 0],
  EXT_Rim: [M, 0.32, 0.32, 0.8, 60, 0.1, 3.5, 0.4, 0],
  EXT_Tyre: ['ksTyres', 0.3, 0.3, 0.1, 10, 0.02, 5, 0.05, 0],
  EXT_Disc_F: ['ksBrakeDisc', 0.32, 0.32, 0.8, 60, 0.1, 3, 0.4, 0],
  EXT_Disc_R: ['ksBrakeDisc', 0.32, 0.32, 0.8, 60, 0.1, 3, 0.4, 0],
  EXT_Lamp: ['ksPerPixel', 0.5, 0.45, 0.5, 80], EXT_Lamp_Prism: ['ksPerPixel', 0.5, 0.45, 0.6, 60],
  EXT_Plate: ['ksPerPixel', 0.4, 0.4, 0.1, 20],
  EXT_Sticker: ['ksPerPixelAT', 0.4, 0.4, 0.1, 20],
  EXT_Sticker_Back: ['ksPerPixelAT', 0.3, 0.3, 0, 20],
  INT_Paint: [M, 0.35, 0.35, 0.3, 40, 0.03, 4, 0.2, 0],
  INT_Plastic: [M, 0.38, 0.38, 0.3, 25, 0.03, 4, 0.2, 0],
  INT_Cloth: [M, 0.37, 0.37, 0.03, 5, 0, 5, 0.02, 0],
  INT_Dial: ['ksPerPixel', 0.35, 0.35, 0.05, 20],
  Mirror: [R, 0.3, 0.3, 1, 200, 1, 1, 1, 0],
  // see-through, always drawn last
  EXT_Glass: [R, 0.3, 0.3, 1.5, 450, 0.1, 2.5, 0.65, 0],
  EXT_Glass_Tint: [R, 0.3, 0.3, 1.5, 450, 0.1, 2.5, 0.65, 0],
  EXT_Glass_Lamps: [R, 0.3, 0.3, 1.5, 450, 0.1, 2.5, 0.6, 0],
  INT_Glass: ['ksWindscreen', 0.3, 0.3, 0.5, 100],
};
const NAMES = ['ksAmbient', 'ksDiffuse', 'ksSpecular', 'ksSpecularEXP', 'fresnelC', 'fresnelEXP', 'fresnelMaxLevel', 'isAdditive'];

/** A lamp glows as a whole, so each one has its own copy of a material: EXT_Lamp@BRAKE_L is written as EXT_Lamp_BRAKE_L. */
export const lampMaterial = (base, lamp) => base + '@' + lamp;
const baseOf = (name) => name.split('@')[0];
export const kn5Name = (name) => name.replace('@', '_');
export const isGlass = (name) => /^(EXT|INT)_Glass/.test(baseOf(name));

/** One finished KN5 material. */
export function material(name) {
  const base = baseOf(name), values = VALUES[base];
  if (!values) throw new Error('no values for material ' + name);
  const [shader, ...numbers] = values, props = { ...SHADERS[shader] };
  numbers.forEach((v, i) => { if (!(NAMES[i] in props)) throw new Error(shader + ' has no ' + NAMES[i]); props[NAMES[i]] = v; });
  const pictures = base === 'EXT_Tyre' ? tyre.textures : discs[base] ?? TEXTURES[base];
  // The detail picture is switched off (useDetail 0). It is still named, so that no slot of the shader is left empty.
  const maps = shader === M ? { ...pictures, txDetail: [pictures.txMaps[0], 3] } : pictures;
  return {
    name: kn5Name(name), shader, blend: isGlass(name) ? 1 : 0, alphaTest: shader === 'ksPerPixelAT', depthMode: 0,
    props: Object.entries(props).map(([key, a]) => ({ name: key, a })),
    maps: Object.entries(maps).map(([key, [texture, slot]]) => ({ name: key, slot, texture })),
  };
}
/** The picture files these materials need, each once, ready for the KN5. */
export function pictures(materials) {
  return [...new Set(materials.flatMap((m) => m.maps.map((x) => x.texture)))].sort().map((name) => ({ name, data: readFileSync(TEX + name), active: true }));
}
