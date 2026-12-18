import type {SongScore} from './types';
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
  const bars=readingBars(score);if(!bars.length)return null;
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
  const sections=score.sections??[],bars=readingBars(score),duration=score.song.duration_seconds;
  const startOf=(bar:number)=>bars.find(b=>b.number===bar)?.start??(bar<(bars[0]?.number??0)?0:duration);
  return sections.map((s,i)=>({...s,start:i===0?0:startOf(s.from_bar),end:i+1<sections.length?startOf(sections[i+1].from_bar):duration}));
}
