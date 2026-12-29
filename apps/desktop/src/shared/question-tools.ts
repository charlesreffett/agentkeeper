/**
 * Names compared without case, `_` or `-`: Copilot `ask_user`; Claude Code
 * `AskUserQuestion` and Grok `ask_user_question`; Codex `request_user_input`
 * and its variant that does not wait; OpenCode `question`.
 */
const QUESTION_TOOLS = new Set(['askuser', 'askuserquestion', 'requestuserinput', 'requestuserinputasync', 'question'])

export function isQuestionTool(name: string | undefined): boolean {
  return !!name && QUESTION_TOOLS.has(name.toLowerCase().replace(/[_-]/g, ''))
}
