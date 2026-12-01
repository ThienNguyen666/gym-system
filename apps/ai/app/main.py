import hmac
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException

from . import config, db
from .noshow import model as model_mod
from .noshow import scoring

app = FastAPI(title="Gym AI service")


def require_key(x_service_key: str = Header(default="")) -> None:
    """NestJS gọi kèm khóa dịch vụ (AI_SERVICE_KEY); không có khóa thì từ chối."""
    if not config.SERVICE_KEY or not hmac.compare_digest(x_service_key, config.SERVICE_KEY):
        raise HTTPException(status_code=401, detail="Sai khóa dịch vụ")


@app.get("/health")
def health():
    m = model_mod.get_model()
    return {"ok": True, "model": m.version if m else None}


@app.post("/score/booking/{booking_id}", dependencies=[Depends(require_key)])
def score_booking(booking_id: UUID):
    with db.connect() as conn:
        return {"scored": scoring.score_booking(conn, str(booking_id))}


@app.post("/score/member/{member_id}", dependencies=[Depends(require_key)])
def score_member(member_id: UUID):
    with db.connect() as conn:
        return {"scored": scoring.score_member(conn, str(member_id))}


@app.post("/score/class/{class_id}", dependencies=[Depends(require_key)])
def score_class(class_id: UUID, only_unscored: bool = True):
    with db.connect() as conn:
        return {"scored": scoring.score_class(conn, str(class_id), only_unscored)}


@app.post("/score/batch", dependencies=[Depends(require_key)])
def score_batch():
    with db.connect() as conn:
        return scoring.score_all(conn)
