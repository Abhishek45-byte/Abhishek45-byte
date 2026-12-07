import os, sys
from PIL import Image, ImageDraw, ImageFont
src, out = sys.argv[1], sys.argv[2]
files = sorted(f for f in os.listdir(src) if f.endswith('.jpg'))
TW, TH, C, R = 420, 560, 4, 2
try: font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 26)
except Exception: font = ImageFont.load_default()
for s in range(0, len(files), C * R):
    sheet = Image.new('RGB', (C * TW, R * TH), 'white')
    d = ImageDraw.Draw(sheet)
    for k, f in enumerate(files[s:s + C * R]):
        im = Image.open(os.path.join(src, f)).convert('RGB')
        im.thumbnail((TW - 8, TH - 8))
        x, y = (k % C) * TW, (k // C) * TH
        sheet.paste(im, (x + 4, y + 4))
        d.rectangle([x + 4, y + 4, x + 64, y + 38], fill='red')
        d.text((x + 8, y + 6), f[1:4].lstrip('0'), fill='white', font=font)
    sheet.save(os.path.join(out, f's{s // (C * R) + 1:02d}.jpg'), quality=85)
print('ok')
