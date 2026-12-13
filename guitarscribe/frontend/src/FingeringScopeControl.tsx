import {useEffect, useMemo, useState} from 'react';
import {parseStructureSections, planFingeringScope, type FingeringScope, type ScopeSection} from './fingeringScope';
import type {SongScore} from './types';

/** Read-only song-structure sections for the current song; null when absent, changed or unreadable. */
export function useStructureSections(api: string, jobId: string | undefined, song: SongScore['song'] | undefined) {
  const [sections, setSections] = useState<ScopeSection[] | null>(null);
  const duration = song?.duration_seconds, sourceStart = song?.source_start_seconds;
  useEffect(() => {
    setSections(null);
    if (!jobId || duration === undefined) return;
    const controller = new AbortController();
    void fetch(`${api}/api/v1/jobs/${encodeURIComponent(jobId)}/song-structure`, {signal: controller.signal})
      .then(async response => response.ok ? response.json() : null)
      .then(result => { if (!controller.signal.aborted) setSections(parseStructureSections(result, {duration_seconds: duration, source_start_seconds: sourceStart})); })
      .catch(() => { if (!controller.signal.aborted) setSections(null); });
    return () => controller.abort();
  }, [api, jobId, duration, sourceStart]);
  return sections;
}

type Props = {
  chords: SongScore['chords']; selectedId: string; sections: ScopeSection[] | null;
  value: FingeringScope; onChange: (scope: FingeringScope) => void; notice: string;
};

/** Shows how many chords each scope would change before a fingering is chosen. */
export function FingeringScopeControl({chords, selectedId, sections, value, onChange, notice}: Props) {
  const previews = useMemo(() => {
    const preview = (scope: FingeringScope) => { try { return planFingeringScope(chords, selectedId, null, scope, sections); } catch { return null; } };
    return {section: preview('section'), song: preview('song')};
  }, [chords, selectedId, sections]);
  const kept = (count: number) => count ? `，保留 ${count} 個手動指定` : '';
  const options: Array<[FingeringScope, string]> = [['single', '只改這一次']];
  if (previews.section) options.push(['section', `目前段落「${previews.section.section!.name}」內同名和弦（${previews.section.targetIds.length} 個${kept(previews.section.skippedManualIds.length)}）`]);
  if (previews.song) options.push(['song', `全曲同名同低音 ${previews.song.shapeSymbol}（${previews.song.targetIds.length} 個${kept(previews.song.skippedManualIds.length)}）`]);
  return <div className="fingering-scope">
    <div role="radiogroup" aria-label="按法套用範圍">
      {options.map(([scope, label]) => <label key={scope}>
        <input type="radio" name="fingering-scope" checked={value === scope} onChange={() => onChange(scope)}/> {label}
      </label>)}
    </div>
    {!previews.section ? <p className="fingering-scope-hint">尚未整理歌曲結構或來源已變動，暫不提供段落範圍。</p> : null}
    <p className="fingering-scope-hint">不同低音（例如 C/E 與 C）分開計算；你手動指定過的按法不會被批次覆蓋。</p>
    <p role="status" aria-label="按法套用結果">{notice}</p>
  </div>;
}
