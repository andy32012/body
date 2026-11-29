/** 完整文法: the owner's grammar catalog (英文文法完整主題目錄 — 5 parts, 41 chapters, 638 sections and appendix tables
 *  A-1…A-10), every section taught in plain Chinese with examples, common mistakes and three drills, plus a sentence of his
 *  own for Claude to check. The index (src/data/grammar-book/index.json) lists every section; a chapter's teaching is its
 *  own file (ch01.json … ch41.json, appendix.json), written a whole chapter at a time (`ready`). The course units'
 *  teaching (grammar.json, gram.<unit>) stays as it is; sections can link to related course units (`units`). */
import { readMarks, saveMark, type Drill, type GrammarMistake, type GrammarRecord, type GrammarStep, type GrammarTable } from './grammar'

export type BookLevel = 1 | 2 | 3
export const levelNames: Record<BookLevel, string> = { 1: '基礎', 2: '進階', 3: '高階' }
export interface BookSection { id: string; title: string; level: BookLevel
  /** Related teaching in the course units. */
  units?: number[] }
export interface BookChapter { n: number; title: string; en: string; sections: BookSection[]
  /** Every section of the chapter is written (its file exists). */
  ready?: boolean
  /** Left out of the catalog and the reading order (第 1 章's grammar terms: he wants to start from 五大句型).
   *  Its teaching and its addresses stay. */
  skip?: boolean }
export interface BookPart { id: string; title: string; chapters: BookChapter[] }
export interface BookIndex { parts: BookPart[]; appendix: BookSection[]; appendixReady?: boolean }
export interface SectionContent { points: GrammarStep[]; table?: GrammarTable; mistakes: GrammarMistake[]; drills: Drill[] }
export type ChapterContent = Record<string, SectionContent>
export type ChapterKey = number | 'A'

/** The file a section's chapter lives in: 14-2 → ch14, A-1 → appendix. */
export const chapterOf = (id: string): ChapterKey => id.startsWith('A-') ? 'A' : Number(id.split('-')[0])
export const chapterFile = (c: ChapterKey) => c === 'A' ? 'appendix' : 'ch' + String(c).padStart(2, '0')

/** The parts and chapters he reads: skipped chapters left out (and a part left with none). */
export function shownParts(index: BookIndex): BookPart[] {
  return index.parts.map(p => ({ ...p, chapters: p.chapters.filter(c => !c.skip) })).filter(p => p.chapters.length)
}
export type FlatSection = BookSection & { chapter: ChapterKey }
/** Every section in reading order: the chapters he reads, then the appendix. */
export function flatSections(index: BookIndex): FlatSection[] {
  return [...shownParts(index).flatMap(p => p.chapters.flatMap(c => c.sections.map(s => ({ ...s, chapter: c.n as ChapterKey })))),
    ...index.appendix.map(s => ({ ...s, chapter: 'A' as ChapterKey }))]
}
/** A section with its chapter and part (none for the appendix). */
export function findSection(index: BookIndex, id: string) {
  for (const part of index.parts) for (const chapter of part.chapters) {
    const section = chapter.sections.find(s => s.id === id)
    if (section) return { section, chapter, part }
  }
  const section = index.appendix.find(s => s.id === id)
  return section ? { section, chapter: undefined, part: undefined } : null
}
/** 上一節 / 下一節: the neighbours in reading order, across chapters. */
export function neighbors(index: BookIndex, id: string): { prev?: FlatSection; next?: FlatSection } {
  const all = flatSections(index)
  const i = all.findIndex(s => s.id === id)
  return i < 0 ? {} : { prev: all[i - 1], next: all[i + 1] }
}
/** The chapter number he sees: skipped chapters don't count, so with 第 1 章 skipped chapter 2 shows as 第 1 章.
 *  Records (gbook.<id>) and addresses keep the catalog's own numbers. */
export function chapterLabel(index: BookIndex, n: number): number {
  return n - index.parts.flatMap(p => p.chapters).filter(c => c.skip && c.n < n).length
}
/** The section number he sees: 2-1 → 1-1 once 第 1 章 is skipped; the appendix keeps A-1…A-10. */
export function sectionLabel(index: BookIndex, id: string): string {
  const c = chapterOf(id)
  return c === 'A' ? id : chapterLabel(index, c) + '-' + id.split('-')[1]
}
/** Whether a chapter's teaching is written. */
export const chapterReady = (index: BookIndex, c: ChapterKey) => c === 'A' ? !!index.appendixReady : !!index.parts.flatMap(p => p.chapters).find(x => x.n === c)?.ready

/** The course units a chapter's sections point to (where its grammar is taught in the lessons), in order. */
export const chapterUnits = (index: BookIndex, n: number): number[] =>
  [...new Set(index.parts.flatMap(p => p.chapters).find(c => c.n === n)?.sections.flatMap(s => s.units ?? []) ?? [])].sort((a, b) => a - b)

export type BookRoute = { kind: 'catalog' } | { kind: 'units' } | { kind: 'unit'; unit: number } | { kind: 'section'; id: string }
/** #library/grammar → the catalog; …/12 → course unit 12 (the old address, kept); …/14-2 or …/A-1 → that section;
 *  …/units → the course units. Anything else opens the catalog, and so does a skipped chapter's section (its number
 *  now belongs to the chapter after it). */
export function bookRoute(index: BookIndex, hash: string): BookRoute {
  const rest = hash.replace(/^#/, '').split('/')[2]
  if (!rest) return { kind: 'catalog' }
  if (rest === 'units') return { kind: 'units' }
  if (/^\d+$/.test(rest) && Number(rest) > 0) return { kind: 'unit', unit: Number(rest) }
  const found = findSection(index, rest)
  return found && !found.chapter?.skip ? { kind: 'section', id: rest } : { kind: 'catalog' }
}

export const bookKey = (id: string) => 'gbook.' + id
export const readBook = (notes: Record<string, string>, id: string): GrammarRecord => readMarks(notes, bookKey(id))
export const saveBookDrill = (notes: Record<string, string>, id: string, index: number, right: boolean, day: string) => saveMark(notes, bookKey(id), index, right, day, true)
/** Older records prove correct or corrected work. An old 0 could be either a real answer or a skip. */
export function sectionDone(notes: Record<string, string>, id: string, drills = 3) {
  const { marks, answered } = readBook(notes, id)
  for (let i = 0; i < drills; i++) {
    if (marks[i] === 1 || marks[i] === 2) continue
    if (marks[i] !== 0 || !Array.isArray(answered) || !answered.includes(i)) return false
  }
  return true
}
