# Build line crops for library and queries. Usage: python3 prep.py REPO OUT
import json, os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
from lines import *
REPO, OUT = sys.argv[1], sys.argv[2]
SH = f'{REPO}/public/shots/fonts'
os.makedirs(f'{OUT}/lines', exist_ok=True)
fonts = json.load(open(f'{REPO}/data/data.json'))['fonts']
meta = {}
def save(arr, name):
    if arr is None or arr.shape[0] < 6: return None
    norm_line(arr, 64).save(f'{OUT}/lines/{name}.png'); return name
for f in fonts:
    fid = f['id']
    if f.get('shot') != 'uniform' or f.get('uniformScript') != 'latin': continue
    p = f'{SH}/{fid}.webp'
    if not os.path.exists(p): continue
    rec = {'name': f['name'], 'foundry': f['foundryId'], 'lines': {}}
    hl, sm = headline_and_small(Image.open(p))
    rec['lines']['head'] = save(hl, f'{fid}__head')
    rec['lines']['small'] = save(sm, f'{fid}__small')
    if os.path.exists(f'{SH}/{fid}.italic.webp'):
        hl, sm = headline_and_small(Image.open(f'{SH}/{fid}.italic.webp'))
        rec['lines']['italic'] = save(hl, f'{fid}__italic')
    ws = f.get('weights') or []
    if os.path.exists(f'{SH}/{fid}.weights.webp') and len(ws) > 1:
        strip = Image.open(f'{SH}/{fid}.weights.webp')
        n = strip.size[0] // 800
        for i in range(min(n, len(ws))):
            hl, _ = headline_and_small(strip.crop((i*800, 0, i*800+800, 320)))
            rec['lines'][f'w{ws[i]}'] = save(hl, f'{fid}__w{ws[i]}')
    rec['lines'] = {k: v for k, v in rec['lines'].items() if v}
    meta[fid] = rec
json.dump(meta, open(f'{OUT}/library.json', 'w'), indent=0)
print(len(meta), 'fonts;', sum(len(r['lines']) for r in meta.values()), 'lines')
