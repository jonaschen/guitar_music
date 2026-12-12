# GuitarScribe 工作紀錄與跨 Session 接手手冊（2026-12-13）

本文件整理了本輪對話建立的 **Scrum + SOLID + 嚴格 TDD 工作模式**、**Sprint 0 ～ Sprint 2 完整工程與雲端維運紀錄**、**當前線上生產環境基準**，以及 **下一個 Session 的三分鐘接手流程與 Sprint 3 候選待辦**。

---

## 一、下一個 Session 三分鐘接手 SOP

新 Session 啟動後，**嚴禁**依賴舊聊天記憶、舊 Roadmap checkbox 或猜測線上狀態。請依序執行以下 4 步唯讀預檢（不會喚醒雲端 VM、不會讀取或印出任何憑證）：

### 1. 必讀入口文件（按順序）
1. 根目錄 [AGENTS.md](../../../AGENTS.md)：最高工作規則與安全紅線。
2. [MAINTENANCE_HANDOFF.md](../MAINTENANCE_HANDOFF.md)：線上版本、資料位置、故障處置與發布規範。
3. 本文件 `SESSION_WORKLOG_AND_HANDOFF_2026-12-12.md` 與 [PRODUCT_AND_SPRINT_BACKLOG.md](PRODUCT_AND_SPRINT_BACKLOG.md)：掌握最新 Scrum 進度與待辦優先序。
4. 專案技能 [skills/guitarscribe-scrum-team/SKILL.md](../../../skills/guitarscribe-scrum-team/SKILL.md)（開發／重構／測試必讀）與 [skills/guitarscribe-autopilot/SKILL.md](../../../skills/guitarscribe-autopilot/SKILL.md)（雲端巡檢／備份／發布必讀）。

### 2. 必跑唯讀預檢指令（在 Git 根目錄 `/home/jonas/gemini-home/music_analysis`）
```bash
# 1. 檢查 Git 工作樹、未追蹤私人檔案與最近提交
git status --short
git log -6 --oneline

# 2. Scrum 預檢與安全閘門（檢查線上宣告版本、測試 Python runtime 與暫存區安全）
python3 skills/guitarscribe-scrum-team/scripts/scrum_preflight.py --repo "$PWD"

# 3. 個人雲端唯讀狀態檢查（檢查 VM 休息/運行、Gateway revision、時數帳本與最新備份清單，不喚醒 VM）
python3 skills/guitarscribe-autopilot/scripts/cloud_status.py --repo "$PWD"

# 4. 效能與 GCP 成本唯讀巡檢（檢查 Cloud Run 路由延遲 p50/p95、Egress 流量、閒置率與儲存容量）
python3 skills/guitarscribe-scrum-team/scripts/perf_cost_monitor.py --repo "$PWD"
```

### 3. 可直接複製給下一個 Session 的開場接手提示詞（Prompt）
```text
請啟用 $guitarscribe-scrum-team 技能，先讀 guitarscribe/docs/MAINTENANCE_HANDOFF.md、guitarscribe/docs/scrum/SESSION_WORKLOG_AND_HANDOFF_2026-12-12.md 與 guitarscribe/docs/scrum/PRODUCT_AND_SPRINT_BACKLOG.md，並執行 scrum_preflight.py 與 cloud_status.py 核對目前 Git 與雲端狀態。確認無誤後向我（Product Owner）簡報現況並對齊 Sprint 3 目標。
```

---

## 二、團隊運作模式契約（Scrum + SOLID + Red-Green-Refactor TDD）

### 1. 角色分工
- **Product Owner (PO)**：**使用者（Jonas）**
  - 決定產品方向、使用者故事價值與 Backlog 優先序。
  - 核准雲端資源異動（如刪除未引用歷史發布包、正式部署時機）與最終人耳聽感／實機順手度驗收。
- **Scrum 開發團隊（含系統架構師）**：**AI Agent（`$guitarscribe-scrum-team`）**
  - 跨職能涵蓋：**系統架構師**（把關 SOLID、多 SQLite 隔離與跨層 CAS 原子性）、**後端／音訊工程師**、**前端互動工程師**、**QA／雲端 FinOps 可靠度工程師** 與 **Scrum 引導職能**。
  - 自行完成技術排錯、自動化測試與 CI 驗證，不把跑測試或查 log 推給 PO。
  - **本機與雲端隔離原則**：當 PO 正在雲端練習（VM `RUNNING`）時，團隊僅做唯讀巡檢與**本機隔離環境 TDD 開發**，絕不中途重啟或部署干擾練習；待本機全套測試與安全閘門通過、且獲 PO 授權後，才由單一負責 Session 按 [APP_RELEASE_RUNBOOK.md](../APP_RELEASE_RUNBOOK.md) 部署上線。

### 2. SOLID 架構閘門（寫碼前檢核）
- **S (SRP)**：FastAPI 路由、純領域規劃器（如 `AdjacentBoundaryPlanner`、`studioHarmonyTiming.ts`）、SQLite Store 與 React 互動元件職責分離，禁止繼續把商業邏輯塞進巨型 `App.tsx` 或 `api.py`。
- **O (OCP)**：新增快取、同步或成本巡檢規則採擴充點／獨立模組（如 `StudioSyncStore` 惰性建表、`perf_cost_monitor.py` 規則陣列），不破壞舊版資料與既有 API 相容性。
- **L (LSP)**：跨層投影遵守既有不變條件（秒數單調遞增、無和弦 `N.C.` 轉樂譜休止、`original_symbol` 原分析證據不可竄改）。
- **I (ISP)**：前端元件只收最小必要 props（如 `RootSpectrogram` 透過選填 `studioBars` 與 `studioEditor` 擴充，不影響純唯讀手機介紹頁）。
- **D (DIP)**：雲端巡檢、停機備份與同步服務皆支援依賴注入（如 `runner`、`backup_runner`、各 Store），單元測試可在毫秒級離線驗證，零真實雲端副作用。

### 3. 嚴格 TDD 與五大安全紅線（不可違反）
1. **先紅後綠（Red → Green → Refactor）**：任何新功能或 Bug 修復必須先寫失敗測試並**親眼執行確認因預期規格缺口失敗（Red）**，再寫最小實作轉綠（Green）並重構（Refactor）。絕不放寬測試斷言來掩蓋競態或失敗。
2. **8 GiB 本機記憶體保護**：本機 Python 為 `/home/jonas/.cache/guitarscribe-runtime/bin/python`；**嚴禁同時並行**執行完整後端 `pytest`、`npm run build` 與多套 Playwright 瀏覽器測試，必須單序列執行以免 OOM 或假性逾時。
3. **正式人工稿唯一權威保護**：雲端 VM `/srv/guitarscribe/work`（現有 26 首歌、6 份 SQLite DB、163 個原檔）是唯一正式資料。本機 `guitarscribe/output/` 是舊獨立副本；發布只能用 `prepare_release.py --app-only`，**嚴禁**回灌本機 `work` 或初始 `personal-work.tar.gz`。
4. **產品主線邊界**：核心主線為「歌曲結構 → 鎖定段落 → 原曲／低頻回聽（**預設零合成音**） → 人工根音／和弦與小節邊界同步 → 調性級數／重複段比較沿用 → Capo 按法」。自動主旋律已停止並隱藏；個人雲端不擴張為公開多人平台。
5. **Git 工作樹與機密安全**：工作樹長期存有 PO 私人音檔（`.mp3`/`.wav`）、截圖、顧問筆記與 `.tsbuildinfo` 修改。**嚴禁** `git add .`、`git clean` 或 `git reset --hard`；只 `git add <明確負責檔案>`，且每次 `commit` 前必跑：
   ```bash
   python3 skills/guitarscribe-scrum-team/scripts/scrum_preflight.py --repo "$PWD" --require-safe-stage
   ```
   確認 `"staged_secret_gate_passed": true`，且永不讀取／輸出 `access.json`、SSH key 或 token。

---

## 三、本輪完整工作紀錄（2026-12-10 ～ 2026-12-13）

### 1. 專案盤點與 Sprint 0 — 建立 Scrum 開發團隊技能（Commit `dd5f59b`）
- 盤點全專案 45 則 User Stories、使用者故事地圖與 137 條歷史 Backlog 真實完成狀態。
- 建立並安裝專案技能 `skills/guitarscribe-scrum-team/`（含 `SKILL.md`、`references/` 三份架構／Scrum／TDD 規範、`scripts/scrum_preflight.py` 與單元測試），註冊於 `.agents/skills.json` 與 `AGENTS.md`，並初始化 `PRODUCT_AND_SPRINT_BACKLOG.md`。

### 2. Sprint 1 — 線上大音檔 OOM 事故恢復與永久根治（Commits `cb5a5a8`, `08cb131`）
- **根因診斷**：PO 練習《梁靜茹 – 愛久見人心》（59.87 MB WAV）連續產生低頻圖時，Cloud Run `gateway`（512 MiB）因全檔串流緩衝達 533 MiB OOM 重啟；且容器熱替換期間 Direct VPC 單靠 `sourceTags: ["guitarscribe-gateway"]` 發生 SYN 掉包，卡在 `preparing` / `503`。
- **交付與驗證（`releases/2026-12-10-v1` + Gateway `guitarscribe-00006-r4s`）**：
  - `S1-01`：確認專用子網 `guitarscribe-private`（`10.88.0.0/24`）無其他服務共用，於防火牆 `guitarscribe-gateway-to-vm` 補齊 `sourceRanges: 10.88.0.0/24`，並將 Cloud Run 升至 `1Gi` RAM。
  - `S1-02`：[gateway.py](../../../guitarscribe/infra/on_demand/gateway.py) 實作固定 `64 KiB`（`STREAM_CHUNK_BYTES = 65536`）零拷貝 `memoryview` 串流背壓保護（容器內 56/56 測試 0 skip 通過）。
  - `S1-03`：抽離 [spectrumAudioLoader.ts](../../../guitarscribe/frontend/src/spectrumAudioLoader.ts) 實作 RIFF/WAVE header 探測（`bytes=0-4095`）＋HTTP `206` Range PCM 區段裁切（含 WebKit 5 ms 重取樣保護邊界與防 Worker detach 之 40 MiB LRU 快取）。正式站鎖定 15 秒段實測僅傳送 **2.88 MB（節省 95.2% 流量）**。

### 3. 效能與 GCP 成本持續監控建設 + `PBI-OPT-03` 儲存清理（Commits `4d0a286`, `ae90927`）
- 以 TDD 建立唯讀巡檢腳本 [perf_cost_monitor.py](../../../skills/guitarscribe-scrum-team/scripts/perf_cost_monitor.py)（8/8 單元測試通過），自動分析 Cloud Run 路由 `p50`/`p95` 延遲與 Egress 占比、VM 2 小時硬上限空轉率，以及 GCS / Artifact Registry / Persistent Disk 成本結構。
- **發現兩大隱藏瓶頸**：
  1. `/song-structure` 與 `/chord-practice` 每次讀存都從 `pd-standard` 硬碟重讀整份 58 MB WAV 算 SHA-256（導致 JSON API 延遲達 `534–878 ms`）；
  2. 練習結束無一鍵關機按鈕且開著分頁每 60 秒無條件送 `visible` 心跳，導致 20% 會話空燒滿 2 小時硬上限。
- **`PBI-OPT-03`（PO 授權線上執行完成）**：確認 VM `guitarscribe-release` metadata 指向 `releases/2026-11-20-v3` 後，刪除無引用的重複初始包 `releases/2026-11-20-v2/*`（釋放 **`2,133,297,986` bytes / 2.13 GB**，Bucket 由 `5.90 GB` 降至 `3.76 GB`，減少 **36.2%**），並為 Artifact Registry `guitarscribe` 設定保留最新 3 版與清理逾 7 天被取代舊版之政策。

### 4. Sprint 2 — 頻譜下方和弦／小節全工作室連動同步、快取加速與一鍵備份休息（Commits `963b3c6`, `f5e4146`, `4191a0c`, `b79b4fe`）
- **`PBI-06`（低頻頻譜下方「我的和弦」填寫、小節邊界調整、前後段落配合與全工作室同步生效）**：
  - 後端新增 [studio_sync.py](../../../guitarscribe/backend/app/services/studio_sync.py) 與 [studio_sync_api.py](../../../guitarscribe/backend/app/studio_sync_api.py)（`GET /studio-state`、`POST /studio-sync`、`POST /studio-sync/undo`）：實作前後相鄰段落交界自動伸縮（`plan_adjacent_section_bounds`）、鄰段已確認和弦保護（防靜默覆蓋）、跨 `song-structure` / `chord-practice` / `revisions` / 惰性 `studio-sync` 的 All-or-Nothing CAS 原子同步與 Undo，同時保持 `jobs.sqlite3` 原分析 100% 唯讀不變。
  - 前端新增 [studioHarmonyTiming.ts](../../../guitarscribe/frontend/src/studioHarmonyTiming.ts) 與 [SpectrogramChordBarEditor.tsx](../../../guitarscribe/frontend/src/SpectrogramChordBarEditor.tsx)，直接嵌入 [RootSpectrogram.tsx](../../../guitarscribe/frontend/src/RootSpectrogram.tsx)「我的和弦」下方並疊加小節分界線；串聯 [SectionChordPractice.tsx](../../../guitarscribe/frontend/src/SectionChordPractice.tsx)、[RootPractice.tsx](../../../guitarscribe/frontend/src/RootPractice.tsx)、[MobileDemoPage.tsx](../../../guitarscribe/frontend/src/MobileDemoPage.tsx) 與主工作譜 [App.tsx](../../../guitarscribe/frontend/src/App.tsx)（`ChordSongPage`），讓整個工作室的小節邊界與和弦選擇同時生效。
- **`PBI-OPT-02`（SHA-256 `stat` 快取與歌曲庫簽章快取）**：
  - [song_structure.py](../../../guitarscribe/backend/app/services/song_structure.py) 加入 50 ms 檔案成熟度門檻與 `(resolved_path, st_dev, st_ino, st_size, st_mtime_ns, st_ctime_ns)` 雙次 `stat` 快取；[host_activity.py](../../../guitarscribe/infra/on_demand/host_activity.py) 加入 SQLite 主檔＋`-wal`/`-shm`/`-journal` 家族簽章快取。正式站唯讀實測 `/chord-practice` 由 `1229.7 ms` 降至 **`75.6 ms`（快 16 倍）**、`/backend/cloud/library` 由 `301.4 ms` 降至 **`53.9 ms`（快 5.6 倍）**。
- **`PBI-OPT-01`（一鍵「備份並休息」`POST /cloud/stop` 與互動感知續命）**：
  - VM 端 `/cloud/prepare-stop` 攔截執行中分析（`409`）並強制先完成不可變備份（失敗回 `503` 絕不關機）；單一 VM 範圍 `roles/guitarscribeWake` 補上 `compute.instances.stop`；Gateway 新增 `GET /cloud/csrf` 與 `POST /cloud/stop`；[cloud_toolbar.js](../../../guitarscribe/infra/on_demand/cloud_toolbar.js) 新增「備份並休息」按鈕並改為僅在播放中或近 5 分鐘有實際互動才發送 `visible` 心跳。
  - 正式站實測 `POST /cloud/stop` 自動完成備份 `20261212T230418Z`、優雅關機至 `TERMINATED`，並即時**退還 `8,632` 秒（2.4 小時）未用預留時數**。
- **驗證總結**：本機與容器實跑後端 `1,492` 項、雲端套件 `123` 項（0 skip）、Playwright 跨瀏覽器與全端 `140` 項、技能腳本 `8` 項全綠；遠端 GitHub Actions CI Run `4898416` 三大工作全數通過（`✓`）。完整發布證據見 [cloud-update-2026-12-12-sprint2.json](../evaluation/cloud-update-2026-12-12-sprint2.json)。

---

## 四、當前線上生產環境基準快照（截至 2026-12-13）

| 項目 | 當前線上基準值 | 核對位置／備註 |
| :--- | :--- | :--- |
| **公開入口** | `https://guitarscribe-324350766154.asia-east1.run.app` | 匿名 `401`；Basic Auth + 同源 CSRF 保護 |
| **線上 App 版本** | **`releases/2026-12-12-v2`** | App commit `4191a0c4b6022203aeb6176f17aa94cf800041fe`<br>SHA256 `4203bb1f6ce0832a64d44614812d00f8187fd99e9c7f515526cf191deba003ec`<br>前端資源 `index-DMdVb-OO.js` / `index-e2fhbcCH.css` |
| **App 可回退位置** | `/srv/guitarscribe/releases/2026-12-12-v2/previous` | 內含前版 `releases/2026-12-10-v1`（commit `cb5a5a8`）完整 `app` 與 `site` |
| **Cloud Run Gateway** | **`guitarscribe-00007-lkf`**（`1Gi` RAM、`h2c`） | Image `asia-east1-docker.pkg.dev/hanana-491223/guitarscribe/gateway@sha256:e06df1e9e427e2673847dcae4e6554fc4333c6d7ab47ad31720b3225b7874aab`（前版 `sha256:fed46c46...`） |
| **VM 與帳本狀態** | `TERMINATED`（`state=stopped`、`can_wake=true`） | 正常休息待命；滾動 31 天帳本已用 `45,918` 秒／剩餘 `98,082` 秒（上限 `144,000` 秒 = 40 小時） |
| **正式資料與最新備份** | **26 首歌、6 份 DB、163 個原檔（共 169 檔）** | 最新驗證備份：`backups/manifests/20261212T230418Z-f404a069a75c40f9894c9a62b7e1b512.json`<br>（generation `1797116748898521`、SHA256 `9267b7f724ac5ccb716fe4df94ac0f75404bb23123884ce05cfd2398e6e679ea`） |

---

## 五、下一個 Session（Sprint 3）待辦切入點與邊界

詳細規格與驗收條件統一維護於 [PRODUCT_AND_SPRINT_BACKLOG.md](PRODUCT_AND_SPRINT_BACKLOG.md)：

### 1. 可直接選入 Sprint 3 的 Ready 工程項目
1. **`PBI-OPT-04`｜全曲根音練習（`/root-practice/audio`）低頻專用降取樣串流**：將全曲低頻圖載入由完整 ~58 MB 44.1 kHz 雙聲道 WAV 改為 ~3.5 MB `11,025 Hz` 低頻分析專用流（減少全曲低頻圖 ~94% Egress 流量與等待時間，與原曲高音質播放分離）。
2. **`PBI-01`｜Stage 快取與拍點／和弦單層重算**：以音訊 SHA + 裁切 + engine/model 版本 + 參數建立 `StageCacheKey`，支援單層重算拍點或和弦候選分支而不覆寫原分析與人工稿（缺檔／損毀／取消必 cache miss）。
3. **`PBI-02`｜任意和弦指型套用範圍選擇**：換和弦按法時可選「僅此次出現」「目前所選段落」或「全曲同名同低音和弦」，預覽影響數量並支援 Undo（區分不同 slash 低音與手動鎖定指型）。
4. **後續需先 Refinement 項目**：`PBI-03`（全層統一 `TempoMap` 與有限變速漂移）、`PBI-04`（通用錯誤標註與固定環境資源 Baseline）、`PBI-05`（超長譜虛擬化／完整 Nashville 譜／onset 刷奏建議）。

### 2. 外部證據與明確排除範圍（不阻塞工程 Sprint，亦不可假裝已完成）
- **待外部／PO 自然回饋**：`EXT-Q1`（未見曲獨立盲標音樂真值）、`EXT-Q2`（實體 iPhone Safari 與行動網路體驗）、`EXT-BILL`（GCP Cloud Billing 實際台幣帳單明細核對）、`PO-UX`（日常抓歌對新上線頻譜和弦／小節同步與「備份並休息」的主觀順手度回饋）。
- **明確停止／排除範圍**：除非 PO 重新立項，不重啟自動主旋律轉錄、不做無新真值之 Chordino 微調、不擴張為公開多人帳號平台。
