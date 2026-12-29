# Textures: how to use them

`tools/textures.mjs` makes the pictures in `textures/` (all but `tyre*` and `disc_*`) and exports the rule that lays them on the mesh.

| Command | Needs | Does |
|---|---|---|
| `node tools/textures.mjs` | nothing private | Palettes and constants, then checks every finished picture |
| `node tools/textures.mjs --bake` | **private artwork**: the asus-3d project next to this one, or its folder in `ASUS_3D` | Also draws the livery, stickers, plate and carbon again |

The finished sheets are part of this project, so nobody needs `--bake` to build the car. The shade of the body panels is painted into the sheets: when `mesh/` changes on a painted panel, the first command stops and asks for a new bake.

## For the car builder

```js
import { dress, stickers, readMeshes, TEXTURES } from './textures.mjs';

for (const g of await readMeshes()) {          // { part, node, material, P, N, A, T, I }, car coordinates
  const pieces = [...dress(g.part, g.node, g.material, g), ...stickers(g.part, g.node, g.material, g)];
  // each piece: { material, positions, normals, uvs, indices }, indices are Uint32Array
}
```

- `dress` may split a piece in two (panel under a livery sheet and the rest). No triangle is lost.
- `TEXTURES[material]` gives sampler, file and slot. Load each file named there into the KN5 once, from `textures/`.
- The same list, with every palette row, is in `textures/uv.json`.
- Leave out `tyre` (see `textures/tyre_place.json`). Brake discs come out as plain metal: use `textures/disc_uv.json` for the pieces listed there.
- Lamps: make one KN5 material per lamp mesh (it glows as a whole), all with the textures of `EXT_Lamp` or `EXT_Glass_Lamps`.
- Coarser models (LOD B, simple cabin) can use the same call. Larger triangles stop at the edge of the sheet.

### KN5 materials

| Material | Shader, blend | Values, in `tools/materials.mjs` |
|---|---|---|
| EXT_Paint, _L, _R, _Bonnet, _Rear, _Nose | ksPerPixelMultiMap, 0 | paint |
| EXT_Black, EXT_Rim, EXT_Metal, EXT_Plastic | ksPerPixelMultiMap, 0 | same names |
| EXT_Carbon, EXT_Carbon_Satin, EXT_Carbon_Dark | ksPerPixelMultiMap, 0 | carbon. Dark is for the parts deep in scoop and vents |
| EXT_Enamel (calipers, springs, rear plate, badge) | ksPerPixelMultiMap, 0 | 0.35 / 0.35, 0.5 / 60, fresnel 0.04 / 4 / 0.3 [E] |
| EXT_Lamp, EXT_Plate, INT_Dial | ksPerPixel, 0 | lamp, dial |
| EXT_Lamp_Prism | ksPerPixel, 0 | red lens pattern, a repeating picture that this script draws |
| EXT_Glass, EXT_Glass_Tint, EXT_Glass_Lamps | ksPerPixelReflection, 1, transparent | glass |
| INT_Glass | ksWindscreen, 1, transparent | glass inside |
| EXT_Sticker, EXT_Sticker_Back | ksPerPixelAT, alpha test, not blended | sticker |
| INT_Paint | ksPerPixelMultiMap, 0 | 0.35 / 0.35, 0.3 / 40, fresnel 0.03 / 4 / 0.2 [E] |
| INT_Plastic, INT_Cloth | ksPerPixelMultiMap, 0 | same names |
| Mirror | ksPerPixelReflection, 0 | mirror. u runs from the right to the left of the car, not yet seen in the game |

## For the skins

- `textures/skins/00_asus_livery/` holds seven files. Copy them into the skin folder as they are: their names match the KN5.
- The KN5 itself carries plain Pepper White and clear stickers. A plain skin needs no pictures.
- The number plate is in the KN5, not in the skin.

## How it works

- **Shade:** a palette has a 16 pixel row per material, dark on the left, full colour on the right. u is the shade of the point, v the middle of the row. It is 64 pixels wide, not 256 as planned: jumps in shade then stay on the sharp level of the picture.
- **Cabin:** hardly any sky reaches a closed cabin, so there the shade only separates corners from open places, and near black materials are lifted (`CABIN_LIFT`). Print on dials stays bright.
- **Livery:** straight projection on faces that look at the sheet (dot above 0.15), one sheet per side, never mirrored. Shade is spread 16 pixels past every edge.
- **No grain:** cloth, webbing and floor mat are plain colours in this version.
