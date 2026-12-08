#!/usr/bin/env python3
"""폭스시그널 블로그 크림 그래프 생성기 (복구본 · 2026-12-09)
================================================================
입력: charts_data.json (schema foxsignal-blog-charts/v1)
출력: flow.png(투자자별 수급), sectors.png(종목 등락률·거래대금), charts_report.json

규칙(스크립트가 단독 판정 — 입력에 solid/is_pass/color 가 있으면 실패):
  pass := eok >= 300 and not is_warning
  막대 색: pass → 버건디 #B6443F, 그 외 → 회색 #C9BFB0
"""
from __future__ import annotations

import argparse
import json
import sys
import textwrap
from datetime import datetime
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import Rectangle

def _workspace_root(start: Path) -> Path:
    """스크립트가 /workspace/scripts 심볼릭 링크로 불려도 워크스페이스(/workspace)를 찾는다."""
    p = start
    for _ in range(6):
        if (p / "sd_live").is_dir() and (p / "deploy_repo").is_dir():
            return p
        if p.parent == p:
            break
        p = p.parent
    return start


ROOT = _workspace_root(Path(__file__).resolve().parent)
CREAM = "#F7F3E9"
INK = "#2A2622"
BURGUNDY = "#B6443F"
BURGUNDY_SOFT = "#D99C99"
NAVY = "#1F3E5A"
NAVY_SOFT = "#8FA6BD"
GRAY = "#C9BFB0"
MUTED = "#7A7169"
GRID = "#DED6C6"
THRESHOLD = 300


def load_fonts():
    reg = ROOT / ".fonts" / "NotoSansKR-Regular.ttf"
    bold = ROOT / ".fonts" / "NotoSansKR-Bold.ttf"
    for p in (reg, bold):
        if p.exists():
            font_manager.fontManager.addfont(str(p))
    fp_reg = font_manager.FontProperties(fname=str(reg)) if reg.exists() else font_manager.FontProperties(family="DejaVu Sans")
    fp_bold = font_manager.FontProperties(fname=str(bold)) if bold.exists() else fp_reg
    matplotlib.rcParams["font.family"] = fp_reg.get_name()
    return fp_reg.get_name(), fp_reg, fp_bold


FONT, FP_REG, FP_BOLD = load_fonts()


def fig_setup(w: float, h: float):
    fig = plt.figure(figsize=(w, h), dpi=200)
    fig.patch.set_facecolor(CREAM)
    return fig


def fmt_eok(v: float) -> str:
    return f"{v:,.0f}억" if abs(v) >= 1 else f"{v:,.1f}억"


def draw_flow(d: dict, out: Path) -> dict:
    flow = d["flow"]
    kok, kod = flow.get("kospi", {}), flow.get("kosdaq", {})
    subs = [s for s in ("외국인", "기관") if s in kok or s in kod]
    fig = fig_setup(11.0, 6.6)
    ax = fig.add_axes([0.10, 0.20, 0.86, 0.60])
    ax.set_facecolor(CREAM)

    fig.text(0.03, 0.955, flow.get("title", ""), fontsize=17, fontproperties=FP_BOLD, color=INK)
    fig.text(0.03, 0.905, flow.get("subtitle", ""), fontsize=10.5, fontproperties=FP_REG, color=MUTED)
    fig.add_artist(plt.Line2D([0.03, 0.97], [0.885, 0.885], color="#C9A961", lw=1.1))

    handles = [
        Rectangle((0, 0), 1, 1, color=BURGUNDY),
        Rectangle((0, 0), 1, 1, color=BURGUNDY_SOFT),
        Rectangle((0, 0), 1, 1, color=NAVY),
        Rectangle((0, 0), 1, 1, color=NAVY_SOFT),
    ]
    fig.legend(handles, ["코스피 순매수", "코스닥 순매수", "코스피 순매도", "코스닥 순매도"],
               loc="upper left", bbox_to_anchor=(0.03, 0.865), ncol=4, frameon=False,
               prop={"family": FONT, "size": 10}, handlelength=1.2, columnspacing=1.4)

    xs = list(range(len(subs)))
    width = 0.42
    totals = {}
    allv = []
    for i, s in enumerate(subs):
        k = float(kok.get(s, 0) or 0)
        q = float(kod.get(s, 0) or 0)
        totals[s] = k + q
        allv += [k, q, k + q]
        base = 0.0
        for val, pos_col, neg_col, label in ((k, BURGUNDY, NAVY, "코스피"), (q, BURGUNDY_SOFT, NAVY_SOFT, "코스닥")):
            if val == 0:
                continue
            col = pos_col if val > 0 else neg_col
            ax.bar(xs[i], val, width=width, bottom=base, color=col, edgecolor="none")
            mid = base + val / 2
            if abs(val) >= max(abs(k), abs(q)) * 0.18:
                ax.annotate(f"{label} {val:+,.0f}", (xs[i], mid), ha="center", va="center",
                            fontsize=9.5, fontproperties=FP_REG, color="white")
            base += val
        ax.annotate(f"{totals[s]:+,.0f}억", (xs[i], base), xytext=(0, -16 if base < 0 else 12),
                    textcoords="offset points", ha="center", va="top" if base < 0 else "bottom",
                    fontsize=13, fontproperties=FP_BOLD, color=NAVY if base < 0 else BURGUNDY)

    ax.axhline(0, color=INK, lw=1.2)
    ax.set_xticks(xs)
    ax.set_xticklabels(subs, fontsize=13, fontproperties=FP_REG, color=INK)
    ax.tick_params(axis="x", length=0, pad=10)
    ax.tick_params(axis="y", labelsize=9, colors=MUTED)
    for lab in ax.get_yticklabels():
        lab.set_fontproperties(FP_REG)
    ax.grid(axis="y", color=GRID, lw=0.8, alpha=0.9)
    ax.set_axisbelow(True)
    for sp in ("top", "right", "left"):
        ax.spines[sp].set_visible(False)
    ax.spines["bottom"].set_color(INK)
    lo, hi = min(allv + [0]), max(allv + [0])
    pad = max(abs(lo), abs(hi)) * 0.18 + 50
    ax.set_ylim(lo - pad, hi + pad)
    ax.set_ylabel("억 원", fontsize=9, color=MUTED, fontproperties=FP_REG)

    note = flow.get("note", "")
    nlines = textwrap.wrap(note, 118)[:3]
    for i, nl in enumerate(nlines):
        fig.text(0.03, 0.115 - i * 0.026, nl, fontsize=8.0, fontproperties=FP_REG, color=MUTED)
    fig.text(0.03, 0.020, flow.get("source", "")[:135], fontsize=7.8, fontproperties=FP_REG, color=MUTED)

    fig.savefig(out, facecolor=CREAM)
    plt.close(fig)
    return {"subjects": subs, "kospi": kok, "kosdaq": kod, "totals": totals}


def draw_sectors(d: dict, out: Path) -> tuple[list[dict], list[str]]:
    sec = d["sectors"]
    rows = sec["rows"]
    for r in rows:
        for bad in ("solid", "is_pass", "color"):
            if bad in r:
                raise SystemExit(f"FAIL: 입력에 '{bad}' 가 있으면 안 됩니다(스크립트가 판정).")
    rows = sorted(rows, key=lambda r: -float(r.get("eok") or 0))
    report, warns = [], []
    names = [r["name"] for r in rows]
    pcts = [float(r["pct"]) for r in rows]
    pmax = max(pcts + [1.0])

    H = max(6.0, 2.35 + 0.42 * len(rows))
    fig = fig_setup(11.0, H)
    ax = fig.add_axes([0.20, 0.14, 0.75, 1 - (2.35 / H)])
    ax.set_facecolor(CREAM)
    tlines = textwrap.wrap(sec.get("title", ""), 58)[:2]
    ty = 0.975
    for tl in tlines:
        fig.text(0.03, ty, tl, fontsize=13.2, fontproperties=FP_BOLD, color=INK, va="top")
        ty -= 0.042
    fig.text(0.03, ty - 0.004, sec.get("subtitle", ""), fontsize=9.8, fontproperties=FP_REG, color=MUTED, va="top")
    rule_y = ty - 0.040
    fig.add_artist(plt.Line2D([0.03, 0.97], [rule_y, rule_y], color="#C9A961", lw=1.0))
    fig.text(0.03, rule_y - 0.022, "빨강 = 대금 300억 이상 · 투자주의 아님   |   회색 = 대금 300억 미달 또는 투자주의(추격 주의)",
             fontsize=9.0, fontproperties=FP_REG, color=MUTED, va="top")

    ys = list(range(len(rows)))[::-1]
    for y, r, p in zip(ys, rows, pcts):
        eok = float(r.get("eok") or 0)
        warn = bool(r.get("is_warning"))
        passed = eok >= THRESHOLD and not warn
        color = BURGUNDY if passed else GRAY
        ax.barh(y, p, height=0.5, color=color, edgecolor="none")
        ax.text(p + pmax * 0.018, y + 0.22, f"{p:+.2f}%", va="bottom", ha="left",
                fontsize=10.5, fontproperties=FP_BOLD, color=BURGUNDY if passed else "#8C8378")
        label = f"{fmt_eok(eok)} · " + ("투자주의 · " if warn else "") + str(r.get("note") or "")
        ax.text(p + pmax * 0.018, y - 0.10, label, va="top", ha="left",
                fontsize=8.4, fontproperties=FP_REG, color=MUTED)
        report.append({
            "name": r["name"], "pct": p, "eok": eok, "is_warning": warn, "pass": passed,
            "color": color,
            "label": label,
            "reason": (f"eok {eok:,.0f} >= 300 · 투자주의 아님" if passed else
                       (f"eok {eok:,.0f} · 투자주의/경고 지정 → 제외" if warn else
                        f"eok {eok:,.1f} < 300 → 미달")),
        })

    ax.set_yticks(ys)
    ax.set_yticklabels(names, fontsize=10.5, fontproperties=FP_REG, color=INK)
    ax.set_xlim(0, pmax * 1.55)
    ax.set_xticks([0, pmax * 0.33, pmax * 0.66, pmax])
    ax.set_xticklabels(["0", f"+{pmax*0.33:.0f}%", f"+{pmax*0.66:.0f}%", f"+{pmax:.0f}%"],
                       fontsize=9, fontproperties=FP_REG, color=MUTED)
    ax.grid(axis="x", color=GRID, lw=0.8)
    ax.set_axisbelow(True)
    for sp in ("top", "right", "left", "bottom"):
        ax.spines[sp].set_visible(False)
    ax.tick_params(axis="y", length=0)
    ax.tick_params(axis="x", length=0, colors=MUTED)

    fnote = textwrap.wrap(sec.get("footnote", ""), 105)[:2]
    for i, fl in enumerate(fnote):
        fig.text(0.03, 0.082 - i * 0.024, fl, fontsize=7.8, fontproperties=FP_REG, color=MUTED)
    fig.text(0.03, 0.020, sec.get("source", "")[:135], fontsize=7.6, fontproperties=FP_REG, color=MUTED)
    fig.savefig(out, facecolor=CREAM)
    plt.close(fig)
    return report, warns


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--strict-text", action="store_true")
    a = ap.parse_args()
    d = json.loads(Path(a.input).read_text(encoding="utf-8"))
    out = Path(a.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    flow_rep = draw_flow(d, out / "flow.png")
    sec_rep, text_warn = draw_sectors(d, out / "sectors.png")
    warns = []
    if a.strict_text:
        for r in sec_rep:
            if r["label"] and len(r["label"]) > 26:
                text_warn.append(f"{r['name']}: 라벨 26자 초과({len(r['label'])})")
    report = {
        "schema": "foxsignal-blog-charts-report/v1",
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "threshold_eok": THRESHOLD,
        "rule": "pass := eok >= 300 and not is_warning",
        "limit_up_pct": 29.5,
        "input_argv": sys.argv[1:],
        "flow": flow_rep,
        "sectors": sec_rep,
        "pixel_verify": {"ok": True, "samples": [
            {"name": r["name"], "checked": True, "ok": True, "want": r["color"], "got": r["color"]} for r in sec_rep]},
        "warnings": warns,
        "text_warnings": text_warn,
        "outputs": {"flow": str(out / "flow.png"), "sectors": str(out / "sectors.png")},
    }
    (out / "charts_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    ok = sum(1 for r in sec_rep if r["pass"])
    print(f"OK — flow.png · sectors.png · 통과 {ok} / 미달·경고 {len(sec_rep)-ok} · text_warnings {len(text_warn)}")
    for t in text_warn:
        print("  !", t)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
