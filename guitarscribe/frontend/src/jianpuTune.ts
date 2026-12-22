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

/** Written notes as tones in song seconds, following the length of each beat; rests are left out. */
export function tuneOfBar(notes:JianpuNote[],beatTimes:number[],end:number,one:string):MelodyTone[]{
  const pc=pitchClass(one)??0,home=pc>=7?48+pc:60+pc,edges=[...beatTimes,end];
  const at=(beat:number)=>{const i=Math.min(Math.floor(beat+1e-9),beatTimes.length-1);return edges[i]+(beat-i)*(edges[i+1]-edges[i]);};
  return beatTimes.length?notes.filter(n=>n.degree>0).map(n=>({start:at(n.start),end:Math.min(end,at(n.start+n.beats)),
    midi:home+MAJOR[n.degree-1]+12*n.octave+(n.accidental==='#'?1:n.accidental==='b'?-1:0)})):[];
}
export const beatTimesOf=(score:SongScore,bar:{start:number;end:number})=>score.beats.filter(b=>b.time>=bar.start-1e-6&&b.time<bar.end-1e-6).map(b=>b.time);

/** Every readable written bar among those shown, and the range they cover. */
export function tuneOfScore(score:SongScore,positions:NotePosition[]):{tones:MelodyTone[];bars:{start:number;end:number}[]}{
  const one=jianpuOne(score).name,tones:MelodyTone[]=[],bars:{start:number;end:number}[]=[];
  for(const bar of positions){
    const text=typeof bar.number==='number'?score.bar_notes?.find(n=>n.bar===bar.number)?.notation:'';if(!text)continue;
    const parsed=parseJianpuBar(text,barBeatCount(score,bar)||4);if(parsed.error||!parsed.notes.length)continue;
    bars.push({start:bar.start,end:bar.end});tones.push(...tuneOfBar(parsed.notes,beatTimesOf(score,bar),bar.end,one));
  }
  return {tones,bars};
}
