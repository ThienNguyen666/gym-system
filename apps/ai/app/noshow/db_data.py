"""Nạp lịch sử thật từ PostgreSQL (dùng cho scoring và huấn luyện từ dữ liệu vận hành)."""
from __future__ import annotations

from typing import Iterable, Optional

import pandas as pd

from .. import db
from . import dataset
from .features import MemberData, PackageInfo, PastBooking

_BOOKING_SQL = """
SELECT b.id::text AS booking_id, b.member_id::text AS member_id, b.created_at, b.cancelled_at, b.status::text AS status,
       b.member_package_id::text AS member_package_id,
       c.start_time, c.end_time, (c.status = 'cancelled') AS class_cancelled,
       ci.checked_in_at
FROM "Bookings" b
JOIN "GymClasses" c ON c.id = b.class_id
LEFT JOIN "CheckIns" ci ON ci.booking_id = b.id
"""

_PACKAGE_SQL = """
SELECT mp.id::text AS id, p.type::text AS type, p.total_sessions, p.duration_days, mp.end_date
FROM "MemberPackages" mp JOIN "Packages" p ON p.id = mp.package_id
"""


def _booking(r: dict) -> PastBooking:
    return PastBooking(
        created_at=r["created_at"], class_start=r["start_time"], class_end=r["end_time"], status=r["status"],
        cancelled_at=r["cancelled_at"], checked_in_at=r["checked_in_at"], class_cancelled=r["class_cancelled"],
        member_package_id=r["member_package_id"], booking_id=r["booking_id"])


def _package(r: dict) -> PackageInfo:
    return PackageInfo(r["id"], r["type"], r["total_sessions"], r["duration_days"], r["end_date"])


def load_member(conn, member_id: str) -> Optional[MemberData]:
    prof = conn.execute('SELECT join_date FROM "MemberProfiles" WHERE user_id = %s', (member_id,)).fetchone()
    if prof is None:
        return None
    m = MemberData(member_id=member_id, join_date=prof["join_date"])
    m.bookings = [_booking(r) for r in conn.execute(_BOOKING_SQL + " WHERE b.member_id = %s", (member_id,))]
    pkg_ids = sorted({b.member_package_id for b in m.bookings if b.member_package_id})
    if pkg_ids:
        for r in conn.execute(_PACKAGE_SQL + " WHERE mp.id = ANY(%s::uuid[])", (pkg_ids,)):
            m.packages[r["id"]] = _package(r)
    return m


def load_all_members(conn) -> Iterable[MemberData]:
    members = {r["user_id"]: MemberData(str(r["user_id"]), r["join_date"])
               for r in conn.execute('SELECT user_id::text AS user_id, join_date FROM "MemberProfiles"')}
    for r in conn.execute(_BOOKING_SQL):
        if r["member_id"] in members:
            members[r["member_id"]].bookings.append(_booking(r))
    packages = {r["id"]: _package(r) for r in conn.execute(_PACKAGE_SQL)}
    for m in members.values():
        for b in m.bookings:
            if b.member_package_id in packages:
                m.packages[b.member_package_id] = packages[b.member_package_id]
    return members.values()


def load_training_frame() -> pd.DataFrame:
    with db.connect() as conn:
        return dataset.build_dataset(load_all_members(conn))
