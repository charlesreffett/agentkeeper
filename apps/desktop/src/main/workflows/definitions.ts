import { t } from '../translate'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parse } from 'yaml'
import { createWorkflowDefinitionSchema, type WorkflowDefinition } from '../../shared/workflow'

const workflowDefinitionSchema = createWorkflowDefinitionSchema(t)

const directory = '.agentkeeper/workflows'

export interface WorkflowFile {
  id: string
  scope: 'global' | 'project'
  path: string
  source: string
  hash: string
  body: string
  definition: WorkflowDefinition | null
  errors: string[]
}

export function parseWorkflow(source: string, meta: Pick<WorkflowFile, 'id' | 'scope' | 'path'>): WorkflowFile {
  const file: WorkflowFile = {
    ...meta,
    source,
    hash: createHash('sha256').update(source).digest('hex'),
    body: '',
    definition: null,
    errors: [],
  }
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(source)
  if (!frontmatter || frontmatter.index !== 0) {
    file.errors.push(t('errors.workflows.expectedFrontmatter'))
    return file
  }
  file.body = source.slice(frontmatter[0].length)
  try {
    const result = workflowDefinitionSchema.safeParse(parse(frontmatter[1] ?? '', { maxAliasCount: 0 }))
    if (result.success) file.definition = result.data
    else file.errors = result.error.issues.map((issue) => `${issue.path.join('.') || 'frontmatter'}: ${issue.message}`)
  } catch (error) {
    file.errors.push(error instanceof Error ? error.message : String(error))
  }
  return file
}

export async function loadWorkflows(projectPath: string, home = os.homedir()): Promise<WorkflowFile[]> {
  const workflows = new Map<string, WorkflowFile>()
  for (const scope of ['global', 'project'] as const) {
    const folder = path.join(scope === 'global' ? home : projectPath, directory)
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-zA-Z0-9_-]+\.md$/.test(entry.name)) continue
      const id = entry.name.slice(0, -3)
      const filename = path.join(folder, entry.name)
      const meta = { id, scope, path: filename }
      try {
        workflows.set(id, parseWorkflow(await fs.readFile(filename, 'utf8'), meta))
      } catch (error) {
        const file = parseWorkflow('', meta)
        file.errors = [error instanceof Error ? error.message : String(error)]
        workflows.set(id, file)
      }
    }
  }
  return [...workflows.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export function renderWorkflowValue(
  value: unknown,
  inputs: Record<string, unknown>,
  outputs: Record<string, unknown>,
): unknown {
  if (Array.isArray(value)) return value.map((item) => renderWorkflowValue(item, inputs, outputs))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renderWorkflowValue(item, inputs, outputs)]))
  }
  if (typeof value !== 'string') return value

  const resolve = (expression: string): unknown => {
    const [root, id, ...parts] = expression.trim().split('.')
    const values = root === 'inputs' ? inputs : outputs
    if (!id || !Object.hasOwn(values, id) || (root !== 'inputs' && (root !== 'steps' || parts.shift() !== 'output'))) {
      throw new Error(t('errors.workflows.unknownExpression', { expression }))
    }
    let result = values[id]
    for (const part of parts) {
      if (result === null || typeof result !== 'object' || !Object.hasOwn(result, part)) {
        throw new Error(t('errors.workflows.unknownExpression', { expression }))
      }
      result = (result as Record<string, unknown>)[part]
    }
    return result
  }
  const whole = /^\$\{\{([^{}]+)\}\}$/.exec(value)
  if (whole) return resolve(whole[1] ?? '')
  return value.replace(/\$\{\{([^{}]+)\}\}/g, (_, expression: string) => {
    const result = resolve(expression)
    return typeof result === 'string' ? result : JSON.stringify(result) ?? ''
  })
}
