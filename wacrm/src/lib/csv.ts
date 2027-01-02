/** Starts a formula in Excel, Sheets and LibreOffice. */
const FORMULA = /^[=+\-@\t\r]/;
const PHONE_OR_NUMBER = /^[+-]?[\d\s().-]+$/;

/**
 * Rows as CSV, every field quoted (RFC 4180). Names come from people's
 * WhatsApp profiles, so a value a spreadsheet would run as a formula is
 * turned into text.
 */
export function toCsv(rows: string[][]): string {
  const cell = (value: string) => {
    const safe = FORMULA.test(value) && !PHONE_OR_NUMBER.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return rows.map((row) => row.map(cell).join(',')).join('\n');
}
