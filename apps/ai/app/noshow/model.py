"""Giải pháp 2: hồi quy logistic (scikit-learn) và nạp/lưu artifact."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Mapping, Optional

import joblib
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from .. import config
from .features import CATEGORICAL_FEATURES, FEATURE_COLUMNS, FLAG_FEATURES, NUMERIC_FEATURES

log = logging.getLogger(__name__)


def build_pipeline(C: float = 1.0, seed: int = 42) -> Pipeline:
    """Bộ mã hóa, chuẩn hóa và mô hình chỉ được fit trên tập huấn luyện."""
    pre = ColumnTransformer([
        ("num", StandardScaler(), NUMERIC_FEATURES),
        ("cat", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL_FEATURES),
        ("flag", "passthrough", FLAG_FEATURES),
    ])
    clf = LogisticRegression(C=C, class_weight="balanced", max_iter=2000, random_state=seed)
    return Pipeline([("pre", pre), ("clf", clf)])


@dataclass
class LoadedModel:
    pipeline: Pipeline
    version: str
    trained_at: str
    mtime: float


_cache: Optional[LoadedModel] = None


def save(pipeline: Pipeline, *, version: str, trained_at: str, meta: dict, path=None) -> None:
    path = path or config.MODEL_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"pipeline": pipeline, "version": version, "trained_at": trained_at,
                 "feature_columns": FEATURE_COLUMNS, "meta": meta}, path)


def get_model(path=None) -> Optional[LoadedModel]:
    """Nạp artifact (tự nạp lại khi file đổi). Trả None nếu chưa có/không nạp được:
    khi đó chỉ điểm baseline được lưu (UC-27, Exception 1)."""
    global _cache
    path = path or config.MODEL_PATH
    try:
        mtime = path.stat().st_mtime
    except OSError:
        _cache = None
        return None
    if _cache is not None and _cache.mtime == mtime:
        return _cache
    try:
        art = joblib.load(path)
        if art["feature_columns"] != FEATURE_COLUMNS:
            raise ValueError("feature_columns không khớp phiên bản code")
        _cache = LoadedModel(art["pipeline"], art["version"], art["trained_at"], mtime)
    except Exception as e:  # noqa: BLE001
        log.error("Không nạp được mô hình %s: %s", path, e)
        _cache = None
    return _cache


def predict(model: LoadedModel, f: Mapping) -> float:
    df = pd.DataFrame([{c: f[c] for c in FEATURE_COLUMNS}])
    return float(model.pipeline.predict_proba(df)[0, 1])
