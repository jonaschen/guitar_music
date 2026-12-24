import {useMemo, useState} from 'react';
import {useSongNotes} from './SongNotes';
import {applyFill, planFill, timedLines} from './lyricFill';
import type {NotePosition} from './songNoteTimeline';

/** From timed lyric lines to the words of each bar: look first, then fill as one change. */
export function LyricFill({positions}:{positions:NotePosition[]}){
  const notes=useSongNotes(),[shift,setShift]=useState<number|undefined>(undefined),[open,setOpen]=useState(false),[done,setDone]=useState('');
  // The preview always shows what would be filled now, also after a mark, a shift or an automatic save.
  const score=notes?.score,doc=notes?.sheet.document,shown=useMemo(()=>open&&score&&doc?planFill(score,positions,timedLines(doc,score,shift).lines):null,[open,score,doc,shift,positions]);
  if(!notes?.changeScore||!score||!doc)return null;
  const {sheet,changeScore}=notes;
  if(!positions.some(p=>p.kind==='metered'))return <p className="lyric-fill">先設定拍格，就能把整份歌詞填入小節。</p>;
  const timed=timedLines(doc,score,shift),name=(bar:number)=>positions.find(p=>p.number===bar)?.label??`Bar ${bar}`;
  const checks=shown?.bars.filter(b=>b.check).length??0;
  return <section className="lyric-fill" aria-label="歌詞填入小節">
    <p aria-label="歌詞時間">有時間的歌詞 {timed.lines.length}／{timed.total} 句{timed.fromFile&&timed.marked?`，已依你標記的句子平移 ${timed.shift.toFixed(1)} 秒`:''}</p>
    {timed.fromFile&&!timed.marked?<><p>歌詞檔的時間可能和這個錄音差幾秒：播放原曲，唱到上面那句時按「這句從這裡開始」，整份會一起平移。</p>
      <label>整體平移（秒）<input type="number" step={.1} aria-label="整體平移秒數" value={+timed.shift.toFixed(2)} onChange={e=>setShift(Number(e.target.value)||0)}/></label></>
      :!timed.fromFile&&timed.lines.length<timed.total?<p>邊聽邊按「這句從這裡開始」；重複的副歌若只寫了一次，要在第二次的位置再貼一份。</p>:null}
    <button type="button" className="primary-action" disabled={!timed.lines.length||sheet.loading} onClick={()=>{setDone('');setOpen(true);}}>預覽填入小節</button>
    {shown?<div aria-label="填入小節預覽" role="group">
      <ul className="lyric-fill-list">{shown.bars.map(b=><li key={b.bar}><b>{name(b.bar)}</b>　{b.text}{b.check?' ？':''}</li>)}</ul>
      {shown.kept.length?<p>{shown.kept.map(name).join('、')} 已有歌詞，保留</p>:null}
      {shown.left.length?<p>放不進去的字（小節已有別的歌詞）：{shown.left.join('、')}</p>:null}
      {checks?<p>有 ？ 的 {checks} 句是估的，？ 標在那一句的開頭；填入後從那裡聽一次，字不對就搬到前後小節。前面手填過的句子越多，估得越準。</p>:null}
      <button type="button" className="primary-action" disabled={!shown.bars.length} onClick={()=>{if(changeScore(applyFill(score,shown,doc))){setOpen(false);setDone(`已填入 ${shown.bars.length} 個小節，可以復原。${checks?'有 ？ 的句子請從那裡聽一次，沒問題就按 Enter。':''}`);}}}>填入 {shown.bars.length} 個小節</button>
      <button type="button" onClick={()=>setOpen(false)}>先不要</button>
    </div>:null}
    {done?<p role="status">{done}</p>:null}
  </section>;
}
