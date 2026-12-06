import json, sys, os, glob
sys.path.insert(0, os.path.dirname(__file__))
from family import families
lib = json.load(open('out/library.json')); Q = json.load(open('out/queries.json'))
fam = families(lib)
def scoreable(q):
    if q['test'] == 'C_banner': return q['inlib'] and not q['skip']
    return True
tests = ['C_banner', 'A_small', 'B_bold', 'D_lowres', 'D_colour']
rows = {}
for p in sorted(glob.glob('out/res_*.json')):
    m = os.path.basename(p)[4:-5]; R = json.load(open(p)); rows[m] = {}
    for t in tests:
        qs = [q for q in Q if q['test'] == t and scoreable(q) and q['q'] in R]
        if not qs: continue
        def hit(q, k, family=False):
            top = [x[0] for x in R[q['q']][:k]]
            return any((fam[x] == fam[q['font']]) if family else (x == q['font']) for x in top)
        n = len(qs)
        rows[m][t] = dict(n=n, top1=sum(hit(q, 1) for q in qs) / n, top5=sum(hit(q, 5) for q in qs) / n,
                          top10=sum(hit(q, 10) for q in qs) / n, fam5=sum(hit(q, 5, True) for q in qs) / n)
json.dump(rows, open('out/metrics.json', 'w'), indent=1)
for m, r in rows.items():
    print(m)
    for t, v in r.items():
        print(f"  {t:9s} n={v['n']:3d}  top1 {v['top1']:.0%}  top5 {v['top5']:.0%}  top10 {v['top10']:.0%}  family-top5 {v['fam5']:.0%}")
print('chance top5 =', f'{5/len(lib):.2%}')
