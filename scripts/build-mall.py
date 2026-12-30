#!/usr/bin/env python3
"""服装商城编译校验（纯标准库，v1.6.0）。

扫描 mall/{general,adult}/{female,male,unisex}/<item-id>/item.md
（可附 cover.webp），校验字段完整与图片护栏
（WebP、长边 <=1280px、单张 <=200KB），封面一律压成
640px 宽 / q60 WebP 缩略图再进空间（v1.6.2 防体积回退：
优先 Pillow，其次 gm/convert；都不可用且源图超宽时明确失败，
绝不静默复制大图），确定性产出：
- space/server/src/generated/builtin-mall.ts（BUILTIN_MALL_HASH/ITEMS）
- space/client/src/assets/mall/{general,adult}/<item-id>.webp（封面副本，
  按 rating 分目录，日后抽净版整目录移除 adult 即可）
- space/client/src/mall-covers.ts（itemId -> 封面 URL 映射）
用法：python3 scripts/build-mall.py [--check]
运行态私密数据/API key 绝不写回 mall/；本脚本只读模板、只写上述产物。
"""
import hashlib
import io
import json
import re
import shutil
import struct
import subprocess
import tempfile
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MALL = ROOT / "mall"
SPACE = ROOT / "space"
OUT_TS = SPACE / "server" / "src" / "generated" / "builtin-mall.ts"
OUT_COVERS_TS = SPACE / "client" / "src" / "mall-covers.ts"
ASSETS = SPACE / "client" / "src" / "assets" / "mall"
RATINGS = {"general", "adult"}
GENDERS = {"female", "male", "unisex"}
SEASONS = {"春夏", "秋冬", "四季"}
OCCASIONS = {"日常", "居家", "通勤", "职场", "约会", "运动", "节日", "角色扮演"}
AGE_GROUPS = {"all", "18-22", "23-29", "30-39", "40-49", "50+"}
REQUIRED = ["item_id", "name", "gender", "rating", "season", "occasion",
            "age_groups", "trait_tags", "style_tags", "colors"]


sys.path.insert(0, str(Path(__file__).resolve().parent))
from _frontmatter import Fail, scalar  # noqa: E402


def parse_item(path):
    text = path.read_text(encoding="utf-8")
    where = str(path.relative_to(ROOT))
    if not text.startswith("---\n"):
        raise Fail(f"{where}: 缺 YAML frontmatter")
    end = text.find("\n---\n", 4)
    if end < 0:
        raise Fail(f"{where}: frontmatter 未闭合")
    fm = {}
    for line in text[4:end].splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        m = re.match(r"^([a-z_]+):\s*(.*)$", line)
        if not m:
            raise Fail(f"{where}: frontmatter 行无法解析 {line!r}")
        fm[m.group(1)] = scalar(m.group(2), where)
    body = text[end + 5:]
    sections = {}
    cur = None
    for line in body.splitlines():
        h = re.match(r"^##\s+(.+)$", line)
        if h:
            cur = h.group(1).strip()
            sections[cur] = []
        elif cur:
            sections[cur].append(line)
    pieces = "\n".join(sections.get("部件", [])).strip()
    description = "\n".join(sections.get("描述", [])).strip()
    for k in REQUIRED:
        if k not in fm:
            raise Fail(f"{where}: 缺字段 {k}")
    if fm["rating"] not in RATINGS:
        raise Fail(f"{where}: rating 非法 {fm['rating']}")
    if fm["gender"] not in GENDERS:
        raise Fail(f"{where}: gender 非法 {fm['gender']}")
    if fm["season"] not in SEASONS:
        raise Fail(f"{where}: season 非法 {fm['season']}")
    if fm["occasion"] not in OCCASIONS:
        raise Fail(f"{where}: occasion 非法 {fm['occasion']}")
    for k in ("age_groups", "trait_tags", "style_tags"):
        if not isinstance(fm[k], list) or not fm[k]:
            raise Fail(f"{where}: {k} 须为非空数组")
    bad_age = set(fm["age_groups"]) - AGE_GROUPS
    if bad_age:
        raise Fail(f"{where}: age_groups 非法 {bad_age}")
    if not pieces or not description:
        raise Fail(f"{where}: 部件/描述不能为空")
    # 目录与字段一致：mall/<rating>/<gender>/<item-id>/item.md
    parts = path.relative_to(MALL).parts
    if len(parts) != 4 or parts[0] != fm["rating"] or parts[1] != fm["gender"] \
            or parts[2] != fm["item_id"]:
        raise Fail(f"{where}: 目录与 rating/gender/item_id 不一致")
    cover = path.parent / "cover.webp"
    cover_sha = None
    if cover.exists():
        data = cover.read_bytes()
        if len(data) > 200 * 1024:
            raise Fail(f"{where}: cover.webp 超 200KB（{len(data)}）")
        w, h = webp_size(data, where)
        if max(w, h) > 1280:
            raise Fail(f"{where}: cover.webp 长边超 1280（{w}x{h}）")
        cover_sha = hashlib.sha256(data).hexdigest()
    return {
        "itemId": fm["item_id"], "name": fm["name"], "gender": fm["gender"],
        "ageGroups": fm["age_groups"], "traitTags": fm["trait_tags"],
        "styleTags": fm["style_tags"], "season": fm["season"],
        "occasion": fm["occasion"], "pieces": pieces,
        "colors": fm["colors"], "description": description,
        "rating": fm["rating"], "coverSha256": cover_sha,
    }, cover if cover.exists() else None


def webp_size(data, where):
    if len(data) < 30 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise Fail(f"{where}: cover 不是 WebP")
    chunk = data[12:16]
    if chunk == b"VP8X":
        w = int.from_bytes(data[24:27], "little") + 1
        h = int.from_bytes(data[27:30], "little") + 1
        return w, h
    if chunk == b"VP8L":
        b0, b1, b2, b3 = data[21], data[22], data[23], data[24]
        w = ((b1 & 0x3F) << 8 | b0) + 1
        h = ((b3 & 0x0F) << 10 | b2 << 2 | (b1 & 0xC0) >> 6) + 1
        return w, h
    if chunk == b"VP8 ":
        w = struct.unpack("<H", data[26:28])[0] & 0x3FFF
        h = struct.unpack("<H", data[28:30])[0] & 0x3FFF
        return w, h
    raise Fail(f"{where}: WebP 块类型不支持 {chunk!r}")


THUMB_WIDTH = 640
THUMB_QUALITY = 60
THUMB_MAX_BYTES = 64 * 1024


def thumbnail_bytes(src, where):
    """源封面 -> 640px/q60 WebP 字节；已达标的小图原样返回。"""
    data = src.read_bytes()
    w, _h = webp_size(data, where)
    if w <= THUMB_WIDTH and len(data) <= THUMB_MAX_BYTES:
        return data
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(data)).convert("RGB")
        if im.width > THUMB_WIDTH:
            im = im.resize(
                (THUMB_WIDTH, max(1, round(im.height * THUMB_WIDTH / im.width))),
                Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "WEBP", quality=THUMB_QUALITY, method=6)
        return buf.getvalue()
    except ImportError:
        pass
    # Windows 兜底（v1.7.2）：gm.exe 用 stem 判断（name 会漏 .exe）；
    # 优先 magick（ImageMagick 7）/ gm，convert 必须排除系统盘
    # System32\convert.exe（磁盘格式转换工具，不是 ImageMagick）。
    tool = shutil.which("magick") or shutil.which("gm")
    if not tool:
        cand = shutil.which("convert")
        if cand and all(x not in str(Path(cand)).lower() for x in ("system32", "syswow64")):
            tool = cand
    if tool:
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "thumb.webp"
            cmd = ([tool, "convert"] if Path(tool).stem.lower() == "gm"
                   else [tool]) + [
                str(src), "-resize", f"{THUMB_WIDTH}x>",
                "-quality", str(THUMB_QUALITY), str(out)]
            r = subprocess.run(cmd, capture_output=True, text=True)
            if r.returncode == 0 and out.exists():
                return out.read_bytes()
            raise Fail(f"{where}: 封面压缩失败 {r.stderr.strip()[:160]}")
    ff = shutil.which("ffmpeg")
    if ff:
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "thumb.webp"
            cmd = [
                ff, "-y", "-i", str(src),
                "-vf", f"scale='min({THUMB_WIDTH},iw)':-2:flags=lanczos",
                "-c:v", "libwebp", "-quality", str(THUMB_QUALITY),
                str(out),
            ]
            r = subprocess.run(cmd, capture_output=True, text=True)
            if r.returncode == 0 and out.exists():
                return out.read_bytes()
            raise Fail(f"{where}: ffmpeg 封面压缩失败 {r.stderr.strip()[:160]}")
    raise Fail(f"{where}: 无 Pillow/magick/gm/convert/ffmpeg 可压封面，拒绝复制大图进空间")


def main():
    check_only = "--check" in sys.argv
    paths = sorted(MALL.rglob("item.md"))
    if not paths:
        raise SystemExit("mall/ 下没有 item.md")
    items, covers = [], {}
    seen = set()
    for p in paths:
        item, cover = parse_item(p)
        if item["itemId"] in seen:
            raise SystemExit(f"item_id 重复：{item['itemId']}")
        seen.add(item["itemId"])
        items.append(item)
        if cover:
            covers[item["itemId"]] = (item["rating"], cover)
    items.sort(key=lambda x: (x["rating"], x["gender"], x["itemId"]))
    payload = json.dumps(items, ensure_ascii=False, sort_keys=True)
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    general = sum(1 for i in items if i["rating"] == "general")
    print(f"商城商品 {len(items)} 套（general {general} / adult {len(items)-general}），"
          f"封面 {len(covers)} 张，hash {digest[:12]}")
    ts = [
        "// 由 scripts/build-mall.py 从 mall/ 编译生成，勿手改。",
        "// 商品按 rating 分目录存放（mall/general、mall/adult），",
        "// 抽净版时整目录移除 adult 后重跑本脚本即可。",
        f'export const BUILTIN_MALL_HASH = "{digest}";',
        "export type BuiltinMallItem = {",
        "  itemId: string; name: string; gender: string;",
        "  ageGroups: string[]; traitTags: string[]; styleTags: string[];",
        "  season: string; occasion: string; pieces: string; colors: string;",
        "  description: string; rating: string; coverSha256: string | null;",
        "};",
        "export const BUILTIN_MALL_ITEMS: BuiltinMallItem[] = "
        + json.dumps(items, ensure_ascii=False, indent=2) + ";",
        "",
    ]
    ts_text = "\n".join(ts)
    lines = [
        "// 由 scripts/build-mall.py 生成，勿手改。内置商品封面（WebP，",
        "// 640px/q60 缩略图，按 general/adult 分目录；",
        "// 无封面商品走 mall_generate_image 生成）。",
    ]
    entries = []
    want_files = {}
    for idx, item in enumerate(items):
        c = covers.get(item["itemId"])
        if not c:
            continue
        rating, _src = c
        want_files[f"{rating}/{item['itemId']}.webp"] = item["itemId"]
        var = f"c{idx}"
        lines.append(f'import {var} from "./assets/mall/{rating}/{item["itemId"]}.webp";')
        entries.append(f'  "{item["itemId"]}": {var},')
    lines.append("export const MALL_COVERS: Record<string, string> = {")
    lines.extend(entries)
    lines.append("};")
    lines.append("")
    covers_text = "\n".join(lines)
    if check_only:
        problems = []
        for path, text in ((OUT_TS, ts_text), (OUT_COVERS_TS, covers_text)):
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                problems.append(f"{path.relative_to(ROOT)} 与重生成产物不一致")
        have_files = {
            str(f.relative_to(ASSETS)).replace("\\", "/")
            for f in ASSETS.rglob("*.webp")} if ASSETS.exists() else set()
        if have_files != set(want_files):
            problems.append(
                f"封面集合不一致：缺 {sorted(set(want_files) - have_files)}"
                f" 多 {sorted(have_files - set(want_files))}")
        total = 0
        for rel in sorted(have_files & set(want_files)):
            f = ASSETS / rel
            data = f.read_bytes()
            total += len(data)
            w, _h = webp_size(data, rel)
            if w > THUMB_WIDTH:
                problems.append(f"{rel} 宽 {w} 超 {THUMB_WIDTH}（未压缩？）")
            if len(data) > THUMB_MAX_BYTES:
                problems.append(f"{rel} {len(data)}B 超缩略图上限 {THUMB_MAX_BYTES}B")
        # 640px 设定表缩略图总上限（90 张实测约 2.0MB，留余量防回退）
        if total > 2600 * 1024:
            problems.append(f"封面总大小 {total}B 超 2.6MB 上限")
        if problems:
            raise SystemExit("--check 失败：\n" + "\n".join(problems))
        print(f"--check 通过：产物逐字一致，封面 {len(have_files)} 张"
              f"共 {total / 1024:.0f}KB，均 <=640px")
        return
    OUT_TS.parent.mkdir(parents=True, exist_ok=True)
    OUT_TS.write_text(ts_text, encoding="utf-8", newline="\n")
    for rating in RATINGS:
        d = ASSETS / rating
        d.mkdir(parents=True, exist_ok=True)
        want = {f"{i}.webp" for i, (r, _) in covers.items() if r == rating}
        for old in d.glob("*.webp"):
            if old.name not in want:
                old.unlink()
    for item in items:
        c = covers.get(item["itemId"])
        if not c:
            continue
        rating, src = c
        dst = ASSETS / rating / f"{item['itemId']}.webp"
        dst.write_bytes(thumbnail_bytes(src, item["itemId"]))
    OUT_COVERS_TS.write_text(covers_text, encoding="utf-8", newline="\n")
    print(f"已写 {OUT_TS.relative_to(ROOT)}、{OUT_COVERS_TS.relative_to(ROOT)}"
          f" 与封面缩略图 {len(covers)} 张")

if __name__ == "__main__":
    try:
        main()
    except Fail as e:
        raise SystemExit(f"校验失败：{e}")
