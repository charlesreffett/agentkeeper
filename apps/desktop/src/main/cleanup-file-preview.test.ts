import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { previewCleanupFiles } from './cleanup-file-preview'

it('counts paths beyond the sample and preserves filenames containing newlines', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'cleanup-preview-'))
  try {
    execFileSync('git', ['init', '-q', cwd])
    for (const name of ['a', 'b', 'c\nd']) writeFileSync(join(cwd, name), 'data')
    const result = await previewCleanupFiles(cwd, ['ls-files', '-z', '--others', '--exclude-standard'], 2)
    expect(result.fileCount).toBe(3)
    expect(result.files).toHaveLength(2)
    expect(result.error).toBeUndefined()
    const all = await previewCleanupFiles(cwd, ['ls-files', '-z', '--others', '--exclude-standard'])
    expect(all.files).toContain('c\nd')
    const failed = await previewCleanupFiles(cwd, ['invalid-subcommand'])
    expect(failed.error).toContain('preview is incomplete')
  } finally { rmSync(cwd, { recursive: true, force: true }) }
})
