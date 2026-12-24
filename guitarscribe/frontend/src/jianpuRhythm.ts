import {parseJianpuBar} from './jianpu';

/** Seconds → beats from the start of the bar, following each beat's own length (also just before and after the bar). */
function toBeats(time:number,beats:number[],end:number){
  const edges=[...beats,end];let i=0;
  while(i<beats.length-1&&time>=edges[i+1])i++;
  return i+(time-edges[i])/(edges[i+1]-edges[i]);
}

/**
 * The player's own taps, one per sung note, moved to the nearest grid position in beats (0 = the bar's first beat).
 * Taps come a little late as a row (reaction, headphones), so one small common delay is taken out first.
 * Two taps on one position mean shorter notes: the grid then goes down to quarter beats.
 */
export function tapsToSlots(taps:number[],beats:number[],end:number,grid:number):{slots:number[];grid:number}{
  if(!beats.length||!taps.length)return {slots:[],grid};
  const seconds=(end-beats[0])/beats.length*grid,limit=Math.min(.15,seconds*.4);
  const at=(shift:number)=>taps.map(t=>toBeats(t-shift,beats,end)/grid);
  let best=0,lowest=Infinity;
  for(let shift=-limit/3;shift<=limit+1e-9;shift+=limit/30){
    const inside=at(shift).filter(p=>p>-.5&&p<beats.length/grid-.5);
    if(!inside.length)continue;
    const cost=inside.reduce((sum,p)=>sum+((p-Math.round(p))*seconds)**2,0)/inside.length+.1*shift*shift;
    if(cost<lowest-1e-12){lowest=cost;best=shift;}
  }
  const found=at(best).map(p=>Math.round(p)).filter(p=>p>=0&&p<beats.length/grid-1e-9),slots=[...new Set(found)].sort((a,b)=>a-b);
  if(slots.length<found.length&&grid>.25)return tapsToSlots(taps,beats,end,.25);
  return {slots:slots.map(p=>p*grid),grid};
}

/** The pitches typed so far, without lengths and rests; null when something cannot be read. */
export function pitchesOf(text:string):string[]|null{
  const bar=parseJianpuBar(text.replace(/\|/g,' '),Infinity);
  return bar.error?null:bar.notes.filter(n=>n.degree>0).map(n=>n.text.replace(/[_.]/g,''));
}

const rests=(length:number)=>[...Array(Math.floor(length)).fill('0'),...(length%1>=.5?['0_']:[]),...(length%.5?['0__']:[])];
function lengthOf(pitch:string,length:number){
  if(length<1)return [pitch+(length===.25?'__':length===.5?'_':'_.')];
  const whole=Math.floor(length),part=length-whole;
  // 1¼ or 1¾ beats have no single sign: the note is written a quarter shorter, then a short rest.
  return [pitch+(part>=.5?'.':''),...Array(whole-1).fill('-'),...(part%.5?['0__']:[])];
}
/** Each pitch lasts until the next one starts; the last one fills the bar. Positions and lengths are quarter-beat steps. */
export function writeRhythm(pitches:string[],slots:number[],beats:number){
  return [...rests(slots[0]??0),...pitches.flatMap((pitch,i)=>lengthOf(pitch,(slots[i+1]??beats)-slots[i]))].join(' ');
}
