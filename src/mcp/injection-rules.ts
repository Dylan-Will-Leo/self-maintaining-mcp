import type { InjectionRule } from './adapt-settings.js';

export const scanForInjection = (rules: readonly InjectionRule[], text: string): string[] =>
  rules
    .filter(({ pattern }) => pattern.test(text))
    .map(({ id }) => id)
    .sort();
