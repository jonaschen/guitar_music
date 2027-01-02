import {useCallback, useEffect, useMemo, useRef, useState, type PointerEvent} from 'react';
import type {SongScore} from './types';
import {energyEnvelope} from './beatMarks';
import {nearestOnset, planBarMarks, savedBarMarks, type SpanOption} from './barMarks';
import {beatsInBar} from './barShift';
import {ChordLane} from './ChordLane';
import {tempoName} from './constantBeatGrid';
import {spectrumColor, type SpectrumData} from './rootSpectrum';
import {useLowEnd, useMarkKey} from './useLowEnd';

type Beats = SongScore['beats'];
/** 75.2, 1:15.2 or null. */
export function secondsOf(text: string) { const m = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(text.replace('：', ':')); return m && (!m[1] || Number(m[2]) < 60) ? Number(m[1] ?? 0) * 60 + Number(m[2]) : null; }
const stamp = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
/** Loudness steps for finding the start of a sound, in seconds. */
const STEP = .01;
type Props = {api: string; job: string | undefined; /** With a beat grid; null when the song has none to count bars by. */ base: SongScore | null; duration: number; window: {start: number; end: number}; playhead: number;
  /** Plays the original with these beats; null goes back to the saved ones. */ onTrial: (beats: Beats | null, around?: number) => void; trying: boolean;
  onShow: (time: number) => void; onApply: (base: SongScore, next: SongScore) => boolean; onMarkNow?: (mark: () => void) => void;
  /** Keeps chords that were moved; null while the song has no beat grid of its own. */ onChords: ((base: SongScore, next: SongScore) => boolean) | null; onUndo: () => void};

/** Marks not laid out yet are kept for each song on this device, also over a reload. */
const keyOf = (job: string) => `guitarscribe.barMarks.${job}`;
export function draftOf(job: string | undefined): {marks: number[]; choices: Record<string, number>} | null {
  try {
    const d = JSON.parse((job && localStorage.getItem(keyOf(job))) || 'null');
    return Array.isArray(d?.marks) && d.marks.length && d.marks.every((t: unknown) => typeof t === 'number' && Number.isFinite(t) && t >= 0) ? {marks: d.marks, choices: d.choices && typeof d.choices === 'object' ? d.choices : {}} : null;
  } catch { return null; }
}

/** PBI-07i: a few bar lines marked on the low-frequency picture; all the others are laid out between them. */
export function BarMarkTimeline({api, job, base, duration, window: view, playhead, onTrial, trying, onShow, onApply, onMarkNow, onChords, onUndo}: Props) {
  const [draft] = useState(() => draftOf(job)), [marks, setMarks] = useState<number[]>(() => draft?.marks.filter(t => t < duration) ?? (base ? savedBarMarks(base) : [])), [choices, setChoices] = useState<Record<string, number>>(draft?.choices ?? {});
  // Chords that came from a chart or by hand were put on the old bar lines, not where they were heard.
  const [carry, setCarry] = useState(() => !!base && base.chords.filter(c => c.origin === 'user' || c.edited).length >= Math.max(1, base.chords.length / 2));
  const [selected, setSelected] = useState<number | null>(null), [snap, setSnap] = useState(true), [notice, setNotice] = useState('');
  const {slice, failed} = useLowEnd(api, job, duration, view), [picture, setPicture] = useState<SpectrumData | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null), drag = useRef<{mark: number; x: number; moved: boolean} | null>(null), dragged = useRef(false), playheadRef = useRef(playhead); playheadRef.current = playhead;
  const length = view.end - view.start, left = (t: number) => `${(t - view.start) / length * 100}%`;
  const level = useMemo(() => slice ? energyEnvelope(slice.channels, slice.rate, slice.offset, view.start, view.end, Math.max(1, Math.round(length / STEP))) : [], [slice]);

  useEffect(() => {
    setPicture(null); if (!slice) return;
    // A short window: when a sound starts matters more here than its exact pitch.
    const task = new Worker(new URL('./rootSpectrum.worker.ts', import.meta.url), {type: 'module'}), channels = slice.channels.map(c => c.slice());
    task.onmessage = e => { if (e.data.result) setPicture(e.data.result); if (e.data.result || e.data.error) task.terminate(); };
    task.postMessage({channels, rate: slice.rate, size: slice.rate > 20000 ? 8192 : 2048}, channels.map(c => c.buffer));
    return () => task.terminate();
  }, [slice]);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d'); if (!ctx || !picture || !slice) return;
    const source = document.createElement('canvas'); source.width = picture.columns; source.height = picture.rows;
    const bitmap = ctx.createImageData(picture.columns, picture.rows);
    for (let x = 0; x < picture.columns; x++) for (let y = 0; y < picture.rows; y++) bitmap.data.set([...spectrumColor(picture.values[x * picture.rows + y], picture.peak, 45), 255], (y * picture.columns + x) * 4);
    source.getContext('2d')!.putImageData(bitmap, 0, 0);
    ctx.clearRect(0, 0, 1400, 240);
    ctx.drawImage(source, (view.start - slice.offset) * picture.rate / picture.hop, 0, length * picture.rate / picture.hop, picture.rows, 0, 0, 1400, 240);
  }, [picture]);

  const plan = useMemo(() => base && marks.length > 1 ? planBarMarks(base, marks, choices, carry) : null, [base, marks, choices, carry]);
  const ready = plan && !('error' in plan) ? plan.score : null, perBar = base ? beatsInBar(base) : 4;
  const applied = !!base && !!ready && JSON.stringify(savedBarMarks(base)) === JSON.stringify(marks) && ready.beats.length === base.beats.length && ready.beats.every((b, i) => Math.abs(b.time - base.beats[i].time) < 1e-3);
  useEffect(() => {
    if (!job) return; const same = !!base && JSON.stringify(savedBarMarks(base)) === JSON.stringify(marks);
    try { if (!marks.length || applied || same && !Object.keys(choices).length) localStorage.removeItem(keyOf(job)); else localStorage.setItem(keyOf(job), JSON.stringify({marks, choices})); } catch { /* Then they last as long as this page. */ }
  }, [job, base, marks, choices, applied]);
  // What is heard follows the marks as they are moved.
  useEffect(() => { if (trying) onTrial(ready?.beats ?? null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [ready]);

  const place = (list: number[]) => setMarks([...new Set(list.map(t => +Math.max(0, Math.min(duration - .01, t)).toFixed(3)))].sort((a, b) => a - b));
  const settle = (t: number) => snap && t >= view.start && t <= view.end ? nearestOnset(level, view.start, STEP, t) : +t.toFixed(3);
  const add = (at: number) => {
    const t = settle(at); setNotice('');
    // The same line marked twice is moved, not doubled.
    place([...marks.filter(m => Math.abs(m - t) > .15), t]); setSelected(t);
  };
  const addRef = useRef(add); addRef.current = add;
  const markNow = useCallback(() => addRef.current(playheadRef.current), []);
  useEffect(() => { onMarkNow?.(markNow); }, [onMarkNow, markNow]); useMarkKey(markNow);
  const move = (from: number, to: number) => { setNotice(''); place([...marks.filter(m => m !== from), to]); setSelected(+Math.max(0, Math.min(duration - .01, to)).toFixed(3)); };
  const timeAt = (e: PointerEvent<HTMLElement>) => { const box = e.currentTarget.closest('.bar-mark-area')!.getBoundingClientRect(); return view.start + Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * length; };
  const lines = (beats: Beats) => beats.filter(b => b.beat === 1 && b.time >= view.start && b.time < view.end);
  const [typed, setTyped] = useState('');
  const addTyped = () => {
    const times = typed.trim().split(/[\s,，、;；]+/).filter(Boolean).map(secondsOf);
    if (!times.length || times.some(t => t === null || t >= duration)) { setNotice(''); setTypedError(`看不懂，或超過歌曲長度。請寫秒數或分:秒，例如 12.3 或 1:05.2，多條用空格隔開。`); return; }
    const from = times as number[];setTypedError(''); setTyped(''); setNotice('');
    place([...marks.filter(m => !from.some(t => Math.abs(m - t) <= .15)), ...from]); setSelected(+from[0].toFixed(3)); if (from[0] < view.start || from[0] > view.end) onShow(from[0]);
  };
  const [typedError, setTypedError] = useState('');
  const describe = (o: SpanOption) => `${o.bars ? `${o.bars} 小節` : ''}${o.rest ? `${o.bars ? '＋' : ''}${o.rest} 拍` : ''}（${tempoName(+o.bpm.toFixed(1), perBar)}）`;

  return <div className="beat-timeline" role="group" aria-label="標小節線">
    <p className="beat-timeline-help">在低頻圖上點出幾條<strong>確定的小節線</strong>（每小節的第一拍），例如開頭、副歌、結尾各一條，不用每條都標。邊播邊聽時，也可以按下方的「標小節線」（電腦按空白鍵）。標線可以左右拖。</p>
    {!base ? <p role="alert">這首歌還沒有拍格：請先在下方調出大概的速度，程式才算得出標線之間有幾小節。</p> : null}
    <div className="bar-mark-area" aria-label="低頻圖，點一下標小節線" onPointerDown={() => { dragged.current = false; }} onClick={e => { if (dragged.current) return; const box = e.currentTarget.getBoundingClientRect(); add(view.start + Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * length); }}>
      <canvas ref={canvas} width="1400" height="240" aria-hidden="true" data-ready={!!picture}/>
      {level.length ? <svg className="beat-energy" viewBox={`0 0 ${level.length} 100`} preserveAspectRatio="none" aria-hidden="true"><polyline points={level.map((v, i) => `${i + .5},${100 - v * 40}`).join(' ')}/></svg> : null}
      {base && !applied ? lines(base.beats).map(b => <span key={b.measure} className="beat-line down" style={{left: left(b.time)}}/>) : null}
      {ready ? lines(ready.beats).map(b => <span key={`n${b.measure}`} className={applied ? 'beat-line down' : 'preview-line down'} style={{left: left(b.time)}}><small>{b.measure}</small></span>) : null}
      {marks.filter(t => t >= view.start && t <= view.end).map(t => <button key={t} type="button" className={`bar-mark${t === selected ? ' selected' : ''}`} style={{left: left(t)}} aria-label={`標線 ${stamp(t)}`} aria-pressed={t === selected}
        onClick={e => { e.stopPropagation(); if (!dragged.current) setSelected(t); }}
        onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = {mark: t, x: e.clientX, moved: false}; }}
        onPointerMove={e => { const d = drag.current; if (!d || d.mark !== t || !d.moved && Math.abs(e.clientX - d.x) < 4) return; d.moved = true; e.currentTarget.style.left = left(timeAt(e)); }}
        onPointerUp={e => { const d = drag.current; drag.current = null; if (!d?.moved) return; /* The click that follows a drag is no click. */ dragged.current = true; e.currentTarget.style.left = left(t); move(t, settle(timeAt(e))); }}
        onPointerCancel={e => { drag.current = null; e.currentTarget.style.left = left(t); }}/>)}
      {playhead >= view.start && playhead <= view.end ? <span className="beat-playhead" style={{left: left(playhead)}}/> : null}
    </div>
    {base ? <ChordLane score={ready && !applied ? ready : base} pending={!!ready && !applied} view={view} onCommit={onChords} onUndo={onUndo}/> : null}
    {failed ? <p className="beat-timeline-note">低頻圖暫時無法載入；仍可邊聽邊標。</p> : null}
    <label className="bar-mark-snap"><input type="checkbox" checked={snap} onChange={e => setSnap(e.target.checked)}/> 自動貼到最近的低音起點</label>
    <form className="bar-mark-typed" onSubmit={e => { e.preventDefault(); addTyped(); }}><label>已經記在紙上？輸入小節線的時間 <input aria-label="小節線的時間" value={typed} placeholder="12.3 1:05.2" inputMode="text" autoComplete="off" onChange={e => setTyped(e.target.value)}/></label><button type="submit" disabled={!typed.trim()}>加入標線</button></form>
    {typedError ? <p role="alert">{typedError}</p> : null}
    {selected !== null && marks.includes(selected) ? <div className="beat-timeline-actions" role="group" aria-label="選到的標線"><strong>{stamp(selected)}</strong>
      <button type="button" onClick={() => move(selected, selected - .01)}>早 0.01 秒</button><button type="button" onClick={() => move(selected, selected + .01)}>晚 0.01 秒</button>
      <button type="button" onClick={() => onTrial(ready?.beats ?? marks.map(time => ({time, beat: 1, measure: -1, confidence: 1})), selected)}>聽這條線</button>
      <button type="button" onClick={() => { place(marks.filter(m => m !== selected)); setSelected(null); }}>刪除這條</button></div> : null}
    {marks.length ? <ol className="bar-mark-list" aria-label="標線之間的小節數">{marks.map((t, i) => { const span = plan && !('error' in plan) ? plan.spans[i - 1] : undefined; return <li key={t}>
      {span ? <p className={span.chosen ? undefined : 'ask'}>{span.chosen ? null : span.why === 'far' ? '這兩條離太遠，可能算錯一小節：請在中間多標一條，或選小節數。' : '這兩條之間不是整數小節：可能標歪了，也可能歌裡真的多了幾拍。請選一個：'}
        <select aria-label={`${stamp(span.from)} 到 ${stamp(span.to)} 的小節數`} value={span.chosen?.beats ?? ''} onChange={e => setChoices(c => ({...c, [span.key]: Number(e.target.value)}))}>{span.chosen ? null : <option value="" disabled>請選擇</option>}{span.options.map(o => <option key={o.beats} value={o.beats}>{describe(o)}</option>)}</select></p> : null}
      <button type="button" aria-label={`看標線 ${stamp(t)}`} aria-pressed={t === selected} onClick={() => { setSelected(t); if (t < view.start || t > view.end) onShow(t); }}>{stamp(t)}</button></li>; })}</ol> : null}
    {marks.length > 1 && !applied ? <label className="bar-mark-snap"><input type="checkbox" checked={carry} onChange={e => setCarry(e.target.checked)}/> 套用時，和弦跟著原本的小節一起移（不勾＝和弦留在原本的秒數）</label> : null}
    <div className="beat-timeline-actions">
      <button type="button" aria-pressed={trying} disabled={!ready && !trying} onClick={() => onTrial(trying ? null : ready!.beats)}>{trying ? '停止試聽新小節線' : '試聽新小節線'}</button>
      <button type="button" className="primary-action" disabled={!ready || applied} onClick={() => { if (!base || !ready) return; if (onApply(base, ready)) setNotice(`已重排整首的小節線；${carry ? '和弦跟著小節一起移了' : '和弦與原曲的時間沒有變'}。${plan && !('error' in plan) ? plan.sections.map(x => `段落「${x.name}」原本的小節放不下，改從第 ${x.bar} 小節開始。`).join('') + (plan.dropped.length ? `放不下而拿掉的和弦：${plan.dropped.join('、')}。` : '') : ''}和弦還沒貼齊時，用圖下方的「整批放到小節線上」。回到和弦譜可按「復原」。`); }}>套用到整首</button>
      <button type="button" disabled={!marks.length} onClick={() => { setMarks([]); setChoices({}); setSelected(null); setNotice(''); if (trying) onTrial(null); }}>清除標線</button>
    </div>
    <p role="status" className="beat-timeline-note">{plan && 'error' in plan ? plan.error : notice || (marks.length < 2 ? `已標 ${marks.length} 條；至少標 2 條，相隔越遠速度越準。` : applied ? '目前的小節線就是依這些標線排的。' : ready ? `虛線是新的小節線。先試聽，再套用。${!('error' in plan!) && plan!.sections.length ? plan!.sections.map(x => `段落「${x.name}」會改從第 ${x.bar} 小節開始。`).join('') : ''}沒套用的標線會留在這台裝置。` : '還有一段要選小節數，才能試聽和套用。')}</p>
  </div>;
}
