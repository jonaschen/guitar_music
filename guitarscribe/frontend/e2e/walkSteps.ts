import {expect,type Page} from '@playwright/test';

/** The same seven notes, 1 2 3 (4 5 6) 1, written to fill a bar exactly: a short, a joined, a triplet and a held note where there is room. */
export function tuneFor(beats:number):string{
  if(beats===2)return '1_ 2__ 3__ (4__ 5__ 6__) 1_';
  if(beats===3)return '1_ 2_ 3_ (4_ 5_ 6_) 1_';
  if(Number.isInteger(beats)&&beats>=4)return '1 2_ 3_ (4_ 5_ 6_) 1'+' -'.repeat(beats-4);
  throw Error(`no tune for a bar of ${beats} beats`);
}
/** Beats of a bar as the page draws them. */
export const beatsOf=(page:Page,bar:string)=>page.getByLabel(bar,{exact:true}).locator('.measure-beat').count();

/** What a visit has changed and not yet undone, so that a step that fails half-way leaves the song as it was. */
export function changesOn(page:Page){
  let open=0;
  const saved=()=>page.waitForResponse(r=>r.request().method()==='POST'&&/\/revisions$/.test(new URL(r.url()).pathname)&&r.ok(),{timeout:30000});
  const options=page.locator('details.song-options'),openOptions=async()=>{if(!await options.evaluate(d=>(d as HTMLDetailsElement).open))await options.locator('summary').click();};
  /** One change that the app saves. It counts from the moment it is made, also when the save never comes. */
  const change=async(make:()=>Promise<unknown>)=>{const done=saved();done.catch(()=>{});await make();open++;await done;};
  const undo=async()=>{await openOptions();const done=saved();done.catch(()=>{});await page.getByRole('button',{name:'復原',exact:true}).click();open=Math.max(0,open-1);await done;};
  /** Leaves an open editor without keeping it, then takes back what is left. */
  const restore=async()=>{
    const editor=page.locator('.bar-melody-editor input,.bar-melody-editor textarea').first();if(await editor.count())await editor.press('Escape');
    const back=page.getByRole('button',{name:'回到和弦譜',exact:true});if(await back.count())await back.click();
    while(open>0)await undo();
    expect(open).toBe(0);
  };
  return {change,undo,restore,openOptions,left:()=>open};
}
