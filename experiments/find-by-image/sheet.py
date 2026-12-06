# Contact sheet: each row = query picture, then the top 5 library matches (green frame = right font).
import json, sys, os
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, os.path.dirname(__file__))
from family import families
SH = '/home/claude/foundries/public/shots/fonts'
lib = json.load(open('out/library.json')); Q = {q['q']: q for q in json.load(open('out/queries.json'))}
fam = families(lib)
F = lambda s, w='Regular': ImageFont.truetype(f'/usr/share/fonts/opentype/inter/Inter-{w}.otf', s)
def sheet(method, qnames, path, title, subtitle, S=2):
    R = json.load(open(f'out/res_{method}.json'))
    QW, TW, TH, G, RH = 420, 300, 120, 16, 168
    W = 40 + QW + 5 * (TW + G) + 24
    Hh = 150 + len(qnames) * RH + 30
    im = Image.new('RGB', (W * S, Hh * S), (250, 249, 246)); d = ImageDraw.Draw(im)
    d.text((40*S, 34*S), title, font=F(26*S, 'SemiBold'), fill=(17, 17, 17))
    d.text((40*S, 74*S), subtitle, font=F(15*S), fill=(110, 110, 110))
    d.text((40*S, 118*S), 'Picture searched', font=F(12*S, 'Medium'), fill=(140, 140, 140))
    for k in range(5):
        d.text(((40 + QW + G + k*(TW+G))*S, 118*S), f'Match {k+1}', font=F(12*S, 'Medium'), fill=(140, 140, 140))
    for r, qn in enumerate(qnames):
        q = Q[qn]; y = 140 + r * RH
        qi = Image.open(f'out/q/{qn}.png').convert('RGB'); qi.thumbnail((QW*S, TH*S))
        bg = Image.new('RGB', (QW*S, TH*S), 'white'); bg.paste(qi, ((QW*S - qi.size[0])//2, (TH*S - qi.size[1])//2))
        im.paste(bg, (40*S, y*S)); d.rectangle([40*S, y*S, (40+QW)*S-1, (y+TH)*S-1], outline=(220, 220, 220), width=S)
        nm = lib[q['font']]['name'] if q['font'] in lib else q['font'].split('--')[1].replace('-', ' ').title()
        note = 'answer: ' + nm + ('' if q.get('inlib', True) else '  (not in library)') + (f'  · not scored: {q["skip"]}' if q.get('skip') else '')
        d.text((40*S, (y+TH+8)*S), note, font=F(12*S), fill=(90, 90, 90))
        for k, (fid, sc) in enumerate(R[qn][:5]):
            x = 40 + QW + G + k*(TW+G)
            t = Image.open(f'{SH}/{fid}.thumb.webp').convert('RGB').resize((TW*S, TH*S), Image.LANCZOS)
            im.paste(t, (x*S, y*S))
            col, wdt = (220, 220, 220), S
            if fid == q['font']: col, wdt = (20, 150, 70), 4*S
            elif q['font'] in fam and fam.get(fid) == fam.get(q['font']): col, wdt = (230, 160, 30), 4*S
            d.rectangle([x*S, y*S, (x+TW)*S-1, (y+TH)*S-1], outline=col, width=wdt)
            d.text((x*S, (y+TH+8)*S), lib[fid]['name'][:34], font=F(12*S, 'Medium'), fill=(40, 40, 40))
            d.text((x*S, (y+TH+24)*S), lib[fid]['foundry'], font=F(11*S), fill=(140, 140, 140))
    im.save(path, optimize=True)
