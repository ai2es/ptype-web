"""Checks ptype_recording.py against the recording that the web tests generate.

    python -m pytest web/tools/test_ptype_recording.py     (or: python web/tools/test_ptype_recording.py)
"""
from pathlib import Path

import numpy as np

import ptype_recording as rec

FIXTURE = Path(__file__).resolve().parent.parent / "src" / "testdata" / "recording.jsonl"


def test_tables():
    t = rec.load(FIXTURE)
    assert len(t["session"]) == 1 and t["session"]["complete"].all()
    s = t["soundings"].iloc[0]
    assert (s["lon"], s["lat"], s["fhour"], s["n_edits"]) == (-94.6, 39.13, 6, 4)
    assert abs(s[["p_rain", "p_snow", "p_icep", "p_frzr"]].sum() - 1) < 1e-3
    e = t["edits"]
    assert list(e["var"]) == ["t", "td", "wind", "t"]
    assert list(e["input"]) == ["drag", "drag", "drag", "key"]
    assert list(e["height_m"]) == [1500, 0, 500, 0]
    assert np.allclose(e["magnitude"], [2, 1.5, 5, 1.5])
    assert list(e["n_in_sounding"]) == [1, 2, 3, 4]
    # A 2 deg C drag moves the grabbed level by 2 and nothing by more.
    assert abs(e["step_max_t"].iloc[0] - 2) < 1e-3
    # Keep RH: dragging dewpoint also moved temperature.
    assert e["lock_rh"].iloc[1] and e["step_max_t"].iloc[1] > 0.1
    # The wind edit left temperature alone, and the last edit followed a Reset.
    assert e["step_max_t"].iloc[2] == 0
    assert e["total_max_u"].iloc[3] == 0
    # Probabilities before an edit are those after the one before it.
    assert np.isclose(e["before_rain"].iloc[1], e["after_rain"].iloc[0])
    p = t["profiles"]
    assert len(p) == 21 * 6  # original, three edits, reset, one edit
    assert p["is_final"].sum() == 21 and set(p.loc[p["is_final"], "edit_id"]) == {4}
    assert set(t["context"]["type"]) == {"map_view", "layers", "point", "edit_option", "time", "reset"}


def test_replay():
    states = list(rec.replay(FIXTURE))
    events = rec.read_events(FIXTURE)
    assert [s["seq"] for s in states] == list(range(len(events)))
    last_edit = [e for e in events if e["type"] == "edit"][-1]
    final = states[-1]["sounding"]
    assert np.array_equal(final["current"]["t"], last_edit["after"]["t"])
    assert final["prediction"]["probs"] == last_edit["probs"]
    # Reset put the original back before the last edit.
    reset = next(s for s in states if s["type"] == "reset")
    assert np.array_equal(reset["sounding"]["current"]["t"], reset["sounding"]["original"]["t"])
    assert states[-1]["time"]["mode"] == "trend" and states[-1]["layers"]["showUncertainty"]


def test_summary(tmp_path):
    # Two sessions: the fixture and a copy of it under another id.
    copy = tmp_path / "copy.jsonl"
    copy.write_text(FIXTURE.read_text().replace('"abc123"', '"xyz789"'))
    t = rec.load_many([FIXTURE, copy])
    assert set(t["edits"]["session_id"]) == {"abc123", "xyz789"}
    s = rec.summarize(t)
    assert s["sessions"]["n_edits"].sum() == 8
    v = s["by_variable"].set_index("var")
    assert v.loc["t", "n"] == 4 and np.isclose(v["share"].sum(), 1)
    pc = s["profile_change"]
    # After the Reset only the surface temperature edit remains: wind is back to the forecast.
    assert pc[pc["var"] == "u"]["max"].max() == 0
    assert pc[(pc["var"] == "t") & (pc["height_m"] == 0)]["max"].iloc[0] > 1
    assert {"time_trend", "trend_slope", "edited_soundings", "by_height"} <= set(s)


if __name__ == "__main__":
    import tempfile

    test_tables()
    test_replay()
    with tempfile.TemporaryDirectory() as d:
        test_summary(Path(d))
    print("ok")
