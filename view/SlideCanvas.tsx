import { useEffect, useRef, useState } from "react";
import type { ProjectedElement, ProjectedShapeElement, ProjectedSlide, ProjectedTableElement } from "../shared/deck.ts";
import type { PageSize } from "../shared/document.ts";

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

function defaultFontSizePt(shape: ProjectedShapeElement): number {
  if (shape.textStyle?.fontSize) return shape.textStyle.fontSize;
  const pt = shape.placeholderType;
  if (pt === "TITLE" || pt === "CENTERED_TITLE") return 28;
  if (pt === "SUBTITLE") return 18;
  return 15;
}

function alignToCss(align?: string): "left" | "center" | "right" | "justify" {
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

  // Reset editors when switching slides.
  useEffect(() => {
    setEditingShapeId(null);
    setEditingCell(null);
  }, [slide.objectId]);

  const startShapeEdit = (shape: ProjectedShapeElement) => {
    if (thumbnail || busy || slide.deletedBy || shape.deletedBy) return;
    setEditingCell(null);
    setEditingShapeId(shape.objectId);
    setShapeDraft(shape.text);
  };

  const commitShapeEdit = (shape: ProjectedShapeElement) => {
    setEditingShapeId(null);
    if (shapeDraft !== shape.text) {
      onCommitShapeText?.(shape.objectId, shapeDraft);
    }
  };

  const startCellEdit = (table: ProjectedTableElement, row: number, col: number, current: string) => {
    if (thumbnail || busy || slide.deletedBy || table.deletedBy) return;
    setEditingShapeId(null);
    setEditingCell({ tableId: table.objectId, row, col });
    setCellDraft(current);
  };

  const commitCellEdit = (tableId: string, row: number, col: number, original: string) => {
    setEditingCell(null);
    if (cellDraft !== original) {
      onCommitTableCell?.(tableId, row, col, cellDraft);
    }
  };

  const bgColor = slide.background ?? "#ffffff";
  const pctX = (pt: number) => `${(pt / pageSize.widthPt) * 100}%`;
  const pctY = (pt: number) => `${(pt / pageSize.heightPt) * 100}%`;

  const renderElement = (el: ProjectedElement) => {
    const boxStyle: React.CSSProperties = {
      left: pctX(el.bounds.x),
      top: pctY(el.bounds.y),
      width: pctX(el.bounds.w),
      height: pctY(el.bounds.h),
    };
    const isSelected = !thumbnail && selectedElementId === el.objectId;
    const isHighlighted = !thumbnail && highlightedElementId === el.objectId;

    if (el.kind === "shape") {
      const fontSizePx = Math.max(thumbnail ? 3 : 8, defaultFontSizePt(el) * scale);
      const isEditing = !thumbnail && editingShapeId === el.objectId;
      const cls = [
        "slide-el",
        "slide-shape",
        isSelected && "selected",
        isHighlighted && "highlighted",
        el.textChange && (el.textChange.author === "you" ? "pending-yours" : "pending-agent"),
        el.formatChange && "pending-format",
        el.addedBy && "el-added",
        el.deletedBy && "el-deleted",
      ]
        .filter(Boolean)
        .join(" ");

      const shapeStyle: React.CSSProperties = {
        ...boxStyle,
        backgroundColor: el.fill ?? undefined,
        borderColor: el.stroke ?? undefined,
        borderStyle: el.stroke ? "solid" : undefined,
        borderWidth: el.stroke ? Math.max(1, scale) : undefined,
        borderRadius: el.shapeType === "ROUND_RECTANGLE" ? `${Math.max(2, 8 * scale)}px` : el.shapeType === "ELLIPSE" ? "50%" : undefined,
        fontSize: `${fontSizePx}px`,
        fontWeight: el.textStyle?.bold || el.placeholderType === "TITLE" || el.placeholderType === "CENTERED_TITLE" ? 700 : 400,
        fontStyle: el.textStyle?.italic ? "italic" : undefined,
        textDecoration: el.textStyle?.underline ? "underline" : undefined,
        color: el.textStyle?.color ?? "#1f1f1f",
        textAlign: alignToCss(el.align),
        fontFamily: el.textStyle?.fontFamily ? `${el.textStyle.fontFamily}, Arial, sans-serif` : undefined,
      };

      return (
        <div
          key={el.objectId}
          data-element-id={thumbnail ? undefined : el.objectId}
          data-placeholder={el.placeholderType}
          className={cls}
          style={shapeStyle}
          onClick={(e) => {
            if (thumbnail) return;
            e.stopPropagation();
            onSelectElement?.(el.objectId);
          }}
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
              style={{
                fontSize: `${fontSizePx}px`,
                fontWeight: shapeStyle.fontWeight,
                fontStyle: shapeStyle.fontStyle,
                textAlign: shapeStyle.textAlign,
                color: shapeStyle.color,
              }}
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
          ) : (
            <div className="shape-text">
              {showDiffs && el.textChange && !thumbnail ? (
                <div className="shape-diff">
                  {el.textChange.before && <del className="diff-old">{el.textChange.before}</del>}
                  {el.textChange.text ? <ins className="diff-new">{el.textChange.text}</ins> : <span className="diff-cleared">(cleared)</span>}
                </div>
              ) : el.text ? (
                el.hasBullets ? (
                  <ul className="slide-bullets">
                    {el.text.split("\n").map((line, idx) => (
                      <li key={idx}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  el.text
                )
              ) : !thumbnail ? (
                <span className="shape-placeholder">
                  {el.placeholderType ? `Double-click to edit ${el.placeholderType.toLowerCase().replace(/_/g, " ")}` : "Empty text box"}
                </span>
              ) : null}
            </div>
          )}
        </div>
      );
    }

    if (el.kind === "table") {
      const fontSizePx = Math.max(thumbnail ? 3 : 9, 12 * scale);
      const cls = [
        "slide-el",
        "slide-table-wrap",
        isSelected && "selected",
        isHighlighted && "highlighted",
        el.deletedBy && "el-deleted",
      ]
        .filter(Boolean)
        .join(" ");

      const cellMap = new Map(el.cells.map((c) => [`${c.row},${c.col}`, c]));

      return (
        <div
          key={el.objectId}
          data-element-id={thumbnail ? undefined : el.objectId}
          className={cls}
          style={{ ...boxStyle, fontSize: `${fontSizePx}px` }}
          onClick={(e) => {
            if (thumbnail) return;
            e.stopPropagation();
            onSelectElement?.(el.objectId);
          }}
        >
          <table className="slide-table">
            <tbody>
              {Array.from({ length: el.rows }, (_, r) => (
                <tr key={r}>
                  {Array.from({ length: el.cols }, (_, c) => {
                    const cell = cellMap.get(`${r},${c}`);
                    const text = cell?.text ?? "";
                    const isCellEditing =
                      !thumbnail && editingCell?.tableId === el.objectId && editingCell.row === r && editingCell.col === c;
                    return (
                      <td
                        key={c}
                        data-table-cell={thumbnail ? undefined : `${r},${c}`}
                        className={cell?.cellChange ? (cell.cellChange.author === "you" ? "pending-yours" : "pending-agent") : undefined}
                        style={{
                          backgroundColor: cell?.fill ?? undefined,
                          fontWeight: cell?.bold ? 700 : undefined,
                        }}
                        onDoubleClick={(e) => {
                          if (thumbnail) return;
                          e.stopPropagation();
                          startCellEdit(el, r, c, text);
                        }}
                      >
                        {isCellEditing ? (
                          <input
                            className="table-cell-editor"
                            autoFocus
                            value={cellDraft}
                            onChange={(e) => setCellDraft(e.target.value)}
                            onBlur={() => commitCellEdit(el.objectId, r, c, text)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                setEditingCell(null);
                              } else if (e.key === "Enter") {
                                e.preventDefault();
                                commitCellEdit(el.objectId, r, c, text);
                              }
                            }}
                          />
                        ) : showDiffs && cell?.cellChange && !thumbnail ? (
                          <span className="shape-diff">
                            {cell.cellChange.before && <del className="diff-old">{cell.cellChange.before}</del>}
                            <ins className="diff-new">{cell.cellChange.text || "(empty)"}</ins>
                          </span>
                        ) : (
                          text
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (el.kind === "image") {
      const cls = [
        "slide-el",
        "slide-image",
        isSelected && "selected",
        isHighlighted && "highlighted",
        el.deletedBy && "el-deleted",
      ]
        .filter(Boolean)
        .join(" ");
      return (
        <div
          key={el.objectId}
          data-element-id={thumbnail ? undefined : el.objectId}
          className={cls}
          style={boxStyle}
          onClick={(e) => {
            if (thumbnail) return;
            e.stopPropagation();
            onSelectElement?.(el.objectId);
          }}
        >
          <span className="image-badge" style={{ fontSize: `${Math.max(thumbnail ? 5 : 10, 12 * scale)}px` }}>
            {el.title || el.description || "Image"}
          </span>
        </div>
      );
    }

    return (
      <div
        key={el.objectId}
        data-element-id={thumbnail ? undefined : el.objectId}
        className={`slide-el slide-line ${isSelected ? "selected" : ""} ${el.deletedBy ? "el-deleted" : ""}`}
        style={{
          ...boxStyle,
          borderTop: `${Math.max(1, 2 * scale)}px solid ${el.stroke ?? "#5f6368"}`,
        }}
        onClick={(e) => {
          if (thumbnail) return;
          e.stopPropagation();
          onSelectElement?.(el.objectId);
        }}
      />
    );
  };

  return (
    <div
      ref={surfaceRef}
      className={`slide-surface ${thumbnail ? "thumb" : "stage"} ${slide.deletedBy ? "slide-deleted" : ""} ${slide.addedBy || slide.duplicatedBy ? "slide-added" : ""}`}
      style={{
        aspectRatio: `${pageSize.widthPt} / ${pageSize.heightPt}`,
        backgroundColor: bgColor,
      }}
      onClick={() => {
        if (!thumbnail) onSelectElement?.(null);
      }}
    >
      {slide.elements.map(renderElement)}
      {slide.deletedBy && !thumbnail && <div className="slide-deleted-banner">Pending delete</div>}
    </div>
  );
}
