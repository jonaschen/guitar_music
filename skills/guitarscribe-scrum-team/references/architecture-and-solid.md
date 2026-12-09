# GuitarScribe 架構邊界與 SOLID 實踐規範

架構師在每個 Sprint 的設計階段（Step 2）與重構階段（Step 3 Refactor）依本文件審查程式碼結構。

---

## 1. 系統分層與現有熱點（Architectural Boundaries）

GuitarScribe 分為四個獨立演進的子系統：

1. **個人雲端按需控制層（`guitarscribe/infra/on_demand/`）**
   - `gateway.py`：認證、滾動時數帳本 CAS、VM 喚醒與 h2c 串流代理。
   - `backup_work.py` / `apply_app_release.py` / `release_workspace.py`：SQLite 安全快照備份、純程式 `app-only` 發布交換與既有資料表逐列比對。
2. **分析管線與背景工作層（`guitarscribe/backend/app/{core,analyzers,sources}/`）**
   - `sources/`：上傳串流限制與 YouTube `yt-dlp` 下載（嚴禁 cookie/proxy 繞過驗證）。
   - `analyzers/worker.py` & `core/pipeline.py`：非阻塞背景執行緒／子程序、semaphore 名額擁有權管理、階段耗時紀錄。
3. **練習領域與獨立持久化層（`guitarscribe/backend/app/*_api.py` & `services/`）**
   - 五份獨立 SQLite 各自維護版本與來源契約：
     - `jobs.sqlite3`（分析任務與 `job_retries` 去重表）
     - `song-structure.sqlite3`（歌曲大段、確認旗標與歷史）
     - `root-practice.sqlite3`（低頻根音判斷、小節分段與沿用帳本）
     - `chord-practice.sqlite3`（鎖定段落完整和弦與批次沿用帳本）
     - `learning-practice.sqlite3`（全曲／局部調性假設與時間依據）
   - 原 `SongScore` 修訂與上述練習稿分開儲存，**禁止**跨庫直接覆寫或互相替代。
4. **前端互動與音訊時鐘層（`guitarscribe/frontend/src/`）**
   - **架構熱點警示**：`App.tsx`（約 187 KB）與後端 `api.py`（約 52 KB）已是歷史累積熱點。新功能**必須**拆分為獨立領域模組／Hook／Router，只在這兩個入口做最小接線（wiring）。

---

## 2. SOLID 五大原則在 GuitarScribe 的具體落地

### S — Single Responsibility Principle（單一職責原則）
- **後端三層分離**：
  1. `*_api.py`（FastAPI Router）：僅負責 HTTP 參數驗證、狀態碼（如 `409 Conflict`、`404`、`429`）映射與背景 worker 委派。
  2. 純領域／樂理／演算法模組（如 `chordTheory`、`capo` 評分、TempoMap 換算、Cache Key 計算）：**無 I/O、無 SQLite、無全域狀態**，輸入純資料結構、輸出確定性結果。
  3. Store / Repository：專責 SQLite 交易、WAL/backup 相容性、CAS 版本比對與來源雙雜湊檢查。
- **前端三層分離**：
  1. 純計算模組（`.ts`，如 `chordTheory.ts`、`rootReuse.ts`、`songStructureDocument.ts`）：純函式處理時間區間裁切、級數換算、草稿合併，可直接做毫秒級單元測試。
  2. 狀態與 API Hook（`use*.ts`）：封裝 fetch、CAS 衝突處理、`sessionStorage` 離線草稿與過期舊回覆丟棄（stale response guard）。
  3. 展示元件（`.tsx`）：專注渲染、無障礙標籤與窄螢幕（390px）響應式排版，不含複雜資料轉換。

### O — Open/Closed Principle（開放封閉原則）
- **資料結構相容擴充**：SQLite 新增功能優先採用向後相容的附加表（例如 `job_retries`）或可選欄位預設值，確保舊版人工稿零損毀、程式回退（rollback）無須刪表或還原舊 DB。
- **策略化擴充**：
  - 新增「Stage Cache 與單層重算（P1）」時，以獨立 `StageCacheStore` 與明確版本化的 `StageCacheKey` 包裝既有 analyzer stage，不改寫原無快取呼叫端的語意。
  - 新增「指型套用範圍（P2）」時，以統一的 `FingeringScopeSelector`（`occurrence` / `section` / `song_exact_chord`）產生不可變 patch，重用既有 `SongScore` revision 與 Undo 管線。

### L — Liskov Substitution Principle（里氏替換原則）
- **時間與和聲契約一致性**：無論使用固定拍格（`ChordSongPage`）、無確認拍格時間表（`ChordTimelinePage`）或未來的統一 `TempoMap`（P3），所有時間轉換介面都必須保證：
  - 秒數單調遞增、不產生負長度或重疊區間；
  - 未確認／休止（`N` / `N.C.`）區段絕不偷偷補入預設大三和弦或合成伴奏事件；
  - 唯讀視圖切換（如羅馬／數字級數顯示、手機唯讀介紹頁）替換呈現方式時，底層已保存資料與音訊播放行為 **100% 不變**。

### I — Interface Segregation Principle（介面隔離原則）
- **窄介面依賴**：
  - 唯讀分析或樂理元件（如 `ChordDegreeView`、`RecordingPitchEnergy`、`MobileDemoPage`）的 props 不得接收寫入／覆寫整份 Score 的 callback，從型別層杜絕誤寫稿。
  - 後端內部服務傳遞明確的 Value Object / TypedDict / Pydantic 小模型（如 `SourceIdentity(audio_sha256, source_start, duration, analysis_fingerprint)`），不把整個龐大的 HTTP Request 或完整 DB dump 往下傳。

### D — Dependency Inversion Principle（依賴反轉原則）
- **外部依賴可注入、可替換**：
  - 系統程序、外部 CLI（`gcloud`、`ffmpeg`、`yt-dlp`、Demucs）、時鐘（`clock`）與網路請求透過參數或介面注入（參考 `skills/guitarscribe-autopilot/scripts/cloud_status.py` 的 `runner` / `fetch` 設計）。
  - 瀏覽器音訊播放透過抽象音訊控制器協調互斥（例如開啟理論參考音必先暫停原曲、`pagehide` 必停止發聲），讓測試可在無實體音效卡的 Headless Chromium / WebKit 下精確斷言發聲來源數（如原曲練習 `1 source / 0 synthetic oscillator`）。
