import { toCsv } from './csv';

describe('toCsv', () => {
  it('starts with a BOM, quotes what needs it and ends every line with CRLF', () => {
    expect(toCsv(['a', 'b'], [['中文, 逗号', 'say "hi"'], ['line\nbreak', null]])).toBe('\uFEFFa,b\r\n"中文, 逗号","say ""hi"""\r\n"line\nbreak",\r\n');
  });

  it('defuses cells a spreadsheet would run as a formula, but leaves numbers alone', () => {
    expect(toCsv(['x'], [['=1+1'], ['+1 805'], ['-2'], ['@cmd'], ['\t=1'], [-2]])).toBe("\uFEFFx\r\n'=1+1\r\n'+1 805\r\n'-2\r\n'@cmd\r\n'\t=1\r\n-2\r\n");
  });
});
