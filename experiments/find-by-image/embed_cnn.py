import json, os, sys, numpy as np, torch
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
from cnn import Net
from tiles import line_tiles, scaled_line, SCALES
from lines import query_line
from score import run
torch.set_num_threads(4)
TAG = os.environ.get('TAG', 'v2'); ck = torch.load(f'out/cnn_{TAG}.pt'); ids = ck['ids']
net = Net(len(ids)); net.load_state_dict(ck['net']); net.eval()
lib = json.load(open('out/library.json')); Q = json.load(open('out/queries.json'))
def emb(tiles):
    out = []
    with torch.no_grad():
        for i in range(0, len(tiles), 512):
            x = 1 - torch.from_numpy(np.stack(tiles[i:i+512])).float()[:, None] / 255
            out.append(net.embed(x).numpy().astype(np.float16))
    return np.concatenate(out)
T, F, K = [], [], []
for fi, f in enumerate(ids):
    for k, n in lib[f]['lines'].items():
        for t in line_tiles(Image.open(f'out/lines/{n}.png')):
            T.append(t); F.append(fi); K.append(k)
np.savez(f'out/cnn_{TAG}_lib.npz', emb=emb(T), font=np.array(F), line=np.array(K))
T, R = [], []
for q in Q:
    ln = query_line(Image.open(f'out/q/{q["q"]}.png'))
    for s in SCALES:
        for t in line_tiles(scaled_line(ln, s)):
            T.append(t); R.append(f'{q["q"]}@{s}')
np.savez(f'out/cnn_{TAG}_q.npz', emb=emb(T), q=np.array(R))
res = run(f'out/cnn_{TAG}_lib.npz', f'out/cnn_{TAG}_q.npz', Q, ids)
json.dump(res, open(f'out/res_cnn_{TAG}_multiscale.json', 'w'))
print('done', len(res))
