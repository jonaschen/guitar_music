export type AccidentalPreference = "auto" | "sharps" | "flats";

export type SongScore = {
  song_range?: { start: number; end: number } | null;
  schema_version: string;
  song: {
    title: string;
    source_type: string;
    source_url?: string | null;
    duration_seconds: number;
    source_start_seconds?: number;
  };
  analysis: {
    timing_status?: "metered" | "unmetered";
    key: string;
    mode: string;
    bpm: number;
    time_signature: string;
    capo: number;
    confidence: number;
    warnings: string[];
  };
  key_context: {
    source: { key: string; mode: string };
    target: { key: string; mode: string };
    shape: { key: string; mode: string };
    sounding: { key: string; mode: string };
    transpose_semitones: number;
    accidental_preference: AccidentalPreference;
    audio_matches_notation: boolean;
  };
  beats: Array<{
    time: number;
    beat: number;
    measure: number;
    confidence: number;
  }>;
  chords: Array<{
    id: string;
    start: number;
    end: number;
    symbol: string;
    detected_symbol?: string | null;
    source_symbol?: string | null;
    shape_symbol?: string | null;
    confidence: number;
    origin: string;
    edited: boolean;
    voicing_id?: string | null;
    available_voicings?: Array<{
      id: string;
      symbol: string;
      shape_symbol: string;
      frets: Array<number | null>;
      fingers: Array<number | null>;
      base_fret: number;
      capo: number;
      difficulty: number;
      tags: string[];
    }>;
    roman_numeral?: string | null;
    harmonic_function?: string | null;
    theory_confidence?: number | null;
    needs_review?: boolean;
    review_reasons?: string[];
    label_candidates?: Array<{
      label: string;
      score: number;
      acoustic_rank: number;
      decoder_selected: boolean;
    }>;
  }>;
  melody: Array<{
    id: string;
    start: number;
    end: number;
    midi: number;
    note: string;
    source_midi?: number | null;
    source_note?: string | null;
    confidence: number;
    string?: number | null;
    fret?: number | null;
    origin: string;
    edited: boolean;
  }>;
  guitar: { tuning: number[]; tuning_name: string; capo: number; max_capo: number; max_fret: number; handedness: string; difficulty: string; tab_preference: string; };
  melody_edits?: Array<{ id: string; operation: string; created_at: string; source_job_id?: string | null;
    intent: "unclassified"; transpose_semitones: number; before: SongScore["melody"]; after: SongScore["melody"] }>;
  rhythm: {
    accents?: number[];
    subdivision: number;
    pattern_id: string;
    display: Array<string | null>;
    confidence: number;
    label: string;
  };
  lyrics?: LyricsTrack | null;
  /** Per-bar lyric and jianpu, keyed by bar number (PBI-09a). */
  bar_notes?: Array<{ bar: number; lyric: string; notation: string; from_line?: string }> | null;
  /** Song sections by bar number (PBI-09b); seconds come from the current grid. */
  sections?: Array<{ id: string; label: string; display_label: string; from_bar: number; snap_seconds: number }> | null;
  sections_from?: { structure_version: number } | null;
  /** Root decisions in seconds (PBI-09c); they follow the original's time. */
  roots?: Array<{ id: string; start: number; end: number; root: number | null; status: 'confirmed' | 'unsure'; original_root: number | null }> | null;
  roots_from?: { root_version: number } | null;
  provenance: {
    beat_engine: string;
    chord_engine: string;
    melody_engine: string;
    beat_engine_version?: string;
    chord_engine_version?: string;
    melody_engine_version?: string;
    tempo_map_version?: string;
    parameters?: Record<string, string | number | boolean>;
  };
};

export type JobStatus =
  | "queued"
  | "resolving"
  | "preprocessing"
  | "beat_analysis"
  | "chord_analysis"
  | "vocal_separation"
  | "melody_analysis"
  | "postprocessing"
  | "completed"
  | "failed"
  | "cancelled";

export interface AnalysisJob {
  id: string;
  retry_of?: string | null;
  can_retry?: boolean;
  status: JobStatus;
  progress: number;
  message: string;
  melody_mode: string;
  separate_vocals: boolean;
  chord_complexity: string;
  source_type: "local" | "youtube";
  source_url?: string | null;
  created_at: string;
  updated_at: string;
  error: string | null;
  score: SongScore | null;
  artifacts?: string[];
}

export type LyricsTrack = {
  id: string;
  language: string;
  source: string;
  timing_level: string;
  raw_text: string;
  revision: number;
  lines: Array<{ id: string; order: number; start?: number | null; end?: number | null; text: string; confidence: number; origin: string; edited: boolean }>;
};


export type PlaybackTrack = "guitar" | "melody" | "metronome";

export type PlaybackManifest = {
  revision: string;
  duration_seconds: number;
  bpm: number;
  time_signature: string;
  events: Array<{
    id: string;
    track: PlaybackTrack;
    start: number;
    end: number;
    sustain_end?: number | null;
    pitches: number[];
    pitch_offsets: number[];
    pitch_velocities: number[];
    velocity: number;
    stroke: string | null;
    source_id: string | null;
  }>;
};
