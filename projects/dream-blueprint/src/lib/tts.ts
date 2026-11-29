/** The device's own English voice, for a sentence that has no recording. */
function englishVoice() {
  const voices = window.speechSynthesis?.getVoices() ?? []
  return voices.find(v => /^en[-_]US/i.test(v.lang) && /samantha|google|natural|aria|jenny/i.test(v.name))
    ?? voices.find(v => /^en[-_]US/i.test(v.lang)) ?? voices.find(v => /^en/i.test(v.lang))
}

/** Reads the text aloud and resolves when it ends (or right away when the device cannot speak). */
export async function speakEnglish(text: string, rate = 0.9, signal?: AbortSignal): Promise<void> {
  await speakEnglishResult(text, rate, signal)
}

export type PlaybackResult = 'played' | 'failed' | 'aborted'

/** For a flow that needs to know if the device really finished speaking before it continues. */
export function speakEnglishResult(text: string, rate = 0.9, signal?: AbortSignal): Promise<PlaybackResult> {
  return speakSequence(text, rate, 1, 0, signal)
}

export function speakEnglishTwice(text: string, rate: number, gap: number, signal: AbortSignal): Promise<PlaybackResult> {
  return speakSequence(text, rate, 2, gap, signal)
}

let stopActive: (() => void) | undefined

export function stopSpeaking() {
  if (stopActive) stopActive()
  else {
    try { window.speechSynthesis?.cancel() } catch { /* nothing to stop */ }
  }
}

async function speakSequence(text: string, rate: number, times: number, gap: number, signal?: AbortSignal): Promise<PlaybackResult> {
  if (signal?.aborted) return 'aborted'
  if (!text.trim()) return 'failed'
  stopSpeaking()
  const sequence = new AbortController()
  const stop = () => {
    sequence.abort()
    if (stopActive === stop) {
      try { window.speechSynthesis?.cancel() } catch { /* nothing to stop */ }
    }
  }
  stopActive = stop
  signal?.addEventListener('abort', stop, { once: true })
  try {
    for (let i = 0; i < times; i++) {
      if (i) await pause(gap, sequence.signal)
      if (sequence.signal.aborted) return 'aborted'
      const result = await speakOnce(text, rate, sequence.signal)
      if (sequence.signal.aborted) return 'aborted'
      if (result !== 'played') return result
    }
    return 'played'
  } finally {
    if (stopActive === stop) stopActive = undefined
    signal?.removeEventListener('abort', stop)
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(finish, ms)
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    if (signal.aborted) finish()
    else signal.addEventListener('abort', finish, { once: true })
  })
}

/** The longest one sentence can take to be spoken, with room to spare. Past this without any event, the device is not
 *  going to report the end. */
const stallLimit = (text: string, rate: number) => 2500 + text.length * 120 / rate

/** `stalled`: the device reported nothing (no end, no error) for longer than the sentence could take. */
export type GuardedResult = 'played' | 'failed' | 'stopped' | 'stalled'

/** One sentence in the device's own English voice, for a button that waits until it has been said. `done` is called
 *  once. Some phones never report the end of a sentence (or anything at all when a voice is blocked): the button would
 *  wait forever, so after the longest the sentence could take `done('stalled')` is called and the stuck speech is
 *  cancelled, which lets the next press play. Returns a function that stops the speech without calling `done`. */
export function speakGuarded(text: string, rate: number, done: (result: GuardedResult) => void): () => void {
  let finished = false
  let limit: ReturnType<typeof setTimeout> | undefined
  let utterance: SpeechSynthesisUtterance | undefined
  function finish(result?: GuardedResult) {
    if (finished) return
    finished = true
    clearTimeout(limit)
    if (utterance) utterance.onend = utterance.onerror = null
    // Stopped by the caller, or never reported: clear the device's queue. A sentence that ended or failed is already out of it.
    if (result === undefined || result === 'stalled') {
      try { window.speechSynthesis?.cancel() } catch { /* nothing to stop */ }
    }
    if (result) done(result)
  }
  // A device without a voice (or one that refuses the sentence) is reported after the setup, outside the try:
  // whatever `done` does is the caller's business and must not be mistaken for a failed voice.
  let unable = false
  try {
    const synth = window.speechSynthesis
    if (!synth) unable = true
    else {
      const u = utterance = new SpeechSynthesisUtterance(text)
      u.lang = 'en-US'
      u.rate = Number.isFinite(rate) ? Math.max(0.1, Math.min(10, rate)) : 0.85
      u.onend = () => finish('played')
      // Another sentence was started elsewhere on the page: this one was stopped, the voice still works.
      u.onerror = e => finish(e.error === 'canceled' || e.error === 'interrupted' ? 'stopped' : 'failed')
      limit = setTimeout(() => finish('stalled'), stallLimit(text, u.rate))
      synth.speak(u)
    }
  } catch { unable = true }
  if (unable) finish('failed')
  return () => finish()
}

function speakOnce(text: string, rate: number, signal: AbortSignal): Promise<PlaybackResult> {
  return new Promise(resolve => {
    let limit: ReturnType<typeof setTimeout> | undefined
    let utterance: SpeechSynthesisUtterance | undefined
    function finish(result: PlaybackResult) {
      clearTimeout(limit)
      signal.removeEventListener('abort', abort)
      if (utterance) utterance.onend = utterance.onerror = null
      resolve(result)
    }
    const abort = () => finish('aborted')
    try {
      const synth = window.speechSynthesis
      if (!synth) { finish('failed'); return }
      const u = utterance = new SpeechSynthesisUtterance(text)
      u.lang = 'en-US'
      u.rate = rate
      const v = englishVoice()
      if (v) u.voice = v
      // Some browsers emit no event when a voice is blocked. Cancel the stalled utterance and allow a retry.
      limit = setTimeout(() => {
        finish('failed')
        try { synth.cancel() } catch { /* nothing to stop */ }
      }, stallLimit(text, rate))
      signal.addEventListener('abort', abort, { once: true })
      u.onend = () => finish('played')
      u.onerror = e => finish(e.error === 'canceled' || e.error === 'interrupted' ? 'aborted' : 'failed')
      synth.speak(u)
    } catch { finish('failed') }
  })
}
