# GuitarScribe 維護與交接入口

這是下一個 session 的起點；最後整理日期：2026-12-28。當下部署值以 `infra/on_demand/deployment.json` 與實際查詢為準。

## 現在狀態（2027-01-01）

- **分工**：新功能與修正由雲端 session（Antigravity 或 Claude Code）開 PR；本機只做真歌試走、部署和備份。雲端接手先讀 [開發交接給雲端](Cloud_Handover_2026-12-27.md)。
- **線上**：`releases/2027-01-02-v1`（App `932cc04`）。**等待部署的只剩 Cloud Run gateway**（`OPS-BK3` 在 `gateway.py` 的部分），PO 決定先不更新。
- **2027-01-02 部署**：[PR 27](https://github.com/jonaschen/guitar_music/pull/27)（`PBI-07j`，issue #24–#26）：低頻圖下移和弦與整批放到小節線上、標線保留、重排不再被切掉的段落擋住。只有前端。真歌副本上 125/126 個和弦放好。證據 `docs/evaluation/cloud-update-2027-01-02-v1.json`。下一步：PO 在《拍格》頁套用並試聽。
- **剛完成**：部署 [PR 22](https://github.com/jonaschen/guitar_music/pull/22)、[23](https://github.com/jonaschen/guitar_music/pull/23)：移拍操作列固定並與譜一致（`BUG-SHIFTVIEW-01`）、低頻圖上標小節線重排（`PBI-07i`）、低頻圖頁顯示和弦譜的和弦（`BUG-TWOCHORDS-01`）、指定譜的開頭（`PBI-19b`）、末段落可往左移（`BUG-LASTSECTION-01`）。只有前端，無 schema 變更。真歌試走 14 通過、5 略過、1 沒過（走查工具過時，`PBI-16h`），資料與備份相同。證據 `docs/evaluation/cloud-update-2027-01-01-v2.json`。
- **回退注意**：若有歌用過「從某一小節開始移拍」而產生短小節，回退到 `2026-12-28-v1` 或更早前要先移回去，否則舊後端播不了節拍伴奏。回退到 `2027-01-01-v1` 時，依標線排的歌仍能開，只是拍格列會顯示平均速度。
- **等待部署**：`PBI-07j`（低頻圖下移和弦、整批放到小節線上）與 issue [#24](https://github.com/jonaschen/guitar_music/issues/24)、[#25](https://github.com/jonaschen/guitar_music/issues/25)、[#26](https://github.com/jonaschen/guitar_music/issues/26)。只有前端，無 schema 變更；標線草稿存在瀏覽器 `guitarscribe.barMarks.<job>`。
- **走查工具待修（交雲端）**：`PBI-16h`，拍格頁沒改任何值時 App 現在照存下的拍點打拍，`e2e/soundWalk.ts` 仍拿等速拍格比對，分析拍點的歌會誤報。
- **還沒驗證**：真正的 iPhone；沒有用耳朵聽；`PBI-19` 沒有用真的譜比對過；`PBI-07i`、`PBI-19b` 沒有用真歌試。
- **下一項**：請 PO 試用移拍面板、標小節線與和弦校正。Cloud Run gateway 等 PO 決定何時更新。
- **本機每次開工**：先看回報 `activity_timeline.py --hours 72 --reports`。

## 各版說明

**`2026-12-28-v1`（App `d77ecd6`）已部署上線**：原曲與和弦音量都拉到 100% 不再破音（`BUG-LOUD-01`）；頁面忙時開始播放，原曲不再比和弦、根音和節拍聲晚（`BUG-SLOWSTART-01`、`-02`）；iPhone 英文鍵盤的「下一個」會到下一小節（`BUG-NEXTKEY-01`，只在模擬器驗證）；選段練和弦剛打開就輸入的起點秒數不再被蓋掉；備份遇到正在保存時 2 分鐘後再試（`OPS-BK2`），「備份並休息」等待時停用按鈕並顯示時間（`OPS-BK3` 的工具列部分）。後端與資料庫沒有變更。未實機驗證。證據 `docs/evaluation/cloud-update-2026-12-28-v1.json`。前一版：**`2026-12-27-v7`（App `45e3635`）**：比拍長寬的和弦名稱上下兩排錯開寫完整，手機與電腦都讀得到；和弦的起點、寬度與時間不變（`BUG-CHORDCUT-01`）。真歌試走多了「每個和弦名稱都讀得到」這一步。v3–v6 只上傳過，沒有部署。未在正式站用瀏覽器看過，未實機驗證。證據 `docs/evaluation/cloud-update-2026-12-27-v7-chordcut.json`。開始工作前先看回報：`activity_timeline.py --hours 72 --reports`。前一版：**`2026-12-27-v2`（App `0dcb83a`）**：每種練習頁都有「這裡怪怪的」，按一下記下位置、設定與版本（`PBI-16b`）；沒有保存歌曲結構的歌不再誤說錄音已變動（`BUG-SECTION-01`）。部署前用 6 首真歌副本試走通過（`PBI-16a`，做法見發布手冊第 3 步）。未在正式站用瀏覽器按過，未實機驗證。證據 `docs/evaluation/cloud-update-2026-12-27-v2-pbi16ab.json`。前一版：**`2026-12-27-v1`（App `087209e`）**：抓拍偏到反拍的穩定歌曲也會給建議拍格，手設過拍格的歌可和建議輪流試聽（`PBI-15d`）；和弦對齊改從原始分析的時間算起（`PBI-15e`）。建議拍格未用耳朵確認，未在正式站實際按套用，未實機驗證。證據 `docs/evaluation/cloud-update-2026-12-27-v1-pbi15de.json`。前一版：**`2026-12-26-v5`（App `229934e`）**：Capo 按法可以採用（`BUG-CAPO-01`）；沒有拍格的歌會給建議拍格，試聽後按套用才存（`PBI-15b`）；6 拍小節寫成 6/8（`PBI-15a`）。建議拍格未用耳朵確認，未在正式站實際按採用／套用，未實機驗證。證據 `docs/evaluation/cloud-update-2026-12-26-v5-pbi15.json`。下一步：等 PO 試用；`PBI-15d` 放寬建議門檻。前一版：**`2026-12-26-v4`（App `bb2e772`）**：三連音括號可寫一長一短兩個音 `(5 6_)`、`(5_ 6)`（`PBI-13g`），拍長照打的符號畫在譜上（`PBI-13h`）；只改前端，未用真歌／實機驗證。證據 `docs/evaluation/cloud-update-2026-12-26-v4-pbi13gh.json`。下一步：等 PO 試用。前一版：**`2026-12-26-v1`（App `2300ec7`）**：簡譜「拍長怎麼判斷？」內加拍長與三連音對照表（`PBI-13f`）；只改前端，未實機驗證。證據 `docs/evaluation/cloud-update-2026-12-26-v1-pbi13f.json`。前一版：**`2026-12-24-v6`（App `06041ed`）**：歌詞填入會照手填過的分法放，不確定的一句只標一個「？」（`PBI-14b`，一首真歌量測 54%→73%，有手填可參考時 89%）；不改後端。證據 `docs/evaluation/cloud-update-2026-12-24-v6-pbi14b.json`。下一步：PO 填入後核對。前一版：**`2026-12-24-v5`（App `b44c8c0`）**：歌詞檔（LRC／純文字）可預覽後填入各小節，已填的不覆蓋（`PBI-14a`）；重新播放時立即顯示新位置；不改後端，未用真歌詞檔／真歌／實機驗證。證據 `docs/evaluation/cloud-update-2026-12-24-v5-pbi14a.json`。下一步：等 PO 試用。前一版：**`2026-12-24-v3`（App `1f22872`）**：簡譜可一次編 1–4 小節的樂句，音可用開頭的 `-` 拖過小節線（`PBI-13e`）；不改後端，未用真歌／實機驗證。證據 `docs/evaluation/cloud-update-2026-12-24-v3-pbi13e.json`。前一版：**`2026-12-24-v2`（App `7380e64`）**：歌詞、簡譜編輯欄可「連前後聽」，多播前後兩拍並在本小節兩端各叮一聲，用來判斷跨小節的字屬於哪一節（`PBI-13d`）；不改後端，未用真歌／實機驗證。證據 `docs/evaluation/cloud-update-2026-12-24-v2-pbi13d.json`。下一項：`PBI-13e` 樂句編輯。前一版：**`2026-12-22-v4`（App `8a14276`）**：可試聽寫好的簡譜（單一小節不必先存，或連續播放全部），預設只有旋律加拍子聲，勾選才同時放原曲；「1＝」可改並存進工作譜（`PBI-13c`）；不改後端，未用真歌／實機驗證。證據 `docs/evaluation/cloud-update-2026-12-22-v4-pbi13c.json`。前一版：**`2026-12-22-v3`（App `e7bac4e`）**：原曲可放慢不變調（50–125%），播放列與簡譜「拍節奏」旁都能選（`PBI-13b`）；不改後端與資料格式，真歌音質待 PO 聽。證據 `docs/evaluation/cloud-update-2026-12-22-v3-pbi13b.json`。前一版：**`2026-12-22-v2`（App `c26d388`）**：填簡譜可「拍節奏」換成拍長、拍子尺、數拍說明、重聽與 Enter 到下一小節（`PBI-13a`）；不改後端與資料格式，未用真歌／實機驗證。證據 `docs/evaluation/cloud-update-2026-12-22-v2-pbi13a.json`。前一版：**`2026-12-22-v1`（App `8f32eee`，PO 試用後回饋填歌詞「變容易了，很好」）**：小節歌詞可重聽該小節、Enter 存好並開下一小節，中文選字的 Enter 不再誤存（`PBI-12a`）；「看懂和弦」顯示級數、作用與下一個和弦怎麼接，預設關閉（`PBI-12b`）；樣式種類上限與 axe 檢查（`PBI-12c`）。不改後端與資料格式，未實機驗證。證據 `docs/evaluation/cloud-update-2026-12-22-v1-pbi12.json`。下一步：PO 試用後讀操作紀錄決定。前一版：**`2026-12-21-v1`（App `3e857ca`）**：和弦譜跟歌曲結構走——結構裡已確認名稱的第一段「開頭（可忽略）」自動隱藏（從包含邊界的小節開始，整小節保留）、未確認只建議、「顯示全部」會記住；起點選單列段落、譜上標段落名；拍格頁「小節線提早／延後一拍」與依換和弦位置的「小節對齊建議」（只建議，不自動套用）（`PBI-10d`）。簡譜接受手機中文鍵盤的全形符號、三連音 `(1_ 2_ 3_)`、歌詞逐字排在音符下方（`PBI-08c` 部分）。不改後端與資料格式。證據 `docs/evaluation/cloud-update-2026-12-21-v1-pbi10d-08c.json`。前一版：**`2026-12-20-v2`（App `c738d5d`）**：低頻圖時間軸上方加「全曲位置」縮圖，拖白框移動、拖兩邊縮放、點其他位置跳過去，另有「放大／縮小」；只改顯示（`PBI-11`）。證據 `docs/evaluation/cloud-update-2026-12-20-v2-pbi11.json`。前一版：**`2026-12-20-v1`（App `686599a`）**：和弦主頁「練習與編輯」可選「歌曲從哪一小節開始」，起點前的小節隱藏、播放與循環從起點開始、「顯示全部」可清除；沿用既有 `song_range`，和弦／音檔／分析不變，無 schema 變更（`PBI-10c`，只做和弦主頁）。證據 `docs/evaluation/cloud-update-2026-12-20-v1-pbi10c.json`。前一版：**`2026-12-19-v2`（App `f320326`）**：和弦譜點小節號從該小節播放（`PBI-10a`）；修改面板可「開頭提早／延後半拍」、「刪除並留白」，編輯模式有空位的小節出現「＋」加和弦（`PBI-10b`）；停機前備份若被「跳過」不再放行關機（`OPS-BK1`，12-19 練習後無備份的成因）；練習操作紀錄 `GET /backend/api/v1/activity`，由 Cloud Run 請求日誌承載，停機也可用 `skills/guitarscribe-autopilot/scripts/activity_timeline.py` 讀時間軸（`OBS-01`）。證據 `docs/evaluation/cloud-update-2026-12-19-v2-pbi10ab-obs01-opsbk1.json`。前一版：**`2026-12-19-v1`（App `1496b3e`）**：根音頁保存立即寫入工作譜（`PBI-09c-2`）、拍格頁循環改秒數並加音量（`07g`）、拍點時間軸邊聽邊標再一鍵算拍格（`07h`）、頻譜工作室以工作譜為底稿（`09d-1`）、和弦只改有變動的時間範圍、工作譜和弦為準（`09d-2`）。證據 `docs/evaluation/cloud-update-2026-12-19-v1-pbi07gh-09c2-09d.json`。前一版說明：**`2026-12-18-v2`（App `98db53f`）已部署上線**：工作譜開始收錄各頁資料——小節歌詞與簡譜按小節號存（`PBI-09a`，原歌詞工作頁保留作備份）；歌曲段落按起始小節存（`PBI-09b-1`，含合併段落 id 允許「+」的修正）；結構頁可把段落對齊小節線（小幅移動自動、大幅移動先聽再決定，`PBI-09b-2a`）；根音頁大段、手機介紹、指型範圍改用工作譜小節換算的段落時間（`PBI-09b-2b`）；根音判斷以原曲秒數複製進工作譜（`PBI-09c-1`，根音資料庫與沿用紀錄不寫入）。舊歌要在新版開過一次才會寫入新欄位。證據見 [12-18 v2 驗證JSON](evaluation/cloud-update-2026-12-18-v2-pbi09a-09c1.json)。此前 **`2026-12-18-v1`（App `f560ff6`，程式同 `464e380`）已部署上線**：拍格改為獨立頁＋節拍器循環播放列（`PBI-07e`）；伺服器記住每首歌目前的工作譜、主頁開歌以伺服器為準（`PBI-09-0`，新表 `job_current_revisions` 第一次保存才建立）；根音頁自動跟隨和弦譜拍格重切分段、拍格欄唯讀，修正重切後保存誤判「回覆不符」，小節號與和弦譜一致（`PBI-07f`）。證據見 [12-18 驗證JSON](evaluation/cloud-update-2026-12-18-pbi07e-09-0-07f.json)。此前 **Sprint 5／6 新版 `2026-12-17-v1`（App `be1a42e`，程式同 `f2c3c27`）已部署上線**：和弦主頁上方常駐「拍格」（速度、每拍秒數、拍號、第一拍），可設定／敲拍／用「原曲＋拍子對聽」確認後套用（`PBI-07a`）；「預覽：和弦對齊小節」把機器和弦邊界吸附到小節頭／半小節／拍、手動和弦不動，小節依拍數畫寬度與拍刻度（`PBI-07b`）；每小節可直接寫歌詞（`PBI-08a`）與簡譜含拍長、即時拍數檢查（`PBI-08b`），存於歌詞工作頁、不改和弦譜、不做自動旋律辨識。證據見 [Sprint 5／6 驗證JSON](evaluation/cloud-update-2026-12-17-sprint5-6.json)。此前 **Sprint 4 切片 `PBI-01a` 新版 `2026-12-16-v1`（App `79b7762`，程式同 `5b732d4`）已部署上線**：練習頁可預覽整首「簡化為基本三和弦」候選、確認後一次採用並可一鍵復原，手動和弦保留；`simple` 規則修正為保留 dim／aug／sus 性質。證據見 [Sprint 4 PBI-01a 驗證JSON](evaluation/cloud-update-2026-12-16-sprint4-pbi01a.json)。此前 **Sprint 3 新版 `2026-12-13-v1`（App `fa9a48b`）已部署上線**：全曲低頻圖改下載 11,025 Hz 雙聲道衍生 WAV（`PBI-OPT-04`，正式站實測約原檔 23%）、換按法可選「只改這一次／目前段落／全曲同名同低音」並保護手動按法（`PBI-02`）、按法面板改為中文。Gateway 未變更（仍 `guitarscribe-00007-lkf`）。證據見 [Sprint 3 驗證JSON](evaluation/cloud-update-2026-12-13-sprint3.json)；跨 session 工作模式與 Sprint 0–2 紀錄請見 [Scrum 工作紀錄與接手手冊](scrum/SESSION_WORKLOG_AND_HANDOFF_2026-12-12.md)、[Scrum 待辦看板](scrum/PRODUCT_AND_SPRINT_BACKLOG.md)、[Sprint 2 驗證JSON](evaluation/cloud-update-2026-12-12-sprint2.json)、[Sprint 1 驗證JSON](evaluation/cloud-update-2026-12-10-sprint1.json)，以及 [11-23發布紀錄](Cloud_Update_2026-11-23.md)。

## 現用版本摘要

- app：`932cc04e121dfdda8fa2d1e0c3c78df6d3a5d17b`，`releases/2027-01-02-v1`（SHA256 `1ec1cf55bfc2471c7597d815964b625f6860007dd9250a63cc832150daa7b784`，2,132,118 bytes）。前版程式保留於 VM `/srv/guitarscribe/releases/2027-01-02-v1/previous`；無 schema 變更。備份：更新前 `20270102T022652Z`、更新後 `20270102T023248Z`。
- 以下為前一版（2027-01-01-v2）紀錄：
- app：`977012090cb40c1d68db82a7e7f6ea3ca46630f6`，`releases/2027-01-01-v2`（SHA256 `543de6065fa7030207640308ae5927faeaf1accb6354fe60ea6bfacca39c0c5c`，2,127,024 bytes；遠端 CI run `53130845902`）。前版 2027-01-01-v1 程式保留於 VM `/srv/guitarscribe/releases/2027-01-01-v2/previous`；無 schema 變更。
- 2027-01-01 v2 備份：更新前 `20270101T130626Z`、更新後 `20270101T131152Z`、停機前 `20270101T131535Z`。
- 以下為前一版（2027-01-01-v1）紀錄：
- app：`9b952fe6caf5ff525a48cfb5c0965572101cfb82`，`releases/2027-01-01-v1`（SHA256 `def76a706f14909c058fe69eaa82cebf37f8a7ae84666a7c851e2fb7e1b2a5b4`，2,115,010 bytes；遠端 CI run `53052401144`）。前版 2026-12-28-v1 程式保留於 VM `/srv/guitarscribe/releases/2027-01-01-v1/previous`。
- 2027-01-01 v1 備份：更新前 `20270101T000403Z`、更新後 `20270101T001145Z`、停機前 `20270101T001437Z`。
- 以下為前一版（2026-12-28-v1）紀錄：
- app：`d77ecd61a771d29db05722392558b69fb75c5bca`，`releases/2026-12-28-v1`（SHA256 `91e186f58e6c1dffe1c3e9b614cf447678aad4e1612e583d29448e8e92483d7c`，2,103,571 bytes；遠端 CI run `52171051549` 全綠）。前版 2026-12-27-v7 程式保留於 VM `/srv/guitarscribe/releases/2026-12-28-v1/previous`；無 schema 變更。
- 2026-12-28 v1 備份：更新前 `20261228T135836Z`、更新後 `20261228T140613Z`、停機前 `20261228T140849Z`。VM 已停，剩 66,768 秒。
- 以下為前一版（2026-12-27-v7）紀錄：
- app：`45e3635943ede1082312a0b56d95b612ea9f206b`，`releases/2026-12-27-v7`（SHA256 `4bbfc2263fd0098b4064a645edd8f12f9dea991b4658023cf9c48b563480e8f8`，2,102,468 bytes；遠端 CI run `52057395692` 全綠）。前版 2026-12-27-v2 程式保留於 VM `/srv/guitarscribe/releases/2026-12-27-v7/previous`；無 schema 變更。
- 2026-12-27 v7 備份：更新前 `20261227T052647Z`、更新後 `20261227T053138Z`、停機前 `20261227T053359Z`。VM 已停，剩 68,972 秒。
- 以下為前一版（2026-12-27-v2）紀錄：
- app：`0dcb83a2896ec0b82afcfe0158ab6c105a3abee1`，`releases/2026-12-27-v2`（SHA256 `c970e21daece40a3b39f4b464f77236f6f930cfb8f9e5d1c7feff0c8ca6b3a33`，2,101,175 bytes；遠端 CI run `52039635782` 全綠）。前版 2026-12-27-v1 程式保留於 VM `/srv/guitarscribe/releases/2026-12-27-v2/previous`；無 schema 變更。
- 2026-12-27 v2 備份：更新前 `20261227T020927Z`、更新後 `20261227T021456Z`、停機前 `20261227T021716Z`。VM 已停，剩 69,664 秒。
- 以下為前一版（2026-12-27-v1）紀錄：
- app：`087209ee054fa9623eb717f2928d5f2f7e667374`，`releases/2026-12-27-v1`（SHA256 `2f009ede46c2dc0ca2019e00a4dcf6a2e1d228635c027dc9f4d28912f549f47c`，2,099,067 bytes；遠端 CI run `52030712567` 全綠）。前版 2026-12-26-v5 程式保留於 VM `/srv/guitarscribe/releases/2026-12-27-v1/previous`；無 schema 變更。
- 2026-12-27 v1 備份：更新前 `20261227T004648Z`、更新後 `20261227T005200Z`、停機前 `20261227T005440Z`。VM 已停，剩 70,383 秒。
- 以下為前一版（2026-12-26-v5）紀錄：
- app：`229934e3a3efb4aa9a6283cfbb62fda08c42a2d4`，`releases/2026-12-26-v5`（SHA256 `143e6dfe5afbed396e38ef56c7c34fb40573480492653ed95084f9993ff401bf`，2,097,140 bytes；遠端 CI run `51948799528` 全綠）。前版 2026-12-26-v4 程式保留於 VM `/srv/guitarscribe/releases/2026-12-26-v5/previous`；無 schema 變更。
- 2026-12-26 v4 備份：更新前 `20261226T105746Z`、更新後 `20261226T110740Z`、停機前 `20261226T111546Z`。VM 已停，剩 74,991 秒。備份期間 IAP SSH 會斷線，備份仍會在主機跑完；更新改在主機上脫離 SSH 執行。
- 以下為前一版（2026-12-26-v1）紀錄：
- app：`2300ec742d69caf55e6f9da18d43bd7aa489e29b`，`releases/2026-12-26-v1`（SHA256 `de3bf0e6bdc028700af9971faf38f00fa254931d8198173f9f565e1e158e1386`，2,093,926 bytes；遠端 CI run `51929128878` 全綠）。前版 2026-12-24-v6 程式保留於 VM `/srv/guitarscribe/releases/2026-12-26-v1/previous`；無 schema 變更。
- 2026-12-26 v1 備份：更新前 `20261226T095922Z`、更新後 `20261226T100440Z`、停機前 `20261226T100721Z`。VM 已停，剩 76,333 秒。
- 以下為前一版（2026-12-24-v6）紀錄：
- app：`06041edeb995c268bda1c904d7dda057d9900e78`，`releases/2026-12-24-v6`（SHA256 `6516290c3205be5a8292346ca327960182072b54392282eb8608a899ad487b7b`，2,092,592 bytes；遠端 CI run `51579123962` 全綠）。前版 2026-12-24-v5 程式保留於 VM `/srv/guitarscribe/releases/2026-12-24-v6/previous`；無 schema 變更。
- 2026-12-24 v6 備份：更新前 `20261224T121334Z`、更新後 `20261224T121834Z`、停機前 `20261224T122053Z`。VM 已停，剩 76,298 秒。
- 以下為前一版（2026-12-24-v5）紀錄：
- app：`b44c8c0a98ef13d41b33d87a60fb560a607bc5f4`，`releases/2026-12-24-v5`（SHA256 `a364992180afaca58b6aec1f1224e5f46a86c33cf44112e9f54d91bd1cca1f47`，2,091,184 bytes；遠端 CI run `51571786417` 全綠；v4 因 CI 失敗未部署）。前版 2026-12-24-v3 程式保留於 VM `/srv/guitarscribe/releases/2026-12-24-v5/previous`；無 schema 變更。
- 2026-12-24 v5 備份：更新前 `20261224T112713Z`、更新後 `20261224T113239Z`、停機前 `20261224T113502Z`。VM 已停，剩 78,062 秒。
- 以下為前一版（2026-12-24-v3）紀錄：
- app：`1f22872f1f3ecfb4eebc34c3d78c3630453637ce`，`releases/2026-12-24-v3`（SHA256 `9641598b001a888b701803f76772e31a935c7c73bf932b3738da9c5b3253d80c`，2,086,406 bytes；遠端 CI run `51563262046` 全綠）。前版 2026-12-24-v2 程式保留於 VM `/srv/guitarscribe/releases/2026-12-24-v3/previous`；無 schema 變更。
- 2026-12-24 v3 備份：更新前 `20261224T104119Z`、更新後 `20261224T104621Z`、停機前 `20261224T104838Z`。VM 已停，剩 78,814 秒。
- 以下為前一版（2026-12-24-v2）紀錄：
- app：`7380e64c15fbe98b6d71412440e705e2c2df9cef`，`releases/2026-12-24-v2`（SHA256 `37de1340565c2933ad90a1187eec8f199cad8573b21111a8b6e1cd1b21505815`，2,084,055 bytes；遠端 CI run `51463198610` 全綠；前一輪 `51460165554` 因測試把 -0 與 0 視為不同而失敗，未部署）。前版 2026-12-22-v4 程式保留於 VM `/srv/guitarscribe/releases/2026-12-24-v2/previous`；無 schema 變更。
- 2026-12-24 v2 備份：更新前 `20261223T234809Z`、更新後 `20261223T235257Z`、停機前 `20261223T235509Z`。VM 已停，剩 79,511 秒。
- 以下為前一版（2026-12-22-v4）紀錄：
- app：`8a142760760bc5208487a6b9321714be636af513`，`releases/2026-12-22-v4`（SHA256 `292c1cb2379c72bc1b26931165ac3ffd3a5a0be392d8aaf9567468c7509050b7`，2,083,368 bytes；遠端 CI run `51079178949` 全綠）。前版 2026-12-22-v3 程式保留於 VM `/srv/guitarscribe/releases/2026-12-22-v4/previous`；無 schema 變更。
- 2026-12-22 v4 備份：更新前 `20261222T143721Z`、更新後 `20261222T144222Z`、停機前 `20261222T144450Z`。VM 已停，剩 81,873 秒。
- 以下為前一版（2026-12-22-v3）紀錄：
- app：`e7bac4e3cddca58456b8df8b90f4b60237d832f9`，`releases/2026-12-22-v3`（SHA256 `2e528583d45fb489856cd119632d1787f6b22a209baa03dc7f2a074f6b8b3b1f`，2,081,641 bytes；遠端 CI run `51071924266` 全綠）。前版 2026-12-22-v2 程式保留於 VM `/srv/guitarscribe/releases/2026-12-22-v3/previous`；無 schema 變更。
- 2026-12-22 v3 備份：更新前 `20261222T135941Z`、更新後 `20261222T140337Z`、停機前 `20261222T140451Z`。VM 已停，剩 82,591 秒。
- 以下為前一版（2026-12-22-v2）紀錄：
- app：`c26d388cfa78ae1e6f32ce0456ed0a5a200e3e9e`，`releases/2026-12-22-v2`（SHA256 `2d8fd94ca2ff6b37b36b54d385f3b47d238bbcfbf7f6a4cb56c12cfb3023630a`，2,080,731 bytes；遠端 CI run `51062536686` 全綠）。前版 2026-12-22-v1 程式保留於 VM `/srv/guitarscribe/releases/2026-12-22-v2/previous`；無 schema 變更。
- 2026-12-22 v2 備份：更新前 `20261222T131136Z`、更新後 `20261222T131624Z`、停機前 `20261222T131836Z`。VM 已停，剩 83,126 秒。
- 以下為前一版（2026-12-22-v1）紀錄：
- app：`8f32eee934d7fc636a7efa7f0a0727741d95574c`，`releases/2026-12-22-v1`（SHA256 `6619fdf2d038fffd42c65e066ac4ae60c719b8347f7faf7e8a6f97f904c8c0e1`，2,077,852 bytes；遠端 CI run `51051773708` 全綠）。前版 2026-12-21-v1（`3e857ca`）程式保留於 VM `/srv/guitarscribe/releases/2026-12-22-v1/previous`；無 schema 變更。
- 2026-12-22 v1 備份：更新前 `20261222T121950Z`、更新後 `20261222T122412Z`、停機前 `20261222T122629Z`。VM 已停，剩 85,113 秒。
- 以下為前一版（2026-12-21-v1）紀錄：
- app：`3e857caa807cd467d076c7ce192cd9bf364d4fbb`，`releases/2026-12-21-v1`（SHA256 `e6f63695a579e1e351a782695da8318af09b6e0bfa7020ffb9fe9b7951d20bad`，2,074,696 bytes；遠端 CI run `50802015241`（10d）、`50805767944`（08c）全綠）。前版 2026-12-20-v2（`c738d5d`）程式保留於 VM `/srv/guitarscribe/releases/2026-12-21-v1/previous`；無 schema 變更。
- 2026-12-19 v2 備份：更新前 `20261219T142147Z`（175檔，generation `1797690270437285`，SHA256 `79e6ee30…`，含 PO 12-19 練習修改）；更新後 `20261219T142652Z`（generation `1797690516642186`，SHA256 `1ddc0618…`）；停機前（新 prepare-stop）`20261219T142843Z`。VM 已停，帳本 56,894 秒已用／剩 87,106 秒。
- 以下為前一版（v1）紀錄：
- app：`1496b3e5a4f533c7895b7e4ab612c3ccd6db80e7`，`releases/2026-12-19-v1`（SHA256 `6be15e21706e46e3adf2cb8ca7419e0b8c0189be2441a8d599e655ab0022f841`，2,066,111 bytes；遠端 CI run `50353193519` 全綠）。前版 `releases/2026-12-18-v2`／`98db53f` 保留在 VM `/srv/guitarscribe/releases/2026-12-19-v1/previous`；本版無 schema 變更。
- 2026-12-19 v1 備份：更新前 `20261218T233024Z`（175檔，generation `1797636816765039`，SHA256 `ef1bd7a4…`）；更新後 `20261218T233604Z`（generation `1797637068500494`，SHA256 `c938160d…`）；停機前 `20261218T233817Z`（generation `1797637163253933`，SHA256 `fe91ab4d…`）。VM 已停機，額度已用 53,820 秒、剩 90,180 秒。
- 以下為前一版（v2）紀錄，供回退查核：
- app：`98db53ffa35affec89b5aeef3146287bd0865e7a`，`releases/2026-12-18-v2`（SHA256 `aca15db9fb344aa361efb3dce2b38d9d0ca8ad257253a3f76acf91d92b4842da`，2,060,399 bytes；遠端 CI run `50290123588` 全綠）。文件提交可能較新，不能把文件HEAD誤當線上app commit。
- 前版 app：`releases/2026-12-18-v1`／`f560ff6`，程式與manifest保留在VM `/srv/guitarscribe/releases/2026-12-18-v2/previous`。注意：回退到前版後，前版保存工作譜時會丟掉它不認得的新欄位（`bar_notes`／`sections`／`roots` 等；原歌詞工作頁、結構、根音資料仍在，重新部署新版開歌會再同步）。
- 低頻衍生 WAV 快取在 VM `/tmp/guitarscribe-spectrum-audio`（work 之外、不進備份、LRU 12 份；可由環境變數 `GUITARSCRIBE_SPECTRUM_CACHE_DIR` 改，工具拒絕位於 work 內的路徑）。
- Cloud Run Gateway：`guitarscribe-00007-lkf`，image `asia-east1-docker.pkg.dev/hanana-491223/guitarscribe/gateway@sha256:e06df1e9e427e2673847dcae4e6554fc4333c6d7ab47ad31720b3225b7874aab`（前版 digest `sha256:fed46c46...` 保留），記憶體 `1Gi`、64 KiB 串流區塊背壓保護；單一 VM 範圍之 `roles/guitarscribeWake` 已補上 `compute.instances.stop`，支援受 Origin + 簽章 CSRF 保護之 `POST /cloud/stop`（先由 VM `/backend/cloud/prepare-stop` 確認無分析並完成不可變備份，再優雅關機退還未用預留秒數）。
- 26首歌、6份DB及163個原檔（共169備份檔）100%保持；新增之 `studio-sync.sqlite3` 採惰性建表（使用者首次執行跨層同步才建立），既有無同步歌曲零新增空檔。
- 最近實證備份：2026-12-18 v2 更新前 `20261218T121330Z`（175檔，generation `1797596187065039`，manifest SHA256 `22b90a7ab1f061b8ec7dc68855be5b6c0a09ec959c955c013e749c08c0879b08`）；更新後 `20261218T121757Z`（generation `1797596385836788`）；停機前 `POST /cloud/stop` 自動備份 `backups/manifests/20261218T122014Z-8f58c7da84bf4b29bf64856e8e19a0e3.json`（generation `1797596476204043`）。2026-12-18 查核：VM `stopped`、`can_wake=true`，31天滾動帳本使用 `52,278` 秒／剩 `91,722` 秒；`GUITARSCRIBE_KEEP_SONGS=true` 已由執行中程式確認。
- 前次備份：2026-12-18 v1 更新前 `20261218T080941Z`（175檔，generation `1797581586246900`，manifest SHA256 `4416ff1e6651a89d3e243e4db7074f2236e49778d3c0c41a5cc9cc9caaa330ae`）；更新後 `20261218T081429Z`（generation `1797581776395141`）；停機前 `POST /cloud/stop` 自動備份 `backups/manifests/20261218T081626Z-19b07318a87549f59199d0d2fcfc4e8e.json`（generation `1797581848335221`）。2026-12-18 查核：VM `stopped`、`can_wake=true`，31天滾動帳本使用 `51,584` 秒／剩 `92,416` 秒。
- 較早備份：2026-12-17 更新前 `20261217T103115Z`（175檔，generation `1797503672436735`，manifest SHA256 `6f8941267f958075c6de2621450d4a16d171fb512874de34ac6222a9dd4181ea`）；停機前 `POST /cloud/stop` 自動備份 `backups/manifests/20261217T103816Z-0c78801651b540878cf3a2176dd753b6.json`（generation `1797503977490081`）。2026-12-17 查核：VM `TERMINATED`、`state=stopped`、`can_wake=true`；本次維護約 721 秒，31天滾動帳本使用 `50,205` 秒／剩 `93,795` 秒（當次歷史狀態，不是費用帳單）。歌曲清單 27 首。
- 較早備份：2026-12-16 更新前 `20261216T110737Z`（169檔，generation `1797419381018730`，manifest SHA256 `1b8c90725548a05beb7d887061a2592ad7e365cbd23c604d74b66bd01d34fd1a`）；停機前 `POST /cloud/stop` 自動備份 `backups/manifests/20261216T111127Z-093e07de5c794a1184adf05afaf8b62c.json`（generation `1797419546885853`）。
- 2026-12-16 `11:13Z` 查核：VM `TERMINATED`、`state=stopped`、`can_wake=true`；本次維護使用約 682 秒，31天滾動帳本使用 `47,249` 秒／剩 `96,751` 秒；為當次歷史狀態，不是費用帳單。
- Sprint 2 實跑測試與線上驗證：遠端 GitHub Actions CI `4898416`（`cloud-gateway` 123項0 skip、`backend` 1,492項、`frontend` 全套建置與 E2E）全綠；正式雲端唯讀實測 `/chord-practice` 快取後延遲由 `1229.7 ms` 降至 `75.6 ms`、`/backend/cloud/library` 由 `301.4 ms` 降至 `53.9 ms`；隔離所有權 fixture 實測 `POST /studio-sync`（前後段落交界連動＋主工作譜 revision 投影＋Undo）`143.7 ms` 通過並完整清除還原 6 份正式 DB 雜湊；`POST /cloud/stop` 自動完成備份與關機結算。長測基準仍見11-23 [持續操作紀錄](evaluation/practice-soak-2026-11-23.json)。

## 先掌握產品與工作狀態

產品是個人抓歌練習工具：選歌 → 整理前奏／主歌／副歌等大段 → 鎖定一段 → 看低頻、聽原曲、記根音／和弦 → 比較並沿用重複段。使用者已確認此方向可用，平時沒有很多測試時間。預設低頻回聽不加入人工和弦或根音聲音；明確開啟的理論參考聲是另一操作。

- 當前排序及舊清單對照：[總盤點](Backlog_Review_2026-11-23.md)。原137個未勾選條目有逐行索引，不等於137個產品缺口。
- 上一輪已發布功能：[11-21故事](Remaining_Stories_2026-11-21.md)、[11-21發布證據](Cloud_Update_2026-11-21.md)。
- 最新操作：[根音／圖上A–B](Root_Visual_Practice_User_Guide_2026-11-14.md)、[結構整理](Song_Structure_User_Guide_2026-11-17.md)、[鎖定段落與和弦沿用](Section_Chord_Practice_2026-11-17.md)、[調性／組成音工具](Learning_Practice_2026-11-21.md)。
- 本輪操作：[中斷分析恢復與和弦級數](Recovery_and_Degrees_2026-11-23.md)。發布是否完成看本文件版本摘要，操作文件不代替部署證據。
- 不重啟自動辨識主旋律（人工以簡譜在小節內輸入旋律已於 2026-12-17 由 PO 納入，見 `PBI-08`）、不強推新模型、不要求重新驗已接受片段。個人使用、原介面介紹；不擴大成公開分享或多帳號。
- 工程驗證不能代替獨立音樂標註、實體手機與實際帳單；剩餘項要分清未完成工程、待外部證據與已停止方向。

## 五分鐘接手

在 Git 根目錄執行，所有路徑除另註外相對根目錄：

```sh
git status --short
git log -6 --oneline
cat guitarscribe/infra/on_demand/deployment.json
python3 skills/guitarscribe-autopilot/scripts/cloud_status.py --repo "$PWD"
```

狀態工具只讀，不開 VM。11-23 本輪首次查核是入口 Ready、匿名401／登入200、VM TERMINATED、can_wake=true，屬正常休息；這是歷史檢查，不保證未來仍相同。工具會查備份清單，但清單存在不等於已驗證可還原。

不要列印 `access.json`、token或完整環境。若缺登入或權限，先記錄哪一步不能查；不要重建資源、重設帳密或拿初始快照覆蓋現況。

工作樹可能有使用者私人素材、舊顧問筆記及 `.tsbuildinfo` 修改。只提交本次檔案；不可 `git add .`、清理全部未追蹤檔或用 reset 覆蓋他人工作。

本輪查詢其他Codex session的工具連線失敗，因此沒有宣稱已通知 `programmer-session`。本輪程式與文件均以明確檔案清單提交；後續若恢復並行協作，先協調檔案所有權，部署仍由單一session負責。

## 服務與資料位置

| 項目 | 位置／識別 |
| --- | --- |
| 固定入口 | 見 [deployment.json](../infra/on_demand/deployment.json) 的 `url` |
| GCP | `hanana-491223`／324350766154，asia-east1，asia-east1-b |
| Cloud Run／VM | `guitarscribe`／`guitarscribe-personal`，e2-standard-2，40 GiB持久磁碟 |
| 最新人工稿 | **VM `/srv/guitarscribe/work`**；本機output是獨立舊副本，沒有雙向同步 |
| 現用程式／網頁 | `/srv/guitarscribe/app`、`/srv/guitarscribe/site` |
| 現用版本證據 | `/srv/guitarscribe/app-release-manifest.json`；初始`release-manifest.json`不是現用app版本 |
| runtime | `/srv/guitarscribe/runtime`、`environment`、`protocol.json`；一般app更新保留 |
| 私人桶 | `hanana-491223-guitarscribe-private`；`releases/`程式、`backups/`資料、`control/usage.json`時數帳本 |
| 備份狀態 | `/srv/guitarscribe/maintenance/backup-status.json`，API `/backend/cloud/maintenance` |
| 本機授權檔 | `guitarscribe/output/cloud-control/access.json`及`ssh`；未進Git，不可輸出內容 |
| VM授權／Secret | `/srv/guitarscribe/access.json`／Secret Manager `guitarscribe-access` |

同專案還有其他服務，不能套用全專案刪除／停機。每次會話最多2小時、31天40小時；NT$300是費用目標而非帳單硬上限，磁碟等仍計費。入口休息時使用網頁「啟動工作室」；不要用Console直接開機繞過帳本。新版分析至少需剩30分鐘，本輪重試入口也受同一護欄。

## 維護與故障處置

完整規則：[skill雲端維護](../../skills/guitarscribe-autopilot/references/cloud-operations.md)。基礎架構與備份操作：[個人雲端手冊](Google_Cloud_Personal_2026-11-20.md)、[備份狀態](Cloud_Maintenance_2026-11-21.md)。

VM已運行時可用IAP：

```sh
gcloud compute ssh guitarscribe-personal --project=hanana-491223 --zone=asia-east1-b --tunnel-through-iap
```

應用是 `guitarscribe` **使用者服務** `guitarscribe.service`；不是root的system unit。先 `id -u guitarscribe`，再設對應`XDG_RUNTIME_DIR=/run/user/<uid>`與user bus，由該使用者查`systemctl --user`／journal。系統單元是`guitarscribe-backup.service/.timer`、`guitarscribe-idle.service/.timer`。

| 現象 | 首先核對 | 避免的錯誤處置 |
| --- | --- | --- |
| 401 | 是否尚未登入／憑證可用 | 不視為API壞掉、不關閉認證 |
| stopped且可喚醒 | 正常休息，依網頁啟動 | 不重部署或重新匯歌 |
| preparing持續 | VM狀態、user service、health、磁碟、journal | 不重送多次wake |
| 保存409 | 來源、版本或段落邊界變動；保留瀏覽器草稿 | 不強制覆蓋另一頁新進度 |
| 備份failed／interrupted | 最近成功、timer／journal、空間、active analysis | 不把舊成功manifest當本輪成功 |
| 新YouTube下載拒絕 | 來源機器人驗證，改用有權分析的音檔 | 不反覆換代理／cookie規避 |
| 中斷上傳分析 | failed/cancelled且保留原音檔時按重新分析 | 不是從stage斷點續算；舊歌不會被覆蓋 |
| 測試逾時 | 追蹤request與UI保存狀態、本機RAM／其他建置負載 | 不直接放寬斷言宣稱通過 |

## 日常維護與儲存基準

每次接手先做只讀狀態查核；每次發布前後做備份與版本／人工稿核對；需要檢查容量或帳務時再讀相應資料，不為例行查核開啟VM。這是接手流程，不是已設定的代理排程。

11-23 21:48台北，私人桶backups共1,282,941,367 bytes，releases共4,272,649,990 bytes；正式驗證期間VM可用31,347,773,440 bytes、disk_low=false。12-11經PO授權執行 `PBI-OPT-03`：確認VM `guitarscribe-release` 指向 `releases/2026-11-20-v3` 後，移除未引用之重複初始包 `releases/2026-11-20-v2/*`（釋放2,133,297,986 bytes），私人桶backups為1,623,673,527 bytes、releases降至2,141,365,255 bytes（總桶容量降至3.76 GB），並為Artifact Registry `guitarscribe` 套用保留最新3版（及刪除逾7天被取代舊版）之cleanup policy。這是一次基準，不是容量承諾。狀態API低於3 GiB會標記disk_low；先查新增來源、模型／包、備份暫存及未完成還原，保留使用者稿和可用回退證據。

```sh
gcloud storage du --summarize \
  gs://hanana-491223-guitarscribe-private/backups/ \
  gs://hanana-491223-guitarscribe-private/releases/ \
  --project=hanana-491223
```

上述命令只列儲存量，不讀音訊內容、不啟動VM。備份依SHA去重，SQLite版本仍會增加新blob；目前沒有新增自動刪除政策。容量持續增加時先提出具體保留範圍並保存可還原證據，不直接刪除舊備份／初始runtime或用通配符清空output。

## 實際費用的查核界線

11-23已只讀確認專案啟用計費並連結帳務帳號；列出本專案可存取的BigQuery datasets沒有回傳任何資料集，因此沒有取得可查詢的billing export。這不代表帳號其他專案沒有匯出，也不代表本月費用為零。未為查核開啟服務、建立匯出或改預算。

接手可先從Cloud Billing既有報表按專案、服務／SKU及可用資源欄位核對，必須把同專案其他服務區分開。若只有整個專案總額，標明它不是GuitarScribe單獨費用；沒有明細就保留未知。`cloud_status.py` 的運行帳本不是帳單，不能乘一個假定價格就回報實際台幣花費。未來若需要設billing export或調整資源，再依使用者當時授權、成本與資料範圍決定，不由日常狀態查詢自動設定。

## 資料契約與本輪變更

- jobs metadata 在 `work/jobs/jobs.sqlite3`，每個job的音訊／診斷在`work/jobs/<id>`。人工結構、根音、和弦、學習筆記各有獨立來源指紋與版本檢查，不能拿新分析直接重建它們。
- 重新分析只接受failed/cancelled的本機上傳來源。`POST /api/v1/jobs/<id>/retry`建立新job，從保留原音檔**從頭執行**，保留分析選項、標題；不複製或覆寫人工稿。缺檔與YouTube拒絕不假裝可恢復。
- `retry_of`記來源；`can_retry`是當下能力提示。`job_retries(parent_id PRIMARY KEY, child_id)`將一次重試持久去重：回覆丟失／重複點選返回同一child；child再失敗時，從child明確重試。
- 新表是向後相容的附加schema，不改既有jobs rows。**發布前後不能只要求整個SQLite dump hash相同**：核對既有tables/rows不變，新增表允許且應為空；回退程式不刪表、不還原舊DB。完成過重試後，備份須包含新表和新job音檔。
- task取消前可能尚未進入coroutine，回收由完成callback涵蓋；只有取得semaphore者釋放它。CPU thread無法強殺，重複取消也需等到結束再清來源及釋放容量。
- 上傳大小檢查最多讀limit+1 bytes；舊同步入口先驗大小才建暫存檔，避免超限漏清理。
- 相對級數只讀個人主音／調式假設和已填和弦，不寫資料、不自動判斷調性。小調採同主音大音階參照，局部假設不延伸到其範圍外；來源／版本不符時停止換算。
- Capo建議API新增選填 `preferred_fret`，回傳完整覆蓋數、換把／把位成本與逐和弦 `voicing_plan`。非標準調弦拒絕；不完整root-note備用品不算完整和弦。計算移至worker，原稿只讀；明確採用後先核對所選指型仍存在，再用既有revision／Undo流程更新編曲，原發聲和弦與獨立練習稿保留。這是工程啟發式，不是人體工學或音樂真值。

## 開發與驗證

目前可用Python：`~/.cache/guitarscribe-runtime/bin/python`。本機`guitarscribe/.venv`與`.tooling-venv`未必有FastAPI；不要看到venv便當完整runtime。其他主機依backend `pyproject.toml`與CI安裝隔離環境；不要把登入憑證／runtime私檔打包成skill。

本輪環境核對：本機Python 3.12.3／Node 24.14.0；CI後端Docker及瀏覽器fixture是Python 3.11、Node 20，infra job是Python 3.12。雲端app包目標為Ubuntu 24.04 x86_64／CPython 3.12，主runtime在 `/srv/guitarscribe/runtime/main`、結構模型在獨立 `runtime/structure`；模型／原生插件清單由既有protocol與初始安裝紀錄管理。CI不是雲端的完整映像；一般改版只更新app，不順便升級Python、模型或原生依賴。

本輪5個後端warnings主要來自TestClient／audio解碼／pkg_resources的依賴棄用通知；另有pytest-asyncio loop scope提示。沒有把warning改成skip或放寬斷言。未來升級依賴時以相同音訊／事件及API契約重驗，不只以pip安裝成功判斷相容。

### 找到要修的程式

下表路徑分別相對 `guitarscribe/backend/app`、`guitarscribe/frontend/src`；配套測試在backend/tests與frontend/e2e，先用同名模組／功能搜尋。

| 功能 | 後端入口 | 前端入口 |
| --- | --- | --- |
| 上傳、進度、取消／重試 | `api.py`、`services/jobs.py`、`analyzers/worker.py`、`core/pipeline.py` | `App.tsx`、`AnalysisProgress.tsx` |
| 歌曲結構與候選工作 | `song_structure_api.py`、`services/song_structure.py`、`services/structure_analysis_jobs.py` | `SongStructurePage.tsx`、`StructureAnalysisPanel.tsx`、`useSongStructure.ts` |
| 根音／低頻與沿用 | `root_practice_api.py`、`services/root_practice.py` | `RootPractice.tsx`、`RootSpectrogram.tsx`、`spectrumAudioLoader.ts`、`useRootPractice.ts` |
| 鎖定段落、完整和弦及沿用 | `chord_practice_api.py`、`services/chord_practice.py` | `SectionChordPractice.tsx`、`useChordPractice.ts`、`ChordReusePanel.tsx` |
| 頻譜和弦／小節邊界與全工作室同步 | `studio_sync_api.py`、`services/studio_sync.py` | `SpectrogramChordBarEditor.tsx`、`studioHarmonyTiming.ts`、`RootSpectrogram.tsx`、`App.tsx` |
| 主音／調式、級數與組成音 | `learning_practice_api.py`、`services/learning_practice.py` | `TonalHypothesisPanel.tsx`、`ChordDegreeView.tsx`、`chordTheory.ts` |
| Capo、轉調及指型 | `services/capo.py`及`api.py`相關route | `CapoAdvice.tsx`、`ChordFingerings.tsx`、`App.tsx`的retuneScore |
| 個人雲端、備份、發布 | `guitarscribe/infra/on_demand`（相對repo） | 同目錄的gateway／toolbar；不從舊ngrok腳本部署 |

`root-practice.sqlite3`、`song-structure.sqlite3`、`chord-practice.sqlite3`、`learning-practice.sqlite3`各有獨立版本及來源契約；更改某層不應直接改另一層的資料。（PO 2026-12-18 願景修訂：樂譜內容以工作譜為唯一來源，其他層依 backlog `PBI-09` 逐步改為工作譜的編輯視角；搬遷時保留舊資料為備份。）原Score revision與這些練習稿也不能互相當替代來源。

```sh
# 在 guitarscribe/backend
~/.cache/guitarscribe-runtime/bin/python -m pytest tests/test_jobs.py tests/test_job_retry.py tests/test_analysis_worker.py tests/test_api.py -q
# 完整後端
~/.cache/guitarscribe-runtime/bin/python -m pytest tests -q

# 在 guitarscribe/frontend
npm ci
npm run build
GUITARSCRIBE_TEST_PYTHON=~/.cache/guitarscribe-runtime/bin/python npx playwright test --config playwright.recovery.config.ts
GUITARSCRIBE_TEST_PYTHON=~/.cache/guitarscribe-runtime/bin/python npx playwright test --config playwright.ci.config.ts
npx playwright test --config playwright.webkit.config.ts
GUITARSCRIBE_TEST_PYTHON=~/.cache/guitarscribe-runtime/bin/python GUITARSCRIBE_TEST_BROWSER=webkit npx playwright test --config playwright.learning.config.ts

# 在 guitarscribe/infra/on_demand，使用裝好 requirements.txt 的隔離環境
python -m pytest -q
```

CI `.github/workflows/ci.yml`是完整環境的依據。缺Hypercorn／google-api-core時本機infra會skip四項，不能宣稱全通過；遠端CI須補齊。建置／完整後端與長時間瀏覽器測試不要同時擠在這台8 GiB主機上，以免把負載造成的延遲誤判；保留失敗trace而非只留下最後成功。

長時間測試是opt-in，使用合成音及臨時SQLite，從不讀正式歌；fixture啟動時複製dist保持測試版本穩定：

```sh
GUITARSCRIBE_TEST_PYTHON=~/.cache/guitarscribe-runtime/bin/python GUITARSCRIBE_SOAK_MS=7200000 npx playwright test --config playwright.soak.config.ts --reporter=line,json
```

此測試會反覆編輯、保存、原曲播放、pagehide暫停與重開；不能據此宣稱所有真實歌曲、手機Safari或長期記憶體無洩漏。實體手機與音樂品質證據分開。

## 發布、備份與回退

逐步命令與可重用更新工具見 [程式發布操作手冊](APP_RELEASE_RUNBOOK.md)。`apply_app_release.py` 已覆蓋身份／SHA／tar檢查、只交換程式、資料核對與失敗回退；`release_workspace.py` 是只讀證據工具，拒絕原稿變更並只接受明確允許的空retry表。工具與測試在Git內，不依賴output裡的一次性腳本。

1. 確認當前commit／工作樹，跑適當測試並確認遠端CI。僅提交所屬檔案；程式與文件可分段提交。
2. 使用`prepare_release.py --app-only`從**已提交HEAD**清潔建置，產生新的輸出目錄；manifest必須為`release_kind=app_only`，只有app包，核對commit與SHA。不搬本機work、不發布整個public/listening。
3. 透過正常入口喚醒（若已有人使用，先核對時段）；IAP查看最近activity、queued/running分析、結構分析、root-candidate lock與backup service。使用者活動／分析變動便延後中斷，繼續本機工作。
4. 更新前做完整備份，等待`status=complete`的manifest，保存object名／generation／SHA。舊manifest清單不取代此步。還原演練只到不存在的新目錄，核對SHA、SQLite integrity與資料；不覆蓋線上work。
5. app包上傳私人桶新release路徑，再於VM驗SHA與tar路徑（僅app/site、不得symlink／絕對／`..`）。stage到新目錄，保留舊app/site。切換前再次確認activity與分析未改變。
6. 暫停backup timer，停止應用user service，僅交換app/site，啟動服務。KEEP_SONGS=true、既有runtime／environment／protocol／work保留；30秒健康檢查失敗便退回舊程式。必須恢復backup timer。
7. 驗證匿名401／登入成功、歌曲清單、原音訊Range、至少一首正式歌唯讀、版本／草稿保護。資料比較以既有table rows與檔案為準，記錄預期schema新增；寫入只用所有權marker的臨時fixture。
8. 更新`app-release-manifest.json`與repo `deployment.json`，記錄實際部署app commit、包SHA、前版保留路徑、CI和備份。正式工作不能被本機快照回灌。
9. 完成驗證後，確認沒有使用者活動或分析，可直接由已認證入口取得 `/cloud/csrf` 並呼叫 `POST /cloud/stop`（自動於VM完成停機前不可變備份再優雅關機），或完成手動備份後經IAP執行 `sudo systemctl poweroff`，再由 `/cloud/status` 核對停止及帳本結算。使用者日常練習結束可按頁面上方「備份並休息」立即關機，關閉分頁或無互動時亦由閒置規則自動休息。不要刪磁碟來省錢。

**回退**：核對當下工作安全窗口，停止user service，把目前app/site移到保留目錄，再把本次release的`previous/app`、`previous/site`移回並啟動；只退程式，保留work和新schema。核對health、版本、原稿與backup timer後更新deployment紀錄。不可用初始personal-work.tar.gz回復人工進度。

上面是操作順序，不是允許無條件停機。若有使用者正在操作、分析或備份，先保護現況。完整資源名稱、帳本／CSRF入口與service細節見skill維護參考。

## 接手完成的判準

下一個 session 應能回答：線上是哪個app版本、服務是正常休息還是故障、最近可驗證備份是哪份、雲端人工稿在哪裡、哪些測試實跑／未跑、哪些功能尚未完成、現在下一個可執行項目是什麼。

當次收尾需更新本文件的版本摘要、總盤點R1–R9、Next_Decision／Autonomous_Development最新入口與驗證JSON；不能只留下聊天說「完成」。skill本身不是背景排程器，session結束後不會自行工作。

## 尚未完成的工程與後續切入點

這些是舊規劃的真實剩餘項，不因本輪R1–R9交付而自動完成，也不是都卡在人耳。逐項原始索引及處置依據見 [137條盤點](evaluation/backlog-inventory-2026-11-23.json)。

| 優先 | 後續項目 | 開始前固定的契約／首批測試 |
| --- | --- | --- |
| 1 | 完整stage快取與拍點／和弦單層重算 | 來源音訊SHA、裁切、engine/model版本、參數共同決定cache key；缺檔／損毀／參數變更必須miss。取消不得留下可用但未完成的cache。新候選存新分支，不覆寫原分析或人工稿；不重新啟用旋律。 |
| 2 | 指型套用範圍 | 明示單次／所選段／相同和弦範圍及影響數；先測重複名稱但不同低音、手動指型、來源變更、Undo／重開。現有單次及全曲最佳化不等於完整範圍選擇。 |
| 3 | 全層TempoMap與有限漂移 | 先明定單一版本／秒數契約，再測pickup、不完整小節、局部anchors、短和弦、跨變速、裁切與各匯出。現用手動拍格／受保護恢復保留，不一次替換全部時間層。 |
| 4 | 通用錯誤標註／資源baseline | 標記錯誤類別、錄音範圍、原始版本與人工意圖；標記不是核准參考。記CPU/RAM與各stage耗時需固定環境，不能由這次CI秒數推估真歌分析ETA。 |
| 5 | 次要閱譜擴充 | 全曲虛擬化、完整Nashville格式、錄音驅動刷奏型等仍未全做；目前已可用的選段級數與手動模板保留。 |

Q1代表性歌曲的獨立標註、Q2實體手機Safari／真實網路、實際月帳單屬外部證據；與上述工程分開。自動辨識旋律、多人公開分享、ASR、演奏評分與PDF擴充維持停止／未納入範圍。

接手提示可直接使用：「請啟用 `$guitarscribe-scrum-team` 技能，先讀 `guitarscribe/docs/MAINTENANCE_HANDOFF.md`、`guitarscribe/docs/scrum/SESSION_WORKLOG_AND_HANDOFF_2026-12-12.md` 與 `guitarscribe/docs/scrum/PRODUCT_AND_SPRINT_BACKLOG.md`，核對 Git、雲端版本與備份，再與我對齊下一個 Sprint 或依授權持續推進。保留雲端人工稿，嚴守 SOLID 與 TDD。」

## 換電腦或 session 的必要條件

Git內保存程式、故事、手冊與 `skills/guitarscribe-autopilot`；根目錄 `AGENTS.md` 也會引導支援該格式的開發代理先讀本文件。目前本機的skill安裝是指向它的連結。接手者需要能讀這個repo，並在可執行工具的環境讀取SKILL.md。只有相同帳號登入並不表示每個客戶端都已安裝本機skill或擁有這台電腦的檔案。

唯讀雲端檢查需要Python 3與已授權的gcloud身分；完整開發依CI準備Node 20、Python與依賴；實際部署另需GCP/IAP權限和既有授權檔。憑證走安全管道／Secret Manager，不放skill、Git或聊天。缺憑證時仍可讀文件與做本機工程，明列尚未查證的雲端部分，不能自行重設或重建服務。
