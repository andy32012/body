import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/**
 * React tells neighbours on a screen apart by their `key`. Two neighbours with the same key are not an error it stops
 * on: it quietly keeps the old one and adds another every time the screen is drawn again. That is how the 「掃一下就連上」
 * block in Settings multiplied (its key and the history list's key were the same connection id).
 *
 * Two checks, so it cannot come back unnoticed:
 *  1. In the source: neighbours outside a list that both carry a key must have keys that can never be equal
 *     (different fixed text at the start), unless only one of them can be on screen at a time.
 *  2. In the teaching content: lists that use the content itself as the key have no two equal items.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = path.join(root, 'src')
const list = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? list(path.join(dir, e.name)) : e.name.endsWith('.tsx') ? [path.join(dir, e.name)] : [])

type Jsx = ts.JsxElement | ts.JsxSelfClosingElement
/** What a key is known to be before the page runs: one of a few exact texts, or any text starting with `prefix`. */
type KeyShape = { exact: string[] } | { prefix: string } | null
interface Keyed { tag: string; line: number; shape: KeyShape; text: string; branch: string[]; guards: Map<string, string> }

const unwrap = (e: ts.Expression): ts.Expression => ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) ? unwrap(e.expression) : e
function shapeOf(node: ts.Expression): KeyShape {
  const e = unwrap(node)
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { exact: [e.text] }
  if (ts.isTemplateExpression(e)) return e.head.text ? { prefix: e.head.text } : null
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = shapeOf(e.left)
    return left && 'exact' in left && left.exact.length === 1 && left.exact[0] ? { prefix: left.exact[0] } : left && 'prefix' in left ? left : null
  }
  if (ts.isConditionalExpression(e)) {
    const a = shapeOf(e.whenTrue), b = shapeOf(e.whenFalse)
    return a && b && 'exact' in a && 'exact' in b ? { exact: [...a.exact, ...b.exact] } : null
  }
  return null
}
/** Whether two keys can never be the same text. */
function distinct(a: KeyShape, b: KeyShape) {
  if (!a || !b) return false
  if ('exact' in a && 'exact' in b) return !a.exact.some(x => b.exact.includes(x))
  if ('prefix' in a && 'prefix' in b) return !a.prefix.startsWith(b.prefix) && !b.prefix.startsWith(a.prefix)
  const [exact, prefix] = 'exact' in a ? [a.exact, (b as { prefix: string }).prefix] : [(b as { exact: string[] }).exact, (a as { prefix: string }).prefix]
  return !exact.some(x => x.startsWith(prefix))
}

/** `mode === "quiz" && …`: the comparisons a neighbour is shown under. Two neighbours shown for different values of the
 *  same name are never on screen together. */
function guardsOf(e: ts.Expression, into: Map<string, string>) {
  const x = unwrap(e)
  if (!ts.isBinaryExpression(x)) return
  if (x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) { guardsOf(x.left, into); guardsOf(x.right, into); return }
  if (x.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return
  const [name, value] = ts.isStringLiteral(unwrap(x.right)) ? [x.left, unwrap(x.right)] : [x.right, unwrap(x.left)]
  if (ts.isStringLiteral(value)) into.set(name.getText().replace(/\s+/g, ''), value.text)
}

function keyedNeighbours(file: ts.SourceFile, parent: ts.JsxElement | ts.JsxFragment): Keyed[] {
  const found: Keyed[] = []
  const element = (node: Jsx, branch: string[], guards: Map<string, string>) => {
    const opening = ts.isJsxElement(node) ? node.openingElement : node
    const key = opening.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === 'key')
    if (!key?.initializer) return
    const value = ts.isJsxExpression(key.initializer) ? key.initializer.expression : key.initializer
    if (!value) return
    found.push({ tag: opening.tagName.getText(), line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      shape: shapeOf(value as ts.Expression), text: value.getText(), branch, guards })
  }
  const visit = (e: ts.Expression, branch: string[], guards: Map<string, string>) => {
    const x = unwrap(e)
    if (ts.isJsxElement(x) || ts.isJsxSelfClosingElement(x)) return element(x, branch, guards)
    if (ts.isConditionalExpression(x)) {
      const id = String(x.pos)
      visit(x.whenTrue, [...branch, id + ':yes'], guards)
      visit(x.whenFalse, [...branch, id + ':no'], guards)
    } else if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const next = new Map(guards)
      guardsOf(x.left, next)
      visit(x.right, branch, next)
    } else if (ts.isBinaryExpression(x) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(x.operatorToken.kind)) {
      visit(x.left, branch, guards); visit(x.right, branch, guards)
    }
    // Anything else (a .map(…) list, a function call) builds its own list: not a neighbour here.
  }
  for (const child of parent.children) {
    if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) element(child, [], new Map())
    else if (ts.isJsxExpression(child) && child.expression) visit(child.expression, [], new Map())
  }
  return found
}
/** The two arms of one `a ? b : c` are never shown together; neither are neighbours shown for different values of one name. */
function together(a: Keyed, b: Keyed) {
  for (let i = 0; i < Math.min(a.branch.length, b.branch.length); i++) {
    if (a.branch[i] === b.branch[i]) continue
    return a.branch[i].split(':')[0] !== b.branch[i].split(':')[0]
  }
  for (const [name, value] of a.guards) if (b.guards.has(name) && b.guards.get(name) !== value) return false
  return true
}
export function sharedKeys(name: string, text: string) {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const problems: string[] = []
  const walk = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      const keyed = keyedNeighbours(file, node)
      for (let i = 0; i < keyed.length; i++) for (let j = i + 1; j < keyed.length; j++) {
        const a = keyed[i], b = keyed[j]
        if (together(a, b) && !distinct(a.shape, b.shape))
          problems.push(`${name}:${a.line} <${a.tag} key={${a.text}}> 和 :${b.line} <${b.tag} key={${b.text}}>`)
      }
    }
    ts.forEachChild(node, walk)
  }
  walk(file)
  return problems
}

test('相鄰的兩個元件不會用到同一個 key（設定頁「掃一下就連上」那一塊曾經因此越變越多）', () => {
  const files = list(src)
  assert.ok(files.length > 60, '真的有讀到畫面的程式檔')
  const problems = files.flatMap(f => sharedKeys(path.relative(root, f).split(path.sep).join('/'), readFileSync(f, 'utf8')))
  assert.deepEqual(problems, [], '這些相鄰的元件，key 開頭要用不同的固定文字（例如 \'qr:\' + id 和 \'history:\' + id）：\n' + problems.join('\n'))
})

test('這個檢查抓得到當初的寫法，也分得出不會同時出現的元件', () => {
  const page = (body: string) => sharedKeys('sample.tsx', `export const X = (p: any) => <>${body}</>`)
  // What Settings had: two different components, the same connection id as the key.
  assert.equal(page('<SyncQr key={cloudScope(drive)} /><p/><CloudHistory key={drive.generation ?? drive.url} />').length, 1)
  assert.equal(page('{p.show && <A key={p.id} />}<B key={p.id} />').length, 1, '條件顯示的也算相鄰')
  assert.equal(page('<A key="one" /><B key="one" />').length, 1)
  assert.equal(page('<A key={\'pair:\' + p.a} /><B key={\'pair:\' + p.b} />').length, 1, '開頭一樣就可能一樣')
  // Keys that cannot be equal.
  assert.deepEqual(page('<SyncQr key={\'qr:\' + p.id} /><CloudHistory key={\'history:\' + p.id} />'), [])
  assert.deepEqual(page('<A key="one" /><B key="two" /><C key={`three-${p.id}`} />'), [])
  assert.deepEqual(page('<A key={p.on ? \'k\' : \'p\'} /><B key={\'pair:\' + p.code} />'), [])
  // Only one of them is ever on screen: the arms of one choice, or the same name compared with different values.
  assert.deepEqual(page('{p.tab === \'read\' ? <A key={p.id} /> : p.tab === \'listen\' ? <B key={p.id} /> : <C key={p.id} />}'), [])
  assert.deepEqual(page('{p.mode === "quiz" && <A key={p.id} />}{p.mode === "case" && p.open && <B key={p.id} />}'), [])
  assert.equal(page('{p.mode === "quiz" && <A key={p.id} />}{p.other === "case" && <B key={p.id} />}').length, 1)
  // Items of a list are compared by the content check below, not here.
  assert.deepEqual(page('{p.items.map((x: any) => <A key={x.id} />)}<B key={p.id} />'), [])
})

/** Lists that use the content itself as the key (the place each one is drawn is named beside it). */
const data = <T>(file: string) => JSON.parse(readFileSync(path.join(src, 'data', file), 'utf8')) as T
test('用內容當 key 的清單裡，同一個清單沒有兩個一樣的項目', () => {
  const repeated: string[] = []
  const unique = (where: string, items: readonly (string | number)[]) => {
    const seen = new Set<string | number>()
    for (const item of items) { if (seen.has(item)) repeated.push(where + '：' + item); seen.add(item) }
  }
  type Explain = { steps?: { ex: { en: string }[] }[]; table?: { head: string[] }; mistakes?: { bad: string }[]; drills?: { k: string; options?: string[] }[] }
  // GrammarTeach: each step's examples, the table's headings, the common mistakes, a question's choices.
  const explain = (where: string, g: Explain) => {
    g.steps?.forEach((s, i) => unique(`${where} 第 ${i + 1} 步的例句`, s.ex.map(e => e.en)))
    if (g.table) unique(where + ' 表格標題', g.table.head)
    unique(where + ' 常見錯誤', (g.mistakes ?? []).map(m => m.bad))
    g.drills?.forEach((d, i) => { if (d.k === 'choose') unique(`${where} 小練習 ${i + 1} 的選項`, d.options ?? []) })
  }
  for (const g of data<(Explain & { unit: number; extra?: Explain })[]>('grammar.json')) {
    explain('文法單元 ' + g.unit, g)
    if (g.extra) explain('文法單元 ' + g.unit + ' 補充', g.extra)
  }
  const book = path.join(src, 'data', 'grammar-book')
  for (const file of readdirSync(book).filter(f => f !== 'index.json'))
    for (const [id, section] of Object.entries(JSON.parse(readFileSync(path.join(book, file), 'utf8')) as Record<string, Explain>)) explain('完整文法 ' + id, section)

  // Practice and Translation: a unit's examples, a sentence's grammar tags and new words.
  type Sentence = { id: string; grammar: string[]; newWords?: { en: string }[] }
  const sentence = (s: Sentence) => { unique(s.id + ' 的文法標籤', s.grammar); unique(s.id + ' 的新字', (s.newWords ?? []).map(w => w.en)) }
  const course = data<{ units: { unit: number; examples: string[]; days: Sentence[]; checkpoint: Sentence[]; backup: Sentence[]; retrySentences?: Sentence[] }[] }>('curriculum.json')
  for (const u of course.units) {
    unique('單元 ' + u.unit + ' 的例句', u.examples)
    for (const s of [...u.days, ...u.checkpoint, ...u.backup, ...(u.retrySentences ?? [])]) sentence(s)
  }
  for (const file of ['sentences.json', 'starters.json']) data<Sentence[]>(file).forEach(sentence)

  // LessonParts: the open task's answering order and its small chart; WritingLadder: a stage's grammar notes and each task's picture.
  type Chart = { points?: { label: string }[]; columns?: string[]; rows?: { label: string }[]; panels?: { label: string }[] }
  const chart = (where: string, c?: Chart) => {
    if (!c) return
    unique(where + ' 圖表的點', (c.points ?? []).map(p => p.label))
    unique(where + ' 表格的欄', c.columns ?? [])
    unique(where + ' 表格的列', (c.rows ?? []).map(r => r.label))
    unique(where + ' 平面圖', (c.panels ?? []).map(p => p.label))
  }
  for (const l of data<{ unit: number; prompts: { scaffold?: string[]; chart?: Chart }[] }[]>('lessons.json'))
    l.prompts.forEach((p, i) => { unique(`每日課單元 ${l.unit} 表達題 ${i + 1} 的順序`, p.scaffold ?? []); chart(`每日課單元 ${l.unit} 表達題 ${i + 1}`, p.chart) })
  type Stage = { id: string; criteria: string[]; grammar: { points?: string[]; examples?: { en: string }[]; mistakes?: { bad: string }[] }; tasks: { id: string; chart?: Chart }[] }
  for (const stage of data<{ stages: Stage[] }>('writing.json').stages) {
    unique('寫作階梯 ' + stage.id + ' 的要求', stage.criteria)
    unique('寫作階梯 ' + stage.id + ' 的文法重點', stage.grammar.points ?? [])
    unique('寫作階梯 ' + stage.id + ' 的文法例句', (stage.grammar.examples ?? []).map(e => e.en))
    unique('寫作階梯 ' + stage.id + ' 的常見錯誤', (stage.grammar.mistakes ?? []).map(m => m.bad))
    for (const task of stage.tasks) chart('寫作題 ' + task.id, task.chart)
  }

  // TopicLesson.
  type Topic = { id: string; words: { en: string }[]; chunks: { en: string }[]; grammar: { points: string[]; examples: { en: string }[] }
    read: { lines: { en: string }[] }; speak: { conditions: string[] }; write: { conditions: string[] }; practice: Sentence[]
    listen: { shadow: number[] }; review: { practice: Sentence[]; speak: { conditions: string[] } } }
  for (const t of data<Topic[]>('topics.json')) {
    unique('生活主題 ' + t.id + ' 跟讀的句子', t.listen.shadow)
    unique('生活主題 ' + t.id + ' 換情境口說要做到', t.review.speak.conditions)
    t.review.practice.forEach(sentence)
    unique('生活主題 ' + t.id + ' 的單字', t.words.map(w => w.en))
    unique('生活主題 ' + t.id + ' 的片語', t.chunks.map(c => c.en))
    unique('生活主題 ' + t.id + ' 的文法重點', t.grammar.points)
    unique('生活主題 ' + t.id + ' 的文法例句', t.grammar.examples.map(e => e.en))
    unique('生活主題 ' + t.id + ' 閱讀的句子', t.read.lines.map(l => l.en))
    unique('生活主題 ' + t.id + ' 口說要做到', t.speak.conditions)
    unique('生活主題 ' + t.id + ' 寫作要寫到', t.write.conditions)
    t.practice.forEach(sentence)
  }

  // Pronunciation.
  type Pron = { id: string; kind: string; explain: string[]; pairs?: [string, string][]; items?: { label?: string; text: string }[]; quiz?: { compare?: string[] }[] }
  for (const l of data<Pron[]>('pronunciation.json')) {
    unique('發音課 ' + l.id + ' 的說明', l.explain)
    unique('發音課 ' + l.id + ' 的配對', (l.pairs ?? []).map(([a, b]) => a + b))
    unique('發音課 ' + l.id + ' 的字', (l.items ?? []).map(i => l.kind === 'chunks' ? i.text : (i.label ?? '') + i.text))
    l.quiz?.forEach((q, i) => unique(`發音課 ${l.id} 聽辨 ${i + 1} 的比較`, q.compare ?? []))
  }

  // ClinicalCase, GeptSpeaking, Speaking's cue cards, ExamMap, WordParts, NursingListen, UnitPack.
  for (const c of data<{ id: string; steps: { kind: string; options: string[] }[]; sources?: { url: string }[] }[]>('scenarios.json')) {
    unique('臨床情境 ' + c.id + ' 的步驟', c.steps.map(s => s.kind))
    c.steps.forEach((s, i) => unique(`臨床情境 ${c.id} 第 ${i + 1} 步的選項`, s.options))
    unique('臨床情境 ' + c.id + ' 的來源', (c.sources ?? []).map(s => s.url))
  }
  const gept = data<{ elementary: { id: string; repeat: string[]; readSentences: string[]; readPassage: string; questions: string[] }[]
    intermediate: { id: string; passages: string[]; questions: string[] }[] }>('gept-speaking.json')
  for (const s of gept.elementary) {
    unique('英檢口說 ' + s.id + ' 朗讀的句子', s.readSentences)
    unique('英檢口說 ' + s.id + ' 朗讀的兩段', [s.readSentences.join(' '), s.readPassage])
    unique('英檢口說 ' + s.id + ' 的問題', s.questions)
  }
  for (const s of gept.intermediate) { unique('英檢口說 ' + s.id + ' 朗讀的兩段', s.passages); unique('英檢口說 ' + s.id + ' 的問題', s.questions) }
  for (const c of data<{ id: string; bullets: string[] }[]>('cue-cards.json')) unique('題目卡 ' + c.id, c.bullets)
  for (const s of data<{ subjects: { id: string; outline: string[]; words: { en: string }[] }[] }>('exam-subjects.json').subjects) {
    unique('國考科目 ' + s.id + ' 的大綱', s.outline); unique('國考科目 ' + s.id + ' 的單字', s.words.map(w => w.en))
  }
  for (const p of data<{ id: string; examples: { en: string }[] }[]>('word-parts.json')) unique('字根字首 ' + p.id + ' 的例字', p.examples.map(e => e.en))
  for (const l of data<{ id: string; words: { en: string }[] }[]>('nursing-listening.json')) unique('護理聽力 ' + l.id + ' 的單字', l.words.map(w => w.en))
  for (const b of data<{ unit: number; chunks: { en: string }[] }[]>('bridge.json')) unique('橋接單元 ' + b.unit + ' 的片語', b.chunks.map(c => c.en))

  // ExamPassageView: question numbers and the word notes of one passage.
  for (const file of ['exam-reading-a1.json', 'exam-reading-a2.json', 'exam-reading-b1.json', 'exam-reading-b2.json'])
    for (const p of data<{ id: string; qs: { n: number }[]; gloss?: { en: string }[] }[]>(file)) {
      unique('歷屆考題 ' + p.id + ' 的題號', p.qs.map(q => q.n))
      unique('歷屆考題 ' + p.id + ' 的單字附註', (p.gloss ?? []).map(g => g.en))
    }
  // DailyWord: the spellings of one meaning of a merged word (two meanings may share a spelling; they are told apart by place).
  for (const word of data<{ en: string; forms?: { forms: string[] }[] }[]>('levels.json'))
    word.forms?.forEach((group, i) => unique(`單字 ${word.en} 第 ${i + 1} 個意思的拼法`, group.forms))
  assert.deepEqual(repeated, [], '同一個清單裡重複的項目會讓畫面多一個或少一個：\n' + repeated.join('\n'))
})
