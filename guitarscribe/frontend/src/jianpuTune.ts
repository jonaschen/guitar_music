import {pitchClass, relativeKey} from './chordTheory';
import {parseJianpuBar, type JianpuNote} from './jianpu';
import {barBeatCount} from './barLyrics';
import type {MelodyTone} from './connectedMelody';
import type {NotePosition} from './songNoteTimeline';
import type {SongScore} from './types';

/** Names offered for "1 =", one per pitch. */
export const ONES=['C','Db','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
const MAJOR=[0,2,4,5,7,9,11],SETTING='jianpu_one';

/**
 * Which note 1 stands for, at the recording's own pitch. Until the player chooses, it is the estimated major key;
 * a minor song uses its relative major, where 6 is the home note.
 */
export function jianpuOne(score:SongScore):{name:string;chosen:boolean}{
  const own=score.provenance.parameters?.[SETTING];
  if(typeof own==='string'&&ONES.includes(own))return {name:own,chosen:true};
  const {key,mode}=score.key_context.source,major=mode==='minor'?relativeKey(key,'minor')?.tonic??key:key;
  return {name:ONES.find(n=>pitchClass(n)===pitchClass(major))??'C',chosen:false};
}
export const setJianpuOne=(score:SongScore,name:string):SongScore=>
  ({...score,provenance:{...score.provenance,parameters:{...score.provenance.parameters,[SETTING]:name}}});

const beatClock=(beatTimes:number[],end:number)=>{const edges=[...beatTimes,end];
  return (beat:number)=>{const i=Math.min(Math.floor(beat+1e-9),beatTimes.length-1);return edges[i]+(beat-i)*(edges[i+1]-edges[i]);};};
export type WrittenBar={notes:JianpuNote[];beatTimes:number[];start:number;end:number};
/** Bars in a row: a bar that opens with - goes on with the tone before it. `before` is the pitch sounding into the first bar. */
export function tuneOfBars(bars:WrittenBar[],one:string,before?:number):MelodyTone[]{
  const tones:MelodyTone[]=[];
  bars.forEach(({notes,beatTimes,start,end},i)=>{
    if(notes[0]?.held&&beatTimes.length){
      const last=tones.at(-1),until=Math.min(end,beatClock(beatTimes,end)(notes[0].beats));
      if(last&&Math.abs(last.end-start)<.01)last.end=until;
      else if(i===0&&before!==undefined)tones.push({start,end:until,midi:before});
    }
    tones.push(...tuneOfBar(notes,beatTimes,end,one));
  });
  return tones;
}
/** The pitch that sounds up to this moment and could be held on. */
export const pitchInto=(tones:MelodyTone[],time:number)=>tones.find(t=>t.start<time-.01&&t.end>=time-.01)?.midi;

/** Written notes as tones in song seconds, following the length of each beat; rests are left out. */
export function tuneOfBar(notes:JianpuNote[],beatTimes:number[],end:number,one:string):MelodyTone[]{
  const pc=pitchClass(one)??0,home=pc>=7?48+pc:60+pc,at=beatClock(beatTimes,end);
  return beatTimes.length?notes.filter(n=>n.degree>0).map(n=>({start:at(n.start),end:Math.min(end,at(n.start+n.beats)),
    midi:home+MAJOR[n.degree-1]+12*n.octave+(n.accidental==='#'?1:n.accidental==='b'?-1:0)})):[];
}
export const beatTimesOf=(score:SongScore,bar:{start:number;end:number})=>score.beats.filter(b=>b.time>=bar.start-1e-6&&b.time<bar.end-1e-6).map(b=>b.time);

/** Every readable written bar among those shown, and the range they cover. */
export function tuneOfScore(score:SongScore,positions:NotePosition[]):{tones:MelodyTone[];bars:{start:number;end:number}[]}{
  const bars:WrittenBar[]=[];
  for(const bar of positions){
    const text=typeof bar.number==='number'?score.bar_notes?.find(n=>n.bar===bar.number)?.notation:'';if(!text)continue;
    const parsed=parseJianpuBar(text,barBeatCount(score,bar)||4);if(parsed.error||!parsed.notes.length)continue;
    bars.push({notes:parsed.notes,beatTimes:beatTimesOf(score,bar),start:bar.start,end:bar.end});
  }
  return {tones:tuneOfBars(bars,jianpuOne(score).name),bars};
}
