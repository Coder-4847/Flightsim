"""Prepare CC0 ground scans (Poly Haven, 1K diffuse + displacement) for the terrain shader.
usage: python3 -I tools/ground.py <folder with NAME.jpg and NAME_h.jpg> public/ground
Colour keeps the scan's small detail but has its broad light and dark areas evened out, so tiles do not show from the air."""
import sys, os, glob
import numpy as np
from PIL import Image, ImageFilter
NAMES = 'leafy_grass aerial_grass_rock forrest_ground_01 brown_mud_03 rock_face_03 gravel_ground_01 aerial_rocks_02 sand_01 gravelly_sand cliff_side coast_sand_03 mud_cracked_dry_03 snow_02 snow_03 rock_boulder_dry coast_sand_01'.split()
src, dst = sys.argv[1:3]
def blur(a, r):
    n = a.shape[0]
    t = np.tile(a, (3, 3))[n // 2:n // 2 + 2 * n, n // 2:n // 2 + 2 * n]  # wrap so the result still tiles
    f = np.fft.fft2(a); k = np.fft.fftfreq(n)
    g = np.exp(-2 * (np.pi * r) ** 2 * (k[:, None] ** 2 + k[None, :] ** 2))
    return np.real(np.fft.ifft2(f * g))
total = 0
for n in NAMES:
    c = np.asarray(Image.open(f'{src}/{n}.jpg').convert('RGB').resize((1024, 1024)), float) / 255
    lin = c ** 2.2
    lum = lin @ [0.2126, 0.7152, 0.0722]
    low = blur(lum, 90)
    lin *= ((lum.mean() / np.maximum(low, 1e-3)) ** 0.75)[..., None]
    out = np.clip(lin, 0, 1) ** (1 / 2.2)
    Image.fromarray((out * 255 + .5).astype('uint8')).save(f'{dst}/{n}.webp', quality=66, method=6)
    h = np.asarray(Image.open(glob.glob(f'{src}/{n}_h.*')[0]).resize((512, 512)), float)
    if h.ndim > 2: h = h[..., 0]
    h = h - blur(h, 60); lo, hi = np.percentile(h, [0.5, 99.5])
    h = np.clip((h - lo) / (hi - lo + 1e-6), 0, 1)
    Image.fromarray((h * 255).astype('uint8')).save(f'{dst}/{n}_h.webp', quality=72, method=6)
    s = os.path.getsize(f'{dst}/{n}.webp') + os.path.getsize(f'{dst}/{n}_h.webp'); total += s
    print(n, s // 1024, 'KB')
print('total', total // 1024, 'KB')
