# Portfolio Tracker — 同步機制不可破壞規則（v15.079 後）

> **這是 Claude / Codex 改 code 前必讀的同步不變式文件。**
>
> v15.069→v15.079 系列每一版都踩同類型的同步坑（snapshot 反覆 push、holdings 直接進 hash、pending fallback 'general'、master id 過早 processed 等），直到 codex review 才被抓到。本文把 11 版踩過的錯誤規律整理成「規則 + 違反案例 + 修改前 checklist」，避免重蹈覆轍。
>
> 涵蓋：Gist / FSA / localStorage / IndexedDB / userDataHash / dirty domains / pending count / marketSnapshots / daily_pnl_snapshots / auto-pull / auto-push / manual push / master flag / rollback / Gist Token / PWA / Android / iPhone。

---

## 0. 規則性質與例外處理（必讀）

**規則不是 100% 強制**。當當前需求與本檔規則衝突時，Claude **不得自行決定打破規則**，而是要：

1. **明確標出衝突點**：在 plan 或回應中列出本次修改會違反第幾條 / 哪一節（例：「會違反 §3 Snapshot 規則第 3 點：snapshot 不可單獨呼叫 `_gistSilentPush()`」）
2. **說明後果**：解釋打破規則後可能重現哪一個 v15.069-079 已修補的回歸點，或可能引發新的同步異常
3. **提出替代方案**（若有）：例如延後同步到下次 user-data push、改用其他 domain 帶上等
4. **交由使用者評估**：等使用者明確同意「這次破例 OK」才動 code；不要假設使用者默許
5. **記入 §11 例外日誌**：使用者同意破例後，Claude 必須在本檔 §11 寫一筆紀錄（日期 / 版本 / 違反節次 / 原因 / 使用者同意）

**Codex review 同樣處理**：若 Claude 已破例但 plan / commit message 沒列出衝突點，列為 finding。

**禁止靜默違反**：直接改 code 又不提衝突，等於把規則文件當裝飾，下次又會踩同樣的坑。

### 規則進化機制（同條被破 ≥ 3 次強制改規則）

**例外不是免費的**。當 §11 例外日誌中**同一節 / 同一條** bullet 被破例累計到：

- **第 2 次**：Claude 必須在當次回應中**主動指出**「§X 已破例 2 次，下一次將觸發強制改規則流程」，提醒使用者注意
- **第 3 次（含以上）**：**禁止再以例外方式處理**。Claude 必須改進入「規則修訂流程」：
  1. 在 plan 中**明確說明**「§X 已破例 3 次，目前的規則描述與實際需求不符，建議改寫為 ___」
  2. 提出**新規則文字**（具體寫出要改成什麼），讓使用者比對
  3. 若使用者同意 → 直接改本檔對應節次，並在 §11 標註「§X 已升級至新版，舊例外日誌封存」
  4. 若使用者不同意 → 改其他方向（不破例、不進這次改動），由使用者重新指引

**為什麼要這樣設計**：規則被破第一次可能是個案；被破 3 次代表「規則沒抓對使用者真實需求」，繼續破例只是把 debt 累積在文件上。**規則應該與實際工作習慣同步進化**，而不是當成神主牌敬而遠之。

**統計責任**：每次寫 plan / 處理同步相關需求時，Claude 應主動掃 §11 看是否接近 3 次門檻，提早提醒使用者「§X 規則可能要重新審視」，不要等踩到第 3 次才被動觸發。

---

## 1. 核心原則

1. **使用者資料一致性用 `userDataHash` 判斷**，不用 `pushedAt` / `revision` 單獨判斷。**revision 不可單獨判定 user data 衝突** — 若 cloud user data 與本機上次同步過的版本一致（cloudHash === lastUserDataHash），即使 Gist revision 變動（可能是 system sync push）也應放行 user push（v15.080 後續修補新增 `cloud_user_same_system_newer` state）。
2. **`pushedAt` 是時間順序，不是資料差異**。雲端可能 revision 增加但內容相同（snapshot only push）→ 不可視為使用者 dirty。
3. **system-generated data 不等於 user dirty**。報價 / 分析 / snapshot / FX / cache 都是系統產生，不該觸發使用者可見的「未同步」提示。
4. **baseline.prevClose 語意 = 今日 PnL basis = close[最近完成交易日]**（對齊 runAnalysis 未開盤路徑寫法）。backfill / hydrate 路徑都必須遵守此語意；marketDate 必須等於該市場目前的 lastCompletedTradingDate 才能 hydrate 進 `_prevCloseCache`，否則跳過避免兩倍漲幅 bug。
5. **`_captureDailyPnlSnapshot` 必須用明確 close pair：`close[target] - close[prevTrading]`**（v15.082 起）。**禁止**用 `isToday ? h.prevClose : h.prevPrevClose` 這種「依 stats 變數語意決定 basis」的寫法 — v15.081 改 baseline 語意（prevClose = close[target]）後，isToday=true 會誤算 ≈ 0。capture 來源優先序：baseline.marketDate===target → price_cache → stats fallback。同 target 已有 complete fresh snapshot 時，新 pnlTWD 變化 > 5% 必印 console.warn（提早發現 basis 語意回歸）。
6. **「今日損益」採投資日模型（v15.907 起，取代 v15.082「只算 'open'」舊規則）**。投資日 = 台北時間 08:00 換日（`_portfolioDay`）；今日總額採計 `open`（盤中浮動）與 `closed_retained`（已收盤凍結）兩種狀態（`_eligibleTodayStatus`），`closed_retained` 只接受 final close pair（`close[投資日] − close[前一交易日]`，v15.909 起），收盤後凍結值保留在今日損益、至隔日 08:00 才整批切入前次收盤損益；`not_open` / `closed_or_holiday` 排除。前次收盤損益 = 投資日前一交易日的 final close pair（v15.902 起單一來源 `pt_close_pair`，v15.907 升 v3 多日期）。UI 已收盤市場顯示凍結金額 + 灰色「已收盤」小標（v15.924）。
   - **美股延長時段例外（v15.993，使用者 2026-12-16 同意升級本條）**：美股自 2026-12-06 起每天交易 23 小時（夜盤 21:00–04:00 → 盤前 → 正規盤 → 盤後至 20:00，美東時間；夜盤屬於下一個交易日）。美股處於夜盤／盤前／盤後、且至少一檔持倉有「本時段」的富途延長時段報價時，美股今日損益改以現價浮動：`現價 − close[投資日的前一交易日]`（基準 `_todayBasisClose` 不變，仍只接受 final close pair）。
     - 沒有延長時段報價（橋接沒開、舊版橋接、該檔沒成交）時維持原規則。盤後沒有報價的個股仍用 final close pair 的凍結值。
     - `status` 不改（仍是 `not_open`／`closed_retained`），另外在 `todayPnlByMarket.US.ext` 標示；判斷是否採計用 `_eligibleTodayMk`。不可為了顯示去改 `status`，其他讀 `status` 的地方（快照、前次收盤）會跟著錯。
     - 延長時段價寫進 `h.currentPrice`，並存本機快取 `pt_us_ext_quotes_v1`（system data：不進 hash、不進 pending、不進 Gist）。下一個正規盤開盤前，延遲的試算表／Yahoo 報價不可把它蓋回官方收盤價（`_applyFutuQuotes` 每一輪都會重套，payload 是 null 也要呼叫）；正規盤開盤或出現更新的官方收盤後才丟棄（`usExtEntryHoldsPrice`）。
     - 前次收盤損益、close pair、daily snapshot、K 線一律只用官方收盤（美東 16:00），不受延長時段價影響。台股、港股不適用本例外。

---

## 2. User Data Hash 規則

### ✅ 必須包含（使用者真正手動管理的資料）
- `holdings` 結構欄位（id / symbol / market / quantity / costPrice / addedDate / persist / name）
- `lots`（FIFO 成本批次）
- `deposits`
- `tradeHistory`
  - v15.989 起陣列裡可能有 `type: 'dividend'` 的配息紀錄（配息沖減成本）。它跟著整個 `tradeHistory` 進 hash 與同步，**沒有新增 localStorage key 或 Gist 欄位**；套用／刪除配息只呼叫 `_markAndAutoPush(['holdings', 'tradeHistory'])`，和賣出相同。
  - 把 `tradeHistory` 當「賣出」讀的程式一律用 `!dvIsDividend(t)` 排除配息。舊資料（例如 CSV 匯入）可能沒有 `type`／`id`，不可用 `t.type === 'sell'` 判斷。
  - 配息紀錄的 `qty`／`price`／`realizedPL`（固定 0）／`lotsConsumed[].qty`、`.cost` 必須是數字：v15.988 以前的版本會把它當成一筆損益 0 的賣出畫出來並呼叫 `toFixed`、加總 `realizedPL`。
  - 上一步／下一步的快照另外存配息子集（`_dividendRecordsHistory`），與 `_corporateActionsHistory` 同進同出；賣出紀錄照舊不跟著還原。
- `watchlist`
- `trend_list`（v15.984，趨勢 Tab 的標的清單；hash 物件內的 key 是 `trendList`）
  - **空清單不加進 hash**：`_trendListForHash()` 對空清單回 `null`，本機端與雲端端都不加 key，所以空清單裝置的 hash 與 v15.983 完全相同。
  - **只有「知道清單狀態」的裝置才在 user push 寫 `trend_list`**（`_trendListKnown()`：清單非空，或 localStorage 已有 `pt_trend_list_v1`，也就是使用者在本機編輯過、或套用過別處來的 array）。這時空清單寫 `[]`，代表「使用者把清單刪光」。
  - 不知道的裝置（剛升級、從沒看過清單）**不寫這個 key**，行為同舊版。不可為了「每次都寫」而寫出 `[]`：別台會當成使用者刪光而清掉自己的清單。
  - payload **缺這個 key** 代表是舊版 client、或還不知道清單的裝置寫的。任何 pull / 套用路徑遇到缺 key：**保留本機清單**，只設 `_trendCloudMissing`（跳一次提示＋趨勢頁顯示「重新上傳」，使用者按了才推，推送成功才清掉）。不可照 `loans` 的寫法清成 `[]`。
  - payload 有 array 就**一律套用**（含 `[]`，和 `watchlist` 一樣）。不可加「本機修改時間較新就跳過」的判斷：跳過後 baseline 仍設成雲端 hash、dirty 被清掉，留下來的本機清單不會被推上去，之後一次不相干的修改就蓋掉雲端清單。
  - K 線與狀態快取（`pt_trend_status_v1`）是 system data，不進 hash、不進 pending、不進 Gist。
- `currency`
- `sheet_url`
- `cash_pie_cb` / `crypto_twd` / `crypto_pie_cb` / `moxa_twd` / `moxa_pie_cb`

### ❌ 嚴禁包含（任何系統動態欄位）
- 報價：`currentPrice` / `prevClose` / `prevPrevClose` / `dayPnL` / `marketOpenedToday` / `lastQuoteAt`
- 快照：`marketSnapshots` / `daily_pnl_snapshots`
- 快取：`pf_analysis_v*` / fundamentals.json 載入結果
- 中繼：`pushedAt` / `sync_meta` / `Gist revision` / `APP_VERSION`
- FX timestamp / 錯誤日誌

### 強制規則
- **holdings 進 hash 必須走 `_normalizeHoldingForHash()`**，不可直接 `JSON.stringify(holdings)` 或把整個 holding object 丟進 hash 算
- 新增 holdings 欄位時，先決定它是「使用者手動管理」還是「系統自動填入」，前者才加進 `_normalizeHoldingForHash` 白名單

### 違反案例
- **v15.079 初版**：`_buildLocalUserPayload` 直接 `holdings`，沒 normalize → silentRefreshPrices / runAnalysis 寫入 currentPrice 就讓 hash 漂移 → 應該 noop 的 silent push 真的發 PATCH。v15.079 hotfix 加 `_normalizeHoldingsForHash` 修補。

---

## 3. Snapshot 規則

### 設計原則
- `marketSnapshots`（每日總市值快照，月/季/年報酬率分析用）保留
- `daily_pnl_snapshots`（每市場昨日損益快照）保留
- 兩者**有統計與備份意義**，不可移除

### 行為限制（v15.080 升級為 user push vs system push 分流）
- snapshot **不可**進入 **user push 流程**：
  - 不算 user dirty
  - **不**單獨 +1 pending count
  - **不**寫 master flag
  - **不**呼叫 `_gistSilentPush()`
  - **不**呼叫 `_markAndAutoPush(['marketSnapshots'])` / `_markAndAutoPush(['dailyPnlSnapshots'])`
- snapshot **可以**走 **system push 流程**（`_scheduleSystemSyncPush` / `_systemSyncPush`），前提：
  - push 前必比對本機 vs 雲端 `userDataHash`，僅 **`hash_match`** 才 PATCH
  - 失敗只寫 `_recordAppError('system_sync_*', ...)`，**不**彈 toast、**不**增 pending
  - PATCH 只動 system 欄位（`daily_pnl_snapshots` / `daily_pnl_baselines` / `daily_pnl_price_cache` / `system_meta`），**不**改 user data、**不**寫 master flag
- snapshot **可以**隨真正 user-data push 順帶帶上 Gist payload（既有 payload 內欄位仍在）
- `_scheduleSystemSyncPush()` 開頭必須有 `if (_isApplyingCloudPull) return;`，避免 pull 套用期間反向排 push timer（與既有 `_markAndAutoPush` guard 同等對待）

### 收盤快照前置條件（不可繞過）
- 必須通過 market calendar 檢查（`_isTradingDay(marketKey, target) === true`）
- 必須通過 quote freshness 檢查（`fresh_after_close` 必要條件 = quote meta + analysis meta marketDate **都** === target）
- `pending_quote` 中間狀態本機保留即可，不寫入 dirty / pending

### 違反案例
- **v15.069**：`recordSnapshot()` 寫完 marketSnapshots 直接呼叫 `_gistSilentPush()` → v15.079 hotfix 拔除
- **v15.078**：`fresh_after_close` daily snapshot 仍呼叫 `_markAndAutoPush(['dailyPnlSnapshots'])` → v15.079 hotfix 拔除
- **v15.073 之前**：用 calendar date 當 marketDate → 5/2 週六打開 backfill 把 5/1 勞動節凍進快照
- **v15.078 hotfix 前**：`pending_quote` 寫入時也 mark dirty → PWA 放著就跳「1 筆未同步」

---

## 4. Dirty / Pending 規則

### 兩類 domain 區分
- **user domains**（會影響 UI pending count 與「未同步」提示）：
  - `holdings` / `deposits` / `tradeHistory` / `watchlist` / `trendList`（v15.984）/ `settings`
- **system domains**（**不**影響 pending count）：
  - `marketSnapshots` / `dailyPnlSnapshots` / cache / logs

### UI pending count
- 「⚠ N 筆未同步」**只能**代表 user domains
- 顯示邏輯只計入 user domain 的 dirty 標記

### 嚴禁
- ❌ **禁恢復**「`pending > 0 && dirty list empty → ['general']`」fallback
  - 違反案例：v15.079 hotfix 前 `_getDirtyDomains()` 此邏輯讓殘留 pending count 誤判為 user dirty，hash 比對也白費（hash 同但 dirty 不空 → 仍走 dirty 分支）

### Pull 期間 guard
- pull 套用期間 `_isApplyingCloudPull = true`，必須阻止：
  - `_markLocalModified` 反彈標 dirty（renderAll / saveDeposits 內部呼叫會誤觸）
  - `_markAndAutoPush` 排 push timer（pull 完又偷偷 push 排上 Gist revision）
- 違反案例：v15.075 codex P2 漏了 `_markAndAutoPush` 開頭的 guard，v15.075 修補

---

## 5. Push / Pull 規則

### Master flag（`userConfirmedCloudMaster`）
- **只能**由使用者手動點「標記最新版」按鈕產生（`gistPush` master 分支）
- auto-push（`_gistSilentPush`）**永不**寫 master flag
- staging push（手動但不標記主版本）**不**寫 master flag
- master flag 在其他裝置 silent pull 套用後才 `_addProcessedMasterId`
  - **不可**先標 processed 再套用：套用中途 throw 會吃掉 master id，下次啟動就不會 force pull
  - 違反案例：v15.079 初版 `_gistSilentPull` line 4773 先標再套 → hotfix 改成 apply 成功後才標

### Push 模式三選一（手動）
1. **標記最新版**（master）：force PATCH（跳過 preflight reject）+ 寫 master flag + IDB 存 rollback
2. **暫存上傳**（staging）：走 preflight；hash_match 不送 PATCH 只更 baseline；reject 時 confirm 強制覆蓋
3. **取消**（cancel）：直接 return

### silent push
- **永不**強制（`force = true` 只走手動 `gistPush` master 或 staging-confirmed 路徑）
- hash_match 時不送 PATCH，只 `_applySyncBaseline` 更新基準

### Rollback（`rollbackToBeforeMaster`）
- 是「**只還原本機**」操作：
  - 不 PATCH Gist
  - 不影響其他裝置
  - 還原後**必須**標 user dirty（讓 UI 顯示「未同步」）
  - **不可**自動推送（讓使用者選 staging 或再次 master）
- 違反案例：v15.079 初版只還原本機資料，沒標 dirty → 還原後 baseline 仍指 master push 那版，本機與雲端實際不同但顯示 clean。Hotfix 加 `_markDomainsModified` + `pending++` 但不 auto-push。

### Auto-pull
- 啟動時無條件 `_gistSilentPull()`，由 hash-first classify 主導
- hash_match → 只更 baseline，不覆蓋本機
- `cloud_user_same_system_newer`（雲端 user data 與上次同步相同、本機不同）→ **不可套用雲端**（v15.984）
  - 本機才是較新的一方。有 dirty / pending 就比照 `dirty_cloud_same` 呼叫 `_gistSilentPush()`；沒有就直接 return。
  - 這個 state 必須在 `_gistSilentPull` 的「套用雲端」之前攔下來；任何新增的 classify state 都要確認 silent pull 有對應分支，不能靠預設落到套用。
- 未處理 master id → 強制 force apply cloud
- dirty + cloud_newer + hash_diff → reject 並提示

---

## 6. Gist Token / Gist ID 規則

### 兩個獨立位置
- **App / PWA**：每台裝置 localStorage（`STORAGE_KEYS.gistToken` / `STORAGE_KEYS.gistId`）
- **GitHub Actions**：repo secrets（`GIST_TOKEN` / `GIST_ID`），給 SQLite backup workflow + check-tokens workflow 用

### 操作規則
- 換 Token 或新建 Gist 時**兩邊都要更新**
- 任一邊過期會觸發不同症狀：
  - PWA 401 → 前端 toast「Token 失效」+ 停止 retry
  - workflow 401 → check-tokens.yml fail email 通知

### HTTP 401 排錯順序（不要先懷疑同步邏輯）
1. 先檢查 repo secret 是否過期（`Settings → Secrets and variables → Actions`）
2. 再檢查前端 localStorage 內 token（PWA reset / 隱私模式 / iOS 7-day rule）
3. 最後才懷疑同步邏輯本身

---

## 7. PWA / Mobile 規則

### FSA 桌機限定
- `_isFsaSupported()` 三層擋：
  - mobile UA 偵測（Android / iPhone / iPad / Mobile / webOS / BlackBerry / IEMobile / Opera Mini）
  - `window.isSecureContext` 必須為 true
  - `indexedDB` 必須可用
- ❌ **禁用**「全域 first gesture handler 自動 requestPermission」
  - 會搶 Gist 按鈕、攔截 Tab 切換、攔截所有第一次點擊
  - 違反案例：v15.077 init IIFE → user 反映「Android 連基本面頁面都沒辦法切換」→ v15.078 拔除

### 背景 timer 不可製造 user dirty
- `silentRefreshPrices` / `runAnalysis` / FX 更新 / 60 秒 auto refresh 都不該標 user dirty
- hash 不含 currentPrice 等動態欄位即可達成（v15.079 hotfix 已修）

### PWA 版本檢查
- 任何 PWA 自動更新檢查必須 bump `APP_VERSION`，三處同步：
  1. `const APP_VERSION = 'vXX.XXX';`（line ~1037）
  2. 左上角版本字串 `<div ...>vXX.XXX</div>`（line ~381）
  3. changelog 第一行 `vXX.XXX - ...`（line ~84）
- 違反任一處 → PWA 不會偵測到新版

### 跨平台相容
- iOS Safari < 17.4 / 舊 Chrome 缺 API 時必須有 fallback
- 違反案例：v15.064 `AbortSignal.timeout` 直接呼叫 → v15.065 改 try/catch + AbortController + setTimeout 降級

### 多分頁保護（v15.989 同版修正）
同一個瀏覽器的每個 PT 分頁（含已安裝的 PWA 視窗）共用 localStorage，但各有自己的記憶體。持倉每分鐘連同報價整包存檔，所以記憶體是舊資料的分頁會把舊持倉寫回去。

- **另一個分頁改了使用者資料，本分頁就算過期**（`_xtabStale`）。過期的分頁不存持倉、不刪持倉、不做 silent push，啟動拉取也在每個 `await` 之後檢查並中止（比對用的是過期的記憶體，不可據此清 dirty 或套用雲端）。在前景時先用遮罩擋住操作，1.5 秒後自動重新載入；在背景時等切回前景再載入。
- **通知方式**：`_xtabBumpRev()` 寫 `pt_xtab_user_rev_v1`（system／meta，不進 hash、不進 Gist、不進 pending），其他分頁靠 `storage` 事件得知。呼叫點只有兩種：
  - `_markLocalModified()`（所有使用者修改的共同入口）。
  - 四條「換掉本機資料」的路徑結尾：手動拉取、silent pull 套用、本地資料夾拉取、rollback。
- **不可在啟動流程或定時流程無條件 bump**。會讓兩個分頁互相重新載入。系統自動帶入（加密欄帶入派網金額）要用 `_xtabSkipBump` 包起來。
- **rollback 的通知要帶「不可自動推送」**（`_xtabBumpRev(true)`，戳記結尾 `:nopush`）。收到的分頁重新載入後，啟動拉取遇到 `dirty_cloud_same`／`cloud_user_same_system_newer` 只顯示提示、不呼叫 `_gistSilentPush()`。否則開著兩個分頁時，還原本機 1.5 秒後就被另一個分頁推上雲端，違反 §5「rollback 不可自動推送」。
- **寫持倉前的共用檢查 `_xtabCanWriteHoldings()`**，依序看三件事，任一不過就不寫並視為過期：
  1. 已經是過期狀態。
  2. 戳記和本分頁最後看到的不同（`_xtabSeenRev`，`init()` 讀資料前記下、自己 bump 時更新）。這一道補抓漏收的 `storage` 事件，持倉以外的資料被改也抓得到；切回前景與 `pageshow` 也會查一次。
  3. `xtabSaveDecision()` 比對 localStorage、本分頁上次讀寫、本分頁記憶體三個「使用者資料指紋」（持倉結構欄位＋currency，不含報價）：localStorage 被別人改過而本分頁自己沒改。
- **只有 `saveToStorage()` 和 `confirmDelete()` 可以寫 `pt_v13p_state`**，兩者都先過 `_xtabCanWriteHoldings()`，寫完都要更新 `_lastSavedHoldingsFp`。新增第三個寫入點也要照做，否則下一次存檔會把自己的寫入誤判成別的分頁改的（刪除持倉後立刻按「上一步」就會踩到）。
- **重新載入有節流**（`xtabReloadPlan`，次數記在 sessionStorage）：60 秒內最多 3 次，10 分鐘內滿 8 次就停止自動載入（`_xtabHalted`，之後不再自動載入，只能按遮罩上的按鈕）。
- 雲端套用途中丟出例外時仍然會通知其他分頁（資料可能已寫了一部分）。如果例外每次都發生，兩個分頁會輪流重新載入，由上面的節流擋下。
- 緣由：2026-12-11 在使用者 Chrome 的新分頁套用 TSMX 配息並推上雲端後，使用者原本開著的分頁切回前景，把舊成本寫回 localStorage。本機變成「有配息紀錄、成本沒降」，啟動同步判成 `cloud_user_same_system_newer` 且沒有 dirty，不會自己修好。

---

## 8. 修改前 Checklist（每次都要對）

改 Gist / FSA / 快照 / pending / hash / PWA 啟動流程任一前，逐項回答 yes/no：

| # | 問題 | 若 yes 該做什麼 |
|---|------|------------------|
| 1 | 這次是否會改 localStorage key？ | 讀 `storage-keys.md` + 設計 migration / rollback 路徑 |
| 2 | 是否會改 Gist payload schema？ | 不升 `PT_SCHEMA_VERSION` 為原則；additive 欄位才 OK |
| 3 | 是否會改 holdings object shape？ | 同步檢查 `_normalizeHoldingForHash` 白名單是否需更新 |
| 4 | 是否會改 `renderAll` / timer / startup 流程？ | 確認不會在 `_isApplyingCloudPull = true` 期間反彈 dirty / push |
| 5 | 是否會讓 system data 進 user hash？ | **禁止**。重新設計 |
| 6 | 是否會讓 system data 進 pending count？ | **禁止**。重新設計 |
| 7 | 是否會讓 pull 後又 auto-push？ | **禁止**。確認 `_isApplyingCloudPull` guard 在 `_markAndAutoPush` 開頭 |
| 8 | 是否影響 Android / iPhone / desktop 三平台？ | FSA 桌機限定；PWA 啟動序列三平台都要過；mobile UA 不能進 FSA path |

---

## 9. v15.069→v15.924 已修補的回歸點（不可重蹈）

| 版本 | 錯誤 | 修補 |
|------|------|------|
| v15.069 | snapshot 結構漏 `quoteStatus` / `lastQuoteAt`，無法判斷新鮮度 | v15.071 補欄位 + `_isQuoteFreshAfterClose` |
| v15.071 | runAnalysis 假冒 quote refresh、CSV 無條件標三市場 | v15.072 移除假呼叫 + 用 `updatedMarkets` Set 累計實際刷到的市場 |
| v15.073 之前 | 用 calendar date 當 marketDate → 週末凍進壞快照 | v15.073 改 market calendar 驅動，target = `lastCompletedTradingDate` |
| v15.074 | `lastCompleteDate` 三市場最舊日壓回 per-market fresh | per-market 各取自己 latest fresh，complete 只看 `_activeMarkets` |
| v15.075 | `_markAndAutoPush` pull 期間反彈排 push timer | 開頭加 `if (_isApplyingCloudPull) return` guard |
| v15.076 | snapshot 寫入沒去重每次 renderAll 都標 dirty + `_shouldRenderPie` 欄位名 bug | 加 `_isSnapshotEquivalent` + 改 `valueTotalTWD` |
| v15.077 | FSA 太寬鬆（Android 也走 FSA） + 全域 capture handler 攔截所有點擊 | v15.078 三層擋桌機限定 + 拔除 handler |
| v15.078 hotfix 前 | `pending_quote` 中間狀態進 dirty | 改 `fresh_after_close` 才標 |
| v15.079 初版 | holdings 直接進 hash + snapshot 仍 auto-push + pending general fallback + rollback 沒標 dirty + master id 過早 processed | hotfix 5 條全修：`_normalizeHoldingsForHash` / 拔 `_markAndAutoPush(['dailyPnlSnapshots'])` / 拔 general fallback / rollback `_markDomainsModified` / `_addProcessedMasterId` 移到 `_applySyncBaseline` 之後 |
| v15.080 | snapshot 與 baseline 沒同步通道導致跨裝置看不到昨日損益 | 引入 system sync channel：`_scheduleSystemSyncPush` + hash-match guard + 不進 pending + `_isApplyingCloudPull` guard；§3 規則文字升級（不是例外） |
| v15.080 後續修補 A | system sync push 讓 Gist revision 變動但 sync_meta.userDataHash 不變，B 改 holdings 後 preflight fallback 6-state 比 revision → 誤判 `dirty_cloud_newer_conflict` reject | 新增 `cloud_user_same_system_newer` state（cloudHash === lastUserDataHash 即放行 push）；hash_match 順手清 dirty / pending；preflight merge 範圍擴大至 baselines + price_cache（不只 snapshots）|
| v15.080 後續修補 B | `_backfillDailyPnlSystemData` 寫 `baseline.prevClose = close[prevTrading]`（少推一天），hydrate 後 `_prevCloseCache` 變錯，今日漲幅 ≈ 兩倍（前次收盤漲幅 + 今日漲幅）| backfill 改寫 `prevClose: cTarget, prevPrevClose: cPrev`；`_hydratePrevCloseFromBaselines` 加 marketDate guard（必須等於該市場 lastCompletedTradingDate）擋舊錯 baseline；silentRefreshPrices / directApplyPrices 後若 _prevCloseCache 缺失，背景排 loadAnalysis 補正 |
| v15.080 後續修補 C | Yahoo chart API 三處（fetchSymbolDataFromYahoo 主路徑 / 補抓 / 槓桿 ETF）對 closes 用 `.filter(v => v != null)` 過濾盤中 null close，但 timestamp 沒同步 filter → `tss[last]` 仍指向今天但 closes 已少一筆 → `opened` 誤判 true → `prevClose = closes[len-2]` 取到「真.前一交易日」（其實是 prevPrevClose）→ 一鍵更新後今日漲幅變兩倍 / 昨日漲跌跑掉 | 三處統一改為 `pairs = closes.map((c,i) => ({ts:tss[i], close:c})).filter(p => p.close != null)`，opened 判斷與 prevClose 取值都用 filter 過的 pairs，保證 timestamp 與 close 對齊 |
| v15.081 | `loadAnalysis` 結尾整包覆蓋 `window._prevCloseCache = _tmpPrevClose` → 即使先前已寫入經 marketDate guard 驗證的 system baseline，也會被 fundamentals.json (`f.prev_close`) 或 chart=5d 補抓的舊值整批洗掉 → 兩倍漲幅 bug 反覆復發 | 改為 merge 既有值（不整包賦值）+ 結尾立刻呼叫 `_hydratePrevCloseFromBaselines()` 讓 system baseline（marketDate guard 過的）重新覆蓋；analysis 寫的 prevClose 只在 system baseline 缺失該 symbol 時生效（fallback 角色，不再優先於 system baseline）|
| v15.082 | `_captureDailyPnlSnapshot` 用 `isToday ? h.prevClose : h.prevPrevClose` 模糊語意，但 v15.081 改 baseline 語意（prevClose = close[target]）後 isToday=true 時 basis = close[target] ≈ currentPrice → 美股剛收盤 snapshot pnl ≈ 0（看到「+247」而非「+203,482」），又因 lastQuoteAt 較新覆蓋掉原本正確的 snapshot；今日損益 'closed' 仍計入總額 → 收盤後數值持續浮動 | capture 改用明確 `close[target] - close[prevTrading]` 公式，來源優先序 baseline.marketDate===target → price_cache → stats fallback；同 target complete snapshot pnl 變化 > 5% 印 console.warn；`_eligibleTodayStatus` 只保留 'open'，UI 'closed' 顯示「已收盤，見前次收盤」 |
| v15.901-902 | 前次收盤損益多源拼湊（CSV dayChange / prevClose 反推 / snapshot fallback）數值反覆出錯 | 改單一來源 close pair（`pt_close_pair`）+ 單一公式 `close[target] − close[prevTrading]`，時間驅動（session.lastCompletedTradingDate）；不再讀 CSV dayChange / h.prevClose / snapshot / baseline 作為顯示來源 |
| v15.907-910 | v15.902「各市場收盤瞬間切出今日損益」造成下午起三市場今日全空白；盤中暫存 pair 污染收盤後數值 | **投資日（台北 08:00 換日）模型**：今日採計 `open` + `closed_retained`，收盤凍結值保留至隔日 08:00（§1 第 6 條同步改寫）；close pair 加 `final` 標記，closed_retained 與 previousTradingDate pair 都只接受 final；close pair cache 升 v3 多日期 |
| v15.923 | Yahoo 前日 close=null 時 pair 跳到更早交易日 → prevClose 取錯日、損益放大 | final close pair 必須精確銜接 `_previousTradingDate(target)`；缺值只可用同日期 fundamentals / cache 補，禁止跳日 |
| v15.924 | `MARKET_CALENDARS` 只涵蓋 2026，`_isExactFinalClosePair` 與兩個抓取端要求 `_isTradingDay === true`（2027 回 null）→ 2027 起今日/前次收盤損益全滅、close pair fetch 無限重試 | 未涵蓋年份降級週末判斷（`_isPossibleTradingDay` / `_expectedPrevTradingDate`）；`=== false`（明確週末/假日）仍 reject；**2026-Q4 必須補 2027 年表**（TWSE 約 9-10 月 / HKEX 約 7 月公告，NYSE 已可查）恢復精確假日 |
| v15.984 | （既有臭蟲，新增趨勢清單時由獨立審查找出並實測重現）`_gistSilentPull` 沒有處理 `cloud_user_same_system_newer`，落到「套用雲端」：改完資料 2 秒內（auto-push 防抖）或離線時關掉 App，下次啟動修改被雲端舊資料覆蓋、dirty / pending 也被清掉，修改永遠沒推上去（v15.080 加這個 state 時只改了 preflight） | silent pull 加分支：有 dirty / pending → `_gistSilentPush()`，否則 return，都不套用雲端。同版新增 user data 欄位 `trend_list`（空清單不進 hash、缺 key 保留本機，見 §2） |
| v15.989（同版修正） | （既有臭蟲）同一個瀏覽器開兩個分頁：分頁 B 改了持倉與交易紀錄並推上雲端，舊分頁 A 切回前景後定時存檔，把記憶體裡的舊持倉寫回 `pt_v13p_state`，本機變成新紀錄配舊持倉，且 dirty 已被 B 清掉，啟動同步不會修正 | 多分頁保護（§7）：修改戳記＋`storage` 事件讓舊分頁停止存檔並重新載入；`saveToStorage()` 寫入前比對使用者資料指紋；過期分頁不做 silent push |
| v15.993 | （新需求，非臭蟲）美股 2026-12-06 起 23 小時交易，PT 只認 09:30–16:00，夜盤／盤前／盤後的波動完全看不到 | 富途橋接多送 `extPrice`／`extSession`／`extUpdatedAt`／`extTradeDate`（只加欄位）；PT 在延長時段換現價、今日損益浮動、標示時段；§1 第 6 條升級（不是例外）。無延長時段報價時行為不變 |
| v15.925 | （v15.924 deferred 落地）補 **NYSE 2027** 行事曆（US `years` 加 2027 + 10 個全休日 + 11/26 半日，對照官方表），美股 2027 恢復精確；**TW/HK 2027 仍未補**，待 2026-Q4 官方公告後補（在那之前 TW/HK 2027 走週末降級，per-market 獨立不影響 US）|

---

## 10. 後續修改建議流程

1. 開始改 code 前先讀本檔
2. 對照第 8 章 Checklist 8 條
3. 掃 §11 例外日誌看當前要改的區域是否已累積破例次數，若有提醒使用者
4. 撰寫 plan 時明確列出本次修改命中哪幾條規則（哪幾條會被測到）
5. 若會違反規則，依 §0 流程處理（標出衝突 / 說明後果 / 提替代 / 交評估 / 記日誌）
6. Codex review 時對照本檔逐條檢視；若 Claude 沒遵守，直接列為 finding

---

## 11. 規則例外日誌（append-only）

> 格式：`日期 | 版本 | 違反節次 | 一句話原因 | 使用者同意`
>
> 規則：每次破例**必加一筆**；同一節累計 ≥ 3 次必須觸發 §0 規則修訂流程，不可繼續以例外處理。
>
> 統計提醒：每次掃這份日誌時，Claude 應同步在心中累計各節次次數；接近門檻時主動提醒使用者。

| 日期 | 版本 | 節次 | 原因 | 同意 |
|------|------|------|------|------|
| _（尚無例外）_ | | | | |

### 已封存的舊規則（被升級時保留歷史）

_（尚無）_
