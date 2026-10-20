import type { AdaptContext } from '../adapt-context.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const windowDays = ({ from, to }: AdaptContext['window']): number => (Date.parse(to) - Date.parse(from)) / DAY_MS;

export const windowRef = ({ from, to }: AdaptContext['window']): string => `${from}..${to}`;
