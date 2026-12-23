import { toCsv } from './projectMetrics';

export function downloadCsv(filename, headers, rows) {
  // The byte order mark makes Excel read accented names correctly.
  const url = URL.createObjectURL(new Blob(['\uFEFF' + toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
