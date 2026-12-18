"""PBI-09d step 2: the working score's chords are the one truth (PO 2026-12-18).

Adopting chords in section practice or the studio replaces only the spans that changed; everything else in the
working score (hand edits elsewhere, lyrics, sections, roots) stays."""
from copy import deepcopy
from types import SimpleNamespace

from httpx import ASGITransport, AsyncClient

from app.api import app, get_job_service, get_revision_store
from app.chord_practice_api import get_chord_practice_store, get_chord_structure_path
from app.models.score import SongScore
from app.services.revisions import RevisionStore
from app.services.score_chords import apply_chord_changes
from tests.test_chord_practice import edited, setup  # noqa: F401  (fixture)


def chords(score):
    return [(c.start, c.end, c.symbol) for c in sorted(score.chords, key=lambda c: c.start)]


def working_from(job_score):
    data = job_score.model_dump(mode='json')
    data['provenance']['parameters'] = {**data['provenance'].get('parameters', {}), 'analysis_source_job_id': 'song'}
    # A hand edit on the chord page outside the practised section, and a lyric.
    data['chords'] = [c for c in data['chords'] if c['start'] < 10] + [
        {'id': 'hand', 'start': 10.0, 'end': 12.0, 'symbol': 'D', 'origin': 'user', 'edited': True}]
    data['bar_notes'] = [{'bar': 3, 'lyric': '副歌', 'notation': ''}]
    return SongScore.model_validate(data)


def test_only_changed_spans_are_replaced_and_undo_brings_back_the_analysis_chord(setup):
    s = setup
    score = working_from(s.job.score)
    adopted = apply_chord_changes(score, s.initial, edited(s))
    assert chords(adopted) == [(0.0, 4.0, 'C'), (4.0, 8.0, 'Am7/E'), (10.0, 12.0, 'D')]
    assert [c.origin for c in sorted(adopted.chords, key=lambda c: c.start)][1] == 'user'
    assert adopted.bar_notes == score.bar_notes
    # Nothing changed: nothing to write.
    assert apply_chord_changes(adopted, edited(s), edited(s)) is None
    undone = deepcopy(edited(s)); undone['segments'][1].update(symbol=None, status='pending')
    back = apply_chord_changes(adopted, edited(s), undone)
    assert chords(back) == [(0.0, 4.0, 'C'), (4.0, 8.0, 'C'), (10.0, 12.0, 'D')]
    # An explicit "no chord" leaves the span empty.
    silent = deepcopy(edited(s)); silent['segments'][1].update(symbol='N.C.')
    assert chords(apply_chord_changes(score, s.initial, silent)) == [(0.0, 4.0, 'C'), (10.0, 12.0, 'D')]


async def test_adopting_in_section_practice_updates_only_that_span_of_the_working_score(setup, tmp_path):
    s = setup
    revisions = RevisionStore(tmp_path / 'revisions')
    service = SimpleNamespace(get=lambda _: s.job, store=SimpleNamespace(job_dir=lambda _: s.audio))
    app.dependency_overrides.update({get_job_service: lambda: service, get_chord_practice_store: lambda: s.store,
                                     get_chord_structure_path: lambda: s.structure.path, get_revision_store: lambda: revisions})
    base = '/api/v1/jobs/song/chord-practice'
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
            # No working score yet: adopting creates one from the analysis, named for this song.
            body = dict(expected_version=0, structure_version=1, section_id='chorus', document=edited(s))
            assert (await client.put(base, json=body)).status_code == 200
            first = (await client.get('/jobs/song/working-score')).json()['score']
            assert [(c['start'], c['end'], c['symbol']) for c in first['chords']][:2] == [(0.0, 4.0, 'C'), (4.0, 8.0, 'Am7/E')]
            # Later edits on the chord page are kept by the next adoption.
            revisions.save(working_from(SongScore.model_validate(first)))
            body = dict(expected_version=1, structure_version=1, section_id='chorus', document=deepcopy(edited(s)))
            body['document']['segments'][1].update(symbol='F', status='confirmed')
            assert (await client.put(base, json=body)).status_code == 200
            now = SongScore.model_validate((await client.get('/jobs/song/working-score')).json()['score'])
            assert chords(now) == [(0.0, 4.0, 'C'), (4.0, 8.0, 'F'), (10.0, 12.0, 'D')]
            assert [(n.bar, n.lyric) for n in now.bar_notes] == [(3, '副歌')]
    finally:
        for dependency in (get_job_service, get_chord_practice_store, get_chord_structure_path, get_revision_store):
            app.dependency_overrides.pop(dependency, None)
