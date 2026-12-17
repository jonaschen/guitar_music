/** Jianpu (numbered notation) for one bar, typed the usual way; lengths are in beats of the bar's grid. */
export type JianpuNote={degree:number;octave:number;accidental:''|'#'|'b';start:number;beats:number;text:string};
export type JianpuBar={notes:JianpuNote[];total:number;error:string};

const TOKEN=/^([#b]?)([0-7])([',]*)(_{0,2})(\.?)$/;
export const HELP='用 1–7 表示音、0 休止、- 延長一拍、_ 半拍、. 附點、\' 高八度、, 低八度。';

/** 4.5 → "4½", 0.25 → "¼"; other values keep two decimals. */
export function beatsLabel(value:number){
  const whole=Math.floor(value+1e-9),part=Math.round((value-whole)*100)/100;
  const frac=part===0?'':part===.5?'½':part===.25?'¼':part===.75?'¾':null;
  if(frac===null)return String(+value.toFixed(2));
  return whole?`${whole}${frac}`:frac||'0';
}

export function parseJianpuBar(text:string,beatsPerBar:number):JianpuBar{
  const notes:JianpuNote[]=[];let cursor=0;
  for(const token of text.trim().split(/\s+/).filter(Boolean)){
    if(token==='-'){
      const last=notes.at(-1);
      if(last)last.beats+=1;else notes.push({degree:0,octave:0,accidental:'',start:0,beats:1,text:'0'});
      cursor+=1;continue;
    }
    const match=TOKEN.exec(token);
    if(!match)return {notes,total:cursor,error:`看不懂「${token}」：${HELP}`};
    const [,accidental,degree,marks,underline,dot]=match;
    const base=underline.length===2?.25:underline.length===1?.5:1,beats=dot?base*1.5:base;
    const octave=[...marks].reduce((sum,mark)=>sum+(mark==="'"?1:-1),0);
    notes.push({degree:Number(degree),octave,accidental:accidental as JianpuNote['accidental'],start:cursor,beats,text:token});
    cursor+=beats;
  }
  const over=cursor-beatsPerBar;
  return {notes,total:cursor,error:over>1e-9?`這小節是 ${beatsPerBar} 拍，目前填了 ${beatsLabel(cursor)} 拍，多了 ${beatsLabel(over)} 拍。`:''};
}
