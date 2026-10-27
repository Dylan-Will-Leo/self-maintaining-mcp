export interface SecretRules {
  readonly minSecretLength: number;
  readonly secretNames: readonly string[];
  readonly keyShapes: readonly { readonly prefix: string; readonly label: string }[];
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const secretNamePattern = ({ secretNames }: SecretRules): RegExp => new RegExp(secretNames.map(escapeRegExp).join('|'), 'i');

const isKeyShaped = (value: string, prefix: string, minSecretLength: number): boolean =>
  value.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(value.slice(prefix.length)) && value.length - prefix.length >= minSecretLength;

export const keyShapeOf = (value: string, rules: SecretRules): SecretRules['keyShapes'][number] | undefined =>
  rules.keyShapes.find(({ prefix }) => isKeyShaped(value, prefix, rules.minSecretLength));

export const redact = (value: string): string => `'${value.slice(0, 2)}…${value.slice(-2)}' (${value.length} characters)`;

const TOKEN = /[A-Za-z0-9_-]+/g;

export function redactSecrets(text: string, rules: SecretRules): string {
  const secretName = secretNamePattern(rules);
  const namedValue = new RegExp(`([A-Za-z_$][\\w$]*)(['"]?\\s*[:=]\\s*['"\`])([^'"\`]{${rules.minSecretLength},})`, 'g');
  const withoutKeys = text.replace(TOKEN, (token) => (keyShapeOf(token, rules) === undefined ? token : redact(token)));
  return withoutKeys.replace(namedValue, (match, name: string, separator: string, value: string) =>
    secretName.test(name) ? `${name}${separator}${redact(value)}` : match,
  );
}
