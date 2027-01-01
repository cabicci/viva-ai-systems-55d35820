export const MIN_PASSWORD_LENGTH = 8;

// Count Unicode code points as Auth does. Only printable ASCII punctuation counts as a symbol.
export function passwordChecks(value: string) {
  return {
    length: Array.from(value).length >= MIN_PASSWORD_LENGTH,
    uppercase: /[A-Z]/.test(value),
    lowercase: /[a-z]/.test(value),
    digit: /[0-9]/.test(value),
    symbol: /[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/.test(value),
  };
}
