"""Cấu hình dịch vụ AI, đọc từ .env ở gốc repo (dùng chung với NestJS)."""
import os
from pathlib import Path

from dotenv import load_dotenv
from psycopg.conninfo import make_conninfo

ROOT = Path(__file__).resolve().parents[3]  # gym-system/
load_dotenv(ROOT / ".env")

SERVICE_KEY = os.getenv("AI_SERVICE_KEY", "")
MODEL_PATH = Path(os.getenv("NOSHOW_MODEL_PATH", ROOT / "apps" / "ai" / "models" / "noshow_logreg.joblib"))
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL", "gemini-3.5-flash-lite")
GEMINI_MODEL_CHAIN = os.getenv("GEMINI_MODEL_CHAIN", "")
GEMINI_TIMEOUT_MS = int(os.getenv("GEMINI_TIMEOUT_MS", "6500"))
LLM_TIMEOUT = float(os.getenv("LLM_TIMEOUT_SECONDS", "25"))
GEMINI_MAX_OUTPUT_TOKENS = int(os.getenv("GEMINI_MAX_OUTPUT_TOKENS", "1024"))
GEMINI_CACHE_TTL_SECONDS = float(os.getenv("GEMINI_CACHE_TTL_SECONDS", "900"))
GEMINI_CACHE_MAX_ENTRIES = int(os.getenv("GEMINI_CACHE_MAX_ENTRIES", "500"))
CHATBOT_FAQ_JSON = os.getenv("CHATBOT_FAQ_JSON", "")
NEST_API_URL = os.getenv("NEST_API_URL", "http://localhost:3000/api").rstrip("/")

def conninfo() -> str:
    # DB chạy UTC, khớp options của TypeORM
    return make_conninfo(
        host=os.getenv("DB_HOST", "localhost"),
        port=os.getenv("DB_PORT", "5432"),
        dbname=os.getenv("DB_NAME", "gym"),
        user=os.getenv("DB_USER", "gym"),
        password=os.getenv("DB_PASS", ""),
        options="-c timezone=UTC",
    )
