import {useEffect, useRef, useState} from 'react';
import {beatSeconds, firstDownbeat, tempoName, type ConstantGrid} from './constantBeatGrid';
import {energyEnvelope, gridFromMarks, type MarkFit} from './beatMarks';
import {loadSpectrumAudio} from './spectrumAudioLoader';

const BUCKETS = 400;
const stamp = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
type Props = {api: string; job: string | undefined; duration: number; window: {start: number; end: number};
  grid: ConstantGrid; playhead: number; onApply: (grid: ConstantGrid) => void;
  /** Receives the "mark now" action, so the always-visible metronome bar can offer it. */
  onMarkNow?: (mark: () => void) => void};

/** Beat times of a grid inside a window, with bar starts flagged. */
function gridLines(grid: ConstantGrid, start: number, end: number) {
  const beat = beatSeconds(grid), first = firstDownbeat(grid), lines: {time: number; down: boolean}[] = [];
  for (let k = Math.ceil((start - first) / beat - 1e-6); first + k * beat < end - 1e-6; k++)
    lines.push({time: first + k * beat, down: ((k % grid.beatsPerBar) + grid.beatsPerBar) % grid.beatsPerBar === 0});
  return lines;
}

/** PBI-07h: a timeline of the loop where beats are marked by ear (button / space) or by eye (click a peak). */
export function BeatMarkTimeline({api, job, duration, window: view, grid, playhead, onApply, onMarkNow}: Props) {
  const [marks, setMarks] = useState<number[]>([]), [fit, setFit] = useState<MarkFit | null>(null);
  const [energy, setEnergy] = useState<number[] | null>(null), [note, setNote] = useState('');
  const playheadRef = useRef(playhead); playheadRef.current = playhead;
  const length = view.end - view.start, at = (t: number) => `${((t - view.start) / length) * 100}%`;
  const add = (t: number) => { setFit(null); setMarks(m => [...m, +t.toFixed(3)]); };
  useEffect(() => { onMarkNow?.(() => add(playheadRef.current)); }, [onMarkNow]);

  useEffect(() => {
    setEnergy(null); setNote('');
    if (!job) return;
    const controller = new AbortController(), endpoint = `${api}/api/v1/jobs/${encodeURIComponent(job)}`;
    void (async () => {
      try {
        const r = await fetch(`${endpoint}/root-practice`, {signal: controller.signal});
        const fingerprint = r.ok ? (await r.json())?.document?.source?.fingerprint : null;
        if (typeof fingerprint !== 'string') throw Error();
        const slice = await loadSpectrumAudio({url: `${endpoint}/root-practice/audio/spectrum?fingerprint=${fingerprint}`,
          fallbackUrl: `${endpoint}/root-practice/audio?fingerprint=${fingerprint}`, sourceDuration: duration,
          minTime: view.start, maxTime: view.end, focused: true, forceRefresh: false, signal: controller.signal});
        if (!controller.signal.aborted) setEnergy(energyEnvelope(slice.channels, slice.rate, slice.offset, view.start, view.end, BUCKETS));
      } catch { if (!controller.signal.aborted) setNote('聲音圖暫時無法載入；仍可邊聽邊標。'); }
    })();
    return () => controller.abort();
  }, [api, job, duration, view.start, view.end]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null, tag = target?.tagName;
      if (e.code !== 'Space' || e.repeat || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      // A focused button (e.g. play, just pressed) must not be pressed again by space: space marks a beat here.
      e.preventDefault(); if (tag === 'BUTTON') target!.blur();
      add(playheadRef.current);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const visible = marks.filter(t => t >= view.start && t <= view.end);
  return <div className="beat-timeline" role="group" aria-label="拍點時間軸">
    <p className="beat-timeline-help">播放時聽到一拍就按下方的「標記拍點」（電腦可按空白鍵）；也可以直接點時間軸上的聲音高峰。<strong>第一下請標在小節的第一拍</strong>。點標記可刪除。</p>
    {fit ? <p className="beat-timeline-preview" role="status">
      {`預覽：${tempoName(fit.grid.bpm, fit.grid.beatsPerBar)}・第一拍 ${fit.grid.anchor.toFixed(2)} 秒（標記與拍線平均相差 ${Math.round(fit.errorMs)} 毫秒）。虛線是預覽的拍線。`}
      <button type="button" onClick={() => { onApply(fit.grid); setFit(null); }}>套用</button>
      <button type="button" onClick={() => setFit(null)}>取消</button>
    </p> : null}
    <div className="beat-timeline-area" aria-label="拍點時間軸畫面" onClick={e => {
      const box = e.currentTarget.getBoundingClientRect();
      add(view.start + Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * length);
    }}>
      {energy ? <svg className="beat-energy" viewBox={`0 0 ${BUCKETS} 100`} preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`0,100 ${energy.map((v, i) => `${i + .5},${100 - v * 96}`).join(' ')} ${BUCKETS},100`}/>
      </svg> : null}
      {gridLines(grid, view.start, view.end).map(l => <span key={l.time} className={`beat-line${l.down ? ' down' : ''}`} style={{left: at(l.time)}}/>)}
      {fit ? gridLines(fit.grid, view.start, view.end).map(l => <span key={`p${l.time}`} className={`preview-line${l.down ? ' down' : ''}`} style={{left: at(l.time)}}/>) : null}
      {visible.map((t, i) => <button key={`${t}-${i}`} type="button" className="beat-mark" style={{left: at(t)}}
        aria-label={`拍點 ${stamp(t)}，點一下刪除`} onClick={e => { e.stopPropagation(); setFit(null); setMarks(m => { const j = m.indexOf(t); return m.filter((_, x) => x !== j); }); }}/>)}
      {playhead >= view.start && playhead <= view.end ? <span className="beat-playhead" style={{left: at(playhead)}}/> : null}
    </div>
    {note ? <p className="beat-timeline-note">{note}</p> : null}
    <div className="beat-timeline-actions">
      <button type="button" disabled={marks.length < 4} onClick={() => { const next = gridFromMarks(marks, grid.beatsPerBar, duration); setFit(next); setNote(next ? '' : '這些標記算不出穩定的速度：請確認每一拍都有標，再多標幾拍。'); }}>用標記對齊拍格</button>
      <button type="button" disabled={!marks.length} onClick={() => { setMarks([]); setFit(null); }}>清除標記</button>
      <small>{marks.length < 4 ? `已標 ${marks.length} 個；至少標 4 個拍點才能對齊。` : `已標 ${marks.length} 個拍點。`}</small>
    </div>

  </div>;
}
