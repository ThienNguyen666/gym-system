"""Biến lịch sử hội viên (mô phỏng hoặc từ DB) thành bảng huấn luyện/đánh giá."""
from __future__ import annotations

from datetime import timedelta
from typing import Iterable

import pandas as pd

from .features import FEATURE_COLUMNS, MemberData, compute_features, sessions_remaining_ratio

PREDICT_HOURS_BEFORE = 24  # thời điểm dự đoán t_b = max(lúc đặt, giờ học - 24h), khớp mốc nhắc N


def build_dataset(members: Iterable[MemberData]) -> pd.DataFrame:
    """Mỗi lượt đặt có kết quả (completed / no_show) là một mẫu; y = 1 nếu no-show (BR7)."""
    rows = []
    for m in members:
        for b in m.bookings:
            if b.status not in ("completed", "no_show") or b.class_cancelled:
                continue
            t_b = max(b.created_at, b.class_start - timedelta(hours=PREDICT_HOURS_BEFORE))
            history = [h for h in m.bookings if h is not b]
            ratio = sessions_remaining_ratio(m.packages.get(b.member_package_id), history, t_b)
            f = compute_features(class_start=b.class_start, t=t_b, join_date=m.join_date,
                                 history=history, sessions_ratio=ratio)
            row = {c: f[c] for c in FEATURE_COLUMNS}
            row.update(y=int(b.status == "no_show"), class_start=b.class_start, t_b=t_b, member_id=m.member_id)
            rows.append(row)
    df = pd.DataFrame(rows)
    return df.sort_values("class_start", kind="stable").reset_index(drop=True)


def time_split(df: pd.DataFrame, train: float = 0.6, valid: float = 0.2):
    """Chia TUẦN TỰ theo thời điểm diễn ra lớp (không chia ngẫu nhiên)."""
    n = len(df)
    i, j = int(n * train), int(n * (train + valid))
    return df.iloc[:i].copy(), df.iloc[i:j].copy(), df.iloc[j:].copy()
