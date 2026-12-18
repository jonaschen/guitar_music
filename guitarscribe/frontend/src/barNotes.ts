import type {SongScore} from './types';
import type {NotePosition} from './songNoteTimeline';
import type {WorksheetDocument} from './worksheetDocument';
import {isBarLine} from './barLyrics';

/** One bar's lyric and jianpu in the working score, keyed by bar number so a new beat grid keeps it on its bar. */
export type BarNote={bar:number;lyric:string;notation:string;from_line?:string};
const EPS=1e-6;

export const barNoteFor=(score:SongScore,bar:number)=>score.bar_notes?.find(n=>n.bar===bar);

/** Pure: set, change or clear one field of a bar; the entry goes when both fields are empty. */
export function setBarNote(score:SongScore,bar:number,field:'lyric'|'notation',text:string):SongScore{
  const value=field==='lyric'?text.trim():text.trim().replace(/\s+/g,' ');
  const notes=score.bar_notes??[],existing=notes.find(n=>n.bar===bar);
  const next=existing?{...existing,[field]:value}:{bar,lyric:'',notation:'',[field]:value};
  const rest=notes.filter(n=>n.bar!==bar);
  // An emptied note moved from song notes stays as an empty marker, so the old line is not moved back in.
  const kept=next.lyric||next.notation||next.from_line?[...rest,next]:rest;
  if(!existing&&!value)return score;
  return {...score,bar_notes:kept.sort((a,b)=>a.bar-b.bar)};
}

/**
 * Song-note lines that sit on exactly one bar move into the score once (song notes are left as a backup).
 * A line from an older grid goes to the bar holding its midpoint, if it is no longer than about one bar.
 * Returns null when there is nothing new to move.
 */
export function migrateBarNotes(score:SongScore,doc:WorksheetDocument,positions:NotePosition[]):SongScore|null{
  const moved=new Set((score.bar_notes??[]).map(n=>n.from_line).filter(Boolean));
  let next=score,changed=false;
  for(const line of doc.lines){
    const a=line.anchor;
    if(!a||a.kind!=='metered'||a.end===null||a.end===undefined||moved.has(line.id)||!(line.lyric.trim()||line.notation.trim()))continue;
    if(a.source_start_seconds!==(score.song.source_start_seconds??0)||a.duration_seconds!==score.song.duration_seconds)continue;
    let position=positions.find(p=>isBarLine(line,p));
    if(!position){
      const mid=(a.time+a.end)/2,at=positions.find(p=>mid>=p.start-EPS&&mid<p.end-EPS);
      if(at&&a.end-a.time<=(at.end-at.start)*1.5+EPS)position=at;
    }
    const bar=position?.kind==='metered'&&typeof position.number==='number'?position.number:null;
    if(bar===null||barNoteFor(next,bar))continue;
    next={...next,bar_notes:[...(next.bar_notes??[]),{bar,lyric:line.lyric.trim(),notation:line.notation.trim().replace(/\s+/g,' '),from_line:line.id}].sort((x,y)=>x.bar-y.bar)};
    changed=true;
  }
  return changed?next:null;
}

/** Song-note lines already moved into the score (shown by their bar, not again as located notes). */
export const movedLineIds=(score:SongScore)=>new Set((score.bar_notes??[]).map(n=>n.from_line).filter((id):id is string=>!!id));
