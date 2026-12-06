import torch, torch.nn as nn, torch.nn.functional as F
def block(i, o):
    return nn.Sequential(nn.Conv2d(i, o, 3, padding=1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True),
                         nn.Conv2d(o, o, 3, padding=1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))
class Net(nn.Module):
    def __init__(self, ncls, dim=256):
        super().__init__()
        self.f = nn.Sequential(nn.Conv2d(1, 24, 3, padding=1, bias=False), nn.BatchNorm2d(24), nn.ReLU(inplace=True), nn.MaxPool2d(2),
                               block(24, 48), nn.MaxPool2d(2), block(48, 96), nn.MaxPool2d(2), block(96, 192), nn.MaxPool2d(2), block(192, 256))
        self.emb = nn.Linear(512, dim)
        self.W = nn.Parameter(torch.randn(ncls, dim) * 0.01)
    def embed(self, x):
        h = self.f(x)
        h = torch.cat([h.mean((2, 3)), h.amax((2, 3))], 1)
        return F.normalize(self.emb(h), dim=1)
    def forward(self, x, y=None, s=30.0, m=0.25):
        e = self.embed(x)
        logits = e @ F.normalize(self.W, dim=1).t()
        if y is not None:
            logits = logits - m * F.one_hot(y, logits.shape[1])
        return logits * s
