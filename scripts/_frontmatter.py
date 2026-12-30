"""build-cards / build-mall 共用 frontmatter 解析（纯标准库）。

scalar 可选：coerce_int 整型转换、check_quotes 未闭合引号校验
（角色卡两项都开，商城都关，保持各自原口径）。
"""
import re


class Fail(Exception):
    pass


def split_list(inner):
    out, cur, q = [], "", None
    for ch in inner:
        if q:
            cur += ch
            if ch == q:
                q = None
        elif ch in "\"'":
            q, cur = ch, cur + ch
        elif ch == ",":
            out.append(cur); cur = ""
        else:
            cur += ch
    if q:
        raise Fail("行内数组未闭合引号")
    if cur.strip():
        out.append(cur)
    return out


def scalar(v, where, coerce_int=False, check_quotes=False):
    v = v.strip()
    if v.startswith("[") and v.endswith("]"):
        inner = v[1:-1].strip()
        return [scalar(x, where, coerce_int, check_quotes)
                for x in split_list(inner)] if inner else []
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        return v[1:-1]
    if check_quotes and (v[:1] in "\"'" or v[-1:] in "\"'"):
        raise Fail(f"{where}: 未闭合引号 {v!r}")
    if coerce_int and re.fullmatch(r"-?\d+", v):
        return int(v)
    if not v:
        raise Fail(f"{where}: 空值")
    return v
