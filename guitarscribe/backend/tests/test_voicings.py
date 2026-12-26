import pytest

from app.services.voicings import ChordVoicingProvider


def test_common_open_voicing_is_available():
    voicings = ChordVoicingProvider().get("G", capo=2)
    assert voicings[0].id == "open-g"
    assert voicings[0].capo == 2
    assert len(voicings) >= 4
    assert voicings[1].base_fret == 3


def test_unknown_chord_gets_a_playable_root_note_fallback():
    voicings = ChordVoicingProvider().get("Cmaj9")
    assert voicings[0].id == "root-note-Cmaj9"
    assert "incomplete" in voicings[0].tags


def test_too_high_voicing_returns_empty_list():
    assert ChordVoicingProvider().get("G", max_fret=2) == []


def test_closed_major_and_minor_shapes_are_available():
    major_tags = {tag for voicing in ChordVoicingProvider().get("Bb") for tag in voicing.tags}
    minor_tags = {tag for voicing in ChordVoicingProvider().get("F#m") for tag in voicing.tags}
    assert {"e-shape", "a-shape"} <= major_tags
    assert {"e-shape", "a-shape"} <= minor_tags


def test_major_triad_exposes_complete_caged_shape_family():
    shape_tags = {tag for voicing in ChordVoicingProvider().get("C") for tag in voicing.tags}

    assert {"c-shape", "a-shape", "g-shape", "e-shape", "d-shape"} <= shape_tags


def test_minor_triad_omits_impractical_c_and_g_shapes_but_keeps_three_anchors():
    shape_tags = {tag for voicing in ChordVoicingProvider().get("Cm") for tag in voicing.tags}

    assert {"a-shape", "e-shape", "d-shape"} <= shape_tags
    assert "c-shape" not in shape_tags
    assert "g-shape" not in shape_tags


@pytest.mark.parametrize('quality,steps', [('dim', {0, 3, 6}), ('aug', {0, 4, 8}), ('sus2', {0, 2, 7}), ('sus4', {0, 5, 7}),
                                           ('dim7', {0, 3, 6, 9}), ('add9', {0, 2, 4, 7}), ('5', {0, 7})])
@pytest.mark.parametrize('root,pitch', [('C', 0), ('C#', 1), ('Db', 1), ('D', 2), ('Eb', 3), ('E', 4), ('F', 5), ('F#', 6),
                                        ('G', 7), ('Ab', 8), ('A', 9), ('Bb', 10), ('B', 11)])
def test_other_triads_and_added_notes_have_complete_playable_shapes(root, pitch, quality, steps):
    tuning = (40, 45, 50, 55, 59, 64)
    voicings = ChordVoicingProvider().get(root + quality, capo=2)
    assert voicings and len({v.id for v in voicings}) == len(voicings)
    for voicing in voicings:
        assert 'incomplete' not in voicing.tags and 'root-note' not in voicing.tags and voicing.capo == 2
        sounding = [t + f for t, f in zip(tuning, voicing.frets) if f is not None]
        assert {p % 12 for p in sounding} == {(pitch + s) % 12 for s in steps}
        assert sounding[0] == min(sounding) and sounding[0] % 12 == pitch
        pressed = [f for f in voicing.frets if f]
        assert max(voicing.frets, key=lambda f: f or 0) <= 15 and max(pressed) - min(pressed) <= 3
        # Every pressed string has a finger, open and muted ones have none, and one finger holds one fret.
        assert all((finger is not None) == bool(fret) for fret, finger in zip(voicing.frets, voicing.fingers))
        held = {}
        for fret, finger in zip(voicing.frets, voicing.fingers):
            if finger: assert held.setdefault(finger, fret) == fret


def test_unknown_chord_types_still_do_not_claim_a_full_shape():
    assert all('incomplete' in v.tags for v in ChordVoicingProvider().get('Cmaj9'))
