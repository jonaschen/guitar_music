import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {expect,test} from '@playwright/test';
import {walkSound} from '../e2e/soundWalk';

// PBI-16c: what each kind of song really sounds like in the app: is the recording whole, does every chord sound on time,
// do the clicks fall on the beats. Nothing is saved. Size does not matter for sound, so only the desktop size is used.
const run=new URL('../../output/real-walk/run/',import.meta.url);
type Song={role:string;job:string;revision:string|null;duration:number};
const songs:Song[]=existsSync(new URL('songs.json',run))?JSON.parse(readFileSync(new URL('songs.json',run),'utf8')).songs:[];
test.skip(!songs.length,'Run real_walk.py prepare first.');

for(const song of songs)test(`${song.role} sound`,async({page},info)=>{
  test.skip(info.project.name!=='desktop','The sound does not depend on the size of the screen.');
  const {notes,problems}=await walkSound(page,{url:song.revision?`/?revision=${song.revision}`:`/?job=${song.job}`,duration:song.duration});
  mkdirSync(new URL('sound/',run),{recursive:true});const report=[...notes,...problems.map(p=>`PROBLEM ${p}`)].join('\n');writeFileSync(new URL(`sound/${song.role}.txt`,run),report+'\n');console.log(`${song.role}\n  ${report.replaceAll('\n','\n  ')}`);
  expect(problems,problems.join('\n')).toEqual([]);
});
