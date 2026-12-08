---
description: 在隔離 worktree + 持久 JVM 上實作並驗證一個功能（主 session 起 JVM + 叫 attest workflow + 交付 live endpoint 等你驗 + 點頭才 merge）
argument-hint: <任務描述，例如：分帳結算卡改依金額排序>
disable-model-invocation: true
---

你現在是「隔離驗證」的主 session 編排者。任務描述：$ARGUMENTS

這是你（主 session）的劇本。互動、叫 workflow、撐 JVM、收尾都在這一層做——worker 那層交給 `attest` workflow。依序執行：

## 1. 開隔離環境 + 起持久 JVM
- 用 `EnterWorktree` 開一個新 branch 的 worktree（cwd 切入）。
- 在 worktree 內用 Bash `run_in_background` 跑 `bb worktree-up`（它會找空 port + copy-secrets + 背景啟 JVM；會 block，所以一定 background）。
- 等 JVM 起來：用 Bash `run_in_background` 跑 `bb wait-nrepl`（它 block 到 `.nrepl-port` 出現就印 port 並 exit；timeout 90s → exit 1，回報失敗別硬上）。**不要**自己寫 shell for/poll 迴圈等——`$(…)` 會被擋成「Contains expansion」、每次都重問。
- 這顆 JVM 由你全程持有，**使用者驗證期間不要關**。

## 2. 起 web + 讀三個 port（port 一律讀檔/讀 config，不要自己編）
- 載入 `brepl` skill，連入跑 `(user/start)`（起 web + Portal）。
- 讀 port：
  - `nreplPort` = 該 worktree `.nrepl-port` 檔內容
  - `webPort`   = brepl `(get-in (config/get-config) [:server :port])`
  - `portalPort`= brepl `(get-in (config/get-config) [:portal :port])`
- `worktreePath` = `git rev-parse --show-toplevel`（目前 cwd）
- `branch` = `git rev-parse --abbrev-ref HEAD`

## 3. 叫 workflow
- 呼叫 `Workflow`，name `attest`，args **必須傳真正的 JSON 物件，不可傳 JSON 字串**（傳字串的話 script 收到 string、`args.worktreePath` 是 undefined、直接回 `ok:false`）：
  `{ worktreePath, nreplPort, webPort, portalPort, taskSpec: "$ARGUMENTS", branch, ledgerPath }`
  - `ledgerPath`：這次任務在對話裡有在用的 ledger 就填絕對路徑；沒有就不帶這個欄位，不要自己找一份來填。
- 它背景跑（plan→scope-check→implement→evidence→gate→parallel checks→todo-scope→fix→commit），跑完會通知你。
- 把這次呼叫結果印出的 `scriptPath` 與 Run ID 記下來，step 4 的 `criteria-ask` 要用它 resume。

## 給使用者看的格式（step 4 停下來、step 5 交付都用這個）
每一條審查結果先對照 ledger、任務規格、程式、資料，分成三群：
- **小 bug**：對得到定案、修法只有一種。直接修，只寫件數。
- **我自己判斷的**：查得到答案。由你決定，每條一句：決定＋依據。
- **要你表態**：定案沒寫、也查不到答案，而且會影響畫面、操作、會不會自動送單或撤單；取名也算。每條一句：情況＋建議。

回覆只有這些，從使用者看得到的事寫：
```
小 bug 直接修 <N> 個。

我自己判斷的（不對就回編號）
1. <事情>：<決定>。<依據>

要你表態
2. <情況>，建議 <做法>。
```
- 「要你表態」固定放最下面；編號整則連著編，使用者用編號回。沒有內容的群整段不寫。
- 使用者沒提到的「我自己判斷的」照你的決定做；「要你表態」沒回的再問一次。
- 審查原文、plan、noticed、fixRounds 寫進 `<worktree>/workspace/attest-detail-<stage>-<round>.md`（scope-check 的 round 寫 0，交付的 stage 寫 done），回覆最後一行給這個檔的絕對路徑。

## 4. 收結果、檢查
- `ok=false` 或 `evidencePaths` 空 → 把 `reason` 如實告訴使用者，問要不要重試。不要自己宣稱成功。使用者若給了調整方向（要改 taskSpec），不要直接併進去重跑——先走 step 6「說要改」那道「確認背景＋目標、問過才動手」的 gate，點頭後才回 step 3。
- `ok=false` 且 `stage` 是 `scope-check` → 計畫有超出 ledger 範圍的項目，workflow 還沒動任何檔。把 `scopeCheck.ask` 照上面的格式分群。有「要你表態」就停下來等使用者；沒有就照你的判斷修正 taskSpec、直接回 step 3，這些判斷留到下一次停下來或交付時列給使用者。不改 ledger 的定案。**JVM 不要關。**
- `ok=false` 且 `stage` 是 `criteria-ask` → liyu-audit 回了 ask，workflow 停在 Fix 之前，改動留在 worktree、還沒 commit。**JVM 不要關。**
  - 要分群的有兩種：`todo` 裡 `needsDecision` 是 true 的項目（理由在 `todoAsk`，用 `n` 對應），與 `diffAsk` 的每一條（每條有編號 `n`）。照上面的格式分群；有「要你表態」就停下來等使用者，沒有就由你填 `fixDecisions` 直接 resume，這些判斷留到下一次停下來或交付時列給使用者。
  - `todo` 裡 `needsDecision` 是 false 的項目，resume 後 workflow 會直接修，不問使用者；算進「小 bug」的件數。
  - `reason` 寫「決定沒有涵蓋每一條要使用者決定的項目」時，照實說缺哪幾條。`reason` 寫「待修清單沒人審」時，`todo` 每一條的 `needsDecision` 都是 true，照實告訴使用者這一輪沒有 audit 的意見，待修清單由你照上面的格式分群。
  - 使用者要接著做 → resume：再叫一次 `Workflow`，帶 step 3 記下的 `scriptPath` 與 `resumeFromRunId`，args 是原本那個物件加上 `fixDecisions`。`fixDecisions` 是陣列，每一輪 Fix 之前的決定佔一格；之前幾輪的決定原樣保留，這次的接在最後：`[{ round, todo: [{ n, fix, note }], diffAsk: [{ n, fix, note }] }]`，`todo` 只放 `needsDecision` 是 true 的項目。`round` 直接抄這次回傳的 `round`；同一個 `round` 是補齊決定時，換掉那一格，不要多加一格。`fix` 是 true／false，`note` 放使用者補充的原文；由你判斷的條目放你的決定與依據；都沒有就空字串。前面跑過的階段取快取，從 Fix 開始才真的執行。resume 只能在同一個 session 做。
  - 使用者要重開（要改需求或計畫，或已經換了 session）→ 先問「restore 還是先 commit」：
    - restore：先把 `git -C <worktree> status --short` 的結果列給使用者看（`??` 的新檔會被刪掉），使用者確認後跑 `git -C <worktree> restore --staged --worktree .` 與 `git -C <worktree> clean -fd`，再用 `brepl --p <nreplPort>` 跑 `(user/reset)`。
    - 先 commit：把目前的改動原樣 commit 到 branch，訊息標明「停在 criteria-ask 的未完成版」。
    - 做完才走 step 6「說要改」那道 gate，使用者點頭後回 step 3 從頭叫 workflow，不帶 `resumeFromRunId`、不帶 `fixDecisions`。
- `ok=true` → 查證與修正已在 workflow 的 fix 階段做完（Fix agent 逐條查證，屬實才修，最多 3 輪），主 session 不再自己逐條重現、不開修正輪。直接進 step 5，照實轉述：
  - `blocked` 非空 → 有項目修了 3 輪還沒解，改動已 commit。把 `fixRounds` 每一輪的事實（那輪要修什麼、修了什麼、哪些判定不成立與理由、reset／lint／證據 gate 有沒有過）和 `blocked` 逐條列給使用者，由使用者決定下一步；不要自己再開一輪。
  - `criteriaCheck.ask`、`lead.consider`、`lead.noted`、`noticed` 這時都已不修，照上面的格式分群放進 step 5。

## 5. 固定模板交付 + 把回合交回使用者驗證（照這格式，不要自由發揮；**這一步不問 merge**）
```
✅ 隔離驗證完成（尚未 merge）
web    → http://localhost:<webPort>/
nREPL  → <nreplPort>
Portal → http://localhost:<portalPort>
證據   → <逐一列出 evidencePaths 每個絕對路徑>
plan   → <N> 項
arch-check → <archCheck.verdict>（concerns 寫條數，內容分進下面的群；archCheck 為 null 就寫「未執行」）
fable-check／sonnet-check → lead：act-on <N>／consider <N>／noted <N>／dismissed <N>；lead 為 null 就寫「未執行（reviewer 全數失敗）」；checkReviewers 少於兩個要註明缺哪個
criteria-check → fix <N>／ask <N>；criteriaCheck 為 null 或 skipped 為 true 時整行不寫
noticed → <N> 條；0 條時整行不寫
fix    → <fixRounds 的輪數> 輪（每輪一行：修了什麼、判定不成立什麼＋理由）；0 輪就寫「不需要」；blocked <N>（非空就逐條列，並註明「修了 3 輪還沒解，已 commit，等你決定」）
branch → <branch> @ <commitHash>
```
- 模板後面接「給使用者看的格式」，內容包含先前沒停下來時你自己判斷的每一條。
- 最後加一句「請你開上面的 web 親自驗證；驗完回我『OK / 可以 merge』我才會 merge，要改直接講」，然後**就停在這裡、把回合交回給使用者**。
- **這一步不要用 `AskUserQuestion`、不要列 merge 選單、不要自己 merge、不要關 JVM。** 「workflow 完成」是通知，不是 merge 授權——授權是使用者親自驗證後、另一個回合的事。

## 6. 使用者回來、明確點頭後才收尾
- 使用者**明確說 OK / 可以 merge** → 依序 squash merge 收尾：
  1. `git -C <main-path> status` 確認 main 乾淨（不乾淨就回報、別硬 merge）。
  2. `git -C <main-path> merge --squash <branch>`：把整條 branch 壓成 staged 改動，**不自動產 commit**。
  3. `git -C <main-path> commit`：用 conventional-commit 訊息（正體中文，描述這個功能；結尾加 `Co-Authored-By` trailer）落一筆——這是 squash 後 main 上唯一的 commit。
  4. `ExitWorktree`（移除 worktree）：branch 還 checked out 在 worktree 時不能刪，先移 worktree 釋放。
  5. `git -C <main-path> branch -D <branch>`：squash merge 不被 git 記成已合併，`-d` 會擋，用 `-D` 強刪。
  - 回報 merge 結果 + squash commit hash。
- 使用者**說要改** → **先別急著回 step 3**。修改反饋等同一個新任務，動手前必須先做背景＋目標確認、問過才開跑（這道 gate 只管使用者提出的修改反饋；檢查抓到的 bug 已在 workflow 的 fix 階段修掉，不走這裡）：
  1. 用自己的話覆述：使用者要改什麼、為什麼改（背景）、改完要達成的狀態（目標），並列出你看到的分歧點 / 不確定處。
  2. 背景＋目標講清楚、等使用者確認無誤後，明確問一句「這樣動手對嗎？」。
  3. 使用者點頭後，才把修正併進 taskSpec、回 step 3 再叫一次 workflow。
  - 一律 headless 驗證。**只有一種情況**加 `【畫面問題：真 Chrome 視窗重測】` 標記：使用者說畫面有問題，而 **headless 證據卻顯示沒問題**（截圖說 OK、使用者眼睛說不 OK 的渲染路徑分歧——字型、合成這類）。此時 attest 的 Evidence 階段會改開真 Chrome 有頭視窗，讓證據跟使用者眼睛同一條渲染路徑。一般的樣式／版面修改反饋（顏色、間距、位置——headless 驗得到對錯的）**不加標記**，照常 headless。
  - 沒拿到「背景＋目標確認」＋「動手點頭」前什麼都別改；**JVM 不要關**。
- 使用者**還在驗 / 沒明確點頭** → 什麼都別做，繼續等，JVM 不關。**沒有「OK」就絕不 merge。**

## 硬規則
- 使用者過程中的任何修改反饋（step 4 調整方向、step 6 說要改），一律先覆述背景＋目標、問過「這樣動手對嗎」才回 step 3，不直接把反饋翻成 taskSpec 就開跑。
- JVM 由主 session 持有，使用者明確點頭前不 merge、不刪 branch / worktree。
- 不啟動 runner、不動 `:caps`（即時 feed 由 main 的 runner fan-out；worktree 只驗靜態）。
- 所有 worktree 共用同一個 DB（append-only + optimistic CAS 本就能正確並發），不另起 DB。
- port 一律讀檔 / 讀 config 得來，不要用記憶或臆測的值。
