"""Rebuild registered, path-only SVGs. Build tools: PyMuPDF and NumPy.

Most of the 2023 sheet is a set of masked scan strips. Trace the edges of
the ink at the masks' native 180 dpi, including the later PDF annotations.
Do not infer equipment IDs, quantities or service status from the symbols.
"""
from pathlib import Path
import json
import re
import subprocess
import numpy as np
import pymupdf

ROOT = Path(__file__).resolve().parents[1] / 'app/web/data/plans'
ASSETS = ROOT / 'assets'
# PDF points, top-left origin. Deck callouts overlap in the sheet margins.
# Give each sheet extra paper beyond its GA frame so none are cropped to fit.
# [left, top, right, bottom], [frame 13 X, centreline Y], neighbouring callouts to exclude
VIEWS = {
    1: ((145, 1956, 2264, 2396), (345.2, 2164.2), [(850, 1955, 1033, 1977)]),
    2: ((145, 1477, 2250, 1956), (345.2, 1730.4), [(630,1476,690,1500),(867, 1940, 988, 1960), (988, 1944, 1006, 1960)]),
    3: ((145, 996, 2280, 1496), (345.2, 1265), [(915, 1476, 1100, 1500),(2250,1020,2282,1200),(2250,1350,2282,1500)]),
    4: ((145, 565, 2264, 996), (345.2, 787.2), []),
    5: ((145, 90, 2264, 560), (335.3, 340.1), []),
    6: ((2256, 1927, 3930, 2396), (2097.2, 2164.2), [(2256,1927,3730,1945)]),
    7: ((2266, 1490, 3908, 1944), (2097.2, 1730.4), [(3730,1926,3910,1946)]),
    8: ((2246, 1016, 3860, 1490), (2097.2, 1265), [(3655,1478,3806,1491),(2240,1200,2290,1350)]),
    9: ((2320, 536, 3860, 1016), (2097.2, 787.2), [(3760,920,3880,947)]),
    10: ((3762, 700, 5196, 1172), (3482.2, 934.5),
         [(3760,699,3875,920),(3760,947,3875,1175),(4960,697,5100,744)]),
    11: ((3892, 220, 5196, 742), (3482.2, 499),
         [(4630,215,4900,270),(3890,700,4960,748),(5100,700,5196,748)])
}
PALETTE = ['#192733','#ed1816','#20c323','#1c48c6','#ffcc00','#c21ac5','#00a6b0','#ffb9b9','#bdf9b9']
DPI = 180
SCALE = DPI / 72


def classify(rgb):
    # Ignore JPEG ringing at the edges of narrow printed lines.
    r,g,b = rgb.transpose(2,0,1).astype(np.int16)
    hi,lo = rgb.max(axis=2),rgb.min(axis=2)
    ink = (lo < 192).astype(np.uint8)
    colour = (hi-lo > 48) & (hi > 80) & (lo < 185)
    ink[colour & (r>=g) & (r>=b)] = 2
    ink[colour & (g>r) & (g>=b)] = 3
    ink[colour & (b>r) & (b>g)] = 4
    ink[colour & (np.minimum(r,g)>b+60) & (abs(r-g)<75)] = 5
    ink[colour & (np.minimum(r,b)>g+60) & (abs(r-b)<75)] = 6
    ink[colour & (np.minimum(g,b)>r+60) & (abs(g-b)<75)] = 7
    # Retain pale lines inside the red and green pictograms.
    ink[(ink==2) & (r>180) & (g>65) & (b>65)] = 8
    ink[(ink==3) & (g>180) & (r>90) & (b>90)] = 9
    return ink


def contours(mask):
    # Directed edges keep the filled side on the right. Trace closed contours
    # (including holes) and collapse straight runs into one SVG command.
    pad = np.pad(mask,1)
    stride = pad.shape[1]
    edges = {}
    for step,delta,start in [(-stride,1,0),(1,stride,1),(stride,-1,stride+1),(-1,-stride,stride)]:
        flat = pad.ravel()
        for pt in (np.flatnonzero(flat & ~np.roll(flat,-step)) + start).tolist():
            edges.setdefault(pt,[]).append(delta)
    while edges:
        p = origin = next(reversed(edges))
        path = [f'M{p%stride-1} {p//stride-1}']
        prev = length = 0
        while True:
            options = edges[p]
            # At diagonal touches, keep the two outlines independent.
            turn = {1:stride,stride:-1,-1:-stride,-stride:1}.get(prev)
            d = options.pop(0 if options[0]==turn else -1)
            if not options:
                del edges[p]
            if prev and prev != d:
                path.append(('h' if abs(prev)==1 else 'v') + str(length if prev>0 else -length))
                length = 0
            prev = d
            length += 1
            p += d
            if p==origin:
                break
        yield ''.join(path)+'z'


def export(page, number, section, ga):
    bounds, (fx,cy), exclude = VIEWS[number]
    pix = page.get_pixmap(dpi=DPI,clip=pymupdf.Rect(bounds))
    ink = classify(np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width,3))
    for x,y,r,b in exclude:
        ink[max(0,int(y*SCALE)-pix.y):int(b*SCALE)-pix.y,
            max(0,int(x*SCALE)-pix.x):int(r*SCALE)-pix.x] = 0
    # 1:250 at 4 SVG units per PDF point matches the 1:200 GA at 3.2.
    x,y = round(ga[0]+4*(pix.x/SCALE-fx),2),round(ga[1]+4*(pix.y/SCALE-cy),2)
    left,top = min(0,int(x)-24),min(0,int(y)-24)
    w = max(section['width'],int(x+pix.width*4/SCALE)+24)-left
    h = max(section['height'],int(y+pix.height*4/SCALE)+24)-top
    lines = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="{left} {top} {w} {h}">',
             f'<title>Isle of Inishmore · Deck {number} · Fire control and safety</title>',
             '<desc>Traced from the post-scrubber fire plan, 31 January 2023. Reference only. Verify symbols against the approved plan.</desc>',
             f'<rect x="{left}" y="{top}" width="{w}" height="{h}" fill="white"/>',
             f'<g id="fire-control" transform="translate({x} {y}) scale({4/SCALE})">']
    # The Deck 1 title on the scan intersects the Deck 2 hose callout.
    if number==1:
        lines.append('<text x="1690" y="46" font-family="Arial,sans-serif" font-weight="bold" font-size="46" fill="#192733">DECK 1</text>')
    for code,fill in enumerate(PALETTE,1):
        rings = ''.join(contours(ink==code))
        if rings:
            lines.append(f'<path data-layer="ink-{code}" fill="{fill}" fill-rule="evenodd" d="{rings}"/>')
    lines.extend(['</g>','</svg>',''])
    (ASSETS/f'fire-{number}.svg').write_text('\n'.join(lines),encoding='utf8')
    return [left,top,w,h]


if __name__ == '__main__':
    source = (ROOT/'sections.js').read_text(encoding='utf8')
    sections = json.loads(source.split('const sections = ')[1].split(';')[0])
    geometry = (ROOT/'geometry.js').read_text(encoding='utf8')
    frames = {}
    with pymupdf.open(ASSETS/'fire-control.pdf') as doc:
        for i in VIEWS:
            section = next(s for s in sections if s['id']==f'deck-{i}')
            ga = json.loads(re.search(rf"'deck-{i}':(\[.*?\])",geometry)[1])
            frames[section['id']] = export(doc[0],i,section,ga)
    (ROOT/'fire-frames.js').write_text('// Generated by scripts/export-fire.py. Coordinates in the GA frame.\nwindow.IOSFireFrames = '+
        json.dumps(frames,indent=2)+';\n',encoding='utf8')
    subprocess.run(['node', str(Path(__file__).with_name('mark-fire.cjs'))], check=True)
