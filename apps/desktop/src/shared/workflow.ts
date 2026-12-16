import { z } from 'zod'

const identifier = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const values = z.record(z.string(), z.unknown())

export const workflowEvents = ['workItem.statusChanged', 'pullRequest.merged'] as const

export const workflowTriggerSchema = z.union([
  z.object({ manual: z.literal(true) }).strict(),
  z.object({
    schedule: z.string().trim().min(1),
    tz: z.string().refine((value) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: value })
        return true
      } catch {
        return false
      }
    }, 'Invalid time zone'),
    catchUp: z.enum(['skip', 'runOnce']).default('skip'),
  }).strict(),
  z.object({ event: z.enum(workflowEvents), where: values.optional() }).strict(),
])

export const workflowStepSchema = z.object({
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

export const workflowDefinitionSchema = z.object({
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
  definition.steps.forEach(({ id }, index) => {
    if (seen.has(id)) {
      context.addIssue({ code: 'custom', path: ['steps', index, 'id'], message: 'Duplicate step ID' })
    }
    seen.add(id)
  })
  for (const key of definition.inputs?.required ?? []) {
    if (!Object.hasOwn(definition.inputs!.properties, key)) {
      context.addIssue({ code: 'custom', path: ['inputs', 'required'], message: `Unknown input "${key}"` })
    }
  }
})

export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>
export type WorkflowStep = z.infer<typeof workflowStepSchema>
