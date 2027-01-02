import {readFileSync} from 'node:fs';
import {expect,test} from '@playwright/test';
import {applyChart,chartBars,compareChart,parseChart} from '../src/songChart';
import {chartPrompt} from '../src/songChartPrompt';

// PBI-19 (PO 2026-12-31): a chart that an AI found on the web corrects the recognised chords. Made-up chords only.
const skill=(name:string)=>readFileSync(new URL(`../../../skills/song-chart/${name}`,import.meta.url),'utf8');
const example=JSON.parse(skill('examples/example.json')),cases=JSON.parse(skill('examples/cases.json'));
const changed=(c:any)=>{const x={...example,...c.set};for(const k of c.remove??[])if(!(c.set&&k in c.set))delete x[k];return JSON.stringify(x);};
const chart=(sections:any[],more:any={})=>{const r=parseChart(JSON.stringify({format:'guitarscribe-chart',version:1,time_signature:'4/4',sources:[{title:'t'}],sections,...more}));if('error' in r)throw Error(r.error);return r.chart;};
/** One chord name per bar of two seconds, or several names of equal length; '-' is no chord. */
const song=(bars:string[],more:any={}):any=>({
  schema_version:'1.0',song:{title:'Chart test',source_type:'local',duration_seconds:bars.length*2},
  analysis:{key:'C',mode:'major',bpm:120,time_signature:'4/4',capo:0,confidence:1,warnings:[]},
  key_context:{source:{key:'C',mode:'major'},target:{key:'C',mode:'major'},shape:{key:'C',mode:'major'},sounding:{key:'C',mode:'major'},transpose_semitones:0,accidental_preference:'auto',audio_matches_notation:true},
  guitar:{tuning:[40,45,50,55,59,64],tuning_name:'EADGBE',capo:0,max_capo:8,max_fret:15,handedness:'right',difficulty:'beginner',tab_preference:'balanced'},
  beats:Array.from({length:bars.length*4},(_,i)=>({time:i*.5,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),
  chords:bars.flatMap((bar,b)=>bar.split(' ').flatMap((symbol,i,all)=>symbol==='-'?[]:[{id:`c${b}-${i}`,start:b*2+i*2/all.length,end:b*2+(i+1)*2/all.length,symbol,confidence:1,origin:'model',edited:false,voicing_id:null,available_voicings:[]}])),
  melody:[],rhythm:{subdivision:8,pattern_id:'',display:['D',null,'D','U'],confidence:1,label:'test'},
  provenance:{beat_engine:'test',chord_engine:'test',melody_engine:'test',parameters:{}},...more});
const verse=['C','Am','F','G'],chorus=['F','G','Em','Am'];
const two=chart([{label:'主歌',bars:verse,repeat:2},{label:'副歌',bars:chorus}]);
const differing=(r:any)=>r.bars.filter((b:any)=>!b.same).map((b:any)=>[b.bar,b.now,b.chart]);

test('the App and the skill accept and refuse the same charts',()=>{
  expect(parseChart(JSON.stringify(example))).toHaveProperty('chart');
  for(const c of cases.accepted)expect(parseChart(changed(c)),c.name).toHaveProperty('chart');
  for(const c of cases.rejected)expect(parseChart(changed(c)),c.name).toHaveProperty('error');
  // The whole answer of a chat may be pasted.
  expect(parseChart('好的，這是結果：\n```json\n'+JSON.stringify(example)+'\n```\n希望有幫助！')).toHaveProperty('chart');
  expect(parseChart('找不到這首歌')).toHaveProperty('error');
});
test('the question for an AI is the one in the skill, with the song filled in',()=>{
  expect(chartPrompt('{{SONG}}').trim()).toBe(skill('references/paste-prompt.md').trim());
  expect(chartPrompt('我的歌 $&')).toContain('歌曲：我的歌 $&\n');
});
test('bars are written out with repeats, holds and equal parts',()=>{
  const bars=chartBars(chart([{label:'A',bars:['C . . G','. . C .','%'],repeat:2}]));
  expect(bars).toHaveLength(6);
  expect(bars[0].chords).toEqual([{symbol:'C',from:0,to:.75},{symbol:'G',from:.75,to:1}]);
  expect(bars[1].chords).toEqual([{symbol:'G',from:0,to:.5},{symbol:'C',from:.5,to:1}]);expect(bars[2].chords).toEqual(bars[1].chords);
  expect(bars.map(b=>b.first)).toEqual([true,false,false,true,false,false]);
});
test('a chart finds its place: an intro it lacks, a repeat it lacks, and only the wrong bar is named',()=>{
  const s=song(['-','-',...verse,'C','Am','Dm','G',...chorus,...verse,...chorus]),r=compareChart(s,two) as any;
  expect(differing(r)).toEqual([[9,'Dm','F']]);
  expect(r.unmatched).toEqual([1,2]);expect(r.bars.find((b:any)=>b.bar===9)).toMatchObject({picked:true,start:16,end:18,section:'主歌'});
  expect(r.shift).toBe(0);
});
test('a chart in another key, or in shapes with a capo, is moved to the song',()=>{
  const s=song([...verse,'C','Am','Dm','G',...chorus]);
  const inG=chart([{label:'主歌',bars:['G','Em','C','D'],repeat:2},{label:'副歌',bars:['C','D','Bm','Em']}]);
  expect(compareChart(s,inG)).toMatchObject({shift:5});expect(differing(compareChart(s,inG))).toEqual([[7,'Dm','F']]);
  const shapes=chart([{label:'主歌',bars:['A','F#m','D','E'],repeat:2},{label:'副歌',bars:['D','E','C#m','F#m']}],{chords_are:'shape',capo:3});
  expect(compareChart(s,shapes)).toMatchObject({shift:0});expect(differing(compareChart(s,shapes))).toEqual([[7,'Dm','F']]);
});
test('a chart of another song is said not to fit, and nothing is picked',()=>{
  const s=song([...verse,...verse,...chorus]),r=compareChart(s,chart([{label:'A',bars:['C#dim','E','Bbm','Ebm','B','C#dim','Abm','D']}])) as any;
  expect(r.fits).toBe(false);expect(r.bars.some((b:any)=>b.picked)).toBe(false);
  expect(compareChart({...s,analysis:{...s.analysis,time_signature:'3/4'}},two)).toHaveProperty('error');
  expect(compareChart({...s,analysis:{...s.analysis,timing_status:'unmetered'}},two)).toHaveProperty('error');
});
test('charts of other songs in the same key hardly ever pass, and right charts of a badly heard song do',()=>{
  let seed=11;const next=()=>(seed=(seed*1664525+1013904223)>>>0)/2**32,pick=(n:number,from:string[])=>Array.from({length:n},()=>from[Math.floor(next()*from.length)]);
  const names=['C','Dm','Em','F','G','Am'];let wrong=0,right=0,changedForWorse=0;
  for(let k=0;k<60;k++){
    const V=pick(8,names),C=pick(8,names),truth=[...V,...C,...V,...C,...C],heard=truth.map(b=>next()<.25?pick(1,names)[0]:b),s=song(heard);
    const other=compareChart(s,chart([{label:'A',bars:pick(8,names)},{label:'B',bars:pick(8,names)}])) as any;wrong+=+other.fits;
    const own=compareChart(s,chart([{label:'A',bars:V},{label:'B',bars:C}])) as any;right+=+own.fits;
    changedForWorse+=own.bars.filter((b:any)=>b.picked&&b.chart!==truth[b.bar-1]).length;
  }
  expect(wrong).toBeLessThanOrEqual(2);expect(right).toBeGreaterThanOrEqual(57);expect(changedForWorse).toBeLessThanOrEqual(30);
});
test('a chord set by hand is not picked; only picked bars change, cut at the bar lines',()=>{
  const s=song([...verse,'C','Am','Dm','G',...chorus]);s.chords[6]={...s.chords[6],origin:'user',edited:true};
  expect((compareChart(s,two) as any).bars.find((b:any)=>b.bar===7)).toMatchObject({manual:true,picked:false});
  // One long chord over bars 6–8; the chart has another in bar 7.
  const long=song([...verse,'C','Am','Am','G',...chorus]);long.chords.splice(5,3,{...long.chords[5],start:10,end:15},{...long.chords[7],start:15,end:16});
  const frozen=JSON.stringify(long),r=compareChart(long,two) as any,next=applyChart(long,r,[7]) as any;
  expect(next.chords.filter((c:any)=>c.start>=10&&c.start<16).map((c:any)=>[c.start,c.end,c.symbol,c.origin])).toEqual([[10,12,'Am','model'],[12,14,'F','user'],[14,15,'Am','model'],[15,16,'G','model']]);
  expect(new Set(next.chords.map((c:any)=>c.id)).size).toBe(next.chords.length);expect(JSON.stringify(long)).toBe(frozen);
  expect(applyChart(long,r,[])).toBe(long);
});
test('names written with a capo or a transposed song keep their shape and source names',()=>{
  const s=song([...verse,'C','Am','Dm','G',...chorus]);s.guitar.capo=5;s.key_context.transpose_semitones=2;
  const next=applyChart(s,compareChart(s,two) as any,[7]) as any;
  expect(next.chords.find((c:any)=>c.start===12)).toMatchObject({symbol:'F',shape_symbol:'C',source_symbol:'D#'});
});

// PBI-19b (PO 2027-01-01): the chart leaves out the empty bars at the start, and there was no way to say where it begins.
test('the player says where the chart begins; the bars before it can be made empty',()=>{
  // Noise at the start was taken for chords that look like the verse, so that the chart is laid too early.
  const s=song(['C','Am','F',...verse,...verse,...chorus]),auto=compareChart(s,two) as any;expect(auto.begins).toEqual({bar:1,section:'主歌',line:1});
  const r=compareChart(s,two,{start:4}) as any;
  expect(r.begins).toEqual({bar:4,section:'主歌',line:1});expect(r.unmatched).toEqual([1,2,3]);expect(differing(r)).toEqual([]);expect(r.fits).toBe(true);
  const empty=compareChart(s,two,{start:4,empty:true}) as any;expect(empty.unmatched).toEqual([]);expect(differing(empty)).toEqual([[1,'C','N.C.'],[2,'Am','N.C.'],[3,'F','N.C.']]);expect(empty.bars.filter((b:any)=>b.picked).map((b:any)=>b.bar)).toEqual([1,2,3]);
  const next=applyChart(s,empty,[1,2,3]) as any;expect(next.chords[0]).toMatchObject({start:6,symbol:'C'});expect(next.beats).toEqual(s.beats);
  // The whole first section stays where it was put, also where the chords would rather have it elsewhere.
  const late=compareChart(s,two,{start:5}) as any;expect(late.bars.slice(0,8).map((b:any)=>b.chart)).toEqual([...verse,...verse]);expect(late.bars[0].bar).toBe(5);
  expect(compareChart(s,two,{start:99})).toEqual(compareChart(s,two));
});
test('issue 26: bars with the right names at the wrong time are found and put onto the bar lines, without splinters',()=>{
  const s=song([...verse,'C','Am','F','G',...chorus]);for(const [i,c] of s.chords.entries()){if(i)c.start-=.1;if(i<s.chords.length-1)c.end-=.1;}
  const r=compareChart(s,two) as any,off=r.bars.filter((b:any)=>b.off).map((b:any)=>b.bar);expect(differing(r)).toEqual([]);expect(off).toHaveLength(11);
  const next=applyChart(s,r,off) as any;expect(next.chords.map((c:any)=>[c.start,c.end,c.symbol])).toEqual([...verse,...verse,...chorus].map((x,i)=>[i*2,i*2+2,x]));
  expect((compareChart(next,two) as any).bars.some((b:any)=>b.off)).toBe(false);
  // Only one bar chosen: what is left over beside it goes to a neighbour.
  const one=applyChart(s,r,[6]) as any;expect(one.chords.every((c:any)=>c.end-c.start>=.25)).toBe(true);expect(one.chords.every((c:any,i:number)=>!i||Math.abs(one.chords[i-1].end-c.start)<1e-6)).toBe(true);
});
async function setup(page:any,score:any){
  await page.addInitScript(()=>{localStorage.setItem('guitarscribe.workspaceMode','full');});
  await page.route('**/api/v1/capabilities',(r:any)=>r.fulfill({json:{melody_available:false,youtube_enabled:true,vocal_separation_enabled:false}}));
  await page.route('**/api/v1/jobs/product-job',(r:any)=>r.fulfill({json:{id:'product-job',status:'completed',progress:100,artifacts:[],score}}));
  await page.route('**/api/v1/jobs/product-job/audio',(r:any)=>r.fulfill({status:404,body:''}));
  await page.route('**/revisions/*/history',(r:any)=>r.fulfill({json:[]}));
  await page.route('**/rhythm-patterns?*',(r:any)=>r.fulfill({json:[]}));
  const saved:any[]=[];await page.route('**/revisions',(r:any)=>{saved.push(r.request().postDataJSON());return r.fulfill({json:{revision_id:'saved'}});});
  await page.goto('/?job=product-job');await expect(page.getByRole('region',{name:'和弦核對'})).toBeVisible({timeout:15000});
  return saved;
}
for(const width of [1200,320])test(`a pasted chart is compared, chosen bars change, and one undo brings them back (${width}px)`,async({page})=>{
  await page.setViewportSize({width,height:800});
  const saved=await setup(page,song([...verse,'C','Am','Dm','G',...chorus.slice(0,3),'A']));
  const box=page.getByRole('group',{name:'用網路上的譜校正和弦',exact:true});await box.getByText('用網路上的譜校正和弦',{exact:true}).click();
  await expect(box.getByLabel('給 AI 的問法',{exact:true})).toHaveValue(/歌曲：Chart test/);
  await box.getByLabel('貼上 AI 的回覆',{exact:true}).fill('找不到');await box.getByRole('button',{name:'對照',exact:true}).click();
  await expect(box.getByRole('alert')).toBeVisible();
  await box.getByLabel('貼上 AI 的回覆',{exact:true}).fill('結果：\n```json\n'+JSON.stringify({format:'guitarscribe-chart',version:1,time_signature:'4/4',bar_lines:'estimated',sources:[{title:'來源甲',url:'https://example.com/a'},{title:'不是網址',url:'javascript:alert(1)'}],sections:[{label:'主歌',bars:verse,repeat:2},{label:'副歌',bars:chorus}]})+'\n```');
  await box.getByRole('button',{name:'對照',exact:true}).click();
  await expect(box.getByRole('status')).toContainText('12 個小節對得上');await expect(box.getByRole('status')).toContainText('2 個小節不同');
  await expect(box.getByRole('link')).toHaveCount(1);await expect(box).toContainText('小節是推估的');
  await expect(box.getByRole('checkbox')).toHaveCount(2);
  await box.getByRole('checkbox',{name:'Bar 12：A 改成 Am',exact:true}).uncheck();
  expect(saved).toHaveLength(0);
  await box.getByRole('button',{name:'改用譜上的和弦（1 個小節）',exact:true}).click();
  await expect.poll(()=>saved.at(-1)?.score?.chords.find((c:any)=>c.start===12)?.symbol).toBe('F');
  expect(saved.at(-1).score.chords.find((c:any)=>c.start===22).symbol).toBe('A');
  await expect(box.getByRole('checkbox')).toHaveCount(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'復原',exact:true}).click();
  await expect(box.getByRole('checkbox',{name:'Bar 7：Dm 改成 F',exact:true})).toBeVisible();
});
test('a chart file can be chosen',async({page})=>{
  await setup(page,song([...verse,...verse,...chorus]));
  const box=page.getByRole('group',{name:'用網路上的譜校正和弦',exact:true});await box.getByText('用網路上的譜校正和弦',{exact:true}).click();
  await box.getByLabel('或選 AI 存好的檔案',{exact:true}).setInputFiles({name:'chart.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'guitarscribe-chart',version:1,time_signature:'4/4',sources:[{title:'甲'}],sections:[{label:'主歌',bars:verse,repeat:2},{label:'副歌',bars:chorus}]}))});
  await expect(box.getByRole('status')).toContainText('都和譜一樣');
});
test('the start of the chart is moved by hand, the bars before are emptied, and one undo brings them back',async({page})=>{
  await page.setViewportSize({width:320,height:800});const saved=await setup(page,song(['C','Am','F',...verse,...verse,...chorus]));
  const box=page.getByRole('group',{name:'用網路上的譜校正和弦',exact:true});await box.getByText('用網路上的譜校正和弦',{exact:true}).click();
  await box.getByLabel('貼上 AI 的回覆',{exact:true}).fill(JSON.stringify({format:'guitarscribe-chart',version:1,time_signature:'4/4',sources:[{title:'甲'}],sections:[{label:'主歌',bars:verse,repeat:2},{label:'副歌',bars:chorus}]}));await box.getByRole('button',{name:'對照',exact:true}).click();
  const start=box.getByLabel('譜從第幾小節開始',{exact:true});await expect(start).toHaveValue('');await expect(box).toContainText('現在譜的「主歌」第 1 小節放在歌曲第 1 小節');
  await box.getByRole('button',{name:'譜往後一小節',exact:true}).click();await expect(start).toHaveValue('2');await start.selectOption('4');
  await expect(box).toContainText('放在歌曲第 4 小節');await expect(box.getByRole('status')).toContainText('都和譜一樣');
  await box.getByLabel('前面 3 小節當成空白',{exact:true}).check();await expect(box.getByRole('checkbox',{name:/^Bar /})).toHaveCount(3);
  await box.getByRole('button',{name:'全部不選',exact:true}).click();await expect(box.getByRole('button',{name:/^改用譜上的和弦/})).toBeDisabled();
  await box.getByRole('button',{name:'全部勾選',exact:true}).click();await box.getByRole('button',{name:'改用譜上的和弦（3 個小節）',exact:true}).click();
  await expect.poll(()=>saved.at(-1)?.score?.chords[0]?.start).toBe(6);await expect(start).toHaveValue('4');await expect(page.getByLabel('Bar 1',{exact:true})).toContainText('—');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.getByText('練習與編輯',{exact:true}).click();await page.getByRole('button',{name:'復原',exact:true}).click();await expect(page.getByLabel('Bar 1',{exact:true}).locator('button[data-chord-id]')).toHaveText('C');
});
