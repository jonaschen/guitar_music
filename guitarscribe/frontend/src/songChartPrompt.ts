/** What to ask an AI that can search the web. The same text as skills/song-chart/references/paste-prompt.md; a test keeps them equal. */
const PROMPT=`請上網找這首歌的和弦譜，整理成 GuitarScribe 可以讀的 JSON：
歌曲：{{SONG}}

做法：
1. 真的去搜尋並打開網頁，不要憑記憶寫。最好找兩份以上互相比對，選和這個錄音同一版本的譜。
2. 找出調性、Capo、速度、拍號、段落順序，和每小節的和弦。
3. 找不到或不確定就照實說：不知道的欄位不要填；兩份譜不同時在那一段寫 "unsure"。完全找不到就直接告訴我，不要編。
4. 不要放歌詞。

只回覆一個 JSON 程式碼區塊，格式如下（內容是假的範例）：
{
  "format": "guitarscribe-chart",
  "version": 1,
  "title": "歌名",
  "artist": "歌手",
  "recording": "這份譜是哪個版本",
  "key": "G",
  "chords_are": "shape",
  "capo": 2,
  "bpm": 96,
  "time_signature": "4/4",
  "bar_lines": "source",
  "sources": [{"title": "網頁標題", "url": "https://…"}],
  "sections": [
    {"label": "前奏", "bars": ["G", "C"], "repeat": 2},
    {"label": "主歌", "bars": ["G", "D/F#", "Em . . D", "C D", "%"]},
    {"label": "副歌", "bars": ["C", "D", "N.C."], "unsure": "兩份譜的最後一小節不同"}
  ],
  "notes": ["其他要我知道的事"]
}

規則：
- "bars" 每個字串是一小節。一個和弦佔整小節；"C D" 是各一半；換在別的拍子時每拍寫一格，"." 是延續，例如四拍的 "Em . . D"。格數要能平分拍數。
- "%" 是和前一小節相同，"N.C." 是沒有和弦。
- "chords_are"：譜上寫的是夾 Capo 後的指型填 "shape"，並填 "capo"；寫的是實際聽到的和弦填 "sounding"。
- "bar_lines"：譜上有畫小節線填 "source"；只有歌詞上方標和弦、小節是你推估的，填 "estimated"。
- "sections" 照歌曲實際順序列出，重複的段落也要再列一次。`;
export const chartPrompt=(song:string)=>PROMPT.replace('{{SONG}}',()=>song);
