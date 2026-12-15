"""Tidy the turquoise channel of public/geo/paint.jpg (run once after the map is made from the satellite photo).

The photo shows worn paint paler than fresh paint, so cutting the channel at one level left holes and ragged
edges. This grows each patch from its sure middle out to its faint rim, fills small holes and smooths the outline.
The dark star patterns are filled as well: src/trackside.js paints those itself, sharper.
"""
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as nd

path = Path(__file__).resolve().parent.parent / 'public/geo/paint.jpg'
rgb = np.asarray(Image.open(path).convert('RGB')).copy()
red = rgb[..., 0].astype(np.float32)
label, n = nd.label(red > 62)
sure = nd.sum(red > 153, label, np.arange(n + 1))
size = nd.sum(red > 62, label, np.arange(n + 1))
mask = ((sure > 150) & (size < 60000) & (sure > size * 0.12))[label] & (label > 0)
mask = nd.binary_closing(mask, nd.generate_binary_structure(2, 1), iterations=5)
holes, m = nd.label(~mask)
area = np.bincount(holes.ravel(), minlength=m + 1)
mask |= (area < 700)[holes] & (holes > 0)
soft = np.clip((nd.gaussian_filter(mask.astype(np.float32), 2.6) - 0.5) * 2.2 + 0.6, 0, 1) * 255
near = nd.binary_dilation(mask, iterations=8)
out = np.where(near, soft, np.where(red > 100, red, 0))
rgb[..., 0] = out.astype(np.uint8)
others = out > 153
for c in (1, 2): rgb[..., c][others] = np.minimum(rgb[..., c][others], 40)
before, after = (red > 153), (out > 153)
print('painted m2 before', int(before.sum() / 4), 'after', int(after.sum() / 4))
Image.fromarray(rgb).save(path, quality=88, subsampling=0)
