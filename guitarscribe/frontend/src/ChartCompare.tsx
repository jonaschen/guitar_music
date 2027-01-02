import {useMemo,useState} from 'react';
import type {SongScore} from './types';
import {applyChart,compareChart,parseChart,type SongChart} from './songChart';
import {chartPrompt} from './songChartPrompt';

type Props={score:SongScore;onListen:(start:number,end:number)=>void;onCommit:(base:SongScore,next:SongScore)=>boolean};

/** PBI-19: a chart an AI found on the web, laid over this recording; the player decides bar by bar. */
export function ChartCompare({score,onListen,onCommit}:Props){
  const [raw,setRaw]=useState(''),[chart,setChart]=useState<SongChart|null>(null),[error,setError]=useState(''),[done,setDone]=useState(''),[copied,setCopied]=useState('');
  const [ticks,setTicks]=useState<{score:SongScore;by:Record<number,boolean>}>({score,by:{}});
  // Always against the score of now, also after an undo or an edit.
  const [start,setStart]=useState<number|null>(null),[empty,setEmpty]=useState(false);
  const result=useMemo(()=>chart&&compareChart(score,chart,{start:start??undefined,empty}),[chart,score,start,empty]);
  const [timing,setTiming]=useState(false);
  const by=ticks.score===score?ticks.by:{},prompt=chartPrompt(score.song.title);
  const read=(text:string)=>{const r=parseChart(text);setDone('');setStart(null);setEmpty(false);if('error' in r){setError(r.error);setChart(null);}else{setError('');setChart(r.chart);}};
  const copy=async()=>{try{await navigator.clipboard.writeText(prompt);setCopied('已複製，貼給能上網的 AI（例如 Gemini、Claude）。');}catch{setCopied('無法自動複製，請長按下面的文字全選複製。');}};
  const found=result&&!('error' in result)?result:null,differ=found?.bars.filter(b=>!b.same)??[],picked=differ.filter(b=>by[b.bar]??b.picked).map(b=>b.bar);
  const off=found?.bars.filter(b=>b.off)??[],offBars=timing?off.map(b=>b.bar):[],offHand=off.filter(b=>b.manual).length;
  const apply=()=>{if(!found)return;const chosen=[...picked,...offBars];
    if(onCommit(score,applyChart(score,found,chosen)))setDone(`已改 ${chosen.length} 個小節，可按「復原」一次還原。`);else setError('工作譜已改變，請再按一次。');};
  // Bars that may begin the chart, and how many come before the one it begins at.
  const bars=found?[...found.bars.map(b=>b.bar),...found.unmatched].sort((a,b)=>a-b):[],begins=start??found?.begins?.bar??bars[0],place=bars.indexOf(begins);
  const put=(bar:number|null)=>{setDone('');setTicks({score,by:{}});setStart(bar);if(bar===null||bar===bars[0])setEmpty(false);};
  const tickAll=(on:boolean)=>setTicks({score,by:Object.fromEntries(differ.map(b=>[b.bar,on]))});
  const summary=!found?'':!found.fits?'這份譜和錄音對不太起來：可能是別的版本、拍格還沒對好，或譜不對。下面都沒有先勾選。'
    :`${found.bars.length} 個小節對得上譜，${differ.length?`其中 ${differ.length} 個小節不同`:off.length?'和弦名稱都和譜一樣':'和弦都和譜一樣'}。`;
  return <details className="chart-compare" role="group" aria-label="用網路上的譜校正和弦">
    <summary>用網路上的譜校正和弦</summary>
    <p>請 AI 上網找這首歌的譜，再把它的回覆貼回來。這裡會對齊小節和調，列出不同的地方，由你決定要不要改。</p>
    <div className="beat-grid-actions"><button type="button" onClick={()=>void copy()}>複製給 AI 的問法</button></div>
    {copied?<p>{copied}</p>:null}
    <details><summary>看問法</summary><textarea readOnly rows={6} aria-label="給 AI 的問法" value={prompt}/></details>
    <label>貼上 AI 的回覆<textarea rows={4} aria-label="貼上 AI 的回覆" value={raw} onChange={e=>setRaw(e.target.value)}/></label>
    <div className="beat-grid-actions"><button type="button" className="primary-action" disabled={!raw.trim()} onClick={()=>read(raw)}>對照</button></div>
    <label>或選 AI 存好的檔案<input type="file" accept=".json,.txt,application/json,text/plain" aria-label="或選 AI 存好的檔案" onChange={async e=>{const input=e.currentTarget,file=input.files?.[0];if(!file)return;
      if(file.size>500_000)setError('檔案太大，不像是一份譜。');else read(await file.text());input.value='';}}/></label>
    {error||result&&'error' in result?<p role="alert">{error||(result as {error:string}).error}</p>:null}
    {chart&&found?<>
      <p role="status">{done?done+' ':''}{summary}</p>
      <p>來源：{chart.sources.map((s,i)=><span key={i}>{i?'、':''}{s.url?<a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a>:s.title}</span>)}。網路上的譜也會錯，不同的地方請聽原曲決定。</p>
      {found.shift?<p>譜和這首歌的調不同，已把譜升高 {found.shift} 個半音再對照。</p>:null}
      {chart.estimated?<p>這份譜沒有小節線，小節是推估的，換和弦的位置要多留意。</p>:null}
      {found.tempo?<p>{found.tempo}</p>:null}
      <div className="chart-start" role="group" aria-label="譜的開頭">
        <p>{found.begins?`現在譜的「${found.begins.section}」第 ${found.begins.line} 小節放在歌曲第 ${found.begins.bar} 小節。`:'譜上沒有一段對得上。'}開頭不對時（例如譜少了前面的空白小節），在這裡改譜從歌曲第幾小節開始：</p>
        <div className="beat-grid-actions"><button type="button" aria-label="譜往前一小節" disabled={place<=0} onClick={()=>put(bars[place-1])}>−</button>
          <label><select aria-label="譜從第幾小節開始" value={start??''} onChange={e=>put(e.target.value?Number(e.target.value):null)}><option value="">自動</option>{bars.map(b=><option key={b} value={b}>第 {b} 小節</option>)}</select></label>
          <button type="button" aria-label="譜往後一小節" disabled={place<0||place>=bars.length-1} onClick={()=>put(bars[place+1])}>＋</button></div>
        {start!==null&&place>0?<label className="chart-empty"><input type="checkbox" aria-label={`前面 ${place} 小節當成空白`} checked={empty} onChange={e=>{setTicks({score,by:{}});setEmpty(e.target.checked);}}/> 前面 {place} 小節當成空白（拿掉那裡辨識到的和弦）</label>:null}
      </div>
      {found.unmatched.length?<p>譜上沒有的小節（不會改）：{ranges(found.unmatched)}</p>:null}
      {chart.notes.length?<ul>{chart.notes.map((n,i)=><li key={i}>{n}</li>)}</ul>:null}
      {differ.length?<>
        <div className="beat-grid-actions"><button type="button" onClick={()=>tickAll(true)}>全部勾選</button><button type="button" onClick={()=>tickAll(false)}>全部不選</button></div>
        <ul className="chart-compare-list">{differ.map(b=><li key={b.bar}>
          <label><input type="checkbox" aria-label={`Bar ${b.bar}：${b.now} 改成 ${b.chart}`} checked={by[b.bar]??b.picked} onChange={e=>setTicks({score,by:{...by,[b.bar]:e.target.checked}})}/>
            <span><b>{b.bar}</b> {b.section}　{b.now} → <strong>{b.chart}</strong>{b.manual?'（你改過）':''}{b.heard?'（辨識時也考慮過）':''}{b.unsure?`（來源不確定：${b.unsure}）`:''}</span></label>
          <button type="button" aria-label={`聽 Bar ${b.bar} 原曲`} onClick={()=>onListen(b.start,b.end)}>聽</button></li>)}</ul></>:null}
      {off.length?<label className="chart-empty"><input type="checkbox" aria-label="時間沒貼齊的小節也照小節線放好" checked={timing} onChange={e=>setTiming(e.target.checked)}/> 另有 {off.length} 個小節名稱相同，但換和弦的時間沒貼齊小節線：一起照小節線放好{offHand?`（其中 ${offHand} 個有套譜或你改過的和弦，只改時間）`:''}</label>:null}
      {differ.length||off.length?
        <div className="beat-grid-actions"><button type="button" className="primary-action" disabled={!picked.length&&!offBars.length} onClick={apply}>改用譜上的和弦（{picked.length+offBars.length} 個小節）</button></div>:null}
    </>:null}
  </details>;
}
/** 1, 2, 3, 7 → 1–3、7 */
function ranges(bars:number[]){
  const runs:number[][]=[];for(const b of bars){const last=runs[runs.length-1];if(last&&b===last[1]+1)last[1]=b;else runs.push([b,b]);}
  return runs.map(([a,b])=>a===b?`${a}`:`${a}–${b}`).join('、');
}
