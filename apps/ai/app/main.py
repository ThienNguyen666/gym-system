import hmac
import logging
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException

from . import config, db
from .noshow import model as model_mod
from .noshow import scoring

from typing import Literal
from pydantic import BaseModel, Field
from .chatbot import orchestrator

log = logging.getLogger(__name__)
app = FastAPI(title="Gym AI service")

class HistoryItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)

class ChatIn(BaseModel):
    member_id: UUID
    message: str = Field(min_length=1, max_length=1000)
    history: list[HistoryItem] = Field(default_factory=list, max_length=20)

@app.post("/chat", dependencies=[Depends(require_key)])
def chat(body: ChatIn):
    try:
        res = orchestrator.run_chat(str(body.member_id), body.message, [h.model_dump() for h in body.history])
    except orchestrator.LLMUnavailable as e:
        log.warning("LLM không khả dụng: %s", e)
        raise HTTPException(status_code=503, detail="Dịch vụ LLM không khả dụng")
    return {"reply": res.reply, "tools_used": res.tools_used}
    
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
