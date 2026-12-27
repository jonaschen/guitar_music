import {expect,test} from '@playwright/test';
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
