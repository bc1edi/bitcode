"""Draws the Android launcher icon from the felt Hash Sat: python3 scripts/mobile/icon.py"""
from pathlib import Path
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'mobile' / 'assets' / 'app-icon'
SIZE = 1024
SIDE = 560  # inside the 676 px circle that every launcher mask keeps
BACKGROUND = '#F7F5EE'


def centered(image):
    canvas = Image.new('RGBA', (SIZE, SIZE))
    canvas.alpha_composite(image, ((SIZE - image.width) // 2, (SIZE - image.height) // 2))
    return canvas


def silhouette(image):
    """White shape with the dark eyes cut out, for themed icons."""
    eyes = image.convert('L').point(lambda level: 0 if level < 60 else 255)
    alpha = ImageChops.multiply(image.getchannel('A'), eyes)
    white = Image.new('RGBA', image.size, 'white')
    white.putalpha(alpha)
    return white


OUT.mkdir(parents=True, exist_ok=True)
sat = Image.open(ROOT / 'assets' / 'sats' / 'hash' / 'masters' / 'idle-1024.png').convert('RGBA')
sat = sat.crop(sat.getbbox())
sat.thumbnail((SIDE, SIDE), Image.LANCZOS)
foreground = centered(sat)
foreground.save(OUT / 'foreground.png')
centered(silhouette(sat)).save(OUT / 'monochrome.png')
full = Image.new('RGBA', (SIZE, SIZE), BACKGROUND)
# The plain icon has no launcher mask around it, so the Sat fills more of the square.
margin = 110
full.alpha_composite(foreground.crop((margin, margin, SIZE - margin, SIZE - margin)).resize((SIZE, SIZE), Image.LANCZOS))
full.convert('RGB').save(OUT / 'icon.png')
