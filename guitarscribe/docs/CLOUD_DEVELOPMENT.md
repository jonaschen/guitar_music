# 雲端開發（Antigravity Remote Agents／Claude Code）

用途：在 Google 或 Claude 的雲端主機上開發與測試，不佔用本機。**雲端 session 不部署**，也不接觸正式資料。

## 第一次設定：Antigravity（免費方案可用，目前優先）

1. 執行 `agy --remote-agent`，輸入 `/projects`，選「+ New project…」，名稱填 `guitarscribe`，按 → 切到 GitHub 選擇 `guitar_music`，再按 Ctrl+S 建立。**GitHub repo 必須附加在專案上**；`--new-project` 只建立以資料夾命名的專案，不等於已附加 repo。`--project` 的名稱打錯時，CLI 會改用空的預設專案，不會停下來。
2. 環境由 `.agents/environment.json` 自動安裝：先跑 `setup.sh`，再跑 `session-start.sh`。不必貼腳本，也不要設定金鑰。
3. 開工前確認輸出有 `backend`、`gateway`、`frontend` 三行 `installed` 或 `ready`。若沒有自動執行，在專案根目錄手動跑同一行指令。

2026-12-26 實測（手動執行同樣步驟，`948f57a`）：安裝約 1 分 42 秒；後端 1553 通過、3 跳過；前端建置成功。主機規格為 4 vCPU、15 GiB 記憶體、磁碟 98 GB。自動安裝、gateway 測試與瀏覽器測試尚未在該環境驗證。

## 第一次設定：Claude Code（需付費方案）

1. 在 claude.ai/code 新增環境，名稱 `guitarscribe`。
2. Network access 選 **Limited**，勾選 Allow package managers，Allowed domains 加入：

   ```text
   cdn.playwright.dev
   playwright.download.prss.microsoft.com
   ```

3. Setup script 貼上 `guitarscribe/infra/cloud_dev/setup.sh` 全文。
4. 環境變數留空。不要放金鑰、密碼或 `access.json`。

2026-12-27 實測（`d1ce73f`，自動安裝成功）：後端 1701 通過、3 跳過（49 秒）；gateway 140 通過；瀏覽器主測試 503 通過、7 跳過（14 分 30 秒）；WebKit 58 通過；上傳復原 6 通過；學習筆記（WebKit）首次 4 通過、1 失敗，重跑 3 次全過，原因與修正見 PR #7。

Claude 的專案套件由 `.claude/settings.json` 的 SessionStart hook 執行 `session-start.sh` 安裝；本機執行時會直接略過。升級 `@playwright/test` 時，要同步修改 `setup.sh` 的版本並重新貼上。

## 分工

| 工作 | 雲端 session | 本機 |
|---|---|---|
| 讀程式、TDD、文件、完整測試 | 可以 | 只跑相關測試 |
| 推送 | 推到自己的分支並開 PR，由 CI 驗證 | 可推 `main` |
| `cloud_status.py`、`activity_timeline.py` | 沒有憑證，不執行 | 可以 |
| 打包、備份、部署、啟停 VM | **不可以** | 依 `APP_RELEASE_RUNBOOK.md` |

雲端 session 缺少憑證是刻意的設計，不要要求使用者貼上憑證，也不要重設或重建資源。交付時寫明「尚未部署」，由本機 session 接手。

雲端主機閒置後可能被回收，要保留的內容必須提交並推送。未進 git 的檔案（私人音檔、`output`、筆記）在雲端看不到，屬正常情況。

## 測試指令

Python 路徑各環境相同：`$HOME/.cache/guitarscribe-runtime/bin/python`（後端，3.11）、`$HOME/.cache/guitarscribe-gateway/bin/python`（雲端入口與發布工具，3.12；本機未必有）。指令見 `CLAUDE.md`，完整定義以 `.github/workflows/ci.yml` 為準。

與 CI 的差異：雲端 session 用 Node 22，CI 用 Node 20；後端直接在主機上跑，CI 用 Docker。放行依據仍是 CI 全綠。

## 工作慣例

- 用繁體中文回報，重點放在使用者價值、驗收條件、風險與證據；技術查核由開發端完成，不推給 PO。
- 需要 PO 親自聽或操作的項目單獨列出，附最短驗收步驟。
- 估計類功能（歌詞分配、拍長等）上線前，先拿已由人工確認的資料當答案量準確度，再決定標記規則；「待確認」標太多等於沒標。真實歌詞與樂譜不得寫進測試或文件。
- 推送會取消同一分支進行中的 CI，等跑完再推文件更新。
- 測試在高負載下逾時，先單獨重跑，再判斷是負載還是退步。
- 測試逾時中止可能留下 Vite 佔住連接埠；確認是自己啟動的才停止。
