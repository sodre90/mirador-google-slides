import { elementLabel, slideDisplayTitle, type ProjectedDeck, type ProjectedElement, type ProjectedSlide } from "./deck.ts";
import type { Bounds, SlideMark } from "./document.ts";
import { cellBoundsOf, cellBoxesOf } from "./table-geometry.ts";

/** What the user pointed at: a dragged box, or the element or table cell they clicked. */
export interface MarkTarget {
  box: Bounds;
  elementId?: string;
  cell?: { row: number; col: number };
}

export const MAX_MARKS_PER_MESSAGE = 20;
/** Mirador lets a message from an app carry four pictures, and each marked slide sends one. */
export const MAX_MARKED_SLIDES_PER_MESSAGE = 4;

interface Point {
  x: number;
  y: number;
}

const contains = (b: Bounds, p: Point) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const areaOf = (b: Bounds) => b.w * b.h;
const overlapOf = (a: Bounds, b: Bounds) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const roundedBox = (b: Bounds): Bounds => ({ x: round(b.x), y: round(b.y), w: round(b.w), h: round(b.h) });
const round = (pt: number) => Math.round(pt * 10) / 10;

/** What a click at `point` marks: the topmost element there, narrowed to the cell when it's a table. */
export function targetAt(slide: ProjectedSlide, point: Point): MarkTarget | null {
  const hit = slide.elements.toReversed().find((el) => !el.deletedBy && contains(el.bounds, point));
  if (!hit) return null;
  if (hit.kind === "table") {
    const cell = cellBoxesOf(hit)
      .map((box) => ({ box, bounds: cellBoundsOf(hit, box) }))
      .find(({ bounds }) => contains(bounds, point));
    if (cell) return { box: roundedBox(cell.bounds), elementId: hit.objectId, cell: { row: cell.box.row, col: cell.box.col } };
  }
  return { box: roundedBox(hit.bounds), elementId: hit.objectId };
}

/** The elements a dragged box covers: those mostly inside it, or else the smallest one holding it. */
export function elementsUnder(slide: ProjectedSlide, box: Bounds): ProjectedElement[] {
  const live = slide.elements.filter((el) => !el.deletedBy);
  const mostlyInside = live.filter((el) => overlapOf(el.bounds, box) >= 0.5 * areaOf(el.bounds));
  if (mostlyInside.length > 0) return mostlyInside;
  return live
    .filter((el) => overlapOf(el.bounds, box) >= 0.9 * areaOf(box))
    .toSorted((a, b) => areaOf(a.bounds) - areaOf(b.bounds))
    .slice(0, 1);
}

const SNIPPET_LENGTH = 60;

function snippetOf(text: string): string {
  const oneLine = text.replace(/\s*\u000b\s*/g, " ").replace(/\n+/g, " / ").trim();
  return oneLine.length > SNIPPET_LENGTH ? `${oneLine.slice(0, SNIPPET_LENGTH)}…` : oneLine;
}

function describeElement(el: ProjectedElement, cell?: { row: number; col: number }): string {
  if (el.kind === "table" && cell) {
    const text = el.cells.find((item) => item.row === cell.row && item.col === cell.col)?.text ?? "";
    return `the cell { row: ${cell.row}, col: ${cell.col} } of table [${el.objectId}]${text ? ` “${snippetOf(text)}”` : ""}`;
  }
  const text = el.kind === "shape" ? el.text : "";
  const id = el.kind === "shape" && el.placeholderType ? ` [${el.objectId}]` : "";
  return `${elementLabel(el)}${id}${text ? ` “${snippetOf(text)}”` : ""}`;
}

export const describeBox = (b: Bounds) => `(${Math.round(b.x)}, ${Math.round(b.y)}) ${Math.round(b.w)}×${Math.round(b.h)} pt`;

const MOST_ELEMENTS_NAMED = 5;

function describeTarget(slide: ProjectedSlide, mark: Pick<SlideMark, "box" | "elementId" | "cell">): string {
  const clicked = mark.elementId ? slide.elements.find((el) => el.objectId === mark.elementId) : undefined;
  if (clicked) return `${describeElement(clicked, mark.cell)}, at ${describeBox(mark.box)}`;
  const under = elementsUnder(slide, mark.box);
  const named = under.slice(0, MOST_ELEMENTS_NAMED).map((el) => describeElement(el));
  const more = under.length > MOST_ELEMENTS_NAMED ? ` and ${under.length - MOST_ELEMENTS_NAMED} more` : "";
  return `a box at ${describeBox(mark.box)}, ${named.length > 0 ? `over ${named.join("; ")}${more}` : "over nothing but the background"}`;
}

export const slideOfMark = (deck: ProjectedDeck, mark: Pick<SlideMark, "slideId">) => deck.slides.find((slide) => slide.objectId === mark.slideId);

function describeSlide(slide: ProjectedSlide): string {
  const number = slide.slideNumber !== null ? `Slide ${slide.slideNumber}` : "a slide pending delete";
  return `${number} “${slideDisplayTitle(slide)}” [${slide.objectId}]`;
}

/** One line about a mark: where it is, and what it covers. */
export function describeMarkPlace(deck: ProjectedDeck, mark: Pick<SlideMark, "slideId" | "box" | "elementId" | "cell">): string {
  const slide = slideOfMark(deck, mark);
  return slide ? `on ${describeSlide(slide)}: ${describeTarget(slide, mark)}` : `on a slide no longer in the deck [${mark.slideId}]`;
}

/** A few words for where a mark is, for the list of marks the user is drawing up. */
export function markLabel(deck: ProjectedDeck, mark: Pick<SlideMark, "slideId" | "elementId" | "cell">): string {
  const slide = slideOfMark(deck, mark);
  const where = slide?.slideNumber != null ? `Slide ${slide.slideNumber}` : "Slide";
  const clicked = mark.elementId ? slide?.elements.find((el) => el.objectId === mark.elementId) : undefined;
  if (!clicked) return `${where} · box`;
  if (clicked.kind === "table" && mark.cell) return `${where} · table cell ${mark.cell.row + 1}, ${mark.cell.col + 1}`;
  const text = clicked.kind === "shape" ? snippetOf(clicked.text) : "";
  return `${where} · ${text ? `“${text}”` : elementLabel(clicked)}`;
}

export const markNumber = (mark: Pick<SlideMark, "id">) => mark.id.replace(/^m/, "");

const joinedWithAnd = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? ""));

/**
 * The message that goes to the agent with the marks: each mark's slide, box and what it covers, the user's words,
 * and which pictures come with it, so the agent can match the numbers it sees to elements it can change.
 */
export function markMessage(
  deckTitle: string,
  deck: ProjectedDeck,
  marks: Array<Pick<SlideMark, "id" | "slideId" | "box" | "elementId" | "cell">>,
  note: string,
  picturedSlideIds: string[],
): string {
  const lines = marks.map((mark) => `- Mark ${markNumber(mark)} (${mark.id}) ${describeMarkPlace(deck, mark)}`);
  const markedSlides = [...new Set(marks.map((mark) => mark.slideId))].flatMap((id) => deck.slides.filter((slide) => slide.objectId === id));
  const pictured = markedSlides.filter((slide) => picturedSlideIds.includes(slide.objectId));
  const unpictured = markedSlides.filter((slide) => !picturedSlideIds.includes(slide.objectId));
  const label = (slide: ProjectedSlide) => (slide.slideNumber !== null ? `Slide ${slide.slideNumber}` : slide.objectId);
  const pictures =
    pictured.length > 0
      ? `Attached: Google's picture of ${joinedWithAnd(pictured.map(label))} as of the last read, without the pending changes, with the marks drawn on as numbered pink boxes.`
      : "";
  const noPictures = unpictured.length > 0 ? `${joinedWithAnd(unpictured.map(label))} ${unpictured.length === 1 ? "has" : "have"} no picture from Google yet.` : "";
  const done = `When you've dealt with a mark, apply { "op": "markDone", "mark": "${marks[0]?.id ?? "m1"}" }.`;
  return [`I marked ${marks.length === 1 ? "a place" : "places"} on the slides of “${deckTitle}”:`, ...lines, "", note.trim(), "", `(${[pictures, noPictures, done].filter(Boolean).join(" ")})`].join("\n");
}
