"""So sánh baseline luật, hồi quy logistic và mốc tầm thường trên cùng dữ liệu (TC2).

Chạy:  python -m app.noshow.evaluate [--members 300] [--seed 42] [--bootstrap 1000]
Mọi tham số/ngưỡng chọn trên tập kiểm định; tập kiểm tra chỉ dùng MỘT lần ở cuối.
"""
from __future__ import annotations

import argparse
import json

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score

from . import dataset, simulate
from .features import FEATURE_COLUMNS
from .model import build_pipeline
from .rule_based import DEFAULT_PARAMS, RuleParams, score as rule_score

C_GRID = [0.01, 0.1, 1.0, 10.0]


def rule_scores(df: pd.DataFrame, p: RuleParams) -> np.ndarray:
    return np.array([rule_score(r, p) for r in df[FEATURE_COLUMNS].to_dict("records")])


def best_f1_threshold(y, s) -> float:
    prec, rec, thr = precision_recall_curve(y, s)
    f1 = 2 * prec[:-1] * rec[:-1] / np.maximum(prec[:-1] + rec[:-1], 1e-12)
    return float(thr[int(np.argmax(f1))]) if len(thr) else 0.5


def metrics_at(y, s, tau: float) -> dict:
    pred = s >= tau
    tp = int(((pred == 1) & (y == 1)).sum()); fp = int(((pred == 1) & (y == 0)).sum())
    fn = int(((pred == 0) & (y == 1)).sum()); tn = int(((pred == 0) & (y == 0)).sum())
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * p * r / (p + r) if p + r else 0.0
    return {"tau": tau, "precision": p, "recall": r, "f1": f1, "tp": tp, "fp": fp, "fn": fn, "tn": tn,
            "pr_auc": float(average_precision_score(y, s)), "roc_auc": float(roc_auc_score(y, s))}


def tune_rule(valid: pd.DataFrame, seed: int = 42, draws: int = 300) -> RuleParams:
    """Siêu tham số baseline (trọng số, điểm cold-start) chỉ chỉnh trên tập kiểm định."""
    rng = np.random.default_rng(seed)
    cands = [DEFAULT_PARAMS]
    for w in rng.dirichlet(np.ones(4), size=draws):
        cands.append(RuleParams(*w, cold_start_score=float(rng.choice([0.1, 0.2, 0.3, 0.4]))))
    y = valid["y"].to_numpy()
    best = max(cands, key=lambda p: average_precision_score(y, rule_scores(valid, p)))
    s = rule_scores(valid, best)
    return RuleParams(best.w_no_show, best.w_cancel, best.w_checkin, best.w_package,
                      best.cold_start_score, best_f1_threshold(y, s))


def select_c(train: pd.DataFrame, valid: pd.DataFrame) -> float:
    best_c, best = C_GRID[0], -1.0
    for c in C_GRID:
        pipe = build_pipeline(c).fit(train[FEATURE_COLUMNS], train["y"])
        ap = average_precision_score(valid["y"], pipe.predict_proba(valid[FEATURE_COLUMNS])[:, 1])
        if ap > best:
            best_c, best = c, ap
    return best_c


def bootstrap_ci(y, s_a, s_b, B: int = 1000, seed: int = 42):
    """CI 95% (phân vị) của PR-AUC(a) - PR-AUC(b), cùng các mẫu lấy lại."""
    rng = np.random.default_rng(seed)
    n, diffs, a_s, b_s = len(y), [], [], []
    while len(diffs) < B:
        idx = rng.integers(0, n, n)
        if y[idx].sum() == 0:
            continue
        pa, pb = average_precision_score(y[idx], s_a[idx]), average_precision_score(y[idx], s_b[idx])
        a_s.append(pa); b_s.append(pb); diffs.append(pa - pb)
    q = lambda v: [float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))]  # noqa: E731
    return q(diffs), q(a_s), q(b_s)


def run(df: pd.DataFrame, B: int = 1000, seed: int = 42) -> dict:
    train, valid, test = dataset.time_split(df)
    rule_p = tune_rule(valid, seed)
    c = select_c(train, valid)
    pipe = build_pipeline(c, seed).fit(train[FEATURE_COLUMNS], train["y"])
    s_lr_v = pipe.predict_proba(valid[FEATURE_COLUMNS])[:, 1]
    tau_lr = best_f1_threshold(valid["y"].to_numpy(), s_lr_v)

    y = test["y"].to_numpy()
    s_rule = rule_scores(test, rule_p)
    s_lr = pipe.predict_proba(test[FEATURE_COLUMNS])[:, 1]
    pi_train = float(train["y"].mean())
    ci_diff, ci_lr, ci_rule = bootstrap_ci(y, s_lr, s_rule, B, seed)
    out = {
        "n": {"train": len(train), "valid": len(valid), "test": len(test)},
        "no_show_rate": {"train": pi_train, "valid": float(valid["y"].mean()), "test": float(y.mean())},
        "chosen": {"C": c, "rule": rule_p.__dict__},
        "trivial": {"pr_auc": float(y.mean()), "flag_all": {"precision": float(y.mean()), "recall": 1.0}},
        "rule_based": metrics_at(y, s_rule, rule_p.threshold),
        "logistic": metrics_at(y, s_lr, tau_lr),
        "pr_auc_ci95": {"logistic": ci_lr, "rule_based": ci_rule},
        "delta_pr_auc": {"mean": float(average_precision_score(y, s_lr) - average_precision_score(y, s_rule)),
                         "ci95": ci_diff, "tc2_logistic_better": bool(ci_diff[0] > 0)},
    }
    cold = test["is_cold_start"].to_numpy() == 1
    if cold.sum() >= 30 and 0 < y[cold].sum() < cold.sum():
        out["cold_start"] = {"n": int(cold.sum()),
                             "pr_auc_rule": float(average_precision_score(y[cold], s_rule[cold])),
                             "pr_auc_logistic": float(average_precision_score(y[cold], s_lr[cold]))}
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--members", type=int, default=300)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--bootstrap", type=int, default=1000)
    a = ap.parse_args()
    data = dataset.build_dataset(simulate.simulate(a.members, seed=a.seed))
    print(json.dumps(run(data, a.bootstrap, a.seed), indent=2, ensure_ascii=False))
