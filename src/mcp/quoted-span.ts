// Characters shown as U+XXXX wherever caller-chosen text is quoted. The rule that flags them is in config/adapt.yaml.
const HIDDEN = /[\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}-\u{2064}\u{2066}-\u{2069}\u{FEFF}\u{E0000}-\u{E007F}]/gu;

export const showHidden = (text: string): string =>
  text.replace(HIDDEN, (char) => `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`);

// The report is read by PIPELINE's model, so evidence quotes a short span with hidden characters made visible, never a working injection.
export function safeSpanOf(text: string, maxChars: number): string {
  const chars = Array.from(text);
  return showHidden(chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : text);
}
