# -*- coding: utf-8 -*-
"""把 51 隻角色「十種風格」卡圖轉成 LINE 等待卡可用的托管圖。

背景:等待卡原本只有點陣圖(APNG,data/loading51-anim/)一種風格,
使用者 2026-12-31 指示「除了點陣圖風格也可以有別的風格」。十種風格
整批(人偶+51 隻、2026-12-23/24 上線)是平面 WebP 卡圖(592x804、
上方膠囊橫幅寫編號+風格名、附「不說」紅印章),正好能直接當 Flex
hero 圖,不必即時渲染。

來源(ddd 站已部署的同一批檔,主站圖被登入閘門擋住、LINE 抓不到,
所以照 loading51 的慣例複製進機器人自己托管):
  ~/workspace/ddd-wt-ts51/astro/public/images/characters/<id>-styles/style-NN.webp
  boy(可愛男孩)例外,在 ~/workspace/ddd-wt-ts51/astro/public/img/chibi-styles/
  (295x402 半解析度,轉檔時放大回 592x804 統一規格)

產出:
  artifacts/api-server/data/loading51-styles/<id>-sNN.jpg(52 隻 x 10 風格)
  artifacts/api-server/data/loading51-styles/manifest.json(實際寫入清單)

為什麼轉 JPEG:LINE Flex image 官方支援 JPEG/PNG,WebP 不在清單內,
不冒險。592x804、quality 85,單張約 60-110KB(靜態圖無 300KB 動畫
上限問題)。風格圖是靜態圖,不做 APNG:照片/AI 繪圖壓 APNG 會遠超
LINE 動畫 300KB 上限、且 Flex 內 APNG 在使用者手機本來就不播
(2026-12-29 實測),像素版的彈跳+跑馬燈維持原樣不動。

重跑:python3 tools/make-loading-styles.py(來源缺檔會列出並以
exit 1 收尾,manifest 只寫真的有產出的組合,程式端缺哪種跳哪種)。
"""
import json
import os
import sys

from PIL import Image

DDD_PUBLIC = os.path.expanduser("~/workspace/ddd-wt-ts51/astro/public")
CHARS_DIR = os.path.join(DDD_PUBLIC, "images", "characters")
BOY_DIR = os.path.join(DDD_PUBLIC, "img", "chibi-styles")
OUT_DIR = os.path.expanduser(
    "~/workspace/line/artifacts/api-server/data/loading51-styles"
)
W, H = 592, 804
STYLES = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]

# 與 loading-card.ts 的 CHARACTERS_51 同一份名單(id 順序照那邊)。
CHAR_IDS = [
    "arsonist", "ashen", "assassin", "bartender", "berserker", "bodyguard",
    "bomb", "boss", "butcher", "chef", "chemist", "climber", "courier",
    "detective", "diver", "exorcist", "fatty", "fatty2", "gambler",
    "geneFreak", "gourmet", "hacker", "herbalist", "hunter", "janitor",
    "leader", "lucky", "medic", "merc", "miner", "paramedic", "qing",
    "runner", "scavenger", "sentinel", "shade", "sniper", "survivor",
    "tamer", "trucker", "tycoon", "vampire", "veteran", "witch",
    "mediocre", "chair", "locker", "quilt", "sock", "tin", "torch", "boy",
]


def src_path(char_id: str, style: str) -> str:
    if char_id == "boy":
        return os.path.join(BOY_DIR, f"style-{style}.webp")
    return os.path.join(CHARS_DIR, f"{char_id}-styles", f"style-{style}.webp")


def main() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    manifest: dict[str, list[str]] = {}
    missing: list[str] = []
    total_bytes = 0
    for cid in CHAR_IDS:
        got: list[str] = []
        for st in STYLES:
            src = src_path(cid, st)
            if not os.path.exists(src):
                missing.append(src)
                continue
            im = Image.open(src).convert("RGB")
            if im.size != (W, H):
                im = im.resize((W, H), Image.LANCZOS)
            dst = os.path.join(OUT_DIR, f"{cid}-s{st}.jpg")
            im.save(dst, "JPEG", quality=85)
            total_bytes += os.path.getsize(dst)
            got.append(st)
        if got:
            manifest[cid] = got
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1, sort_keys=True)
    n_files = sum(len(v) for v in manifest.values())
    print(
        f"wrote {n_files} images for {len(manifest)} characters, "
        f"{total_bytes / 1024:.0f} KiB total -> {OUT_DIR}"
    )
    if missing:
        print(f"MISSING {len(missing)} sources:", file=sys.stderr)
        for m in missing:
            print(f"  {m}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
