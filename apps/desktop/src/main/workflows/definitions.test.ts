import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadWorkflows, parseWorkflow, renderWorkflowValue } from './definitions'

const source = `---
name: Delivery
triggers:
  - manual: true
steps:
  - id: check
    type: action
    with: {}
---
Delivery instructions
`

describe('workflow definitions', () => {
  it('reads frontmatter and reports invalid step paths', () => {
    const meta = { id: 'delivery', scope: 'project', path: 'delivery.md' } as const
    const file = parseWorkflow(source.replaceAll('\n', '\r\n'), meta)
    expect(file.definition?.steps[0]?.id).toBe('check')
    expect(file.body.trim()).toBe('Delivery instructions')
    expect(parseWorkflow(source.replace('type: action', 'type: typo'), meta).errors[0]).toContain('steps.0.type')
    expect(parseWorkflow('Missing frontmatter', meta).definition).toBeNull()
  })

  it('prefers project files including invalid overrides', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentkeeper-workflows-'))
    try {
      const home = path.join(root, 'home')
      const project = path.join(root, 'project')
      for (const [base, contents] of [[home, source], [project, 'broken']] as const) {
        const folder = path.join(base, '.agentkeeper/workflows')
        await fs.mkdir(folder, { recursive: true })
        await fs.writeFile(path.join(folder, 'delivery.md'), contents)
      }
      expect(await loadWorkflows(project, home)).toMatchObject([{ id: 'delivery', scope: 'project', definition: null }])
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  it('preserves typed values and interpolates prior outputs', () => {
    expect(renderWorkflowValue({
      count: '${{ inputs.count }}',
      message: 'Check: ${{ steps.check.output.status }}',
    }, { count: 3 }, { check: { status: 'passed' } })).toEqual({ count: 3, message: 'Check: passed' })
    expect(() => renderWorkflowValue('${{ inputs.constructor }}', {}, {})).toThrow('Unknown workflow expression')
  })
})

it('reports unavailable executors during authoring', () => {
  for (const type of ['agency', 'plugin', 'cleanup']) {
    const file = parseWorkflow(source.replace('type: action', `type: ${type}`), { id: 'unsupported', scope: 'project', path: 'test.md' })
    expect(file.definition).toBeNull()
    expect(file.errors.join(' ')).toContain('executor unavailable')
  }
})
