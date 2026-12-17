# GuitarScribe Scrum Product & Sprint Backlog

- **最後更新**：2026-12-17（Sprint 5／6：`PBI-07a`、`07b`、`08a`、`08b` 已於 2026-12-17 部署 `releases/2026-12-17-v1`，待 PO 試用；PBI-01a 已部署 `2026-12-16-v1`）
- **Product Owner (PO)**：使用者（Jonas）
- **Scrum 開發團隊（含架構師）**：AI Agent（使用 `$guitarscribe-scrum-team` 技能，遵循 Scrum + SOLID + Red-Green-Refactor TDD）
- **線上基準版本**：`releases/2026-12-16-v1`（App commit `79b77621c3db49ed0f064461a772593a6e634c65`，Cloud Run Gateway `guitarscribe-00007-lkf` / `1Gi` RAM；交接基準見 [MAINTENANCE_HANDOFF.md](../MAINTENANCE_HANDOFF.md) 與 [Sprint 4 PBI-01a 驗證證據](../evaluation/cloud-update-2026-12-16-sprint4-pbi01a.json)）

---

## 1. 已完成 Sprint 摘要

### Sprint 5 — `In Progress`（2026-12-17 起，PO 核准）
- **Sprint Goal**：任何一首歌都能用小節看和弦。先做 `PBI-07a`（確認／設定拍格並套用到主頁），再做 `PBI-07b`（和弦以小節為中心重新分配，小節格顯示拍位）。介面驗收照 §2.0 五條原則，每個切片附桌機與 390px 手機截圖。
- **下一個 Sprint（6）**：`PBI-08a` 小節歌詞 → `PBI-08b` 簡譜小節旋律與拍長。
- **工作方式**：PO 要求持續推進，設定每 5 小時自動續做的排程（只存在目前這個 Claude 工作階段）；部署仍須 PO 逐次授權。
- **`PBI-07a` 確認／設定拍格 — `done (local)`，commit `52d2d37`，遠端 CI `49935531938` 全綠，已隨 `2026-12-17-v1` 部署**：
  - 和弦譜上方常駐「拍格」列：`♩=115.4・每拍 0.52 秒・4/4・第 1 小節從 0.46 秒開始`；沒拍格的歌顯示「尚未設定拍格」。
  - 「設定／調整拍格」：輸入速度或「跟著音樂敲拍」（至少 4 下、取中位數）、每小節 2/3/4/6 拍、第 1 拍秒數或「設為目前播放位置」；即時預覽小節數。
  - 「原曲＋拍子對聽」：以草稿拍格在原曲上排程節拍聲（小節頭重音），不加和弦音，先聽對了才套用。
  - 「套用拍格」：一步復原、自動保存 revision；沒拍格的歌從秒數表切換成小節版；和弦秒數不變；`tempo_map_version=manual-constant-grid-v1`。純函式 `frontend/src/constantBeatGrid.ts`，元件 `BeatGridControl.tsx`。
  - **截圖發現並修正**：①手機上對聽時「跟隨播放」會把面板捲走 → 對聽期間暫停跟隨捲動；②跟隨播放原本每個畫面都把頁面拉回目前和弦，使用者播放時無法往上捲 → 改為每換一個和弦才捲一次（兩種主頁）。
  - **TDD**：單元 6 項＋E2E 5 項先紅後綠；product 114 passed；CI Playwright 390 passed／4 skipped／1 failed（`melody-realtime` 舊編輯器「停止循環」測試，時間競態；含本次改動 23 次中 3 次失敗、原版 12 次 0 次，樣本不足以排除關聯，遠端 CI 通過；列為待追蹤不穩定測試）。
- **`PBI-07b` 和弦以小節為中心重新分配＋拍位格 — `done (local)`，commit `47b6f2b`，遠端 CI `49939521214` 全綠，已隨 `2026-12-17-v1` 部署**：
  - 「預覽：和弦對齊小節」→ 說明「N 個和弦會對齊到拍子，最多移動 X 拍；短於一拍的併入前後（列出）；保留手動」→「採用對齊」一步復原。規則：邊界吸附到一拍內最近的小節頭（優先）、半小節、拍；相鄰和弦共用邊界一起移動，不產生縫隙或重疊；手動和弦與其邊界不動；N.C. 也對齊（名稱不變）。純函式 `frontend/src/barAlignment.ts`。
  - 小節格：和弦寬度＝所佔拍數，每拍刻度、小節頭重刻度；手機每行 2 小節。
  - **真歌實測（本機副本《勇氣》）**：136 個和弦對齊、最多移動 0.7 拍、1 個 Am 併入；截圖顯示原本的碎片（如「G·」、看不到名字的極短和弦）消失，每小節成為整小節或半小節。
  - **TDD**：單元 2 項＋E2E 1 項先紅後綠；product 117 passed；CI Playwright 394 passed／4 skipped／0 failed。
  - **待 PO 試用**：①拍格對聽是否容易抓準第一拍；②對齊後是否把刻意的「提前換和弦」（切分）拉回小節頭而不符合原曲——若常見，07c 再提供逐格修改。
- **`PBI-08a` 小節裡直接寫歌詞 — `done (local)`，commit `9227c3e`，遠端 CI `49943607650` 全綠，已隨 `2026-12-17-v1` 部署**：
  - 每小節一個淡色「＋歌詞」：點了就地輸入，Enter 保存、Esc 取消、清空即移除。存成歌詞工作頁中「錨定在該小節」的一行（沿用自動保存、版本衝突檢查與拍格改變時的「位置待確認」），不寫入和弦譜。純函式 `frontend/src/barLyrics.ts`，元件 `BarLyric.tsx`。
  - 既有 3 個測試原本數「小節裡所有按鈕」，加了歌詞按鈕後改為只數和弦按鈕（6 處斷言，數字與意圖不變）。
  - **TDD**：單元 1 項＋E2E 1 項先紅後綠；product 116 passed（修正前 3 failed，修正後重跑通過）；CI Playwright 393 passed（修正前）。
- **`PBI-08b` 小節裡寫簡譜與拍長 — `done (local)`，commit `f2c3c27`，遠端 CI `49949324656`（跑在其後的 docs commit `9030c27` 上，`f2c3c27` 自己的 run 因同分支新 push 自動取消）全綠，已隨 `2026-12-17-v1` 部署**：
  - 每小節歌詞上方一個「＋簡譜」：照一般簡譜打法（`1–7`、`0` 休止、`-` 延長一拍、`_`／`__` 半拍／四分之一拍、`.` 附點、`'`／`,` 高低八度、`#`／`b`）。即時顯示「已填 3／4 拍」（弱起小節依實際拍數）；超過時說明多幾拍且「完成」不能按。手機有一排符號鍵（`- _ . ' , # b 0`）。Enter／完成保存、Esc／取消不改。
  - 保存後依拍數寬度排在和弦拍位格下方，畫出八度點與半拍底線、延長線；和歌詞共用同一行工作頁資料，不寫入和弦譜、不做自動辨識。純函式 `frontend/src/jianpu.ts`，元件 `BarMelody.tsx`。
  - **截圖發現並修正**：高八度點把數字往下擠而不對齊；手機上輸入框超出小節格。
  - 既有測試「舊版草稿不可抹掉伺服器定位」要求同一行在譜上恰好一個 `data-note-id`；小節自有的簡譜＋歌詞改由帶 `data-note-id` 的外框顯示，保持此保證。
  - **TDD**：單元 2 項＋E2E 1 項先紅後綠；product 122 passed；CI Playwright 398 passed／4 skipped／1 failed（即上述舊測試，修正後 product 重跑全過）。
  - **待 PO 試用**：①打簡譜的方式是否好記（尤其 `_` 半拍與 `'` 高八度）；②手機符號鍵是否夠用；③要不要「試聽這小節旋律」（08c）。

### Sprint 4 — `Done`（2026-12-16，`PBI-01a` 已部署 `2026-12-16-v1`；待 PO 試用）
- **細化證據（決定切片前實測）**：本機 25 首成功分析的 job 依產物時間推算，整首分析中位數約 55 秒（前處理＋拍點 ≈44 秒、和弦 ≈10 秒，最慢約 2 分鐘）；已完成的歌沒有任何重算入口。全部 25 首皆為 Chordino `1.2-audio-bounds`、複雜度 `full`；Chordino 只看音訊、不看拍點，同引擎同參數「重算和弦」結果必然相同。故 PO 先選「只重算和弦」，得知此事實後改選 **「簡化和弦候選」**。
- **切片 `PBI-01a` 簡化和弦候選 — `done`，2026-12-16 已部署 `releases/2026-12-16-v1`（PO 核准）**：
  - **部署**：App `79b7762`（程式同 `5b732d4`），遠端 CI `49673732712` 全綠；更新前備份 `20261216T110737Z`、停機前備份 `20261216T111127Z`；26 首歌／6 DB／163 原檔不變；正式站匿名 401、新 bundle 含簡化控制項、一首真實歌曲預覽 200（73 個會變、0 個手動保留，未保存）、`full` 422；VM 已備份並休息。
  - 後端 `app/services/chord_simplification.py`（純函式 `plan_chord_simplification`）＋無狀態 `POST /scores/chord-simplification`；重用 `ChordPostProcessor.simplify` 為唯一規則來源。只改機器和弦，手動（`origin=user` 或 `edited`）保留並計數；N.C. 不動；id／時間不變；`symbol`／`source_symbol`／`shape_symbol` 同步簡化（轉調與 Capo 後各自在自己的調上）；改動和弦依目前 Capo 重配預設按法並只更新其級數標籤；其他和弦逐欄不變；不讀寫任何 DB 或 job 目錄。
  - 前端 `ChordSimplificationControl`（練習頁次要操作）：「預覽：簡化為基本三和弦」→ 顯示數量與「前 → 後（次數）」對照 →「採用簡化」一次寫入、可一鍵復原；工作譜另有變更時預覽自動作廢。
  - **修正既有音樂錯誤**：原 `simple` 規則會把 `Bbdim→Bb`、`Dm7b5→Dm`、`Bbaug→Bb`（本機副本 50 處）變成不同和弦；改為保留三和弦性質（m7b5／dim7→dim、aug/+→aug、sus2/4 保留）。分析時選 Simple 也共用此規則。
  - **實測影響（本機舊副本，唯讀）**：3,151 個和弦中 `standard` 0 個會變，故 UI 只提供基本三和弦一種；`simple` 會改 1,298 個（24/25 首），最多為 m7→m。
  - **TDD 證據**：後端新測試先 Red（模組不存在；9 個 dim/aug/sus 案例失敗）後 Green；`test_chord_simplification.py` 21 項、完整後端 1,522 passed／0 failed；前端 E2E 2 項先 Red（找不到控制項）後 Green，product 套件 104 passed，CI Playwright 設定 379 passed／4 skipped（該輪中途曾重建 dist，以遠端 CI 為準）。
  - **待 PO**：實際試用簡化結果是否適合練習（主觀聽感）。
- **未做（延後，有證據）**：`StageCacheKey`／`StageCacheStore` 與拍點／和弦單層重算。目前每首只省約 40 秒，且同引擎重算無新資訊；等真的換和弦引擎或拍點引擎時再做。

### Sprint 3 — `Done`，2026-12-13 已部署 `releases/2026-12-13-v1`（PO 核准）
- **部署**：App `fa9a48b`，遠端 CI `49059051607` 全綠；更新前備份 `20261213T031549Z`、停機前備份 `20261213T032148Z`；26 首歌／6 DB／163 原檔不變；正式站兩首歌低頻衍生檔約原檔 23%、Range 206、錯誤 fingerprint 409；VM 已備份並休息。尚待 PO 實際使用新按法範圍與中文面板。
- **按法面板中文化（PO 2026-12-13 決定，commit `fa9a48b`）**：標題「按法選項」、品格、起始格／難度、「使用中」與空狀態改為中文；先以 E2E 斷言中文且無英文殘留（Red），product 102／score-workspace 11 通過。
- **Sprint 3 Goal**：先完成 `PBI-OPT-04`（全曲低頻圖專用降取樣串流），再完成 `PBI-02`（和弦指型套用範圍選擇）。
- **`PBI-OPT-04` — `done`，commit `a150e0e`，已部署 `2026-12-13-v1`**：
  - 後端新增 `backend/app/services/spectrum_audio.py`（`SpectrumAudioCache`）與 `GET /api/v1/jobs/{id}/root-practice/audio/spectrum?fingerprint=`：以與 `/audio` 相同之 fingerprint 檢查，衍生 **11,025 Hz、16-bit PCM、保留至多兩聲道** 之低頻顯示專用 WAV（`FileResponse` 保留 HTTP Range）。
  - **架構決策（修正原估）**：原 Backlog 寫「單聲道約 3.5 MB」有誤：單聲道實為原檔 1/8（約 7.3 MB），且單聲道相加會抵消左右反相低音，違反前端頻譜「各聲道功率平均」與既有 `preserves antiphase stereo` 不變條件。因此改為保留雙聲道，實得 **原檔 1/4**。
  - **資料保護**：快取目錄位於 work 之外（`GUITARSCRIBE_SPECTRUM_CACHE_DIR`，預設系統暫存 `guitarscribe-spectrum-audio`；位於 work 內則拒絕），不進備份、可隨時重建；key 為格式版本＋取樣率＋來源路徑／stat 身分；暫存檔原子替換、解碼失敗不留殘檔、衍生期間來源變動回 409 且不快取；LRU 上限 12 份（約 175 MB 上限）。原曲播放、`jobs.sqlite3` 與各練習 DB 不變。
  - **前端**：`RootSpectrogram` 未指定 `audioUrl`（全曲根音練習）時改讀衍生串流；`spectrumAudioLoader` 新增 `fallbackUrl`，衍生串流任何失敗（409 來源衝突與使用者取消除外）自動回退原曲，因此舊流程不會因衍生失敗而無法繪圖。鎖定段落／手機介紹頁傳入自有 `audioUrl`，行為不變。
  - **實測**：5.5 分鐘 58.21 MB 立體聲 WAV → **14.55 MB（-75%）**；本機首次衍生 4.2 s、RSS 增約 60 MB，快取命中 < 1 ms。VM（e2-standard-2）實際耗時待部署後量測。
  - **TDD 證據**：後端 `test_spectrum_audio.py` 9 項（含反相低音、快取重用、來源變動、失敗無殘檔、LRU、work 外目錄、API 200/206/409/404）先紅後綠；前端載入器單元 6 項、根音 E2E 52 項（含新 2 項：只下載衍生串流／衍生失敗回退原曲）通過；`npm run build` 通過；完整後端 `1,499 passed, 1 failed`，失敗項見下方發現事項（與本次無關）。
  - **發現事項（新技術債候選，未處理）**：`tests/test_chord_reuse.py::test_two_apply_calls_only_commit_one_batch` 在完整套件高負載下一次失敗：`chord_practice.py` `BEGIN IMMEDIATE` 拋 `sqlite3.OperationalError: database is locked`（超過 SQLite 預設 5 s 等鎖）；單獨重跑 5/5 通過。代表極端併發套用時可能回 500 而非 409，建議另立 PBI 評估 busy timeout／衝突轉譯，不在本 PBI 範圍內修改。
- **`PBI-02` — `done`，commit `c44a0f8`＋中文面板 `fa9a48b`，已部署 `2026-12-13-v1`（待 PO 實際使用）**：
  - **PO 決策（2026-12-13）**：「目前所選段落」採歌曲結構段落（前奏／主歌／副歌），唯讀讀取 `song-structure`；來源不符或時間軸不完整時隱藏段落選項並說明。
  - 新增純函式模組 `frontend/src/fingeringScope.ts`（`planFingeringScope`／`applyFingeringPlan`／`parseStructureSections`）與 `FingeringScopeControl.tsx`，嵌入主工作譜「調整時間與指型」按法面板；`App.tsx` 只改 `applyVoicing` 接線（+20 行）。
  - **驗收條件**：AC-1 範圍三選一（只改這一次／目前段落內同名和弦／全曲同名同低音），選項先顯示影響數；AC-2 以含 slash 低音之按法名稱比對（`C/E` ≠ `C`）；AC-3 先前手動指定（`origin=user` 且已有按法）之其他和弦批次時保留並顯示保留數，點選的那顆永遠套用；AC-4 整批為單一變更，一次「復原」還原，沿用既有自動保存／revision。段落歸屬以和弦起點落在段落半開區間判定。
  - **安全**：套用前核對按法之和弦名稱、Capo、非 incomplete，且計畫中每顆和弦仍存在且名稱未變，否則原譜保留並提示；不寫入歌曲結構或其他練習資料庫。
  - **TDD 證據**：先紅（模組不存在）後綠：純函式 3 項、主工作譜 E2E 2 項（全曲／段落套用、保留手動、自動保存、一次復原；無結構時只提供兩個範圍）；`chord-product` 全套 100 項通過、`npm run build` 通過。
  - **PO 已決定（2026-12-13）**：按法面板整體中文化，已於 `fa9a48b` 完成並上線。


### Sprint 2 — `Done (Deployed Live)`
- **Sprint 2 Goal（已部署上線並完成全端實證）**：
  1. 打通低頻頻譜下方「我的和弦」直接填寫和弦與小節邊界調整，支援前後相鄰段落邊界自動配合伸縮，並讓調整結果安全原子套用到整個工作室（結構、低頻圖、主工作譜／級數／Capo／按法圖同時生效，`PBI-06`）。
  2. 消除後端每次讀寫重讀 58 MB 音檔雜湊與全表反序列化歌曲庫的 I/O 瓶頸（`PBI-OPT-02`），並補齊停機前強制備份保護的一鍵「備份並休息」（`POST /cloud/stop`）與互動感知閒置續命（`PBI-OPT-01`），加上已完成之無引用冷備份清理（`PBI-OPT-03`）。
- **Sprint 2 交付明細（SOLID + Red-Green-Refactor TDD）**：
  - **`PBI-06`（低頻頻譜「我的和弦」填寫、小節邊界調整、前後段落配合與全工作室連動生效）— `done (local)`**：
    - **Slice 6A（後端領域與跨層原子同步）**：新增 `backend/app/services/studio_sync.py` 與 `backend/app/studio_sync_api.py`（`GET /studio-state`、`POST /studio-sync`、`POST /studio-sync/undo`）。包含純函式 `plan_adjacent_section_bounds`（前後段落交界自動配合伸縮與最小段長保護）、`apply_section_chords_with_neighbor_guard`（保留原分析 `original_symbol` 切點相容性並攔截未授權覆蓋鄰段已確認和弦）、`project_studio_score`（小節分界投影至 `SongScore.beats` 並合併同小節使用者和弦至 `SongScore.chords`，`jobs.sqlite3` 原始分析 100% 唯讀不變）與惰性建表 `StudioSyncStore`（All-or-Nothing 跨層 CAS 與 Undo）。
    - **Slice 6B（前端頻譜下方互動編輯與全工作室視圖串聯）**：新增純函式模組 `frontend/src/studioHarmonyTiming.ts` 與元件 `frontend/src/SpectrogramChordBarEditor.tsx`，嵌入 `RootSpectrogram.tsx`「我的和弦」正下方並於頻譜疊加小節格線；串聯 `SectionChordPractice.tsx`、`useChordPractice.ts`、`App.tsx`（`ChordSongPage` 主譜）、`RootPractice.tsx` 與 `MobileDemoPage.tsx`，並新增真 FastAPI 測試伺服器 `serve_studio_sync_fixture.py` 與跨視圖 E2E `studio-sync-fullstack.spec.ts`（含 390px 窄螢幕無溢位驗證）。
  - **`PBI-OPT-02`（音檔 SHA-256 `stat` 快取與歌曲庫簽章快取）— `done (local)`**：
    - `services/song_structure.py` 以 `(resolved_path, st_dev, st_ino, st_size, st_mtime_ns, st_ctime_ns)` 與 50 ms 檔案成熟度門檻快取 `audio_sha256`（保留雙次 `stat` 一致性檢查）；`infra/on_demand/host_activity.py` 以 SQLite 主檔＋`-wal`/`-shm`/`-journal` 簽章快取 `song_library()` 並回傳防禦性複本。
  - **`PBI-OPT-01`（停機前強制備份保護之 `POST /cloud/stop` 與互動感知閒置續命）— `done (local)`**：
    - `host_activity.py` 新增 `/cloud/prepare-stop`（阻擋執行中分析 `409`、執行停機前備份失敗則拒絕停機 `503`、成功寫入 `stop-requested`）；`gateway.py` 新增 `GET /cloud/csrf`、`POST /cloud/stop`、`Controller.stop()` 與 `/cloud`「備份並休息」按鈕（注意：正式部署 Gateway 時須同步為單一 VM 範圍之 `roles/guitarscribeWake` 補上 `compute.instances.stop` 權限）；`cloud_toolbar.js` 新增「備份並休息」按鈕並改為僅在播放音訊或近 5 分鐘有實際互動時才發送 `visible` 心跳。
  - **`PBI-OPT-03`（線上 GCS 未引用初始包清理與 Artifact Registry 保留策略）— `done (live cloud)`**：已釋放 `2.13 GB`（Bucket `-36.2%`）並設定保留最新 3 版 image。
  - **Sprint 2 實跑自動化驗證證據**：後端 `1,491 passed`（0 failed）、雲端維運 `118 passed, 5 skipped`（0 failed）、前端正式建置通過、Playwright E2E（Chromium + WebKit + Pixel 7 + 真 FastAPI 全端同步）`140 passed`（0 failed）、技能巡檢腳本 `8 passed`，合計 **1,757 項測試通過、0 失敗**。

### Sprint 1 — `Done (Deployed Live)`

- **Sprint 1 Goal（已達成並上線驗證）**：根治大音檔（如 58 MB WAV）連續產生低頻圖導致 Cloud Run Gateway OOM 崩潰及後續 Direct VPC 斷連卡在 `preparing` / `503` 的問題，確保雲端抓歌長時間切換段落穩定無阻。
- **Sprint 1 交付明細（SOLID + Red-Green-Refactor TDD）**：
  - **`S1-01`（線上緊急恢復與專用內網韌性）— `done`**：
    - 確認 `guitarscribe-private`（`10.88.0.0/24`）無其他服務共用，於 `guitarscribe-gateway-to-vm` 補齊 `sourceRanges: 10.88.0.0/24`（保留 `sourceTags: guitarscribe-gateway` 與 Basic Auth），消除容器熱替換後 tag 路由失效斷連。
    - 將 Cloud Run `guitarscribe` 記憶體上限提升至 `1Gi`（保留 `--use-http2` / `h2c`）。
  - **`S1-02`（Gateway 固定 64 KiB 區塊串流背壓保護）— `done`**：
    - `gateway.py` 新增可驗證 `STREAM_CHUNK_BYTES = 65536`（`Settings.stream_chunk_bytes`），以零拷貝 `memoryview` 切分上游大型回應區塊，避免 Python `h2` 單次巨型 buffer 切片放大記憶體，同時保持小區塊零延遲串流。
    - TDD 先紅後綠，並於新版 Gateway 容器內實跑全部 56 項 `test_gateway.py`（0 skip，含 Hypercorn `h2c` >32 MiB 上傳與 34 MiB 下載測試），部署為 `guitarscribe-00006-r4s`（`sha256:fed46c46...`）。
  - **`S1-03`（低頻圖音訊 HTTP Range 區段裁切與安全快取）— `done`**：
    - 依 **SRP / OCP / DIP** 抽離獨立模組 `frontend/src/spectrumAudioLoader.ts`（純函式 RIFF/WAVE chunk 解析器 `parseLinearWavHeader`、原樣保留 `fmt ` 之 `buildWavClip`、5 ms 重取樣保護邊界、防 Web Worker Transferable detach 損毀之 40 MiB 上限 LRU `SpectrumAudioCache`，以及非 WAV 自動回退全檔載入）。
    - TDD 先確認單元與瀏覽器 E2E 失敗（Red），實作後通過 5 項單元、15 項 Chromium 段落和弦、21 項 WebKit、1 項真 FastAPI 整合與 50 項根音練習回歸（Green）。
    - 正式站 `releases/2026-12-10-v1` 部署後於《梁靜茹 – 愛久見人心》（59.87 MB WAV）鎖定 15 秒段落唯讀實測：透過兩次 HTTP `206` Range 僅傳送 **2.88 MB（減少 95.2% 流量）** 完成低頻圖繪製，6 份 DB 與 163 原檔零變動；已完成最終備份 `20261211T122507Z`、停機休息與帳本結算（`state=stopped`, `can_wake=true`）。
- **Sprint 0 / Tooling**：Commit `dd5f59b`，建立 `skills/guitarscribe-scrum-team/`、`.agents/skills.json` 與 `scrum_preflight.py`。

---

## 2. Product Backlog（待開發工程項目 — 依目前交接優先序排列）

PO 可隨時依日常抓歌練習痛點新增、調整順序或拆解以下項目：

| 優先序 / ID | 使用者故事（User Story） | 架構與 SOLID 設計重點 | DoR 狀態 | 狀態 |
| :--- | :--- | :--- | :--- | :--- |
| **PBI-06**<br>*(2026-12-12 已上線)* | **低頻頻譜下方「我的和弦」填寫與小節邊界調整暨全工作室連動生效**<br>身為抓歌練習者，我希望在低頻頻譜下方的「我的和弦」時間軸直接填寫／修改和弦並調整小節邊界；若動到段落首尾邊界，前後相鄰段落能自動配合伸縮，且套用後整個工作室（低頻圖、歌曲結構、段落和弦、主工作譜／級數／Capo／按法圖）看到的小節邊界與和弦選擇能安全且同時生效。 | - 已部署於 `releases/2026-12-12-v2`，並於正式站透過隔離所有權 fixture 實測跨層原子同步、主譜 revision 投影、Undo 與清除後 6 份正式 DB 零差異。 | `Done` | `done` |
| **PBI-OPT-01**<br>*(2026-12-12 已上線)* | **練習完立即休息（`POST /cloud/stop`）與互動感知閒置停機**<br>身為練習者與付費者，我希望抓歌結束時能一鍵讓雲端工作室備份並立即關機結算秒數，且開著分頁未操作時不會無限續命到 2 小時硬上限。 | - 已部署於 `guitarscribe-00007-lkf` 與 `releases/2026-12-12-v2`；正式站實測 `POST /cloud/stop` 自動完成備份 `20261212T230418Z`、安全停機並即時退還 `8,632` 秒未用預留。 | `Done` | `done` |
| **PBI-OPT-02**<br>*(2026-12-12 已上線)* | **音檔 SHA-256 `stat` 快取與歌曲清單索引加速**<br>身為練習者，我希望切換與儲存段落結構／和弦、或載入雲端歌曲庫時能毫秒級回應，不再因每次 API 重讀 58 MB 音檔而等待 0.6–2.0 秒。 | - 已部署於 `releases/2026-12-12-v2`；正式站唯讀實測 `/chord-practice` 快取後由 `1229.7 ms` 降至 `75.6 ms`、`/backend/cloud/library` 由 `301.4 ms` 降至 `53.9 ms`。 | `Done` | `done` |
| **PBI-OPT-03**<br>*(2026-12-11 已完成)* | **GCS 未引用歷史初始發布包清理與 Image 保留策略**<br>身為專案擁有者，我希望清除未被任何 VM metadata 或回退清單引用的重複大型初始發布包，並限制 Artifact Registry 舊 image 數量以長保免費額度內。 | - **已執行驗證**：保留 `bootstrap_release`（`2026-11-20-v3`）、`2026-12-10-v1`、`2026-11-23-v9` 與全部 `backups/`（`1,623,673,527` bytes 一字未動）；經 PO 授權刪除 `releases/2026-11-20-v2/*`（釋放 **`2,133,297,986` bytes / 2.13 GB，Bucket 由 5.90 GB 降至 3.76 GB，減少 36.2%**），並於 Artifact Registry `guitarscribe` 啟用 `keepCount=3` + `>7d` 自動清理策略。 | `Done` | `done` |
| **PBI-OPT-04**<br>*(2026-12-13 已上線)* | **全曲根音練習低頻降取樣串流（11,025 Hz 單聲道／低頻專用流）**<br>身為練習者，我希望進入全曲根音低頻圖時也能像鎖定段落一樣快速載入，不必每次下載完整 58 MB 雙聲道 44.1 kHz WAV。 | - **OCP/ISP**：擴充音訊端點或快取衍生低頻 WAV（搭配 HTTP Range），與原曲高音質播放分離。<br>- **效益**：全曲低頻圖傳輸量由 **~58 MB 降至 ~3.5 MB（減少 ~94% Egress）**。 | `Done` | `done (2026-12-13-v1；實測 -75%，修正原估)` |
| **PBI-01**<br>*(原 P1)* | **Stage 快取與拍點／和弦單層重算**<br>身為練習者，我希望在來源音檔不變時能重用已完成階段快取並單獨重算拍點或和弦候選分支，而不必每次重跑全部耗時模型，且不覆寫原分析與我的人工稿。 | - **SRP/OCP**：獨立 `StageCacheKey`（音訊 SHA + 裁切 + engine/model 版本 + 參數）與 `StageCacheStore`。<br>- **資料保護**：缺檔／損毀／取消必 cache miss，未完成取消不得留髒快取；新候選存獨立分支，不重啟自動旋律。 | `In Progress`（切片 `PBI-01a` 簡化和弦候選已上線 `2026-12-16-v1`；Stage 快取延後，見 Sprint 4） | `sprint 4` |
| **PBI-02**<br>*(2026-12-13 已上線)* | **任意和弦指型套用範圍選擇**<br>身為練習者，我希望為某顆和弦換按法時，能明確選擇套用到「僅此次出現」「目前所選段落」或「全曲同名同低音和弦」，並先看到影響數量、支援 Undo 與重開保留。 | - **SRP/ISP**：純函式 `FingeringScopePlanner` 計算受影響區間與排除條件（不同 slash 低音、手動鎖定保護）。<br>- **OCP**：輸出不可變 patch 接回既有 `SongScore` revision / Undo 流程，不塞入 `App.tsx`。 | `Done` | `done (2026-12-13-v1；待 PO 實際使用)` |
| **PBI-07a**<br>*(2026-12-17 PO 新增，建議最優先)* | **確認／設定整首拍格並套用到和弦主頁**<br>身為抓歌練習者，我希望邊聽原曲邊聽節拍器，確認或修正速度（BPM／每拍幾秒）、每小節幾拍與第一個強拍，套用後和弦主頁出現對準原曲的小節線（包括目前沒有拍格的歌）。 | - **SRP**：純函式 `ConstantGrid{bpm,beats_per_bar,anchor}` → `SongScore.beats`，重用根音練習 `RootGrid` 規則；不寫 `jobs.sqlite3`。<br>- **OCP**：沿用 `onCommit(base,next)`＋revision／單步復原。詳見 §2.0。 | `Ready`（見 §2.0 驗收條件） | `backlog` |
| **PBI-07b**<br>*(2026-12-17 PO 新增)* | **和弦以小節為中心重新分配（候選→預覽→採用）**<br>身為抓歌練習者，我希望在拍格確認後，把每個和弦對齊到小節頭、半小節或拍上，長度只用「一小節／半小節／一拍」，先看前後對照再採用，手動和弦保留。 | - **SRP**：純函式 `plan_bar_alignment(score)`，與 `ChordGridCandidate`（八分拍格）共用驗證；同 `PBI-01a` 預覽／採用模式。 | `Ready`（依賴 07a） | `backlog` |
| **PBI-07c**<br>*(2026-12-17 PO 新增)* | **以小節格閱讀與逐格改和弦**<br>身為練習者，我希望主頁每小節固定寬度、按 1／2／4 格顯示和弦，點一格就能把該格改成一小節／半小節／一拍。 | - **ISP**：顯示元件只讀小節格模型；編輯走同一 `onCommit`。 | `Needs Refinement`（07a/b 試用後細化） | `backlog` |
| **PBI-07d**<br>*(2026-12-17 PO 新增，併入 PBI-03)* | **局部漂移、弱起與拍號變化**<br>身為練習者，我希望現場版速度慢慢飄、或有弱起／插入小節時，能從某一小節重新對齊，而不必重設整首。 | - 即 `PBI-03` 的 `TempoMap` 分段錨點；等 07a 定好單一拍格契約後再做。 | `Needs Refinement` | `backlog` |
| **PBI-08a**<br>*(2026-12-17 PO 新增)* | **在某一小節填歌詞**<br>身為抓歌練習者，在拍格確認後，我希望點某一小節就能填這小節的歌詞，和弦、歌詞對齊同一小節。 | - **SRP**：重用 `LyricsWorksheet` 的 `metered` anchor＋`grid_id` 失效保護；以小節為單位填寫。詳見 §2.0。 | `Ready`（依賴 07a） | `backlog` |
| **PBI-08b**<br>*(2026-12-17 PO 新增)* | **在某一小節編輯主旋律並設定拍長**<br>身為抓歌練習者，我希望在某一小節輸入／修改旋律音，每個音設定拍長（1、½、¼ 拍、附點、休止），並看到這小節還剩幾拍。 | - **SRP**：純函式「小節＋拍位置 ↔ 秒數」換算；重用 `EditableTab`／`melody_edits` 操作，人工輸入、不重啟自動旋律。 | `Ready`（PO 2026-12-17：簡譜輸入、範圍規則已改；依賴 07a） | `backlog` |
| **PBI-08c～08e**<br>*(2026-12-17 PO 新增)* | **歌詞逐字對音、旋律複製到重複段落／移調、明確開啟才試聽旋律** | - 依賴 08a／08b；試用後細化。 | `Needs Refinement` | `backlog` |
| **PBI-03**<br>*(原 P3)* | **全層統一 TempoMap 與有限變速漂移**<br>身為練習者，我希望針對有弱起（pickup）、不完整小節或局部微幅變速的錄音，能透過統一的時間映射對齊小節與秒數，而不破壞現有手動拍格與已保存練習稿。 | - **LSP/SRP**：先定義單一版本化 `TempoMap` 純領域模型與秒數單調不變條件，涵蓋 pickup、局部 anchors、短和弦與裁切；採漸進式 adapter，不一次硬換全部既有時間層。 | `Needs Refinement`（須先固定單一版本時間契約） | `backlog` |
| **PBI-04**<br>*(原 P4)* | **通用錯誤標註與固定環境資源 Baseline**<br>身為維護者與練習者，我希望能標記特定錄音區間的分析錯誤類別（與核准真值分開），並在固定環境下記錄各 stage CPU/RAM 與耗時基準。 | - **SRP**：錯誤標記獨立 sidecar/table 綁定錄音範圍與原始版本，不當作已核准參考真值；資源量測與業務邏輯解耦。 | `Needs Refinement` | `backlog` |
| **PBI-05**<br>*(原 P5)* | **次要閱譜與伴奏擴充**<br>包含超長全曲列表虛擬化、完整 Nashville 出版譜格式，或錄音 onset 驅動之刷奏型建議（保留現有選段級數與手動刷奏模板）。 | - **OCP/ISP**：視圖層虛擬化與格式轉換器獨立於播放時鐘與保存模型之外。 | `Needs Refinement` | `backlog` |

### 2.0 `PBI-07`＋`PBI-08` 史詩：拍點正確、和弦以小節為中心，並在小節填歌詞與旋律（PO 2026-12-17 提出）

**PO 原話**：「現在的和弦主頁小節以及拍點的對齊效果都不好。把拍點跟拍長抓對很重要：節奏速度、每拍多長、每個小節幾拍。和弦應該以小節為中心再分配，每個和弦可以是一個小節長、半個小節或是一拍。」

**使用者故事**：身為抓歌練習者，我希望先把這首歌的速度（每拍多長）、每小節幾拍和第一個強拍確定下來，讓整首的小節線對準原曲；再讓和弦以小節為單位排好，每個和弦只佔一小節、半小節或一拍。這樣我看著和弦主頁跟原曲彈的時候，換和弦的位置會落在拍子上，不必再猜。

**現況實測（2026-12-17，本機舊副本 25 首，唯讀；正式資料在雲端，未喚醒 VM）**：
- **15／25 首（60%）沒有拍格**：分析標記 `unmetered`，和弦主頁只能用秒數時間軸（`ChordTimelinePage`），沒有小節線。
- **有拍格的 10 首**：偵測拍格是固定速度（拍距幾乎零跳動），但和弦沒有跟著拍格走：1,177 個和弦中只有 **56%** 起點落在拍上、**51%** 在小節頭或半小節、**42%** 在小節頭；長度有 **39%** 不是整數拍，剛好 4 拍 27%、2 拍 16%、1 拍 7%。原因是 Chordino 只看音訊、不看拍格（見 Sprint 4 細化證據）。
- **界線**：數據只能證明「和弦沒對齊拍格」；拍格本身是否對準原曲，要靠耳朵確認，所以下面的故事把「人確認拍格」放在第一步。

**介面實測（2026-12-17，本機副本兩首真歌＋390px 手機寬度截圖，截圖只存本機暫存、未提交）**：
- **有拍格的歌**（勇氣）：小節格每格只列和弦名，例如「F— Bbmaj7 C」，**看不出各和弦從第幾拍開始、佔幾拍**；`—` 是否代表延續也不直觀。許多小節擠三個和弦，這正是和弦沒對齊拍格的結果。手機上換行後，位置資訊完全消失。畫面上沒有任何地方顯示 BPM 或拍號。
- **沒拍格的歌**（膽小鬼）：主頁是「時間範圍｜和弦｜長度（秒）」表格，例如 `0:15.3–0:15.8 F6 0.56 秒`。**完全沒有小節，無法跟著拍子彈**。
- **歌詞與簡譜**放在和弦格上方另一個摺疊面板（「貼上整首歌詞」），不在小節裡，和弦、歌詞無法對照。
- 和弦格前面有約 700–780 px 的播放、移調、Capo、摺疊選單，手機上要先捲過一整個畫面才看得到譜。
- **介面驗收原則（套用到 07／08 全部切片）**：①每小節固定顯示拍位格（4/4 就 4 格），和弦佔幾格一眼看出，不靠秒數；②小節格上方常駐顯示「♩=129・每拍 0.46 秒・4/4」；③和弦／旋律／歌詞三行在同一小節內上下對齊；④390px 手機寬度不換行打亂拍位（可改為每行 2 小節）；⑤每個切片交付時附桌機與手機截圖給 PO 看。

**使用者故事地圖**（橫軸＝使用流程；縱軸＝發布切片，越上面越先做。故事一＝拍格與和弦 `PBI-07`，故事二＝小節歌詞與旋律 `PBI-08`）：

| 流程 → | 1. 確認拍格 | 2. 修正拍格 | 3. 和弦對到小節 | 4. 小節填歌詞 | 5. 小節編旋律與拍長 | 6. 看著彈／唱 | 7. 保存與全站一致 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **R1 最小可用** | 顯示 BPM、每拍秒數、每小節拍數、第一強拍（常駐在小節格上方）；原曲＋節拍器對聽 **[07a]** | 改 BPM（輸入／敲拍）、選每小節 2/3/4/6 拍、「目前位置設為第 1 拍」 **[07a]** | 和弦吸附到小節頭／半小節／拍，長度限一小節／半小節／一拍；前後對照、手動和弦保留 **[07b]** | 點某一小節直接填這小節的歌詞 **[08a]** | 點某一小節輸入旋律音，每個音選拍長（1、½、¼ 拍，附點），顯示「這小節還剩幾拍」 **[08b]** | 小節格內顯示拍位格，和弦佔幾格一眼看出；手機每行 2 小節不打亂拍位 **[07b]**；和弦／旋律／歌詞三行對齊同一小節 **[08a/08b]** | 一次寫入、一鍵復原、自動保存；原分析與其他練習資料不動；拍格改了會提示重新確認 **[全部]** |
| **R2** | 有偵測拍格的歌直接帶入預設值 | 從某小節重新對齊（局部漂移） **[07d／PBI-03]** | 同小節多和弦選 2+2、1+1+2 分法 **[07c]** | 歌詞逐字對到旋律音；把整首歌詞依序分配到小節 **[08c]** | 複製小節／段落旋律到重複段落；移調／Capo 時旋律跟著換 **[08d]** | 明確開啟才試聽旋律（預設不混入原曲）**[08e]**；點拍位格就改和弦 **[07c]** | 同步到歌曲結構／根音／段落 |
| **R3** | — | 弱起、拍號中途改變、明顯變速 **[PBI-03]** | — | — | 連結線、切分、三連音 | 五線譜／簡譜切換、跟彈節拍器開關 | — |

**既有實作盤點（避免重做）**：

| 既有元件 | 現況 | 在本史詩的用途 |
| :--- | :--- | :--- |
| `rootPracticeGrid.ts`／`RootPracticeGrid.tsx`（根音練習） | 已有手動節拍器拍格 `{bpm, beats, anchor}`，但只存在 `root-practice.sqlite3`，和弦主頁不用 | **07a 直接重用拍格模型與驗證規則** |
| `ChordGridCandidate`（`/scores/chord-grid-candidate`） | 把和弦整理到八分拍格；限 4/4、需已有拍格；在進階區、標「實驗」 | **07b 重用驗證與不重疊檢查**；粒度改成小節／半小節／拍 |
| `BarTimingEditor`／`barTiming.ts`（`retimeBars`） | 校正段落內小節分界；**只掛在已停用的旋律編輯器裡，實際上點不到** | 07d 參考；不復活旋律頁 |
| `chordTiming.ts`（`retimeChord`／`shiftByBeats`） | 單顆和弦以拍為單位調長度 | 07c 逐格編輯重用 |
| `DownbeatRhythmControl` | 小節強拍刷奏回放；沒拍格的歌不顯示 | 07a 對聽節拍器可參考其排程 |
| `PartialTimingSheet`／`partial_timing.py` | 沒拍格的歌的唯讀局部小節預覽 | 07a 上線後，作為「偵測建議」參考 |
| `studio_sync.py` | 小節分界投影到主工作譜；**拒絕 `unmetered` 歌** | R2 擴充 |
| `PBI-03` TempoMap | 尚未細化 | 07d 併入；07a 先定「整首固定速度」單一契約 |
| `LyricsWorksheet`／`lyric_worksheets.py`（主頁「手填簡譜」） | **已上線**：每句歌詞＋自由文字簡譜，可綁到某小節（`metered` anchor＋`grid_id`，拍格改了會提示重新確認）；以「句」為單位，簡譜只是文字、沒有拍長 | **08a 重用定位與拍格失效保護**；改成以小節為單位填寫 |
| 舊旋律編輯器 `MelodyEditor`／`EditableTab`／`melody_edits.py`（根目錄兩張「兩個小節的音符編輯」截圖） | 每小節六弦＋品格、音長、新增／修改／刪除音，寫入 `score.melody`；**因自動旋律停止而只在開發模式出現** | **08b 重用小節格畫面與編輯操作**；改成從空白人工輸入、拍長吸附到拍格，不重新啟用自動旋律偵測 |
| `score.lyrics`＋`/scores/lyrics/fit-timing-to-bars` | 工作譜內另一份歌詞（含逐字時間） | 08a 細化時決定以哪份為準，避免兩份歌詞分岔 |

**PBI-07a 驗收條件（Given／When／Then）**：
1. **Given** 任一首歌（有或沒有拍格），**When** 開啟「拍格」面板，**Then** 顯示 BPM、每拍秒數（如 `0.464 秒`）、每小節拍數、第一強拍時間；沒拍格的歌給可編輯的預設值（例如根音練習已存的拍格，否則留空請使用者設定）。
2. **When** 按「對聽」，**Then** 播放原曲加節拍器（強拍音不同），不混入和弦合成音。
3. **When** 改 BPM（輸入或連敲 4 下以上取平均）、選每小節拍數、或按「目前位置設為第 1 拍」，**Then** 預覽小節線即時更新，未採用前工作譜不變。
4. **When** 按「套用拍格」，**Then** 工作譜 `beats` 依固定速度重建、`timing_status` 改為 `metered`、`tempo_map_version=manual-constant-grid-v1`，和弦秒數不變；一步復原；自動保存 revision；`jobs.sqlite3` 原分析與其他練習 DB 不變。
5. 拒絕無效輸入（BPM 不在 20–300、拍數不在 1–12、起點超出歌曲範圍），原譜不變並說明原因。

**PBI-07b 驗收條件**：
1. **Given** 已套用拍格，**When** 按「預覽：和弦對齊小節」，**Then** 每個機器和弦起點吸附到最近的拍；能落在小節頭或半小節就優先，長度只用一小節／半小節／一拍（跨多小節的和弦視為連續數個一小節）；列出「改了幾個、移動最多幾拍」與前後對照。
2. 手動和弦（`origin=user` 或 `edited`）與 N.C. 不動並計數；吸附後太短（小於一拍）的和弦合併到前一個，並列出來給人確認。
3. 採用＝一次變更、一鍵復原、自動保存；工作譜另有變更時預覽作廢（同 `PBI-01a`）。

**故事二（PBI-08，PO 2026-12-17 提出）**：身為抓歌練習者，在拍點與小節確認後，我希望點選某一小節就能填這小節的歌詞、輸入或修改這小節的主旋律音符，並設定每個音的拍長；這樣和弦、旋律、歌詞會對齊在同一小節，我可以照著邊彈邊唱。

**範圍界線**：這是**人工輸入**旋律；自動旋律偵測仍停止、不重啟。原曲回聽預設不混入旋律合成音，要聽旋律必須自己開啟（與和弦理論參考同規則）。**PO 決定（2026-12-17）**：改為「自動辨識旋律繼續停止；人工輸入旋律納入」，`AGENTS.md`／交接已改。PO 補充：介面要**好記、可以隨時記某一小段、並對齊和弦**；旋律輸入用**簡譜**。

**PBI-08a 驗收條件（小節歌詞）**：
1. **Given** 已套用拍格（07a），**When** 點某小節的歌詞格輸入文字，**Then** 文字綁在該小節（小節編號＋拍格識別），重開頁面仍在同一小節。
2. 拍格之後若改變，歌詞保留原秒數並標示「拍格已改變，請重新確認」，不自動搬移。
3. 一步復原、自動保存；不改和弦、旋律與其他練習資料。

**PBI-08b 驗收條件（小節旋律與拍長）**：
1. **Given** 已套用拍格，**When** 點某小節「編輯旋律」，**Then** 出現該小節的格子：橫軸是拍（1–4），每個音用簡譜輸入音高（1–7、0 休止、高低八度記號、升降號；PO 2026-12-17 決定），再選拍長（1、½、¼ 拍，可附點）或休止。
2. 音的起點與長度只能落在拍格的細分上；顯示「這小節已填 3½／4 拍」；超過一小節時拒絕並說明，不偷偷截斷。
3. 修改是草稿，按「套用」才寫入；一步復原、自動保存；和弦與歌詞不變。
4. 秒數由拍格換算（`起點 = 小節起點 + 拍位置 × 每拍秒數`）；拍格改變時旋律以小節／拍位置為準重新換算並提示確認。

**彙整後待辦優先序（建議）**：

| 順序 | 項目 | 理由 |
| :--- | :--- | :--- |
| 1 | **07a 確認／設定拍格** | 所有東西都以小節為單位；60% 的歌目前沒有小節 |
| 2 | **07b 和弦以小節為中心重新分配＋小節格顯示拍位** | PO 第一個痛點；截圖顯示目前看不出和弦在第幾拍；依賴 07a |
| 3 | **08a 小節歌詞** | 重用已上線的歌詞工作頁定位，風險低 |
| 4 | **08b 小節旋律與拍長** | 重用舊旋律編輯器畫面，但要改資料模型與入口，需先定輸入方式 |
| 5 | 07c 小節格逐格改和弦、08c 歌詞逐字對音 | 試用 1–4 後再細化 |
| 6 | 08d 複製旋律到重複段落／移調、08e 明確開啟才試聽旋律 | 依賴 08b |
| 7 | 07d／PBI-03 局部漂移、弱起、拍號變化 | 先用整首固定速度契約跑一段時間 |
| 之後 | PBI-04、PBI-05、PBI-01 Stage 快取 | 維持原優先序 |

**PO 核准（2026-12-17）**：照下列建議排序。**架構師建議**：Sprint 5 目標＝「任何一首歌都能用小節看和弦」（07a＋07b）；Sprint 6＝「在小節裡填歌詞與旋律」（08a＋08b）。不對準拍格就填旋律拍長，換算出的秒數一定錯，所以 07a 是全部的前提。

### 2.1 `PBI-06` 詳細驗收規格（Given / When / Then）與架構師 TDD 切片規劃

- **為什麼現況需要跨層重構（架構盤點結論）**：
  1. 現況 `RootSpectrogram.tsx` 下方的「我的和弦」（`rs-working-chords`）僅供點擊選取 A–B 回聽範圍，無法在軌道上直接編輯和弦或調整小節分界線。
  2. 現況 `BarTimingEditor`（`retimeBars`）強制鎖死段落首尾（`"段落首尾固定，避免改到其他段落"`），且 `SectionChordPractice`（`chord-practice.sqlite3`）與主工作譜（`ChordSongPage` / `guitarscribe.sqlite3` revisions）、歌曲結構（`song-structure.sqlite3`）各自獨立，導致在低頻圖旁寫完的和弦與對好的小節不會同步反映到整個工作室。
- **Acceptance Criteria（驗收條件）**：
  1. **AC-1（頻譜下方直接填寫和弦與調整小節線）**：
     - **Given** 使用者在低頻頻譜下方檢視「我的和弦」時間軸
     - **When** 點選小節／和弦格填寫和弦（如 `C`、`Am7`、`G/B`、`N.C.` 或清空為待聽），或拖曳／微調（±10 ms、以目前游標位置設定）小節邊界線
     - **Then** 頻譜上的拍線／小節線與「我的和弦」區塊即時預覽對齊，原曲回聽維持預設零合成音，且「原分析和弦」軌道維持原始唯讀參考不被改寫。
  2. **AC-2（動到段落首尾邊界時，前後段落安全配合伸縮）**：
     - **Given** 使用者調整的小節邊界正好位於目前段落的起點（與前一段交界）或終點（與後一段交界）
     - **When** 預覽並確認套用邊界調整
     - **Then** 前一段的 `end` 或後一段的 `start` 自動配合移動相同秒數，全曲段落維持 `[0, duration]` 連續無縫隙、無重疊；若移動幅度會壓縮相鄰段落低於最小安全長度（如 `< 0.2s`）或覆蓋鄰段已確認和弦區段，系統明確提示影響範圍並阻擋非法壓縮，絕不靜默吞掉鄰段已確認的人工和弦。
  3. **AC-3（全工作室小節邊界與和弦選擇同時生效）**：
     - **Given** 使用者在低頻頻譜下方完成和弦填寫與小節邊界調整並按下安全套用
     - **When** 切換至工作室內任一視圖（包含主工作譜 `ChordSongPage`、歌曲結構頁 `SongStructurePage`、根音／低頻視覺化 `RootPractice`、相對級數／調性面板、Capo 建議與和弦按法圖、以及手機唯讀介紹頁）
     - **Then** 所有視圖看到的小節分界秒數、段落交界與已選和弦**立即且一致生效**（重整頁面後依然一致保留）。
  4. **AC-4（跨層 CAS 原子保護與 Undo／回退安全）**：
     - **Given** 另一分頁同時修改了結構、和弦或工作譜版本，或寫入中途發生驗證錯誤
     - **When** 送出套用請求
     - **Then** 後端 `StudioHarmonyTimingSyncService` 以 All-or-Nothing 原子方式拒絕部分寫入（不會出現「結構改了但主譜或和弦沒改」的不一致狀態），前端完整保留未存草稿；成功套用後各層皆留存歷史紀錄並支援 Undo 復原。
- **建議 TDD 垂直交付切片（Vertical Slices）**：
  - **Slice 6A（領域模型與後端跨層原子同步引擎）**：實作 `AdjacentBoundaryPlanner` + `StudioHarmonyTimingSyncService`（串聯 `song-structure`、`chord-practice`、`root-practice` 格線與 `revisions` 工作譜 `beats`/`chords` 投影、CAS 衝突回退與 Undo 測試）。
  - **Slice 6B（低頻頻譜下方 `SpectrogramChordBarTrack` 互動編輯與全工作室跨頁 E2E 驗證）**：在 `RootSpectrogram` 下方整合小節線拖曳／游標微調、直接填寫和弦、鄰段連動預覽提示，並以 Playwright E2E 驗證套用後主工作譜、結構頁與 Capo／級數視圖同步更新。

---

## 3. 待 PO／外部證據清單（不阻塞工程 Sprint）

| ID | 項目 | 目前狀態 | 說明 |
| :--- | :--- | :--- | :--- |
| `EXT-Q1` | 代表性華語流行歌獨立結構／和聲真值標註 | `awaiting_music_reference` | 工程評估管線已就緒；缺未見曲獨立盲標真值，目前不宣稱跨曲自動辨識準確率。 |
| `EXT-Q2` | 實體 iPhone Safari 與真實行動網路驗收 | `awaiting_physical_device` | Linux WebKit 觸控與 2 小時隔離長測已通過；待 PO 實際用手機自然練習或示範時驗證。 |
| `EXT-BILL` | GCP Cloud Billing 實際月帳單明細核對 | `awaiting_external_report` | `cloud_status.py` 僅為 VM 運行秒數帳本；實際台幣費用須從 Cloud Billing 區分同專案其他服務後核對。 |
| `PO-UX` | 歷史候選（`A14`/`A15`/`A24`）與新上線級數／Capo 主觀順手度 | `awaiting_po_review` | 工程與資料保護均已通過；PO 日常練習有空時自然回饋即可，無須專程跑測試清單。 |

---

## 4. 已交付基線與明確排除範圍（Baseline & Out-of-Scope）

- **已交付上線基線（`done`，詳見 [Backlog_Review_2026-11-23.md](../Backlog_Review_2026-11-23.md)）**：
  - 根音與低頻視覺化 `US1–US6`、歌曲結構整理與沿用 `SS01–SS11`、鎖定段落完整和弦 `SC1–SC5`、手機唯讀現場介紹 `MD1–MD6`、個人雲端維運與學習工具 `M1–M4` / `L1–L2`、上傳重試恢復／資源安全／相對級數／完整 Capo 路徑 `R1–R9`。
- **明確停止／排除範圍（除非 PO 重新立項）**：
  - 自動主旋律轉錄與旋律音符編輯器（已停止並隱藏）；
  - 無新獨立真值下的 Chordino / 去人聲 / 自動調內硬限制小幅調參（`A10`/`A13`/`A16`/`A21` 已實驗否決）；
  - 公開多人帳號平台、外部付費 ASR 自動配詞、即時演奏評分。
