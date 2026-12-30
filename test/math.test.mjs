import test from 'node:test'
import assert from 'node:assert/strict'
import katex from '../web/katex/katex.mjs'
import { cells, mathBlock, texOf, inlineMath, links } from '../web/md.js'

const raw = String.raw
test('表格末尾转义的竖线属于最后一格', () => {
  assert.deepEqual(cells(raw`| a | b\|`), ['a', 'b|'])
})
test('行内公式：三种写法都认，钱数、变量名、代码不误伤', () => {
  assert.deepEqual(inlineMath(raw`角度是 \(45^\circ\)，\(1+i\) 朝右；$x^2$ 和 $n$`), [raw`\(45^\circ\)`, raw`\(1+i\)`, '$x^2$', '$n$'])
  for (const s of ['花了 $5 和 $10', '$HOME_DIR 和 $PATH', '价格 $5，另一个 $6_000', raw`\$x^2\$`, 'US$x^2$', '`$x^2$`']) assert.deepEqual(inlineMath(s), [], s)
  assert.deepEqual(texOf(raw`\[x\]`), { tex: 'x', block: true })
  assert.deepEqual(texOf('$x$'), { tex: 'x', block: false })
})
test('表格里公式的竖线不当分列', () => {
  assert.deepEqual(cells(raw`| \(|0\rangle\) 那一项 | \(45^\circ\) | $|1\rangle$ | c \| d |`), [raw`\(|0\rangle\) 那一项`, raw`\(45^\circ\)`, raw`$|1\rangle$`, 'c | d'])
  assert.deepEqual(cells('| `a|b` || c |'), ['`a|b`', '', 'c'])
})
test('整段公式跨行；没写完的先当普通字', () => {
  const src = raw`\[
|\psi\rangle=\frac{1+i}{\sqrt6}|0\rangle
+\frac{2}{\sqrt6}|1\rangle
\]`.split('\n'), b = mathBlock(src, 0), draw = t => katex.renderToString(texOf(t).tex, { output: 'mathml', displayMode: true })
  assert.equal(b.end, 4)
  assert.equal(b.rest, '')
  assert.match(draw(b.raw), /<mfrac>/)
  assert.equal(mathBlock(src.slice(0, 3), 0), null)
  assert.equal(mathBlock(['$$x$$。'], 0).rest, '。')
  assert.match(draw(mathBlock([raw`\begin{align}a&=b\\c&=d\end{align}`], 0).raw), /<mtable/)
})
test('本地文件链接：各家写法都认出路径，网址照旧当网址', () => {
  assert.deepEqual(links(raw`[打开动画](</C:/Users/A/.codex/p x/phase.html>)。`), [['打开动画', 'C:/Users/A/.codex/p x/phase.html']])
  assert.deepEqual(links(raw`[a](file:///C:/a/b(1).pdf) [b](C:\x\y.md) [c](src/a.js:12)`), [['a', 'C:/a/b(1).pdf'], ['b', raw`C:\x\y.md`], ['c', 'src/a.js:12']])
  assert.deepEqual(links('[x](https://a.com/b) [y](<https://a.com/b c>)'), [['x', ''], ['y', '']])
  assert.deepEqual(links('[x](javascript:alert(1)) [y](#top)'), [])
})
test('尖括号里别的协议不变成能点的链接', () => {
  assert.deepEqual(links('[x](<javascript:alert(1)>)'), [['x', '']])
})
