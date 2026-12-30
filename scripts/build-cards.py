#!/usr/bin/env python3
"""深度角色卡编译校验（纯标准库，v1.5.0）。

扫描 cards/{female,male}/{age-dir}/<NNN>-<pinyin>/card.md，
执行方案 docs/开发/方案-深度角色卡接入-v1.5.0.md 十二条门禁，
确定性产出 cards/index.json 与 space/server/src/generated/builtin-cards.ts。
用法：python3 scripts/build-cards.py [--check] [--export-json <dir>]
运行态私密数据/API key 绝不写回 cards/；本脚本只读模板、只写上述两产物。
"""
import hashlib
import io
import json
import re
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CARDS = ROOT / "cards"
OUT_TS = ROOT / "space" / "server" / "src" / "generated" / "builtin-cards.ts"
OUT_INDEX = CARDS / "index.json"
COVERS_DIR = ROOT / "space" / "client" / "src" / "assets" / "cards"
REFS_DIR = ROOT / "space" / "client" / "src" / "assets" / "card-refs"
OUT_COVERS_TS = ROOT / "space" / "client" / "src" / "card-covers.ts"
AGE_DIRS = {"18-22": (18, 22), "23-29": (23, 29), "30-39": (30, 39),
            "40-49": (40, 49), "50+": (50, 65)}
DIR_OF = {k: ("50-plus" if k == "50+" else k) for k in AGE_DIRS}
SECTIONS = ["一、基础与作息", "二、核心性格与心理画像", "三、语言风格与反模式",
            "四、关系演进阶段", "五、核心雷区与相处指南", "六、典型对话示例",
            "七、人格注入块"]
REQUIRED = ["schema_version", "card_id", "name", "nickname", "gender", "age",
            "age_group", "relation_mode", "height", "birthday", "occupation",
            "city", "timezone", "archetype", "mbti", "attachment_style",
            "default_outfit", "voice_style", "proactive_hours", "face_lock",
            "tags", "story_hooks", "memory_seeds"]


sys.path.insert(0, str(Path(__file__).resolve().parent))
from _frontmatter import Fail, scalar as _scalar  # noqa: E402


def scalar(v, where):
    return _scalar(v, where, coerce_int=True, check_quotes=True)


def parse_frontmatter(text, where):
    if not text.startswith("---\n"):
        raise Fail(f"{where}: 缺 YAML frontmatter")
    end = text.find("\n---\n", 4)
    if end < 0:
        raise Fail(f"{where}: frontmatter 未闭合")
    fm, body = text[4:end], text[end + 5:]
    data, cur_key, cur_item = {}, None, None
    for ln, line in enumerate(fm.split("\n"), 1):
        if "\t" in line:
            raise Fail(f"{where}:{ln} Tab 缩进")
        if not line.strip():
            continue
        m = re.match(r"^([a-z_]+):\s*(.*)$", line)
        if m:
            cur_key, cur_item = m.group(1), None
            if cur_key in data:
                raise Fail(f"{where}:{ln} 重复键 {cur_key}")
            data[cur_key] = scalar(m.group(2), where) if m.group(2).strip() else []
            continue
        m = re.match(r"^  - (.*)$", line)
        if m and cur_key:
            item = m.group(1)
            kv = re.match(r"^([a-z_]+):\s*(.*)$", item)
            if kv:
                cur_item = {kv.group(1): scalar(kv.group(2), where)}
                data[cur_key].append(cur_item)
            else:
                cur_item = None
                data[cur_key].append(scalar(item, where))
            continue
        m = re.match(r"^    ([a-z_]+):\s*(.*)$", line)
        if m and isinstance(cur_item, dict):
            cur_item[m.group(1)] = scalar(m.group(2), where)
            continue
        raise Fail(f"{where}:{ln} 无法解析的 YAML 行: {line!r}")
    return data, body


def sections_of(body, where):
    heads = list(re.finditer(r"^## (.+)$", body, re.M))
    names = [h.group(1).strip() for h in heads]
    if names != SECTIONS:
        raise Fail(f"{where}: 七节标题不严格匹配 {names}")
    out = {}
    for i, h in enumerate(heads):
        stop = heads[i + 1].start() if i + 1 < len(heads) else len(body)
        out[SECTIONS[i]] = body[h.end():stop].strip()
    return out


def labeled(sec, *labels):
    for lab in labels:
        m = re.search(rf"^- \*\*{re.escape(lab)}\*\*：(.+)$", sec, re.M)
        if m:
            return m.group(1).strip()
    return ""


def numbered_after(sec, label):
    m = re.search(rf"\*\*{re.escape(label)}\*\*：\s*\n((?:\s+\d+\..*\n?)+)", sec)
    if not m:
        return []
    return [re.sub(r"^\s*\d+\.\s*", "", x).strip()
            for x in m.group(1).strip().split("\n") if x.strip()]


def bullets_after(sec, label):
    m = re.search(rf"\*\*{re.escape(label)}\*\*：\s*\n((?:\s+- .*\n?)+)", sec)
    if not m:
        return []
    return [re.sub(r"^\s*- ", "", x).strip()
            for x in m.group(1).strip().split("\n") if x.strip()]


def webp_size(path):
    b = path.read_bytes()
    if len(b) < 30 or b[:4] != b"RIFF" or b[8:12] != b"WEBP":
        raise Fail(f"{path}: 非 WebP")
    chunk = b[12:16]
    if chunk == b"VP8 ":
        w = struct.unpack("<H", b[26:28])[0] & 0x3FFF
        h = struct.unpack("<H", b[28:30])[0] & 0x3FFF
    elif chunk == b"VP8L":
        bits = struct.unpack("<I", b[21:25])[0]
        w, h = (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    elif chunk == b"VP8X":
        w = int.from_bytes(b[24:27], "little") + 1
        h = int.from_bytes(b[27:30], "little") + 1
    else:
        raise Fail(f"{path}: 未知 WebP chunk {chunk!r}")
    return w, h


def jpeg_size(data, where):
    if data[:2] != b"\xff\xd8":
        raise Fail(f"{where}: ref.jpg 不是有效 JPEG")
    i = 2
    while i + 9 < len(data):
        if data[i] != 0xFF:
            i += 1; continue
        marker = data[i + 1]
        if marker in (0xC0, 0xC1, 0xC2):
            h, w = struct.unpack(">HH", data[i + 5:i + 9])
            return w, h
        if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
            i += 2; continue
        seg = struct.unpack(">H", data[i + 2:i + 4])[0]
        i += 2 + seg
    raise Fail(f"{where}: ref.jpg JPEG 头解析失败")


def cover_webp(data, where):
    """ref.jpg -> 480px/q75 WebP 封面字节（Pillow 优先）。"""
    try:
        from PIL import Image
    except ImportError:
        raise Fail(f"{where}: 无 Pillow 可压 480px 封面，拒绝复制大图进空间")
    im = Image.open(io.BytesIO(data)).convert("RGB")
    if im.width > 480:
        im = im.resize((480, round(im.height * 480 / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=75)
    return buf.getvalue()


def load_card(path):
    where = path.relative_to(ROOT).as_posix()
    raw = path.read_bytes()
    if raw[:3] == b"\xef\xbb\xbf":
        raise Fail(f"{where}: UTF-8 BOM")
    if b"\r\n" in raw or b"\r" in raw:
        raise Fail(f"{where}: 非 LF 换行")
    text = raw.decode("utf-8")
    if re.search(r"sk-[A-Za-z0-9]{16,}|[CcDd]:\\|/Users/|/home/", text):
        raise Fail(f"{where}: 脱敏自查命中（疑似密钥/本机路径）")
    fm, body = parse_frontmatter(text, where)
    for k in REQUIRED:
        if k not in fm or fm[k] in ("", []):
            raise Fail(f"{where}: 必填字段缺失 {k}")
    if fm["schema_version"] != 2:
        raise Fail(f"{where}: schema_version != 2")
    gender_dir, age_dir, bundle = path.parts[-4], path.parts[-3], path.parts[-2]
    if fm["gender"] != gender_dir or gender_dir not in ("female", "male"):
        raise Fail(f"{where}: gender 与目录不一致")
    if DIR_OF.get(str(fm["age_group"])) != age_dir:
        raise Fail(f"{where}: age_group 与目录不一致")
    lo, hi = AGE_DIRS[str(fm["age_group"])]
    if not isinstance(fm["age"], int) or not (18 <= fm["age"] <= 65 and lo <= fm["age"] <= hi):
        raise Fail(f"{where}: age 不在 age_group 区间")
    m = re.fullmatch(r"(\d{3})-([a-z0-9-]+)", bundle)
    expect = f"card_{'f' if gender_dir == 'female' else 'm'}_{m.group(1)}_{m.group(2).replace('-', '_')}" if m else ""
    if not re.fullmatch(r"card_[fm]_\d{3}_[a-z0-9_]+", str(fm["card_id"])) or fm["card_id"] != expect:
        raise Fail(f"{where}: card_id 与目录不一致（期望 {expect}）")
    # 林知遥为系统初始设定角色（主人令入卡池），不再禁示例名
    ph = fm["proactive_hours"]
    if not (isinstance(ph, list) and len(ph) == 2
            and all(isinstance(x, int) and 0 <= x <= 23 for x in ph) and ph[0] < ph[1]):
        raise Fail(f"{where}: proactive_hours 非法")
    hooks = fm["story_hooks"]
    if not (2 <= len(hooks) <= 3 and all(
            isinstance(h, dict) and all(str(h.get(k, "")).strip()
            for k in ("title", "scene", "time", "mood", "setting")) for h in hooks)):
        raise Fail(f"{where}: story_hooks 须 2-3 条且五字段非空")
    if not (2 <= len(fm["memory_seeds"]) <= 4 and 3 <= len(fm["tags"]) <= 6):
        raise Fail(f"{where}: memory_seeds 2-4 / tags 3-6 条数不符")
    sec = sections_of(body, where)
    s4 = sec[SECTIONS[3]]
    if "Lv." in s4 or re.search(r"好感[^\n]*\d", s4):
        raise Fail(f"{where}: 关系阶段含打分")
    if fm["relation_mode"] == "romantic":
        need = ["初识", "熟悉", "暧昧", "恋人"]
    elif fm["relation_mode"] == "companion":
        need = ["初识", "熟悉", "默契知己", "深度信赖"]
        if "暧昧" in s4 or "恋人" in s4:
            raise Fail(f"{where}: companion 阶段含暧昧/恋人")
    else:
        raise Fail(f"{where}: relation_mode 非法")
    if any(n not in s4 for n in need):
        raise Fail(f"{where}: 关系阶段缺 {need}")
    stages = []
    for line in s4.split("\n"):
        cells = [c.strip().strip("*") for c in line.strip().strip("|").split("|")]
        if line.startswith("|") and len(cells) == 3 and cells[0] not in ("阶段", ":---") \
                and not set(cells[0]) <= set("-: "):
            stages.append({"stage": cells[0], "interaction": cells[1], "boundary": cells[2]})
    if len(stages) != 4:
        raise Fail(f"{where}: 关系阶段表须 4 行，实得 {len(stages)}")
    for key in (SECTIONS[5], SECTIONS[6]):
        if re.search(r"（[^）]*）|\([^)]*\)", sec[key]):
            raise Fail(f"{where}: {key} 含括号动作旁白")
    dialogs = []
    for part in re.split(r"^### ", sec[SECTIONS[5]], flags=re.M)[1:]:
        lines = part.strip().split("\n")
        scenario = re.sub(r"^场景\s*\d+：", "", lines[0]).strip()
        user = reply = ""
        for ln in lines[1:]:
            mm = re.match(r"^> \*\*(.+?)\*\*：(.*)$", ln)
            if mm:
                if mm.group(1) == "用户":
                    user = mm.group(2).strip()
                else:
                    reply = mm.group(2).strip()
        if not (scenario and user and reply):
            raise Fail(f"{where}: 对话示例不完整 {scenario!r}")
        dialogs.append({"scenario": scenario, "user": user, "reply": reply})
    if len(dialogs) != 4:
        raise Fail(f"{where}: 对话示例须 4 组，实得 {len(dialogs)}")
    m = re.search(r"```text\n(.*?)\n```", sec[SECTIONS[6]], re.S)
    if not m:
        raise Fail(f"{where}: 缺人格注入块")
    block = m.group(1).strip()
    if not (200 <= len(block) <= 350) or "{ownerAddress}" not in block:
        raise Fail(f"{where}: 人格注入块须 200-350 字且含 {{ownerAddress}}，实得 {len(block)} 字")
    if re.search(r"AI|大模型|系统提示|全库不撞词", block):
        raise Fail(f"{where}: 人格注入块含泄露/备注词")
    assets = []
    adir = path.parent / "assets"
    if adir.is_dir():
        for a in sorted(adir.iterdir()):
            if a.suffix != ".webp" or a.stat().st_size > 200 * 1024:
                raise Fail(f"{a}: 示例图仅 .webp 且 ≤200KB")
            w, h = webp_size(a)
            if max(w, h) > 1024:
                raise Fail(f"{a}: 示例图长边 >1024px")
            assets.append(a.relative_to(ROOT).as_posix())
    ref_path = path.parent / "ref.jpg"
    ref_data = ref_sha = None
    if ref_path.exists():
        ref_data = ref_path.read_bytes()
        if len(ref_data) > 350 * 1024:
            raise Fail(f"{where}: ref.jpg 超 350KB")
        w, h = jpeg_size(ref_data, where)
        if max(w, h) > 1600:
            raise Fail(f"{where}: ref.jpg 长边超 1600px（{w}x{h}）")
        ref_sha = hashlib.sha256(ref_data).hexdigest()
    anti = numbered_after(sec[SECTIONS[2]], "绝对反模式")
    triggers = numbered_after(sec[SECTIONS[4]], "明确雷区")
    comfort = bullets_after(sec[SECTIONS[4]], "有效安抚与拉近方式")
    if len(anti) != 3 or len(triggers) != 3 or not (2 <= len(comfort) <= 3):
        raise Fail(f"{where}: 反模式/雷区须各 3 条、安抚 2-3 条")
    persona = {
        "schemaVersion": 2, "cardId": fm["card_id"], "ageGroup": fm["age_group"],
        "relationMode": fm["relation_mode"], "nickname": fm["nickname"],
        "archetype": fm["archetype"], "mbti": fm["mbti"],
        "attachmentStyle": fm["attachment_style"], "personaBlock": block,
        "emotionModel": {
            "happy": labeled(sec[SECTIONS[1]], "开心时"),
            "tired": labeled(sec[SECTIONS[1]], "疲惫或委屈时"),
            "sensitive": labeled(sec[SECTIONS[1]], "在意/吃醋或介意时", "在意/介意时"),
            "coreNeed": labeled(sec[SECTIONS[1]], "核心心理需求")},
        "speakingGuide": {
            "tone": labeled(sec[SECTIONS[2]], "整体语感"),
            "punctuation": labeled(sec[SECTIONS[2]], "标点与表情"),
            "rhythm": labeled(sec[SECTIONS[2]], "回复节奏"),
            "catchphrases": labeled(sec[SECTIONS[2]], "称呼习惯")},
        "antiPatterns": anti, "relationshipStages": stages,
        "triggers": triggers, "comfortGuide": comfort, "sampleDialogs": dialogs,
        # v1.5.1 P2-3：实例化元数据随画像走，复制/导入深度卡不丢
        "height": fm["height"], "birthday": fm["birthday"],
        "proactiveHours": ph,
    }
    if not all(persona["emotionModel"].values()) or not all(persona["speakingGuide"].values()):
        raise Fail(f"{where}: 情绪模式/语言风格提取不全")
    seed = {
        "cardId": fm["card_id"], "name": fm["name"], "gender": fm["gender"],
        "age": fm["age"], "ageGroup": fm["age_group"],
        "relationMode": fm["relation_mode"], "city": fm["city"],
        "timezone": fm["timezone"], "occupation": fm["occupation"],
        "appearance": fm["face_lock"],
        # v2.0.2 人物库原型文案去重：archetype 已单独成字段展示，
        # personality 不再开头重复拼接 archetype，只留真实内在。
        "personality": labeled(sec[SECTIONS[1]], "真实内在"),
        "speakingStyle": persona["speakingGuide"]["tone"],
        "likes": labeled(sec[SECTIONS[0]], "兴趣爱好"),
        "dislikes": "；".join(triggers),
        "relationship": "浪漫陪伴" if fm["relation_mode"] == "romantic" else "知己搭子",
        "defaultOutfit": fm["default_outfit"], "voiceStyle": fm["voice_style"],
        "height": fm["height"], "birthday": fm["birthday"],
        "proactiveHours": ph, "tags": fm["tags"],
        "storyHooks": [{k: h[k] for k in ("title", "scene", "time", "mood", "setting")}
                       for h in hooks],
        "memorySeeds": fm["memory_seeds"], "personaProfile": persona,
        "contentSha256": hashlib.sha256(raw).hexdigest(),
        "hasRefImage": ref_data is not None, "refSha256": ref_sha,
    }
    index = {"cardId": fm["card_id"], "name": fm["name"], "gender": fm["gender"],
             "age": fm["age"], "ageGroup": fm["age_group"],
             "relationMode": fm["relation_mode"], "city": fm["city"],
             "occupation": fm["occupation"], "archetype": fm["archetype"],
             "mbti": fm["mbti"], "tags": fm["tags"], "path": where,
             "sha256": seed["contentSha256"], "assets": assets,
             "hasRefImage": ref_data is not None, "refSha256": ref_sha}
    return seed, index, ref_data


def render_ts(seeds, digest):
    body = json.dumps(seeds, ensure_ascii=False, indent=2)
    return ("// 由仓库 scripts/build-cards.py 从 cards/ 深度角色卡编译生成，请勿手改。\n"
            "// 本文件随 space 同步进入运行空间，运行期不读外部 cards/ 文件系统。\n"
            'import type { PersonaProfile } from "../role";\n\n'
            "export type DeepCardSeed = {\n"
            "  cardId: string; name: string; gender: string; age: number;\n"
            "  ageGroup: string; relationMode: string; city: string; timezone: string;\n"
            "  occupation: string; appearance: string; personality: string;\n"
            "  speakingStyle: string; likes: string; dislikes: string;\n"
            "  relationship: string; defaultOutfit: string; voiceStyle: string;\n"
            "  height: string; birthday: string; proactiveHours: [number, number];\n"
            "  tags: string[];\n"
            "  storyHooks: { title: string; scene: string; time: string; mood: string; setting: string }[];\n"
            "  memorySeeds: string[];\n"
            "  personaProfile: PersonaProfile;\n"
            "  contentSha256: string; hasRefImage: boolean; refSha256: string | null;\n"
            "};\n\n"
            f"export const BUILTIN_DEEP_CARDS: DeepCardSeed[] = {body};\n"
            f'export const BUILTIN_CARDS_HASH = "{digest}";\n')


def main():
    args = sys.argv[1:]
    check = "--check" in args
    export_dir = None
    if "--export-json" in args:
        export_dir = Path(args[args.index("--export-json") + 1])
    paths = sorted(CARDS.glob("*/*/*/card.md"))
    if not paths:
        raise SystemExit("cards/ 下没有角色卡")
    seeds, index, refs = [], [], {}
    for p in paths:
        s, i, ref_data = load_card(p)
        seeds.append(s); index.append(i)
        if ref_data is not None:
            refs[s["cardId"]] = ref_data
    seeds.sort(key=lambda s: s["cardId"])
    index.sort(key=lambda s: s["cardId"])
    if len({s["cardId"] for s in seeds}) != len(seeds) \
            or len({s["name"] for s in seeds}) != len(seeds):
        raise SystemExit("card_id/name 全库重复")
    digest = hashlib.sha256(
        "".join(s["contentSha256"] + (s["refSha256"] or "") for s in seeds)
        .encode()).hexdigest()
    index_doc = {"version": 1, "generatedHash": digest,
                 "count": len(seeds), "cards": index}
    index_text = json.dumps(index_doc, ensure_ascii=False, indent=2) + "\n"
    ts_text = render_ts(seeds, digest)
    cover_lines = ["// 由 scripts/build-cards.py 生成，勿手改。角色卡 480px WebP 封面；",
                   "// 高清三视图走显式动态 import 懒加载（构建器不支持 import.meta.glob），",
                   "// 独立静态资源按需加载，不进首屏主包。"]
    entries = []
    for idx, cid in enumerate(sorted(refs)):
        cover_lines.append(f'import c{idx} from "./assets/cards/{cid}.webp";')
        entries.append(f'  "{cid}": c{idx},')
    cover_lines.append("const CARD_COVERS: Record<string, string> = {")
    cover_lines.extend(entries)
    cover_lines.append("};")
    cover_lines.append("export function builtinCardCover(cardId: string): string | null {")
    cover_lines.append("  return CARD_COVERS[cardId] ?? null;")
    cover_lines.append("}")
    cover_lines.append(
        "const REF_LOADERS: Record<string, () => Promise<{ default: string }>> = {")
    for cid in sorted(refs):
        cover_lines.append(
            f'  "{cid}": () => import("./assets/card-refs/{cid}.jpg"),')
    cover_lines.append("};")
    cover_lines.append(
        "export async function loadCardRef(cardId: string): Promise<string | null> {")
    cover_lines.append("  const loader = REF_LOADERS[cardId];")
    cover_lines.append("  return loader ? (await loader()).default : null;")
    cover_lines.append("}")
    cover_lines.append("")
    covers_text = "\n".join(cover_lines)
    if check:
        for path, text in ((OUT_INDEX, index_text), (OUT_TS, ts_text), (OUT_COVERS_TS, covers_text)):
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                raise SystemExit(f"--check 失败：产物不一致 {path.relative_to(ROOT)}")
        for cid, data in sorted(refs.items()):
            cover = COVERS_DIR / f"{cid}.webp"
            ref = REFS_DIR / f"{cid}.jpg"
            if not cover.exists() or cover.read_bytes() != cover_webp(data, cid):
                raise SystemExit(f"--check 失败：封面不一致 {cid}")
            if not ref.exists() or ref.read_bytes() != data:
                raise SystemExit(f"--check 失败：高清三视图不一致 {cid}")
        print(f"--check 通过：{len(seeds)} 张深度卡（{len(refs)} 张带三视图），hash {digest[:16]}…")
        return
    OUT_INDEX.write_text(index_text, encoding="utf-8", newline="\n")
    OUT_TS.parent.mkdir(parents=True, exist_ok=True)
    OUT_TS.write_text(ts_text, encoding="utf-8", newline="\n")
    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    REFS_DIR.mkdir(parents=True, exist_ok=True)
    for cid, data in sorted(refs.items()):
        (COVERS_DIR / f"{cid}.webp").write_bytes(cover_webp(data, cid))
        (REFS_DIR / f"{cid}.jpg").write_bytes(data)
    OUT_COVERS_TS.write_text(covers_text, encoding="utf-8", newline="\n")
    if export_dir:
        export_dir.mkdir(parents=True, exist_ok=True)
        for s in seeds:
            doc = {"kind": "muse-partner-card", "version": 2, "card": s}
            (export_dir / f"{s['cardId']}.json").write_text(
                json.dumps(doc, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8", newline="\n")
    print(f"编译完成：{len(seeds)} 张深度卡 → cards/index.json + "
          f"space/server/src/generated/builtin-cards.ts，hash {digest[:16]}…")


if __name__ == "__main__":
    try:
        main()
    except Fail as e:
        raise SystemExit(f"门禁拦截：{e}")
