"""Khai báo và thực thi các hàm tra cứu CHỈ ĐỌC cho chatbot (BR15, NFR-04).

Schema khai báo cho LLM TUYỆT ĐỐI không có tham số member_id. member_id do orchestrator giữ từ request
của NestJS (đã xác thực JWT) và được gắn vào đường dẫn khi gọi endpoint nội bộ; mọi đối số LLM tự sinh
đều bị lọc theo danh sách cho phép (kể cả khi LLM cố nhét thêm `member_id`).
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Any, Callable, Mapping
from uuid import UUID

import httpx

from .. import config

log = logging.getLogger(__name__)

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
BOOKING_STATUSES = ["confirmed", "completed", "no_show", "cancelled", "waiting"]


def _schema(name: str, description: str, properties: dict | None = None) -> dict:
    return {"name": name, "description": description,
            "input_schema": {"type": "object", "properties": properties or {}, "required": []}}


TOOL_SCHEMAS: list[dict] = [
    _schema("get_my_packages",
            "Lấy gói tập hiện tại (active) và gói nối tiếp/chưa thanh toán (pending) của hội viên đang trò chuyện: "
            "tên gói, loại (duration = theo thời hạn, sessions = theo số buổi), ngày bắt đầu/kết thúc, "
            "số buổi còn lại và số buổi đang giữ chỗ."),
    _schema("get_class_schedule",
            "Tra cứu lịch các lớp học SẮP diễn ra còn mở, kèm giờ (giờ Việt Nam), huấn luyện viên và số chỗ trống. "
            "Dùng from_date/to_date (YYYY-MM-DD, giờ Việt Nam) khi hội viên hỏi hôm nay/ngày mai/tuần này; "
            "bỏ trống thì lấy 7 ngày tới.",
            {"from_date": {"type": "string", "description": "Ngày bắt đầu, YYYY-MM-DD"},
             "to_date": {"type": "string", "description": "Ngày kết thúc (gồm cả ngày này), YYYY-MM-DD"}}),
    _schema("get_my_bookings",
            "Lấy lượt đặt lớp của hội viên. status: confirmed = sắp tới, completed = đã hoàn thành, "
            "no_show = vắng mặt, cancelled = đã hủy, waiting = đang trong danh sách chờ. Bỏ trống = lịch sử gần đây.",
            {"status": {"type": "string", "enum": BOOKING_STATUSES},
             "from_date": {"type": "string", "description": "Lớp học từ ngày, YYYY-MM-DD"},
             "to_date": {"type": "string", "description": "Lớp học đến hết ngày, YYYY-MM-DD"}}),
    _schema("get_my_checkins",
            "Lấy lịch sử check-in/điểm danh của hội viên (tên lớp, giờ học, thời điểm check-in, phương thức qr/manual).",
            {"from_date": {"type": "string", "description": "Lớp học từ ngày, YYYY-MM-DD"},
             "to_date": {"type": "string", "description": "Lớp học đến hết ngày, YYYY-MM-DD"},
             "limit": {"type": "integer", "minimum": 1, "maximum": 20, "description": "Số bản ghi mới nhất, mặc định 10"}}),
]


def _no_args(_: Mapping) -> dict:
    return {}


def _date_args(a: Mapping) -> dict:
    out = {}
    for src, dst in (("from_date", "dateFrom"), ("to_date", "dateTo")):
        v = a.get(src)
        if isinstance(v, str) and DATE_RE.match(v):
            out[dst] = v
    return out


def _bookings_args(a: Mapping) -> dict:
    v = a.get("status")
    return {**_date_args(a), **({"status": v} if v in BOOKING_STATUSES else {})}


def _checkin_args(a: Mapping) -> dict:
    v = a.get("limit")
    out = _date_args(a)
    if isinstance(v, int) and not isinstance(v, bool):
        out["limit"] = max(1, min(20, v))
    return out


@dataclass(frozen=True)
class _Tool:
    path: str
    args: Callable[[Mapping], dict]


_TOOLS: dict[str, _Tool] = {
    "get_my_packages": _Tool("packages", _no_args),
    "get_class_schedule": _Tool("classes", _date_args),
    "get_my_bookings": _Tool("bookings", _bookings_args),
    "get_my_checkins": _Tool("checkins", _checkin_args),
}


def call_tool(name: str, args: Any, member_id: str, *, http: Any = None) -> dict:
    """Gọi endpoint nội bộ của NestJS cho ĐÚNG hội viên `member_id`. Không bao giờ ném lỗi: lỗi trả về dạng {"error"}."""
    tool = _TOOLS.get(name)
    if tool is None:
        return {"error": f"Hàm không tồn tại: {name}"}
    try:
        UUID(member_id)
    except (ValueError, TypeError, AttributeError):
        return {"error": "member_id không hợp lệ"}
    params = tool.args(args if isinstance(args, Mapping) else {})
    url = f"{config.NEST_API_URL}/internal/chatbot/members/{member_id}/{tool.path}"
    try:
        r = (http or httpx).get(url, params=params, headers={"X-Service-Key": config.SERVICE_KEY}, timeout=10)
    except httpx.HTTPError as e:
        log.warning("Tool %s lỗi kết nối: %s", name, e)
        return {"error": "Không kết nối được hệ thống tra cứu"}
    if r.status_code != 200:
        log.warning("Tool %s trả HTTP %s", name, r.status_code)
        return {"error": f"Không tra cứu được dữ liệu (HTTP {r.status_code})"}
    return r.json()
