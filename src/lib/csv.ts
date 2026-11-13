// Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF, BOM, embedded
// newlines). No dependency: the menu files are small and this keeps the
// installer lean.
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  // Drop fully blank lines
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export const MENU_CSV_FIELDS = ['name', 'price', 'cost', 'category', 'hot', 'sizes'] as const;
export type MenuCsvField = (typeof MENU_CSV_FIELDS)[number];
export type MenuCsvRow = { line: number } & Record<MenuCsvField, string>;

const HEADER_ALIASES: Record<string, MenuCsvField> = {
  name: 'name',
  product: 'name',
  item: 'name',
  price: 'price',
  cost: 'cost',
  category: 'category',
  section: 'category',
  hot: 'hot',
  special: 'hot',
  dailyspecial: 'hot',
  sizes: 'sizes',
  variants: 'sizes',
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, '');

export function parseMenuCsv(text: string): { rows: MenuCsvRow[]; error?: string } {
  const table = parseCsv(text);
  if (!table.length) return { rows: [], error: 'empty' };

  const map: Partial<Record<number, MenuCsvField>> = {};
  table[0].forEach((h, i) => {
    const f = HEADER_ALIASES[norm(h)];
    if (f && !Object.values(map).includes(f)) map[i] = f;
  });
  if (!Object.values(map).includes('name')) return { rows: [], error: 'missing-name' };

  const rows: MenuCsvRow[] = table.slice(1).map((cells, r) => {
    const row = { line: r + 2, name: '', price: '', cost: '', category: '', hot: '', sizes: '' } as MenuCsvRow;
    cells.forEach((c, i) => {
      const f = map[i];
      if (f) row[f] = c.trim();
    });
    return row;
  });
  return { rows };
}

export const MENU_CSV_TEMPLATE =
  'name,price,cost,category,hot,sizes\n' +
  'Zinger Burger,450,210,Burgers,yes,\n' +
  'Cola,120,60,Drinks,,\n' +
  '"Pizza, Margherita",,,Pizzas,,Small:700:250|Large:1100:450\n';
