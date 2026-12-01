"""Dựng đặc trưng no-show cho MỘT lượt đặt tại thời điểm dự đoán t (hàm thuần, không đụng DB).

Nguyên tắc chống rò rỉ dữ liệu (NFR-09): mọi đặc trưng chỉ dùng sự kiện xảy ra TRƯỚC t.
  - nhãn của lượt đặt cũ chỉ dùng khi lớp đó đã kết thúc trước t;
  - check-in chỉ tính khi checked_in_at < t;
  - hủy chỉ tính khi cancelled_at < t.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Mapping, Optional, Sequence

VN_TZ = timezone(timedelta(hours=7))

RECENT_K = 10               # k lượt đặt gần nhất cho no_show_rate_recent
COLD_START_MIN = 3          # < 3 lượt đặt trước đó => cold-start
CANCEL_WINDOW_DAYS = 30
MAX_DAYS_SINCE_CHECKIN = 90.0

NUMERIC_FEATURES = [
    "no_show_rate_recent",
    "cancellation_rate_30d",
    "days_since_last_checkin",
    "sessions_remaining_ratio",
    "membership_tenure_days",
]
FLAG_FEATURES = ["is_cold_start"]
CATEGORICAL_FEATURES = ["day_of_week", "time_slot"]
FEATURE_COLUMNS = NUMERIC_FEATURES + FLAG_FEATURES + CATEGORICAL_FEATURES


@dataclass(frozen=True)
class PastBooking:
    created_at: datetime
    class_start: datetime
    class_end: datetime
    status: str  # confirmed | cancelled | completed | no_show
    cancelled_at: Optional[datetime] = None
    checked_in_at: Optional[datetime] = None
    class_cancelled: bool = False  # lớp bị Quản lý hủy: không phải lỗi của hội viên
    member_package_id: Optional[str] = None
    booking_id: Optional[str] = None


@dataclass(frozen=True)
class PackageInfo:
    id: str
    type: str  # 'duration' | 'sessions'
    total_sessions: Optional[int] = None
    duration_days: Optional[int] = None
    end_date: Optional[date] = None


@dataclass
class MemberData:
    member_id: str
    join_date: date
    bookings: list[PastBooking] = field(default_factory=list)
    packages: dict[str, PackageInfo] = field(default_factory=dict)


def _clip(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def sessions_remaining_ratio(pkg: Optional[PackageInfo], history: Sequence[PastBooking], t: datetime) -> float:
    """Số buổi (hoặc số ngày) còn lại / tổng, TẠI thời điểm t.
    Số buổi đã dùng suy ra từ check-in (không đọc giá trị hiện tại của gói) để không rò rỉ."""
    if pkg is None:
        return 1.0
    if pkg.type == "sessions":
        total = pkg.total_sessions or 0
        if total <= 0:
            return 1.0
        used = sum(
            1 for h in history
            if h.member_package_id == pkg.id and h.checked_in_at is not None and h.checked_in_at < t
        )
        return _clip((total - used) / total, 0.0, 1.0)
    if pkg.end_date is None or not pkg.duration_days:
        return 1.0
    days_left = (pkg.end_date - t.astimezone(VN_TZ).date()).days
    return _clip(days_left / pkg.duration_days, 0.0, 1.0)


def time_slot(local_hour: int) -> str:
    if local_hour < 12:
        return "morning"
    if local_hour < 17:
        return "afternoon"
    return "evening"


def compute_features(
    *,
    class_start: datetime,
    t: datetime,
    join_date: date,
    history: Sequence[PastBooking],
    sessions_ratio: float,
) -> dict:
    """`history` = các lượt đặt KHÁC của hội viên (không gồm lượt đang chấm)."""
    known = sorted(
        (h for h in history
         if h.status in ("completed", "no_show") and not h.class_cancelled and h.class_end < t),
        key=lambda h: h.class_start, reverse=True,
    )
    n_prior = len(known)
    cold = n_prior < COLD_START_MIN
    recent = known[:RECENT_K]
    no_show_rate = 0.0 if cold or not recent else sum(h.status == "no_show" for h in recent) / len(recent)

    window = [h for h in history
              if t - timedelta(days=CANCEL_WINDOW_DAYS) <= h.created_at < t and not h.class_cancelled]
    cancelled = sum(1 for h in window
                    if h.status == "cancelled" and h.cancelled_at is not None and h.cancelled_at < t)
    cancel_rate = cancelled / len(window) if window else 0.0

    checkins = [h.checked_in_at for h in history if h.checked_in_at is not None and h.checked_in_at < t]
    if checkins:
        days_since = _clip((class_start - max(checkins)).total_seconds() / 86400.0, 0.0, MAX_DAYS_SINCE_CHECKIN)
    else:
        days_since = MAX_DAYS_SINCE_CHECKIN

    local = class_start.astimezone(VN_TZ)
    tenure = max((t.astimezone(VN_TZ).date() - join_date).days, 0)
    return {
        "no_show_rate_recent": no_show_rate,
        "cancellation_rate_30d": cancel_rate,
        "days_since_last_checkin": days_since,
        "sessions_remaining_ratio": sessions_ratio,
        "membership_tenure_days": tenure,
        "is_cold_start": int(cold),
        "day_of_week": str(local.weekday()),  # 0 = thứ hai
        "time_slot": time_slot(local.hour),
        "prior_bookings": n_prior,  # không thuộc FEATURE_COLUMNS, chỉ để ghi MemberFeatures
    }
