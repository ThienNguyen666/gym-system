from dataclasses import replace
from datetime import date, datetime, timedelta, timezone

from app.noshow import features as F
from app.noshow import rule_based

UTC = timezone.utc
T = datetime(2026, 3, 10, 0, 0, tzinfo=UTC)
CLS = T + timedelta(days=1)


def pb(days_ago, status, **kw):
    start = T - timedelta(days=days_ago)
    return F.PastBooking(created_at=start - timedelta(days=1), class_start=start, class_end=start + timedelta(hours=1),
                         status=status, **kw)


def feats(history, ratio=1.0):
    return F.compute_features(class_start=CLS, t=T, join_date=date(2026, 1, 1), history=history, sessions_ratio=ratio)


def test_cold_start_when_fewer_than_3_prior():
    f = feats([pb(5, "no_show"), pb(6, "completed")])
    assert f["is_cold_start"] == 1 and f["no_show_rate_recent"] == 0.0
    assert rule_based.score(f) == rule_based.DEFAULT_PARAMS.cold_start_score


def test_no_show_rate_over_recent_10():
    hist = [pb(i + 1, "no_show" if i < 2 else "completed") for i in range(12)]
    f = feats(hist)
    assert f["is_cold_start"] == 0 and f["no_show_rate_recent"] == 0.2  # 2/10 gần nhất


def test_no_leakage_from_future_events():
    base = [pb(i + 1, "completed", checked_in_at=T - timedelta(days=i + 1)) for i in range(5)]
    f0 = feats(base)
    future = [
        replace(pb(-3, "no_show")),                                   # lớp diễn ra sau t
        replace(pb(0.01, "no_show")),                                 # lớp còn đang diễn ra tại t (kết thúc sau t)
        replace(pb(0.01, "completed", checked_in_at=T + timedelta(minutes=5))),  # check-in sau t
        replace(pb(2, "cancelled", cancelled_at=T + timedelta(hours=1))),   # hủy sau t
    ]
    # các lượt trên không được ảnh hưởng đến nhãn/check-in/hủy đã biết tại t
    f1 = feats(base + future)
    for k in ("no_show_rate_recent", "days_since_last_checkin", "is_cold_start"):
        assert f0[k] == f1[k]
    assert f1["cancellation_rate_30d"] == 0.0


def test_cancellation_rate_excludes_class_cancelled():
    hist = [pb(2, "cancelled", cancelled_at=T - timedelta(days=2)),
            pb(3, "cancelled", cancelled_at=T - timedelta(days=3), class_cancelled=True),
            pb(4, "completed")]
    assert feats(hist)["cancellation_rate_30d"] == 0.5  # 1 hủy / 2 lượt (lớp bị hủy không tính)


def test_days_since_checkin_capped_and_default():
    assert feats([])["days_since_last_checkin"] == 90.0
    old = [pb(200, "completed", checked_in_at=T - timedelta(days=200))]
    assert feats(old)["days_since_last_checkin"] == 90.0


def test_sessions_ratio_uses_checkins_before_t():
    pkg = F.PackageInfo("p1", "sessions", total_sessions=10)
    hist = [pb(i + 1, "completed", member_package_id="p1", checked_in_at=T - timedelta(days=i + 1)) for i in range(9)]
    hist.append(pb(-1, "completed", member_package_id="p1", checked_in_at=T + timedelta(hours=5)))  # sau t
    assert abs(F.sessions_remaining_ratio(pkg, hist, T) - 0.1) < 1e-9


def test_rule_score_range_and_weights():
    f = dict(is_cold_start=0, no_show_rate_recent=1.0, cancellation_rate_30d=1.0,
             days_since_last_checkin=90, sessions_remaining_ratio=0.0)
    assert abs(rule_based.score(f) - 1.0) < 1e-9
    f.update(no_show_rate_recent=0.5, cancellation_rate_30d=0, days_since_last_checkin=15, sessions_remaining_ratio=0.5)
    assert abs(rule_based.score(f) - (0.4 * 0.5 + 0.2 * 0.5)) < 1e-9
