import type {
  AddSlideChange,
  AddTextBoxChange,
  Change,
  DeleteElementChange,
  DeleteSlideChange,
  DuplicateSlideChange,
  FormatTextChange,
  MoveSlideChange,
  ParagraphAlign,
  PredefinedLayout,
  SetBackgroundChange,
  SetNotesChange,
  SetTableCellChange,
  SetTextChange,
  ShapeElement,
  SlideElement,
  SlideSnapshot,
  Snapshot,
  TableCellSnapshot,
  TextFormatPatch,
  TextStyle,
  VerticalAlign,
} from "./document.ts";

export interface ProjectedShapeElement {
  kind: "shape";
  objectId: string;
  shapeType: string;
  placeholderType?: string;
  placeholderIndex?: number;
  bounds: { x: number; y: number; w: number; h: number };
  baseText: string;
  text: string;
  textStyle?: TextStyle;
  align?: ParagraphAlign;
  verticalAlign?: VerticalAlign;
  fontScale?: number;
  hasBullets?: boolean;
  fill?: string | null;
  stroke?: string | null;
  textChange?: SetTextChange;
  formatChange?: FormatTextChange;
  addedBy?: AddTextBoxChange;
  deletedBy?: DeleteElementChange;
}

export interface ProjectedTableCell extends TableCellSnapshot {
  baseText: string;
  cellChange?: SetTableCellChange;
}

export interface ProjectedTableElement {
  kind: "table";
  objectId: string;
  bounds: { x: number; y: number; w: number; h: number };
  rows: number;
  cols: number;
  columnWidths: number[];
  rowHeights: number[];
  cells: ProjectedTableCell[];
  deletedBy?: DeleteElementChange;
}

export interface ProjectedImageElement {
  kind: "image";
  objectId: string;
  bounds: { x: number; y: number; w: number; h: number };
  title?: string;
  description?: string;
  contentUrl?: string;
  deletedBy?: DeleteElementChange;
}

export interface ProjectedLineElement {
  kind: "line";
  objectId: string;
  bounds: { x: number; y: number; w: number; h: number };
  stroke?: string | null;
  deletedBy?: DeleteElementChange;
}

export type ProjectedElement =
  | ProjectedShapeElement
  | ProjectedTableElement
  | ProjectedImageElement
  | ProjectedLineElement;

export interface ProjectedSlide {
  objectId: string;
  /** 1-based display number among non-deleted slides (null if deleted). */
  slideNumber: number | null;
  picture?: string;
  layoutName?: string;
  skipped?: boolean;
  baseBackground: string | null;
  background: string | null;
  backgroundChange?: SetBackgroundChange;
  elements: ProjectedElement[];
  speakerNotesObjectId?: string;
  baseSpeakerNotes: string;
  speakerNotes: string;
  notesChange?: SetNotesChange;
  addedBy?: AddSlideChange;
  duplicatedBy?: DuplicateSlideChange;
  deletedBy?: DeleteSlideChange;
  movedBy?: MoveSlideChange;
  changeIds: string[];
}

export interface ProjectedDeck {
  slides: ProjectedSlide[];
  activeSlides: ProjectedSlide[];
}

export function elementLabel(el: { objectId: string; kind: string; placeholderType?: string; placeholderIndex?: number }): string {
  if (el.kind === "shape" && el.placeholderType) {
    const base = el.placeholderType.toLowerCase().replace(/_/g, " ");
    return el.placeholderIndex ? `${base} #${el.placeholderIndex + 1}` : base;
  }
  if (el.kind === "table") return `table ${el.objectId}`;
  if (el.kind === "image") return `image ${el.objectId}`;
  if (el.kind === "line") return `line ${el.objectId}`;
  return `text box ${el.objectId}`;
}

/** A shape's first paragraph, with its soft line breaks (vertical tabs) read as spaces. */
const firstParagraph = (text: string) => (text.split("\n")[0] ?? "").replace(/\s*\u000b\s*/g, " ").trim();

const isTitle = (el: { placeholderType?: string }) => el.placeholderType === "TITLE" || el.placeholderType === "CENTERED_TITLE";

export function slideDisplayTitle(slide: { elements: Array<{ kind: string; placeholderType?: string; text?: string }> }): string {
  const shapes = slide.elements.filter((el) => el.kind === "shape");
  const titled = [...shapes.filter(isTitle), ...shapes].map((el) => firstParagraph(el.text ?? "")).find(Boolean);
  return titled ?? "(untitled slide)";
}

function syntheticSlideElements(change: AddSlideChange, pageW: number, pageH: number): ProjectedElement[] {
  const out: ProjectedElement[] = [];
  const marginX = Math.round(pageW * 0.06);
  const contentW = pageW - marginX * 2;
  const layout: PredefinedLayout = change.layout;

  if (layout === "TITLE" || layout === "SECTION_HEADER" || layout === "MAIN_POINT") {
    out.push({
      kind: "shape",
      objectId: `${change.newSlideId}_title`,
      shapeType: "TEXT_BOX",
      placeholderType: layout === "TITLE" ? "CENTERED_TITLE" : "TITLE",
      placeholderIndex: 0,
      bounds: { x: marginX, y: Math.round(pageH * 0.3), w: contentW, h: Math.round(pageH * 0.22) },
      baseText: "",
      text: change.title ?? "",
      textStyle: { bold: true, fontSize: 32 },
      align: layout === "TITLE" ? "CENTER" : "START",
    });
    if (change.body || layout === "TITLE") {
      out.push({
        kind: "shape",
        objectId: `${change.newSlideId}_body`,
        shapeType: "TEXT_BOX",
        placeholderType: layout === "TITLE" ? "SUBTITLE" : "BODY",
        placeholderIndex: 0,
        bounds: { x: marginX, y: Math.round(pageH * 0.56), w: contentW, h: Math.round(pageH * 0.22) },
        baseText: "",
        text: change.body ?? "",
        textStyle: { fontSize: 18 },
        align: layout === "TITLE" ? "CENTER" : "START",
      });
    }
  } else if (layout !== "BLANK") {
    out.push({
      kind: "shape",
      objectId: `${change.newSlideId}_title`,
      shapeType: "TEXT_BOX",
      placeholderType: "TITLE",
      placeholderIndex: 0,
      bounds: { x: marginX, y: Math.round(pageH * 0.07), w: contentW, h: Math.round(pageH * 0.16) },
      baseText: "",
      text: change.title ?? "",
      textStyle: { bold: true, fontSize: 26 },
      align: "START",
    });
    if (layout !== "TITLE_ONLY") {
      out.push({
        kind: "shape",
        objectId: `${change.newSlideId}_body`,
        shapeType: "TEXT_BOX",
        placeholderType: "BODY",
        placeholderIndex: 0,
        bounds: { x: marginX, y: Math.round(pageH * 0.27), w: contentW, h: Math.round(pageH * 0.62) },
        baseText: "",
        text: change.body ?? "",
        textStyle: { fontSize: 16 },
        align: "START",
      });
    }
  }
  return out;
}

function cloneBaseElement(el: SlideElement): ProjectedElement {
  switch (el.kind) {
    case "shape":
      return {
        ...el,
        bounds: { ...el.bounds },
        ...(el.textStyle ? { textStyle: { ...el.textStyle } } : {}),
        baseText: el.text,
      };
    case "table":
      return {
        ...el,
        bounds: { ...el.bounds },
        cells: el.cells.map((cell) => ({ ...cell, baseText: cell.text })),
      };
    case "image":
      return { ...el, bounds: { ...el.bounds } };
    case "line":
      return { ...el, bounds: { ...el.bounds } };
  }
}

function cloneBaseSlide(slide: SlideSnapshot): ProjectedSlide {
  return {
    objectId: slide.objectId,
    picture: slide.picture,
    layoutName: slide.layoutName,
    skipped: slide.skipped,
    slideNumber: null,
    baseBackground: slide.background ?? null,
    background: slide.background ?? null,
    elements: slide.elements.map(cloneBaseElement),
    speakerNotesObjectId: slide.speakerNotesObjectId,
    baseSpeakerNotes: slide.speakerNotes,
    speakerNotes: slide.speakerNotes,
    changeIds: [],
  };
}

function applyFormatToShape(shape: ProjectedShapeElement, format: TextFormatPatch) {
  const nextStyle: TextStyle = { ...(shape.textStyle ?? {}) };
  if (format.bold !== undefined) nextStyle.bold = format.bold;
  if (format.italic !== undefined) nextStyle.italic = format.italic;
  if (format.underline !== undefined) nextStyle.underline = format.underline;
  if (format.fontSize !== undefined) nextStyle.fontSize = format.fontSize;
  if (format.color !== undefined) nextStyle.color = format.color;
  shape.textStyle = nextStyle;
  if (format.align !== undefined) shape.align = format.align;
}

/** Projects the base presentation snapshot with all pending changes applied in order. */
export function projectDeck(snapshot: Snapshot, changes: Change[]): ProjectedDeck {
  const slides: ProjectedSlide[] = snapshot.slides.map(cloneBaseSlide);

  const findSlide = (id: string) => slides.find((s) => s.objectId === id);

  const insertAtActiveIndex = (slide: ProjectedSlide, activeIndex: number) => {
    let seenActive = 0;
    for (let i = 0; i < slides.length; i++) {
      if (seenActive === activeIndex) {
        slides.splice(i, 0, slide);
        return;
      }
      if (!slides[i]!.deletedBy) seenActive++;
    }
    slides.push(slide);
  };

  for (const c of changes) {
    switch (c.kind) {
      case "addSlide": {
        const added: ProjectedSlide = {
          objectId: c.newSlideId,
          slideNumber: null,
          layoutName: c.layout,
          baseBackground: "#ffffff",
          background: "#ffffff",
          elements: syntheticSlideElements(c, snapshot.pageSize.widthPt, snapshot.pageSize.heightPt),
          baseSpeakerNotes: "",
          speakerNotes: c.notes ?? "",
          addedBy: c,
          changeIds: [c.id],
        };
        insertAtActiveIndex(added, Math.max(0, c.atIndex));
        break;
      }
      case "duplicateSlide": {
        const src = findSlide(c.sourceSlideId);
        if (!src) break;
        const dup: ProjectedSlide = {
          ...src,
          objectId: c.newSlideId,
          elements: src.elements.map((el) =>
            el.kind === "table"
              ? { ...el, objectId: `${c.newSlideId}_${el.objectId}`, bounds: { ...el.bounds }, cells: el.cells.map((cell) => ({ ...cell })) }
              : { ...el, objectId: `${c.newSlideId}_${el.objectId}`, bounds: { ...el.bounds } },
          ),
          addedBy: undefined,
          deletedBy: undefined,
          movedBy: undefined,
          duplicatedBy: c,
          changeIds: [c.id],
        };
        insertAtActiveIndex(dup, Math.max(0, c.atIndex));
        break;
      }
      case "deleteSlide": {
        const target = findSlide(c.slideId);
        if (target) {
          target.deletedBy = c;
          target.changeIds.push(c.id);
        }
        break;
      }
      case "moveSlide": {
        const currentIdx = slides.findIndex((s) => s.objectId === c.slideId);
        if (currentIdx !== -1) {
          const [moved] = slides.splice(currentIdx, 1);
          if (moved) {
            moved.movedBy = c;
            moved.changeIds.push(c.id);
            insertAtActiveIndex(moved, Math.max(0, c.toIndex));
          }
        }
        break;
      }
      case "setText": {
        const slide = findSlide(c.slideId);
        if (!slide) break;
        slide.changeIds.push(c.id);
        const shape = slide.elements.find((el) => el.kind === "shape" && el.objectId === c.elementId) as ProjectedShapeElement | undefined;
        if (shape) {
          shape.text = c.text;
          shape.textChange = c;
        }
        break;
      }
      case "setTableCell": {
        const slide = findSlide(c.slideId);
        if (!slide) break;
        slide.changeIds.push(c.id);
        const table = slide.elements.find((el) => el.kind === "table" && el.objectId === c.tableId);
        if (table && table.kind === "table") {
          const cell = table.cells.find((item) => item.row === c.row && item.col === c.col);
          if (cell) {
            cell.text = c.text;
            cell.cellChange = c;
          } else {
            table.cells.push({ row: c.row, col: c.col, baseText: "", text: c.text, cellChange: c });
          }
        }
        break;
      }
      case "setNotes": {
        const slide = findSlide(c.slideId);
        if (!slide) break;
        slide.changeIds.push(c.id);
        slide.speakerNotes = c.notes;
        slide.notesChange = c;
        break;
      }
      case "formatText": {
        const slide = findSlide(c.slideId);
        if (!slide) break;
        slide.changeIds.push(c.id);
        const shape = slide.elements.find((el) => el.kind === "shape" && el.objectId === c.elementId) as ProjectedShapeElement | undefined;
        if (shape) {
          applyFormatToShape(shape, c.format);
          shape.formatChange = c;
        }
        break;
      }
      case "addTextBox": {
        const slide = findSlide(c.slideId);
        if (!slide) break;
        slide.changeIds.push(c.id);
        const box: ProjectedShapeElement = {
          kind: "shape",
          objectId: c.newElementId,
          shapeType: "TEXT_BOX",
          bounds: { ...c.bounds },
          baseText: "",
          text: c.text,
          fill: c.fill ?? null,
          addedBy: c,
        };
        if (c.format) applyFormatToShape(box, c.format);
        slide.elements.push(box);
        break;
      }
      case "deleteElement": {
        const slide = findSlide(c.slideId);
        if (!slide) break;
        slide.changeIds.push(c.id);
        const el = slide.elements.find((item) => item.objectId === c.elementId);
        if (el) el.deletedBy = c;
        break;
      }
      case "setBackground": {
        const slide = findSlide(c.slideId);
        if (!slide) break;
        slide.changeIds.push(c.id);
        slide.background = c.color;
        slide.backgroundChange = c;
        break;
      }
      case "comment":
      case "reply":
      case "resolveComment":
        break;
    }
  }

  let num = 1;
  const activeSlides: ProjectedSlide[] = [];
  for (const slide of slides) {
    if (!slide.deletedBy) {
      slide.slideNumber = num++;
      activeSlides.push(slide);
    } else {
      slide.slideNumber = null;
    }
  }

  return { slides, activeSlides };
}

/** Resolves a slide reference (1-based active slide number or slide objectId). */
export function resolveSlide(deck: ProjectedDeck, ref: number | string): ProjectedSlide {
  if (typeof ref === "number") {
    if (!Number.isInteger(ref) || ref < 1 || ref > deck.activeSlides.length) {
      throw new Error(`Slide ${ref} is out of range (1–${deck.activeSlides.length}).`);
    }
    return deck.activeSlides[ref - 1]!;
  }
  const trimmed = ref.trim();
  if (/^\d+$/.test(trimmed)) {
    return resolveSlide(deck, Number.parseInt(trimmed, 10));
  }
  const match = deck.slides.find((s) => s.objectId === trimmed);
  if (!match) throw new Error(`No slide with ID "${ref}" was found.`);
  if (match.deletedBy) throw new Error(`Slide "${ref}" is already marked for deletion.`);
  return match;
}

/** Resolves a shape/element on a slide by objectId or friendly placeholder alias ("title", "subtitle", "body", "body[1]"). */
export function resolveShapeElement(slide: ProjectedSlide, ref: string): ProjectedShapeElement {
  const trimmed = ref.trim();
  const byId = slide.elements.find((el) => el.objectId === trimmed);
  if (byId) {
    if (byId.kind !== "shape") throw new Error(`Element "${ref}" is a ${byId.kind}, not a text shape.`);
    if (byId.deletedBy) throw new Error(`Element "${ref}" is marked for deletion.`);
    return byId;
  }

  const shapes = slide.elements.filter((el): el is ProjectedShapeElement => el.kind === "shape" && !el.deletedBy);
  const aliasMatch = /^([a-z_]+)(?:\[(\d+)\])?$/i.exec(trimmed);
  if (aliasMatch) {
    const alias = aliasMatch[1]!.toLowerCase();
    const nth = aliasMatch[2] !== undefined ? Number.parseInt(aliasMatch[2], 10) : 0;
    const matches = shapes.filter((s) => {
      const pt = (s.placeholderType ?? "").toLowerCase();
      if (alias === "title") return pt === "title" || pt === "centered_title";
      if (alias === "subtitle") return pt === "subtitle";
      if (alias === "body") return pt === "body" || pt === "object";
      return pt === alias;
    });
    if (matches[nth]) return matches[nth]!;
  }

  throw new Error(
    `No shape matching "${ref}" on slide ${slide.slideNumber ?? slide.objectId}. Available: ${
      shapes.map((s) => `${s.objectId}${s.placeholderType ? ` (${s.placeholderType.toLowerCase()})` : ""}`).join(", ") || "none"
    }.`,
  );
}

export function slideLabelForId(deck: ProjectedDeck | null, slideId: string): string {
  if (!deck) return slideId;
  const s = deck.slides.find((item) => item.objectId === slideId);
  if (!s) return slideId;
  if (s.slideNumber !== null) return `Slide ${s.slideNumber}`;
  if (s.deletedBy) return `Slide ${s.deletedBy.beforeIndex + 1} (deleted)`;
  return slideId;
}

export function changeSlideId(c: Change): string | null {
  switch (c.kind) {
    case "setText":
    case "setTableCell":
    case "setNotes":
    case "formatText":
    case "deleteSlide":
    case "moveSlide":
    case "addTextBox":
    case "deleteElement":
    case "setBackground":
      return c.slideId;
    case "addSlide":
    case "duplicateSlide":
      return c.newSlideId;
    case "comment":
    case "reply":
    case "resolveComment":
      return null;
  }
}

export function changeSummary(c: Change, deck: ProjectedDeck | null): string {
  const slideLabel = (id: string) => slideLabelForId(deck, id);
  switch (c.kind) {
    case "setText":
      return `Edit ${c.elementLabel} on ${slideLabel(c.slideId)}`;
    case "setTableCell":
      return `Edit table cell (${c.row + 1}, ${c.col + 1}) on ${slideLabel(c.slideId)}`;
    case "setNotes":
      return c.notes ? `Update speaker notes on ${slideLabel(c.slideId)}` : `Clear speaker notes on ${slideLabel(c.slideId)}`;
    case "formatText": {
      const parts: string[] = [];
      if (c.format.bold !== undefined) parts.push(c.format.bold ? "bold" : "not bold");
      if (c.format.italic !== undefined) parts.push(c.format.italic ? "italic" : "not italic");
      if (c.format.underline !== undefined) parts.push(c.format.underline ? "underline" : "no underline");
      if (c.format.fontSize !== undefined) parts.push(`${c.format.fontSize}pt`);
      if (c.format.color !== undefined) parts.push(c.format.color);
      if (c.format.align !== undefined) parts.push(c.format.align.toLowerCase());
      return `Format ${c.elementLabel} on ${slideLabel(c.slideId)}: ${parts.join(", ")}`;
    }
    case "addSlide":
      return `Add ${c.layout.toLowerCase().replace(/_/g, " ")} slide at #${c.atIndex + 1}${c.title ? ` “${c.title}”` : ""}`;
    case "duplicateSlide":
      return `Duplicate ${slideLabel(c.sourceSlideId)} to #${c.atIndex + 1}`;
    case "deleteSlide":
      return `Delete Slide ${c.beforeIndex + 1} “${c.beforeTitle}”`;
    case "moveSlide":
      return `Move ${slideLabel(c.slideId)} to #${c.toIndex + 1}`;
    case "addTextBox":
      return `Add text box on ${slideLabel(c.slideId)}`;
    case "deleteElement":
      return `Delete ${c.elementLabel} on ${slideLabel(c.slideId)}`;
    case "setBackground":
      return `Set background on ${slideLabel(c.slideId)} to ${c.color}`;
    case "comment":
      return c.slideNumber ? `Comment on Slide ${c.slideNumber}` : "Add presentation comment";
    case "reply":
      return "Reply to comment";
    case "resolveComment":
      return c.resolved ? "Resolve comment" : "Reopen comment";
  }
}

export function findBaseShape(snapshot: Snapshot, slideId: string, elementId: string): ShapeElement | null {
  const slide = snapshot.slides.find((s) => s.objectId === slideId);
  if (!slide) return null;
  const el = slide.elements.find((item) => item.kind === "shape" && item.objectId === elementId);
  return el && el.kind === "shape" ? el : null;
}
