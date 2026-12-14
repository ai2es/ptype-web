"""Checks ptype_recording.py against the recording that the web tests generate.

    python -m pytest web/tools/test_ptype_recording.py     (or: python web/tools/test_ptype_recording.py)
"""
import json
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
    assert list(p["state"].iloc[::21]) == ["original", "edit", "edit", "edit", "reset", "edit"]
    assert p["is_final"].sum() == 21 and set(p.loc[p["is_final"], "edit_id"]) == {4}
    assert s["cause"] == "click" and not s["edited_before_recording"] and s["n_resets"] == 1
    assert s["final_edited"] and s["was_edited"] and np.isclose(s["final_rain"], e["after_rain"].iloc[-1])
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


def _write(path: Path, events: list[dict]) -> Path:
    """A recording made of `events`, renumbered, with a stop at the end."""
    events = [e for e in events if e["type"] != "session_stop"]
    events.append({"type": "session_stop", "t": events[-1]["t"], "ms": events[-1]["ms"] + 1000, "n_events": len(events) + 1, "duration_ms": events[-1]["ms"] + 1000})
    path.write_text("".join(json.dumps({**e, "seq": k}) + "\n" for k, e in enumerate(events)))
    return path


def test_states_are_independent():
    states = list(rec.replay(FIXTURE))
    k = next(i for i, s in enumerate(states) if s["type"] == "sounding_load")
    kept = states[k + 1]["sounding"]["original"]["t"].copy()
    states[k]["sounding"]["original"]["t"][:] = 99
    states[k]["layers"]["activeFields"].append("changed")
    assert np.array_equal(states[k + 1]["sounding"]["original"]["t"], kept)
    assert "changed" not in states[k + 1]["layers"]["activeFields"]


def test_ending_on_reset(tmp_path):
    # The same session cut off at the Reset: three edits, then back to the forecast.
    events = rec.read_events(FIXTURE)
    cut = next(k for k, e in enumerate(events) if e["type"] == "reset")
    t = rec.load(_write(tmp_path / "reset.jsonl", events[: cut + 1]))
    s = t["soundings"].iloc[0]
    assert s["n_edits"] == 3 and s["n_resets"] == 1 and s["was_edited"] and not s["final_edited"]
    assert np.isclose(s["final_rain"], s["p_rain"]) and np.isclose(s["final_uncertainty"], s["p_uncertainty"])
    p = t["profiles"]
    assert set(p.loc[p["is_final"], "state"]) == {"reset"}
    out = rec.summarize(t)
    # Both tables say the same thing: the sounding was edited, and ended where it began.
    es = out["edited_soundings"].iloc[0]
    assert es["net_change_rain"] == 0 and es["net_change_uncertainty"] == 0 and not es["final_edited"]
    assert out["profile_change"]["max"].max() == 0
    assert out["sessions"]["n_soundings_edited"].iloc[0] == 1 and out["sessions"]["n_resets"].iloc[0] == 1


def test_edited_before_recording(tmp_path):
    # Record pressed after the first edit: the sounding line carries the edited profile as `current`.
    events = rec.read_events(FIXTURE)
    start = events[0]
    load = next(e for e in events if e["type"] == "sounding_load")
    first, second = [e for e in events if e["type"] == "edit"][:2]
    carried = {**load, "cause": "start", "ms": 0, "current": {"after": first["after"], "probs": first["probs"], "uncertainty": first["uncertainty"]}}

    # Nothing else done: the edit made beforehand is still counted, with its probabilities.
    t = rec.load(_write(tmp_path / "before.jsonl", [start, carried]))
    s = t["soundings"].iloc[0]
    assert s["cause"] == "start" and s["edited_before_recording"] and s["was_edited"] and s["final_edited"]
    assert s["n_edits"] == 0 and len(t["edits"]) == 0
    assert np.isclose(s["start_rain"], first["probs"]["rain"]) and np.isclose(s["final_rain"], first["probs"]["rain"])
    p = t["profiles"]
    assert list(p["state"].iloc[::21]) == ["original", "before_recording"]
    assert set(p.loc[p["is_final"], "state"]) == {"before_recording"} and set(p.loc[p["is_final"], "edit_id"]) == {-1}
    out = rec.summarize(t)
    assert out["sessions"]["n_soundings_edited"].iloc[0] == 1 and out["sessions"]["n_edited_before_recording"].iloc[0] == 1
    es = out["edited_soundings"].iloc[0]
    assert np.isclose(es["net_change_rain"], first["probs"]["rain"] - load["probs"]["rain"]) and es["net_change_rain"] != 0
    pc = out["profile_change"]
    assert np.isclose(pc[(pc["var"] == "t") & (pc["height_m"] == first["height_m"])]["max"].iloc[0], 2, atol=1e-3)
    assert "by_variable" not in out

    # A recorded edit after it starts from the carried profile, not from the forecast.
    t = rec.load(_write(tmp_path / "before_then_edit.jsonl", [start, carried, second]))
    e = t["edits"].iloc[0]
    assert np.isclose(e["before_rain"], first["probs"]["rain"])
    assert e["total_max_t"] > e["step_max_t"] - 1e-9 and np.isclose(e["total_max_t"], 2, atol=0.5)
    assert t["soundings"]["n_edits"].iloc[0] == 1 and t["soundings"]["edited_before_recording"].iloc[0]


def test_soundings_by_cause(tmp_path):
    # A click, then the hour stepped twice with the point open: one place, three soundings.
    events = rec.read_events(FIXTURE)
    start = events[0]
    load = next(e for e in events if e["type"] == "sounding_load")
    later = [{**load, "sounding_id": 2 + k, "cause": "time", "fhour": 7 + k, "ms": 60000 * (k + 1)} for k in range(2)]
    t = rec.load(_write(tmp_path / "causes.jsonl", [start, load, *later]))
    assert list(t["soundings"]["cause"]) == ["click", "time", "time"]
    per = rec.summarize(t)["sessions"].iloc[0]
    assert per["n_soundings"] == 3 and per["n_clicked"] == 1 and per["n_soundings_edited"] == 0


if __name__ == "__main__":
    import tempfile

    test_tables()
    test_replay()
    test_states_are_independent()
    for test in (test_summary, test_ending_on_reset, test_edited_before_recording, test_soundings_by_cause):
        with tempfile.TemporaryDirectory() as d:
            test(Path(d))
    print("ok")
