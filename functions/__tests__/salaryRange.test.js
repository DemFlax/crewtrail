const { findSalaryRange } = require('../src/salary-range');
const ranges = [
  { minPax: 1, maxPax: 6, pagoNeto: 50 },
  { minPax: 7, maxPax: 12, pagoNeto: 70 }
];
test.each([12, 13, 17, 18, 53, 99])('%i pax cobra lo mismo que 12', pax => {
  expect(findSalaryRange(ranges, pax)?.pagoNeto).toBe(70);
});
test('conserva los tramos inferiores y no transforma huecos o tablas vacías en salarios', () => {
  expect(findSalaryRange(ranges, 5)?.pagoNeto).toBe(50);
  expect(findSalaryRange(ranges, '18')?.pagoNeto).toBe(70);
  expect(findSalaryRange([], 18)).toBeNull();
  expect(findSalaryRange([{ minPax: 1, maxPax: 11, pagoNeto: 50 }], 18)).toBeNull();
});
