# GuitarScribe Scrum Product & Sprint Backlog

- **最後更新**：2026-12-12
- **Product Owner (PO)**：使用者（Jonas）
- **Scrum 開發團隊（含架構師）**：AI Agent（使用 `$guitarscribe-scrum-team` 技能，遵循 Scrum + SOLID + Red-Green-Refactor TDD）
- **線上基準版本**：`releases/2026-12-10-v1`（App commit `cb5a5a8b46bf64462309854674fc33c240b868f0`，Cloud Run Gateway `guitarscribe-00006-r4s` / `1Gi` RAM；Sprint 2 增量已在本機隔離環境完成全套 TDD 驗證並提交，待 PO 指示後依 `APP_RELEASE_RUNBOOK.md` 部署上雲）

---

## 1. 已完成 Sprint 摘要

### Sprint 2 — `Done (Local Verified; Ready for Cloud Release)`
- **Sprint 2 Goal（本機隔離環境已完整達成）**：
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
| **PBI-06**<br>*(Sprint 2 已完成本機驗證)* | **低頻頻譜下方「我的和弦」填寫與小節邊界調整暨全工作室連動生效**<br>身為抓歌練習者，我希望在低頻頻譜下方的「我的和弦」時間軸直接填寫／修改和弦並調整小節邊界；若動到段落首尾邊界，前後相鄰段落能自動配合伸縮，且套用後整個工作室（低頻圖、歌曲結構、段落和弦、主工作譜／級數／Capo／按法圖）看到的小節邊界與和弦選擇能安全且同時生效。 | - 已實作 `studio_sync.py`、`studio_sync_api.py`、`studioHarmonyTiming.ts`、`SpectrogramChordBarEditor.tsx` 並串聯全工作室視圖，通過後端與真 FastAPI 跨頁 Playwright E2E 驗證。 | `Done (Local)` | `ready_for_release` |
| **PBI-OPT-01**<br>*(Sprint 2 已完成本機驗證)* | **練習完立即休息（`POST /cloud/stop`）與互動感知閒置停機**<br>身為練習者與付費者，我希望抓歌結束時能一鍵讓雲端工作室備份並立即關機結算秒數，且開著分頁未操作時不會無限續命到 2 小時硬上限。 | - 已實作 `host_activity.py` `prepare_stop`、`gateway.py` `/cloud/stop` + `/cloud/csrf` 與 `cloud_toolbar.js` 互動感知續命；待部署時一併為單一 VM 之 `roles/guitarscribeWake` 加入 `compute.instances.stop`。 | `Done (Local)` | `ready_for_release` |
| **PBI-OPT-02**<br>*(Sprint 2 已完成本機驗證)* | **音檔 SHA-256 `stat` 快取與歌曲清單索引加速**<br>身為練習者，我希望切換與儲存段落結構／和弦、或載入雲端歌曲庫時能毫秒級回應，不再因每次 API 重讀 58 MB 音檔而等待 0.6–2.0 秒。 | - 已實作 `song_structure.py` 成熟音檔 `stat` SHA-256 快取與 `host_activity.py` SQLite 家族簽章快取。 | `Done (Local)` | `ready_for_release` |
| **PBI-OPT-03**<br>*(2026-12-11 已完成)* | **GCS 未引用歷史初始發布包清理與 Image 保留策略**<br>身為專案擁有者，我希望清除未被任何 VM metadata 或回退清單引用的重複大型初始發布包，並限制 Artifact Registry 舊 image 數量以長保免費額度內。 | - **已執行驗證**：保留 `bootstrap_release`（`2026-11-20-v3`）、`2026-12-10-v1`、`2026-11-23-v9` 與全部 `backups/`（`1,623,673,527` bytes 一字未動）；經 PO 授權刪除 `releases/2026-11-20-v2/*`（釋放 **`2,133,297,986` bytes / 2.13 GB，Bucket 由 5.90 GB 降至 3.76 GB，減少 36.2%**），並於 Artifact Registry `guitarscribe` 啟用 `keepCount=3` + `>7d` 自動清理策略。 | `Done` | `done` |
| **PBI-OPT-04**<br>*(流量／體驗候選)* | **全曲根音練習低頻降取樣串流（11,025 Hz 單聲道／低頻專用流）**<br>身為練習者，我希望進入全曲根音低頻圖時也能像鎖定段落一樣快速載入，不必每次下載完整 58 MB 雙聲道 44.1 kHz WAV。 | - **OCP/ISP**：擴充音訊端點或快取衍生低頻 WAV（搭配 HTTP Range），與原曲高音質播放分離。<br>- **效益**：全曲低頻圖傳輸量由 **~58 MB 降至 ~3.5 MB（減少 ~94% Egress）**。 | `Ready` | `backlog` |
| **PBI-01**<br>*(原 P1)* | **Stage 快取與拍點／和弦單層重算**<br>身為練習者，我希望在來源音檔不變時能重用已完成階段快取並單獨重算拍點或和弦候選分支，而不必每次重跑全部耗時模型，且不覆寫原分析與我的人工稿。 | - **SRP/OCP**：獨立 `StageCacheKey`（音訊 SHA + 裁切 + engine/model 版本 + 參數）與 `StageCacheStore`。<br>- **資料保護**：缺檔／損毀／取消必 cache miss，未完成取消不得留髒快取；新候選存獨立分支，不重啟自動旋律。 | `Ready`（開始前細化單一切片範圍） | `backlog` |
| **PBI-02**<br>*(原 P2)* | **任意和弦指型套用範圍選擇**<br>身為練習者，我希望為某顆和弦換按法時，能明確選擇套用到「僅此次出現」「目前所選段落」或「全曲同名同低音和弦」，並先看到影響數量、支援 Undo 與重開保留。 | - **SRP/ISP**：純函式 `FingeringScopePlanner` 計算受影響區間與排除條件（不同 slash 低音、手動鎖定保護）。<br>- **OCP**：輸出不可變 patch 接回既有 `SongScore` revision / Undo 流程，不塞入 `App.tsx`。 | `Ready` | `backlog` |
| **PBI-03**<br>*(原 P3)* | **全層統一 TempoMap 與有限變速漂移**<br>身為練習者，我希望針對有弱起（pickup）、不完整小節或局部微幅變速的錄音，能透過統一的時間映射對齊小節與秒數，而不破壞現有手動拍格與已保存練習稿。 | - **LSP/SRP**：先定義單一版本化 `TempoMap` 純領域模型與秒數單調不變條件，涵蓋 pickup、局部 anchors、短和弦與裁切；採漸進式 adapter，不一次硬換全部既有時間層。 | `Needs Refinement`（須先固定單一版本時間契約） | `backlog` |
| **PBI-04**<br>*(原 P4)* | **通用錯誤標註與固定環境資源 Baseline**<br>身為維護者與練習者，我希望能標記特定錄音區間的分析錯誤類別（與核准真值分開），並在固定環境下記錄各 stage CPU/RAM 與耗時基準。 | - **SRP**：錯誤標記獨立 sidecar/table 綁定錄音範圍與原始版本，不當作已核准參考真值；資源量測與業務邏輯解耦。 | `Needs Refinement` | `backlog` |
| **PBI-05**<br>*(原 P5)* | **次要閱譜與伴奏擴充**<br>包含超長全曲列表虛擬化、完整 Nashville 出版譜格式，或錄音 onset 驅動之刷奏型建議（保留現有選段級數與手動刷奏模板）。 | - **OCP/ISP**：視圖層虛擬化與格式轉換器獨立於播放時鐘與保存模型之外。 | `Needs Refinement` | `backlog` |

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
