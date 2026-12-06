import numpy as np
from PIL import Image

def to_gray_ink(im):
    """Return float array 0..1 where 1 = ink, auto-inverting light-on-dark."""
    g = np.asarray(im.convert('L'), dtype=np.float32) / 255.0
    # background = most common tone along the border
    border = np.concatenate([g[0], g[-1], g[:, 0], g[:, -1]])
    bg = np.median(border)
    ink = np.abs(g - bg)
    m = ink.max()
    return ink / m if m > 0 else ink

def bands(ink, thr=0.35, min_gap=None):
    rows = (ink > thr).sum(1)
    on = rows > max(2, ink.shape[1] * 0.002)
    out = []; y = 0; H = len(on)
    while y < H:
        if on[y]:
            s = y
            while y < H and on[y]: y += 1
            out.append([s, y])
        y += 1
    # merge bands separated by small gaps (dots, accents)
    merged = []
    for b in out:
        if merged and b[0] - merged[-1][1] < max(4, 0.25 * (merged[-1][1] - merged[-1][0])):
            merged[-1][1] = b[1]
        else:
            merged.append(b)
    return [b for b in merged if b[1] - b[0] >= 6]

def crop_band(ink, b, pad=0.1):
    s, e = b
    sub = ink[s:e]
    cols = np.where((sub > 0.35).any(0))[0]
    if len(cols) == 0: return None
    h = e - s; p = int(h * pad)
    y0, y1 = max(0, s - p), min(ink.shape[0], e + p)
    x0, x1 = max(0, cols[0] - p), min(ink.shape[1], cols[-1] + 1 + p)
    return ink[y0:y1, x0:x1]

def norm_line(inkcrop, H=64):
    """Scale a line crop (ink=1) to height H, return uint8 image black ink on white."""
    h, w = inkcrop.shape
    W = max(H, int(round(w * H / h)))
    im = Image.fromarray((255 - inkcrop * 255).clip(0, 255).astype(np.uint8))
    return im.resize((W, H), Image.LANCZOS)

def headline_and_small(img):
    ink = to_gray_ink(img)
    bs = bands(ink)
    if not bs: return None, None
    bs_sorted = sorted(bs, key=lambda b: b[1] - b[0], reverse=True)
    head = bs_sorted[0]
    below = [b for b in bs if b[0] >= head[1] and (b[1]-b[0]) < 0.6*(head[1]-head[0])]
    hl = crop_band(ink, head)
    sm = crop_band(ink, below[0]) if below else None
    return hl, sm

def query_line(img, H=64):
    ink = to_gray_ink(img.convert('RGB'))
    bs = bands(ink, thr=0.4)
    if not bs:
        return norm_line(ink, H)
    b = max(bs, key=lambda b: b[1]-b[0])
    c = crop_band(ink, b)
    return norm_line(c if c is not None else ink, H)
