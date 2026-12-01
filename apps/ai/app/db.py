import psycopg
from psycopg.rows import dict_row

from . import config


def connect() -> psycopg.Connection:
    """Dùng: `with connect() as conn:` (commit khi thoát, rollback khi lỗi, rồi đóng)."""
    return psycopg.connect(config.conninfo(), row_factory=dict_row)
