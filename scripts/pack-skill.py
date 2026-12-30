#!/usr/bin/env python3
"""技能包打包：从根目录 SKILL.md、skill.yaml、prompts/ 与
定时任务安装清单（docs/开发/定时任务安装清单.md）生成
dist/skill.zip 并写 dist/skill.zip.sha256。

确定性打包：文件排序固定、zip 时间固定、文本统一 LF 换行、
压缩级别固定，同一源码在任何机器产出同一哈希。
改了 SKILL/skill.yaml/prompts/定时清单必须跑本脚本，哈希文件随提交更新；
核对：sha256sum -c dist/skill.zip.sha256，或重跑本脚本看哈希是否变化。
"""
import hashlib
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dist" / "skill.zip"
HASH_OUT = ROOT / "dist" / "skill.zip.sha256"
FIXED_DATE = (2026, 1, 1, 0, 0, 0)


def main() -> None:
    files = [ROOT / "skill.yaml", ROOT / "SKILL.md"]
    files += sorted((ROOT / "prompts").glob("*.md"))
    files.append(ROOT / "docs" / "开发" / "定时任务安装清单.md")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for f in files:
            rel = f.relative_to(ROOT).as_posix()
            data = f.read_bytes().replace(b"\r\n", b"\n")
            info = zipfile.ZipInfo(f"role-companion/{rel}", date_time=FIXED_DATE)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, data)
    digest = hashlib.sha256(OUT.read_bytes()).hexdigest()
    # 哈希文件内写仓库根相对路径，根目录 sha256sum -c dist/skill.zip.sha256 可用
    HASH_OUT.write_text(f"{digest}  dist/skill.zip\n", encoding="utf-8", newline="\n")
    print(f"dist/skill.zip {OUT.stat().st_size} bytes sha256={digest}")
    print(f"files={len(files)}")


if __name__ == "__main__":
    main()
