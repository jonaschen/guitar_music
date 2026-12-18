import type {SongScore} from './types';
import type {RootDocument} from './rootPracticeDocument';

/** A root decision in the working score, in seconds: it follows the original's time like chords (PBI-09c). */
export type ScoreRoot={id:string;start:number;end:number;root:number|null;status:'confirmed'|'unsure';original_root:number|null};

/**
 * Root practice decisions (confirmed and still-unsure parts) as score roots; pending parts are left out.
 * Null when this root version is already in the score, the recording differs, or there is nothing to change.
 */
export function rootsFromPractice(score:SongScore,doc:RootDocument,version:number):SongScore|null{
  if(score.roots_from?.root_version===version)return null;
  if(Math.abs(doc.source.duration-score.song.duration_seconds)>1e-6||doc.source.source_start!==(score.song.source_start_seconds??0))return null;
  const roots:ScoreRoot[]=doc.segments.filter(s=>s.status!=='pending').map(s=>({id:s.id,start:s.start,end:s.end,root:s.root,status:s.status as ScoreRoot['status'],original_root:s.original_root}));
  if(!roots.length&&!score.roots?.length)return null;
  return {...score,roots,roots_from:{root_version:version}};
}
