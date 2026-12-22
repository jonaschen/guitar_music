import {chordInsight, chordMove, type ChordInsight, type MoveKind} from './chordInsight';
import type {SongScore} from './types';

const ROLE:Record<ChordInsight['role'],[string,string]>={
  home:['家','安定，樂句常在這裡停下來'],away:['離家','從家往外走，把音樂往前推'],
  bridge:['過渡','介於安定與移動之間，常用來連接'],tension:['緊張','聽起來還沒結束，想回到家'],outside:['調外色彩','有不屬於這個調的音'],
};
const MOVE:Record<MoveKind,string>={
  resolve:'緊張得到解決，回到家',deceptive:'本來想回家，卻轉到別處，有意外感',plagal:'柔和地回到家',
  fifth:'根音往上四度，是很自然的前進',shared:'大部分的音相同，換得很平順',step:'根音只移到隔壁，像上下一階',leap:'根音跳得比較遠，色彩變化明顯',
};
const modeName=(mode:string)=>mode==='minor'?'小調':'大調';

/** Read-only: explains the chord at the playhead and why the next one follows. */
export function ChordGuide({score,time}:{score:SongScore;time:number}){
  const {key,mode}=score.key_context.target,at=score.chords.findIndex(c=>time>=c.start&&time<c.end);
  const index=at>=0?at:score.chords.findIndex(c=>c.start>=time),chord=score.chords[index];
  if(!chord)return <div className="chord-guide" role="group" aria-label="看懂這個和弦"><p>這裡沒有和弦。</p></div>;
  const insight=chordInsight(chord.symbol,key,mode),next=score.chords.slice(index+1).find(c=>c.symbol!==chord.symbol);
  const move=next?chordMove(chord.symbol,next.symbol,key,mode):null,nextRoman=next?chordInsight(next.symbol,key,mode)?.roman:null;
  const outside=insight?.role!=='outside'?null:insight.target?`常用來推向 ${insight.target}`:insight.borrowed?`像是從 ${key} ${modeName(mode==='major'?'minor':'major')}借來的`:'先用耳朵聽它的效果，也可能是和弦要再確認';
  return <div className="chord-guide" role="group" aria-label="看懂這個和弦">
    <p><strong>{chord.symbol}</strong>{insight?<> {insight.roman} 級 · <b>{ROLE[insight.role][0]}</b>：{outside??ROLE[insight.role][1]}</>:' 目前沒有這個和弦的說明'}</p>
    {next?<p>下一個 {next.symbol}{nextRoman?`（${nextRoman}）`:''}{move?`：${MOVE[move.kind]}`:''}</p>:null}
    {insight?<details><summary>組成音與說明</summary>
      <p>組成音：{insight.tones.map(t=>`${t.name}（${t.degree}）`).join('、')}</p>
      {move?.shared.length?<p>和下一個和弦共同的音：{move.shared.join('、')}，換和弦時可以試著留住。</p>:null}
      <p>{key} {modeName(mode)}是和弦推估，尚未確認；調不同，級數和作用也會不同。這是常見用法，不是唯一答案。</p>
    </details>:null}
  </div>;
}
