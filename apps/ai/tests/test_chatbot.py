import json
from types import SimpleNamespace as NS

from app.chatbot import orchestrator, tools
from app.chatbot.llm import LLMUnavailable, ToolCall, Turn

ME = "11111111-1111-4111-8111-111111111111"
OTHER = "22222222-2222-4222-8222-222222222222"


class FakeLLM:
    def __init__(self, turns):
        self.turns, self.seen = list(turns), []

    def to_contents(self, msgs):
        return list(msgs)

    def generate(self, contents, system):
        self.seen.append(list(contents))
        return self.turns.pop(0)

    def tool_results(self, turn, outputs):
        return [{"tool_results": outputs}]


class FakeHttp:
    def __init__(self, status=200, body=None):
        self.status, self.body, self.last = status, body or {"items": []}, None

    def get(self, url, params=None, headers=None, timeout=None):
        self.last = {"url": url, "params": params, "headers": headers}
        return NS(status_code=self.status, json=lambda: self.body)


def test_schemas_never_expose_member_id():
    dumped = json.dumps(tools.TOOL_SCHEMAS).lower()
    assert "member" not in dumped
    assert {t["name"] for t in tools.TOOL_SCHEMAS} == set(tools._TOOLS)  # KT-56: đủ 4 hàm, không hơn


def test_call_tool_uses_authenticated_member_and_drops_llm_args():
    http = FakeHttp()
    tools.call_tool("get_my_bookings", {"member_id": OTHER, "memberId": OTHER, "status": "confirmed"}, ME, http=http)
    assert f"/members/{ME}/bookings" in http.last["url"] and OTHER not in http.last["url"]
    assert http.last["params"] == {"status": "confirmed"}  # KT-57: không đối số nào chuyển được danh tính
    assert "X-Service-Key" in http.last["headers"]


def test_call_tool_validates_args_and_errors():
    http = FakeHttp()
    tools.call_tool("get_available_classes", {"date_from": "2026-12-05'; DROP", "date_to": "2026-12-06"}, ME, http=http)
    assert http.last["params"] == {"dateTo": "2026-12-06"}
    tools.call_tool("get_my_checkin_history", {"limit": 999}, ME, http=http)
    assert http.last["params"] == {"limit": 20}
    assert "error" in tools.call_tool("delete_booking", {}, ME, http=http)  # KT-58: không có tool ghi
    assert "error" in tools.call_tool("get_my_bookings", {}, "not-a-uuid", http=http)
    assert "error" in tools.call_tool("get_my_bookings", {}, ME, http=FakeHttp(status=403))


def test_run_chat_tool_loop_keeps_member_id_out_of_llm():
    calls = []
    llm = FakeLLM([
        Turn("", [ToolCall("1", "get_my_bookings", {"member_id": OTHER, "status": "confirmed"})]),
        Turn("Bạn có 1 lớp Yoga."),
    ])
    out = orchestrator.run_chat(ME, "Tôi đặt lớp nào?", [], llm=llm,
                                executor=lambda n, a, m: calls.append((n, a, m)) or {"items": [{"classTitle": "Yoga"}]})
    assert out.reply == "Bạn có 1 lớp Yoga." and out.tools_used == ["get_my_bookings"]
    assert calls[0][2] == ME  # member_id đến từ request, không từ LLM
    assert ME not in json.dumps(llm.seen[0], default=str)  # LLM không thấy member_id
    assert any(isinstance(c, dict) and "tool_results" in c for c in llm.seen[1])


def test_run_chat_no_tool_for_greeting():
    out = orchestrator.run_chat(ME, "Xin chào", [], llm=FakeLLM([Turn("Chào bạn!")]),
                                executor=lambda *a: (_ for _ in ()).throw(AssertionError("không được gọi tool")))
    assert out.tools_used == []


def test_run_chat_tool_error_and_round_limit():
    llm = FakeLLM([Turn("", [ToolCall(f"t{i}", "get_my_bookings", {})]) for i in range(10)])
    out = orchestrator.run_chat(ME, "?", [], llm=llm, executor=lambda *a: (_ for _ in ()).throw(RuntimeError("x")))
    assert out.reply == orchestrator.FALLBACK and len(out.tools_used) == orchestrator.MAX_TOOL_ROUNDS + 1


def test_llm_failure_becomes_unavailable():
    class Boom(FakeLLM):
        def generate(self, contents, system):
            raise LLMUnavailable("timeout")

    try:
        orchestrator.run_chat(ME, "hi", [], llm=Boom([]))
        assert False
    except orchestrator.LLMUnavailable:
        pass


def test_build_messages_alternates_and_starts_with_user():
    hist = [{"role": "assistant", "content": "a0"}, {"role": "user", "content": "u1"},
            {"role": "user", "content": "u2"}, {"role": "assistant", "content": "a1"}]
    m = orchestrator.build_messages(hist, "câu mới")
    assert [x["role"] for x in m] == ["user", "assistant", "user"] and m[0]["content"] == "u1\nu2"
