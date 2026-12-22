"""Cuts the site's felt-world images out of the brand masters, which stay out of git (brand/social, brand/sats-3d-feltro).
  python3 site/scripts/build-world.py <brand folder holding the masters> <backdrop picture>
Writes site/public/assets/world/ and site/public/assets/sats-felt/. Authoring only; the output is committed.
Needs Pillow, numpy and an ffmpeg with libaom-av1. Three clouds leave the backdrop and come back as moving sprites."""
import pathlib, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

root = pathlib.Path(__file__).resolve().parents[2]
brand = pathlib.Path(sys.argv[1]).resolve()
masters = {'landscape': brand / 'social/x/world/landscape.jpeg', 'backdrop': pathlib.Path(sys.argv[2]).resolve()}
out = root / 'site/public/assets/world'
out.mkdir(parents=True, exist_ok=True)

def load(name): return np.asarray(Image.open(masters[name]).convert('RGB'), dtype=np.float32)
def image(array): return Image.fromarray(np.clip(array + .5, 0, 255).astype(np.uint8))
def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)
def blur(mask, radius): return np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius)), dtype=np.float32) / 255

def sky_under(patch, tolerance=9):
    """Smooth sky fitted to the neutral pixels of a patch, so an object on it can be removed or cut out."""
    h, w, _ = patch.shape
    y, x = np.mgrid[-1:1:h * 1j, -1:1:w * 1j]
    terms = np.stack([x ** i * y ** j for i in range(4) for j in range(4 - i)], -1)
    chroma = patch.max(-1) - patch.min(-1)
    edge = np.ones((h, w), bool); edge[h // 9:-h // 9, w // 9:-w // 9] = False
    keep = (chroma < tolerance) & edge
    for _ in range(4):
        fit = np.stack([terms @ np.linalg.lstsq(terms[keep], patch[..., c][keep], rcond=None)[0] for c in range(3)], -1)
        keep = (chroma < tolerance) & (np.abs(patch - fit).max(-1) < 7)
    return fit

def cut_from_sky(patch, low, high, wool=False):
    sky = sky_under(patch)
    alpha = smoothstep(low, high, np.abs(patch - sky).max(-1))
    if wool:  # a cloud's highlights match the sky: fill them in from its outline
        alpha = keep_largest(alpha * 255) / 255
        alpha = np.maximum(alpha, smoothstep(.5, .85, blur((alpha > .15).astype(np.float32), 11)))
    colour = np.where(alpha[..., None] > .02, (patch - (1 - alpha[..., None]) * sky) / np.maximum(alpha[..., None], .02), patch)
    return np.dstack([np.clip(colour, 0, 255), alpha * 255])

def keep_largest(alpha, threshold=40):
    """Drops stars and specks: keeps what is reachable from the densest point."""
    solid = Image.fromarray(((alpha > threshold) * 255).astype(np.uint8)).copy()
    dense = blur((alpha > 200).astype(np.float32), 12)
    seed = np.unravel_index(dense.argmax(), dense.shape)
    ImageDraw.floodfill(solid, (int(seed[1]), int(seed[0])), 128)
    return alpha * np.clip(blur((np.asarray(solid) == 128).astype(np.float32), 5) * 2.4, 0, 1)

def avif(img, path, quality):
    with tempfile.TemporaryDirectory() as folder:
        png = pathlib.Path(folder) / 'in.png'; img.save(png)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', png, '-c:v', 'libaom-av1', '-still-picture', '1', '-crf', str(quality), '-b:v', '0', '-cpu-used', '4', '-pix_fmt', 'yuv420p', path], check=True)

def picture(img, name, widths, crf=30, quality=80):
    for width in widths:
        small = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)
        small.save(out / f'{name}-{width}.webp', quality=quality, method=6)
        avif(small, out / f'{name}-{width}.avif', crf)

def sprite(rgba, name, width, quality=84):
    img = image(rgba) if isinstance(rgba, np.ndarray) else rgba
    box = img.getchannel('A').point(lambda v: 255 if v > 12 else 0).getbbox()
    img = img.crop(box)
    img = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)
    img.save(out / f'{name}.webp', quality=quality, method=6)
    print(name, img.size, (out / f'{name}.webp').stat().st_size)
    return box

backdrop, landscape = load('backdrop'), load('landscape')
height, width = backdrop.shape[:2]
noise = np.random.default_rng(21).normal(0, .8, (height, width))[..., None]
places = {}
for name, (box, size) in {'cloud-peach': ((104, 136, 584, 417), 480), 'cloud-teal': ((282, 704, 532, 845), 250), 'cloud-cream': ((1044, 809, 1221, 918), 180)}.items():
    x0, y0, x1, y1 = box
    patch = backdrop[y0:y1, x0:x1].copy()
    bx0, by0, bx1, _ = sprite(cut_from_sky(patch, 5, 34, wool=True), name, size)
    places[name] = [round(v, 2) for v in ((x0 + bx0) / width * 100, (y0 + by0) / height * 100, (bx1 - bx0) / width * 100)]
    sky = sky_under(patch)
    cloud = keep_largest(255 * smoothstep(4, 12, np.abs(patch - sky).max(-1)), 90) / 255
    mask = np.clip(blur(np.clip(cloud * 1.5, 0, 1), 9) * 3, 0, 1)
    fade = np.ones(mask.shape); m = 10
    for i in range(m): fade[i] = fade[-1 - i] = np.minimum(fade[i], i / m); fade[:, i] = np.minimum(fade[:, i], i / m); fade[:, -1 - i] = np.minimum(fade[:, -1 - i], i / m)
    mask = (mask * fade)[..., None]
    backdrop[y0:y1, x0:x1] = patch * (1 - mask) + (sky + noise[y0:y1, x0:x1]) * mask
print(places)
picture(image(backdrop), 'backdrop', (900, 1512), crf=21, quality=80)

# The felt Sats, from the transparent renders: body only, without the contact shadow.
renders = brand / 'sats-3d-feltro'
target = root / 'site/public/assets/sats-felt'
target.mkdir(parents=True, exist_ok=True)
for name in ('node', 'script', 'hash', 'merkle'):
    body = Image.open(renders / f'sat-{name}.png').convert('RGBA')
    array = np.asarray(body, dtype=np.float32)
    bottom = np.where((array[..., 3] > 200).any(1))[0].max() + 6
    body = body.crop((0, 0, body.width, bottom)); box = body.getchannel('A').point(lambda v: 255 if v > 12 else 0).getbbox()
    side = 1300; cx = (box[0] + box[2]) // 2
    square = Image.new('RGBA', (side, side)); square.alpha_composite(body.crop((cx - side // 2, bottom - side, cx + side // 2, bottom)))
    for width in (240, 480): square.resize((width, width), Image.LANCZOS).save(target / f'{name}-{width}.webp', quality=84, method=6)
for file in sorted(out.iterdir()): print(file.name, file.stat().st_size // 1024, 'KB')
