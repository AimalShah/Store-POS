import { parseCsv, parseMenuCsv } from '../src/lib/csv.ts';
import { normalizeRows, parseSizes } from '../server/lib/menuImport.js';

describe('parseCsv', () => {
  test('handles quotes, escaped quotes, embedded commas/newlines, CRLF and BOM', () => {
    const text = '\uFEFFname,price\r\n"Pizza, ""Large""",10\r\n"Two\nlines",5\r\n';
    expect(parseCsv(text)).toEqual([
      ['name', 'price'],
      ['Pizza, "Large"', '10'],
      ['Two\nlines', '5'],
    ]);
  });

  test('drops blank lines and keeps a final row with no trailing newline', () => {
    expect(parseCsv('a,b\n\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('parseMenuCsv', () => {
  test('maps header aliases (Section -> category) in any order and case', () => {
    const { rows } = parseMenuCsv('Price,Section,Item\n450,Burgers,Zinger\n');
    expect(rows).toEqual([
      { line: 2, name: 'Zinger', price: '450', cost: '', category: 'Burgers', hot: '', sizes: '' },
    ]);
  });

  test('rejects a file without a name column', () => {
    expect(parseMenuCsv('price,cost\n1,2').error).toBe('missing-name');
  });
});

describe('parseSizes', () => {
  test('parses name:price[:cost] separated by | or ;', () => {
    expect(parseSizes('Small:7:2.5|Large:11')).toEqual({
      sizes: [
        { name: 'Small', price: 7, cost: 2.5 },
        { name: 'Large', price: 11, cost: 0 },
      ],
    });
  });

  test('flags a size without a price and duplicate sizes', () => {
    expect(parseSizes('Small').error).toMatch(/valid price/);
    expect(parseSizes('S:1|s:2').error).toMatch(/Duplicate/);
  });
});

describe('normalizeRows', () => {
  test('a sized product sells from its cheapest size with no base cost (ADR-0003)', () => {
    const { rows, errors } = normalizeRows([
      { name: 'Pizza', price: '999', cost: '50', sizes: 'Small:700:250|Large:1100:450' },
    ]);
    expect(errors).toEqual([]);
    expect(rows[0].price).toBe(700);
    expect(rows[0].cost).toBe(0);
  });

  test('tolerates currency symbols/thousands separators and parses hot flags', () => {
    const { rows } = normalizeRows([{ name: 'Steak', price: 'Rs 1,200.50', hot: 'Yes' }]);
    expect(rows[0]).toMatchObject({ price: 1200.5, hot: true });
  });

  test('reports row-level errors with their CSV line and keeps valid rows', () => {
    const { rows, errors } = normalizeRows([
      { line: 2, name: 'Cola', price: '120' },
      { line: 3, name: '', price: '5' },
      { line: 4, name: 'Water', price: 'abc' },
      { line: 5, name: 'Free', price: '-1' },
      { line: 6, name: 'NoPrice' },
    ]);
    expect(rows.map((r) => r.name)).toEqual(['Cola']);
    expect(errors.map((e) => e.line)).toEqual([3, 4, 5, 6]);
  });
});
