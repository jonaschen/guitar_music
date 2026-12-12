import {test, expect} from '@playwright/test';
import {
  barsInSection,
  deriveSectionChordCells,
  mergeStudioChordCell,
  moveStudioBarBoundary,
  previewAdjacentSectionAdjustment,
  remapCellsToMovedBoundary,
  splitStudioChordCell,
  type StudioBar,
} from '../src/studioHarmonyTiming';

const sampleBars: StudioBar[] = [
  {number: 1, start: 0, end: 2},
  {number: 2, start: 2, end: 4},
  {number: 3, start: 4, end: 6},
  {number: 4, start: 6, end: 8},
  {number: 5, start: 8, end: 10},
  {number: 6, start: 10, end: 12},
];

const sampleSections = [
  {
    id: 'intro',
    start: 0,
    end: 4,
    label: 'intro' as const,
    display_label: '前奏',
    name_review_status: 'user_confirmed' as const,
    boundary_review_status: 'user_confirmed' as const,
    note: '',
    model_sections: [],
  },
  {
    id: 'verse',
    start: 4,
    end: 8,
    label: 'verse' as const,
    display_label: '主歌',
    name_review_status: 'user_confirmed' as const,
    boundary_review_status: 'user_confirmed' as const,
    note: '',
    model_sections: [],
  },
  {
    id: 'chorus',
    start: 8,
    end: 12,
    label: 'chorus' as const,
    display_label: '副歌',
    name_review_status: 'user_confirmed' as const,
    boundary_review_status: 'user_confirmed' as const,
    note: '',
    model_sections: [],
  },
];

test('moving section-edge and internal bar boundaries updates bars, cells, and adjacent section preview', () => {
  expect(barsInSection(sampleBars, 4, 8)).toEqual([
    {number: 3, start: 4, end: 6},
    {number: 4, start: 6, end: 8},
  ]);

  let nextBars = moveStudioBarBoundary(sampleBars, 2, 3.8, 12);
  nextBars = moveStudioBarBoundary(nextBars, 3, 6.1, 12);
  nextBars = moveStudioBarBoundary(nextBars, 4, 8.25, 12);

  expect(nextBars.slice(1, 5)).toEqual([
    {number: 2, start: 2, end: 3.8},
    {number: 3, start: 3.8, end: 6.1},
    {number: 4, start: 6.1, end: 8.25},
    {number: 5, start: 8.25, end: 10},
  ]);

  // Reject collapsing a bar shorter than 0.12s:
  expect(() => moveStudioBarBoundary(sampleBars, 2, 1.95, 12)).toThrow();

  let cells = deriveSectionChordCells(
    sampleBars,
    [
      {id: 'c1', start: 0, end: 6, original_symbol: 'C', symbol: 'Fmaj7', status: 'confirmed'},
      {id: 'c2', start: 6, end: 12, original_symbol: 'G', symbol: null, status: 'pending'},
    ],
    4,
    8,
  );
  expect(cells.map(c => [c.barNumber, c.start, c.end, c.symbol])).toEqual([
    [3, 4, 6, 'Fmaj7'],
    [4, 6, 8, null],
  ]);

  cells = remapCellsToMovedBoundary(cells, 4, 3.8);
  cells = remapCellsToMovedBoundary(cells, 6, 6.1);
  cells = remapCellsToMovedBoundary(cells, 8, 8.25);
  expect(cells.map(c => [c.start, c.end, c.symbol])).toEqual([
    [3.8, 6.1, 'Fmaj7'],
    [6.1, 8.25, null],
  ]);

  const split = splitStudioChordCell(cells, 1);
  expect(split).toHaveLength(3);
  expect(mergeStudioChordCell(split, 1)).toHaveLength(2);

  const preview = previewAdjacentSectionAdjustment(sampleSections, 'verse', 3.8, 8.25);
  expect(preview.error).toBeNull();
  expect(preview.previousCoupled?.display_label).toBe('前奏');
  expect(preview.previousCoupled?.newEnd).toBe(3.8);
  expect(preview.nextCoupled?.display_label).toBe('副歌');
  expect(preview.nextCoupled?.newStart).toBe(8.25);
});
