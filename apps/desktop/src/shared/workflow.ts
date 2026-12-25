import { z } from 'zod'
import { parseCron } from './cron'
import type { bindTranslate } from './i18n/messages'

export const supportedWorkflowSteps = ['action', 'wait', 'agent', 'gate'] as const

const identifier = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const values = z.record(z.string(), z.unknown())

const field = z.string().trim().min(1).max(299)

/** What providers send. Every value comes from outside and is only ever compared or shown. */
export const mergedPullRequest = z.object({
  repo: field.regex(/^[\w.-]+\/[\w.-]+$/),
  number: z.number().int().positive(),
  headBranch: field,
  baseBranch: field,
  headSha: field.regex(/^[a-f0-9]{40,64}$/i),
}).strict()
export const changedWorkItem = z.object({
  workItemId: field,
  statusCategory: z.enum(['todo', 'in-progress', 'done']),
}).strict()

export function createWorkflowDefinitionSchema(t: ReturnType<typeof bindTranslate>) {
  const workflowTriggerSchema = z.union([
    z.object({ manual: z.literal(true) }).strict(),
    z.object({
      schedule: z.string().trim().max(200)
        .refine((value) => parseCron(value) !== null, { message: t('errors.workflows.invalidSchedule') })
        .transform((value) => value.replace(/\s+/g, ' ')),
      tz: z.string().superRefine((value, context) => {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: value })
        } catch {
          context.addIssue({ code: 'custom', message: t('errors.workflows.invalidTimeZone') })
        }
      }),
      catchUp: z.enum(['skip', 'runOnce']).default('skip'),
    }).strict(),
    z.object({ event: z.literal('pullRequest.merged'), where: mergedPullRequest.partial().optional() }).strict(),
    z.object({ event: z.literal('workItem.statusChanged'), where: changedWorkItem.partial().optional() }).strict(),
  ])

  const workflowStepSchema = z.object({
    id: identifier,
    type: z.enum(['agent', 'agency', 'action', 'gate', 'plugin', 'cleanup', 'wait']),
    with: values,
    if: z.union([z.boolean(), z.string()]).optional(),
    retry: z.object({
      max: z.number().int().nonnegative(),
      backoff: z.number().nonnegative(),
    }).optional(),
    timeoutSec: z.number().positive().optional(),
    idempotent: z.boolean().default(false),
  }).strict()

  return z.object({
    name: z.string().trim().min(1),
    triggers: z.array(workflowTriggerSchema).min(1),
    inputs: z.object({
      type: z.literal('object'),
      properties: z.record(identifier, z.object({
        type: z.enum(['string', 'number', 'integer', 'boolean', 'object', 'array']),
        description: z.string().optional(),
        default: z.unknown().optional(),
      }).strict()),
      required: z.array(identifier).optional(),
    }).strict().optional(),
    steps: z.array(workflowStepSchema).min(1),
    allowOverlap: z.boolean().default(false),
  }).strict().superRefine((definition, context) => {
    const seen = new Set<string>()
    definition.steps.forEach(({ id, type }, index) => {
      if (!(supportedWorkflowSteps as readonly string[]).includes(type)) {
        context.addIssue({ code: 'custom', path: ['steps', index, 'type'], message: t('errors.workflows.executorUnavailable', { step: type }) })
      }
      if (seen.has(id)) {
        context.addIssue({ code: 'custom', path: ['steps', index, 'id'], message: t('errors.workflows.duplicateStepId') })
      }
      seen.add(id)
    })
    for (const key of definition.inputs?.required ?? []) {
      if (!Object.hasOwn(definition.inputs!.properties, key)) {
        context.addIssue({ code: 'custom', path: ['inputs', 'required'], message: t('errors.workflows.unknownInput', { key }) })
      }
    }
  })
}

export type WorkflowDefinition = z.infer<ReturnType<typeof createWorkflowDefinitionSchema>>
export type WorkflowTrigger = WorkflowDefinition['triggers'][number]
export type WorkflowStep = WorkflowDefinition['steps'][number]
