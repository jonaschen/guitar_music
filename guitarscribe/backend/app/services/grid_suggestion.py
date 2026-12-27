"""Suggest one steady beat grid for a song whose bars the analysis could not number.

Reads the beats already saved with the job; never analyses audio, edits a score or decides for
the player. The analysis only accepts bars of 3 or 4 beats, so a steady 6/8 song, or one with
a few missed beats, ends up without any grid. A song whose speed wanders gets no suggestion.
"""
import json
from collections import Counter
from math import isfinite

import numpy as np

METERS = (2, 3, 4, 6)
MIN_BEATS, MIN_DOWNBEATS = 32, 8
# Share of saved beats the grid must explain, and of bar starts that must agree on beat 1.
STEADY, SAME_FIRST_BEAT = .8, .8
MIN_COVERAGE = .5
# A song that moved shows it in one part: beats that agree with each other, but on another position.
PART_SECONDS, MIN_PART_BEATS, OWN_PULSE, MOVED = 30, 8, .8, .05
# A part does not fit when few beats are explained, or when nearly all sit between the beats.
# Counting double time still leaves half of them on the grid.
PART_EXPLAINED, PART_ON_GRID = .6, .4


def _times(values):
    if not isinstance(values, list) or any(isinstance(t, bool) or not isinstance(t, (int, float)) or not isfinite(t) or t < 0 for t in values):
        return None
    return np.array(values, dtype=float) if all(b > a for a, b in zip(values, values[1:])) else None


def _pulse(beats):
    """Beat length and phase that the most beats agree on, over the whole recording."""
    typical, span = float(np.median(np.diff(beats))), float(beats[-1] - beats[0])
    # Fine enough that the last beat moves by a tenth of a beat between two tries.
    tries = np.arange(typical * .96, typical * 1.04, .1 * typical * typical / span)
    period = max(tries, key=lambda p: abs(np.exp(2j * np.pi * beats / p).sum()))
    phase = float(np.angle(np.exp(2j * np.pi * beats / period).sum()) / (2 * np.pi) * period)
    for _ in range(5):
        index = np.round((beats - phase) / period)
        near = np.abs(beats - phase - index * period) <= .2 * period
        if near.sum() < MIN_BEATS:
            break
        period, phase = np.polyfit(index[near], beats[near], 1)
    # The page works in hundredths of a BPM: settle the phase for the tempo it will really use.
    bpm = round(60 / float(period), 2)
    period = 60 / bpm
    index = np.round((beats - phase) / period)
    return bpm, float(np.median(beats - index * period))


def _parts(beats, phase, period, on_grid, between, duration):
    """Whether any part keeps time somewhere else, and the time ranges whose beats miss the grid."""
    half, moved, off = period / 2, False, []
    edges = np.linspace(beats[0], beats[-1], max(1, round((beats[-1] - beats[0]) / PART_SECONDS)) + 1)
    part = np.clip(np.searchsorted(edges, beats, side='right') - 1, 0, len(edges) - 2)
    for i in range(len(edges) - 1):
        inside = part == i
        if inside.sum() < MIN_PART_BEATS:
            continue
        # Measured on half beats, so counting double time or the off-beat is not taken for a move.
        pull = np.exp(2j * np.pi * (beats[inside] - phase) / half).mean()
        moved |= bool(abs(pull) >= OWN_PULSE and abs(np.angle(pull)) / (2 * np.pi) * half > MOVED)
        if (on_grid | between)[inside].mean() < PART_EXPLAINED or on_grid[inside].mean() < PART_ON_GRID:
            start = 0 if i == 0 else round(float(edges[i]), 1)
            end = round(float(duration if i == len(edges) - 2 else edges[i + 1]), 1)
            if off and off[-1][1] == start:
                off[-1][1] = end
            else:
                off.append([start, end])
    return moved, off


def suggest_grid(beats, downbeats, duration):
    beats, downbeats = _times(beats), _times(downbeats)
    if beats is None or downbeats is None or len(beats) < MIN_BEATS or len(downbeats) < MIN_DOWNBEATS:
        return None
    if not isfinite(duration) or beats[-1] - beats[0] < MIN_COVERAGE * duration:
        return None
    bpm, phase = _pulse(beats)
    if not 20 <= bpm <= 300:
        return None
    period = 60 / bpm
    tolerance = min(.07, .2 * period)
    on_grid = np.abs(beats - phase - np.round((beats - phase) / period) * period) <= tolerance
    # Trackers often count double time or the off-beat for a while; the song itself stays steady.
    half = period / 2
    between = ~on_grid & (np.abs(beats - phase - np.round((beats - phase) / half) * half) <= min(.05, .2 * half))
    if (on_grid | between).mean() < STEADY:
        return None
    moved, off_ranges = _parts(beats, phase, period, on_grid, between, duration)
    if moved:
        return None
    index = np.round((downbeats - phase) / period).astype(int)
    gaps = Counter(np.diff(index).tolist())
    meter = max(METERS, key=lambda m: gaps[m])
    if not gaps[meter]:
        return None
    near = np.abs(downbeats - phase - index * period) <= tolerance
    first, agreeing = Counter((index[near] % meter).tolist()).most_common(1)[0]
    bar = period * meter
    return dict(bpm=bpm, beats_per_bar=meter, anchor=round(float((phase + first * period) % bar), 3),
                first_beat='likely' if agreeing / len(downbeats) >= SAME_FIRST_BEAT else 'unsure',
                beats_on_grid=int(on_grid.sum()), beats_between=int(between.sum()), beats_total=len(beats),
                off_ranges=off_ranges,
                downbeats_on_grid=int(agreeing), downbeats_total=len(downbeats))


def suggest_for_job(job, directory):
    """Works for jobs analysed long ago, because the rejected beats were kept."""
    score = job.score
    result = dict(job_id=job.id, duration_seconds=score.song.duration_seconds,
                  source_start_seconds=score.song.source_start_seconds, suggestion=None,
                  # Chords aligned to a wrong grid keep its error; these are the times before any alignment.
                  chord_times={c.id: [c.start, c.end] for c in score.chords})
    if score.analysis.timing_status != 'unmetered':
        return result | dict(reason='grid_available')
    path = directory / 'timing-rejection.json'
    if not path.is_file():
        return result | dict(reason='evidence_unavailable')
    try:
        evidence = json.loads(path.read_text())
        suggestion = suggest_grid(evidence['beats'], evidence['downbeats'], score.song.duration_seconds)
    except (ValueError, TypeError, KeyError, OSError):
        return result | dict(reason='evidence_unreadable')
    return result | dict(reason='steady_grid' if suggestion else 'no_steady_grid', suggestion=suggestion)
