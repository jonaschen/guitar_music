"""Whole-song chord simplification candidates for practice.

Reuses the analysis post-processor's simplification rule so a candidate is
exactly what that complexity would have produced, without re-running models.
Pure: never mutates the input score and never touches any store; only
machine chords whose symbol actually changes are rewritten.
"""
from pydantic import BaseModel

from ..models.analysis import ChordComplexity, ChordEvent
from ..models.score import SongScore
from ..postprocess.chords import ChordPostProcessor
from ..postprocess.harmony import apply_harmonic_context
from .voicings import ChordVoicingProvider

NO_CHORD = {'n', 'nc', 'n.c.', 'no_chord'}


class SimplifiedChord(BaseModel):
    id: str
    start: float
    end: float
    before: str
    after: str


class ChordSimplificationPlan(BaseModel):
    level: ChordComplexity
    score: SongScore
    changed: list[SimplifiedChord]
    kept_manual_ids: list[str]


def _simplify(symbol: str | None, level: ChordComplexity) -> str | None:
    if symbol is None:
        return None
    probe = ChordEvent(id='probe', start=0, end=0, symbol=symbol)
    return ChordPostProcessor().simplify([probe], level)[0].symbol


def _is_manual(chord: ChordEvent) -> bool:
    return chord.origin == 'user' or chord.edited


def plan_chord_simplification(score: SongScore, level: ChordComplexity, provider=None) -> ChordSimplificationPlan:
    if level == ChordComplexity.FULL:
        raise ValueError('Full complexity is not a simplification.')
    provider = provider or ChordVoicingProvider()
    result = score.model_copy(deep=True)
    changed: list[SimplifiedChord] = []
    kept: list[str] = []
    for chord in result.chords:
        if chord.symbol.strip().lower() in NO_CHORD:
            continue
        after = _simplify(chord.symbol, level)
        if after == chord.symbol:
            continue
        if _is_manual(chord):
            kept.append(chord.id)
            continue
        changed.append(SimplifiedChord(id=chord.id, start=chord.start, end=chord.end, before=chord.symbol, after=after))
        chord.symbol = after
        chord.source_symbol = _simplify(chord.source_symbol, level)
        chord.shape_symbol = _simplify(chord.shape_symbol, level)
        chord.available_voicings = provider.get(chord.shape_symbol or chord.symbol, capo=result.analysis.capo,
                                                max_fret=result.guitar.max_fret)
        chord.voicing_id = chord.available_voicings[0].id if chord.available_voicings else None
    if changed:
        # Theory labels depend on neighbours; refresh them only on rewritten chords.
        target = result.key_context.target
        annotated = apply_harmonic_context([c.model_copy(deep=True) for c in result.chords], target.key, target.mode,
                                           correction_threshold=0.0)
        ids = {item.id for item in changed}
        for chord, fresh in zip(result.chords, annotated):
            if chord.id in ids:
                chord.roman_numeral = fresh.roman_numeral
                chord.harmonic_function = fresh.harmonic_function
                chord.theory_confidence = fresh.theory_confidence
    return ChordSimplificationPlan(level=level, score=result, changed=changed, kept_manual_ids=kept)
