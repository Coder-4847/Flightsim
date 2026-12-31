"""Menu pictures: turns screenshots taken in the game into public/ui/*.webp. Usage: python3 tools/ui_art.py <folder of png>"""
import sys, pathlib
from PIL import Image
out = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'ui'; out.mkdir(exist_ok=True)
for p in sorted(pathlib.Path(sys.argv[1]).glob('*.png')):
    if not p.stem.startswith(('mode_', 'map_', 'hero')): continue
    Image.open(p).convert('RGB').save(out / f'{p.stem}.webp', quality=80 if p.stem.startswith('mode_') else 82, method=6)
