import type {SongScore} from './types';
import type {StructureDocument,StructureSnapshot} from './songStructureDocument';
import {readingBars} from './songNoteTimeline';

/** The structure's ignorable opening (PBI-10d): a first "開頭" (start) section followed by the song. */
export type Opening={end:number;display_label:string;confirmed:boolean};
const CONFIRMED=['user_confirmed','user_corrected'];

export function structureOpening(doc:StructureDocument|null|undefined):Opening|null{
  const first=doc?.sections[0];
  if(!first||first.label!=='start'||doc!.sections.length<2)return null;
  return {end:first.end,display_label:first.display_label,confirmed:CONFIRMED.includes(first.name_review_status)};
}

/**
 * Song range that skips an opening ending at `end` seconds: it starts on the bar that holds `end`, so that whole bar
 * stays (a pickup or a rest-first bar is never cut, and a slightly early or late boundary does not matter).
 * Null when nothing would be hidden.
 */
export function openingRange(score:SongScore,end:number){
  const bars=readingBars({...score,song_range:null});
  const holder=bars.find(b=>b.start<=end+1e-6&&end<b.end-1e-6);
  const start=holder?holder.start:end;
  if(start<=1e-6||start>=score.song.duration_seconds)return null;
  return {start,end:score.song_range&&score.song_range.end>start?score.song_range.end:score.song.duration_seconds};
}

/** The score with a confirmed structure opening hidden; null when the player already chose a start or nothing applies. */
export function hideOpening(score:SongScore,snapshot:StructureSnapshot|null):SongScore|null{
  if(!snapshot?.document||snapshot.source_matches===false||score.song_range)return null;
  if(Math.abs(snapshot.document.source.duration-score.song.duration_seconds)>1e-6)return null;
  const opening=structureOpening(snapshot.document);
  if(!opening?.confirmed)return null;
  const range=openingRange(score,opening.end);
  return range?{...score,song_range:range}:null;
}
