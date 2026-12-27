import { test, expect, type Route } from '@playwright/test';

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
const manifest = {revision:'test',duration_seconds:8,bpm:120,time_signature:'4/4',events:[
  {id:'g',track:'guitar',start:0,end:8,sustain_end:8,pitches:[48],pitch_offsets:[0],pitch_velocities:[98],velocity:98,source_id:'c'},
]};
const preview={candidate:manifest,changes:[{chord_id:'c'}],skipped:[]};


function wavFile() {
  const frames=8*8000;const b=Buffer.alloc(44+frames*2);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(frames*2,40);
  for(let i=0;i<frames;i++)b.writeInt16LE(Math.round(3000*Math.sin(i*2*Math.PI*220/8000)),44+i*2);
  return b;
}
async function setup(page:any,workingScore:any=score,holdAudio=false){
  await page.addInitScript(()=>{
    localStorage.setItem('guitarscribe.workspaceMode','focus');
    const w=window as any;w.__sources=[];w.__oscillators=0;
    const Native=window.AudioContext;let contextId=0;
    w.AudioContext=class extends Native {
      id=++contextId;
      constructor(...args:any[]){super(...args);w.__ctx=this;}
      createBufferSource(){const n=super.createBufferSource();const start=n.start.bind(n),stop=n.stop.bind(n);const record:any={context:this.id,stops:[]};w.__sources.push(record);
        n.start=(when=0,offset=0,duration?:number)=>{Object.assign(record,{when,offset,duration,bufferDuration:n.buffer?.duration,rate:n.playbackRate.value});start(when,offset,duration);};
        n.stop=(when?:number)=>{record.stops.push(when??-1);stop(when);};return n;}
      createOscillator(){w.__oscillators++;return super.createOscillator();}
    };
  });
  await page.route('**/api/v1/capabilities', (r:Route)=>r.fulfill({json:{melody_available:true}}));
  await page.route('**/api/v1/jobs/entry-job',(r:Route)=>r.fulfill({json:{id:'entry-job',status:'completed',progress:100,artifacts:[],score:workingScore}}));
  await page.route('**/rhythm-patterns?*',(r:Route)=>r.fulfill({json:[]}));
  await page.route('**/scores/playback/manifest',(r:Route)=>r.fulfill({json:{...manifest,events:[...manifest.events,{id:'melody',track:'melody',start:0,end:8,pitches:[72],velocity:96}]}}));
  if(!holdAudio)await page.route('**/api/v1/jobs/entry-job/audio',(r:Route)=>r.fulfill({contentType:'audio/wav',body:wavFile()}));
  await page.goto('/?job=entry-job');
}

test('mix uses one audio clock, no melody, loops and resumes without source offset drift',async({page})=>{
  await setup(page);const panel=page.getByRole('region',{name:'和弦核對'});
  await page.getByLabel('核對小節數').selectOption('2');
  await panel.getByRole('checkbox',{name:'循環這一段'}).check();
  await panel.getByRole('button',{name:'從這段開頭播放'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.bufferDuration===8).length)).toBeGreaterThan(0);
  const first=await page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.when!==undefined));
  const original=first.find((s:any)=>s.bufferDuration===8);const guitar=first.find((s:any)=>s.bufferDuration!==8);
  // The recording starts on a whole sample: at most one sample (0.00003 s) after the guitar, and from as much later in the recording.
  const sample=.00003,late=(source:any)=>{expect(source.offset).toBeGreaterThanOrEqual(0);expect(source.offset).toBeLessThan(sample);expect(source.offset+source.duration).toBeCloseTo(4,6);return source.when-source.offset;};
  expect(original.context).toBe(guitar.context);expect(late(original)).toBeCloseTo(guitar.when,6);expect(original.rate).toBe(1);
  expect(await page.evaluate(()=>(window as any).__oscillators)).toBe(0);
  await expect.poll(()=>page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.bufferDuration===8).length),{timeout:8000}).toBeGreaterThan(1);
  const loops=await page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.bufferDuration===8));
  expect(late(loops[1])-late(loops[0])).toBeCloseTo(4,6);
  // Pause only once the audio clock is well inside the new loop; on a slow machine it can still sit on the loop start.
  await expect.poll(()=>page.evaluate(when=>(window as any).__ctx.currentTime-when,loops.at(-1).when),{timeout:8000}).toBeGreaterThan(0.3);
  await panel.getByRole('button',{name:'暫停核對'}).click();
  await expect(panel.getByRole('button',{name:'續播這段核對'})).toBeEnabled();
  await panel.getByRole('button',{name:'續播這段核對'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.bufferDuration===8).length)).toBeGreaterThan(loops.length);
  const resumed=await page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.bufferDuration===8).at(-1));
  expect(resumed.offset).toBeGreaterThan(0);expect(resumed.offset+resumed.duration).toBeCloseTo(4,5);
  await panel.getByRole('button',{name:'暫停核對'}).click();
});

test('source and guitar modes are separate, changing selection stops playback',async({page})=>{
  await setup(page);const panel=page.getByRole('region',{name:'和弦核對'});
  await panel.getByRole('button',{name:'只聽原曲',exact:true}).click();
  await panel.getByRole('button',{name:'從這段開頭播放'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.when!==undefined).length)).toBe(1);
  expect(await page.evaluate(()=>(window as any).__sources.find((s:any)=>s.when!==undefined).bufferDuration)).toBe(8);
  await panel.getByRole('button',{name:'只聽吉他',exact:true}).click();
  expect(await page.evaluate(()=>(window as any).__sources.find((s:any)=>s.when!==undefined).stops.includes(-1))).toBe(true);
  await panel.getByRole('button',{name:'從這段開頭播放'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.when!==undefined).length)).toBeGreaterThan(1);
  expect(await page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.bufferDuration===8).length)).toBe(1);
  await page.getByLabel('核對起始小節').selectOption('1');
  await expect(panel.getByRole('button',{name:'暫停核對'})).toBeDisabled();
});

test('cancelled audio fetch cannot start later and transposed mixes are disabled',async({page})=>{
  const held:Route[]=[];await page.route('**/api/v1/jobs/entry-job/audio',r=>{held.push(r);});
  await setup(page,score,true);const panel=page.getByRole('region',{name:'和弦核對'});
  await panel.getByRole('button',{name:'從這段開頭播放'}).click();
  await expect(panel.getByRole('button',{name:'取消準備'})).toBeEnabled();
  await panel.getByRole('button',{name:'取消準備'}).click();
  for(const route of held)await route.fulfill({contentType:'audio/wav',body:wavFile()});
  await expect(panel.getByRole('button',{name:'從這段開頭播放'})).toBeEnabled();
  expect(await page.evaluate(()=>(window as any).__sources.length)).toBe(0);
  const shifted=structuredClone(score);shifted.key_context.audio_matches_notation=false;
  await page.route('**/api/v1/jobs/entry-job',r=>r.fulfill({json:{id:'entry-job',status:'completed',progress:100,artifacts:[],score:shifted}}));
  await page.reload();await expect(panel.getByRole('button',{name:'從這段開頭播放'})).toBeDisabled();
  await expect(panel.getByText(/工作譜已移調/)).toBeVisible();
  await panel.getByRole('button',{name:'只聽吉他',exact:true}).click();
  await expect(panel.getByRole('button',{name:'從這段開頭播放'})).toBeEnabled();
});

test('simple accompaniment view preserves melody tools and exposes nearby settings',async({page})=>{
  await setup(page);
  await page.goto('/?job=entry-job&view=accompaniment');
  const panel=page.getByRole('region',{name:'和弦核對'});
  await expect(panel).toBeVisible();
  await expect(page.getByLabel('Tab start bar')).toBeHidden();
  await panel.getByRole('button',{name:'伴奏設定與拍長整理'}).click();
  await expect(page.getByLabel('吉他演奏方案')).toBeVisible();
  await page.getByLabel('吉他演奏方案').selectOption('continuous');
  await page.getByRole('button',{name:'回到和弦核對',exact:true}).click();
  await expect(panel.getByText('吉他演奏：換和弦即彈・連續刷奏')).toBeVisible();
  await page.getByRole('button',{name:'旋律編輯（實驗）',exact:true}).click();
  await expect(page.getByLabel('Tab start bar')).toBeVisible();
  await page.getByRole('button',{name:'簡潔和弦頁',exact:true}).click();
  await expect(page.getByLabel('Tab start bar')).toBeHidden();
  await page.setViewportSize({width:390,height:844});
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});


test('new users land on accepted chord view and explicit melody selection survives reload',async({page})=>{
  await setup(page);
  await page.evaluate(()=>{localStorage.removeItem('guitarscribe.editorView');localStorage.removeItem('guitarscribe.workspaceMode');});
  await page.reload();
  await expect(page.getByRole('region',{name:'和弦核對'})).toBeVisible();
  await expect(page.getByLabel('Tab start bar')).toBeHidden();
  await page.getByRole('button',{name:'旋律編輯（實驗）',exact:true}).click();
  await expect(page.getByLabel('Tab start bar')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Tab start bar')).toBeVisible();
  await page.getByRole('button',{name:'簡潔和弦頁',exact:true}).click();
  await page.reload();
  await expect(page.getByLabel('Tab start bar')).toBeHidden();
  await expect(page.getByRole('region',{name:'和弦核對'})).toBeVisible();
});


test('chord review saves the exact score and reopens without falling back to analysis', async ({page}) => {
  let saved:any;
  await page.route('**/revisions', route => {
    const body=route.request().postDataJSON();
    expect(body.create_new).toBe(true); saved=body.score;
    return route.fulfill({json:{revision_id:'chord-saved'}});
  });
  await page.route('**/revisions/chord-saved', route => route.fulfill({json:saved}));
  await setup(page);
  await page.getByRole('button',{name:'簡潔和弦頁',exact:true}).click();
  await expect(page.getByText(/尚無此分析的保存記錄/)).not.toContainText('G 候選');
  await page.getByRole('button',{name:'保存目前工作版本',exact:true}).click();
  await expect(page).toHaveURL(/revision=chord-saved/);
  expect(saved.chords).toEqual(score.chords);
  expect(saved.melody).toEqual(score.melody);
  // The saved revision must win even if the original analysis changes.
  const changed=structuredClone(score);changed.chords[0].symbol='Dm';
  await page.route('**/api/v1/jobs/entry-job', route => route.fulfill({json:{id:'entry-job',status:'completed',progress:100,artifacts:[],score:changed}}));
  await page.reload();
  await expect(page.getByLabel('Current working version')).toContainText('已保存／載入');
  await expect(page.getByLabel('本段和弦')).toHaveText('C');
  await expect(page.getByLabel('Tab start bar')).toBeHidden();
  await page.getByRole('button',{name:'從這段開頭播放',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.bufferDuration===8).length)).toBeGreaterThan(0);
  await page.getByRole('button',{name:'暫停核對',exact:true}).click();
});

test('saved chord review remains playable when its source job has expired', async ({page}) => {
  const saved=structuredClone(score);
  saved.provenance.parameters={candidate_source_job_id:'entry-job'};
  await setup(page);
  await page.route('**/revisions/expired-source', route => route.fulfill({json:saved}));
  await page.route('**/api/v1/jobs/entry-job', route => route.fulfill({status:404,json:{detail:'Expired'}}));
  await page.goto('/?revision=expired-source&view=accompaniment');
  const panel=page.getByRole('region',{name:'和弦核對'});
  await expect(panel.getByText(/此版本目前沒有可用原曲/)).toBeVisible();
  await expect(panel.getByRole('button',{name:'從這段開頭播放'})).toBeDisabled();
  await expect(page.getByLabel('本段和弦')).toHaveText('C');
  await panel.getByRole('button',{name:'只聽吉他',exact:true}).click();
  await panel.getByRole('button',{name:'從這段開頭播放'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.when!==undefined).length)).toBeGreaterThan(0);
  expect(await page.evaluate(()=>(window as any).__sources.filter((s:any)=>s.bufferDuration===8).length)).toBe(0);
  await panel.getByRole('button',{name:'暫停核對'}).click();
  await expect(page.getByLabel('Current working version')).toContainText('已保存／載入');
});

for (const [label, endpoint, filename] of [
  ['ChordPro', 'chordpro', 'guitarscribe-score.chopro'],
  ['MusicXML', 'musicxml', 'guitarscribe-melody.musicxml'],
  ['LRC', 'lrc', 'guitarscribe-lyrics.lrc'],
]) {
  test(`${label} export reports failure and can retry without losing the score`, async ({page}) => {
    const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
    let fail=true;
    await page.route(`**/scores/${endpoint}`, route => {
      expect(route.request().postDataJSON().chords).toEqual(score.chords);
      return route.fulfill(fail ? {status:503,body:'Temporarily unavailable'} : {contentType:'text/plain',body:'export fixture'});
    });
    await setup(page,{...score,lyrics:{id:'test',language:'zh',source:'user',timing_level:'line',raw_text:'test',revision:1,lines:[]}});
    await page.getByRole('button',{name:'顯示完整工具',exact:true}).click();
    await page.getByRole('button',{name:`Download ${label}`,exact:true}).click();
    await expect(page.locator('.error-banner')).toContainText(`${label} 匯出失敗`);
    await expect(page.getByLabel('本段和弦')).toHaveText('C');
    await expect(page.getByLabel('Current working version')).not.toContainText('有未保存修改');
    fail=false;
    const downloaded=page.waitForEvent('download');
    await page.getByRole('button',{name:`Download ${label}`,exact:true}).click();
    expect((await downloaded).suggestedFilename()).toBe(filename);
    await expect(page.locator('.error-banner')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('a delayed export cannot download an obsolete working score', async ({page}) => {
  let pending:Route|undefined;
  await page.route('**/scores/chordpro', route => {pending=route;});
  await page.addInitScript(()=>{
    (window as any).__exportLinks=[];
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){(window as any).__exportLinks.push(this.download);click.call(this);};
  });
  await setup(page);
  await page.getByRole('button',{name:'顯示完整工具',exact:true}).click();
  await page.getByRole('button',{name:'Download ChordPro',exact:true}).click();
  await expect.poll(()=>!!pending).toBe(true);
  await page.getByRole('combobox',{name:'Max capo',exact:true}).selectOption('7');
  await expect(page.getByLabel('Current working version')).toContainText('有未保存修改');
  await pending!.fulfill({body:'old score'});
  // Flush the response handling before inspecting download side effects.
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,200)));
  expect(await page.evaluate(()=>(window as any).__exportLinks)).toEqual([]);
  await expect(page.getByRole('combobox',{name:'Max capo',exact:true})).toHaveValue('7');
});
