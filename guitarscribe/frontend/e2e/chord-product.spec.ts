import {markLyric,undoLyricMark} from '../src/lyricMarking';
import {placeNames} from '../src/chordRows';
import {createReviewTransportClock} from '../src/transportClock';
import {readFileSync} from "node:fs";
const acceptedGrid=JSON.parse(readFileSync(new URL("./fixtures/accepted-chord-grid.json",import.meta.url),"utf8"));
import {anchorStatus,fullNotePositions,localNotePositions,notesInRange,readingBars} from '../src/songNoteTimeline';
import {newLine} from '../src/worksheetDocument';
import {removeChordSlice} from "../src/chordSlice";
import {insertionStarts, insertChord} from "../src/chordInsertion";
import {scoreChangeSummary} from "../src/scoreChangeSummary";
import {beatCoordinate, shiftByBeats, retimeChord} from "../src/chordTiming";
import {test, expect} from '@playwright/test';
import {applyFingeringPlan, parseStructureSections, planFingeringScope} from '../src/fingeringScope';
const score = {
  schema_version:'1.0', song:{title:'Entry preview test',source_type:'local',duration_seconds:8},
  analysis:{key:'C',mode:'major',bpm:120,time_signature:'4/4',capo:0,confidence:1,warnings:[]},
  key_context:{source:{key:'C',mode:'major'},target:{key:'C',mode:'major'},shape:{key:'C',mode:'major'},sounding:{key:'C',mode:'major'},transpose_semitones:0,accidental_preference:'auto',audio_matches_notation:true},
  guitar:{tuning:[40,45,50,55,59,64],tuning_name:'EADGBE',capo:0,max_capo:8,max_fret:15,handedness:'right',difficulty:'beginner',tab_preference:'balanced'},
  beats:Array.from({length:16},(_,i)=>({time:i*.5,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),
  chords:[{id:'c',start:0,end:8,symbol:'C',confidence:1,origin:'model',edited:false,voicing_id:null,available_voicings:[]}],
  melody:[],rhythm:{subdivision:8,pattern_id:'',display:['D',null,'D','U'],confidence:1,label:'test'},
  provenance:{beat_engine:'test',chord_engine:'test',melody_engine:'test',parameters:{}},
};

const guideShape=(symbol:string,frets:Array<number|null>,capo=0)=>({id:symbol+'-guide',symbol,shape_symbol:symbol,frets,fingers:[null,3,2,null,1,null],base_fret:1,capo,difficulty:1,tags:[]});
function sourceWav(seconds=8){
  const sr=8000,bytes=sr*seconds*2,buffer=Buffer.alloc(44+bytes);
  buffer.write('RIFF',0);buffer.writeUInt32LE(36+bytes,4);buffer.write('WAVEfmt ',8);buffer.writeUInt32LE(16,16);
  buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);buffer.writeUInt32LE(sr,24);buffer.writeUInt32LE(sr*2,28);
  buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(bytes,40);
  return buffer;
}
for(const unmetered of [false,true])for(const originalSource of [false,true])test(`transpose preserves clear minor-key meaning and playable mode (${unmetered},source=${originalSource})`,async({page})=>{
  const key={key:'B',mode:'minor'};
  const working={...score,analysis:{...score.analysis,key:'B',mode:'minor',timing_status:unmetered?'unmetered':'metered',bpm:unmetered?0:120,time_signature:unmetered?'':'4/4'},beats:unmetered?[]:score.beats,
    key_context:{...score.key_context,source:key,target:key,shape:key,sounding:key},chords:[{...score.chords[0],symbol:'Bm'}]};
  await setup(page,working);
  if(originalSource)await page.getByLabel('播放聲音',{exact:true}).selectOption('source');
  await page.route('**/scores/transpose',r=>{
    const body=r.request().postDataJSON();expect(body.semitones).toBe(-4);
    return r.fulfill({json:{...working,analysis:{...working.analysis,key:'G'},provenance:body.score.provenance,key_context:{...working.key_context,target:{key:'G',mode:'minor'},shape:{key:'G',mode:'minor'},sounding:{key:'G',mode:'minor'},transpose_semitones:-4,audio_matches_notation:false},chords:[{...working.chords[0],symbol:'Gm'}]}});
  });
  await expect(page.getByText('原曲推估：B小調（和弦估計，未確認）',{exact:true})).toBeVisible();
  await page.getByLabel('歌曲調性',{exact:true}).selectOption('G');
  await expect(page.getByLabel('播放聲音',{exact:true})).toHaveValue(originalSource?'source':'mix');
  await expect(page.getByRole('button',{name:'播放',exact:true})).toBeEnabled();
  await expect(page.getByText('原曲維持原調；吉他使用目前和弦，可能不同調，供聽感核對。',{exact:true})).toBeVisible();
  await expect(page.getByLabel('播放聲音').locator('option[value=mix]')).not.toHaveAttribute('disabled');
  if(!originalSource){
    await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({body:sourceWav(),contentType:'audio/wav'}));
    let compiled:any;await page.route('**/scores/playback/manifest',r=>{compiled=r.request().postDataJSON();return r.fulfill({json:{revision:'transposed',duration_seconds:8,bpm:0,time_signature:'',events:[{id:'g',track:'guitar',start:0,end:8,sustain_end:8,pitches:[55,58,62],pitch_offsets:[0,0,0],pitch_velocities:[98,98,98],velocity:98,source_id:'c'}]}})});
    await page.getByRole('button',{name:'播放',exact:true}).click();await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
    expect(compiled.chords[0].symbol).toBe('Gm');expect(compiled.key_context.source).toEqual(key);
    await page.getByRole('button',{name:'暫停',exact:true}).click();
  }
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByLabel('歌曲調性',{exact:true})).toHaveValue('B');
  await expect(page.getByLabel('播放聲音').locator('option[value=mix]')).not.toHaveAttribute('disabled');
});
for(const unmetered of [false,true])test(`fingering guide is readable without editing (${unmetered?'timeline':'bars'})`,async({page})=>{
  const working={...score,analysis:{...score.analysis,timing_status:unmetered?'unmetered':'metered',bpm:unmetered?0:120,time_signature:unmetered?'':'4/4'},beats:unmetered?[]:score.beats,
    chords:[{...score.chords[0],end:2},{...score.chords[0],id:'c2',start:2,end:4},{...score.chords[0],id:'g',symbol:'G',start:4,end:8}]};
  await page.route('**/chord-voicings?*',r=>{const symbol=new URL(r.request().url()).searchParams.get('symbol')!;return r.fulfill({json:[guideShape(symbol,symbol==='C'?[null,3,2,0,1,0]:[3,2,0,0,0,3])]});});
  await setup(page,working);let writes=0;await page.route('**/revisions',r=>{writes++;return r.fulfill({json:{revision_id:'unexpected'}})});
  const guide=page.locator('.chord-fingerings');await expect(guide.getByLabel('查看和弦按法')).toHaveCount(0);
  await guide.getByText('和弦按法',{exact:true}).click();await expect(guide.getByRole('img',{name:'C chord diagram'})).toBeVisible();
  await expect(guide.getByLabel('查看和弦按法').locator('option')).toHaveCount(2);
  await guide.getByLabel('查看和弦按法').selectOption({label:'G'});await expect(guide.getByRole('img',{name:'G chord diagram'})).toBeVisible();
  await expect(guide.getByLabel('和弦品格')).toHaveText('品格：3 · 2 · 0 · 0 · 0 · 3');
  for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
  await page.waitForTimeout(1400);expect(writes).toBe(0);await expect(page.getByRole('heading',{name:/修改/})).toHaveCount(0);
});

test('fingering guide retains the selected stored shape and explains capo-relative frets',async({page})=>{
  const open=guideShape('C',[null,3,2,0,1,0],2),chosen={...guideShape('C',[8,10,10,9,8,8],2),id:'chosen',base_fret:8};
  await setup(page,{...score,analysis:{...score.analysis,capo:2},chords:[{...score.chords[0],available_voicings:[open,chosen],voicing_id:'chosen'}]});
  const guide=page.locator('.chord-fingerings');await guide.getByText('和弦按法',{exact:true}).click();
  await expect(guide.getByLabel('和弦品格')).toHaveText('品格：8 · 10 · 10 · 9 · 8 · 8');
  await expect(guide).toContainText('Capo 第 2 品；圖中品格從移調夾起算。');
});

test('late fingering lookup cannot replace a newly selected chord',async({page})=>{
  let release!:()=>void;const hold=new Promise<void>(resolve=>{release=resolve});
  await page.route('**/chord-voicings?*',async r=>{const symbol=new URL(r.request().url()).searchParams.get('symbol')!;if(symbol==='C')await hold;await r.fulfill({json:[guideShape(symbol,[3,2,0,0,0,3])]}).catch(()=>{});});
  await setup(page,{...score,chords:[{...score.chords[0],end:4},{...score.chords[0],id:'g',symbol:'G',start:4}]});
  const guide=page.locator('.chord-fingerings');await guide.getByText('和弦按法',{exact:true}).click();
  await guide.getByLabel('查看和弦按法').selectOption({label:'G'});await expect(guide.getByRole('img',{name:'G chord diagram'})).toBeVisible();release();
  await expect(guide.getByRole('img',{name:'C chord diagram'})).toHaveCount(0);
});

test('an incomplete shape is not presented as a full chord fingering',async({page})=>{
  await page.route('**/chord-voicings?*',r=>r.fulfill({json:[{...guideShape('C',[null,3,null,null,null,null]),tags:['incomplete']}]}));
  await setup(page);const guide=page.locator('.chord-fingerings');await guide.getByText('和弦按法',{exact:true}).click();
  await expect(guide.getByRole('status')).toHaveText('目前沒有這個和弦的完整按法。');await expect(guide.getByRole('img')).toHaveCount(0);
});

test('cropped pickup has one opening cell; editing does not invent or renumber full bars',async({page})=>{
  const working={...score,beats:[{time:.22,beat:4,measure:0,confidence:0},
    ...Array.from({length:15},(_,i)=>({time:.64+i*.5,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:0}))]};
  await setup(page,working);
  const sheet=page.getByLabel('和弦譜',{exact:true});
  await expect(sheet.getByLabel('起始片段',{exact:true})).toHaveCount(1);
  await expect(sheet.getByLabel('Bar -1',{exact:true})).toHaveCount(0);
  await expect(sheet.getByLabel('Bar 0',{exact:true})).toHaveCount(0);
  await expect(sheet.getByLabel('Bar 1',{exact:true})).toBeVisible();
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 起始片段 的 C',exact:true}).click();
  await expect(page.getByRole('heading',{name:'修改 起始片段的 C',exact:true})).toBeVisible();
  await page.getByLabel('和弦名稱',{exact:true}).fill('G');
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'pickup-edited'}})});
  await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await expect.poll(()=>saved?.score?.chords?.[0]?.end).toBe(.64);
  expect(saved.score.beats).toEqual(working.beats);
  await expect(sheet.getByLabel('Bar 1',{exact:true}).locator('button[data-chord-id]')).toContainText('C');
});

async function setup(page:any, working:any=score, timingView?:string,entryPath='/') {
  await page.addInitScript(()=>{localStorage.setItem('guitarscribe.editorView','melody');localStorage.setItem('guitarscribe.workspaceMode','full');});
  await page.route('**/api/v1/capabilities',r=>r.fulfill({json:{melody_available:true,youtube_enabled:true,vocal_separation_enabled:true}}));
  const archived={...working,melody:[{id:'n',start:0,end:1,midi:60,note:'C4',confidence:1,origin:'model',edited:false}]};
  await page.route('**/api/v1/jobs/product-job',r=>r.fulfill({json:{id:'product-job',status:'completed',progress:100,artifacts:[],score:archived}}));
  await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({status:404,body:''}));
  await page.route('**/revisions/*/history',r=>r.fulfill({json:[]}));
  await page.route('**/revisions',r=>r.fulfill({json:{revision_id:'auto-saved'}}));
  await page.route('**/rhythm-patterns?*',r=>r.fulfill({json:[]}));
  await page.goto(entryPath+'?job=product-job&view=melody'+(timingView?`&timingView=${timingView}`:''));
  await expect(page.getByRole('region',{name:'和弦核對'})).toBeVisible({timeout:15000});
  return archived;
}
test('frozen default ignores archived preference; saved data retained, accompaniment MIDI excludes notes',async({page})=>{
  const archived=await setup(page);
  await expect(page.getByRole('button',{name:'旋律編輯（實驗）'})).toHaveCount(0);
  await expect(page.getByLabel('Tab start bar')).toHaveCount(0);
  let saved:any, exported:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'saved'}});});
  await page.getByText('版本歷史與還原',{exact:true}).click();
  await page.getByRole('button',{name:'保存目前工作版本',exact:true}).click();
  await expect.poll(()=>saved?.score?.melody?.length).toBe(1);
  expect(saved.score.melody).toEqual(archived.melody);
  await page.route('**/scores/midi',r=>{exported=r.request().postDataJSON();return r.fulfill({body:'midi',contentType:'audio/midi'});});
  await page.getByText('下載與備份',{exact:true}).click();
  await page.getByRole('button',{name:'下載伴奏 MIDI',exact:true}).click();
  await expect.poll(()=>exported?.melody).toEqual([]);
  await page.getByText('診斷工具',{exact:true}).click();
  await page.getByRole('button',{name:'伴奏設定與拍長整理'}).click();
  await expect(page.getByLabel('melody track',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Tab start bar')).toHaveCount(0);
});
for(const width of [320,390,768,1440])test(`responsive notation and progressive controls at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});await setup(page);
  await expect(page.getByLabel('歌曲調性')).toBeVisible();
  await expect(page.getByLabel('歌曲 Capo')).toBeVisible();
  await expect(page.getByRole('button',{name:'復原',exact:true})).toBeHidden();
  const bars=page.locator('.notation-measure');expect(await bars.count()).toBe(4);
  const bounds=await bars.evaluateAll(els=>els.map(el=>el.getBoundingClientRect().top));
  expect(new Set(bounds).size).toBe(width<=640?2:1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:`test-results/chord-product-${width}.png`,fullPage:true});
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 3 的 C',exact:true}).click();
  await expect(page.getByRole('region',{name:'修改和弦'})).toBeVisible();
  await expect(page.getByLabel('吉他演奏方案')).toBeHidden();
});

test('compact rename clears stale fingering, preserves melody, and Undo restores the chord',async({page})=>{
  await setup(page);
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true}).click();
  await page.getByLabel('和弦名稱',{exact:true}).fill('G');
  await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 1 的 G',exact:true})).toBeVisible();
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'edited'}});});
  await expect.poll(()=>saved?.score?.chords[0].symbol).toBe('G');
  expect(saved.score.chords[0].shape_symbol).toBe('G');
  expect(saved.score.chords[0].available_voicings).toEqual([]);
  expect(saved.score.melody).toHaveLength(1);
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true})).toBeVisible();
});

test('new YouTube analysis disables melody and explains unsupported timing without losing work',async({page})=>{
  await setup(page);let submitted:any;
  await page.route('**/api/v1/youtube-jobs',r=>{submitted=r.request().postDataJSON();return r.fulfill({json:{id:'failed-new',status:'queued',progress:0}});});
  await page.route('**/api/v1/jobs/failed-new',r=>r.fulfill({json:{id:'failed-new',status:'failed',progress:30,error:'Inconsistent meter or missing beats/downbeats; explicit review required'}}));
  await page.getByRole('button',{name:'分析新曲目',exact:true}).click();
  await page.getByLabel('YouTube video URL').fill('https://www.youtube.com/watch?v=WObbdwgB41c');
  await page.getByRole('button',{name:'Start analysis',exact:true}).click();
  await expect.poll(()=>submitted?.melody_mode).toBe('off');
  expect(submitted.separate_vocals).toBe(false);
  await expect(page.getByRole('alert')).toContainText('拍點或小節位置尚無法可靠確認');
  await page.getByRole('button',{name:'回到歌曲',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Entry preview test',exact:true})).toBeVisible();
});

test('invalid pasted links are explained before submission',async({page})=>{
  await setup(page);await page.getByRole('button',{name:'分析新曲目',exact:true}).click();
  await page.getByLabel('YouTube video URL').fill('https://example.com/not-a-song');
  await expect(page.getByLabel('YouTube video URL')).toHaveAttribute('aria-invalid','true');
  await expect(page.getByRole('button',{name:'Start analysis',exact:true})).toBeDisabled();
  await expect(page.getByText(/請貼上單一 YouTube/)).toBeVisible();
  await page.getByLabel('YouTube video URL').fill('https://www.youtube.com/watch?v=WObbdwgB41c&list=RDWObbdwgB41c');
  await expect(page.getByRole('button',{name:'Start analysis',exact:true})).toBeEnabled();
});
test('autosave failure keeps edits, manual retry saves; redo and original restore stay reversible',async({page})=>{
  await setup(page);await page.route('**/revisions',r=>r.fulfill({status:503,body:'unavailable'}));
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true}).click();
  await page.getByLabel('和弦名稱',{exact:true}).fill('Am');await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('暫時無法保存');
  await expect(page.getByRole('button',{name:'編輯 Bar 1 的 Am',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'復原',exact:true}).click();await page.getByRole('button',{name:'重做',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 1 的 Am',exact:true})).toBeVisible();
  await page.route('**/revisions',r=>r.fulfill({json:{revision_id:'retried'}}));
  await page.getByText('版本歷史與還原',{exact:true}).click();
  await page.getByRole('button',{name:'保存目前工作版本',exact:true}).click();
  await expect(page.locator('.autosave-status')).toContainText('已保存');
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'還原原始分析',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 1 的 Am',exact:true})).toBeVisible();
});

test('normal chord click seeks and plays; editing is explicit',async({page})=>{
  await setup(page);
  await page.route('**/scores/playback/manifest',r=>r.fulfill({json:{revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[{id:'g',track:'guitar',start:0,end:8,sustain_end:8,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'c'}]}}));
  await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');
  await page.getByRole('button',{name:'播放 Bar 3 的 C',exact:true}).click();
  await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [4-7]\./);
  await expect(page.getByRole('region',{name:'修改和弦'})).toHaveCount(0);
  await page.getByRole('button',{name:'暫停',exact:true}).click();
});

test('PBI-10a bar number plays from that bar, also an empty bar and while editing',async({page})=>{
  // Bar 2 (2–4 s) has no chord.
  await setup(page,{...score,chords:[{...score.chords[0],end:2},{...score.chords[0],id:'g',symbol:'G',start:4,end:8}]});
  await page.route('**/scores/playback/manifest',r=>r.fulfill({json:{revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[{id:'g',track:'guitar',start:0,end:8,sustain_end:8,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'c'}]}}));
  await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');
  await page.getByRole('button',{name:'從 Bar 2 播放',exact:true}).click();
  await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [2-3]\./);
  await page.getByRole('button',{name:'暫停',exact:true}).click();
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'從 Bar 4 播放',exact:true}).click();
  await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [6-7]\./);
  await expect(page.getByRole('button',{name:'完成編輯',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'暫停',exact:true}).click();
});


test('beat editing follows variable beat durations and protects gaps and neighbours',()=>{
  const s:any={...score,beats:[0,.4,1,1.8,2.8,4].map((time,i)=>({time,beat:i%4+1,measure:1})),chords:[{...score.chords[0],end:1},{...score.chords[0],id:'g',symbol:'G',start:1,end:4}]};
  const end=shiftByBeats(s,1,.5);expect(end).toBeCloseTo(1.4);
  const next=retimeChord(s,'c',0,end);expect(next.chords[1].start).toBeCloseTo(end);
  expect(beatCoordinate(next,end)-beatCoordinate(next,0)).toBeCloseTo(2.5);
  expect(s.chords[0].end).toBe(1);
  expect(()=>retimeChord(s,'c',0,4)).toThrow(/相鄰和弦太短/);
  expect(()=>retimeChord(s,'c',0,9)).toThrow(/歌曲範圍/);
  const gap={...s,chords:[s.chords[0],{...s.chords[1],start:2}]};
  expect(retimeChord(gap,'c',0,1.4).chords[1].start).toBe(2);
  expect(()=>retimeChord(gap,'c',0,2.2)).toThrow(/跨過其他和弦/);
  expect(()=>shiftByBeats({...s,beats:[]},1,.5)).toThrow(/拍點不足/);
});

test('half beat edit moves the shared boundary, auto-saves, compiles and undoes both chords',async({page})=>{
  const working={...score,chords:[{...score.chords[0],end:2},{...score.chords[0],id:'g',symbol:'G',start:2,end:8}]};
  await setup(page,working);let saved:any,compiled:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'timed'}});});
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true}).click();
  await page.getByRole('button',{name:'增加半拍',exact:true}).click();
  await expect(page.getByLabel('目前和弦拍長')).toContainText('4.5 拍');
  await expect.poll(()=>saved?.score?.chords[0].end).toBe(2.25);
  expect(saved.score.chords[1].start).toBe(2.25);expect(saved.score.melody).toHaveLength(1);
  await page.route('**/scores/playback/manifest',r=>{compiled=r.request().postDataJSON();return r.fulfill({json:{revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[]}});});
  await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');await page.getByRole('button',{name:'播放',exact:true}).click();
  await expect.poll(()=>compiled?.chords[0].end).toBe(2.25);expect(compiled.chords[1].start).toBe(2.25);
  await page.getByRole('button',{name:'暫停',exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByLabel('目前和弦拍長')).toContainText('4 拍');
  await expect.poll(()=>saved?.score?.chords[1].start).toBe(2);
  await page.getByRole('button',{name:'重做',exact:true}).click();
  await expect(page.getByLabel('目前和弦拍長')).toContainText('4.5 拍');
  await page.getByRole('button',{name:'調整時間與指型',exact:true}).click();
  await expect(page.getByLabel('Drag chord end boundary')).toHaveAttribute('max','7.9');
  await page.locator('.timing-fields input').nth(1).fill('2.5');
  await page.getByRole('button',{name:'Save timing',exact:true}).click();
  await expect.poll(()=>saved?.score?.chords[0].end).toBe(2.5);
  expect(saved.score.chords[1].start).toBe(2.5);
});

test('renaming a continuation in Bar 7 preserves Bars 6 and 8, survives reload and undoes atomically',async({page})=>{
  const working={...score,song:{...score.song,duration_seconds:16},beats:Array.from({length:32},(_,i)=>({time:i*.5,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),chords:[
    {...score.chords[0],id:'before',symbol:'C',end:9.5},
    {...score.chords[0],id:'span',symbol:'Am',start:9.5,end:15.5},
    {...score.chords[0],id:'after',symbol:'G',start:15.5,end:16},
  ]};
  await setup(page,working);let saved:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'bar-seven'}});});
  await page.route('**/revisions/bar-seven',r=>r.fulfill({json:saved.score}));
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 7 的 Am',exact:true}).click();
  await expect(page.getByRole('heading',{name:'修改 第 7 小節的 Am',exact:true})).toBeVisible();
  await page.getByLabel('和弦名稱',{exact:true}).fill('Em');await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 6 的 Am',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'編輯 Bar 7 的 Em',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'編輯 Bar 8 的 Am',exact:true})).toBeVisible();
  await expect.poll(()=>saved?.score?.chords?.length).toBe(5);
  expect(saved.score.chords.slice(1,4).map((c:any)=>[c.symbol,c.start,c.end])).toEqual([['Am',9.5,12],['Em',12,14],['Am',14,15.5]]);
  expect(new Set(saved.score.chords.map((c:any)=>c.id)).size).toBe(5);
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 7 的 Am',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'重做',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 7 的 Em',exact:true})).toBeVisible();
  await page.reload();await expect(page.getByRole('button',{name:'播放 Bar 6 的 Am',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'播放 Bar 7 的 Em',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'播放 Bar 8 的 Am',exact:true})).toBeVisible();
});


test('stable review entry loads accepted Bar 7 revision without restoring remembered baseline',async({page})=>{
  await setup(page);
  await page.route('**/revisions/4384c826-a4f0-4442-b1d4-ef7bbc7888f4',r=>r.fulfill({json:{...score,song:{...score.song,title:'Accepted Bar 7'}}}));
  await page.goto('/review.html');
  await expect(page).toHaveURL(/revision=4384c826-a4f0-4442-b1d4-ef7bbc7888f4/);
  await expect(page.getByRole('heading',{name:'Accepted Bar 7',exact:true})).toBeVisible();
});


test('bar deletion preserves outside spans and gaps without mutating original',()=>{
  const c:any={...score.chords[0],start:0,end:8};
  const removed=removeChordSlice([c],'c',{start:2,end:4,bar:2});
  expect(removed.map(x=>[x.start,x.end])).toEqual([[0,2],[4,8]]);
  expect(new Set(removed.map(x=>x.id)).size).toBe(2);expect(c.end).toBe(8);
  const gap:any=[{...c,id:'p',end:1},{...c,id:'g',symbol:'G',start:1.5,end:4}];
  expect(removeChordSlice(gap,'g',{start:0,end:2,bar:1}).map(x=>[x.start,x.end])).toEqual([[0,1],[2,4]]);
});

test('activity log: a score change is summarised by bar, without lyric text',()=>{
  const base:any={...score,chords:[{...score.chords[0],end:2},{...score.chords[0],id:'f',symbol:'F',start:2,end:4},{...score.chords[0],id:'g',symbol:'G',start:4,end:8}],bar_notes:[{bar:1,lyric:'秘密歌詞',notation:''}]};
  expect(scoreChangeSummary(base,base)).toBe('');
  const renamed={...base,chords:base.chords.map((c:any)=>c.id==='f'?{...c,symbol:'Am'}:c)};
  expect(scoreChangeSummary(base,renamed)).toBe('和弦 Bar 2 F→Am');
  const edited={...base,chords:[{...base.chords[0],end:2.5},{...base.chords[1],start:2.5},base.chords[2],{...base.chords[0],id:'n',symbol:'D',start:7,end:8}].filter((c:any)=>c.id!=='g'),bar_notes:[{bar:1,lyric:'新的歌詞',notation:'1 2'}],analysis:{...base.analysis,capo:2}};
  const summary=scoreChangeSummary(base,edited);
  expect(summary).toContain('時間 Bar 1 C');
  expect(summary).toContain('時間 Bar 2 F');
  expect(summary).toContain('刪 Bar 3 G');
  expect(summary).toContain('加 Bar 4 D');
  expect(summary).toContain('歌詞 Bar 1');
  expect(summary).toContain('簡譜 Bar 1');
  expect(summary).toContain('capo 0→2');
  expect(summary).not.toContain('歌詞 Bar 1 新');expect(summary).not.toContain('秘密');
  const many={...base,chords:Array.from({length:30},(_,i)=>({...score.chords[0],id:'m'+i,start:i*.25,end:i*.25+.25}))};
  expect(scoreChangeSummary(base,many).length).toBeLessThanOrEqual(400);
});

test('activity log: renaming a chord on the sheet sends the edit and the save result',async({page})=>{
  const events:any[]=[];
  await page.route('**/api/v1/activity?*',r=>{events.push(JSON.parse(new URL(r.request().url()).searchParams.get('ev')!));return r.fulfill({status:204,body:''});});
  await setup(page,{...score,chords:[{...score.chords[0],end:2},{...score.chords[0],id:'f',symbol:'F',start:2,end:8}]});
  await expect.poll(()=>events.find(e=>e.t==='open')?.j).toBe('product-');
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 2 的 F',exact:true}).click();
  await page.locator('#compact-chord-name').fill('Am');
  await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await expect.poll(()=>events.find(e=>e.t==='edit')?.s).toBe('和弦 Bar 2 F→Am');
  await expect.poll(()=>events.find(e=>e.t==='save')?.r).toBe('ok');
  expect(new Set(events.map(e=>e.sid)).size).toBe(1);
});

// BUG-CHORDCUT-01: on real songs up to four names in ten were cut to 「G…」 or to a bare line.
test('BUG-CHORDCUT-01 names are placed in as few rows as they need and never move a chord',()=>{
  expect(placeNames([{left:0,slot:80,name:50},{left:80,slot:80,name:80}],160)).toBeNull();
  const beats=[0,40,80,120].map(left=>({left,slot:40,name:56}));
  expect(placeNames(beats,160)).toEqual([{row:0,shift:0},{row:1,shift:0},{row:0,shift:0},{row:1,shift:-16}]);
  // A name left out (null) takes no room; three names starting together need three rows.
  expect(placeNames([{left:0,slot:10,name:null},{left:10,slot:150,name:50}],160)).toBeNull();
  expect(placeNames([{left:0,slot:10,name:50},{left:10,slot:10,name:50},{left:20,slot:140,name:50}],160)!.map(p=>p.row)).toEqual([0,1,2]);
});
for(const [size,width,height] of [['phone',390,844],['desktop',1280,900]] as const)test(`BUG-CHORDCUT-01 every chord name in a crowded bar can be read and tapped (${size})`,async({page})=>{
  const chord=(id:string,symbol:string,start:number,end:number)=>({...score.chords[0],id,symbol,start,end});
  await page.setViewportSize({width,height});
  await setup(page,{...score,chords:[chord('a','Dmaj7/F#',0,.5),chord('b','F#m7b5',.5,1),chord('c','Bbmaj7',1,1.5),chord('d','Gmaj7/B',1.5,2),chord('e','C',2,4),chord('f','Bb',4,5.7),chord('h','Am',5.7,5.9),chord('g','Ebmaj7',5.9,8)]});
  const buttons=page.locator('.notation-sheet .measure-chords > button[data-chord-id]');await expect(buttons).toHaveCount(9);
  const names=()=>buttons.evaluateAll(all=>all.map(b=>{
    const words=document.createTreeWalker(b,NodeFilter.SHOW_TEXT);let node=words.nextNode();while(node&&!node.textContent!.trim())node=words.nextNode();
    const track=b.parentElement!.getBoundingClientRect(),box=b.getBoundingClientRect(),left=(box.left-track.left)/track.width;
    if(!node)return {name:'',left,seen:false,inside:true};
    b.scrollIntoView({block:'center'});const range=document.createRange();range.selectNodeContents(node);
    const r=range.getBoundingClientRect(),bar=b.closest('.notation-measure')!.getBoundingClientRect(),y=(r.top+r.bottom)/2;
    // What is really on top at both ends of the word: this chord, not a neighbour and not the clipped edge.
    const seen=[r.left+1,r.right-1].every(x=>b.contains(document.elementFromPoint(x,y)))&&[b,...b.querySelectorAll('*')].every(e=>getComputedStyle(e).overflowX==='visible'||e.scrollWidth<=e.clientWidth);
    return {name:node.textContent!.trim(),left,seen,inside:r.right<=bar.right&&r.left>=bar.left};}));
  await expect.poll(async()=>(await names()).map(n=>n.name)).toEqual(['Dmaj7/F#','F#m7b5','Bbmaj7','Gmaj7/B','C','Bb','Am','','Ebmaj7']);
  const read=await names();
  expect(read.filter(n=>n.name&&!(n.seen&&n.inside)).map(n=>n.name)).toEqual([]);
  [0,.25,.5,.75,0,0,.85,.95,0].forEach((left,i)=>expect(read[i].left).toBeCloseTo(left,1));
  // The sliver before the barline keeps its place and its label; its name is on the longer part next door.
  await expect(buttons.nth(7)).toHaveAccessibleName('播放 Bar 3 的 Ebmaj7');
  // A name moved within a single row lines up with the bar beside it.
  const middle=(bar:string)=>page.getByLabel(bar,{exact:true}).getByText(/^(C|Bb)$/).last().evaluate(e=>{const letters=document.createRange();letters.selectNodeContents(e);const r=letters.getBoundingClientRect();return (r.top+r.bottom)/2-e.closest('.measure-chords')!.getBoundingClientRect().top;});
  // Also where the letters are of another height than here: remote CI, or an iPhone.
  for(const font of ['','Liberation Sans','DejaVu Sans','Noto Sans CJK TC']){
    if(font)await page.addStyleTag({content:`.song-sheet *{font-family:"${font}" !important}`});
    expect(Math.abs(await middle('Bar 2')-await middle('Bar 3')),font||'default font').toBeLessThanOrEqual(1);
  }
  // A bar with room looks as before.
  await expect(page.getByLabel('Bar 2',{exact:true}).locator('.measure-chords')).not.toHaveClass(/stagger/);
  await page.locator('details.song-options > summary').click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  const name=page.getByLabel('Bar 1',{exact:true}).getByText('F#m7b5',{exact:true}),box=(await name.boundingBox())!;
  await name.click({position:{x:box.width-3,y:box.height/2}});await expect(page.locator('#compact-chord-name')).toHaveValue('F#m7b5');
});
test('BUG-CHORDCUT-01 letters below the line, like the j of maj7, are drawn whole in any font',async({page})=>{
  await setup(page,{...score,chords:[{...score.chords[0],symbol:'Gmaj7',end:4},{...score.chords[0],id:'g',symbol:'Bbmaj7',start:4,end:8}]});
  const name=page.getByLabel('Bar 1',{exact:true}).locator('button[data-chord-id]');await expect(name).toHaveText('Gmaj7');await page.mouse.move(0,0);
  for(const font of ['','Liberation Sans','DejaVu Sans','Noto Sans CJK TC'])for(const guide of [false,true]){
    if(guide)await page.getByRole('button',{name:'看懂和弦',exact:true}).click();
    const look=async(css:string)=>{const tag=await page.addStyleTag({content:`.song-sheet *{${font?`font-family:"${font}" !important;`:''}transition:none !important}${css}`});await name.scrollIntoViewIfNeeded();const picture=await name.screenshot();await tag.evaluate(e=>(e as HTMLElement).remove());return picture;};
    const asIs=await look(''),uncut=await look('.measure-chords > button, .measure-chords > button *{overflow:visible !important}');
    // Clearly different pixels only: the soft edge of a letter may lose a trace of grey.
    const missing=await page.evaluate(async pictures=>{
      const [a,b]=await Promise.all(pictures.map(async bytes=>{const image=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'})),canvas=new OffscreenCanvas(image.width,image.height),draw=canvas.getContext('2d')!;draw.drawImage(image,0,0);return draw.getImageData(0,0,image.width,image.height).data;}));
      let count=a.length===b.length?0:Infinity;for(let i=0;i<a.length;i+=4)if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>60)count++;return count;
    },[[...asIs],[...uncut]]);
    expect.soft(missing,`${font||'default font'}${guide?' with degrees':''}`).toBe(0);
    if(guide)await page.getByRole('button',{name:'看懂和弦',exact:true}).click();
  }
});
test('BUG-CHORDCUT-01 while editing, a long name leaves the add button of its bar free',async({page})=>{
  const chord=(id:string,symbol:string,start:number,end:number)=>({...score.chords[0],id,symbol,start,end});
  await page.setViewportSize({width:390,height:844});await setup(page,{...score,chords:[chord('a','C',0,1),chord('b','Gmaj7/B',1,1.5),chord('c','F',2,8)]});
  await page.locator('details.song-options > summary').click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  const bar=page.getByLabel('Bar 1',{exact:true}),add=(await bar.getByRole('button',{name:'在 Bar 1 加和弦',exact:true}).boundingBox())!,name=(await bar.getByText('Gmaj7/B',{exact:true}).boundingBox())!;
  expect(name.x+name.width<=add.x||name.y>=add.y+add.height||name.y+name.height<=add.y,JSON.stringify({name,add})).toBe(true);
});
test('BUG-CHORDCUT-01 a name is whole at any chord length, also when it only just fits',async({page})=>{
  // A little longer in every bar: somewhere the name fits by a pixel or misses by one.
  await setup(page,{...score,song:{...score.song,duration_seconds:32},beats:Array.from({length:64},(_,i)=>({time:i*.5,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),
    chords:Array.from({length:16},(_,i)=>[{...score.chords[0],id:`a${i}`,symbol:'Eb',start:i*2,end:i*2+.2+i*.012},{...score.chords[0],id:`b${i}`,symbol:'C',start:i*2+.2+i*.012,end:i*2+2}]).flat()});
  const buttons=page.locator('.notation-sheet .measure-chords > button[data-chord-id]');await expect(buttons).toHaveCount(32);
  await expect.poll(()=>buttons.evaluateAll(all=>all.filter(b=>[b,...b.querySelectorAll('*')].some(e=>getComputedStyle(e).overflowX!=='visible'&&e.scrollWidth>e.clientWidth)).map(b=>b.getAttribute('aria-label')))).toEqual([]);
  expect(await page.locator('.measure-chords.stagger').count()).toBeGreaterThan(0);expect(await page.locator('.measure-chords:not(.stagger)').count()).toBeGreaterThan(0);
});
// PBI-16b: one tap notes where the player is and which version is open, so the problem can be replayed later.
async function reports(page:any,answer=()=>204){
  const events:any[]=[];
  await page.route('**/api/v1/activity?*',(r:any)=>{const e=JSON.parse(new URL(r.request().url()).searchParams.get('ev')!),status=answer();if(status===204)events.push(e);return r.fulfill({status,body:''});});
  return {of:(t:string)=>events.filter(e=>e.t===t)};
}
const odd=(page:any)=>page.getByRole('button',{name:'這裡怪怪的',exact:true}),oddPanel=(page:any)=>page.getByRole('region',{name:'回報這裡怪怪的',exact:true});
test('PBI-16b one tap reports the bar, time, chord and settings without stopping the music',async({page})=>{
  const {of}=await reports(page);await page.setViewportSize({width:390,height:844});
  await setup(page,{...score,chords:[{...score.chords[0],end:2},{...score.chords[0],id:'f',symbol:'F',start:2,end:8}]});
  await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({contentType:'audio/wav',body:sourceWav()}));
  await page.getByRole('button',{name:'播放 Bar 2 的 F',exact:true}).click();
  await expect(page.locator('.playback-status')).toContainText('播放中');
  await page.evaluate(()=>scrollTo(0,document.body.scrollHeight));await expect(odd(page)).toBeInViewport({ratio:1});
  await odd(page).click();
  await expect(oddPanel(page).getByRole('status')).toContainText(/已記下：Bar [2-4]・0:0[2-7]・F/);
  await expect(page.locator('.playback-status')).toContainText('播放中');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  // Seen on a real song: a panel half the screen high hid the bar being played.
  expect((await oddPanel(page).boundingBox())!.height).toBeLessThanOrEqual(140);
  const [event]=of('report');
  expect(event).toMatchObject({page:'chords',chord:'F',play:true,m:'mix',sp:1,capo:0,tr:0,grid:'4/4 ♩=120 從0',w:390,h:844,j:'product-'});
  expect(event.at).toBeGreaterThanOrEqual(2);expect(event.bar).toBeGreaterThanOrEqual(2);expect(event.id).toMatch(/^[a-z0-9]{4}$/);expect(event.view).toMatch(/^Bar \d+–/);
  await oddPanel(page).getByRole('button',{name:'拍子',exact:true}).click();
  await expect.poll(()=>of('report_note').map(e=>[e.id,e.k])).toEqual([[event.id,'拍子']]);await expect(oddPanel(page).getByRole('button',{name:'拍子',exact:true})).toHaveAttribute('aria-pressed','true');
  await oddPanel(page).getByRole('button',{name:'補一句',exact:true}).click();await oddPanel(page).getByLabel('補一句').fill('第三拍太早');await oddPanel(page).getByRole('button',{name:'送出',exact:true}).click();
  await expect.poll(()=>of('report_note').at(-1)).toMatchObject({id:event.id,s:'第三拍太早'});
  await expect(oddPanel(page).getByRole('status')).toContainText('補充已送出');await expect(oddPanel(page).getByLabel('補一句')).toHaveCount(0);
  await oddPanel(page).getByRole('button',{name:'關閉',exact:true}).click();await expect(oddPanel(page)).toHaveCount(0);
});
test('PBI-16b a report that did not arrive says so and can be sent again; a slip can be taken back',async({page})=>{
  let status=503;const {of}=await reports(page,()=>status);await setup(page);
  await odd(page).click();await expect(oddPanel(page).getByRole('alert')).toContainText('沒有送出去');
  await expect(oddPanel(page).getByRole('button',{name:'拍子',exact:true})).toHaveCount(0);
  status=204;await oddPanel(page).getByRole('button',{name:'再送一次',exact:true}).click();
  await expect(oddPanel(page).getByRole('status')).toContainText('已記下');expect(of('report')).toHaveLength(1);
  await oddPanel(page).getByRole('button',{name:'按錯了',exact:true}).click();await expect(oddPanel(page)).toHaveCount(0);
  await expect.poll(()=>of('report_cancel').map(e=>e.id)).toEqual([of('report')[0].id]);
});
test('PBI-16b with both hands on the guitar the strip leaves by itself, but not while writing',async({page})=>{
  await page.clock.install();const {of}=await reports(page);await setup(page);
  await odd(page).click();await expect(oddPanel(page).getByRole('status')).toContainText('已記下');
  await page.clock.runFor(16000);await expect(oddPanel(page)).toHaveCount(0);expect(of('report')).toHaveLength(1);expect(of('report_cancel')).toHaveLength(0);
  await odd(page).click();await oddPanel(page).getByRole('button',{name:'補一句',exact:true}).click();await page.clock.runFor(60000);await expect(oddPanel(page).getByLabel('補一句')).toBeVisible();
});
test('PBI-16b the beat-grid page reports the grid being heard, and a song without bars reports the time',async({page})=>{
  const {of}=await reports(page);await setup(page,plainTimeline);
  await odd(page).click();await expect.poll(()=>of('report')[0]).toMatchObject({page:'seconds',at:0});expect(of('report')[0].bar).toBeUndefined();
  await oddPanel(page).getByRole('button',{name:'關閉',exact:true}).click();
  await page.getByRole('group',{name:'拍格',exact:true}).getByRole('button',{name:'設定拍格',exact:true}).click();
  await metronome(page).getByRole('button',{name:'速度 +1',exact:true}).click();
  await odd(page).click();await expect.poll(()=>of('report')[1]).toMatchObject({page:'grid',hears:'4/4 ♩=121 從0'});
});
test('PBI-10b deleting can leave a blank instead of letting the previous chord fill',()=>{
  const chords:any=[{...score.chords[0],id:'c',end:1},{...score.chords[0],id:'f',symbol:'F',start:1,end:2}];
  expect(removeChordSlice(chords,'f',{start:0,end:2,bar:1}).map(x=>[x.id,x.start,x.end])).toEqual([['c',0,2]]);
  expect(removeChordSlice(chords,'f',{start:0,end:2,bar:1},{fill:false}).map(x=>[x.id,x.start,x.end])).toEqual([['c',0,1]]);
});

test('PBI-10b insertion offers free half-beat starts and refuses overlaps',()=>{
  const s:any={...score,chords:[{...score.chords[0],end:2},{...score.chords[0],id:'g',symbol:'G',start:3,end:8}]};
  const starts=insertionStarts(s,{start:2,end:4,bar:2});
  expect(starts.map(o=>[o.beat,o.maxBeats])).toEqual([[1,2],[1.5,1.5],[2,1],[2.5,.5]]);
  expect(starts[1].time).toBeCloseTo(2.25);
  const next=insertChord(s,2.5,3,'Am');
  const added=next.chords.find((c:any)=>c.symbol==='Am')!;
  expect([added.start,added.end,added.origin,added.edited]).toEqual([2.5,3,'user',true]);
  expect(s.chords).toHaveLength(2);
  expect(()=>insertChord(s,2.5,3.5,'Am')).toThrow(/重疊/);
  expect(()=>insertChord(s,2.5,2.5,'Am')).toThrow();
  expect(()=>insertChord(s,2.5,3,' ')).toThrow(/名稱/);
});

test('PBI-10b sheet editing: add a chord to an empty bar, move its start by half beats, delete leaving a blank',async({page})=>{
  const working={...score,chords:[{...score.chords[0],end:1},{...score.chords[0],id:'f',symbol:'F',start:1,end:2},{...score.chords[0],id:'g',symbol:'G',start:4,end:8}]};
  await setup(page,working);let saved:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'edited'}});});
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await expect(page.getByRole('button',{name:'在 Bar 1 加和弦',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'在 Bar 2 加和弦',exact:true}).click();
  const panel=page.getByRole('region',{name:'加和弦'});
  await panel.getByLabel('從第幾拍',{exact:true}).selectOption('2');
  await panel.getByLabel('幾拍長',{exact:true}).selectOption('2');
  await panel.getByLabel('新和弦名稱',{exact:true}).fill('Am');
  await panel.getByRole('button',{name:'加入和弦',exact:true}).click();
  await expect(panel).toHaveCount(0);
  await expect.poll(()=>saved?.score?.chords.find((c:any)=>c.symbol==='Am')?.start).toBe(2.5);
  expect(saved.score.chords.find((c:any)=>c.symbol==='Am').end).toBe(3.5);
  await page.getByRole('button',{name:'編輯 Bar 2 的 Am',exact:true}).click();
  await page.getByRole('button',{name:'開頭提早半拍',exact:true}).click();
  await expect.poll(()=>saved.score.chords.find((c:any)=>c.symbol==='Am').start).toBeCloseTo(2.25);
  await page.getByRole('button',{name:'開頭延後半拍',exact:true}).click();
  await page.getByRole('button',{name:'開頭延後半拍',exact:true}).click();
  await expect.poll(()=>saved.score.chords.find((c:any)=>c.symbol==='Am').start).toBeCloseTo(2.75);
  expect(saved.score.chords.find((c:any)=>c.symbol==='Am').end).toBe(3.5);
  await page.getByRole('button',{name:'關閉編輯',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 1 的 F',exact:true}).click();
  await page.getByRole('button',{name:'刪除並留白',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 1 的 F',exact:true})).toHaveCount(0);
  await expect.poll(()=>saved.score.chords.some((c:any)=>c.symbol==='F')).toBe(false);
  expect(saved.score.chords.find((c:any)=>c.id==='c').end).toBe(1);
  await expect(page.getByRole('button',{name:'在 Bar 1 加和弦',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 1 的 F',exact:true})).toBeVisible();
});

test('PBI-10c song start: bars before it are hidden, playback starts there, clearing shows everything again',async({page})=>{
  // Bar 1 C, Bar 2 empty, Bar 3–4 G; the song really starts at Bar 3 (4 s).
  const working={...score,chords:[{...score.chords[0],end:2},{...score.chords[0],id:'g',symbol:'G',start:4,end:8}]};
  await setup(page,working);let saved:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'edited'}});});
  await page.route('**/scores/playback/manifest',r=>r.fulfill({json:{revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[{id:'g',track:'guitar',start:4,end:8,sustain_end:8,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'g'}]}}));
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByLabel('歌曲從哪一小節開始',{exact:true}).selectOption({label:'Bar 3'});
  await expect.poll(()=>saved?.score?.song_range).toEqual({start:4,end:8});
  expect(saved.score.chords.map((c:any)=>[c.id,c.start,c.end])).toEqual([['c',0,2],['g',4,8]]);
  await expect(page.getByRole('button',{name:'從 Bar 1 播放',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'從 Bar 2 播放',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'從 Bar 3 播放',exact:true})).toBeVisible();
  await expect(page.getByRole('note',{name:'歌曲起點'})).toContainText('前面 2 小節');
  await page.getByRole('checkbox',{name:'循環選取小節'}).check();
  await expect(page.getByLabel('核對起始小節',{exact:true}).locator('option')).toHaveText(['Bar 3','Bar 4']);
  await page.getByRole('checkbox',{name:'循環選取小節'}).uncheck();
  await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');
  await page.getByRole('button',{name:'從頭播放',exact:true}).click();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [4-5]\./);
  await page.getByRole('button',{name:'暫停',exact:true}).click();
  await page.getByRole('note',{name:'歌曲起點'}).getByRole('button',{name:'顯示全部',exact:true}).click();
  await expect.poll(()=>saved.score.song_range).toBeNull();
  await expect(page.getByRole('button',{name:'從 Bar 1 播放',exact:true})).toBeVisible();
  await expect(page.getByRole('note',{name:'歌曲起點'})).toHaveCount(0);
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByRole('button',{name:'從 Bar 1 播放',exact:true})).toHaveCount(0);
});

test('PBI-10c activity summary records the song start change',()=>{
  const base:any={...score,chords:[...score.chords]};
  expect(scoreChangeSummary(base,{...base,song_range:{start:4,end:8}})).toBe('起點 0→4 秒');
  expect(scoreChangeSummary({...base,song_range:{start:4,end:8}},{...base,song_range:null})).toBe('起點 4→0 秒');
});

test('deleting trailing fragment fills with previous chord, preserves next bar, saves and undoes',async({page})=>{
  const working={...score,chords:[{...score.chords[0],end:1.99},{...score.chords[0],id:'g',symbol:'G',start:1.99,end:8}]};
  await setup(page,working);let saved:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'removed-fragment'}});});
  await page.route('**/revisions/removed-fragment',r=>r.fulfill({json:saved.score}));
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  const fragment=page.getByRole('button',{name:'編輯 Bar 1 的 G',exact:true});await expect(fragment).toHaveAttribute('title',/0.02 拍/);await fragment.click();
  await expect(page.getByLabel('本小節片段拍長')).toContainText('0.02 拍');
  await page.getByRole('button',{name:'刪除此小節內的片段',exact:true}).click();
  await expect(fragment).toHaveCount(0);await expect(page.getByRole('button',{name:'編輯 Bar 2 的 G',exact:true})).toBeVisible();
  await expect.poll(()=>saved?.score?.chords[0].end).toBe(2);expect(saved.score.chords[1].start).toBe(2);
  expect(saved.score.melody).toHaveLength(1);
  await page.getByRole('button',{name:'復原',exact:true}).click();await expect(fragment).toBeVisible();
  await page.getByRole('button',{name:'重做',exact:true}).click();await expect(fragment).toHaveCount(0);
  await page.reload();await expect(page.getByRole('button',{name:'播放 Bar 1 的 G',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'播放 Bar 2 的 G',exact:true})).toBeVisible();
});


test('accepted grid renders full-bar chords and real half-bar changes, without boundary slivers',async({page})=>{
  await setup(page,{...score,...acceptedGrid});
  const sheet=page.getByLabel('和弦譜',{exact:true});
  for(const [bar,symbol] of [[5,'G'],[6,'Am'],[7,'Em'],[8,'F'],[9,'C'],[14,'Am'],[15,'Em']]){
    const cell=sheet.getByLabel(`Bar ${bar}`,{exact:true});
    await expect(cell.locator('button[data-chord-id]')).toHaveCount(1);
    await expect(cell.getByRole('button',{name:`播放 Bar ${bar} 的 ${symbol}`,exact:true})).toBeVisible();
  }
  await expect(sheet.getByLabel('Bar 3',{exact:true}).locator('button[data-chord-id]')).toHaveCount(2);
  await expect(sheet.getByLabel('Bar 3',{exact:true}).getByText('2 拍',{exact:true})).toHaveCount(2);
  await expect(sheet).not.toContainText('約');
  await expect(sheet).not.toContainText('0.02 拍');
});

const timelineScore={...score,analysis:{...score.analysis,timing_status:'unmetered',bpm:0,time_signature:''},beats:[],rhythm:{...score.rhythm,display:[]},chords:[{...score.chords[0],end:3.217},{...score.chords[0],id:'g',symbol:'G',start:3.217,end:8}]};

const partialScore={...timelineScore,song:{...timelineScore.song,duration_seconds:12},chords:[{...score.chords[0],end:12}]};
const partialPreview={job_id:'product-job',duration_seconds:12,source_start_seconds:0,covered_seconds:8,
  regions:[{start:2,end:10,beats_per_bar:4,bars:Array.from({length:4},(_,i)=>({start:2+i*2,end:4+i*2,beats:Array.from({length:5},(_,j)=>2+i*2+j*.5)}))}]};

test('text melody notes autosave separately and survive reload, chord Undo and original restore',async({page})=>{
  let note={job_id:'product-job',text:'',version:0},writes=0;
  await page.route('**/melody-notes',r=>{
    if(r.request().method()==='GET')return r.fulfill({json:note});
    const body=r.request().postDataJSON();expect(body.expected_version).toBe(note.version);note={...note,text:body.text,version:note.version+1};return r.fulfill({json:note});
  });
  await setup(page,partialScore);await openLegacyNotes(page);
  await page.route('**/revisions',r=>{writes++;return r.fulfill({json:{revision_id:'notes-control'}});});
  await page.getByLabel('旋律筆記',{exact:true}).fill('自己抓G大調\n旋律 5 6 1');
  await expect.poll(()=>note.text).toBe('自己抓G大調\n旋律 5 6 1');
  await expect(page.getByLabel('筆記保存狀態')).toHaveText('已保存');expect(writes).toBe(0);
  await page.reload();await openLegacyNotes(page);
  await expect(page.getByLabel('旋律筆記',{exact:true})).toHaveValue(note.text);
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 0.00 秒的 C',exact:true}).click();
  await page.getByLabel('和弦名稱',{exact:true}).fill('Em');await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByLabel('旋律筆記',{exact:true})).toHaveValue(note.text);
  await page.getByText('版本歷史與還原',{exact:true}).click();page.once('dialog',d=>d.accept());
  await page.getByRole('button',{name:'還原原始分析',exact:true}).click();
  await expect(page.getByLabel('旋律筆記',{exact:true})).toHaveValue('自己抓G大調\n旋律 5 6 1');
});

test('per-tab offline melody draft survives another tab saving and repeated conflict reloads',async({context,page})=>{
  let note={job_id:'product-job',text:'',version:0},offline=true;
  await context.route('**/melody-notes',async r=>{
    if(r.request().method()==='GET'){await r.fulfill({json:note}).catch(()=>{});return;}
    if(offline&&r.request().frame().page()===page){await r.abort();return;}
    const body=r.request().postDataJSON();
    if(body.expected_version!==note.version){await r.fulfill({status:409});return;}
    note={...note,text:body.text,version:note.version+1};await r.fulfill({json:note});
  });
  const other=await context.newPage();await setup(page,partialScore);await setup(other,partialScore);
  await openLegacyNotes(page);await openLegacyNotes(other);
  await page.getByLabel('旋律筆記',{exact:true}).fill('A分頁離線手記');
  await expect(page.getByLabel('筆記保存狀態')).toContainText('保存失敗，文字仍保留');
  await other.getByLabel('旋律筆記',{exact:true}).fill('B分頁已保存');
  await expect.poll(()=>note.text).toBe('B分頁已保存');
  offline=false;
  for(let i=0;i<2;i++){
    await page.reload();await openLegacyNotes(page);
    await expect(page.getByLabel('旋律筆記',{exact:true})).toHaveValue('A分頁離線手記');
    await expect(page.getByLabel('筆記保存狀態')).toContainText('其他瀏覽器已更新');
    expect(note.text).toBe('B分頁已保存');
  }
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'載入最新筆記',exact:true}).click();
  await expect(page.getByLabel('旋律筆記',{exact:true})).toHaveValue('B分頁已保存');
  await other.close();
});

test('failed note loading retains a recoverable per-tab draft and uses plain language',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('guitarscribe.melodyNoteDraft.product-job',JSON.stringify({text:'先記G調，尚未存',baseVersion:0})));
  await page.route('**/melody-notes',r=>r.abort());await setup(page,partialScore);
  await openLegacyNotes(page);
  await expect(page.getByLabel('旋律筆記',{exact:true})).toHaveValue('先記G調，尚未存');
  await expect(page.getByLabel('筆記保存狀態')).toContainText('筆記暫時無法載入');
});

for(const width of [320,390,1440])test(`automatic local reading candidate starts in draft and preserves source editing (${width})`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.route('**/timing-preview',r=>r.fulfill({json:partialPreview}));
  await setup(page,partialScore,'auto');
  const preview=page.getByLabel('局部小節預覽',{exact:true});
  await expect(preview).toBeVisible();
  await expect(preview.locator('.notation-measure')).toHaveCount(4);
  await expect(preview.locator('.partial-unknown')).toHaveCount(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByRole('button',{name:'時間明細',exact:true}).click();
  await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'局部譜 · 待確認',exact:true}).click();
  await expect(preview).toBeVisible();
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'到時間表編輯',exact:true}).click();
  await expect(preview).toHaveCount(0);
  await page.getByRole('button',{name:'編輯 0.00 秒的 C',exact:true}).click();
  expect(Number(await page.getByLabel('結束時間（秒）',{exact:true}).inputValue())).toBe(12);
  await page.getByLabel('和弦名稱',{exact:true}).fill('Em');
  await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await page.getByRole('button',{name:'完成編輯',exact:true}).click();
  await expect(preview.getByRole('button',{name:'播放 4.00 秒的 Em',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(preview.getByRole('button',{name:'播放 4.00 秒的 C',exact:true})).toBeVisible();
});

for(const bad of [null,{start:2,end:10,beats_per_bar:4,bars:null}])test(`automatic local candidate ignores malformed region (${JSON.stringify(bad)})`,async({page})=>{
  await page.route('**/timing-preview',r=>r.fulfill({json:{...partialPreview,regions:[bad]}}));
  await setup(page,partialScore,'auto');
  await expect(page.getByLabel('連續和弦讀譜',{exact:true})).toBeVisible();
  await expect(page.getByLabel('讀譜方式',{exact:true})).toBeVisible();
  await expect(page.locator('.notation-measure')).toHaveCount(0);
});

test('automatic local reading discards delayed old-song preview after revision switch and supports Undo',async({page})=>{
  let release!:()=>void;const hold=new Promise<void>(r=>{release=r});
  await page.addInitScript(()=>{
    localStorage.setItem('guitarscribe.savedVersion',JSON.stringify({id:'next-revision',label:'Next',jobId:'next-job'}));
    localStorage.setItem('guitarscribe.melodyRevision.product-job','next-revision');
  });
  await page.route('**/jobs/product-job/timing-preview',async r=>{await hold;await r.fulfill({json:partialPreview}).catch(()=>{});});
  const nextScore={...partialScore,chords:[{...partialScore.chords[0],symbol:'G'}],provenance:{...partialScore.provenance,parameters:{analysis_source_job_id:'next-job'}}};
  await page.route('**/revisions/next-revision',r=>r.fulfill({json:nextScore}));
  await page.route('**/jobs/next-job',r=>r.fulfill({json:{id:'next-job',status:'completed',score:nextScore}}));
  await page.route('**/jobs/next-job/timing-preview',r=>r.fulfill({json:{...partialPreview,job_id:'next-job'}}));
  try{
  await setup(page,partialScore,'auto');
  await page.getByText('版本歷史與還原',{exact:true}).click();
  await page.getByRole('button',{name:'恢復上次保存版本',exact:true}).click();
  await page.getByRole('button',{name:'確認恢復版本（可 Undo）',exact:true}).click();
  const preview=page.getByLabel('局部小節預覽',{exact:true});
  await expect(preview.getByRole('button',{name:'播放 4.00 秒的 G',exact:true})).toBeVisible();
  release();
  await expect(preview.getByRole('button',{name:'播放 4.00 秒的 G',exact:true})).toBeVisible();
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'到時間表編輯',exact:true}).click();
  await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'還原上一步',exact:true}).click();
  await expect(preview.getByRole('button',{name:'播放 4.00 秒的 C',exact:true})).toBeVisible();
  }finally{release();}
});

for(const metered of [false,true])test(`automatic local candidate retains original view without usable local evidence (${metered?'metered':'missing'})`,async({page})=>{
  await page.route('**/timing-preview',r=>r.fulfill({status:404}));
  await setup(page,metered?score:partialScore,'auto');
  if(metered){await expect(page.getByLabel('讀譜方式',{exact:true})).toHaveCount(0);await expect(page.locator('.notation-measure')).toHaveCount(4);}
  else {await expect(page.getByLabel('連續和弦讀譜',{exact:true})).toBeVisible();await expect(page.locator('.notation-measure')).toHaveCount(0);}
});

for(const width of [320,390])for(const draft of [false,true])test(`long-sheet pause stays clickable after middle seek and manual scroll (${width},${draft?'draft':'timeline'})`,async({page})=>{
  const long={...timelineScore,song:{...timelineScore.song,duration_seconds:315},chords:Array.from({length:158},(_,i)=>({...score.chords[0],id:`long-${i}`,start:i*2,end:Math.min(315,(i+1)*2)}))};
  const preview={...partialPreview,duration_seconds:315,covered_seconds:204,regions:[{start:40,end:244,beats_per_bar:4,bars:Array.from({length:51},(_,i)=>({start:40+i*4,end:44+i*4,beats:Array.from({length:5},(_,j)=>40+i*4+j)}))}]};
  await page.setViewportSize({width,height:844});
  await page.route('**/timing-preview',r=>r.fulfill({json:preview}));
  await setup(page,long,draft?'auto':undefined);
  await page.route('**/scores/playback/manifest',r=>r.fulfill({json:{revision:'long',duration_seconds:315,bpm:0,time_signature:'',events:[{id:'c',track:'guitar',start:0,end:315,sustain_end:315,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'c'}]}}));
  await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');
  if(draft)await page.getByLabel('局部小節預覽',{exact:true}).getByRole('button',{name:'播放 120.00 秒的 C',exact:true}).click();
  else await page.getByRole('button',{name:'播放 120.00 秒的 C',exact:true}).click();
  const pause=page.getByRole('button',{name:'暫停',exact:true});await expect(pause).toBeVisible();
  await page.mouse.wheel(0,900);await page.waitForTimeout(250);
  await expect(pause).toBeInViewport();
  await pause.click({timeout:3000});
  await expect(page.getByRole('button',{name:'播放',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('complete metered sheet retains normal controls and unclipped editing after page clipping fix',async({page})=>{
  const long={...score,song:{...score.song,duration_seconds:315},beats:Array.from({length:630},(_,i)=>({time:i*.5,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),chords:[{...score.chords[0],end:315}]};
  await page.setViewportSize({width:390,height:844});await setup(page,long);
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 60 的 C',exact:true}).click();
  const editor=page.getByRole('region',{name:'修改和弦'});await expect(editor).toBeVisible();
  await page.getByLabel('和弦名稱',{exact:true}).scrollIntoViewIfNeeded();
  await expect(page.getByLabel('和弦名稱',{exact:true})).toBeInViewport();
  await page.getByLabel('和弦名稱',{exact:true}).fill('Em');
  await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 Bar 60 的 Em',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('local bar preview preserves gaps, score and playback; editing uses original seconds',async({page})=>{
  await page.route('**/timing-preview',r=>r.fulfill({json:partialPreview}));
  await setup(page,partialScore);
  let writes=0,compiled:any;await page.route('**/revisions',r=>{writes++;return r.fulfill({json:{revision_id:'partial-save'}})});
  await page.route('**/scores/playback/manifest',r=>{compiled=r.request().postDataJSON();return r.fulfill({json:{revision:'partial',duration_seconds:12,bpm:0,time_signature:'',events:[{id:'c',track:'guitar',start:0,end:12,sustain_end:12,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'c'}]}})});
  await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
  await page.getByLabel(/預覽可辨識的小節/).check();
  const preview=page.getByLabel('局部小節預覽',{exact:true});
  await expect(preview.locator('.notation-measure')).toHaveCount(4);
  await expect(preview.locator('.partial-unknown')).toHaveCount(2);
  await expect(preview.getByLabel('延續',{exact:true})).toHaveCount(5);
  for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
  await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');
  await preview.getByRole('button',{name:'播放 4.00 秒的 C',exact:true}).click();
  await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
  expect(compiled.chords).toEqual(partialScore.chords);expect(compiled.beats).toEqual([]);
  await page.getByRole('button',{name:'暫停',exact:true}).click();
  expect(writes).toBe(0);
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await expect(preview).toHaveCount(0);
  await page.getByRole('button',{name:'編輯 0.00 秒的 C',exact:true}).click();
  expect(Number(await page.getByLabel('結束時間（秒）',{exact:true}).inputValue())).toBe(12);
  await page.getByLabel('和弦名稱',{exact:true}).fill('Em');
  await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  await page.getByRole('button',{name:'完成編輯',exact:true}).click();
  await expect(preview.getByRole('button',{name:'播放 4.00 秒的 Em',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(preview.getByRole('button',{name:'播放 4.00 秒的 C',exact:true})).toBeVisible();
});

for(const variant of ['missing','wrong-source','wrong-crop'])test(`unavailable or mismatched timing preview preserves time sheet (${variant})`,async({page})=>{
  await page.route('**/timing-preview',r=>variant==='missing'?r.fulfill({status:404}):r.fulfill({json:{...partialPreview,...(variant==='wrong-source'?{job_id:'other'}:{source_start_seconds:40})}}));
  await setup(page,partialScore);
  await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
  await expect(page.getByLabel(/預覽可辨識的小節/)).toHaveCount(0);
  await expect(page.locator('.notation-measure')).toHaveCount(0);
});

test('unmetered sheet edits seconds, adjacent boundary, undo, delete and autosave without fake bars',async({page})=>{
  await setup(page,timelineScore);
  await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
  await expect(page.getByText('這首歌的小節位置尚未確認，先顯示和弦時間表。每列是一段和弦，不是一小節；撥奏依播放器選項。',{exact:true})).toBeVisible();
  await expect(page.locator('.notation-measure')).toHaveCount(0);
  await page.getByText('下載與備份',{exact:true}).click();
  await expect(page.getByRole('button',{name:'下載伴奏 MIDI',exact:true})).toBeHidden();
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 0.00 秒的 C',exact:true}).click();
  await expect(page.getByRole('button',{name:'增加半拍'})).toHaveCount(0);
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'timeline-save'}})});
  await page.getByLabel('結束時間（秒）',{exact:true}).fill('4.125');
  await page.getByRole('button',{name:'套用時間',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 4.13 秒的 G',exact:true})).toBeVisible();
  await expect.poll(()=>saved?.score?.chords?.[1].start).toBe(4.125);
  expect(saved.score.chords[0].end).toBe(4.125);
  expect(saved.score.analysis.timing_status).toBe('unmetered');expect(saved.score.beats).toEqual([]);
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByRole('button',{name:'編輯 3.22 秒的 G',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'編輯 3.22 秒的 G',exact:true}).click();
  await page.getByRole('button',{name:'刪除此段和弦',exact:true}).click();
  await expect(page.getByLabel('和弦時間表',{exact:true}).getByRole('button')).toHaveCount(1);
  await expect.poll(()=>saved?.score?.chords?.length).toBe(1);
  expect(saved.score.chords[0].end).toBe(3.217);
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByLabel('和弦時間表',{exact:true}).getByRole('button')).toHaveCount(2);
});

for(const width of [320,390,1440])test(`unmetered timeline has no overflow at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});await setup(page,timelineScore);
  await expect(page.getByLabel('歌曲調性')).toBeVisible();await expect(page.getByLabel('歌曲 Capo')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect(page.getByText('這首歌的小節位置尚未確認',{exact:false})).toBeVisible();
  const rowBounds=await page.getByLabel('和弦時間表',{exact:true}).getByRole('button').evaluateAll(els=>els.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width}}));
  expect(rowBounds[1].y).toBeGreaterThan(rowBounds[0].y);
  expect(rowBounds[1].x).toBe(rowBounds[0].x);
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByLabel('循環選取時間').check();
  await page.getByLabel('到（秒）').fill('0');
  await expect(page.getByRole('alert')).toContainText('結束須晚於開始');
  await expect(page.getByRole('button',{name:'播放',exact:true})).toBeDisabled();
  await page.screenshot({path:`test-results/chord-timeline-${width}.png`,fullPage:true});
});

test('fresh installation opens portable example without a local job and offers source analysis',async({page})=>{
  const example={...timelineScore,song:{...timelineScore.song,title:'小手拉大手 · 範例和弦稿',source_type:'example',source_url:'https://www.youtube.com/watch?v=5wq_uTMW0v8'},provenance:{...score.provenance,parameters:{example_id:'little-hands'}}};
  await page.route('**/api/v1/capabilities',r=>r.fulfill({json:{melody_available:false,youtube_enabled:true}}));
  await page.route('**/examples/little-hands',r=>r.fulfill({json:example}));
  let saved:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'new-example'}})});
  await page.route('**/revisions/*/history',r=>r.fulfill({json:[]}));
  await page.route('**/rhythm-patterns?*',r=>r.fulfill({json:[]}));
  await page.goto('/');
  await page.getByRole('button',{name:'開啟範例：小手拉大手',exact:true}).click();
  await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
  await expect(page.getByLabel('播放聲音',{exact:true})).toHaveValue('guitar');
  await expect(page.getByRole('button',{name:'播放',exact:true})).toBeEnabled();
  await expect(page).toHaveURL(/revision=new-example/);
  expect(saved.score.song.source_type).toBe('example');
  await page.getByRole('button',{name:'用這首歌曲開始分析',exact:true}).click();
  await expect(page.getByLabel('YouTube video URL')).toHaveValue(example.song.source_url);
  await expect(page.getByLabel('Analysis duration')).toHaveValue('full');
  await expect(page.getByRole('button',{name:'Start analysis',exact:true})).toBeEnabled();
});

test('follow-along shows current and next chords and scrolling can be disabled',async({page})=>{
  const working={...timelineScore,song:{...timelineScore.song,duration_seconds:60},chords:Array.from({length:30},(_,i)=>({...score.chords[0],id:'c'+i,start:i*2,end:(i+1)*2,symbol:i%2?'G':'C'}))};
  await page.setViewportSize({width:390,height:700});await setup(page,working);
  await page.route('**/scores/playback/manifest',r=>r.fulfill({json:{revision:'follow',duration_seconds:60,bpm:0,time_signature:'',events:working.chords.map(c=>({id:c.id,track:'guitar',start:c.start,end:c.end,sustain_end:c.end,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:c.id}))}}));
  await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');
  await page.getByRole('button',{name:'播放 40.00 秒的 C',exact:true}).click();
  await expect(page.getByLabel('跟彈提示',{exact:true})).toContainText('目前 C');
  await expect(page.getByLabel('跟彈提示',{exact:true})).toContainText('接著 G');
  const bounds=await page.locator('[data-chord-id="c20"]').boundingBox();expect(bounds!.y).toBeGreaterThan(0);expect(bounds!.y+bounds!.height).toBeLessThan(700);
  await page.getByRole('button',{name:'暫停',exact:true}).click();
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByLabel('跟隨播放位置',{exact:true}).uncheck();
  await expect(page.getByLabel('跟隨播放位置',{exact:true})).not.toBeChecked();
});

test('performance draft updates shared timing, autosaves, and restores with undo',async({page})=>{
  const working={...score,chords:[{...score.chords[0],end:2.019},{...score.chords[0],id:'g',symbol:'G',start:2.019,end:8}]};
  await setup(page,working);
  let saved:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'performance-saved'}})});
  await page.route('**/scores/performance-draft',r=>{
    const original=r.request().postDataJSON();
    return r.fulfill({json:{score:{...original,chords:[{...original.chords[0],end:2},{...original.chords[1],start:2}],provenance:{...original.provenance,parameters:{...original.provenance.parameters,chord_grid_candidate:'nearest-eighth-v1',performance_draft:'preserve-harmony-v1'}}},report:{}}});
  });
  await expect(page.getByLabel('Bar 2',{exact:true}).locator('button[data-chord-id]')).toHaveCount(2);
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'整理演奏稿',exact:true}).click();
  await expect(page.getByLabel('Bar 2',{exact:true}).locator('button[data-chord-id]')).toHaveCount(1);
  await expect.poll(()=>saved?.score?.chords[1].start).toBe(2);
  expect(saved.score.provenance.parameters.analysis_source_job_id).toBe('product-job');
  expect(saved.score.melody).toHaveLength(1);
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByLabel('Bar 2',{exact:true}).locator('button[data-chord-id]')).toHaveCount(2);
  await expect.poll(()=>saved?.score?.chords[1].start).toBe(2.019);
});

test('bar strums use the saved score rhythm and can undo and redo without changing harmony',async({page})=>{
  await setup(page);
  let saved:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'bar-strums'}})});
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'每小節一下',exact:true}).click();
  await expect.poll(()=>saved?.score?.rhythm?.pattern_id).toBe('observed-downbeats-v1');
  expect(saved.score.chords).toEqual(score.chords);
  expect(saved.score.beats).toEqual(score.beats);
  expect(saved.score.melody).toHaveLength(1);
  await expect(page.getByRole('button',{name:'已選：每小節一下',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect.poll(()=>saved?.score?.rhythm?.pattern_id).toBe(score.rhythm.pattern_id);
  await page.getByRole('button',{name:'重做',exact:true}).click();
  await expect.poll(()=>saved?.score?.rhythm?.pattern_id).toBe('observed-downbeats-v1');
  let exported:any;
  await page.route('**/scores/midi',r=>{exported=r.request().postDataJSON();return r.fulfill({body:'midi',contentType:'audio/midi'});});
  await page.getByText('下載與備份',{exact:true}).click();
  await page.getByRole('button',{name:'下載伴奏 MIDI',exact:true}).click();
  await expect.poll(()=>exported?.rhythm?.pattern_id).toBe('observed-downbeats-v1');
});

test('unmetered timeline cannot promise a bar-based strum',async({page})=>{
  await setup(page,timelineScore);
  await page.getByText('練習與編輯',{exact:true}).click();
  await expect(page.getByRole('button',{name:'每小節一下',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'每拍一下',exact:true})).toHaveCount(0);
});

test('every-beat strums preserve harmony and beats through save, undo, redo and export',async({page})=>{
  await setup(page);let saved:any,exported:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'beat-strums'}})});
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'每拍一下',exact:true}).click();
  await expect.poll(()=>saved?.score?.rhythm?.pattern_id).toBe('observed-quarter-beats-v1');
  expect(saved.score.chords).toEqual(score.chords);expect(saved.score.beats).toEqual(score.beats);
  expect(saved.score.rhythm.accents).toEqual([1,.7,.7,.7]);
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect.poll(()=>saved?.score?.rhythm?.pattern_id).toBe(score.rhythm.pattern_id);
  await page.getByRole('button',{name:'重做',exact:true}).click();
  await expect(page.getByRole('button',{name:'已選：每拍一下',exact:true})).toBeDisabled();
  await page.route('**/scores/midi',r=>{exported=r.request().postDataJSON();return r.fulfill({body:'midi',contentType:'audio/midi'})});
  await page.getByText('下載與備份',{exact:true}).click();
  await page.getByRole('button',{name:'下載伴奏 MIDI',exact:true}).click();
  await expect.poll(()=>exported?.rhythm?.pattern_id).toBe('observed-quarter-beats-v1');
  expect(exported.chords).toEqual(score.chords);expect(exported.beats).toEqual(score.beats);
});

test('a delayed performance draft cannot overwrite a newer manual chord edit',async({page})=>{
  await setup(page,timelineScore);
  let release:()=>void=()=>{};const ready=new Promise<void>(resolve=>{release=resolve;});
  let submitted=false;
  await page.route('**/scores/performance-draft',async r=>{
    submitted=true;const original=r.request().postDataJSON();await ready;
    await r.fulfill({json:{score:{...original,chords:original.chords.map(c=>({...c,symbol:'F#'}))},report:{}}}).catch(()=>{});
  });
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'manual-kept'}})});
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'整理演奏稿',exact:true}).click();await expect.poll(()=>submitted).toBe(true);
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 0.00 秒的 C',exact:true}).click();
  await page.getByLabel('和弦名稱',{exact:true}).fill('Em');
  await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();
  release();
  await expect(page.getByRole('button',{name:'編輯 0.00 秒的 Em',exact:true})).toBeVisible();
  await expect.poll(()=>saved?.score?.chords[0].symbol).toBe('Em');
  expect(saved.score.provenance.parameters.performance_draft).toBeUndefined();
});


test('audition controls preserve score and live gains do not restart mixed playback',async({page})=>{
  await page.addInitScript(()=>{
    const Original=window.AudioContext;const probe={stops:0,starts:[] as Array<{duration:number;rate:number}>,targets:[] as number[]};
    (window as any).__auditionProbe=probe;
    class TrackedContext extends Original{
      createGain(){const node=super.createGain();const original=node.gain.setTargetAtTime.bind(node.gain);node.gain.setTargetAtTime=(value,time,constant)=>{probe.targets.push(value);return original(value,time,constant);};return node;}
      createBufferSource(){const node=super.createBufferSource(),start=node.start.bind(node),stop=node.stop.bind(node);
        node.start=((...args:any[])=>{probe.starts.push({duration:node.buffer?.duration??0,rate:node.playbackRate.value});(start as any)(...args);}) as typeof node.start;
        node.stop=((...args:any[])=>{probe.stops++;(stop as any)(...args);}) as typeof node.stop;return node;}
    }
    window.AudioContext=TrackedContext;
  });
  await setup(page,{...score,song:{...score.song,duration_seconds:60},chords:[{...score.chords[0],end:60}]});await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({body:sourceWav(60),contentType:'audio/wav'}));
  let compiles=0,body:any,query:any;
  await page.route('**/scores/audition-playback?*',r=>{compiles++;body=r.request().postDataJSON();query=new URL(r.request().url()).searchParams;return r.fulfill({json:{revision:'audition',duration_seconds:60,bpm:120,time_signature:'4/4',events:[{id:'g',track:'guitar',start:0,end:60,sustain_end:60,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'c'}]}});});
  await expect(page.getByLabel('撥奏內容')).toHaveValue('chord');await expect(page.getByLabel('撥奏頻率')).toHaveValue('original');
  await page.getByLabel('撥奏內容').selectOption('root');await page.getByLabel('撥奏頻率').selectOption('two');
  await page.getByRole('button',{name:'播放',exact:true}).click();await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
  expect(query.get('content')).toBe('root');expect(query.get('pulse')).toBe('two');expect(body.chords[0].symbol).toBe('C');
  const before=await page.evaluate(()=>(window as any).__auditionProbe.stops);
  for(const [name,value] of [['原曲音量','0.11'],['和弦／根音音量','0'],['和弦／根音音量','0.71']]){
    await page.getByLabel(name,{exact:true}).fill(value);await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
  }
  const probe=await page.evaluate(()=>(window as any).__auditionProbe);
  expect(probe.stops).toBe(before);expect(compiles).toBe(1);expect(probe.targets).toEqual(expect.arrayContaining([.11,0,.71]));
  expect(probe.starts.some((s:any)=>s.duration===60&&s.rate===1)).toBe(true);
  await expect(page.getByLabel('跟彈提示')).toContainText('目前 C');await expect(page.locator('.notation-sheet button.current-chord')).toHaveCount(1);
  for(const [width,height] of [[320,844],[390,844],[844,390]]){
    await page.setViewportSize({width,height});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const rect=await page.locator('.timeline-transport').boundingBox();expect(rect!.height).toBeLessThan(height*.65);
  }
  await page.getByRole('button',{name:'暫停',exact:true}).click();
});

for(const available of [false,true])test(`partial pulse options reflect observed preview availability (${available})`,async({page})=>{
  await page.route('**/timing-preview',r=>r.fulfill({json:available?partialPreview:{...partialPreview,covered_seconds:0,regions:[]}}));await setup(page,partialScore,'auto');
  const option=page.getByLabel('撥奏頻率').locator('option[value=one]');
  if(available){
    await expect(option).not.toHaveAttribute('disabled');await page.getByLabel('撥奏頻率').selectOption('half');
    await expect(page.getByText('依待確認拍點試聽；未知段暫停伴奏，原曲繼續。這些選項不更改樂譜。',{exact:true})).toBeVisible();
  }else{await expect(option).toHaveAttribute('disabled','');await expect(page.getByLabel('撥奏內容')).toBeEnabled();}
});


test('candidate without query reads every chord naturally and preserves unlabelled gaps and explicit rests',async({page})=>{
  const working={...timelineScore,song:{...timelineScore.song,duration_seconds:8},chords:[
    {...score.chords[0],id:'one',start:.5,end:1.1}, {...score.chords[0],id:'repeat',start:1.1,end:1.15},
    {...score.chords[0],id:'rest',symbol:'N',start:2,end:2.5}, {...score.chords[0],id:'slash',symbol:'G7/B',start:3,end:7},
  ]};
  await page.route('**/timing-preview',r=>r.fulfill({status:404}));
  await setup(page,working,undefined,'/reading-candidate-2026-11-05/');
  const reading=page.getByLabel('連續和弦讀譜',{exact:true});await expect(reading).toBeVisible();
  await expect(reading.locator('button[data-chord-id]')).toHaveCount(4);await expect(reading.locator('button[data-gap]')).toHaveCount(4);
  await expect(reading.locator('button[data-chord-id=repeat]')).toHaveAttribute('title','1.100–1.150 秒 · C');
  await expect(reading.getByText('C',{exact:true})).toHaveCount(2);await expect(reading.getByText('N · 休止',{exact:true})).toBeVisible();
  await expect(reading.getByText('G7/B',{exact:true})).toBeVisible();await expect(page.locator('.notation-measure')).toHaveCount(0);
  for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
  let compileCount=0,compiled:any;
  await page.route('**/scores/playback/manifest',r=>{compileCount++;compiled=r.request().postDataJSON();return r.fulfill({json:{revision:'unchanged',duration_seconds:8,bpm:0,time_signature:'',events:[{id:'g',track:'guitar',start:0,end:8,sustain_end:8,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'one'}]}});});
  await page.getByLabel('播放聲音').selectOption('guitar');
  await reading.getByRole('button',{name:'播放 0.50 秒的 C',exact:true}).click();await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
  expect(compiled.chords).toEqual(working.chords);
  await page.getByRole('button',{name:'時間明細',exact:true}).click();await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();expect(compileCount).toBe(1);
  await page.getByRole('button',{name:'連續和弦 · 待確認',exact:true}).click();await expect(reading).toBeVisible();expect(compileCount).toBe(1);
  await page.getByRole('button',{name:'暫停',exact:true}).click();
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'到時間表編輯',exact:true}).click();
  await expect(reading).toHaveCount(0);await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'完成編輯',exact:true}).click();await expect(reading).toBeVisible();
});

for(const view of ['time','table'])test(`candidate respects explicit ${view} and restores that choice after editing`,async({page})=>{
  await page.route('**/timing-preview',r=>r.fulfill({status:404}));await setup(page,timelineScore,view,'/reading-candidate-2026-11-05/');
  await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();await expect(page.getByLabel('連續和弦讀譜',{exact:true})).toHaveCount(0);
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'到時間表編輯',exact:true}).click();
  await page.getByRole('button',{name:'完成編輯',exact:true}).click();await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
});

test('a late preview cannot override an explicit time-detail choice on the candidate',async({page})=>{
  let release!:()=>void;const held=new Promise<void>(r=>{release=r});
  await page.route('**/timing-preview',async r=>{await held;await r.fulfill({json:partialPreview}).catch(()=>{});});
  try{
    await setup(page,partialScore,undefined,'/reading-candidate-2026-11-05/');await expect(page.getByLabel('連續和弦讀譜',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'時間明細',exact:true}).click();release();
    await expect(page.getByRole('button',{name:'局部譜 · 待確認',exact:true})).toBeVisible();await expect(page.getByLabel('和弦時間表',{exact:true})).toBeVisible();
    await expect(page.getByLabel('局部小節預覽',{exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'局部譜 · 待確認',exact:true}).click();await expect(page.getByLabel('局部小節預覽',{exact:true})).toBeVisible();
  }finally{release();}
});

// A22: independent lyric worksheet, never a mutation of the analysed score.
const emptySheet=()=>({job_id:'product-job',document:{source:'',lines:[] as any[]},version:0});
async function openWorksheet(page:any){if(await page.locator('.lyric-worksheet').getAttribute('open')===null)await page.getByText('歌曲筆記（歌詞與簡譜）',{exact:true}).click();await expect(page.getByLabel('歌詞工作頁保存狀態')).not.toContainText('正在載入');}
async function pasteWorksheet(page:any,text:string){await quickLyrics(page,text);}
for(const width of [320,1440])test(`lyric worksheet preserves repeated lines, notation, IDs and original notes (${width})`,async({page})=>{
  await page.setViewportSize({width,height:844});let sheet=emptySheet(),writes=0,notes=0;
  await page.route('**/lyric-worksheet',r=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});const body=r.request().postDataJSON();expect(body.expected_version).toBe(sheet.version);sheet={...sheet,document:body.document,version:sheet.version+1};return r.fulfill({json:sheet});});
  await page.route('**/melody-notes',r=>{if(r.request().method()!=='GET')notes++;return r.fulfill({json:{job_id:'product-job',text:'既有手記',version:1}});});
  await setup(page,partialScore);await page.route('**/revisions',r=>{writes++;return r.fulfill({json:{revision_id:'unexpected'}})});await openWorksheet(page);
  await pasteWorksheet(page,'副歌  一\n\n副歌  一');await page.getByLabel('簡譜第1行',{exact:true}).fill(" 5  0 - #1' ");
  await expect.poll(()=>sheet.document.lines[0]?.notation).toBe(" 5  0 - #1' ");const id=sheet.document.lines[0].id;
  expect(sheet.document.lines.map(r=>r.lyric)).toEqual(['副歌  一','','副歌  一']);
  await revealNotes(page,'微調位置／文字行');await page.getByRole('button',{name:'在第1行下方新增',exact:true}).click();await expect(page.getByLabel('歌曲筆記安排')).toContainText('4. 副歌  一');await revealNotes(page,'選擇其他句／完整安排');await page.getByLabel('歌曲筆記安排').getByRole('button').first().click();
  expect(await page.locator('.worksheet-line').first().getAttribute('data-line-id')).toBe(id);
  page.once('dialog',d=>d.dismiss());await revealNotes(page,'微調位置／文字行');await page.getByRole('button',{name:'移除第1行',exact:true}).click();await expect(page.getByLabel('簡譜第1行',{exact:true})).toHaveValue(" 5  0 - #1' ");
  await expect(page.getByLabel('歌詞工作頁保存狀態')).toHaveText('已保存');await page.reload();await openWorksheet(page);await revealNotes(page,'選擇其他句／完整安排');await page.getByLabel('歌曲筆記安排').getByRole('button').first().click();
  await expect(page.getByLabel('簡譜第1行',{exact:true})).toHaveValue(" 5  0 - #1' ");await openLegacyNotes(page);await expect(page.getByLabel('旋律筆記',{exact:true})).toHaveValue('既有手記');
  expect(writes).toBe(0);expect(notes).toBe(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('lyric worksheet conflict keeps offline draft across repeated reloads',async({context,page})=>{
  let sheet=emptySheet(),offline=true;
  await context.route('**/lyric-worksheet',async r=>{
    if(r.request().method()==='GET'){await r.fulfill({json:sheet}).catch(()=>{});return;}
    if(offline&&r.request().frame().page()===page){await r.abort();return;}
    const body=r.request().postDataJSON();if(body.expected_version!==sheet.version){await r.fulfill({status:409});return;}
    sheet={...sheet,document:body.document,version:sheet.version+1};await r.fulfill({json:sheet});
  });
  const other=await context.newPage();await setup(page,partialScore);await setup(other,partialScore);await openWorksheet(page);await openWorksheet(other);
  await pasteWorksheet(page,'A離線草稿');await expect(page.getByLabel('歌詞工作頁保存狀態')).toContainText('保存失敗');
  await pasteWorksheet(other,'B已保存');await expect.poll(()=>sheet.document.lines[0]?.lyric).toBe('B已保存');offline=false;
  for(let i=0;i<2;i++){await page.reload();await openWorksheet(page);await revealNotes(page,'選擇其他句／完整安排');await page.getByLabel('歌曲筆記安排').getByRole('button').first().click();await expect(page.getByLabel('歌詞第1行',{exact:true})).toHaveValue('A離線草稿');await expect(page.getByLabel('歌詞工作頁保存狀態')).toContainText('其他瀏覽器已更新');expect(sheet.document.lines[0].lyric).toBe('B已保存');}
  page.once('dialog',d=>d.accept());await revealNotes(page,'來源／備份／舊筆記');await page.getByRole('button',{name:'載入最新歌詞工作頁',exact:true}).click();await revealNotes(page,'選擇其他句／完整安排');await page.getByLabel('歌曲筆記安排').getByRole('button').first().click();await expect(page.getByLabel('歌詞第1行',{exact:true})).toHaveValue('B已保存');await other.close();
});

for(const raw of ['{bad-json',JSON.stringify({text:'{bad-inner',baseVersion:0})])test(`lyric worksheet corrupt draft supports backup and confirmed recovery (${raw.length})`,async({page})=>{
  let puts=0;await page.addInitScript(raw=>sessionStorage.setItem('guitarscribe.lyricWorksheetDraft.product-job',raw),raw);
  await page.route('**/lyric-worksheet',r=>{if(r.request().method()==='PUT')puts++;return r.fulfill({json:{...emptySheet(),version:2,document:{source:'server',lines:[{id:'saved',lyric:'伺服器版本',notation:'1 2',start:null,end:null}]}}});});
  await setup(page,partialScore);await openWorksheet(page);await expect(page.getByLabel('歌詞工作頁保存狀態')).toContainText('草稿格式無法讀取');
  const download=page.waitForEvent('download');await revealNotes(page,'來源／備份／舊筆記');await page.getByRole('button',{name:'下載工作頁備份',exact:true}).click();const file=await (await download).path();expect(readFileSync(file!,'utf8')).toBe(raw);
  page.once('dialog',d=>d.dismiss());await revealNotes(page,'來源／備份／舊筆記');await page.getByRole('button',{name:'載入最新歌詞工作頁',exact:true}).click();await expect(page.getByLabel('歌詞第1行',{exact:true})).toHaveCount(0);
  page.once('dialog',d=>d.accept());await revealNotes(page,'來源／備份／舊筆記');await page.getByRole('button',{name:'載入最新歌詞工作頁',exact:true}).click();await revealNotes(page,'選擇其他句／完整安排');await page.getByLabel('歌曲筆記安排').getByRole('button').first().click();await expect(page.getByLabel('歌詞第1行',{exact:true})).toHaveValue('伺服器版本');expect(puts).toBe(0);
});

test('lyric worksheet explicitly previews foreign captions, cancels stale result and preserves LRC repeats',async({page})=>{
  let sheet=emptySheet(),previews=0;
  await page.route('**/lyric-worksheet',r=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});const body=r.request().postDataJSON();sheet={...sheet,document:body.document,version:sheet.version+1};return r.fulfill({json:sheet});});
  await page.route('**/lyric-caption-tracks',r=>r.fulfill({json:{job_id:'product-job',tracks:[{id:'manual:es',language:'es',kind:'manual',name:'Spanish'},{id:'automatic:ko-orig',language:'ko-orig',kind:'automatic',name:'Korean'}]}}));
  let resolve!:()=>void;const gate=new Promise<void>(r=>resolve=r);
  await page.route('**/lyric-caption-preview',async r=>{previews++;await gate;await r.fulfill({json:{job_id:'product-job',track:{id:'manual:es',language:'es',kind:'manual',name:'Spanish'},lines:[{lyric:'foreign draft',start:null,end:null}],message:'draft'}}).catch(()=>{});});
  await setup(page,{...partialScore,song:{...partialScore.song,source_type:'youtube'}});await openWorksheet(page);
  await revealNotes(page,'其他匯入方式／字幕初稿');await page.getByRole('button',{name:'取得影片字幕初稿',exact:true}).click();await expect(page.getByLabel('字幕語言',{exact:true})).toHaveValue('');await expect(page.getByRole('button',{name:'預覽所選字幕',exact:true})).toBeDisabled();expect(previews).toBe(0);
  await page.getByLabel('字幕語言',{exact:true}).selectOption('manual:es');await page.getByRole('button',{name:'預覽所選字幕',exact:true}).click();await expect.poll(()=>previews).toBe(1);
  await revealNotes(page,'其他匯入方式／字幕初稿');await page.getByLabel('歌詞匯入格式',{exact:true}).selectOption('lrc');await page.getByLabel('貼上歌詞初稿').fill('[00:01][00:03]副歌\n[00:04]再唱');await page.getByRole('button',{name:'預覽貼上內容',exact:true}).click();resolve();
  await expect(page.getByLabel('歌詞初稿預覽')).toContainText('使用者LRC');await page.getByRole('button',{name:'加入空白工作頁',exact:true}).click();
  await expect.poll(()=>sheet.document.lines.length).toBe(3);expect(sheet.document.lines.map(r=>r.lyric)).toEqual(['副歌','副歌','再唱']);expect(sheet.document.lines.map(r=>[r.start,r.end])).toEqual([[1,null],[3,null],[4,null]]);
});


async function openLegacyNotes(page:any){
  const panel=page.locator('.lyric-worksheet');if(await panel.getAttribute('open')===null)await openWorksheet(page);
  await revealNotes(page,'來源／備份／舊筆記');const notes=page.locator('.melody-text-notes');if(await notes.getAttribute('open')===null)await page.getByText('未定位的舊筆記',{exact:true}).click();
}

test('song note timeline never invents bars, keeps half-open spans and flags frame/grid changes',()=>{
  const working=score as any,positions=fullNotePositions(working,readingBars(working));expect(positions).toHaveLength(4);
  expect(fullNotePositions({...working,beats:[]},readingBars({...working,beats:[]}))).toEqual([]);
  const row={...newLine('一句'),anchor:{time:2,end:6,source_start_seconds:0,duration_seconds:8,kind:'metered' as const,grid_id:positions[0].grid_id}};
  expect(notesInRange([row],working,0,2)).toEqual([]);expect(notesInRange([row],working,2,4)).toHaveLength(1);expect(notesInRange([row],working,4,6)).toHaveLength(1);expect(notesInRange([row],working,6,8)).toEqual([]);
  expect(anchorStatus(row.anchor,working,positions)).toBe('');expect(anchorStatus(row.anchor,working,[])).toContain('拍格已改變');
  const cropped={...working,song:{...working.song,source_start_seconds:10}};expect(notesInRange([row],cropped,0,8)).toEqual([]);expect(anchorStatus(row.anchor,cropped,positions)).toContain('來源時間範圍');
  const local=localNotePositions(partialPreview);expect(local).toHaveLength(4);expect(local[0].start).toBe(2);expect(local.at(-1)?.end).toBe(10);
});

for(const kind of ['metered','local','seconds'])for(const width of [320,1440])test(`song notes appear under chords, edit same row twice, play and persist (${kind},${width})`,async({page})=>{
  await page.setViewportSize({width,height:844});let sheet=emptySheet(),revisions=0;
  await page.route('**/lyric-worksheet',r=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});const body=r.request().postDataJSON();expect(body.anchor_schema).toBe(1);sheet={...sheet,document:body.document,version:sheet.version+1};return r.fulfill({json:sheet});});
  if(kind==='local')await page.route('**/timing-preview',r=>r.fulfill({json:partialPreview}));else await page.route('**/timing-preview',r=>r.fulfill({status:404}));
  const working=kind==='metered'?score:kind==='local'?partialScore:timelineScore;
  await setup(page,working,'auto');await page.route('**/revisions',r=>{revisions++;return r.fulfill({json:{revision_id:'unexpected'}})});await openWorksheet(page);
  await pasteWorksheet(page,'一句跨小節');await page.getByLabel('簡譜第1行',{exact:true}).fill("5  6 1' - 0");
  if(kind==='seconds'){await revealNotes(page,'微調位置／文字行');await page.getByLabel('筆記開始秒數').fill('3.217');await revealNotes(page,'微調位置／文字行');await page.getByLabel('筆記結束秒數').fill('5');}
  else{await expect(page.getByLabel('筆記起始小節').locator('option')).toHaveCount(5);await revealNotes(page,'微調位置／文字行');await page.getByLabel('筆記起始小節').selectOption(kind==='metered'?'1':'0');await revealNotes(page,'微調位置／文字行');await page.getByLabel('筆記結束小節').selectOption(kind==='metered'?'2':'1');}
  await revealNotes(page,'微調位置／文字行');await page.getByRole('button',{name:'確認歌詞與簡譜位置',exact:true}).click();await expect.poll(()=>sheet.document.lines[0]?.anchor?.time).toBe(kind==='seconds'?3.217:2);
  const id=sheet.document.lines[0].id,inline=page.locator(`[data-note-id="${id}"]`).first();await expect(inline.locator('.located-lyric')).toHaveText('一句跨小節');await expect(inline.locator('.located-notation')).toHaveText("5  6 1' - 0");
  expect(await inline.evaluate(el=>!!el.closest('.notation-measure,.reading-piece'))).toBe(true);
  if(kind!=='seconds'){expect(await page.locator(`[data-note-id="${id}"]`).count()).toBe(2);await expect(page.locator(`[data-note-id="${id}"]`).nth(1)).toContainText('延續');}
  for(let i=0;i<2;i++){await page.getByRole('button',{name:'查看譜上位置',exact:true}).click();await expect(page.locator('.lyric-worksheet')).not.toHaveAttribute('open');await inline.getByRole('button',{name:'編輯第1組歌詞與簡譜',exact:true}).click();await expect(page.getByLabel('簡譜第1行',{exact:true})).toBeVisible();}
  await page.getByRole('button',{name:'查看譜上位置',exact:true}).click();await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');
  await page.route('**/scores/playback/manifest',r=>r.fulfill({json:{revision:'song-note',duration_seconds:working.song.duration_seconds,bpm:120,time_signature:'4/4',events:[{id:'g',track:'guitar',start:0,end:working.song.duration_seconds,sustain_end:working.song.duration_seconds,pitches:[48,52,55],pitch_offsets:[0,0,0],pitch_velocities:[98,98,98],velocity:98,source_id:'c'}]}}));
  await inline.getByRole('button',{name:'從第1組位置播放',exact:true}).click();await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();await expect(page.locator('.playback-status')).not.toContainText('0.0 /');await inline.getByRole('button',{name:'編輯第1組歌詞與簡譜',exact:true}).click();await expect(page.getByRole('button',{name:'播放',exact:true})).toBeVisible();await expect(page.getByLabel('簡譜第1行',{exact:true})).toBeVisible();await page.getByRole('button',{name:'查看譜上位置',exact:true}).click();await page.screenshot({path:`../output/evaluation/song-notes-2026-11-07/${kind}-${width}.png`,fullPage:true});
  await page.reload();await expect(page.locator(`[data-note-id="${id}"]`).first().locator('.located-lyric')).toHaveText('一句跨小節');expect(sheet.document.lines).toHaveLength(1);expect(revisions).toBe(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('song notes use explicit caption confirmation, copy legacy without migration, and unlink without data loss',async({page})=>{
  let sheet=emptySheet(),noteWrites=0;
  await page.route('**/lyric-worksheet',r=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});const body=r.request().postDataJSON();sheet={...sheet,document:body.document,version:sheet.version+1};return r.fulfill({json:sheet});});
  await page.route('**/melody-notes',r=>{if(r.request().method()!=='GET')noteWrites++;return r.fulfill({json:{job_id:'product-job',text:'原本整段筆記  5 6',version:1}});});
  await setup(page,timelineScore,'auto');await openWorksheet(page);await revealNotes(page,'其他匯入方式／字幕初稿');await page.getByLabel('歌詞匯入格式').selectOption('lrc');await pasteWorksheet(page,'[00:03]參考字幕');await expect(page.locator('[data-note-id]')).toHaveCount(0);
  await revealNotes(page,'微調位置／文字行');await page.getByRole('button',{name:'帶入來源參考時間（仍需確認）',exact:true}).click();await expect(page.locator('[data-note-id]')).toHaveCount(0);await revealNotes(page,'微調位置／文字行');await page.getByRole('button',{name:'確認歌詞與簡譜位置',exact:true}).click();await expect.poll(()=>sheet.document.lines[0]?.anchor?.time).toBe(3);
  await revealNotes(page,'微調位置／文字行');await page.getByRole('button',{name:'解除定位並保留文字',exact:true}).click();await expect.poll(()=>sheet.document.lines[0]?.anchor).toBeNull();await expect(page.getByLabel('歌詞第1行',{exact:true})).toHaveValue('參考字幕');
  await openLegacyNotes(page);await page.getByRole('button',{name:'複製選取文字或全文到未定位簡譜列（保留原文）',exact:true}).click();await expect(page.getByLabel('簡譜第2行',{exact:true})).toHaveValue('原本整段筆記  5 6');await expect(page.getByLabel('旋律筆記',{exact:true})).toHaveValue('原本整段筆記  5 6');expect(noteWrites).toBe(0);await expect.poll(()=>sheet.document.lines.length).toBe(2);expect(sheet.document.lines[1].anchor).toBeNull();
});


test('song notes re-confirm changed grid without moving time, and expose second-based fallback',async({page})=>{
  let sheet={...emptySheet(),version:1,document:{source:'old worksheet',lines:[{id:'retained',lyric:'原歌詞',notation:'5  6',start:null,end:null,anchor:{time:2,end:6,source_start_seconds:0,duration_seconds:8,kind:'metered',grid_id:'old-grid'}}]}};
  await page.route('**/lyric-worksheet',r=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});const body=r.request().postDataJSON();sheet={...sheet,document:body.document,version:sheet.version+1};return r.fulfill({json:sheet});});
  await setup(page,score,'auto');const inline=page.locator('[data-note-id="retained"]').first();await expect(inline).toContainText('位置待確認');await inline.getByRole('button',{name:'編輯第1組歌詞與簡譜',exact:true}).click();await expect(page.getByLabel('筆記開始秒數')).toHaveValue('2');await revealNotes(page,'微調位置／文字行');await page.getByRole('button',{name:'確認歌詞與簡譜位置',exact:true}).click();await expect.poll(()=>sheet.document.lines[0].anchor.grid_id).not.toBe('old-grid');expect(sheet.document.lines[0].anchor.time).toBe(2);await expect(inline).not.toContainText('位置待確認');
  sheet={...sheet,version:sheet.version+1,document:{...sheet.document,lines:[{...sheet.document.lines[0],anchor:{...sheet.document.lines[0].anchor,time:2.1,grid_id:'old-grid'}}]}};
  await page.reload();await page.locator('[data-note-id="retained"]').first().getByRole('button',{name:'編輯第1組歌詞與簡譜',exact:true}).click();await revealNotes(page,'微調位置／文字行');await page.getByRole('button',{name:'確認歌詞與簡譜位置',exact:true}).click();await expect.poll(()=>sheet.document.lines[0].anchor.kind).toBe('seconds');expect(sheet.document.lines[0].anchor.time).toBe(2.1);expect(sheet.document.lines[0].anchor.grid_id).toBeNull();
});

test('legacy worksheet draft with same version cannot erase server anchors across refreshes',async({page})=>{
  const anchor={time:2,end:4,source_start_seconds:0,duration_seconds:8,kind:'metered',grid_id:fullNotePositions(score as any,readingBars(score as any))[0].grid_id};
  let sheet={...emptySheet(),version:5,document:{source:'saved',lines:[{id:'same-row',lyric:'server words',notation:'1 2',start:null,end:null,anchor}]}},puts=0;
  await page.addInitScript(()=>{if(!sessionStorage.getItem('legacy-draft-test-once')){sessionStorage.setItem('legacy-draft-test-once','yes');sessionStorage.setItem('guitarscribe.lyricWorksheetDraft.product-job',JSON.stringify({baseVersion:5,text:JSON.stringify({source:'saved',lines:[{id:'same-row',lyric:'舊頁面離線修改',notation:'5  0 -',start:null,end:null}]})}));}});
  await page.route('**/lyric-worksheet',r=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});puts++;const body=r.request().postDataJSON();sheet={...sheet,document:body.document,version:sheet.version+1};return r.fulfill({json:sheet});});
  await setup(page,score,'auto');
  for(let i=0;i<3;i++){
    if(i)await page.reload();await openWorksheet(page);await expect(page.getByLabel('歌詞工作頁保存狀態')).toContainText('舊版草稿未包含定位資訊');
    await revealNotes(page,'選擇其他句／完整安排');await page.getByLabel('歌曲筆記安排').getByRole('button').first().click();await expect(page.getByLabel('歌詞第1行',{exact:true})).toHaveValue('舊頁面離線修改');
    expect(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('guitarscribe.lyricWorksheetDraft.product-job')!).anchor_schema)).toBeUndefined();expect(puts).toBe(0);expect(sheet.document.lines[0].anchor).toEqual(anchor);
  }
  await page.getByLabel('簡譜第1行',{exact:true}).fill('仍保留離線編輯');expect(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('guitarscribe.lyricWorksheetDraft.product-job')!).anchor_schema)).toBeUndefined();
  page.once('dialog',d=>d.accept());await revealNotes(page,'來源／備份／舊筆記');await page.getByRole('button',{name:'載入最新歌詞工作頁',exact:true}).click();await expect(page.getByLabel('歌詞第1行',{exact:true})).toHaveValue('server words');await expect(page.locator('[data-note-id="same-row"]')).toHaveCount(1);expect(puts).toBe(0);
});


// A24: paste once, type notation immediately, listen and mark each phrase.
async function quickLyrics(page:any,text:string){await page.getByLabel('貼上歌詞初稿').fill(text);await page.getByRole('button',{name:'加入歌詞',exact:true}).click();}
async function markerFixture(page:any,working:any,initial?:any){
  let sheet=initial??emptySheet(),compiles=0;const source=sourceWav(working.song.duration_seconds);
  await page.route('**/lyric-worksheet',r=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});const body=r.request().postDataJSON();expect(body.anchor_schema).toBe(1);sheet={...sheet,document:body.document,version:sheet.version+1};return r.fulfill({json:sheet});});
  await page.route('**/scores/playback/manifest',r=>{compiles++;return r.fulfill({json:{revision:'lyric-clock',duration_seconds:working.song.duration_seconds,bpm:120,time_signature:'4/4',events:[{id:'g',track:'guitar',start:0,end:working.song.duration_seconds,sustain_end:working.song.duration_seconds,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'c'}]}});});
  await setup(page,working,'auto');await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({body:source,contentType:'audio/wav'}));await openWorksheet(page);
  return {sheet:()=>sheet,compiles:()=>compiles};
}

test('lyric marking uses source clock and point anchors, undo preserves edited text and rejects changed anchors',()=>{
  const document={source:'貼詞',lines:[newLine('第一句'),newLine('第二句')]},frame={duration_seconds:8,source_start_seconds:10};
  const context={currentTime:12},clock=createReviewTransportClock(context,{contextStart:10,scoreStart:1,end:7,loop:null},1);
  const first=markLyric(document,document.lines[0].id,clock.now(),frame);expect(first.document.lines[0].anchor?.time).toBe(3);expect(first.document.lines[0].anchor?.end).toBeNull();
  expect(()=>markLyric(first.document,document.lines[0].id,4,frame)).toThrow('已有位置');
  context.currentTime=13;const second=markLyric(first.document,document.lines[1].id,clock.now(),frame);expect(second.document.lines[0].anchor?.end).toBeNull();
  second.document.lines[1].notation=' 5  0 - ';second.document.lines[1].lyric='校對第二句';const undone=undoLyricMark(second.document,second.undo);expect(undone.lines[1].anchor).toBeNull();expect(undone.lines[1].notation).toBe(' 5  0 - ');expect(undone.lines[1].lyric).toBe('校對第二句');
  second.document.lines[1].anchor={...second.undo.after,time:5};expect(()=>undoLyricMark(second.document,second.undo)).toThrow('已被修改');
  expect(()=>markLyric(document,document.lines[0].id,8,frame)).toThrow('已結束');
  const loop=createReviewTransportClock(context,{contextStart:10,scoreStart:4,end:6,loop:[2,6]},2);expect(loop.now()).toBe(2);context.currentTime=13.25;expect(loop.now()).toBe(2.5);
});

for(const kind of ['metered','local','seconds'])test(`listen and mark short workflow preserves notes through chord edit and Undo (${kind})`,async({page})=>{
  await page.setViewportSize({width:320,height:844});
  if(kind==='seconds')await page.addInitScript(()=>{const calls:any[]=[];(window as any).__scrollCalls=calls;for(const name of ['scrollBy','scrollTo'] as const){const original=window[name].bind(window);(window as any)[name]=(...args:any[])=>{calls.push({name,args,stack:new Error().stack,y:scrollY});return (original as any)(...args);};}const original=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(...args:any[]){calls.push({name:'scrollIntoView',stack:new Error().stack,y:scrollY});return original.apply(this,args as any);};});
  const working=kind==='metered'?score:kind==='local'?partialScore:timelineScore;
  if(kind==='local')await page.route('**/timing-preview',r=>r.fulfill({json:partialPreview}));else await page.route('**/timing-preview',r=>r.fulfill({status:404}));
  const fixture=await markerFixture(page,working);await quickLyrics(page,'第一句歌詞\n第二句歌詞');await page.getByLabel('簡譜第1行',{exact:true}).fill("5  6 1' -");await expect.poll(()=>fixture.sheet().document.lines[0]?.notation).toBe("5  6 1' -");expect(fixture.sheet().document.lines[0].anchor).toBeNull();
  const lyricBox=await page.locator('.marking-current').boundingBox(),notationBox=await page.getByLabel('簡譜第1行',{exact:true}).boundingBox(),markBox=await page.getByRole('button',{name:'這句從這裡開始',exact:true}).boundingBox();expect(notationBox!.y).toBeGreaterThanOrEqual(lyricBox!.y+lyricBox!.height);expect(markBox!.y-notationBox!.y-notationBox!.height).toBeLessThan(30);await page.screenshot({path:`../output/evaluation/listen-mark-2026-11-07/${kind}-quick-fill-320.png`,fullPage:true});
  await expect(page.getByRole('button',{name:'這句從這裡開始',exact:true})).toBeDisabled();await page.getByRole('button',{name:'播放原曲',exact:true}).click();await expect(page.getByRole('button',{name:'暫停原曲',exact:true})).toBeVisible();await expect(page.getByLabel('播放聲音',{exact:true})).toHaveValue('source');
  if(kind==='local')await page.waitForTimeout(2150);else await page.waitForTimeout(250);
  const mark=page.getByRole('button',{name:'這句從這裡開始',exact:true});await mark.scrollIntoViewIfNeeded();const scroll=await page.evaluate(()=>scrollY),compiles=fixture.compiles(),beforeMark=await mark.boundingBox();await page.evaluate(()=>{if((window as any).__scrollCalls)(window as any).__scrollCalls.length=0;});await mark.click();await expect(page.getByLabel('簡譜第2行',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'暫停原曲',exact:true})).toBeVisible();
  await expect(mark).toBeEnabled();await mark.click();await expect.poll(()=>fixture.sheet().document.lines.filter((r:any)=>r.anchor).length).toBe(2);expect(fixture.compiles()).toBe(compiles);expect(Math.abs(await page.evaluate(()=>scrollY)-scroll),JSON.stringify({scroll,beforeMark,afterMark:await mark.boundingBox(),trace:await page.evaluate(()=>(window as any).__scrollCalls),transport:await page.locator('.timeline-transport').evaluate(el=>({position:getComputedStyle(el).position,rect:el.getBoundingClientRect().toJSON()}))})).toBeLessThan(3);
  const lines=fixture.sheet().document.lines;expect(lines[0].anchor.end).toBeNull();expect(lines[1].anchor.end).toBeNull();expect(lines[1].anchor.time).toBeGreaterThan(lines[0].anchor.time);
  await page.getByLabel('簡譜第2行',{exact:true}).fill('3 2  1');await page.getByRole('button',{name:'撤銷上次標記',exact:true}).click();await expect.poll(()=>fixture.sheet().document.lines[1].anchor).toBeNull();await expect(page.getByLabel('簡譜第2行',{exact:true})).toHaveValue('3 2  1');
  await expect(mark).toBeEnabled();await mark.click();await page.getByRole('button',{name:'暫停原曲',exact:true}).click();await expect(mark).toBeDisabled();await expect.poll(()=>fixture.sheet().document.lines[1].anchor).not.toBeNull();const before=JSON.stringify(fixture.sheet().document);
  await page.getByRole('button',{name:'查看譜上位置',exact:true}).click();const inline=page.locator(`[data-note-id="${lines[0].id}"]`).first();await expect(inline.locator('.located-lyric')).toHaveText('第一句歌詞');await expect(inline.locator('.located-notation')).toHaveText("5  6 1' -");
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:kind==='metered'?'編輯和弦':'到時間表編輯',exact:true}).click();await page.getByRole('button',{name:/^編輯 .*的 C$/}).first().click();await page.getByLabel('和弦名稱',{exact:true}).fill('Em');await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();await page.getByRole('button',{name:'復原',exact:true}).click();expect(JSON.stringify(fixture.sheet().document)).toBe(before);
  await page.reload();await expect(page.locator(`[data-note-id="${lines[0].id}"]`).first().locator('.located-notation')).toHaveText("5  6 1' -");expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`../output/evaluation/listen-mark-2026-11-07/${kind}-320.png`,fullPage:true});
});

test('listen marking samples advancing audio clock even when rendered playhead is frozen',async({page})=>{
  await page.addInitScript(()=>{const raf=requestAnimationFrame.bind(window);window.requestAnimationFrame=callback=>callback.name==='updatePlayhead'?123456:raf(callback);});
  const fixture=await markerFixture(page,score);await quickLyrics(page,'一句\n二句');await page.getByRole('button',{name:'播放原曲',exact:true}).click();await expect(page.getByRole('button',{name:'暫停原曲',exact:true})).toBeVisible();await page.waitForTimeout(550);
  await expect(page.locator('.playback-status')).toContainText('0.0 /');await page.getByRole('button',{name:'這句從這裡開始',exact:true}).click();await expect.poll(()=>fixture.sheet().document.lines[0]?.anchor?.time).toBeGreaterThan(.3);expect(fixture.sheet().document.lines[0].anchor.end).toBeNull();await page.getByRole('button',{name:'暫停原曲',exact:true}).click();await expect(page.locator('.playback-status')).not.toContainText('0.0 /');
});

test('listen marking skips blank or title lines without deleting, and preserves existing positions',async({page})=>{
  const fixed={time:5,end:null,source_start_seconds:0,duration_seconds:8,kind:'seconds',grid_id:null};const initial={...emptySheet(),version:3,document:{source:'已有內容',lines:[newLine('歌曲標題'),newLine(''),newLine('第一句'),{...newLine('已經標記的句子'),anchor:fixed}]}};
  const fixture=await markerFixture(page,score,initial);await page.getByRole('button',{name:'略過這句',exact:true}).click();await expect(page.getByLabel('簡譜第3行',{exact:true})).toBeVisible();await page.getByRole('button',{name:'播放原曲',exact:true}).click();await expect(page.getByRole('button',{name:'這句從這裡開始',exact:true})).toBeEnabled();await page.getByRole('button',{name:'這句從這裡開始',exact:true}).dblclick();await expect.poll(()=>fixture.sheet().document.lines[2].anchor).not.toBeNull();expect(fixture.sheet().document.lines[0].anchor).toBeNull();expect(fixture.sheet().document.lines[1].anchor).toBeNull();expect(fixture.sheet().document.lines[3].anchor).toEqual(fixed);expect(fixture.sheet().document.lines).toHaveLength(4);
});

async function revealNotes(page:any,name:string){const summary=page.getByText(name,{exact:true});const details=summary.locator('..');if(await details.getAttribute('open')===null)await summary.click();}

test('listen marking cannot undo an anchor changed in fine tuning',async({page})=>{
  const fixture=await markerFixture(page,score);await quickLyrics(page,'校對一句');await page.getByLabel('簡譜第1行',{exact:true}).fill('原簡譜');await page.getByRole('button',{name:'播放原曲',exact:true}).click();await expect(page.getByRole('button',{name:'這句從這裡開始',exact:true})).toBeEnabled();await page.getByRole('button',{name:'這句從這裡開始',exact:true}).click();await page.getByRole('button',{name:'暫停原曲',exact:true}).click();
  await revealNotes(page,'微調位置／文字行');await page.getByLabel('筆記開始秒數').fill('3');await page.getByRole('button',{name:'確認歌詞與簡譜位置',exact:true}).click();await expect.poll(()=>fixture.sheet().document.lines[0]?.anchor?.time).toBe(3);await page.getByRole('button',{name:'撤銷上次標記',exact:true}).click();await expect(page.getByLabel('歌詞標記狀態')).toContainText('已被修改');expect(fixture.sheet().document.lines[0].anchor.time).toBe(3);expect(fixture.sheet().document.lines[0].notation).toBe('原簡譜');
});

test('listen marking unavailable source still allows immediate notation',async({page})=>{
  const working={...score,provenance:{...score.provenance,parameters:{candidate_source_job_id:'missing-original'}}};
  const fixture=await markerFixture(page,working,{...emptySheet(),job_id:'missing-original'});await quickLyrics(page,'可以先填');await page.getByLabel('簡譜第1行',{exact:true}).fill(' 5 6 0 - ');await expect.poll(()=>fixture.sheet().document.lines[0]?.notation).toBe(' 5 6 0 - ');await expect(page.getByRole('button',{name:'播放原曲',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'這句從這裡開始',exact:true})).toBeDisabled();await expect(page.getByText('原曲目前無法使用，仍可直接填簡譜；恢復原曲後再聽歌標記。',{exact:true})).toBeVisible();expect(fixture.compiles()).toBe(0);
});


test('listen marking button stays put between long and short phrases',async({page})=>{
  await page.setViewportSize({width:320,height:844});await markerFixture(page,score);await quickLyrics(page,'一個很長的句子需要在這個手機畫面分成兩行但不應該推動按鈕\n短句');await page.getByRole('button',{name:'播放原曲',exact:true}).click();const mark=page.getByRole('button',{name:'這句從這裡開始',exact:true});await expect(mark).toBeEnabled();await mark.scrollIntoViewIfNeeded();const before=await mark.boundingBox();await mark.click();await expect(page.locator('.marking-current strong')).toHaveText('短句');const after=await mark.boundingBox();expect(Math.abs(after!.y-before!.y)).toBeLessThan(1);await page.screenshot({path:'../output/evaluation/listen-mark-2026-11-07/short-phrase-320.png',fullPage:true});
});

for(const lostResponse of [false,true])test(`retained upload retry restores after reload and deduplicates requests (${lostResponse})`,async({page})=>{
  await setup(page);let attempts=0,uploads=0;
  await page.route('**/api/v1/jobs/interrupted',r=>r.fulfill({json:{id:'interrupted',status:'failed',progress:35,can_retry:true,error:'The server restarted before this analysis completed.'}}));
  await page.route('**/api/v1/jobs/interrupted/retry',async r=>{
    attempts++;
    if(lostResponse&&attempts===1)return r.abort('failed');
    await new Promise(resolve=>setTimeout(resolve,150));
    return r.fulfill({json:{id:'retry-child',retry_of:'interrupted',status:'queued',progress:0}});
  });
  await page.route('**/api/v1/jobs',r=>{uploads++;return r.abort();});
  await page.route('**/api/v1/jobs/retry-child',r=>r.fulfill({json:{id:'retry-child',status:'completed',progress:100,score}}));
  await page.route('**/api/v1/jobs/retry-child/audio',r=>r.fulfill({contentType:'audio/wav',body:sourceWav()}));
  await page.goto('/?job=interrupted');
  await expect(page.getByText('使用保留音檔從頭分析，原有歌曲與修改不會被覆蓋。',{exact:true})).toBeVisible();
  const retry=page.getByRole('button',{name:'用保留音檔重新分析',exact:true});
  await retry.click();
  if(lostResponse){await expect(retry).toBeEnabled();await retry.click();}
  await expect(page).toHaveURL(/job=retry-child/);
  await expect(page.getByRole('heading',{name:'Entry preview test',exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Entry preview test',exact:true})).toBeVisible();
  expect(attempts).toBe(lostResponse?2:1);expect(uploads).toBe(0);
});

test('failed YouTube import does not offer retained-upload retry',async({page})=>{
  await setup(page);
  await page.route('**/api/v1/jobs/missing-upload',r=>r.fulfill({json:{id:'missing-upload',status:'failed',can_retry:false,error:'YouTube download unavailable'}}));
  await page.goto('/?job=missing-upload');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button',{name:'用保留音檔重新分析',exact:true})).toHaveCount(0);
});

test('capo advice explains coverage and movement, preserves the score, and rejects stale preferences',async({page})=>{
 await setup(page);let writes=0,requests:any[]=[];let release!:()=>void;
 await page.route('**/revisions',r=>{writes++;return r.fulfill({json:{revision_id:'unexpected'}});});
 await page.route('**/scores/capo-recommendations',async r=>{
  requests.push(r.request().postDataJSON());
  if(requests.length===2)await new Promise<void>(resolve=>{release=resolve;});
  return r.fulfill({json:[{capo:0,shape_key:'C',difficulty:1,open_chords:1,barre_chords:0,covered_chords:1,total_chords:1,transition_cost:.2,position_penalty:0,ranking_score:1.2,voicing_plan:{c:'open-c'}},
   {capo:2,shape_key:'Bb',difficulty:5,open_chords:0,barre_chords:0,covered_chords:0,total_chords:1,transition_cost:0,position_penalty:0,ranking_score:5,voicing_plan:{}}]}).catch(()=>{});
 });
 await page.getByText('比較較容易的 Capo 按法',{exact:true}).click();
 await page.getByLabel('建議最高 Capo').fill('2');await page.getByLabel('偏好把位').fill('4');
 await page.getByRole('button',{name:'比較按法方案',exact:true}).click();
 await expect(page.getByLabel('Capo 方案 0')).toContainText('完整按法 1 / 1');await expect(page.getByLabel('Capo 方案 0')).toContainText('換把成本 0.2');
 await expect(page.getByRole('button',{name:'採用 Capo 2',exact:true})).toBeDisabled();
 expect(requests[0].preferred_fret).toBe(4);expect(requests[0].max_capo).toBe(2);expect(writes).toBe(0);
 await expect(page.getByLabel('歌曲 Capo')).toHaveValue('0');
 await page.getByRole('button',{name:'比較按法方案',exact:true}).click();await expect.poll(()=>requests.length).toBe(2);
 await page.getByLabel('偏好把位').fill('7');release();await page.waitForTimeout(200);
 await expect(page.getByLabel('Capo 方案 0')).toHaveCount(0);expect(writes).toBe(0);
 for(const width of [390,1440]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
});

test('one chord without a full shape is named and does not lock every Capo choice',async({page})=>{
 await setup(page);
 const row={shape_key:'C',difficulty:2.7,open_chords:90,barre_chords:50,transition_cost:.3,position_penalty:0,ranking_score:3,voicing_plan:{}};
 await page.route('**/scores/capo-recommendations',r=>r.fulfill({json:[
  {...row,capo:4,covered_chords:163,total_chords:165,uncovered_symbols:['Cmaj9','G13']},
  {...row,capo:1,covered_chords:0,total_chords:165,uncovered_symbols:['Cmaj9']}]}));
 let moved:any;await page.route('**/scores/transpose',r=>{const b=r.request().postDataJSON();moved=b;return r.fulfill({json:{...b.score,analysis:{...b.score.analysis,capo:b.capo}}});});
 await page.getByText('比較較容易的 Capo 按法',{exact:true}).click();
 await page.getByRole('button',{name:'比較按法方案',exact:true}).click();
 const choice=page.getByLabel('Capo 方案 4');
 await expect(choice).toContainText('完整按法 163 / 165');
 await expect(choice).toContainText('沒有完整按法：Cmaj9、G13');
 await expect(page.getByRole('button',{name:'採用 Capo 1',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'採用 Capo 4',exact:true}).click();
 await expect(page.getByLabel('歌曲 Capo')).toHaveValue('4');
 expect(moved.capo).toBe(4);
});

test('analysis displays elapsed stage time rather than an invented completion percentage',async({page})=>{
  await setup(page);
  const now=Date.now();let stage='chord_analysis';
  await page.route('**/api/v1/jobs/slow',r=>r.fulfill({json:{id:'slow',status:stage,progress:55,message:'Recognizing chords',
    created_at:new Date(now-185000).toISOString(),updated_at:new Date(now-65000).toISOString()}}));
  await page.goto('/?job=slow');
  const panel=page.getByRole('region',{name:'分析進度',exact:true});
  await expect(panel).toContainText('辨認和弦');
  await expect(panel).toContainText(/本階段已經過 1 分/);
  await expect(panel).toContainText(/總共已經過 3 分/);
  await expect(panel).not.toContainText('55%');
  await expect(panel.getByRole('progressbar')).not.toHaveAttribute('value');
  await page.reload();await expect(panel).toContainText(/本階段已經過 1 分/);
  stage='queued';await expect(panel).toContainText('等待分析名額');
  await expect(panel).toContainText(/已等待 3 分/);
});


// PBI-02: choose how far a fingering change reaches.
const scopeChord=(id:string,start:number,end:number,symbol:string,extra:any={})=>({id,start,end,symbol,shape_symbol:symbol,confidence:1,origin:'model',edited:false,voicing_id:null,available_voicings:[],...extra});
const scopeChords=[
  scopeChord('c1',0,2,'C'),scopeChord('c2',2,4,'C'),scopeChord('ce',4,5,'C/E'),
  scopeChord('c3',5,6,'C'),scopeChord('manual',6,7,'C',{origin:'user',edited:true,voicing_id:'C-mine'}),scopeChord('g',7,8,'G'),
];
const scopeSections=[{id:'verse',start:0,end:4,name:'主歌'},{id:'chorus',start:4,end:8,name:'副歌'}];

test('fingering scope plans same-name same-bass chords per scope and protects manual choices',()=>{
  expect(planFingeringScope(scopeChords,'c1','C-alt','single',scopeSections)).toMatchObject({targetIds:['c1'],skippedManualIds:[]});
  expect(planFingeringScope(scopeChords,'c1','C-alt','section',scopeSections)).toMatchObject({targetIds:['c1','c2'],skippedManualIds:[],section:{id:'verse'}});
  expect(planFingeringScope(scopeChords,'c3','C-alt','section',scopeSections)).toMatchObject({targetIds:['c3'],skippedManualIds:['manual'],section:{id:'chorus'}});
  expect(planFingeringScope(scopeChords,'c1','C-alt','song',scopeSections)).toMatchObject({targetIds:['c1','c2','c3'],skippedManualIds:['manual']});
  // The selected chord itself is an explicit choice even when it was manually set before.
  expect(planFingeringScope(scopeChords,'manual','C-alt','song',scopeSections).targetIds).toEqual(['c1','c2','c3','manual']);
  // A chord already using the chosen shape is neither changed nor reported as skipped.
  expect(planFingeringScope(scopeChords,'c1','C-mine','song',scopeSections)).toMatchObject({targetIds:['c1','c2','c3'],skippedManualIds:[]});
  // Slash bass is part of the identity: C/E never receives a C shape and vice versa.
  expect(planFingeringScope(scopeChords,'ce','CE-alt','song',scopeSections).targetIds).toEqual(['ce']);
  expect(()=>planFingeringScope(scopeChords,'c1','C-alt','section',null)).toThrow('段落');
  expect(()=>planFingeringScope(scopeChords,'missing','C-alt','song',null)).toThrow();
});

test('fingering plan application validates the shape and changes only planned chords',()=>{
  const shape={id:'C-alt',symbol:'C',shape_symbol:'C',frets:[null,3,5,5,5,3],fingers:[null,1,2,3,4,1],base_fret:3,capo:0,difficulty:3,tags:[]};
  const plan=planFingeringScope(scopeChords,'c1','C-alt','song',scopeSections);
  const next=applyFingeringPlan(scopeChords,plan,shape,[shape],0);
  expect(next.filter(c=>c.voicing_id==='C-alt').map(c=>c.id)).toEqual(['c1','c2','c3']);
  expect(next.find(c=>c.id==='c2')).toMatchObject({origin:'user',edited:true,available_voicings:[shape],start:2,end:4,symbol:'C'});
  expect(next.find(c=>c.id==='manual')).toEqual(scopeChords[4]);
  expect(next.find(c=>c.id==='ce')).toEqual(scopeChords[2]);
  expect(scopeChords[0].voicing_id).toBeNull();
  expect(()=>applyFingeringPlan(scopeChords,plan,{...shape,symbol:'C/E'},[shape],0)).toThrow('按法');
  expect(()=>applyFingeringPlan(scopeChords,plan,{...shape,capo:2},[shape],0)).toThrow('按法');
  expect(()=>applyFingeringPlan(scopeChords.filter(c=>c.id!=='c2'),plan,shape,[shape],0)).toThrow('重新');
});

test('structure sections are accepted only for the same source and a complete timeline',()=>{
  const source={duration:8,source_start:0};
  const result=(sections:any[],extra:any={})=>({document:{source,sections},source_matches:true,...extra});
  const song={duration_seconds:8,source_start_seconds:0};
  const good=[{id:'verse',start:0,end:4,display_label:'主歌'},{id:'chorus',start:4,end:8,display_label:'副歌'}];
  expect(parseStructureSections(result(good),song)).toEqual(scopeSections);
  expect(parseStructureSections(result(good,{source_matches:false}),song)).toBeNull();
  expect(parseStructureSections(result(good),{...song,duration_seconds:9})).toBeNull();
  expect(parseStructureSections(result(good),{...song,source_start_seconds:3})).toBeNull();
  expect(parseStructureSections(result([good[0]]),song)).toBeNull();
  expect(parseStructureSections(result([good[0],{...good[1],start:4.5}]),song)).toBeNull();
  expect(parseStructureSections({document:null,source_matches:true},song)).toBeNull();
});

test('fingering scope applies to the chosen song section or whole song, keeps manual shapes, saves and undoes once',async({page})=>{
  const working={...score,chords:scopeChords};
  await page.route('**/api/v1/jobs/product-job/song-structure',r=>r.fulfill({json:{job_id:'product-job',version:3,source_matches:true,
    document:{schema_version:1,source:{job_id:'product-job',fingerprint:'f'.repeat(64),audio_sha256:'a'.repeat(64),duration:8,source_start:0},
      sections:[{id:'verse',start:0,end:4,label:'verse',display_label:'主歌'},{id:'chorus',start:4,end:8,label:'chorus',display_label:'副歌'}]}}}));
  await page.route('**/chord-voicings?*',r=>{const symbol=new URL(r.request().url()).searchParams.get('symbol')!;
    return r.fulfill({json:[{id:symbol+'-alt',symbol,shape_symbol:symbol,frets:[null,3,5,5,5,3],fingers:[null,1,2,3,4,1],base_fret:3,capo:0,difficulty:3,tags:[]}]});});
  await setup(page,working);
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'scoped'}});});
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true}).click();
  await page.getByRole('button',{name:'調整時間與指型',exact:true}).click();
  const scope=page.getByRole('radiogroup',{name:'按法套用範圍'});
  await expect(scope.getByRole('radio',{name:/只改這一次/})).toBeChecked();
  await expect(scope.getByRole('radio',{name:/目前段落「主歌」.*2 個/})).toBeVisible();
  await expect(scope.getByRole('radio',{name:/全曲同名同低音 C.*3 個.*保留 1 個手動指定/})).toBeVisible();
  await scope.getByRole('radio',{name:/全曲同名同低音/}).check();
  await page.locator('.voicing-card').first().click();
  await expect(page.getByRole('status',{name:'按法套用結果'})).toContainText('已套用到 3 個和弦，保留 1 個手動指定的按法');
  await expect.poll(()=>saved?.score?.chords.filter((c:any)=>c.voicing_id==='C-alt').map((c:any)=>c.id)).toEqual(['c1','c2','c3']);
  expect(saved.score.chords.find((c:any)=>c.id==='manual').voicing_id).toBe('C-mine');
  expect(saved.score.chords.find((c:any)=>c.id==='ce').voicing_id).toBeNull();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect.poll(()=>saved?.score?.chords.filter((c:any)=>c.voicing_id==='C-alt').length).toBe(0);
  await scope.getByRole('radio',{name:/目前段落「主歌」/}).check();
  await page.locator('.voicing-card').first().click();
  await expect(page.getByRole('status',{name:'按法套用結果'})).toContainText('已套用到 2 個和弦');
  await expect.poll(()=>saved?.score?.chords.filter((c:any)=>c.voicing_id==='C-alt').map((c:any)=>c.id)).toEqual(['c1','c2']);
});

test('fingering scope without a usable song structure offers only single and whole-song choices',async({page})=>{
  await page.route('**/api/v1/jobs/product-job/song-structure',r=>r.fulfill({status:404,json:{detail:'none'}}));
  await page.route('**/chord-voicings?*',r=>r.fulfill({json:[{id:'C-alt',symbol:'C',shape_symbol:'C',frets:[null,3,5,5,5,3],fingers:[null,1,2,3,4,1],base_fret:3,capo:0,difficulty:3,tags:[]}]}));
  await setup(page,{...score,chords:scopeChords});
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true}).click();
  await page.getByRole('button',{name:'調整時間與指型',exact:true}).click();
  const scope=page.getByRole('radiogroup',{name:'按法套用範圍'});
  await expect(scope.getByRole('radio')).toHaveCount(2);
  await expect(page.locator('.fingering-scope')).toContainText('尚未整理歌曲結構');
  await page.locator('.voicing-card').first().click();
  await expect(page.getByRole('status',{name:'按法套用結果'})).toContainText('已套用到 1 個和弦');
});

test('voicing panel is shown in Traditional Chinese with no English leftovers',async({page})=>{
  await page.route('**/api/v1/jobs/product-job/song-structure',r=>r.fulfill({status:404,json:{detail:'none'}}));
  await page.route('**/chord-voicings?*',r=>r.fulfill({json:[{id:'C-alt',symbol:'C',shape_symbol:'C',frets:[null,3,5,5,5,3],fingers:[null,1,2,3,4,1],base_fret:3,capo:0,difficulty:3.5,tags:[]}]}));
  await setup(page,{...score,chords:scopeChords});
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true}).click();
  await page.getByRole('button',{name:'調整時間與指型',exact:true}).click();
  const panel=page.locator('.voicing-panel');
  await expect(panel.getByRole('heading',{name:'按法選項',exact:true})).toBeVisible();
  const card=panel.locator('.voicing-card').first();
  await expect(card).toContainText('品格：x 3 5 5 5 3');
  await expect(card).toContainText('起始第 3 格 · 難度 3.5/5');
  await card.click();
  await expect(card.getByText('使用中',{exact:true})).toBeVisible();
  await expect(panel).not.toContainText(/Voicing options|Frets:|Position |Difficulty |Selected|No alternate/);
});

test('voicing panel explains in Chinese when no alternate shapes are loaded',async({page})=>{
  await page.route('**/api/v1/jobs/product-job/song-structure',r=>r.fulfill({status:404,json:{detail:'none'}}));
  await page.route('**/chord-voicings?*',r=>r.fulfill({json:[]}));
  await setup(page,{...score,chords:scopeChords});
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
  await page.getByRole('button',{name:'編輯 Bar 1 的 C',exact:true}).click();
  await page.getByRole('button',{name:'調整時間與指型',exact:true}).click();
  await expect(page.locator('.voicing-empty')).toHaveText('這個和弦還沒有載入其他按法。');
});

// PBI-01 slice: whole-song simplified chord candidate, previewed before adopting.
const richChords=[
  scopeChord('a',0,2,'Cmaj7'),scopeChord('b',2,4,'Am7'),scopeChord('c',4,6,'G7/B'),
  scopeChord('d',6,8,'Fadd9',{origin:'user',edited:true,voicing_id:'hand-picked'}),
];
function simplifiedPlan(original:any){
  const after:Record<string,string>={a:'C',b:'Am',c:'G'};
  return {level:'simple',kept_manual_ids:['d'],
    changed:Object.entries(after).map(([id,symbol])=>{const c=original.chords.find((x:any)=>x.id===id);return {id,start:c.start,end:c.end,before:c.symbol,after:symbol};}),
    score:{...original,chords:original.chords.map((c:any)=>after[c.id]?{...c,symbol:after[c.id],shape_symbol:after[c.id],source_symbol:after[c.id],voicing_id:null,available_voicings:[]}:c)}};
}
async function openSimplification(page:any){
  await page.getByText('練習與編輯',{exact:true}).click();
  return page.getByRole('group',{name:'和弦簡化候選'});
}

test('simplified chord candidate is previewed first, then adopted in one undoable change that keeps manual chords',async({page})=>{
  await setup(page,{...score,chords:richChords});
  let saved:any,request:any;
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'simplified'}});});
  await page.route('**/scores/chord-simplification',r=>{request=r.request().postDataJSON();return r.fulfill({json:simplifiedPlan(request.score)});});
  const group=await openSimplification(page);
  await group.getByRole('button',{name:'預覽：簡化為基本三和弦',exact:true}).click();
  await expect(group.getByRole('status')).toContainText('3 個和弦會改成較簡單的寫法，保留 1 個手動指定');
  expect(request.level).toBe('simple');
  expect(request.score.chords.map((c:any)=>c.symbol)).toEqual(['Cmaj7','Am7','G7/B','Fadd9']);
  await expect(group.getByRole('list',{name:'簡化前後對照'}).getByRole('listitem')).toHaveText(['Cmaj7 → C（1 次）','Am7 → Am（1 次）','G7/B → G（1 次）']);
  expect(saved).toBeUndefined();
  await group.getByRole('button',{name:'採用簡化',exact:true}).click();
  await expect(group.getByRole('status')).toContainText('已簡化 3 個和弦，保留 1 個手動指定；可按「復原」一次還原。');
  await expect.poll(()=>saved?.score?.chords.map((c:any)=>c.symbol)).toEqual(['C','Am','G','Fadd9']);
  expect(saved.score.chords.map((c:any)=>[c.id,c.start,c.end])).toEqual(richChords.map(c=>[c.id,c.start,c.end]));
  expect(saved.score.chords[3].voicing_id).toBe('hand-picked');
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect.poll(()=>saved?.score?.chords.map((c:any)=>c.symbol)).toEqual(['Cmaj7','Am7','G7/B','Fadd9']);
});

test('simplified chord candidate reports nothing to change, server errors and stale previews without touching the score',async({page})=>{
  await setup(page,{...score,chords:richChords});
  let saved:any,mode='none';
  await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'x'}});});
  await page.route('**/scores/chord-simplification',r=>{
    const body=r.request().postDataJSON();
    if(mode==='error')return r.fulfill({status:500,json:{detail:'boom'}});
    if(mode==='none')return r.fulfill({json:{level:body.level,kept_manual_ids:[],changed:[],score:body.score}});
    return r.fulfill({json:simplifiedPlan(body.score)});
  });
  const group=await openSimplification(page);
  await group.getByRole('button',{name:'預覽：簡化為基本三和弦',exact:true}).click();
  await expect(group.getByRole('status')).toContainText('目前沒有需要簡化的和弦');
  await expect(group.getByRole('button',{name:'採用簡化'})).toHaveCount(0);
  mode='error';
  await group.getByRole('button',{name:'預覽：簡化為基本三和弦',exact:true}).click();
  await expect(group.getByRole('alert')).toContainText('無法產生簡化候選，原譜沒有改變');
  mode='ok';
  await group.getByRole('button',{name:'預覽：簡化為基本三和弦',exact:true}).click();
  await expect(group.getByRole('button',{name:'採用簡化',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'每小節一下'}).click();
  await expect(group.getByRole('button',{name:'採用簡化'})).toHaveCount(0);
  await expect.poll(()=>saved?.score?.rhythm?.pattern_id).toBe('observed-downbeats-v1');
  expect(saved.score.chords.map((c:any)=>c.symbol)).toEqual(['Cmaj7','Am7','G7/B','Fadd9']);
});

// PBI-07a: confirm or set a constant beat grid, then read chords by bar.
import {applyConstantGrid, buildGridBeats, gridFromScore, gridSummary, scoreBeatSeconds, tapTempo, validateGrid} from '../src/constantBeatGrid';
test('constant beat grid numbers bar 1 from the first downbeat and keeps a short pickup',()=>{
  const at=(beats:any[])=>beats.map(b=>[+b.time.toFixed(3),b.beat,b.measure]);
  expect(at(buildGridBeats({bpm:120,beatsPerBar:4,anchor:1.3},5))).toEqual([[0.3,3,0],[0.8,4,0],[1.3,1,1],[1.8,2,1],[2.3,3,1],[2.8,4,1],[3.3,1,2],[3.8,2,2],[4.3,3,2],[4.8,4,2]]);
  // A first downbeat set late in the song still numbers bar 1 from the earliest downbeat, not from the anchor.
  expect(at(buildGridBeats({bpm:120,beatsPerBar:4,anchor:5},3.2)).slice(0,4)).toEqual([[0,3,0],[0.5,4,0],[1,1,1],[1.5,2,1]]);
  expect(at(buildGridBeats({bpm:60,beatsPerBar:3,anchor:0},4))).toEqual([[0,1,1],[1,2,1],[2,3,1],[3,1,2]]);
});
test('constant beat grid is read from a metered score and rejects bad input in Chinese',()=>{
  expect(gridFromScore(score as any)).toEqual({bpm:120,beatsPerBar:4,anchor:0});
  expect(gridFromScore({...score,analysis:{...score.analysis,timing_status:'unmetered',bpm:0,time_signature:''},beats:[]} as any)).toBeNull();
  expect(gridSummary({bpm:129.2,beatsPerBar:4,anchor:1.25})).toBe('♩=129.2・每拍 0.46 秒・4/4・第 1 小節從 1.25 秒開始');
  expect(validateGrid({bpm:10,beatsPerBar:4,anchor:0},8)).toBe('速度要在每分鐘 20–300 拍之間。');
  expect(validateGrid({bpm:120,beatsPerBar:0,anchor:0},8)).toBe('每小節拍數要是 1–12 的整數。');
  expect(validateGrid({bpm:120,beatsPerBar:4,anchor:9},8)).toBe('第一拍要在歌曲範圍內（0–8 秒）。');
  expect(validateGrid({bpm:120,beatsPerBar:4,anchor:0},8)).toBe('');
});
test('applying a constant grid makes an unmetered score metered without moving chords',()=>{
  const plain={...score,analysis:{...score.analysis,timing_status:'unmetered',bpm:0,time_signature:''},beats:[],
    chords:[{...score.chords[0],end:3.217},{...score.chords[0],id:'g',symbol:'G',start:3.217,end:8}]} as any;
  const frozen=JSON.stringify(plain);
  const next=applyConstantGrid(plain,{bpm:120,beatsPerBar:3,anchor:0.5});
  expect(JSON.stringify(plain)).toBe(frozen);
  expect(next.analysis).toMatchObject({timing_status:'metered',bpm:120,time_signature:'3/4'});
  expect(next.provenance.tempo_map_version).toBe('manual-constant-grid-v1');
  expect(next.provenance.parameters).toMatchObject({manual_grid_bpm:120,manual_grid_beats_per_bar:3,manual_grid_anchor:0.5});
  expect(next.chords).toEqual(plain.chords);
  expect(next.beats).toHaveLength(16);
  expect(readingBars(next).map(b=>[b.number,+b.start.toFixed(2)])).toEqual([[0,0],[1,0.5],[2,2],[3,3.5],[4,5],[5,6.5]]);
});
test('tap tempo needs four taps and ignores one stray tap',()=>{
  expect(tapTempo([0,0.5,1])).toBeNull();
  expect(tapTempo([0,0.5,1,1.5])).toBe(120);
  expect(tapTempo([10,10.46,10.93,11.39,11.6,12.32])).toBeCloseTo(130.4,0);
});

// PBI-15a: six beats in a bar are eighth notes; the saved tempo keeps counting quarter notes for exports.
test('a six-beat bar is written as 6/8 and every beat keeps its seconds',()=>{
  const grid={bpm:202,beatsPerBar:6,anchor:.313};
  expect(gridSummary(grid)).toBe('♪=202（♩.=67.33）・每拍 0.30 秒・6/8・第 1 小節從 0.31 秒開始');
  const next=applyConstantGrid(score as any,grid);
  expect(next.analysis).toMatchObject({time_signature:'6/8',bpm:101});
  expect(scoreBeatSeconds(next)).toBeCloseTo(60/202,9);
  expect(next.beats[1].time-next.beats[0].time).toBeCloseTo(60/202,5);
  expect(gridFromScore(next)).toEqual(grid);
  // Detected 6/8 without a grid set by hand is read back in beats too.
  expect(gridFromScore({...next,provenance:score.provenance} as any)).toMatchObject({beatsPerBar:6,bpm:202});
  expect(readingBars(next)[1].end-readingBars(next)[1].start).toBeCloseTo(6*60/202,4);
  // Songs saved as 6/4 before this change keep their own numbers.
  expect(scoreBeatSeconds({...next,analysis:{...next.analysis,time_signature:'6/4',bpm:202}})).toBeCloseTo(60/202,9);
  expect(scoreBeatSeconds(score as any)).toBeCloseTo(.5,9);
});

const plainTimeline={...score,analysis:{...score.analysis,timing_status:'unmetered',bpm:0,time_signature:''},beats:[],
  chords:[{...score.chords[0],end:3.217},{...score.chords[0],id:'g',symbol:'G',start:3.217,end:8}]};
async function countClicks(page:any){await page.addInitScript(()=>{const w=window as any;w.__osc=0;const o=AudioContext.prototype.createOscillator;AudioContext.prototype.createOscillator=function(){w.__osc++;return o.call(this);};});}
const gridPage=(page:any)=>page.getByRole('region',{name:'拍格設定',exact:true});
const metronome=(page:any)=>page.getByRole('group',{name:'節拍器播放列',exact:true});
test('a song without a beat grid gets one on the beat-grid page and switches to the bar view in one undoable step',async({page})=>{
  await setup(page,plainTimeline);
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'gridded'}});});
  const summary=page.getByRole('group',{name:'拍格',exact:true});
  await expect(summary).toContainText('尚未設定拍格');
  await summary.getByRole('button',{name:'設定拍格',exact:true}).click();
  await expect(gridPage(page)).toBeVisible();
  await expect(page.getByLabel('和弦時間表')).toHaveCount(0);
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await expect(page.getByLabel('和弦時間表')).toBeVisible();
  await page.waitForTimeout(1500);expect(saved).toBeUndefined();
  await summary.getByRole('button',{name:'設定拍格',exact:true}).click();
  const bar=metronome(page);
  await bar.getByLabel('速度（每分鐘拍數）').fill('120');
  await bar.getByLabel('第一拍（秒）').fill('0.5');
  await bar.getByRole('button',{name:'第一拍延後 0.01 秒',exact:true}).click();
  await bar.getByRole('button',{name:'第一拍提早 0.01 秒',exact:true}).click();
  await expect(gridPage(page).getByRole('status').first()).toContainText('♩=120・每拍 0.50 秒・4/4・第 1 小節從 0.50 秒開始');
  await expect.poll(()=>saved?.score?.analysis?.timing_status).toBe('metered');
  expect(saved.score.chords.map((c:any)=>[c.id,c.start,c.end])).toEqual([['c',0,3.217],['g',3.217,8]]);
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await expect(page.getByLabel('和弦譜')).toBeVisible();
  await expect(summary).toContainText('♩=120・每拍 0.50 秒・4/4・第 1 小節從 0.50 秒開始');
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByLabel('和弦時間表')).toBeVisible();
  await expect(summary).toContainText('尚未設定拍格');
});
// PBI-15b: the grid closest to the analysed beats is offered, heard first, and saved only when the player applies it.
const slowRock={bpm:202,beats_per_bar:6,anchor:.313,first_beat:'likely',beats_on_grid:767,beats_total:789,downbeats_on_grid:150,downbeats_total:159};
const offerGrid=(page:any,suggestion:any,extra:any={})=>page.route('**/api/v1/jobs/product-job/grid-suggestion',(r:any)=>r.fulfill({json:{job_id:'product-job',duration_seconds:8,source_start_seconds:0,reason:'steady_grid',suggestion,...extra}}));
test('a suggested 6/8 grid is heard without saving, applied on request, and undone in one step',async({page})=>{
  await countClicks(page);await offerGrid(page,slowRock);await setup(page,plainTimeline);
  await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({contentType:'audio/wav',body:sourceWav()}));
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'gridded'}});});
  const summary=page.getByRole('group',{name:'拍格',exact:true});
  await expect(summary).toContainText('有建議拍格：6/8・♪=202');
  await summary.getByRole('button',{name:'設定拍格',exact:true}).click();
  const offer=gridPage(page).getByRole('group',{name:'建議拍格',exact:true});
  await expect(offer).toContainText('♪=202（♩.=67.33）・每拍 0.30 秒・6/8・第 1 小節從 0.31 秒開始');
  await expect(offer).toContainText('789 個拍點有 767 個對得上');
  await expect(offer).not.toContainText('不確定');
  // The page's starting 120 BPM is nobody's choice, so nothing is claimed about how well it fits.
  await expect(page.getByLabel('小節對齊建議')).toHaveCount(0);
  await offer.getByRole('button',{name:'試聽建議',exact:true}).click();
  await expect(metronome(page).getByLabel('速度（每分鐘拍數）')).toHaveValue('202');
  await expect(metronome(page).getByRole('button',{name:'停止',exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>(window as any).__osc)).toBeGreaterThan(3);
  await page.waitForTimeout(1500);expect(saved).toBeUndefined();
  await offer.getByRole('button',{name:'套用建議',exact:true}).click();
  await expect(offer).toHaveCount(0);
  await expect.poll(()=>saved?.score?.analysis?.time_signature).toBe('6/8');
  expect(saved.score.analysis.bpm).toBe(101);
  expect(saved.score.chords.map((c:any)=>[c.id,c.start,c.end])).toEqual([['c',0,3.217],['g',3.217,8]]);
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await expect(page.getByLabel('和弦譜')).toBeVisible();
  await expect(summary).toContainText('♪=202（♩.=67.33）');
  const pulse=page.getByLabel('撥奏頻率');
  await expect(pulse.locator('option')).toHaveText(['沿用原刷奏','每小節一次','每小節兩次','每拍一次','每拍兩次']);
  await expect(pulse.locator('option[value=two]')).toHaveJSProperty('disabled',false);await expect(pulse.locator('option[value=half]')).toHaveJSProperty('disabled',true);
  for(const width of [390,1440]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByLabel('和弦時間表')).toBeVisible();
  await expect(summary).toContainText('有建議拍格');
});
test('an uncertain first beat is said out loud, and a mismatched or missing suggestion offers nothing',async({page})=>{
  await offerGrid(page,{...slowRock,bpm:122.03,beats_per_bar:4,first_beat:'unsure'});await setup(page,plainTimeline);
  const summary=page.getByRole('group',{name:'拍格',exact:true});
  await summary.getByRole('button',{name:'設定拍格',exact:true}).click();
  await expect(gridPage(page).getByRole('group',{name:'建議拍格',exact:true})).toContainText('第 1 拍是哪一拍不確定');
  for(const [suggestion,extra] of [[slowRock,{job_id:'other'}],[slowRock,{duration_seconds:9}],[{...slowRock,bpm:'202'},{}],[{...slowRock,anchor:99},{}],[null,{reason:'no_steady_grid'}]] as any[]){
    await offerGrid(page,suggestion,extra);const asked=page.waitForResponse('**/grid-suggestion');await page.reload();await asked;
    await expect(summary).toContainText('尚未設定拍格');await expect(summary).not.toContainText('建議');
  }
});
// PBI-15d: a grid set by hand is never replaced on its own, but it can be compared with the analysed beats.
const handSet={...score,provenance:{...score.provenance,tempo_map_version:'manual-constant-grid-v1',parameters:{...(score.provenance as any).parameters,manual_grid_bpm:120,manual_grid_beats_per_bar:4,manual_grid_anchor:0}}};
const fourBeats={bpm:120.01,beats_per_bar:4,anchor:.65,first_beat:'likely',beats_on_grid:403,beats_between:67,beats_total:478,off_ranges:[[0,2.4],[6,8]]};
test('a hand-set grid that misses the beats is compared by ear and replaced only on request',async({page})=>{
  await countClicks(page);await offerGrid(page,fourBeats);await setup(page,handSet);
  await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({contentType:'audio/wav',body:sourceWav()}));
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'gridded'}});});
  const summary=page.getByRole('group',{name:'拍格',exact:true});
  await expect(summary).toContainText('第 1 小節從 0.00 秒開始。另有建議拍格，可先試聽比較');
  await summary.getByRole('button',{name:'調整拍格',exact:true}).click();
  const offer=gridPage(page).getByRole('group',{name:'建議拍格',exact:true}),tempo=metronome(page).getByLabel('速度（每分鐘拍數）');
  await expect(offer).toContainText('你的拍格和建議的拍子最多差 0.15 秒');
  await expect(offer).toContainText('478 個拍點有 403 個對得上，另有 67 個剛好在兩拍正中間');
  await expect(offer).toContainText('0:00–0:02、0:06–0:08 的拍點對不上，請特別聽這幾段');
  const theirs=offer.getByRole('button',{name:'試聽建議',exact:true}),mine=offer.getByRole('button',{name:'試聽我的拍格',exact:true});
  await theirs.click();
  await expect(tempo).toHaveValue('120.01');await expect(theirs).toHaveAttribute('aria-pressed','true');await expect(mine).toHaveAttribute('aria-pressed','false');
  await expect(theirs).toHaveCSS('outline-style','solid');await expect(mine).toHaveCSS('outline-style','none');
  await expect.poll(()=>page.evaluate(()=>(window as any).__osc)).toBeGreaterThan(2);
  await mine.click();
  await expect(tempo).toHaveValue('120');await expect(mine).toHaveAttribute('aria-pressed','true');await expect(theirs).toHaveAttribute('aria-pressed','false');
  await expect(metronome(page).getByRole('button',{name:'停止',exact:true})).toBeVisible();
  await page.waitForTimeout(1500);expect(saved).toBeUndefined();
  for(const width of [390,1440]){await page.setViewportSize({width,height:900});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
  await offer.getByRole('button',{name:'套用建議',exact:true}).click();
  await expect(offer).toHaveCount(0);
  await expect.poll(()=>saved?.score?.provenance?.parameters?.manual_grid_anchor).toBe(.65);
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await expect(summary).not.toContainText('建議');
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(summary).toContainText('♩=120・每拍 0.50 秒・4/4・第 1 小節從 0.00 秒開始。另有建議拍格');
});
test('after a hand-set grid is replaced, the first-beat hint and the alignment use the analysed chord times',async({page})=>{
  const chord=(id:string,symbol:string,start:number,end:number)=>({...score.chords[0],id,symbol,start,end});
  // The working chords were aligned to the early grid; the analysis heard every change on beat 1 of the suggestion.
  const work=[chord('a','C',0,1),chord('b','G',1,3),chord('c','Am',3,5),chord('d','F',5,7),chord('e','C',7,8)];
  const chord_times={a:[0,1.66],b:[1.66,3.64],c:[3.64,5.66],d:[5.66,7.65],e:[7.65,8]};
  await offerGrid(page,{...fourBeats,bpm:120,anchor:1.65},{chord_times});await setup(page,{...handSet,chords:work});
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'gridded'}});});
  await page.getByRole('group',{name:'拍格',exact:true}).getByRole('button',{name:'調整拍格',exact:true}).click();
  const offer=gridPage(page).getByRole('group',{name:'建議拍格',exact:true});
  await expect(offer).toContainText('再到和弦譜按「預覽：和弦對齊小節」，讓和弦跟上新的拍子');
  await offer.getByRole('button',{name:'套用建議',exact:true}).click();
  await expect(gridPage(page).getByRole('note',{name:'小節對齊建議'})).toContainText('目前排法和換和弦位置一致：換和弦最常落在第 1 拍（4/4 次）');
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  const group=page.getByRole('group',{name:'和弦對齊小節',exact:true});
  await group.getByRole('button',{name:'預覽：和弦對齊小節',exact:true}).click();
  await expect(group.getByRole('status')).toContainText('和弦時間從原始分析重新算起');
  await group.getByRole('button',{name:'採用對齊',exact:true}).click();
  await expect.poll(()=>saved?.score?.chords.map((c:any)=>[c.id,c.start,c.end])).toEqual([['a',0,1.65],['b',1.65,3.65],['c',3.65,5.65],['d',5.65,7.65],['e',7.65,8]]);
});
test('a hand-set grid already on the beats is left alone, whatever beat it calls the first or however fast it counts',async({page})=>{
  await offerGrid(page,fourBeats);await setup(page,handSet);
  const summary=page.getByRole('group',{name:'拍格',exact:true});
  await expect(summary).toContainText('另有建議拍格');
  for(const same of [{anchor:.03},{anchor:1.5},{bpm:60,anchor:.5},{bpm:240,anchor:.25}]){
    await offerGrid(page,{...fourBeats,bpm:120,...same});const asked=page.waitForResponse('**/grid-suggestion');await page.reload();await asked;
    await expect(summary).toContainText('♩=120');await expect(summary).not.toContainText('建議');
  }
  for(const other of [{bpm:122,anchor:0},{bpm:80,anchor:0}]){
    await offerGrid(page,{...fourBeats,...other});await page.reload();
    await expect(summary).toContainText('另有建議拍格');
  }
});
test('the beat-grid page nudges tempo and first beat live, refuses bad input, and loops chosen seconds',async({page})=>{
  await setup(page);
  const summary=page.getByRole('group',{name:'拍格',exact:true});
  await expect(summary).toContainText('♩=120・每拍 0.50 秒・4/4・第 1 小節從 0.00 秒開始');
  await summary.getByRole('button',{name:'調整拍格',exact:true}).click();
  const bar=metronome(page);
  await expect(bar.getByLabel('速度（每分鐘拍數）')).toHaveValue('120');
  await bar.getByRole('button',{name:'速度 +1',exact:true}).click();
  await bar.getByRole('button',{name:'速度 +0.1',exact:true}).click();
  await bar.getByRole('button',{name:'速度 −0.01',exact:true}).click();
  await expect(bar.getByLabel('速度（每分鐘拍數）')).toHaveValue('121.09');
  await bar.getByRole('button',{name:'第一拍延後 0.05 秒',exact:true}).click();
  await expect(bar.getByLabel('第一拍（秒）')).toHaveValue('0.05');
  await bar.getByLabel('速度（每分鐘拍數）').fill('10');
  await expect(gridPage(page).getByRole('alert')).toHaveText('速度要在每分鐘 20–300 拍之間。');
  await bar.getByLabel('速度（每分鐘拍數）').fill('121.09');
  // PO 2026-12-18: the loop is chosen in seconds, because bars are not settled until the grid is.
  await expect(bar.getByText('循環 0:00–0:08',{exact:true})).toBeVisible();
  await bar.getByLabel('循環長度').selectOption('4');
  await expect(bar.getByText('循環 0:00–0:04',{exact:true})).toBeVisible();
  await bar.getByRole('button',{name:'下一段',exact:true}).click();
  await expect(bar.getByText('循環 0:04–0:08',{exact:true})).toBeVisible();
  // Changing the tempo does not move the loop.
  await bar.getByRole('button',{name:'速度 +1',exact:true}).click();
  await expect(bar.getByText('循環 0:04–0:08',{exact:true})).toBeVisible();
  await bar.getByRole('button',{name:'速度 −1',exact:true}).click();
  await bar.getByRole('button',{name:'上一段',exact:true}).click();
  await expect(bar.getByText('循環 0:00–0:04',{exact:true})).toBeVisible();
  // Volumes for the original and the clicks are on this page, shared with the chord score.
  await bar.getByLabel('節拍器音量').fill('0.5');await bar.getByLabel('原曲音量').fill('0.3');

  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await expect(summary).toContainText('♩=121.09');
  await summary.getByRole('button',{name:'調整拍格',exact:true}).click();
  await expect(metronome(page).getByLabel('節拍器音量')).toHaveValue('0.5');await expect(metronome(page).getByLabel('原曲音量')).toHaveValue('0.3');
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await expect(summary).toContainText('第 1 小節從 0.05 秒開始');
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(summary).toContainText('♩=120・每拍 0.50 秒・4/4・第 1 小節從 0.00 秒開始');
});
test('the metronome bar loops the original with clicks and re-schedules them as soon as the tempo changes',async({page})=>{
  await countClicks(page);
  await setup(page);
  await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({body:sourceWav(),contentType:'audio/wav'}));
  await page.getByRole('group',{name:'拍格',exact:true}).getByRole('button',{name:'調整拍格',exact:true}).click();
  const bar=metronome(page);
  await bar.getByRole('button',{name:'播放循環',exact:true}).click();
  await expect(bar.getByRole('button',{name:'停止',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect.poll(()=>page.evaluate(()=>(window as any).__osc)).toBeGreaterThan(0);
  const before=await page.evaluate(()=>(window as any).__osc);
  await bar.getByRole('button',{name:'速度 +1',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__osc)).toBeGreaterThan(before);
  await expect(bar.getByRole('button',{name:'停止',exact:true})).toBeVisible();
  await bar.getByRole('button',{name:'停止',exact:true}).click();
  await expect(bar.getByRole('button',{name:'播放循環',exact:true})).toBeVisible();
});
// PBI-07h (PO 2026-12-18): on a phone the timeline and the play / mark buttons are on screen together;
// a sticky bar with volumes and steps would cover the timeline, so it sits right below it instead.
test('on a phone the beat timeline and the play and mark buttons fit on one screen',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await setup(page);
  await page.getByRole('group',{name:'拍格',exact:true}).getByRole('button',{name:'調整拍格',exact:true}).click();
  const bar=metronome(page),line=page.getByRole('group',{name:'拍點時間軸',exact:true});
  await line.evaluate(e=>e.scrollIntoView({block:'start'}));
  await expect(line.getByLabel('拍點時間軸畫面')).toBeInViewport({ratio:1});
  for(const name of ['播放循環','標記拍點'])await expect(bar.getByRole('button',{name,exact:true})).toBeInViewport({ratio:1});
  const box=(await bar.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(390);
  for(const name of ['速度 +1','第一拍延後 0.01 秒','設為目前位置']){const b=bar.getByRole('button',{name,exact:true});await b.scrollIntoViewIfNeeded();await expect(b).toBeInViewport();}
});
import {gridClicks} from '../src/constantBeatGrid';
test('grid clicks cover only the listened range and accent each bar start',()=>{
  const beats=buildGridBeats({bpm:120,beatsPerBar:4,anchor:0.5},8);
  expect(gridClicks(beats,1.9,3.6)).toEqual([{time:2,downbeat:false},{time:2.5,downbeat:true},{time:3,downbeat:false},{time:3.5,downbeat:false}]);
  expect(gridClicks([],0,8)).toEqual([]);
});
test('following playback scrolls once per chord change and lets the player scroll back up meanwhile',async({page})=>{
  const many={...plainTimeline,song:{...plainTimeline.song,duration_seconds:60},chords:Array.from({length:6},(_,i)=>({...score.chords[0],id:`c${i}`,symbol:i%2?'G':'C',start:i*10,end:i*10+10}))};
  await setup(page,many);
  await page.setViewportSize({width:390,height:500});
  await page.route('**/scores/playback/manifest',r=>r.fulfill({json:{revision:'r',duration_seconds:60,bpm:0,time_signature:'',events:[]}}));
  await page.getByLabel('播放聲音').selectOption('guitar');
  await page.getByRole('button',{name:'播放',exact:true}).click();
  await expect(page.getByRole('button',{name:'暫停',exact:true})).toBeVisible();
  await page.waitForTimeout(500);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.waitForTimeout(800);
  expect(await page.evaluate(()=>scrollY)).toBe(0);
  await page.getByRole('button',{name:'暫停',exact:true}).click();
});

// PBI-07b: chords re-allocated around bars (bar > half bar > beat), shown as beat slots.
import {planBarAlignment} from '../src/barAlignment';
const looseChords=[
  {...score.chords[0],id:'a',symbol:'C',start:.05,end:1.93},
  {...score.chords[0],id:'b',symbol:'G',start:1.93,end:3.1},
  {...score.chords[0],id:'c',symbol:'Am',start:3.1,end:3.4},
  {...score.chords[0],id:'d',symbol:'Dm',start:3.4,end:3.6},
  {...score.chords[0],id:'e',symbol:'Em',start:3.6,end:5.95},
  {...score.chords[0],id:'f',symbol:'F',start:6.3,end:8,origin:'user'},
];
test('bar alignment snaps chord boundaries to bar, half bar or beat and folds chords shorter than a beat',()=>{
  const loose={...score,chords:looseChords} as any,frozen=JSON.stringify(loose);
  const plan=planBarAlignment(loose);
  expect(JSON.stringify(loose)).toBe(frozen);
  if('error' in plan)throw new Error(plan.error);
  expect(plan.score.chords.map((c:any)=>[c.id,c.symbol,c.start,c.end])).toEqual([['a','C',0,2],['b','G',2,3],['c','Am',3,3.5],['e','Em',3.5,6],['f','F',6.3,8]]);
  expect(plan.moved.map(m=>m.id)).toEqual(['a','b','c','e']);
  expect(plan.folded.map(m=>m.symbol)).toEqual(['Dm']);
  expect(plan.keptManual).toBe(1);
  expect(plan.maxShiftBeats).toBeCloseTo(0.2,5);
  const again=planBarAlignment(plan.score);
  if('error' in again)throw new Error(again.error);
  expect(again.moved).toEqual([]);expect(again.folded).toEqual([]);
});
// PBI-15e: chords aligned to a wrong grid keep its error; the analysed times are the way back.
import {analysedTimes} from '../src/barAlignment';
test('alignment starts again from the analysed times, and leaves chords set by hand alone',()=>{
  const chord=(id:string,start:number,end:number,extra={})=>({...score.chords[0],id,symbol:id,start,end,...extra});
  // Aligned to a grid 0.3 s early: every boundary is off, and re-aligning those times lands a beat too soon.
  const chords=[chord('a',0,1.7),chord('b',1.7,3.7),chord('c',3.7,5.7),chord('m',5.7,6.6,{origin:'user'}),chord('d',6.6,8)];
  const times:any={a:[0,2.05],b:[2.1,3.98],c:[3.98,5.4],d:[6.9,8],folded:[2.05,2.1]};
  const moved={...score,chords} as any,frozen=JSON.stringify(moved);
  expect(analysedTimes(moved,times).chords.map((c:any)=>[c.id,c.start,c.end])).toEqual([['a',0,2.1],['b',2.1,3.98],['c',3.98,5.7],['m',5.7,6.6],['d',6.6,8]]);
  const plan=planBarAlignment(moved,times);if('error' in plan)throw new Error(plan.error);
  expect(plan.score.chords.map((c:any)=>[c.id,c.start,c.end])).toEqual([['a',0,2],['b',2,4],['c',4,5.7],['m',5.7,6.6],['d',6.6,8]]);
  expect(plan.fromAnalysis).toBe(true);expect(plan.moved.map(m=>m.before)).toEqual([[0,1.7],[1.7,3.7],[3.7,5.7]]);
  expect(JSON.stringify(moved)).toBe(frozen);
  const again=planBarAlignment(plan.score,times);if('error' in again)throw new Error(again.error);
  expect(again.moved).toEqual([]);
  // Unknown ids, no times, or times that would cross each other: the working times stay.
  for(const other of [undefined,{},{b:[2.1,3.98]},{a:[0,5],b:[5,3],c:[3,4]}] as any[])expect(analysedTimes(moved,other)).toBe(moved);
});
test('bar alignment needs a beat grid first',()=>{
  expect(planBarAlignment(plainTimeline as any)).toEqual({error:'請先設定拍格，再對齊和弦。'});
});
test('chords are previewed against bars, adopted in one undoable change, and drawn as beat slots',async({page})=>{
  await setup(page,{...score,chords:looseChords});
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'aligned'}});});
  const group=page.getByRole('group',{name:'和弦對齊小節',exact:true});
  await group.getByRole('button',{name:'預覽：和弦對齊小節',exact:true}).click();
  await expect(group.getByRole('status')).toHaveText('4 個和弦會對齊到拍子，最多移動 0.2 拍；1 個短於一拍的和弦會併入前後（Dm）；保留 1 個手動指定。和弦名稱不變，按「採用對齊」才會改。');
  expect(saved).toBeUndefined();
  await group.getByRole('button',{name:'採用對齊',exact:true}).click();
  await expect(group.getByRole('status')).toHaveText('已對齊 4 個和弦；可按「復原」一次還原。');
  await expect.poll(()=>saved?.score?.chords.map((c:any)=>[c.id,c.start,c.end])).toEqual([['a',0,2],['b',2,3],['c',3,3.5],['e',3.5,6],['f',6.3,8]]);
  const bar2=page.getByLabel('Bar 2',{exact:true});
  await expect(bar2.locator('.measure-beat')).toHaveCount(4);
  await expect(bar2.locator('button[data-chord-id]')).toHaveText(['G','Am','Em']);
  expect(await bar2.locator('button[data-chord-id]').evaluateAll(els=>els.map(e=>(e as HTMLElement).dataset.beats))).toEqual(['2','1','1']);
  const bar3=page.getByLabel('Bar 3',{exact:true});
  expect(await bar3.locator('button[data-chord-id]').evaluateAll(els=>els.map(e=>[(e as HTMLElement).dataset.beats,e.textContent]))).toEqual([['4','Em —']]);
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect.poll(()=>saved?.score?.chords.map((c:any)=>c.start)).toEqual(looseChords.map(c=>c.start));
});

// PBI-08a/08b → PBI-09a: bar lyrics and jianpu live in the working score, keyed by bar number,
// so they stay on their bar when the beat grid changes (PO 2026-12-18). Song notes stay as a backup.
import {barNoteFor, setBarNote, migrateBarNotes} from '../src/barNotes';
import {barBeatCount} from '../src/barLyrics';
test('bar notes are kept by bar number in the score, share one entry per bar and go when emptied',()=>{
  let s:any=score;
  s=setBarNote(s,3,'lyric','第三小節');
  s=setBarNote(s,1,'lyric','  小手拉大手 ');
  s=setBarNote(s,1,'notation',"  5 6   1' - ");
  expect(s.bar_notes).toEqual([{bar:1,lyric:'小手拉大手',notation:"5 6 1' -"},{bar:3,lyric:'第三小節',notation:''}]);
  expect(barNoteFor(s,1)).toMatchObject({lyric:'小手拉大手'});
  s=setBarNote(s,1,'lyric','');
  expect(barNoteFor(s,1)).toMatchObject({lyric:'',notation:"5 6 1' -"});
  s=setBarNote(s,1,'notation','');
  expect(barNoteFor(s,1)).toBeUndefined();
  expect(s.bar_notes).toHaveLength(1);
  expect(score.bar_notes).toBeUndefined();
  // Bar numbers, not seconds: a new grid keeps every note on its bar.
  const moved=applyConstantGrid(s,{bpm:100,beatsPerBar:4,anchor:.3});
  expect(barNoteFor(moved,3)).toMatchObject({lyric:'第三小節'});
});
test('song-note lines on one bar move into the score once; other lines and the song notes stay as they are',()=>{
  const bars=readingBars(score as any),positions=fullNotePositions(score as any,bars);
  const at=(id:string,time:number,end:number|null,grid_id:string,extra={})=>({id,lyric:'',notation:'',start:null,end:null,...extra,
    anchor:{time,end,source_start_seconds:0,duration_seconds:8,kind:'metered',grid_id}});
  const doc={source:'',lines:[
    at('exact',positions[1].start,positions[1].end,positions[1].grid_id,{lyric:'第二小節',notation:'1 2 3 4'}),
    at('old-grid',positions[2].start+.07,positions[2].end+.07,'old-grid',{lyric:'舊拍格'}),
    at('long',0,6,positions[0].grid_id,{lyric:'跨三小節'}),
    at('point',1,null,positions[0].grid_id,{lyric:'一個點'}),
  ]};
  const before=JSON.stringify(doc);
  const moved=migrateBarNotes(score as any,doc as any,positions)!;
  expect(moved.bar_notes).toEqual([
    {bar:bars[1].number,lyric:'第二小節',notation:'1 2 3 4',from_line:'exact'},
    {bar:bars[2].number,lyric:'舊拍格',notation:'',from_line:'old-grid'}]);
  expect(JSON.stringify(doc)).toBe(before);
  // Nothing new to move, or already moved: no change.
  expect(migrateBarNotes(moved,doc as any,positions)).toBeNull();
  expect(migrateBarNotes(score as any,{source:'',lines:[]} as any,positions)).toBeNull();
  // A bar the user already wrote in the score is never overwritten.
  const own=setBarNote(score as any,bars[1].number,'lyric','我的');
  expect(barNoteFor(migrateBarNotes(own,doc as any,positions)!,bars[1].number)).toMatchObject({lyric:'我的'});
  expect(barBeatCount(score as any,positions[1])).toBe(4);
});
async function barNotesSetup(page:any,lines:any[]=[]){
  let sheet={...emptySheet(),document:{source:'',lines}},sheetPuts=0;const saves:any[]=[];
  await page.route('**/lyric-worksheet',(r:any)=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});sheetPuts++;const body=r.request().postDataJSON();sheet={...sheet,document:body.document,version:sheet.version+1};return r.fulfill({json:sheet});});
  await setup(page);
  await page.route('**/revisions',(r:any)=>{saves.push(r.request().postDataJSON());return r.fulfill({json:{revision_id:`rev-${saves.length}`}});});
  return {saves,puts:()=>sheetPuts};
}
test('a bar takes lyrics in place and saves them into the working score: Enter keeps, Esc cancels, empty removes, undo works',async({page})=>{
  const {saves,puts}=await barNotesSetup(page);
  const bar2=page.getByLabel('Bar 2',{exact:true});
  await bar2.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).fill('小手拉大手');
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).press('Enter');
  await expect(bar2.getByRole('button',{name:'編輯 Bar 2 歌詞：小手拉大手',exact:true})).toBeVisible();
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:2,lyric:'小手拉大手',notation:''}]);
  await bar2.getByRole('button',{name:'編輯 Bar 2 歌詞：小手拉大手',exact:true}).click();
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).fill('不要這個');
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).press('Escape');
  await expect(bar2.getByRole('button',{name:'編輯 Bar 2 歌詞：小手拉大手',exact:true})).toBeVisible();
  await bar2.getByRole('button',{name:'編輯 Bar 2 歌詞：小手拉大手',exact:true}).click();
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).fill('');
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).press('Enter');
  await expect(bar2.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true})).toBeVisible();
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([]);
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(bar2.getByRole('button',{name:'編輯 Bar 2 歌詞：小手拉大手',exact:true})).toBeVisible();
  expect(puts()).toBe(0);
});
test('a bar takes jianpu in place with a live beat count, a key row for symbols, and refuses an overfull bar',async({page})=>{
  const {saves,puts}=await barNotesSetup(page);
  const bar2=page.getByLabel('Bar 2',{exact:true}),input=bar2.getByRole('textbox',{name:'Bar 2 簡譜',exact:true});
  await bar2.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  await input.fill("5 6 1'");
  await expect(bar2.getByLabel('Bar 2 拍數',{exact:true})).toHaveText('已填 3／4 拍');
  await bar2.getByRole('button',{name:'加入 -（延長一拍）',exact:true}).click();
  await expect(input).toHaveValue("5 6 1' -");
  await expect(bar2.getByLabel('Bar 2 拍數',{exact:true})).toHaveText('已填 4／4 拍');
  await input.press('Enter');
  const shown=bar2.getByRole('button',{name:"編輯 Bar 2 簡譜：5 6 1' -",exact:true});
  await expect(shown).toBeVisible();
  await expect(shown.locator('.jianpu-note')).toHaveCount(3);
  expect(await shown.locator('.jianpu-note').evaluateAll(n=>n.map(e=>(e as HTMLElement).dataset.beats))).toEqual(['1','1','2']);
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:2,lyric:'',notation:"5 6 1' -"}]);
  await shown.click();
  await input.fill('1 2 3 4 5');
  await expect(bar2.getByRole('alert')).toHaveText('這小節是 4 拍，目前填了 5 拍，多了 1 拍。');
  await expect(bar2.getByRole('button',{name:'完成',exact:true})).toBeDisabled();
  await input.press('Enter');
  await expect(input).toBeVisible();
  await input.press('Escape');
  await expect(shown).toBeVisible();
  await shown.click();await input.fill('');await bar2.getByRole('button',{name:'完成',exact:true}).click();
  await expect(bar2.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true})).toBeVisible();
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([]);
  expect(puts()).toBe(0);
});
test('bar lyrics written in song notes before move into the score on open, show once, and stay on their bar when the grid changes',async({page})=>{
  const bars=readingBars(score as any),positions=fullNotePositions(score as any,bars);
  const line={id:'kept',lyric:'舊的歌詞',notation:'1 2 3 4',start:null,end:null,anchor:{time:positions[1].start,end:positions[1].end,source_start_seconds:0,duration_seconds:8,kind:'metered',grid_id:'from-an-older-grid'}};
  const {saves,puts}=await barNotesSetup(page,[line]);
  const bar2=page.getByLabel('Bar 2',{exact:true});
  await expect(bar2.getByRole('button',{name:'編輯 Bar 2 歌詞：舊的歌詞',exact:true})).toBeVisible();
  await expect(bar2.getByRole('button',{name:'編輯 Bar 2 簡譜：1 2 3 4',exact:true})).toBeVisible();
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:2,lyric:'舊的歌詞',notation:'1 2 3 4',from_line:'kept'}]);
  await expect(page.locator('.located-song-note[data-note-id="kept"]')).toHaveCount(0);
  // Change the first beat on the beat-grid page; the lyric stays on bar 2.
  await page.getByRole('group',{name:'拍格'}).getByRole('button').click();
  await page.getByRole('button',{name:'第一拍延後 0.05 秒',exact:true}).click();
  await page.getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await expect(page.getByLabel('Bar 2',{exact:true}).getByRole('button',{name:'編輯 Bar 2 歌詞：舊的歌詞',exact:true})).toBeVisible();
  await expect.poll(()=>saves.at(-1)?.score?.provenance?.parameters?.manual_grid_anchor).toBeGreaterThan(0);
  expect(saves.at(-1).score.bar_notes).toEqual([{bar:2,lyric:'舊的歌詞',notation:'1 2 3 4',from_line:'kept'}]);
  await expect(page.locator('.located-song-note[data-note-id="kept"]')).toHaveCount(0);
  expect(puts()).toBe(0);
});

// PBI-08b: jianpu melody per bar with note lengths in beats (stored as the bar line's notation).
import {parseJianpuBar} from '../src/jianpu';
test('jianpu bar text becomes notes with beat lengths, octaves and accidentals',()=>{
  const bar=parseJianpuBar("5 6 1' -",4);
  expect(bar.notes.map(n=>[n.degree,n.octave,n.start,n.beats])).toEqual([[5,0,0,1],[6,0,1,1],[1,1,2,2]]);
  expect(bar).toMatchObject({total:4,error:''});
  const quick=parseJianpuBar('3_ 2_ #4__ b7,__ 0 5. 1_',4);
  expect(quick.notes.map(n=>[n.degree,n.octave,n.accidental,n.start,n.beats])).toEqual([[3,0,'',0,.5],[2,0,'',.5,.5],[4,0,'#',1,.25],[7,-1,'b',1.25,.25],[0,0,'',1.5,1],[5,0,'',2.5,1.5],[1,0,'',4,.5]]);
  expect(quick).toMatchObject({total:4.5,error:'這小節是 4 拍，目前填了 4½ 拍，多了 ½ 拍。'});
  expect(parseJianpuBar('1 2 x',4).error).toBe('看不懂「x」：用 1–7 表示音、0 休止、- 延長一拍、_ 半拍、__ ¼ 拍、. 附點、\' 高八度、, 低八度、(1_ 2_ 3_) 三連音。');
  expect(parseJianpuBar('',4)).toMatchObject({notes:[],total:0,error:''});
  expect(parseJianpuBar('1 2 3',4).total).toBe(3);
});
// PBI-09b step 1: saved song sections move into the working score by bar number (PO 2026-12-18: follow bar numbers like lyrics).
import {sectionsFromStructure, sectionTimes} from '../src/scoreSections';
const structureDoc=(cuts:Array<[number,number,string]>)=>({schema_version:1,source:{job_id:'product-job',fingerprint:'a'.repeat(64),audio_sha256:'b'.repeat(64),duration:8,source_start:0},candidate_sha256:null,
  sections:cuts.map(([start,end,label],i)=>({id:`s${i}`,start,end,label,display_label:label==='verse'?'主歌':label==='chorus'?'副歌':'前奏',name_review_status:'user_confirmed',boundary_review_status:'user_confirmed',model_sections:[],note:''}))});
test('song sections become bar-numbered sections of the score, snapping to the nearest bar line and noting how far',()=>{
  const bars=readingBars(score as any);
  const next=sectionsFromStructure(score as any,structureDoc([[0,4.1,'intro'],[4.1,8,'verse']]) as any,3)!;
  expect(next.sections).toEqual([
    {id:'s0',label:'intro',display_label:'前奏',from_bar:bars[0].number,snap_seconds:0},
    {id:'s1',label:'verse',display_label:'主歌',from_bar:bars[2].number,snap_seconds:-.1}]);
  expect(next.sections_from).toEqual({structure_version:3});
  // Same structure version again: nothing to do.
  expect(sectionsFromStructure(next,structureDoc([[0,4.1,'intro'],[4.1,8,'verse']]) as any,3)).toBeNull();
  // Two cuts on one bar line: the later one moves to the next bar so no section disappears.
  const tight=sectionsFromStructure(score as any,structureDoc([[0,4,'intro'],[4,4.3,'verse'],[4.3,8,'chorus']]) as any,4)!;
  expect(tight.sections!.map(s=>s.from_bar)).toEqual([bars[0].number,bars[2].number,bars[3].number]);
  // Seconds come back from the current grid; a new grid keeps every section on its bars.
  expect(sectionTimes(next).map(s=>[s.id,s.start,s.end])).toEqual([['s0',0,4],['s1',4,8]]);
  const moved=applyConstantGrid(next,{bpm:120,beatsPerBar:4,anchor:.5});
  const times=sectionTimes(moved);
  expect(times[1].start).toBeCloseTo(4.5,6);expect(times[1].end).toBe(8);expect(times[0].start).toBe(0);
  expect(moved.sections).toEqual(next.sections);
});
test('opening a song copies its saved sections into the working score once; the structure data is not written',async({page})=>{
  let structureWrites=0;
  await page.route('**/api/v1/jobs/product-job/song-structure',(r:any)=>{if(r.request().method()!=='GET')structureWrites++;return r.fulfill({json:{job_id:'product-job',version:2,updated_at:null,document:structureDoc([[0,4,'intro'],[4,8,'chorus']]),current_source:null,source_matches:true,source_error:null}});});
  const {saves}=await barNotesSetup(page);
  await expect.poll(()=>saves.at(-1)?.score?.sections?.map((s:any)=>[s.label,s.from_bar])).toEqual([['intro',1],['chorus',3]]);
  expect(saves.at(-1).score.sections_from).toEqual({structure_version:2});
  const count=saves.length;await page.waitForTimeout(2500);expect(saves.length).toBe(count);
  expect(structureWrites).toBe(0);
});

// PBI-09c step 1: root decisions move into the working score in seconds (PO 2026-12-18: roots follow the original's time).
import {rootsFromPractice} from '../src/scoreRoots';
const rootDoc=(segments:any[])=>({schema_version:2,grid:{bpm:120,beats:4,anchor:0},source:{job_id:'product-job',fingerprint:'a'.repeat(64),duration:8,source_start:0},segments});
const seg=(id:string,start:number,end:number,root:number|null,status:string,original_root:number|null=null)=>({id,start,end,root,status,original_root});
test('root decisions become seconds in the score; pending parts are left out',()=>{
  const doc=rootDoc([seg('grid-0',0,2,null,'pending',0),seg('grid-1',2,4,4,'confirmed',4),seg('grid-2',4,6,null,'unsure',7),seg('grid-3',6,8,null,'pending')]);
  const next=rootsFromPractice(score as any,doc as any,5)!;
  expect(next.roots).toEqual([seg('grid-1',2,4,4,'confirmed',4),seg('grid-2',4,6,null,'unsure',7)]);
  expect(next.roots_from).toEqual({root_version:5});
  expect(rootsFromPractice(next,doc as any,5)).toBeNull();
  // Nothing decided yet and nothing in the score: no write.
  expect(rootsFromPractice(score as any,rootDoc([seg('grid-0',0,8,null,'pending')]) as any,1)).toBeNull();
  // A different recording or length is not copied.
  expect(rootsFromPractice(score as any,{...doc,source:{...doc.source,duration:9}} as any,6)).toBeNull();
  // Decisions undone in the root page leave the score too.
  expect(rootsFromPractice(next,rootDoc([seg('grid-0',0,8,null,'pending')]) as any,6)!.roots).toEqual([]);
});
test('opening a song copies its root decisions into the working score; the root data is not written',async({page})=>{
  let rootWrites=0;
  await page.route('**/api/v1/jobs/product-job/root-practice',(r:any)=>{if(r.request().method()!=='GET')rootWrites++;return r.fulfill({json:{job_id:'product-job',version:3,updated_at:null,document:rootDoc([seg('grid-0',0,2,0,'confirmed',0),seg('grid-1',2,4,null,'pending'),seg('grid-2',4,6,null,'pending'),seg('grid-3',6,8,null,'pending')])}});});
  const {saves}=await barNotesSetup(page);
  await expect.poll(()=>saves.at(-1)?.score?.roots).toEqual([seg('grid-0',0,2,0,'confirmed',0)]);
  expect(saves.at(-1).score.roots_from).toEqual({root_version:3});
  const count=saves.length;await page.waitForTimeout(2500);expect(saves.length).toBe(count);
  expect(rootWrites).toBe(0);
});

// PBI-07h: mark beats on a timeline by ear and eye; the marks give the tempo and first beat (PO 2026-12-18).
import {energyEnvelope,gridFromMarks} from '../src/beatMarks';
test('beat marks give tempo and first beat; the first mark is the bar\'s first beat',()=>{
  const even=gridFromMarks([1,1.6,2.2,2.8],4,8)!;
  expect(even.grid.bpm).toBeCloseTo(100,6);expect(even.grid.anchor).toBeCloseTo(1,6);expect(even.grid.beatsPerBar).toBe(4);
  expect(even.errorMs).toBeCloseTo(0,6);
  // A missed beat and hand jitter still give the pulse.
  const rough=gridFromMarks([.51,1,1.49,2.52,3,3.49],4,8)!;
  expect(rough.grid.bpm).toBeGreaterThan(119);expect(rough.grid.bpm).toBeLessThan(121);
  expect(rough.grid.anchor).toBeCloseTo(.5,1);expect(rough.errorMs).toBeLessThan(20);
  // Marks from a second pass of the loop land on the same beats.
  const twice=gridFromMarks([1,1.6,2.2,2.8,1.01,1.59,2.21],4,8)!;
  expect(twice.grid.bpm).toBeCloseTo(100,0);expect(twice.grid.anchor).toBeCloseTo(1,1);
  expect(gridFromMarks([1,1.5,2],4,8)).toBeNull();
});
test('the timeline\'s sound picture follows the low end, where the kick drum and bass are',()=>{
  const rate=11025,ch=new Float32Array(rate*2);
  // 0–1 s: a 60 Hz thump; 1–2 s: a 2 kHz tone of the same strength.
  for(let i=0;i<rate;i++)ch[i]=Math.sin(2*Math.PI*60*i/rate);
  for(let i=rate;i<2*rate;i++)ch[i]=Math.sin(2*Math.PI*2000*i/rate);
  const env=energyEnvelope([ch],rate,0,0,2,2);
  expect(env[0]).toBeCloseTo(1,6);expect(env[1]).toBeLessThan(.15);
});
test('the beat-grid timeline takes marks by click or button, previews the fitted grid and applies it with undo',async({page})=>{
  await setup(page);
  const summary=page.getByRole('group',{name:'拍格',exact:true});
  await summary.getByRole('button',{name:'調整拍格',exact:true}).click();
  const line=page.getByRole('group',{name:'拍點時間軸',exact:true});
  await expect(line).toBeVisible();
  // The current grid (120 bpm from 0 s) is drawn over the 8-second loop: 16 beats, 4 of them bar starts.
  await expect(line.locator('.beat-line')).toHaveCount(16);await expect(line.locator('.beat-line.down')).toHaveCount(4);
  const area=line.getByLabel('拍點時間軸畫面'),box=(await area.boundingBox())!;
  for(const t of [1,1.6,2.2,2.8,3.4])await area.click({position:{x:t/8*box.width,y:box.height/2}});
  await expect(line.getByRole('button',{name:/^拍點 /})).toHaveCount(5);
  // A click on a mark removes it.
  await line.getByRole('button',{name:/^拍點 0:03\.4/}).click();
  await expect(line.getByRole('button',{name:/^拍點 /})).toHaveCount(4);
  await line.getByRole('button',{name:'用標記對齊拍格',exact:true}).click();
  // Clicks land on whole pixels, so the fit is within a few milliseconds of 100 bpm from 1 s.
  const preview=await line.getByRole('status').innerText(),m=preview.match(/預覽：♩=([\d.]+)・第一拍 ([\d.]+) 秒/)!;
  expect(Math.abs(Number(m[1])-100)).toBeLessThan(.6);expect(Math.abs(Number(m[2])-1)).toBeLessThan(.02);
  await line.getByRole('button',{name:'套用',exact:true}).click();
  expect(Math.abs(Number(await metronome(page).getByLabel('速度（每分鐘拍數）').inputValue())-100)).toBeLessThan(.6);
  expect(Math.abs(Number(await metronome(page).getByLabel('第一拍（秒）').inputValue())-1)).toBeLessThan(.02);
  await line.getByRole('button',{name:'清除標記',exact:true}).click();
  await expect(line.getByRole('button',{name:/^拍點 /})).toHaveCount(0);
  // The mark button puts a mark at the playhead.
  await metronome(page).getByRole('button',{name:'標記拍點',exact:true}).click();
  await expect(line.getByRole('button',{name:/^拍點 0:00\.0/})).toHaveCount(1);
  // Space marks a beat even right after pressing play, without stopping the loop.
  await metronome(page).getByRole('button',{name:'播放循環',exact:true}).click();
  await expect(metronome(page).getByRole('button',{name:'停止',exact:true})).toBeVisible();
  await page.keyboard.press('Space');
  await expect(line.getByRole('button',{name:/^拍點 /})).toHaveCount(2);
  await expect(metronome(page).getByRole('button',{name:'停止',exact:true})).toBeVisible();
  await metronome(page).getByRole('button',{name:'停止',exact:true}).click();
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await expect(summary).toContainText(`♩=${m[1]}・`);
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(summary).toContainText('♩=120・每拍 0.50 秒・4/4・第 1 小節從 0.00 秒開始');
});

// PBI-07e: a separate beat-grid page with a looping metronome bar; changes take effect everywhere.
import {nudgeGrid, gridBarAt, gridBarWindow} from '../src/constantBeatGrid';
test('grid nudges stay in range, keep fine tempo precision, and windows follow bar numbers',()=>{
  const g={bpm:120,beatsPerBar:4,anchor:0.5};
  expect(nudgeGrid(g,{bpm:.01},60)).toEqual({...g,bpm:120.01});
  expect(nudgeGrid(g,{bpm:-1000},60).bpm).toBe(20);
  expect(nudgeGrid(g,{bpm:1000},60).bpm).toBe(300);
  expect(nudgeGrid(g,{anchor:-.01},60)).toEqual({...g,anchor:.49});
  expect(nudgeGrid(g,{anchor:-5},60).anchor).toBe(0);
  expect(nudgeGrid(g,{anchor:100},60).anchor).toBe(59.999);
  expect(gridBarAt(g,0.4)).toBe(0);
  expect(gridBarAt(g,0.5)).toBe(1);
  expect(gridBarAt(g,4.6)).toBe(3);
  expect(gridBarWindow(g,3,4,60)).toEqual({start:4.5,end:12.5});
  expect(gridBarWindow(g,28,4,60)).toEqual({start:54.5,end:60});
  expect(gridBarWindow(g,0,2,60)).toEqual({start:0,end:2.5});
  const fine={bpm:117.37,beatsPerBar:3,anchor:1.234};
  expect(gridFromScore(applyConstantGrid(score as any,fine))).toEqual(fine);
  expect(gridSummary(fine)).toContain('♩=117.37');
});

// PBI-09-0: opening a song shows its current working score from the server, on any device.
test('opening a song loads the server working score instead of the original analysis',async({page})=>{
  const edited={...score,chords:score.chords.map((c:any,i:number)=>i===0?{...c,symbol:'Am',edited:true,origin:'user'}:c),provenance:{...score.provenance,parameters:{...score.provenance.parameters,analysis_source_job_id:'product-job'}}};
  let asked=0;
  await page.route('**/jobs/product-job/working-score',r=>{asked++;return r.fulfill({json:{job_id:'product-job',revision_id:'phone-rev',score:edited}});});
  await setup(page);
  expect(asked).toBeGreaterThan(0);
  await expect(page.getByLabel('Bar 1',{exact:true}).locator('button[data-chord-id]').first()).toContainText('Am');
  await page.getByText('版本歷史與還原',{exact:true}).click();
  await expect(page.getByLabel('Current working version')).toContainText('已保存');
});

// PBI-10d (PO 2026-12-21): the chord sheet follows the song structure. A confirmed "開頭" section is skipped from the bar that
// holds its end (the whole bar stays, so a pickup is never cut); an unconfirmed one is only suggested. Bar phase is suggested
// from where the chord changes land, and the player moves bar lines a whole beat at a time by ear.
import {structureOpening,openingRange,hideOpening} from '../src/songOpening';
import {barPhaseSuggestion,shiftBeats} from '../src/barPhase';
const openingDoc=(end:number,status='user_confirmed')=>({...structureDoc([[0,end,'start'],[end,8,'intro']]),
  sections:structureDoc([[0,end,'start'],[end,8,'intro']]).sections.map((s:any,i:number)=>i===0?{...s,display_label:'開頭',name_review_status:status}:s)});
const structureSnapshot=(doc:any,extra:any={})=>({job_id:'product-job',version:7,updated_at:null,document:doc,current_source:null,source_matches:true,source_error:null,...extra});
test('PBI-10d the structure opening gives a song start on the bar holding its end',()=>{
  expect(structureOpening(openingDoc(2.3) as any)).toEqual({end:2.3,display_label:'開頭',confirmed:true});
  expect(structureOpening(openingDoc(2.3,'unreviewed') as any)?.confirmed).toBe(false);
  expect(structureOpening(structureDoc([[0,4,'intro'],[4,8,'chorus']]) as any)).toBeNull();
  // Bars are 0–2, 2–4, 4–6, 6–8: 2.3 s is inside the 2–4 bar, so that whole bar stays.
  expect(openingRange(score as any,2.3)).toEqual({start:2,end:8});
  expect(openingRange(score as any,4)).toEqual({start:4,end:8});
  expect(openingRange(score as any,1.7)).toBeNull();
  const hidden=hideOpening(score as any,structureSnapshot(openingDoc(2.3)) as any)!;
  expect(hidden.song_range).toEqual({start:2,end:8});
  expect(hidden.chords).toEqual(score.chords);
  // Nothing is written when the player already chose a start (also "show all"), when unconfirmed, or for another recording.
  expect(hideOpening({...score,song_range:{start:0,end:8}} as any,structureSnapshot(openingDoc(2.3)) as any)).toBeNull();
  expect(hideOpening(score as any,structureSnapshot(openingDoc(2.3,'unreviewed')) as any)).toBeNull();
  expect(hideOpening(score as any,structureSnapshot(openingDoc(2.3),{source_matches:false}) as any)).toBeNull();
});
test('PBI-10d a confirmed opening is hidden on open, sections are named on the sheet, and show-all is remembered',async({page})=>{
  await page.route('**/api/v1/jobs/product-job/song-structure',(r:any)=>r.fulfill({json:structureSnapshot(openingDoc(2.3))}));
  const {saves}=await barNotesSetup(page);
  await expect.poll(()=>saves.at(-1)?.score?.song_range).toEqual({start:2,end:8});
  const note=page.getByRole('note',{name:'歌曲起點'});
  await expect(note).toContainText('依歌曲結構隱藏「開頭」');
  await expect(page.getByRole('button',{name:'從 Bar 1 播放',exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Bar 2',{exact:true}).getByLabel('段落',{exact:true})).toHaveText('前奏');
  await page.getByText('練習與編輯',{exact:true}).click();
  await expect(page.getByLabel('歌曲從哪一小節開始',{exact:true}).locator('optgroup[label="段落"] option')).toHaveText(['Bar 1 · 開頭','Bar 2 · 前奏']);
  await note.getByRole('button',{name:'顯示全部',exact:true}).click();
  await expect.poll(()=>saves.at(-1).score.song_range).toEqual({start:0,end:8});
  await expect(page.getByRole('button',{name:'從 Bar 1 播放',exact:true})).toBeVisible();
  const count=saves.length;await page.waitForTimeout(2000);expect(saves.length).toBe(count);
  await expect(page.getByRole('button',{name:'從 Bar 1 播放',exact:true})).toBeVisible();
  await expect(page.getByRole('note',{name:'歌曲開頭建議'})).toHaveCount(0);
  await page.getByLabel('歌曲從哪一小節開始',{exact:true}).selectOption({label:'Bar 2 · 前奏'});
  await expect.poll(()=>saves.at(-1).score.song_range).toEqual({start:2,end:8});
});
test('PBI-10d an unconfirmed opening is only suggested; one tap hides it',async({page})=>{
  await page.route('**/api/v1/jobs/product-job/song-structure',(r:any)=>r.fulfill({json:structureSnapshot(openingDoc(2.3,'unreviewed'))}));
  const {saves}=await barNotesSetup(page);
  const hint=page.getByRole('note',{name:'歌曲開頭建議'});
  await expect(hint).toContainText('0–2.3 秒');
  await page.waitForTimeout(1500);expect(saves.some(s=>s.score?.song_range)).toBe(false);
  await hint.getByRole('button',{name:'隱藏開頭',exact:true}).click();
  await expect.poll(()=>saves.at(-1)?.score?.song_range).toEqual({start:2,end:8});
  await expect(hint).toHaveCount(0);
});
test('PBI-10d bar phase is suggested from chord changes and moves a whole beat at a time',()=>{
  const grid={bpm:120,beatsPerBar:4,anchor:0};
  // Changes at 1, 3, 5, 7 s are all on the third beat of this grid.
  const chords=[[0,1,'C'],[1,3,'G'],[3,5,'C'],[5,7,'G'],[7,8,'C']].map(([start,end,symbol],i)=>({...score.chords[0],id:`k${i}`,start,end,symbol}));
  const s={...score,chords} as any;
  expect(barPhaseSuggestion(s,grid)).toEqual({counts:[0,0,4,0],total:4,best:2,clear:true});
  expect(barPhaseSuggestion(s,shiftBeats(grid,2,8))?.best).toBe(0);
  expect(barPhaseSuggestion({...score} as any,grid)).toBeNull();
  expect(shiftBeats(grid,1,8).anchor).toBe(.5);
  expect(shiftBeats(grid,-1,8).anchor).toBe(1.5);
  expect(shiftBeats({...grid,anchor:1.5},1,8).anchor).toBe(0);
});
test('PBI-10d the beat-grid page offers the suggested phase and whole-beat moves, all undoable',async({page})=>{
  const chords=[[0,1,'C'],[1,3,'G'],[3,5,'C'],[5,7,'G'],[7,8,'C']].map(([start,end,symbol],i)=>({...score.chords[0],id:`k${i}`,start,end,symbol}));
  await setup(page,{...score,chords});
  const summary=page.getByRole('group',{name:'拍格',exact:true});
  await summary.getByRole('button',{name:'調整拍格',exact:true}).click();
  const hint=gridPage(page).getByRole('note',{name:'小節對齊建議'});
  await expect(hint).toContainText('換和弦最常落在目前的第 3 拍（4/4 次，第 1 拍 0 次）');
  await hint.getByRole('button',{name:'試聽：把第 3 拍當第 1 拍',exact:true}).click();
  await expect(gridPage(page).getByRole('status').first()).toContainText('第 1 小節從 1.00 秒開始');
  await expect(hint).toContainText('目前排法和換和弦位置一致');
  await gridPage(page).getByRole('button',{name:'小節線延後一拍',exact:true}).click();
  await expect(gridPage(page).getByRole('status').first()).toContainText('第 1 小節從 1.50 秒開始');
  await gridPage(page).getByRole('button',{name:'小節線提早一拍',exact:true}).click();
  await gridPage(page).getByRole('button',{name:'小節線提早一拍',exact:true}).click();
  await expect(gridPage(page).getByRole('status').first()).toContainText('第 1 小節從 0.50 秒開始');
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();
  await page.getByText('練習與編輯',{exact:true}).click();
  await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(summary).toContainText('第 1 小節從 0.00 秒開始');
});

// PBI-08c (PO 2026-12-21: "現在好像連二分之一拍都沒辦法填"; needs triplets; lyrics do not line up with the notes).
// A phone's Chinese keyboard types full-width symbols; triplets are written (1_ 2_ 3_); each lyric syllable sits under its note.
import {normalizeJianpu} from '../src/jianpu';
import {alignLyric} from '../src/jianpuLyrics';
test('PBI-08c full-width input from a Chinese keyboard is read as jianpu',()=>{
  expect(normalizeJianpu('５＿　６＿ １＇ －，（１）')).toBe("5_ 6_ 1' -,(1)");
  const bar=parseJianpuBar('５＿ ６＿ １ － ３',4);
  expect(bar).toMatchObject({total:4,error:''});
  expect(bar.notes.map(n=>n.beats)).toEqual([.5,.5,2,1]);
});
test('PBI-08c triplets share the time of two: (1_ 2_ 3_) is one beat',()=>{
  const bar=parseJianpuBar('(1_ 2_ 3_) 5 6 -',4);
  expect(bar.error).toBe('');expect(bar.total).toBeCloseTo(4,9);
  expect(bar.notes.slice(0,3).map(n=>[n.degree,+n.beats.toFixed(4),n.tuplet])).toEqual([[1,.3333,true],[2,.3333,true],[3,.3333,true]]);
  expect(bar.notes[3].start).toBeCloseTo(1,9);
  expect(parseJianpuBar('( 1_ 2_ 3_ ) 4 5 6',4)).toMatchObject({error:''});
  expect(parseJianpuBar('(1 2 3) 5 6',4).total).toBeCloseTo(4,9);
  expect(parseJianpuBar('(1_ 2_) 3',4).error).toBe('三連音的括號裡要放 3 個音，或一長一短 2 個音（例：(1_ 2_ 3_)、(1 2_)）。');
  expect(parseJianpuBar('(1_ 2_ 3_ 4',4).error).toBe('三連音少了「)」。');
});
test('PBI-08c lyric syllables line up with sung notes; rests and held beats take none; - keeps a syllable going',()=>{
  const notes=parseJianpuBar('1 2 0 3_ 4_ 5',4).notes;
  expect(alignLyric('我愛你，啊',notes)).toEqual({syllables:['我','愛',null,'你','啊',null],extra:0,missing:1});
  expect(alignLyric('我愛你 - 啊',notes).syllables).toEqual(['我','愛',null,'你','–','啊']);
  expect(alignLyric('I love you so much',notes)).toEqual({syllables:['I','love',null,'you','so','much'],extra:0,missing:0});
  expect(alignLyric('一二三四五六七',notes)).toMatchObject({extra:2,missing:0});
  expect(alignLyric('',notes)).toMatchObject({syllables:[null,null,null,null,null,null],extra:0,missing:0});
});
test('PBI-08c a bar takes full-width jianpu with a triplet and shows its lyric under the notes',async({page})=>{
  const {saves}=await barNotesSetup(page);
  const bar2=page.getByLabel('Bar 2',{exact:true}),input=bar2.getByRole('textbox',{name:'Bar 2 簡譜',exact:true});
  await bar2.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  await input.fill('１＿ ２＿');
  await expect(input).toHaveValue('1_ 2_');
  await bar2.getByRole('button',{name:'加入 (（三連音開始）',exact:true}).click();
  await input.press('End');await input.pressSequentially('3_ 4_ 5_');
  await bar2.getByRole('button',{name:'加入 )（三連音結束）',exact:true}).click();
  await input.pressSequentially(' 6 -');
  await expect(input).toHaveValue('1_ 2_ (3_ 4_ 5_) 6 -');
  await expect(bar2.getByLabel('Bar 2 拍數',{exact:true})).toHaveText('已填 4／4 拍');
  await input.press('Enter');
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:2,lyric:'',notation:'1_ 2_ (3_ 4_ 5_) 6 -'}]);
  const shown=bar2.getByRole('button',{name:'編輯 Bar 2 簡譜：1_ 2_ (3_ 4_ 5_) 6 -',exact:true});
  await expect(shown.locator('.jianpu-tuplet')).toHaveText('3');
  await bar2.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).fill('小手拉大手啊');
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).press('Enter');
  await expect(shown.locator('.jianpu-lyric')).toHaveText(['小','手','拉','大','手','啊']);
  await bar2.getByRole('button',{name:'編輯 Bar 2 歌詞：小手拉大手啊',exact:true}).click();
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).fill('小手拉大手啊啊');
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).press('Enter');
  await expect(bar2.getByRole('note',{name:'Bar 2 歌詞對齊',exact:true})).toHaveText('歌詞比音符多 1 字：一字一音，拖長音在歌詞打 -');
});

// PBI-12a: fill lyrics bar after bar without leaving the keyboard: hear this bar, keep it, go on to the next.
async function lyricFlowSetup(page:any){
  const kept=await barNotesSetup(page);
  await page.route('**/api/v1/jobs/product-job/audio',(r:any)=>r.fulfill({body:sourceWav(),contentType:'audio/wav'}));
  await page.route('**/scores/playback/manifest',(r:any)=>r.fulfill({json:{revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[]}}));
  const lyric=(n:number)=>page.getByRole('textbox',{name:`Bar ${n} 歌詞`,exact:true});
  return {...kept,lyric};
}
test('PBI-12a Enter keeps the lyric and opens the next bar; the last bar just closes',async({page})=>{
  const {saves,lyric}=await lyricFlowSetup(page);
  await page.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  await lyric(2).fill('小手拉大手');await lyric(2).press('Enter');
  await expect(lyric(2)).toHaveCount(0);await expect(lyric(3)).toBeFocused();
  await lyric(3).fill('一起郊遊');await page.getByRole('button',{name:'存好，到下一小節',exact:true}).click();
  await expect(lyric(4)).toBeFocused();
  await expect(page.getByRole('button',{name:'存好，到下一小節',exact:true})).toHaveCount(0);
  await lyric(4).fill('今天');await lyric(4).press('Enter');
  await expect(page.locator('.bar-lyric-input')).toHaveCount(0);
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes?.map((n:any)=>[n.bar,n.lyric])).toEqual([[2,'小手拉大手'],[3,'一起郊遊'],[4,'今天']]);
});
test('PBI-12a Enter that confirms Chinese input does not save or move on',async({page})=>{
  const {lyric}=await lyricFlowSetup(page);
  await page.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  await lyric(2).fill('小手');
  await lyric(2).dispatchEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true});
  await lyric(2).dispatchEvent('keydown',{key:'Enter',keyCode:229,bubbles:true,cancelable:true});
  await expect(lyric(2)).toHaveValue('小手');await expect(lyric(3)).toHaveCount(0);
});
test('BUG-NEXTKEY-01 the next key goes on when the phone turned Shift on by itself for a capital letter',async({page})=>{
  const {saves,lyric}=await lyricFlowSetup(page);
  // Safari on an iPhone: at the start of a sentence every key says Shift, though nobody pressed it.
  const phoneNext={key:'Enter',keyCode:13,shiftKey:true,bubbles:true,cancelable:true};
  await page.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  await lyric(2).fill('la la');await lyric(2).dispatchEvent('keydown',phoneNext);
  await expect(lyric(3)).toBeFocused();await expect(page.locator('.playback-status')).not.toContainText('播放中');
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes?.map((n:any)=>[n.bar,n.lyric])).toEqual([[2,'la la']]);
  await lyric(3).press('Escape');await page.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  const tune=page.getByRole('textbox',{name:'Bar 2 簡譜',exact:true});await tune.fill('5 5 5 5');await tune.dispatchEvent('keydown',phoneNext);
  await expect(page.getByRole('textbox',{name:'Bar 3 簡譜',exact:true})).toBeFocused();await expect(page.locator('.playback-status')).not.toContainText('播放中');
});
test('PBI-12a the bar can be replayed while typing: original only, this bar only, text and focus stay',async({page})=>{
  const {lyric}=await lyricFlowSetup(page);
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  await lyric(2).fill('小手');
  const replay=page.getByRole('button',{name:'重聽 Bar 2',exact:true});
  for(const button of [replay,page.getByRole('button',{name:'存好，到下一小節',exact:true})])expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await replay.click();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [23]\./);
  await expect(lyric(2)).toBeFocused();await expect(lyric(2)).toHaveValue('小手');
  // Stops by itself at the end of the bar.
  await expect(page.locator('.playback-status')).toContainText('已暫停',{timeout:6000});
  await expect(page.getByLabel('播放聲音',{exact:true})).toHaveValue('mix');
  await lyric(2).press('Shift+Enter');
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [23]\./);
  await expect(lyric(2)).toHaveValue('小手');
  // Once listening, moving on plays the next bar too.
  await lyric(2).press('Enter');await expect(lyric(3)).toBeFocused();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [45]\./);
  await lyric(3).press('Escape');await expect(page.locator('.bar-lyric-input')).toHaveCount(0);
});
test('PBI-12a tabbing to the replay button keeps the editor; leaving it saves',async({page})=>{
  const {lyric}=await lyricFlowSetup(page);
  await page.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  await lyric(2).fill('小手');await lyric(2).press('Tab');
  await expect(page.getByRole('button',{name:'重聽 Bar 2',exact:true})).toBeFocused();await expect(lyric(2)).toHaveValue('小手');
  await page.getByLabel('播放聲音',{exact:true}).focus();
  await expect(page.getByRole('button',{name:'編輯 Bar 2 歌詞：小手',exact:true})).toBeVisible();
});

// PBI-12b: what a chord does in this song, from fixed theory rules on the estimated key.
import {chordInsight, chordMove} from '../src/chordInsight';
test('PBI-12b chord roles follow the key; quality must fit before a role is claimed',()=>{
  const role=(s:string,t='C',m='major')=>chordInsight(s,t,m)?.role;
  expect(['C','Dm7','Em','F','G7','Am','Bdim','Bm7b5'].map(s=>role(s))).toEqual(['home','away','bridge','away','tension','home','tension','tension']);
  expect(['Am','Bm7b5','C','Dm','E7','Em','F','G'].map(s=>role(s,'A','minor'))).toEqual(['home','away','bridge','away','tension','tension','away','tension']);
  // The same shape changes role with the key.
  expect([role('G','G'),role('G','C'),role('G','D')]).toEqual(['home','tension','away']);
  // Outside the key: a dominant pointing at a chord of the key, a chord borrowed from the parallel minor, or no claim.
  expect(chordInsight('D7','C','major')).toMatchObject({role:'outside',roman:'II7',target:'G'});
  expect(chordInsight('C7','C','major')).toMatchObject({role:'outside',target:'F'});
  expect(chordInsight('E','C','major')).toMatchObject({role:'outside',target:'Am'});
  expect(chordInsight('Fm','C','major')).toMatchObject({role:'outside',borrowed:true});
  expect(chordInsight('Bb','C','major')).toMatchObject({role:'outside',borrowed:true});
  expect(chordInsight('F#m','C','major')).toMatchObject({role:'outside',borrowed:false,target:null});
  expect(chordInsight('N.C.','C','major')).toBeNull();expect(chordInsight('C','C','dorian')).toBeNull();
});
test('PBI-12b chord moves name the step and shared notes',()=>{
  expect(chordMove('G7','C','C','major')).toMatchObject({kind:'resolve',shared:['G']});
  expect(chordMove('G','Am','C','major')).toMatchObject({kind:'deceptive',shared:[]});
  expect(chordMove('F','C','C','major')).toMatchObject({kind:'plagal',shared:['C']});
  expect(chordMove('Am','Dm','C','major')).toMatchObject({kind:'fifth',shared:['A']});
  expect(chordMove('C','Am','C','major')).toMatchObject({kind:'shared',shared:['C','E']});
  expect(chordMove('F','G','C','major')).toMatchObject({kind:'step',shared:[]});
  expect(chordMove('C','C','C','major')).toBeNull();expect(chordMove('C','N.C.','C','major')).toBeNull();
});
test('PBI-12b the guide is off by default, shows degrees and follows the chord; it never edits the score',async({page})=>{
  const working={...score,chords:[['c','C',0,2],['f','F',2,4],['g','G7',4,6],['x','C',6,8]].map(([id,symbol,start,end])=>({...score.chords[0],id,symbol,start,end}))};
  let writes=0;await setup(page,working);await page.route('**/revisions',r=>{writes++;return r.fulfill({json:{revision_id:'unexpected'}});});
  await page.route('**/scores/playback/manifest',r=>r.fulfill({json:{revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[]}}));
  await expect(page.locator('.chord-degree')).toHaveCount(0);await expect(page.getByLabel('看懂這個和弦',{exact:true})).toHaveCount(0);
  const toggle=page.getByRole('button',{name:'看懂和弦',exact:true});await expect(toggle).toHaveAttribute('aria-pressed','false');
  await toggle.click();
  await expect(page.locator('.chord-degree')).toHaveText(['I','IV','V7','I']);
  const guide=page.getByLabel('看懂這個和弦',{exact:true});
  await page.getByLabel('播放聲音',{exact:true}).selectOption('guitar');
  await page.getByRole('button',{name:'播放 Bar 3 的 G7',exact:true}).click();
  await expect(guide).toContainText('G7');await expect(guide).toContainText('V7');await expect(guide).toContainText('緊張');await expect(guide).toContainText('下一個 C');
  await page.getByRole('button',{name:'暫停',exact:true}).click();
  await guide.getByText('組成音與說明',{exact:true}).click();
  await expect(guide).toContainText('G（1）、B（3）、D（5）、F（♭7）');await expect(guide).toContainText('C 大調是和弦推估，尚未確認');
  for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);}
  await page.waitForTimeout(1400);expect(writes).toBe(0);
  await page.reload();await expect(page.getByRole('button',{name:'看懂和弦',exact:true})).toHaveAttribute('aria-pressed','true');
});

// PBI-12c: automatic accessibility check of the new controls on a phone-sized sheet.
import AxeBuilder from '@axe-core/playwright';
test('PBI-12c the chord guide and lyric editor pass the accessibility rules on a phone',async({page})=>{
  await page.setViewportSize({width:390,height:844});await barNotesSetup(page);
  await page.getByRole('button',{name:'看懂和弦',exact:true}).click();
  await page.getByText('組成音與說明',{exact:true}).click();
  await page.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  const {violations}=await new AxeBuilder({page}).include('.chord-guide').include('.bar-lyric-editor').include('.measure-chords').withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();
  expect(violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target).join(', ')}`)).toEqual([]);
  // The pinned transport must not cover the line being typed.
  await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
  const input=page.getByRole('textbox',{name:'Bar 2 歌詞',exact:true});await input.scrollIntoViewIfNeeded();
  expect(await input.evaluate(el=>{const r=el.getBoundingClientRect();return r.top<0||document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===el;})).toBe(true);
  if(process.env.GUITARSCRIBE_SHOT)await page.screenshot({path:process.env.GUITARSCRIBE_SHOT});
});

// PBI-13a (PO 2026-12-22: finds the pitches, but note lengths are hard to judge): tap the rhythm, get the lengths.
import {tapsToSlots, writeRhythm, pitchesOf} from '../src/jianpuRhythm';
test('PBI-13a taps become grid positions: a steady reaction delay is removed, uneven beats are followed',()=>{
  const beats=[2,2.5,3,3.5],end=4;
  expect(tapsToSlots([2.01,2.52,2.74,3.01],beats,end,.5)).toMatchObject({slots:[0,1,1.5,2],grid:.5});
  // Everyone taps a little late; the whole row is late by the same amount.
  expect(tapsToSlots([2.09,2.59,2.84,3.6],beats,end,.5).slots).toEqual([0,1,1.5,3]);
  // An early first tap still belongs to beat 1; taps in the lead-in bar and after the bar do not count.
  expect(tapsToSlots([1.2,1.95,3,3.99],beats,end,.5).slots).toEqual([0,2]);
  // Two taps inside one half beat need quarter beats.
  expect(tapsToSlots([2,2.1,2.5,3],beats,end,.5)).toMatchObject({slots:[0,.25,1,2],grid:.25});
  expect(tapsToSlots([2,3,5],[2,3,5,6],7,.5).slots).toEqual([0,1,2]);
  expect(tapsToSlots([],beats,end,.5).slots).toEqual([]);
});
test('PBI-13a the rhythm is written onto the typed pitches and always fills the bar',()=>{
  expect(pitchesOf("5_ 6 #1' - 0 (1_ 2_ 3_)")).toEqual(['5','6',"#1'",'1','2','3']);expect(pitchesOf('5 x')).toBeNull();
  expect(writeRhythm(['5','6',"1'"],[0,1,1.5],4)).toBe("5 6_ 1'. -");
  expect(writeRhythm(['5','6'],[1.5,2],4)).toBe('0 0_ 5_ 6 -');
  expect(writeRhythm(['5','6','7'],[0,.75,1],4)).toBe('5_. 6__ 7 - -');
  // Lengths plain jianpu cannot write as one note end in a short rest.
  expect(writeRhythm(['5','6'],[0,1.25],4)).toBe('5 0__ 6. - 0__');
  for(const slots of [[0,.25,1,2.75],[.5,1.25,3.5],[0,1.75]]){const bar=parseJianpuBar(writeRhythm(slots.map(()=>'5'),slots,4),4);
    expect(bar.error).toBe('');expect(bar.total).toBeCloseTo(4,9);expect(bar.notes.filter(n=>n.degree).map(n=>n.start)).toEqual(slots);}
});
async function melodyFlowSetup(page:any){
  const kept=await lyricFlowSetup(page);
  const input=(n:number)=>page.getByRole('textbox',{name:`Bar ${n} 簡譜`,exact:true});
  const tapAt=async(times:number[])=>{const pad=page.getByRole('button',{name:'每唱一個音點一下',exact:true});await expect(pad).toBeVisible();
    // Tap from inside the page, on the audio position the app shows, so a slow test machine does not blur the rhythm.
    await pad.evaluate((el:HTMLElement,targets:number[])=>new Promise<void>(done=>{let i=0;const tick=()=>{const now=Number((el as any).dataset.now);
      if(i<targets.length&&now>=targets[i]){el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));i++;}
      if(i<targets.length&&el.isConnected)requestAnimationFrame(tick);else done();};tick();}),times);};
  return {...kept,input,tapAt};
}
test('PBI-13a tapping along turns typed pitches into lengths; nothing is saved until the bar is kept',async({page})=>{
  const {saves,input,tapAt}=await melodyFlowSetup(page);await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  const bar2=page.getByLabel('Bar 2',{exact:true});
  await input(2).fill('5 6 1');
  await bar2.getByRole('button',{name:'拍節奏',exact:true}).click();
  // One bar of lead-in, then this bar (2–4 s).
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [01]\./);
  await expect(bar2.getByText(/預備/)).toBeVisible();
  await tapAt([2.02,2.52,3.02]);
  await expect(input(2)).toHaveValue('5 6 1 -',{timeout:8000});
  await expect(bar2.getByRole('status',{name:'拍節奏結果'})).toContainText('3 個音');
  expect(saves.some(s=>s.score?.bar_notes?.length)).toBe(false);
  await bar2.getByRole('button',{name:'整體延後半拍',exact:true}).click();await expect(input(2)).toHaveValue('0_ 5 6 1.');
  await bar2.getByRole('button',{name:'整體提早半拍',exact:true}).click();await expect(input(2)).toHaveValue('5 6 1 -');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await input(2).press('Enter');await expect(input(3)).toBeFocused();
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:2,lyric:'',notation:'5 6 1 -'}]);
});
test('PBI-13a a different number of taps and pitches is explained and can be applied after fixing the pitches',async({page})=>{
  const {input,tapAt}=await melodyFlowSetup(page);
  await page.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  const bar2=page.getByLabel('Bar 2',{exact:true}),result=bar2.getByRole('status',{name:'拍節奏結果'});
  await bar2.getByRole('button',{name:'拍節奏',exact:true}).click();await tapAt([2.02,3.02]);
  await expect(result).toContainText('拍到 2 個音（2、2 拍）',{timeout:8000});await expect(result).toContainText('還沒填音高');
  await expect(input(2)).toHaveValue('');
  await input(2).fill('5 6 7');await expect(result).toContainText('填了 3 個音高');
  await expect(bar2.getByRole('button',{name:'套用節奏',exact:true})).toHaveCount(0);
  await input(2).fill('5 6');await bar2.getByRole('button',{name:'套用節奏',exact:true}).click();
  await expect(input(2)).toHaveValue('5 - 6 -');
});
// PBI-13f (PO 2026-12-26: how to write triplets and every length?): the table in the editor is checked by the parser itself.
import {LENGTH_TABLE, WRITING_MISTAKES} from '../src/lengthGuide';
test('PBI-13f every way of writing in the length table reads as the beats it states',()=>{
  expect(LENGTH_TABLE.map(s=>s.title)).toEqual(['一個音的拍長','湊滿 1 拍','湊滿 2 拍','三連音','填滿 4 拍的例子']);
  for(const {title,rows} of LENGTH_TABLE)for(const {write,beats} of rows){
    const bar=parseJianpuBar(write,4);
    expect(bar.error,`${title}：${write}`).toBe('');expect(bar.total,`${title}：${write}`).toBeCloseTo(beats,9);
  }
  const rows=(title:string)=>LENGTH_TABLE.find(s=>s.title===title)!.rows;
  expect(rows('湊滿 1 拍').every(r=>r.beats===1)&&rows('湊滿 2 拍').every(r=>r.beats===2)&&rows('填滿 4 拍的例子').every(r=>r.beats===4)).toBe(true);
  expect(rows('三連音').every(r=>r.write.includes('('))).toBe(true);
  expect(rows('三連音').map(r=>r.write)).toEqual(expect.arrayContaining(['(5 6_)','(5_ 6)']));expect(JSON.stringify(LENGTH_TABLE)).not.toContain('近似');
  for(const {wrong,right} of WRITING_MISTAKES){expect(parseJianpuBar(wrong,4).error,wrong).not.toBe('');expect(parseJianpuBar(right,4).error,right).toBe('');}
});
test('PBI-13f the length table opens inside the melody editor on a phone and leaves the typed notes alone',async({page})=>{
  const {input}=await melodyFlowSetup(page);await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  const bar2=page.getByLabel('Bar 2',{exact:true}),guide=bar2.locator('.length-guide').first();await input(2).fill('5 6');
  await bar2.getByText('拍長怎麼判斷？',{exact:true}).click();
  await expect(guide).toContainText('先拍節奏，再加三連音的括號');
  await expect(guide.getByRole('table')).toHaveCount(0);
  await guide.getByText('三連音',{exact:true}).click();
  const row=guide.getByRole('table',{name:'三連音',exact:true}).getByRole('row').filter({hasText:'三個音平分 1 拍'});
  await expect(row.getByRole('cell')).toHaveText(['三個音平分 1 拍','(5_ 6_ 7_)','1']);
  await guide.getByText('常見錯誤',{exact:true}).click();
  await expect(guide.getByRole('table',{name:'常見錯誤',exact:true}).getByRole('row').filter({hasText:'音和音之間要空格'}).getByRole('cell').first()).toHaveText('56');
  await expect(input(2)).toHaveValue('5 6');
  for(const summary of await guide.locator('summary').all())expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await guide.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  const {violations}=await new AxeBuilder({page}).include('.length-guide').withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();
  expect(violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target).join(', ')}`)).toEqual([]);
  if(process.env.GUITARSCRIBE_SHOT)await guide.screenshot({path:process.env.GUITARSCRIBE_SHOT});
});
test('PBI-13a the editor shows which beat each note is on, how to count, and replays only this bar',async({page})=>{
  const {input}=await melodyFlowSetup(page);await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  const bar2=page.getByLabel('Bar 2',{exact:true});await input(2).fill('5 6_ 7_ 1 -');
  await expect(bar2.locator('.beat-ruler span')).toHaveText(['1','2','3','4']);
  const [ruler,note]=await Promise.all([bar2.locator('.beat-ruler span').nth(2).boundingBox(),bar2.locator('.bar-melody-preview .jianpu-note').nth(3).boundingBox()]);
  expect(Math.abs(ruler!.x-note!.x)).toBeLessThan(3);
  await bar2.getByText('拍長怎麼判斷？',{exact:true}).click();await expect(bar2.getByText(/一個數字唱兩個音/)).toBeVisible();
  await bar2.getByRole('button',{name:'重聽 Bar 2',exact:true}).click();await expect(page.locator('.playback-status')).toContainText(/播放中 · [23]\./);
  for(const name of ['拍節奏','重聽 Bar 2'])expect((await bar2.getByRole('button',{name,exact:true}).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const {violations}=await new AxeBuilder({page}).include('.bar-melody-editor').withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();
  expect(violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target).join(', ')}`)).toEqual([]);
  if(process.env.GUITARSCRIBE_SHOT)await page.screenshot({path:process.env.GUITARSCRIBE_SHOT});
});

// PBI-13b (PO 2026-12-22): slow the original recording down without changing its pitch.
import {createStretcher} from '../src/timeStretch';
const SR=44100;
function stretched(input:Float32Array[],rate:number,from=0,to=input[0].length/SR,chunk=SR){
  const next=createStretcher(input,SR,rate,from,to),parts:Float32Array[][]=[];
  for(let p=next(chunk);p;p=next(chunk))parts.push(p);
  return input.map((_,c)=>{const out=new Float32Array(parts.reduce((n,p)=>n+p[c].length,0));let at=0;for(const p of parts){out.set(p[c],at);at+=p[c].length;}return out;});
}
function power(x:Float32Array,hz:number,from:number,to:number){let re=0,im=0;for(let i=from;i<to;i++){const a=2*Math.PI*hz*i/SR;re+=x[i]*Math.cos(a);im+=x[i]*Math.sin(a);}return Math.hypot(re,im)/(to-from)*2;}
const rms=(x:Float32Array,from:number,to:number)=>{let s=0;for(let i=from;i<to;i++)s+=x[i]*x[i];return Math.sqrt(s/(to-from));};
test('PBI-13b slowing keeps every pitch, the level and the exact length, without clicks',()=>{
  const seconds=3,tone=new Float32Array(SR*seconds).map((_,i)=>.3*Math.sin(2*Math.PI*82.41*i/SR)+.2*Math.sin(2*Math.PI*440*i/SR)+.1*Math.sin(2*Math.PI*1318.5*i/SR));
  const steepest=(x:Float32Array)=>{let m=0;for(let i=1;i<x.length;i++)m=Math.max(m,Math.abs(x[i]-x[i-1]));return m;};
  for(const rate of [.5,.6,.75,.9,1.25]){
    // The test tone is cut off hard at 3 s, which is a click of its own; stop just before it.
    const [out]=stretched([tone],rate,0,2.8);
    expect(out.length).toBe(Math.round(2.8/rate*SR));
    const a=Math.round(out.length*.2),b=Math.round(out.length*.8);
    expect(rms(out,a,b)/rms(tone,SR/2,SR*2)).toBeGreaterThan(.85);expect(rms(out,a,b)/rms(tone,SR/2,SR*2)).toBeLessThan(1.1);
    // Energy stays at the written pitches, not at the pitch a slowed tape would have.
    for(const hz of [82.41,440]){let kept=0,moved=0;for(let i=a;i+4410<b;i+=4410){kept+=power(out,hz,i,i+4410);moved+=power(out,hz*rate,i,i+4410);}expect(kept).toBeGreaterThan(moved*3);}
    expect(steepest(out)).toBeLessThan(steepest(tone)*1.25);
  }
});
test('PBI-13b note starts stay where the beats are, at any chunk size and from any position; channels stay together',()=>{
  const hits=[.5,1,1.25,2,2.5],x=new Float32Array(SR*3);
  for(const t of hits)for(let i=0;i<SR*.12;i++)x[Math.round(t*SR)+i]+=Math.sin(2*Math.PI*330*i/SR)*Math.exp(-i/SR*30);
  const onset=(y:Float32Array,near:number)=>{for(let i=Math.max(0,Math.round((near-.08)*SR));i<y.length;i++)if(Math.abs(y[i])>.35)return i/SR;return NaN;};
  for(const rate of [.5,.75]){
    const [out,right]=stretched([x,x.map(v=>-v)],rate);
    for(const t of hits)expect(Math.abs(onset(out,t/rate)-t/rate)).toBeLessThan(.045);
    expect(out.every((v,i)=>Math.abs(v+right[i])<1e-6)).toBe(true);
    expect(Buffer.from(stretched([x],rate,0,3,7001)[0].buffer).equals(Buffer.from(out.buffer))).toBe(true);
    const [late]=stretched([x],rate,.9,2.2);expect(late.length).toBe(Math.round(1.3/rate*SR));
    expect(Math.abs(onset(late,.1/rate)-.1/rate)).toBeLessThan(.045);
  }
  const quiet=stretched([new Float32Array(SR)],.5)[0];expect(quiet.every(v=>v===0)).toBe(true);
});
async function probeSources(page:any){
  await page.addInitScript(()=>{(window as any).__starts=[];const make=AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource=function(){const node=make.call(this),start=node.start.bind(node);
      node.start=((when=0,offset=0,duration?:number)=>{(window as any).__starts.push({when,offset,duration:duration??node.buffer?.duration??0,rate:node.playbackRate.value});start(when,offset,duration);}) as typeof node.start;return node;};});
}
test('PBI-13b the original plays slower at its own pitch, on the song clock, and the choice is easy to see',async({page})=>{
  await probeSources(page);await lyricFlowSetup(page);await page.setViewportSize({width:390,height:844});
  await page.getByLabel('播放聲音',{exact:true}).selectOption('source');
  const speed=page.getByLabel('播放速度',{exact:true});await expect(speed).toHaveValue('1');
  await speed.selectOption('0.5');
  await page.getByRole('button',{name:'從 Bar 4 播放',exact:true}).click();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [6]\./);await expect(page.locator('.playback-status')).toContainText('50% 速度');
  const from=Date.now();await expect(page.locator('.playback-status')).toContainText('已暫停',{timeout:9000});
  expect(Date.now()-from).toBeGreaterThan(2800); // two seconds of song take four
  const starts=await page.evaluate(()=>(window as any).__starts);
  // Pitch is kept: nothing is played with a changed sample rate, and the pieces join without gaps or overlap.
  expect(starts.length).toBeGreaterThan(1);expect(starts.every((s:any)=>s.rate===1)).toBe(true);
  expect(starts.reduce((sum:number,s:any)=>sum+s.duration,0)).toBeCloseTo(4,1);
  for(let i=1;i<starts.length;i++)expect(starts[i].when).toBeCloseTo(starts[i-1].when+starts[i-1].duration,4);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('PBI-13b a slow rhythm take gives the same lengths, and speed can be changed inside the melody editor',async({page})=>{
  const {input,tapAt}=await melodyFlowSetup(page);
  await page.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  const bar2=page.getByLabel('Bar 2',{exact:true});await input(2).fill('5 6 1');
  await bar2.getByLabel('重聽與拍節奏的速度',{exact:true}).selectOption('0.75');
  await expect(page.getByLabel('播放速度',{exact:true})).toHaveValue('0.75');await expect(input(2)).toHaveValue('5 6 1');
  await bar2.getByRole('button',{name:'拍節奏',exact:true}).click();await tapAt([2.02,2.52,3.02]);
  await expect(input(2)).toHaveValue('5 6 1 -',{timeout:9000});
  if(process.env.GUITARSCRIBE_SHOT){await page.setViewportSize({width:390,height:844});await page.screenshot({path:process.env.GUITARSCRIBE_SHOT,fullPage:true});}
});

// PBI-13c (PO 2026-12-22, was 08e): hear the jianpu as written, to check lengths by ear. Only on request.
import {jianpuOne, tuneOfBar, tuneOfScore} from '../src/jianpuTune';
import {joinBars, parsePhrase} from '../src/jianpuPhrase';
test('PBI-13c written notes become tones on the bar\'s own beats; 1 follows the song key until it is chosen',()=>{
  const tune=(text:string,one='C',beats=[2,2.5,3,3.5],end=4)=>tuneOfBar(parseJianpuBar(text,4).notes,beats,end,one).map(t=>[t.midi,+t.start.toFixed(3),+t.end.toFixed(3)]);
  expect(tune("5 0_ 6_ 1' -")).toEqual([[67,2,2.5],[69,2.75,3],[72,3,4]]);
  expect(tune('1, #4 b7 1','G')).toEqual([[43,2,2.5],[61,2.5,3],[65,3,3.5],[55,3.5,4]]);
  // Uneven beats and triplets keep their place.
  expect(tune('(1_ 2_ 3_) 5 - -','C',[0,1,3,4],5)).toEqual([[60,0,.333],[62,.333,.667],[64,.667,1],[67,1,5]]);
  const key=(k:string,mode:string,parameters={})=>jianpuOne({...score,key_context:{...score.key_context,source:{key:k,mode}},provenance:{...score.provenance,parameters}} as any);
  expect(key('G','major')).toEqual({name:'G',chosen:false});expect(key('A','minor')).toEqual({name:'C',chosen:false});expect(key('C#','major')).toEqual({name:'Db',chosen:false});
  expect(key('G','major',{jianpu_one:'D'})).toEqual({name:'D',chosen:true});
});
async function tuneSetup(page:any,working:any=score){
  await page.addInitScript(()=>{const log:any[]=(window as any).__tones=[];const make=AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator=function(){const node=make.call(this),start=node.start.bind(node),set=node.frequency.setValueAtTime.bind(node.frequency);let hz=0;
      node.frequency.setValueAtTime=((v:number,t:number)=>{hz=hz||v;return set(v,t);}) as any;
      node.start=((when=0)=>{log.push({type:node.type,when,midi:Math.round(69+12*Math.log2(hz/440))});start(when);}) as any;return node;};});
  await probeSources(page);
  // Only what the app fetches to play counts: the page's own hidden player may read ahead at any time, and WebKit does not call that "media".
  await page.addInitScript(()=>{const w=window as any,make=window.fetch;w.__audioFetches=0;window.fetch=function(input:any,init?:any){if(String(input?.url??input).endsWith('/jobs/product-job/audio'))w.__audioFetches++;return make.call(window,input,init);} as any;});
  let sheet=emptySheet();const saves:any[]=[];
  await page.route('**/lyric-worksheet',(r:any)=>r.fulfill({json:sheet}));await setup(page,working);
  await page.route('**/revisions',(r:any)=>{saves.push(r.request().postDataJSON());return r.fulfill({json:{revision_id:`rev-${saves.length}`}});});
  await page.route('**/api/v1/jobs/product-job/audio',(r:any)=>r.fulfill({body:sourceWav(),contentType:'audio/wav'}));
  await page.route('**/scores/playback/manifest',(r:any)=>r.fulfill({json:{revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[]}}));
  // Melody tones are triangles; each as [midi, seconds after the first].
  const tones=async()=>{const all=(await page.evaluate(()=>(window as any).__tones)).filter((t:any)=>t.type==='triangle');return all.map((t:any)=>[t.midi,+(t.when-all[0].when).toFixed(2)]);};
  const clear=()=>page.evaluate(()=>{(window as any).__tones.length=0;(window as any).__starts.length=0;});
  return {saves,tones,clear,loads:()=>page.evaluate(()=>(window as any).__audioFetches),starts:()=>page.evaluate(()=>(window as any).__starts.filter((s:any)=>s.duration>.3).length)};
}
const paused=(page:any)=>expect(page.locator('.playback-status')).toContainText('已暫停',{timeout:9000});
test('PBI-13c an unsaved bar can be heard: only the written notes, slower if chosen, with the original only when ticked',async({page})=>{
  const {tones,clear,loads,starts,saves}=await tuneSetup(page);await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  const bar2=page.getByLabel('Bar 2',{exact:true}),listen=bar2.getByRole('button',{name:'試聽 Bar 2 簡譜',exact:true}),input=bar2.getByRole('textbox',{name:'Bar 2 簡譜',exact:true});
  await expect(listen).toBeDisabled();await input.fill("5 6_ 7_ 1' -");
  await listen.click();await expect(page.locator('.playback-status')).toContainText(/播放中 · [23]\./);await paused(page);
  expect(await tones()).toEqual([[67,0],[69,.5],[71,.75],[72,1]]);
  expect(await loads()).toBe(0);expect(await starts()).toBe(0);
  await clear();await bar2.getByLabel('重聽與拍節奏的速度',{exact:true}).selectOption('0.5');
  await bar2.getByRole('checkbox',{name:'試聽時同時放原曲',exact:true}).check();
  await listen.click();await expect(page.locator('.playback-status')).toContainText(/播放中 · [23]\./);await paused(page);
  expect(await tones()).toEqual([[67,0],[69,1],[71,1.5],[72,2]]);expect(await starts()).toBeGreaterThan(0);expect(await loads()).toBeGreaterThan(0);
  await expect(input).toHaveValue("5 6_ 7_ 1' -");expect(saves).toHaveLength(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const {violations}=await new AxeBuilder({page}).include('.bar-melody-editor').withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();
  expect(violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target).join(', ')}`)).toEqual([]);
  if(process.env.GUITARSCRIBE_SHOT)await page.screenshot({path:process.env.GUITARSCRIBE_SHOT,fullPage:true});
});
test('PBI-13c every written bar can be heard in a row, and changing what 1 means is kept with the song',async({page})=>{
  const {tones,clear,saves}=await tuneSetup(page,{...score,bar_notes:[{bar:2,lyric:'',notation:'1 - 2 -'},{bar:3,lyric:'',notation:'3 - - -'}]});
  const all=page.getByRole('button',{name:'聽簡譜',exact:true});
  await all.click();await expect(page.locator('.playback-status')).toContainText(/播放中 · [2]\./);await paused(page);
  await expect(page.locator('.playback-status')).toContainText('6.0 / 8.0');
  expect(await tones()).toEqual([[60,0],[62,1],[64,2]]);
  await clear();await page.getByLabel('簡譜的 1 是哪個音',{exact:true}).selectOption('D');
  await expect.poll(()=>saves.at(-1)?.score?.provenance?.parameters?.jianpu_one).toBe('D');
  expect(saves.at(-1).score.key_context).toEqual(score.key_context);
  await all.click();await expect(page.locator('.playback-status')).toContainText('播放中');await paused(page);
  expect((await tones()).map((t:any)=>t[0])).toEqual([62,64,66]);
  // Ordinary playback of the original never brings the written melody along.
  await clear();await page.getByLabel('播放聲音',{exact:true}).selectOption('source');
  await page.getByRole('button',{name:'從 Bar 2 播放',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');
  await page.waitForTimeout(600);expect(await tones()).toEqual([]);await page.getByRole('button',{name:'暫停',exact:true}).click();
});
test('PBI-13c a song without jianpu shows no melody controls',async({page})=>{
  await tuneSetup(page);await expect(page.getByRole('button',{name:'聽簡譜',exact:true})).toHaveCount(0);await expect(page.getByLabel('簡譜的 1 是哪個音',{exact:true})).toHaveCount(0);
});

// PBI-13d (PO 2026-12-24): a word sung across the barline is cut in two by a one-bar replay, so it sounds like it belongs to both bars.
async function marksSetup(page:any){
  await page.addInitScript(()=>{const log:any[]=(window as any).__marks=[];const make=AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator=function(){const node=make.call(this),start=node.start.bind(node);node.start=((when=0)=>{log.push({when,hz:node.frequency.value});start(when);}) as any;return node;};});
  await probeSources(page);const kept=await melodyFlowSetup(page);
  // The recording starts on a whole sample, so a mark can be microseconds earlier; +0 turns that -0 into 0.
  // Where each mark falls in the sound: seconds after the recording starts, and how long the recording plays.
  const heard=()=>page.evaluate(()=>{const s=(window as any).__starts.filter((x:any)=>x.duration>.05),t0=Math.min(...s.map((x:any)=>x.when));
    return {marks:(window as any).__marks.map((m:any)=>+(m.when-t0).toFixed(2)+0),length:+(Math.max(...s.map((x:any)=>x.when+x.duration))-t0).toFixed(1)};});
  const clear=()=>page.evaluate(()=>{(window as any).__marks.length=0;(window as any).__starts.length=0;});
  return {...kept,heard,clear};
}
const settled=(page:any)=>expect(page.locator('.playback-status')).toContainText('已暫停',{timeout:12000});
test('PBI-13d a bar can be heard with its neighbours: two beats either side, a tick on each of its barlines, typing kept',async({page})=>{
  const {lyric,heard,clear}=await marksSetup(page);await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();await lyric(2).fill('小手');
  const around=page.getByRole('button',{name:'連前後聽 Bar 2',exact:true});
  expect((await around.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await around.click();await expect(page.locator('.playback-status')).toContainText(/播放中 · [1-4]\./);
  await expect(lyric(2)).toBeFocused();await expect(page.locator('.barline-hint')).toContainText('兩聲「叮」之間開始唱的字');
  await settled(page);expect(await heard()).toEqual({marks:[1,3],length:4});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const {violations}=await new AxeBuilder({page}).include('.bar-lyric-editor').withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();
  expect(violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target).join(', ')}`)).toEqual([]);
  if(process.env.GUITARSCRIBE_SHOT)await page.screenshot({path:process.env.GUITARSCRIBE_SHOT,fullPage:true});
  // The plain replay stays this bar only, without ticks.
  await clear();await page.getByRole('button',{name:'重聽 Bar 2',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');await settled(page);
  expect(await heard()).toEqual({marks:[],length:2});
  // Moving on repeats the way of listening used last.
  await around.click();await expect(page.locator('.playback-status')).toContainText('播放中');await clear();
  // The status still says 播放中 for the sound before this one; wait for the new sound itself.
  await lyric(2).press('Enter');await expect(lyric(3)).toBeFocused();await expect.poll(async()=>(await heard()).length).toBeGreaterThan(0);await settled(page);
  expect(await heard()).toEqual({marks:[1,3],length:4});
});
test('PBI-13d the melody editor has it too, at the chosen speed; the first and last bars stop at the song edges',async({page})=>{
  const {input,heard,clear}=await marksSetup(page);
  await page.getByRole('button',{name:'填寫 Bar 1 簡譜',exact:true}).click();await expect(input(1)).toBeVisible();
  await page.getByRole('button',{name:'連前後聽 Bar 1',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');await settled(page);
  await expect(page.locator('.barline-hint')).toContainText('開頭寫 - 接著唱');
  expect(await heard()).toEqual({marks:[0,2],length:3});await input(1).press('Escape');
  await page.getByRole('button',{name:'填寫 Bar 4 簡譜',exact:true}).click();await clear();
  await page.getByLabel('重聽與拍節奏的速度',{exact:true}).selectOption('0.5');
  await page.getByRole('button',{name:'連前後聽 Bar 4',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');await settled(page);
  expect(await heard()).toEqual({marks:[2],length:6});
});

// PBI-13g (PO 2026-12-26): a triplet may hold two notes, one twice as long as the other, for a swung rhythm.
test('PBI-13g two notes share a triplet when one is twice as long: (5 6_) is two thirds and one third of a beat',()=>{
  const read=(text:string)=>{const b=parseJianpuBar(text,4);return {error:b.error,total:+b.total.toFixed(9),notes:b.notes.map(n=>[n.degree,+n.start.toFixed(4),+n.beats.toFixed(4)])};};
  expect(read('(5 6_)')).toEqual({error:'',total:1,notes:[[5,0,.6667],[6,.6667,.3333]]});
  expect(read('(5_ 6)')).toEqual({error:'',total:1,notes:[[5,0,.3333],[6,.3333,.6667]]});
  expect(read('(5_ 6__)')).toEqual({error:'',total:.5,notes:[[5,0,.3333],[6,.3333,.1667]]});
  expect(read('(5__ 6_)')).toEqual({error:'',total:.5,notes:[[5,0,.1667],[6,.1667,.3333]]});
  expect(read('（５　６＿）')).toEqual(read('(5 6_)'));expect(read("(#5' b6,_)")).toMatchObject({error:'',total:1});
  expect(read('(0 6_) 5 6 7')).toMatchObject({error:'',total:4,notes:[[0,0,.6667],[6,.6667,.3333],[5,1,1],[6,2,1],[7,3,1]]});
  // Two notes that are not thirds, and any other number of notes, are still pointed out, with both ways to write it.
  for(const text of ['(5_ 6_)','(5 6)','(5 6__)','(5. 6_)','(5. 6_.)','(5_)','()','(5__ 6__ 7__ 1__)'])
    expect(read(text).error,text).toBe('三連音的括號裡要放 3 個音，或一長一短 2 個音（例：(1_ 2_ 3_)、(1 2_)）。');
  // Three notes read exactly as before, even of different lengths.
  expect(read('(5_ 6_ 7_)').notes).toEqual([[5,0,.3333],[6,.3333,.3333],[7,.6667,.3333]]);
  expect(read('(5_. 0__ 6_)')).toEqual({error:'',total:1,notes:[[5,0,.5],[0,.5,.1667],[6,.6667,.3333]]});
});
test('PBI-13g a swung pair sounds without a gap and stays whole when a phrase is split into bars',()=>{
  const tones=tuneOfBar(parseJianpuBar('(5 6_) (5_ 6) 1 -',4).notes,[0,1,3,4],5,'C').map(t=>[t.midi,+t.start.toFixed(3),+t.end.toFixed(3)]);
  expect(tones).toEqual([[67,0,.667],[69,.667,1],[67,1,1.667],[69,1.667,3],[60,3,5]]);
  expect(parsePhrase('(5 6_) 5 - (5_ 6) (5 6_) 1 - -',[4,4])).toMatchObject({error:'',texts:['(5 6_) 5 - (5_ 6)','(5 6_) 1 - -']});
  expect(parsePhrase('5 - - 1_ (5 6_) 1 - - 1_',[4,4]).error).toContain('|');
  expect(pitchesOf('(5 6_) 1')).toEqual(['5','6','1']);
});
test('PBI-13g a bar takes swung pairs next to a full triplet: beats, widths, one 3 per bracket, lyric, saved as typed',async({page})=>{
  const {saves,input}=await melodyFlowSetup(page);const bar2=page.getByLabel('Bar 2',{exact:true});
  await bar2.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  await input(2).fill('(5_ 6_) 1 - -');await expect(bar2.getByRole('alert')).toContainText('一長一短 2 個音');
  await expect(bar2.getByRole('button',{name:'完成',exact:true})).toBeDisabled();
  await input(2).fill('(5 6_) (5_ 6_ 7_) (5_ 6) 1');await expect(bar2.getByLabel('Bar 2 拍數',{exact:true})).toHaveText('已填 4／4 拍');
  await expect(bar2.getByRole('button',{name:'試聽 Bar 2 簡譜',exact:true})).toBeEnabled();
  await bar2.getByRole('button',{name:'完成',exact:true}).click();
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:2,lyric:'',notation:'(5 6_) (5_ 6_ 7_) (5_ 6) 1'}]);
  const shown=bar2.getByRole('button',{name:'編輯 Bar 2 簡譜：(5 6_) (5_ 6_ 7_) (5_ 6) 1',exact:true}),notes=shown.locator('.jianpu-note');
  // One 3 for each bracket, on its second note.
  expect(await notes.evaluateAll(all=>all.map(n=>n.querySelector('.jianpu-tuplet')?.textContent??''))).toEqual(['','3','','3','','','3','']);
  // Written lengths: a line under the short notes only.
  expect(await notes.evaluateAll(all=>all.map(n=>/jianpu-under-(\d)/.exec(n.querySelector('.jianpu-digit')!.className)![1]))).toEqual(['0','1','1','1','1','1','0','0']);
  const [long,short]=await Promise.all([notes.nth(0).boundingBox(),notes.nth(1).boundingBox()]);expect(long!.width/short!.width).toBeCloseTo(2,1);
  await bar2.getByRole('button',{name:'填寫 Bar 2 歌詞',exact:true}).click();
  await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).fill('一二三四五六七八');await bar2.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).press('Enter');
  await expect(shown.locator('.jianpu-lyric')).toHaveText(['一','二','三','四','五','六','七','八']);
  if(process.env.GUITARSCRIBE_SHOT)await bar2.screenshot({path:process.env.GUITARSCRIBE_SHOT});
});

// PO 2026-12-26: a triplet's last note held on with - was drawn as a dotted note.
test('PBI-13g a triplet held on with - keeps its own sign and shows what is held, not a dot',async({page})=>{
  const {input}=await melodyFlowSetup(page);const bar2=page.getByLabel('Bar 2',{exact:true});
  const lines=(notes:any)=>notes.evaluateAll((all:Element[])=>all.map(n=>[n.querySelector('.jianpu-line')!.textContent!.trim(),/jianpu-under-(\d)/.exec(n.querySelector('.jianpu-digit')!.className)![1]]));
  await bar2.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  await input(2).fill('(5 6_) - (5_ 6_ 7_) -_ 1_');await expect(bar2.getByLabel('Bar 2 拍數',{exact:true})).toHaveText('已填 4／4 拍');
  const expected=[['5','0'],['6 –','1'],['5','1'],['6','1'],['7 –','1'],['1','1']];
  expect(await lines(bar2.locator('.bar-melody-preview .jianpu-note'))).toEqual(expected);
  await bar2.getByRole('button',{name:'完成',exact:true}).click();
  const shown=bar2.locator('.bar-melody .jianpu-note');expect(await lines(shown)).toEqual(expected);
  // A whole held beat is a plain dash; a held half beat has the half-beat line under it.
  await expect(shown.nth(1).locator('.jianpu-dash .jianpu-under-1')).toHaveCount(0);await expect(shown.nth(4).locator('.jianpu-dash .jianpu-under-1')).toHaveText('–');
  // The space each note takes still follows the real length: 1⅓ beats against ⅔.
  const [first,held]=await Promise.all([shown.nth(0).boundingBox(),shown.nth(1).boundingBox()]);expect(held!.width/first!.width).toBeCloseTo(2,1);
  if(process.env.GUITARSCRIBE_SHOT)await bar2.screenshot({path:process.env.GUITARSCRIBE_SHOT});
  // Notes outside a triplet are drawn as before.
  await bar2.getByRole('button',{name:/^編輯 Bar 2 簡譜/}).click();await input(2).fill('5. 6_ 7 -');await bar2.getByRole('button',{name:'完成',exact:true}).click();
  expect(await lines(shown)).toEqual([['5.','0'],['6','1'],['7 –','0']]);
});

// PBI-13h (PO 2026-12-26): ¾ beat was drawn like a half beat, and 1¼ and 1¾ beats like 1½. The sheet draws the signs as written.
test('PBI-13h every length is drawn with the signs it was written with',async({page})=>{
  const {input}=await melodyFlowSetup(page);const bar2=page.getByLabel('Bar 2',{exact:true});
  // [n] is the number of lines under a sign: 1 for a half beat, 2 for a quarter.
  const drawn=(notes:any)=>notes.evaluateAll((all:Element[])=>all.map(n=>{
    const sign=(el:Element)=>`${el.textContent}[${/jianpu-under-(\d)/.exec(el.className)![1]}]`;
    return sign(n.querySelector('.jianpu-digit')!)+[...n.querySelector('.jianpu-dash')?.childNodes??[]].map(c=>c instanceof Element?sign(c):c.textContent).join('');}));
  await bar2.getByRole('button',{name:'填寫 Bar 2 簡譜',exact:true}).click();
  const preview=bar2.locator('.bar-melody-preview .jianpu-note');
  for(const [typed,signs] of [
    ['5__ 6__. 7_ 1_. 2 3.',['5[2]','6.[2]','7[1]','1.[1]','2[0]','3.[0]']],
    ['5_. 6__ 7 -',['5.[1]','6[2]','7[0] –']],
    ['5 -__ 6_. 7 -',['5[0] –[2]','6.[1]','7[0] –']],
    ['5. -__ 6__ 7 -',['5.[0] –[2]','6[2]','7[0] –']],
    ['5 -_. 6__ 7 -',['5[0] –.[1]','6[2]','7[0] –']],
    ['5 - -__ 6_. 7',['5[0] – –[2]','6.[1]','7[0]']],
    ['5 - -_. 6__ 7',['5[0] – –.[1]','6[2]','7[0]']],
    ['5. - 6_ 7',['5.[0] –','6[1]','7[0]']],
    ['5 - - -',['5[0] – – –']],
    ['-_. 5__ 0_. 6__ 7 -',['–.[1]','5[2]','0.[1]','6[2]','7[0] –']],
    ['- -_ 5_ (5_. 0__ 6_) 7',['–[0] –[1]','5[1]','5.[1]','0[2]','6[1]','7[0]']],
  ] as [string,string[]][]){
    await input(2).fill(typed);expect(await drawn(preview),typed).toEqual(signs);
  }
  await input(2).fill('5_. 6__ 5 -__ 6_. 7');await bar2.getByRole('button',{name:'完成',exact:true}).click();
  const shown=bar2.locator('.bar-melody .jianpu-note');
  expect(await drawn(shown)).toEqual(['5.[1]','6[2]','5[0] –[2]','6.[1]','7[0]']);
  // Drawing only: the space each note takes is still its real length.
  expect(await shown.evaluateAll(all=>all.map(n=>Number((n as HTMLElement).dataset.beats)))).toEqual([.75,.25,1.25,.75,1]);
  if(process.env.GUITARSCRIBE_SHOT)await bar2.screenshot({path:process.env.GUITARSCRIBE_SHOT});
});

// PBI-13e (PO 2026-12-24): write one to four bars, a phrase, together. Bars stay stored one by one.
test('PBI-13e a phrase is split into its bars: by | or by the beats; a note over the barline goes on as -',()=>{
  const texts=(text:string,beats=[4,4])=>{const p=parsePhrase(text,beats);return p.error||p.texts;};
  expect(texts("5 6 1' - | 2 3 5 -")).toEqual(["5 6 1' -",'2 3 5 -']);
  expect(texts('5 6 1 - 2 3 5 -')).toEqual(['5 6 1 -','2 3 5 -']);
  expect(texts('5 - - 6 - 1 - -')).toEqual(['5 - - 6','- 1 - -']);
  // A single sign that crosses is cut at the barline, a rest stays a rest.
  expect(texts('5 - 1 2_ #6. 3 -')).toEqual(['5 - 1 2_ #6_','- 3 -']);
  expect(texts('5 - - 7_ 0. 3')).toEqual(['5 - - 7_ 0_','0 3']);
  expect(texts('5 - - 3_. 6_ 1')).toEqual(['5 - - 3_. 6__','-__ 1']);
  expect(texts('5 - - (1_ 2_ 3_) 4')).toEqual(['5 - - (1_ 2_ 3_)','4']);
  // Bars of different length (a pickup), an unfinished phrase, nothing at all.
  expect(texts('5 6 1 -',[1,4])).toEqual(['5','6 1 -']);expect(texts('5 6')).toEqual(['5 6','']);expect(texts('')).toEqual(['','']);
  expect(texts('| 5 6')).toEqual(['','5 6']);
  // Never guess when the written barlines do not add up.
  expect(texts('5 | 6',[4,4,4])).toContain('3 小節');expect(texts('5 | 6 | 7')).toContain('2 小節');
  expect(texts('5 - - - - - - - 1')).toContain('多了 1 拍');expect(texts('5 - - 1_ (1_ 2_ 3_)')).toContain('|');
  expect(parsePhrase('5 | 6 7 1 2 3',[4,4]).bars[1].error).toContain('多了 1 拍');expect(parsePhrase('5 x | 6',[4,4]).bars[0].error).toContain('看不懂');
  expect(joinBars(['5','','6 -'])).toBe('5 | | 6 -');expect(joinBars(['',''])).toBe('');
  const held=parseJianpuBar('- 5 -_ 0_',4);
  expect(held.notes.map(n=>[n.degree,n.beats,!!n.held])).toEqual([[0,1,true],[5,1.5,false],[0,.5,false]]);
});
test('PBI-13e a note held over the barline is one tone, not a new attack',()=>{
  const song=(rows:[number,string][])=>({...score,bar_notes:rows.map(([bar,notation])=>({bar,lyric:'',notation}))} as any);
  const bars=[1,2,3,4].map(n=>({number:n,start:(n-1)*2,end:n*2})) as any[];
  const heard=(rows:[number,string][])=>tuneOfScore(song(rows),bars).tones.map(t=>[t.midi,t.start,t.end]);
  expect(heard([[1,'5 - - -'],[2,'- 6 0 1'],[3,'- - 2 -']])).toEqual([[67,0,2.5],[69,2.5,3],[60,3.5,5],[62,5,6]]);
  // Over a whole bar; after a rest or an unwritten bar there is nothing to hold.
  expect(heard([[1,'5 - - -'],[2,'- - - -'],[3,'- 1 0 0']])).toEqual([[67,0,4.5],[60,4.5,5]]);
  expect(heard([[1,'5 - - 0'],[2,'- 1 - -']])).toEqual([[67,0,1.5],[60,2.5,4]]);
  expect(heard([[1,'5 - - -'],[3,'- 1 - -']])).toEqual([[67,0,2],[60,4.5,6]]);
});
const phraseOf=(page:any,bars:string)=>page.getByRole('textbox',{name:`${bars} 簡譜`,exact:true});
test('PBI-13e four bars are written, checked and kept together as one change; untouched bars are not rewritten',async({page})=>{
  const {tones,saves,loads}=await tuneSetup(page,{...score,bar_notes:[{bar:2,lyric:'小手拉',notation:'1 2 3 -'}]});await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'填寫 Bar 1 簡譜',exact:true}).click();
  await page.getByRole('textbox',{name:'Bar 1 簡譜',exact:true}).fill('5 - - -');
  await page.getByRole('button',{name:'整句一起編（4 小節）',exact:true}).click();
  const box=phraseOf(page,'Bar 1–4');await expect(box).toBeFocused();await expect(box).toHaveValue('5 - - - | 1 2 3 - | |');
  // Every bar shows its own beats, lyric and count; the other cells cannot be edited at the same time.
  await expect(page.locator('.phrase-bar')).toHaveCount(4);await expect(page.locator('.phrase-bar').nth(1)).toContainText('小手拉');
  await expect(page.getByRole('button',{name:'填寫 Bar 3 簡譜',exact:true})).toBeDisabled();
  await box.fill('5 - - - | 1 2 3 - | 1 2 3 4 5 | 1');
  await expect(page.locator('.bar-melody-editor [role=alert]')).toContainText('Bar 3');await expect(page.getByRole('button',{name:'完成',exact:true})).toBeDisabled();
  await box.fill('5 - - - | 1 2 3 - | - 5 0 6 | - - 1 -');
  await expect(page.locator('.bar-melody-editor [role=alert]')).toHaveCount(0);
  await page.getByRole('button',{name:'試聽 Bar 1–4 簡譜',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');
  await expect(page.locator('.playback-status')).toContainText('已暫停',{timeout:14000});
  expect(await tones()).toEqual([[67,0],[60,2],[62,2.5],[64,3],[67,4.5],[69,5.5],[60,7]]);expect(await loads(),'recording loads').toBe(0);
  const wide=await page.evaluate(()=>[...document.querySelectorAll('.song-sheet *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).map(e=>`${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),`too wide: ${wide}`).toBeLessThanOrEqual(0);
  const {violations}=await new AxeBuilder({page}).include('.bar-melody-editor').withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();
  expect(violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target).join(', ')}`)).toEqual([]);
  if(process.env.GUITARSCRIBE_SHOT)await page.screenshot({path:process.env.GUITARSCRIBE_SHOT,fullPage:true});
  expect(saves).toHaveLength(0);await page.getByRole('button',{name:'完成',exact:true}).click();
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:1,lyric:'',notation:'5 - - -'},{bar:2,lyric:'小手拉',notation:'1 2 3 -'},{bar:3,lyric:'',notation:'- 5 0 6'},{bar:4,lyric:'',notation:'- - 1 -'}]);
  expect(saves).toHaveLength(1);await expect(page.getByRole('button',{name:'編輯 Bar 3 簡譜：- 5 0 6',exact:true})).toBeEnabled();
});
test('PBI-13e the size can change while typing without losing a bar; cancel keeps nothing; the size is remembered',async({page})=>{
  const {saves}=await tuneSetup(page);
  await page.getByRole('button',{name:'填寫 Bar 1 簡譜',exact:true}).click();await page.getByRole('button',{name:'整句一起編（4 小節）',exact:true}).click();
  await expect(phraseOf(page,'Bar 1–4')).toHaveValue('');await phraseOf(page,'Bar 1–4').fill('5 - - - 6 - - - 7 - - -');
  const size=page.getByLabel('一句幾小節',{exact:true});await size.selectOption('2');await expect(phraseOf(page,'Bar 1–2')).toHaveValue('5 - - - | 6 - - -');
  await phraseOf(page,'Bar 1–2').fill('5 | x');await expect(size).toBeDisabled();await phraseOf(page,'Bar 1–2').fill('5 | 6');
  await size.selectOption('3');await expect(phraseOf(page,'Bar 1–3')).toHaveValue('5 | 6 | 7 - - -');
  await phraseOf(page,'Bar 1–3').press('Escape');await expect(page.locator('.bar-melody-editor')).toHaveCount(0);expect(saves).toHaveLength(0);
  // Opened again: same size, never past the last bar; what was typed in a bar now outside the phrase is kept as well.
  await page.getByRole('button',{name:'填寫 Bar 3 簡譜',exact:true}).click();await expect(phraseOf(page,'Bar 3–4')).toBeFocused();
  await phraseOf(page,'Bar 3–4').fill('1 | 2');await page.getByLabel('一句幾小節',{exact:true}).selectOption('1');
  await expect(page.getByRole('textbox',{name:'Bar 3 簡譜',exact:true})).toHaveValue('1');await page.getByRole('textbox',{name:'Bar 3 簡譜',exact:true}).press('Enter');
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:3,lyric:'',notation:'1'},{bar:4,lyric:'',notation:'2'}]);
});
test('PBI-13e a neighbour that was already too long is pointed out but does not block the phrase',async({page})=>{
  const {saves}=await tuneSetup(page,{...score,bar_notes:[{bar:2,lyric:'',notation:'1 2 3 4 5'}]});
  await page.getByRole('button',{name:'填寫 Bar 1 簡譜',exact:true}).click();await page.getByRole('button',{name:'整句一起編（4 小節）',exact:true}).click();
  const box=phraseOf(page,'Bar 1–4'),keep=page.getByRole('button',{name:'完成',exact:true});
  await expect(page.locator('.bar-melody-editor [role=alert]')).toContainText('Bar 2');await expect(page.getByLabel('一句幾小節',{exact:true})).toBeEnabled();
  await box.fill('5 | 1 2 3 4 6 | |');await expect(keep).toBeDisabled();
  await box.fill('5 | 1 2 3 4 5 | |');await keep.click();
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:1,lyric:'',notation:'5'},{bar:2,lyric:'',notation:'1 2 3 4 5'}]);
});
test('PBI-13e a phrase is replayed, ticked and tapped as a whole, and Enter goes on to the next phrase',async({page})=>{
  const {heard,clear,tapAt,saves}=await marksSetup(page);
  await page.getByRole('button',{name:'填寫 Bar 1 簡譜',exact:true}).click();await page.getByRole('button',{name:'整句一起編（4 小節）',exact:true}).click();
  await page.getByLabel('一句幾小節',{exact:true}).selectOption('2');const box=phraseOf(page,'Bar 1–2');
  await page.getByRole('button',{name:'重聽 Bar 1–2',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');await settled(page);
  expect(await heard()).toEqual({marks:[],length:4});
  // Every barline of the phrase is ticked.
  await clear();await page.getByRole('button',{name:'連前後聽 Bar 1–2',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');await settled(page);
  expect(await heard()).toEqual({marks:[0,2,4],length:5});await expect(page.locator('.barline-hint')).toContainText('每一聲「叮」');
  // 6 starts before the barline and is held over it. No tap in the first instant of the song: Bar 1 has no bar before it
  // to count in, and on a busy test machine the page draws that instant too late to tap on it.
  await box.fill('5 6 1');await page.getByRole('button',{name:'拍節奏',exact:true}).click();await tapAt([.52,1.52,2.52]);
  await expect(box).toHaveValue('0 5 - 6 | - 1 - -',{timeout:8000});
  await clear();await page.getByRole('button',{name:'重聽 Bar 1–2',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');
  await box.press('Enter');await expect(phraseOf(page,'Bar 3–4')).toBeFocused();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · [4-7]\./);
  await expect.poll(()=>saves.at(-1)?.score?.bar_notes).toEqual([{bar:1,lyric:'',notation:'0 5 - 6'},{bar:2,lyric:'',notation:'- 1 - -'}]);
});

// PBI-14a (PO 2026-12-24): a lyric file goes into the bars. Times come from the LRC or the player's taps, never from guessing the singing.
import {applyFill, decodeLyrics, looksLrc, lyricChecks, moveSyllable, planFill, timedLines} from '../src/lyricFill';
import {pastedDocument} from '../src/worksheetDocument';
const barPositions=[1,2,3,4].map(n=>({number:n,start:(n-1)*2,end:n*2,label:`Bar ${n}`,kind:'metered',grid_id:'g'})) as any[];
const withNotes=(rows:any[])=>({...score,bar_notes:rows.map(r=>({lyric:'',notation:'',...r}))} as any);
const placed=(s:any,text:string,shift?:number)=>{const doc=pastedDocument(text,true);const p=planFill(s,barPositions,timedLines(doc,s,shift).lines);return p.bars.map((b:any)=>[b.bar,b.text,b.check]);};
test('PBI-14a timed lines are spread over their bars; written notes decide which word falls where',()=>{
  const song=score as any,two='[00:00.00]小手拉大手\n[00:04.00]一起去走走';
  expect(placed(song,two)).toEqual([[1,'小手拉大',true],[2,'手',false],[3,'一起去走',true],[4,'走',false]]);
  // One syllable per note when the bars have jianpu; nothing left to check then.
  expect(placed(withNotes([{bar:1,notation:'5 6 1 2'},{bar:2,notation:'3 - 0 0'}]),two).slice(0,2)).toEqual([[1,'小手拉大',false],[2,'手',false]]);
  // A tap or time just before the barline still means the next bar; Latin words stay whole; two lines share a bar with a space.
  expect(placed(song,'[00:01.95]好\n[00:03.00]oh my love\n[00:05.00]')).toEqual([[2,'好 oh my',true],[3,'love',false]]);
  // A long break after a line is not filled with its words; an empty timed line ends the one before.
  expect(placed(song,'[00:00.00]你好\n[00:01.00]再見\n[00:02.00]小手\n[00:07.00]大手').map((r:any)=>[r[0],r[1]])).toEqual([[1,'你好再見'.slice(0,2)+' 再見'],[2,'小手'],[4,'大手']]);
});
test('PBI-14a words already typed stay, and hold the rest of their line in place',()=>{
  const song=withNotes([{bar:2,lyric:'拉大手'}]),doc=pastedDocument('[00:00.00]小手拉大手\n[00:04.00]一起去走走',true);
  const plan=planFill(song,barPositions,timedLines(doc,song).lines);
  expect(plan.bars.map((b:any)=>[b.bar,b.text])).toEqual([[1,'小手'],[3,'一起去走'],[4,'走']]);expect(plan.kept).toEqual([2]);expect(plan.left).toEqual([]);
  const next=applyFill(song,plan,doc);
  expect(next.bar_notes.map((n:any)=>[n.bar,n.lyric])).toEqual([[1,'小手'],[2,'拉大手'],[3,'一起去走'],[4,'走']]);expect([...lyricChecks(next)]).toEqual([1,3]);
  // Words that meet a bar holding something else are reported, not squeezed in.
  const other=withNotes([{bar:1,lyric:'別的字'}]),p=planFill(other,barPositions,timedLines(doc,other).lines);
  expect(p.left).toEqual(['小手拉大']);expect(applyFill(other,p,doc).bar_notes[0].lyric).toBe('別的字');
});
test('PBI-14a one marked line moves the whole LRC; credits and section names are not sung',()=>{
  const doc=pastedDocument('[ti:歌名]\n[00:00.00]作詞：某人\n[00:10.00]第一句\n[00:12.00]第二句\n[00:13.00][副歌]\n[00:40.00]太後面',true),frame={end:null,source_start_seconds:0,duration_seconds:8,kind:'seconds' as const,grid_id:null};
  const mine=doc.lines.map(l=>l.lyric==='第一句'?{...l,anchor:{time:2,...frame}}:l),t=timedLines({...doc,lines:mine},score);
  expect(t.shift).toBe(-8);expect(t.lines.map((l:any)=>[l.text,l.start])).toEqual([['第一句',2],['第二句',4]]);
  expect(timedLines(doc,score,-9).lines.map((l:any)=>[l.text,l.start])).toEqual([['第一句',1],['第二句',3]]);
  // A song cut out of a longer recording starts from its own beginning.
  expect(timedLines(doc,{...score,song:{...score.song,source_start_seconds:10}} as any).shift).toBe(-10);
  // Plain text has only the taps.
  const text=pastedDocument('主歌\n第一句\n第二句\n第三句'),taps=text.lines.map((l,i)=>i===1||i===3?{...l,anchor:{time:i,...frame}}:l);
  expect(timedLines({...text,lines:taps},score).lines.map((l:any)=>[l.text,l.start])).toEqual([['第一句',1],['第三句',3]]);
});
test('PBI-14a one syllable moves over the barline; files in old Chinese encodings are readable',()=>{
  const song=applyFill(score,planFill(score,barPositions,timedLines(pastedDocument('[00:00.00]小手拉大手',true),score).lines),pastedDocument(''));
  const lyrics=(s:any)=>s.bar_notes.map((n:any)=>[n.bar,n.lyric]);
  const start=lyrics(song),moved=moveSyllable(song,start[0][0],start[0][0]+1);
  expect(lyrics(moved).map((r:any)=>r[1]).join('')).toBe('小手拉大手');expect(lyrics(moved)[0][1]).toBe(start[0][1].slice(0,-1));
  expect(lyrics(moveSyllable(moved,start[0][0]+1,start[0][0]))).toEqual(start);
  expect(lyrics(moveSyllable(withNotes([{bar:1,lyric:'oh my love'}]),1,2))).toEqual([[1,'oh my'],[2,'love']]);
  expect(decodeLyrics(new TextEncoder().encode('\uFEFF[00:01]小手拉大手'))).toBe('[00:01]小手拉大手');
  expect(decodeLyrics(Uint8Array.from([0xa7,0xda,0xaa,0xba,0xb7,0x52]))).toBe('我的愛');
  expect(decodeLyrics(Uint8Array.from([0xce,0xd2,0xb5,0xc4,0xb0,0xae]))).toBe('我的爱');
  expect(looksLrc('[ti:x]\n[00:01.5]你好')).toBe(true);expect(looksLrc('[副歌]\n你好')).toBe(false);
});
async function fillSetup(page:any,working:any=score){
  let sheet:any=emptySheet();const saves:any[]=[];
  await page.route('**/lyric-worksheet',(r:any)=>{if(r.request().method()==='GET')return r.fulfill({json:sheet});sheet={...sheet,document:r.request().postDataJSON().document,version:sheet.version+1};return r.fulfill({json:sheet});});
  await setup(page,working);
  await page.route('**/revisions',(r:any)=>{saves.push(r.request().postDataJSON());return r.fulfill({json:{revision_id:`rev-${saves.length}`}});});
  await page.route('**/api/v1/jobs/product-job/audio',(r:any)=>r.fulfill({body:sourceWav(),contentType:'audio/wav'}));
  await page.route('**/scores/playback/manifest',(r:any)=>r.fulfill({json:{revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[]}}));
  await openWorksheet(page);
  return {saves,lyrics:()=>(saves.at(-1)?.score?.bar_notes??[]).map((n:any)=>[n.bar,n.lyric])};
}
test('PBI-14a an LRC file fills the bars after a preview, as one change; unsure bars are marked until checked',async({page})=>{
  const {saves,lyrics}=await fillSetup(page,{...score,bar_notes:[{bar:4,lyric:'走走',notation:''}]});await page.setViewportSize({width:390,height:844});
  await page.getByLabel('匯入歌詞檔',{exact:true}).setInputFiles({name:'song.lrc',mimeType:'text/plain',buffer:Buffer.from('[ti:歌]\n[00:00.00]小手拉大手\n[00:04.00]一起去走走\n')});
  await page.getByRole('button',{name:'加入歌詞',exact:true}).click();
  await expect(page.getByLabel('歌詞時間',{exact:true})).toContainText('2／2 句');
  await page.getByRole('button',{name:'預覽填入小節',exact:true}).click();
  const plan=page.getByLabel('填入小節預覽',{exact:true});await expect(plan).toContainText('Bar 1');await expect(plan).toContainText('小手拉');await expect(plan).toContainText('Bar 4 已有歌詞，保留');
  expect(saves).toHaveLength(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const {violations}=await new AxeBuilder({page}).include('.lyric-fill').withTags(['wcag2a','wcag2aa','wcag22aa']).analyze();expect(violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target).join(', ')}`)).toEqual([]);
  if(process.env.GUITARSCRIBE_SHOT)await page.screenshot({path:process.env.GUITARSCRIBE_SHOT,fullPage:true});
  await page.getByRole('button',{name:'填入 3 個小節',exact:true}).click();
  await expect.poll(lyrics).toEqual([[1,'小手拉大'],[2,'手'],[3,'一起去'],[4,'走走']]);expect(saves).toHaveLength(1);
  // Checking a bar: hear it, move a word over the barline, Enter takes the mark away.
  const bar1=page.getByRole('button',{name:'編輯 Bar 1 歌詞：小手拉大（待確認）',exact:true});await bar1.click();
  await page.getByRole('button',{name:'最後一字移到下一小節',exact:true}).click();
  await expect(page.getByRole('textbox',{name:'Bar 1 歌詞',exact:true})).toHaveValue('小手拉');await expect.poll(lyrics).toEqual([[1,'小手拉'],[2,'大手'],[3,'一起去'],[4,'走走']]);
  await page.getByRole('textbox',{name:'Bar 1 歌詞',exact:true}).press('Enter');await expect(page.getByRole('textbox',{name:'Bar 2 歌詞',exact:true})).toHaveValue('大手');
  await page.getByRole('textbox',{name:'Bar 2 歌詞',exact:true}).press('Escape');
  await expect(page.getByRole('button',{name:'編輯 Bar 1 歌詞：小手拉',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'編輯 Bar 3 歌詞：一起去（待確認）',exact:true})).toBeVisible();
});
test('PBI-14a plain text: tap each line while the song plays, then fill',async({page})=>{
  const {lyrics}=await fillSetup(page);await quickLyrics(page,'主歌\n小手拉大手\n一起去走走');
  const fill=page.getByRole('button',{name:'預覽填入小節',exact:true}),tap=page.getByRole('button',{name:'這句從這裡開始',exact:true});
  await expect(fill).toBeDisabled();await expect(page.locator('.marking-current')).toContainText('小手拉大手');
  await page.getByRole('button',{name:'播放原曲',exact:true}).click();await expect(tap).toBeEnabled();await tap.click();
  await expect(page.locator('.playback-status')).toContainText(/播放中 · 4\./,{timeout:9000});await tap.click();await page.getByRole('button',{name:'暫停原曲',exact:true}).click();
  await expect(page.getByLabel('歌詞時間',{exact:true})).toContainText('2／2 句');await fill.click();
  await page.getByRole('button',{name:/^填入 \d 個小節$/}).click();
  await expect.poll(()=>lyrics().map((r:any)=>r[1]).join('').replace(/ /g,'')).toBe('小手拉大手一起去走走');
  // The words are in the bars now, not shown a second time as loose notes.
  await expect(page.locator('.located-lyric')).toHaveCount(0);
});

// Found by remote CI (2026-12-24): after a stop at 5.0 s, a replay from the start showed 5.0 for a moment, on the sheet and the tap pad.
test('PBI-13e starting again shows the new position at once, never the place where playback stopped before',async({page})=>{
  await marksSetup(page);await page.getByRole('button',{name:'填寫 Bar 3 歌詞',exact:true}).click();
  await page.getByRole('button',{name:'重聽 Bar 3',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中');await settled(page);
  await page.getByRole('textbox',{name:'Bar 3 歌詞',exact:true}).press('Escape');await page.getByRole('button',{name:'填寫 Bar 1 歌詞',exact:true}).click();
  await page.evaluate(()=>{const el=document.querySelector('.playback-status')!,seen:string[]=(window as any).__status=[];new MutationObserver(()=>seen.push(el.textContent??'')).observe(el,{childList:true,subtree:true,characterData:true});});
  await page.getByRole('button',{name:'重聽 Bar 1',exact:true}).click();await expect(page.locator('.playback-status')).toContainText(/播放中 · [01]\.[5-9]/);
  const seen=(await page.evaluate(()=>(window as any).__status as string[])).filter(t=>t.includes('播放中'));
  expect(seen.length).toBeGreaterThan(1);expect(seen.filter(t=>/播放中 · [2-9]\./.test(t))).toEqual([]);
});

// PBI-14b (PO 2026-12-24, real song: "有超多問號"): 41 of 41 bars were marked although half the song had been split by hand with the same words.
const longBars=Array.from({length:16},(_,i)=>({number:i+1,start:i*2,end:i*2+2,label:`Bar ${i+1}`,kind:'metered',grid_id:'g'})) as any[];
const longSong=(rows:any[])=>({...score,song:{...score.song,duration_seconds:32},beats:Array.from({length:64},(_,i)=>({time:i/2,beat:i%4+1,measure:Math.floor(i/4)+1})),bar_notes:rows.map(([bar,lyric])=>({bar,lyric,notation:''}))} as any);
const fillLong=(rows:any[],lrc:string)=>{const s=longSong(rows),p=planFill(s,longBars,timedLines(pastedDocument(lrc,true),s).lines);return p.bars.map((b:any)=>[b.bar,b.text,b.check]);};
test('PBI-14b words split by hand once are split the same way when they come back, without a question mark',()=>{
  const typed=[[1,'小'],[2,'手拉大手'],[3,'跟我走']],lrc='[00:01.60]小手拉大手跟我走\n[00:08.00]風吹過\n[00:17.50]小手拉大手跟我走\n[00:26.00]完';
  const again=fillLong(typed,lrc).filter((r:any)=>r[0]>=9&&r[0]<=11);
  expect(again).toEqual([[9,'小',false],[10,'手拉大手',false],[11,'跟我走',false]]);
  // Same number of syllables and breaks, other words: the same split, but to be checked once, at the start of the line.
  expect(fillLong(typed,lrc.replace(/(17.50\]).*/,'$1春夏秋冬又一年了')).filter((r:any)=>r[0]>=9&&r[0]<=11)).toEqual([[9,'春',true],[10,'夏秋冬又',false],[11,'一年了',false]]);
  // Split in two different ways before: the words are placed, and the line is marked.
  const twice=fillLong([...typed,[9,'小手拉'],[10,'大手跟'],[11,'我走']],lrc.replace('26.00]完','25.60]小手拉大手跟我走'));
  expect(twice.filter((r:any)=>r[0]>=12).map((r:any)=>r[1]).join('')).toBe('小手拉大手跟我走');expect(twice.filter((r:any)=>r[2]&&r[0]>=12)).toHaveLength(1);
});
test('PBI-14b the pace is learned from bars already typed, and an unsure line is marked once',()=>{
  // Four syllables a bar, then two bars of nothing: the pause must not stretch the words.
  const typed=[[1,'一二三四'],[2,'五六七八']],rows=fillLong(typed,'[00:00.00]一二三四五六七八\n[00:08.00]春天的花開在山坡上了\n[00:16.00]完');
  expect(rows.filter((r:any)=>r[0]<9)).toEqual([[5,'春天的花',true],[6,'開在山坡',false],[7,'上了',false]]);
});
test('PBI-14b a copied split never runs into the next line; typed words count for one line only',()=>{
  // The first time the line ends slowly (3 bars); the second time the next line comes after 2.
  const rows=fillLong([[1,'小手'],[2,'拉大'],[3,'手']],'[00:00.00]小手拉大手\n[00:16.00]小手拉大手\n[00:19.00]風吹過山\n[00:26.00]完');
  const at=(text:string)=>rows.filter((r:any)=>r[1].includes(text)).map((r:any)=>r[0]);
  expect(Math.max(...at('手'))).toBeLessThanOrEqual(Math.min(...at('風')));expect(rows.map((r:any)=>r[1]).join('').replace(/ /g,'')).toBe('小手拉大手風吹過山完');
  expect(rows.find((r:any)=>r[0]===9)[2]).toBe(true);
});

// PBI-18 (PO 2026-12-31): after aligning, everything can sit one or two beats off; drag the chords over the bars, whole beats at a time.
import {moveChordsOverBars} from '../src/barShift';
const thirdBeatChords=[[0,1,'C'],[1,3,'G'],[3,5,'C'],[5,7,'G'],[7,8,'C']].map(([start,end,symbol],i)=>({...score.chords[0],id:`k${i}`,start,end,symbol}));
const placeOf=(s:any,t:number)=>{const b=s.beats.find((x:any)=>Math.abs(x.time-t)<1e-5);return [b.measure,b.beat];};
const moved=(s:any,beats:number)=>{const r=moveChordsOverBars(s,beats);if('error' in r)throw new Error(r.error);return r.score as any;};
test('PBI-18 moving chords over the bars changes which beat is beat 1, never a chord\'s time',()=>{
  const s={...score,chords:thirdBeatChords} as any,frozen=JSON.stringify(s);
  expect(placeOf(s,1)).toEqual([1,3]);
  const left=moved(s,-2);
  expect([1,3,5,7].map(t=>placeOf(left,t)[1])).toEqual([1,1,1,1]);
  expect(left.chords).toEqual(s.chords);expect(placeOf(moved(s,1),1)[1]).toBe(4);
  expect(JSON.stringify(s)).toBe(frozen);
  // Back again is the same grid, with no rounding left behind.
  expect(moved(left,2).beats.map((b:any)=>[b.time,b.beat,b.measure])).toEqual(s.beats.map((b:any)=>[b.time,b.beat,b.measure]));
  let turns=applyConstantGrid(s,{bpm:115.4,beatsPerBar:4,anchor:.46}) as any;const times=turns.beats.map((b:any)=>b.time);
  for(let i=0;i<8;i++)turns=moved(turns,-1);
  for(const [i,b] of turns.beats.entries())expect(Math.abs(b.time-times[i])).toBeLessThan(2e-6);
});
test('PBI-18 lyrics and jianpu move the same beats as the bar they are in, also when bar 1 changes place',()=>{
  const s={...score,chords:thirdBeatChords,bar_notes:[{bar:1,lyric:'甲',notation:''},{bar:3,lyric:'乙',notation:'5'}]} as any;
  const startOf=(x:any,lyric:string)=>{const bar=x.bar_notes.find((n:any)=>n.lyric===lyric).bar;return x.beats.find((b:any)=>b.measure===bar&&b.beat===1)?.time;};
  expect(startOf(s,'乙')).toBe(4);
  expect(startOf(moved(s,-2),'乙')).toBe(5);
  // One beat to the right: bar lines go half a second earlier, and bar 1 becomes the pickup.
  const right=moved(s,1);expect(startOf(right,'乙')).toBe(3.5);expect(right.bar_notes.map((n:any)=>n.bar)).toEqual([0,2]);
  expect(moveChordsOverBars({...s,bar_notes:[{bar:0,lyric:'弱起',notation:''}],beats:right.beats,analysis:right.analysis,provenance:right.provenance} as any,3)).toEqual({error:expect.stringContaining('弱起')});
});
test('PBI-18 a grid with uneven beats keeps every beat time; a chosen song start stays on a bar line',()=>{
  const beats=score.beats.map((b:any,i:number)=>({...b,time:+(b.time+(i%3)*.03).toFixed(3)})),s={...score,beats,chords:thirdBeatChords,song_range:{start:beats[4].time,end:8}} as any,left=moved(s,-1);
  expect(left.beats.map((b:any)=>b.time)).toEqual(beats.map((b:any)=>b.time));
  expect(left.beats.slice(0,6).map((b:any)=>[b.measure,b.beat])).toEqual([[0,4],[1,1],[1,2],[1,3],[1,4],[2,1]]);
  expect(left.song_range).toEqual({start:beats[1].time,end:8});
});
test('PBI-18 chords are dragged over the bars by whole beats and one undo brings them back',async({page})=>{
  await setup(page,{...score,chords:thirdBeatChords});
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'shifted'}});});
  const group=page.getByRole('group',{name:'和弦左右移拍',exact:true});await group.getByText('和弦差一兩拍？左右拖拉').click();
  const area=group.getByLabel('左右拖拉和弦',{exact:true}),box=(await area.boundingBox())!,beat=box.width/8,y=box.y+box.height/2;
  const drag=async(beats:number)=>{await page.mouse.move(box.x+box.width/2,y);await page.mouse.down();await page.mouse.move(box.x+box.width/2+beats*beat/2,y);await page.mouse.move(box.x+box.width/2+beats*beat,y);};
  await area.scrollIntoViewIfNeeded();Object.assign(box,await area.boundingBox());
  // Less than half a beat is no move.
  await drag(-.3);await page.mouse.up();await page.waitForTimeout(300);expect(saved).toBeUndefined();
  await drag(-2.2);await expect(group.getByRole('status')).toContainText('放開：往左移 2 拍');await page.mouse.up();
  await expect(group.getByRole('status')).toContainText('已往左移 2 拍');
  await expect.poll(()=>saved?.score?.beats.find((b:any)=>b.time===1)?.beat).toBe(1);
  expect(saved.score.chords.map((c:any)=>c.start)).toEqual([0,1,3,5,7]);
  await expect(page.getByRole('group',{name:'拍格',exact:true})).toContainText('第 1 小節從 1.00 秒開始');
  await expect(page.getByLabel('Bar 1',{exact:true}).locator('button[data-chord-id]').first()).toHaveText(/^G/);
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(page.getByRole('group',{name:'拍格',exact:true})).toContainText('第 1 小節從 0.00 秒開始');
});
test('PBI-18 buttons and the suggestion move the chords too, on a phone without sideways scrolling',async({page})=>{
  await page.setViewportSize({width:320,height:740});await setup(page,{...score,chords:thirdBeatChords});
  const group=page.getByRole('group',{name:'和弦左右移拍',exact:true}),summary=page.getByRole('group',{name:'拍格',exact:true});await group.getByText('和弦差一兩拍？左右拖拉').click();
  await expect(group).toContainText('換和弦最常落在第 3 拍');
  await group.getByRole('button',{name:'和弦往左一拍',exact:true}).click();await expect(summary).toContainText('第 1 小節從 0.50 秒開始');
  await group.getByRole('button',{name:'和弦往右一拍',exact:true}).click();await expect(summary).toContainText('第 1 小節從 0.00 秒開始');
  await group.getByRole('button',{name:'把第 3 拍移到第 1 拍',exact:true}).click();await expect(summary).toContainText('第 1 小節從 1.00 秒開始');
  await expect(group).not.toContainText('換和弦最常落在第');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

// PBI-18b (PO 2026-12-31): only the song from some bar on is off, e.g. after an extra half bar; what comes before must stay.
import {moveChordsFromBar,shortBars} from '../src/barShift';
import {rootGridFromScore} from '../src/rootPracticeGrid';
const eightBars={...score,song:{...score.song,duration_seconds:16},beats:Array.from({length:32},(_,i)=>({time:i/2,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1}))};
/** Right for three bars; from bar 4 on the chords change on beat 3. */
const lateHalf=[[0,2,'C'],[2,4,'G'],[4,7,'C'],[7,9,'G'],[9,11,'F'],[11,13,'C'],[13,15,'G'],[15,16,'C']].map(([start,end,symbol],i)=>({...score.chords[0],id:`h${i}`,start,end,symbol}));
const lengths=(s:any)=>{const n:Record<number,number>={};for(const b of s.beats)n[b.measure]=(n[b.measure]??0)+1;return Object.values(n);};
const movedFrom=(s:any,bar:number,beats:number)=>{const r=moveChordsFromBar(s,bar,beats);if('error' in r)throw new Error(r.error);return r as any;};
test('PBI-18b from a bar on the bar lines move, the bars before stay, and the difference is one short bar',()=>{
  const s={...eightBars,chords:lateHalf} as any,frozen=JSON.stringify(s);
  // Two beats to the left: the bar lines from bar 4 on come two beats later.
  const left=movedFrom(s,4,-2);
  expect(lengths(left.score)).toEqual([4,4,4,2,4,4,4,4,2]);expect([left.bar,left.short]).toEqual([5,{bar:4,beats:2}]);expect(shortBars(left.score)).toEqual([{bar:4,beats:2}]);
  expect([7,9,11,13,15].map(t=>placeOf(left.score,t)[1])).toEqual([1,1,1,1,1]);expect(left.score.beats.slice(0,12)).toEqual(s.beats.slice(0,12));
  // To the right instead, bar 3 gives the beats up and nothing is renumbered.
  const right=movedFrom(s,4,1);expect(lengths(right.score)).toEqual([4,4,3,4,4,4,4,4,1]);expect([right.bar,right.short]).toEqual([4,{bar:3,beats:3}]);
  for(const r of [left,right]){expect(r.score.chords).toEqual(s.chords);expect(r.score.beats.map((b:any)=>b.time)).toEqual(s.beats.map((b:any)=>b.time));}
  // Back again, and step by step, ends where it began.
  expect(movedFrom(left.score,left.bar,2).score.beats).toEqual(s.beats);expect(movedFrom(right.score,right.bar,-1).score.beats).toEqual(s.beats);
  let step={score:s,bar:4} as any;for(let i=0;i<4;i++)step=movedFrom(step.score,step.bar,-1);expect(step.score.beats).toEqual(s.beats);expect(step.bar).toBe(5);
  expect(JSON.stringify(s)).toBe(frozen);
});
test('PBI-18b any bar, any number of beats and any meter gives numbered bars that are never too long, and can be taken back',()=>{
  for(const [perBar,meter] of [[2,'2/4'],[3,'3/4'],[4,'4/4'],[6,'6/8']] as const)for(const pickup of [0,1])for(let bar=2;bar<=4;bar++)for(let beats=1-perBar;beats<perBar;beats++){
    if(!beats)continue;
    const s={...eightBars,analysis:{...score.analysis,time_signature:meter},beats:Array.from({length:32},(_,i)=>{const k=i-pickup;return {time:i/2,beat:((k%perBar)+perBar)%perBar+1,measure:Math.floor(k/perBar)+1,confidence:1};})} as any;
    const r=movedFrom(s,bar,beats),b=r.score.beats;
    expect(b.every((x:any,i:number)=>x.beat<=perBar&&(!i||x.beat===b[i-1].beat+1&&x.measure===b[i-1].measure||x.beat===1&&x.measure===b[i-1].measure+1)),`${meter} ${bar} ${beats}`).toBe(true);
    expect(shortBars(r.score)).toEqual(r.short?[r.short]:[]);expect(movedFrom(r.score,r.bar,-beats).score.beats,`${meter} ${bar} ${beats} back`).toEqual(s.beats);
  }
});
test('PBI-18b lyrics, jianpu and sections stay with their beats; what would lose its place is refused',()=>{
  const s={...eightBars,chords:lateHalf,bar_notes:[{bar:3,lyric:'甲',notation:''},{bar:5,lyric:'乙',notation:'5 5 5 5'}],sections:[{id:'a',label:'v',display_label:'主歌',from_bar:1},{id:'b',label:'c',display_label:'副歌',from_bar:5}]} as any;
  const left=movedFrom(s,4,-2).score;
  expect(left.bar_notes.map((n:any)=>n.bar)).toEqual([3,6]);expect(left.sections.map((x:any)=>x.from_bar)).toEqual([1,6]);
  expect(left.beats.find((b:any)=>b.measure===6&&b.beat===1).time).toBe(9);
  const written={...s,bar_notes:[{bar:3,lyric:'',notation:'1 2 3 4'}]};
  expect(moveChordsFromBar(written,4,1)).toEqual({error:expect.stringContaining('第 3 小節會變短')});expect(moveChordsFromBar(written,4,-1)).toHaveProperty('score');
  expect(moveChordsFromBar({...s,bar_notes:[{bar:8,lyric:'尾',notation:''}]},4,3)).toHaveProperty('score');
  expect(moveChordsFromBar(s,1,1)).toEqual({error:expect.stringContaining('整首')});
  // A short bar with words in it is not taken away.
  const short={...left,bar_notes:[{bar:4,lyric:'嘿',notation:''}]};expect(moveChordsFromBar(short,5,2)).toEqual({error:expect.stringContaining('第 4 小節會變短')});
});
test('BUG-LASTSECTION-01 a last section on a cut-off bar does not hold the chords: it starts at the new last bar, and that is said',()=>{
  // One beat after bar 8 is all the last section has.
  const beats=Array.from({length:33},(_,i)=>({time:i/2,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),part=(id:string,from_bar:number,display_label:string)=>({id,label:'x',display_label,from_bar,snap_seconds:0});
  const s={...eightBars,song:{...score.song,duration_seconds:16.4},beats,chords:lateHalf,sections:[part('a',1,'主歌'),part('b',9,'尾奏')]} as any,left=movedFrom(s,4,-2);
  expect(left.score.beats.at(-1).measure).toBe(9);expect(left.score.sections.map((x:any)=>x.from_bar)).toEqual([1,9]);expect(left.section).toEqual({name:'尾奏',bar:9});expect(left.score.sections[1]).toMatchObject({id:'b',display_label:'尾奏'});
  expect(movedFrom(s,4,2).section).toBeNull();
  // Where another section already starts there, nothing may be lost.
  expect(moveChordsFromBar({...s,sections:[...s.sections.slice(0,1),part('c',8,'副歌'),s.sections[1]]},4,-2)).toEqual({error:expect.stringContaining('段落')});
});
test('PBI-18b a song with a short bar still moves as a whole, and a hand-set tempo stays exact',()=>{
  const hand=applyConstantGrid({...eightBars,chords:lateHalf} as any,{bpm:115.4,beatsPerBar:4,anchor:.46}) as any,part=movedFrom(hand,4,-2).score;
  expect(gridFromScore(part)).toEqual({bpm:115.4,beatsPerBar:4,anchor:.46});expect(rootGridFromScore(part)).toBeNull();
  const whole=moved(part,-1);expect(shortBars(whole)).toEqual([{bar:4,beats:2}]);expect(whole.beats.map((b:any)=>b.time)).toEqual(hand.beats.map((b:any)=>b.time));
  expect(moved(whole,1).beats.map((b:any)=>[b.beat,b.measure])).toEqual(part.beats.map((b:any)=>[b.beat,b.measure]));
  const back=movedFrom(part,5,2).score;expect(back.beats).toEqual(hand.beats);expect(rootGridFromScore(back)).toEqual(rootGridFromScore(hand));
});
test('PBI-18b the later half is dragged alone on a phone, the short bar is named, and one undo brings it back',async({page})=>{
  await page.setViewportSize({width:320,height:740});await setup(page,{...eightBars,chords:lateHalf});
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'part'}});});
  const group=page.getByRole('group',{name:'和弦左右移拍',exact:true}),summary=page.getByRole('group',{name:'拍格',exact:true});await group.getByText('和弦差一兩拍？左右拖拉').click();
  await group.getByLabel('移動範圍',{exact:true}).selectOption('from');await group.getByLabel('從第幾小節開始',{exact:true}).selectOption('4');
  await expect(group).toContainText('第 4 小節起，換和弦最常落在第 3 拍');
  const area=group.getByLabel('左右拖拉和弦',{exact:true});await area.scrollIntoViewIfNeeded();const box=(await area.boundingBox())!,y=box.y+box.height/2,beat=box.width/8,x=box.x+box.width*.8;
  const still=area.locator('.stays').first(),before=(await still.boundingBox())!.x;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x-beat,y);await page.mouse.move(x-beat*2.1,y);
  await expect(group.getByRole('status')).toContainText('放開：往左移 2 拍');expect((await still.boundingBox())!.x).toBe(before);await page.mouse.up();
  await expect(group.getByRole('status')).toContainText('第 4 小節起已往左移 2 拍：交界的第 4 小節只有 2 拍');await expect(summary).toContainText('第 4 小節 2 拍');
  await expect.poll(()=>saved?.score?.beats.find((b:any)=>b.time===7)?.beat).toBe(1);expect(saved.score.chords.map((c:any)=>c.start)).toEqual(lateHalf.map(c=>c.start));
  await expect(page.getByLabel('Bar 3',{exact:true}).locator('button[data-chord-id]').first()).toHaveText(/^C/);await expect(page.getByLabel('Bar 5',{exact:true}).locator('button[data-chord-id]').first()).toHaveText(/^G/);
  await expect(page.getByLabel('Bar 4',{exact:true}).locator('.measure-beat')).toHaveCount(2);
  await expect(group.getByLabel('從第幾小節開始',{exact:true})).toHaveValue('5');await expect(group).not.toContainText('換和弦最常落在第');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'復原',exact:true}).click();await expect(summary).not.toContainText('第 4 小節 2 拍');
});

// BUG-SHIFTVIEW-01 (PO 2027-01-01): correcting later bars, the controls were out of sight of the sheet and the strip showed other chords.
const driftingSong=()=>{
  // Beats drift, as analysed ones do; names are long, and some chords last over a bar line.
  const beats=Array.from({length:160},(_,i)=>({time:+(.3+i*.5+Math.sin(i/25)*.6).toFixed(3),beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),names=['C#m7','F#m7b5','B7sus4','Emaj7','A'],at=(i:number)=>beats[i]?.time??81;
  const starts=[0,...Array.from({length:60},(_,k)=>2+Math.floor(k*2.6))];
  return {...score,song:{...score.song,duration_seconds:81},beats,chords:starts.map((b,i)=>({...score.chords[0],id:`l${i}`,start:at(b),end:at(starts[i+1]??160),symbol:names[i%5]}))} as any;
};
for(const size of [{width:320,height:740},{width:390,height:844},{width:1280,height:800}])test(`BUG-SHIFTVIEW-01 later bars are corrected with the sheet in sight (${size.width} px)`,async({page})=>{
  const song=driftingSong();await page.setViewportSize(size);await setup(page,song);
  // Names are measured as they stand on the screen: on one phone they are drawn wider than the font of the page tells.
  if(size.width===390)await page.addStyleTag({content:'.beat-shift-name{letter-spacing:2px}'});
  const group=page.getByRole('group',{name:'和弦左右移拍',exact:true}),area=group.getByLabel('左右拖拉和弦',{exact:true});await group.getByText('和弦差一兩拍？左右拖拉').click();
  const bar=(n:number)=>page.getByLabel(`Bar ${n}`,{exact:true}),dock=page.locator('.beat-shift-dock');
  const inSight=async(n:number)=>{const b=(await bar(n).boundingBox())!,d=(await dock.boundingBox())!;return b.y>=0&&b.y+b.height<=size.height+1&&(b.y+b.height<=d.y+1||b.x+b.width<=d.x+1||b.x>=d.x+d.width-1);};
  const shownBars=async()=>(await area.locator('.beat-shift-line b').allInnerTexts()).map(t=>Number(t.match(/\d+/)![0]));
  /** The strip names the same chords, in the same order, as the sheet does for the same bars. */
  const same=async()=>{const bars=await shownBars();expect(bars.length).toBeGreaterThan(0);const sheet:string[]=[];let whole=0;
    for(const n of bars){if(n===bars.at(-1))whole=sheet.length;for(const id of await bar(n).locator('button[data-chord-id]').evaluateAll(e=>e.map(x=>(x as HTMLElement).dataset.chordId!)))if(sheet.at(-1)!==id)sheet.push(id);}
    // After a short bar the strip ends within the last of its bars.
    const names=(await area.locator('.beat-shift-name').allInnerTexts()).map(t=>t.replace(' —',''));expect(names.length).toBeGreaterThanOrEqual(bars.length>2?whole:sheet.length);
    expect(names).toEqual(sheet.slice(0,names.length).map(id=>song.chords.find((c:any)=>c.id===id).symbol));
    const box=(await area.boundingBox())!;for(const n of await area.locator('.beat-shift-name').all()){const b=(await n.boundingBox())!;expect(b.x).toBeGreaterThanOrEqual(box.x-1);expect(b.x+b.width).toBeLessThanOrEqual(box.x+box.width+1);}};
  await expect.poll(()=>inSight(1)).toBe(true);await same();
  // The font of the page may come only now, and be wider than the one before it.
  if(size.width===1280){await page.evaluate(async()=>{const wide=new FontFace('Space Grotesk','local("DejaVu Sans Bold"),local("Verdana Bold"),local("Arial Black")',{weight:'700'});document.fonts.add(wide);await wide.load();});await page.waitForTimeout(100);await same();}
  const place=await dock.boundingBox();
  // Scrolled to later bars, the strip shows those, and the controls have not moved.
  await bar(24).evaluate(e=>window.scrollBy(0,e.getBoundingClientRect().top-10));await expect.poll(async()=>(await shownBars())[0]).toBeGreaterThan(18);
  expect(await dock.boundingBox()).toEqual(place);
  const [now]=await shownBars();expect(await inSight(now)).toBe(true);await same();
  for(let i=0;i<3;i++){const [last]=await shownBars();await group.getByRole('button',{name:'看後面的小節',exact:true}).click();await expect.poll(async()=>(await shownBars())[0]).toBe(last+2);await expect.poll(()=>inSight(last+2)).toBe(true);await same();}
  // Moved as a whole from here, the player is told that the bars before moved too.
  await group.getByRole('button',{name:'和弦往左一拍',exact:true}).click();await expect(group.getByRole('status')).toContainText('前面的小節也一起移了');
  await group.getByRole('button',{name:'復原移拍',exact:true}).click();await expect(group.getByRole('status')).not.toContainText('前面的小節也一起移了');
  // From the bar in sight on; the effect shows on the sheet, and is taken back beside the controls.
  await group.getByLabel('移動範圍',{exact:true}).selectOption('from');const from=Number(await group.getByLabel('從第幾小節開始',{exact:true}).inputValue());expect(from).toBeGreaterThan(18);await same();
  const head=await bar(from).innerText(),before=await bar(3).innerText();
  await group.getByRole('button',{name:'和弦往左一拍',exact:true}).click();await expect(group.getByRole('status')).toContainText(`第 ${from} 小節起已往左移 1 拍`);
  await expect.poll(()=>inSight(from)).toBe(true);expect(await bar(from).innerText()).not.toBe(head);expect(await bar(3).innerText()).toBe(before);await same();
  await group.getByRole('button',{name:'復原移拍',exact:true}).click();await expect.poll(()=>bar(from).innerText()).toBe(head);await expect(group.getByRole('button',{name:'復原移拍',exact:true})).toBeDisabled();await same();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(size.width>1000){await group.getByRole('button',{name:'移到左側',exact:true}).click();expect((await dock.boundingBox())!.x).toBe(0);expect(await inSight(from)).toBe(true);await group.getByRole('button',{name:'移到右側',exact:true}).click();}
  // The last bars can be scrolled free of the panel, and the panel goes away.
  await bar(40).evaluate(e=>window.scrollBy(0,e.getBoundingClientRect().top-10));expect(await inSight(40)).toBe(true);
  await group.getByRole('button',{name:'收起',exact:true}).click();await expect(dock).toBeHidden();await expect(page.locator('.shift-shown')).toHaveCount(0);
});

// PBI-07i (PO 2027-01-01): mark a few bar lines on the low-frequency picture and have all the others laid out again.
import {nearestOnset,planBarMarks,savedBarMarks} from '../src/barMarks';
import {MANUAL_GRID_VERSION} from '../src/constantBeatGrid';
/** Real bar lines of 24 bars; `pace` gives the seconds per beat in each bar. */
const played=(pace:(bar:number)=>number)=>{const downs=[1];for(let b=0;b<24;b++)downs.push(downs[b]+4*pace(b));return downs;};
const evenSong=(over:any={})=>({...applyConstantGrid({...score,song:{...score.song,duration_seconds:60},chords:[{...score.chords[0],end:60}]} as any,{bpm:120,beatsPerBar:4,anchor:1}),...over}) as any;
const barLines=(s:any)=>s.beats.filter((b:any)=>b.beat===1).map((b:any)=>b.time);
const laidOut=(s:any,marks:number[],choices?:any)=>{const r=planBarMarks(s,marks,choices);if('error' in r)throw new Error(r.error);return r;};
test('PBI-07i a few marked bar lines bring every other one onto a song that slows down',()=>{
  const real=played(b=>.5+.0015*b),s=evenSong(),frozen=JSON.stringify(s);
  // Without marks the last bars are far off.
  expect(Math.abs(barLines(s)[22]-real[22])).toBeGreaterThan(1);
  const plan=laidOut(s,[real[0],real[8],real[16],real[23]]),lines=barLines(plan.score);
  expect(plan.spans.map(x=>x.chosen?.bars)).toEqual([8,8,7]);expect(plan.spans.every(x=>!x.why)).toBe(true);
  for(const [i,t] of real.slice(0,24).entries())expect(Math.abs(lines[i]-t),`bar ${i+1}`).toBeLessThan(.06);
  for(const i of [0,8,16,23])expect(lines[i]).toBeCloseTo(real[i],5);
  expect(plan.score!.chords).toEqual(s.chords);expect(plan.score!.beats.at(-1)!.measure).toBeGreaterThanOrEqual(24);
  expect(savedBarMarks(plan.score!)).toEqual([real[0],real[8],real[16],real[23]]);expect(savedBarMarks(moved(plan.score,1))).toEqual([]);expect(JSON.stringify(s)).toBe(frozen);
  // Marking the same lines again changes nothing.
  const again=laidOut(plan.score,savedBarMarks(plan.score!)).score!;for(const [i,b] of again.beats.entries())expect(Math.abs(b.time-plan.score!.beats[i].time)).toBeLessThan(1e-5);
});
test('PBI-07i two marks on a steady song give one even grid that the root page can follow',()=>{
  const step=60/118,plan=laidOut(evenSong(),[1.2,1.2+step*4*12]);
  expect(plan.score!.provenance.tempo_map_version).toBe(MANUAL_GRID_VERSION);expect(gridFromScore(plan.score!)!.bpm).toBeCloseTo(118,3);expect(rootGridFromScore(plan.score!)!.anchor).toBeCloseTo(1.2,5);
  expect(plan.score!.analysis.bpm).toBeCloseTo(118,3);
});
test('PBI-07i an extra half bar or a very long stretch is asked, never guessed',()=>{
  const s=evenSong(),half=planBarMarks(s,[1,18]) as any;
  expect(half.score).toBeNull();expect(half.spans[0]).toMatchObject({why:'between',chosen:null});expect(half.spans[0].options.map((o:any)=>[o.bars,o.rest])).toEqual([[8,0],[8,2],[9,0]]);
  const key=half.spans[0].key,short=laidOut(s,[1,18],{[key]:34}).score!;
  expect(shortBars(short)).toEqual([{bar:9,beats:2}]);expect(placeOf(short,18)).toEqual([10,1]);expect(barLines(short).slice(0,9)).toEqual(barLines(s).slice(0,9));
  expect(shortBars(laidOut(s,[1,18],{[key]:36}).score!)).toEqual([]);
  const whole=applyConstantGrid(evenSong({song:{...score.song,duration_seconds:200}}),{bpm:120,beatsPerBar:4,anchor:1}) as any;
  expect((planBarMarks(whole,[1,81]) as any).spans[0].why).toBe('far');expect((planBarMarks(whole,[1,41,81]) as any).spans.map((x:any)=>x.why)).toEqual([null,null]);
  expect(planBarMarks(s,[1])).toEqual({error:expect.stringContaining('至少標 2 條')});expect(planBarMarks(s,[1,1.5])).toEqual({error:expect.stringContaining('太近')});
});
test('PBI-07i words, jianpu, sections and a chosen start stay with their bars',()=>{
  const s=evenSong({bar_notes:[{bar:1,lyric:'甲',notation:''},{bar:12,lyric:'乙',notation:'1 2 3 4'}],sections:[{id:'a',label:'v',display_label:'主歌',from_bar:1},{id:'b',label:'c',display_label:'副歌',from_bar:10}],song_range:{start:5,end:60}});
  const same=laidOut(s,[1.03,1.03+2.04*8,1.03+2.04*8+2.02*8]).score!;
  expect(same.bar_notes!.map((n:any)=>n.bar)).toEqual([1,12]);expect(same.song_range!.start).toBeCloseTo(1.03+4.08,5);expect(same.sections!.map((x:any)=>x.from_bar)).toEqual([1,10]);
  // An extra half bar before the second mark: everything after it moves on by one bar.
  const more=laidOut(s,[1,18],{'1-18':34}).score!;expect(more.bar_notes!.map((n:any)=>n.bar)).toEqual([1,13]);expect(more.sections!.map((x:any)=>x.from_bar)).toEqual([1,11]);
  // When a bar more fits before the first mark, bar 1 is still the first bar line of the recording.
  const room=laidOut(s,[2.6,18.6]).score!;expect(barLines(room)[0]).toBeCloseTo(.6,5);
  expect(room.bar_notes!.map((n:any)=>room.beats.find((b:any)=>b.measure===n.bar&&b.beat===1)!.time)).toEqual([.6,22.6]);
  expect(planBarMarks({...s,bar_notes:[{bar:9,lyric:'丙',notation:''}]},[1,18],{'1-18':32})).toHaveProperty('score');
});
test('PBI-07i any meter, pickup and marked places give numbered beats in order',()=>{
  let tried=0;
  for(const perBar of [2,3,4,6])for(const anchor of [0,.3,1.1])for(const stretch of [.94,.99,1,1.02,1.06])for(const at of [[0,7],[3,9],[2,5,14],[12,13]]){
    const s=applyConstantGrid({...score,song:{...score.song,duration_seconds:60}} as any,{bpm:150,beatsPerBar:perBar,anchor}),bar=.4*perBar,marks=at.map(n=>+(anchor+.02+n*bar*stretch).toFixed(3)),r=planBarMarks(s as any,marks);
    if('error' in r||!r.score)continue;
    tried++;const b=r.score.beats,name=`${perBar} ${anchor} ${stretch} ${at}`;
    expect(b.every((x:any,i:number)=>!i||x.time>b[i-1].time+.05&&(x.beat===b[i-1].beat+1&&x.measure===b[i-1].measure||x.beat===1&&x.measure===b[i-1].measure+1)),name).toBe(true);
    for(const m of marks)expect(b.some((x:any)=>x.beat===1&&Math.abs(x.time-m)<2.1e-3),name).toBe(true);
    expect(60-b[b.length-1].time,name).toBeLessThan(.5);expect(b[0].time,name).toBeLessThan(.5);
  }
  expect(tried).toBeGreaterThan(150);
});
test('PBI-07i a mark goes to the start of the nearest low sound, and stays where it is without one',()=>{
  const level=Array(100).fill(0);for(let i=50;i<60;i++)level[i]=1-(i-50)*.08;
  expect(Math.abs(nearestOnset(level,10,.01,10.56)-10.5)).toBeLessThan(.02);expect(nearestOnset(level,10,.01,10.2)).toBe(10.2);expect(nearestOnset([],0,.01,3)).toBe(3);
});
/** 24 s at 8 kHz: a low thump on every beat, louder on bar lines, slowing down from 120. Real bar lines are returned too. */
function slowingSong(){
  const rate=8000,seconds=24,downs=[.4],beats:number[]=[];for(let bar=0;downs[bar]<seconds;bar++){const step=.5+.002*bar;for(let k=0;k<4;k++)beats.push(downs[bar]+k*step);downs.push(downs[bar]+4*step);}
  const count=rate*seconds,buffer=Buffer.alloc(44+count*2);buffer.write('RIFF');buffer.writeUInt32LE(36+count*2,4);buffer.write('WAVEfmt ',8);buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);buffer.writeUInt32LE(rate,24);buffer.writeUInt32LE(rate*2,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(count*2,40);
  beats.forEach((t,i)=>{for(let n=0;n<rate*.25;n++){const at=Math.round(t*rate)+n;if(at<count)buffer.writeInt16LE(Math.round(Math.sin(2*Math.PI*80*n/rate)*Math.exp(-n/rate*14)*(i%4?9000:20000)),44+2*at);}});
  return {wav:buffer,downs};
}
for(const width of [320,1280])test(`PBI-07i bar lines marked on the low-frequency picture lay the whole song out again (${width} px)`,async({page})=>{
  const {wav,downs}=slowingSong(),song=applyConstantGrid({...score,song:{...score.song,duration_seconds:24},chords:[{...score.chords[0],end:24}]} as any,{bpm:120,beatsPerBar:4,anchor:.4}) as any;
  await page.setViewportSize({width,height:800});await setup(page,song);
  await page.route('**/api/v1/jobs/product-job/root-practice',r=>r.fulfill({json:{document:{source:{fingerprint:'f'.repeat(64)}}}}));
  await page.route('**/api/v1/jobs/product-job/root-practice/audio/spectrum?*',r=>r.fulfill({body:wav,contentType:'audio/wav'}));
  await page.route('**/api/v1/jobs/product-job/audio',r=>r.fulfill({body:wav,contentType:'audio/wav'}));
  // The player asked for the sound before it was there.
  await page.reload();await expect(page.getByRole('region',{name:'和弦核對'})).toBeVisible({timeout:15000});
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'laid-out'}});});
  const summary=page.getByRole('group',{name:'拍格',exact:true});await summary.getByRole('button',{name:'調整拍格',exact:true}).click();
  await page.getByRole('button',{name:'標小節線（速度會變）',exact:true}).click();
  const panel=page.getByRole('group',{name:'標小節線',exact:true}),area=panel.getByLabel('低頻圖，點一下標小節線',{exact:true}),status=panel.getByRole('status');
  await expect(panel.locator('canvas')).toHaveAttribute('data-ready','true',{timeout:15000});await expect(status).toContainText('至少標 2 條');
  const drawn=await panel.locator('canvas').evaluate((c:HTMLCanvasElement)=>{const d=c.getContext('2d')!.getImageData(0,0,c.width,c.height).data;let bright=0;for(let i=0;i<d.length;i+=4)if(d[i]>200)bright++;return bright;});expect(drawn).toBeGreaterThan(100);
  // The window shown is 8 s. A click a little beside the thump goes to its start.
  const click=async(start:number,t:number)=>{await area.scrollIntoViewIfNeeded();const box=(await area.boundingBox())!;await area.click({position:{x:(t-start)/8*box.width,y:60}});};
  await click(0,downs[0]+.06);await expect(panel.getByRole('button',{name:/^標線 /})).toHaveCount(1);
  const marked=async()=>(await panel.getByRole('button',{name:/^看標線 /}).allInnerTexts()).map(t=>{const [m,s]=t.split(':');return Number(m)*60+Number(s);});
  expect(Math.abs((await marked())[0]-downs[0])).toBeLessThan(.03);
  const later=page.getByRole('button',{name:'下一段',exact:true});await later.click();await later.click();await expect(panel.locator('canvas')).toHaveAttribute('data-ready','true',{timeout:15000});
  const near=downs.findIndex(t=>t>20);await click(16,downs[near]-.05);expect(Math.abs((await marked())[1]-downs[near])).toBeLessThan(.03);
  await expect(panel.getByRole('combobox')).toContainText(`${near} 小節`);await expect(status).toContainText('虛線是新的小節線');await expect(panel.locator('.preview-line').first()).toBeVisible();
  // Dragged away it goes along; the count is asked when it no longer fits, and nothing can be applied.
  const handle=panel.getByRole('button',{name:/^標線 /}),drag=async(seconds:number)=>{await handle.scrollIntoViewIfNeeded();const box=(await area.boundingBox())!,h=(await handle.boundingBox())!,x=h.x+h.width/2,y=h.y+h.height/2;await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+seconds/8*box.width/2,y);await page.mouse.move(x+seconds/8*box.width,y);await page.mouse.up();};
  await drag(1);await expect(handle).toHaveCount(1);expect(Math.abs((await marked())[1]-downs[near]-1)).toBeLessThan(.1);
  await expect(panel).toContainText('不是整數小節');await expect(panel.getByRole('button',{name:'套用到整首',exact:true})).toBeDisabled();
  await drag(-1);expect(Math.abs((await marked())[1]-downs[near])).toBeLessThan(.03);expect(saved).toBeUndefined();
  // Heard first: the original plays with the new lines, still nothing is saved.
  await panel.getByRole('button',{name:'試聽新小節線',exact:true}).click();await expect(panel.getByRole('button',{name:'停止試聽新小節線',exact:true})).toBeVisible();
  const light=page.getByLabel('目前拍子',{exact:true});await expect(light).toContainText(/第 \d+ 小節/);await expect.poll(()=>page.locator('.bar-mark-area .beat-playhead').count()).toBe(1);
  await panel.getByRole('button',{name:'停止試聽新小節線',exact:true}).click();await metronome(page).getByRole('button',{name:'停止',exact:true}).click();expect(saved).toBeUndefined();
  await panel.getByRole('button',{name:'套用到整首',exact:true}).click();await expect(status).toContainText('已重排整首的小節線');
  await expect.poll(()=>!!saved).toBe(true);const lines=barLines(saved.score);
  expect(Math.abs(lines[near]-downs[near])).toBeLessThan(.03);for(let i=0;i<=near;i++)expect(Math.abs(lines[i]-downs[i]),`bar ${i+1}`).toBeLessThan(.15);
  expect(saved.score.chords.map((c:any)=>[c.start,c.end])).toEqual([[0,24]]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await gridPage(page).getByRole('button',{name:'回到和弦譜',exact:true}).click();await expect(summary).not.toContainText('♩=120・');
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'復原',exact:true}).click();await expect(summary).toContainText('♩=120・');
});
test('PBI-07i three marks at a changing tempo are kept, heard as saved, and told on the page',async({page})=>{
  const {downs}=slowingSong(),song=applyConstantGrid({...score,song:{...score.song,duration_seconds:24},chords:[{...score.chords[0],end:24}]} as any,{bpm:120,beatsPerBar:4,anchor:.4}) as any,r=laidOut(song,[downs[0],downs[5],downs[10]]);
  await setup(page,r.score);const summary=page.getByRole('group',{name:'拍格',exact:true});await expect(summary).toContainText('依標記的小節線排列');await expect(summary).toContainText('速度會變');
  await summary.getByRole('button',{name:'調整拍格',exact:true}).click();
  const panel=page.getByRole('group',{name:'標小節線',exact:true});await expect(panel.getByRole('button',{name:/^看標線 /})).toHaveCount(3);await expect(panel.getByRole('status')).toContainText('目前的小節線就是依這些標線排的');
  await expect(page.getByRole('note',{name:'拍數較少的小節',exact:true})).toContainText('依標線排的');
});
test('PBI-07i bar lines written down on paper are typed in, next to the chords of the sheet',async({page})=>{
  await setup(page,evenSong({chords:[{...score.chords[0],id:'x',start:0,end:3,symbol:'C#m7'},{...score.chords[0],id:'y',start:3,end:60,symbol:'F'}]}));
  await page.getByRole('group',{name:'拍格',exact:true}).getByRole('button',{name:'調整拍格',exact:true}).click();await page.getByRole('button',{name:'標小節線（速度會變）',exact:true}).click();
  const panel=page.getByRole('group',{name:'標小節線',exact:true}),field=panel.getByLabel('小節線的時間',{exact:true}),add=panel.getByRole('button',{name:'加入標線',exact:true});
  await expect(panel.getByLabel('和弦譜的和弦',{exact:true}).getByRole('button')).toHaveText(['C#m7','F']);
  await field.fill('3 abc');await add.click();await expect(panel.getByRole('alert')).toContainText('看不懂');await expect(panel.getByRole('button',{name:/^看標線 /})).toHaveCount(0);
  await field.fill('1.05 0:17.2，33.4');await add.click();await expect(panel.getByRole('button',{name:/^看標線 /})).toHaveText(['0:01.05','0:17.20','0:33.40']);await expect(panel.getByRole('alert')).toHaveCount(0);
  await panel.getByRole('button',{name:'套用到整首',exact:true}).click();await expect(panel.getByRole('status')).toContainText('已重排整首的小節線');
});

// PBI-07j, issues 24–26 (PO 2027-01-02): bar lines are right, chords are all off alike, and nothing could move them.
import {beatAxis,moveChords,placeOnBars} from '../src/chordMoves';
const NAMES=['Dmaj7','G','Bm','A','D6'];
/** Chords of one bar (every fourth bar has two) whose starts lie `off(bar)` beats from where they belong. */
const offSong=(off:(bar:number)=>number,bars=60)=>{
  const s=evenSong({song:{...score.song,duration_seconds:1+bars*2+.5},chords:[{...score.chords[0],end:3}]}),b=applyConstantGrid(s,{bpm:120,beatsPerBar:4,anchor:1}) as any,right:number[]=[];
  for(let k=0;k<bars;k++){right.push(1+k*2);if(k%4===3)right.push(2+k*2);}
  const at=right.map(t=>Math.max(0,t+off((t-1)/2)/2));
  return {right,song:{...b,chords:at.map((t,i)=>({...score.chords[0],id:`o${i}`,symbol:NAMES[i%5],start:+t.toFixed(4),end:+(at[i+1]??b.song.duration_seconds).toFixed(4),origin:i%6?'user':'model',edited:!!(i%6)}))} as any};
};
test('PBI-07j chords that are all off alike, or drift, are set onto the bar lines at once',()=>{
  const wave=(k:number)=>Math.sin(k*12.9)*.12;
  for(const [name,off] of Object.entries({early:()=>-1,late:()=>1.1,alike:()=>-.35,drift:(k:number)=>k<16?-1:-1-(k-16)*.035,back:(k:number)=>-1+k*.03,still:()=>0}) as [string,(k:number)=>number][]){
    const {song,right}=offSong(k=>off(k)+(name==='still'?0:wave(k))),frozen=JSON.stringify(song),r=placeOnBars(song) as any;
    expect(r.score.chords,name).toHaveLength(right.length);
    const wrong=r.score.chords.filter((c:any,i:number)=>i&&Math.abs(c.start-right[i])>.01).length;expect(wrong,name).toBe(0);
    expect(r.score.chords.map((c:any)=>c.symbol)).toEqual(song.chords.map((c:any)=>c.symbol));expect(r.score.beats).toBe(song.beats);expect(JSON.stringify(song)).toBe(frozen);
    expect(r.score.chords.every((c:any,i:number,a:any[])=>!i||Math.abs(a[i-1].end-c.start)<1e-4),name).toBe(true);
    if(name==='still')expect(r.moved).toBe(0);if(name==='early'){expect(r.byHand).toBeGreaterThan(40);expect(r.least).toBeGreaterThan(.8);}
  }
});
test('PBI-07j chords move by beats: all, from one on, or one start; bar lines and other chords stay',()=>{
  const {song}=offSong(()=>-1,8),t=(s:any)=>s.chords.map((c:any)=>c.start),was=t(song),ok=(r:any)=>{if('error' in r)throw Error(r.error);expect(r.score.beats).toBe(song.beats);return r.score;};
  const all=ok(moveChords(song,1));expect(t(all).slice(1)).toEqual(was.slice(1).map((x:number)=>x+.5));expect(all.chords.at(-1).end).toBe(song.song.duration_seconds);
  const back=ok(moveChords(all,-1));for(const [i,x] of t(back).entries())if(i)expect(x).toBeCloseTo(was[i],4);
  const from=ok(moveChords(song,1,'from','o3'));expect(t(from)).toEqual(was.map((x:number,i:number)=>i<3?x:x+.5));expect(from.chords[2].end).toBe(from.chords[3].start);
  const one=ok(moveChords(song,1,'one','o2'));expect(t(one)).toEqual(was.map((x:number,i:number)=>i===2?x+.5:x));expect(one.chords[1].end).toBe(one.chords[2].start);expect(one.chords[2].end).toBe(song.chords[2].end);
  expect(moveChords(song,-9,'from','o3')).toEqual({error:expect.stringContaining('會不見')});expect(moveChords(song,1,'one')).toEqual({error:expect.stringContaining('點選')});
  const axis=beatAxis(song.beats);expect(axis.at(axis.time(-2.5))).toBeCloseTo(-2.5,6);expect(axis.at(axis.time(500.25))).toBeCloseTo(500.25,6);
});
test('issue 25: a last section on a cut-off bar does not stop the bar lines; what cannot be placed is named',()=>{
  // 33 beats from 0: bar 9 has one beat, and the last section starts there. Later marks are a little late.
  const beats=Array.from({length:33},(_,i)=>({time:i/2,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),part=(id:string,from_bar:number,display_label:string)=>({id,label:'x',display_label,from_bar,snap_seconds:0});
  const s={...eightBars,song:{...score.song,duration_seconds:16.1},beats,chords:lateHalf,sections:[part('a',1,'主歌'),part('b',9,'尾奏')]} as any,r=laidOut(s,[0,14.2]);
  expect(r.score!.beats.at(-1)!.measure).toBe(8);expect(r.score!.sections!.map((x:any)=>x.from_bar)).toEqual([1,8]);expect(r.sections).toEqual([{name:'尾奏',bar:8}]);
  const full=planBarMarks({...s,sections:[part('a',1,'主歌'),part('c',8,'副歌'),part('b',9,'尾奏')]},[0,14.2]) as any;expect(full.error).toContain('尾奏');expect(full.error).toContain('副歌');
  expect(planBarMarks({...s,bar_notes:[{bar:9,lyric:'尾',notation:''}]},[0,14.2])).toEqual({error:expect.stringContaining('第 9 小節')});
});
test('issue 26: chords go along with their bars when the bar lines are laid out again, if asked to',()=>{
  const {song}=offSong(()=>0,24),real=played(b=>.5+.0015*b),marks=[real[0],real[8],real[16],real[23]],r=planBarMarks(song,marks,{},true) as any,axis=beatAxis(song.beats),now=beatAxis(r.score.beats);
  // The slower song has no room for the last one, and that is told.
  expect(r.score.chords.map((c:any)=>c.id)).toEqual(song.chords.slice(0,-1).map((c:any)=>c.id));expect(r.dropped).toEqual([song.chords.at(-1).symbol]);
  for(const [i,c] of r.score.chords.entries())expect(Math.abs(now.at(c.start)-axis.at(song.chords[i].start)),`chord ${i}`).toBeLessThan(.02);
  expect((planBarMarks(song,marks) as any).score.chords).toEqual(song.chords);
});
for(const width of [320,1280])test(`PBI-07j marks are kept over a reload, and chords are set right under the picture (${width} px)`,async({page})=>{
  const {song,right}=offSong(()=>-1,20);await page.setViewportSize({width,height:800});await setup(page,song);
  const open=async()=>{await page.getByRole('group',{name:'拍格',exact:true}).getByRole('button',{name:'調整拍格',exact:true}).click();};await open();await page.getByRole('button',{name:'標小節線（速度會變）',exact:true}).click();
  const panel=page.getByRole('group',{name:'標小節線',exact:true}),list=panel.getByRole('button',{name:/^看標線 /});
  await panel.getByLabel('小節線的時間',{exact:true}).fill('1.02 17.1 33.2');await panel.getByRole('button',{name:'加入標線',exact:true}).click();await expect(list).toHaveCount(3);
  let saved:any;await page.route('**/revisions',r=>{saved=r.request().postDataJSON();return r.fulfill({json:{revision_id:'kept'}});});
  await page.reload();await expect(page.getByRole('region',{name:'和弦核對'})).toBeVisible({timeout:15000});await open();await expect(list).toHaveText(['0:01.02','0:17.10','0:33.20']);expect(saved).toBeUndefined();
  await panel.getByRole('button',{name:'清除標線',exact:true}).click();await page.getByRole('button',{name:'回到和弦譜',exact:true}).click();await open();await page.getByRole('button',{name:'標小節線（速度會變）',exact:true}).click();await expect(list).toHaveCount(0);
  // The chords, with the bar lines in place.
  const tools=panel.getByRole('group',{name:'移和弦',exact:true}),lane=tools.getByLabel('和弦譜的和弦',{exact:true}),starts=()=>lane.getByRole('button').evaluateAll(all=>all.map(e=>Number((e as HTMLElement).dataset.start))),undo=tools.getByRole('button',{name:'復原移和弦',exact:true}),before=await starts(),note=tools.getByRole('note');
  await tools.getByRole('button',{name:'預覽：整批放到小節線上',exact:true}).click();await expect(note).toContainText('個和弦會移（後移 1 拍');await expect(note).toContainText('套譜或手動改過的');expect(saved).toBeUndefined();
  await tools.getByRole('button',{name:'取消',exact:true}).click();expect(await starts()).toEqual(before);
  await tools.getByRole('button',{name:'預覽：整批放到小節線上',exact:true}).click();await tools.getByRole('button',{name:'套用和弦位置',exact:true}).click();
  await expect.poll(()=>saved?.score?.chords.slice(1).every((c:any,i:number)=>Math.abs(c.start-right[i+1])<.01)).toBe(true);expect(barLines(saved.score)).toEqual(barLines(song));
  await undo.click();await expect.poll(starts).toEqual(before);await expect(undo).toBeDisabled();
  // Dragged by hand, all go along and stop on a beat.
  const held=lane.getByRole('button').nth(1);await held.scrollIntoViewIfNeeded();const box=(await lane.boundingBox())!,h=(await held.boundingBox())!,x=h.x+Math.min(12,h.width/2),y=h.y+20;
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+box.width/32,y);await page.mouse.move(x+box.width/16+2,y);await page.mouse.up();
  await expect.poll(async()=>(await starts())[1]).toBeCloseTo(before[1]+.5,3);expect((await starts())[2]).toBeCloseTo(before[2]+.5,3);
  await tools.getByLabel('移哪些和弦',{exact:true}).selectOption('one');await tools.getByRole('button',{name:'和弦往前 0.1 拍',exact:true}).click();await expect.poll(async()=>(await starts())[1]).toBeCloseTo(before[1]+.45,3);expect((await starts())[2]).toBeCloseTo(before[2]+.5,3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
