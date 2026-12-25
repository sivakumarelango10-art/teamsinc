"""Cuts the close-ups out of the captured pages and turns the logo into outlines.

python assets.py <folder with the captured pages> <logo.png>
The pages were captured at 390 px width and three times the density; the canvas at four times.
"""
import json, sys
import numpy as np
from PIL import Image
from scipy import ndimage
from skimage import measure

SRC, LOGO = sys.argv[1], sys.argv[2]
CUTS = {  # name: (page, x, y, width, height) in CSS pixels
    'gmail': ('integ-light', 12, 290, 366, 326), 'calendar': ('integ-light', 12, 633, 366, 345), 'drive': ('integ-light', 12, 995, 366, 285), 'github': ('integ-light', 12, 1297, 366, 456),
    'mcp': ('mcp-light', 12, 309, 366, 194),
    'ask': ('cop1', 11, 767, 370, 68), 'task': ('cop2', 32, 245, 298, 201),
    'articles': ('know-light', 12, 358, 366, 193), 'article': ('article-light', 12, 134, 366, 487),
    'clients': ('clients-light', 12, 286, 366, 193), 'client': ('client-light', 12, 170, 366, 34), 'deals': ('client-light', 12, 1022, 366, 278),
    'answer': ('portal-default', 16, 223, 358, 197), 'project': ('portal-default', 16, 503, 358, 426),
    'gap': ('team-default', 12, 622, 366, 178), 'path': ('learn-default', 12, 270, 366, 176), 'steps': ('learn-default', 12, 566, 366, 439),
    'chart': ('exprep-light', 12, 828, 366, 223), 'totals': ('exprep-light', 12, 619, 366, 193),
    'attention': ('ins-default', 12, 225, 366, 402), 'projects': ('ins-default', 12, 841, 366, 432),
    'chat': ('chat-default', 0, 64, 390, 830), 'goals': ('goals-default', 0, 64, 390, 830), 'plan': ('proj-default', 0, 700, 390, 830), 'room': ('room-default', 0, 64, 390, 830),
}
for row, name in enumerate(['cables', 'notebook', 'train', 'hotel', 'taxi', 'snacks', 'domain', 'design', 'projector']):
    if name in ('train', 'hotel', 'domain', 'snacks'):
        CUTS['row-' + name] = ('exp-light', 13, 339 + row * 96.6, 364, 96)
for i, top in enumerate([1465, 1445, 1451, 1451]):
    CUTS[f'join{i}'] = (f'join{i}', 13, top - 15, 364, 678)

pages = {}
for name, (page, x, y, w, h) in CUTS.items():
    image = pages.setdefault(page, Image.open(f'{SRC}/{page}.png').convert('RGB'))
    d = image.width / 390
    image.crop([round(v * d) for v in (x, y, x + w, y + h)]).save(f'screens/{name}.webp', quality=92, method=4)
canvas = Image.open(f'{SRC}/canvas.png').convert('RGB'); canvas.crop((0, 700, 4008, 3800)).save('screens/canvas.webp', quality=92)

ink = 255 - np.array(Image.open(LOGO).convert('L')).astype(float)
labels, count = ndimage.label(ink > 100)
parts = []
for i in range(1, count + 1):
    own = labels == i
    if own.sum() < 200: continue
    near = ndimage.binary_dilation(own, iterations=3)
    outline = max(measure.find_contours(np.where(near, ink, 0), 128), key=len)
    pad = np.concatenate([outline[-9:], outline, outline[:9]])
    soft = ndimage.gaussian_filter1d(pad, 1.6, axis=0)[9:-9]
    parts.append({'c': [round(float(v), 1) for v in outline.mean(0)[::-1]], 'n': int(own.sum()), 'd': 'M' + 'L'.join(f'{x:.2f} {y:.2f}' for y, x in soft[::2]) + 'Z'})
geo = json.load(open(f'{SRC}/canvas.json'))
open('data.js', 'w').write('export const LOGO = ' + json.dumps(parts) + ';\nexport const CANVAS = ' + json.dumps({'nodes': geo['nodes'], 'edges': geo['edges']}) + ';\n')
print([(p['c'], p['n']) for p in parts])
