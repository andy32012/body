import DraftVersions from './DraftVersions'
import OwnCheck from "./OwnCheck";
import { useRef, useState, type ReactNode } from "react";
import TutorChat from "./TutorChat";
import { tutorKey } from "../lib/tutor";
import { captureDraftCleanup, readDraft, writeDraft } from "../lib/drafts";
import { AskWord } from "./AIChat";
import { updateStore } from "../lib/store";
import { addWeak, easeWeak, normalizeLabel } from "../lib/weakPoints";
import { dayKey } from "../lib/progress";
import { adverbBreakNote, answered, clauseCommaNote, matchesReference, questionMarkNote, sameEnglish, type Verdict } from "../lib/evidence";
import StuckButton from "./StuckButton";
import { useTaskContext } from "../lib/taskContext";
import { raiseHelp, sentenceFrame, type HintUse } from "../lib/lesson";
import type { Sentence } from "../lib/todayLesson";

/** How he marks his own answer (styles in pages/practice.css). */
export type Mark = "good" | "small" | "again";
const marks: [Mark, string][] = [
  ["good", "對了"],
  ["small", "小錯"],
  ["again", "不會"],
];

/** Hint levels: 1 self-check after writing, 2 a clearer hint, 3 a sentence frame, 4 the model answer.
 *  With saved/onHint the level survives a reload, so a hint once seen is never forgotten. */
export function Translation({
  sentence,
  onMark,
  checkpoint,
  preparation,
  saved,
  onHint,
  label,
  hideTags = false,
  initialAnswer = "",
  alreadyMarked = false,
  draftKey = sentence.id,
  legacyHint,
}: {
  preparation?: ReactNode;
  label?: string;
  /** Leave out the grammar tags above the box, when choosing the grammar is part of the task (主題總複習). */
  hideTags?: boolean;
  sentence: Sentence;
  onMark: (mark: Mark, revealed: boolean, info: { answer: string; firstVerdict?: Verdict; checkedText?: string }) => boolean | void | Promise<boolean | void>;
  checkpoint: boolean;
  saved?: HintUse;
  onHint?: (use: HintUse) => void;
  initialAnswer?: string;
  alreadyMarked?: boolean;
  draftKey?: string;
  legacyHint?: HintUse;
}) {
  const [answer, setAnswer] = useState(() => readDraft(draftKey) || initialAnswer);
  const [hint, setHintLevel] = useState(() => saved?.h ?? 0);
  const [copied, setCopied] = useState("");
  const [manualCopy, setManualCopy] = useState("");
  const [seenHint, setSeen] = useState(() => !!saved?.r || (saved?.h ?? 0) >= 2);
  const [firstVerdict, setFirstVerdict] = useState<Verdict | undefined>(() => saved?.v);
  // The exact text Claude's first verdict was about: editing the answer afterwards makes that verdict stale.
  const [checkedText, setCheckedText] = useState<string | undefined>(() => saved?.vt);
  const [askedHelp, setAskedHelp] = useState(() => !!saved?.c);
  // Claude's latest verdict and the text it judged: 「對了」 on what is in the box now means one tap goes on.
  const [latest, setLatest] = useState<{ v: Verdict; text: string } | null>(null);
  const [selfMark, setSelfMark] = useState(false);
  // With Claude connected, 「請 Claude 批改」 sends the answer at once and Claude checks, with hints that get more exact
  // (「再給我一個提示」), never the whole answer. Only when Claude can't be reached does the comparison with the reference
  // open — and it shows his own words marked, never the reference itself.
  const keyed = !!tutorKey();
  const [sendNow, setSendNow] = useState(false);
  const [claudeDown, setClaudeDown] = useState(false);
  // The help used so far, always the latest: a check that comes back late carries the values from when it was sent,
  // and raiseHelp keeps whatever was opened since (hints only go up).
  const help = useRef<HintUse>(raiseHelp({ h: saved?.h ?? 0, r: !!saved?.r || (saved?.h ?? 0) >= 2 }, { v: saved?.v, vt: saved?.vt, c: saved?.c }));
  function record(h: number, r: boolean, v = firstVerdict, c = askedHelp, vt = checkedText) {
    const next = raiseHelp(help.current, { h, r, v, c, vt });
    help.current = next;
    setHintLevel(next.h);
    setSeen(next.r);
    onHint?.(next);
  }
  const verdictStale = !!firstVerdict && checkedText !== undefined && !sameEnglish(checkedText, answer);
  const punctuationNote = hint >= 1 ? questionMarkNote(answer, sentence.reference) || clauseCommaNote(answer, sentence.reference) || adverbBreakNote(answer, sentence.reference) : null;
  const acceptedByClaude = latest?.v === "good" && sameEnglish(latest.text, answer) && !punctuationNote;
  useTaskContext({
    label: (checkpoint ? "小關卡" : "中翻英") + "：" + sentence.zh,
    detail: ["題目（中翻英）：" + sentence.zh, "這題練的文法：" + sentence.grammar.join("、"), "課本提示：" + sentence.hints.join(" ／ "),
      "參考答案（只供你判斷，他沒說要看答案前不要說出來）：" + sentence.reference.join(" / ")].join("\n"),
    draft: answer,
    onHelp: () => askHelp(),
  });
  const mountedAt = useRef(Date.now());
  const submitted = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const ready = () => Date.now() - mountedAt.current > 450;
  /** Asked Claude for help on this sentence (「我卡住了」 or the floating chat): not done alone any more. */
  function askHelp() { if (!askedHelp) { setAskedHelp(true); record(hint, seenHint, firstVerdict, true); } }
  const setHint = (h: number) => { if (ready()) record(h, seenHint || h >= 2); };
  /** The shared weak-point list, when no Claude verdict did it already: a self-marked miss counts against the
   *  sentence's grammar; written right alone (and matching a reference) takes one miss off it. */
  function noteWeak(mark: Mark, revealed: boolean) {
    if (alreadyMarked || firstVerdict || !answered(answer)) return;
    const label = sentence.grammar.map((g) => normalizeLabel(g)).find(Boolean);
    if (!label) return;
    const day = dayKey();
    if (mark === "again" || mark === "small")
      updateStore((prev) => ({ ...prev, notes: addWeak(prev.notes, label, day, { w: answer, r: sentence.reference[0] ?? "" }, "self") }));
    else if (!revealed && matchesReference(answer, sentence.reference))
      updateStore((prev) => ({ ...prev, notes: easeWeak(prev.notes, label) }));
  }
  const setSeenHint = (r: boolean) => record(hint, r);
  async function submit(mark: Mark) {
    if (!ready() || submitted.current || (mark === "good" && punctuationNote)) return;
    const revealed = seenHint || hint >= 2 || askedHelp;
    const cleanup = captureDraftCleanup(draftKey, answer);
    submitted.current = true;
    setSaveError("");
    try {
      const marked = onMark(mark, revealed, { answer, firstVerdict, checkedText });
      if (marked instanceof Promise) setSaving(true);
      if (await marked === false) {
        submitted.current = false;
        return;
      }
      cleanup();
      noteWeak(mark, revealed);
    } catch (error) {
      submitted.current = false;
      setSaveError(error instanceof Error ? error.message : "這次作答未儲存，請再試一次。");
    } finally {
      setSaving(false);
    }
  }
  async function copyAnswer() {
    const value =
      sentence.zh +
      "\n我的答案：" +
      answer;
    try {
      await navigator.clipboard.writeText(value);
      setCopied("已複製");
    } catch {
      setManualCopy(value);
      setCopied("請長按選取並複製下方文字。");
    }
  }
  return (
    <>
      <div className="pr-label">{label ?? (checkpoint ? "單元小關卡" : "一句中翻英")}</div>
      <h2 className="pr-question">{sentence.zh}</h2>
      {!hideTags && (
        <div className="pr-tags">
          {sentence.grammar.map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
      )}
      {preparation}
      <label className="pr-field">
        我的英文
        <textarea
          lang="en"
          autoCapitalize="sentences"
          autoComplete="off"
          spellCheck={false}
          rows={3}
          value={answer}
          disabled={saving}
          onChange={(e) => { setAnswer(e.target.value); writeDraft(draftKey, e.target.value); }}
          placeholder="把想到的英文寫在這裡"
        />
      </label>
      <DraftVersions id={draftKey} text={answer} onChoose={setAnswer} disabled={saving}
        legacyId={draftKey === sentence.id || alreadyMarked ? undefined : sentence.id}
        onChooseLegacy={() => {
          // The old hint log was shared. Never assume a restored answer was written without any of its saved help.
          if (!legacyHint) return;
          if (legacyHint.c) setAskedHelp(true);
          record(legacyHint.h, legacyHint.r, firstVerdict, askedHelp || legacyHint.c);
        }} />
      {hint === 0 && (
        <div className="pr-actions">
          <button className="pr-main" onClick={() => { setSendNow(keyed); setHint(1); }}>
            {keyed ? "請 Claude 批改" : "我寫好了"}
          </button>
          <button
            className="pr-link"
            onClick={() => setHint(2)}
          >
            我想看提示
          </button>
          <StuckButton onUse={askHelp} />
        </div>
      )}
      {hint >= 1 && <TutorChat sentence={sentence} answer={answer} autoSend={sendNow} onError={() => setClaudeDown(true)} onReveal={() => setSeenHint(true)} trackWeak={!alreadyMarked}
        onVerdict={(v, attempt, text) => { setLatest({ v, text }); if (attempt === 1 && !firstVerdict) { setFirstVerdict(v); setCheckedText(text); record(hint, seenHint, v, askedHelp, text); } }} />}
      {/* Once Claude has said the answer in the box is right there is nothing left to check: the hints fold away, so a
          tap on them afterwards cannot turn an answer written alone into 有提示完成. Changing the answer brings them back. */}
      {hint >= 1 && !acceptedByClaude && (
        <section className="pr-hint">
          <strong>自己檢查看看</strong>
          <p>{sentence.hints[0]}</p>
          {/* The explanation (why) names the answer's words, so it is not a hint; it comes with Claude's feedback. */}
          {hint >= 2 && <p>{sentence.hints[1] || "再對一次主詞、動詞和時間，還有這題的句型：" + sentence.grammar.join("、") + "。"}</p>}
          {hint >= 3 && <p className="pr-frame" lang="en">{sentenceFrame(sentence.reference[0])}</p>}
          {hint < 4 && (
            <div className="pr-actions">
              {hint === 1 && (
                <button className="pr-link" onClick={() => setHint(2)}>
                  再清楚一點
                </button>
              )}
              {hint === 2 && (
                <button className="pr-link" onClick={() => setHint(3)}>
                  給我句架
                </button>
              )}
              {(!keyed || claudeDown) && (
                <button className="pr-link" onClick={() => setHint(4)}>
                  跟參考句對照（不顯示答案）
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {hint === 4 && (
        <section className="pr-reference">
          <small>跟參考句對照（不會直接給答案）</small>
          <OwnCheck answer={answer} references={sentence.reference} />
          {sentence.newWords.length > 0 && (
            <div className="pr-tags">
              {sentence.newWords.map((word) => (
                <span key={word.en}>
                  {word.en} · {word.zh} <AskWord en={word.en} zh={word.zh} />
                </span>
              ))}
            </div>
          )}
          <button className="pr-link" onClick={copyAnswer}>
            複製這句和我的答案
          </button>
          <small role="status">{copied}</small>
          {manualCopy && (
            <textarea
              aria-label="可複製的答案"
              readOnly
              value={manualCopy}
              onFocus={(e) => e.target.select()}
            />
          )}
        </section>
      )}
      {saving && <p role="status">正在儲存這次作答……</p>}
      {saveError && <p role="alert" className="pr-mark-note">{saveError}</p>}
      {hint >= 1 && acceptedByClaude && !selfMark && (
        <div className="pr-actions pr-next-step">
          <button className="pr-main" disabled={saving} onClick={() => void submit("good")}>
            Claude 說對了，下一步 →
          </button>
          <button className="pr-link" onClick={() => setSelfMark(true)}>我想自己評</button>
        </div>
      )}
      {hint >= 1 && !(acceptedByClaude && !selfMark) && (
        <fieldset className="pr-marks" disabled={saving}>
          <legend>我的自評（按一個就到下一步）</legend>
          {marks.map(([mark, label]) => (
            <button
              key={mark}
              disabled={mark !== "again" && (!answered(answer) || (mark === "good" && !!punctuationNote))}
              onClick={() => void submit(mark)}
            >
              {label}
            </button>
          ))}
          {!answered(answer) && <p className="pr-blank-note">還沒寫答案：寫下來才能按「對了」或「小錯」。真的不會就按「不會」，沒寫的題目不算作答。</p>}
          {answered(answer) && (
            <p className="pr-mark-note">
              {/* The same rule as the saved record (judgeWritten): any hint, frame, reference or 我卡住了 means help. */}
              {punctuationNote ? punctuationNote + " 修好標點後就能按「對了」。"
                : seenHint || hint >= 2 || askedHelp ? "這題看過提示、句架或參考句（或問過 Claude 怎麼寫）：按「對了」會記成有提示完成。"
                : firstVerdict === "good" && verdictStale ? (matchesReference(answer, sentence.reference) ? "你在 Claude 確認之後改了答案，改過的跟參考答案一樣：按「對了」仍記成當次獨立完成。" : "你在 Claude 確認之後又改了答案：改過的這一版還沒人確認，按「對了」會記成「自評完成・待確認」。")
                : firstVerdict === "good" ? "Claude 確認意思和文法都對：按「對了」會記成當次獨立完成。"
                : firstVerdict === "changed" ? "Claude 說意思跟題目不一樣：改好之後也只算有提示完成。"
                : firstVerdict ? "Claude 指出要改的地方：照著改好，這次記成有提示完成。"
                : matchesReference(answer, sentence.reference) ? "跟參考答案一樣，已確認：按「對了」會記成當次獨立完成。"
                : "寫法跟參考答案不完全一樣，可能也對。沒有人確認前，按「對了」會先記成「自評完成・待確認」，之後可以請 Claude 看。意思如果變了，請按「小錯」。"}
            </p>
          )}
        </fieldset>
      )}
    </>
  );
}

export default Translation;
