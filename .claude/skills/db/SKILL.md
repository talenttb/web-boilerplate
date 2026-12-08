---
name: db
description: 本專案的 append-only DB 慣例（commits/refs 兩張通用表、entity shape、:kind 規則、對外投影）。觸發詞：db, append-only, commits, refs, get-ref, write!, merge!, delete!, eid, kind, datasource, optimistic CAS。新增 domain、寫 DB 讀寫、設計 entity 前載入。
---

# Append-only DB

DB 層（db namespace）採 append-only pattern。詳細架構見 `README.md`「Append-only DB」段。

## 兩張通用表
- `commits`：append-only log，每次寫入新增一筆
- `refs`：current state 投影，每個 eid 一筆

所有 domain 共用，透過 `data.kind` 區分。

## Entity shape

```clojure
{:eid  "<kind>_..."
 :data {:kind "<domain>" ...}}  ; kind 是唯一 hard 要求
```

## API

公開函數見 db namespace，對外常用：

- `get-ref` / `get-ref-by-kind`：讀 current state；`get-ref-by-kind` 自動過濾 soft-deleted
- `q!` / `q1!`（`[ds sql-map]`，HoneySQL map）：帶條件的查詢；kind 以外的欄位條件、排序、單筆定位都在 SQL 的 where／order by 做完
- `get-commits` / `get-commit-at`：歷史（= 免費 undo / audit log）/ time travel
- `write!` / `merge!` / `delete!`：optimistic CAS 寫入（衝突 throw）/ patch / soft delete
- 投影選項 `{:select [:data]}`：省 wire、避免外洩 `:commit-id` / `:t` 等 db meta

對外 resolver 一律走 `{:select [:data]}` 投影、回傳前 unpack `:data`：`:eid` / `:commit-id` / `:t` 是 db 內部欄位，不對 caller 暴露。需要時間資訊把它寫進 data（如 `:created-at` / `:updated-at`，標準 ISO-8601 UTC string）。

## 慣例

- **新 domain 不開 table、不寫 DDL、不 `ensure-index!`**（既有 `refs_kind_active` 已涵蓋 kind 過濾）
- **domain ns 對 refs 的查詢走 db 的函數**：`q!`／`q1!` 解決不了時，提議在 db.clj 新增函數。設計時先忽略 `migrate-kind!`／`kind->table` 分表路由
- **邏輯 key 用 map**（如 `{:kind, :symbol}`）（呼應「避免字串拼接作為 key」）
- **新 entity 的 eid 用 `util/eid`**（`(util/eid "ticket")` → `ticket_<16 碼>`）。用業務 key 當 eid（`chart-annotation_<symbol>`、`account_<personal-id>`）是使用者授權的特例，要用先問；業務 key（例如 userDef）放在 data 欄位
- **`:kind` 只是純 domain 名稱**，不准塞次分類：
  ```
  ✗ :kind "chart-overlay/trendline"
  ✗ :kind "user-admin"
  ✓ :kind "chart-overlay"  :type "trendline"
  ✓ :kind "user"           :role "admin"
  ```
  要細分，**另開欄位**（`:type` / `:subtype` / `:role` / `:variant`）。
- **`kind` 這個字只指 entity 類型欄位**：表單 signal、defmulti dispatch 參數等其他層的命名用別的字（事件性質維度用 `lane`，如 `:snapshot`／`:fact`）。命名前先 grep 候選字是不是專案核心語彙（kind、eid、rev、carry、world、exec），撞到就換字

## 時間參數與 raw SQL

- `java.time.Instant` 當 SQL 參數要先轉 `(java.sql.Timestamp/from inst)`；timestamptz 讀回來是 `java.sql.Timestamp`，要 `.toInstant`
- `COALESCE(?, now())` 可以直接吃 nil 參數，不用 `?::timestamptz` cast。用法見 `task_queue.clj` 的 `enqueue!`：`(some-> visible-at java.sql.Timestamp/from)`
- 專案不 require `next.jdbc.date-time`：它一 require 就全域改掉 `LocalDate` 等型別的送法（DATE 變 TIMESTAMP），時間一律在呼叫點轉型
- raw SQL 裡 jsonb 的 `?` 運算子會被 JDBC 當成參數佔位符，改用 `jsonb_exists(col, 'key')`／`jsonb_exists_any`／`@> '["x"]'::jsonb`
