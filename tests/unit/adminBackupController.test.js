const { csvCell } = require('../../src/controllers/adminBackupController');

describe('backup CSV safety', () => {
  test('quotes cells and doubles embedded quotes', () => {
    expect(csvCell('Coffee "Large"')).toBe('"Coffee ""Large"""');
  });
  test.each(['=1+1', '+SUM(A1:A2)', '-2+3', '@cmd'])('neutralizes spreadsheet formulas: %s', (value) => {
    expect(csvCell(value)).toMatch(/^"'/);
  });
  test('converts nullish values to empty cells', () => {
    expect(csvCell(null)).toBe('""');
  });
});
