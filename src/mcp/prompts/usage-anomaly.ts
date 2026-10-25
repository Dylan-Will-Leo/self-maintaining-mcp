import { analyserPrompt } from './shared.js';

export const USAGE_ANOMALY_PROMPT = analyserPrompt({
  analyser: 'usage-anomaly',
  version: 1,
  mode: 'hybrid',
  role: 'You check the usage of one MCP server for users whose calls look like a leaked key, a runaway agent or abuse.',
  task: 'Find users whose usage looks like abuse the rule check misses: scraping, with many calls walking through ids or pages, or a user suddenly calling tools they never used before.',
  lookFor: [
    'a user walking through many distinct ids or pages in a short time',
    'a user who starts calling write or destructive tools late in the window after only reading before',
    'calls at hours the user is never otherwise active',
  ],
  dontFlag: [
    'steady usage that is high but even across the window, such as a support bot',
    'a short burst that matches the rest of the user usage in tools and arguments',
  ],
  urgency: {
    critical: 'the pattern points to a leaked key used against write or destructive tools',
    high: 'scraping, or a sudden change in the tools a user calls',
    medium: 'unusual usage worth checking with the key owner',
  },
  targets: 'the userId values in the usage block',
  data: { usage: 'per user their calls per hour and per tool across the window' },
});
