import json
import threading
import time
from types import SimpleNamespace as NS

from google.genai import errors

from app.chatbot import orchestrator, tools
from app.chatbot.llm import DEFAULT_MODEL_CHAIN, GeminiLLM, LLMUnavailable, ToolCall, Turn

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


class FakeModels:
    def __init__(self, outcomes):
        self.outcomes = {name: list(results) for name, results in outcomes.items()}
        self.calls = []
        self.before_return = None
        self.call_started = threading.Event()

    def generate_content(self, *, model, contents, config):
        self.calls.append({"model": model, "contents": contents, "config": config})
        self.call_started.set()
        if self.before_return:
            self.before_return.wait(timeout=2)
        outcome = self.outcomes[model].pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return NS(
            text=outcome,
            function_calls=None,
            candidates=[NS(content=NS(role="model", parts=[]))],
        )


class FakeGenAIClient:
    def __init__(self, outcomes):
        self.models = FakeModels(outcomes)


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
    out = orchestrator.run_chat(ME, "help me", [], llm=llm, executor=lambda *a: (_ for _ in ()).throw(RuntimeError("x")))
    assert out.reply == orchestrator.FALLBACK and len(out.tools_used) == orchestrator.MAX_TOOL_ROUNDS + 1


def test_llm_failure_becomes_unavailable():
    class Boom(FakeLLM):
        def generate(self, contents, system):
            raise LLMUnavailable("timeout")

    try:
        orchestrator.run_chat(ME, "Tôi đã đặt lớp nào?", [], llm=Boom([]))
        assert False
    except orchestrator.LLMUnavailable:
        pass


def test_greeting_fast_path_does_not_call_llm():
    class Boom:
        def to_contents(self, msgs):
            raise AssertionError("greeting must not use the LLM")

    result = orchestrator.run_chat(ME, "  XIN CHÀO!  ", llm=Boom())
    assert result.tools_used == []
    assert "Chào bạn" in result.reply


def test_configured_faq_fast_path(monkeypatch):
    monkeypatch.setattr(orchestrator.config, "CHATBOT_FAQ_JSON", '{"giờ mở cửa": "Mở cửa từ 6 giờ."}')

    class Boom:
        def to_contents(self, msgs):
            raise AssertionError("configured FAQ must not use the LLM")

    result = orchestrator.run_chat(ME, "Cho mình hỏi GIỜ   MỞ CỬA?", llm=Boom())
    assert result.reply == "Mở cửa từ 6 giờ."


def test_gemini_falls_back_after_primary_503_and_cools_model():
    primary = DEFAULT_MODEL_CHAIN[0]
    fallback = DEFAULT_MODEL_CHAIN[1]
    client = FakeGenAIClient({
        primary: [
            errors.APIError(503, {"error": {"status": "UNAVAILABLE"}}),
            errors.APIError(503, {"error": {"status": "UNAVAILABLE"}}),
        ],
        fallback: ["đã phản hồi", "fallback lần nữa"],
    })
    sleeps = []
    llm = GeminiLLM(
        api_key="test-key",
        model_chain=[primary, fallback],
        client=client,
        timeout_ms=1000,
        total_timeout_seconds=10,
        sleep=sleeps.append,
        jitter=lambda low, high: low,
    )
    contents = llm.to_contents([{"role": "user", "content": "lịch đặt"}])

    with llm.request_scope():
        assert llm.generate(contents, "system").text == "đã phản hồi"
        assert llm.generate(llm.to_contents([{"role": "user", "content": "lịch đặt 2"}]), "system").text == "fallback lần nữa"

    assert [call["model"] for call in client.models.calls] == [primary, primary, fallback, fallback]
    assert sleeps == [0.4]


def test_gemini_does_not_retry_429_and_skips_cooled_model():
    primary = DEFAULT_MODEL_CHAIN[0]
    fallback = DEFAULT_MODEL_CHAIN[1]
    client = FakeGenAIClient({
        primary: [errors.APIError(429, {"error": {"status": "RESOURCE_EXHAUSTED"}})],
        fallback: ["first fallback", "second fallback"],
    })
    sleeps = []
    llm = GeminiLLM(
        api_key="test-key",
        model_chain=[primary, fallback],
        client=client,
        timeout_ms=1000,
        total_timeout_seconds=10,
        sleep=sleeps.append,
    )
    with llm.request_scope():
        assert llm.generate(llm.to_contents([{"role": "user", "content": "question one"}]), "system").text == "first fallback"
        assert llm.generate(llm.to_contents([{"role": "user", "content": "question two"}]), "system").text == "second fallback"

    assert [call["model"] for call in client.models.calls] == [primary, fallback, fallback]
    assert sleeps == []


def test_hydrogen_uses_low_thinking_level():
    client = FakeGenAIClient({"gemini-4-hydrogen": ["reply"]})
    llm = GeminiLLM(api_key="test-key", model="gemini-4-hydrogen", client=client, timeout_ms=1000)
    contents = llm.to_contents([{"role": "user", "content": "question"}])

    llm.generate(contents, "system")

    sent_config = client.models.calls[0]["config"]
    assert sent_config.thinking_config.thinking_level.value == "LOW"
    assert sent_config.max_output_tokens == 1024


def test_gemini_timeout_clamps_to_google_minimum(monkeypatch):
    model = DEFAULT_MODEL_CHAIN[0]
    captured = {}

    def create_client(**kwargs):
        captured.update(kwargs)
        return FakeGenAIClient({model: []})

    monkeypatch.setattr("app.chatbot.llm.config.GEMINI_TIMEOUT_MS", 6500)
    monkeypatch.setattr("app.chatbot.llm.genai.Client", create_client)
    llm = GeminiLLM(api_key="test-key", model_chain=[model])

    assert llm.timeout_ms == 10_000
    assert captured["http_options"].timeout == 10_000


def test_custom_chain_rejects_unverified_or_non_free_models():
    try:
        GeminiLLM(api_key="test-key", model_chain=["gemma-4-31b-it"], client=FakeGenAIClient({}))
        assert False
    except ValueError as exc:
        assert "verified Gemini Developer API Free Tier models" in str(exc)


def test_gemini_text_response_cache():
    model = DEFAULT_MODEL_CHAIN[0]
    client = FakeGenAIClient({model: ["cached answer"]})
    llm = GeminiLLM(api_key="test-key", model_chain=[model], client=client, timeout_ms=1000)
    contents = llm.to_contents([{"role": "user", "content": "  Xin chào   bạn! "}])

    first = llm.generate(contents, "system")
    second = llm.generate(
        llm.to_contents([{"role": "user", "content": "xin chào bạn"}]),
        "SYSTEM",
    )

    assert first.text == second.text == "cached answer"
    assert len(client.models.calls) == 1


def test_gemini_coalesces_identical_inflight_requests():
    model = DEFAULT_MODEL_CHAIN[0]
    client = FakeGenAIClient({model: ["one response"]})
    gate = threading.Event()
    client.models.before_return = gate
    llm = GeminiLLM(
        api_key="test-key",
        model_chain=[model],
        client=client,
        timeout_ms=1000,
        cache_ttl_seconds=0,
    )
    contents = llm.to_contents([{"role": "user", "content": "same request"}])
    results = []
    first = threading.Thread(target=lambda: results.append(llm.generate(contents, "system")))
    second = threading.Thread(target=lambda: results.append(llm.generate(contents, "system")))

    first.start()
    assert client.models.call_started.wait(timeout=1)
    second.start()
    time.sleep(0.02)
    gate.set()
    first.join(timeout=2)
    second.join(timeout=2)

    assert not first.is_alive() and not second.is_alive()
    assert len(client.models.calls) == 1
    assert [result.text for result in results] == ["one response", "one response"]


def test_build_messages_alternates_and_starts_with_user():
    hist = [{"role": "assistant", "content": "a0"}, {"role": "user", "content": "u1"},
            {"role": "user", "content": "u2"}, {"role": "assistant", "content": "a1"}]
    m = orchestrator.build_messages(hist, "câu mới")
    assert [x["role"] for x in m] == ["user", "assistant", "user"] and m[0]["content"] == "u1\nu2"
