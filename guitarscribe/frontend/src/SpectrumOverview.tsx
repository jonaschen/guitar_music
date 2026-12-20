import {useEffect, useRef, type KeyboardEvent, type PointerEvent} from 'react';
import {centerView, panView, resizeView, type ViewBounds, type ViewRange} from './spectrumView';
import {rootStamp} from './rootPracticeDocument';

type Drag = {pointer: number; mode: 'pan' | 'start' | 'end'; from: number; view: ViewRange};

/**
 * PBI-11: the whole song in a thin strip. The box is the part shown in the big chart:
 * drag it to move, drag its edges to zoom, tap elsewhere to jump. A–B is only shown here.
 */
export function SpectrumOverview({bounds, view, onView, selection, position, image}: {
  bounds: ViewBounds; view: ViewRange; onView: (view: ViewRange) => void;
  selection: ViewRange | null; position: number;
  /** Whole-song spectrum picture and the seconds it covers, once generated. */
  image: {canvas: HTMLCanvasElement; start: number; secondsPerColumn: number} | null;
}) {
  const track = useRef<HTMLDivElement>(null), picture = useRef<HTMLCanvasElement>(null), drag = useRef<Drag | null>(null);
  const span = bounds.max - bounds.min || 1;
  const pct = (t: number) => (t - bounds.min) / span * 100;
  const timeAt = (clientX: number) => {
    const box = track.current!.getBoundingClientRect();
    return bounds.min + Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * span;
  };

  useEffect(() => {
    const ctx = picture.current?.getContext('2d'); if (!ctx) return;
    ctx.fillStyle = '#142440'; ctx.fillRect(0, 0, 700, 48);
    if (!image) return;
    ctx.imageSmoothingEnabled = true;
    const column = (t: number) => (t - image.start) / image.secondsPerColumn;
    ctx.drawImage(image.canvas, column(bounds.min), 0, column(bounds.max) - column(bounds.min), image.canvas.height, 0, 0, 700, 48);
  }, [image, bounds.min, bounds.max]);

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement, edge = target.dataset.edge as 'start' | 'end' | undefined;
    const time = timeAt(event.clientX);
    if (!edge && !target.closest('.rs-overview-window')) { onView(centerView(view, time, bounds)); return; }
    event.preventDefault();
    drag.current = {pointer: event.pointerId, mode: edge ?? 'pan', from: time, view};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current; if (!d || d.pointer !== event.pointerId) return;
    const time = timeAt(event.clientX);
    onView(d.mode === 'pan' ? panView(d.view, time - d.from, bounds) : resizeView(d.view, d.mode, time, bounds));
  }
  const up = (event: PointerEvent<HTMLDivElement>) => { if (drag.current?.pointer === event.pointerId) drag.current = null; };
  const width = view.end - view.start;
  const keys = (event: KeyboardEvent, act: (direction: number) => ViewRange) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault(); onView(act(event.key === 'ArrowRight' ? 1 : -1));
  };
  const edge = (side: 'start' | 'end') => <span role="slider" tabIndex={0} data-edge={side} className={`rs-overview-handle rs-overview-${side}`}
    aria-label={side === 'start' ? '畫面開頭' : '畫面結尾'} aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={view[side]} aria-valuetext={rootStamp(view[side])}
    style={{left: `${pct(view[side])}%`}} onKeyDown={e => keys(e, d => resizeView(view, side, view[side] + d * Math.max(.5, width * .1), bounds))}/>;

  return <div className="rs-overview" role="group" aria-label="全曲位置">
    <div className="rs-overview-track" ref={track} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; }}>
      <canvas ref={picture} width="700" height="48" aria-hidden="true"/>
      {selection ? <span className="rs-overview-selection" style={{left: `${pct(selection.start)}%`, width: `${(selection.end - selection.start) / span * 100}%`}}/> : null}
      <i className="rs-overview-cursor" style={{left: `${pct(Math.min(bounds.max, Math.max(bounds.min, position)))}%`}}/>
      <div role="slider" tabIndex={0} className="rs-overview-window" aria-label="目前畫面範圍"
        aria-valuemin={bounds.min} aria-valuemax={bounds.max} aria-valuenow={view.start} aria-valuetext={`${rootStamp(view.start)}–${rootStamp(view.end)}`}
        style={{left: `${pct(view.start)}%`, width: `${width / span * 100}%`}} onKeyDown={e => keys(e, d => panView(view, d * width / 2, bounds))}/>
      {edge('start')}{edge('end')}
    </div>
    <small>拖動方框移動畫面，拉方框兩邊縮放，點其他位置跳過去。</small>
  </div>;
}
