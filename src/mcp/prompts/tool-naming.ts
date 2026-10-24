import { analyserPrompt } from './shared.js';

export const TOOL_NAMING_PROMPT = analyserPrompt({
  analyser: 'tool-naming',
  version: 1,
  mode: 'model-only',
  role: 'You check whether an AI agent can tell what each tool of one MCP server does from its name and description alone.',
  task: 'Find tools whose name or description is vague, inconsistent with the other tools, or misleading about what the tool does. For each one, suggest a clearer name or description.',
  lookFor: [
    'names that say nothing about the action, such as data or handle',
    'names that use a different verb or noun style from the other tools for the same kind of action',
    'descriptions that only repeat the name, or that leave out what the tool returns',
    'names or descriptions that suggest a read when the tool changes data, or the other way round',
  ],
  dontFlag: [
    'snake_case verb_noun names whose description matches what the tool does',
    'short descriptions that are still clear',
    'parameters without descriptions: another analyser covers schemas',
    'two tools that do the same thing: another analyser covers overlap',
  ],
  urgency: {
    medium: 'the name or description says the tool does something it does not, so agents will call it wrongly',
    low: 'any other vague or inconsistent name or description',
  },
  targets: 'the tool names in the tools block',
  data: { tools: 'every tool with its name, description and input schema' },
});
