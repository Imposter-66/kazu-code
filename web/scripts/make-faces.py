"""kazu の表情画像を作る（元画像は kazu_head.png と kazu_thinking.png）。

使い方: python3 web/scripts/make-faces.py <kazu_head.png> <kazu_thinking.png>
出力  : web/public/faces/*.png（輪郭は 18x18 のドット格子、1マス=32px）と spinner.png
"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage

head_path, think_path = sys.argv[1], sys.argv[2]
out = Path(__file__).resolve().parent.parent / "public" / "faces"
out.mkdir(parents=True, exist_ok=True)
INK = (252, 116, 28)
N, CELL = 18, 32

def ink_alpha(path):
    a = np.array(Image.open(path).convert("RGB")).astype(float)
    # 白地にオレンジを重ねた色から、透明度を取り戻す（G チャンネル: 純色=116, 白=255）
    return np.clip((255 - a[:, :, 1]) / (255 - INK[1]), 0, 1)

def crop(m):
    ys, xs = np.where(m > 0.5)
    return m[ys.min():ys.max() + 1, xs.min():xs.max() + 1], (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)

# --- 輪郭（最大の連結成分）と、その他（表情・スピナー）に分ける ---
def split(path):
    al = ink_alpha(path)
    solid = al > 0.5
    grown = ndimage.binary_dilation(solid, iterations=6)  # セルの継ぎ目を閉じてつなぐ
    lab, n = ndimage.label(grown, structure=np.ones((3, 3)))
    sizes = ndimage.sum(solid, lab, range(1, n + 1))
    ring = lab == (1 + int(np.argmax(sizes)))
    return al, solid & ring, ring

al_t, ring_t, ring_mask = split(think_path)
_, box = crop(ring_t)
x0, y0, x1, y1 = box
cell = (x1 - x0) / N
print("ring box", box, "cell", round(cell, 2))

# 輪郭を 18x18 の格子にする（各マスの中心で判定）
grid = np.zeros((N, N), bool)
for r in range(N):
    for c in range(N):
        grid[r, c] = ring_t[int(y0 + (r + .5) * cell), int(x0 + (c + .5) * cell)]
print("\n".join("".join("#" if v else "." for v in row) for row in grid))

def render(cells, path):
    im = np.zeros((N * CELL, N * CELL, 4), np.uint8)
    for r, c in cells:
        if 0 <= r < N and 0 <= c < N:
            im[r * CELL:(r + 1) * CELL, c * CELL:(c + 1) * CELL] = (*INK, 255)
    Image.fromarray(im).save(path)

ring_cells = {(r, c) for r in range(N) for c in range(N) if grid[r, c]}

def spans(rows):  # {行: "5-7,10"} → セル
    s = set()
    for r, txt in rows.items():
        for part in txt.split(","):
            a, _, b = part.partition("-")
            for c in range(int(a), int(b or a) + 1):
                s.add((r, c))
    return s

FACES = {
    "happy": spans({  # ^ ^ と大きく開いた口
        6: "5,12", 7: "4,6,11,13", 8: "3,7,10,14",
        11: "4-13", 12: "5-12", 13: "6-11", 14: "7-10"}),
    "surprised": spans({  # まるい目、あげた眉、小さな「お」の口
        4: "4-6,11-13", 6: "4-6,11-13", 7: "4,6,11,13", 8: "4-6,11-13",
        11: "8-9", 12: "7,10", 13: "8-9"}),
    "troubled": spans({  # 困り眉、ちいさな目、への字の口
        6: "3,14", 5: "4,13", 4: "5-6,11-12",
        8: "4-5,12-13", 9: "4-5,12-13",
        13: "7-10", 14: "6,11", 15: "5,12"}),
    "focus": spans({  # きりっとした眉と目、まっすぐな口
        5: "3-4,13-14", 6: "5-6,11-12", 8: "4-5,12-13", 9: "4-5,12-13",
        13: "7-10"}),
    "sleepy": spans({  # とじた目、ちいさな口、ふわっと z
        9: "3-6,11-14", 13: "8-9",
        3: "12-14", 4: "14", 5: "13", 6: "12", 7: "12-14"}),
}
for name, feat in FACES.items():
    render(ring_cells | feat, out / f"{name}.png")
render(ring_cells, out / "think.png")  # 考え中: 輪郭だけ。中の点は spinner.png を回す

# --- スピナー（輪郭以外の部分）。同じ大きさのキャンバスに、透明背景で書き出す ---
spin = np.where(ring_mask, 0, al_t)
spin[~ndimage.binary_dilation(spin > 0.02, iterations=1)] = 0
canvas = np.zeros(spin.shape + (4,), np.uint8)
canvas[..., 0], canvas[..., 1], canvas[..., 2] = INK
canvas[..., 3] = (spin * 255).astype(np.uint8)
sp = Image.fromarray(canvas).crop((x0, y0, x1, y1)).resize((N * CELL, N * CELL), Image.LANCZOS)
sp.save(out / "spinner.png")
print("done:", sorted(p.name for p in out.iterdir()))
