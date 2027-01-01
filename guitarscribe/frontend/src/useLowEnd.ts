import {useEffect, useState} from 'react';
import {loadSpectrumAudio, type SpectrumAudioSlice} from './spectrumAudioLoader';

/** The recording's low end for the seconds shown on a timeline of the beat-grid page. */
export function useLowEnd(api: string, job: string | undefined, duration: number, view: {start: number; end: number}) {
  const [slice, setSlice] = useState<SpectrumAudioSlice | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    setSlice(null); setFailed(false);
    if (!job) return;
    const controller = new AbortController(), endpoint = `${api}/api/v1/jobs/${encodeURIComponent(job)}`;
    void (async () => {
      try {
        const r = await fetch(`${endpoint}/root-practice`, {signal: controller.signal});
        const fingerprint = r.ok ? (await r.json())?.document?.source?.fingerprint : null;
        if (typeof fingerprint !== 'string') throw Error();
        const loaded = await loadSpectrumAudio({url: `${endpoint}/root-practice/audio/spectrum?fingerprint=${fingerprint}`,
          fallbackUrl: `${endpoint}/root-practice/audio?fingerprint=${fingerprint}`, sourceDuration: duration,
          minTime: view.start, maxTime: view.end, focused: true, forceRefresh: false, signal: controller.signal});
        if (!controller.signal.aborted) setSlice(loaded);
      } catch { if (!controller.signal.aborted) setFailed(true); }
    })();
    return () => controller.abort();
  }, [api, job, duration, view.start, view.end]);
  return {slice, failed};
}

/** Space marks, also right after a button was pressed. */
export function useMarkKey(mark: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null, tag = target?.tagName;
      if (e.code !== 'Space' || e.repeat || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      // A focused button (e.g. play, just pressed) must not be pressed again by space: space marks here.
      e.preventDefault(); if (tag === 'BUTTON') target!.blur();
      mark();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [mark]);
}
