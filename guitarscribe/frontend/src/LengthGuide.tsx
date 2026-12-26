import {beatsLabel} from './jianpu';
import {LENGTH_TABLE, WRITING_MISTAKES} from './lengthGuide';

function Table({title,heads,rows}:{title:string;heads:string[];rows:{key:string;cells:string[];/** Which cells are typed text. */typed:number[]}[]}){
  return <details><summary>{title}</summary>
    <table aria-label={title}><thead><tr>{heads.map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{rows.map(r=><tr key={r.key}>{r.cells.map((c,i)=><td key={i}>{r.typed.includes(i)?<code>{c}</code>:c}</td>)}</tr>)}</tbody></table>
  </details>;
}

/** How to judge a length by counting, then how to write each one. */
export function LengthGuide(){
  return <details className="length-guide"><summary>拍長怎麼判斷？</summary>
    <p>先只打音高（例：5 6 1），再按「拍節奏」。也可以邊聽邊數 1 2 3 4：</p>
    <ul><li>一個數字唱一個音：1 拍，寫 5</li><li>一個數字唱兩個音：各半拍，寫 5_ 6_</li><li>一個數字平均唱三個音：三連音，寫 (5_ 6_ 7_)</li><li>兩個音一長一短、有搖擺感：寫 (5 6_)</li>
      <li>拖到下一個數字還沒換音：加 -，寫 5 -</li><li>拖過下一個數字，過一半才換音：1½ 拍加半拍，寫 5. 6_</li><li>從前一節拖過來：開頭寫 -（前一節要填滿）</li><li>沒有唱的地方：寫 0</li></ul>
    <p>「拍節奏」只認得半拍和 ¼ 拍：先拍節奏，再加三連音的括號，不然括號和休止會被換掉。</p>
    <p>對照表（點開看寫法）：</p>
    {LENGTH_TABLE.map(({title,rows})=><Table key={title} title={title} heads={['唱起來','寫法','拍數']} rows={rows.map(r=>({key:r.write,cells:[r.sung,r.write,beatsLabel(r.beats)],typed:[1]}))}/>)}
    <Table title="常見錯誤" heads={['不能寫','改寫成','原因']} rows={WRITING_MISTAKES.map(m=>({key:m.wrong,cells:[m.wrong,m.right,m.why],typed:[0,1]}))}/>
  </details>;
}
