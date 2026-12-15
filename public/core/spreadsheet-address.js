/** Convert workbook coordinates and A1 addresses without loading a workbook. */
export function columnName(index) {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + (value - 1) % 26) + name;
  }
  return name;
}

export function cellAddress(row, column) {
  return `${columnName(column)}${row + 1}`;
}

export function parseCellAddress(address) {
  const match = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})$/.exec(String(address));
  if (!match) return null;
  let column = 0;
  for (const character of match[1].toUpperCase()) column = column * 26 + character.charCodeAt(0) - 64;
  return {row:Number(match[2]) - 1,column:column - 1};
}
