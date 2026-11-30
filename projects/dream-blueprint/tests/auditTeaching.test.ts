import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import writing from '../src/data/writing.json' with { type: 'json' }
import fixture from './fixtures/audit-teaching.json' with { type: 'json' }
import { countLabel, lengthLine, wordCount, type WriteStage } from '../src/lib/writing.ts'
import { checkDrill } from '../src/lib/grammar.ts'
import type { ChapterContent } from '../src/lib/grammarBook.ts'
import { matchesReference } from '../src/lib/evidence.ts'

/**
 * 2026-11-28 的逐題審查報告裡有 312 組「教學建議」：範文沒有示範到題目要的重點、規則講得太寬或太窄、練習分布不平均。
 * 這裡看著照建議改過的地方：`fixtures/audit-teaching.json` 記下每一處改成什麼（報告的組號、題號、放進去的那段字），
 * 之後有人改教材時不小心改回去，這裡會說是哪一組。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const raw = (file: string) => readFileSync(path.join(root, 'src/data', file), 'utf8')
const escaped = (text: string) => JSON.stringify(text).slice(1, -1)
const stages = writing.stages as unknown as WriteStage[]
const by = (id: string) => stages.find(s => s.id === id)!
type Section = { items: [string, string, string][]; anywhere: [string, string][]; gone: [string, string][] }

test('審查的教學建議・寫作階梯（W013–W235）：照建議改的字句都還在，換掉的說法沒有回來', () => {
  const f = fixture.writing as unknown as Section
  const tasks = new Map(stages.flatMap(s => s.tasks).map(t => [t.id, t]))
  const text = raw('writing.json')
  assert.ok(f.items.length >= 200 && f.anywhere.length >= 20)
  for (const [group, id, put] of f.items) {
    const t = tasks.get(id)
    assert.ok(t, group + '：找不到 ' + id)
    assert.ok([t.prompt, t.zh, t.sample].some(s => s.includes(put)), group + ' ' + id + ' 少了：' + put)
  }
  for (const [group, put] of f.anywhere) assert.ok(text.includes(escaped(put)), group + ' 少了：' + put)
  for (const [group, old] of f.gone) assert.ok(!text.includes(escaped(old)), group + ' 舊的說法又出現：' + old)
  // W013：第三人稱單數不是「一個人」（I、you 也是一個人，動詞不變）。
  assert.doesNotMatch(text, /一個人當主詞|搭配一個人或事物/)
  // W170：流程圖的範文只寫圖上有的，不替它加條件、理由和用途。
  const sample = (id: string) => tasks.get(id)!.sample
  assert.doesNotMatch(sample('t1-111'), /when a ward requests/)
  assert.doesNotMatch(sample('t1-114'), /ready to be sold/)
  assert.doesNotMatch(sample('t1-115'), /Straight afterwards/)
  assert.doesNotMatch(sample('t1-118'), /if the doctor thinks/)
  assert.doesNotMatch(sample('t1-119'), /made of different materials/)
  assert.doesNotMatch(sample('t1-120'), /ready to be sold|stops the change/)
})

test('審查 W147、W148・⑩ 數字題：每張圖有自己的一組數字；頭尾一樣的圖，總覽會說中間怎麼變', () => {
  const tasks = by('numbers').tasks
  const series = tasks.map(t => (t.chart as { points: { value: number }[] }).points.map(p => p.value))
  assert.equal(new Set(series.map(v => v.join(','))).size, tasks.length, '還有兩題共用同一組數字')
  let same = 0
  for (const [i, t] of tasks.entries()) {
    assert.doesNotMatch(t.sample, /the middle months had different figures/, t.id)
    const v = series[i]
    // Every figure the sample quotes is on the chart or is a difference between two of its figures.
    const allowed = new Set([...v, ...v.flatMap(a => v.map(b => Math.abs(a - b)))])
    for (const n of t.sample.match(/\d+/g) ?? []) assert.ok(allowed.has(Number(n)), t.id + ' 範文裡的 ' + n + ' 不是圖上的數字，也不是兩個數字的差')
    if (v[0] !== v.at(-1) || !/^Describe this fictional chart/.test(t.prompt)) continue
    same++
    const overall = t.sample.split(/(?<=[.?!])\s+/).find(s => s.startsWith('Overall'))!
    assert.match(overall, /began and ended at \d+ .+, but (?:it (?:rose|fell) in between and reached a (?:peak|low) of \d+|in between it (?:rose|fell) to \d+)/, t.id + '：' + overall)
    assert.ok(overall.includes(String(Math.max(...v))) || overall.includes(String(Math.min(...v))), t.id + ' 的總覽沒有講到中間的高點或低點')
  }
  assert.equal(same, 24)
})

test('審查 W166–W169・⑪ Task 1 的 98 篇圖表範文：引言換句構，細節照圖的特徵分組，數字都算得出來', () => {
  const tasks = by('task1').tasks.filter(t => /^t1-\d+$/.test(t.id) && t.chart && 'points' in t.chart)
  assert.equal(tasks.length, 98)
  for (const t of tasks) {
    const points = (t.chart as { points: { label: string; value: number }[] }).points
    const v = points.map(p => p.value)
    const paras = t.sample.split('\n\n')
    assert.equal(paras.length, 4, t.id + ' 四段：引言、總覽、兩段細節')
    assert.ok(wordCount(t.sample) >= t.min, t.id)
    // The introduction is rebuilt, not the task's own sentence with shows → presents.
    const opening = t.prompt.split('. ')[0]
    assert.notEqual(paras[0].replace(/\.$/, ''), opening.replace(' shows ', ' presents '), t.id)
    assert.doesNotMatch(paras[0], /^The chart (?:shows|presents) the number of/, t.id)
    assert.match(paras[0], /the number of /, t.id + ' 引言保留題目的主題')
    assert.match(paras[1], /^Overall, /, t.id)
    // No fixed halves any more (the first three points, then the last three, whatever the chart looks like).
    assert.doesNotMatch(t.sample, /It allows a comparison of the reported counts|Looking first at Centres A, B and C|The second half of the chart began with|Comparing the first and third months directly/, t.id)
    // Every figure in the two detail paragraphs is on the chart or worked out from it.
    const total = v.reduce((a, b) => a + b, 0)
    const ranked = [...v].sort((a, b) => b - a)
    const top = ranked.map((_, k) => ranked.slice(0, k + 1).reduce((a, b) => a + b, 0))
    const allowed = new Set<number>([...v, ...v.flatMap(a => v.map(b => Math.abs(a - b))), total, v[0] * 3, 6,
      v.slice(0, 3).reduce((a, b) => a + b, 0), v.slice(3).reduce((a, b) => a + b, 0), ...top, ...top.map(s => Math.round(100 * s / total)), Math.round(total / 6 * 10) / 10])
    for (const n of paras.slice(2).join(' ').match(/\d+(?:\.\d+)?/g) ?? []) assert.ok(allowed.has(Number(n)), t.id + ' 細節裡的 ' + n + ' 對不到圖上的資料')
    // A chart with one figure everywhere says so once instead of repeating it six times.
    if (new Set(v).size === 1) assert.ok((paras[2].match(new RegExp('\\b' + v[0] + '\\b', 'g')) ?? []).length === 1, t.id + ' 六個數字都一樣時，那個數字在細節第一段只講一次')
  }
})

test('審查 W058：寫作頁的字數單位寫明是「個英文單字」，不會被看成 20 個字母', () => {
  assert.equal(countLabel(3, 20), '3 / 20 個英文單字')
  assert.equal(wordCount("I don't like well-known songs."), 5)
  assert.match(lengthLine(22, 20), /^✓ 字數夠了（至少 20 個英文單字，現在 22 個）$/)
  assert.match(lengthLine(12, 20), /^還差 8 個英文單字：這題至少 20 個（現在 12 個）。/)
})

test('審查的教學建議・每日文法（D006–D237）：課文、解析、提示和參考答案照建議改的地方都還在', () => {
  const f = fixture.daily as unknown as Record<string, [string, string][]>
  for (const name of ['grammar', 'lessons', 'curriculum']) {
    const text = raw(name + '.json')
    assert.ok(f[name].length >= 40, name)
    for (const [group, put] of f[name]) assert.ok(text.includes(escaped(put)), group + '（' + name + '）少了：' + put)
    for (const [group, old] of f[name + ' gone']) assert.ok(!text.includes(escaped(old)), group + '（' + name + '）舊的說法又出現：' + old)
  }
  // The answer that names the older or younger sibling (or uses the unit's own pattern) leads its list.
  const lists: string[][] = []
  const walk = (node: unknown) => {
    if (Array.isArray(node)) { if (node.length && node.every(x => typeof x === 'string')) lists.push(node as string[]); else node.forEach(walk) }
    else if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>
      if (typeof o.en === 'string' && Array.isArray(o.alt)) lists.push([o.en, ...(o.alt as string[])])
      Object.values(o).forEach(walk)
    }
  }
  for (const name of ['lessons', 'curriculum']) {
    lists.length = 0
    walk(JSON.parse(raw(name + '.json')))
    for (const [group, first] of f[name + ' first']) {
      const holding = lists.filter(l => l.includes(first) && l.length > 1)
      assert.ok(holding.length > 0, group + ' 找不到：' + first)
      for (const l of holding) assert.ok(l[0] === first || !l.slice(1).includes(first), group + '：' + first + ' 要排在第一個，現在是 ' + l[0])
    }
  }
})

test('審查的教學建議・完整文法（B005–B143）：重點、常見錯誤和小練習照建議改的地方都還在', () => {
  const f = fixture.book as unknown as Record<string, [string, string][]>
  let put = 0
  for (let n = 1; n <= 11; n++) {
    const name = 'ch' + String(n).padStart(2, '0')
    const text = raw('grammar-book/' + name + '.json')
    for (const [group, wording] of f[name]) { assert.ok(text.includes(escaped(wording)), group + '（' + name + '）少了：' + wording); put++ }
    for (const [group, old] of f[name + ' gone'] ?? []) assert.ok(!text.includes(escaped(old)), group + '（' + name + '）舊的說法又出現：' + old)
  }
  assert.ok(put >= 140, '完整文法記下的改動有 ' + put + ' 處')
  const section = (file: string, id: string) => (JSON.parse(raw('grammar-book/' + file + '.json')) as ChapterContent)[id]
  // B127: besides can also mean "except" (no one besides …), so it no longer stands as a wrong option next to except.
  const ken = section('ch10', '10-9').drills[0]
  assert.ok(ken.k === 'choose' && ken.options[ken.answer] === 'except' && !ken.options.includes('besides'), 'B127：考 except 的那題，選項不放 besides')
  // B128: with the preposition left at the end, who, whom, that or nothing are all right.
  const spoke = section('ch10', '10-16').drills[2]
  for (const answer of ['The person to whom I spoke was very kind.', 'The person who I spoke to was very kind.', 'The person I spoke to was very kind.']) {
    assert.ok(checkDrill(spoke, answer), 'B128：' + answer)
  }
  assert.equal(checkDrill(spoke, 'The person to who I spoke was very kind.'), false, 'B128：to who 還是錯的')
  // B143: "Although being tired" cannot be ruled out for certain, so the drill asks what follows despite.
  const tired = section('ch11', '11-12').drills[1]
  assert.ok(tired.k === 'choose' && tired.q === 'Despite ___ tired, she finished the report.' && tired.options[tired.answer] === 'being', 'B143：考 despite 後面接什麼')
})

test('審查的教學建議・相關句型（A006–A028）：中翻英、起步句型和主題課的提示、解析照建議改的地方都還在', () => {
  const f = fixture.related as unknown as Record<string, [string, string][]>
  let put = 0
  for (const name of ['sentences', 'starters', 'topics']) {
    const text = raw(name + '.json')
    for (const [group, wording] of f[name]) { assert.ok(text.includes(escaped(wording)), group + '（' + name + '）少了：' + wording); put++ }
    for (const [group, old] of f[name + ' gone'] ?? []) assert.ok(!text.includes(escaped(old)), group + '（' + name + '）舊的說法又出現：' + old)
  }
  assert.ok(put >= 30, '相關句型記下的改動有 ' + put + ' 處')
  // The lesson teaches "a black tea, two teas", its grammar label is "a cup of", and the Chinese has no tense:
  // these ways of saying it count as right too.
  const references = new Map<string, string[]>()
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk)
    else if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>
      if (typeof o.id === 'string' && Array.isArray(o.reference)) references.set(o.id, o.reference as string[])
      Object.values(o).forEach(walk)
    }
  }
  walk(JSON.parse(raw('topics.json')))
  for (const [id, answer] of [['t4-p1', 'Can I have a large cup of milk tea, please?'], ['t4-r1', "I'd like a bowl of white rice and a hot tea."], ['t7-r1', 'That movie is so funny.']] as const) {
    assert.ok(matchesReference(answer, references.get(id) ?? []), id + '：' + answer)
  }
})
