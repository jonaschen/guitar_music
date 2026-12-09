# GuitarScribe Scrum Product & Sprint Backlog

- **最後更新**：2026-12-09
- **Product Owner (PO)**：使用者（Jonas）
- **Scrum 開發團隊（含架構師）**：AI Agent（使用 `$guitarscribe-scrum-team` 技能，遵循 Scrum + SOLID + Red-Green-Refactor TDD）
- **線上基準版本**：`releases/2026-11-23-v9`（App commit `1de9ee21255a560138b250fa0ec97aff81e444fc`；交接基準見 [MAINTENANCE_HANDOFF.md](../MAINTENANCE_HANDOFF.md)）

---

## 1. 目前 Sprint 狀態（Sprint 1 — 待 Sprint Planning 拍板）

- **狀態**：`Planning`（等待 PO 選定或確認 Sprint 1 Goal）
- **已完成基礎建設（Sprint 0 / Tooling）**：
  - 建立專案專屬技能 `skills/guitarscribe-scrum-team/`（含角色契約、SOLID 架構規範、Scrum DoR/DoD、TDD 手冊，以及經 TDD 驗證之 `scrum_preflight.py` 安全預檢工具）。
  - 設定 `.agents/skills.json` 與本機環境安裝連結，完成唯讀雲端巡檢（入口 Ready、VM 正常休息 `can_wake=true`、最近完整可還原備份 `20261123T132105Z`）。

---

## 2. Product Backlog（待開發工程項目 — 依目前交接優先序排列）

PO 可隨時依日常抓歌練習痛點新增、調整順序或拆解以下項目：

| 優先序 / ID | 使用者故事（User Story） | 架構與 SOLID 設計重點 | DoR 狀態 | 狀態 |
| :--- | :--- | :--- | :--- | :--- |
| **PBI-01**<br>*(原 P1)* | **Stage 快取與拍點／和弦單層重算**<br>身為練習者，我希望在來源音檔不變時能重用已完成階段快取並單獨重算拍點或和弦候選分支，而不必每次重跑全部耗時模型，且不覆寫原分析與我的人工稿。 | - **SRP/OCP**：獨立 `StageCacheKey`（音訊 SHA + 裁切 + engine/model 版本 + 參數）與 `StageCacheStore`。<br>- **資料保護**：缺檔／損毀／取消必 cache miss，未完成取消不得留髒快取；新候選存獨立分支，不重啟自動旋律。 | `Ready`（開始前細化單一切片範圍） | `backlog` |
| **PBI-02**<br>*(原 P2)* | **任意和弦指型套用範圍選擇**<br>身為練習者，我希望為某顆和弦換按法時，能明確選擇套用到「僅此次出現」「目前所選段落」或「全曲同名同低音和弦」，並先看到影響數量、支援 Undo 與重開保留。 | - **SRP/ISP**：純函式 `FingeringScopePlanner` 計算受影響區間與排除條件（不同 slash 低音、手動鎖定保護）。<br>- **OCP**：輸出不可變 patch 接回既有 `SongScore` revision / Undo 流程，不塞入 `App.tsx`。 | `Ready` | `backlog` |
| **PBI-03**<br>*(原 P3)* | **全層統一 TempoMap 與有限變速漂移**<br>身為練習者，我希望針對有弱起（pickup）、不完整小節或局部微幅變速的錄音，能透過統一的時間映射對齊小節與秒數，而不破壞現有手動拍格與已保存練習稿。 | - **LSP/SRP**：先定義單一版本化 `TempoMap` 純領域模型與秒數單調不變條件，涵蓋 pickup、局部 anchors、短和弦與裁切；採漸進式 adapter，不一次硬換全部既有時間層。 | `Needs Refinement`（須先固定單一版本時間契約） | `backlog` |
| **PBI-04**<br>*(原 P4)* | **通用錯誤標註與固定環境資源 Baseline**<br>身為維護者與練習者，我希望能標記特定錄音區間的分析錯誤類別（與核准真值分開），並在固定環境下記錄各 stage CPU/RAM 與耗時基準。 | - **SRP**：錯誤標記獨立 sidecar/table 綁定錄音範圍與原始版本，不當作已核准參考真值；資源量測與業務邏輯解耦。 | `Needs Refinement` | `backlog` |
| **PBI-05**<br>*(原 P5)* | **次要閱譜與伴奏擴充**<br>包含超長全曲列表虛擬化、完整 Nashville 出版譜格式，或錄音 onset 驅動之刷奏型建議（保留現有選段級數與手動刷奏模板）。 | - **OCP/ISP**：視圖層虛擬化與格式轉換器獨立於播放時鐘與保存模型之外。 | `Needs Refinement` | `backlog` |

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
