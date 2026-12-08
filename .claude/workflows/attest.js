export const meta = {
  name: 'attest',
  description: '在主 session 已起好的隔離 worktree+JVM 上：plan→scope-check→implement→(user/reset)→產證據(一律落檔)→證據 gate(沒過自動重跑)→parallel checks→todo-scope(liyu-audit 審待修清單；有 ask 就停下來等使用者決定)→fix(有問題回頭修，最多 3 輪)→commit，回傳結構化結果(含 ports/證據路徑)給主 session 交付使用者',
  phases: [
    { title: 'Plan', model: 'sonnet' },
    { title: 'scope-check', model: 'fable' },
    { title: 'Implement', model: 'sonnet' },
    { title: 'Evidence', model: 'sonnet' },
    { title: 'Gate', model: 'sonnet' },
    { title: 'Parallel checks', model: 'fable' },
    { title: 'todo-scope', model: 'fable' },
    { title: 'Fix', model: 'sonnet' },
    { title: 'Commit', model: 'sonnet' },
  ],
}

let input = args
if (typeof input === 'string') { try { input = JSON.parse(input) } catch (_) { input = null } }
if (!input || !input.worktreePath || !input.nreplPort || !input.taskSpec || !input.branch) {
  return { ok: false, reason: '缺前置 args：需要 worktreePath / nreplPort / webPort / portalPort / taskSpec / branch 的 JSON 物件（主 session 要先 bb worktree-up 並讀 .nrepl-port + config 填入；注意 args 要傳物件，不是 JSON 字串）' }
}

const { worktreePath, nreplPort, webPort, portalPort, taskSpec, branch, ledgerPath, fixDecisions } = input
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
const ports = { nrepl: nreplPort, web: webPort, portal: portalPort }
const outside = ledgerPath
  ? `定案紀錄（ledger）：${ledgerPath}
ledger 與 liyu-audit 指定的 worktree 外規則檔照讀，不算上面禁止的檔案搜尋。`
  : `這次沒有 ledger。liyu-audit 指定的 worktree 外規則檔照讀，不算上面禁止的檔案搜尋。`
const auditItem = {
  type: 'object', additionalProperties: false,
  required: ['source', 'location', 'reason', 'suggestion'],
  properties: {
    source: { type: 'string' },
    location: { type: 'string' },
    reason: { type: 'string' },
    suggestion: { type: 'string' },
  },
}
let implResult = null
let evResult = null
const noticed = []

phase('Plan')
const plan = await agent(base(`
任務：${taskSpec}
這一步只寫計畫，不改任何檔。讀過相關 code 後列出要改的每一項：哪個檔、改什麼、對應任務的哪一句。
任務沒要求的改動不要列；說不出對應哪一句的項目不要列。`), {
  label: 'plan', phase: 'Plan', model: 'sonnet',
  schema: {
    type: 'object', additionalProperties: false,
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false,
          required: ['file', 'change', 'reason'],
          properties: { file: { type: 'string' }, change: { type: 'string' }, reason: { type: 'string' } },
        },
      },
    },
  },
})
if (!plan || plan.items.length === 0) {
  return { ok: false, reason: 'Plan 階段沒有產出計畫', ports }
}
const planText = plan.items.map((p, n) => `${n + 1}. ${p.file}：${p.change}（${p.reason}）`).join('\n')

let scopeCheck = { skipped: true, ask: [] }
if (ledgerPath) {
  phase('scope-check')
  const scoped = await agent(base(`
看你的 skill 清單有沒有 liyu-audit。沒有就回 skipped:true、ask 空陣列，不做別的事。
有就用 Skill 工具呼叫 liyu-audit，模式 scope：只做範圍檢查，審下面這份計畫，不審 diff。
${outside}
計畫：
${planText}
只交付判斷，不改任何檔。`), {
    label: 'scope-check', phase: 'scope-check', model: 'fable',
    schema: {
      type: 'object', additionalProperties: false,
      required: ['skipped', 'ask'],
      properties: {
        skipped: { type: 'boolean' },
        ask: { type: 'array', items: auditItem },
      },
    },
  })
  if (scoped) scopeCheck = scoped
  else log('scope-check 沒回結果，視為略過')
}
if (scopeCheck.ask.length > 0) {
  return {
    ok: false,
    stage: 'scope-check',
    reason: '計畫有超出 ledger 範圍的項目，等使用者決定',
    plan: plan.items,
    scopeCheck,
    ports,
  }
}

const proveIt = async (tag) => {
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
    label: `evidence${tag}`, phase: 'Evidence', model: 'sonnet',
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
    label: `gate${tag}`, phase: 'Gate', model: 'sonnet',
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
  return { ev, gateOk }
}

for (let i = 0; i < MAX; i++) {
  phase('Implement')
  const impl = await agent(base(`
任務：${taskSpec}
計畫（照這份做，計畫沒列的不要改）：
${planText}
做完變更後 brepl --p ${nreplPort} 跑 (user/reset)，斷言沒有 exception
（看到 7888 Address already in use 屬正常忽略；硬失敗會直接 throw、不會印 ✓ Code reloaded——沒看到 ✓ 就是壞了，修好再繼續）。
改完並 (user/reset) 成功後，跑 \`bb lint\`（等同 clj-kondo --lint src dev test），必須 errors 0 / warnings 0，沒過就修到過再回報。
修 lint 的慣例：shadowed-var 用解構改名、不動 map key（{ba :bytes} 式）或換語意名（db-name 這類）；沒用到的 binding 加 _ 前綴；comment 塊不重複 require ns 已載的 namespace；框架慣用名（如 Pathom plugin 的 resolve）走 .clj-kondo config 的 :shadowed-var :exclude，不硬改名。
做的過程另外發現、但任務與計畫沒要求的事，不要動手，寫進 noticed：每條一句話，指到具體位置（檔案:行 或 fn 名），說明是什麼；沒有就回空陣列，不湊數。`), {
    label: `implement#${i + 1}`, phase: 'Implement', model: 'sonnet',
    schema: {
      type: 'object', additionalProperties: false,
      required: ['changedFiles', 'resetOk', 'lintOk', 'noticed'],
      properties: {
        changedFiles: { type: 'array', items: { type: 'string' } },
        resetOk: { type: 'boolean' },
        lintOk: { type: 'boolean' },
        noticed: { type: 'array', items: { type: 'string' } },
      },
    },
  })
  noticed.push(...impl.noticed.map((s) => `[implement] ${s}`))
  if (!impl.resetOk || !impl.lintOk) { log(`第 ${i + 1} 次 reset 或 lint 失敗，重跑 implement`); continue }

  const proof = await proveIt(`#${i + 1}`)
  if (proof.gateOk) { implResult = impl; evResult = proof.ev; break }
  log(`第 ${i + 1} 次證據 gate 沒過（有檔不存在或 size 0），重跑 implement`)
}

if (!evResult) {
  return {
    ok: false,
    reason: `${MAX} 次內無法產出可檢查的證據檔`,
    noticed: [...new Set(noticed)],
    ports,
  }
}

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
const checkModels = ['fable', 'sonnet']

const runChecks = async (rejected) => {
  phase('Parallel checks')
  const prior = rejected.length === 0 ? '' : `
前幾輪 Fix 逐條查證後判定不成立的項目與理由（沒有新證據就不要再提）：
${rejected.map((r) => `- ${r.item}：${r.why}`).join('\n')}`
  const [arch, criteria, ...reviews] = await parallel([
    () => agent(base(`
git -C ${worktreePath} diff 自己看過，對照本專案 CLAUDE.md 硬規則 review 這次改動
（Backward Compatible、禁 in-place 改 resolver、禁 migration、resolver prefix、append-only、禁註解、:kind 不塞次分類）。
並確認剛產的證據（${evResult.evidencePaths.join(', ')}）確實對應這次改動、不是無關的舊檔。
回傳 verdict（pass / concerns）與問題清單。
這次任務：${taskSpec}
違反 CLAUDE.md 硬規則的列 issues；review 過程另外發現、但任務沒要求的新機制或建議，不列 issues，寫進 noticed：每條一句話，指到具體位置（檔案:行 或 fn 名），說明是什麼；沒有就回空陣列，不湊數。${prior}`), {
      label: 'arch-check', phase: 'Parallel checks', model: 'fable', agentType: 'clj-convention-reviewer',
      schema: {
        type: 'object', additionalProperties: false,
        required: ['verdict', 'issues', 'noticed'],
        properties: {
          verdict: { type: 'string', enum: ['pass', 'concerns'] },
          issues: { type: 'array', items: { type: 'string' } },
          noticed: { type: 'array', items: { type: 'string' } },
        },
      },
    }),
    () => agent(base(`
看你的 skill 清單有沒有 liyu-audit。沒有就回 skipped:true、fix 與 ask 空陣列，不做別的事。
有就用 Skill 工具呼叫 liyu-audit，照它的「審」做範圍檢查與規則檢查，審本輪未 commit 的變更（git -C ${worktreePath} diff，加上 git -C ${worktreePath} status --short 列出的新檔）。
${outside}
fix 與 ask 每一項的 source 填規則 id，範圍檢查的項目填 scope。
只交付判斷，不改 code。${prior}`), {
      label: 'criteria-check', phase: 'Parallel checks', model: 'fable',
      schema: {
        type: 'object', additionalProperties: false,
        required: ['skipped', 'fix', 'ask'],
        properties: {
          skipped: { type: 'boolean' },
          fix: { type: 'array', items: auditItem },
          ask: { type: 'array', items: auditItem },
        },
      },
    }),
    ...checkModels.map((m) => () =>
      agent(base(`
你是 interrogator，rubric 在你的 agent 定義裡，逐條套用。
先 git -C ${worktreePath} diff 看本輪未 commit 的變更，這是審查對象；要看整條 branch 對 main 的全貌用 git -C ${worktreePath} diff main。需要時讀 diff 外的 caller／callee。
作者意圖：${taskSpec}
不質疑意圖，只審執行。每條發現含 severity、location、finding、evidence、suggestion（沒有建議就空字串）。沒有發現就回空陣列。${prior}`), {
        label: `${m}-check`, phase: 'Parallel checks', model: m, agentType: 'interrogator', schema: findingSchema,
      }).then((r) => (r ? { model: m, findings: r.findings } : null))),
  ])
  const usable = reviews.filter(Boolean)
  if (usable.length < checkModels.length) log(`check：${checkModels.length - usable.length} 位 reviewer 沒回結果（model 不可用或中斷），以其餘結果收斂`)
  if (!arch) log('arch-check 沒回結果')
  else noticed.push(...arch.noticed.map((s) => `[arch-check] ${s}`))
  if (!criteria) log('criteria-check 沒回結果')

  const lead = usable.length === 0 ? null : await agent(base(`
${usable.length} 位 reviewer 對同一份 diff 的發現（JSON，含各自 model）：
${JSON.stringify(usable)}
你是 lead，不是彙整員。git -C ${worktreePath} diff 自己也看過再判。作者意圖：${taskSpec}
規則：兩位 reviewer 都提出的優先；只有一位提出、但附了具體執行路徑的，照樣可以放 actOn；沒有具體執行路徑的 hypothetical 丟 dismissed；「我會用別的寫法」丟 dismissed；與本專案 CLAUDE.md 慣例一致的寫法丟 dismissed；標成「安全建議」的項目，以及任何作者意圖沒要求的新機制，一律放 consider，不放 actOn 也不當 hypothetical 丟 dismissed；追得到輸入路徑的安全漏洞照舊可以放 actOn；actOn 超過 5 條代表沒過濾。
分 actOn／consider／noted／dismissed 四類，每條一句話，含來自哪些 model 與理由。只交付判斷，不改 code。${prior}`), {
    label: 'lead', phase: 'Parallel checks', model: 'opus', agentType: 'interrogator',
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

  const todo = [
    ...(lead ? lead.actOn.map((s) => `[lead] ${s}`) : []),
    ...(arch && arch.verdict === 'concerns' ? arch.issues.map((s) => `[arch-check] ${s}`) : []),
    ...(criteria ? criteria.fix.map((f) => `[criteria-check ${f.source}] ${f.location}：${f.reason}（建議：${f.suggestion}）`) : []),
  ]
  return { arch, criteria, lead, reviewers: usable.map((r) => r.model), todo }
}

const fixRounds = []
const rejected = []
const fixedFiles = []
const decisions = Array.isArray(fixDecisions) ? fixDecisions : []
let check = await runChecks(rejected)
while (check.todo.length > 0 && fixRounds.length < MAX) {
  const round = fixRounds.length + 1
  let todoAsk = []
  let todoUnaudited = false
  if (ledgerPath) {
    phase('todo-scope')
    const scoped = await agent(base(`
看你的 skill 清單有沒有 liyu-audit。沒有就回 skipped:true、ask 空陣列，不做別的事。
有就用 Skill 工具呼叫 liyu-audit，模式 scope：只做範圍檢查，審下面這份待修清單，不審 diff。清單每一條都是「接下來要對 code 做的改動」，當成計畫的一項來審。
${outside}
這次任務：${taskSpec}
「先把 (user/reset)、bb lint 或證據 gate 修到過」這種讓上一輪修正恢復正常的項目不算新增改動，不列 ask。
ask 每一項的 n 填它是待修清單第幾條（數字），location 填同一條的文字描述。
待修清單：
${check.todo.map((t, n) => `${n + 1}. ${t}`).join('\n')}
只交付判斷，不改任何檔。`), {
      label: `todo-scope#${round}`, phase: 'todo-scope', model: 'fable',
      schema: {
        type: 'object', additionalProperties: false,
        required: ['skipped', 'ask'],
        properties: {
          skipped: { type: 'boolean' },
          ask: {
            type: 'array',
            items: {
              ...auditItem,
              required: [...auditItem.required, 'n'],
              properties: { ...auditItem.properties, n: { type: 'integer' } },
            },
          },
        },
      },
    })
    if (scoped) todoAsk = scoped.ask
    else { todoUnaudited = true; log('todo-scope 沒回結果，待修清單沒人審，停下來等使用者決定') }
  }
  const diffAsk = check.criteria ? check.criteria.ask : []
  const decided = decisions.find((d) => d && d.round === round)
  const askedNs = todoAsk.map((a) => a.n)
  const everyTodoNeedsDecision = todoUnaudited
    || askedNs.some((n) => !Number.isInteger(n) || n < 1 || n > check.todo.length)
  const needsDecision = (n) => everyTodoNeedsDecision || askedNs.includes(n)
  if (decided || todoUnaudited || todoAsk.length > 0 || diffAsk.length > 0) {
    const covered = Boolean(decided) && Array.isArray(decided.todo) && Array.isArray(decided.diffAsk)
      && check.todo.every((t, n) => !needsDecision(n + 1) || decided.todo.some((d) => d.n === n + 1))
      && diffAsk.every((a, n) => decided.diffAsk.some((d) => d.n === n + 1))
    if (!covered) {
      return {
        ok: false,
        stage: 'criteria-ask',
        reason: decided
          ? `第 ${round} 輪 Fix 之前的決定沒有涵蓋每一條要使用者決定的項目，補齊後再 resume`
          : todoUnaudited
            ? '審待修清單的 agent 沒回結果，待修清單沒人審，停在 Fix 之前等使用者逐條決定；改動留在 worktree，還沒 commit'
            : 'liyu-audit 回了 ask，停在 Fix 之前等使用者決定；改動留在 worktree，還沒 commit',
        round,
        todo: check.todo.map((t, n) => ({ n: n + 1, item: t, needsDecision: needsDecision(n + 1) })),
        todoAsk,
        diffAsk: diffAsk.map((a, n) => ({ n: n + 1, ...a })),
        plan: plan.items,
        changedFiles: [...new Set([...implResult.changedFiles, ...fixedFiles])],
        evidencePaths: evResult.evidencePaths,
        fixRounds,
        noticed: [...new Set(noticed)],
        branch,
        ports,
      }
    }
    const kept = []
    check.todo.forEach((t, n) => {
      const d = decided.todo.find((x) => x.n === n + 1)
      if (!d) kept.push(t)
      else if (d.fix) kept.push(d.note ? `${t}（使用者補充，照這樣修：${d.note}）` : t)
      else rejected.push({ item: t, why: `使用者決定不修${d.note ? `：${d.note}` : ''}` })
    })
    diffAsk.forEach((a, n) => {
      const d = decided.diffAsk.find((x) => x.n === n + 1)
      const item = `[criteria-check ask ${a.source}] ${a.location}：${a.reason}`
      if (d.fix) kept.push(`[使用者決定要修] ${item}（${d.note ? `使用者補充，照這樣修：${d.note}` : `建議：${a.suggestion}`}）`)
      else rejected.push({ item, why: `使用者決定不修${d.note ? `：${d.note}` : ''}` })
    })
    check.todo = kept
    if (kept.length === 0) break
  }
  phase('Fix')
  const fix = await agent(base(`
任務背景：${taskSpec}
下面是檢查抓到、要修的清單。逐條處理：
1. 先自己查證這條是不是真的（讀 code、brepl、curl 實際重現，不信清單的敘述）。
2. 屬實才修；不成立的不修，寫下判定不成立的理由。
3. 只修清單上的項目，不做清單以外的改動。
4. 查證或修的過程另外發現、但清單沒要求的事，不要動手，寫進 noticed：每條一句話，指到具體位置（檔案:行 或 fn 名），說明是什麼；沒有就回空陣列，不湊數。
清單：
${check.todo.map((t, n) => `${n + 1}. ${t}`).join('\n')}
修完 brepl --p ${nreplPort} 跑 (user/reset)，沒看到 ✓ Code reloaded 就是壞了，修好再繼續；再跑 \`bb lint\`，必須 errors 0 / warnings 0，沒過就修到過再回報。`), {
    label: `fix#${round}`, phase: 'Fix', model: 'sonnet',
    schema: {
      type: 'object', additionalProperties: false,
      required: ['fixed', 'rejected', 'changedFiles', 'resetOk', 'lintOk', 'noticed'],
      properties: {
        fixed: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['item', 'what'],
            properties: { item: { type: 'string' }, what: { type: 'string' } },
          },
        },
        rejected: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['item', 'why'],
            properties: { item: { type: 'string' }, why: { type: 'string' } },
          },
        },
        changedFiles: { type: 'array', items: { type: 'string' } },
        resetOk: { type: 'boolean' },
        lintOk: { type: 'boolean' },
        noticed: { type: 'array', items: { type: 'string' } },
      },
    },
  })
  if (!fix) {
    fixRounds.push({ round, todo: check.todo, fixed: [], rejected: [], healthy: false, note: 'Fix agent 沒回結果' })
    break
  }
  const proof = await proveIt(`#fix${round}`)
  if (proof.gateOk) evResult = proof.ev
  const healthy = fix.resetOk && fix.lintOk && proof.gateOk
  rejected.push(...fix.rejected)
  fixedFiles.push(...fix.changedFiles)
  noticed.push(...fix.noticed.map((s) => `[fix#${round}] ${s}`))
  fixRounds.push({ round, todo: check.todo, fixed: fix.fixed, rejected: fix.rejected, healthy })
  check = await runChecks(rejected)
  if (!healthy) check.todo.unshift(`第 ${round} 輪 Fix 之後 (user/reset)、bb lint 或證據 gate 沒過，先把它修到過`)
}
const blocked = check.todo
const done = fixRounds.flatMap((r) => r.fixed.map((f) => `${f.item}：${f.what}`))

phase('Commit')
const commit = await agent(base(`
git -C ${worktreePath} diff 確認後，把改動 commit 到 branch ${branch}（只 commit，不 merge / push / 刪 branch / worktree）。
${blocked.length === 0 ? '' : `這次有檢查項目修了 ${fixRounds.length} 輪還沒解。commit 訊息本文照實寫兩段，不增不減：
做好的：
${done.length === 0 ? '（無）' : done.map((d) => `- ${d}`).join('\n')}
被擋下的：
${blocked.map((b) => `- ${b}`).join('\n')}`}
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
  plan: plan.items,
  scopeCheck,
  changedFiles: [...new Set([...implResult.changedFiles, ...fixedFiles])],
  evidencePaths: evResult.evidencePaths,
  evidenceKind: evResult.evidenceKind,
  sanity: evResult.sanity,
  archCheck: check.arch,
  criteriaCheck: check.criteria,
  lead: check.lead,
  checkReviewers: check.reviewers,
  fixRounds,
  blocked,
  noticed: [...new Set(noticed)],
  branch,
  commitHash: commit.commitHash,
  ports,
}
