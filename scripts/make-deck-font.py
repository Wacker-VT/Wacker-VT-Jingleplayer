# Erzeugt pi/deck-font.json: Inter Bold als Graustufen-Zeichen fuer die Tasten des Stream Decks.
import base64, json, os, zlib
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
chars = [chr(c) for c in list(range(32, 127)) + list(range(161, 384)) + [0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2022, 0x2026, 0x20ac]]
out = {}
for size in (13, 16, 20, 25, 32):
    f = ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-Bold.otf', size)
    g, data = {}, bytearray()
    for c in chars:
        x0, y0, x1, y1 = [int(v) for v in f.getbbox(c)]
        w, h, adv = max(0, x1 - x0), max(0, y1 - y0), round(f.getlength(c), 2)
        if w and h:
            im = Image.new('L', (w, h)); ImageDraw.Draw(im).text((-x0, -y0), c, font=f, fill=255)
            g[c] = [len(data), w, h, x0, y0, adv]; data += im.tobytes()
        else: g[c] = [0, 0, 0, 0, 0, adv]
    out[size] = {'g': g, 'd': base64.b64encode(zlib.compress(bytes(data), 9)).decode()}
json.dump(out, open(os.path.join(ROOT, 'pi', 'deck-font.json'), 'w'), separators=(',', ':'), ensure_ascii=False)
