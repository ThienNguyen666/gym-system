from __future__ import annotations

import hashlib
import json
import logging
import random
import re
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any, Callable, Iterator, Sequence

import httpx
from google import genai
from google.genai import errors, types

from .. import config
from . import tools

log = logging.getLogger(__name__)

DEFAULT_MODEL_CHAIN = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-4-hydrogen",
    "gemini-3-flash-preview",
)
FREE_TIER_MODELS = frozenset(DEFAULT_MODEL_CHAIN)
TRANSIENT_COOLDOWNS = {500: 60.0, 503: 60.0, 429: 90.0}
MIN_GEMINI_TIMEOUT_MS = 10_000

_request_deadline: ContextVar[float | None] = ContextVar("gemini_request_deadline", default=None)
_request_cache_scope: ContextVar[str | None] = ContextVar("gemini_request_cache_scope", default=None)
_singleton: GeminiLLM | None = None
_singleton_lock = threading.Lock()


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
    raw: Any = None


def _configured_chain(model: str | None, model_chain: Sequence[str] | None) -> tuple[str, ...]:
    if model_chain is not None:
        chain = tuple(item.strip() for item in model_chain if item.strip())
    elif config.GEMINI_MODEL_CHAIN.strip():
        chain = tuple(item.strip() for item in config.GEMINI_MODEL_CHAIN.split(",") if item.strip())
    elif model:
        chain = (model,)
    else:
        preferred = config.LLM_MODEL.strip()
        chain = (preferred, *(name for name in DEFAULT_MODEL_CHAIN if name != preferred))

    if not chain:
        raise ValueError("GEMINI_MODEL_CHAIN must contain at least one model")
    if len(set(chain)) != len(chain):
        raise ValueError("GEMINI_MODEL_CHAIN must not contain duplicate models")
    unsupported = [name for name in chain if name not in FREE_TIER_MODELS]
    if unsupported:
        raise ValueError(
            "Only verified Gemini Developer API Free Tier models are allowed: "
            + ", ".join(unsupported)
        )
    return chain


def _text_content(contents: Sequence[Any]) -> list[dict[str, str]]:
    result = []
    for content in contents:
        role = getattr(content, "role", None) or "user"
        parts = getattr(content, "parts", None) or []
        text = "\n".join(part.text for part in parts if getattr(part, "text", None))
        if not text:
            return []
        normalized = re.sub(r"\s+", " ", text.strip()).casefold()
        normalized = re.sub(r"[?.!]+$", "", normalized)
        result.append({"role": role, "text": normalized})
    return result


class GeminiLLM:
    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        *,
        model_chain: Sequence[str] | None = None,
        client: Any = None,
        cache_ttl_seconds: float | None = None,
        max_cache_entries: int | None = None,
        timeout_ms: int | None = None,
        total_timeout_seconds: float | None = None,
        sleep: Callable[[float], None] = time.sleep,
        jitter: Callable[[float, float], float] = random.uniform,
    ):
        key = api_key or config.GEMINI_API_KEY
        if not key and client is None:
            raise LLMUnavailable("Thiếu GEMINI_API_KEY")
        self.model_chain = _configured_chain(model, model_chain)
        self.model = self.model_chain[0]
        self.timeout_ms = config.GEMINI_TIMEOUT_MS if timeout_ms is None else timeout_ms
        if client is None and self.timeout_ms < MIN_GEMINI_TIMEOUT_MS:
            log.warning(
                "[GeminiRouter] configured timeout_ms=%d is below Google's 10000ms minimum; clamping",
                self.timeout_ms,
            )
            self.timeout_ms = MIN_GEMINI_TIMEOUT_MS
        self.total_timeout_seconds = (
            config.LLM_TIMEOUT if total_timeout_seconds is None else total_timeout_seconds
        )
        self.cache_ttl_seconds = (
            config.GEMINI_CACHE_TTL_SECONDS if cache_ttl_seconds is None else cache_ttl_seconds
        )
        self.max_cache_entries = (
            config.GEMINI_CACHE_MAX_ENTRIES if max_cache_entries is None else max_cache_entries
        )
        if self.timeout_ms <= 0 or self.total_timeout_seconds <= 0:
            raise ValueError("Gemini timeouts must be positive")
        if config.GEMINI_MAX_OUTPUT_TOKENS <= 0:
            raise ValueError("GEMINI_MAX_OUTPUT_TOKENS must be positive")
        if self.cache_ttl_seconds < 0 or self.max_cache_entries < 0:
            raise ValueError("Gemini cache limits must not be negative")

        self.client = client if client is not None else genai.Client(
            api_key=key,
            http_options=types.HttpOptions(
                timeout=self.timeout_ms,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        self.tools = [types.Tool(function_declarations=[
            types.FunctionDeclaration(
                name=t["name"], description=t["description"],
                parameters=t["input_schema"] if t["input_schema"]["properties"] else None)
            for t in tools.TOOL_SCHEMAS])]
        self._lock = threading.RLock()
        self._cache: OrderedDict[str, tuple[float, str]] = OrderedDict()
        self._inflight: dict[str, Future[Turn]] = {}
        self._model_cooldown_until: dict[str, float] = {}
        self._sleep = sleep
        self._jitter = jitter

    @contextmanager
    def request_scope(self, scope_key: str | None = None) -> Iterator[None]:
        deadline_token = _request_deadline.set(time.monotonic() + self.total_timeout_seconds)
        scope_token = _request_cache_scope.set(scope_key)
        try:
            yield
        finally:
            _request_cache_scope.reset(scope_token)
            _request_deadline.reset(deadline_token)

    def to_contents(self, msgs: list[dict]) -> list:
        recent = msgs[-12:]
        while recent and recent[0]["role"] != "user":
            recent = recent[1:]
        return [types.Content(
            role="user" if m["role"] == "user" else "model",
            parts=[types.Part(text=m["content"])],
        ) for m in recent]

    def _cache_key(self, contents: Sequence[Any], system: str) -> str | None:
        normalized_contents = _text_content(contents)
        if not normalized_contents:
            return None
        normalized_system = re.sub(r"\s+", " ", system.strip()).casefold()
        key_data = json.dumps(
            {
                "scope": _request_cache_scope.get(),
                "system": normalized_system,
                "contents": normalized_contents,
            },
            ensure_ascii=False,
            sort_keys=True,
        )
        return hashlib.sha256(key_data.encode("utf-8")).hexdigest()

    def _cached_text(self, key: str) -> Turn | None:
        if not self.cache_ttl_seconds or not self.max_cache_entries:
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._cache.get(key)
            if entry is None:
                return None
            created, text = entry
            if now - created >= self.cache_ttl_seconds:
                del self._cache[key]
                return None
            self._cache.move_to_end(key)
            return Turn(text=text)

    def _store_text(self, key: str, text: str) -> None:
        if not self.cache_ttl_seconds or not self.max_cache_entries:
            return
        with self._lock:
            self._cache[key] = (time.monotonic(), text)
            self._cache.move_to_end(key)
            while len(self._cache) > self.max_cache_entries:
                self._cache.popitem(last=False)

    def generate(self, contents: list, system: str) -> Turn:
        key = self._cache_key(contents, system)
        if key is None:
            return self._generate_with_fallback(contents, system)

        cached = self._cached_text(key)
        if cached is not None:
            log.info("[GeminiRouter] cache hit")
            return cached

        with self._lock:
            pending = self._inflight.get(key)
            if pending is None:
                pending = Future()
                self._inflight[key] = pending
                owner = True
            else:
                owner = False

        if not owner:
            log.info("[GeminiRouter] coalesced in-flight request")
            return pending.result()

        try:
            turn = self._generate_with_fallback(contents, system)
            if not turn.calls and turn.text.strip():
                self._store_text(key, turn.text)
            pending.set_result(turn)
            return turn
        except BaseException as exc:
            pending.set_exception(exc)
            raise
        finally:
            with self._lock:
                self._inflight.pop(key, None)

    def _remaining_budget(self) -> float:
        deadline = _request_deadline.get()
        return self.timeout_ms / 1000 if deadline is None else deadline - time.monotonic()

    @staticmethod
    def _error_code(exc: Exception) -> int | None:
        code = getattr(exc, "code", None)
        if isinstance(code, int):
            return code
        match = re.search(r"\b(429|500|503)\b", str(exc))
        return int(match.group(1)) if match else None

    @staticmethod
    def _is_timeout(exc: Exception) -> bool:
        return isinstance(exc, (TimeoutError, httpx.TimeoutException))

    def _cooldown(self, model: str, seconds: float) -> None:
        until = time.monotonic() + seconds
        with self._lock:
            self._model_cooldown_until[model] = until
        log.warning("[GeminiRouter] circuit open model=%s cooldown_seconds=%s", model, int(seconds))

    def _generate_with_fallback(self, contents: list, system: str) -> Turn:
        started = time.monotonic()
        last_error: Exception | None = None
        previous_model: str | None = None

        for model_index, model in enumerate(self.model_chain):
            with self._lock:
                cooldown_until = self._model_cooldown_until.get(model, 0)
            if cooldown_until > time.monotonic():
                log.info("[GeminiRouter] skip cooled model=%s", model)
                continue
            if cooldown_until:
                with self._lock:
                    self._model_cooldown_until.pop(model, None)

            if self._remaining_budget() < self.timeout_ms / 1000:
                break
            if previous_model:
                log.info("[GeminiRouter] model hop %s -> %s", previous_model, model)

            attempts = 2 if model_index == 0 else 1
            for attempt in range(attempts):
                try:
                    response = self._generate_once(model, contents, system)
                    calls = [
                        ToolCall(call.id, call.name, dict(call.args or {}))
                        for call in (response.function_calls or [])
                    ]
                    raw = response.candidates[0].content if response.candidates else None
                    result = Turn(text="" if calls else (response.text or ""), calls=calls, raw=raw)
                    log.info(
                        "[GeminiRouter] completed model=%s latency_ms=%d",
                        model,
                        int((time.monotonic() - started) * 1000),
                    )
                    return result
                except Exception as exc:  # noqa: BLE001
                    last_error = exc
                    code = self._error_code(exc)
                    is_timeout = self._is_timeout(exc)
                    retry_primary = (
                        model_index == 0
                        and attempt == 0
                        and (code == 503 or is_timeout)
                        and self._remaining_budget()
                        >= self.timeout_ms / 1000 + 0.75
                    )
                    if retry_primary:
                        delay = self._jitter(0.4, 0.75)
                        log.warning(
                            "[GeminiRouter] primary transient failure model=%s retry_in_ms=%d",
                            model,
                            int(delay * 1000),
                        )
                        self._sleep(delay)
                        continue

                    if code in TRANSIENT_COOLDOWNS:
                        self._cooldown(model, TRANSIENT_COOLDOWNS[code])
                        previous_model = model
                        break
                    if is_timeout:
                        self._cooldown(model, 60.0)
                        previous_model = model
                        break
                    if isinstance(exc, errors.ClientError):
                        raise LLMUnavailable(str(exc)) from exc
                    raise LLMUnavailable(str(exc)) from exc
            else:
                continue

        elapsed_ms = int((time.monotonic() - started) * 1000)
        log.warning("[GeminiRouter] exhausted model chain latency_ms=%d", elapsed_ms)
        detail = str(last_error) if last_error else "Tất cả model đang trong thời gian cooldown hoặc hết thời gian chờ"
        raise LLMUnavailable(detail) from last_error

    def _generate_once(self, model: str, contents: list, system: str) -> Any:
        request_contents = contents
        config_kwargs: dict[str, Any] = {
            "tools": self.tools,
            "max_output_tokens": config.GEMINI_MAX_OUTPUT_TOKENS,
            "automatic_function_calling": types.AutomaticFunctionCallingConfig(disable=True),
        }
        config_kwargs["system_instruction"] = system
        if model == "gemini-4-hydrogen":
            config_kwargs["thinking_config"] = types.ThinkingConfig(thinking_level="low")

        return self.client.models.generate_content(
            model=model,
            contents=request_contents,
            config=types.GenerateContentConfig(**config_kwargs),
        )

    def tool_results(self, turn: Turn, outputs: list[str]) -> list:
        parts = [types.Part(function_response=types.FunctionResponse(
            id=c.id, name=c.name, response={"result": out})) for c, out in zip(turn.calls, outputs)]
        return [turn.raw, types.Content(role="user", parts=parts)]


def get_llm() -> GeminiLLM:
    global _singleton
    if _singleton is None:
        with _singleton_lock:
            if _singleton is None:
                _singleton = GeminiLLM()
    return _singleton
