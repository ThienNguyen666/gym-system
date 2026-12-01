"""Chấm điểm lượt đặt đang xác nhận bằng cả hai giải pháp và ghi NoShowPredictions (FR-32).

Mỗi lần chấm thêm 2 dòng mới (không sửa/xóa dòng cũ, BR11); phía NestJS luôn đọc dòng mới nhất.
Không có điểm nào được dùng để từ chối đặt lớp (BR12).
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Optional, Sequence

from . import db_data, model as model_mod, rule_based
from .features import compute_features, sessions_remaining_ratio

log = logging.getLogger(__name__)

_INSERT_PRED = """
INSERT INTO "NoShowPredictions" (booking_id, approach, risk_score, is_cold_start, model_version, scored_at)
VALUES (%s, %s, %s, %s, %s, %s)
"""

_UPSERT_FEATURES = """
INSERT INTO "MemberFeatures" (member_id, no_show_rate_recent, cancellation_rate_30d, days_since_last_checkin,
                              sessions_remaining_ratio, membership_tenure_days, prior_bookings, computed_at)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
ON CONFLICT (member_id) DO UPDATE SET
  no_show_rate_recent = EXCLUDED.no_show_rate_recent,
  cancellation_rate_30d = EXCLUDED.cancellation_rate_30d,
  days_since_last_checkin = EXCLUDED.days_since_last_checkin,
  sessions_remaining_ratio = EXCLUDED.sessions_remaining_ratio,
  membership_tenure_days = EXCLUDED.membership_tenure_days,
  prior_bookings = EXCLUDED.prior_bookings,
  computed_at = EXCLUDED.computed_at
"""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def score_member(conn, member_id: str, *, booking_ids: Optional[Sequence[str]] = None,
                 only_unscored: bool = False, t: Optional[datetime] = None) -> int:
    """Chấm các lượt đặt confirmed của lớp chưa bắt đầu của một hội viên. Trả số lượt đã chấm."""
    t = t or _now()
    data = db_data.load_member(conn, member_id)
    if data is None:
        return 0
    todo = [b for b in data.bookings if b.status == "confirmed" and b.class_start > t]
    if booking_ids is not None:
        wanted = set(booking_ids)
        todo = [b for b in todo if b.booking_id in wanted]
    if only_unscored and todo:
        scored = {r["booking_id"] for r in conn.execute(
            'SELECT DISTINCT booking_id::text AS booking_id FROM "NoShowPredictions" WHERE booking_id = ANY(%s::uuid[])',
            ([b.booking_id for b in todo],))}
        todo = [b for b in todo if b.booking_id not in scored]
    if not todo:
        return 0

    mdl = model_mod.get_model()
    with conn.transaction():
        for b in todo:
            history = [h for h in data.bookings if h.booking_id != b.booking_id]
            ratio = sessions_remaining_ratio(data.packages.get(b.member_package_id), history, t)
            f = compute_features(class_start=b.class_start, t=t, join_date=data.join_date,
                                 history=history, sessions_ratio=ratio)
            cold = bool(f["is_cold_start"])
            conn.execute(_INSERT_PRED, (b.booking_id, "rule_based", rule_based.score(f), cold, "rule-v1", t))
            if mdl is not None:
                conn.execute(_INSERT_PRED, (b.booking_id, "learned_model", model_mod.predict(mdl, f), cold,
                                            mdl.version, t))
        # ảnh chụp đặc trưng cấp hội viên (bảng cache MemberFeatures): tính tại t, không gắn với một lớp cụ thể
        last = todo[-1]
        history = [h for h in data.bookings if h.booking_id != last.booking_id]
        snap = compute_features(class_start=t, t=t, join_date=data.join_date, history=history,
                                sessions_ratio=sessions_remaining_ratio(
                                    data.packages.get(last.member_package_id), history, t))
        conn.execute(_UPSERT_FEATURES, (member_id, snap["no_show_rate_recent"], snap["cancellation_rate_30d"],
                                        snap["days_since_last_checkin"], snap["sessions_remaining_ratio"],
                                        snap["membership_tenure_days"], snap["prior_bookings"], t))
    return len(todo)


def score_booking(conn, booking_id: str) -> int:
    row = conn.execute('SELECT member_id::text AS member_id FROM "Bookings" WHERE id = %s', (booking_id,)).fetchone()
    return score_member(conn, row["member_id"], booking_ids=[booking_id]) if row else 0


def score_class(conn, class_id: str, only_unscored: bool = True) -> int:
    rows = conn.execute(
        """SELECT member_id::text AS member_id, array_agg(id::text) AS ids FROM "Bookings"
           WHERE class_id = %s AND status = 'confirmed' GROUP BY member_id""", (class_id,)).fetchall()
    return sum(score_member(conn, r["member_id"], booking_ids=r["ids"], only_unscored=only_unscored) for r in rows)


def score_all(conn) -> dict:
    """Chấm hàng loạt mọi lượt confirmed của lớp sắp diễn ra (batch hằng đêm / Quản trị viên kích hoạt)."""
    rows = conn.execute(
        """SELECT DISTINCT b.member_id::text AS member_id FROM "Bookings" b JOIN "GymClasses" c ON c.id = b.class_id
           WHERE b.status = 'confirmed' AND c.status = 'scheduled' AND c.start_time > NOW()""").fetchall()
    total = 0
    for r in rows:
        try:
            total += score_member(conn, r["member_id"])
        except Exception:  # noqa: BLE001  lỗi của một hội viên không chặn cả batch
            log.exception("Lỗi chấm điểm hội viên %s", r["member_id"])
    mdl = model_mod.get_model()
    return {"members": len(rows), "bookings": total, "model": mdl.version if mdl else None}
