export const MIN_SECRET_LENGTH = 16;

export const SECRET_NAME = /key|secret|token|password/i;

export const KEY_SHAPES = [
  { prefix: 'sk_live_', label: 'an sk_live_ key' },
  { prefix: 'sk-', label: 'an sk- key' },
  { prefix: 'ghp_', label: 'a ghp_ key' },
  { prefix: 'AKIA', label: 'an AKIA key' },
] as const;

export const isKeyShaped = (value: string, prefix: string): boolean =>
  value.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(value.slice(prefix.length)) && value.length - prefix.length >= MIN_SECRET_LENGTH;

export const redact = (value: string): string => `'${value.slice(0, 2)}…${value.slice(-2)}' (${value.length} characters)`;

const TOKEN = /[A-Za-z0-9_-]+/g;
const NAMED_VALUE = new RegExp(`([A-Za-z_$][\\w$]*)(['"]?\\s*[:=]\\s*['"\`])([^'"\`]{${MIN_SECRET_LENGTH},})`, 'g');

export function redactSecrets(text: string): string {
  const withoutKeys = text.replace(TOKEN, (token) => (KEY_SHAPES.some(({ prefix }) => isKeyShaped(token, prefix)) ? redact(token) : token));
  return withoutKeys.replace(NAMED_VALUE, (match, name: string, separator: string, value: string) =>
    SECRET_NAME.test(name) ? `${name}${separator}${redact(value)}` : match,
  );
}
