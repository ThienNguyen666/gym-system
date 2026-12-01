from app.noshow import dataset, evaluate, model, simulate
from app.noshow.features import FEATURE_COLUMNS


def test_reproducible_and_time_ordered():
    a = dataset.build_dataset(simulate.simulate(60, seed=7))
    b = dataset.build_dataset(simulate.simulate(60, seed=7))
    assert a[FEATURE_COLUMNS + ["y"]].equals(b[FEATURE_COLUMNS + ["y"]])  # NFR-09
    tr, va, te = dataset.time_split(a)
    assert tr["class_start"].max() <= va["class_start"].min() and va["class_start"].max() <= te["class_start"].min()
    assert (a["t_b"] <= a["class_start"]).all()


def test_evaluate_runs_and_artifact_roundtrip(tmp_path):
    df = dataset.build_dataset(simulate.simulate(150, seed=1))
    res = evaluate.run(df, B=30)
    assert 0 < res["logistic"]["pr_auc"] <= 1 and "ci95" in res["delta_pr_auc"]
    tr, va, _ = dataset.time_split(df)
    pipe = model.build_pipeline(1.0).fit(tr[FEATURE_COLUMNS], tr["y"])
    p = tmp_path / "m.joblib"
    model.save(pipe, version="t", trained_at="now", meta={}, path=p)
    m = model.get_model(p)
    assert m is not None and 0 <= model.predict(m, df.iloc[0][FEATURE_COLUMNS].to_dict()) <= 1
