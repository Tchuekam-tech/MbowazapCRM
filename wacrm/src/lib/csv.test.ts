import { expect, it } from 'vitest';
import { toCsv } from './csv';

it('quotes every field', () => {
  expect(toCsv([['a,b', 'say "hi"'], ['line\nbreak', '']])).toBe('"a,b","say ""hi"""\n"line\nbreak",""');
});

it('defuses formulas and leaves phone numbers alone', () => {
  expect(toCsv([['=HYPERLINK("http://x")', '@SUM(1)', '+1+cmd|x', '+237 6 70 00 00 00', '-5']])).toBe(
    `"'=HYPERLINK(""http://x"")","'@SUM(1)","'+1+cmd|x","+237 6 70 00 00 00","-5"`
  );
});
