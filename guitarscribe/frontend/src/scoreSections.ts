import type {SongScore} from './types';
import {scoreBeatSeconds} from './constantBeatGrid';
import type {StructureDocument} from './songStructureDocument';
import {readingBars} from './songNoteTimeline';

/** A song section in the working score: it starts on a bar number and runs until the next one (PBI-09b). */
export type ScoreSection={id:string;label:string;display_label:string;from_bar:number;snap_seconds:number};

/**
 * Saved song sections (seconds) as bar-numbered score sections: each cut goes to the nearest bar line,
 * keeping how far it moved; two cuts on one bar line push the later one to the next bar.
 * Null when this structure version is already in the score or the song has no bar grid.
 */
export function sectionsFromStructure(score:SongScore,doc:StructureDocument,version:number):SongScore|null{
  if(score.sections_from?.structure_version===version||!doc.sections.length)return null;
  if(Math.abs(doc.source.duration-score.song.duration_seconds)>1e-6)return null;
  // Bars of the whole recording: a hidden opening (song_range) must not move where sections land.
  const bars=readingBars({...score,song_range:null});if(!bars.length)return null;
  const sections:ScoreSection[]=[];
  doc.sections.forEach((s,i)=>{
    let at=i===0?0:bars.reduce((best,b,j)=>Math.abs(b.start-s.start)<Math.abs(bars[best].start-s.start)?j:best,0);
    const previous=sections.at(-1),index=()=>bars.findIndex(b=>b.number===previous!.from_bar);
    if(previous&&bars[at].number<=previous.from_bar)at=Math.min(bars.length-1,index()+1);
    if(previous&&bars[at].number<=previous.from_bar)return;// No bar left for it; the structure page still has it.
    sections.push({id:s.id,label:s.label,display_label:s.display_label,from_bar:bars[at].number,snap_seconds:i===0?0:+(bars[at].start-s.start).toFixed(3)});
  });
  return {...score,sections,sections_from:{structure_version:version}};
}

/** Seconds of each score section on the current grid: a new grid keeps sections on their bars. */
export function sectionTimes(score:SongScore){
  const sections=score.sections??[],bars=readingBars({...score,song_range:null}),duration=score.song.duration_seconds;
  const startOf=(bar:number)=>bars.find(b=>b.number===bar)?.start??(bar<(bars[0]?.number??0)?0:duration);
  return sections.map((s,i)=>({...s,start:i===0?0:startOf(s.from_bar),end:i+1<sections.length?startOf(sections[i+1].from_bar):duration}));
}

export type SectionMove={id:string;display_label:string;from:number;to:number;big:boolean};
/**
 * The structure lined up with the score's bar lines.
 * follow: the score already holds this structure version, so sections keep their bar numbers (grid changed);
 *   a section placed far from its original seconds when it entered the score is still "big".
 * Otherwise every cut snaps to the nearest bar line; moves over half a beat are "big" and need the user.
 * Null when nothing moves or the song has no bar grid. Review marks are kept: the music did not change.
 */
export function alignStructure(doc:StructureDocument,score:SongScore,structureVersion:number){
  const ids=doc.sections.map(s=>s.id).join('|');
  const follow=score.sections_from?.structure_version===structureVersion&&(score.sections??[]).map(s=>s.id).join('|')===ids;
  const placed=follow?score:sectionsFromStructure({...score,sections_from:null},doc,structureVersion);
  if(!placed||(placed.sections??[]).map(s=>s.id).join('|')!==ids)return null;
  const times=sectionTimes(placed),halfBeat=scoreBeatSeconds(score)/2,moves:SectionMove[]=[];
  const sections=doc.sections.map((s,i)=>{
    const start=i===0?0:+times[i].start.toFixed(6),end=i+1<doc.sections.length?+times[i+1].start.toFixed(6):doc.source.duration;
    // Following: the grid moved the bar, but a bar that was a far guess on entry still needs the user.
    const guess=Math.abs(placed.sections?.[i]?.snap_seconds??0);
    if(Math.abs(start-s.start)>1e-3)moves.push({id:s.id,display_label:s.display_label,from:s.start,to:start,big:(follow?guess:Math.abs(start-s.start))>halfBeat+1e-9});
    return {...s,start,end};
  });
  if(!moves.length||sections.some(s=>s.end<=s.start))return null;
  return {document:{...doc,sections},moves,follow};
}

/** Apply only the small moves; sections with a big move keep their seconds until the user decides. */
export function onlySmallMoves(doc:StructureDocument,aligned:{document:StructureDocument;moves:SectionMove[]}):StructureDocument{
  const big=new Set(aligned.moves.filter(m=>m.big).map(m=>m.id));
  const starts=doc.sections.map((s,i)=>big.has(s.id)?s.start:aligned.document.sections[i].start);
  return {...doc,sections:doc.sections.map((s,i)=>({...s,start:starts[i],end:i+1<starts.length?starts[i+1]:doc.source.duration}))};
}

/**
 * For read-only views: the structure with section times from the score's bars, when the score holds this
 * structure version (so a grid change shows up everywhere). Far-guessed sections keep their seconds.
 */
export function structureOnScore(doc:StructureDocument,score:SongScore|null|undefined,version:number):StructureDocument{
  if(!score)return doc;
  const aligned=alignStructure(doc,score,version);
  return aligned?.follow?onlySmallMoves(doc,aligned):doc;
}
/** The song's working score from the server, or null. */
export async function fetchWorkingScore(api:string,job:string,signal?:AbortSignal):Promise<SongScore|null>{
  try{const r=await fetch(`${api}/jobs/${encodeURIComponent(job)}/working-score`,{signal});if(!r.ok)return null;
    const w=await r.json();return w?.job_id===job&&w.score?.song?w.score as SongScore:null;}catch{return null;}
}
