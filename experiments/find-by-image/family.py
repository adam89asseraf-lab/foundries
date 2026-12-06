import re, collections
def families(lib):
    tok = {f: [t for t in re.split(r'[-_]+', f.split('--', 1)[1]) if t] for f in lib}
    byf = collections.defaultdict(list)
    for f in lib: byf[lib[f]['foundry']].append(f)
    fam = {}
    for fd, fs in byf.items():
        firsts = collections.Counter(tok[f][0] for f in fs)
        for f in fs:
            t = tok[f]
            k = t[1] if len(t) > 1 and len(fs) >= 4 and firsts[t[0]] / len(fs) > 0.4 else t[0]
            fam[f] = fd + ':' + k
    return fam
