// driver_base_pos.knh: where the game puts the driver figure. Reader and writer, written from format facts only.
//   record, recursive: int32 name length, name, float matrix[16] (rows are the local axes, then the place), int32 n children, the children
// The game looks each name up in its own driver model and gives that node the matrix.

export function writeKnh(root) {
  const chunks = [];
  const record = ({ name, matrix, children = [] }) => {
    if (!name || matrix.length !== 16 || !matrix.every(Number.isFinite)) throw new Error('bad pose record "' + name + '"');
    const text = Buffer.from(name, 'utf8'), head = Buffer.alloc(4), tail = Buffer.alloc(68);
    head.writeInt32LE(text.length, 0);
    matrix.forEach((v, i) => tail.writeFloatLE(v, i * 4));
    tail.writeInt32LE(children.length, 64);
    chunks.push(head, text, tail);
    children.forEach(record);
  };
  record(root);
  return Buffer.concat(chunks);
}

export function readKnh(data) {
  let at = 0;
  const need = (n) => { if (n < 0 || at + n > data.length) throw new Error('pose file truncated at byte ' + at); const from = at; at += n; return from; };
  const record = () => {
    const length = data.readInt32LE(need(4)), from = need(length), name = data.toString('utf8', from, from + length);
    const m = need(64), matrix = Array.from({ length: 16 }, (_, i) => data.readFloatLE(m + i * 4)), count = data.readInt32LE(need(4));
    if (!name) throw new Error('a node without a name in the pose file');
    if (!matrix.every(Number.isFinite)) throw new Error('broken number in the pose of "' + name + '"');
    if (count < 0) throw new Error('bad child count in the pose file');
    return { name, matrix, children: Array.from({ length: count }, record) };
  };
  const root = record();
  if (at !== data.length) throw new Error((data.length - at) + ' bytes after the pose');
  return root;
}

/** There is no seated pose yet. The game's figure would stand with spread arms in the middle of the car and block the view,
 *  so it is made tiny and put 50 m under the road: the car looks empty. Size and place stay valid numbers that can be inverted. */
const at = (scale, y) => [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, 0, y, 0, 1];
export const HIDDEN_DRIVER = { name: 'SCENE_ROOT', matrix: at(1, 0), children: [{ name: 'DRIVER:DRIVER', matrix: at(0.001, -50), children: [] }] };
