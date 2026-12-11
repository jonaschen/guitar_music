# GuitarScribe TDD 循環與驗證指令手冊

所有功能開發與缺陷修復一律執行 **Red → Green → Refactor**，未觀察到預期的失敗測試前不寫產品實作碼。

---

## 1. Red → Green → Refactor 標準步驟

1. **Red（證明測試有效且缺口存在）**
   - 針對單一行為缺口或 User Story 驗收條件撰寫最小測試案例：
     - 純演算法／樂理／Repository：寫後端 `pytest` 或前端純函式測試。
     - API 契約／CAS 衝突／背景 worker：寫 FastAPI 測試（隔離臨時目錄與臨時 SQLite，**絕不讀寫正式歌**）。
     - 使用者互動／音訊互斥／窄螢幕排版：寫 Playwright 測試。
   - 執行該測試，確認失敗訊息**精準反映尚未實作的規格或重現的 Bug**（而非 import 拼錯或環境壞掉）。
2. **Green（最小可行通過）**
   - 實作通過該測試所需的最簡乾淨程式碼。
   - 重跑該測試確認轉綠。
3. **Refactor（套用 SOLID 重構）**
   - 檢查職責是否單一（SRP）、依賴是否可注入（DIP）、介面是否最小化（ISP）、命名與型別是否清晰。
   - 重構後重跑單元測試與同模組回歸測試，確保零退步。

---

## 2. 本機標準測試環境與指令

> **注意**：
> - 本機已安裝完整後端依賴的 Python 為 `/home/jonas/.cache/guitarscribe-runtime/bin/python`（不要誤用可能缺 FastAPI 的 `.venv`）。
> - 本機為 8 GiB RAM 主機：**禁止**同時並行跑完整後端測試、前端 production build 與多瀏覽器 Playwright，避免記憶體競爭造成假性逾時。
> - 完整 CI 定義以 `.github/workflows/ci.yml` 為準。

### A. 技能與提交前安全預檢
```bash
# 在 Git 根目錄
python3 -m unittest discover -s skills/guitarscribe-scrum-team/scripts -p 'test_*.py' -v
python3 -m unittest skills/guitarscribe-autopilot/scripts/test_cloud_status.py -v
python3 skills/guitarscribe-scrum-team/scripts/scrum_preflight.py --repo "$PWD" --require-safe-stage
python3 skills/guitarscribe-scrum-team/scripts/perf_cost_monitor.py --repo "$PWD"
```

### B. 後端單元與 API 測試（`guitarscribe/backend`）
```bash
# 針對單一模組快速 Red/Green 循環（範例）
cd guitarscribe/backend
/home/jonas/.cache/guitarscribe-runtime/bin/python -m pytest tests/test_jobs.py -q

# 跑完整後端回歸套件
cd guitarscribe/backend
/home/jonas/.cache/guitarscribe-runtime/bin/python -m pytest tests -q
```

### C. 前端型別、建置與 Playwright E2E（`guitarscribe/frontend`）
```bash
cd guitarscribe/frontend
npm run build

# 依修改範圍選擇對應 Playwright 設定檔：
# 1. 核心 CI E2E 套件
GUITARSCRIBE_TEST_PYTHON=/home/jonas/.cache/guitarscribe-runtime/bin/python \
  npx playwright test --config playwright.ci.config.ts --reporter=line

# 2. WebKit 觸控、窄螢幕與練習流程回歸
npx playwright test --config playwright.webkit.config.ts --reporter=line

# 3. 學習筆記、調性假設、級數與參考音互斥（WebKit 真 API）
GUITARSCRIBE_TEST_PYTHON=/home/jonas/.cache/guitarscribe-runtime/bin/python \
  GUITARSCRIBE_TEST_BROWSER=webkit \
  npx playwright test --config playwright.learning.config.ts

# 4. 上傳重試恢復與 Capo 方案採用（Chromium + WebKit 真 API）
GUITARSCRIBE_TEST_PYTHON=/home/jonas/.cache/guitarscribe-runtime/bin/python \
  npx playwright test --config playwright.recovery.config.ts
```

### D. 個人雲端 Gateway、備份與發布工具測試（`guitarscribe/infra/on_demand`）
```bash
cd guitarscribe/infra/on_demand
/home/jonas/.cache/guitarscribe-runtime/bin/python -m pytest -q
```
*(註：若本機 runtime 缺 `hypercorn` 或 `google-api-core` 而 skip 4 項，報告時必須誠實標明 skip 數與原因，並以遠端 GitHub Actions `cloud-gateway` job 確認完整通過，不可宣稱本機全數通過。)*

---

## 3. 測試誠信原則（Testing Integrity）

- **絕不放寬斷言掩蓋失敗**：遇到偶發逾時或競態條件（race condition），須追查 request 生命週期、semaphore/lock 所有權、stale response 或主機負載，保留失敗證據後修根因。
- **隔離測試資料**：所有寫入測試一律使用 `TemporaryDirectory` / 臨時 SQLite 或帶所有權 marker 的專用測試 fixture；正式歌曲資料永遠唯讀。
- **誠實報告邊界**：只報告本次實際執行過的測試命令與通過／跳過數；工程測試通過不等於音樂辨識準確率或實體 iPhone 驗收。
