import {useMemo, useRef, useState, type PointerEvent} from 'react';
import type {SongScore} from './types';
import {beatAxis, moveChords, placeOnBars, type MoveScope} from './chordMoves';

const stamp = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const SCOPES: [MoveScope, string][] = [['all', '整首一起移'], ['from', '從選到的和弦到最後'], ['one', '只移選到的和弦起點']];
type Props = {score: SongScore; /** New bar lines are on show that are not kept yet. */ pending: boolean; view: {start: number; end: number}; onCommit: ((base: SongScore, next: SongScore) => boolean) | null; onUndo: () => void};

/** PBI-07j: the chords of the sheet under the low-frequency picture; here they move and the bar lines stay. */
export function ChordLane({score, pending, view, onCommit, onUndo}: Props) {
  const [scope, setScope] = useState<MoveScope>('all'), [chosen, setChosen] = useState<string | null>(null), [drag, setDrag] = useState<{id: string; x: number; now: number; width: number} | null>(null);
  const [notice, setNotice] = useState(''), [previewOf, setPreviewOf] = useState<SongScore | null>(null), mine = useRef<SongScore[]>([]);
  const length = view.end - view.start, left = (t: number) => `${(t - view.start) / length * 100}%`;
  const plan = useMemo(() => previewOf === score ? placeOnBars(score) : null, [previewOf, score]), placed = plan && !('error' in plan) ? plan : null;
  const shown = (placed?.score ?? score).chords.filter(c => c.end > view.start && c.start < view.end), selected = score.chords.find(c => c.id === chosen);
  const idle = !onCommit || pending, axis = score.beats.length > 1 ? beatAxis(score.beats) : null;
  /** Which chords a drag of this one takes along. */
  const goes = (c: SongScore['chords'][number], held: string) => scope === 'all' || c.id === held || scope === 'from' && c.start > (score.chords.find(x => x.id === held)?.start ?? Infinity);
  const commit = (next: SongScore, said: string) => {
    if (!onCommit!(score, next)) { setNotice('工作譜已改變，請再試一次。'); return; }
    mine.current = [...mine.current.slice(-49), next]; setNotice(said);
  };
  const move = (by: number, id = chosen) => {
    setPreviewOf(null); if (Math.abs(by) < 1e-4) return;
    const r = moveChords(score, by, scope, id ?? undefined);
    if ('error' in r) { setNotice(r.error); return; }
    commit(r.score, `${scope === 'all' ? '整首和弦' : scope === 'from' ? '選到的和弦到最後' : '選到的和弦起點'}已往${by < 0 ? '前' : '後'}移 ${+Math.abs(by).toFixed(2)} 拍，小節線不變。${r.dropped.length ? `放不下而拿掉：${r.dropped.join('、')}。` : ''}`);
  };
  const drop = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag; setDrag(null); if (!d || !axis || idle) return;
    const c = score.chords.find(x => x.id === d.id); if (!c || Math.abs(e.clientX - d.x) < 4) return;
    // Let go, its start stands on the nearest beat.
    move(Math.round(axis.at(c.start + (e.clientX - d.x) / d.width * length)) - axis.at(c.start), c.id);
  };
  const said = (b: number) => Math.abs(b) < .01 ? '不動' : `${b < 0 ? '前移' : '後移'} ${+Math.abs(b).toFixed(1)} 拍`;
  const needs = scope !== 'all' && !selected;

  return <div className="chord-lane" role="group" aria-label="移和弦">
    <div className={`bar-mark-chords${placed ? ' placed' : ''}`} aria-label="和弦譜的和弦">{shown.map(c => <button key={c.id} type="button" data-start={c.start} aria-pressed={c.id === chosen} aria-label={`和弦 ${c.symbol} ${stamp(c.start)}`} title={`${c.symbol} ${stamp(c.start)}`}
      style={{left: left(Math.max(view.start, c.start)), width: `${(Math.min(view.end, c.end) - Math.max(view.start, c.start)) / length * 100}%`, transform: drag && !placed && goes(c, drag.id) ? `translateX(${drag.now - drag.x}px)` : undefined}}
      onClick={() => setChosen(c.id)}
      onPointerDown={e => { if (e.button) return; setChosen(c.id); if (idle || placed) return; e.currentTarget.setPointerCapture(e.pointerId); setNotice(''); setDrag({id: c.id, x: e.clientX, now: e.clientX, width: e.currentTarget.parentElement!.getBoundingClientRect().width}); }}
      onPointerMove={e => { const now = e.clientX; setDrag(d => d && {...d, now}); }} onPointerUp={drop} onPointerCancel={() => setDrag(null)}>{c.symbol}</button>)}</div>
    {!onCommit ? null : pending ? <p className="beat-timeline-note">這列是套用後和弦的位置。先套用小節線，再移和弦。</p> : <>
      <div className="beat-timeline-actions"><strong>移和弦（小節線不動）</strong>
        <label><select aria-label="移哪些和弦" value={scope} onChange={e => setScope(e.target.value as MoveScope)}>{SCOPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        {([[-1, '← 一拍', '和弦往前一拍'], [-.1, '← 0.1', '和弦往前 0.1 拍'], [.1, '0.1 →', '和弦往後 0.1 拍'], [1, '一拍 →', '和弦往後一拍']] as const).map(([by, text, name]) => <button key={by} type="button" aria-label={name} disabled={needs || !!placed} onClick={() => move(by)}>{text}</button>)}
        <button type="button" aria-label="復原移和弦" disabled={mine.current[mine.current.length - 1] !== score} onClick={() => { mine.current.pop(); setPreviewOf(null); setNotice('已復原。'); onUndo(); }}>復原</button></div>
      <div className="beat-timeline-actions">{placed ? <>
        <button type="button" className="primary-action" disabled={!placed.moved} onClick={() => { setPreviewOf(null); commit(placed.score, `已把 ${placed.moved} 個和弦放到小節線上，小節線不變。可按「復原」。`); }}>套用和弦位置</button>
        <button type="button" onClick={() => setPreviewOf(null)}>取消</button></>
        : <button type="button" onClick={() => { setNotice(''); setPreviewOf(score); }}>預覽：整批放到小節線上</button>}</div>
      <p className="beat-timeline-note" role="note" aria-label="移和弦說明">{placed ? placed.moved ? `預覽：${placed.moved} 個和弦會移（${Math.abs(placed.most - placed.least) < .05 ? said(placed.most) : `從${said(placed.least)}到${said(placed.most)}`}）${placed.byHand ? `，包含 ${placed.byHand} 個套譜或手動改過的` : ''}，名稱不變${placed.dropped.length ? `；太短而拿掉：${placed.dropped.join('、')}` : ''}。用 ◀ ▶ 看別段，對了再套用。` : '和弦都已在拍子上，不用移。'
        : plan && 'error' in plan ? plan.error : notice || (needs ? '請先點一個和弦。' : '拖和弦會貼到最近的拍子。起點都差一樣多，或越來越偏時，按「整批放到小節線上」。')}</p></>}
  </div>;
}
