// Characters shown as U+XXXX wherever caller-chosen text is quoted. The rule that flags them is in config/adapt.yaml.
const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

export const showHidden = (text: string): string =>
  text.replace(HIDDEN, (char) => `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`);

// The report is read by PIPELINE's model, so evidence quotes a short span with hidden characters made visible, never a working injection.
export function safeSpanOf(text: string, maxChars: number): string {
  const chars = Array.from(text);
  return showHidden(chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : text);
}
