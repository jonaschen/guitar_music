import type {SongScore} from './types';

/** PBI-02: how far one fingering choice reaches. Pure planning; callers own history/undo. */
type Chord = SongScore['chords'][number];
type Voicing = NonNullable<Chord['available_voicings']>[number];
export type FingeringScope = 'single' | 'section' | 'song';
export type ScopeSection = {id: string; start: number; end: number; name: string};
export type FingeringPlan = {
  scope: FingeringScope;
  selectedId: string;
  shapeSymbol: string;
  section: ScopeSection | null;
  targetIds: string[];
  /** Same-name chords whose fingering the user chose earlier; never overwritten in bulk. */
  skippedManualIds: string[];
};

const NO_CHORD = new Set(['n', 'nc', 'n.c.', 'no_chord']);
/** Identity used for matching: the shape name including any slash bass (C/E ≠ C). */
export const shapeSymbolOf = (chord: Chord) => (chord.shape_symbol || chord.symbol).trim();
const isManualFingering = (chord: Chord) => chord.origin === 'user' && !!chord.voicing_id;
/** A chord belongs to the section in which it starts (half-open interval). */
export const sectionAt = (sections: ScopeSection[] | null, time: number) =>
  sections?.find(s => time >= s.start && time < s.end) ?? null;

export function planFingeringScope(chords: Chord[], selectedId: string, voicingId: string | null,
  scope: FingeringScope, sections: ScopeSection[] | null): FingeringPlan {
  const selected = chords.find(c => c.id === selectedId);
  if (!selected) throw new Error('找不到所選和弦，請重新點選。');
  const shapeSymbol = shapeSymbolOf(selected);
  const section = scope === 'section' ? sectionAt(sections, selected.start) : null;
  if (scope === 'section' && !section) throw new Error('找不到所選和弦所在的歌曲段落，請改選其他範圍。');
  const inScope = (chord: Chord) => scope === 'song' || (scope === 'section' && chord.start >= section!.start && chord.start < section!.end);
  const targetIds: string[] = [], skippedManualIds: string[] = [];
  for (const chord of chords) {
    if (chord.id === selectedId) { if (chord.voicing_id !== voicingId || voicingId === null) targetIds.push(chord.id); continue; }
    if (scope === 'single' || !inScope(chord) || NO_CHORD.has(chord.symbol.trim().toLowerCase()) || shapeSymbolOf(chord) !== shapeSymbol) continue;
    if (voicingId !== null && chord.voicing_id === voicingId) continue;
    (isManualFingering(chord) ? skippedManualIds : targetIds).push(chord.id);
  }
  return {scope, selectedId, shapeSymbol, section, targetIds, skippedManualIds};
}

export function applyFingeringPlan(chords: Chord[], plan: FingeringPlan, voicing: Voicing, voicings: Voicing[], capo: number): Chord[] {
  if (voicing.symbol !== plan.shapeSymbol || voicing.capo !== capo || voicing.tags.includes('incomplete'))
    throw new Error('這個按法與所選和弦或 Capo 不符，原譜保留；請重新選擇。');
  const targets = new Set(plan.targetIds);
  const present = chords.filter(c => targets.has(c.id));
  if (present.length !== targets.size || present.some(c => shapeSymbolOf(c) !== plan.shapeSymbol))
    throw new Error('和弦已改變，原譜保留；請重新選擇套用範圍。');
  return chords.map(c => targets.has(c.id) ? {...c, voicing_id: voicing.id, available_voicings: voicings, origin: 'user', edited: true} : c);
}

/** Read-only song-structure sections, accepted only for the same source and a gapless timeline. */
export function parseStructureSections(result: any, song: {duration_seconds: number; source_start_seconds?: number | null}): ScopeSection[] | null {
  const doc = result?.document;
  if (!doc || result.source_matches !== true || !Array.isArray(doc.sections) || !doc.sections.length) return null;
  const duration = Number(doc.source?.duration), start = Number(doc.source?.source_start ?? 0);
  if (Math.abs(duration - song.duration_seconds) > 1e-6 || Math.abs(start - (song.source_start_seconds ?? 0)) > 1e-6) return null;
  let cursor = 0;
  const ids = new Set<string>(), list: ScopeSection[] = [];
  for (const s of doc.sections) {
    if (typeof s?.id !== 'string' || ids.has(s.id) || typeof s.display_label !== 'string' ||
      !Number.isFinite(s.start) || !Number.isFinite(s.end) || Math.abs(s.start - cursor) > 1e-9 || s.end <= s.start) return null;
    ids.add(s.id); cursor = s.end;
    list.push({id: s.id, start: s.start, end: s.end, name: s.display_label});
  }
  return Math.abs(cursor - duration) > 1e-6 ? null : list;
}
