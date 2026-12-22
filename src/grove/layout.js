// The plantation as the farm describes it: 94 rows, about 3,000 palms, about 10 ft apart,
// with a straight track down the middle. This is a schematic, not a survey.

export const FT = 0.3048;
export const SPACING = 10 * FT; // metres between palms, and between rows
export const ROWS = 94;
export const HALF = ROWS / 2; // 47 rows on each side of the track
export const PER_ROW = 32; // 94 x 32 = 3,008 palms
export const TOTAL = ROWS * PER_ROW;
export const DEPTH = (PER_ROW - 1) * SPACING; // length of a row
export const WIDTH = ROWS * SPACING; // across all rows, track included
export const PALM_HEIGHT = 9.5; // nominal trunk height in the model, metres

// Rows are numbered 1 to 94 from the east edge to the west edge. The view at ground level looks
// south, so east is on the left. Lattice cell 0 is the track.
export const rowToCell = (row) => (row <= HALF ? row - HALF - 1 : row - HALF);
export const cellToRow = (cell) => (cell < 0 ? cell + HALF + 1 : cell + HALF);
export const rowX = (row) => rowToCell(row) * SPACING;
export const palmZ = (index) => -index * SPACING;

export function eachPalm(fn) {
  for (let row = 1; row <= ROWS; row++) {
    const x = rowX(row);
    for (let i = 0; i < PER_ROW; i++) fn(row, i, x, palmZ(i));
  }
}
