import {validChordSymbol, type ChordPracticeDocument, type ChordPracticeSegment} from './chordPracticeDocument';
import type {StructureDocument, StructureSection} from './songStructureDocument';
import type {SongScore} from './types';

export const MIN_STUDIO_BAR_SECONDS = 0.12;
export const MIN_STUDIO_SECTION_SECONDS = 0.2;
const EPS = 1e-5;

export type StudioBar = {
  number: number;
  start: number;
  end: number;
};

export type StudioChordCell = {
  id: string;
  barNumber: number;
  start: number;
  end: number;
  symbol: string | null;
};

export type StudioStateSnapshot = {
  job_id: string;
  source_matches: boolean;
  sync_version: number;
  can_undo: boolean;
  revision_id: string | null;
  working_score: SongScore | null;
  bars: StudioBar[];
  structure: StructureDocument | null;
  structure_version: number;
  chord_practice: ChordPracticeDocument;
  chord_version: number;
};

export type AdjacentCouplingPreview = {
  error: string | null;
  previousCoupled: {id: string; display_label: string; oldEnd: number; newEnd: number} | null;
  nextCoupled: {id: string; display_label: string; oldStart: number; newStart: number} | null;
};

const roundTime = (value: number) => Math.round(value * 1000) / 1000;

export function ensureSectionBoundaryBars(
  bars: StudioBar[],
  sectionStart: number,
  sectionEnd: number,
  duration: number,
): {bars: StudioBar[]; alignedStart: number; alignedEnd: number} {
  if (!bars.length) {
    return {
      bars: [{number: 1, start: 0, end: duration}],
      alignedStart: 0,
      alignedEnd: duration,
    };
  }
  const edges = [0, ...bars.map(b => b.end)];
  const snapOrInsert = (target: number) => {
    if (target <= EPS) return 0;
    if (Math.abs(target - duration) <= EPS) return duration;
    let nearest = edges[0];
    for (const e of edges) {
      if (Math.abs(e - target) < Math.abs(nearest - target)) nearest = e;
    }
    if (Math.abs(nearest - target) < MIN_STUDIO_BAR_SECONDS) {
      return nearest;
    }
    edges.push(roundTime(target));
    edges.sort((a, b) => a - b);
    return roundTime(target);
  };

  const alignedStart = snapOrInsert(sectionStart);
  const alignedEnd = snapOrInsert(sectionEnd);
  const uniqueEdges: number[] = [];
  for (const e of edges.sort((a, b) => a - b)) {
    if (!uniqueEdges.length || e - uniqueEdges[uniqueEdges.length - 1] > EPS) {
      uniqueEdges.push(e);
    }
  }
  uniqueEdges[0] = 0;
  uniqueEdges[uniqueEdges.length - 1] = duration;

  const startNumber = bars[0]?.number ?? 1;
  const rebuilt: StudioBar[] = [];
  for (let i = 0; i < uniqueEdges.length - 1; i++) {
    rebuilt.push({
      number: startNumber + i,
      start: uniqueEdges[i],
      end: uniqueEdges[i + 1],
    });
  }
  return {bars: rebuilt, alignedStart, alignedEnd};
}

export function barsInSection(
  bars: StudioBar[],
  sectionStart: number,
  sectionEnd: number,
): StudioBar[] {
  return bars.filter(
    bar => bar.start >= sectionStart - EPS && bar.end <= sectionEnd + EPS && bar.end - bar.start > EPS,
  );
}

export function moveStudioBarBoundary(
  allBars: StudioBar[],
  boundaryIndex: number,
  nextTimeRaw: number,
  duration: number,
): StudioBar[] {
  if (boundaryIndex < 1 || boundaryIndex >= allBars.length) {
    throw new Error('全曲起點與終點固定，不可超出歌曲範圍。');
  }
  const nextTime = roundTime(nextTimeRaw);
  if (!Number.isFinite(nextTime) || nextTime <= 0 || nextTime >= duration) {
    throw new Error('小節邊界須位於歌曲時間範圍內。');
  }
  const left = allBars[boundaryIndex - 1];
  const right = allBars[boundaryIndex];
  if (nextTime - left.start < MIN_STUDIO_BAR_SECONDS - EPS) {
    throw new Error(`小節 ${left.number} 長度不可短於 ${MIN_STUDIO_BAR_SECONDS} 秒。`);
  }
  if (right.end - nextTime < MIN_STUDIO_BAR_SECONDS - EPS) {
    throw new Error(`小節 ${right.number} 長度不可短於 ${MIN_STUDIO_BAR_SECONDS} 秒。`);
  }
  return allBars.map((bar, idx) => {
    if (idx === boundaryIndex - 1) return {...bar, end: nextTime};
    if (idx === boundaryIndex) return {...bar, start: nextTime};
    return bar;
  });
}

export function deriveSectionChordCells(
  bars: StudioBar[],
  chordSegments: ChordPracticeSegment[],
  sectionStart: number,
  sectionEnd: number,
): StudioChordCell[] {
  const secBars = barsInSection(bars, sectionStart, sectionEnd);
  if (!secBars.length) {
    return [
      {
        id: 'cell-0',
        barNumber: 1,
        start: sectionStart,
        end: sectionEnd,
        symbol: null,
      },
    ];
  }
  const cells: StudioChordCell[] = [];
  for (const bar of secBars) {
    const rawOverlapping = chordSegments.filter(
      s => s.end > bar.start + EPS && s.start < bar.end - EPS,
    );
    const overlapping: ChordPracticeSegment[] = [];
    for (const seg of rawOverlapping) {
      const prev = overlapping[overlapping.length - 1];
      if (
        prev &&
        prev.status === seg.status &&
        prev.symbol === seg.symbol &&
        Math.abs(prev.end - seg.start) <= 1e-5
      ) {
        overlapping[overlapping.length - 1] = {...prev, end: seg.end};
      } else {
        overlapping.push({...seg});
      }
    }
    const confirmedSplits = overlapping.filter(s => s.status === 'confirmed');
    if (confirmedSplits.length > 1) {
      for (const seg of overlapping) {
        const st = Math.max(bar.start, seg.start);
        const en = Math.min(bar.end, seg.end);
        if (en - st >= 0.04) {
          cells.push({
            id: `cell-${cells.length}`,
            barNumber: bar.number,
            start: st,
            end: en,
            symbol: seg.status === 'confirmed' ? seg.symbol : null,
          });
        }
      }
      continue;
    }
    const mid = (bar.start + bar.end) / 2;
    const active =
      overlapping.find(s => s.start <= mid && s.end >= mid) ?? overlapping[0];
    cells.push({
      id: `cell-${cells.length}`,
      barNumber: bar.number,
      start: bar.start,
      end: bar.end,
      symbol: active?.status === 'confirmed' ? active.symbol : null,
    });
  }
  if (cells.length) {
    cells[0] = {...cells[0], start: secBars[0].start};
    cells[cells.length - 1] = {...cells[cells.length - 1], end: secBars[secBars.length - 1].end};
    for (let i = 0; i < cells.length - 1; i++) {
      cells[i] = {...cells[i], end: cells[i + 1].start};
    }
  }
  return cells;
}

export function remapCellsToMovedBoundary(
  cells: StudioChordCell[],
  oldTime: number,
  newTimeRaw: number,
): StudioChordCell[] {
  const newTime = roundTime(newTimeRaw);
  const next = cells.map(cell => ({...cell}));
  if (!next.length) return next;

  if (Math.abs(next[0].start - oldTime) <= 1e-4) {
    if (next[0].end - newTime < 0.04) {
      throw new Error('調整小節邊界後，該格和弦區間過短（需至少 0.04 秒）。');
    }
    next[0].start = newTime;
    return next;
  }
  if (Math.abs(next[next.length - 1].end - oldTime) <= 1e-4) {
    if (newTime - next[next.length - 1].start < 0.04) {
      throw new Error('調整小節邊界後，該格和弦區間過短（需至少 0.04 秒）。');
    }
    next[next.length - 1].end = newTime;
    return next;
  }

  for (let i = 0; i < next.length - 1; i++) {
    if (Math.abs(next[i].end - oldTime) <= 1e-4) {
      if (newTime - next[i].start < 0.04 || next[i + 1].end - newTime < 0.04) {
        throw new Error('調整小節邊界後，相鄰和弦區間過短（需至少 0.04 秒）。');
      }
      next[i].end = newTime;
      next[i + 1].start = newTime;
      return next;
    }
  }
  return next;
}

export function updateStudioChordCellSymbol(
  cells: StudioChordCell[],
  index: number,
  rawSymbol: string | null,
): StudioChordCell[] {
  const trimmed = rawSymbol === null ? null : rawSymbol.trim();
  const normalized = trimmed === '' ? null : trimmed;
  if (normalized !== null && !validChordSymbol(normalized)) {
    throw new Error('請輸入有效和弦名稱，例如 C、Am7、G/B 或 N.C.；待聽請留空。');
  }
  return cells.map((cell, i) => (i === index ? {...cell, symbol: normalized} : cell));
}

export function splitStudioChordCell(
  cells: StudioChordCell[],
  index: number,
): StudioChordCell[] {
  const target = cells[index];
  if (!target || target.end - target.start < 0.16) {
    throw new Error('此格長度過短，無法再對半拆分。');
  }
  const mid = roundTime((target.start + target.end) / 2);
  const left: StudioChordCell = {...target, id: `${target.id}-a`, end: mid};
  const right: StudioChordCell = {...target, id: `${target.id}-b`, start: mid};
  return [...cells.slice(0, index), left, right, ...cells.slice(index + 1)];
}

export function mergeStudioChordCell(
  cells: StudioChordCell[],
  index: number,
): StudioChordCell[] {
  if (index < 0 || index >= cells.length - 1) {
    throw new Error('請選擇可與下一格合併的和弦格。');
  }
  const left = cells[index];
  const right = cells[index + 1];
  const merged: StudioChordCell = {
    ...left,
    end: right.end,
  };
  return [...cells.slice(0, index), merged, ...cells.slice(index + 2)];
}

export function previewAdjacentSectionAdjustment(
  sections: StructureSection[],
  sectionId: string,
  newStart: number,
  newEnd: number,
): AdjacentCouplingPreview {
  const idx = sections.findIndex(s => s.id === sectionId);
  if (idx < 0) {
    return {error: '找不到目前鎖定的段落。', previousCoupled: null, nextCoupled: null};
  }
  const current = sections[idx];
  if (newEnd - newStart < MIN_STUDIO_SECTION_SECONDS - EPS) {
    return {
      error: `段落長度不可短於 ${MIN_STUDIO_SECTION_SECONDS} 秒。`,
      previousCoupled: null,
      nextCoupled: null,
    };
  }
  let previousCoupled: AdjacentCouplingPreview['previousCoupled'] = null;
  let nextCoupled: AdjacentCouplingPreview['nextCoupled'] = null;

  if (Math.abs(newStart - current.start) > 1e-4) {
    if (idx === 0) {
      return {error: '全曲第一段起點固定為 0 秒。', previousCoupled: null, nextCoupled: null};
    }
    const prev = sections[idx - 1];
    if (newStart - prev.start < MIN_STUDIO_SECTION_SECONDS - EPS) {
      return {
        error: `不可將前段「${prev.display_label}」壓縮至短於 ${MIN_STUDIO_SECTION_SECONDS} 秒。`,
        previousCoupled: null,
        nextCoupled: null,
      };
    }
    previousCoupled = {
      id: prev.id,
      display_label: prev.display_label,
      oldEnd: prev.end,
      newEnd: newStart,
    };
  }

  if (Math.abs(newEnd - current.end) > 1e-4) {
    if (idx === sections.length - 1) {
      return {error: '全曲最後一段終點固定為歌曲結尾。', previousCoupled: null, nextCoupled: null};
    }
    const next = sections[idx + 1];
    if (next.end - newEnd < MIN_STUDIO_SECTION_SECONDS - EPS) {
      return {
        error: `不可將後段「${next.display_label}」壓縮至短於 ${MIN_STUDIO_SECTION_SECONDS} 秒。`,
        previousCoupled: null,
        nextCoupled: null,
      };
    }
    nextCoupled = {
      id: next.id,
      display_label: next.display_label,
      oldStart: next.start,
      newStart: newEnd,
    };
  }

  return {error: null, previousCoupled, nextCoupled};
}
