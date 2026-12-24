import {barNoteFor, setBarNote} from './barNotes';
import {beatTimesOf, tuneOfBar} from './jianpuTune';
import {parseJianpuBar} from './jianpu';
import {anchorMatchesSource, type NotePosition} from './songNoteTimeline';
import type {WorksheetDocument} from './worksheetDocument';
import type {SongScore} from './types';

/** The part of the time to the next line that is sung, when nothing better is known. */
const SUNG=.66;
const CJK='\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}';
/** One syllable with the punctuation and space around it: a CJK character or a whole Latin word. */
const UNIT=new RegExp(`[^\\p{L}\\p{N}]*(?:[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{N}'’-])+)[^\\p{L}\\p{N}]*`,'gu');
const unitsOf=(text:string)=>text.match(UNIT)??[];
const bare=(unit:string)=>unit.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
/** Credits, section names and other lines that nobody sings. */
export const notSung=(text:string)=>{const t=text.trim();return !unitsOf(t).length||/^[[【(（].*[\]】)）]$/.test(t)
  ||/^(作?詞|作?词|作?曲|編曲|编曲|製作人?|制作人?|監製|监制|演唱|歌手|原唱|專輯|专辑|歌名|lyrics?|music|composer|artist)[^:：]{0,8}[:：]/i.test(t)
  ||/^(前奏|間奏|间奏|尾奏|主歌|副歌|導歌|导歌|橋段|桥段|intro|verse|pre-?chorus|chorus|bridge|outro)\s*\d*\s*[:：]?$/i.test(t);};

export const looksLrc=(text:string)=>/^\s*\[\d+:\d+(?:\.\d+)?\]/m.test(text);
/** Lyric files are often in older Chinese encodings; take the reading with the more everyday characters. */
export function decodeLyrics(bytes:Uint8Array):string{
  const read=(name:string)=>{try{return new TextDecoder(name,{fatal:true}).decode(bytes);}catch{return null;}};
  if(bytes[0]===0xff&&bytes[1]===0xfe)return read('utf-16le')??'';
  if(bytes[0]===0xfe&&bytes[1]===0xff)return read('utf-16be')??'';
  const utf8=read('utf-8');if(utf8!==null)return utf8;
  const common=(text:string)=>[...text].filter(c=>'的我你一不是在了有人這这們们心愛爱來来到說说就會会要想他她沒没天中歌詞词曲過过時时還还'.includes(c)).length;
  const found=['big5','gb18030'].map(read).filter((t):t is string=>t!==null).sort((a,b)=>common(b)-common(a));
  return found[0]??new TextDecoder().decode(bytes);
}

export type TimedLine={id:string;text:string;start:number;/** When the next line, or a marked pause, begins. */end:number|null};
/**
 * When each line starts, in song seconds. The player's own marks win; other LRC times move with the nearest mark
 * (or by `shift`), because a file is often made for another version of the song.
 */
export function timedLines(doc:WorksheetDocument,score:SongScore,shift?:number):{lines:TimedLine[];shift:number;marked:boolean;fromFile:boolean;total:number}{
  const mark=(l:WorksheetDocument['lines'][number])=>l.anchor&&anchorMatchesSource(l.anchor,score)?l.anchor.time:null;
  const pairs=doc.lines.flatMap(l=>{const m=mark(l);return m!==null&&l.start!==null?[{at:l.start,by:m-l.start}]:[];});
  // Caption times are already those of this recording; an LRC counts from the start of the whole song.
  const base=pairs[0]?.by??shift??(doc.source.includes('LRC')&&score.song.source_start_seconds?-score.song.source_start_seconds:0);
  const by=(at:number)=>pairs.length?pairs.reduce((a,b)=>Math.abs(b.at-at)<Math.abs(a.at-at)?b:a).by:base;
  const rows=doc.lines.flatMap(l=>{const at=mark(l)??(l.start!==null?l.start+by(l.start):null);return at===null?[]:[{id:l.id,text:l.lyric.trim(),start:at}];}).sort((a,b)=>a.start-b.start);
  const lines=rows.map((r,i)=>({...r,end:rows.slice(i+1).find(n=>n.start>r.start+1e-3)?.start??null}))
    .filter(r=>!notSung(r.text)&&r.start>=-.5&&r.start<score.song.duration_seconds).map(r=>({...r,start:Math.max(0,r.start)}));
  return {lines,shift:base,marked:pairs.length>0,fromFile:doc.lines.some(l=>l.start!==null),total:doc.lines.filter(l=>!notSung(l.lyric)).length};
}

export type FillPlan={bars:{bar:number;text:string;/** A line whose split is an estimate starts here. */check:boolean;lineIds:string[]}[];
  /** Bars that already have words, left as they are. */kept:number[];/** Words with no free bar. */left:string[]};
const median=(list:number[])=>{const s=[...list].sort((a,b)=>a-b),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};

/** Syllables between the breaks of a line: 忽遠忽近 的歌 → "4,2". Lines of one shape are usually sung alike. */
const shapeOf=(units:string[])=>{const parts=[0];units.forEach((u,i)=>{parts[parts.length-1]++;if(i<units.length-1&&/[^\p{L}\p{N}'’-]$/u.test(u))parts.push(0);});return parts;};
/** Breaks before each syllable. */
const breaksOf=(units:string[])=>{let n=0;return units.map((u,i)=>{const at=n;if(i<units.length-1&&/[^\p{L}\p{N}'’-]$/u.test(u))n++;return at;});};
type Known={text:string;shape:string;position:number;bars:number[];breaks:number[]};
type Pace={bars:number;pause:number;phase:number};

/** Bars per syllable, pause at a break and start offset that best explain the lines the player already split. */
function learnPace(known:Known[]):Pace|null{
  if(!known.length)return null;
  let best:Pace|null=null,lowest=Infinity;
  for(let bars=.06;bars<=.5;bars+=.01)for(let pause=0;pause<=.6;pause+=.15)for(let phase=-.3;phase<=.4;phase+=.05){
    let cost=.02*Math.abs(phase)+.02*pause;
    for(const k of known)k.bars.forEach((b,i)=>{const at=k.position+phase+i*bars+k.breaks[i]*pause;cost+=(at<b?b-at:at>=b+1?at-b-1+.01:0)/k.bars.length;});
    if(cost<lowest-1e-9){lowest=cost;best={bars,pause,phase};}
  }
  return best;
}

/**
 * The bar of every syllable. Best evidence first: the same words split by hand elsewhere in the song, written notes,
 * a line of the same shape, then the pace of the lines already split, and only then the time to the next line.
 */
export function planFill(score:SongScore,positions:NotePosition[],lines:TimedLine[]):FillPlan{
  const bars=positions.filter((p):p is NotePosition&{number:number}=>p.kind==='metered'&&typeof p.number==='number');
  const plan:FillPlan={bars:[],kept:[],left:[]};if(!bars.length)return plan;
  const lyricOf=bars.map(b=>barNoteFor(score,b.number)?.lyric.trim()??''),kept=new Set<number>(),last=bars.length-1;
  const notesOf=bars.map(b=>{const text=barNoteFor(score,b.number)?.notation,times=beatTimesOf(score,b);if(!text||!times.length)return null;
    const p=parseJianpuBar(text,times.length);return p.error||!p.notes.length?null:tuneOfBar(p.notes,times,b.end,'C').map(t=>t.start);});
  const beat=score.beats.length>1?median(score.beats.slice(1).map((b,i)=>b.time-score.beats[i].time)):.5,early=Math.min(.15,beat*.3);
  // Position in bars: 4.5 is the middle of the fifth bar.
  const positionOf=(time:number)=>{const found=bars.findIndex(b=>time<b.end),i=found<0?last:found;return i+(time-bars[i].start)/(bars[i].end-bars[i].start);};
  const barAt=(time:number)=>{const i=bars.findIndex(b=>time+early<b.end);return i<0?last:i;};
  const rows=lines.map(line=>{const units=unitsOf(line.text);return {line,units,mine:units.map(bare),shape:shapeOf(units).join(','),breaks:breaksOf(units),position:positionOf(line.start)};});
  // People pause after a line, so the words take only a part of the time to the next one.
  const paces=lines.filter(l=>l.end!==null).map(l=>(l.end!-l.start)/unitsOf(l.text).length);
  const pace=Math.min(1.2,Math.max(.15,paces.length?median(paces):.5));
  const byTime=({line,units}:typeof rows[number])=>{const expected=units.length*pace,sung=line.end===null?expected*SUNG:Math.min((line.end-line.start)*SUNG,expected*1.4);
    return {sung,at:units.map((_,i)=>barAt(line.start+i*sung/units.length))};};
  /** Words the player already typed for this line hold their place. */
  const claimed=new Set<string>(); // A typed word belongs to one line only.
  const pinsOf=(row:typeof rows[number],at:number[])=>{
    const n=row.units.length,pins:(number|null)[]=row.units.map(()=>null);let free=0;
    for(let b=Math.max(0,at[0]-2);b<=Math.min(last,at[n-1]+2);b++){
      const own=unitsOf(lyricOf[b]).map(bare);if(!own.length)continue;
      let best={from:-1,own:-1,length:0,far:Infinity};
      for(let i=free;i<n;i++)for(let j=0;j<own.length;j++){let k=0;while(i+k<n&&j+k<own.length&&row.mine[i+k]===own[j+k]&&!claimed.has(`${b}:${j+k}`))k++;
        const far=Math.abs(at[i]-b);if(k>best.length||k===best.length&&k&&far<best.far)best={from:i,own:j,length:k,far};}
      if(best.length>=2||best.length===1&&own.length===1&&best.far<=1||best.length===1&&best.from===free&&free>0&&best.far<=2){pins.fill(b,best.from,best.from+best.length);free=best.from+best.length;for(let k=0;k<best.length;k++)claimed.add(`${b}:${best.own+k}`);}
    }
    return pins;
  };
  const pinnedBy=rows.map(row=>pinsOf(row,byTime(row).at));
  const known:Known[]=rows.flatMap((row,r)=>{const pins=pinnedBy[r];
    return pins.every((p):p is number=>p!==null)?[{text:row.mine.join('|'),shape:row.shape,position:row.position,bars:pins,breaks:row.breaks}]:[];});
  const learned=learnPace(known);
  /** Split as in the listed lines, moved to this one; null when that would run past the start of the next line. */
  const like=(row:typeof rows[number],list:Known[],limit:number)=>{
    const shifted=list.map(k=>{const by=row.position-k.position,move=Math.round(by);return {bars:k.bars.map(b=>b+move),clear:Math.abs(by-move)<=.35};});
    const fits=shifted.filter(o=>o.bars[0]>=0&&o.bars[o.bars.length-1]<=limit),count=(b:number[])=>fits.filter(o=>o.bars.join()===b.join()).length;
    if(!fits.length)return null;
    const pick=fits.reduce((a,b)=>count(b.bars)>count(a.bars)?b:a);
    return {at:pick.bars,sure:pick.clear&&count(pick.bars)===shifted.length};
  };
  const placeOf=(row:typeof rows[number],limit:number):{at:number[];sure:boolean}=>{
    const {line,units,breaks,position}=row,n=units.length,same=known.filter(k=>k.text===row.mine.join('|'));
    const again=same.length?like(row,same,limit):null;if(again)return again;
    const {sung,at}=byTime(row),touched=bars.flatMap((b,i)=>b.end>line.start+early&&b.start<line.start+sung-early?[i]:[]);
    if(touched.length&&touched.every(i=>notesOf[i])){
      const until=line.end===null?bars[touched[touched.length-1]].end:line.end;
      const onsets=touched.flatMap(i=>notesOf[i]!).filter(t=>t>=line.start-.3&&t<until-Math.min(.3,beat*.5));
      if(onsets.length)return {at:units.map((_,i)=>barAt(onsets[Math.floor(i*onsets.length/n)])),sure:onsets.length===n};
    }
    const alike=known.filter(k=>k.shape===row.shape),shaped=alike.length?like(row,alike,limit):null;
    if(shaped)return {...shaped,sure:false};
    const guess=learned?units.map((_,i)=>Math.max(0,Math.floor(position+learned.phase+i*learned.bars+breaks[i]*learned.pause))):at;
    return {at:guess.map(b=>Math.min(limit,b)),sure:false};
  };
  // From the last line back, so every line knows where the one after it begins.
  const places:{at:number[];sure:boolean}[]=[];
  for(let r=rows.length-1,limit=last;r>=0;r--){places[r]=placeOf(rows[r],limit);limit=Math.min(limit,pinnedBy[r].find((b):b is number=>b!==null)??places[r].at[0]);}
  const out=new Map<number,{texts:string[];check:boolean;lineIds:string[]}>();
  rows.forEach((row,r)=>{
    const {line,units}=row,{at,sure}=places[r],pinned=pinnedBy[r].some(b=>b!==null)?pinnedBy[r]:pinsOf(row,at);
    pinned.forEach(b=>{if(b!==null)kept.add(b);});
    const where=units.map((_,i):number|null=>{
      if(pinned[i]!==null)return null;
      const before=pinned.slice(0,i).filter(p=>p!==null).at(-1),after=pinned.slice(i).find(p=>p!==null);
      const low=before===undefined||before===null?0:before+1,high=after===undefined||after===null?last:after-1;
      const bar=Math.min(high,Math.max(low,at[i]));
      if(low>high)return -1;
      if(lyricOf[bar]){kept.add(bar);return -1;}
      return bar;
    });
    const spans=new Set(where.map((b,i)=>b===null?pinned[i]:b).filter(b=>b!==-1)).size>1;
    // One mark per line, where it starts: listening from there checks the whole line.
    let lost='',mark=spans&&!sure;
    units.forEach((unit,i)=>{
      const bar=where[i];
      if(bar===-1)lost+=unit;else if(lost){plan.left.push(lost.trim());lost='';}
      if(bar===null||bar<0)return;
      const to=out.get(bar)??{texts:[],check:false,lineIds:[]};out.set(bar,to);
      if(to.lineIds.at(-1)!==line.id){to.lineIds.push(line.id);to.texts.push('');}
      to.texts[to.texts.length-1]+=unit;if(mark){to.check=true;mark=false;}
    });
    if(lost)plan.left.push(lost.trim());
  });
  plan.bars=[...out].sort((a,b)=>a[0]-b[0]).map(([i,r])=>({bar:bars[i].number,text:r.texts.map(t=>t.trim()).join(' '),check:r.check,lineIds:r.lineIds}));
  plan.kept=[...kept].sort((a,b)=>a-b).map(i=>bars[i].number);
  return plan;
}

const CHECKS='lyric_checks';
/** Bars where a line split by estimate starts that nobody has listened to yet. */
export const lyricChecks=(score:SongScore)=>new Set(String(score.provenance.parameters?.[CHECKS]??'').split(',').filter(Boolean).map(Number));
function withChecks(score:SongScore,checks:Set<number>):SongScore{
  const {[CHECKS]:_,...rest}=score.provenance.parameters??{},list=[...checks].sort((a,b)=>a-b).join(',');
  return {...score,provenance:{...score.provenance,parameters:list?{...rest,[CHECKS]:list}:rest}};
}
export function confirmLyric(score:SongScore,bar:number):SongScore{const checks=lyricChecks(score);return checks.delete(bar)?withChecks(score,checks):score;}

/** Write the plan into the working score; only bars without words are touched. */
export function applyFill(score:SongScore,plan:FillPlan,doc:WorksheetDocument):SongScore{
  let next=score;const checks=lyricChecks(score),used=new Set((score.bar_notes??[]).map(n=>n.from_line));
  for(const row of plan.bars){
    if(barNoteFor(next,row.bar)?.lyric.trim())continue;
    next=setBarNote(next,row.bar,'lyric',row.text);if(row.check)checks.add(row.bar);
    // The song-note line is now shown by its bar, not a second time beside it; a line with its own jianpu stays visible.
    const line=barNoteFor(next,row.bar)?.from_line?undefined:doc.lines.find(l=>row.lineIds.includes(l.id)&&!used.has(l.id)&&l.anchor&&!l.notation.trim());
    if(line){used.add(line.id);next={...next,bar_notes:next.bar_notes!.map(n=>n.bar===row.bar?{...n,from_line:line.id}:n)};}
  }
  return withChecks(next,checks);
}

/** Move the last syllable on to a later bar, or the first one back to an earlier bar. */
export function moveSyllable(score:SongScore,from:number,to:number):SongScore{
  const units=unitsOf(barNoteFor(score,from)?.lyric??'');if(!units.length)return score;
  const target=barNoteFor(score,to)?.lyric??'',on=to>from,one=(on?units.pop()!:units.shift()!).trim();
  const join=(a:string,b:string)=>a&&b&&!new RegExp(`[${CJK}]$`,'u').test(a)&&!new RegExp(`^[${CJK}]`,'u').test(b)?`${a} ${b}`:a+b;
  return setBarNote(setBarNote(score,from,'lyric',units.join('')),to,'lyric',on?join(one,target):join(target,one));
}
