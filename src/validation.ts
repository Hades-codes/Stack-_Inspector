export const INT64_MIN_STR = '-9223372036854775808';
export const INT64_MAX_STR = '9223372036854775807';
export const MAX_INPUT_LENGTH = 21; // Longest valid value is 20 chars ("-9223372036854775808").

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
// Strictly ASCII digits only (never Unicode \d).
const ASCII_CANONICAL_INT = /^-?(0|[1-9][0-9]*)$/;
const ASCII_DIGITS_ONLY = /^-?[0-9]+$/;

export type ValidationResult =
  | { valid: true; value: string }
  | { valid: false; message: string };

/**
 * Validates input strictly as a canonical signed 64-bit decimal integer
 * using BigInt so values near INT64_MIN/INT64_MAX never lose precision.
 */
export function validateInt64Input(raw: string): ValidationResult {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return { valid: false, message: 'Enter a value' };
  }

  if (trimmed.length > 25) {
    return {
      valid: false,
      message: `Value is too long (${trimmed.length} characters). Max valid length is 20.`,
    };
  }

  if (trimmed === '-0') {
    return { valid: false, message: '"-0" is not valid. Enter "0" instead.' };
  }

  if (trimmed.startsWith('+')) {
    return { valid: false, message: 'Do not include a leading "+" sign.' };
  }

  if (/^-?0[xX]/.test(trimmed)) {
    return { valid: false, message: 'Hexadecimal notation is not allowed.' };
  }

  if (/[eE]/.test(trimmed)) {
    return { valid: false, message: 'Scientific notation (exponent) is not allowed.' };
  }

  if (trimmed.includes('.')) {
    return { valid: false, message: 'Decimal values are not allowed. Enter a whole integer.' };
  }

  if (!ASCII_DIGITS_ONLY.test(trimmed)) {
    return { valid: false, message: 'Enter ASCII digits 0-9 only, with an optional leading "-".' };
  }

  if (!ASCII_CANONICAL_INT.test(trimmed)) {
    return { valid: false, message: 'Leading zeros are not allowed (for example, use "7" not "007").' };
  }

  const parsed = BigInt(trimmed);
  if (parsed < INT64_MIN || parsed > INT64_MAX) {
    return {
      valid: false,
      message: `Value must be between ${INT64_MIN_STR} and ${INT64_MAX_STR}.`,
    };
  }

  return { valid: true, value: trimmed };
}
