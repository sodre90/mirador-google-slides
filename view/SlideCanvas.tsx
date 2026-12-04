import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import type { ProjectedElement, ProjectedShapeElement, ProjectedSlide, ProjectedTableCell, ProjectedTableElement } from "../shared/deck.ts";
import type { Bounds, PageSize, ParagraphAlign, TextStyle, VerticalAlign } from "../shared/document.ts";
import { usePictureUrl } from "./pictures.ts";

interface SlideCanvasProps {
  slide: ProjectedSlide;
  pageSize: PageSize;
  thumbnail?: boolean;
  showDiffs?: boolean;
  busy?: boolean;
  selectedElementId?: string | null;
  highlightedElementId?: string | null;
  onSelectElement?(elementId: string | null): void;
  onCommitShapeText?(elementId: string, text: string): void;
  onCommitTableCell?(tableId: string, row: number, col: number, text: string): void;
}

/** Google's default text insets: 0.1 in at the sides, 0.05 in at the top and bottom. */
const TEXT_INSET_PT = { x: 7.2, y: 3.6 };
const DEFAULT_TABLE_FONT_PT = 14;

function defaultFontSizePt(shape: ProjectedShapeElement): number {
  if (shape.textStyle?.fontSize) return shape.textStyle.fontSize;
  const pt = shape.placeholderType;
  if (pt === "TITLE" || pt === "CENTERED_TITLE") return 28;
  if (pt === "SUBTITLE") return 18;
  return 14;
}

function alignToCss(align?: ParagraphAlign): "left" | "center" | "right" | "justify" {
  switch (align) {
    case "CENTER":
      return "center";
    case "END":
      return "right";
    case "JUSTIFIED":
      return "justify";
    default:
      return "left";
  }
}

const justifyOf = (align?: VerticalAlign) => (align === "MIDDLE" ? "center" : align === "BOTTOM" ? "flex-end" : "flex-start");

/** Google draws a vertical tab as a line break inside the paragraph. */
const shownText = (text: string) => text.replace(/\u000b/g, "\n");

function luminanceOf(hex: string): number {
  const channel = (offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return /^#[0-9a-f]{6}$/i.test(hex) ? 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5) : 1;
}

const isDark = (hex: string) => luminanceOf(hex) < 0.45;
const readableOn = (hex: string) => (isDark(hex) ? "#ffffff" : "#1f1f1f");

const centreOf = (b: Bounds) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const contains = (b: Bounds, point: { x: number; y: number }) => point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h;

/** The colour Google shows behind an element: the topmost filled shape under its centre, else the slide's background. */
function backdropOf(slide: ProjectedSlide, index: number, slideBackground: string): string {
  const centre = centreOf(slide.elements[index]!.bounds);
  const under = slide.elements
    .slice(0, index)
    .reverse()
    .find((other) => other.kind === "shape" && other.fill && !other.deletedBy && contains(other.bounds, centre));
  return (under?.kind === "shape" && under.fill) || slideBackground;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const offsetsOf = (sizes: number[]) => sizes.map((_, index) => sum(sizes.slice(0, index)));
const sizesOrEven = (sizes: number[] | undefined, count: number) => (sizes?.length === count && sum(sizes) > 0 ? sizes : Array.from({ length: count }, () => 1));

interface CellBox {
  row: number;
  col: number;
  cell: ProjectedTableCell | undefined;
  /** Edges as fractions of the table's width and height. */
  left: number;
  top: number;
  width: number;
  height: number;
}

function cellBoxesOf(table: ProjectedTableElement): CellBox[] {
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

const fraction = (part: number) => `${part * 100}%`;
const classes = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(" ");
const pendingClassOf = (author: "you" | "agent" | undefined) => (author ? (author === "you" ? "pending-yours" : "pending-agent") : undefined);

function textLook(style: TextStyle | undefined, sizePt: number, scale: number, color: string): CSSProperties {
  return {
    fontSize: `${sizePt * scale}px`,
    fontWeight: style?.bold ? 700 : 400,
    fontStyle: style?.italic ? "italic" : undefined,
    textDecoration: style?.underline ? "underline" : undefined,
    color,
    fontFamily: style?.fontFamily ? `"${style.fontFamily}", Arial, sans-serif` : undefined,
    padding: `${TEXT_INSET_PT.y * scale}px ${TEXT_INSET_PT.x * scale}px`,
  };
}

function Diff({ before, after, emptyLabel }: { before: string; after: string; emptyLabel: string }) {
  return (
    <span className="shape-diff">
      {before && <del className="diff-old">{shownText(before)}</del>}
      {after ? <ins className="diff-new">{shownText(after)}</ins> : <span className="diff-cleared">{emptyLabel}</span>}
    </span>
  );
}

/** Text a screen reader and a search find on a slide drawn by Google, where the picture shows it. */
const HitText = ({ text }: { text: string }) => (text ? <span className="hit-text">{shownText(text)}</span> : null);

export function SlideCanvas({
  slide,
  pageSize,
  thumbnail = false,
  showDiffs = true,
  busy = false,
  selectedElementId = null,
  highlightedElementId = null,
  onSelectElement,
  onCommitShapeText,
  onCommitTableCell,
}: SlideCanvasProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(thumbnail ? 0.2 : 1);
  const [editingShapeId, setEditingShapeId] = useState<string | null>(null);
  const [shapeDraft, setShapeDraft] = useState("");
  const [editingCell, setEditingCell] = useState<{ tableId: string; row: number; col: number } | null>(null);
  const [cellDraft, setCellDraft] = useState("");
  const picture = usePictureUrl(slide.picture);
  const [brokenPictureUrl, setBrokenPictureUrl] = useState<string | null>(null);

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0 && pageSize.widthPt > 0) setScale(w / pageSize.widthPt);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [pageSize.widthPt]);

  useEffect(() => {
    setEditingShapeId(null);
    setEditingCell(null);
  }, [slide.objectId]);

  const pictured = Boolean(slide.picture) && !picture.failed && !(picture.url && picture.url === brokenPictureUrl);
  const drawn = !pictured;
  const slideBackground = (pictured ? slide.baseBackground : slide.background) ?? "#ffffff";
  const canEdit = (deleted?: unknown) => !thumbnail && !busy && !slide.deletedBy && !deleted;

  const startShapeEdit = (shape: ProjectedShapeElement) => {
    if (!canEdit(shape.deletedBy)) return;
    setEditingCell(null);
    setEditingShapeId(shape.objectId);
    setShapeDraft(shape.text);
  };

  const commitShapeEdit = (shape: ProjectedShapeElement) => {
    setEditingShapeId(null);
    if (shapeDraft !== shape.text) onCommitShapeText?.(shape.objectId, shapeDraft);
  };

  const startCellEdit = (table: ProjectedTableElement, row: number, col: number, current: string) => {
    if (!canEdit(table.deletedBy)) return;
    setEditingShapeId(null);
    setEditingCell({ tableId: table.objectId, row, col });
    setCellDraft(current);
  };

  const commitCellEdit = (tableId: string, row: number, col: number, original: string) => {
    setEditingCell(null);
    if (cellDraft !== original) onCommitTableCell?.(tableId, row, col, cellDraft);
  };

  const pctX = (pt: number) => `${(pt / pageSize.widthPt) * 100}%`;
  const pctY = (pt: number) => `${(pt / pageSize.heightPt) * 100}%`;
  const boxOf = (b: Bounds): CSSProperties => ({ left: pctX(b.x), top: pctY(b.y), width: pctX(b.w), height: pctY(b.h) });
  /** A diff over Google's picture needs room for both texts, so its cover grows past the element rather than clipping one. */
  const growingBoxOf = (b: Bounds): CSSProperties => ({ ...boxOf(b), height: undefined, minHeight: pctY(b.h) });

  const selectOnClick = (elementId: string) => (e: MouseEvent) => {
    if (thumbnail) return;
    e.stopPropagation();
    onSelectElement?.(elementId);
  };

  const stateClasses = (el: ProjectedElement) => [
    !thumbnail && selectedElementId === el.objectId && "selected",
    !thumbnail && highlightedElementId === el.objectId && "highlighted",
    el.deletedBy && "el-deleted",
  ];

  const shapeBody = (el: ProjectedShapeElement): ReactNode => {
    if (showDiffs && el.textChange && !thumbnail) return <Diff before={el.textChange.before} after={el.textChange.text} emptyLabel="(cleared)" />;
    if (el.text && el.hasBullets) {
      return (
        <ul className="slide-bullets">
          {el.text.split("\n").map((line, idx) => (
            <li key={idx}>{shownText(line)}</li>
          ))}
        </ul>
      );
    }
    if (el.text) return shownText(el.text);
    if (drawn && !thumbnail && el.placeholderType) {
      return <span className="shape-placeholder">Double-click to edit {el.placeholderType.toLowerCase().replace(/_/g, " ")}</span>;
    }
    return null;
  };

  const renderShape = (el: ProjectedShapeElement, index: number) => {
    const isEditing = !thumbnail && editingShapeId === el.objectId;
    const changed = Boolean(el.textChange || el.formatChange || el.addedBy);
    const showContent = drawn || changed || isEditing;
    const grows = pictured && !isEditing && showDiffs && Boolean(el.textChange) && !thumbnail;
    const backdrop = el.fill ?? backdropOf(slide, index, slideBackground);
    const textColor = el.textStyle?.color ?? readableOn(backdrop);
    const look: CSSProperties = showContent
      ? {
          ...textLook(el.textStyle, defaultFontSizePt(el) * (el.fontScale ?? 1), scale, textColor),
          backgroundColor: pictured ? backdrop : (el.fill ?? undefined),
          borderColor: el.stroke ?? undefined,
          borderStyle: el.stroke ? "solid" : undefined,
          borderWidth: el.stroke ? Math.max(1, scale) : undefined,
          borderRadius: el.shapeType === "ROUND_RECTANGLE" ? `${Math.max(2, 8 * scale)}px` : el.shapeType === "ELLIPSE" ? "50%" : undefined,
          textAlign: alignToCss(el.align),
          justifyContent: justifyOf(el.verticalAlign),
        }
      : {};

    return (
      <div
        key={el.objectId}
        data-element-id={thumbnail ? undefined : el.objectId}
        data-placeholder={el.placeholderType}
        className={classes(
          "slide-el",
          "slide-shape",
          showContent ? (pictured ? "covered" : "drawn") : "hit",
          isDark(backdrop) && "on-dark",
          ...stateClasses(el),
          pendingClassOf(el.textChange?.author),
          el.formatChange && "pending-format",
          el.addedBy && "el-added",
          grows && "grows",
        )}
        style={{ ...(grows ? growingBoxOf(el.bounds) : boxOf(el.bounds)), ...look }}
        onClick={selectOnClick(el.objectId)}
        onDoubleClick={(e) => {
          if (thumbnail) return;
          e.stopPropagation();
          onSelectElement?.(el.objectId);
          startShapeEdit(el);
        }}
      >
        {isEditing ? (
          <textarea
            className="shape-editor"
            autoFocus
            aria-label={`Edit ${el.placeholderType?.toLowerCase() ?? "text box"}`}
            value={shapeDraft}
            style={{ fontSize: look.fontSize, fontWeight: look.fontWeight, fontStyle: look.fontStyle, textAlign: look.textAlign, color: textColor, background: backdrop }}
            onChange={(e) => setShapeDraft(e.target.value)}
            onBlur={() => commitShapeEdit(el)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setEditingShapeId(null);
              } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                commitShapeEdit(el);
              }
            }}
          />
        ) : showContent ? (
          <div className="shape-text">{shapeBody(el)}</div>
        ) : (
          <HitText text={el.text} />
        )}
      </div>
    );
  };

  const renderCell = (table: ProjectedTableElement, box: CellBox, tableBackdrop: string) => {
    const { row, col, cell } = box;
    const text = cell?.text ?? "";
    const isEditing = !thumbnail && editingCell?.tableId === table.objectId && editingCell.row === row && editingCell.col === col;
    const showContent = drawn || Boolean(cell?.cellChange) || isEditing;
    const grows = pictured && !isEditing && showDiffs && Boolean(cell?.cellChange) && !thumbnail;
    const background = cell?.fill ?? tableBackdrop;
    const look: CSSProperties = showContent
      ? {
          ...textLook(cell?.textStyle, cell?.textStyle?.fontSize ?? DEFAULT_TABLE_FONT_PT, scale, cell?.textStyle?.color ?? readableOn(background)),
          backgroundColor: background,
          textAlign: alignToCss(cell?.align),
          justifyContent: justifyOf(cell?.verticalAlign),
        }
      : {};
    return (
      <div
        key={`${row},${col}`}
        data-table-cell={thumbnail ? undefined : `${row},${col}`}
        className={classes(
          "table-cell",
          showContent ? (pictured ? "covered" : "drawn") : "hit",
          isDark(background) && "on-dark",
          pendingClassOf(cell?.cellChange?.author),
          grows && "grows",
        )}
        style={{
          left: fraction(box.left),
          top: fraction(box.top),
          width: fraction(box.width),
          ...(grows ? { minHeight: fraction(box.height) } : { height: fraction(box.height) }),
          ...look,
        }}
        onDoubleClick={(e) => {
          if (thumbnail) return;
          e.stopPropagation();
          startCellEdit(table, row, col, text);
        }}
      >
        {isEditing ? (
          <input
            className="table-cell-editor"
            autoFocus
            value={cellDraft}
            style={{ color: look.color, background }}
            onChange={(e) => setCellDraft(e.target.value)}
            onBlur={() => commitCellEdit(table.objectId, row, col, text)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setEditingCell(null);
              } else if (e.key === "Enter") {
                e.preventDefault();
                commitCellEdit(table.objectId, row, col, text);
              }
            }}
          />
        ) : !showContent ? (
          <HitText text={text} />
        ) : showDiffs && cell?.cellChange && !thumbnail ? (
          <Diff before={cell.cellChange.before} after={cell.cellChange.text} emptyLabel="(empty)" />
        ) : (
          <span className="cell-text">{shownText(text)}</span>
        )}
      </div>
    );
  };

  const renderTable = (el: ProjectedTableElement, index: number) => {
    const backdrop = backdropOf(slide, index, slideBackground);
    return (
      <div
        key={el.objectId}
        data-element-id={thumbnail ? undefined : el.objectId}
        className={classes("slide-el", "slide-table", drawn && "drawn", ...stateClasses(el))}
        style={boxOf(el.bounds)}
        onClick={selectOnClick(el.objectId)}
      >
        {cellBoxesOf(el).map((box) => renderCell(el, box, backdrop))}
      </div>
    );
  };

  const renderElement = (el: ProjectedElement, index: number) => {
    if (el.kind === "shape") return renderShape(el, index);
    if (el.kind === "table") return renderTable(el, index);
    if (el.kind === "image") {
      return (
        <div
          key={el.objectId}
          data-element-id={thumbnail ? undefined : el.objectId}
          className={classes("slide-el", drawn ? "slide-image" : "hit", ...stateClasses(el))}
          style={boxOf(el.bounds)}
          onClick={selectOnClick(el.objectId)}
        >
          {drawn && (
            <span className="image-badge" style={{ fontSize: `${Math.max(thumbnail ? 5 : 10, 12 * scale)}px` }}>
              {el.title || el.description || "Image"}
            </span>
          )}
        </div>
      );
    }
    return (
      <div
        key={el.objectId}
        data-element-id={thumbnail ? undefined : el.objectId}
        className={classes("slide-el", drawn ? "slide-line" : "hit", ...stateClasses(el))}
        style={{ ...boxOf(el.bounds), ...(drawn ? { borderTop: `${Math.max(1, 2 * scale)}px solid ${el.stroke ?? "#5f6368"}` } : {}) }}
        onClick={selectOnClick(el.objectId)}
      />
    );
  };

  return (
    <div
      ref={surfaceRef}
      className={classes(
        "slide-surface",
        thumbnail ? "thumb" : "stage",
        pictured ? "pictured" : "drawn",
        slide.deletedBy && "slide-deleted",
        (slide.addedBy || slide.duplicatedBy) && "slide-added",
      )}
      style={{ aspectRatio: `${pageSize.widthPt} / ${pageSize.heightPt}`, backgroundColor: slideBackground }}
      onClick={() => {
        if (!thumbnail) onSelectElement?.(null);
      }}
    >
      {pictured && picture.url && (
        <img
          className="slide-picture"
          src={picture.url}
          alt=""
          draggable={false}
          loading="lazy"
          onError={() => setBrokenPictureUrl(picture.url)}
        />
      )}
      {slide.elements.map(renderElement)}
      {pictured && slide.backgroundChange && !thumbnail && (
        <div className="bg-change-badge">
          <span className="swatch" style={{ backgroundColor: slide.backgroundChange.color }} />
          Background becomes {slide.backgroundChange.color}
        </div>
      )}
      {slide.deletedBy && !thumbnail && <div className="slide-deleted-banner">Pending delete</div>}
    </div>
  );
}
