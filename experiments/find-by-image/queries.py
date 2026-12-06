# Build query line images with known answers.
import json, os, sys, io, random
import numpy as np
from PIL import Image, ImageFilter, ImageOps
sys.path.insert(0, os.path.dirname(__file__))
from lines import *
SH = os.environ.get('FM_REPO', '/home/claude/foundries') + '/public/shots/fonts'
OUT = os.environ.get('FM_OUT', 'out')
os.makedirs(f'{OUT}/q', exist_ok=True)
lib = json.load(open(f'{OUT}/library.json'))
random.seed(7)
Q = []
def add(img, fid, test, extra=None):
    name = f'{test}__{fid}'
    img.save(f'{OUT}/q/{name}.png'); Q.append({'q': name, 'font': fid, 'test': test, **(extra or {})})
# C: real foundry banners
boxes = json.load(open(f'{OUT}/pre_boxes.json'))
for fid, b in boxes.items():
    im = Image.open(f'{SH}/{fid}.pre.webp').convert('RGB').crop(b['box'])
    add(im, fid, 'C_banner', {'skip': b['skip'], 'inlib': fid in lib})
# A: small pangram line (different words, small) -- raw crop from specimen, unnormalised
ids = sorted(lib)
smalls = [i for i in ids if 'small' in lib[i]['lines']]
sampA = random.sample(smalls, 300)
for fid in sampA:
    im = Image.open(f'{OUT}/lines/{lib[fid]["lines"]["small"]}.png')
    add(im, fid, 'A_small')
# B: boldest weight frame headline (only if weights listed and boldest >= 700)
wf = [i for i in ids if any(k.startswith('w') for k in lib[i]['lines'])]
cand = []
for fid in wf:
    ws = sorted(int(k[1:]) for k in lib[fid]['lines'] if k.startswith('w'))
    if ws[-1] >= 700 and ws[-1] - 400 >= 200: cand.append((fid, ws[-1]))
for fid, w in random.sample(cand, min(200, len(cand))):
    im = Image.open(f'{OUT}/lines/{fid}__w{w}.png')
    add(im, fid, 'B_bold', {'heldout': f'w{w}'})
# D: rough copies of the headline-free small line queries (A set, first 150)
def jpeg(im, q):
    b = io.BytesIO(); im.convert('RGB').save(b, 'JPEG', quality=q); return Image.open(io.BytesIO(b.getvalue()))
for fid in sampA[:150]:
    base = Image.open(f'{OUT}/q/A_small__{fid}.png').convert('RGB')
    w, h = base.size
    # D1 low-res phone screenshot: shrink to 22px tall then jpeg
    s = 22 / h; d1 = jpeg(base.resize((max(8, int(w*s)), 22), Image.BILINEAR), 35)
    add(d1, fid, 'D_lowres')
    # D2 white text on a coloured background, jpeg
    col = tuple(random.randint(20, 160) for _ in range(3))
    g = np.asarray(base.convert('L'), np.float32)/255
    arr = (g[..., None]*np.array(col) + (1-g[..., None])*255).astype(np.uint8)
    add(jpeg(Image.fromarray(arr), 60), fid, 'D_colour')
json.dump(Q, open(f'{OUT}/queries.json', 'w'), indent=0)
import collections; print(collections.Counter(q['test'] for q in Q))
