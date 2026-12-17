import type {SongScore} from './types';
import type {NotePosition} from './songNoteTimeline';
import {newLine, type WorksheetDocument, type WorksheetLine} from './worksheetDocument';

const EPS=1e-6;
/** A bar lyric is a worksheet line anchored to exactly this bar of this grid. */
export const isBarLine=(line:WorksheetLine,bar:NotePosition)=>!!line.anchor&&line.anchor.kind===bar.kind&&line.anchor.grid_id===bar.grid_id
  &&Math.abs(line.anchor.time-bar.start)<EPS&&line.anchor.end!==null&&Math.abs(line.anchor.end-bar.end)<EPS;
export const barLyricFor=(doc:WorksheetDocument,bar:NotePosition)=>doc.lines.find(line=>isBarLine(line,bar));

/** Pure: set, change or clear one bar's lyric; other lines and their order are untouched. */
export function setBarLyric(doc:WorksheetDocument,score:SongScore,bar:NotePosition,text:string):WorksheetDocument{
  const lyric=text.trim(),existing=barLyricFor(doc,bar);
  if(existing){
    if(!lyric&&!existing.notation.trim())return {...doc,lines:doc.lines.filter(l=>l.id!==existing.id)};
    return {...doc,lines:doc.lines.map(l=>l.id===existing.id?{...l,lyric}:l)};
  }
  if(!lyric)return doc;
  const line:WorksheetLine={...newLine(lyric),anchor:{time:bar.start,end:bar.end,source_start_seconds:score.song.source_start_seconds??0,
    duration_seconds:score.song.duration_seconds,kind:bar.kind,grid_id:bar.grid_id}};
  const at=doc.lines.findIndex(l=>!!l.anchor&&l.anchor.time>bar.start);
  return {...doc,lines:at<0?[...doc.lines,line]:[...doc.lines.slice(0,at),line,...doc.lines.slice(at)]};
}
