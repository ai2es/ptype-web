"""Read, replay and summarise interaction recordings from the p-type viewer.

A recording is a JSON Lines file saved by the Record button (see ``web/src/recording/events.ts``
for every field). Units: deg C, m/s (earth-relative u and v), hPa, metres above ground.

    import ptype_recording as rec

    tables = rec.load_many("recordings/*.jsonl")   # dict of pandas DataFrames
    tables["soundings"]    # one row per sounding opened: where, when, why, original and final probabilities
    tables["edits"]        # one row per edit: variable, level, size, timing, change in probabilities
    tables["profiles"]     # one row per level per profile state (original and after each edit)
    tables["context"]      # time, layer, map and option changes
    rec.summarize(tables)  # dict of summary DataFrames

    for state in rec.replay("one.jsonl"):          # the session in the order it happened
        print(state["ms"], state["label"])

From a shell, ``python ptype_recording.py recordings/*.jsonl`` prints the summary.

Needs pandas and numpy; ``plot_state`` and ``animate`` also need matplotlib.
"""
from __future__ import annotations

import copy
import glob as _glob
import json
import sys
from pathlib import Path
from typing import Iterable, Iterator

import numpy as np
import pandas as pd

SCHEMA_VERSION = 1
CLASSES = ["rain", "snow", "icep", "frzr"]
VARS = ["t", "td", "u", "v"]


def read_events(path) -> list[dict]:
    """The events of one recording, in the order they happened."""
    with open(path) as f:
        events = [json.loads(line) for line in f if line.strip()]
    events.sort(key=lambda e: e["seq"])
    if not events or events[0]["type"] != "session_start":
        raise ValueError(f"{path} is not a recording: it does not begin with session_start")
    if events[0]["schema_version"] > SCHEMA_VERSION:
        raise ValueError(f"{path} uses format version {events[0]['schema_version']}; this module reads up to {SCHEMA_VERSION}")
    return events


# ---------------------------------------------------------------------------------------------
# Replay


def _prediction(ev: dict) -> dict:
    return {"probs": ev.get("probs"), "uncertainty": ev.get("uncertainty")}


def replay(path_or_events) -> Iterator[dict]:
    """Yield the state of the app after each event.

    Each state is a dict with ``seq``, ``ms``, ``t``, ``type`` and ``event`` (the event itself),
    plus what was on screen: ``time``, ``point``, ``map_view``, ``layers``, ``edit_option`` and
    ``sounding`` (None, or a dict with ``id``, ``cell``, ``heights``, ``p``, ``original`` and
    ``current`` profiles as dicts of arrays, ``original_prediction`` and ``prediction``).
    States are independent copies (arrays included), so they can be kept or changed.
    """
    events = path_or_events if isinstance(path_or_events, list) else read_events(path_or_events)
    state: dict = {}
    for ev in events:
        kind = ev["type"]
        if kind == "session_start":
            state = {
                "time": ev["time"],
                "point": ev["point"],
                "map_view": ev["map_view"],
                "layers": ev["layers"],
                "edit_option": ev["edit_option"],
                "sounding": None,
            }
        elif kind == "time":
            state["time"] = {k: ev[k] for k in ("init", "fhour", "valid", "mode")}
        elif kind == "map_view":
            state["map_view"] = {k: ev[k] for k in ("lon", "lat", "zoom")}
        elif kind == "layers":
            state["layers"] = {k: v for k, v in ev.items() if k not in ("seq", "t", "ms", "type", "changed")}
        elif kind == "point":
            state["point"] = ev["point"]
            if ev["point"] is None:
                state["sounding"] = None
        elif kind == "edit_option":
            state["edit_option"] = {"editSigma": ev["editSigma"], "lockRh": ev["lockRh"]}
        elif kind == "sounding_load":
            original = {k: np.array(ev["profile"][k], dtype=float) for k in VARS}
            current = ev.get("current")
            state["sounding"] = {
                "id": ev["sounding_id"],
                "cell": ev["cell"],
                "heights": np.array(ev["profile"]["heights"], dtype=float),
                "p": np.array(ev["profile"]["p"], dtype=float),
                "original": original,
                "current": {k: np.array(current["after"][k], dtype=float) for k in VARS} if current else original,
                "original_prediction": _prediction(ev),
                "prediction": _prediction(current) if current else _prediction(ev),
            }
        elif kind == "edit" and state["sounding"] is not None:
            state["sounding"] = {
                **state["sounding"],
                "current": {k: np.array(ev["after"][k], dtype=float) for k in VARS},
                "prediction": _prediction(ev),
            }
        elif kind == "reset" and state["sounding"] is not None:
            s = state["sounding"]
            state["sounding"] = {**s, "current": s["original"], "prediction": s["original_prediction"]}
        yield {"seq": ev["seq"], "ms": ev["ms"], "t": ev["t"], "type": kind, "label": describe(ev), "event": ev, **copy.deepcopy(state)}


def describe(ev: dict) -> str:
    """One line saying what happened."""
    kind = ev["type"]
    if kind == "time":
        return f"{ev['init']} F{ev['fhour']:02d} ({ev['cause']})"
    if kind == "map_view":
        return f"map moved to {ev['lat']:.2f}, {ev['lon']:.2f}, zoom {ev['zoom']:.1f}"
    if kind == "layers":
        return "layers changed: " + ", ".join(ev["changed"])
    if kind == "point":
        return "sounding closed" if ev["point"] is None else f"clicked {ev['point']['lat']:.2f}, {ev['point']['lon']:.2f}"
    if kind == "sounding_load":
        where = ev["cell"] or ev["point"]
        why = f" ({ev['cause']})" if ev.get("cause") else ""
        return f"sounding {ev['sounding_id']} at {where['lat']:.2f}, {where['lon']:.2f}{why}"
    if kind == "edit_option":
        return f"drag width {ev['editSigma']}, keep RH {'on' if ev['lockRh'] else 'off'}"
    if kind == "edit":
        size = ", ".join(f"{k} {v:+.1f}" for k, v in ev["delta"].items())
        return f"edit {ev['edit_id']}: {size} at {ev['height_m']:.0f} m ({ev['source']}, {ev['input']})"
    return kind.replace("_", " ")


# ---------------------------------------------------------------------------------------------
# Tables


def _probs(prefix: str, ev: dict | None) -> dict:
    probs = (ev or {}).get("probs") or {}
    out = {f"{prefix}{c}": probs.get(c, np.nan) for c in CLASSES}
    unc = (ev or {}).get("uncertainty")
    out[f"{prefix}uncertainty"] = np.nan if unc is None else unc
    return out


def _stats(ev: dict) -> dict:
    return {f"stat_{k}": (np.nan if v is None else v) for k, v in ev.get("stats", {}).items()}


def _profile_rows(base: dict, heights, p, values: dict) -> list[dict]:
    return [
        {**base, "level": k, "height_m": heights[k], "p_hPa": p[k], **{v: values[v][k] for v in VARS}}
        for k in range(len(heights))
    ]


def _differs(a: dict, b: dict) -> bool:
    return any(not np.array_equal(a[v], b[v]) for v in VARS)


def load(path) -> dict[str, pd.DataFrame]:
    """Tables for one recording: ``session``, ``soundings``, ``edits``, ``profiles``, ``context``.

    Every table has ``session_id``; ``ms`` is milliseconds since recording started and ``minutes``
    the same in minutes.

    In ``soundings``:

    * ``cause`` says why the sounding was loaded: ``click`` on the map; ``time`` (the forecaster
      changed the run, hour or mode with the point open); ``play`` (the animation stopped on it,
      or it was edited while the animation ran; soundings that only passed by during an animation
      are not in the file); ``start`` (already open when Record was pressed); ``refresh``;
    * ``p_*`` are the network's probabilities and uncertainty for the forecast profile;
    * ``edited_before_recording`` is True when the profile had already been changed when Record
      was pressed. Those changes are not in ``edits`` (how they were made was not recorded), but
      the changed profile is in ``profiles`` (``state`` "before_recording") and ``start_*`` are
      the probabilities for it;
    * ``n_edits`` and ``n_resets`` count the recorded edits and Resets;
    * ``final_*`` are the probabilities for the last profile on screen, and ``final_edited`` says
      whether that profile differs from the forecast (False after a Reset with nothing after it);
    * ``was_edited`` is True if the profile was changed at all, before or during the recording.

    In ``edits``:

    * ``magnitude`` is the size of the change at the grabbed level (deg C, or m/s for wind);
    * ``d_t`` .. ``d_v`` its signed components;
    * ``step_max_*`` the largest change anywhere in the profile made by this edit;
    * ``total_max_*`` the largest departure from the original forecast after this edit;
    * ``before_*``, ``after_*`` and ``change_*`` the probabilities and uncertainty around it;
    * ``n_in_sounding`` counts edits on the same sounding (1 for the first).

    In ``profiles``, ``state`` is "original" (the forecast), "before_recording", "edit" or
    "reset"; ``edit_id`` is the edit's id, 0 for the forecast profile (original and reset) and -1
    for "before_recording". ``is_final`` marks the last state of each sounding.
    """
    events = read_events(path)
    start = events[0]
    sid = start["session_id"]
    soundings, edits, profiles, context = [], [], [], []
    last_state_rows: dict[int, tuple[int, int]] = {}
    # Per sounding: the last prediction, whether the last profile differs from the forecast, and the Resets.
    final: dict[int, dict] = {}
    previous: dict = {}

    def add_profile(ev: dict, snd: dict, state_name: str, edit_id: int, values: dict) -> None:
        row0 = len(profiles)
        base = {"session_id": sid, "sounding_id": snd["id"], "edit_id": edit_id, "state": state_name, "seq": ev["seq"], "ms": ev["ms"]}
        profiles.extend(_profile_rows(base, snd["heights"], snd["p"], values))
        last_state_rows[snd["id"]] = (row0, len(profiles))

    for state in replay(events):
        ev = state["event"]
        kind = ev["type"]
        base = {"session_id": sid, "seq": ev["seq"], "ms": ev["ms"], "minutes": ev["ms"] / 60000, "time_utc": ev["t"]}
        snd = state["sounding"]
        if kind == "sounding_load":
            init = pd.Timestamp(ev["init"]) if ev["init"] else pd.NaT
            carried = ev.get("current")
            soundings.append({
                **base,
                "sounding_id": ev["sounding_id"],
                "cause": ev.get("cause"),
                "init": init,
                "fhour": ev["fhour"],
                "valid": pd.Timestamp(ev["valid"]) if ev["valid"] else pd.NaT,
                "mode": state["time"]["mode"],
                "click_lon": (ev["point"] or {}).get("lon", np.nan),
                "click_lat": (ev["point"] or {}).get("lat", np.nan),
                "lon": (ev["cell"] or ev["point"] or {}).get("lon", np.nan),
                "lat": (ev["cell"] or ev["point"] or {}).get("lat", np.nan),
                "zoom": (state["map_view"] or {}).get("zoom", np.nan),
                **_probs("p_", ev),
                "edited_before_recording": carried is not None,
                **_probs("start_", carried or ev),
                **_stats(ev),
            })
            add_profile(ev, snd, "original", 0, snd["original"])
            if carried is not None:
                add_profile(ev, snd, "before_recording", -1, snd["current"])
            final[ev["sounding_id"]] = {"prediction": snd["prediction"], "edited": carried is not None, "resets": 0}
            previous = {"profile": snd["current"], "prediction": snd["prediction"]}
        elif kind == "edit" and snd is not None:
            before, after, orig = previous["profile"], snd["current"], snd["original"]
            d = ev["delta"]
            comps = [d.get(v, 0.0) for v in VARS]
            edits.append({
                **base,
                "edit_id": ev["edit_id"],
                "sounding_id": ev["sounding_id"],
                "source": ev["source"],
                "var": ev["var"],
                "input": ev["input"],
                "level": ev["level"],
                "height_m": ev["height_m"],
                "p_hPa": ev["p_hPa"],
                "sigma": ev["sigma"],
                "lock_rh": ev["lock_rh"],
                **{f"d_{v}": d.get(v, np.nan) for v in VARS},
                "magnitude": float(np.hypot.reduce(comps)),
                "duration_ms": ev["duration_ms"],
                "n_path": len(ev["path"]),
                **{f"step_max_{v}": float(np.abs(after[v] - before[v]).max()) for v in VARS},
                **{f"total_max_{v}": float(np.abs(after[v] - orig[v]).max()) for v in VARS},
                **_probs("before_", previous["prediction"]),
                **_probs("after_", ev),
                **_stats(ev),
            })
            add_profile(ev, snd, "edit", ev["edit_id"], after)
            final[snd["id"]].update(prediction=snd["prediction"], edited=_differs(after, orig))
            previous = {"profile": after, "prediction": snd["prediction"]}
        elif kind == "reset" and snd is not None:
            previous = {"profile": snd["current"], "prediction": snd["prediction"]}
            add_profile(ev, snd, "reset", 0, snd["original"])
            final[snd["id"]].update(prediction=snd["prediction"], edited=False)
            final[snd["id"]]["resets"] += 1
            context.append({**base, "type": kind, "detail": describe(ev), "sounding_id": ev["sounding_id"]})
        elif kind in ("time", "layers", "map_view", "point", "edit_option"):
            row = {**base, "type": kind, "detail": describe(ev)}
            if kind == "time":
                row.update(init=ev["init"], fhour=ev["fhour"], valid=ev["valid"], mode=ev["mode"], cause=ev["cause"])
            elif kind == "map_view":
                row.update(lon=ev["lon"], lat=ev["lat"], zoom=ev["zoom"])
            elif kind == "layers":
                row.update(changed=",".join(ev["changed"]), active_fields=",".join(ev["activeFields"]), show_uncertainty=ev["showUncertainty"], show_ptype=ev["showPtype"], show_bourgouin=ev["showBourgouin"])
            elif kind == "point" and ev["point"]:
                row.update(lon=ev["point"]["lon"], lat=ev["point"]["lat"])
            elif kind == "edit_option":
                row.update(sigma=ev["editSigma"], lock_rh=ev["lockRh"])
            context.append(row)

    stop = events[-1] if events[-1]["type"] == "session_stop" else None
    session = pd.DataFrame([{
        "session_id": sid,
        "file": Path(path).name,
        "started_utc": pd.Timestamp(start["t"]),
        "duration_min": (stop or events[-1])["ms"] / 60000,
        "complete": stop is not None,
        "app_version": start["app_version"],
        "n_events": len(events),
        "viewport_width": start["viewport"]["width"],
        "viewport_height": start["viewport"]["height"],
        "user_agent": start["user_agent"],
    }])

    edits_df = pd.DataFrame(edits)
    if len(edits_df):
        for c in CLASSES + ["uncertainty"]:
            edits_df[f"change_{c}"] = edits_df[f"after_{c}"] - edits_df[f"before_{c}"]
        edits_df["n_in_sounding"] = edits_df.groupby("sounding_id").cumcount() + 1
    profiles_df = pd.DataFrame(profiles)
    if len(profiles_df):
        profiles_df["is_final"] = False
        for lo, hi in last_state_rows.values():
            profiles_df.loc[lo:hi - 1, "is_final"] = True
    soundings_df = pd.DataFrame(soundings)
    if len(soundings_df):
        n = edits_df.groupby("sounding_id").size() if len(edits_df) else pd.Series(dtype=int)
        soundings_df["n_edits"] = soundings_df["sounding_id"].map(n).fillna(0).astype(int)
        soundings_df["n_resets"] = [final[i]["resets"] for i in soundings_df["sounding_id"]]
        ends = pd.DataFrame([_probs("final_", final[i]["prediction"]) for i in soundings_df["sounding_id"]])
        soundings_df = pd.concat([soundings_df, ends], axis=1)
        soundings_df["final_edited"] = [final[i]["edited"] for i in soundings_df["sounding_id"]]
        soundings_df["was_edited"] = soundings_df["edited_before_recording"] | (soundings_df["n_edits"] > 0)
    return {"session": session, "soundings": soundings_df, "edits": edits_df, "profiles": profiles_df, "context": pd.DataFrame(context)}


def load_many(paths: str | Iterable) -> dict[str, pd.DataFrame]:
    """Tables for several recordings stacked together. ``paths`` is a glob pattern or a list of files."""
    files = sorted(_glob.glob(paths)) if isinstance(paths, str) else list(paths)
    if not files:
        raise FileNotFoundError(f"no recordings match {paths!r}")
    each = [load(f) for f in files]
    return {name: pd.concat([t[name] for t in each], ignore_index=True) for name in each[0]}


def to_parquet(tables: dict[str, pd.DataFrame], directory) -> None:
    """Write each table to ``directory/<name>.parquet`` (needs pyarrow)."""
    out = Path(directory)
    out.mkdir(parents=True, exist_ok=True)
    for name, df in tables.items():
        df.to_parquet(out / f"{name}.parquet", index=False)


# ---------------------------------------------------------------------------------------------
# Summary


def summarize(tables: dict[str, pd.DataFrame], time_bin_min: float = 5.0) -> dict[str, pd.DataFrame]:
    """Summary tables across every session in ``tables``.

    * ``sessions``: per session, how many soundings were opened (``n_soundings``; ``n_clicked``
      of them by a click on the map, the rest by changing the time with a point open), how many
      were edited (including those already edited when Record was pressed), and the number of
      recorded edits and Resets.
    * ``edited_soundings``: where and when the edited soundings were, with their original
      probabilities and uncertainty and the net change to the last profile on screen
      (``net_change_*``, zero when the forecaster ended on a Reset; ``final_edited`` says which).
    * ``by_variable``: how often temperature, dewpoint and wind were edited, and how far.
    * ``by_height``: the same by the height of the level that was grabbed.
    * ``profile_change``: mean and largest absolute departure of the last profile from the original
      forecast at each height, over the edited soundings (this includes levels moved by the spread
      of an edit or by Keep RH, changes made before Record was pressed, and zeros for soundings
      that ended on a Reset).
    * ``time_trend``: edits per ``time_bin_min`` minutes into the session, and their mean size.
    * ``trend_slope``: per session and variable, the slope of edit size against minutes into the
      session (positive: edits got larger).

    The last four are missing when no edits were recorded.
    """
    sessions, soundings, edits, profiles = (tables[k] for k in ("session", "soundings", "edits", "profiles"))
    out: dict[str, pd.DataFrame] = {}
    keys = ["session_id", "sounding_id"]

    per = sessions[["session_id", "duration_min"]].set_index("session_id")
    if len(soundings):
        g = soundings.groupby("session_id")
        per["n_soundings"] = g.size()
        per["n_clicked"] = g["cause"].apply(lambda c: int((c == "click").sum()))
        per["n_soundings_edited"] = g["was_edited"].sum().astype(int)
        per["n_edited_before_recording"] = g["edited_before_recording"].sum().astype(int)
        per["n_resets"] = g["n_resets"].sum()
    if len(edits):
        per["n_edits"] = edits.groupby("session_id").size()
        for v in ("t", "td", "wind"):
            per[f"n_{v}"] = edits[edits["var"] == v].groupby("session_id").size()
    out["sessions"] = per.fillna(0).reset_index()

    if len(soundings) and soundings["was_edited"].any():
        es = soundings[soundings["was_edited"]].copy()
        for c in CLASSES + ["uncertainty"]:
            es[f"net_change_{c}"] = es[f"final_{c}"] - es[f"p_{c}"]
        out["edited_soundings"] = es.reset_index(drop=True)

        final = profiles[profiles["is_final"]].set_index(keys + ["level"])
        orig = profiles[profiles["state"] == "original"].set_index(keys + ["level"])
        diff = (final[VARS] - orig.loc[final.index, VARS]).abs()
        diff = diff[diff.index.droplevel("level").isin(pd.MultiIndex.from_frame(es[keys]))]
        diff["height_m"] = final.loc[diff.index, "height_m"]
        long = diff.melt(id_vars="height_m", var_name="var", value_name="abs_change")
        out["profile_change"] = long.groupby(["var", "height_m"])["abs_change"].agg(mean="mean", max="max").reset_index()

    if not len(edits):
        return out

    def size_table(group_cols):
        g = edits.groupby(group_cols)["magnitude"]
        t = g.agg(n="size", mean="mean", median="median", max="max").reset_index()
        t["share"] = t["n"] / len(edits)
        return t

    out["by_variable"] = size_table(["var"])
    out["by_height"] = size_table(["var", "height_m"])

    binned = edits.assign(minute_bin=(edits["minutes"] // time_bin_min) * time_bin_min)
    out["time_trend"] = binned.groupby(["minute_bin", "var"])["magnitude"].agg(n="size", mean="mean").reset_index()

    slopes = []
    for (sid, var), g in edits.groupby(["session_id", "var"]):
        slope = np.polyfit(g["minutes"], g["magnitude"], 1)[0] if g["minutes"].nunique() > 1 else np.nan
        slopes.append({"session_id": sid, "var": var, "n": len(g), "slope_per_min": slope})
    out["trend_slope"] = pd.DataFrame(slopes)
    return out


# ---------------------------------------------------------------------------------------------
# Pictures (matplotlib)


def plot_state(state: dict, axes=None):
    """Draw one replay state: temperature and dewpoint against height, hodograph, probabilities."""
    import matplotlib.pyplot as plt

    if axes is None:
        _, axes = plt.subplots(1, 3, figsize=(12, 4), gridspec_kw={"width_ratios": [1.3, 1, 1]})
    ax_t, ax_h, ax_p = axes
    for ax in axes:
        ax.clear()
    snd = state["sounding"]
    title = f"{state['ms'] / 1000:.0f} s · {state['label']}"
    if snd is None:
        ax_t.set_title(title, loc="left", fontsize=9)
        return axes
    z = snd["heights"] / 1000
    for name, style in (("original", dict(lw=1, ls="--", alpha=0.6)), ("current", dict(lw=2))):
        prof = snd[name]
        ax_t.plot(prof["t"], z, color="tab:red", **style)
        ax_t.plot(prof["td"], z, color="tab:green", **style)
        ax_h.plot(prof["u"], prof["v"], color="tab:blue", marker="o" if name == "current" else None, ms=3, **style)
    ax_t.axvline(0, color="0.5", lw=0.8)
    ax_t.set(xlabel="deg C", ylabel="km AGL")
    ax_t.set_title(title, loc="left", fontsize=9)
    ax_h.axhline(0, color="0.8", lw=0.8)
    ax_h.axvline(0, color="0.8", lw=0.8)
    ax_h.set(xlabel="u (m/s)", ylabel="v (m/s)", aspect="equal")
    names = CLASSES + ["uncertainty"]
    for key, width, alpha in (("original_prediction", 0.8, 0.3), ("prediction", 0.5, 1.0)):
        pred = snd[key]
        if pred["probs"] is None:
            continue
        ax_p.barh(names, [pred["probs"][c] for c in CLASSES] + [pred["uncertainty"]], height=width, alpha=alpha, color="tab:purple")
    ax_p.set(xlim=(0, 1))
    ax_p.invert_yaxis()
    return axes


def animate(path, interval_ms: int = 600, sounding_only: bool = True):
    """A matplotlib animation of the session, one frame per event. Save it with ``.save('x.gif')``."""
    import matplotlib.pyplot as plt
    from matplotlib.animation import FuncAnimation

    states = [s for s in replay(path) if not sounding_only or s["type"] in ("sounding_load", "edit", "reset")]
    fig, axes = plt.subplots(1, 3, figsize=(12, 4), gridspec_kw={"width_ratios": [1.3, 1, 1]})
    return FuncAnimation(fig, lambda k: plot_state(states[k], axes), frames=len(states), interval=interval_ms)


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 1
    tables = load_many([f for pattern in argv for f in sorted(_glob.glob(pattern)) or [pattern]])
    with pd.option_context("display.width", 200, "display.max_columns", 30, "display.float_format", "{:.3f}".format):
        for name, df in summarize(tables).items():
            print(f"\n== {name} ==")
            print(df.to_string(index=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
