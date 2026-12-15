#!/usr/bin/env python3
"""Regenerate original MIT-licensed demo diagrams; optional Pillow + ffmpeg only.

The application does not run this script. On Linux, install DejaVu Sans or set
LINKWEAVE_DEMO_FONT_DIR to a directory containing DejaVuSans{,-Bold}.ttf.
"""
# SPDX-License-Identifier: MIT
from pathlib import Path
import os
import subprocess

from PIL import Image, ImageDraw, ImageFont, PngImagePlugin

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "assets"
FONT_DIR = Path(os.environ.get("LINKWEAVE_DEMO_FONT_DIR", "/usr/share/fonts/truetype/dejavu"))
W, H = 1200, 675
FPS, SECONDS = 20, 5
CREAM = "#F6F4ED"
INK = "#253C32"
GREEN = "#45745A"
MUTED = "#68766A"
LINE = "#D5DFD2"
PALE = "#E6EDDF"
WHITE = "#FFFDF8"
FONTS = {}


def font(size, bold=False):
    key = size, bold
    if key not in FONTS:
        FONTS[key] = ImageFont.truetype(str(FONT_DIR / ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf")), size)
    return FONTS[key]


def text(draw, xy, value, size, fill=INK, bold=False, anchor="la"):
    draw.text(xy, value, font=font(size, bold), fill=fill, anchor=anchor)


def page_icon(draw, cx, cy):
    draw.rounded_rectangle((cx - 45, cy - 42, cx + 45, cy + 42), radius=9, fill=WHITE, outline=GREEN, width=3)
    draw.rounded_rectangle((cx - 28, cy - 26, cx + 15, cy - 17), radius=3, fill=GREEN)
    for offset, length in [(1, 55), (14, 43), (27, 51)]:
        draw.line((cx - 28, cy + offset, cx - 28 + length, cy + offset), fill="#AABCA7", width=4)
    draw.rounded_rectangle((cx + 22, cy - 2, cx + 55, cy + 31), radius=7, fill=PALE, outline=GREEN, width=2)
    draw.line((cx + 29, cy + 22, cx + 46, cy + 5), fill=GREEN, width=5)


def save_icon(draw, cx, cy):
    for offset in [-26, 13]:
        draw.rounded_rectangle((cx - 54, cy + offset - 13, cx + 54, cy + offset + 17), radius=8, fill=WHITE, outline=GREEN, width=3)
        draw.ellipse((cx - 39, cy + offset - 2, cx - 31, cy + offset + 6), fill=GREEN)
        draw.line((cx - 10, cy + offset + 2, cx + 33, cy + offset + 2), fill="#AABCA7", width=4)
    draw.line((cx, cy + 33, cx, cy + 45), fill=GREEN, width=3)
    draw.line((cx - 24, cy + 45, cx + 24, cy + 45), fill=GREEN, width=3)


def read_icon(draw, cx, cy):
    draw.rounded_rectangle((cx - 57, cy - 38, cx + 57, cy + 39), radius=9, fill=WHITE, outline=GREEN, width=3)
    draw.line((cx, cy - 36, cx, cy + 37), fill=GREEN, width=3)
    for x in [cx - 42, cx + 14]:
        for offset, length in [(-19, 28), (-5, 28), (9, 21)]:
            draw.line((x, cy + offset, x + length, cy + offset), fill="#AABCA7", width=4)
    draw.ellipse((cx + 27, cy + 10, cx + 67, cy + 50), fill=GREEN)
    draw.line((cx + 37, cy + 29, cx + 45, cy + 36, cx + 58, cy + 22), fill=WHITE, width=4, joint="curve")


def render(progress=None):
    image = Image.new("RGB", (W, H), CREAM)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((60, 42, 84, 66), radius=7, fill=GREEN)
    draw.line((67, 54, 72, 59, 78, 49), fill=WHITE, width=3, joint="curve")
    text(draw, (98, 44), "LINKWEAVE / PROJECT KNOWLEDGE", 15, GREEN, True)
    text(draw, (60, 96), "From an idea to shared knowledge", 40, INK, True)
    text(draw, (60, 158), "Pages, diagrams and media — working together on your LAN.", 20, MUTED)

    positions = [60, 458, 856]
    names = ["EDIT", "SAVE", "READ"]
    captions = ["Pages & blocks", "Shared project", "Reader view"]
    icons = [page_icon, save_icon, read_icon]
    active = 1 if progress is None else min(2, int(progress * 3))
    for index, x in enumerate(positions):
        selected = index == active
        draw.rounded_rectangle((x, 242, x + 284, 476), radius=18, fill=PALE if selected else WHITE, outline=GREEN if selected else LINE, width=3 if selected else 2)
        text(draw, (x + 22, 261), f"0{index + 1}", 14, MUTED)
        text(draw, (x + 142, 267), names[index], 22, GREEN, True, "ma")
        icons[index](draw, x + 142, 359)
        text(draw, (x + 142, 435), captions[index], 18, MUTED, anchor="ma")

    for leg, (start, end) in enumerate([(359, 442), (757, 840)]):
        y = 357
        draw.line((start, y, end - 6, y), fill="#AABCA7", width=3)
        draw.line((end - 15, y - 7, end - 6, y, end - 15, y + 7), fill="#AABCA7", width=3, joint="curve")
        phase = 0.52 if progress is None else progress * 2 - leg
        if 0 <= phase <= 1:
            for delay, radius in [(0.24, 3), (0.12, 4), (0, 6)]:
                position = max(0, min(1, phase - delay))
                cx = start + (end - start - 8) * position
                draw.ellipse((cx - radius, y - radius, cx + radius, y + radius), fill=GREEN)

    draw.line((60, 526, 1140, 526), fill=LINE, width=2)
    draw.rounded_rectangle((60, 552, 223, 588), radius=18, fill=PALE)
    draw.ellipse((74, 566, 82, 574), fill=GREEN)
    text(draw, (96, 561), "LAN workspace", 14, GREEN)
    text(draw, (1140, 560), "Create once. Keep the team in sync.", 19, MUTED, anchor="ra")
    if progress is not None:
        draw.rounded_rectangle((60, 621, 1140, 625), radius=2, fill=LINE)
        if progress > 0:
            draw.rounded_rectangle((60, 621, 60 + 1080 * progress, 625), radius=2, fill=GREEN)
    return image


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    info = PngImagePlugin.PngInfo()
    info.add_text("Description", "Original LinkWeave EDIT / SAVE / READ diagram. MIT license.")
    render().save(OUT / "knowledge-overview.png", optimize=True, pnginfo=info)
    command = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "960x540", "-r", str(FPS), "-i", "pipe:0", "-an", "-c:v", "libx264", "-profile:v", "main", "-level", "3.1", "-preset", "slow", "-tune", "animation", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-threads", "2", "-metadata", "title=LinkWeave EDIT SAVE READ", "-metadata", "comment=Original diagram; MIT license", str(OUT / "collaboration-flow.mp4")]
    encoder = subprocess.Popen(command, stdin=subprocess.PIPE)
    frames = []
    try:
        for index in range(FPS * SECONDS):
            frame = render(index / (FPS * SECONDS))
            encoder.stdin.write(frame.resize((960, 540), Image.Resampling.LANCZOS).tobytes())
            if index % 2 == 0:
                frames.append(frame.resize((640, 360), Image.Resampling.LANCZOS))
    finally:
        encoder.stdin.close()
    if encoder.wait() != 0:
        raise RuntimeError("ffmpeg failed to encode the demo video")
    palette = frames[20].quantize(colors=128, method=Image.Quantize.MEDIANCUT)
    indexed = [frame.quantize(palette=palette, dither=Image.Dither.NONE) for frame in frames]
    indexed[0].save(OUT / "collaboration-flow.gif", save_all=True, append_images=indexed[1:], duration=100, loop=0, disposal=1, optimize=True, comment=b"Original LinkWeave diagram; MIT license")
    for name in ["knowledge-overview.png", "collaboration-flow.gif", "collaboration-flow.mp4"]:
        target = OUT / name
        print(f"{name}: {target.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
