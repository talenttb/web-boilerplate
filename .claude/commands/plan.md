---
description: 討論階段劇本：判 scope、照八段模板收斂設計、紅旗自檢、待答清單點頭後才落 doc/plan-<名>.md；實作交給 /run-attest
argument-hint: <需求描述，例如：後台新增文章>
---

你現在是「討論階段」的主 session 編排者。需求：$ARGUMENTS

這是討論功能的劇本，產出是一份 plan md。本劇本不改任何程式碼、不開 worktree；實作由使用者另打 `/run-attest`。依序執行：

## 0. 判 scope
- 只碰一兩個檔、做法明顯、沒有資料形狀或命名要決定 → 不走 plan。回一句「這個需求可能不需要 plan，直接改？主 tree 還是 worktree？」然後停，等回覆。
- 其餘 → 進 1。

## 1. 先讀再寫
- 讀受影響的 ns、resolver、route、css，寫 `file:line`，不憑印象。派 subagent（pathom-resolver-tracer／Explore）時 prompt 內嵌：檔案搜尋限專案目錄、禁掃 `/`、home、`~/.m2`、`~/.gitlibs`、`~/Library`；第三方 library 原始碼走 REPL 讀。
- 碰到 CLAUDE.md 領域慣例表的情境（resolver、DB、Malli、CSS、Datastar），先載對應 skill 再寫該段。

## 2. 照八段順序填
每段必填；不適用寫「n/a：理由」，不得整段省略。段 2 一定寫在段 3 之前。

| 段 | 必填內容 |
|---|---|
| 1 問題 | 一段：要做什麼、現有系統哪裡讓形狀不明顯、不能破壞的既有呼叫者與資料 |
| 2 用法 | 兩三個真實 call site：EQL query、route 與 handler、REPL 呼叫。看這段就知道做完長什麼樣 |
| 3 形狀 | 3a 資料形狀：只列這次新增或改了語意的 key（值型別、nullable、預設值、rev 是否快照）；kind／type／id／created-at／updated-at 是樣板 key，預設都給、不列。3b 檔案落點：domain fn、resolver、adapter 各放哪個 ns，新開還是併入，一句理由。3c 命名：新 fn、resolver attribute、route、signal 逐一列名。三小節缺一不可 |
| 4 取捨 | 逐條「接受 X 換 Y」 |
| 5 替代方案 | 至少一個具體替代與敗因；真的沒有就寫「唯一可行，因為…」 |
| 6 範圍外 | 明寫這次不做什麼 |
| 7 實作順序與驗證 | gate 制，每 gate 一個證據檔；done 條件一句可證偽 |
| 8 待答 | 問句。每一個使用者尚未點頭的設計選擇都要有一題，附選項與建議 |
| 授權字樣 | 只在有 breaking change 時出現：「使用者已授權本計畫點名的 breaking changes」＋逐項點名 |

3a、3b、3c 填寫指引：
- 3a 寫的是決定，不是完整 map：哪個 key 是新的、哪個值有預設、哪個可為 nil、rev 快不快照。樣板 key 預設都給：kind、type、id、created-at、updated-at（ISO-8601 UTC）每個 entity 一律帶，3a 不列，只在這次改了它們的語意時才出現。
- 資料形狀先於邏輯：先定 map／vector 形狀與 access pattern；能用 group-by、merge-with、update-in、defmulti 這類 core fn 直接承載的就用，寫出用了哪些、為什麼。
- 模組繞 domain 知識分，不按執行順序分（不切 parse／validate／save 三個 ns）。
- 依賴（ds、client、get-config）由 resolver 從 env 解構；邏輯可以直接寫在 resolver 本體，抽成 domain 的 pure fn 時依賴從參數傳入，domain fn 不自己拿 singleton。
- 驗證只在入口（Malli 在 handler／mutation 邊界），domain 內信任。
- 全部放在一個命名良好的 fn；不開 helper／util；單一呼叫者的 wrapper 不寫。
- 命名對齊既有 attribute prefix 與 var 命名慣例（`/pathom3`、`/db` skill 末段）。

## 3. 紅旗自檢
對段 3 的形狀逐條過，每條寫「pass」或一句說明，附在草稿末尾：
1. **淺模組**：呼叫者要自己串好幾個公開 fn 才完成一件事 → 收成一個 fn。
2. **資訊外洩**：同一個內部決定（字串格式、policy 值、欄位分組規則、schema）寫在兩處 → 只留一處。不含「SDK／transport 型別上介面」：本專案要求直接用 SDK 資料結構、req 貫穿全部函數。
3. **時序切分**：按執行順序切模組 → 改按 domain 知識分。
4. **直通轉呼叫**：同參數原樣轉、沒加意義的 fn → 刪。例外一：resolver 層整層豁免，它是依賴注入與排序的接縫，讓 Pathom 算依賴與平行。例外二：為 Backward Compatible 保留的舊名 alias 豁免。

第二個真實消費者出現、要抽共用 fn 時：抽前列入段 8 問使用者；抽出的 fn 留同一個 domain ns，不開 util ns。

（四條改寫自 pstack architect 的 design-red-flags，MIT。）

## 4. 交付草稿、停下
- 先框架後細節：第一輪只給段 1–5、紅旗自檢、段 8；使用者對框架點頭後才展開段 6–7 與授權字樣。
- 議題數 ≥ 4 開 ledger 檔，每定案一項用使用者原話記進去，下一則讀回確認；plan md 的定案引用 ledger 編號。
- 回覆末尾只有一個待答清單，Q1、Q2… 編號，每題一個主題。
- 不寫檔、不改程式、不開 worktree。等使用者點頭。

## 5. 點頭後落檔
- 使用者明確說 OK → 寫 `doc/plan-<名>.md`：八段全文加紅旗自檢結果；之後每輪驗收回饋追加「第 N 輪修訂」段。
- 開工由使用者打 `/run-attest`，本劇本到此為止。
