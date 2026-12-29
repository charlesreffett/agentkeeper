import { describe, expect, it } from 'vitest'
import { isQuestionTool } from './question-tools'

describe('isQuestionTool', () => {
  it.each(['ask_user', 'AskUserQuestion', 'ask_user_question', 'request_user_input', 'request_user_input_async', 'question'])('knows %s', (name) => {
    expect(isQuestionTool(name)).toBe(true)
  })

  it.each(['ask_user_permission', 'list_questions', 'mcp__survey__question', 'Bash', '', undefined])('ignores %s', (name) => {
    expect(isQuestionTool(name)).toBe(false)
  })
})
