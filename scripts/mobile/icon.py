"""Draws the Android launcher icon from the four felt Sats: python3 scripts/mobile/icon.py"""
from pathlib import Path
from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'mobile' / 'assets' / 'app-icon'
SIZE = 1024
GRID = 520  # inside the 676 px circle that every launcher mask keeps
GAP = 36
BACKGROUND = '#F7F5EE'


def sat(name, side):
    image = Image.open(ROOT / 'assets' / 'sats' / name / 'masters' / 'idle-1024.png').convert('RGBA')
    image = image.crop(image.getbbox())
    image.thumbnail((side, side), Image.LANCZOS)
    return image


def grid(draw):
    canvas = Image.new('RGBA', (SIZE, SIZE))
    side = (GRID - GAP) // 2
    start = (SIZE - GRID) // 2
    for index, name in enumerate(['node', 'script', 'hash', 'merkle']):
        image = draw(sat(name, side))
        column, row = index % 2, index // 2
        x = start + column * (side + GAP) + (side - image.width) // 2
        y = start + row * (side + GAP) + (side - image.height) // 2
        canvas.alpha_composite(image, (x, y))
    return canvas


def silhouette(image):
    """White shape with the dark eyes cut out, for themed icons."""
    eyes = image.convert('L').point(lambda level: 0 if level < 60 else 255)
    alpha = ImageChops.multiply(image.getchannel('A'), eyes)
    white = Image.new('RGBA', image.size, 'white')
    white.putalpha(alpha)
    return white


OUT.mkdir(parents=True, exist_ok=True)
foreground = grid(lambda image: image)
foreground.save(OUT / 'foreground.png')
grid(silhouette).save(OUT / 'monochrome.png')
full = Image.new('RGBA', (SIZE, SIZE), BACKGROUND)
# The plain icon has no launcher mask around it, so the Sats fill more of the square.
margin = 110
full.alpha_composite(foreground.crop((margin, margin, SIZE - margin, SIZE - margin)).resize((SIZE, SIZE), Image.LANCZOS))
full.convert('RGB').save(OUT / 'icon.png')
