"""Rebuild the ship SVGs from the bundled OSK general arrangement.

Build-time only: PyMuPDF 1.26.6, fonttools, Pillow. The view origins below
were registered against the original WebP views at 3.2 pixels per PDF point.
Never auto-trim whitespace: the entire viewBox is the persisted pin frame.
"""
import base64
import io
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET
from xml.sax.saxutils import quoteattr

import pymupdf
from PIL import Image
from fontTools.pens.boundsPen import ControlBoundsPen
from fontTools.svgLib.path import parse_path

ROOT = Path(__file__).resolve().parents[1] / 'app/web/data/plans'
ASSETS = ROOT / 'assets'
SHEETS = [
    {'deck-1': (629, 4583), 'deck-2': (593, 3118), 'deck-3': (584, 1626),
     'deck-4': (530, 170), 'double-bottom': (1887, 6003)},
    {'deck-5': (206, 5724), 'deck-6': (1590, 3873), 'deck-7': (1626, 2004),
     'deck-8': (1725, 233)},
    {'deck-9': (2219, 5823), 'deck-10': (2210, 4196), 'deck-11': (2794, 2453),
     'bow-view': (8833, 116), 'profile-starboard': (350, 116)},
    {'profile-port': (152, 215)}
]
SCALE = 3.2
LAYER = '{http://www.inkscape.org/namespaces/inkscape}label'
HREF = '{http://www.w3.org/1999/xlink}href'


def hull_shading(image):
    # The profiles have solid black fills with two-level opacity masks.
    # Combine identical runs across adjacent rows into filled rectangles.
    mask = Image.open(io.BytesIO(base64.b64decode(image.get(HREF).split(',')[1])))
    assert mask.mode == 'L' and set(mask.tobytes()) == {0, 201}
    pixels = mask.tobytes()
    width, height = mask.size
    active = {}
    paths = []
    for y in range(height + 1):
        spans = {m.span() for m in re.finditer(b'\xc9+', pixels[y*width:(y+1)*width])}
        for a, b in sorted(active.keys() - spans):
            top = active.pop((a, b))
            paths.append(f'M{a} {top}H{b}V{y}H{a}Z')
        for span in spans:
            active.setdefault(span, y)
    return ''.join(paths)


def geometry(root):
    parents = {child: node for node in root.iter() for child in node}
    masks = {m.get('id'): m.find('.//{*}image') for m in root.findall('.//{*}mask')}
    for node in root.iter():
        if node.tag not in ('{http://www.w3.org/2000/svg}path', '{http://www.w3.org/2000/svg}image'):
            continue
        parent = parents[node]
        if parent.tag.endswith(('defs', 'clipPath')):
            continue
        layer = parent.get(LAYER, '0')
        if node.tag.endswith('image'):
            if not parents[parent].get('mask'):
                continue
            mask = masks[parents[parent].get('mask')[5:-1]]
            d = hull_shading(mask)
            transform = parent.get('transform')
            style = 'fill="#000" fill-opacity=".78824" stroke="none"'
            layer = 'Hull shading'
        else:
            width = node.get('stroke-width')
            # Exclude the approval stamp, title block and sheet annotations.
            if layer == '0100.Header' or not (width in ('2','4','6') or (width is None and not node.get('fill'))):
                continue
            d = node.get('d')
            transform = node.get('transform')
            style = 'fill="#000" stroke="none"' if width is None else ''
            if width in ('4', '6'):
                style = f'stroke-width="{width}" stroke="{node.get("stroke")}"'
        pen = ControlBoundsPen(None)
        parse_path(d, pen)
        if not pen.bounds:
            continue
        x1, y1, x2, y2 = pen.bounds
        a, b, c, e, tx, ty = map(float, transform[7:-1].split(','))
        assert a*b == c*e == 0
        xs = [(a*x+c*y+tx)*SCALE for x,y in [(x1,y1),(x2,y2)]]
        ys = [(b*x+e*y+ty)*SCALE for x,y in [(x1,y1),(x2,y2)]]
        yield (min(xs), min(ys), max(xs), max(ys)), (layer, transform, style), d


def export(section, origin, sheet, paths):
    x, y = origin
    w, h = section['width'], section['height']
    name = section['id']
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">',
        f'<title>Isle of Inishmore · {section["label"]}</title>',
        f'<desc>OSK-ShipTech general arrangement 220470.0109.01, sheet {sheet}, 2 December 2022. Reference only.</desc>',
        # Reinforce fine CAD hairlines at overview scale. Keep original
        # weights at high zoom and in exported full-size drawings.
        '<style>@media(max-width:3600px){#ga{stroke-width:3}}'
        '@media(max-width:2200px){#ga{stroke-width:5}}'
        '@media(max-width:1400px){#ga{stroke-width:7}}'
        '@media(max-width:820px){#ga{stroke-width:10}}</style>',
        f'<rect width="{w}" height="{h}" fill="white"/>',
        f'<g id="ga" transform="translate(-{x} -{y}) scale({SCALE})" stroke="#122d39" '
        'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">'
    ]
    previous = None
    for (left, top, right, bottom), key, d in paths:
        if right < x-2 or bottom < y-2 or left > x+w+2 or top > y+h+2:
            continue
        layer, transform, style = key
        if key == previous and len(lines[-1]) + len(d) < 4000:
            lines[-1] = lines[-1][:-3] + d + '"/>'
        else:
            lines.append(f'<path data-layer={quoteattr(layer)} transform="{transform}" {style} d="{d}"/>')
        previous = key
    assert previous
    lines.append('</g>')
    # Preserve the original cutouts where sheet 1 views overlap one
    # another or the drawing border. Keep the coordinate frame unchanged.
    if name == 'deck-1':
        lines.append('<path fill="white" d="M8300 1200H8412V1439H8300Z M3000 1410H3800V1439H3000Z"/>')
    if name == 'double-bottom':
        lines.append('<path fill="white" d="M320 0H750V50H320Z M1100 0H1700V50H1100Z M7054 0H7163V1385H7054Z"/>')
    lines.extend(['</svg>', ''])
    (ASSETS / f'{name}.svg').write_text('\n'.join(lines), encoding='utf8')


if __name__ == '__main__':
    source = (ROOT / 'sections.js').read_text(encoding='utf8')
    sections = {s['id']: s for s in json.loads(source.split('const sections = ')[1].split(';')[0])}
    assert set(sections) == set().union(*SHEETS)
    with pymupdf.open(ASSETS / 'general-arrangement.pdf') as doc:
        for i, views in enumerate(SHEETS):
            paths = list(geometry(ET.fromstring(doc[i].get_svg_image())))
            for name, origin in views.items():
                export(sections[name], origin, i+1, paths)
