const PITCH:Record<string,number>={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
export const FLAT_NAMES=['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
export const SHARP_NAMES=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
export const pitchOf=(note:string)=>(PITCH[note[0]]+(note[1]==='#'?1:note[1]==='b'?11:0))%12;
/** A chord name moved by semitones, bass included. Spelled like the name itself unless told otherwise. */
export function shiftedChordName(symbol:string,semitones:number,flats=symbol.includes('b')):string{
  if(semitones%12===0)return symbol;
  const names=flats?FLAT_NAMES:SHARP_NAMES;
  return symbol.replace(/^[A-G][#b]?|(?<=\/)[A-G][#b]?$/g,note=>names[((pitchOf(note)+semitones)%12+12)%12]);
}
