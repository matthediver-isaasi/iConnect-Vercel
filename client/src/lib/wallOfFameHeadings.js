// Canvas supports H2–H4 as the first heading in this block.
export function resolveWallOfFameHeadingLevel(value) {
  return [2, 3, 4].includes(Number(value)) ? Number(value) : 2;
}
