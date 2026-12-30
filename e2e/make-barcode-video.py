"""Writes a short Y4M video showing an EAN-13 barcode, used as Chrome's fake camera."""
import sys

from PIL import Image, ImageDraw

L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"]
PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]
code = sys.argv[1]
assert len(code) == 13 and sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(code)) % 10 == 0
r = ["".join("10"[int(b)] for b in x) for x in L]
left = "".join(L[int(d)] if p == "L" else r[int(d)][::-1] for d, p in zip(code[1:7], PARITY[int(code[0])]))
bits = "101" + left + "01010" + "".join(r[int(d)] for d in code[7:]) + "101"
W, H, X = 640, 480, 4
image = Image.new("L", (W, H), 235)
draw = ImageDraw.Draw(image)
start = (W - len(bits) * X) // 2
for i, bit in enumerate(bits):
    if bit == "1":
        draw.rectangle((start + i * X, 130, start + (i + 1) * X - 1, 350), fill=16)
with open(sys.argv[2], "wb") as out:
    out.write(f"YUV4MPEG2 W{W} H{H} F10:1 Ip A1:1 C420jpeg\n".encode())
    for _ in range(10):
        out.write(b"FRAME\n" + image.tobytes() + bytes([128]) * (W * H // 2))
