from __future__ import annotations
from dataclasses import dataclass, field
from typing import Any

from google import genai
from google.genai import types

from .. import config
from . import tools

MAX_OUTPUT_TOKENS = 2048  # token "thinking" cũng tính vào đây, đừng đặt quá nhỏ


class LLMUnavailable(Exception):
    """LLM không dùng được (thiếu khóa, lỗi mạng, timeout, 429...)."""


@dataclass
class ToolCall:
    id: str | None
    name: str
    args: dict


@dataclass
class Turn:
    text: str
    calls: list[ToolCall] = field(default_factory=list)
    raw: Any = None  # content gốc của model, phải gửi lại NGUYÊN VẸN ở vòng sau


class GeminiLLM:
    def __init__(self, api_key: str | None = None, model: str | None = None):
        key = api_key or config.GEMINI_API_KEY
        if not key:
            raise LLMUnavailable("Thiếu GEMINI_API_KEY")
        self.model = model or config.LLM_MODEL
        self.client = genai.Client(
            api_key=key, http_options=types.HttpOptions(timeout=int(config.LLM_TIMEOUT * 1000)))
        self.tools = [types.Tool(function_declarations=[
            types.FunctionDeclaration(
                name=t["name"], description=t["description"],
                parameters=t["input_schema"] if t["input_schema"]["properties"] else None)
            for t in tools.TOOL_SCHEMAS])]

    def to_contents(self, msgs: list[dict]) -> list:
        return [types.Content(role="user" if m["role"] == "user" else "model",
                              parts=[types.Part(text=m["content"])]) for m in msgs]

    def generate(self, contents: list, system: str) -> Turn:
        try:
            r = self.client.models.generate_content(
                model=self.model, contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=system, tools=self.tools, max_output_tokens=MAX_OUTPUT_TOKENS,
                    automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True)))
        except Exception as e:  # noqa: BLE001
            raise LLMUnavailable(str(e)) from e
        calls = [ToolCall(fc.id, fc.name, dict(fc.args or {})) for fc in (r.function_calls or [])]
        raw = r.candidates[0].content if r.candidates else None
        return Turn(text="" if calls else (r.text or ""), calls=calls, raw=raw)

    def tool_results(self, turn: Turn, outputs: list[str]) -> list:
        parts = [types.Part(function_response=types.FunctionResponse(
            id=c.id, name=c.name, response={"result": out})) for c, out in zip(turn.calls, outputs)]
        return [turn.raw, types.Content(role="user", parts=parts)]