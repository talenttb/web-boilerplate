export const meta = {
  name: 'attest',
  description: '在主 session 已起好的隔離 worktree+JVM 上：implement→(user/reset)→產證據(一律落檔)→證據 gate(沒過自動重跑)→review→commit，回傳結構化結果(含 ports/證據路徑)給主 session 交付使用者',
  phases: [
    { title: 'Implement', model: 'sonnet' },
    { title: 'Evidence', model: 'sonnet' },
    { title: 'Gate', model: 'sonnet' },
    { title: 'Review', model: 'fable' },
    { title: 'Interrogate', model: 'fable' },
    { title: 'Commit', model: 'sonnet' },
  ],
}

let input = args
if (typeof input === 'string') { try { input = JSON.parse(input) } catch (_) { input = null } }
if (!input || !input.worktreePath || !input.nreplPort || !input.taskSpec || !input.branch) {
  return { ok: false, reason: '缺前置 args：需要 worktreePath / nreplPort / webPort / portalPort / taskSpec / branch 的 JSON 物件（主 session 要先 bb worktree-up 並讀 .nrepl-port + config 填入；注意 args 要傳物件，不是 JSON 字串）' }
}

const { worktreePath, nreplPort, webPort, portalPort, taskSpec, branch } = input
const headedRetest = taskSpec.startsWith('【畫面問題：真 Chrome 視窗重測】')
const launchOpts = headedRetest ? '{ channel: "chrome", headless: false }' : '{ channel: "chrome", headless: true }'

const base = (body) => `
你在「既存」worktree 作業，絕對路徑：${worktreePath}
不要開新 worktree、不要跑 bb worktree-up、不要 isolation。
所有 git 一律 git -C ${worktreePath}；所有 Clojure 一律 brepl --p ${nreplPort}（heredoc 模式）。
硬規則：禁註解/docstring；Backward Compatible（不可 in-place 改寫既有 fn/resolver、不做 migration）；單人使用。
改 src/ 後唯一 reload 是 (user/reset)，禁 :reload / :reload-all。
檔案搜尋（find／grep -r／rg／glob／ls -R）一律限 ${worktreePath} 之內；禁掃 /、home、~/.m2、~/.gitlibs、~/Library。需要專案外的檔案就回報缺什麼，不自行去找。
要讀第三方 library 原始碼走 REPL：(clojure.repl/source 某fn) 或 (slurp (clojure.java.io/resource "路徑.clj"))，classpath 直讀，零檔案系統搜尋。
${body}`

const MAX = 3
let implResult = null
let evResult = null

for (let i = 0; i < MAX; i++) {
  phase('Implement')
  const impl = await agent(base(`
任務：${taskSpec}
做完變更後 brepl --p ${nreplPort} 跑 (user/reset)，斷言沒有 exception
（看到 7888 Address already in use 屬正常忽略；硬失敗會直接 throw、不會印 ✓ Code reloaded——沒看到 ✓ 就是壞了，修好再繼續）。
改完並 (user/reset) 成功後，跑 \`bb lint\`（等同 clj-kondo --lint src dev test），必須 errors 0 / warnings 0，沒過就修到過再回報。
修 lint 的慣例：shadowed-var 用解構改名、不動 map key（{ba :bytes} 式）或換語意名（db-name 這類）；沒用到的 binding 加 _ 前綴；comment 塊不重複 require ns 已載的 namespace；框架慣用名（如 Pathom plugin 的 resolve）走 .clj-kondo config 的 :shadowed-var :exclude，不硬改名。`), {
    label: `implement#${i + 1}`, phase: 'Implement', model: 'sonnet',
    schema: {
      type: 'object', additionalProperties: false,
      required: ['changedFiles', 'resetOk', 'lintOk'],
      properties: {
        changedFiles: { type: 'array', items: { type: 'string' } },
        resetOk: { type: 'boolean' },
        lintOk: { type: 'boolean' },
      },
    },
  })
  if (!impl.resetOk || !impl.lintOk) { log(`第 ${i + 1} 次 reset 或 lint 失敗，重跑 implement`); continue }

  phase('Evidence')
  const ev = await agent(base(`
做靜態 sanity 自驗（不驗 streaming / live tick）。證據「一律落檔」到 ${worktreePath}/workspace/：
- 改畫面 / DOM / CSS / canvas → 用 playwright 截圖，一律 chromium.launch(${launchOpts})，不得改成別的 launch 參數。
  ${headedRetest
    ? '這次是使用者親眼看到畫面有問題後的重測：開真 Chrome 有頭視窗，讓證據跟使用者看到的同一條渲染路徑（會搶走使用者鍵盤焦點，只有這種帶標記的重測才准開）。'
    : '真 Chrome 的 new headless：GPU、字型、layout 與有頭視窗相同，且不會像有頭視窗搶走使用者鍵盤焦點；禁用不帶 channel 的 headless shell——它走 SwiftShader 軟體 GL、且綁 playwright 版本要另外下載 binary。已知差異：有頭與 headless 在 font-metrics 導出的尺寸（表單控制項、td、line-height: normal）有 ≤0.5px 差；這裡的證據是 sanity 不做像素回歸，可忽略。'}
  視覺分支（CSS/canvas）固定 newPage({ viewport: { width: 1440, height: 900 } })，screenshot 用 clip 框目標元素或 viewport，禁 fullPage。
  載 http://localhost:${webPort}/<頁面>，截圖存 ${worktreePath}/workspace/<語意檔名>.png
  （flat 檔名，禁 /tmp、禁 final_runs 深層結構）。回報／顯示截圖時一律給完整絕對路徑。
- 純後端 / 資料 / 函數 → brepl 驗 return / DB，(tap> {:asserted .. :actual ..}) 進 Portal，
  並 (spit "${worktreePath}/workspace/evidence-<語意名>.edn" (pr-str {:asserted .. :actual ..})) 把同一份斷言+實際值落檔。
- 純 refactor / 改名 / config → 跑 probe 證明既有行為沒壞（同一 query reset 前後同值、或頁面照樣 render），結果一樣寫進 ${worktreePath}/workspace/ 的檔。
回傳每個證據檔的絕對路徑、種類、一句 sanity 結論。`), {
    label: `evidence#${i + 1}`, phase: 'Evidence', model: 'sonnet',
    schema: {
      type: 'object', additionalProperties: false,
      required: ['evidencePaths', 'evidenceKind', 'sanity'],
      properties: {
        evidencePaths: { type: 'array', items: { type: 'string' } },
        evidenceKind: { type: 'string', enum: ['screenshot', 'portal-tap', 'probe'] },
        sanity: { type: 'string' },
      },
    },
  })

  phase('Gate')
  const gate = await agent(base(`
逐一用 Bash 對下列每個證據檔跑 ls -la，照實回報實際 byte size（不要臆測，看不到就回 0）。
另外對每個 .png 截圖：用 Read 直接看圖，確認畫面真的呈現了這次改動該有的東西
（不是空白、不是錯誤頁、不是 loading），回報 visualOk 與一句「你看到什麼」（非截圖檔填 visualOk:true、visualNote:"非截圖"）：
${ev.evidencePaths.map((p) => `- ${p}`).join('\n')}`), {
    label: `gate#${i + 1}`, phase: 'Gate', model: 'sonnet',
    schema: {
      type: 'object', additionalProperties: false,
      required: ['files'],
      properties: {
        files: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['path', 'size', 'visualOk', 'visualNote'],
            properties: { path: { type: 'string' }, size: { type: 'number' }, visualOk: { type: 'boolean' }, visualNote: { type: 'string' } },
          },
        },
      },
    },
  })

  const gateOk = gate.files.length >= ev.evidencePaths.length
    && gate.files.every((f) => f.size > 0)
    && gate.files.filter((f) => f.path.endsWith('.png')).every((f) => f.visualOk === true)
  if (gateOk) { implResult = impl; evResult = ev; break }
  log(`第 ${i + 1} 次證據 gate 沒過（有檔不存在或 size 0），重跑 implement`)
}

if (!evResult) {
  return {
    ok: false,
    reason: `${MAX} 次內無法產出可檢查的證據檔`,
    ports: { nrepl: nreplPort, web: webPort, portal: portalPort },
  }
}

phase('Review')
const review = await agent(base(`
git -C ${worktreePath} diff 自己看過，對照本專案 CLAUDE.md 硬規則 review 這次改動
（Backward Compatible、禁 in-place 改 resolver、禁 migration、resolver prefix、append-only、禁註解、:kind 不塞次分類）。
並確認剛產的證據（${evResult.evidencePaths.join(', ')}）確實對應這次改動、不是無關的舊檔。
回傳 verdict（pass / concerns）與問題清單。`), {
  label: 'review', phase: 'Review', model: 'fable', agentType: 'clj-convention-reviewer',
  schema: {
    type: 'object', additionalProperties: false,
    required: ['verdict', 'issues'],
    properties: {
      verdict: { type: 'string', enum: ['pass', 'concerns'] },
      issues: { type: 'array', items: { type: 'string' } },
    },
  },
})

phase('Interrogate')
const findingSchema = {
  type: 'object', additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['severity', 'location', 'finding', 'evidence', 'suggestion'],
        properties: {
          severity: { type: 'string', enum: ['critical', 'warning', 'nit'] },
          location: { type: 'string' },
          finding: { type: 'string' },
          evidence: { type: 'string' },
          suggestion: { type: 'string' },
        },
      },
    },
  },
}
const reviewerModels = ['fable', 'opus', 'sonnet']
const reviews = await parallel(reviewerModels.map((m) => () =>
  agent(base(`
你是 interrogator，rubric 在你的 agent 定義裡，逐條套用。
先 git -C ${worktreePath} diff 看本輪未 commit 的變更，這是審查對象；要看整條 branch 對 main 的全貌用 git -C ${worktreePath} diff main。需要時讀 diff 外的 caller／callee。
作者意圖：${taskSpec}
不質疑意圖，只審執行。每條發現含 severity、location、finding、evidence、suggestion（沒有建議就空字串）。沒有發現就回空陣列。`), {
    label: `interrogate:${m}`, phase: 'Interrogate', model: m, agentType: 'interrogator', schema: findingSchema,
  }).then((r) => (r ? { model: m, findings: r.findings } : null))))
const usable = reviews.filter(Boolean)
if (usable.length < reviewerModels.length) log(`interrogate：${reviewerModels.length - usable.length} 位 reviewer 沒回結果（model 不可用或中斷），以其餘結果收斂`)

const interrogate = usable.length === 0 ? null : await agent(base(`
${usable.length} 位 reviewer 對同一份 diff 的發現（JSON，含各自 model）：
${JSON.stringify(usable)}
你是 lead，不是彙整員。git -C ${worktreePath} diff 自己也看過再判。作者意圖：${taskSpec}
規則：兩個以上 model 獨立提出的優先；沒有具體執行路徑的 hypothetical 丟 dismissed；「我會用別的寫法」丟 dismissed；與本專案 CLAUDE.md 慣例一致的寫法丟 dismissed；actOn 超過 5 條代表沒過濾。
分 actOn／consider／noted／dismissed 四類，每條一句話，含來自哪些 model 與理由。只交付判斷，不改 code。`), {
  label: 'interrogate:lead', phase: 'Interrogate', model: 'fable', agentType: 'interrogator',
  schema: {
    type: 'object', additionalProperties: false,
    required: ['actOn', 'consider', 'noted', 'dismissed'],
    properties: {
      actOn: { type: 'array', items: { type: 'string' } },
      consider: { type: 'array', items: { type: 'string' } },
      noted: { type: 'array', items: { type: 'string' } },
      dismissed: { type: 'array', items: { type: 'string' } },
    },
  },
})

phase('Commit')
const commit = await agent(base(`
git -C ${worktreePath} diff 確認後，把改動 commit 到 branch ${branch}（只 commit，不 merge / push / 刪 branch / worktree）。
回傳 commit hash。`), {
  label: 'commit', phase: 'Commit', model: 'sonnet',
  schema: {
    type: 'object', additionalProperties: false,
    required: ['commitHash'],
    properties: { commitHash: { type: 'string' } },
  },
})

return {
  ok: true,
  changedFiles: implResult.changedFiles,
  evidencePaths: evResult.evidencePaths,
  evidenceKind: evResult.evidenceKind,
  sanity: evResult.sanity,
  review,
  interrogate,
  interrogateReviewers: usable.map((r) => r.model),
  branch,
  commitHash: commit.commitHash,
  ports: { nrepl: nreplPort, web: webPort, portal: portalPort },
}
