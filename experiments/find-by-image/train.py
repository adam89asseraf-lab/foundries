import json, os, sys, time, random
import numpy as np, torch, torch.nn.functional as F
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
from cnn import Net
torch.set_num_threads(4); random.seed(0); np.random.seed(0); torch.manual_seed(0)
lib = json.load(open('out/library.json'))
Q = json.load(open('out/queries.json'))
held = {(q['font'], q['heldout']) for q in Q if q['test'] == 'B_bold'}
ids = sorted(lib); cls = {f: i for i, f in enumerate(ids)}
lines, labels = [], []
for f in ids:
    for k, n in lib[f]['lines'].items():
        if (k == 'small' and not os.environ.get('WITH_SMALL')) or (f, k) in held: continue
        a = np.asarray(Image.open(f'out/lines/{n}.png').convert('L'), np.uint8)
        lines.append(a); labels.append(cls[f])
print(len(lines), 'training lines')
H, W = 64, 128
def sample(bs):
    xs = np.full((bs, 1, H, W), 255, np.uint8); ys = np.zeros(bs, np.int64)
    for j in range(bs):
        i = random.randrange(len(lines)); a = lines[i]; ys[j] = labels[i]
        sc = random.uniform(0.55, 1.0); h = min(H, int(H * sc))
        im = Image.fromarray(a); w = max(8, int(a.shape[1] * h / H))
        sx = random.uniform(0.9, 1.1); im = im.resize((max(8, int(w * sx)), h), Image.BILINEAR)
        b = np.asarray(im)
        x0 = random.randint(0, max(0, b.shape[1] - W)); crop = b[:, x0:x0 + W]
        oy = random.randint(0, H - h); xs[j, 0, oy:oy + h, :crop.shape[1]] = crop
    return torch.from_numpy(xs).float() / 255, torch.from_numpy(ys)
def augment(x):
    B = x.shape[0]
    # low-res: down then up
    m = torch.rand(B) < 0.5
    if m.any():
        f = random.uniform(0.3, 0.7)
        d = F.interpolate(x[m], scale_factor=f, mode='bilinear', align_corners=False)
        x[m] = F.interpolate(d, size=(H, W), mode='bilinear', align_corners=False)
    # blur
    m = torch.rand(B) < 0.3
    if m.any():
        k = torch.tensor([1., 2., 1.]); k = (k[:, None] * k[None]) / 16
        x[m] = F.conv2d(F.pad(x[m], (1, 1, 1, 1), mode='replicate'), k[None, None])
    # contrast + noise
    lo = torch.rand(B, 1, 1, 1) * 0.4; hi = 1 - torch.rand(B, 1, 1, 1) * 0.3
    x = lo + x * (hi - lo)
    x = x + torch.randn_like(x) * torch.rand(B, 1, 1, 1) * 0.06
    return 1 - x.clamp(0, 1)   # ink = high
net = Net(len(ids))
if os.environ.get('RESUME'): net.load_state_dict(torch.load(os.environ['RESUME'])['net']); print('resumed')
opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=1e-4)
steps = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=2e-3, total_steps=steps, pct_start=0.1)
t0 = time.time(); acc = []
for s in range(steps):
    x, y = sample(128); x = augment(x)
    logit = net(x, y, m=float(os.environ.get('MARGIN', 0.25))); loss = F.cross_entropy(logit, y)
    opt.zero_grad(); loss.backward(); opt.step(); sched.step()
    acc.append((logit.argmax(1) == y).float().mean().item())
    if s % 200 == 0 or s == steps - 1:
        print(s, round(loss.item(), 3), 'train-acc', round(np.mean(acc[-200:]), 3), int(time.time() - t0), 's', flush=True)
torch.save({'net': net.state_dict(), 'ids': ids}, os.environ.get('SAVE', 'out/cnn.pt'))
