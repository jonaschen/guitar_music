# 雲端開發操作備忘（Claude＋Antigravity）

給自己看的操作步驟。名詞解釋、安全規則與疑難排解見[入門教學](Cloud_Development_User_Guide_2026-12-26.md)；給 AI 看的技術說明見 [CLOUD_DEVELOPMENT.md](CLOUD_DEVELOPMENT.md)。

## 1. 東西放哪裡

| 內容 | 位置 |
|---|---|
| 程式、文件 | GitHub（兩套環境共用） |
| 故事稿等個人資料 | Google Drive，不進 GitHub |
| 修改、測試 | Claude 或 Antigravity 雲端，選一套 |
| 部署、備份、用真歌試走 | 自己的電腦 |

同一件工作只交給一邊做。要換另一邊接手，先請原本那邊推送。

## 2. 開始工作

| | Claude | Antigravity |
|---|---|---|
| 網頁入口 | <https://claude.ai/code> | <https://antigravity.google.com> |
| GuitarScribe | repo `guitar_music`＋環境 `guitarscribe` | 專案 `guitarscribe`（已附加 repo） |
| Story Studio | repo `Story_Studio`＋環境 `story-studio` | 專案 `story-studio`（已附加 repo） |
| 接續之前的工作 | 在左側點原本的對話 | 在左側點原本的對話 |
| 看修改內容 | GitHub 的 PR | GitHub 的 PR，或右側 Overview → Review |
| 最容易弄錯 | repo 和環境要選成同一組 | 沒有選專案就開始，會得到空的環境 |
| 用量 | 和本機 Claude 共用同一份額度 | `agy usage` |

關掉網頁或電腦，雲端都會繼續做。

Antigravity 另外注意：

- **權限：** Settings → Permissions 選 **Request Review**，執行動作前會先詢問。預設的 Turbo 不會問。
- **新增專案：** 按左側 Projects 旁的新增按鈕，輸入名稱，再用 **Add Resource** 附加 GitHub repo。
- **Review 畫面可以直接提交和推送，先不要用。** 照樣請 AI 開分支和 PR。
- **終端機也能用：** `agy --remote-agent --project=guitarscribe`，接續用 `-c`。名稱打錯時不會提醒，會進到空的環境。

## 3. 交代工作（兩邊通用）

```text
請先讀 AGENTS.md 和 CLAUDE.md。
我遇到的狀況：＿＿＿
我希望：＿＿＿
怎樣算完成：＿＿＿
先寫會失敗的測試再修改，只改相關檔案。
測試通過後推送分支並開 PR，不要合併，也不要部署。
最後用簡單的話告訴我：原因、改了什麼、我該在 PR 看哪裡。
```

一個對話只做一件事。比較大的需求，加一句「先提出計畫，等我同意再開始」。

## 4. 看 PR，再決定要不要合併

打開 PR 網址，確認三件事：

1. **Files changed：** 只有相關的檔案，沒有音檔、截圖、故事稿或密碼。綠色是新增，紅色是刪除。
2. **Checks：** 綠色勾勾。黃色要等，紅叉不要合併。
3. **說明：** 看得懂，而且和你要求的一樣。

都符合就按 **Merge pull request → Confirm merge**。看不懂就先問，PR 放著不會有任何影響。

GitHub 的自動測試時間：Story Studio 約 1–2 分鐘，GuitarScribe 約 20–50 分鐘。

## 5. 合併之後

合併不等於部署，你使用的版本還沒有改變。

- **Story Studio：** 在電腦的專案資料夾請 AI「更新到最新的 main」，再重新啟動。
- **GuitarScribe：** 只改文件或測試就不必部署。改到程式時，在自己的電腦請 AI：

```text
請先讀 AGENTS.md、MAINTENANCE_HANDOFF.md 和 APP_RELEASE_RUNBOOK.md。
確認 main 的自動測試全部通過，用真歌副本試走，備份後再部署最新的 main。
回報版本、備份與回退位置。
```

## 6. 出問題時貼這句

| 狀況 | 貼上 |
|---|---|
| Checks 紅叉 | 查出失敗原因，先判斷是程式問題還是偶發狀況。不要刪除或跳過測試。 |
| 測試偶爾失敗 | 先確認使用者實際操作時會不會遇到，再決定改程式還是改測試。 |
| 缺少工具或套件 | 依 CLOUD_DEVELOPMENT.md 補裝，並說明為什麼沒有自動安裝。 |
| 要換另一邊接手 | 推送目前的分支，寫下已完成、未完成和下一步。 |
| 合併後才發現有錯 | 開一個 PR 還原那次合併。 |

「測試偶爾失敗」值得多問一句：2026-12-27 有一項偶發失敗，查出來是真的問題，太早輸入的時間會被頁面改掉。

## 7. 絕對不要

- 在對話中貼密碼、金鑰、token 或 `access.json`。
- 把故事稿、音檔、歌詞放進 GitHub。
- 在 Drive 的故事稿備份資料夾裡改稿。它只接收電腦的備份，修改不會回到電腦。

## 8. 環境狀態（2026-12-27）

| | Claude | Antigravity |
|---|---|---|
| Story Studio | 498 項通過，0 跳過 | 498 項通過，0 跳過 |
| GuitarScribe | 自動安裝成功。各組測試都通過過；其中 1 項第一次失敗、重跑通過，原因已查出（PR #7） | 自動安裝成功；後端 1701 通過、3 跳過，gateway 140 通過，建置成功。四組瀏覽器測試還沒有結果 |
| 讀寫 Google Drive | 還沒測試 | 還沒測試 |

## 9. 費用

2026-12-27 查詢，價格與額度會變動，以各服務的帳單頁為準。

| 項目 | 費用 | 會不會多扣錢 |
|---|---|---|
| Claude Pro | 每月 US$20，稅與當地價格另計 | 雲端主機不另收費，和其他 Claude 使用共用額度。只有開啟 usage credits 才會超額計費 |
| Antigravity | Free 可用 | Free 和 Plus 用完就等每週重置。付費的 Pro、Ultra 只有開啟 AI credit overages 才會用點數 |
| Google Drive | 依 Google 方案的容量 | 容量用完要升級，不會按用量扣款 |
| Colab | 免費版可用 | 不會，但不保證隨時有主機 |
| GitHub | 公開 repo 的自動測試免費；私人 repo 在 Free 方案每月 2,000 分鐘 | 沒設定付款方式時，用完就停止 |
| GuitarScribe 主機（GCP） | 規劃約每月 NT$180–300，依實際用量 | **會**，按用量計費。限制是 31 天 40 小時，不是金額上限 |

三個要確認的開關：

1. Claude：Settings → Usage，不想超額付費就不要開 usage credits。
2. Antigravity：Settings → Usage，關閉 Enable AI credit overages。
3. GCP：每月看一次 Billing Reports。同專案還有其他服務，要篩選 GuitarScribe 的項目。

雲端開發不會啟動 GuitarScribe 主機，所以開發次數不影響 GCP 費用。GCP 費用的依據見 [Google_Cloud_Personal_2026-11-20.md](Google_Cloud_Personal_2026-11-20.md)。

來源：[Claude 雲端](https://code.claude.com/docs/en/claude-code-on-the-web)、[Claude Pro](https://support.claude.com/en/articles/8325606-what-is-the-pro-plan)、[Antigravity 方案](https://antigravity.google/docs/plans)、[Colab](https://research.google.com/colaboratory/faq.html)、[GitHub Actions](https://docs.github.com/en/billing/concepts/product-billing/github-actions)。
