import { expect, it } from 'vitest'
import ts from 'typescript'
import baseline from '../docs/contracts.ts?raw'
import contract from '../src/ui/contracts.ts?raw'

it('保留封版 Props 契约', () => expect(contract).toBe(baseline))

it('展示层只能依赖本层和 React，网络与游戏计时由宿主提供', () => {
  const files = import.meta.glob<string>('../src/ui/**/*.{tsx,ts}', {
    query: '?raw',
    import: 'default',
    eager: true,
  })
  for (const [name, source] of Object.entries(files)) {
    for (const dependency of ts.preProcessFile(source).importedFiles) {
      expect(dependency.fileName, name).toMatch(
        /^(react(?:-dom)?(?:\/|$)|\.\/)/,
      )
    }
    const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true)
    const restricted = new Set([
      'Phaser',
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'setTimeout',
      'setInterval',
      'requestAnimationFrame',
    ])
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node))
        expect(restricted.has(node.text), name + ' ' + node.text).toBe(false)
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
})
