// Packs the built car into build/<id>-v<version>-beta.zip, with a checksum beside it.
// Stops if a file is missing, if there is a file it does not expect, or if a file must never be published.
// Usage: node tools/pack.mjs          pack
//        node tools/pack.mjs --scan   only check the project files (use before a commit)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { ROOT, carDir, loadConfig } from './data.mjs';
import { SCHEMA } from './lint.mjs';
import { MARKER } from './sound.mjs';

/** Every file of the car folder. Nothing else may be there. */
export function carFiles(id, config = loadConfig(), { sound = false } = {}) {
  const luts = ['power.lut', ...Object.keys(config.luts)];
  const skin = (name, extra = []) => [...extra, 'livery.png', 'preview.jpg', 'ui_skin.json'].map((f) => `skins/${name}/${f}`);
  return [
    `${id}.kn5`, `${id}_lod_b.kn5`, 'collider.kn5', 'driver_base_pos.knh', 'body_shadow.png', ...[0, 1, 2, 3].map((i) => `tyre_${i}_shadow.png`),
    ...[...Object.keys(SCHEMA), ...luts].map((f) => 'data/' + f), 'extension/ext_config.ini', 'ui/ui_car.json', 'ui/badge.png',
    ...skin('00_asus_livery', ['livery_bonnet', 'livery_left', 'livery_nose', 'livery_rear', 'livery_right', 'stickers', 'stickers_back'].map((f) => f + '.dds')),
    ...skin('10_pepper_white'),
    ...(sound ? soundNames(id) : []),
  ];
}
/** The only sound files that may be published, and only when tools/sound.mjs put them there. */
export const soundNames = (id) => [`sfx/${id}.bank`, 'sfx/GUIDs.txt'];
const ROOT_FILES = [['README.txt', 'docs/README.txt'], ['LICENSE', 'LICENSE'], ['LICENSE-MODELS', 'LICENSE-MODELS'], ['NOTICE', 'NOTICE']];

// Patterns are put together from pieces, so that this file does not match itself.
const BAD_NAME = new RegExp(['^data\\.acd$', '\\.bank$', '^GUIDs\\.txt$', '^dossier', '^\\.env'].join('|'), 'i');
const HOME_PATH = new RegExp(['/' + 'Users/[A-Za-z]', '/' + 'home/[a-z]', '[A-Z]:\\\\' + 'Users\\\\'].join('|'));
const EMAIL = /[A-Za-z0-9._+-]{3,}@[A-Za-z0-9-]{3,}\.(?:com|net|org|pt|io|app|dev)(?![A-Za-z])/;
/** 17 characters of the VIN alphabet, with letters, several digits and a numeric end. */
export function findVin(text) {
  for (const [word] of text.matchAll(/(?<![A-Za-z0-9])[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])/g)) {
    if (/\d{4}$/.test(word) && word.replace(/\d/g, '').length >= 3) return word;
  }
  return null;
}

/** Reasons why a file must not be published. The checksum test needs the reference folder, which only one machine has. */
export function faults(name, data, forbidden = new Set(), allowed = new Set()) {
  const out = [], base = name.split('/').at(-1);
  if (BAD_NAME.test(base) && !allowed.has(name)) out.push('forbidden file name');
  const text = data.toString('latin1');
  if (findVin(text)) out.push('something that looks like a VIN');
  if (HOME_PATH.test(text)) out.push('a path of somebody\'s computer');
  const mail = EMAIL.exec(text)?.[0];
  // The addresses in commit attribution and licence texts are not personal ones.
  if (mail && !/^noreply@/.test(mail)) out.push('an email address');
  if (forbidden.has(sha256(data))) out.push('same content as a file of the reference folder');
  return out;
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
function walk(dir, skip = () => false) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = join(dir, d.name);
    if (d.name === '.DS_Store' || skip(d.name)) return [];
    return d.isDirectory() ? walk(full, skip) : [full];
  });
}
function referenceSums() {
  const dir = process.env.AC_REFERENCE ?? join(ROOT, '..', 'asus-3d', 'refs', 'ac-reference');
  if (!existsSync(dir)) return { sums: new Set(), note: 'reference folder not on this machine, checksum test skipped' };
  const sums = new Set(walk(dir).map((f) => readFileSync(f)).filter((d) => d.length).map(sha256));
  return { sums, note: `compared with ${sums.size} reference checksums` };
}

/** A plain ZIP with a fixed date, so that the same files give the same archive. */
export function zip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const packed = deflateRawSync(data, { level: 9 }), file = Buffer.from(name, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x5d9d, 12); // 2026-12-29
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(file.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); head.copy(entry, 6, 4, 30); entry.writeUInt32LE(offset, 42);
    parts.push(head, file, packed);
    central.push(entry, file);
    offset += head.length + file.length + packed.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}
/** Reads an archive made by zip() back, from its central directory. */
export function unzip(archive) {
  const end = archive.length - 22, out = new Map();
  let at = archive.readUInt32LE(end + 16);
  for (let i = 0; i < archive.readUInt16LE(end + 10); i++) {
    const packed = archive.readUInt32LE(at + 20), length = archive.readUInt16LE(at + 28), local = archive.readUInt32LE(at + 42);
    const name = archive.toString('utf8', at + 46, at + 46 + length), start = local + 30 + archive.readUInt16LE(local + 26);
    const data = inflateRawSync(archive.subarray(start, start + packed));
    if (crc32(data) !== archive.readUInt32LE(at + 16)) throw new Error('bad checksum in the archive: ' + name);
    out.set(name, data);
    at += 46 + length;
  }
  return out;
}

function scan() {
  const { sums, note } = referenceSums();
  const files = walk(ROOT, (n) => n === 'node_modules' || n === 'build' || n === '.git');
  const bad = files.flatMap((f) => faults(relative(ROOT, f).split(sep).join('/'), readFileSync(f), sums).map((why) => `${relative(ROOT, f)}: ${why}`));
  console.log(`scan: ${files.length} project files, ${bad.length} problems, ${note}`);
  if (bad.length) throw new Error(bad.join('\n'));
}

function pack() {
  const config = loadConfig(), id = config.car.id[0], folder = carDir(config);
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const target = join(ROOT, 'build', `${id}-v${version}-beta.zip`);

  const sound = existsSync(MARKER) ? JSON.parse(readFileSync(MARKER, 'utf8')) : null;
  const want = carFiles(id, config, { sound: Boolean(sound) });
  const have = walk(folder).map((f) => relative(folder, f).split(sep).join('/'));
  const missing = want.filter((f) => !have.includes(f)), extra = have.filter((f) => !want.includes(f));
  if (missing.length || extra.length) throw new Error([missing.length && 'missing: ' + missing.join(', '), extra.length && 'not expected: ' + extra.join(', ')].filter(Boolean).join('\n'));

  for (const f of sound ? soundNames(id) : []) {
    if (sha256(readFileSync(join(folder, f))) !== sound[f.slice(4)]) throw new Error(f + ' is not what tools/sound.mjs wrote');
  }
  const allowed = new Set(sound ? soundNames(id).map((f) => `content/cars/${id}/${f}`) : []);

  const entries = [
    ...ROOT_FILES.map(([name, from]) => [name, readFileSync(join(ROOT, from))]),
    ...[...want].sort().map((f) => [`content/cars/${id}/${f}`, readFileSync(join(folder, f))]),
  ];
  const { sums, note } = referenceSums();
  const bad = entries.flatMap(([name, data]) => (data.length ? faults(name, data, sums, allowed) : ['empty file']).map((why) => `${name}: ${why}`));
  if (bad.length) throw new Error('not packed:\n' + bad.join('\n'));

  const archive = zip(entries), back = unzip(archive);
  if (back.size !== entries.length || entries.some(([name, data]) => !back.get(name)?.equals(data))) throw new Error('the archive does not match the files');
  // written beside the old one and swapped in at the end: a failed run leaves the old archive as it was
  writeFileSync(target + '.new', archive);
  writeFileSync(target + '.sha256.new', `${sha256(archive)}  ${id}-v${version}-beta.zip\n`);
  renameSync(target + '.new', target);
  renameSync(target + '.sha256.new', target + '.sha256');
  console.log(`pack: ${relative(ROOT, target)}, ${entries.length} files, ${(archive.length / 1048576).toFixed(1)} MB, ${note}\nsha256 ${sha256(archive)}`);
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  if (process.argv.includes('--scan')) scan();
  else pack();
}
