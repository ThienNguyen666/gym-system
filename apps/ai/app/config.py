"""Cấu hình dịch vụ AI, đọc từ .env ở gốc repo (dùng chung với NestJS)."""
import os
from pathlib import Path

from dotenv import load_dotenv
from psycopg.conninfo import make_conninfo

ROOT = Path(__file__).resolve().parents[3]  # gym-system/
load_dotenv(ROOT / ".env")

SERVICE_KEY = os.getenv("AI_SERVICE_KEY", "")
MODEL_PATH = Path(os.getenv("NOSHOW_MODEL_PATH", ROOT / "apps" / "ai" / "models" / "noshow_logreg.joblib"))
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL", "claude-sonnet-5-5")
LLM_TIMEOUT = float(os.getenv("LLM_TIMEOUT_SECONDS", "25"))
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
