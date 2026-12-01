"""Huấn luyện mô hình hồi quy logistic và lưu artifact để dịch vụ nạp.

  python -m app.noshow.train --source sim            # dữ liệu mô phỏng (mặc định)
  python -m app.noshow.train --source db             # lịch sử thật trong PostgreSQL

C chọn trên tập kiểm định; mô hình cuối fit lại trên train+valid. Số liệu đánh giá trên tập
kiểm tra được ghi kèm artifact (meta) để truy vết.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone

import pandas as pd

from . import dataset, evaluate, model, simulate
from .features import FEATURE_COLUMNS


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", choices=["sim", "db"], default="sim")
    ap.add_argument("--members", type=int, default=300)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()

    if a.source == "sim":
        df = dataset.build_dataset(simulate.simulate(a.members, seed=a.seed))
    else:
        from . import db_data
        df = db_data.load_training_frame()
    if len(df) < 200 or df["y"].nunique() < 2:
        raise SystemExit(f"Dữ liệu chưa đủ để huấn luyện (n={len(df)}, no-show={int(df['y'].sum())})")

    train, valid, test = dataset.time_split(df)
    c = evaluate.select_c(train, valid)
    report = evaluate.run(df, B=300, seed=a.seed)
    full = pd.concat([train, valid])
    pipe = model.build_pipeline(c, a.seed).fit(full[FEATURE_COLUMNS], full["y"])
    now = datetime.now(timezone.utc)
    version = f"logreg-{a.source}-{now:%Y%m%d%H%M}"
    model.save(pipe, version=version, trained_at=now.isoformat(),
               meta={"source": a.source, "seed": a.seed, "C": c, "n": len(df), "eval": report})
    print(f"Đã lưu mô hình {version} (C={c}, n={len(df)}) -> {model.config.MODEL_PATH}")
    print(f"PR-AUC test: logistic={report['logistic']['pr_auc']:.3f}  luật={report['rule_based']['pr_auc']:.3f}")


if __name__ == "__main__":
    main()
