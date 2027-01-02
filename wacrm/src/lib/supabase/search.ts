/**
 * A "contains `term`, in any of `columns`" filter for PostgREST's `.or()`.
 *
 * The value is quoted: unquoted, a comma or a bracket in what somebody
 * typed ("Doe, John") ends the condition and the request fails. `%` and
 * `_` are searched for literally.
 */
export function containsAny(columns: readonly string[], term: string): string {
  const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
  const quoted = `"${like.replace(/[\\"]/g, '\\$&')}"`;
  return columns.map((column) => `${column}.ilike.${quoted}`).join(',');
}

/** The digits of a term that reads like a phone number, else null. */
export function phoneSearchDigits(term: string): string | null {
  if (!/^[+\d][\d\s().-]*$/.test(term.trim())) return null;
  const digits = term.replace(/\D/g, '');
  return digits.length >= 3 ? digits : null;
}
