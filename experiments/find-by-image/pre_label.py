import json
auto = json.load(open('out/pre_auto.json'))
ids = sorted(auto)
manual = {4:(20,180,1580,320),6:(40,120,780,220),10:(20,815,1580,1000),15:(20,220,1580,460),
 38:(140,672,420,760),42:(140,152,560,232),43:(140,160,320,232),48:(560,400,1040,450),49:(600,262,1000,320),
 50:(220,646,1400,700),12:(40,260,1580,650),51:(580,328,1020,424),52:(440,328,1160,480),53:(200,520,1400,728),55:(400,640,1200,820),
 56:(240,380,1360,560),59:(320,208,1280,288),60:(80,240,420,328),62:(80,220,310,300)}
excl = {5:'pop-up covers the text',7:'pop-up covers the text',8:'pop-up covers the text',
 16:'shop page with many fonts',17:'shop page with many fonts',18:'shop page with many fonts',19:'shop page with many fonts',20:'shop page with many fonts',
 26:'Arabic sample',35:'Arabic sample',36:'Arabic sample',37:'barcode-like art, no readable letters',39:'historical artwork',40:'arrows only',41:'tiny feature samples'}
out = {}
for i, fid in enumerate(ids):
    out[fid] = {'box': list(manual.get(i, auto[fid])), 'skip': excl.get(i)}
json.dump(out, open('out/pre_boxes.json','w'), indent=0)
