import type { Plan, PlanStep } from '../ipc-contract'

export function buildJobPrompt(plan: Plan, step: PlanStep | null, instructions: string, branch: string): string {
  const assignment = [
    step ? `Step: ${step.title} (stepId: ${step.id})` : null,
    step?.instructions ? step.instructions : null,
    instructions.trim() || null,
  ].filter(Boolean).join('\n')
  return `You are one job on plan "${plan.title}" (${plan.planRef ?? plan.id}), plan id ${plan.id}.
You work in your own git worktree on branch ${branch}. Other jobs may be working on the same plan in parallel.

Start by calling get_plan to read the brief, the steps, and what the other jobs are doing.

Your assignment:
${assignment || 'Pick the next unassigned pending step from the plan.'}

Working rules:
- Call report_progress with state "working" when you start${step ? ` (stepId "${step.id}")` : ''} and at meaningful milestones, "blocked" if you need a human or another job, and "done" when finished.
- Commit your work on this branch.
- Before any git push, call review_push. Push only a HEAD it approved; any new commit needs a new review.`
}

function buildStepsText(steps: PlanStep[]): { text: string; hasGates: boolean } {
  let hasGates = false
  const text = steps
    .map((s, i) => {
      const lines = [
        `${i + 1}. ${s.title} — ${s.summary ?? s.title}`,
        `   Instructions: ${s.instructions ?? s.title}`,
      ]
      if (s.filesInScope?.length) lines.push(`   Files in scope: ${s.filesInScope.join(', ')}`)
      if (s.context) lines.push(`   Additional context: ${s.context}`)
      if (s.requiresApproval) {
        hasGates = true
        lines.push(`   ⚠ Approval gate: mark this step complete, set plan status="planned", then stop`)
      }
      return lines.join('\n')
    })
    .join('\n')
  return { text, hasGates }
}

export function buildPlanExecutionPrompt(cur: Plan): string {
  const { text: stepsText, hasGates } = buildStepsText(cur.steps)
  const gateNote = hasGates
    ? '\n\nIMPORTANT: Steps marked with ⚠ Approval gate require you to stop after completing them. Mark the step complete, call update_plan with status="planned", then stop. The user will review and manually resume.'
    : ''
  const prompt = `Execute the following implementation plan step by step.

Plan: ${cur.title} (${cur.planRef ?? cur.id})

Steps:
${stepsText}

Execute each step in sequence (run parallel:true steps concurrently where safe). Mark steps complete as you finish each one using the update_plan MCP tool with id "${cur.id}". Before any git push, call review_push and push only a HEAD it approved.${gateNote}`
  return prompt
}

export function buildRemainingStepsPrompt(cur: Plan): string {
  const incompleteSteps = cur.steps.filter(s => s.status !== 'complete' && s.status !== 'skipped')
  const { text: stepsText, hasGates } = buildStepsText(incompleteSteps)
  const gateNote = hasGates
    ? '\n\nIMPORTANT: Steps marked with ⚠ Approval gate require you to stop after completing them. Mark the step complete, call update_plan with status="planned", then stop. The user will review and manually resume.'
    : ''
  const prompt = `Execute the following remaining implementation plan steps.

Plan: ${cur.title} (${cur.planRef ?? cur.id})
Note: Some earlier steps have already been completed. Resume from the first step below.

Remaining Steps:
${stepsText}

Execute each step in sequence. Mark steps complete using the update_plan MCP tool with id "${cur.id}".${gateNote}`
  return prompt
}

export function buildPlanRevisionPrompt(cur: Plan): string {
  const existingSteps = cur.steps.map((s, i) => `  [${i + 1}] ${s.title}`).join('\n')
  const prompt = `Revise the steps of an existing plan. Do NOT call create_plan — the plan already exists.

Plan id: "${cur.id}"
Plan: ${cur.planRef ?? cur.id} — ${cur.title}
Original prompt (must not change): "${cur.prompt ?? ''}"
Current steps:
${existingSteps}

Call update_plan with id "${cur.id}" to replace the steps with a better set.

The patch must have exactly this structure (no other top-level keys):
{
  "status": "planned",
  "estimatedMinutes": <sum of all step estimatedMinutes>,
  "steps": [
    {
      "title": "concise actionable step title",
      "summary": "one-line description of what this step does",
      "instructions": "detailed instructions for the agent executing this step",
      "filesInScope": ["path/to/relevant/file.ts"],
      "model": "default",
      "estimatedMinutes": 10,
      "agent": "main",
      "parallel": false,
      "status": "pending"
    }
  ]
}

Guidelines:
- model: haiku for reads/audits, sonnet for implementation, opus for architecture
- agent: explorer | main | qa | doc
- parallel: true if the step can safely run concurrently with its neighbours
- Aim for 4–8 focused, concrete steps — no filler
- Do NOT include prompt, title, planRef, or workItem in the patch`
  return prompt
}

export function buildNewPlanPrompt(planId: string, ref: string, title: string, planTitle: string, description: string): string {
  const prompt = `Analyze this task and create a detailed implementation plan.
Task: ${ref} — ${title}${description ? `\nDescription: ${description}` : ''}

A draft plan has been created with id "${planId}".
Update it by calling the update_plan MCP tool with id "${planId}" and the full plan.

The plan must have this structure:
{
  "status": "planned",
  "estimatedMinutes": <sum of all step estimatedMinutes>,
  "steps": [
    {
      "title": "concise actionable step title",
      "summary": "one-line description of what this step does",
      "instructions": "detailed instructions for the agent executing this step",
      "filesInScope": ["path/to/relevant/file.ts"],
      "model": "default",
      "estimatedMinutes": 10,
      "agent": "main",
      "parallel": false,
      "status": "pending"
    }
  ]
}

Guidelines:
- model: haiku for reads/audits, sonnet for implementation, opus for architecture
- agent: explorer | main | qa | doc
- parallel: true if the step can safely run concurrently with its neighbours
- Aim for 4–8 focused, concrete steps — no filler
- Keep externalRef "${ref}", title "${planTitle}", workItemId ""`
  return prompt
}
