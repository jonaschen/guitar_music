import type {SongScore} from './types';
import {readingBars} from './songNoteTimeline';

const MAX_LENGTH=400;

/** Where a time sits, as the player reads it: "Bar 12", or seconds without a beat grid. */
function locator(score:SongScore){
  let bars:ReturnType<typeof readingBars>=[];
  try {if(score.analysis.timing_status!=='unmetered'&&score.beats.length>1)bars=readingBars(score);} catch {bars=[];}
  return (time:number)=>{
    const bar=bars.find(b=>time>=b.start-1e-6&&time<b.end-1e-6);
    return bar ? (bar.number===0?'起始':`Bar ${bar.number}`) : `${time.toFixed(1)}s`;
  };
}

/**
 * One short line describing what an edit changed, for the practice-activity log:
 * chord names and timing by bar, which bars' lyrics or jianpu changed (never their text),
 * and other score areas by name. Empty when nothing relevant changed.
 */
export function scoreChangeSummary(previous:SongScore,next:SongScore):string {
  if(previous===next)return '';
  const at=locator(next),atBefore=locator(previous),parts:string[]=[];
  const before=new Map(previous.chords.map(c=>[c.id,c])),after=new Map(next.chords.map(c=>[c.id,c]));
  for(const c of next.chords){
    const old=before.get(c.id);
    if(!old){
      // The untouched remainder of a chord split by a bar-scoped edit is not a new chord.
      const remainder=previous.chords.some(o=>o.symbol===c.symbol&&o.start<=c.start+1e-6&&c.end<=o.end+1e-6);
      if(!remainder)parts.push(`加 ${at(c.start)} ${c.symbol}`);
      continue;
    }
    if(old.symbol!==c.symbol)parts.push(`和弦 ${at(c.start)} ${old.symbol}→${c.symbol}`);
    else if(Math.abs(old.start-c.start)>1e-6||Math.abs(old.end-c.end)>1e-6)parts.push(`時間 ${at(c.start)} ${c.symbol}`);
    else if(old.voicing_id!==c.voicing_id)parts.push(`按法 ${at(c.start)} ${c.symbol}`);
  }
  for(const c of previous.chords)if(!after.has(c.id))parts.push(`刪 ${atBefore(c.start)} ${c.symbol}`);
  const notesBefore=new Map((previous.bar_notes??[]).map(n=>[n.bar,n])),notesAfter=new Map((next.bar_notes??[]).map(n=>[n.bar,n]));
  for(const bar of [...new Set([...notesBefore.keys(),...notesAfter.keys()])].sort((a,b)=>a-b)){
    const a=notesBefore.get(bar),b=notesAfter.get(bar),name=bar===0?'起始':`Bar ${bar}`;
    if((a?.lyric??'')!==(b?.lyric??''))parts.push(`歌詞 ${name}`);
    if((a?.notation??'')!==(b?.notation??''))parts.push(`簡譜 ${name}`);
  }
  if(previous.analysis.capo!==next.analysis.capo)parts.push(`capo ${previous.analysis.capo}→${next.analysis.capo}`);
  if(previous.key_context?.target?.key!==next.key_context?.target?.key)parts.push(`調性 ${previous.key_context?.target?.key}→${next.key_context?.target?.key}`);
  const startBefore=previous.song_range?.start??0,startAfter=next.song_range?.start??0;
  if(startBefore!==startAfter)parts.push(`起點 ${+startBefore.toFixed(1)}→${+startAfter.toFixed(1)} 秒`);
  const same=(a:unknown,b:unknown)=>a===b||JSON.stringify(a)===JSON.stringify(b);
  if(!same(previous.beats,next.beats))parts.push('拍格');
  if(!same(previous.sections,next.sections))parts.push('段落');
  if(!same(previous.roots,next.roots))parts.push('根音');
  if(!same(previous.melody,next.melody))parts.push('旋律');
  if(!same(previous.guitar,next.guitar))parts.push('吉他設定');
  if(!same(previous.rhythm,next.rhythm))parts.push('節奏');
  let line='';
  for(const [i,part] of parts.entries()){
    const candidate=line?`${line}；${part}`:part;
    if(candidate.length>MAX_LENGTH-12){line+=`；…共 ${parts.length} 項`;break;}
    line=candidate;
    if(i===parts.length-1)break;
  }
  return line;
}
