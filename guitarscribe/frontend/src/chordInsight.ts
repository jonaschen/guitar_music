import {chordTones, pitchClass, relativeChord, spelled} from './chordTheory';

/** What a chord usually does in a stated key. Fixed rules on names; the key itself may be an estimate. */
export type ChordRole='home'|'away'|'bridge'|'tension'|'outside';
export type ChordInsight={symbol:string;roman:string;role:ChordRole;tones:{name:string;degree:string}[];
  /** Outside the key: the chord of the key this one usually pushes to. */target:string|null;
  /** Outside the key: every note is in the parallel major/minor. */borrowed:boolean};
const mod=(n:number)=>((n%12)+12)%12;
const SCALE:Record<string,number[]>={major:[0,2,4,5,7,9,11],minor:[0,2,3,5,7,8,10]};
const ROLES:Record<string,Record<number,ChordRole>>={
  major:{0:'home',2:'away',4:'bridge',5:'away',7:'tension',9:'home',11:'tension'},
  minor:{0:'home',2:'away',3:'bridge',5:'away',7:'tension',8:'away',10:'tension',11:'tension'},
};
/** Triad quality on each step a secondary dominant can point at (the diminished step is left out). */
const TARGETS:Record<string,Record<number,string>>={
  major:{2:'m',4:'m',5:'',7:'',9:'m'},minor:{3:'',5:'m',7:'m',8:'',10:''},
};

export function chordInsight(symbol:string,tonic:string|null,mode:string):ChordInsight|null{
  const chord=chordTones(symbol),names=relativeChord(symbol,tonic,mode),center=tonic?pitchClass(tonic):null;
  if(!chord||!names||center===null||!SCALE[mode])return null;
  const step=mod(pitchClass(chord.root)!-center),pcs=chord.tones.map(t=>mod(t.pitchClass-center));
  const within=(allowed:number[])=>pcs.every(pc=>allowed.includes(pc));
  // V and vii° in minor use the raised 7th; vii°7 in major uses the lowered 6th.
  const extra=mode==='minor'?(step===7||step===11?[11]:[]):(step===11?[8]:[]);
  const base={symbol:chord.symbol,roman:names.roman,tones:chord.tones.map(({name,degree})=>({name,degree})),target:null,borrowed:false};
  const role=ROLES[mode][step];
  if(role&&within([...SCALE[mode],...extra]))return {...base,role};
  const degrees=chord.tones.map(t=>t.degree).join(),dominant=degrees==='1,3,5'||degrees==='1,3,5,♭7';
  const quality=TARGETS[mode][mod(step+5)];
  if(dominant&&quality!==undefined)return {...base,role:'outside',target:spelled(chord.root,4,5)+quality};
  return {...base,role:'outside',borrowed:within(SCALE[mode==='major'?'minor':'major'])};
}

export type MoveKind='resolve'|'deceptive'|'plagal'|'fifth'|'shared'|'step'|'leap';
/** How one chord leads to the next: root movement in the key and the notes both share. */
export function chordMove(from:string,to:string,tonic:string|null,mode:string):{kind:MoveKind;shared:string[]}|null{
  const a=chordTones(from),b=chordTones(to),center=tonic?pitchClass(tonic):null;
  if(!a||!b||center===null||!SCALE[mode]||a.symbol===b.symbol)return null;
  const first=mod(pitchClass(a.root)!-center),second=mod(pitchClass(b.root)!-center),up=mod(second-first);
  const shared=a.tones.filter(t=>b.tones.some(o=>o.pitchClass===t.pitchClass)).map(t=>t.name);
  const toHome=second===0&&chordInsight(to,tonic,mode)?.role==='home';
  const kind:MoveKind=toHome&&(first===7||first===11)&&chordInsight(from,tonic,mode)?.role==='tension'?'resolve'
    :first===7&&second===(mode==='major'?9:8)?'deceptive'
    :toHome&&first===5?'plagal'
    :up===5?'fifth':shared.length>=2?'shared':[1,2,10,11].includes(up)?'step':'leap';
  return {kind,shared};
}
