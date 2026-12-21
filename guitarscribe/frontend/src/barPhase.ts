import type {SongScore} from './types';
import {beatSeconds,type ConstantGrid} from './constantBeatGrid';

const mod=(n:number,m:number)=>((n%m)+m)%m;
const MIN_CHANGES=4;

/**
 * Where the chord changes land in the bar on this grid (PBI-10d). Pop songs mostly change chords on beat 1, so the
 * position with the most changes is a hint for which beat should be beat 1. It is only a hint: the chord times are
 * themselves estimates, so the player decides by ear. Changes far from any beat are left out.
 */
export function barPhaseSuggestion(score:SongScore,grid:ConstantGrid){
  const beat=beatSeconds(grid),from=score.song_range?.start??0,counts=Array<number>(grid.beatsPerBar).fill(0);
  const chords=[...score.chords].filter(c=>c.symbol&&c.symbol!=='N'&&c.symbol!=='N.C.').sort((a,b)=>a.start-b.start);
  chords.forEach((c,i)=>{
    if(!i||c.symbol===chords[i-1].symbol||c.start<from-1e-6)return;
    const k=(c.start-grid.anchor)/beat,r=Math.round(k);
    if(Math.abs(k-r)>.25)return;
    counts[mod(r,grid.beatsPerBar)]++;
  });
  const total=counts.reduce((a,b)=>a+b,0);
  if(total<MIN_CHANGES)return null;
  const best=counts.indexOf(Math.max(...counts)),second=Math.max(...counts.filter((_,i)=>i!==best));
  return {counts,total,best,clear:counts[best]>=1.5*second&&counts[best]>=total*.4};
}

/** The grid with its bar lines moved by whole beats (the same tempo; a whole bar is the same grid). */
export function shiftBeats(grid:ConstantGrid,beats:number,duration:number):ConstantGrid{
  const bar=beatSeconds(grid)*grid.beatsPerBar;
  let anchor=mod(grid.anchor+beats*beatSeconds(grid),bar);
  if(Math.abs(anchor-bar)<1e-6)anchor=0;
  return {...grid,anchor:+Math.min(anchor,Math.max(0,duration-.001)).toFixed(3)};
}
