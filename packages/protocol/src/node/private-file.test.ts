import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readJsonIfExists } from './private-file'

describe('readJsonIfExists', () => {
  it('parses UTF-8 JSON both with and without BOM', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'antumi-private-file-'))
    try {
      const plain = join(dir, 'plain.json')
      const withBom = join(dir, 'bom.json')
      await writeFile(plain, '{"ok":true,"count":2}\n', 'utf8')
      await writeFile(withBom, '\uFEFF{"ok":true,"bom":true}\n', 'utf8')

      expect(await readJsonIfExists(plain)).toEqual({ ok: true, count: 2 })
      expect(await readJsonIfExists(withBom)).toEqual({ ok: true, bom: true })
      expect(await readJsonIfExists(join(dir, 'missing.json'))).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
