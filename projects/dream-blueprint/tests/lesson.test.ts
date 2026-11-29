import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { lessonFinished, markLessonStep, promptFor, readLessonRecord, variationsFor, type Lesson } from '../src/lib/lesson.ts'
import { matchesReference } from '../src/lib/evidence.ts'

const lessons = JSON.parse(readFileSync(new URL('../src/data/lessons.json', import.meta.url), 'utf8')) as Lesson[]
const curriculum = JSON.parse(readFileSync(new URL('../src/data/curriculum.json', import.meta.url), 'utf8'))

test('每個單元（47 個主線＋B1→B2 橋接）都有今天這一堂的內容：目標、對話、兩題聽力、十句換個說法、每天一題開放題', () => {
  assert.equal(lessons.length, curriculum.units.length)
  assert.ok(lessons.length >= 53, '47 個主線單元加上至少 6 個橋接單元')
  for (const l of lessons) {
    const unit = curriculum.units.find((u: { id: number }) => u.id === l.unit)
    assert.equal(unit.cando, l.cando, '單元 ' + l.unit + ' 的目標要和課表一致')
    assert.ok(l.dialogue.length >= 4 && l.dialogue.every(d => d.en && d.zh && d.who), '單元 ' + l.unit + ' 對話')
    assert.equal(l.questions.length, 2)
    for (const q of l.questions) assert.ok(q.options.length === 3 && q.answer >= 0 && q.answer < 3, '單元 ' + l.unit + ' 題目')
    assert.equal(l.variations.length, 10, '單元 ' + l.unit + '：第 1–5 天每天兩句')
    assert.equal(l.prompts.length, 5, '單元 ' + l.unit + '：第 1–5 天每天一題')
    for (const p of l.prompts) assert.ok(p.en && p.zh && p.sample, '單元 ' + l.unit + ' 開放題')
  }
  assert.ok(lessons[43].prompts[0].chart?.points.length, '第 44 課（描述數字的變化）要有圖表題')
  assert.deepEqual(lessons[44].prompts[0].scaffold?.length, 4, '第 45 課（表達意見）要有意見＋理由＋例子＋結論的骨架')
})
test('一堂課的步驟會記下來；換天或換課就重新開始', () => {
  let notes = markLessonStep({}, '2026-11-21', 1, 1, 'listen')
  notes = markLessonStep(notes, '2026-11-21', 1, 1, 'pattern')
  notes = markLessonStep(notes, '2026-11-21', 1, 1, 'pattern')
  assert.deepEqual(readLessonRecord(notes, '2026-11-21')?.steps, ['listen', 'pattern'])
  assert.equal(lessonFinished(notes, '2026-11-21'), false)
  notes = markLessonStep(notes, '2026-11-21', 1, 1, 'done', { corrected: true })
  assert.equal(lessonFinished(notes, '2026-11-21'), true)
  notes = markLessonStep(notes, '2026-11-21', 1, 2, 'listen')
  assert.deepEqual(readLessonRecord(notes, '2026-11-21')?.steps, ['listen'])
  // 第 1 天是前兩句，第 2 天接下來兩句……一週五天十句，不會重複。
  assert.deepEqual(variationsFor(lessons[0], 1), lessons[0].variations.slice(0, 2))
  assert.deepEqual(variationsFor(lessons[0], 2), lessons[0].variations.slice(2, 4))
  assert.deepEqual(variationsFor(lessons[0], 5), lessons[0].variations.slice(8, 10))
  assert.equal(new Set([1, 2, 3, 4, 5].flatMap(d => variationsFor(lessons[0], d))).size, 10)
  assert.equal(promptFor(lessons[0], 1), lessons[0].prompts[0])
  assert.equal(promptFor(lessons[0], 4), lessons[0].prompts[3])
})

test('換個說法：一個單元的十句都不一樣，也不跟這單元的每日句、小關卡、備用句重複；表達題每天不同', () => {
  const zh = (t: string) => t.replace(/[，。？！、\s]/g, '')
  for (const l of lessons) {
    const unit = curriculum.units.find((u: { id: number }) => u.id === l.unit)
    const taken = [...unit.days, ...unit.checkpoint, ...unit.backup] as { zh: string; reference: string[] }[]
    assert.equal(new Set(l.variations.map(v => zh(v.zh))).size, 10, '單元 ' + l.unit + ' 中文重複')
    assert.equal(new Set(l.variations.map(v => v.en.toLowerCase())).size, 10, '單元 ' + l.unit + ' 英文重複')
    for (const v of l.variations) {
      assert.ok(!taken.some(s => zh(s.zh) === zh(v.zh)), '單元 ' + l.unit + '「' + v.zh + '」已經是這單元的句子')
      assert.ok(!taken.some(s => [v.en, ...(v.alt ?? [])].some(a => matchesReference(a, s.reference))), '單元 ' + l.unit + ' ' + v.en + ' 已經是這單元的答案')
      assert.ok(/[.?!]$/.test(v.en), v.en)
      for (const a of v.alt ?? []) assert.ok(matchesReference(a, [v.en, ...(v.alt ?? [])]), a)
    }
    assert.equal(new Set(l.prompts.map(p => p.en)).size, 5, '單元 ' + l.unit + ' 表達題重複')
  }
})

test('Emma 的課堂模式：用今天上過的那一課，帶最近的錯句', async () => {
  const { emmaLesson, emmaLessonInstructions } = await import('../src/lib/emmaLesson.ts')
  const notes = {
    'lesson.2026-11-21': JSON.stringify({ unit: 1, day: 1, steps: ['done'] }),
    'say.say-a1': JSON.stringify({ zh: '舊的', en: 'Old one.' }),
    'say.say-b2': JSON.stringify({ zh: '新的', en: 'I am at home.', wrong: 'I at home' }),
  }
  const l = emmaLesson({ notes, curriculum: { unit: 1, day: 2 } }, '2026-11-21')
  assert.deepEqual([l?.unit, l?.day], [1, 1])
  assert.equal(l?.mistakes[0], '"I at home" → "I am at home."')
  assert.match(emmaLessonInstructions(l!, 'Introduce yourself.'), /fix at most one or two things/)
  const noLesson = emmaLesson({ notes: {}, curriculum: { unit: 3, day: 4 } }, '2026-11-21')
  assert.deepEqual([noLesson?.unit, noLesson?.day], [3, 4])
})

test('單字意思現代化：常見字不再出現奇怪的舊義', () => {
  const levels = JSON.parse(readFileSync(new URL('../src/data/levels.json', import.meta.url), 'utf8')) as { en: string; zh: string }[]
  const zh = (en: string) => levels.find(w => w.en === en)?.zh
  assert.equal(zh('apple'), '蘋果')
  assert.equal(zh('commute'), '通勤')
  assert.match(zh('monitor') ?? '', /監測/)
  assert.match(zh('appoint(ment)') ?? '', /預約/)
  assert.equal(zh('exercise'), '運動、練習')
  assert.ok(!levels.some(w => /傢伙/.test(w.zh) && w.en === 'apple'))
})

test('單字四種能力：分開記錄，拼字接受 / 和 () 的寫法', async () => {
  const { markSkill, readSkills, skillSummary, spellingMatches, orderForSkill } = await import('../src/lib/wordSkills.ts')
  let notes = markSkill({}, 'nurse', 'read', '2026-11-21')
  notes = markSkill(notes, 'nurse', 'listen', '2026-11-21')
  notes = markSkill(notes, 'cough', 'read', '2026-11-21')
  assert.deepEqual(readSkills(notes, 'nurse'), { read: '2026-11-21', listen: '2026-11-21' })
  assert.deepEqual(skillSummary(notes, ['nurse', 'cough', 'fever']), { read: 2, listen: 1, say: 0, write: 0 })
  // 說出還沒有錄音核對：按「我說對了」記成自評（sayself），不是確認過的 say；舊的 say 也算自評。
  const said = markSkill(notes, 'fever', 'say', '2026-11-22')
  assert.deepEqual(readSkills(said, 'fever'), { sayself: '2026-11-22' })
  assert.equal(skillSummary(said, ['fever']).say, 1)
  assert.equal(skillSummary({ 'skill.cough': JSON.stringify({ say: '2026-11-01' }) }, ['cough']).say, 1)
  assert.deepEqual(orderForSkill(['nurse', 'cough'], w => w, notes, 'listen'), ['cough', 'nurse'])
  assert.ok(spellingMatches(' Actress ', 'actor/actress'))
  assert.ok(spellingMatches('agreement', 'agree(ment)') && spellingMatches('agree', 'agree(ment)'))
  assert.ok(!spellingMatches('agre', 'agree(ment)'))
})

test('臨床情境：四步、記錄錯的原因，錯過的之後再出現', async () => {
  const { nextScenario, saveCase, causeSummary, readCase } = await import('../src/lib/scenarios.ts')
  const all = JSON.parse(readFileSync(new URL('../src/data/scenarios.json', import.meta.url), 'utf8'))
  assert.ok(all.length >= 8)
  for (const c of all) assert.deepEqual(c.steps.map((s: { kind: string }) => s.kind), ['cues', 'problem', 'action', 'evaluate'])
  let notes: Record<string, string> = {}
  assert.equal(nextScenario(all, notes).id, all[0].id)
  notes = saveCase(notes, all[0].id, '2026-11-20', [{ kind: 'cues', correct: false, cause: '看不懂英文' }, { kind: 'problem', correct: true }], true)
  assert.equal(nextScenario(all, notes).id, all[1].id)
  for (const c of all.slice(1)) notes = saveCase(notes, c.id, '2026-11-21', [{ kind: 'cues', correct: true }], false)
  assert.equal(nextScenario(all, notes).id, all[0].id, '全做過以後，先回到答錯的')
  assert.equal(readCase(notes, all[0].id)?.usedZh, true)
  assert.deepEqual(causeSummary(all, notes).count, { '看不懂英文': 1 })
})

test('上到一半的課：關掉再開、隔天回來都接得回原本的步驟', async () => {
  const { updateLesson, activeLesson, resumeTarget, resumePhase, moveLesson, lessonKey, activeKey, sentenceFrame } = await import('../src/lib/lesson.ts')
  let notes = updateLesson({}, '2026-11-21', 1, 2, { phase: 'write', hints: { 'u1-d2': { h: 3, r: true } } }, 'listen')
  // The pointer names the day and which lesson of it (two lessons on one day stay apart).
  assert.ok(notes[activeKey].startsWith('2026-11-21'), notes[activeKey])
  assert.equal(activeLesson(notes)?.date, '2026-11-21')
  assert.equal(resumePhase(activeLesson(notes)!.rec), 'write')
  // Core not saved: continues only while the curriculum still points at it.
  assert.ok(resumeTarget(notes, { unit: 1, day: 2 }, '2026-11-22'))
  assert.equal(resumeTarget(notes, { unit: 1, day: 3 }, '2026-11-22'), null)
  // Core saved: same day continues at 表達; later only when asked.
  notes = updateLesson(notes, '2026-11-21', 1, 2, { phase: 'express' }, 'pattern')
  assert.equal(resumePhase(activeLesson(notes)!.rec), 'express')
  assert.ok(resumeTarget(notes, { unit: 1, day: 3 }, '2026-11-21'))
  assert.equal(resumeTarget(notes, { unit: 1, day: 3 }, '2026-11-22'), null)
  assert.ok(resumeTarget(notes, { unit: 1, day: 3 }, '2026-11-22', true))
  const moved = moveLesson(notes, '2026-11-21', '2026-11-22')
  assert.equal(moved.date, '2026-11-22')
  assert.ok(moved.notes[lessonKey('2026-11-22')] && !moved.notes[lessonKey('2026-11-21')])
  assert.equal(JSON.parse(moved.notes[lessonKey('2026-11-22')]).hints['u1-d2'].h, 3, '提示紀錄跟著走，不會變回沒看過')
  const done = updateLesson(moved.notes, '2026-11-22', 1, 2, {}, 'done')
  assert.equal(done[activeKey], undefined)
  assert.equal(sentenceFrame('I am a nursing student.'), 'I a_ a n______ s______.')
})

test('「句架」提示給的是第一個真的句子：Mr.、a.m. 不算句子結束，開頭的招呼語跳過', async () => {
  const { frameSentence, sentenceFrame } = await import('../src/lib/lesson.ts')
  // A title or a time is not the end of the sentence (the hint used to show only 「M_.」).
  assert.equal(frameSentence('Mr. Lin was in pain last night. He was awake at two.'), 'Mr. Lin was in pain last night.')
  assert.equal(sentenceFrame(frameSentence('Mr. Lin was in pain last night. He was awake at two.')), 'M_. L__ w__ i_ p___ l___ n____.')
  assert.equal(frameSentence('At 3 a.m., Mrs. Chen fell in the bathroom due to dizziness. The fall caused a small cut.'),
    'At 3 a.m., Mrs. Chen fell in the bathroom due to dizziness.')
  assert.equal(frameSentence('I get up at 7 a.m. Then I go to school.'), 'I get up at 7 a.m.', 'a time at the end of a sentence still ends it')
  assert.equal(frameSentence("At 6 a.m., Mr. Lin's temperature was 38.9 degrees. It dropped to 37.4 degrees."),
    "At 6 a.m., Mr. Lin's temperature was 38.9 degrees.", 'the point inside a number is not a full stop')
  // A greeting or a two-word opener says nothing about how to write the message (the hint used to show only 「H_!」).
  assert.equal(frameSentence("Hi! I usually get up at six thirty on weekdays, and I go to bed at eleven. Thank you!"),
    'I usually get up at six thirty on weekdays, and I go to bed at eleven.')
  assert.equal(frameSentence("Hi everyone! I'm Xuanye. I'm from Taichung, and I'm a second-year nursing student."),
    "I'm from Taichung, and I'm a second-year nursing student.")
  assert.equal(frameSentence('Hi, Ms. Chen. I came down with a cold, so I need to take a day off today.'),
    'I came down with a cold, so I need to take a day off today.')
  // Short sentences that are the answer itself stay.
  assert.equal(frameSentence('Are you cold? Are you hungry? Is your room quiet?'), 'Are you cold?')
  assert.equal(frameSentence('Hello, I\'m looking for a quiet room with a desk and a closet. I want to move in next month.'),
    "Hello, I'm looking for a quiet room with a desk and a closet.")
  // Nothing longer to show: the first sentence, or the whole text when it has no full stop.
  assert.equal(frameSentence('Hi! Thanks!'), 'Hi!')
  assert.equal(frameSentence('  a cup of tea  '), 'a cup of tea')
  assert.equal(frameSentence(''), '')
})

test('每一題「句架」提示都有東西可看：課文和生活主題的範例都給得出三個字以上的句子', async () => {
  const { frameSentence } = await import('../src/lib/lesson.ts')
  const topics = JSON.parse(readFileSync(new URL('../src/data/topics.json', import.meta.url), 'utf8')) as { id: string; write: { sample: string } }[]
  const samples = [
    ...lessons.flatMap(l => l.prompts.map(p => ['單元 ' + l.unit, p.sample] as const)),
    ...topics.map(t => ['生活主題 ' + t.id, t.write.sample] as const),
  ]
  assert.ok(samples.length > 250)
  const thin = samples.filter(([, sample]) => (frameSentence(sample).match(/[A-Za-z][A-Za-z']*/g) ?? []).length < 3)
  assert.deepEqual(thin, [], '這些範例的句架只剩一兩個字')
})

test('學對記對：多堂沒做完都找得到、提示不會忘、重送不等於改好', async () => {
  const { updateLesson, pendingLessons, resumeTarget, moveLesson, readHints, writeHint, issuesFixed, lessonKey } = await import('../src/lib/lesson.ts')
  // Two earlier lessons with 表達 left; a third lesson started today moves the active pointer.
  let notes = updateLesson({}, '2026-11-18', 3, 1, {}, 'pattern')
  notes = updateLesson(notes, '2026-11-19', 3, 2, {}, 'pattern')
  notes = updateLesson(notes, '2026-11-21', 3, 3, {}, 'listen')
  notes = { ...notes, 'lesson.heard.3': '{"day":"2026-11-21"}', 'lesson.active': '2026-11-21' }
  assert.deepEqual(pendingLessons(notes).map(p => p.date), ['2026-11-19', '2026-11-18'])
  assert.equal(resumeTarget(notes, { unit: 3, day: 3 }, '2026-11-21', true, '2026-11-18')?.rec.day, 1)
  // Today already has its own lesson, so the old one is not copied over it.
  const kept = moveLesson(notes, '2026-11-18', '2026-11-21')
  assert.equal(kept.date, '2026-11-18')
  assert.equal(JSON.parse(kept.notes[lessonKey('2026-11-21')]).day, 3)
  // Hints outside the guided lesson.
  let n2 = writeHint({}, '2026-11-21', 'u3-c1', { h: 2, r: true })
  n2 = writeHint(n2, '2026-11-21', 'u3-c2', { h: 1, r: false })
  assert.equal(readHints(n2, '2026-11-21')['u3-c1'].h, 2)
  assert.deepEqual(readHints({ 'hints.2026-11-21': 'oops' }, '2026-11-21'), {})
  // Retried vs fixed.
  const prev = { verdict: 'small' as const, corrected: '', fixes: [{ wrong: 'go', right: 'went', why: '' }, { wrong: 'a', right: 'an', why: '' }] }
  assert.equal(issuesFixed({ verdict: 'small', corrected: '', fixes: [{ wrong: 'x', right: 'y', why: '' }], resolved: [0], still: [1] }, prev), false)
  assert.equal(issuesFixed({ verdict: 'small', corrected: '', fixes: [{ wrong: 'x', right: 'y', why: '' }], resolved: [0, 1], still: [] }, prev), true)
  assert.equal(issuesFixed({ verdict: 'good', corrected: '', fixes: [] }, prev), true)
  assert.equal(issuesFixed({ verdict: 'small', corrected: '', fixes: [{ wrong: 'x', right: 'y', why: '' }] }, prev), false, '沒有逐項判斷就不算改好')
})

test('護理英文清單只算護理題，或做完一個情境', async () => {
  const { answeredOn } = await import('../src/lib/quiz.ts')
  const { casesFinishedOn } = await import('../src/lib/scenarios.ts')
  const rec = (day: string) => JSON.stringify({ day, picked: 0, correct: true, tries: 1, misses: 0 })
  const notes = { 'quiz.ans.q-001': rec('2026-11-21'), 'quiz.ans.n-1': rec('2026-11-21'), 'quiz.ans.n-2': rec('2026-11-20'),
    'case.c1': JSON.stringify({ day: '2026-11-21', results: [1, 2, 3, 4].map(() => ({ kind: 'cues', correct: true })), tries: 1 }),
    'case.c2': JSON.stringify({ day: '2026-11-21', results: [{ kind: 'cues', correct: true }], tries: 1 }) }
  assert.equal(answeredOn(notes, '2026-11-21'), 2)
  assert.equal(answeredOn(notes, '2026-11-21', new Set(['n-1', 'n-2'])), 1)
  assert.equal(casesFinishedOn(notes, '2026-11-21'), 1)
})

test('Claude 跟著現在的題目；中文拆解的格式不對就不用', async () => {
  const { taskPrompt } = await import('../src/lib/taskContext.ts')
  const { parseDiagnosis } = await import('../src/lib/diagnosis.ts')
  assert.equal(taskPrompt(null), '')
  const p = taskPrompt({ label: '中翻英：我很累。', detail: '參考答案：I am tired.', draft: 'I tired' })
  assert.ok(p.includes('中翻英：我很累。') && p.includes('「I tired」') && p.includes('不要直接給整句答案'))
  assert.ok(taskPrompt({ label: 'x', detail: 'y', draft: '  ' }).includes('還沒開始寫'))
  const ok = parseDiagnosis('好的 {"questionZh":"護理師應該先做什麼？","optionsZh":["讓他睡","測血糖","給胰島素"],"words":[{"en":"first","zh":"首先"},{"en":3}],"why":["a","b","c"]}', 3)
  assert.equal(ok?.optionsZh[1], '測血糖')
  assert.equal(ok?.words.length, 1)
  assert.equal(parseDiagnosis('{"questionZh":"x","optionsZh":["a"]}', 3), null, '選項數量要對得上')
  assert.equal(parseDiagnosis('not json', 3), null)
})

test('閱讀和寫作：建議程度、過關條件、批改格式', async () => {
  const { suggestedLevel, nextReading, saveRead, readSummary, passed } = await import('../src/lib/reading.ts')
  const { default: reading } = await import('../src/data/reading.json', { with: { type: 'json' } })
  const all = reading as Parameters<typeof suggestedLevel>[0]
  for (const p of all) for (const q of p.qs) {
    assert.ok(q.answer >= 0 && q.answer < q.options.length, p.id)
    if (q.evidence) assert.ok(p.paras.join(' ').includes(q.evidence), p.id + ' 證據要在文章裡')
  }
  let notes: Record<string, string> = {}
  const first = { level: 'A1', band: 'easy' } as const
  assert.deepEqual(suggestedLevel(all, notes), first)
  const a1 = all.filter(p => p.level === first.level && p.band === first.band)
  for (const p of a1.slice(0, 3)) notes = saveRead(notes, p.id, { day: '2026-11-21', picks: p.qs.map(q => q.answer), correct: p.qs.length, total: p.qs.length })
  assert.deepEqual(suggestedLevel(all, notes), first, '篇數多的小級，過關三篇還不往上')
  assert.equal(nextReading(all, first, notes)?.id, a1[3].id, '先讀同一小級裡沒讀過的')
  let many = notes
  const { levelTarget } = await import('../src/lib/reading.ts')
  for (const p of a1.slice(0, levelTarget(a1.length))) many = saveRead(many, p.id, { day: '2026-11-21', picks: p.qs.map(q => q.answer), correct: p.qs.length, total: p.qs.length })
  assert.deepEqual(suggestedLevel(all, many), { level: 'A1', band: 'mid' }, '簡單過關八成才建議中等')
  assert.deepEqual([1, 4, 5, 8, 15].map(levelTarget), [1, 3, 3, 7, 12], '五篇以下的級別維持三篇')
  notes = saveRead(notes, a1[3].id, { day: '2026-11-21', picks: [9, 9, 9, 9], correct: 0, total: 4, causes: { 0: '單字不認得' }, zh: true })
  assert.equal(passed({ day: '', picks: [], correct: 4, total: 4, zh: true, tries: 1 }), false, '看過中文不算過關')
  assert.equal(readSummary(all, notes).topCause, '單字不認得')
  const { parseGrade, rubricFor, scoredParts, checksFor, sentenceParts, scoreOf, wordCount, taskDone, suggestedStage, readWrite, selfChecked } = await import('../src/lib/writing.ts')
  assert.equal(wordCount("I'm a nurse. It's 3 o'clock."), 6)
  // 範文要示範怎麼達標：每一篇都至少到題目要求的字數，Task 2 也有範文。
  const { default: w } = await import('../src/data/writing.json', { with: { type: 'json' } })
  for (const st of w.stages) for (const t of st.tasks) assert.ok(wordCount(t.sample) >= t.min, t.id + ' 範文 ' + wordCount(t.sample) + ' 字，少於 ' + t.min)
  // 每一階都照官方評分表：句子＝全民英檢初級單句寫作、一段＝初級段落寫作、多段和橋接＝中級英文作文、Task 1／2＝IELTS。
  const ws = w.stages as Parameters<typeof suggestedStage>[0]
  const by = (id: string) => ws.find(s => s.id === id)!
  assert.deepEqual(['sentence', 'paragraph', 'multi', 'task1', 'task2', 'bridge'].map(id => rubricFor(by(id)).id), ['gept-sentence', 'gept-paragraph', 'gept-essay', 'ielts-task1', 'ielts-task2', 'gept-essay'])
  assert.deepEqual(sentenceParts(by('sentence').tasks[0]), ['用 and 的句子', '用 but 的句子', '用 because 的句子'])
  assert.deepEqual(sentenceParts(by('sentence').tasks[3]), ['用 should 的句子', '用 if 的句子', '用 because 的句子'])
  // IELTS：四項都是整數 band；順序亂了照名字放回去；這一題的 band 由四項平均照雅思進位算出來，不用 Claude 給的。
  const tt = by('task2'), ieltsParts = scoredParts(tt, tt.tasks[0]), ielts = rubricFor(tt)
  const four = (names: string[], scores: unknown[]) => JSON.stringify({ scores: names.map((name, i) => ({ name, score: scores[i], reason: 'r' })), band: 9, next: '加總覽', fixes: [{ wrong: 'a', right: 'b', why: 'c' }, { x: 1 }] })
  const moved = parseGrade(four(['Lexical Resource', 'Task Response', 'Coherence & Cohesion', 'Grammatical Range and Accuracy'], [5, 7, 6, 6]), ielts, ieltsParts)
  assert.deepEqual(moved?.scores?.map(c => c.score), [7, 6, 5, 6])
  assert.equal(moved?.scores?.[0].name, ieltsParts[0])
  assert.equal(moved?.band, 6, '7、6、5、6 平均 6（不是 Claude 寫的 9）')
  assert.equal(moved?.fixes.length, 1)
  assert.equal(moved?.next, '加總覽')
  assert.equal(parseGrade(four(ieltsParts, [6, 6, 6, 5]), ielts, ieltsParts)?.band, 6, '平均 5.75 進到 6')
  assert.equal(parseGrade(four(ieltsParts, [6, 5, 5, 5]), ielts, ieltsParts)?.band, 5.5, '平均 5.25 進到 5.5')
  assert.equal(parseGrade(four(['X', 'X', 'X', 'X'], [6, 6, 6, 6]), ielts, ieltsParts), null, '不認得的名字不算')
  assert.equal(parseGrade(four(['Task Response', 'Task Response', 'Lexical Resource', 'Grammatical Range & Accuracy'], [6, 6, 6, 6]), ielts, ieltsParts), null, '同一項兩次不算')
  assert.equal(parseGrade(four(ieltsParts, [6, 6, 5.5, 6]), ielts, ieltsParts), null, '每一項是整數 band')
  assert.equal(parseGrade(four(ieltsParts, [6, 6, '6', 6]), ielts, ieltsParts), null, '分數是字串不算')
  assert.equal(parseGrade(four(ieltsParts, [6, 6, 10, 6]), ielts, ieltsParts), null, '超過 9 不算')
  assert.equal(parseGrade(four(ieltsParts.slice(0, 3), [6, 6, 6]), ielts, ieltsParts), null, '少一項不算')
  assert.equal(parseGrade('nope', ielts, ieltsParts), null)
  // 全民英檢段落寫作：整篇一個 0–5 的整數級分，再加上這一階的要求有沒有做到（名字可以是簡稱）。
  const pp = by('paragraph'), pr = rubricFor(pp), pParts = scoredParts(pp, pp.tasks[0]), pChecks = checksFor(pp, pp.tasks[0])
  const para = parseGrade(JSON.stringify({ scores: [{ name: '整體', score: 3, reason: '符合第 3 級' }], checks: [{ name: '主題句', ok: true }, { name: '文法正確', ok: false, comment: '時態' }] }), pr, pParts, pChecks)
  assert.equal(para?.scores?.[0].score, 3)
  assert.deepEqual(para?.checks?.map(c => [c.name, c.ok]), [[pChecks[0], true], [pChecks[4], false]])
  assert.equal(scoreOf(para!, false), 3)
  assert.equal(taskDone({ day: '', words: 60, tries: 1, best: 3 }, false), false, '初級段落寫作 3 級分還沒到七成')
  assert.equal(parseGrade(JSON.stringify({ scores: [{ score: 3.5 }] }), pr, pParts), null, '全民英檢是整數級分')
  assert.equal(parseGrade(JSON.stringify({ scores: [{ score: 6 }] }), pr, pParts), null, '最高 5 級分')
  assert.equal(parseGrade(JSON.stringify({ scores: [{ name: '整篇', score: 0, reason: '幾乎沒寫' }] }), pr, pParts)?.scores?.[0].score, 0, '0 級分是表上有的')
  // 單句寫作：題目要的每一句 0–2，認得「and」「用 because 的句子」這些名字；6 分拿 5 分換算成 4.2（七成以上算過）。
  const st = by('sentence'), sr = rubricFor(st), sParts = scoredParts(st, st.tasks[0])
  const sent = parseGrade(JSON.stringify({ scores: [{ name: 'because', score: 1, reason: '少主詞' }, { name: '用 and 的句子', score: 2, reason: '正確' }, { name: 'but', score: 2, reason: '正確' }] }), sr, sParts)
  assert.deepEqual(sent?.scores?.map(x => x.score), [2, 2, 1])
  assert.equal(Math.round(scoreOf(sent!, false) * 100) / 100, 4.17)
  assert.equal(taskDone({ day: '', words: 30, tries: 1, best: scoreOf(sent!, false) }, false), true)
  assert.equal(parseGrade(JSON.stringify({ scores: [{ name: 'and', score: 2, reason: '對' }, { name: 'and', score: 1, reason: '錯' }, { name: 'but', score: 2, reason: '對' }] }), sr, sParts), null, '同一句兩次不算')
  assert.equal(parseGrade(JSON.stringify({ scores: [{ score: 2 }, { score: 3 }, { score: 2 }] }), sr, sParts), null, '單句最高 2 分')
  // 存起來的批改：分數不在表上就丟掉，正常的讀得回來。
  const rec = (last: unknown) => ({ 'write.p1': JSON.stringify({ day: '', words: 60, tries: 1, best: 3, last }) })
  assert.equal(readWrite(rec({ criteria: [], rubric: 'gept-paragraph', scores: [{ name: '整篇', score: 7, reason: '' }], next: '', fixes: [] }), 'p1')?.last, undefined)
  assert.equal(readWrite(rec(para), 'p1')?.last?.scores?.[0].score, 3)
  assert.equal(taskDone({ day: '', words: 0, tries: 1, best: 5 }, true), false)
  assert.equal(taskDone({ day: '', words: 0, tries: 1, best: 4 }, false), true)
  // 自己打勾是自評完成，不算過關；舊紀錄裡不可能的分數讀進來就丟掉。
  assert.equal(taskDone({ day: '', words: 0, tries: 0, self: 1 }, false), false)
  assert.equal(selfChecked({ day: '', words: 0, tries: 0, self: 1 }), true)
  assert.equal(readWrite({ 'write.t1a': JSON.stringify({ day: '', words: 0, tries: 1, best: 99 }) }, 't1a')?.best, undefined)
  assert.equal(taskDone({ day: '', words: 0, tries: 1, best: 7 }, false), false, '1–5 分的階段，7 分是壞紀錄')
  assert.equal(readWrite({ 'write.s1': JSON.stringify({ day: '', words: 0, tries: 1, last: { criteria: 'oops' } }) }, 's1')?.last, undefined)
  // Task 2 保留原本三題，擴充後涵蓋四種題型：問題＋解決方法題不用表態。
  const { essayKind, criteriaFor } = await import('../src/lib/writing.ts')
  const t2 = (w.stages as Parameters<typeof suggestedStage>[0]).find(s => s.id === 'task2')!
  assert.deepEqual(['t2a', 't2b', 't2c'].map(id => essayKind(t2.tasks.find(t => t.id === id)!.prompt)), ['discuss', 'problem', 'extent'])
  assert.deepEqual(new Set(t2.tasks.map(t => essayKind(t.prompt))), new Set(['discuss', 'problem', 'extent', 'advantages']))
  const t2b = criteriaFor(t2, t2.tasks.find(t => t.id === 't2b')!)[0]
  assert.match(t2b, /問題和解決方法/)
  assert.doesNotMatch(t2b, /立場/)
  assert.equal(wordCount('Résumé café 37.5 well-known'), 4)
  const { default: writing } = await import('../src/data/writing.json', { with: { type: 'json' } })
  assert.equal(suggestedStage(writing.stages as Parameters<typeof suggestedStage>[0], {}), 'basic')
})

test('配對 QR：要對的配對碼、10 分鐘內才打得開', async () => {
  const { seal, open, randomCode, normalizePairCode } = await import('../src/lib/pairing.ts')
  const code = randomCode()
  // 26 letters and digits (130 bits): a six-digit code could be guessed offline from a copied link.
  assert.match(code, /^[0-9A-HJKMNP-TV-Z]{26}$/)
  assert.equal(normalizePairCode(code.toLowerCase().match(/.{1,5}/g)!.join(' ')), code, '照畫面五個一組、打小寫也可以')
  assert.equal(normalizePairCode('123456'), null)
  const t = 1_800_000_000_000
  const p = await seal({ claude: 'sk-ant-test', model: 'claude-sonnet-5-5' }, code, t)
  assert.ok(!p.includes('sk-ant'), '連結裡看不到金鑰')
  const ok = await open(p, code, t + 60_000)
  assert.ok(ok.ok && ok.keys.claude === 'sk-ant-test' && ok.keys.model === 'claude-sonnet-5-5')
  const wrong = await open(p, randomCode(), t)
  assert.deepEqual(wrong, { ok: false, reason: 'code' })
  assert.deepEqual(await open(p, code, t + 11 * 60_000), { ok: false, reason: 'expired' })
  assert.deepEqual(await open('garbage!!', code, t), { ok: false, reason: 'broken' })
})

test('單元小關卡那天算上完今天的課：清單打勾，生活主題不會排在同一天', async () => {
  const { mainLessonDone, courseMovedOn, updateLesson } = await import('../src/lib/lesson.ts')
  const { dueTopic } = await import('../src/lib/topics.ts')
  const day = '2026-11-28'
  const checkpoint = { id: 'x', day, energy: 'normal', advanced: true, sentenceId: 'u1-c3' }
  const before = { notes: {}, curriculum: { unit: 2 }, sessions: [] as typeof checkpoint[] }
  assert.equal(dueTopic(before, day)?.topic.id, 't1', '上完單元 1，隔天起輪到生活主題 1')
  const after = { ...before, sessions: [checkpoint] }
  assert.equal(courseMovedOn(after.sessions, day), true)
  assert.equal(mainLessonDone(after, day), true, '小關卡沒有課堂紀錄，也算今天的課上完了')
  assert.equal(dueTopic(after, day), null, '同一天只排一堂')
  assert.equal(dueTopic(after, '2026-11-30')?.topic.id, 't1', '下一個上課日才輪到生活主題')
  // A guided lesson whose last step is still open is not done yet.
  const open = { notes: updateLesson({}, day, 1, 2, {}, 'pattern'), sessions: [{ id: 'y', day, energy: 'normal', advanced: true, sentenceId: 'u1-d2' }] }
  assert.equal(mainLessonDone(open, day), false)
  assert.equal(mainLessonDone({ ...open, notes: updateLesson(open.notes, day, 1, 2, {}, 'done') }, day), true)
  assert.equal(mainLessonDone({ notes: {}, sessions: [{ id: 'library-' + day, day, energy: 'low', advanced: false, sentenceId: '' }] }, day), false, '只在練習頁加練不算')
})

test('小關卡或複習日做到一半重新整理：記得做到第幾句、前面的答案；只限當天、同一組句子', async () => {
  const { readRunProgress, saveRunProgress, runProgressKey } = await import('../src/lib/lesson.ts')
  const day = '2026-11-26'
  const records = [{ sentenceId: 'u3-c1', rating: 'correct' as const, grammar: [], revealed: false, verified: true }]
  let notes = saveRunProgress({}, day, false, { unit: 3, day: 6, pos: 1, records, levels: ['independent'] })
  assert.deepEqual(readRunProgress(notes, day, false, 3, 6)?.pos, 1)
  assert.equal(readRunProgress(notes, day, false, 4, 1), null, '別的單元、別天的不會拿來用')
  assert.equal(readRunProgress(notes, '2026-11-27', false, 3, 6), null)
  notes = saveRunProgress(notes, day, false, null)
  assert.equal(readRunProgress(notes, day, false, 3, 6), null, '做完就不再接續')
  assert.equal(JSON.parse(notes[runProgressKey(day, false)]).closed, true, '留下做完的記號，另一台的舊進度不會把它變回來')
  assert.equal(readRunProgress({ [runProgressKey(day, false)]: 'x' }, day, false, 3, 6), null)
  // A half-done checkpoint saved by the earlier version (one key per day) still continues.
  const legacy = { [runProgressKey(day)]: JSON.stringify({ unit: 3, day: 6, pos: 2, records, levels: ['independent', null] }) }
  assert.equal(readRunProgress(legacy, day, false, 3, 6)?.pos, 2)
})

test('換個說法寫到一半離開：老師第一次的判定和看過答案都留在今天的課裡，兩台合併也不會不見（稽核 CUR-06）', async () => {
  const { updateLesson, readLessonRecord, mergeLessonRecords } = await import('../src/lib/lesson.ts')
  const { judgeVariation } = await import('../src/lib/evidence.ts')
  const day = '2026-11-26'
  let notes: Record<string, string> = {}
  // Claude said 小錯 on the first try; he left before finishing.
  notes = updateLesson(notes, day, 5, 2, { varyChecks: { 0: { firstVerdict: 'small', checkedText: 'He go to school.' } } })
  const kept = readLessonRecord(notes, day)?.varyChecks?.[0]
  assert.equal(kept?.firstVerdict, 'small')
  // Back again, he types the right answer: it was fixed after feedback, so it is done with help.
  assert.equal(judgeVariation('good', 'He goes to school.', 'He goes to school.', kept), 'assisted')
  assert.equal(judgeVariation('good', 'He goes to school.', 'He goes to school.', {}), 'independent', '沒有留下紀錄的話，會被當成自己寫對')
  // The phone (changed later) has no check for it: the first verdict stays.
  const merged = mergeLessonRecords(readLessonRecord(notes, day)!, { unit: 5, day: 2, steps: ['recall'], varyChecks: { 0: { revealed: true } } })
  assert.deepEqual(merged.varyChecks?.[0], { firstVerdict: 'small', checkedText: 'He go to school.', revealed: true })
})

test('閱讀裡打開「用它寫一句」再收起來：浮動 Claude 看到的又是閱讀這一題，不是收起來的造句（稽核 LIT-06）', async () => {
  const { currentTask, hideTask, showTask } = await import('../src/lib/taskContext.ts')
  const reading = Symbol('reading'), word = Symbol('word')
  showTask(reading, { label: '閱讀：第 3 題', detail: '題目…' })
  showTask(word, { label: '用單字造句：nurse', detail: '…', draft: 'I am' })
  assert.equal(currentTask()?.label, '用單字造句：nurse')
  // Typing on the reading page does not take the place of the open box.
  showTask(reading, { label: '閱讀：第 3 題', detail: '題目…', draft: 'B' })
  assert.equal(currentTask()?.label, '用單字造句：nurse')
  hideTask(word)
  assert.equal(currentTask()?.label, '閱讀：第 3 題')
  assert.equal(currentTask()?.draft, 'B')
  hideTask(reading)
  assert.equal(currentTask(), null)
})

test('浮動 Claude 問這一題就記成有提示；改成「只問單字或別的」不帶題目、不記（審核 R007）', async () => {
  const { askedAbout, currentTask, hideTask, showTask, taskPrompt } = await import('../src/lib/taskContext.ts')
  const task = Symbol('translation')
  let helped = 0
  showTask(task, { label: '中翻英：這位病人醒著。', detail: '參考答案：This patient is awake.', draft: 'I are wrong.', onHelp: () => { helped++ } })
  // Asked with the task attached: the task hears about it, and the prompt carries the task.
  const withTask = askedAbout(currentTask(), false)
  assert.match(withTask.prompt, /這位病人醒著/)
  assert.equal(helped, 1)
  // A general question: no task in the prompt, nothing recorded.
  const general = askedAbout(currentTask(), true)
  assert.equal(general.prompt, '')
  assert.equal(helped, 1)
  // Nothing on screen: nothing to record.
  hideTask(task)
  assert.equal(askedAbout(currentTask(), false).prompt, taskPrompt(null))
  assert.equal(helped, 1)
})

test('「問 Claude 為什麼」帶著題目和他的答案；答錯時正解只給 Claude、要它給提示不給答案（審核 R017、R019）', async () => {
  const { whyQuestion } = await import('../src/lib/taskContext.ts')
  const wrong = whyQuestion({ source: '文法小練習', stem: 'She ___ a nurse.', options: ['am', 'is', 'are'], picked: 'am', answer: 'is', right: false })
  assert.match(wrong.text, /文法小練習/)
  assert.match(wrong.text, /She ___ a nurse\./)
  assert.match(wrong.text, /選項：am \/ is \/ are/)
  assert.match(wrong.text, /我的答案：am/)
  // The right answer is not in what he sees in the chat; Claude gets it and is told to hint, not tell.
  assert.doesNotMatch(wrong.text, /正確答案/)
  assert.match(wrong.hidden, /正確答案：is/)
  assert.match(wrong.hidden, /不要說出/)
  assert.match(wrong.text, /提示/)
  const right = whyQuestion({ stem: 'She ___ a nurse.', picked: 'is', answer: 'is', right: true })
  assert.match(right.text, /我答對了/)
  assert.match(right.text, /正確答案：is/)
  assert.match(whyQuestion({ stem: 'Fix: He go home.', picked: '', answer: 'He goes home.', right: false }).text, /我沒有作答/)
})

test('看過的提示只會變多：Claude 的回覆晚到，也不會把提示層級、看過答案或問過 Claude 退回去（審核 R008）', async () => {
  const { raiseHelp } = await import('../src/lib/lesson.ts')
  const seen = { h: 3, r: true, c: true }
  assert.deepEqual(raiseHelp(seen, { h: 1, r: false, v: 'good', vt: 'This patient is awake.' }), { h: 3, r: true, c: true, v: 'good', vt: 'This patient is awake.' }, '舊的提示層級晚到，不會蓋掉後來看的')
  assert.deepEqual(raiseHelp({ h: 1, r: false }, { h: 2 }), { h: 2, r: false })
  assert.deepEqual(raiseHelp({ h: 4, r: true }, { h: 4, r: true }), { h: 4, r: true })
  const first = raiseHelp({ h: 1, r: false }, { v: 'again', vt: 'I are wrong.' })
  assert.deepEqual(raiseHelp(first, { v: 'good', vt: 'I am right.' }), { h: 1, r: false, v: 'again', vt: 'I are wrong.' }, '第一次的判定留著')
})

test('只有一個情境的科目：練完再按下一個也有情境可做（同一個再做一次），不會整頁空白（審核 R027）', async () => {
  const { nextScenario } = await import('../src/lib/scenarios.ts')
  const { default: data } = await import('../src/data/scenarios.json', { with: { type: 'json' } })
  const one = (data as { id: string; subjects?: string[] }[]).filter(s => s.subjects?.includes('產兒科護理學'))
  assert.ok(one.length >= 1)
  const only = [one[0]] as Parameters<typeof nextScenario>[0]
  assert.equal(nextScenario(only, {}, [only[0].id])?.id, only[0].id, '都跳過了：回到同一個，不是 undefined')
  assert.equal(nextScenario([] as Parameters<typeof nextScenario>[0], {}), undefined, '真的沒有情境才是空的')
})

// Report S05: 「全改好了」 and the item list used different rules, so resolved:[0,0] or resolved:[8,9] said everything
// was fixed while the list showed items not fixed; one item Claude forgot showed as 還沒改好.
test('表達再批：整體「都改好了」和逐項清單用同一套判定；重複、超出範圍、漏評的編號都是待確認', async () => {
  const { issuesFixed } = await import('../src/lib/lesson.ts')
  const { fixProgress } = await import('../src/lib/correction.ts')
  const fix = (w: string) => ({ wrong: w, right: w + '!', why: '' })
  const prev = { verdict: 'small' as const, corrected: '', fixes: [fix('a'), fix('b')] }
  const now = (resolved?: number[], still?: number[], verdict: 'small' | 'good' = 'small', fixes = [fix('c')]) => ({ verdict, corrected: '', fixes, resolved, still })
  const both = (r: ReturnType<typeof now>) => [issuesFixed(r, prev), fixProgress(r, prev)] as const
  assert.deepEqual(both(now([0, 0], [])), [false, ['fixed', 'unsure']], '重複的 0 不能當成兩項')
  assert.deepEqual(both(now([8, 9], [])), [false, ['unsure', 'unsure']], '超出範圍的編號不算')
  assert.deepEqual(both(now([0], [])), [false, ['fixed', 'unsure']], '漏評的一項是待確認，不是還沒改好')
  assert.deepEqual(both(now([0, 1], [1])), [false, ['fixed', 'unsure']], '同一項兩邊都放：待確認')
  assert.deepEqual(both(now([], [], 'small', [])), [false, ['unsure', 'unsure']], '沒有新問題但舊項都沒評：待確認')
  assert.deepEqual(both(now([0, 1], [])), [true, ['fixed', 'fixed']])
  assert.deepEqual(both(now([0], [1])), [false, ['fixed', 'open']])
  assert.deepEqual(both(now(undefined, undefined, 'good', [])), [true, ['fixed', 'fixed']], '全對就沒有待確認')
  assert.deepEqual(both(now(undefined, [1], 'good', [])), [false, ['fixed', 'open']], 'Claude 明說還沒改好的照樣是還沒改好')
})
