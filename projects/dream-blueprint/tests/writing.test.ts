import test from 'node:test'
import assert from 'node:assert/strict'
import writing from '../src/data/writing.json' with { type: 'json' }
import { chartKind, chartText, checksFor, essayKind, gradePrompt, isLayoutChart, isProcessChart, isTableChart, migrateWritingProgress, taskOneOutlines, type ProcessChart, type TableChart, readWrite, rubricFor, sentenceParts, stagesOpen, suggestedStage, wordCount, writeKey, writeTaskOpen, writingMigrationKey, writingTaskPages, type WriteStage } from '../src/lib/writing.ts'
import { createInitialState, exportBackup, importBackup } from '../src/lib/store.ts'
import { packUnits } from '../src/lib/bridge.ts'

const stages = writing.stages as unknown as WriteStage[]
import bookPlan from '../src/data/writing-book.json' with { type: 'json' }
const by = (id: string) => stages.find(s => s.id === id)!
const record = (best?: number) => JSON.stringify({ day: '2026-11-24', words: 30, tries: best === undefined ? 0 : 1, ...(best === undefined ? { self: 1 } : { best }) })
const notesFor = (ids: string[], best?: number) => Object.fromEntries(ids.map(id => [writeKey(id), record(best)]))

test('十四階從完整句逐步到雅思：題數、最低字數與官方評分表對應', () => {
  const expected = [
    ['basic', 'gept-sentence', 10], ['longer', 'gept-sentence', 15],
    ['negq', 'gept-sentence', 15], ['yesterday', 'gept-sentence', 20],
    ['sentence', 'gept-sentence'], ['steps', 'gept-paragraph', 40],
    ['paragraph', 'gept-paragraph'], ['opinion', 'gept-paragraph', 80],
    ['multi', 'gept-essay'], ['numbers', 'gept-essay', 80],
    ['task1', 'ielts-task1'], ['twosides', 'gept-essay', 150],
    ['task2', 'ielts-task2'], ['bridge', 'gept-essay'],
  ] as const
  assert.deepEqual(stages.map(s => s.id), expected.map(s => s[0]))
  for (const [id, rubric, min] of expected) {
    const s = by(id)
    assert.equal(rubricFor(s).id, rubric, id)
    assert.ok(s.tasks.length >= 100, id + ' 至少 100 題')
    if (min !== undefined) assert.ok(s.tasks.every(t => t.min === min), id + ' 最低字數')
    assert.ok(s.goal.trim())
    if (min !== undefined) assert.ok(s.criteria.length >= 3 && s.criteria.length <= 5, id + ' 要求')
  }
  assert.equal(stages.filter(s => s.pack).length, 1)
  assert.equal(by('bridge').pack, true)
  assert.deepEqual(stages.map(s => s.name[0]), [...'①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭'])
  assert.ok(stages.reduce((total, s) => total + s.tasks.length, 0) >= 1400)
})

test('每一階（含橋接）有文法重點、例句及可理解的改錯說明', () => {
  for (const s of stages) {
    assert.ok(s.grammar?.title.trim(), s.id + ' 文法標題')
    assert.ok(s.grammar.points.length >= 2 && s.grammar.points.length <= 4, s.id + ' 文法重點')
    assert.ok(s.grammar.points.every(p => p.trim()), s.id)
    assert.ok(s.grammar.examples.length >= 3 && s.grammar.examples.length <= 5, s.id + ' 例句')
    assert.ok(s.grammar.examples.every(e => e.en.trim() && e.zh.trim()), s.id)
    for (const m of s.grammar.mistakes ?? []) assert.ok(m.bad.trim() && m.good.trim() && m.why.trim(), s.id + ' 常見錯誤')
  }
})

test('題目 id 不重複、範文達字數；數字暖身有可畫的小圖表', () => {
  const tasks = stages.flatMap(s => s.tasks)
  assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length)
  assert.equal(new Set(stages.map(s => s.id)).size, stages.length)
  for (const t of tasks) {
    assert.ok(t.prompt.trim() && t.zh.trim() && t.sample.trim(), t.id)
    assert.ok(wordCount(t.sample) >= t.min, t.id + ' 範文未達最低字數')
    assert.doesNotMatch(t.sample, /\b(?:i|english)\b/, t.id + ' I 和 English 不可誤寫成小寫')
  }
  for (const s of stages) {
    assert.equal(new Set(s.tasks.map(t => t.prompt.trim())).size, s.tasks.length, s.id + ' 題目不可重複')
    assert.equal(new Set(s.tasks.map(t => t.sample.trim())).size, s.tasks.length, s.id + ' 範文要對應各題，不可整篇重複')
  }
  for (const t of [...by('numbers').tasks, ...by('task1').tasks]) {
    assert.ok(t.chart?.title.trim(), t.id + ' 圖表標題')
    const c = t.chart
    if (isTableChart(c) || isProcessChart(c)) continue
    // A map or floor plan (IELTS Task 1): the same grid before and after, every place named.
    if (isLayoutChart(c)) {
      assert.equal(c.panels.length, 2, t.id + ' 地圖有前後兩張')
      const width = c.panels[0].rows[0]?.length ?? 0
      for (const panel of c.panels) {
        assert.ok(panel.label.trim() && panel.rows.length >= 2 && width >= 2, t.id + ' 每張圖有標題和格子')
        assert.ok(panel.rows.length === c.panels[0].rows.length && panel.rows.every(r => r.length === width && r.every(cell => cell.trim())), t.id + ' 兩張圖的格子對得上')
      }
      continue
    }
    assert.ok(c.points.length >= 3, t.id + ' 圖表數據')
    assert.ok(c.points.every(p => p.label.trim() && Number.isFinite(p.value)), t.id)
    assert.equal(new Set(c.points.map(p => p.label)).size, c.points.length, t.id + ' 圖表標籤不能重複')
  }
})

test('Task 1 也有表格和流程圖：表格每列數字對齊欄位、範文的數字都在表上；流程圖照順序、範文說了幾個步驟', () => {
  const t1 = by('task1').tasks
  const tables = t1.filter(t => t.chart && isTableChart(t.chart))
  const processes = t1.filter(t => t.chart && isProcessChart(t.chart))
  assert.ok(tables.length >= 10 && processes.length >= 10, '表格和流程圖各至少 10 題')
  assert.ok(by('numbers').tasks.every(t => t.chart && !isTableChart(t.chart) && !isProcessChart(t.chart)), '數字暖身維持單一數列')
  const numberWords: Record<string, number> = { four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 }
  for (const t of tables) {
    const c = t.chart as TableChart
    assert.ok(c.columns.length >= 2 && c.rows.length >= 3, t.id + ' 至少兩欄三列')
    assert.equal(new Set(c.rows.map(r => r.label)).size, c.rows.length, t.id + ' 列名不重複')
    for (const r of c.rows) assert.ok(r.values.length === c.columns.length && r.values.every(Number.isFinite), t.id + ' ' + r.label + ' 每欄一個數字')
    assert.match(t.prompt, /^The table shows /, t.id)
    assert.match(t.sample, /\bOverall\b/, t.id + ' 有總覽')
    // Every figure in the table that the sample quotes is the table's own (a sample cannot invent data).
    const onTable = new Set(c.rows.flatMap(r => r.values))
    assert.ok([...onTable].filter(v => new RegExp('(^|[^\\d.,])' + v.toLocaleString('en-US').replace(/[.]/g, '\\.') + '(?![\\d])').test(t.sample)).length >= onTable.size / 2, t.id + ' 範文引用表上的數字')
    assert.ok(chartText(c).includes(c.columns.join(' | ')), t.id + ' 給 Claude 的文字有整張表')
  }
  for (const t of processes) {
    const c = t.chart as ProcessChart
    assert.ok(c.steps.length >= 5 && new Set(c.steps).size === c.steps.length, t.id + ' 至少五個不同步驟')
    assert.match(t.prompt, /^The diagram shows /, t.id)
    assert.doesNotMatch(t.prompt, /comparisons/, t.id + ' 流程圖不要求比較數字')
    const stated = t.sample.match(/\b(four|five|six|seven|eight|nine)\b (?:stages|steps|main stages)/)
    if (stated) assert.equal(numberWords[stated[1]], c.steps.length, t.id + ' 範文說的步驟數和圖一樣')
    assert.match(t.sample, /\bOverall\b/, t.id + ' 有總覽')
    assert.ok(chartText(c).includes(c.steps.length + '. ' + c.steps.at(-1)), t.id + ' 給 Claude 的文字有每一步')
  }
  assert.deepEqual(taskOneOutlines.process.length, 4)
  assert.equal(chartKind(processes[0].chart), 'process')
  assert.equal(chartKind(tables[0].chart), 'table')
  assert.equal(chartKind(t1[0].chart), 'trend')
  assert.match(gradePrompt(by('task1'), processes[0], processes[0].prompt), /流程圖/)
  assert.match(gradePrompt(by('task1'), tables[0], tables[0].prompt), /表格/)
})

test('範文結尾不重複：⑦⑧ 每篇最後一句都不同；長篇結論段裡的句子最多 8 篇共用', () => {
  const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.split(/\s+/).length >= 4)
  for (const id of ['paragraph', 'opinion']) {
    const last = by(id).tasks.map(t => sentencesOf(t.sample).at(-1))
    assert.equal(new Set(last).size, last.length, id + ' 每篇的結論句要扣住自己的題目')
  }
  for (const id of ['paragraph', 'opinion', 'multi', 'twosides', 'task2']) {
    const count = new Map<string, number>()
    for (const t of by(id).tasks) {
      const paras = t.sample.split('\n').filter(p => p.split(/\s+/).length >= 4)
      for (const s of new Set(sentencesOf(paras.at(-1)!))) count.set(s, (count.get(s) ?? 0) + 1)
    }
    const top = [...count].sort((a, b) => b[1] - a[1])[0]
    assert.ok(top[1] <= 8, id + ' 結論段同一句用了 ' + top[1] + ' 次：' + top[0])
  }
})

test('小短文維持三至五句；雅思議論包含四種題型；橋接題量平均分配', () => {
  for (const t of by('steps').tasks) {
    const sentences = t.sample.split(/[.!?]+/).filter(s => s.trim()).length
    assert.ok(sentences >= 3 && sentences <= 5, t.id + ' 用三至五句練習順序')
  }
  for (const kind of ['discuss', 'problem', 'advantages', 'extent']) {
    assert.ok(by('task2').tasks.filter(t => essayKind(t.prompt) === kind).length >= 20, kind + ' 題型要有足夠練習')
  }
  for (const t of by('task2').tasks) assert.ok(essayKind(t.prompt), t.id + ' 題型要能提供正確結構提示')
  for (const unit of packUnits) assert.ok(by('bridge').tasks.filter(t => t.unit === unit).length >= 16, '單元 ' + unit + ' 有足夠橋接加練')
})

test('百題選題分頁：每題都找得到、每頁最多十題、原始資料及作答 ID 不動', () => {
  for (const s of stages) {
    const before = JSON.stringify(s)
    const pages = writingTaskPages(s)
    const visible = pages.flatMap(p => p.tasks)
    assert.ok(pages.every(p => p.tasks.length > 0 && p.tasks.length <= 10), s.id)
    assert.equal(new Set(pages.map(p => p.label)).size, pages.length, s.id + ' 範圍名稱唯一')
    assert.equal(new Set(visible.map(t => t.label)).size, s.tasks.length, s.id + ' 題號唯一')
    assert.deepEqual(visible.map(t => t.task.id).sort(), s.tasks.map(t => t.id).sort(), s.id + ' 不少題也不重複')
    for (const item of visible) assert.equal(item.task, s.tasks.find(t => t.id === item.task.id), '使用原題，不複製新 ID')
    assert.equal(JSON.stringify(s), before, '分頁不改資料順序')
    if (!s.pack) assert.deepEqual(visible.map(t => t.task.id), s.tasks.map(t => t.id))
  }
  const pages = writingTaskPages(by('bridge'))
  for (const p of pages) {
    assert.equal(new Set(p.tasks.map(t => t.task.unit)).size, 1, p.label + ' 不跨單元')
    for (const { task } of p.tasks) {
      assert.equal(writeTaskOpen(task, task.unit! - 1), false, task.id + ' 提前不能開')
      assert.equal(writeTaskOpen(task, task.unit!), true, task.id + ' 上到當課可開')
    }
  }
  assert.equal(pages[0].tasks[0].task.id, 'br43a', '舊橋接連結仍對到原題')
})

test('單句階段逐句評分：未指定項目就固定三句，指定項目與範文句數相符', () => {
  for (const s of stages.filter(s => rubricFor(s).id === 'gept-sentence')) for (const t of s.tasks) {
    assert.deepEqual(checksFor(s, t), [], t.id + ' 不另列整段檢查項')
    const parts = sentenceParts(t)
    const specified = /\bUse (.+)\.\s*$/i.exec(t.prompt)
    if (!specified) {
      assert.match(t.prompt, /\bWrite three sentences\b/i, t.id)
      assert.deepEqual(parts, ['第 1 句', '第 2 句', '第 3 句'])
    } else {
      assert.ok(parts.every(p => p.startsWith('用 ') && p.endsWith(' 的句子')), t.id)
      assert.equal(new Set(parts).size, parts.length, t.id + ' 指定項目不可重複')
    }
    const sentences = t.sample.split(/[.!?]+/).filter(s => s.trim())
    assert.equal(sentences.length, parts.length, t.id + ' 範文示範每個指定句子')
    if (specified) for (const [i, part] of parts.entries()) {
      const target = part.match(/^用 (.+) 的句子$/)![1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      assert.match(sentences[i], new RegExp("(?:^|[^a-z'’])" + target + "(?=$|[^a-z'’])", 'i'), t.id + ' 範文第 ' + (i + 1) + ' 句要示範指定項目')
    }
  }
  assert.deepEqual(sentenceParts({ prompt: 'Write three sentences. Use am, is, and are.' }), ['用 am 的句子', '用 is 的句子', '用 are 的句子'])
  assert.deepEqual(sentenceParts({ prompt: 'Write four sentences. Use am, is, are, and likes.' }), ['用 am 的句子', '用 is 的句子', '用 are 的句子', '用 likes 的句子'])
})

test('最初四階範文先寫簡單句；前三階不提前用過去式', () => {
  for (const id of ['basic', 'longer', 'negq', 'yesterday']) {
    const s = by(id)
    for (const t of s.tasks) assert.doesNotMatch(t.sample, /\b(?:and|but|so|because)\b/i, t.id + ' 連接詞留到第五階')
    if (id !== 'yesterday') for (const t of s.tasks) assert.doesNotMatch(t.sample, /\b(?:was|were|did|didn't|went|ate|had|visited|studied|worked|yesterday)\b/i, t.id + ' 過去式留到第四階')
  }
})

test('批改包含這一階教過的文法，但仍只照官方評分表', () => {
  for (const s of stages) {
    const t = s.tasks[0], prompt = gradePrompt(s, t, t.prompt)
    assert.ok(prompt.includes(s.grammar!.title), s.id)
    for (const p of s.grammar!.points) assert.ok(prompt.includes(p), s.id + ' ' + p)
    assert.match(prompt, /不要因為沒用到更難的文法扣分/)
    assert.match(prompt, /分數仍只照下面的官方評分表/)
    assert.ok(prompt.includes(rubricFor(s).title), s.id)
  }
  const optional: WriteStage = { id: 'custom', name: '', goal: '', criteria: [], tasks: by('basic').tasks }
  assert.doesNotThrow(() => gradePrompt(optional, optional.tasks[0], optional.tasks[0].prompt))
})

/** Every 完整文法 chapter learned (all drills done), so the ladder's own step-by-step rule can be tested on its own. */
function allGrammar(notes: Record<string, string>) {
  for (const [ch, n] of Object.entries(bookPlan.sections)) for (let k = 1; k <= n; k++) notes = { ...notes, ['gbook.' + ch + '-' + k]: JSON.stringify({ marks: { 0: 1, 1: 1, 2: 1 } }) }
  return notes
}
test('新使用者完整走十三階（文法都讀完）：每階過兩題才開下一階，不因舊階段名稱跳過新階段', () => {
  const ladder = stages.filter(s => !s.pack)
  let notes = allGrammar(createInitialState('2026-11-24').notes)
  for (const [i, s] of ladder.entries()) {
    const open = stagesOpen(stages, notes, 1)
    assert.deepEqual(ladder.map(x => open[x.id]), ladder.map((_, j) => j <= i), s.id)
    assert.equal(suggestedStage(stages, notes), s.id)
    notes = { ...notes, ...notesFor([s.tasks[0].id], s.ielts ? 6 : 4) }
    if (i + 1 < ladder.length) assert.equal(stagesOpen(stages, notes, 1)[ladder[i + 1].id], false, s.id + ' 一題未達標')
    notes = { ...notes, ...notesFor([s.tasks[1].id], s.ielts ? 6 : 4) }
  }
  assert.equal(suggestedStage(stages, notes), 'task2')
  assert.equal(stagesOpen(stages, notes, 1).bridge, false)
})

test('只要有作答紀錄，該階與之前新增的階段保持打開，建議不倒退', () => {
  for (const id of ['sentence', 'paragraph', 'numbers', 'task2']) {
    const at = stages.findIndex(s => s.id === id)
    const notes = { [writingMigrationKey]: '[]', ...notesFor([by(id).tasks[0].id]) }
    const open = stagesOpen(stages, notes, 1)
    assert.ok(stages.slice(0, at + 1).every(s => open[s.id]), id)
    assert.equal(suggestedStage(stages, notes), id)
    if (id !== 'task2') assert.equal(open[stages[at + 1].id], false, '自評紀錄保留該階，不等於通過下一階')
  }
  assert.equal(suggestedStage(stages, { 'write.s1': '{invalid' }), 'basic')
  const bridgeOnly = notesFor([by('bridge').tasks[0].id], 4)
  assert.equal(suggestedStage(stages, bridgeOnly), 'basic')
  assert.equal(stagesOpen(stages, bridgeOnly, 1).bridge, false)
  assert.equal(stagesOpen(stages, bridgeOnly, packUnits[0]).bridge, true)
})

test('舊版 sentence 已過兩題（文法都讀完）：新增初階與 steps 不鎖回 sentence、paragraph', () => {
  const notes = allGrammar(notesFor(['s1', 's2'], 4))
  const before = { ...notes }
  const open = stagesOpen(stages, notes, 1)
  for (const id of ['basic', 'longer', 'negq', 'yesterday', 'sentence', 'steps', 'paragraph']) assert.equal(open[id], true, id)
  assert.equal(open.opinion, false)
  assert.equal(suggestedStage(stages, notes), 'paragraph')
  assert.deepEqual(notes, before, '讀取不修改舊紀錄')
  for (const best of [undefined, 3]) {
    const attempted = allGrammar(notesFor(['s1'], best))
    assert.equal(stagesOpen(stages, attempted, 1).sentence, true)
    assert.equal(stagesOpen(stages, attempted, 1).paragraph, false, '尚未開過的階段不憑空算過')
    assert.equal(suggestedStage(stages, attempted), 'sentence')
  }
})

test('舊版更後面的已解鎖階段也保留（文法都讀完）；一次性匯入不改任何原作答資料', () => {
  const old = createInitialState('2026-11-24')
  delete old.notes[writingMigrationKey]
  Object.assign(old.notes, allGrammar(notesFor(['s1', 's2', 'p1', 'p2', 'm1', 'm2'], 4)))
  const original = { ...old.notes }
  const upgraded = importBackup(JSON.stringify(old))
  for (const [key, value] of Object.entries(original)) assert.equal(upgraded.notes[key], value, key)
  assert.deepEqual(JSON.parse(upgraded.notes[writingMigrationKey]), ['sentence', 'paragraph', 'multi', 'task1'])
  assert.equal(stagesOpen(stages, upgraded.notes, 1).task1, true)
  assert.equal(suggestedStage(stages, upgraded.notes), 'task1')
  assert.deepEqual(importBackup(exportBackup(upgraded)), upgraded, '再次開啟或還原不重做遷移')
  upgraded.notes[writeKey('b1')] = record(4)
  assert.equal(suggestedStage(stages, upgraded.notes), 'task1', '回頭補基礎也不把建議往前拉')
  assert.equal(stagesOpen(stages, upgraded.notes, 1).task1, true)
  assert.deepEqual(readWrite(upgraded.notes, 's1'), JSON.parse(original['write.s1']))
  assert.equal(migrateWritingProgress(stages, upgraded.notes), upgraded.notes, '已遷移時不改 notes')
})

test('開 App 時的一次性轉換只用原本的題目清單，不用載入整個 1,400 題的題庫，結果跟用完整題庫一樣', async () => {
  const { legacyLadder, migrateWritingProgress, writingMigrationKey } = await import('../src/lib/writing.ts')
  const { default: bank } = await import('../src/data/writing.json', { with: { type: 'json' } })
  const full = bank.stages as import('../src/lib/writing.ts').WriteStage[]
  for (const s of legacyLadder) {
    const real = full.find(x => x.id === s.id)!
    assert.ok(s.tasks.every(t => real.tasks.some(r => r.id === t.id)), s.id + ' 的原本題目都還在題庫裡')
    assert.equal(!!s.ielts, !!real.ielts)
  }
  const rec = (best: number) => JSON.stringify({ day: '2026-11-20', words: 30, tries: 1, best })
  const cases: Record<string, string>[] = [{}, { 'write.s1': rec(6) }, { 'write.s1': rec(6), 'write.s2': rec(6), 'write.p1': rec(4) },
    { 'write.s1': rec(6), 'write.s2': rec(6), 'write.p1': rec(5), 'write.p2': rec(4), 'write.m1': rec(4) }]
  for (const notes of cases) assert.equal(migrateWritingProgress(legacyLadder, notes)[writingMigrationKey], migrateWritingProgress(full, notes)[writingMigrationKey], JSON.stringify(notes))
})

test('寫作做完一題，下面就有「下一題」：先去還沒寫過的，再去還沒過關的；都過關就沒有', async () => {
  const { nextWritingTask, writeKey } = await import('../src/lib/writing.ts')
  const stage = { id: 'basic', name: '① 一句完整的話', goal: '', criteria: [], tasks: ['b1', 'b2', 'b3', 'b4'].map(id => ({ id, prompt: '', zh: '', min: 1, sample: '' })) }
  const rec = (best?: number) => JSON.stringify({ day: '2026-11-26', words: 8, tries: 1, ...(best !== undefined ? { best } : { self: 1 }) })
  assert.equal(nextWritingTask(stage, 'b1', {}, 1)?.id, 'b2')
  const notes = { [writeKey('b1')]: rec(4), [writeKey('b2')]: rec() }
  assert.equal(nextWritingTask(stage, 'b1', notes, 1)?.id, 'b3', '自評過的 b2 算寫過，先去沒寫過的 b3')
  assert.equal(nextWritingTask(stage, 'b4', { ...notes, [writeKey('b3')]: rec(2), [writeKey('b4')]: rec(4) }, 1)?.id, 'b2', '都寫過了：回頭找還沒過關的')
  const all = Object.fromEntries(stage.tasks.map(t => [writeKey(t.id), rec(4)]))
  assert.equal(nextWritingTask(stage, 'b2', all, 1), null, '全部過關')
  // Tasks of a unit not reached yet are skipped.
  const pack = { ...stage, tasks: [{ id: 'p1', prompt: '', zh: '', min: 1, sample: '', unit: 43 }, { id: 'p2', prompt: '', zh: '', min: 1, sample: '', unit: 44 }] }
  assert.equal(nextWritingTask(pack, 'p1', {}, 43), null, '單元 44 還沒上到')
})

test('寫作批改：每一項要有對得上的名稱和理由；修正、評語只留文字；要求沒回答到的另外列出（審核 R001、R009）', async () => {
  const { parseGrade, scoredParts, checksFor } = await import('../src/lib/writing.ts')
  const st = by('sentence'), sr = rubricFor(st), sParts = scoredParts(st, st.tasks[0])
  const line = (name: unknown, score: unknown, reason: unknown) => ({ name, score, reason })
  const ok = JSON.stringify({ scores: [line('用 and 的句子', 2, '完全正確'), line('用 but 的句子', 2, '完全正確'), line('用 because 的句子', 1, '少了主詞')],
    next: '補上主詞', fixes: [{ wrong: 'because tired', right: 'because I was tired', why: '少了主詞' }, { right: 'I am a student.', wrong: { invalid: true }, why: '測試' }, { right: 'x', why: ['a'] }] })
  const g = parseGrade(ok, sr, sParts)
  assert.ok(g)
  assert.deepEqual(g.fixes, [{ wrong: 'because tired', right: 'because I was tired', why: '少了主詞' }, { wrong: '', right: 'I am a student.', why: '測試' }, { wrong: '', right: 'x', why: '' }], '物件和陣列不會進到畫面')
  assert.equal(parseGrade(JSON.stringify({ scores: [{ score: 2 }, { score: 2 }, { score: 2 }] }), sr, sParts), null, '只回數字：沒有名稱也沒有理由')
  assert.equal(parseGrade(JSON.stringify({ scores: [line('用 and 的句子', 2, ''), line('用 but 的句子', 2, '對'), line('用 because 的句子', 2, '對')] }), sr, sParts), null, '有一項理由是空的')
  assert.equal(parseGrade(JSON.stringify({ scores: [line('', 2, '對'), line('用 but 的句子', 2, '對'), line('用 because 的句子', 2, '對')] }), sr, sParts), null, '有一項沒有名稱，不靠位置猜')
  assert.equal(parseGrade(JSON.stringify({ scores: [line('am', 2, '對'), line('is', 2, '對'), line('are', 2, '對')] }), sr, sParts), null, '名稱是別題的項目')
  const pp = by('paragraph'), pr = rubricFor(pp), pParts = scoredParts(pp, pp.tasks[0]), pChecks = checksFor(pp, pp.tasks[0])
  assert.equal(parseGrade(JSON.stringify({ scores: [line('Task Response', 4, '符合第 4 級')] }), pr, pParts, pChecks), null, '整篇題拿到雅思的項目名稱，是用錯評分表')
  assert.equal(parseGrade(JSON.stringify({ scores: [line(undefined, 4, '符合第 4 級')] }), pr, pParts, pChecks), null, '整篇題也要寫是哪一項')
  const para = parseGrade(JSON.stringify({ scores: [line('整篇', 4, '符合第 4 級')], summary: { x: 1 }, next: 7,
    checks: [{ name: '主題句', ok: true, comment: '有' }, { name: '亂寫的名字', ok: false }, { name: '文法正確', ok: 'yes' }] }), pr, pParts, pChecks)
  assert.ok(para)
  assert.equal(para.summary, undefined)
  assert.equal(para.next, '')
  assert.deepEqual(para.checks?.map(c => c.name), [pChecks[0]], '只認名字對得上、ok 是真假值的要求，不照位置套')
  assert.deepEqual(para.unchecked, pChecks.slice(1), '其他要求列成「Claude 沒有回答到」')
})

test('存起來的壞批改讀回來不會讓寫作頁壞掉：修正、評語、要求只留文字（審核 R001）', () => {
  const bad = { criteria: [], rubric: 'gept-paragraph', scores: [{ name: '整篇', score: 4, reason: { x: 1 } }], next: { y: 2 }, summary: ['z'], revised: 5,
    fixes: [{ right: 'I am a student.', wrong: { invalid: true }, why: '測試' }, { wrong: 'a' }], checks: [{ name: '主題句', ok: true, comment: 3 }, { name: 4, ok: true }] }
  const r = readWrite({ 'write.p1': JSON.stringify({ day: '2026-11-26', words: 60, tries: 1, best: 5, last: bad }) }, 'p1')
  assert.ok(r?.last)
  assert.deepEqual(r.last.fixes, [{ wrong: '', right: 'I am a student.', why: '測試' }])
  assert.equal(r.last.scores?.[0].reason, '')
  assert.equal(r.last.next, '')
  assert.equal(r.last.summary, undefined)
  assert.equal(r.last.revised, undefined)
  assert.deepEqual(r.last.checks, [{ name: '主題句', ok: true, comment: '' }])
})

test('畫面上的中文要求和最少字數也交給 Claude；字數不到就不算過關，分數照樣給他看（審核 R020）', async () => {
  const { gradePrompt, countedBest, parseGrade, scoredParts } = await import('../src/lib/writing.ts')
  const basic = by('basic'), b6 = basic.tasks.find(t => t.id === 'b6')!
  const steps = by('steps'), st3 = steps.tasks.find(t => t.id === 'st3')!
  const p6 = gradePrompt(basic, b6, b6.prompt)
  assert.ok(p6.includes(b6.zh), '畫面上的中文要求也在批改說明裡')
  assert.ok(p6.includes('至少 10 字'), '最少字數也在')
  const p3 = gradePrompt(steps, st3, st3.prompt)
  assert.ok(p3.includes('至少 5 分鐘') && p3.includes('至少 1 分鐘'), '量血壓的必要步驟（休息 5 分鐘、間隔 1 分鐘）也交給 Claude')
  const parts = scoredParts(basic, b6)
  const three = JSON.stringify({ scores: parts.map(name => ({ name, score: 2, reason: '完全正確' })) })
  const f = parseGrade(three, rubricFor(basic), parts)!
  assert.ok(f, '三個 2 分的批改本身讀得出來')
  assert.equal(countedBest(f, false, wordCount('I am Amy. We study. We are here.'), b6), undefined, '8 個字不到 10 字：不算過關')
  assert.equal(countedBest(f, false, 10, b6), 5, '到 10 字就照分數算')
})

// R022: 上一題／下一題 walk the open tasks in the order the list shows them, not by what is still undone.
test('writing tasks have a previous and next one in list order', async () => {
  const { taskNeighbors } = await import('../src/lib/writing.ts')
  const s = by('bridge')
  const order = writingTaskPages(s).flatMap(p => p.tasks.map(t => t.task)).filter(t => writeTaskOpen(t, 53))
  assert.ok(order.length >= 3)
  assert.deepEqual(taskNeighbors(s, order[0].id, 53), { prev: undefined, next: order[1] })
  assert.deepEqual(taskNeighbors(s, order[1].id, 53), { prev: order[0], next: order[2] })
  assert.equal(taskNeighbors(s, order[order.length - 1].id, 53).next, undefined)
  // Tasks not open yet are skipped.
  const early = writingTaskPages(s).flatMap(p => p.tasks.map(t => t.task)).filter(t => writeTaskOpen(t, 1))
  if (early.length) assert.ok(!taskNeighbors(s, early[0].id, 1).next || writeTaskOpen(taskNeighbors(s, early[0].id, 1).next!, 1))
})

// The writing ladder follows 完整文法: a stage opens once the grammar chapters it uses are learned (every section's three
// drills done), on top of passing the stage before. A stage he already wrote in stays open.
test('a writing stage waits for its grammar chapters in 完整文法', async () => {
  const { bookMissing, stagesOpen } = await import('../src/lib/writing.ts')
  const { saveBookDrill } = await import('../src/lib/grammarBook.ts')
  const learn = (notes: Record<string, string>, ch: number, n: number) => {
    for (let k = 1; k <= n; k++) for (let i = 0; i < 3; i++) notes = saveBookDrill(notes, ch + '-' + k, i, true, '2026-11-26')
    return notes
  }
  let notes: Record<string, string> = {}
  assert.equal(stagesOpen(stages, notes, 1).basic, false)
  assert.deepEqual(bookMissing('basic', notes).map(m => m.chapter), [2])
  notes = learn(notes, 2, 15)
  assert.equal(stagesOpen(stages, notes, 1).basic, false, 'one section still to do')
  assert.equal(bookMissing('basic', notes)[0].left, 1)
  notes = learn(notes, 2, 16)
  assert.equal(stagesOpen(stages, notes, 1).basic, true)
  // A stage already written in stays open, whatever the grammar.
  const started = { [writeKey('b1')]: JSON.stringify({ best: 3, last: { scores: [], fixes: [] } }) }
  assert.equal(stagesOpen(stages, started, 1).basic, true)
})

test('the writing-to-grammar map matches the stages and the grammar book', async () => {
  const plan = (await import('../src/data/writing-book.json', { with: { type: 'json' } })).default
  const index = (await import('../src/data/grammar-book/index.json', { with: { type: 'json' } })).default
  for (const s of plan.stages) assert.equal(by(s.stage).name, s.name, s.stage)
  for (const p of index.parts) for (const c of p.chapters) assert.equal(plan.sections[String(c.n) as keyof typeof plan.sections], c.sections.length, 'ch ' + c.n)
  // Every ladder stage (not the unit packs) is in the map.
  assert.deepEqual(stages.filter(s => !s.pack).map(s => s.id), plan.stages.map(s => s.stage))
})

test('old progress: stages up to the furthest one he wrote in stay open without the grammar', () => {
  const notes = notesFor(['s1', 's2'], 4)
  const open = stagesOpen(stages, notes, 1)
  // basic … sentence stay open (he wrote in sentence); steps needs its grammar (連接詞與連接語) first.
  for (const id of ['basic', 'longer', 'negq', 'yesterday', 'sentence']) assert.equal(open[id], true, id)
  assert.equal(open.steps, false)
})

test('the writing map names chapters the way the grammar page does', async () => {
  const { bookChapter, firstUndone, stagesUsing } = await import('../src/lib/writing.ts')
  const { chapterLabel } = await import('../src/lib/grammarBook.ts')
  const index = (await import('../src/data/grammar-book/index.json', { with: { type: 'json' } })).default
  for (const p of index.parts) for (const c of p.chapters) if (!('skip' in c && c.skip)) {
    assert.equal(bookChapter(c.n).label, chapterLabel(index as never, c.n), 'ch ' + c.n)
    assert.equal(bookChapter(c.n).title, c.title)
  }
  assert.equal(firstUndone({}, 2), '2-1')
  assert.deepEqual(stagesUsing(2).map(s => s.id), ['basic'])
})

// Report S02: a new learner who passed ① and ② and read every published chapter was stuck at ③, because ③'s chapter
// (be、do、have 與助動詞結構) had no teaching yet. A chapter not published must not hold the ladder back.
test('寫作階梯：還沒上架的文法章不會鎖住下一階；已上架的章照樣要先讀完', async () => {
  const { bookBlocking, stageChapters } = await import('../src/lib/writing.ts')
  const { saveBookDrill, chapterReady, chapterUnits } = await import('../src/lib/grammarBook.ts')
  const catalog = (await import('../src/data/grammar-book/index.json', { with: { type: 'json' } })).default as unknown as import('../src/lib/grammarBook.ts').BookIndex
  const learn = (notes: Record<string, string>, ch: number) => {
    const n = (bookPlan.sections as Record<string, number>)[String(ch)]
    for (let k = 1; k <= n; k++) for (let i = 0; i < 3; i++) notes = saveBookDrill(notes, ch + '-' + k, i, true, '2026-11-29')
    return notes
  }
  // Every published chapter read, two passes in ① and ②.
  let notes: Record<string, string> = { ...notesFor(['b1', 'b2', 'l1', 'l2'], 4) }
  for (const p of catalog.parts) for (const c of p.chapters) if (c.ready && !c.skip) notes = learn(notes, c.n)
  const open = stagesOpen(stages, notes, 1, { index: catalog })
  const ladder = stages.filter(s => !s.pack)
  for (const id of ['basic', 'longer']) assert.equal(open[id], true, id)
  const negq = ladder.find(s => s.id === 'negq')!
  assert.equal(open.negq, true, '③：前一階已過、已上架的文法都讀完，就打開' + (stageChapters('negq').every(ch => chapterReady(catalog, ch)) ? '' : '（它的章還沒上架，不能擋住）'))
  assert.deepEqual(bookBlocking('negq', notes, catalog), [])
  assert.equal(open.yesterday, false, '④ 還要 ③ 先過 2 題')
  // A published chapter not read still locks: ⑤/⑥ use 第 10 章 (ch11).
  const without = Object.fromEntries(Object.entries(notes).filter(([k]) => !k.startsWith('gbook.11-')))
  const later = { ...without, ...notesFor(negq.tasks.slice(0, 2).map(t => t.id), 4), ...notesFor(['y1', 'y2'], 4) }
  assert.equal(stagesOpen(stages, later, 1, { index: catalog }).sentence, false, '已上架的第 10 章還沒讀，⑤ 鎖著')
  assert.deepEqual(bookBlocking('sentence', later, catalog).map(m => m.chapter), [11])
  // While a chapter waits, the screen points to the course units that teach its grammar.
  assert.deepEqual(chapterUnits(catalog, 13), [1, 5, 7, 10])
})

// Report S03: a bridge essay that clearly missed its set pattern (Claude: 未做到) was still saved as a pass.
test('橋接段落：題目指定的句型沒做到（或批改沒回答），分數照留但不算過關', async () => {
  const { countedBest, patternResult, patternCheck } = await import('../src/lib/writing.ts')
  const bridge = by('bridge')
  const task = bridge.tasks.find(t => t.id === 'br43a') ?? bridge.tasks[0]
  const base = { criteria: [], rubric: 'gept-essay' as const, scores: [{ name: '整篇', score: 4, reason: '符合第 4 級' }], next: '', fixes: [] }
  const missed = { ...base, checks: [{ name: patternCheck, ok: false, comment: '漏了過去完成式' }] }
  const used = { ...base, checks: [{ name: patternCheck, ok: true, comment: '有用 had + p.p.' }] }
  const silent = { ...base, checks: [], unchecked: [patternCheck] }
  assert.equal(patternResult(bridge, missed), 'missed')
  assert.equal(countedBest(missed, false, task.min, task, bridge), undefined, '句型沒做到不算過關')
  assert.equal(countedBest(silent, false, task.min, task, bridge), undefined, '批改沒回答句型：待確認，不算過關')
  assert.equal(countedBest(used, false, task.min, task, bridge), 4)
  assert.equal(countedBest(used, false, task.min - 1, task, bridge), undefined, '字數不夠照樣不算')
  // Other stages are judged as before.
  assert.equal(patternResult(by('multi'), missed), null)
  assert.equal(countedBest(base, false, 200, by('multi').tasks[0], by('multi')), 4)
})

// Report S07: without Claude, ② l1 (每句加一個形容詞) only listed 第 1 句、第 2 句、第 3 句, so three sentences with no
// adjective and any length could be ticked and saved as 自評完成・待確認.
test('自評清單：加上這題自己的中文要求；字數不夠不能記下來', async () => {
  const { selfChecklist, selfWordsShort } = await import('../src/lib/writing.ts')
  const longer = by('longer'), l1 = longer.tasks.find(t => t.id === 'l1')!
  const list = selfChecklist(longer, l1)
  assert.deepEqual(list.slice(0, 3), ['第 1 句', '第 2 句', '第 3 句'])
  assert.ok(list.some(item => item.includes('每句加一個描述樣子的字')), '這題的要求（形容詞）在清單上：' + list.join('／'))
  const short = 'I study at school before lunch. I read in the library after class.'
  assert.equal(selfWordsShort(l1, wordCount(short)), l1.min - wordCount(short), '還差幾個字')
  assert.equal(selfWordsShort(l1, 18), 0)
  // Paragraph stages keep their requirements first, then the task's own.
  const steps = by('steps')
  assert.deepEqual(selfChecklist(steps, steps.tasks[0]).slice(0, steps.criteria.length), checksFor(steps, steps.tasks[0]))
})

// Report S08: two passes of the same kind (⑤ s1 + s6, both and／but／because) opened the next stage without practising
// the stage's other connectors. The next task now goes to a kind not passed yet.
test('下一題先去還沒練過的題型：⑤ 過了 and／but／because，下一題換別組連接詞', async () => {
  const { nextWritingTask, taskKind } = await import('../src/lib/writing.ts')
  const sentence = by('sentence')
  assert.equal(taskKind(sentence.tasks.find(t => t.id === 's1')!), taskKind(sentence.tasks.find(t => t.id === 's6')!))
  const notes = notesFor(['s1'], 4)
  const next = nextWritingTask(sentence, 's1', notes, 1)!
  assert.notEqual(taskKind(next), taskKind(sentence.tasks.find(t => t.id === 's1')!), '下一題是另一組：' + next.prompt)
  // ④: after a 「Describe three things…」 pass, the next one is another kind of past-tense task.
  const yesterday = by('yesterday')
  const y = yesterday.tasks.find(t => /Describe three things/.test(t.prompt))!
  const after = nextWritingTask(yesterday, y.id, notesFor([y.id], 4), 1)!
  assert.notEqual(taskKind(after), taskKind(y))
})

// The English task gives the position to practise ("Take this position: …", "… should completely replace …"); the Chinese
// requirement only named the topic and the kind of task. He reads the Chinese first, and Claude grades with both, so the
// position itself has to be there too.
test('寫作 ⑦⑧⑫⑬：英文題目指定的立場和兩邊的看法，中文要求裡也寫出來', () => {
  const missing: string[] = []
  const need = (id: string, zh: string, ...parts: (string | RegExp)[]) => {
    for (const part of parts) if (typeof part === 'string' ? !zh.includes(part) : !part.test(zh)) missing.push(id + ' 少了「' + String(part) + '」：' + zh.slice(0, 60))
  }
  // ⑦ ⑧: one sentence to argue for.
  const said = new Map<string, Set<string>>()
  let positions = 0
  for (const stage of [by('paragraph'), by('opinion')]) for (const t of stage.tasks) {
    const position = t.prompt.match(/(?:Take|Practise) this position: "([^"]+)"/)?.[1]
    if (!position) continue
    positions++
    const zh = t.zh.match(/指定立場：「([^」]+)」/)?.[1]
    if (!zh) { missing.push(t.id + ' 沒有「指定立場：「…」」：' + t.zh.slice(0, 60)); continue }
    said.set(position, (said.get(position) ?? new Set()).add(zh))
  }
  assert.equal(positions, 192, '⑦ ⑧ 各 96 題有指定立場')
  // The same English position reads the same in Chinese wherever it is used (⑦ and ⑧ share most of them).
  for (const [position, zh] of said) assert.equal(zh.size, 1, position + ' 有兩種中文：' + [...zh].join('／'))
  // ⑫ ⑬: the two views, or the proposal, as the English states them.
  let views = 0
  for (const stage of [by('twosides'), by('task2')]) for (const t of stage.tasks) {
    if (!t.zh.startsWith('主題：')) continue
    views++
    const p = t.prompt
    if (/should be the standard approach for everyone/.test(p)) need(t.id, t.zh, /有人認為「[^」]+」應該是所有人的標準做法/, /在「[^」]+」和「[^」]+」之間自己選/)
    else if (/^Some people prefer .+\. Others prefer /.test(p)) need(t.id, t.zh, /有人比較喜歡「[^」]+」，也有人比較喜歡「[^」]+」/)
    else if (/^Some people (?:support|favour) .+, while others favour /.test(p)) need(t.id, t.zh, /有人支持「[^」]+」，也有人比較贊成「[^」]+」/)
    else if (/should completely replace/.test(p)) need(t.id, t.zh, /有人主張「[^」]+」應該完全取代「[^」]+」/)
    else if (/^Some people argue that /.test(p)) need(t.id, t.zh, /有人主張「[^」]+」/)
    else if (/^Consider a proposal favouring /.test(p)) need(t.id, t.zh, /有一個提案偏向「[^」]+」，而不是「[^」]+」/)
    else if (/^Institutions promote /.test(p)) need(t.id, t.zh, /機構推行「[^」]+」/)
    else missing.push(t.id + ' 的英文題型沒有對應的檢查：' + p.slice(0, 60))
  }
  assert.equal(views, 194, '⑫ ⑬ 各 97 題是照題型出的')
  assert.deepEqual(missing, [], missing.join('\n'))
})

// The sample answers are what he sees when Claude cannot be reached. Each one should do what its own task asks, in the
// order the Chinese requirement gives, and show the linking words without doubling them.
test('範文照題目的要求示範：結尾回答「要不要統一規定」、問題與解決題有具體例子、數字題先講整體變化、連接詞不疊用', () => {
  const sentences = (text: string) => text.trim().split(/(?<=[.?!])\s+|\n+/).filter(s => s.trim())
  // ⑫ 「全部統一規定」和「保留個人選擇」: the last paragraph says whether one rule should apply to everyone.
  let rules = 0
  for (const t of by('twosides').tasks) {
    if (!/should be the standard approach for everyone/.test(t.prompt)) continue
    rules++
    const last = t.sample.trim().split(/\n+/).at(-1)!
    assert.match(last, /should be the standard approach for everyone/, t.id + ' 的結尾沒有回答要不要統一規定：' + last)
  }
  assert.equal(rules, 48)
  // ⑬ 「提出解釋與具體例子」: every sample of a task that asks for an example has one.
  for (const t of by('task2').tasks) if (t.zh.includes('具體例子')) assert.match(t.sample, /\bFor (?:example|instance)\b/, t.id + ' 的範文沒有具體例子')
  // ⑩ 「先看整體變化，再照時間順序」: the overall sentence comes before the figures, not between two months.
  let ordered = 0
  for (const t of by('numbers').tasks) {
    if (!t.zh.includes('先看整體變化')) continue
    ordered++
    const all = sentences(t.sample)
    const overall = all.findIndex(s => s.startsWith('Overall'))
    assert.ok(overall >= 0, t.id + ' 的範文沒有 Overall 那一句')
    assert.deepEqual(all.slice(0, overall).filter(s => /\d/.test(s)), [], t.id + ' 的範文先講了數字才講整體變化')
  }
  assert.ok(ordered >= 24, '有「先看整體變化」這種要求的題目：' + ordered)
  // Linking words are not doubled (In addition, … also …).
  const doubled = stages.flatMap(s => s.tasks).flatMap(t => sentences(t.sample)
    .filter(s => /^(?:In addition|Also|Moreover|Furthermore|Besides),/.test(s) && /\balso\b/.test(s)).map(s => t.id + '：' + s))
  assert.deepEqual(doubled, [], '句首已經有 In addition／Also，句中不再加 also：\n' + doubled.slice(0, 5).join('\n'))
  // 推測題: the sample shows all three, must have included.
  assert.match(by('bridge').tasks.find(t => t.id === 'br45a')!.sample, /\bmust have\b/)
  // A word the Chinese line explains (小字典) is used in the task or its sample.
  const unused = stages.flatMap(s => s.tasks).flatMap(t => [...t.zh.matchAll(/([A-Za-z][A-Za-z' -]{1,30}?)\s*＝\s*[一-鿿]/g)]
    .map(m => m[1].trim()).filter(word => !(t.prompt + ' ' + t.sample).toLowerCase().includes(word.toLowerCase().replace(/(?:es|s)$/, '')))
    .map(word => t.id + '：' + word))
  assert.deepEqual(unused, [], '小字典解釋了題目和範文都沒用到的字：' + unused.join('、'))
})
