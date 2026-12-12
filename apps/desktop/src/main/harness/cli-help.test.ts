import { describe, expect, it } from 'vitest'
import { cliFlagChoices } from './cli-help'

describe('cliFlagChoices', () => {
  it('reads wrapped commander choices', () => {
    const help = `  --permission-mode <mode>              Permission mode to use for the session
                                        (choices: "acceptEdits", "auto",
                                        "bypassPermissions", "manual",
                                        "dontAsk", "plan")
  --permission-prompts <target>         Who answers (choices: "x")`
    expect(cliFlagChoices(help, '--permission-mode')).toEqual(['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'])
  })

  it('reads clap possible values and stops at the next option', () => {
    const help = `  -s, --sandbox <SANDBOX_MODE>
          Select the sandbox policy

          [possible values: read-only, workspace-write, danger-full-access]

      --color <COLOR>
          [possible values: always, never]`
    expect(cliFlagChoices(help, '--sandbox')).toEqual(['read-only', 'workspace-write', 'danger-full-access'])
  })

  it('returns nothing for an absent flag', () => {
    expect(cliFlagChoices('  --other <x>  (choices: "a")', '--sandbox')).toEqual([])
  })
})
