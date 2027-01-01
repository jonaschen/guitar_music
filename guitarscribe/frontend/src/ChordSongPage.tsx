import {useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode} from 'react';
import {scoreBeatSeconds} from './constantBeatGrid';
import {AccompanimentReview, type ReviewMode} from './AccompanimentReview';
import {readingBars,fullNotePositions} from './songNoteTimeline';
import {SongNotesProvider,LocatedSongNotes,useSongNotes,type ScoreWrites} from './SongNotes';
import {LyricsWorksheet} from './LyricsWorksheet';
import {SPEEDS} from './playbackSpeed';
import {BarLine,type LyricFlow} from './BarLyric';
import {ChordGuide} from './ChordGuide';
import {chordInsight} from './chordInsight';
import {TuneControls} from './TuneControls';
import {OddReport,useReportContext} from './OddReport';
import {jianpuOne,setJianpuOne,tuneOfScore,tuneOfBars,pitchInto,beatTimesOf} from './jianpuTune';
import {PHRASE_BARS} from './jianpuPhrase';
import type {MelodyTone} from './connectedMelody';
import {BarMelody,type MelodyFlow} from './BarMelody';
import {ChordTimelinePage} from './ChordTimelinePage';
import {measureLayout} from './measureLayout';
import {ADD_BUTTON,NAME_OVERHANG,placeNames,useNameSizes} from './chordRows';
import {insertionStarts} from './chordInsertion';
import type {ChordEditScope} from './chordSlice';
import type {ShiftView} from './BeatShift';
import {openingRange,structureOpening} from './songOpening';

type Props=ComponentProps<typeof AccompanimentReview> & {
  playbackControls?:ReactNode; keyControls?:ReactNode; secondaryActions?:ReactNode; editPanel?:ReactNode; fingeringGuide?:ReactNode; gridControl?:ReactNode;
  /** True while the beat-grid panel is being auditioned: keep it in view, do not follow chords. */ holdScroll?:boolean;
  /** Hear the original from start to end with a tick at each marked time. */ onPlayAround?:(start:number,end:number,marks:number[])=>void;
  /** Hear written notes from start to end, with or without the recording. */ onPlayTune?:(tones:MelodyTone[],start:number,end:number,withSource:boolean)=>void;
  /** Bars on show in the panel for moving chords, which covers the bottom of the screen. */ shifting?:ShiftView|null;
  speed?:number; onSpeed?:(rate:number)=>void;
  /** Editing: open the add-chord panel for a bar with free space. */ onAddChord?:(scope:ChordEditScope)=>void;
} & ScoreWrites;
export function ChordSongPage(props:Props){
  return <SongNotesProvider score={props.score} onScoreChange={props.onScoreChange} onScoreMigrate={props.onScoreMigrate}>{props.score.analysis.timing_status==='unmetered'||!fullNotePositions(props.score,readingBars(props.score)).length ? <ChordTimelinePage {...props}/> : <MeteredChordSongPage {...props}/>}</SongNotesProvider>;
}
function MeteredChordSongPage({score,sourceAvailable,playing,preparing,playhead,guitarVolume,onVolume,onPlay,onStop,onTools,onEditChord,playbackControls,keyControls,secondaryActions,editPanel,fingeringGuide,gridControl,holdScroll,shifting,speed=1,onSpeed,readPlaybackTime,onAddChord,onScoreChange,onPlayTune,onPlayAround}:Props){
  const notes=useSongNotes();
  const bars=useMemo(()=>readingBars(score),[score]);
  const positions=useMemo(()=>fullNotePositions(score,bars),[score,bars]);
  const barName=(number:number)=>number===0?'起始片段':`Bar ${number}`;
  const [mode,setMode]=useState<ReviewMode>('mix'),[loop,setLoop]=useState(false),[editing,setEditing]=useState(false);
  const [follow,setFollow]=useState(true);
  const [lyricBar,setLyricBar]=useState<number|null>(null),listening=useRef(false);
  const [melodyEditors,setMelodyEditors]=useState(0),writing=lyricBar!==null||melodyEditors>0;
  const transportRef=useRef<HTMLDivElement>(null),sheetRef=useRef<HTMLDivElement>(null);
  const current=score.chords.find(c=>playhead>=c.start&&playhead<c.end),next=score.chords.find(c=>c.start>playhead);
  // Follow once per chord (or bar piece) change; in between, the player may scroll freely.
  const followed=useRef('');
  useEffect(()=>{
    if(!playing)followed.current='';
    if(!playing||editing||!follow||holdScroll||notes?.marking||writing||!current)return;
    const element=Array.from(sheetRef.current?.querySelectorAll<HTMLButtonElement>('button[data-chord-id]')??[]).find(el=>el.dataset.chordId===current.id&&playhead>=Number(el.dataset.start)&&playhead<Number(el.dataset.end));
    if(!element)return;
    const key=`${current.id}|${element.dataset.start}`;
    if(followed.current===key)return;followed.current=key;const rect=element.getBoundingClientRect(),top=Math.max(0,transportRef.current?.getBoundingClientRect().bottom??0),dock=document.querySelector('.beat-shift[open] .beat-shift-dock')?.getBoundingClientRect(),bottom=dock&&dock.top>1?dock.top:innerHeight;
    if(rect.top<top+16||rect.bottom>bottom-24)window.scrollBy({top:rect.top-top-16,behavior:'instant'});
  },[playing,editing,follow,holdScroll,current?.id,playhead,notes?.marking,writing]);


  // PBI-10c: the sheet's bars already stop at score.song_range (notationBars); the start menu lists every bar so it can move back.
  const allBars=useMemo(()=>readingBars({...score,song_range:null}),[score]);
  const songStart=score.song_range?.start??0;
  const hiddenBars=allBars.filter(bar=>bar.end<=songStart+1e-6).length;
  const startBar=allBars.reduce((found,bar,i)=>bar.start<=songStart+1e-6?i:found,0);
  // PBI-10d: the structure's "開頭" section. "Show all" is kept as a full range so the opening is not hidden again.
  const opening=structureOpening(notes?.structure?.document),openingAt=opening?openingRange(score,opening.end):null;
  const fromStructure=!!openingAt&&songStart>1e-6&&Math.abs(openingAt.start-songStart)<1e-6;
  const markSongStart=(barIndex:number)=>{const from=allBars[barIndex]?.start??0,end=score.song_range&&score.song_range.end>from?score.song_range.end:score.song.duration_seconds;
    onStop();onScoreChange?.(score,{...score,song_range:from>1e-6?{start:from,end}:openingAt?{start:0,end:score.song.duration_seconds}:null});};
  const sections=score.sections??[],sectionAt=new Map(sections.map(s=>[s.from_bar,s]));
  const sectionOptions=sections.map(s=>({s,i:allBars.findIndex(b=>b.number===s.from_bar)})).filter(o=>o.i>=0);
  // The first bar shown names the section it is in, unless that is the hidden opening.
  const firstShown=bars[0]?[...sections].reverse().find(s=>s.from_bar<=bars[0].number):undefined;
  const sectionLabel=(number:number,barIndex:number)=>{const own=sectionAt.get(number);if(own)return own.display_label;
    return barIndex===0&&firstShown&&!(firstShown.label==='start'&&songStart>1e-6)?firstShown.display_label:null;};
  const [startIndex,setStartIndex]=useState(0),[count,setCount]=useState(4);
  const index=Math.min(startIndex,Math.max(0,bars.length-1));
  const nameSizes=useNameSizes(sheetRef);
  useReportContext(()=>{
    const at=readPlaybackTime?.()??playhead,top=transportRef.current?.getBoundingClientRect().bottom??0;
    const seen=[...sheetRef.current?.querySelectorAll('.notation-measure')??[]].filter(e=>{const r=e.getBoundingClientRect();return r.bottom>top&&r.top<innerHeight;}).map(e=>e.getAttribute('aria-label')??'');
    return {page:'chords',m:mode,bar:bars.find(b=>at>=b.start-1e-6&&at<b.end-1e-6)?.number,view:seen.length?`${seen[0]}–${seen[seen.length-1].replace('Bar ','')}`:undefined,loop:loop||undefined,edit:editing||undefined,write:writing||undefined};
  });
  const start=loop ? bars[index]?.start??0 : 0;
  const end=loop ? bars[Math.min(index+count-1,bars.length-1)]?.end??score.song.duration_seconds : score.song.duration_seconds;
  const unavailable=mode!=='guitar' && !sourceAvailable;
  const change=(action:()=>void)=>{onStop();action();};
  const play=(from?:number)=>onPlay(mode,start,end,loop,from);
  const playNote=(from:number)=>{onStop();const within=loop&&from>=start&&from<end;if(!within)setLoop(false);onPlay(mode,within?start:0,within?end:score.song.duration_seconds,within,from);};
  // PBI-12a: one bar's lyric is open at a time; after a replay, moving on plays the next bar as well.
  // PBI-13d: a word sung across a barline is cut by a one-bar replay. "Around" adds two beats either side and ticks this bar's barlines.
  const hearAround=useRef(false);
  const replayBar=(bar?:{start:number;end:number},around=hearAround.current)=>{if(!bar)return;listening.current=true;hearAround.current=around;onStop();
    if(!around||!onPlayAround){onPlay('source',bar.start,bar.end,false,bar.start);return;}
    const within=bars.filter(b=>b.start>=bar.start-1e-6&&b.start<bar.end-1e-6),before=bars[bars.indexOf(within[0])-1],after=bars[bars.indexOf(within[within.length-1])+1];
    onPlayAround(before?beatTimesOf(score,before).at(-2)??before.start:bar.start,after?beatTimesOf(score,after)[2]??after.end:bar.end,[...within.map(b=>b.start),...(after?[bar.end]:[])]);};
  const lyricFlow=(barIndex:number):LyricFlow=>{const following=bars[barIndex+1],next=following&&positions[barIndex+1]&&typeof positions[barIndex+1].number==='number'?following.number:null;
    const previous=barIndex>0&&typeof positions[barIndex-1]?.number==='number'?bars[barIndex-1].number:null;
    return {bar:lyricBar,next,previous,open:bar=>{listening.current=false;setLyricBar(bar);},close:()=>setLyricBar(open=>open===bars[barIndex].number?null:open),replay:sourceAvailable?()=>replayBar(bars[barIndex],false):undefined,around:sourceAvailable&&onPlayAround?()=>replayBar(bars[barIndex],true):undefined,
      advance:bar=>{setLyricBar(bar);if(listening.current)setUpcoming(following);}};};
  // Keeping a lyric changes the score, which stops playback; start the next bar once that has settled.
  const [upcoming,setUpcoming]=useState<{start:number;end:number}|null>(null);
  useEffect(()=>{if(!upcoming)return;const timer=window.setTimeout(()=>{setUpcoming(null);replayBar(upcoming);},0);return()=>window.clearTimeout(timer);},[upcoming,score]);
  // PBI-13c: listen to the written jianpu, one bar being edited or every written bar from here on.
  const [tuneWithSource,setTuneWithSource]=useState(false),tune=useMemo(()=>tuneOfScore(score,positions),[score,positions]);
  const playTones=(tones:MelodyTone[],from:number,to:number)=>{listening.current=false;onStop();onPlayTune?.(tones,from,to,tuneWithSource&&sourceAvailable);};
  const playTune=()=>{const first=tune.bars.find(b=>b.end>playhead+.05)??tune.bars[0];if(first)playTones(tune.tones,first.start,tune.bars[tune.bars.length-1].end);};
  const tuneControls=(within?:string)=><TuneControls score={score} within={within} withSource={tuneWithSource} onWithSource={sourceAvailable?on=>{onStop();setTuneWithSource(on);}:undefined} onOne={name=>{onStop();onScoreChange?.(score,setJianpuOne(score,name));}}/>;
  // PBI-13a: the melody editor hears the same bar; tapping a rhythm starts one bar earlier as a lead-in.
  const [melodyOpen,setMelodyOpen]=useState<{bar:number;nonce:number}|null>(null);
  // PBI-13e: one to four bars, a phrase, can be heard and written together; the size is remembered on this device.
  const [phraseSize,setPhraseSize]=useState(()=>{try{return Math.min(PHRASE_BARS,Math.max(1,Number(localStorage.getItem('guitarscribe.phraseBars'))||1));}catch{return 1;}});
  const changePhraseSize=(count:number)=>{setPhraseSize(count);try{localStorage.setItem('guitarscribe.phraseBars',String(count));}catch{/* Works for this visit only. */}};
  const [cover,setCover]=useState<{index:number;count:number}|null>(null);
  const phraseFrom=(index:number)=>{const out:MelodyFlow['bars']=[];for(let i=index;i<bars.length&&out.length<PHRASE_BARS;i++){const position=positions[i];if(!position||typeof position.number!=='number')break;out.push({number:bars[i].number,label:barName(bars[i].number),position});}return out;};
  const rangeFrom=(index:number,count:number)=>({start:bars[index].start,end:bars[Math.min(index+Math.max(1,count),bars.length)-1].end});
  const melodyFlow=(barIndex:number):MelodyFlow=>{const bar=bars[barIndex],own=phraseFrom(barIndex);
    const nextAfter=(count:number)=>phraseFrom(barIndex+count)[0]?.number??null;
    return {bars:own,size:phraseSize,onSize:changePhraseSize,covered:!!cover&&barIndex>cover.index&&barIndex<cover.index+cover.count,
      onCover:count=>setCover(last=>count?{index:barIndex,count}:last?.index===barIndex?null:last),nextAfter,openNonce:melodyOpen?.bar===bar.number?melodyOpen.nonce:0,onOpenChange:open=>{if(!open)listening.current=false;setMelodyEditors(n=>n+(open?1:-1));},
      advance:number=>{const hear=listening.current;setMelodyOpen(last=>({bar:number,nonce:(last?.nonce??0)+1}));if(hear){const at=bars.findIndex(b=>b.number===number);setUpcoming(rangeFrom(at,Math.min(phraseSize,phraseFrom(at).length)));}},
      playing,preparing,playhead,readTime:readPlaybackTime??(()=>playhead),stop:onStop,replay:sourceAvailable?count=>replayBar(rangeFrom(barIndex,count),false):undefined,around:sourceAvailable&&onPlayAround?count=>replayBar(rangeFrom(barIndex,count),true):undefined,tuneControls:tuneControls(barName(bar.number)),playNotes:onPlayTune?written=>{const range=rangeFrom(barIndex,written.length);
        playTones(tuneOfBars(written.map((notes,i)=>{const {start,end}=bars[barIndex+i];return {notes,beatTimes:beatTimesOf(score,{start,end}),start,end};}),jianpuOne(score).name,pitchInto(tune.tones,range.start)),range.start,range.end);}:undefined,speed,onSpeed:value=>{onStop();onSpeed?.(value);},
      leadIn:sourceAvailable?count=>{onStop();onPlay('source',bars[barIndex-1]?.start??bar.start,rangeFrom(barIndex,count).end,false,bars[barIndex-1]?.start??bar.start);}:undefined};};
  // PBI-12b: optional chord explanations; only a view, remembered on this device.
  const [guide,setGuide]=useState(()=>{try{return localStorage.getItem('guitarscribe.chordGuide')==='on';}catch{return false;}});
  const toggleGuide=()=>{const on=!guide;setGuide(on);try{localStorage.setItem('guitarscribe.chordGuide',on?'on':'off');}catch{/* Works for this visit only. */}};
  const toggleMarking=()=>{if(preparing||playing&&mode!=='guitar'){onStop();return;}const targetMode='source' as const;setMode('source');const from=readPlaybackTime?.()??playhead;onPlay(targetMode,0,score.song.duration_seconds,false,from>=score.song.duration_seconds?0:from);};
  const replayMarking=(from:number)=>{const targetMode='source' as const;setMode('source');onStop();onPlay(targetMode,0,score.song.duration_seconds,false,from);};
  return <section className={`song-sheet${shifting?` shifting beside-${shifting.side}`:''}`} aria-label="和弦核對">
    {score.provenance.parameters?.timing_candidate && score.provenance.parameters?.timing_candidate_confirmed !== true ? <p className="sheet-hint" role="note">拍格試驗稿 · 拍子尚待確認；原稿保留，和弦內容與時間未改。</p> : null}
    <div className="timeline-transport" style={notes?.marking||writing||shifting?{position:'static'}:undefined} ref={transportRef}><div className="song-controls">
      <button className="primary-action" type="button" disabled={unavailable && !playing && !preparing} onClick={()=>playing||preparing?onStop():play(playhead>=start&&playhead<end?playhead:undefined)}>{preparing?'取消準備':playing?'暫停':'播放'}</button>
      <label>聲音 <select aria-label="播放聲音" value={mode} onChange={e=>change(()=>setMode(e.target.value as ReviewMode))}><option value="mix">原曲＋吉他</option><option value="source">原曲（原調）</option><option value="guitar">吉他</option></select></label>
      <label title="放慢或加快，音高不變">速度 <select aria-label="播放速度" value={speed} onChange={e=>change(()=>onSpeed?.(Number(e.target.value)))}>{SPEEDS.map(n=><option key={n} value={n}>{Math.round(n*100)}%</option>)}</select></label>
      <button type="button" aria-pressed={guide} title="顯示每個和弦的級數、作用，以及為什麼接到下一個和弦" onClick={toggleGuide}>看懂和弦</button>
      <OddReport/>
    </div>
    {playbackControls}
    {guide?<ChordGuide score={score} time={playhead}/>:null}
    {playing&&!guide?<p className="chord-follow-cue" aria-label="跟彈提示">目前 <strong>{current?.symbol??'休止'}</strong><span>接著 {next?.symbol??'結束'}</span></p>:null}
    </div>
    {keyControls?<div className="song-controls key-controls">{keyControls}</div>:null}
    <p className="playback-status" role="status">{preparing?'正在準備聲音…':playing?'播放中':'已暫停'} · {playhead.toFixed(1)} / {score.song.duration_seconds.toFixed(1)} 秒{speed!==1?` · ${Math.round(speed*100)}% 速度`:''}</p>
    {unavailable?<p role="status">{!sourceAvailable?'原曲暫時無法使用，請選「吉他」播放。':'已移調，與原曲音高不同。請選「吉他」，或回到原調合奏。'}</p>:null}
    {!score.key_context.audio_matches_notation?<p role="status">原曲維持原調；吉他使用目前和弦，可能不同調，供聽感核對。</p>:null}
    {fingeringGuide}
    <LyricsWorksheet playing={playing} preparing={preparing} sourceAvailable={sourceAvailable} canMark={sourceAvailable&&mode!=='guitar'} readTime={readPlaybackTime??(()=>playhead)} onToggleMarking={toggleMarking} onReplayMarking={replayMarking} onEdit={onStop} positions={positions} playhead={playhead} onSeek={playNote} disabled={unavailable||preparing}/>
    <details className="song-options"><summary>練習與編輯</summary>
      <div className="secondary-controls"><label><input type="checkbox" checked={follow} onChange={e=>setFollow(e.target.checked)}/>跟隨播放</label>
        <label><input type="checkbox" checked={loop} onChange={e=>change(()=>setLoop(e.target.checked))}/>循環選取小節</label>
        {loop?<><label>從 <select aria-label="核對起始小節" value={index} onChange={e=>change(()=>setStartIndex(Number(e.target.value)))}>{bars.map((bar,i)=><option key={i} value={i}>{barName(bar.number)}</option>)}</select></label><label>範圍 <select aria-label="核對小節數" value={count} onChange={e=>change(()=>setCount(Number(e.target.value)))}>{[2,4,8].map(n=><option key={n} value={n}>{n} 小節</option>)}</select></label></>:null}
        {onScoreChange?<label title="前面不是歌曲的小節會隱藏，播放從這裡開始；原曲與分析不變">歌曲從哪一小節開始 <select aria-label="歌曲從哪一小節開始" value={startBar} onChange={e=>markSongStart(Number(e.target.value))}>{sectionOptions.length?<><optgroup label="段落">{sectionOptions.map(({s,i})=><option key={s.id} value={i}>{barName(allBars[i].number)} · {s.display_label}</option>)}</optgroup><optgroup label="所有小節">{allBars.map((bar,i)=><option key={i} value={i}>{barName(bar.number)}</option>)}</optgroup></>:allBars.map((bar,i)=><option key={i} value={i}>{barName(bar.number)}</option>)}</select></label>:null}
        <button type="button" onClick={()=>change(()=>setEditing(v=>!v))} aria-pressed={editing}>{editing?'完成編輯':'編輯和弦'}</button>
        <button type="button" onClick={()=>{onStop();play(start);}} disabled={unavailable||preparing}>從頭播放</button>
        {secondaryActions}
      </div>
    </details>
    {!score.provenance.parameters?.chord_grid_candidate ? <p className="sheet-hint">辨識草稿：和弦邊界尚未整理成拍格；精確時值可點選編輯查看。</p> : <p className="sheet-hint">拍格譜 · 開頭與結尾可能因音訊裁切而不足一小節。</p>}
    <p className="sheet-hint">{editing?'編輯模式：點選和弦修改名稱、起點、長度或刪除；點「＋」在空位加和弦。':'點和弦即可從該處播放。'}</p>
    {songStart>1e-6?<p className="sheet-hint song-start-hint" role="note" aria-label="歌曲起點">歌曲從 {barName(allBars[startBar]?.number??0)} 開始{fromStructure?`，已依歌曲結構隱藏「${opening!.display_label}」（0–${+opening!.end.toFixed(1)} 秒）`:''}{hiddenBars?`，前面 ${hiddenBars} 小節已隱藏`:''}（原曲與分析未改）。{onScoreChange?<button type="button" onClick={()=>markSongStart(0)}>顯示全部</button>:null}</p>:null}
    {opening&&!opening.confirmed&&!score.song_range&&openingAt&&onScoreChange?<p className="sheet-hint song-start-hint" role="note" aria-label="歌曲開頭建議">歌曲結構把 0–{+opening.end.toFixed(1)} 秒標為「{opening.display_label}」，可能不是歌曲。<button type="button" onClick={()=>{onStop();onScoreChange(score,{...score,song_range:openingAt});}}>隱藏開頭</button></p>:null}
    {editing?editPanel:null}
    {gridControl}
    {onPlayTune&&tune.bars.length?<div className="song-controls tune-controls"><button type="button" aria-label="聽簡譜" title="從目前位置起，播放填好的簡譜" onClick={playTune}>♪ 聽簡譜</button>{tuneControls()}</div>:null}
    <div className="notation-sheet" aria-label="和弦譜" ref={sheetRef}>
      {bars.map((bar,barIndex)=>{
        const layout=measureLayout(score.beats,bar.start,bar.end,60/scoreBeatSeconds(score));
        const entries=score.chords.filter(c=>c.end>bar.start&&c.start<bar.end);
        const active=playing&&playhead>=bar.start&&playhead<bar.end;
        const roman=(symbol:string)=>guide&&!editing?chordInsight(symbol,score.key_context.target.key,score.key_context.target.mode)?.roman:null;
        // Names too wide for their beats go on a second row. A sliver at a barline leaves its name to the longer part in the next or last bar.
        const canAdd=editing&&!!onAddChord&&insertionStarts(score,{start:bar.start,end:bar.end,bar:bar.number}).length>0;
        const boxes=nameSizes?entries.map(c=>{
          const from=Math.max(c.start,bar.start),to=Math.min(c.end,bar.end),left=layout.fraction(from)*nameSizes.bar,slot=layout.fraction(to)*nameSizes.bar-left,name=nameSizes.width(c.symbol+(c.start<bar.start?' —':''),roman(c.symbol));
          const before=bars[barIndex-1],after=bars[barIndex+1],beside=Math.max(before?bar.start-Math.max(c.start,before.start):0,after?Math.min(c.end,after.end)-bar.end:0);
          return {left,slot,name:name>slot&&to-from<scoreBeatSeconds(score)/2&&beside>to-from?null:name};
        }):[],places=nameSizes&&placeNames(boxes,nameSizes.bar+(canAdd?-ADD_BUTTON:NAME_OVERHANG)),rows=places?Math.max(...places.map(p=>p.row))+1:1;
        // One row is as high as a bar whose names all fit.
        const rowHeight=nameSizes?Math.max(rows>1?0:44,nameSizes.line+(guide&&!editing?nameSizes.small:0)+4):0;
        return <div className={`notation-measure${active?' current-measure':''}${shifting?.bars.includes(bar.number)?' shift-shown':''}${shifting?.from===bar.number?' shift-from':''}`} data-bar={bar.number} key={`${bar.number}-${bar.start}`} aria-label={barName(bar.number)}>
          {sectionLabel(bar.number,barIndex)?<span className="measure-section" aria-label="段落">{sectionLabel(bar.number,barIndex)}</span>:null}
          <button type="button" className="measure-number" aria-label={`從 ${barName(bar.number)} 播放`} title="從這一小節播放" disabled={unavailable||preparing} onClick={()=>playNote(bar.start)}>{bar.number===0?'起始':bar.number}</button>
          <div className={`measure-chords${places?' stagger':''}`} style={places?{minHeight:rows*rowHeight+12}:undefined}>{entries.length?entries.flatMap((c,i)=>{
            // Width follows beats, so a chord's length in the bar is visible at a glance.
            const from=Math.max(c.start,bar.start),to=Math.min(c.end,bar.end),left=layout.fraction(from),width=layout.fraction(to)-left;
            const prevEnd=i?layout.fraction(Math.min(entries[i-1].end,bar.end)):0,gap=left-prevEnd;
            const degree=roman(c.symbol),place=places?.[i];
            const label=<><span>{c.symbol}{c.start<bar.start?<span className="tie-mark" aria-label="延續"> —</span>:null}</span>{degree?<small className="chord-degree">{degree}</small>:null}</>;
            const piece=<button key={c.id} style={{flex:`0 0 ${(width*100).toFixed(3)}%`}} data-beats={layout.beats(from,to)??undefined} type="button" data-chord-id={c.id} data-start={Math.max(c.start,bar.start)} data-end={Math.min(c.end,bar.end)} className={playing&&playhead>=Math.max(c.start,bar.start)&&playhead<Math.min(c.end,bar.end)?'current-chord':''} disabled={!editing&&unavailable} aria-label={`${editing?'編輯':'播放'} ${barName(bar.number)} 的 ${c.symbol}`} title={`${c.symbol} · ${layout.length(Math.max(c.start,bar.start),Math.min(c.end,bar.end))}`} onClick={()=>{
            if(editing){onStop();onEditChord?.(c.id,{start:bar.start,end:bar.end,bar:bar.number});}
            else {const from=Math.max(c.start,bar.start);onStop();if(loop&&(from<start||from>=end))setLoop(false);onPlay(mode,loop&&from>=start&&from<end?start:0,loop&&from>=start&&from<end?end:score.song.duration_seconds,loop&&from>=start&&from<end,from);}
          }}>{boxes[i]?.name===null?null:place?<span className={`chord-place${place.shift<0?' chord-place-moved':''}`} style={{left:place.shift,top:place.row*rowHeight,height:rowHeight}}>{label}</span>:<>{label}{score.provenance.parameters?.chord_grid_candidate && entries.length>1 && /^\d+(?:\.5)? 拍$/.test(layout.length(Math.max(c.start,bar.start),Math.min(c.end,bar.end))) ? <small className="chord-duration">{layout.length(Math.max(c.start,bar.start),Math.min(c.end,bar.end))}</small> : null}</>}</button>;
            return gap>1e-4?[<span key={`${c.id}-gap`} className="measure-gap" style={{flex:`0 0 ${(gap*100).toFixed(3)}%`}}/>,piece]:[piece];
          }):<span className="no-chord">—</span>}
          {canAdd?<button type="button" className="measure-add" aria-label={`在 ${barName(bar.number)} 加和弦`} onClick={()=>{onStop();onAddChord!({start:bar.start,end:bar.end,bar:bar.number});}}>＋</button>:null}
          <span className="measure-beats" aria-hidden="true">{layout.ticks.map((t,i)=><span key={i} className={`measure-beat${t.beat===1?' measure-downbeat':''}`} style={{left:`${(t.fraction*100).toFixed(3)}%`}}/>)}</span></div>
          {positions[barIndex]?<BarLine bar={positions[barIndex]} label={barName(bar.number)} onEdit={onStop} flow={lyricFlow(barIndex)} melody={<BarMelody bar={positions[barIndex]} label={barName(bar.number)} onEdit={onStop} flow={melodyFlow(barIndex)}/>}/>:null}
          <LocatedSongNotes onEdit={onStop} start={bar.start} end={bar.end} positions={positions} onSeek={playNote} disabled={unavailable||preparing} exclude={positions[barIndex]}/>
        </div>;
      })}
    </div>
    <details className="song-diagnostics"><summary>診斷工具</summary><button type="button" onClick={onTools}>伴奏設定與拍長整理</button></details>
  </section>;
}
