import {mkdirSync,readFileSync,existsSync} from 'node:fs';
import {test,expect,type Page,type Locator} from '@playwright/test';

// One player's visit to each kind of song: open, play, change something, undo it, come back later.
// Every change is undone, so `real_walk.py check` can require the score to equal the backup.
const run=new URL('../../output/real-walk/run/',import.meta.url);
type Song={role:string;job:string;revision:string|null;timing:string;hand_grid:boolean;edits:number;suggested_meter:number|null};
const songs:Song[]=existsSync(new URL('songs.json',run))?JSON.parse(readFileSync(new URL('songs.json',run),'utf8')).songs:[];
test.skip(!songs.length,'Run real_walk.py prepare first.');

const seconds=async(page:Page)=>{const m=(await page.locator('.playback-status').innerText()).match(/·\s*(?:(\d+):)?([\d.]+)\s*\//);return m?Number(m[1]??0)*60+Number(m[2]):NaN;};
const compact=async(l:Locator)=>(await l.innerText()).replace(/\s+/g,' ').trim();

for(const song of songs)test(`${song.role}`,async({page},info)=>{
  const problems:string[]=[],shots=new URL(`shots/${info.project.name}/`,run);mkdirSync(shots,{recursive:true});
  let at='open',shot=0;
  page.on('pageerror',e=>problems.push(`${at}: page error ${e.message.slice(0,200)}`));
  page.on('dialog',d=>void d.accept());
  // A song never saved has no working score yet: 404 is the agreed answer.
  page.on('response',r=>{if(r.status()>=400&&!/favicon|\/working-score$/.test(r.url()))problems.push(`${at}: ${r.request().method()} ${new URL(r.url()).pathname.replace(/[0-9a-f]{32}/,'<song>')} → ${r.status()}`);});
  /** One thing the player does. A failure is noted and the visit goes on, so one run shows everything. */
  const step=async(name:string,action:()=>Promise<void>)=>{
    at=name;const started=Date.now();
    try{await action();}catch(e){problems.push(`${name}: ${String((e as Error).message).replace(/\u001b\[\d+m/g,'').split('\n').filter(l=>l.trim()).slice(0,4).join(' | ').slice(0,420)}`);}
    // The section page rightly sends a song without a saved structure to the structure page first.
    for(const text of await page.getByRole('alert').allInnerTexts())if(text.trim()&&!(name==='section chords page'&&/^請先在歌曲結構頁/.test(text.trim())))problems.push(`${name}: the page says 「${text.trim().slice(0,160)}」`);
    const wide=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth).catch(()=>0);
    if(wide>1)problems.push(`${name}: the page is ${wide}px wider than the screen`);
    await page.screenshot({path:new URL(`${song.role}-${String(++shot).padStart(2,'0')}-${name.replace(/\W+/g,'-')}.png`,shots).pathname}).catch(()=>{});
    console.log(`  ${info.project.name} ${song.role} · ${name} ${((Date.now()-started)/1000).toFixed(1)}s`);
  };
  const saved=()=>page.waitForResponse(r=>r.request().method()==='POST'&&/\/revisions$/.test(new URL(r.url()).pathname)&&r.ok(),{timeout:30000});
  const options=page.locator('details.song-options'),openOptions=async()=>{if(!await options.evaluate(d=>(d as HTMLDetailsElement).open))await options.locator('summary').click();};
  const undo=async()=>{await openOptions();const done=saved();await page.getByRole('button',{name:'復原',exact:true}).click();await done;};
  const grid=page.getByRole('group',{name:'拍格',exact:true}),capo=page.getByLabel('歌曲 Capo');
  const sheet=page.locator('.song-sheet'),chordButtons=()=>page.locator('.song-sheet button[data-chord-id]');
  const url=song.revision?`/?revision=${song.revision}`:`/?job=${song.job}`;

  /** The report button answers on this page, says where, and leaves nothing behind. */
  const report=async(place:RegExp,name:string)=>{
    const panel=page.getByRole('region',{name:'回報這裡怪怪的',exact:true});
    await page.getByRole('button',{name:'這裡怪怪的',exact:true}).click();await expect(panel.getByRole('status')).toContainText(place);
    await page.screenshot({path:new URL(`${song.role}-report-${name}.png`,shots).pathname});
    await panel.getByRole('button',{name:'按錯了',exact:true}).click();await expect(panel).toHaveCount(0);
  };

  await step('open',async()=>{
    const asked=song.timing==='unmetered'||song.hand_grid?page.waitForResponse(/\/grid-suggestion$/,{timeout:60000}):null;
    await page.goto(url);await asked;await expect(sheet).toBeVisible({timeout:60000});
    await expect(chordButtons().first()).toBeVisible();expect(await chordButtons().count()).toBeGreaterThan(15);
    await expect(page.getByRole('button',{name:'播放',exact:true}).first()).toBeEnabled({timeout:30000});
    if(song.suggested_meter&&!song.hand_grid)await expect(grid).toContainText('建議拍格');
  });
  const metered=await page.locator('.notation-sheet .notation-measure').count()>0;
  const gridAtFirst=await compact(grid).catch(()=>''),capoAtFirst=await capo.inputValue().catch(()=>'');
  test.info().annotations.push({type:'view',description:metered?'bars':'one row per chord'});
  if(!metered&&song.timing==='metered')problems.push('open: a song with bars is shown without them');

  if(metered)await step('read every chord name',async()=>{
    // Cut off, covered by a neighbour, or missing although no other part of the chord shows it (BUG-CHORDCUT-01).
    const wrong=await page.locator('.notation-sheet .measure-chords > button[data-chord-id]').evaluateAll(all=>{
      const shown=new Set<string>(),bad:string[]=[],where=(b:Element)=>b.getAttribute('aria-label')??'';
      for(const b of all){
        const words=document.createTreeWalker(b,NodeFilter.SHOW_TEXT);let node=words.nextNode();while(node&&!node.textContent!.trim())node=words.nextNode();
        if(!node)continue;shown.add((b as HTMLElement).dataset.chordId!);
        b.scrollIntoView({block:'center'});const range=document.createRange();range.selectNodeContents(node);const r=range.getBoundingClientRect(),y=(r.top+r.bottom)/2;
        if(![r.left+1,r.right-1].every(x=>b.contains(document.elementFromPoint(x,y)))||[b,...b.querySelectorAll('*')].some(e=>getComputedStyle(e).overflowX!=='visible'&&e.scrollWidth>e.clientWidth+1))bad.push(where(b));
      }
      return [...bad,...all.filter(b=>!shown.has((b as HTMLElement).dataset.chordId!)).map(b=>where(b)+' (no name)')];
    });
    expect(wrong,`${wrong.length} names cannot be read`).toEqual([]);await page.evaluate(()=>scrollTo(0,0));
  });
  await step('play from the middle',async()=>{
    await chordButtons().nth(Math.floor(await chordButtons().count()/2)).click();
    await expect(page.locator('.playback-status')).toContainText('播放中',{timeout:60000});
    const a=await seconds(page),t=Date.now();await page.waitForTimeout(3000);const b=await seconds(page),real=(Date.now()-t)/1000;
    expect(a).toBeGreaterThan(20);expect(Math.abs((b-a)-real),`played ${(b-a).toFixed(2)}s in ${real.toFixed(2)}s`).toBeLessThan(.6);
    await expect(page.locator('.current-chord').first()).toBeInViewport();
    await report(metered?/已記下：(Bar \d+|起始片段)・\d+:\d\d・/:/已記下：\d+:\d\d・/,'chords');await expect(page.locator('.playback-status')).toContainText('播放中');
    await page.getByRole('button',{name:'暫停',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('已暫停');
  });
  await step('rename a chord and undo',async()=>{
    await openOptions();await page.getByRole('button',{name:'編輯和弦',exact:true}).click();
    const target=chordButtons().nth(6),before=await compact(target);await target.click();
    const name=page.locator('#compact-chord-name');await expect(name).toBeVisible();await name.fill('F#m7');
    const done=saved();await page.getByRole('button',{name:'套用和弦修改',exact:true}).click();await done;
    await expect(chordButtons().filter({hasText:'F#m7'}).first()).toBeVisible();
    await undo();await expect.poll(()=>compact(chordButtons().nth(6))).toBe(before);
    await openOptions();await page.getByRole('button',{name:'完成編輯',exact:true}).click();
  });
  await step('adopt a Capo and undo',async()=>{
    await page.getByText('比較較容易的 Capo 按法',{exact:true}).click();await page.getByRole('button',{name:'比較按法方案'}).click();
    const plan=page.locator('.capo-advice-options section').first(),adopt=plan.getByRole('button');
    await expect(plan).toBeVisible({timeout:30000});await expect(adopt).toBeEnabled();
    const wanted=(await compact(adopt)).match(/\d+/)?.[0];const done=saved();await adopt.click();await done;
    await expect(capo).toHaveValue(wanted!);await undo();await expect(capo).toHaveValue(capoAtFirst);
  });
  await step('beat grid: listen',async()=>{
    await grid.getByRole('button',{name:/^(設定|調整)拍格$/}).click();
    const offer=page.getByRole('group',{name:'建議拍格',exact:true});
    if(song.suggested_meter&&!song.hand_grid)await expect(offer).toBeVisible();
    const listen=await offer.count()?offer.getByRole('button',{name:'試聽建議',exact:true}):page.getByRole('button',{name:'播放循環',exact:true});
    await listen.click();await expect(page.getByLabel('目前拍子')).toBeVisible();await page.waitForTimeout(2500);await report(/已記下/,'grid');
    await page.getByRole('button',{name:'停止',exact:true}).click();
  });
  await step('beat grid: use it and undo',async()=>{
    const offer=page.getByRole('group',{name:'建議拍格',exact:true}),use=await offer.count()>0;
    if(use){const done=saved();await offer.getByRole('button',{name:'套用建議',exact:true}).click();await done;}
    await page.getByRole('button',{name:'回到和弦譜',exact:true}).click();
    if(use){await expect(page.locator('.notation-measure').first()).toBeVisible();await page.locator('.notation-measure').nth(8).scrollIntoViewIfNeeded();
      await page.screenshot({path:new URL(`${song.role}-suggested-sheet.png`,shots).pathname});
      expect(await compact(grid)).not.toBe(gridAtFirst);await undo();}
    await expect.poll(()=>compact(grid)).toBe(gridAtFirst);
  });
  if(metered)await step('write a lyric and jianpu, listen, and undo',async()=>{
    const empty=page.getByRole('button',{name:/^填寫 Bar \d+ 簡譜$/}),bars=await empty.evaluateAll(all=>all.map(b=>b.getAttribute('aria-label')?.match(/Bar \d+/)?.[0]??''));
    const lyricless=await page.getByRole('button',{name:/^填寫 Bar \d+ 歌詞$/}).evaluateAll(all=>all.map(b=>b.getAttribute('aria-label')?.match(/Bar \d+/)?.[0]??''));
    const both=bars.filter(b=>b&&lyricless.includes(b)),bar=both[Math.floor(both.length/2)];expect(bar,'a bar without lyric and jianpu').toBeTruthy();
    const leave=()=>page.getByLabel('播放聲音',{exact:true}).focus();
    await page.getByRole('button',{name:`填寫 ${bar} 歌詞`,exact:true}).click();await page.getByRole('textbox',{name:`${bar} 歌詞`,exact:true}).fill('試走');
    let done=saved();await leave();await done;
    await page.getByRole('button',{name:`填寫 ${bar} 簡譜`,exact:true}).click();await page.getByRole('textbox',{name:`${bar} 簡譜`,exact:true}).fill('1 2_ 3_ (4_ 5_ 6_) 1');
    await page.getByRole('button',{name:`試聽 ${bar} 簡譜`,exact:true}).click();await expect(page.locator('.playback-status')).toContainText('播放中',{timeout:30000});
    await expect(page.locator('.playback-status')).toContainText('已暫停',{timeout:15000});
    done=saved();await page.getByRole('textbox',{name:`${bar} 簡譜`,exact:true}).press('Enter');await done;
    // Enter also opens the next bar; leaving that one untouched keeps nothing.
    await page.locator('.bar-melody-editor input,.bar-melody-editor textarea').first().press('Escape').catch(()=>{});
    // With jianpu in the bar, each syllable moves under its own note.
    const written=page.getByLabel(bar,{exact:true});await expect(written).toContainText(/試[\s\S]*走/);await written.evaluate(e=>e.scrollIntoView({block:'center'}));
    await page.screenshot({path:new URL(`${song.role}-written-bar.png`,shots).pathname});
    await undo();await undo();await expect(page.getByRole('button',{name:`填寫 ${bar} 簡譜`,exact:true})).toBeVisible();await expect(written).not.toContainText(/試[\s\S]*走/);
  });
  await step('come back later',async()=>{
    await page.reload();await expect(sheet).toBeVisible({timeout:60000});await expect(chordButtons().first()).toBeVisible();
    await expect.poll(()=>compact(grid),{timeout:20000}).toBe(gridAtFirst);await expect(capo).toHaveValue(capoAtFirst);
  });
  for(const [name,path] of [['roots','roots&visual=1'],['structure','structure'],['section chords','chords']])await step(`${name} page`,async()=>{
    await page.goto(`/?practice=${path}&job=${song.job}`);await page.waitForLoadState('networkidle',{timeout:45000}).catch(()=>{});
    await expect(page.locator('main,section,.song-structure,.section-chords').first()).toBeVisible();expect((await page.locator('body').innerText()).length).toBeGreaterThan(80);
    await report(/已記下/,name.replace(' ','-'));
  });
  expect(problems,problems.join('\n')).toEqual([]);
});
