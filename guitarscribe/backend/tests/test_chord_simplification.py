import pytest
from fastapi.testclient import TestClient

from app.api import app
from app.models.analysis import ChordComplexity, ChordEvent, ChordVoicing
from app.models.score import KeyContext, KeySignature, SongScore
from app.services.chord_simplification import plan_chord_simplification


def voicing(id_, symbol):
    return ChordVoicing(id=id_, symbol=symbol, shape_symbol=symbol, frets=[None, 3, 2, 0, 1, 0], base_fret=1, difficulty=1)


def chord(id_, start, symbol, **extra):
    return ChordEvent(id=id_, start=start, end=start + 2, symbol=symbol, source_symbol=extra.pop('source_symbol', symbol),
                      shape_symbol=extra.pop('shape_symbol', symbol), confidence=0.9, **extra)


def score():
    return SongScore(chords=[
        chord('a', 0, 'Cmaj7', voicing_id='mine-cmaj7', available_voicings=[voicing('mine-cmaj7', 'Cmaj7')]),
        chord('b', 2, 'Am7', roman_numeral='vi7', harmonic_function='tonic'),
        chord('c', 4, 'G7/B'),
        chord('d', 6, 'Fadd9', origin='user', edited=True, voicing_id='hand-picked'),
        chord('e', 8, 'N'),
        chord('f', 10, 'C'),
    ])


def test_standard_keeps_sevenths_and_slash_but_drops_extensions_and_manual_chords_stay():
    original = score()
    snapshot = original.model_dump()
    plan = plan_chord_simplification(original, ChordComplexity.STANDARD)
    by_id = {c.id: c for c in plan.score.chords}
    assert [c.symbol for c in plan.score.chords] == ['Cmaj7', 'Am7', 'G7/B', 'Fadd9', 'N', 'C']
    assert plan.changed == []
    assert plan.kept_manual_ids == ['d']
    assert by_id['d'].voicing_id == 'hand-picked'
    assert original.model_dump() == snapshot


def test_simple_reduces_to_major_or_minor_on_all_three_symbol_views_and_only_touches_changed_chords():
    original = score()
    snapshot = original.model_dump()
    plan = plan_chord_simplification(original, ChordComplexity.SIMPLE)
    by_id = {c.id: c for c in plan.score.chords}
    assert [c.symbol for c in plan.score.chords] == ['C', 'Am', 'G', 'Fadd9', 'N', 'C']
    assert [(c.id, c.before, c.after) for c in plan.changed] == [('a', 'Cmaj7', 'C'), ('b', 'Am7', 'Am'), ('c', 'G7/B', 'G')]
    assert plan.kept_manual_ids == ['d']
    for id_ in 'abc':
        changed = by_id[id_]
        assert changed.shape_symbol == changed.symbol and changed.source_symbol == changed.symbol
        assert changed.voicing_id and all(v.symbol == changed.symbol for v in changed.available_voicings)
        assert changed.origin == 'model' and changed.edited is False
    assert by_id['b'].roman_numeral == 'vi'
    # Timing, ids and every untouched chord stay byte-for-byte the same.
    assert [(c.id, c.start, c.end) for c in plan.score.chords] == [(c.id, c.start, c.end) for c in original.chords]
    for id_ in 'def':
        assert by_id[id_].model_dump() == next(c for c in original.chords if c.id == id_).model_dump()
    assert original.model_dump() == snapshot


def test_transposed_capo_symbols_are_simplified_in_their_own_key():
    base = SongScore(chords=[ChordEvent(id='x', start=0, end=2, symbol='Dm7', source_symbol='Cm7', shape_symbol='Bm7', confidence=0.9)])
    base.guitar.capo = 3
    base.analysis.capo = 3
    plan = plan_chord_simplification(base, ChordComplexity.SIMPLE)
    simplified = plan.score.chords[0]
    assert (simplified.symbol, simplified.source_symbol, simplified.shape_symbol) == ('Dm', 'Cm', 'Bm')
    assert simplified.available_voicings and all(v.capo == 3 and v.symbol == 'Bm' for v in simplified.available_voicings)


def test_simplification_is_idempotent():
    once = plan_chord_simplification(score(), ChordComplexity.SIMPLE).score
    again = plan_chord_simplification(once, ChordComplexity.SIMPLE)
    assert again.changed == []
    assert again.score.model_dump() == once.model_dump()


def test_full_is_not_a_simplification():
    with pytest.raises(ValueError):
        plan_chord_simplification(score(), ChordComplexity.FULL)


def test_api_returns_plan_without_touching_any_store():
    client = TestClient(app)
    body = {'score': score().model_dump(mode='json'), 'level': 'simple'}
    response = client.post('/scores/chord-simplification', json=body)
    assert response.status_code == 200
    data = response.json()
    assert [c['symbol'] for c in data['score']['chords']] == ['C', 'Am', 'G', 'Fadd9', 'N', 'C']
    assert data['kept_manual_ids'] == ['d']
    assert data['changed'][0] == {'id': 'a', 'start': 0.0, 'end': 2.0, 'before': 'Cmaj7', 'after': 'C'}
    assert client.post('/scores/chord-simplification', json={**body, 'level': 'full'}).status_code == 422


@pytest.mark.parametrize('before, after', [
    ('Bbdim', 'Bbdim'), ('Bdim7', 'Bdim'), ('Dm7b5', 'Ddim'), ('Dm7b5/C', 'Ddim'), ('F#m7b5/E', 'F#dim'),
    ('Bbaug', 'Bbaug'), ('C+', 'Caug'), ('Gsus4', 'Gsus4'), ('Dsus2', 'Dsus2'), ('Gmaj7', 'G'),
    ('Cm7', 'Cm'), ('Ebm6', 'Ebm'), ('C/E', 'C'), ('Bb6', 'Bb'), ('A7', 'A'),
])
def test_simple_keeps_the_triad_quality_instead_of_turning_it_into_a_different_chord(before, after):
    plan = plan_chord_simplification(SongScore(chords=[chord('x', 0, before)]), ChordComplexity.SIMPLE)
    assert plan.score.chords[0].symbol == after
