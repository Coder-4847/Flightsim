import * as THREE from 'three';

// Scanned ground surfaces for the terrain shader (public/ground, CC0). A map uses seven layers with
// fixed roles, uploaded as two texture arrays: colour + height, and normals. The shader multiplies its
// own large-scale colours by "scan / scan average", so a texture that is not loaded yet, or is too far
// away to see, simply leaves the ground as it was.

export const LAYERS = 7; // ground, aerial (30 m patches), forest floor, soil, cliff, gravel, extra
const SETS = {
  grass: ['leafy_grass', 'aerial_grass_rock', 'forrest_ground_01', 'brown_mud_03', 'rock_face_03', 'gravel_ground_01', 'coast_sand_01'],
  coast: ['leafy_grass', 'aerial_grass_rock', 'forrest_ground_01', 'brown_mud_03', 'rock_boulder_dry', 'coast_sand_03', 'coast_sand_01'],
  desert: ['sand_01', 'gravelly_sand', 'forrest_ground_01', 'brown_mud_03', 'cliff_side', 'coast_sand_03', 'mud_cracked_dry_03'],
  snow: ['aerial_grass_rock', 'snow_03', 'forrest_ground_01', 'brown_mud_03', 'rock_boulder_dry', 'gravel_ground_01', 'snow_02'],
};

async function pixels(url, size) {
  const img = await new THREE.ImageLoader().loadAsync(url);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, size, size);
  return g.getImageData(0, 0, size, size).data;
}

function arrayTexture(size, srgb) {
  const t = new THREE.DataArrayTexture(new Uint8Array(size * size * 4 * LAYERS), size, size, LAYERS);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));

/** Load the layers of a biome. Resolves to { color, normal, mean[], dispose() }, or null when the files cannot be loaded. */
export async function loadGroundTextures(biome, size = 1024, onProgress = () => {}) {
  const names = SETS[biome] ?? SETS.grass;
  const hs = 512;
  const color = arrayTexture(size, true);
  const normal = arrayTexture(hs, false);
  const mean = names.map(() => new THREE.Vector3(1, 1, 1));
  let done = 0;
  try {
    await Promise.all(names.map(async (n, l) => {
      const [c, h] = await Promise.all([pixels(`./ground/${n}.webp`, size), pixels(`./ground/${n}_h.webp`, hs)]);
      const o = l * size * size * 4;
      const out = color.image.data;
      out.set(c, o);
      const k = size / hs;
      let r = 0; let g = 0; let b = 0;
      for (let i = 0; i < c.length; i += 4) { r += lin[c[i]]; g += lin[c[i + 1]]; b += lin[c[i + 2]]; }
      const cnt = c.length / 4;
      mean[l].set(r / cnt, g / cnt, b / cnt);
      const at = (x, y) => h[(((y + hs) % hs) * hs + ((x + hs) % hs)) * 4];
      const no = l * hs * hs * 4;
      const nd = normal.image.data;
      for (let y = 0; y < hs; y++) for (let x = 0; x < hs; x++) {
        const i = no + (y * hs + x) * 4;
        const v = at(x, y);
        nd[i] = Math.max(0, Math.min(255, 128 + (at(x + 1, y) - at(x - 1, y)) * 1.6));
        nd[i + 1] = Math.max(0, Math.min(255, 128 + (at(x, y + 1) - at(x, y - 1)) * 1.6));
        nd[i + 2] = v;
        nd[i + 3] = 255;
      }
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) out[o + (y * size + x) * 4 + 3] = h[(((y / k) | 0) * hs + ((x / k) | 0)) * 4];
      onProgress(++done / names.length);
    }));
  } catch (e) {
    console.warn('Ground textures unavailable:', e?.message ?? e);
    color.dispose(); normal.dispose();
    return null;
  }
  color.needsUpdate = true;
  normal.needsUpdate = true;
  return { color, normal, mean, dispose() { color.dispose(); normal.dispose(); } };
}
