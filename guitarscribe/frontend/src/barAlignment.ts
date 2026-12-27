import type {SongScore} from './types';

type Chord=SongScore['chords'][number];
export type AlignedChord={id:string;symbol:string;before:[number,number];after:[number,number]};
export type AlignmentPlan={score:SongScore;moved:AlignedChord[];folded:{id:string;symbol:string}[];keptManual:number;maxShiftBeats:number;
  /** The boundaries were taken from the analysis again, not from where an earlier alignment left them. */
  fromAnalysis:boolean};
/** Start and end of each chord as first analysed, by chord id. */
export type ChordTimes=Record<string,[number,number]>;

// Prefer a bar start, then the middle of the bar, then any beat; never move further than one beat.
const LEVEL_COST=[0,.15,.3];
const EPS=1e-6;
const manual=(c:Chord)=>c.origin==='user'||!!c.edited;
const key=(t:number)=>t.toFixed(6);

/**
 * The score with untouched chords back at their analysed times, so an earlier alignment to a wrong grid leaves no trace.
 * A boundary shared with a manual or unknown chord stays; if the times no longer fit together, nothing moves.
 */
export function analysedTimes(score:SongScore,times?:ChordTimes):SongScore{
  if(!times)return score;
  const known=(c?:Chord)=>!!c&&!manual(c)&&!!times[c.id],all=score.chords;
  const joined=(a?:Chord,b?:Chord)=>!!a&&!!b&&Math.abs(a.end-b.start)<EPS;
  const chords=all.map((c,i)=>{
    if(!known(c))return c;
    const before=all[i-1],after=all[i+1];
    // Chords folded away earlier leave their time to the one before, as folding did.
    return {...c,start:joined(before,c)&&!known(before)?c.start:times[c.id][0],
      end:!joined(c,after)?times[c.id][1]:known(after)?times[after.id][0]:c.end};
  });
  if(chords.some((c,i)=>c.end-c.start<EPS||i>0&&c.start<chords[i-1].end-EPS))return score;
  return chords.some((c,i)=>Math.abs(c.start-all[i].start)>EPS||Math.abs(c.end-all[i].end)>EPS)?{...score,chords}:score;
}

/** Pure plan: chord names, ids and manual chords stay; boundaries snap to the beat grid. */
export function planBarAlignment(score:SongScore,times?:ChordTimes):AlignmentPlan|{error:string}{
  const beats=score.beats;
  if(score.analysis.timing_status==='unmetered'||beats.length<2)return {error:'請先設定拍格，再對齊和弦。'};
  const intervals=beats.slice(1).map((b,i)=>b.time-beats[i].time).filter(x=>x>0).sort((a,b)=>a-b);
  const beat=intervals[Math.floor(intervals.length/2)];
  const perBar=Number(score.analysis.time_signature.split('/')[0])||Math.max(...beats.map(b=>b.beat));
  const duration=score.song.duration_seconds;
  const points=[{time:0,level:0},{time:duration,level:0},...beats.map(b=>({time:b.time,level:b.beat===1?0:perBar%2===0&&b.beat===perBar/2+1?1:2}))];
  const snap=(t:number)=>{
    let best=t,cost=Infinity;
    for(const p of points){const d=Math.abs(p.time-t)/beat;if(d<=1+EPS&&d+LEVEL_COST[p.level]<cost-EPS){cost=d+LEVEL_COST[p.level];best=p.time;}}
    return best;
  };
  // A boundary touching a manual chord is fixed; shared boundaries move together, so no gaps or overlaps appear.
  const from=analysedTimes(score,times);
  const fixed=new Set(from.chords.filter(manual).flatMap(c=>[key(c.start),key(c.end)]));
  const moveTo=new Map<string,number>();
  for(const c of from.chords)for(const t of [c.start,c.end])if(!moveTo.has(key(t)))moveTo.set(key(t),fixed.has(key(t))?t:snap(t));
  const moved:AlignedChord[]=[],folded:{id:string;symbol:string}[]=[],chords:Chord[]=[];let maxShift=0;
  for(const [i,c] of score.chords.entries()){
    if(manual(c)){chords.push(c);continue;}
    const start=moveTo.get(key(from.chords[i].start))!,end=moveTo.get(key(from.chords[i].end))!;
    if(end-start<EPS){folded.push({id:c.id,symbol:c.symbol});continue;}
    if(Math.abs(start-c.start)>EPS||Math.abs(end-c.end)>EPS){
      moved.push({id:c.id,symbol:c.symbol,before:[c.start,c.end],after:[start,end]});
      maxShift=Math.max(maxShift,Math.abs(start-c.start)/beat,Math.abs(end-c.end)/beat);
    }
    chords.push({...c,start,end});
  }
  return {score:{...score,chords},moved,folded,keptManual:score.chords.filter(manual).length,maxShiftBeats:maxShift,fromAnalysis:from!==score};
}
