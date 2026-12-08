---
name: datastar
description: Use when building reactive web UIs with backend-driven updates via Datastar 1.0. Triggers: SSE streaming, real-time updates, data-* attributes, patch-elements, patch-signals, hypermedia, HTMX alternative, datastar-clojure SDK.
---

# Datastar（v1.0）

輕量級（約 11KB）超媒體框架，採用「後端驅動前端」模式。後端透過 SSE 推送 DOM 更新和信號變更，前端用 `data-*` 屬性定義反應性行為。本 skill 對齊 **Datastar 1.0** 與 Clojure SDK `1.0.0`。

## 核心概念

| 概念 | 說明 |
|------|------|
| **Signals** | 反應性狀態，用 `$` 前綴存取（如 `$count`） |
| **SSE Events** | 後端推送；1.0 只剩兩種：`datastar-patch-elements`（修改 DOM）、`datastar-patch-signals`（修改狀態） |
| **Expressions** | `data-*` 屬性中的 JS 表達式，自動追蹤依賴 |
| **執行 script / redirect** | 不再是獨立的 SSE event，改由 SDK sugar 透過 `patch-elements!` 注入 `<script>` 實作 |

## 前端載入

```html
<script type="module"
        src="https://cdn.jsdelivr.net/gh/starfederation/datastar@v1.0.0/bundles/datastar.js">
</script>
```

## Clojure SDK 快速參考

```clojure
;; deps.edn
;; {dev.data-star.clojure/sdk      {:mvn/version "1.0.0"}
;;  dev.data-star.clojure/http-kit {:mvn/version "1.0.0"}}

(require '[starfederation.datastar.clojure.api :as d*]
         '[starfederation.datastar.clojure.adapter.http-kit :as hk])

(defn handler [request]
  (hk/->sse-response request
    {hk/on-open
     (fn [sse]
       (d*/with-open-sse sse
         (d*/patch-elements! sse "<div id=\"target\">Hello</div>")))
     hk/on-close
     (fn [sse status]
       (println "closed" status))}))
```

### SDK 函數

| 函數 | 用途 |
|------|------|
| `d*/patch-elements!` | 修補 DOM 元素（需有 id 或用 `d*/selector`） |
| `d*/patch-elements-seq!` | 批次送多個元素字串 |
| `d*/patch-signals!` | 修補 signals（RFC 7386 JSON Merge Patch） |
| `d*/remove-element!` | 移除元素 |
| `d*/execute-script!` | 執行 JS（透過注入 `<script>` 實作） |
| `d*/redirect!` / `console-log!` / `console-error!` | `execute-script!` sugar |
| `d*/close-sse!` | 關閉連線 |
| `d*/with-open-sse` | macro，finally 自動 close |
| `d*/lock-sse!` | macro，加鎖避免多 thread 寫入交錯 |
| `d*/get-signals` | 從 request 取 signals（回傳 JSON 字串，需自行 parse） |
| `d*/datastar-request?` | 判斷是否為 Datastar 請求 |
| `d*/sse-get` / `sse-post` / `sse-put` / `sse-patch` / `sse-delete` | 產生 action 表達式字串 |

### patch-elements! 選項

**重要**：選項 map 的 key 是 `d*/` namespace 下的 **def**（namespaced keyword），**不是** `:selector` / `:mode`。

```clojure
(d*/patch-elements! sse html)
(d*/patch-elements! sse html
  {d*/selector   "#target"
   d*/patch-mode d*/pm-inner})
```

| Option | 值 | 說明 |
|--------|-----|------|
| `d*/selector` | CSS selector | 目標元素（沒填則用 HTML 根元素的 id） |
| `d*/patch-mode` | `d*/pm-outer` | 替換外層 HTML（預設，會 morph） |
| | `d*/pm-inner` | 替換內層 HTML |
| | `d*/pm-replace` | 直接整個替換，**不 morph**（1.0 新增） |
| | `d*/pm-prepend` | 前置到子項 |
| | `d*/pm-append` | 附加到子項 |
| | `d*/pm-before` | 插入為前兄弟 |
| | `d*/pm-after` | 插入為後兄弟 |
| | `d*/pm-remove` | 移除元素 |
| `d*/use-view-transition` | boolean | 啟用 View Transition API |
| `d*/id` / `d*/retry-duration` | — | SSE event id / reconnect 間隔 |

### patch-signals! 選項

```clojure
(d*/patch-signals! sse (json/write-value-as-string {:count 42}))
(d*/patch-signals! sse (json/write-value-as-string {:x 0})
  {d*/only-if-missing true})
```

`patch-signals!` 遵循 RFC 7386 JSON Merge Patch：**value 為 `null` 代表「刪除該 signal」**——這是功能，是移除 signal 的正規手段，刪掉後該 signal 的前端綁定即失效。要「清空值但保留 signal 與綁定」（如送出後清表單）用 `""`／`0`；注意 Clojure map 裡的 `nil` 經 JSON 序列化就是 `null`，等於下刪除指令。兩種都合法，依你要「刪」還是「清」自行選擇。

`patch-signals!` 需要 JSON 字串或可序列化成 JSON 物件的資料，SDK **不內建 JSON 序列化**，請自備 jsonista 等函式庫。

## 前端 data-* 屬性

### 狀態管理

```html
<div data-signals:count="0"></div>
<div data-computed:double="$count * 2"></div>
<input data-bind:name />
<pre data-json-signals></pre>    <!-- 1.0 新增：debug 顯示 signals -->
```

### Signal 名大小寫（server-rendered HTML 必讀）

HTML parser 會把屬性名小寫化：原始碼寫 `data-bind:memberName`，DOM 裡變成 `data-bind:membername`，signal 就成了 `$membername`，跟表達式裡的 `$memberName` 對不上。三種寫法實測（Datastar 1.0）：

| HTML 寫法 | 實際 signal |
|---|---|
| `data-bind:memberName` | `membername`（camelCase 遺失，勿用） |
| `data-bind:member-name` | `memberName`（kebab key 自動轉 camelCase） |
| `data-bind="memberName"` | `memberName`（值形式，屬性值保留大小寫） |

所有以 colon key 帶 signal 名的屬性（`data-bind:`／`data-signals:`／`data-computed:`／`data-ref:`／`data-indicator:`…）都適用同一規則：signal 名含大寫時，用 kebab-case key 或值形式。

本樣板 demo（旅費分帳）表單即用值形式。

### DOM 綁定

```html
<span data-text="$count"></span>
<div data-class:active="$isActive"></div>
<div data-show="$visible"></div>
<div data-style:opacity="$fade"></div>
```

### 事件處理

```html
<button data-on:click="$count++">+1</button>
<button data-on:click="@post('/api/data')">Fetch</button>
<div data-on-intersect="@get('/lazy-load')"></div>
<div data-on-interval__duration.1000ms="@get('/poll')"></div>
<div data-on-signal-patch="@post('/save')"
     data-on-signal-patch-filter="{include: /^form\\./}"></div>
```

### Actions（呼叫後端）

| Action | 用途 |
|--------|------|
| `@get(url, opts?)` | GET 請求 |
| `@post(url, opts?)` | POST 請求 |
| `@put(url, opts?)` / `@patch` / `@delete` | 對應方法 |
| `@peek(() => $x)` | 讀取但不追蹤依賴 |
| `@setAll(val, filter)` / `@toggleAll(filter)` | 批次設定/切換 signals |

HTTP action opts 新增：`retry`, `retryInterval`, `retryScaler`, `retryMaxWait`, `retryMaxCount`, `requestCancellation`, `openWhenHidden`, `selector`, `payload`。

### GET 的用途

- 主 route handler 的 `(and (= :get (:request-method req)) (d*/datastar-request? req))` 分支保留給頁面的 `data-init`。
- 換頁、導覽用 `<a>`；送出、篩選、更新用 `@post`。
- 確實需要 `@get` 時開 sub route（例：lazy-load、polling 某個 component 時，由下一層 route 提供資料），使用前先跟使用者確認。

詳細屬性與 action 參考見 @references/attributes.md 和 @references/clojure-sdk.md。

## Expression 語法（1.0）

`data-*` 屬性裡的 JS expression 可以用：

| 寫法 | 意義 |
|------|------|
| `$foo` | 讀 signal `foo`（仍用 `$` 前綴） |
| `$foo = 1` | 寫 signal |
| `el` | 當前元素（**不是** `$el`） |
| `evt` | 事件物件（**不是** `$event`） |
| `@action(...)` | 呼叫 action（`@get` / `@post` / `@peek` / `@setAll` 等） |

```html
<input data-on:input="$search = el.value" />
<button data-on:click="evt.preventDefault(); @post('/save')">Save</button>
<div data-text="el.offsetHeight"></div>
```

1.0 移除的「magic」：舊版 Alpine-style 的 `$el` / `$event` / `$refs` / `$watch` / `$$` 都拿掉了，改用上面這些明確變數。舊版 `data-scope="form"` + `$$name` 改以信號前綴慣例（直接用 `$form.name`）。

## Script / Redirect / Console（sugar over patch-elements!）

1.0 砍掉獨立的 `execute-script` / `redirect` SSE event，改由 `patch-elements!` 把 `<script>` append 到 `<body>`，瀏覽器 parse 時執行；預設 `auto-remove` 執行後移除。

```clojure
;; Inline JS
(d*/execute-script! sse "alert('hi')")
;; 實際送的是：patch-elements! "<script>alert('hi')</script>" {selector "body" mode :append}

;; 跳轉（內部用 setTimeout 避免同步執行時機問題）
(d*/redirect! sse "/new-page")

;; Console log/error（字串會被 quote 包住，別自己加引號）
(d*/console-log!   sse "saved")
(d*/console-error! sse "validation failed")

;; 保留 script 不移除（動態 import module）
(d*/execute-script! sse
  "import('/js/late.js').then(m => m.init())"
  {d*/auto-remove false
   d*/attributes  {"type" "module"}})
```

**踩雷點**：`console-log!` / `console-error!` 的實作是 `(str "console.log(\"" msg "\")")`，**字串內含雙引號會破掉**；要安全就自己 `d*/execute-script!` 傳已 escape 的 JS，或改走 `patch-signals!` 丟到 `data-effect` 裡 log。

## Query param + signal 整合（後端作為決策點）

**信號會自動隨 HTTP action 送到後端**：`@get` 放 query string、`@post/@put/@patch/@delete` 放 body。後端用 `d*/get-signals` 取得 JSON 字串，parse 後依信號值決定要 patch 什麼回去。這是 Datastar「後端作為 SoT」的主要機制 — **state 在信號、decision 在後端**，不要在前端自己算分支。

```html
<div data-signals="{status: 'all', q: '', page: 1}"></div>
<input data-bind:q data-on:input__debounce.300ms="@post('/tasks')" />
<select data-bind:status data-on:change="@post('/tasks')">
  <option value="all">全部</option>
  <option value="pending">待處理</option>
</select>
<button data-indicator:loading data-attr:disabled="$loading" data-on:click="@post('/tasks')">
  <span data-show="$loading">...</span>Refresh
</button>
```

```clojure
(defn tasks-handler [request]
  (let [{:keys [status q page]}
        (some-> (d*/get-signals request)
          (json/read-value json/keyword-keys-object-mapper))]
    (hk/->sse-response request
      {hk/on-open
       (fn [sse]
         (d*/with-open-sse sse
           (d*/patch-elements! sse
             (render-tasks-list {:status status :q q :page (or page 1)}))))})))
```

URL 同步（free 版手寫、Pro 版用 `data-query-string` / `data-replace-url`）：

```html
<div data-effect="history.replaceState(null, '',
       '?status=' + encodeURIComponent($status))"></div>
```

## Streaming data 建議

`patch-signals!` 用 [RFC 7386 JSON Merge Patch](https://datatracker.ietf.org/doc/html/rfc7386)，**可且應該只送 delta**：

| 動作 | 送法 |
|------|------|
| 更新 `$market.AAPL.price` | `{:market {:AAPL {:price 101}}}`（其他 symbol 與 AAPL.volume 都不動） |
| 刪除 `$market.TSLA` | `{:market {:TSLA nil}}` |
| **Array 無法深合併** | 整個陣列會被覆蓋 → K/V map keyed by id/timestamp 更適合增量 |

### 適不適合用 Datastar 做 streaming？

| 場景 | 頻率 | 建議 |
|------|------|------|
| 持倉 / 帳戶 P&L | 1–5 Hz | ✅ Datastar 直送 |
| 盤中最後成交價（top-N symbol） | 5–30 Hz | ✅ Datastar + brotli + delta patch-signals |
| 完整 L2 order book / 每筆 tick / 大量 symbol | 30+ Hz | ⚠️ 臨界；brotli 後通常仍可接受。極端情境可「顯示層用 DS、計算層另開 WS」 |
| 二進位、雙向 low-latency | — | ❌ 用原生 WebSocket，不要塞 SSE |

### Candles 建模

即時推播若要增量，把 candles 存成 `{timestamp → bar}` 的 map 而不是 array，才吃得到 Merge Patch delta；歷史載入送 array 也行但每次都要全量送。

```clojure
;; ❌ array — 每次都要全量送
(d*/patch-signals! sse
  (json/write-value-as-string {:feed {:ohlc (all-candles sym)}}))

;; ✅ map keyed by timestamp — 只送最新一根
(d*/patch-signals! sse
  (json/write-value-as-string
    {:feed {:ohlc {(str last-ts) {:o 100 :h 101 :l 99 :c 100.5}}}}))
```

一次送全部 array 適合歷史載入；即時更新建議另開 handler，走 map-keyed delta。

## 常見模式

### 短連線（單次更新後關閉）

```clojure
(defn click-handler [request]
  (hk/->sse-response request
    {hk/on-open
     (fn [sse]
       (d*/with-open-sse sse
         (d*/patch-elements! sse (render-result))))}))
```

### 長連線（Broadcast）

```clojure
(def !connections (atom #{}))

(defn subscribe [request]
  (hk/->sse-response request
    {hk/on-open  (fn [sse] (swap! !connections conj sse))
     hk/on-close (fn [sse _] (swap! !connections disj sse))}))

(defn broadcast! [html]
  (doseq [sse @!connections]
    (d*/lock-sse! sse
      (d*/patch-elements! sse html))))
```

### 與 Pathom3 整合

```clojure
(pco/defresolver live-data [{::keys [sse-connections]} _]
  {::pco/output [:app/live-subscribers]}
  {:app/live-subscribers (count @sse-connections)})
```

## 常見錯誤

| 錯誤 | 解法 |
|------|------|
| 元素沒更新 | 確保 HTML 根元素有 `id`，或傳 `d*/selector` |
| 傳 `{:selector ... :mode :inner}` 沒作用 | 1.0 options key 要用 `d*/selector` / `d*/patch-mode` / `d*/pm-inner` 這類 def |
| `patch-signals!` 丟 ClassCastException | 需傳 **JSON 字串**，不是 Clojure map；先 `json/write-value-as-string` |
| SSE 連線中斷 | 檢查 `on-close` 是否正確清理；短連線首選 `with-open-sse` |
| 信號值沒變 | 用 `$signal` 存取，不是 `signal` |
| 事件沒觸發 | `data-on:click` 不是 `data-onclick` |
| `data-scope` 找不到 | 1.0 已移除，改用 signal 前綴慣例（如 `$form.foo`） |
| `$el` / `$event` 未定義 | 1.0 已移除，改用 `el` / `evt` |
| 陣列 patch 後全變 | Merge Patch 不深合併陣列；用 `{id → item}` map 才吃得到 delta |
| `console-log!` 內嵌雙引號炸掉 | 實作是字串拼接，自己 `d*/execute-script!` 傳完整 JS |
| `data-signals` 裡巢狀資料的 `null` 到前端變成 `""` | 經 signal 傳進 JS 的資料（如 `$_snapshot` 陣列內的 `{:rate nil}`），前端拿到的是空字串，`v ?? 預設` 擋不住、相減時 `""` 被當 0。判斷「有沒有值」一律用 `typeof v === 'number'`（或對應型別），不要用 `!= null`／`??`（2026-10-13 有效 MA 半年 rate 實測） |
| `data-attr:aria-pressed="$x"` 後 `[aria-pressed="true"]` 樣式不生效 | **expr 回傳 boolean 時，`true` 被設成空字串 `""`（不是 `"true"`）、`false` 直接 `removeAttribute`**。要讓 CSS match 特定值，expr 必須回傳**字串**：`"$x ? 'true' : 'false'"`。詳見 @references/attributes.md |
| 重送同一塊 HTML 後，JS 對 DOM 做的事（列序、`hidden`、expando）被還原，但 `data-effect` 沒重跑 | outer morph 原地保留元素、把屬性與子節點對齊成新 HTML，signals 沒變所以 effect 不重跑。解法兩半：(1) effect 屬性值尾端夾 `/*<random-uuid>*/`，每次 render 值不同，Datastar 的 MutationObserver 會重新 apply（handler.clj:97、views.clj 的 `dash:<ma-radar-card>`）；(2) JS 的 memo 放在元素的 `data-*` 屬性而不是 expando——新 HTML 沒這個屬性，morph 會 `removeAttribute` 清掉，下一次 apply 自然重做（2026-10-19 MA 雷達 card 排序實測） |
| console 出現 `PatchElementsNoTargetsFound`，metadata 帶 `{selector: …}` | `patch-elements!`／`remove-element!` 指到的 selector 在頁面上找不到元素就會丟這個錯（`mode remove` 也一樣），功能可能照常但 console 有雜訊。會出現又消失的區塊改成常駐在 DOM、用 `data-show` 切換，後端每次固定 patch 同一個 selector，就不需要「存在才移除」的判斷（2026-11-10 期貨下單 card 確認區實測） |
| 元素被換掉或移除後，`data-init__delay` 排的動作還是照樣執行 | Datastar 在元素移除／屬性變更時只會呼叫該屬性 `apply` 回傳的 cleanup。1.0 bundle 的 `init` 用 `setTimeout` 做 delay 但**不回傳 cleanup**，所以計時不會取消；`on-interval` 回傳 `clearInterval`，會跟著元素停掉。需要可取消的計時或倒數用 `data-on-interval__duration.1s`，或在 `data-init` 的表達式裡自己檢查「還是不是當初那一筆」。delay／duration 可寫 `300s` 或 `300000ms`（2026-11-10 讀 bundle 原始碼） |
| 常駐在初始 HTML 的 `data-show` 元素，頁面載入時先閃一下才隱藏 | Datastar 啟動前屬性還沒生效。在元素上加 inline `style="display: none"`：1.0 的 `show` 在條件為真且 `display` 是 `none` 時會 `removeProperty`，為假時設回 `none`，並監看 `style` 變化，所以後端重送同一塊（帶著 `display: none`）也會被重新評估（2026-11-10 讀 bundle 原始碼＋下單 card 實測） |

## Best Practices（The Tao of Datastar）

官方 `/guide/the_tao_of_datastar` 列出的原則。每條標成兩種：

- **Agent default**：照做，不用說明。
- **Agent trigger**：寫出來的 code 要偏離時，先停下來，在 code 旁的 `comment` 或回覆裡寫明是哪個具體需求逼你偏離；講不出具體需求就回到 default。

### State
- **Agent default**：後端是 SoT。前端只接收 patch，畫面上的資料一律由後端 render。
- **Agent default**：Signals 只用在 UI 互動切換（`data-show`）、form 綁定（`data-bind`）、動作進行中鎖住（`data-indicator`，見下方「動作進行中鎖住」）。
- **Agent trigger**：要新增一批 signal，或 signal 的值在重新整理頁面後仍有意義 → 這份 state 屬於後端。
- **Agent default**：UI 狀態信號隨請求帶給後端，由後端決策（見「Query param + signal 整合」）。

### DOM 更新：Fat morph
- **Agent default**：POST handler 的回應是**重跑該頁的整頁 render（`render-xxx-page`），用 `d*/patch-elements!` 整份送回去**，預設 patch mode（outer）會 morph 整份 DOM，只有實際變動的節點被更新。

  ```clojure
  (d*-hk/->sse-response req
    {d*-hk/on-open
     (fn [sse]
       (pathom/process-eql [(list 'xxx/do-something {...})])
       (d*/patch-elements! sse (render-xxx-page req))
       (d*/close-sse! sse))
     d*-hk/write-profile (d*-brotli/->brotli-profile)})
  ```

- 整頁送回去不需要 id：1.0 bundle 收到含 `</html>` 的 HTML 時，morph 目標是 `document.documentElement`（`<body>`、`<head>` 同理，分別對應 `document.body`／`document.head`）。
- 後端不管「這次哪些區塊變了」：哪一塊要更新由 morph 的 diff 決定；整頁 render 是 SoT 的投影，跑一次就是最新狀態。HTML 量大靠 Brotli 壓縮承擔。
- **Agent trigger**：要只 patch 單一區塊、要用 `d*/pm-replace`、要送 `location.reload()`／`redirect!` 回同一頁 → 停下來寫明理由。
- 需要保留的瀏覽器內部狀態（video 播放位置、`<details open>`、input value）用 `data-ignore-morph`／`data-preserve-attr`。

### 動作進行中鎖住
- **Agent default**：每個觸發 `@post`／`@put`／`@patch`／`@delete` 的元素，都配一組 `data-indicator:x` ＋ `data-attr:disabled="$x"`。請求送出時 `$x` 變 `true` 鎖住，SSE 回應結束（後端 `close-sse!`）時變回 `false` 解開，不用另外寫解鎖。

  ```html
  <button data-indicator:saving
          data-attr:disabled="$saving"
          data-on:click="@post('/xxx')">儲存</button>
  ```

- **Agent default**：表單把整組欄位包進 `<fieldset>`，鎖在 `<fieldset>` 上，整組 input／button 一起鎖住。

  ```html
  <form data-on:submit__prevent="@post('/xxx')" data-indicator:saving>
    <fieldset data-attr:disabled="$saving">
      <input data-bind:name />
      <button type="submit">儲存</button>
    </fieldset>
  </form>
  ```

- **CQRS（結果走長連線回來）**：短連線 POST 一送出就結束，indicator 會太早解開。改成點擊時在元素上加 class 並 disable，後端從長連線 fat morph 回新 HTML 時，新 HTML 沒有這個 class／屬性，morph 會把它們拿掉，自然解鎖。

  ```html
  <button data-on:click="el.classList.add('loading'); el.disabled = true; @post('/xxx')">
    執行<span class="spinner"></span>
  </button>
  ```

### SSE pattern
- **Agent default**：短請求用短連線（`with-open-sse`／on-open 結束即 `close-sse!`）。
- **Agent default**：即時推播用長連線 + broadcast atom（見上方常見模式）。
- **Agent default**：CQRS——一條長連線的讀（subscribe）+ 多條短連線的寫（mutation）。
- **Agent default**：開啟壓縮（Brotli 對 SSE 約 200:1，http-kit adapter 用 `(d*-brotli/->brotli-profile)`）。

### Navigation & History
- **Agent default**：用標準 `<a>` 做頁面跳轉；後端要轉到別頁時用 `d*/redirect!`。
- **Agent trigger**：要呼叫 `pushState`／`replaceState` 或自己處理返回鍵 → 停下來寫明理由（URL 同步 query param 見「Query param + signal 整合」）。
- 平滑轉場可搭配 `d*/use-view-transition`（完整 `data-view-transition` 屬性是 Pro）。

### Honest UI 與 a11y
- **Agent default**：動作的結果由後端確認後 patch 回來；等待期間用上面的「動作進行中鎖住」。
- **Agent default**：semantic HTML（`<form>`／`<fieldset>`／`<button>`／`<nav>`）、需要時補 ARIA，鍵盤操作可用。

### Agent trigger 對照表

寫到左欄的東西時停下來，改走右欄：

| 寫到這個時 | 改走 |
|-----------|------|
| 前端算過濾、排序、分頁 | 把條件放 signal 帶給後端，後端 render 結果 |
| signal 存後端資料當快取 | 需要時向後端拿，後端 render |
| 前端先顯示成功、失敗再還原 | 鎖住等後端回應，結果由後端 patch |
| 前端重複一份後端的驗證規則 | 後端驗證，錯誤 render 進回應的 HTML |
| 前端拼 HTML／自建 component | 後端 hiccup render，一份 component |
| 為簡單的請求／回應開 WebSocket | 長連線 SSE 讀 + 短連線 HTTP 寫 |
| 後端挑「這次要更新哪幾個 id」 | 整頁 render，fat morph |

## 1.0 變更重點

**SDK 重命名（來自 2025-06 的 SDK ADR，已於 RC 階段落地）：**

| 舊 | 新 |
|---|---|
| `merge-fragment!` / `merge-fragments!` | `patch-elements!` / `patch-elements-seq!` |
| `remove-fragments!` | `remove-element!` |
| `merge-signals!` | `patch-signals!` |
| `remove-signals` | **已刪除**，改用 `patch-signals!` 傳 `nil` 刪除 |

**協定 / 前端：**

- SSE 協定只剩 `datastar-patch-elements` / `datastar-patch-signals` 兩個事件
- `execute-script!` / `redirect!` / `console-log!` / `console-error!` 改由 `patch-elements!` 注入 `<script>` 實作
- Options map 的 key 必須用 `d*/` 下的 def（namespaced keyword），不可用 `:selector` / `:mode`
- 新增 `pm-replace` patch mode（不 morph）
- 新屬性：`data-json-signals`、`data-on-signal-patch-filter`
- **修飾符語法（release vs RC 不一樣）**：1.0 release 用 `__` 分隔修飾符，`.` 分隔修飾符的內部值。例：`data-on:submit__prevent`、`data-on:input__debounce.300ms`、`data-on-interval__duration.5s`。1.0 RC 時期是 `.prevent` / `.debounce.300ms`，**寫舊語法不會報錯但整段被當成 event 名 → 修飾符不生效**（form 會做原生 submit）
- **行為和這份 skill 的範例對不上時**：直接看 bundle。把上面 `<script>` 用的那個 CDN bundle `curl` 下來，grep `name:"on"`／`name:"bind"` 這類 plugin 定義，看 attribute key 怎麼 parse（修飾符是 `split("__")`）
- **已移除**：`data-scope`、魔術函式 `$el` / `$event` / `$refs` / `$watch` / `$$`（改用 `el` / `evt` / signal 前綴）
- HTTP action 新增 retry / cancellation / openWhenHidden / payload / selector 等選項
- Adapter package：`adapter-jetty` 已改名 `adapter-ring`（早於 1.0）
