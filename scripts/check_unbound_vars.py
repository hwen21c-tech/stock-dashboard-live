#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""전수 점검: '루프 변수(For target)·except ... as 이름'을 그 블록 밖에서 쓰는 곳 찾기.

personal_alerts.py 의 UnboundLocalError(state["hb"].append(e["code"])) 와 같은 부류를
파일 전체에서 기계적으로 잡는다.

 - 같은 함수 스코프 안에서, For 본문 / except 핸들러 본문 밖에서 그 이름을 '읽기'하면 위험.
 - 제외: 이름을 일반 대입(=, with ... as)으로도 묶는 경우 — 값이 반드시 있다.
         컴프리헨션 자체 변수(파이썬 3 별도 스코프), 중첩 함수/클래스 안(별도 검사).
 - 파이썬 3 는 except ... as e 의 e 를 핸들러가 끝날 때 지우므로, 핸들러 밖 사용은 곧 사고다.

사용: python3 _check_unbound_vars.py scripts/personal_alerts.py
종료 코드: 0 = 위험 없음, 1 = 위험 발견
"""
import ast
import sys

COMP = (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)
NESTED = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)


def pos(node):
    return (getattr(node, "lineno", 0), getattr(node, "col_offset", 0))


def endpos(node):
    return (getattr(node, "end_lineno", 0), getattr(node, "end_col_offset", 0))


def blockspan(stmts):
    return (pos(stmts[0]), endpos(stmts[-1])) if stmts else None


def stored_names(tgt):
    """대입 대상에서 '묶이는' 이름만(= Store) — state[e["code"]] 같은 읽기는 제외."""
    return [n.id for n in ast.walk(tgt) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)]


def own_nodes(fn):
    """fn 스코프에 속한 노드만 — 중첩 함수/클래스 본문은 내려가지 않는다."""
    stack = list(ast.iter_child_nodes(fn))
    while stack:
        node = stack.pop()
        yield node
        if isinstance(node, NESTED):
            continue          # 중첩 스코프는 그 함수에서 따로 검사
        if isinstance(node, COMP):
            # 컴프리헨션은 자체 스코프지만 안쪽 iter 는 바깥 스코프에서 평가된다 → 내려간다
            stack.extend(ast.iter_child_nodes(node))
            continue
        stack.extend(ast.iter_child_nodes(node))


def scan_function(fn, out):
    regions = {}    # name -> [구간, ...] 반드시 묶여 있는 곳(For 본문 / except 본문)
    labels = {}
    assigned = set()

    for node in own_nodes(fn):
        if isinstance(node, (ast.For, ast.AsyncFor)):
            span = blockspan(node.body)
            if span:
                for n in stored_names(node.target):
                    regions.setdefault(n, []).append(span)
                    labels.setdefault(n, "for")
        elif isinstance(node, ast.ExceptHandler):
            span = blockspan(node.body)
            if node.name and span:
                regions.setdefault(node.name, []).append(span)
                labels.setdefault(node.name, "except")
        elif isinstance(node, (ast.Assign, ast.AnnAssign, ast.AugAssign, ast.NamedExpr)):
            tgts = node.targets if isinstance(node, ast.Assign) else [getattr(node, "target", None)]
            for tg in tgts:
                if tg is not None:
                    assigned.update(stored_names(tg))
        elif isinstance(node, ast.withitem) and node.optional_vars is not None:
            assigned.update(stored_names(node.optional_vars))

    risky = {n: s for n, s in regions.items() if n not in assigned}
    if not risky:
        return

    def comp_bound(node_id, node):
        """이 노드가 자기 컴프리헨션 변수를 쓰는 자리면 별도 스코프 → 안전."""
        for c in own_nodes(fn):
            if isinstance(c, COMP):
                bound = set()
                for g in c.generators:
                    bound.update(stored_names(g.target))
                if node_id in bound:
                    for sub in ast.walk(c):
                        if sub is node:
                            return True
        return False

    for node in own_nodes(fn):
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load) and node.id in risky:
            p = pos(node)
            if any(start <= p <= end for start, end in risky[node.id]):
                continue
            if comp_bound(node.id, node):
                continue
            out.append((node.id, node.lineno, node.col_offset, labels[node.id]))


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else "scripts/personal_alerts.py"
    src = open(path, encoding="utf-8").read()
    tree = ast.parse(src)
    out = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            scan_function(node, out)
    if out:
        for name, line, col, kind in sorted(out, key=lambda x: x[1]):
            print(f"WARN {path}:{line}:{col} '{name}' ({kind} 변수) — 그 블록 밖에서 사용")
        return 1
    print(f"OK {path} — for/except 변수를 블록 밖에서 쓰는 곳 없음")
    return 0


if __name__ == "__main__":
    sys.exit(main())
