import { useState, type CSSProperties, type PointerEvent } from "react";
import type { ProjectedSlide } from "../shared/deck.ts";
import type { Bounds, PageSize } from "../shared/document.ts";
import { targetAt, type MarkTarget } from "../shared/marks.ts";

/** A mark as the slide shows it: one the user is still drawing up, or one the agent hasn't marked done. */
export interface ShownMark {
  key: string;
  number: string;
  box: Bounds;
  draft: boolean;
  note?: string;
  onRemove?(): void;
}

interface Point {
  x: number;
  y: number;
}

/** A press that moves less than this is a click on what's under it; further, it draws a box. */
const DRAG_THRESHOLD_PT = 4;
const SMALLEST_BOX_PT = 2;

const isDrag = (from: Point, to: Point) => Math.max(Math.abs(from.x - to.x), Math.abs(from.y - to.y)) >= DRAG_THRESHOLD_PT;
const boxBetween = (from: Point, to: Point): Bounds => ({
  x: Math.min(from.x, to.x),
  y: Math.min(from.y, to.y),
  w: Math.max(SMALLEST_BOX_PT, Math.abs(from.x - to.x)),
  h: Math.max(SMALLEST_BOX_PT, Math.abs(from.y - to.y)),
});
const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));

interface MarkLayerProps {
  slide: ProjectedSlide;
  pageSize: PageSize;
  boxStyle(box: Bounds): CSSProperties;
  onMark(target: MarkTarget): void;
}

/** Laid over the slide in mark mode: a drag marks a box, a click marks the element or table cell under it. */
export function MarkLayer({ slide, pageSize, boxStyle, onMark }: MarkLayerProps) {
  const [stroke, setStroke] = useState<{ from: Point; to: Point } | null>(null);

  const pointOf = (e: PointerEvent<HTMLDivElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: clamp(((e.clientX - rect.left) / rect.width) * pageSize.widthPt, pageSize.widthPt),
      y: clamp(((e.clientY - rect.top) / rect.height) * pageSize.heightPt, pageSize.heightPt),
    };
  };

  const finish = (to: Point) => {
    if (!stroke) return;
    setStroke(null);
    const target = isDrag(stroke.from, to) ? { box: boxBetween(stroke.from, to) } : targetAt(slide, to);
    if (target) onMark(target);
  };

  return (
    <div
      className="mark-layer"
      data-testid="mark-layer"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const at = pointOf(e);
        setStroke({ from: at, to: at });
      }}
      onPointerMove={(e) => {
        if (stroke) setStroke({ from: stroke.from, to: pointOf(e) });
      }}
      onPointerUp={(e) => finish(pointOf(e))}
      onPointerCancel={() => setStroke(null)}
      onClick={(e) => e.stopPropagation()}
    >
      {stroke && isDrag(stroke.from, stroke.to) && <div className="mark-box drawing" style={boxStyle(boxBetween(stroke.from, stroke.to))} />}
    </div>
  );
}
