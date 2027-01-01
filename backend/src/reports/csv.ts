export type Cell = string | number | boolean | null | undefined;

/** Text a spreadsheet would read as a formula gets a leading apostrophe (SEC: CSV injection). Numbers stay numbers. */
const cell = (value: Cell): string => {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** UTF-8 with a BOM so Excel reads the Chinese names. */
export const toCsv = (header: string[], rows: Cell[][]): string => `\uFEFF${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
