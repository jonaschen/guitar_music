import {beatsLabel, normalizeJianpu, parseJianpuBar, type JianpuBar} from './jianpu';

/** The most bars written together. */
export const PHRASE_BARS=4;
export type Phrase={/** Each bar's own jianpu, as it is stored. */texts:string[];bars:JianpuBar[];/** A problem with the phrase as a whole; a bar's own problem is in that bar. */error:string};
const EPS=1e-6,CROSSING='自動分小節時有音無法切開，請用 | 分開每一小節。';
const tidy=(text:string)=>normalizeJianpu(text).trim();

/** Bars as one line; nothing written gives an empty line, not a row of barlines. */
export const joinBars=(texts:string[])=>texts.some(t=>t.trim())?tidy(texts.join(' | ')):'';

/** A length as signs: the first one names the note, the rest hold it (a rest is written again). Null when no sign fits. */
function signs(first:string,length:number):string[]|null{
  const hold=/^0/.test(first)?'0':'-',whole=Math.floor(length+EPS),part=length-whole;
  const mark=part<EPS?'':([[.25,'__'],[.5,'_'],[.75,'_.']] as [number,string][]).find(([n])=>Math.abs(n-part)<EPS)?.[1];
  if(mark===undefined)return null;
  const out=[...Array(whole).fill(hold),...(mark?[hold+mark]:[])];
  if(out.length)out[0]=first+out[0].slice(1);
  return out;
}

/** Fill the bars beat by beat; a sign that crosses a barline is cut there and held into the next bar. */
function split(text:string,beats:number[]):{texts:string[];error:string}{
  const whole=parseJianpuBar(text,Infinity),total=beats.reduce((a,b)=>a+b,0);
  if(whole.error)return {texts:[],error:whole.error};
  if(whole.total>total+EPS)return {texts:[],error:`這一句共 ${beatsLabel(total)} 拍，目前填了 ${beatsLabel(whole.total)} 拍，多了 ${beatsLabel(whole.total-total)} 拍。`};
  const out:string[][]=beats.map(()=>[]);let bar=0,at=0;
  const step=(length:number)=>{at+=length;if(at>=beats[bar]-EPS){bar++;at=0;}};
  for(const unit of tidy(text).match(/\([^)]*\)|[^\s()]+/g)??[]){
    let left=parseJianpuBar(unit,Infinity).total,first:string|null=unit;
    const name=unit.replace(/[_.]/g,'');
    while(left>EPS){
      const room=beats[bar]-at,length=Math.min(left,room);
      if(left<=room+EPS&&first!==null)out[bar].push(first);
      else{
        const piece:string[]|null=unit.startsWith('(')?null:signs(first!==null?name:/^0/.test(name)?'0':'-',length);
        if(!piece)return {texts:[],error:CROSSING};
        out[bar].push(...piece);
      }
      first=null;left-=length;step(length);
    }
  }
  return {texts:out.map(row=>row.join(' ')),error:''};
}

/** One line for several bars: with | exactly as written, without | divided by the beats of each bar. */
export function parsePhrase(text:string,beats:number[]):Phrase{
  const pieces=beats.length===1?[tidy(text)]:tidy(text).split('|').map(t=>t.trim());
  let texts=pieces,error='';
  if(beats.length>1&&pieces.length===1){const done=split(text,beats);texts=done.texts;error=done.error;}
  else if(pieces.length!==beats.length)error=`這一句有 ${beats.length} 小節，目前用 | 分成 ${pieces.length} 段。`;
  const bars=beats.map((n,i)=>parseJianpuBar(texts[i]??'',n));
  return {texts:beats.map((_,i)=>texts[i]??''),bars,error};
}
