"""Giải pháp 1: baseline dựa trên luật (điểm tuyến tính có trọng số, chuẩn hóa về [0, 1])."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping

LOW_RATIO = 0.15


@dataclass(frozen=True)
class RuleParams:
    w_no_show: float = 0.40
    w_cancel: float = 0.25
    w_checkin: float = 0.20
    w_package: float = 0.15
    cold_start_score: float = 0.30
    threshold: float = 0.50  # ngưỡng ban đầu của baseline, chỉnh trên tập kiểm định


DEFAULT_PARAMS = RuleParams()


def score(f: Mapping, p: RuleParams = DEFAULT_PARAMS) -> float:
    if f["is_cold_start"]:
        return p.cold_start_score
    s1 = f["no_show_rate_recent"]
    s2 = f["cancellation_rate_30d"]
    s3 = min(f["days_since_last_checkin"] / 30.0, 1.0)
    s4 = 1.0 if f["sessions_remaining_ratio"] < LOW_RATIO else 0.0
    raw = p.w_no_show * s1 + p.w_cancel * s2 + p.w_checkin * s3 + p.w_package * s4
    return max(0.0, min(1.0, raw))
