import numpy as np
H, W, STRIDE = 64, 128, 64
def line_tiles(img):
    """img: PIL L line, height 64, black ink on white. Returns list of HxW uint8 arrays."""
    a = np.asarray(img.convert('L'), np.uint8)
    if a.shape[1] < W:
        b = np.full((H, W), 255, np.uint8); b[:, :a.shape[1]] = a; return [b]
    xs = list(range(0, a.shape[1] - W + 1, STRIDE))
    if xs[-1] != a.shape[1] - W: xs.append(a.shape[1] - W)
    return [a[:, x:x + W] for x in xs]

SCALES = (1.0, 0.82, 0.68, 0.56)
def scaled_line(img, s):
    """Shrink a 64-high line so its ink fills s*64, centred in a 64-high strip."""
    from PIL import Image
    if s == 1.0: return img
    h = int(round(H * s)); w = max(8, int(round(img.size[0] * s)))
    small = img.convert('L').resize((w, h), Image.LANCZOS)
    out = Image.new('L', (w, H), 255); out.paste(small, (0, (H - h) // 2)); return out
