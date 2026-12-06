# Runs in GitHub Actions (needs pretrained weights). Usage: python embed_generic.py OUT
import json, os, sys, time, numpy as np, torch
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
from tiles import line_tiles, scaled_line, SCALES
from lines import query_line
from score import run
from transformers import AutoModel, AutoImageProcessor, CLIPModel, CLIPProcessor
torch.set_num_threads(os.cpu_count())
OUT = sys.argv[1]
SH = os.environ['FM_REPO'] + '/public/shots/fonts'
lib = json.load(open(f'{OUT}/library.json')); Q = json.load(open(f'{OUT}/queries.json'))
ids = sorted(lib)
MEAN = torch.tensor([0.485, 0.456, 0.406])[:, None, None]; STD = torch.tensor([0.229, 0.224, 0.225])[:, None, None]
dino = AutoModel.from_pretrained('facebook/dinov2-small').eval()
def dino_tiles(tiles, size=126):
    out = []
    with torch.no_grad():
        for i in range(0, len(tiles), 256):
            ims = []
            for t in tiles[i:i+256]:
                sq = np.full((128, 128), 255, np.uint8); sq[32:96] = t   # 64x128 tile centred in a square
                x = torch.from_numpy(sq).float()[None].repeat(3, 1, 1) / 255
                ims.append(x)
            x = torch.nn.functional.interpolate(torch.stack(ims), size=(size, size), mode='bilinear', align_corners=False)
            o = dino(pixel_values=(x - MEAN) / STD).last_hidden_state
            e = torch.cat([o[:, 0], o[:, 1:].mean(1)], 1)
            out.append(torch.nn.functional.normalize(e, dim=1).numpy().astype(np.float16))
    return np.concatenate(out)
t0 = time.time()
T, F, K = [], [], []
for fi, f in enumerate(ids):
    for k, n in lib[f]['lines'].items():
        for t in line_tiles(Image.open(f'{OUT}/lines/{n}.png')):
            T.append(t); F.append(fi); K.append(k)
print(len(T), 'library tiles', flush=True)
np.savez(f'{OUT}/dino_lib.npz', emb=dino_tiles(T), font=np.array(F), line=np.array(K))
print('lib done', int(time.time() - t0), flush=True)
T, R = [], []
for q in Q:
    ln = query_line(Image.open(f'{OUT}/q/{q["q"]}.png'))
    for s in (SCALES if q['test'] == 'C_banner' else (1.0,)):
        for t in line_tiles(scaled_line(ln, s)):
            T.append(t); R.append(f'{q["q"]}@{s}')
np.savez(f'{OUT}/dino_q.npz', emb=dino_tiles(T), q=np.array(R))
json.dump(run(f'{OUT}/dino_lib.npz', f'{OUT}/dino_q.npz', Q, ids), open(f'{OUT}/res_dino_tiles.json', 'w'))
print('dino tiles done', int(time.time() - t0), flush=True)
# Raw-picture baseline (C only): whole specimen picture vs the uploaded crop, no clean-up.
clip = CLIPModel.from_pretrained('openai/clip-vit-base-patch32').eval(); cproc = CLIPProcessor.from_pretrained('openai/clip-vit-base-patch32')
dproc = AutoImageProcessor.from_pretrained('facebook/dinov2-small')
def raw(model, imgs):
    out = []
    with torch.no_grad():
        for i in range(0, len(imgs), 64):
            b = [im.convert('RGB') for im in imgs[i:i+64]]
            if model == 'clip':
                o = clip.vision_model(pixel_values=cproc(images=b, return_tensors='pt')['pixel_values']); e = clip.visual_projection(o.pooler_output)
            else:
                o = dino(**dproc(images=b, return_tensors='pt')).last_hidden_state; e = torch.cat([o[:, 0], o[:, 1:].mean(1)], 1)
            out.append(torch.nn.functional.normalize(e, dim=1).numpy())
    return np.concatenate(out)
libimgs = [Image.open(f'{SH}/{f}.thumb.webp') for f in ids]
cq = [q for q in Q if q['test'] == 'C_banner']
qimgs = [Image.open(f'{OUT}/q/{q["q"]}.png') for q in cq]
for m in ['clip', 'dino']:
    L = raw(m, libimgs); Qe = raw(m, qimgs); S = Qe @ L.T
    res = {q['q']: [[ids[i], round(float(S[j, i]), 4)] for i in np.argsort(-S[j])[:10]] for j, q in enumerate(cq)}
    json.dump(res, open(f'{OUT}/res_{m}_raw.json', 'w'))
print('all done', int(time.time() - t0), flush=True)
