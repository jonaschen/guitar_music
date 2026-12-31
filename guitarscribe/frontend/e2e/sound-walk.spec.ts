import {expect,test,type Page} from '@playwright/test';
import {fromFirstSound,placesInSong,recordSound,type Stereo} from './listening';
import {SECONDS,serveSong} from './madeUpSong';
import {walkSound} from './soundWalk';

// PBI-16e: CI opens the app and listens too, with the steps and limits used for real songs. Two tests, so that one slow step does not hold up the rest.
const song={url:'/?job=loud-job',duration:SECONDS};
for(const [name,steps] of [['with the recording, at full and slower speed',/original|speed/],['at full volume, written tune and beat clicks',/volumes|jianpu|clicks/]] as const)
  test(`PBI-16e the app sounds right ${name}`,async({page})=>{
    test.setTimeout(180000);await serveSong(page);const {notes,problems}=await walkSound(page,song,steps);console.log(notes.join('\n'));
    expect(problems,problems.join('\n')).toEqual([]);expect(notes.length).toBeGreaterThan(2);
  });
test('PBI-16e chords that the app plays 60 ms late are found',async({page})=>{
  test.setTimeout(120000);await serveSong(page);
  // Chord sounds are the only four-second pieces of sound the app makes.
  await page.addInitScript(()=>{const start=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(when=0,...rest:any[]){return (start as any).call(this,this.buffer?.duration===4?when+.06:when,...rest);};});
  const {problems}=await walkSound(page,song,/original/);
  expect(problems.filter(p=>/sounds (5[5-9]|6[0-5])\.\d ms off/.test(p)).length,problems.join('\n')).toBeGreaterThan(1);
});
/** After each click the page is held up once, just before the first piece of the recording is handed over, past the moment it should sound. */
const busyStart=(page:Page)=>page.addInitScript(()=>{const make=BaseAudioContext.prototype.createBuffer;let busy=false;addEventListener('click',()=>{busy=true;},true);const wait=()=>{if(!busy)return;busy=false;for(const until=performance.now()+130;performance.now()<until;);};
    BaseAudioContext.prototype.createBuffer=function(...args){if(Math.abs(args[1]/args[2]-.5)<.01)wait();return make.apply(this,args);};
    const source=BaseAudioContext.prototype.createBufferSource;BaseAudioContext.prototype.createBufferSource=function(){if(!/pluck/i.test(new Error().stack??''))wait();return source.call(this);};});
test('BUG-SLOWSTART-01 a busy page still starts the recording in time with the chords',async({page})=>{
  test.setTimeout(90000);await serveSong(page);await busyStart(page);const {notes,problems}=await walkSound(page,song,/original/);console.log(notes.join('\n'));
  expect(problems,problems.join('\n')).toEqual([]);
});
test('BUG-SLOWSTART-01 a busy page starts slowed sound at the place the rest goes on from',async({page})=>{
  test.setTimeout(90000);const speed=.75,ear=await recordSound(page);await serveSong(page);await busyStart(page);
  await page.goto(song.url);const chosen=page.locator('.song-sheet button[data-chord-id]').nth(4);await expect(page.getByRole('button',{name:'播放',exact:true}).first()).toBeEnabled({timeout:20000});
  await page.getByLabel('播放聲音',{exact:true}).selectOption({label:'原曲（原調）'});await page.getByLabel('播放速度',{exact:true}).selectOption(String(speed));
  let first:number[]=[],later:number[]=[];
  for(let turn=0;turn<5&&!(first.length>1&&later.length>5);turn++){
    await ear.start();await chosen.click();await expect(page.locator('.playback-status')).toContainText('播放中',{timeout:20000});await page.waitForTimeout(3000);const heard=await ear.stop();
    await page.getByRole('button',{name:'暫停',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('已暫停');if(heard.left.length<2.5*heard.rate)continue;
    const {sound}=fromFirstSound(heard,.02),from=Number(await chosen.getAttribute('data-start')??8),whole=await ear.original(0,20),part=(a:number,b:number)=>placesInSong(sound.map(ch=>ch.slice(Math.round(a*heard.rate),Math.round(b*heard.rate))) as Stereo,whole,heard.rate,0,from+a*speed,speed);
    first=part(0,.4);later=part(.7,2.5);
  }
  const middle=(v:number[])=>[...v].sort((a,b)=>a-b)[Math.floor(v.length/2)];console.log(first.map(v=>v.toFixed(1)).join(' '),'|',later.map(v=>v.toFixed(1)).join(' '));
  expect(Math.abs(middle(first)-middle(later)),'the first half second against the rest, in ms').toBeLessThan(20);
});
test('BUG-LATECHORD-01 sound taken up part-way at a late start is scheduled far enough ahead',async({page})=>{
  test.setTimeout(90000);await serveSong(page);await busyStart(page);
  // The sound engine works in blocks of about 20 ms. With 5 ms to spare a start was often already past, and then sounded late.
  await page.addInitScript(()=>{const start=AudioBufferSourceNode.prototype.start,ahead:number[]=(window as any).__ahead=[];AudioBufferSourceNode.prototype.start=function(when=0,...rest:any[]){
    if(this.buffer?.duration===4&&rest[0]>.02)ahead.push((when-this.context.currentTime)*1000);return (start as any).call(this,when,...rest);};});
  await page.goto(song.url);await expect(page.getByRole('button',{name:'播放',exact:true}).first()).toBeEnabled({timeout:30000});
  await page.locator('.song-sheet button[data-chord-id]').nth(12).click();await expect(page.locator('.playback-status')).toContainText('播放中',{timeout:20000});
  const ahead:number[]=await page.evaluate(()=>(window as any).__ahead);
  expect(ahead.length,'the strings of the chord that is already due').toBeGreaterThan(0);expect(Math.min(...ahead),'milliseconds ahead').toBeGreaterThan(10);
});
