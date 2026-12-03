// Quotes a CSV cell and neutralizes spreadsheet formulas by prefixing "'" to values
// that start with = + - @ tab or CR. Plain numbers such as "+18585550123" or "-5"
// cannot run as formulas, so they are left as they are.
const PLAIN_NUMBER = /^[+-]?\d[\d\s().-]*$/;

const csvCell = (value) => {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text) && !PLAIN_NUMBER.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
};

module.exports = { csvCell };
