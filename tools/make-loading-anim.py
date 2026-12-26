#!/usr/bin/env python3
# make-loading-anim.py — 把 data/loading51/ 的 52 張靜態角色圖做成會動的 APNG。
#
# 動畫內容(逐幀程式合成,不重畫角色):
#   1. 角色上下彈跳(正弦絕對值曲線,一圈 2 次彈跳)+ 左右 ±2px 微擺。
#      原圖四周有 ≥55px 奶油色邊距,平移露出的條帶直接用底色補滿,看不出接縫。
#   2. 畫面底部 40px 深色帶,白色粗體字「正在努力處理中…」由右往左跑馬燈,
#      位移步進 × 幀數 = 字串週期寬度,保證無縫循環。
#
# 規格(LINE 官方限制):Flex image 設 animated:true 才會播 APNG,且檔案
# 超過 300KB 就不播。本腳本逐張檢查 ≤ 280KB(留餘裕),超標直接報錯列出。
#
# 用法:
#   python3 tools/make-loading-anim.py              # 全 52 張
#   python3 tools/make-loading-anim.py boy trucker  # 只做指定 id(試作用)
# 產出:data/loading51-anim/<id>.png(APNG);另在 ../loading-anim-preview/
# 存同內容的 GIF 預覽(給人眼檢查,非上線用)。
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
API_DIR = os.path.dirname(HERE)  # artifacts/api-server 的上一層是 repo 根;tools 在 repo 根下
# tools/ 位於 repo 根目錄,api-server 在 artifacts/api-server
SRC_DIR = os.path.join(HERE, "..", "artifacts", "api-server", "data", "loading51")
OUT_DIR = os.path.join(HERE, "..", "artifacts", "api-server", "data", "loading51-anim")
PREVIEW_DIR = os.path.join(HERE, "..", "loading-anim-preview")

W = H = 320
BAND_H = 40
BAND_Y = H - BAND_H
BAND_COLOR = (15, 23, 42)       # #0F172A,與卡片標題色一致
TEXT = "正在努力處理中…"
TEXT_COLOR = (255, 255, 255)
FONT_PATH = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
FONT_SIZE = 23
STEP = 10                       # 跑馬燈每幀位移 px
DURATION_MS = 80                # 每幀毫秒
BOUNCE_PX = 6
MAX_BYTES = 280 * 1024          # LINE 動畫上限 300KB,留餘裕


def build_frames(src_path: str, font: ImageFont.FreeTypeFont) -> list[Image.Image]:
    src = Image.open(src_path).convert("RGB")
    bg = src.getpixel((0, 0))

    # 跑馬燈字串週期:文字寬 + 間隔,間隔調整到週期可被 STEP 整除 → 無縫循環
    probe = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    text_w = math.ceil(probe.textlength(TEXT, font=font))
    gap = 48
    period = text_w + gap
    period += (-period) % STEP
    gap = period - text_w
    n_frames = period // STEP

    # 字帶長條:一個週期的內容,之後平鋪到足以裁切 320 寬視窗
    strip = Image.new("RGB", (period, BAND_H), BAND_COLOR)
    sd = ImageDraw.Draw(strip)
    sd.text((0, (BAND_H - FONT_SIZE) // 2 - 2), TEXT, font=font, fill=TEXT_COLOR)
    tiles = math.ceil((W + period) / period)
    strip_wide = Image.new("RGB", (period * tiles, BAND_H), BAND_COLOR)
    for t in range(tiles):
        strip_wide.paste(strip, (t * period, 0))

    frames: list[Image.Image] = []
    for i in range(n_frames):
        frame = Image.new("RGB", (W, H), bg)
        dy = -round(BOUNCE_PX * abs(math.sin(2 * math.pi * i / n_frames)))
        dx = round(2 * math.sin(2 * math.pi * i / n_frames))
        frame.paste(src, (dx, dy))
        offset = (i * STEP) % period
        frame.paste(strip_wide.crop((offset, 0, offset + W, BAND_H)), (0, BAND_Y))
        frames.append(frame)
    return frames


def main() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    font = ImageFont.truetype(FONT_PATH, FONT_SIZE)

    wanted = sys.argv[1:]
    ids = sorted(f[:-4] for f in os.listdir(SRC_DIR) if f.endswith(".png"))
    if wanted:
        ids = [i for i in ids if i in wanted]
    if not ids:
        print("沒有可處理的圖", file=sys.stderr)
        return 1

    over = []
    for cid in ids:
        frames = build_frames(os.path.join(SRC_DIR, f"{cid}.png"), font)
        # 全幀共用第一幀的 256 色調色盤,像素風不抖動,壓體積
        palette = frames[0].quantize(colors=256, dither=Image.Dither.NONE)
        qframes = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
        out = os.path.join(OUT_DIR, f"{cid}.png")
        qframes[0].save(
            out,
            save_all=True,
            append_images=qframes[1:],
            duration=DURATION_MS,
            loop=0,
            optimize=True,
        )
        size = os.path.getsize(out)
        flag = "OK " if size <= MAX_BYTES else "超過280KB!"
        if size > MAX_BYTES:
            over.append(cid)
        print(f"{flag} {cid}: {len(frames)} 幀, {size/1024:.1f} KB")
        # GIF 預覽(同幀內容,給人眼檢查)
        frames[0].save(
            os.path.join(PREVIEW_DIR, f"{cid}.gif"),
            save_all=True,
            append_images=frames[1:],
            duration=DURATION_MS,
            loop=0,
        )
    if over:
        print(f"超標:{over}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
