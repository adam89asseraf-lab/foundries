# Generic matcher: library tile embeddings vs query tile embeddings, per-test masks.
import json, os, sys
import numpy as np
def font_scores(qe, E, fidx, nf):
    """qe: n x d query tiles; E: M x d lib tiles sorted by font; fidx: M font idx (sorted)."""
    S = qe @ E.T                                   # n x M
    starts = np.r_[0, np.flatnonzero(np.diff(fidx)) + 1]
    mx = np.maximum.reduceat(S, starts, axis=1)    # n x F_present
    out = np.full(nf, -9.0, np.float32); out[fidx[starts]] = mx.mean(0)
    return out
def run(lib_npz, q_npz, queries, ids, topk=10):
    L = np.load(lib_npz); Qz = np.load(q_npz)
    E, fidx, lkey = L['emb'].astype(np.float32), L['font'], L['line']
    order = np.argsort(fidx, kind='stable'); E, fidx, lkey = E[order], fidx[order], lkey[order]
    held = {(q['font'], q['heldout']) for q in queries if q['test'] == 'B_bold'}
    fid_of = np.array(ids)
    is_small = lkey == 'small'
    is_held = np.array([(fid_of[f], k) in held for f, k in zip(fidx, lkey)])
    masks = {'A': ~is_small, 'D': ~is_small, 'B': ~is_small & ~is_held, 'C': np.ones(len(E), bool)}
    qe_all, qrow = Qz['emb'].astype(np.float32), Qz['q']
    res = {}
    for q in queries:
        sel = qrow == q['q']
        if not sel.any(): continue
        m = masks[q['test'][0]]
        sc = font_scores(qe_all[sel], E[m], fidx[m], len(ids))
        top = np.argsort(-sc)[:topk]
        res[q['q']] = [[ids[i], round(float(sc[i]), 4)] for i in top]
    return res
