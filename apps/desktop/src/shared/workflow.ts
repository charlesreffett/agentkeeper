import { z } from 'zod'
import type { bindTranslate } from './i18n/messages'

export const supportedWorkflowSteps = ['action', 'wait', 'agent', 'gate'] as const

const identifier = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const values = z.record(z.string(), z.unknown())

export const workflowEvents = ['workItem.statusChanged', 'pullRequest.merged'] as const

export function createWorkflowDefinitionSchema(t: ReturnType<typeof bindTranslate>) {
  const workflowTriggerSchema = z.union([
    z.object({ manual: z.literal(true) }).strict(),
    z.object({
      schedule: z.string().trim().min(1),
      tz: z.string().superRefine((value, context) => {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: value })
        } catch {
          context.addIssue({ code: 'custom', message: t('errors.workflows.invalidTimeZone') })
        }
      }),
      catchUp: z.enum(['skip', 'runOnce']).default('skip'),
    }).strict(),
    z.object({ event: z.enum(workflowEvents), where: values.optional() }).strict(),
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
export type WorkflowStep = WorkflowDefinition['steps'][number]
