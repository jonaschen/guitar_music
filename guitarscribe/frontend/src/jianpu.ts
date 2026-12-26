/** Jianpu (numbered notation) for one bar, typed the usual way; lengths are in beats of the bar's grid. */
export type JianpuNote={degree:number;octave:number;accidental:''|'#'|'b';start:number;beats:number;text:string;
  /** Inside a triplet: three notes share the time of two (PBI-08c); a long and a short note may fill it too (PBI-13g). */tuplet?:boolean;
  /** The note that carries the 3: the second one in each bracket. */tupletMark?:boolean;
  /** Beats of its own sign, before a triplet shortens it or - holds it on. */written:number;
  /** Beats it is held on with -; part of `beats`. */tail:number;
  /** Opens the bar with -: the note of the bar before goes on (PBI-13e). */held?:boolean};
export type JianpuBar={notes:JianpuNote[];total:number;error:string};

const HOLD=/^-(_{0,2})(\.?)$/;
const TOKEN=/^([#b]?)([0-7])([',]*)(_{0,2})(\.?)$/;
export const HELP='用 1–7 表示音、0 休止、- 延長一拍、_ 半拍、__ ¼ 拍、. 附點、\' 高八度、, 低八度、(1_ 2_ 3_) 三連音。';

const TRIPLET='三連音的括號裡要放 3 個音，或一長一短 2 個音（例：(1_ 2_ 3_)、(1 2_)）。';
/** Two notes fill a triplet when one is a plain sign twice as long as the other: thirds, shared 2 + 1 or 1 + 2. */
function fillsTriplet(group:JianpuNote[]){
  if(group.length!==2)return group.length===3;
  const [short,long]=group.map(n=>n.beats).sort((a,b)=>a-b);
  return long===short*2&&(short===.5||short===.25);
}

/**
 * A phone's Chinese keyboard types full-width digits and symbols (５＿．－＇，（）) and curly quotes; read them as the
 * usual half-width jianpu. Spaces collapse to one.
 */
export function normalizeJianpu(text:string){
  return text.normalize('NFKC').replace(/[‘’`´]/g,"'").replace(/[—–ー一−]/g,'-').replace(/[。．]/g,'.').replace(/[\s]+/g,' ').replace(/^ /,'');
}

/** 4.5 → "4½", 0.25 → "¼"; other values keep two decimals. */
export function beatsLabel(value:number){
  const whole=Math.floor(value+1e-9),part=Math.round((value-whole)*100)/100;
  const frac=part===0?'':part===.5?'½':part===.25?'¼':part===.75?'¾':null;
  if(frac===null)return String(+value.toFixed(2));
  return whole?`${whole}${frac}`:frac||'0';
}

export function parseJianpuBar(text:string,beatsPerBar:number):JianpuBar{
  const notes:JianpuNote[]=[];let cursor=0,group:JianpuNote[]|null=null;
  const tokens=normalizeJianpu(text).replace(/[()]/g,m=>` ${m} `).trim().split(/\s+/).filter(Boolean);
  for(const token of tokens){
    if(token==='('){if(group)return {notes,total:cursor,error:'三連音少了「)」。'};group=[];continue;}
    if(token===')'){
      if(!group)return {notes,total:cursor,error:`看不懂「)」：${HELP}`};
      if(!fillsTriplet(group))return {notes,total:cursor,error:TRIPLET};
      // Three notes in the time of two: squeeze the group to two thirds from where it started.
      const from=group[0].start;let at=from;
      for(const n of group){n.start=at;n.beats=n.beats*2/3;n.tuplet=true;at+=n.beats;}
      group[1].tupletMark=true;cursor=at;group=null;continue;
    }
    const hold=HOLD.exec(token);
    if(hold){
      if(group)return {notes,total:cursor,error:'三連音裡不能用 -，請用音符長度。'};
      const last=notes.at(-1),length=(hold[1].length===2?.25:hold[1].length===1?.5:1)*(hold[2]?1.5:1);
      if(last){last.beats+=length;last.tail+=length;}
      else notes.push({degree:0,octave:0,accidental:'',start:0,beats:length,written:length,tail:0,text:'-',held:true});
      cursor+=length;continue;
    }
    const match=TOKEN.exec(token);
    if(!match)return {notes,total:cursor,error:`看不懂「${token}」：${HELP}`};
    const [,accidental,degree,marks,underline,dot]=match;
    const base=underline.length===2?.25:underline.length===1?.5:1,beats=dot?base*1.5:base;
    const octave=[...marks].reduce((sum,mark)=>sum+(mark==="'"?1:-1),0);
    const note:JianpuNote={degree:Number(degree),octave,accidental:accidental as JianpuNote['accidental'],start:cursor,beats,written:beats,tail:0,text:token};
    notes.push(note);group?.push(note);
    cursor+=beats;
  }
  if(group)return {notes,total:cursor,error:'三連音少了「)」。'};
  const over=cursor-beatsPerBar;
  return {notes,total:cursor,error:over>1e-9?`這小節是 ${beatsPerBar} 拍，目前填了 ${beatsLabel(cursor)} 拍，多了 ${beatsLabel(over)} 拍。`:''};
}
