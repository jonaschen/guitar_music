/** PBI-11: rules for the spectrum's visible time window. Pure; times in seconds. */
export type ViewRange = {start: number; end: number};
export type ViewBounds = {min: number; max: number};

/** Narrowest window: one second (or the whole song when it is shorter). */
export const MIN_VIEW_SECONDS = 1;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const minWidth = ({min, max}: ViewBounds) => Math.min(MIN_VIEW_SECONDS, max - min);

function place(start: number, width: number, bounds: ViewBounds): ViewRange {
  const w = clamp(width, minWidth(bounds), bounds.max - bounds.min);
  const s = clamp(start, bounds.min, bounds.max - w);
  return {start: s, end: s + w};
}

/** Move the window by `seconds`, keeping its width and staying inside the song. */
export function panView(view: ViewRange, seconds: number, bounds: ViewBounds): ViewRange {
  return place(view.start + seconds, view.end - view.start, bounds);
}

/** Scale the width by `factor` (<1 zooms in) around `center` (default: the window's middle). */
export function zoomView(view: ViewRange, factor: number, bounds: ViewBounds, center = (view.start + view.end) / 2): ViewRange {
  const width = clamp((view.end - view.start) * factor, minWidth(bounds), bounds.max - bounds.min);
  return place(center - width / 2, width, bounds);
}

/** Move one edge to `time`; the other edge stays. */
export function resizeView(view: ViewRange, edge: 'start' | 'end', time: number, bounds: ViewBounds): ViewRange {
  const narrow = minWidth(bounds);
  return edge === 'start'
    ? {start: clamp(time, bounds.min, view.end - narrow), end: view.end}
    : {start: view.start, end: clamp(time, view.start + narrow, bounds.max)};
}

/** Centre the window on `time`, keeping its width. */
export function centerView(view: ViewRange, time: number, bounds: ViewBounds): ViewRange {
  const width = view.end - view.start;
  return place(time - width / 2, width, bounds);
}
