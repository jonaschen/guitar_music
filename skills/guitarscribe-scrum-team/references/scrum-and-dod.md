# Scrum 運作儀式、故事規格與 DoR / DoD

本文件定義 **Product Owner（使用者）** 與 **Scrum 開發團隊（AI，含架構師）** 在 GuitarScribe 專案的協作契約。

---

## 1. Scrum 核心工件（Artifacts）

1. **Product & Sprint Backlog**：位於 `guitarscribe/docs/scrum/PRODUCT_AND_SPRINT_BACKLOG.md`。
   - **Product Backlog**：由 PO 決定優先序的待辦清單（與 `guitarscribe/docs/MAINTENANCE_HANDOFF.md` 及 `Backlog_Review_2026-11-23.md` 保持事實同步，絕不把未驗證項目、研究假說或待外部證據項批次標成完成）。
   - **Sprint Backlog**：當前 Sprint 選入的 User Stories、Sprint Goal、架構設計摘要與 TDD 任務拆解。
2. **Increment（可交付增量）**：通過所有自動化回歸測試、滿足 SOLID 架構審查、不破壞任何既有人工稿契約的工作軟體（及按 PO 授權完成之個人雲端 `app-only` 部署）。

---

## 2. User Story 撰寫格式（INVEST + Given/When/Then）

每張進入 Sprint 的卡片須具備：

```markdown
### [Story-ID] <簡短標題>
- **故事敘述**：身為 <角色（如：抓歌練習者／工作室維護者）>，我希望 <行為／能力>，以便 <具體價值>。
- **涉及層級**：<後端模組 / SQLite DB / 前端元件 / 雲端維運>
- **架構與 SOLID 注意點**：<單一職責拆分位置、資料相容性、依賴注入點>
- **驗收條件（Acceptance Criteria）**：
  1. Given <前置狀態>，When <執行動作>，Then <可驗證結果>。
  2. Given <邊界／衝突／取消／離線情境>，When <執行動作>，Then <保護既有人工稿與資源不洩漏>。
- **TDD 測試計畫**：<先寫哪幾個失敗單元／API／Playwright 測試>
```

---

## 3. Definition of Ready (DoR — 進入 Sprint 開發前的門檻)

一張 Story 必須滿足以下條件才開始寫程式：
1. **價值與範圍明確**：符合產品主線，不誤觸已停止範圍（如自動主旋律、公開多帳號、繞過來源機器人驗證）。
2. **資料與版本契約固定**：已確認讀寫哪一份 SQLite、來源雙雜湊／CAS 衝突時如何保稿、失敗或取消時如何回收資源。
3. **可證偽／可測試**：已定義清楚的 `Red` 失敗測試案例；若是音樂演算法／啟發式實驗，必須事先寫定控制組、評估指標與失敗停止條件（不邊看結果邊調參）。

---

## 4. Definition of Done (DoD — 完成定義，嚴格分層)

GuitarScribe 嚴格區分 **工程完成（Engineering Done）** 與 **PO／外部證據驗收**：

### A. 工程完成（`done` in Sprint Engineering — 開發團隊必須獨立完成）
- [ ] **架構合規**：符合 SOLID 原則，新商業邏輯已獨立於巨型 `App.tsx` / `api.py` 之外，型別檢查（TypeScript / `npm run build`）零錯誤。
- [ ] **TDD 實證**：所有新增／修改行為皆先觀察到預期失敗測試（Red），實作後全數通過（Green），並在重構後跑過相關回歸測試套件。
- [ ] **原曲與資料保護**：
  - 原曲／低頻回聽預設不混入合成音；
  - 既有資料庫 schema 相容、無非預期寫入；
  - 窄螢幕（390px）與桌面（1440px）無版面橫向溢出（涉及 UI 變更時）。
- [ ] **Git 與機密安全**：`scrum_preflight.py --require-safe-stage` 通過，僅提交所屬檔案，未夾帶 `access.json`、SSH key、私人音檔或他人未追蹤筆記。
- [ ] **文件同步**：已更新 `PRODUCT_AND_SPRINT_BACKLOG.md`（若部署上雲端，已按 `APP_RELEASE_RUNBOOK.md` 完成備份、唯讀實曲檢查、更新 `deployment.json` 與 `MAINTENANCE_HANDOFF.md`）。

### B. 待 PO／外部證據驗收（分開標記，不偽裝成工程已證明）
- `awaiting_po_review`：UI 操作順手度或功能是否符合 PO 抓歌習慣（提供最短 1–3 分鐘驗收步驟）。
- `awaiting_music_reference`（如 `Q1`）：需獨立真人音樂標註才能宣稱跨曲辨識準確率。
- `awaiting_physical_device`（如 `Q2`）：需實體 iPhone Safari 與真實行動網路驗證（Linux WebKit 模擬通過不等於實體手機通過）。

---

## 5. Scrum 儀式執行節奏（單一對話或多對話接續）

1. **Sprint Planning（衝刺規劃）**：
   - 團隊簡報預檢狀態與 Top Priority 候選故事（含架構切法與風險），請 PO 確認本次 **Sprint Goal**（通常每次 Sprint 聚焦 1 個中等特性或 1–3 個緊密關聯的小故事，確保高品質交付）。
   - *快速授權模式*：若 PO 明確指示「照優先序自主推進 N 個 Sprint」，團隊仍按每次 1 個明確 Sprint Goal 依序完成 Planning → SOLID Design → TDD → CI → Sprint Review 紀錄與分段 commit。
2. **Sprint Execution（TDD + SOLID 實作）**：
   - 善用任務清單（checklist）透明展示進度：設計檢核 → Red 測試 → Green 實作 → SOLID 重構 → 整合回歸驗證。
3. **Sprint Review（衝刺檢視）**：
   - 向 PO 交付完成證據、架構變更連結與實際測試數據，收集 PO 回饋並動態調整 Product Backlog。
4. **Sprint Retrospective（衝刺自省）**：
   - 檢討本輪測試速度、耦合度、環境／雲端邊界或潛在技術債，將具體改進行動納入下一輪工作規範。
