// KN5 reader and writer, written from format facts only.
// Little endian. Strings are int32 byte length + UTF-8.
//
//   "sc6969", int32 version, (version > 5: int32 extra)
//   int32 n textures:  int32 active, string name, uint32 size, file bytes
//   int32 n materials: string name, string shader, u8 blend, u8 alphaTest, (version > 4: int32 depthMode),
//                      uint32 n props: string name, float a, float b[2], float c[3], float d[4]
//                      uint32 n maps:  string name (sampler), int32 slot, string texture
//   node, recursive:   int32 type, string name, int32 n children, u8 active
//     type 1 (dummy):  float matrix[16], rows are the local axes, translation in [12..14]
//     type 2 (mesh):   u8 castShadows, visible, transparent
//                      uint32 n vertices: position[3], normal[3], uv[2], tangent[3]   (44 bytes)
//                      uint32 n indices, uint16 indices
//                      uint32 material, uint32 layer, float lodIn, float lodOut,
//                      float sphere[4] (centre, radius), u8 renderable
//     then the children
//
// Axes: metres, Y up, +X car left, +Z forward. V runs down. Tangent = -dP/du.

const MAGIC = 'sc6969';
const STRIDE = 11; // floats per vertex
export const MAX_VERTICES = 65534; // per mesh, the car must stay under 65,535

// ---------------------------------------------------------------- geometry helpers

function perpendicular(nx, ny, nz) {
  // Any unit vector at right angles to the normal. Deterministic.
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const axis = ax <= ay && ax <= az ? [1, 0, 0] : ay <= az ? [0, 1, 0] : [0, 0, 1];
  const d = axis[0] * nx + axis[1] * ny + axis[2] * nz;
  const x = axis[0] - nx * d, y = axis[1] - ny * d, z = axis[2] - nz * d;
  const l = Math.hypot(x, y, z);
  return l > 1e-9 ? [x / l, y / l, z / l] : [1, 0, 0];
}

/** Per vertex tangents (-dP/du), at right angles to the normals. Degenerate UVs get any perpendicular. */
export function computeTangents(positions, normals, uvs, indices) {
  const n = positions.length / 3;
  const sum = new Float64Array(n * 3);
  if (uvs) {
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      const e = [0, 1, 2].map((k) => positions[b * 3 + k] - positions[a * 3 + k]);
      const f = [0, 1, 2].map((k) => positions[c * 3 + k] - positions[a * 3 + k]);
      const du1 = uvs[b * 2] - uvs[a * 2], dv1 = uvs[b * 2 + 1] - uvs[a * 2 + 1];
      const du2 = uvs[c * 2] - uvs[a * 2], dv2 = uvs[c * 2 + 1] - uvs[a * 2 + 1];
      const det = du1 * dv2 - du2 * dv1;
      if (!(Math.abs(det) > 1e-12)) continue;
      const t = [0, 1, 2].map((k) => -(e[k] * dv2 - f[k] * dv1) / det);
      const len = Math.hypot(...t);
      if (!(len > 1e-12)) continue;
      const area = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]);
      for (const v of [a, b, c]) for (let k = 0; k < 3; k++) sum[v * 3 + k] += (t[k] / len) * area;
    }
  }
  const out = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) {
    const nx = normals[v * 3], ny = normals[v * 3 + 1], nz = normals[v * 3 + 2];
    let x = sum[v * 3], y = sum[v * 3 + 1], z = sum[v * 3 + 2];
    const before = Math.hypot(x, y, z);
    const d = x * nx + y * ny + z * nz;
    x -= nx * d; y -= ny * d; z -= nz * d;
    const l = Math.hypot(x, y, z);
    out.set(l > 1e-12 && l > before * 1e-4 ? [x / l, y / l, z / l] : perpendicular(nx, ny, nz), v * 3);
  }
  return out;
}

/** [centre x, y, z, radius]: centre of the bounding box, radius to the farthest vertex. */
export function computeSphere(positions) {
  if (!positions.length) return new Float32Array(4);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3], positions[i]);
    max[i % 3] = Math.max(max[i % 3], positions[i]);
  }
  const c = Float32Array.from([0, 1, 2], (k) => (min[k] + max[k]) / 2);
  let r = 0;
  for (let i = 0; i < positions.length; i += 3) {
    r = Math.max(r, Math.hypot(positions[i] - c[0], positions[i + 1] - c[1], positions[i + 2] - c[2]));
  }
  return Float32Array.of(c[0], c[1], c[2], r);
}

// ---------------------------------------------------------------- reader

/** Parse a KN5 file (version 5, also 6). Mesh data comes back as typed arrays that own their memory. */
export function readKn5(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer.buffer ?? buffer, buffer.byteOffset ?? 0, buffer.byteLength);
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let o = 0;
  const need = (n) => {
    if (o + n > buf.length) throw new Error(`KN5 truncated at byte ${o}: need ${n} more`);
    const at = o;
    o += n;
    return at;
  };
  const i32 = () => buf.readInt32LE(need(4));
  const u32 = () => buf.readUInt32LE(need(4));
  const u8 = () => buf.readUInt8(need(1));
  const f32 = () => buf.readFloatLE(need(4));
  const flag = (v) => {
    if (v !== 0 && v !== 1) throw new Error(`KN5 flag with value ${v} before byte ${o}`);
    return v === 1;
  };
  // A copy, so typed array views are aligned and do not keep the whole file alive.
  const copy = (n) => { const at = need(n); return new Uint8Array(buf.subarray(at, at + n)).buffer; };
  const floats = (n) => new Float32Array(copy(n * 4));
  const str = () => { const n = u32(); const at = need(n); return utf8.decode(buf.subarray(at, at + n)); };
  const list = (count, read) => { const out = []; for (let i = 0; i < count; i++) out.push(read()); return out; };

  if (buf.toString('latin1', need(6), o) !== MAGIC) throw new Error('not a KN5 file');
  const version = i32();
  if (version !== 5 && version !== 6) throw new Error(`unsupported KN5 version ${version}`);
  const scene = { version };
  if (version > 5) scene.extra = i32();

  scene.textures = list(i32(), () => {
    const active = flag(i32());
    const name = str();
    const size = u32();
    return { name, data: Buffer.from(copy(size)), active };
  });
  scene.materials = list(i32(), () => ({
    name: str(),
    shader: str(),
    blend: u8(),
    alphaTest: flag(u8()),
    depthMode: i32(),
    props: list(u32(), () => ({ name: str(), a: f32(), b: [f32(), f32()], c: [f32(), f32(), f32()], d: [f32(), f32(), f32(), f32()] })),
    maps: list(u32(), () => ({ name: str(), slot: i32(), texture: str() })),
  }));

  const node = () => {
    const type = i32();
    const name = str();
    const count = i32();
    const active = flag(u8());
    let n;
    if (type === 1) {
      n = { type, name, active, matrix: floats(16) };
    } else if (type === 2) {
      const castShadows = flag(u8()), visible = flag(u8()), transparent = flag(u8());
      const nv = u32();
      const raw = new Uint32Array(copy(nv * STRIDE * 4)); // as integers, so every bit survives
      const part = (offset, size) => {
        const out = new Uint32Array(nv * size);
        for (let v = 0; v < nv; v++) for (let k = 0; k < size; k++) out[v * size + k] = raw[v * STRIDE + offset + k];
        return new Float32Array(out.buffer);
      };
      n = {
        type, name, active, castShadows, visible, transparent,
        positions: part(0, 3), normals: part(3, 3), uvs: part(6, 2), tangents: part(8, 3),
      };
      n.indices = new Uint16Array(copy(u32() * 2));
      n.material = u32();
      n.layer = u32();
      n.lodIn = f32();
      n.lodOut = f32();
      n.sphere = floats(4);
      n.renderable = flag(u8());
    } else {
      throw new Error(`unsupported node type ${type} (${name})`);
    }
    n.children = list(count, node);
    return n;
  };
  scene.root = node();
  if (o !== buf.length) throw new Error(`KN5 has ${buf.length - o} bytes after the node tree`);
  return scene;
}

// ---------------------------------------------------------------- writer

/**
 * Serialise a scene. Writes version 5 (6 only to rewrite a file that was read as 6).
 * Missing tangents and spheres are computed, the scene itself is not changed.
 * mesh.material is an index into scene.materials, or a material name.
 * Throws on anything that could upset the game: bad indices, broken numbers, too many vertices.
 * { strict: false } lets broken numbers through, only to rewrite a file made by other tools.
 */
export function writeKn5(scene, { strict = true } = {}) {
  const chunks = [];
  const fail = (msg) => { throw new Error(`writeKn5: ${msg}`); };
  const put = (size, write) => { const b = Buffer.alloc(size); write(b); chunks.push(b); };
  const bytes = (view) => chunks.push(Buffer.from(view.buffer, view.byteOffset, view.byteLength));
  const i32 = (v) => put(4, (b) => b.writeInt32LE(v));
  const u32 = (v) => put(4, (b) => b.writeUInt32LE(v));
  const u8 = (v) => put(1, (b) => b.writeUInt8(v));
  const flag = (v, dflt) => u8((v ?? dflt) ? 1 : 0);
  const f32 = (...v) => put(v.length * 4, (b) => v.forEach((x, i) => {
    if (strict && !Number.isFinite(x)) fail(`broken number ${x}`);
    b.writeFloatLE(x, i * 4);
  }));
  const str = (s, what) => {
    if (typeof s !== 'string') fail(`${what} is not a string`);
    const b = Buffer.from(s, 'utf8');
    u32(b.length);
    chunks.push(b);
  };
  const enumValue = (v, what) => (Number.isInteger(v) && v >= 0 && v <= 2 ? v : fail(`${what} must be 0, 1 or 2, got ${v}`));
  const floatArray = (v, length, what) => {
    const out = v instanceof Float32Array ? v : Float32Array.from(v ?? fail(`${what} is missing`));
    if (out.length !== length) fail(`${what} has ${out.length} values, expected ${length}`);
    for (let i = 0; strict && i < out.length; i++) if (!Number.isFinite(out[i])) fail(`${what} holds a broken number`);
    return out;
  };

  const version = scene.version ?? 5;
  if (version !== 5 && version !== 6) fail(`unsupported version ${version}`);
  chunks.push(Buffer.from(MAGIC, 'latin1'));
  i32(version);
  if (version > 5) i32(scene.extra ?? 0);

  const textures = scene.textures ?? [];
  i32(textures.length);
  const textureNames = new Set();
  for (const t of textures) {
    if (!t.name || textureNames.has(t.name)) fail(`texture name empty or used twice: "${t.name}"`);
    textureNames.add(t.name);
    i32((t.active ?? true) ? 1 : 0);
    str(t.name, 'texture name');
    if (!(t.data instanceof Uint8Array)) fail(`texture ${t.name} has no data`);
    u32(t.data.byteLength);
    bytes(t.data);
  }

  const materials = scene.materials ?? [];
  i32(materials.length);
  const materialIndex = new Map();
  for (const [index, m] of materials.entries()) {
    if (!m.name || materialIndex.has(m.name)) fail(`material name empty or used twice: "${m.name}"`);
    materialIndex.set(m.name, index);
    str(m.name, 'material name');
    str(m.shader, 'shader');
    u8(enumValue(m.blend ?? 0, 'blend'));
    flag(m.alphaTest, false);
    i32(enumValue(m.depthMode ?? 0, 'depthMode'));
    u32((m.props ?? []).length);
    for (const p of m.props ?? []) {
      str(p.name, 'property name');
      f32(p.a ?? 0, ...floatArray(p.b ?? [0, 0], 2, 'b'), ...floatArray(p.c ?? [0, 0, 0], 3, 'c'), ...floatArray(p.d ?? [0, 0, 0, 0], 4, 'd'));
    }
    u32((m.maps ?? []).length);
    for (const map of m.maps ?? []) {
      str(map.name, 'sampler name');
      i32(map.slot);
      str(map.texture, 'sampler texture');
    }
  }

  const node = (n) => {
    const children = n.children ?? [];
    if (n.type !== 1 && n.type !== 2) fail(`unsupported node type ${n.type} (${n.name})`);
    i32(n.type);
    str(n.name, 'node name');
    i32(children.length);
    flag(n.active, true);
    if (n.type === 1) {
      bytes(floatArray(n.matrix, 16, `${n.name} matrix`));
    } else {
      flag(n.castShadows, true);
      flag(n.visible, true);
      flag(n.transparent, false);
      const nv = (n.positions?.length ?? 0) / 3;
      if (!Number.isInteger(nv) || nv < 3) fail(`${n.name} has no vertices`);
      if (nv > MAX_VERTICES) fail(`${n.name} has ${nv} vertices, the limit is ${MAX_VERTICES}`);
      const ni = n.indices?.length ?? 0;
      if (!ni || ni % 3) fail(`${n.name} index count ${ni} is not a multiple of 3`);
      for (let i = 0; i < ni; i++) {
        const v = n.indices[i];
        if (!(Number.isInteger(v) && v >= 0 && v < nv)) fail(`${n.name} index ${v} is out of range`);
      }
      const positions = floatArray(n.positions, nv * 3, `${n.name} positions`);
      const normals = floatArray(n.normals, nv * 3, `${n.name} normals`);
      const uvs = floatArray(n.uvs ?? new Float32Array(nv * 2), nv * 2, `${n.name} uvs`);
      const tangents = n.tangents?.length
        ? floatArray(n.tangents, nv * 3, `${n.name} tangents`)
        : computeTangents(positions, normals, uvs, n.indices);
      const data = new Uint32Array(nv * STRIDE);
      const interleave = (src, offset, size) => {
        const raw = new Uint32Array(src.buffer, src.byteOffset, src.length);
        for (let v = 0; v < nv; v++) for (let k = 0; k < size; k++) data[v * STRIDE + offset + k] = raw[v * size + k];
      };
      interleave(positions, 0, 3);
      interleave(normals, 3, 3);
      interleave(uvs, 6, 2);
      interleave(tangents, 8, 3);
      u32(nv);
      bytes(data);
      u32(ni);
      bytes(Uint16Array.from(n.indices));
      const material = typeof n.material === 'string' ? materialIndex.get(n.material) : n.material;
      if (!(Number.isInteger(material) && material >= 0 && material < materials.length)) fail(`${n.name} material "${n.material}" does not exist`);
      u32(material);
      u32(n.layer ?? 0);
      f32(n.lodIn ?? 0, n.lodOut ?? 0);
      bytes(floatArray(n.sphere ?? computeSphere(positions), 4, `${n.name} sphere`));
      flag(n.renderable, true);
    }
    children.forEach(node);
  };
  node(scene.root ?? fail('scene has no root'));
  return Buffer.concat(chunks);
}
