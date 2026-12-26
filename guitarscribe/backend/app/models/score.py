from pydantic import ConfigDict, BaseModel, Field, model_validator
from typing import Optional, Literal
from .analysis import AccidentalPreference, BeatInfo, ChordEvent, MelodyNote, RhythmSuggestion
from .lyrics import LyricsTrack

class SongInfo(BaseModel):
    title: str = "Unknown"
    source_type: str = "local"
    source_url: Optional[str] = None
    duration_seconds: float = 0.0
    source_start_seconds: float = Field(default=0, ge=0, allow_inf_nan=False)

class AnalysisSummary(BaseModel):
    timing_status: Literal['metered', 'unmetered'] = 'metered'
    key: str = "C"
    mode: str = "major"
    bpm: float = 120.0
    time_signature: str = "4/4"
    capo: int = 0
    confidence: float = 0.0
    warnings: list[str] = Field(default_factory=list)

    @property
    def beat_unit(self) -> int:
        """Note value of one saved beat: 4 = quarter, 8 = eighth as in 6/8."""
        unit = self.time_signature.partition('/')[2]
        return int(unit) if unit.isdigit() and int(unit) > 0 else 4

    @property
    def beat_seconds(self) -> float:
        """Length of one saved beat; bpm counts quarter notes, whatever the meter."""
        return 60 / max(self.bpm, 1) * 4 / self.beat_unit

class KeySignature(BaseModel):
    key: str = "C"
    mode: str = "major"

class KeyContext(BaseModel):
    source: KeySignature = Field(default_factory=KeySignature)
    target: KeySignature = Field(default_factory=KeySignature)
    shape: KeySignature = Field(default_factory=KeySignature)
    sounding: KeySignature = Field(default_factory=KeySignature)
    transpose_semitones: int = 0
    accidental_preference: AccidentalPreference = AccidentalPreference.AUTO
    audio_matches_notation: bool = True

class GuitarSettings(BaseModel):
    tuning: list[int] = Field(default_factory=lambda: [40, 45, 50, 55, 59, 64])
    tuning_name: str = "EADGBE"
    capo: int = Field(default=0, ge=0, le=12)
    max_capo: int = Field(default=8, ge=0, le=12)
    max_fret: int = Field(default=15, ge=1, le=24)
    handedness: str = "right"
    difficulty: str = "beginner"
    tab_preference: str = "balanced"

class Provenance(BaseModel):
    beat_engine: str = ""
    chord_engine: str = ""
    melody_engine: str = ""
    beat_engine_version: str = ""
    chord_engine_version: str = ""
    melody_engine_version: str = ""
    tempo_map_version: str = "legacy-beat-grid-v1"
    parameters: dict[str, str | int | float | bool] = Field(default_factory=dict)

class MelodyEditRecord(BaseModel):
    id: str
    operation: str
    created_at: str
    source_job_id: str | None = None
    intent: Literal["unclassified"] = "unclassified"
    transpose_semitones: int = 0
    before: list[MelodyNote] = Field(default_factory=list)
    after: list[MelodyNote] = Field(default_factory=list)


class SongRange(BaseModel):
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)


class BarNote(BaseModel):
    """One bar's lyric and jianpu, keyed by bar number so a new beat grid keeps it on its bar (PBI-09a)."""
    model_config = ConfigDict(extra="forbid")
    bar: int = Field(ge=0, le=6000)
    lyric: str = Field(default="", max_length=2000)
    notation: str = Field(default="", max_length=2000)
    from_line: str | None = Field(default=None, max_length=80)


class ScoreSection(BaseModel):
    """A song section starting at a bar number; it runs until the next section (PBI-09b)."""
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=160, pattern=r"^[A-Za-z0-9_+-]+$")
    label: str = Field(min_length=1, max_length=40)
    display_label: str = Field(min_length=1, max_length=120)
    from_bar: int = Field(ge=0, le=6000)
    snap_seconds: float = Field(default=0.0, allow_inf_nan=False)


class SectionsSource(BaseModel):
    model_config = ConfigDict(extra="forbid")
    structure_version: int = Field(ge=0)


class ScoreRoot(BaseModel):
    """A root decision from root practice, kept in seconds: it follows the original's time (PBI-09c)."""
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)
    root: int | None = Field(default=None, ge=0, le=11)
    status: Literal["confirmed", "unsure"]
    original_root: int | None = Field(default=None, ge=0, le=11)

    @model_validator(mode="after")
    def consistent(self):
        if self.end <= self.start or (self.status == "confirmed") != (self.root is not None):
            raise ValueError("Invalid root decision")
        return self


class RootsSource(BaseModel):
    model_config = ConfigDict(extra="forbid")
    root_version: int = Field(ge=0)


class SongScore(BaseModel):
    schema_version: str = "1.0"
    song: SongInfo = Field(default_factory=SongInfo)
    analysis: AnalysisSummary = Field(default_factory=AnalysisSummary)
    key_context: KeyContext = Field(default_factory=KeyContext)
    beats: list[BeatInfo] = Field(default_factory=list)
    chords: list[ChordEvent] = Field(default_factory=list)
    melody: list[MelodyNote] = Field(default_factory=list)
    melody_edits: list[MelodyEditRecord] = Field(default_factory=list)
    rhythm: RhythmSuggestion = Field(default_factory=RhythmSuggestion)
    guitar: GuitarSettings = Field(default_factory=GuitarSettings)
    provenance: Provenance = Field(default_factory=Provenance)
    lyrics: LyricsTrack | None = None
    song_range: SongRange | None = None
    bar_notes: list[BarNote] | None = Field(default=None, max_length=6000)
    sections: list[ScoreSection] | None = Field(default=None, max_length=2000)
    sections_from: SectionsSource | None = None
    roots: list[ScoreRoot] | None = Field(default=None, max_length=6000)
    roots_from: RootsSource | None = None

    @model_validator(mode="after")
    def validate_song_range(self):
        if self.analysis.timing_status == 'unmetered' and (self.beats or self.analysis.bpm != 0 or self.analysis.time_signature):
            raise ValueError('Unmetered scores must not expose an inferred tempo, meter or beat grid')
        if self.bar_notes and len({n.bar for n in self.bar_notes}) != len(self.bar_notes):
            raise ValueError("Each bar holds at most one bar note")
        if self.sections and any(b.from_bar <= a.from_bar for a, b in zip(self.sections, self.sections[1:])):
            raise ValueError("Sections must start on rising bar numbers")
        if self.sections and len({s.id for s in self.sections}) != len(self.sections):
            raise ValueError("Section IDs must be unique")
        if self.roots and any(b.start < a.end - 1e-7 for a, b in zip(self.roots, self.roots[1:])):
            raise ValueError("Root decisions must be ordered and must not overlap")
        if self.song_range and not 0 <= self.song_range.start < self.song_range.end <= self.song.duration_seconds:
            raise ValueError("Song range must stay within the source duration and have positive length")
        return self
