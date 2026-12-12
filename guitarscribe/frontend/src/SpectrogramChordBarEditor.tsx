import {useEffect, useMemo, useState} from 'react';
import {validChordSymbol, type ChordLock, type ChordPracticeDocument} from './chordPracticeDocument';
import {rootStamp} from './rootPracticeDocument';
import type {StructureDocument} from './songStructureDocument';
import {
  barsInSection,
  deriveSectionChordCells,
  ensureSectionBoundaryBars,
  mergeStudioChordCell,
  moveStudioBarBoundary,
  previewAdjacentSectionAdjustment,
  remapCellsToMovedBoundary,
  splitStudioChordCell,
  type StudioBar,
  type StudioChordCell,
  type StudioStateSnapshot,
} from './studioHarmonyTiming';

type Props = {
  api: string;
  job: string;
  structure: StructureDocument;
  structureVersion: number;
  chordDocument: ChordPracticeDocument;
  chordVersion: number;
  lock: ChordLock;
  position: number;
  disabled: boolean;
  persistedNotice?: string;
  onNoticeChange?: (text: string) => void;
  onStop: () => void;
  onPlayRange: (start: number, end: number) => void;
  onBarsChange?: (bars: StudioBar[]) => void;
  onSynced: (snapshot: StudioStateSnapshot, nextBounds: {start: number; end: number}) => void;
};

function fallbackUniformBars(duration: number): StudioBar[] {
  const step = 2.0;
  const bars: StudioBar[] = [];
  let cursor = 0;
  let num = 1;
  while (cursor < duration - 1e-5) {
    const next = Math.min(duration, Math.round((cursor + step) * 1000) / 1000);
    if (duration - next < 0.2) {
      bars.push({number: num, start: cursor, end: duration});
      break;
    }
    bars.push({number: num, start: cursor, end: next});
    cursor = next;
    num++;
  }
  return bars.length ? bars : [{number: 1, start: 0, end: duration}];
}

export function SpectrogramChordBarEditor({
  api,
  job,
  structure,
  structureVersion,
  chordDocument,
  chordVersion,
  lock,
  position,
  disabled,
  persistedNotice = '',
  onNoticeChange,
  onStop,
  onPlayRange,
  onBarsChange,
  onSynced,
}: Props) {
  const duration = chordDocument.source.duration;
  const endpoint = `${api}/api/v1/jobs/${encodeURIComponent(job)}`;

  const [syncVersion, setSyncVersion] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [baseBars, setBaseBars] = useState<StudioBar[]>(() => fallbackUniformBars(duration));
  const [draftBars, setDraftBars] = useState<StudioBar[]>(() => fallbackUniformBars(duration));
  const [sectionStart, setSectionStart] = useState(lock.start);
  const [sectionEnd, setSectionEnd] = useState(lock.end);
  const [cells, setCells] = useState<StudioChordCell[]>([]);
  const [boundaryInputs, setBoundaryInputs] = useState<Record<number, string>>({});
  const [cellInputs, setCellInputs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [needsNeighborConfirm, setNeedsNeighborConfirm] = useState(false);
  const [allowNeighborOverride, setAllowNeighborOverride] = useState(false);

  function initializeFromBars(sourceBars: StudioBar[], targetStart: number, targetEnd: number, doc: ChordPracticeDocument) {
    const aligned = ensureSectionBoundaryBars(sourceBars, targetStart, targetEnd, duration);
    const nextCells = deriveSectionChordCells(aligned.bars, doc.segments, aligned.alignedStart, aligned.alignedEnd);
    setBaseBars(aligned.bars);
    setDraftBars(aligned.bars);
    setSectionStart(aligned.alignedStart);
    setSectionEnd(aligned.alignedEnd);
    setCells(nextCells);
    const bInputs: Record<number, string> = {};
    for (let i = 1; i < aligned.bars.length; i++) {
      bInputs[i] = String(aligned.bars[i].start);
    }
    setBoundaryInputs(bInputs);
    const cInputs: Record<string, string> = {};
    for (const c of nextCells) {
      cInputs[c.id] = c.symbol ?? '';
    }
    setCellInputs(cInputs);
    onBarsChange?.(aligned.bars);
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`${endpoint}/studio-state`, {signal: controller.signal});
        if (!res.ok) {
          if (!controller.signal.aborted) {
            initializeFromBars(fallbackUniformBars(duration), lock.start, lock.end, chordDocument);
          }
          return;
        }
        const data = (await res.json()) as StudioStateSnapshot;
        if (controller.signal.aborted || data.job_id !== job) return;
        setSyncVersion(data.sync_version);
        setCanUndo(Boolean(data.can_undo));
        initializeFromBars(
          Array.isArray(data.bars) && data.bars.length ? data.bars : fallbackUniformBars(duration),
          lock.start,
          lock.end,
          chordDocument,
        );
      } catch {
        if (!controller.signal.aborted) {
          initializeFromBars(fallbackUniformBars(duration), lock.start, lock.end, chordDocument);
        }
      }
    })();
    return () => controller.abort();
  }, [endpoint, job, lock.section_id, lock.start, lock.end, structureVersion, chordVersion]);

  const secBars = useMemo(
    () => barsInSection(draftBars, sectionStart, sectionEnd),
    [draftBars, sectionStart, sectionEnd],
  );

  const boundaryControls = useMemo(() => {
    if (!secBars.length) return [];
    const firstBarIdx = draftBars.findIndex(b => Math.abs(b.start - sectionStart) <= 1e-4);
    const lastBarIdx = draftBars.findIndex(b => Math.abs(b.end - sectionEnd) <= 1e-4);
    if (firstBarIdx < 0 || lastBarIdx < 0) return [];

    const items: Array<{
      boundaryIndex: number;
      ariaLabel: string;
      title: string;
      badge: string;
      time: number;
      roleKind: 'section-start' | 'internal' | 'section-end';
    }> = [];

    if (firstBarIdx > 0) {
      items.push({
        boundaryIndex: firstBarIdx,
        ariaLabel: `Bar ${secBars[0].number} 起點秒數`,
        title: `Bar ${secBars[0].number} 起點`,
        badge: '段落起點（連動前段）',
        time: draftBars[firstBarIdx].start,
        roleKind: 'section-start',
      });
    }
    for (let k = 1; k < secBars.length; k++) {
      const idx = firstBarIdx + k;
      items.push({
        boundaryIndex: idx,
        ariaLabel: `Bar ${secBars[k].number} 起點秒數`,
        title: `Bar ${secBars[k].number} 起點`,
        badge: `Bar ${secBars[k - 1].number}／Bar ${secBars[k].number} 分界`,
        time: draftBars[idx].start,
        roleKind: 'internal',
      });
    }
    if (lastBarIdx + 1 < draftBars.length) {
      const idx = lastBarIdx + 1;
      items.push({
        boundaryIndex: idx,
        ariaLabel: `Bar ${secBars[secBars.length - 1].number} 終點秒數`,
        title: `Bar ${secBars[secBars.length - 1].number} 終點`,
        badge: '段落終點（連動後段）',
        time: draftBars[idx].start,
        roleKind: 'section-end',
      });
    }
    return items;
  }, [draftBars, secBars, sectionStart, sectionEnd]);

  const couplingPreview = useMemo(
    () => previewAdjacentSectionAdjustment(structure.sections, lock.section_id, sectionStart, sectionEnd),
    [structure.sections, lock.section_id, sectionStart, sectionEnd],
  );

  function updateStatus(text: string) {
    setStatusMessage(text);
    onNoticeChange?.(text);
  }

  function applyBoundaryTime(
    boundaryIndex: number,
    roleKind: 'section-start' | 'internal' | 'section-end',
    rawText: string,
  ) {
    setBoundaryInputs(prev => ({...prev, [boundaryIndex]: rawText}));
    updateStatus('');
    const parsed = Number(rawText);
    if (!rawText.trim() || !Number.isFinite(parsed)) return;
    const oldTime = draftBars[boundaryIndex]?.start;
    if (oldTime === undefined || Math.abs(parsed - oldTime) <= 1e-6) return;
    try {
      const nextBars = moveStudioBarBoundary(draftBars, boundaryIndex, parsed, duration);
      const actualNewTime = nextBars[boundaryIndex].start;
      const nextCells = remapCellsToMovedBoundary(cells, oldTime, actualNewTime);
      setDraftBars(nextBars);
      setCells(nextCells);
      if (roleKind === 'section-start') setSectionStart(actualNewTime);
      if (roleKind === 'section-end') setSectionEnd(actualNewTime);
      setErrorMessage('');
      onBarsChange?.(nextBars);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '小節邊界超出允許範圍。');
    }
  }

  function nudgeBoundary(
    boundaryIndex: number,
    roleKind: 'section-start' | 'internal' | 'section-end',
    deltaSeconds: number,
  ) {
    onStop();
    const current = draftBars[boundaryIndex]?.start;
    if (current === undefined) return;
    const target = Math.round((current + deltaSeconds) * 1000) / 1000;
    applyBoundaryTime(boundaryIndex, roleKind, String(target));
  }

  function editCellSymbol(cellId: string, value: string) {
    setCellInputs(prev => ({...prev, [cellId]: value}));
    updateStatus('');
    setErrorMessage('');
    const trimmed = value.trim();
    setCells(prev =>
      prev.map(c => (c.id === cellId ? {...c, symbol: trimmed === '' ? null : trimmed} : c)),
    );
  }

  function handleSplitCell(index: number) {
    onStop();
    try {
      const next = splitStudioChordCell(cells, index);
      setCells(next);
      const nextInputs: Record<string, string> = {};
      for (const c of next) nextInputs[c.id] = c.symbol ?? '';
      setCellInputs(nextInputs);
      setErrorMessage('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '無法拆分此小節格。');
    }
  }

  function handleMergeCell(index: number) {
    onStop();
    try {
      const next = mergeStudioChordCell(cells, index);
      setCells(next);
      const nextInputs: Record<string, string> = {};
      for (const c of next) nextInputs[c.id] = c.symbol ?? '';
      setCellInputs(nextInputs);
      setErrorMessage('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '無法合併小節格。');
    }
  }

  function cellAriaLabel(cell: StudioChordCell, index: number): string {
    const sameBar = cells.filter(c => c.barNumber === cell.barNumber);
    if (sameBar.length <= 1) return `Bar ${cell.barNumber} 和弦輸入`;
    const subIdx = sameBar.findIndex(c => c.id === cell.id) + 1;
    return `Bar ${cell.barNumber}-${subIdx || index + 1} 和弦輸入`;
  }

  async function applyToStudio() {
    onStop();
    setErrorMessage('');
    setStatusMessage('');
    if (couplingPreview.error) {
      setErrorMessage(couplingPreview.error);
      return;
    }
    for (const c of cells) {
      if (c.symbol !== null && !validChordSymbol(c.symbol)) {
        setErrorMessage(`Bar ${c.barNumber} 的和弦「${c.symbol}」格式無效，請填寫如 C、Am7、G/B、N.C. 或留空待聽。`);
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetch(`${endpoint}/studio-sync`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          expected_sync_version: syncVersion,
          expected_structure_version: structureVersion,
          expected_chord_version: chordVersion,
          section_id: lock.section_id,
          new_section_start: sectionStart,
          new_section_end: sectionEnd,
          bars: draftBars,
          section_chords: cells.map(c => ({
            start: c.start,
            end: c.end,
            symbol: c.symbol,
          })),
          allow_neighbor_chord_override: allowNeighborOverride,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = typeof payload.detail === 'string' ? payload.detail : '套用失敗，本頁草稿已保留。';
        if (res.status === 409 && detail.includes('相鄰段落已確認的和弦')) {
          setNeedsNeighborConfirm(true);
        }
        setErrorMessage(detail);
        return;
      }
      const snapshot = payload as StudioStateSnapshot;
      setSyncVersion(snapshot.sync_version);
      setCanUndo(Boolean(snapshot.can_undo));
      setNeedsNeighborConfirm(false);
      setAllowNeighborOverride(false);
      if (snapshot.revision_id) {
        try {
          localStorage.setItem(`guitarscribe.melodyRevision.${job}`, snapshot.revision_id);
          localStorage.setItem(
            'guitarscribe.savedVersion',
            JSON.stringify({
              id: snapshot.revision_id,
              label: '工作室同步工作譜',
              jobId: job,
            }),
          );
        } catch {
          /* Browser storage is optional; server studio-state remains authoritative. */
        }
      }
      setBaseBars(snapshot.bars);
      setDraftBars(snapshot.bars);
      onBarsChange?.(snapshot.bars);
      const msg = '已同步套用到整個工作室（前後段落交界、小節邊界與主工作譜和弦已同時生效）。';
      updateStatus(msg);
      onSynced(snapshot, {start: sectionStart, end: sectionEnd});
    } catch {
      setErrorMessage('連線暫時中斷，草稿仍保留在本頁，請稍後重試。');
    } finally {
      setSaving(false);
    }
  }

  async function undoStudioSync() {
    onStop();
    setErrorMessage('');
    setStatusMessage('');
    setSaving(true);
    try {
      const res = await fetch(`${endpoint}/studio-sync/undo`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          expected_sync_version: syncVersion,
          expected_structure_version: structureVersion,
          expected_chord_version: chordVersion,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMessage(typeof payload.detail === 'string' ? payload.detail : '目前無法復原上次工作室套用。');
        return;
      }
      const snapshot = payload as StudioStateSnapshot;
      setSyncVersion(snapshot.sync_version);
      setCanUndo(Boolean(snapshot.can_undo));
      const sec = snapshot.structure?.sections.find(s => s.id === lock.section_id);
      const nextStart = sec?.start ?? lock.start;
      const nextEnd = sec?.end ?? lock.end;
      initializeFromBars(snapshot.bars, nextStart, nextEnd, snapshot.chord_practice);
      updateStatus('已復原上次工作室同步套用。');
      onSynced(snapshot, {start: nextStart, end: nextEnd});
    } catch {
      setErrorMessage('連線暫時中斷，無法復原上次套用。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rs-studio-editor" aria-label="頻譜下方我的和弦與小節邊界編輯">
      <div className="rs-studio-head">
        <div>
          <h4>在小節格直接填和弦・調整小節與段落邊界</h4>
          <p>
            本段小節與和弦會一併同步到歌曲結構、低頻視覺化與主工作譜；若調整段落首尾小節線，前後相鄰段落會自動配合伸縮。
          </p>
        </div>
      </div>

      <div className="rs-studio-cells" role="group" aria-label="本段小節和弦填寫">
        {cells.map((cell, idx) => {
          const sameBarNext = cells[idx + 1]?.barNumber === cell.barNumber;
          return (
            <div className="rs-studio-cell" key={cell.id}>
              <div className="rs-studio-cell-top">
                <strong>Bar {cell.barNumber}</strong>
                <span>
                  {rootStamp(cell.start)}–{rootStamp(cell.end)}
                </span>
              </div>
              <input
                type="text"
                aria-label={cellAriaLabel(cell, idx)}
                placeholder="如 C、Am7、G/B 或 N.C."
                maxLength={64}
                disabled={disabled || saving}
                value={cellInputs[cell.id] ?? ''}
                onChange={e => editCellSymbol(cell.id, e.target.value)}
              />
              <div className="rs-studio-cell-actions">
                <button
                  type="button"
                  disabled={disabled || saving}
                  onClick={() => onPlayRange(cell.start, cell.end)}
                >
                  聽這格
                </button>
                <button
                  type="button"
                  disabled={disabled || saving}
                  onClick={() => editCellSymbol(cell.id, 'N.C.')}
                >
                  N.C.
                </button>
                <button
                  type="button"
                  disabled={disabled || saving}
                  onClick={() => editCellSymbol(cell.id, '')}
                >
                  待聽
                </button>
                <button
                  type="button"
                  disabled={disabled || saving || cell.end - cell.start < 0.16}
                  onClick={() => handleSplitCell(idx)}
                >
                  拆半
                </button>
                {sameBarNext ? (
                  <button
                    type="button"
                    disabled={disabled || saving}
                    onClick={() => handleMergeCell(idx)}
                  >
                    合併
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {boundaryControls.length ? (
        <details className="rs-studio-boundaries" open>
          <summary>調整小節邊界（共 {boundaryControls.length} 條可調分界）</summary>
          <div className="rs-studio-boundary-list">
            {boundaryControls.map(item => (
              <div className="rs-studio-boundary-row" key={item.boundaryIndex}>
                <div className="rs-studio-boundary-label">
                  <strong>{item.title}</strong>
                  <small>{item.badge}</small>
                </div>
                <input
                  type="number"
                  step="0.01"
                  aria-label={item.ariaLabel}
                  disabled={disabled || saving}
                  value={boundaryInputs[item.boundaryIndex] ?? String(item.time)}
                  onChange={e =>
                    applyBoundaryTime(item.boundaryIndex, item.roleKind, e.target.value)
                  }
                />
                <div className="rs-studio-boundary-btns">
                  <button
                    type="button"
                    disabled={disabled || saving}
                    onClick={() => nudgeBoundary(item.boundaryIndex, item.roleKind, -0.01)}
                  >
                    -10ms
                  </button>
                  <button
                    type="button"
                    disabled={disabled || saving}
                    onClick={() => nudgeBoundary(item.boundaryIndex, item.roleKind, 0.01)}
                  >
                    +10ms
                  </button>
                  <button
                    type="button"
                    disabled={disabled || saving}
                    onClick={() => {
                      onStop();
                      applyBoundaryTime(
                        item.boundaryIndex,
                        item.roleKind,
                        String(Math.round(position * 1000) / 1000),
                      );
                    }}
                  >
                    設為游標
                  </button>
                </div>
              </div>
            ))}
          </div>
        </details>
      ) : null}

      {couplingPreview.previousCoupled || couplingPreview.nextCoupled ? (
        <p className="rs-studio-coupling" role="status" aria-label="前後段落連動預覽">
          前後段落連動預覽：
          {couplingPreview.previousCoupled
            ? `前段「${couplingPreview.previousCoupled.display_label}」結束將同步調整為 ${rootStamp(couplingPreview.previousCoupled.newEnd)}；`
            : ''}
          {couplingPreview.nextCoupled
            ? `後段「${couplingPreview.nextCoupled.display_label}」開始將同步調整為 ${rootStamp(couplingPreview.nextCoupled.newStart)}。`
            : ''}
        </p>
      ) : null}

      {needsNeighborConfirm ? (
        <label className="rs-studio-override-check">
          <input
            type="checkbox"
            checked={allowNeighborOverride}
            disabled={disabled || saving}
            onChange={e => setAllowNeighborOverride(e.target.checked)}
          />
          我已確認交界移動涵蓋相鄰段落已確認的和弦，允許一併更新交界和弦
        </label>
      ) : null}

      <div className="rs-studio-submit">
        <button
          type="button"
          className="sc-primary"
          disabled={disabled || saving || Boolean(couplingPreview.error)}
          onClick={() => void applyToStudio()}
        >
          {saving ? '正在同步到工作室…' : '套用到整個工作室'}
        </button>
        <button
          type="button"
          disabled={disabled || saving || !canUndo}
          onClick={() => void undoStudioSync()}
        >
          復原上次工作室套用
        </button>
        <button
          type="button"
          disabled={disabled || saving}
          onClick={() => {
            onStop();
            setErrorMessage('');
            setStatusMessage('已重設本段未套用的小節與和弦草稿。');
            initializeFromBars(baseBars, lock.start, lock.end, chordDocument);
          }}
        >
          重設本段草稿
        </button>
      </div>

      {errorMessage ? (
        <p className="rs-studio-error" role="alert">
          {errorMessage}
        </p>
      ) : null}
      {statusMessage || persistedNotice ? (
        <p className="rs-studio-status" role="status" aria-label="工作室同步狀態">
          {statusMessage || persistedNotice}
        </p>
      ) : null}
    </section>
  );
}
