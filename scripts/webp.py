"""python3 scripts/webp.py in.mp4 out.webp [width] [frames per second] [quality] : a moving picture for the README. Needs ffmpeg and Pillow."""
import io, subprocess, sys
from PIL import Image

src, out = sys.argv[1:3]; width, fps, quality = [int(v) for v in (sys.argv[3:6] + ['480', '20', '60'][len(sys.argv) - 3:])]
raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', src, '-vf', f'fps={fps},scale={width}:-2:flags=lanczos', '-f', 'image2pipe', '-c:v', 'ppm', '-'], check=True, capture_output=True).stdout
frames, at = [], 0
while at < len(raw):
    head = raw[at:at + 40].split(b'\n', 3); w, h = map(int, head[1].split()); size = sum(len(x) + 1 for x in head[:3]) + w * h * 3
    frames.append(Image.open(io.BytesIO(raw[at:at + size])).copy()); at += size
frames[0].save(out, save_all=True, append_images=frames[1:], duration=round(1000 / fps), loop=0, quality=quality, method=6)
print(f'{out}: {len(frames)} frames')
