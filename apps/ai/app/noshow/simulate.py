"""Sinh dữ liệu mô phỏng (dùng khi chưa có đủ dữ liệu vận hành thật).

Quy tắc sinh KHÔNG dùng công thức của baseline luật:
  - mỗi hội viên có xu hướng no-show nền riêng (Beta, trung bình ~5%);
  - ~35% hội viên "trôi dạt": mức gắn kết giảm dần theo thời gian => đặt ít đi, hủy nhiều,
    no-show nhiều hơn (đặc trưng chỉ là chỉ báo gián tiếp của biến ẩn này);
  - hiệu ứng khung giờ (sáng sớm, cuối tuần), hiệu ứng chuỗi (vừa no-show), hiệu ứng gói sắp hết;
  - nhiễu logit N(0, 0.7) cho từng lượt đặt (phần không dự đoán được).
Tỷ lệ no-show giả định ~8-12% lượt đặt không hủy: cùng bậc với >5% tổng lượt đặt
(~8% nếu tính trên lượt không hủy) trong dữ liệu health club của Habla và Muller (2021).
Kết quả trên dữ liệu này chỉ kiểm chứng pipeline, không chứng minh hiệu quả trên hội viên thật.
"""
from __future__ import annotations

import math
import random
from datetime import date, datetime, timedelta, timezone

from .features import VN_TZ, MemberData, PackageInfo, PastBooking

UTC = timezone.utc
SLOTS = {"morning": 7, "noon": 12, "evening": 18}


def _logit(p: float) -> float:
    return math.log(p / (1 - p))


def _sigmoid(x: float) -> float:
    return 1 / (1 + math.exp(-x))


def simulate(n_members: int = 300, days: int = 180, seed: int = 42,
             start: date = date(2026, 1, 5)) -> list[MemberData]:
    rng = random.Random(seed)
    members: list[MemberData] = []
    for i in range(n_members):
        join = start + timedelta(days=rng.randint(0, days // 3))
        m = MemberData(member_id=f"sim-{i:04d}", join_date=join)
        base = min(max(rng.betavariate(1.0, 20.0), 0.005), 0.5)
        e0 = rng.uniform(0.7, 1.0)
        drifter = rng.random() < 0.35
        onset = rng.randint(30, max(31, days - 20))
        decay = rng.uniform(15, 40)
        book_rate = rng.uniform(0.15, 0.55)
        pref = rng.choice(list(SLOTS))
        sessions_type = rng.random() < 0.5
        total = rng.choice([10, 20])
        pkg_no = 0
        pkg, used, pkg_start = None, 0, join

        def new_pkg(day: date):
            nonlocal pkg_no, pkg, used, pkg_start
            pkg_no += 1
            used, pkg_start = 0, day
            pid = f"{m.member_id}-p{pkg_no}"
            if sessions_type:
                pkg = PackageInfo(pid, "sessions", total_sessions=total)
            else:
                pkg = PackageInfo(pid, "duration", duration_days=30, end_date=day + timedelta(days=30))
            m.packages[pid] = pkg

        new_pkg(join)
        last_noshow = False
        for d in range((join - start).days, days):
            day = start + timedelta(days=d)
            if not sessions_type and day >= pkg.end_date:
                new_pkg(day)
            e = e0
            if drifter and d > onset:
                e = max(0.1, e0 * math.exp(-(d - onset) / decay))
            if rng.random() > book_rate * e:
                continue
            slot = pref if rng.random() < 0.7 else rng.choice(list(SLOTS))
            hour = SLOTS[slot]
            start_t = datetime(day.year, day.month, day.day, hour, 0, tzinfo=VN_TZ).astimezone(UTC)
            end_t = start_t + timedelta(hours=1)
            lead_h = max(1.0, rng.expovariate(1 / 36.0))
            created = max(start_t - timedelta(hours=lead_h),
                          datetime(join.year, join.month, join.day, tzinfo=UTC))
            if created >= start_t:
                continue
            ratio_low = sessions_type and (total - used) / total < 0.15
            pkg_id = pkg.id

            cancel_p = 0.08 + 0.30 * (1 - e)
            if (start_t - created) > timedelta(hours=3) and rng.random() < cancel_p:
                c_at = created + (start_t - created) * rng.uniform(0.1, 0.9)
                m.bookings.append(PastBooking(created, start_t, end_t, "cancelled", cancelled_at=c_at,
                                              member_package_id=pkg_id, booking_id=f"{m.member_id}-b{len(m.bookings)}"))
                continue

            local = start_t.astimezone(VN_TZ)
            z = (_logit(base) + 1.6 * (1 - e) + (0.6 if hour == 7 else 0.0)
                 + (0.3 if local.weekday() >= 5 else 0.0) + (0.9 if last_noshow else 0.0)
                 + (0.3 if ratio_low else 0.0) + rng.gauss(0, 0.7))
            noshow = rng.random() < _sigmoid(z)
            last_noshow = noshow
            if noshow:
                m.bookings.append(PastBooking(created, start_t, end_t, "no_show", member_package_id=pkg_id,
                                              booking_id=f"{m.member_id}-b{len(m.bookings)}"))
            else:
                ci = start_t + timedelta(minutes=rng.uniform(-25, 10))
                m.bookings.append(PastBooking(created, start_t, end_t, "completed", checked_in_at=ci,
                                              member_package_id=pkg_id, booking_id=f"{m.member_id}-b{len(m.bookings)}"))
                used += 1
                if sessions_type and used >= total:
                    new_pkg(day + timedelta(days=1))
        members.append(m)
    return members
