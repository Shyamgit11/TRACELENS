import base64
import binascii
from datetime import datetime

from app.core.errors import AppError


def encode_cursor(ts: datetime, row_id: int) -> str:
    return base64.urlsafe_b64encode(f"{ts.isoformat()}|{row_id}".encode()).decode()


def decode_cursor(cursor: str) -> tuple[datetime, int]:
    try:
        ts, row_id = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
        return datetime.fromisoformat(ts), int(row_id)
    except (ValueError, binascii.Error) as exc:
        raise AppError("The page cursor is not valid") from exc
