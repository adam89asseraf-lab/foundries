import json, os, sys, glob
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(__file__))
from lines import *
SH = os.environ.get('FM_REPO', '/home/claude/foundries') + '/public/shots/fonts'
lib = json.load(open('out/library.json'))
ids = sorted(os.path.basename(p)[:-9] for p in glob.glob(f'{SH}/*.pre.webp'))
boxes = {}
tiles = []
for fid in ids:
    im = Image.open(f'{SH}/{fid}.pre.webp').convert('RGB')
    ink = to_gray_ink(im); bs = bands(ink)
    b = max(bs, key=lambda b: b[1]-b[0]) if bs else [0, 10]
    sub = ink[b[0]:b[1]]; cols = np.where((sub > .35).any(0))[0]
    box = [int(cols[0]), int(b[0]), int(cols[-1]+1), int(b[1])]
    boxes[fid] = box
    t = im.copy(); d = ImageDraw.Draw(t); d.rectangle(box, outline=(255, 0, 0), width=8)
    t = t.resize((400, 250)); d = ImageDraw.Draw(t); d.text((5, 235), f'{len(tiles)} {fid} {"IN" if fid in lib else "notlib"}', fill=(255, 0, 0))
    tiles.append(t)
json.dump(boxes, open('out/pre_auto.json', 'w'), indent=0)
for s in range(0, len(tiles), 24):
    S = Image.new('RGB', (1600, 1500), 'white')
    for j, t in enumerate(tiles[s:s+24]): S.paste(t, ((j % 4)*400, (j//4)*250))
    S.save(f'/tmp/look/pre{s//24}.png')
print(len(ids), sum(i in lib for i in ids))
