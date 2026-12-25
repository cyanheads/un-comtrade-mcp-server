/**
 * tests/fixtures/read-trade-table.ts — decode the named JSON cells and hoisted shared values
 * in a trade record table.
 */

const SHARED_PREFIX = '**Same on every row:** ';

function parseSharedLine(line: string): [string, unknown][] {
  const entries: [string, unknown][] = [];
  let cursor = SHARED_PREFIX.length;
  while (cursor < line.length) {
    const spaceIndex = line.indexOf(' `', cursor);
    if (spaceIndex === -1) {
      throw new Error(`Malformed shared-values entry at offset ${cursor}: ${line.slice(cursor)}`);
    }
    const field = line.slice(cursor, spaceIndex);
    if (field.length === 0) {
      throw new Error(`Empty field name in shared-values line at offset ${cursor}`);
    }
    const literalStart = spaceIndex + 2;
    const literalEnd = line.indexOf('`', literalStart);
    if (literalEnd === -1) {
      throw new Error(`Unterminated literal for shared field "${field}"`);
    }
    entries.push([field, JSON.parse(line.slice(literalStart, literalEnd))]);
    cursor = literalEnd + 1;
    if (cursor < line.length) {
      if (!line.startsWith(', ', cursor)) {
        throw new Error(
          `Expected ", " separator after shared field "${field}" at offset ${cursor}`,
        );
      }
      cursor += 2;
      if (cursor === line.length) {
        throw new Error(`Trailing ", " after shared field "${field}"`);
      }
    }
  }
  return entries;
}

export function readTradeTable(text: string): Record<string, unknown>[] {
  const allLines = text.split('\n');
  const sharedLines = allLines.filter((line) => line.startsWith(SHARED_PREFIX));
  if (sharedLines.length > 1) {
    throw new Error(`Expected at most one shared-values line, found ${sharedLines.length}`);
  }
  const sharedEntries = sharedLines[0] === undefined ? [] : parseSharedLine(sharedLines[0]);
  const sharedKeys = new Set(sharedEntries.map(([field]) => field));

  const lines = allLines.filter((line) => line.startsWith('| '));
  const split = (line: string) =>
    line
      .slice(2, -2)
      .split(' | ')
      .map((cell) => cell.trim());
  const header = lines[0];
  if (header === undefined) {
    if (sharedEntries.length > 0) {
      throw new Error('Found shared-values line without a trade table');
    }
    return [];
  }
  const names = split(header);
  for (const name of names) {
    if (sharedKeys.has(name)) {
      throw new Error(`Field "${name}" appears in both the shared-values line and the table`);
    }
  }
  return lines.slice(2).map((line) => {
    const entries: [string, unknown][] = [...sharedEntries];
    for (const [index, cell] of split(line).entries()) {
      if (cell.length === 0) continue;
      const name = names[index];
      if (name === undefined) {
        throw new Error(`Extra cell at column ${index} in table row`);
      }
      entries.push([name, JSON.parse(cell.slice(1, -1))]);
    }
    return Object.fromEntries(entries);
  });
}
