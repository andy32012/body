import test from 'node:test'
import assert from 'node:assert/strict'

// A stand-in for the phone's voice. `mode` says how it behaves: it reports the end, reports an error, or says nothing at all.
type Utterance = { text: string; rate: number; lang: string; onend: null | (() => void); onerror: null | ((e: { error: string }) => void) }
const device = { mode: 'ends' as 'ends' | 'silent' | 'fails', spoken: [] as Utterance[], cancels: 0 }
const synth = {
  speak(u: Utterance) {
    device.spoken.push(u)
    if (device.mode === 'ends') setTimeout(() => u.onend?.(), 1000)
    if (device.mode === 'fails') setTimeout(() => u.onerror?.({ error: 'synthesis-failed' }), 10)
  },
  cancel() { device.cancels++ },
  getVoices: () => [],
}
class FakeUtterance { rate = 1; lang = ''; onend = null; onerror = null; constructor(public text: string) {} }
Object.assign(globalThis, { window: { speechSynthesis: synth }, SpeechSynthesisUtterance: FakeUtterance })
const { speakGuarded } = await import('../src/lib/tts')

const sentence = 'I am a nursing student.'
function start(mode: typeof device.mode) {
  device.mode = mode; device.spoken = []; device.cancels = 0
  const results: string[] = []
  const stop = speakGuarded(sentence, 0.85, r => results.push(r))
  return { results, stop }
}

test('聽英文：手機有回報念完，按鈕就恢復；語音壞掉也會回報', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ok = start('ends')
  assert.deepEqual(ok.results, [], '還在念')
  assert.deepEqual([device.spoken[0].text, device.spoken[0].lang, device.spoken[0].rate], [sentence, 'en-US', 0.85])
  t.mock.timers.tick(1000)
  assert.deepEqual(ok.results, ['played'])
  t.mock.timers.tick(60_000)
  assert.deepEqual(ok.results, ['played'], '只回報一次，之後的計時不會再多報')
  assert.equal(device.cancels, 0, '正常念完不用清掉什麼')

  const broken = start('fails')
  t.mock.timers.tick(10)
  assert.deepEqual(broken.results, ['failed'])
})

test('聽英文：手機一直沒回報念完（有些手機會這樣），等到這句最久該念完的時間就放開按鈕，不會永遠停在「朗讀中…」', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stuck = start('silent')
  // 23 letters at 0.85×: a real voice needs about two seconds. The wait is generous, but it does end.
  t.mock.timers.tick(5000)
  assert.deepEqual(stuck.results, [], '還在合理的時間內，先等')
  t.mock.timers.tick(1000)
  assert.deepEqual(stuck.results, ['stalled'], '超過這句最久的時間：放開')
  assert.equal(device.cancels, 1, '卡住的那一句清掉，下一次按才播得出來')
  // The device wakes up late: nothing more is reported.
  device.spoken[0].onend?.()
  assert.deepEqual(stuck.results, ['stalled'])
  assert.equal(device.spoken[0].onend, null, '放開之後不再聽這一句的回報')
})

test('聽英文：自己停掉（換一句、離開畫面）不回報；別的地方開始念另一句，只是這句被停掉，不算語音壞掉', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const left = start('silent')
  left.stop()
  assert.equal(device.cancels, 1, '停掉手機正在念的')
  t.mock.timers.tick(60_000)
  assert.deepEqual(left.results, [], '停掉的不回報，也不會晚一點才報「卡住」')
  left.stop()
  assert.equal(device.cancels, 1, '再停一次沒有事')

  for (const reason of ['interrupted', 'canceled']) {
    const other = start('silent')
    device.spoken[0].onerror?.({ error: reason })
    assert.deepEqual(other.results, ['stopped'], reason)
  }
})

test('聽英文：這台沒有語音（或語音直接拒絕），馬上說不能播，不會卡住', () => {
  const realWindow = (globalThis as { window?: unknown }).window
  try {
    Object.assign(globalThis, { window: {} })
    const results: string[] = []
    const stop = speakGuarded(sentence, 0.85, r => results.push(r))
    assert.deepEqual(results, ['failed'])
    stop()
    Object.assign(globalThis, { window: { speechSynthesis: { speak() { throw new Error('not allowed') }, cancel() {} } } })
    const refused: string[] = []
    speakGuarded(sentence, 0.85, r => refused.push(r))
    assert.deepEqual(refused, ['failed'])
  } finally { Object.assign(globalThis, { window: realWindow }) }
})

test('聽英文：速度設定怪怪的也照常播（太慢太快都收進合理範圍）', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [given, used] of [[Number.NaN, 0.85], [0, 0.1], [99, 10], [1.15, 1.15]] as const) {
    device.mode = 'ends'; device.spoken = []
    speakGuarded(sentence, given, () => {})
    assert.equal(device.spoken[0].rate, used)
    t.mock.timers.tick(1000)
  }
})
