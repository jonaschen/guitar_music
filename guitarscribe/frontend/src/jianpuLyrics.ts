import type {JianpuNote} from './jianpu';

/** "-" (or ～) in a lyric keeps the previous syllable going over the next note. */
const HOLD=/^[-~～—–]+$/;
const PUNCT=/[\s，。、！？；：,.!?;:「」『』"“”()（）]+/;

/** Lyric text as sung syllables: each CJK character is one, a Latin word is one, "-" holds. */
export function syllables(lyric:string){
  const out:string[]=[];
  for(const part of lyric.normalize('NFKC').split(PUNCT).filter(Boolean)){
    if(HOLD.test(part)){for(let i=0;i<part.length;i++)out.push('–');continue;}
    for(const piece of part.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[-~～]|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\-~～]+/gu)??[])
      out.push(/^[-~～]$/.test(piece)?'–':piece);
  }
  return out;
}

/**
 * One syllable per sung note in order (PBI-08c); rests take none. Held beats ("-" in jianpu) are part of their note.
 * extra: syllables with no note left; missing: sung notes with no syllable (only when there is a lyric).
 */
export function alignLyric(lyric:string,notes:JianpuNote[]){
  const queue=syllables(lyric);let i=0,missing=0;
  const out=notes.map(n=>{
    if(n.degree===0)return null;
    if(i<queue.length)return queue[i++];
    if(queue.length)missing++;
    return null;
  });
  return {syllables:out,extra:queue.length-i,missing};
}
