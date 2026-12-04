// El salario se calcula como máximo con 12 pax; los pax reales se conservan.
const SALARY_PAX_CAP = 12;

function findSalaryRange(ranges, numPax) {
  const pax = Number(numPax);
  if (!Array.isArray(ranges) || !Number.isFinite(pax)) return null;
  const salaryPax = Math.min(pax, SALARY_PAX_CAP);
  return ranges.find(range => salaryPax >= range.minPax && salaryPax <= range.maxPax) || null;
}

module.exports = { SALARY_PAX_CAP, findSalaryRange };
