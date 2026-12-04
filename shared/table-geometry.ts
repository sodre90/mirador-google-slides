import type { Bounds } from "./document.ts";

interface PlacedCell {
  row: number;
  col: number;
  rowSpan?: number;
  colSpan?: number;
}

interface TableShape<Cell extends PlacedCell> {
  bounds: Bounds;
  rows: number;
  cols: number;
  columnWidths?: number[];
  rowHeights?: number[];
  cells: Cell[];
}

export interface CellBox<Cell> {
  row: number;
  col: number;
  cell: Cell | undefined;
  /** Edges as fractions of the table's width and height. */
  left: number;
  top: number;
  width: number;
  height: number;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const offsetsOf = (sizes: number[]) => sizes.map((_, index) => sum(sizes.slice(0, index)));
const sizesOrEven = (sizes: number[] | undefined, count: number) =>
  sizes?.length === count && sum(sizes) > 0 ? sizes : Array.from({ length: count }, () => 1);

/** Every cell a table shows, merged cells once, laid out by its column widths and row heights. */
export function cellBoxesOf<Cell extends PlacedCell>(table: TableShape<Cell>): CellBox<Cell>[] {
  const widths = sizesOrEven(table.columnWidths, table.cols);
  const heights = sizesOrEven(table.rowHeights, table.rows);
  const lefts = offsetsOf(widths);
  const tops = offsetsOf(heights);
  const cellAt = new Map(table.cells.map((cell) => [`${cell.row},${cell.col}`, cell]));
  const mergedAway = new Set(
    table.cells.flatMap((cell) =>
      Array.from({ length: cell.rowSpan ?? 1 }, (_, dr) =>
        Array.from({ length: cell.colSpan ?? 1 }, (_, dc) => `${cell.row + dr},${cell.col + dc}`).filter((key) => key !== `${cell.row},${cell.col}`),
      ).flat(),
    ),
  );
  return heights.flatMap((_, row) =>
    widths.flatMap((_, col) => {
      if (mergedAway.has(`${row},${col}`)) return [];
      const cell = cellAt.get(`${row},${col}`);
      return [
        {
          row,
          col,
          cell,
          left: lefts[col]! / sum(widths),
          top: tops[row]! / sum(heights),
          width: sum(widths.slice(col, col + (cell?.colSpan ?? 1))) / sum(widths),
          height: sum(heights.slice(row, row + (cell?.rowSpan ?? 1))) / sum(heights),
        },
      ];
    }),
  );
}

/** Where a cell sits on the slide, in points. */
export const cellBoundsOf = (table: { bounds: Bounds }, box: Pick<CellBox<unknown>, "left" | "top" | "width" | "height">): Bounds => ({
  x: table.bounds.x + box.left * table.bounds.w,
  y: table.bounds.y + box.top * table.bounds.h,
  w: box.width * table.bounds.w,
  h: box.height * table.bounds.h,
});
