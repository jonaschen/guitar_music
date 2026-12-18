import type {SongScore} from './types';
import type {NotePosition} from './songNoteTimeline';
import type {WorksheetDocument, WorksheetLine} from './worksheetDocument';

const EPS=1e-6;
/** A song-note line anchored to exactly this bar of this grid (PBI-08a lines; moved into the score by PBI-09a). */
export const isBarLine=(line:WorksheetLine,bar:NotePosition)=>!!line.anchor&&line.anchor.kind===bar.kind&&line.anchor.grid_id===bar.grid_id
  &&Math.abs(line.anchor.time-bar.start)<EPS&&line.anchor.end!==null&&Math.abs(line.anchor.end-bar.end)<EPS;
export const barLyricFor=(doc:WorksheetDocument,bar:NotePosition)=>doc.lines.find(line=>isBarLine(line,bar));

/** Beats of the grid inside this bar (a pickup bar holds fewer). */
export const barBeatCount=(score:SongScore,bar:NotePosition)=>score.beats.filter(b=>b.time>=bar.start-EPS&&b.time<bar.end-EPS).length;
