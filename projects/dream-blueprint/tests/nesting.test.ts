import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/**
 * A paragraph (<p>) can hold text, words and buttons, not boxes: a <div>, a list or another <p> inside it is not valid
 * HTML. The page is still drawn, but the paragraph's own styles then reach into the box (the meaning of a tapped word
 * was underlined together with the sentence being read aloud) and React complains on every draw.
 *
 * This reads the screens' source: inside a <p> there is no box element, written there directly or brought in by a
 * component whose outermost element is one.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = path.join(root, 'src')
const list = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? list(path.join(dir, e.name)) : e.name.endsWith('.tsx') ? [path.join(dir, e.name)] : [])

/** Elements that end an open paragraph when the browser reads HTML. */
const boxes = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'])
/** Inside these the paragraph no longer counts as open (a button may hold a box as far as the browser is concerned). */
const shields = new Set(['button', 'td', 'th', 'caption', 'object', 'template'])

type Jsx = ts.JsxElement | ts.JsxSelfClosingElement
const tagOf = (node: Jsx) => (ts.isJsxElement(node) ? node.openingElement : node).tagName.getText()
const intrinsic = (tag: string) => /^[a-z]/.test(tag)
const unwrap = (e: ts.Expression): ts.Expression => ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) ? unwrap(e.expression) : e

interface Source { name: string; file: ts.SourceFile; components: Map<string, ts.Node>; defaultExport?: string; imports: Map<string, { from: string; name: string }> }

function read(name: string, text: string): Source {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const components = new Map<string, ts.Node>()
  const imports = new Map<string, { from: string; name: string }>()
  let defaultExport: string | undefined
  for (const s of file.statements) {
    if (ts.isFunctionDeclaration(s) && s.name && s.body) {
      components.set(s.name.text, s.body)
      if (s.modifiers?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) defaultExport = s.name.text
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        const init = d.initializer && unwrap(d.initializer)
        if (ts.isIdentifier(d.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) components.set(d.name.text, init.body)
      }
    } else if (ts.isExportAssignment(s) && ts.isIdentifier(s.expression)) defaultExport = s.expression.text
    else if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.importClause) {
      const from = s.moduleSpecifier.text
      if (s.importClause.name) imports.set(s.importClause.name.text, { from, name: 'default' })
      const named = s.importClause.namedBindings
      if (named && ts.isNamedImports(named)) for (const e of named.elements) imports.set(e.name.text, { from, name: (e.propertyName ?? e.name).text })
    }
  }
  return { name, file, components, defaultExport, imports }
}

/** Every screen file, and what the outermost elements of each of its components can be. */
function project(files: { name: string; text: string }[]) {
  const sources = new Map(files.map(f => [f.name, read(f.name, f.text)]))
  const cache = new Map<string, Set<string>>()
  function resolve(source: Source, tag: string): { source: Source; name: string } | null {
    const local = tag.split('.')[0]
    if (source.components.has(local)) return { source, name: local }
    const imported = source.imports.get(local)
    if (!imported || !imported.from.startsWith('.')) return null
    const base = path.posix.join(path.posix.dirname(source.name), imported.from)
    const target = sources.get(base + '.tsx') ?? sources.get(base + '/index.tsx')
    if (!target) return null
    const name = imported.name === 'default' ? target.defaultExport : imported.name
    return name && target.components.has(name) ? { source: target, name } : null
  }
  /** The outermost elements an expression can draw. */
  function outer(source: Source, node: ts.Node, seen: Set<string>): Set<string> {
    const out = new Set<string>()
    const add = (tags: Iterable<string>) => { for (const t of tags) out.add(t) }
    const e = ts.isExpression(node) ? unwrap(node) : node
    if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e)) {
      const tag = tagOf(e)
      if (intrinsic(tag)) out.add(tag)
      else add(rootsOf(source, tag, seen))
    } else if (ts.isJsxFragment(e)) {
      for (const child of e.children) {
        if (ts.isJsxExpression(child)) { if (child.expression) add(outer(source, child.expression, seen)) }
        else add(outer(source, child, seen))
      }
    } else if (ts.isConditionalExpression(e)) { add(outer(source, e.whenTrue, seen)); add(outer(source, e.whenFalse, seen)) }
    else if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
      add(outer(source, e.right, seen))
      if (e.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) add(outer(source, e.left, seen))
    }
    return out
  }
  function rootsOf(source: Source, tag: string, seen = new Set<string>()): Set<string> {
    const found = resolve(source, tag)
    if (!found) return new Set()
    const id = found.source.name + '#' + found.name
    const known = cache.get(id)
    if (known) return known
    if (seen.has(id)) return new Set()
    const next = new Set(seen).add(id)
    const body = found.source.components.get(found.name)!
    const out = new Set<string>()
    if (ts.isBlock(body)) {
      // Its own return statements, not those of functions written inside it.
      const walk = (n: ts.Node) => {
        if (ts.isReturnStatement(n) && n.expression) for (const t of outer(found.source, n.expression, next)) out.add(t)
        if (ts.isFunctionLike(n)) return
        ts.forEachChild(n, walk)
      }
      ts.forEachChild(body, walk)
    } else for (const t of outer(found.source, body, next)) out.add(t)
    cache.set(id, out)
    return out
  }
  function problems() {
    const found: string[] = []
    for (const source of sources.values()) {
      const inside = (paragraph: Jsx, node: ts.Node) => {
        ts.forEachChild(node, child => {
          if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
            const tag = tagOf(child)
            const line = source.file.getLineAndCharacterOfPosition(child.getStart()).line + 1
            const at = source.file.getLineAndCharacterOfPosition(paragraph.getStart()).line + 1
            if (intrinsic(tag)) {
              if (boxes.has(tag)) found.push(`${source.name}:${line} <${tag}> 在 :${at} 的 <p> 裡面`)
              if (shields.has(tag)) return
            } else {
              const box = [...rootsOf(source, tag)].filter(t => boxes.has(t))
              if (box.length) found.push(`${source.name}:${line} <${tag}>（最外層是 <${box.join('>、<')}>）在 :${at} 的 <p> 裡面`)
            }
          }
          inside(paragraph, child)
        })
      }
      const walk = (node: ts.Node) => {
        if (ts.isJsxElement(node) && tagOf(node) === 'p') inside(node, node)
        else ts.forEachChild(node, walk)
      }
      walk(source.file)
    }
    return found
  }
  return { problems }
}

test('段落 <p> 裡面不放方塊（<div>、清單、另一個 <p>）：直接寫的、或元件帶進來的都不行', () => {
  const files = list(src).map(f => ({ name: path.relative(root, f).split(path.sep).join('/'), text: readFileSync(f, 'utf8') }))
  assert.ok(files.length > 60 && existsSync(path.join(src, 'components', 'WordLookup.tsx')), '真的有讀到畫面的程式檔')
  const found = project(files).problems()
  assert.deepEqual(found, [], '把外面那層 <p> 換成 <div>（樣式跟著 class 走），或把裡面的方塊移到段落外面：\n' + found.join('\n'))
})

test('這個檢查抓得到查單字框當初的寫法，也不會錯怪合法的寫法', () => {
  const check = (files: Record<string, string>) => project(Object.entries(files).map(([name, text]) => ({ name, text }))).problems()
  const note = `export default function HomographNote({ en }: { en: string }) {
    if (!en) return null
    return <div className="hg-note"><p>{en}</p></div>
  }`
  // What the word box was: a <p> holding a component whose outermost element is a <div>.
  assert.equal(check({
    'src/components/HomographNote.tsx': note,
    'src/components/WordLookup.tsx': `import HomographNote from './HomographNote'
      export const Box = (p: { en: string }) => <p className="st-lookup"><b>{p.en}</b><HomographNote en={p.en} /></p>`,
  }).length, 1)
  assert.equal(check({ 'src/a.tsx': 'export const A = () => <p>文字<div>方塊</div></p>' }).length, 1)
  assert.equal(check({ 'src/a.tsx': 'export const A = (p: { on: boolean }) => <p>{p.on && <ul><li>一</li></ul>}</p>' }).length, 1, '條件顯示的也算')
  assert.equal(check({ 'src/a.tsx': 'const Row = () => <><span>一</span><section>二</section></>\nexport const A = () => <p><Row /></p>' }).length, 1, '元件最外層有好幾個時，其中一個是方塊就算')
  // Fine: the box next to the paragraph, words and buttons inside it, a box inside a button, a component that draws text.
  assert.deepEqual(check({
    'src/components/HomographNote.tsx': note,
    'src/components/WordLookup.tsx': `import HomographNote from './HomographNote'
      export const Box = (p: { en: string }) => <div className="st-lookup"><b>{p.en}</b><HomographNote en={p.en} /></div>`,
  }), [])
  assert.deepEqual(check({ 'src/a.tsx': 'const Word = () => <b>字</b>\nexport const A = () => <><p>文字 <Word /> <button type="button"><span>按鈕</span></button></p><div>方塊</div></>' }), [])
  assert.deepEqual(check({ 'src/a.tsx': 'export const A = () => <p><button type="button"><div>按鈕裡的方塊</div></button></p>' }), [])
})
