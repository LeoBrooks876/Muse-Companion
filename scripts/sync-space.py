#!/usr/bin/env python3
"""把运行空间源码同步进仓库 space/（脱敏）。

用法：python3 scripts/sync-space.py <运行空间目录>
保护规则（v1.4.3 P0-1，防同步脚本再次写坏 package.json）：
- 禁止把公开 npm 包（jpeg-js / @types/jpeg-js 等）替换为
  file:<本机依赖包路径>/...tgz；仓库 package.json 只写 registry 版本。
- 禁止把 name 覆盖为 hatch-ts-space-<空间slug>，固定 muse-partner-space。
- space.json 的 slug 脱敏为 <空间slug>；源码不得含真实 chat/device ID，
  同步后自查命中即报错退出（不写半成品包名/依赖）。
密钥/API key 永不入仓：本脚本只同步 client/src、server/src、
client/index.html、space.json、package.json 与 drizzle/（迁移 SQL +
meta/_journal.json），不碰数据库与 blob。同步后校验 drizzle/*.sql
与 _journal.json 一一对应（v1.6.1 P0-1，防漏登记迁移全链路崩溃）。
"""
import json
import os
import re
import stat
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPACE = ROOT / "space"
PUBLIC_DEPS = {"jpeg-js": "^0.4.4"}
PUBLIC_DEV_DEPS = {"@types/jpeg-js": "^0.3.7"}
LEAK = re.compile(r"<本机依赖包路径>|hatch-ts-space-|sk-[A-Za-z0-9]{16,}")


def _on_rm_error(fn, path, _exc):
    # Windows 只读文件：去只读后重试
    os.chmod(path, stat.S_IWRITE)
    fn(path)


def rmtree(path):
    if path.exists():
        shutil.rmtree(path, onerror=_on_rm_error)


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("用法：python3 scripts/sync-space.py <运行空间目录>")
    live = Path(sys.argv[1]).expanduser().resolve()
    # ---- 预检（v1.6.2）：全部源存在、journal 对应、泄漏扫描通过后才动仓库，
    # 失败不留半成品。
    for sub in ("client/src", "server/src", "drizzle"):
        if not (live / sub).is_dir():
            raise SystemExit(f"源目录不存在：{live / sub}")
    for f in ("client/index.html", "space.json", "package.json",
              "drizzle/meta/_journal.json"):
        if not (live / f).is_file():
            raise SystemExit(f"源文件不存在：{live / f}")
    journal = json.loads((live / "drizzle/meta/_journal.json").read_text(encoding="utf-8"))
    tags = [e["tag"] for e in journal["entries"]]
    sql_tags = sorted(f.stem for f in (live / "drizzle").glob("*.sql"))
    if sorted(tags) != sql_tags:
        raise SystemExit(f"drizzle journal 与 SQL 不一致：journal={tags} sql={sql_tags}")
    for sub in ("client/src", "server/src"):
        for f in (live / sub).rglob("*"):
            if f.is_file() and f.suffix in {".ts", ".tsx", ".css", ".json"}:
                if LEAK.search(f.read_text(encoding="utf-8", errors="ignore")):
                    raise SystemExit(f"同步预检失败，含占位符/疑似密钥：{f}")
    meta = json.loads((live / "space.json").read_text(encoding="utf-8"))
    live_pkg = json.loads((live / "package.json").read_text(encoding="utf-8"))
    # ---- 执行同步 ----
    for sub in ("client/src", "server/src"):
        rmtree(SPACE / sub)
        shutil.copytree(live / sub, SPACE / sub)
    shutil.copy2(live / "client/index.html", SPACE / "client/index.html")
    drizzle_readme = SPACE / "drizzle" / "README.md"
    readme_text = drizzle_readme.read_text(encoding="utf-8") if drizzle_readme.exists() else None
    rmtree(SPACE / "drizzle")
    shutil.copytree(live / "drizzle", SPACE / "drizzle")
    if readme_text is not None:
        (SPACE / "drizzle" / "README.md").write_text(
            readme_text, encoding="utf-8", newline="\n")
    meta["slug"] = "<空间slug>"
    (SPACE / "space.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8", newline="\n")
    # package.json 以运行空间为准合并（新依赖不丢），但保护包名与
    # 公开依赖 registry 版本、@types 进 devDependencies（v1.6.2）。
    pkg = dict(live_pkg)
    pkg["name"] = "muse-partner-space"
    deps = dict(pkg.get("dependencies") or {})
    dev = dict(pkg.get("devDependencies") or {})
    for name, version in PUBLIC_DEPS.items():
        deps[name] = version
    for name, version in PUBLIC_DEV_DEPS.items():
        deps.pop(name, None)
        dev[name] = version
    for group in (deps, dev):
        for name, version in group.items():
            if name != "@hatch/space-sdk" and str(version).startswith("file:"):
                raise SystemExit(f"拒绝写入：公开依赖 {name} 不得为 file: 本机路径")
    pkg["dependencies"] = dict(sorted(deps.items()))
    pkg["devDependencies"] = dict(sorted(dev.items()))
    (SPACE / "package.json").write_text(
        json.dumps(pkg, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8", newline="\n")
    print("同步完成：space/ 已更新，package.json 公开依赖与包名受保护")

if __name__ == "__main__":
    main()
