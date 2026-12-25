export function toCsv(headers, rows) {
  const escape = (val) => {
    const str = val === null || val === undefined ? '' : String(val);
    // Neutralize formula injection in spreadsheet apps
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [headers.map(escape).join(',')];
  for (const row of rows) {
    lines.push(row.map(escape).join(','));
  }
  return lines.join('\r\n');
}

export function formatDateOnly(date) {
  if (!date) return '';
  return new Date(date).toISOString().slice(0, 10);
}
