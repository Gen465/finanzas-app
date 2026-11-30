// Test stand-in for SheetJS: the "xls" bytes are JSON rows, so the upload / re-parse path is exercised without the real library.
// The real reader is checked separately against synthetic .xls files (see PLAN.md).
window.XLSX = {
  read(u8) { const rows = JSON.parse(new TextDecoder().decode(u8)); return { SheetNames: ['Sheet0'], Sheets: { Sheet0: rows } }; },
  utils: { sheet_to_json(rows) { return rows; } }
};
