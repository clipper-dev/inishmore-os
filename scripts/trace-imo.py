"""Rebuild scripts/imo-signs.svg from the two IMO archive editions.

Usage: python scripts/trace-imo.py 'A.952(23).pdf' 'A.1116(30).pdf'
Build dependencies: PyMuPDF, NumPy and Potrace 1.16. No runtime network access.
"""
from pathlib import Path
import hashlib
import re
import subprocess
import sys
import numpy as np
import pymupdf

# Graphic addresses are PDF page (including cover), then zero-based image.
# Check the edition before extracting so a different page order fails closed.
EDITIONS = {
    '952': '8a3be9baa7149edc5489d5a1782c49e911d89ca91e1ec6e38aa75edbe4e7399c',
    '1116': '1ee929687573d42ff8aeb00716289982c6ffefd220190e77374ddfe8d461ae71',
}
# The plan already supplies capacities, media and other supplementary text.
# Crop example ratings from 2.28/29, retaining the actual vessel annotations.
FIRE = {
    'door': '6-3', 'wtd': '6-4', 'rfd': '7-2',
    'fpump': '8-2', 'em': '8-5', 'rel': '9-7',
    # 2.2 and 2.3 pump controls and pumps. mark-fire retains the ship's
    # individual D/S qualifiers. 2.24 is the grouped water spray valves.
    'dr': '8-3', 'spr': '8-3', 'bilge': '8-3', 'd': '11-3',
    'dpump': '8-2', 'spump': '8-2',
    'isc': '10-0', 'hyd': '10-1', 'w': '10-2', 's': '10-3',
    'battery': '11-0', 'hose': '11-6',
    'p': '12-0', 'p2': '12-0', 'co': '12-0', 'p25': '12-1',
    'lw45': '12-1', 'lw135': '12-1', 'foam': '12-2', 'fog': '13-0',
    'gen': '13-1', 'bat': '13-2', 'switch': '13-3', 'panel': '13-5',
    'push': '13-6', 'call': '13-7', 'eebd': '14-6',
}
SIGNS = {
    'muster': '6-0', 'first': '6-1', 'lb': '6-2', 'rc': '6-8', 'raft': '6-14',
    'shower': '7-1', 'str': '7-7', 'buoy': '7-8', 'br': '7-14',
    'oxy': '8-1', 'bl': '8-2', 'bll': '8-8', 'bs': '8-14',
    'lj': '9-2', 'ilj': '9-2', 'child': '9-8', 'infant': '9-13', 'sart': '9-18',
    'dist': '10-0', 'rock': '10-3', 'line': '10-6', 'ep': '11-0', 'lad': '11-3',
    'suit': '12-0', 'ae': '12-0', 'plan': '13-14', 'cp': '14-11',
    'dc': '13-12', 'sp': '14-16', 'rfe': '14-7', 'wet': '6-3', 'lw': '6-3',
}


def extract(name, path):
    if hashlib.sha256(Path(path).read_bytes()).hexdigest() != EDITIONS[name]:
        raise ValueError(f'Check PDF edition for A.{name} before using these image addresses')
    result = {}
    with pymupdf.open(path) as doc:
        for page in doc:
            images = sorted(page.get_image_info(xrefs=True),
                            key=lambda im: (round(im['bbox'][1]/20), im['bbox'][0]))
            for index, info in enumerate(images):
                pix = pymupdf.Pixmap(doc, info['xref'])
                if pix.colorspace != pymupdf.csRGB:
                    pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
                result[f'{page.number+1}-{index}'] = np.frombuffer(
                    pix.samples, np.uint8).reshape((pix.height, pix.width, 3))
    return result


def trace(mask):
    h, w = mask.shape
    pbm = f'P4\n{w} {h}\n'.encode() + np.packbits(mask, axis=1).tobytes()
    data = subprocess.run(['potrace', '--svg', '--flat', '--turdsize', '2', '-o', '-'],
                          input=pbm, capture_output=True, check=True).stdout.decode()
    return ' '.join(re.findall(r'<path d="([^"]+)"',data)).replace('\n',' ')


def sign(name, key, address, rgb):
    if key in ('p','p2','co'):
        rgb = rgb[:,:55]
    if key in ('lw45','lw135','p25'):
        rgb = rgb[:,:63]
    if key in ('dc','cp','sp'):
        rgb = rgb[29:-29,29:-29]
    if key == 'rfe':
        rgb = rgb[23:-23,23:-23]
    if key in ('rfd','rfe'):
        # The A/E space suffix is already printed on this ship's drawing.
        rgb = rgb[:,:round(rgb.shape[1]*.83)]
    h,w,_ = rgb.shape
    palette = ['ffffff','191919','da251c','009341','fff500','a9a9a9','0068ac','ee8220']
    if name == '1116' and int(address.split('-')[0]) < 13:
        palette = ['ffffff', 'a9202c' if key in ('lw','wet') else '008e5e']
    elif key in ('dc','cp','sp','rfe'):
        palette = ['ffffff','191919',dict(dc='007d45',cp='969696',sp='f0954d',rfe='007e73')[key]]
    colors = np.array([list(bytes.fromhex(c)) for c in palette],dtype=np.float32)
    labels = ((rgb[:,:,None,:]-colors)**2).sum(axis=-1).argmin(axis=-1)
    if key in ('p','p2','co'):
        # The white powder band needs its boundary against white paper.
        labels[95:119,11:13] = 1
        labels[95:119,50:52] = 1
        labels[117:119,11:52] = 1
    if key in ('p','p2','p25','co'):
        # A.952(23), 2.28/29. The resolution illustrates a foam unit.
        # White identifies powder, grey CO2. Keep the vessel rating beside it.
        palette[4] = 'a9a9a9' if key=='co' else 'ffffff'
    result = [f'<symbol id="imo-{key}" data-source="A.{name}/{address}" viewBox="0 0 {w} {h}">',
              f'<g transform="translate(0 {h}) scale(.1 -.1)" fill-rule="evenodd">']
    for i, color in enumerate(palette[1:], 1):
        if (labels==i).sum()<5:
            continue
        d = trace(labels==i)
        if d:
            result.append(f'<path fill="#{color}" d="{d}"/>')
    return ''.join(result)+'</g></symbol>'


if __name__ == '__main__':
    signs = ['<svg xmlns="http://www.w3.org/2000/svg">']
    for name, mapping, path in zip(EDITIONS, (FIRE,SIGNS), sys.argv[1:], strict=True):
        images = extract(name, path)
        for key, address in mapping.items():
            signs.append(sign(name,key,address,images[address]))
    signs.append('</svg>')
    Path(__file__).with_name('imo-signs.svg').write_text('\n'.join(signs)+'\n',encoding='utf8')
