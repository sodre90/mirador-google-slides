import type { AppAuthor } from "../mirador/api.ts";
import {
  changeSummary,
  elementLabel,
  projectDeck,
  resolveShapeElement,
  resolveSlide,
  slideDisplayTitle,
  type ProjectedDeck,
} from "./deck.ts";
import { describeMarkPlace, markNumber, MAX_MARKED_SLIDES_PER_MESSAGE, MAX_MARKS_PER_MESSAGE } from "./marks.ts";
import {
  newDocument,
  normalizeHexColor,
  PREDEFINED_LAYOUTS,
  presentationIdFromUrl,
  type Bounds,
  type Change,
  type ChangeAuthor,
  type GoogleSlides,
  type LastSend,
  type ParagraphAlign,
  type PredefinedLayout,
  type SlideMark,
  type Snapshot,
  type TextFormatPatch,
} from "./document.ts";

export function parseDocument(text: string): GoogleSlides {
  if (!text.trim()) return newDocument();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid .gslides JSON: ${(error as Error).message}`);
  }
  if (!parsed || typeof parsed !== "object") throw new Error("Expected a JSON object in the .gslides file.");
  const raw = parsed as Partial<GoogleSlides>;
  return {
    version: 1,
    url: typeof raw.url === "string" ? raw.url : null,
    presentationId: typeof raw.presentationId === "string" ? raw.presentationId : null,
    quotaProject: typeof raw.quotaProject === "string" && raw.quotaProject.trim() ? raw.quotaProject.trim() : null,
    snapshot: raw.snapshot ?? null,
    changes: Array.isArray(raw.changes) ? raw.changes : [],
    lastSend: raw.lastSend ?? null,
    nextId: typeof raw.nextId === "number" && Number.isInteger(raw.nextId) && raw.nextId >= 1 ? raw.nextId : 1,
    marks: Array.isArray(raw.marks) ? raw.marks : [],
    nextMark: typeof raw.nextMark === "number" && Number.isInteger(raw.nextMark) && raw.nextMark >= 1 ? raw.nextMark : 1,
  };
}

function asChangeAuthor(author: AppAuthor): ChangeAuthor {
  return author.kind === "you" ? "you" : "agent";
}

function requireSnapshot(doc: GoogleSlides): { snapshot: Snapshot; deck: ProjectedDeck } {
  if (!doc.snapshot) {
    throw new Error('Read the presentation first: run the task "pull" before proposing changes.');
  }
  return { snapshot: doc.snapshot, deck: projectDeck(doc.snapshot, doc.changes) };
}

function makeObjectId(prefix: string, nextId: number): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `mirador_${prefix}_${nextId}_${rand}`;
}

function parseLayout(raw: unknown): PredefinedLayout {
  if (raw === undefined || raw === null || raw === "") return "TITLE_AND_BODY";
  if (typeof raw !== "string") throw new Error("layout must be a string.");
  const upper = raw.trim().toUpperCase().replace(/[\s-]+/g, "_") as PredefinedLayout;
  if (!PREDEFINED_LAYOUTS.includes(upper)) {
    throw new Error(`Unsupported layout "${raw}". Choose one of: ${PREDEFINED_LAYOUTS.join(", ")}.`);
  }
  return upper;
}

const VALID_ALIGNS: readonly ParagraphAlign[] = ["START", "CENTER", "END", "JUSTIFIED"];

function parseFormatPatch(raw: Record<string, unknown>): TextFormatPatch {
  const patch: TextFormatPatch = {};
  if (raw.bold !== undefined) {
    if (typeof raw.bold !== "boolean") throw new Error("bold must be a boolean.");
    patch.bold = raw.bold;
  }
  if (raw.italic !== undefined) {
    if (typeof raw.italic !== "boolean") throw new Error("italic must be a boolean.");
    patch.italic = raw.italic;
  }
  if (raw.underline !== undefined) {
    if (typeof raw.underline !== "boolean") throw new Error("underline must be a boolean.");
    patch.underline = raw.underline;
  }
  if (raw.fontSize !== undefined) {
    if (typeof raw.fontSize !== "number" || !Number.isFinite(raw.fontSize) || raw.fontSize <= 0 || raw.fontSize > 400) {
      throw new Error("fontSize must be a positive number in points (1–400).");
    }
    patch.fontSize = Math.round(raw.fontSize * 10) / 10;
  }
  if (raw.color !== undefined) {
    if (typeof raw.color !== "string") throw new Error("color must be a hex colour string.");
    patch.color = normalizeHexColor(raw.color);
  }
  if (raw.align !== undefined) {
    if (typeof raw.align !== "string") throw new Error("align must be a string.");
    const norm = raw.align.trim().toUpperCase();
    const mapped = norm === "LEFT" ? "START" : norm === "RIGHT" ? "END" : norm;
    if (!VALID_ALIGNS.includes(mapped as ParagraphAlign)) {
      throw new Error(`align must be one of START, CENTER, END, JUSTIFIED (got "${raw.align}").`);
    }
    patch.align = mapped as ParagraphAlign;
  }
  return patch;
}

function parseSlideRef(raw: unknown): number | string {
  if (typeof raw === "number" || typeof raw === "string") return raw;
  throw new Error('Specify "slide" as a 1-based slide number (e.g. 1) or slide objectId.');
}

function finiteNumber(val: unknown, fallback: number, name: string): number {
  if (val === undefined) return fallback;
  if (typeof val !== "number" || !Number.isFinite(val)) throw new Error(`${name} must be a finite number.`);
  return Math.round(val * 10) / 10;
}

function parseMarkBox(raw: unknown, pageW: number, pageH: number): Bounds {
  if (!raw || typeof raw !== "object") throw new Error('Each mark needs a "box": { "x", "y", "w", "h" } in points on the slide.');
  const box = raw as Record<string, unknown>;
  const [x, y, w, h] = ["x", "y", "w", "h"].map((key) => {
    const value = box[key];
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`A mark's box needs "${key}" as a number of points.`);
    return value;
  }) as [number, number, number, number];
  const left = Math.max(0, Math.min(pageW, x));
  const top = Math.max(0, Math.min(pageH, y));
  const right = Math.max(left, Math.min(pageW, x + w));
  const bottom = Math.max(top, Math.min(pageH, y + h));
  if (right - left < 1 || bottom - top < 1) throw new Error("A mark's box must cover some of the slide.");
  const round = (pt: number) => Math.round(pt * 10) / 10;
  return { x: round(left), y: round(top), w: round(right - left), h: round(bottom - top) };
}

function parseMarkCell(raw: unknown): { row: number; col: number } | undefined {
  if (raw === undefined || raw === null) return undefined;
  const cell = raw as Record<string, unknown>;
  if (!Number.isInteger(cell.row) || !Number.isInteger(cell.col)) throw new Error('A mark\'s "cell" needs whole-number "row" and "col".');
  return { row: cell.row as number, col: cell.col as number };
}

/** "m3", "3" and 3 all name mark m3. */
function markIdOf(raw: unknown): string {
  if (typeof raw === "number" && Number.isInteger(raw)) return `m${raw}`;
  if (typeof raw === "string" && /^m?\d+$/.test(raw.trim())) return `m${raw.trim().replace(/^m/, "")}`;
  throw new Error('Name the mark as "mark": "m3".');
}

function existingMark(doc: GoogleSlides, raw: unknown): SlideMark {
  const id = markIdOf(raw);
  const mark = doc.marks.find((candidate) => candidate.id === id);
  if (!mark) throw new Error(`There is no mark ${id}; the marks are ${doc.marks.map((item) => item.id).join(", ") || "none yet"}.`);
  return mark;
}

export function applyOperation(
  doc: GoogleSlides,
  operation: unknown,
  author: AppAuthor,
): { document: GoogleSlides; inverse: unknown; summary: string; touched?: string[] } {
  if (!operation || typeof operation !== "object" || typeof (operation as { op?: unknown }).op !== "string") {
    throw new Error('Every operation must be an object with an "op" string.');
  }
  const op = operation as Record<string, unknown>;
  const prevDoc = doc;
  const restoreInverse = { op: "restore", document: prevDoc };

  const commit = (next: GoogleSlides, summary: string, touched?: string[]) => ({
    document: next,
    inverse: restoreInverse,
    summary,
    ...(touched ? { touched } : {}),
  });

  switch (op.op) {
    case "restore": {
      const target = op.document as GoogleSlides | undefined;
      if (!target || typeof target !== "object") throw new Error("restore requires a document.");
      return commit(target, "Restored previous presentation state");
    }

    case "link": {
      if (typeof op.url !== "string" || !op.url.trim()) {
        throw new Error('link requires a Google Slides "url".');
      }
      const id = presentationIdFromUrl(op.url);
      if (!id) {
        throw new Error("That doesn't look like a Google Slides URL or presentation ID (expected https://docs.google.com/presentation/d/<id>/edit).");
      }
      const same = doc.presentationId === id;
      const next: GoogleSlides = {
        ...doc,
        url: op.url.trim(),
        presentationId: id,
        snapshot: same ? doc.snapshot : null,
        changes: same ? doc.changes : [],
        lastSend: same ? doc.lastSend : null,
        marks: same ? doc.marks : [],
      };
      return commit(next, `Linked presentation ${id}`);
    }

    case "setQuotaProject": {
      if (op.project !== null && op.project !== undefined && typeof op.project !== "string") {
        throw new Error('setQuotaProject requires "project" as a Google Cloud project ID string or null.');
      }
      const trimmed = typeof op.project === "string" ? op.project.trim() : "";
      const project = trimmed || null;
      return commit(
        { ...doc, quotaProject: project },
        project ? `Set Google Cloud quota project to ${project}` : "Cleared Google Cloud quota project override",
      );
    }

    case "setText": {
      const { deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));
      if (typeof op.element !== "string" || !op.element.trim()) {
        throw new Error('setText requires "element" (an objectId or placeholder like "title", "subtitle", "body").');
      }
      if (typeof op.text !== "string") {
        throw new Error('setText requires "text" as a string.');
      }
      const shape = resolveShapeElement(slide, op.element);

      // Editing a placeholder on a pending addSlide updates that addSlide directly so it pushes cleanly in one step.
      if (slide.addedBy && (shape.objectId === `${slide.objectId}_title` || shape.objectId === `${slide.objectId}_body`)) {
        const field = shape.objectId.endsWith("_title") ? "title" : "body";
        const changes = doc.changes.map((c) =>
          c.id === slide.addedBy!.id && c.kind === "addSlide"
            ? { ...c, [field]: op.text as string, approved: author.kind === "you" ? c.approved : false }
            : c,
        );
        return commit({ ...doc, changes }, `Updated ${field} of pending Slide ${slide.slideNumber}`, [slide.objectId]);
      }

      // Editing a pending addTextBox updates its text directly.
      if (shape.addedBy) {
        const changes = doc.changes.map((c) =>
          c.id === shape.addedBy!.id && c.kind === "addTextBox"
            ? { ...c, text: op.text as string, approved: author.kind === "you" ? c.approved : false }
            : c,
        );
        return commit({ ...doc, changes }, `Updated text of new text box on Slide ${slide.slideNumber}`, [slide.objectId, shape.objectId]);
      }

      if (shape.text === op.text) {
        return commit(doc, `No change to ${elementLabel(shape)} on Slide ${slide.slideNumber}`);
      }

      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "setText",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        elementId: shape.objectId,
        elementLabel: elementLabel(shape),
        text: op.text,
        before: shape.text,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId, shape.objectId]);
    }

    case "setTableCell": {
      const { deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));
      const tables = slide.elements.filter((el) => el.kind === "table" && !el.deletedBy);
      const table =
        typeof op.table === "string" && op.table.trim()
          ? tables.find((t) => t.objectId === op.table)
          : tables.length === 1
            ? tables[0]
            : undefined;
      if (!table || table.kind !== "table") {
        throw new Error(
          tables.length === 0
            ? `Slide ${slide.slideNumber} has no table.`
            : `Specify "table" objectId (${tables.map((t) => t.objectId).join(", ")}).`,
        );
      }
      const row = op.row;
      const col = op.col;
      if (typeof row !== "number" || !Number.isInteger(row) || row < 0 || row >= table.rows) {
        throw new Error(`row must be an integer 0–${table.rows - 1}.`);
      }
      if (typeof col !== "number" || !Number.isInteger(col) || col < 0 || col >= table.cols) {
        throw new Error(`col must be an integer 0–${table.cols - 1}.`);
      }
      if (typeof op.text !== "string") throw new Error('setTableCell requires "text" as a string.');

      const existing = table.cells.find((cell) => cell.row === row && cell.col === col);
      const before = existing?.text ?? "";
      if (before === op.text) {
        return commit(doc, `No change to table cell (${row + 1}, ${col + 1}) on Slide ${slide.slideNumber}`);
      }

      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "setTableCell",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        tableId: table.objectId,
        row,
        col,
        text: op.text,
        before,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId, table.objectId]);
    }

    case "setNotes": {
      const { deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));
      if (typeof op.notes !== "string") throw new Error('setNotes requires "notes" as a string.');

      if (slide.addedBy) {
        const changes = doc.changes.map((c) =>
          c.id === slide.addedBy!.id && c.kind === "addSlide"
            ? { ...c, notes: op.notes as string, approved: author.kind === "you" ? c.approved : false }
            : c,
        );
        return commit({ ...doc, changes }, `Updated speaker notes of pending Slide ${slide.slideNumber}`, [slide.objectId]);
      }

      if (slide.speakerNotes === op.notes) {
        return commit(doc, `No change to speaker notes on Slide ${slide.slideNumber}`);
      }

      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "setNotes",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        speakerNotesObjectId: slide.speakerNotesObjectId,
        notes: op.notes,
        before: slide.speakerNotes,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId]);
    }

    case "formatText": {
      const { deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));
      if (typeof op.element !== "string" || !op.element.trim()) {
        throw new Error('formatText requires "element" (an objectId or placeholder like "title" or "body").');
      }
      const shape = resolveShapeElement(slide, op.element);
      const patch = parseFormatPatch(op);
      if (Object.keys(patch).length === 0) {
        throw new Error("formatText requires at least one of: bold, italic, underline, fontSize, color, align.");
      }

      if (shape.addedBy) {
        const changes = doc.changes.map((c) =>
          c.id === shape.addedBy!.id && c.kind === "addTextBox"
            ? { ...c, format: { ...(c.format ?? {}), ...patch }, approved: author.kind === "you" ? c.approved : false }
            : c,
        );
        return commit({ ...doc, changes }, `Formatted new text box on Slide ${slide.slideNumber}`, [slide.objectId, shape.objectId]);
      }

      const before: TextFormatPatch = {
        ...(patch.bold !== undefined ? { bold: Boolean(shape.textStyle?.bold) } : {}),
        ...(patch.italic !== undefined ? { italic: Boolean(shape.textStyle?.italic) } : {}),
        ...(patch.underline !== undefined ? { underline: Boolean(shape.textStyle?.underline) } : {}),
        ...(patch.fontSize !== undefined ? { fontSize: shape.textStyle?.fontSize } : {}),
        ...(patch.color !== undefined ? { color: shape.textStyle?.color } : {}),
        ...(patch.align !== undefined ? { align: shape.align } : {}),
      };

      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "formatText",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        elementId: shape.objectId,
        elementLabel: elementLabel(shape),
        format: patch,
        before,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId, shape.objectId]);
    }

    case "addSlide": {
      const { deck } = requireSnapshot(doc);
      const layout = parseLayout(op.layout);
      const maxPos = deck.activeSlides.length + 1;
      let at1 = maxPos;
      if (op.at !== undefined) {
        if (typeof op.at !== "number" || !Number.isInteger(op.at) || op.at < 1 || op.at > maxPos) {
          throw new Error(`at must be an integer 1–${maxPos}.`);
        }
        at1 = op.at;
      }
      const title = typeof op.title === "string" ? op.title : undefined;
      const body = typeof op.body === "string" ? op.body : undefined;
      const notes = typeof op.notes === "string" ? op.notes : undefined;

      const id = `c${doc.nextId}`;
      const newSlideId = makeObjectId("slide", doc.nextId);
      const change: Change = {
        id,
        kind: "addSlide",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        newSlideId,
        atIndex: at1 - 1,
        layout,
        ...(title !== undefined ? { title } : {}),
        ...(body !== undefined ? { body } : {}),
        ...(notes !== undefined ? { notes } : {}),
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [newSlideId]);
    }

    case "duplicateSlide": {
      const { deck } = requireSnapshot(doc);
      const src = resolveSlide(deck, parseSlideRef(op.slide));
      if (src.addedBy || src.duplicatedBy) {
        throw new Error("Send the newly added slide before duplicating it.");
      }
      const defaultAt = (src.slideNumber ?? deck.activeSlides.length) + 1;
      const maxPos = deck.activeSlides.length + 1;
      let at1 = defaultAt;
      if (op.at !== undefined) {
        if (typeof op.at !== "number" || !Number.isInteger(op.at) || op.at < 1 || op.at > maxPos) {
          throw new Error(`at must be an integer 1–${maxPos}.`);
        }
        at1 = op.at;
      }
      const id = `c${doc.nextId}`;
      const newSlideId = makeObjectId("dup", doc.nextId);
      const change: Change = {
        id,
        kind: "duplicateSlide",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        sourceSlideId: src.objectId,
        newSlideId,
        atIndex: at1 - 1,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [newSlideId]);
    }

    case "deleteSlide": {
      const { deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));

      // Deleting a pending newly-added/duplicated slide just drops it and any pending changes on it.
      if (slide.addedBy || slide.duplicatedBy) {
        const dropId = slide.addedBy?.id ?? slide.duplicatedBy!.id;
        const changes = doc.changes.filter((c) => {
          if (c.id === dropId) return false;
          if ("slideId" in c && c.slideId === slide.objectId) return false;
          return true;
        });
        return commit({ ...doc, changes }, `Dropped pending slide ${slide.slideNumber}`);
      }

      if (deck.activeSlides.length <= 1) {
        throw new Error("Can't delete the only remaining slide in the presentation.");
      }

      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "deleteSlide",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        beforeTitle: slideDisplayTitle(slide),
        beforeIndex: (slide.slideNumber ?? 1) - 1,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId]);
    }

    case "moveSlide": {
      const { deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));
      const to = op.to;
      if (typeof to !== "number" || !Number.isInteger(to) || to < 1 || to > deck.activeSlides.length) {
        throw new Error(`to must be an integer 1–${deck.activeSlides.length}.`);
      }
      const fromIndex = (slide.slideNumber ?? 1) - 1;
      const toIndex = to - 1;
      if (fromIndex === toIndex) {
        return commit(doc, `Slide ${to} is already at position ${to}`);
      }
      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "moveSlide",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        fromIndex,
        toIndex,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId]);
    }

    case "addTextBox": {
      const { snapshot, deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));
      const text = typeof op.text === "string" ? op.text : "";
      const bounds: Bounds = {
        x: finiteNumber(op.x, Math.round(snapshot.pageSize.widthPt * 0.08), "x"),
        y: finiteNumber(op.y, Math.round(snapshot.pageSize.heightPt * 0.7), "y"),
        w: Math.max(20, finiteNumber(op.w, Math.round(snapshot.pageSize.widthPt * 0.45), "w")),
        h: Math.max(18, finiteNumber(op.h, 64, "h")),
      };
      const format = parseFormatPatch(op);
      const fill = typeof op.fill === "string" ? normalizeHexColor(op.fill) : op.fill === null ? null : undefined;

      const id = `c${doc.nextId}`;
      const newElementId = makeObjectId("box", doc.nextId);
      const change: Change = {
        id,
        kind: "addTextBox",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        newElementId,
        text,
        bounds,
        ...(Object.keys(format).length > 0 ? { format } : {}),
        ...(fill !== undefined ? { fill } : {}),
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId, newElementId]);
    }

    case "deleteElement": {
      const { deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));
      if (typeof op.element !== "string" || !op.element.trim()) {
        throw new Error('deleteElement requires "element" (an objectId or placeholder).');
      }
      const elementRef = op.element.trim();
      const direct = slide.elements.find((el) => el.objectId === elementRef && !el.deletedBy);
      const target = direct ?? resolveShapeElement(slide, elementRef);

      if (target.kind === "shape" && target.addedBy) {
        const changes = doc.changes.filter((c) => c.id !== target.addedBy!.id);
        return commit({ ...doc, changes }, `Dropped new text box on Slide ${slide.slideNumber}`);
      }

      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "deleteElement",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        elementId: target.objectId,
        elementLabel: elementLabel(target),
        ...(target.kind === "shape" && target.text ? { beforeText: target.text } : {}),
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId, target.objectId]);
    }

    case "setBackground": {
      const { deck } = requireSnapshot(doc);
      const slide = resolveSlide(deck, parseSlideRef(op.slide));
      if (typeof op.color !== "string") throw new Error('setBackground requires "color" as a hex colour string.');
      const color = normalizeHexColor(op.color);
      if (slide.background === color) {
        return commit(doc, `Slide ${slide.slideNumber} already has background ${color}`);
      }
      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "setBackground",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        slideId: slide.objectId,
        color,
        before: slide.background,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, projectDeck(doc.snapshot!, next.changes)), [slide.objectId]);
    }

    case "comment": {
      const { deck } = requireSnapshot(doc);
      if (typeof op.content !== "string" || !op.content.trim()) {
        throw new Error('comment requires non-empty "content".');
      }
      let slideNumber: number | undefined;
      if (op.slide !== undefined) {
        const slide = resolveSlide(deck, parseSlideRef(op.slide));
        slideNumber = slide.slideNumber ?? undefined;
      }
      const id = `c${doc.nextId}`;
      const content = op.content.trim();
      const change: Change = {
        id,
        kind: "comment",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        content,
        ...(slideNumber !== undefined ? { slideNumber } : {}),
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, deck));
    }

    case "reply": {
      const { snapshot, deck } = requireSnapshot(doc);
      if (typeof op.commentId !== "string" || !op.commentId.trim()) {
        throw new Error('reply requires "commentId".');
      }
      if (typeof op.content !== "string" || !op.content.trim()) {
        throw new Error('reply requires non-empty "content".');
      }
      const exists = (snapshot.comments ?? []).some((t) => t.commentId === op.commentId);
      if (!exists) throw new Error(`No comment thread with ID "${op.commentId}" was found.`);
      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "reply",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        commentId: op.commentId,
        content: op.content.trim(),
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, deck));
    }

    case "resolveComment": {
      const { snapshot, deck } = requireSnapshot(doc);
      if (typeof op.commentId !== "string" || !op.commentId.trim()) {
        throw new Error('resolveComment requires "commentId".');
      }
      const exists = (snapshot.comments ?? []).some((t) => t.commentId === op.commentId);
      if (!exists) throw new Error(`No comment thread with ID "${op.commentId}" was found.`);
      const resolved = op.resolved === undefined ? true : Boolean(op.resolved);
      const id = `c${doc.nextId}`;
      const change: Change = {
        id,
        kind: "resolveComment",
        author: asChangeAuthor(author),
        approved: author.kind === "you",
        commentId: op.commentId,
        resolved,
      };
      const next: GoogleSlides = { ...doc, changes: [...doc.changes, change], nextId: doc.nextId + 1 };
      return commit(next, changeSummary(change, deck));
    }

    case "approve": {
      if (author.kind !== "you") {
        throw new Error("Only the user can approve changes in the view.");
      }
      if (typeof op.id !== "string") throw new Error('approve requires "id".');
      const idx = doc.changes.findIndex((c) => c.id === op.id);
      if (idx === -1) throw new Error(`No pending change with ID "${op.id}".`);
      const approved = op.approved === undefined ? true : Boolean(op.approved);
      const changes = doc.changes.map((c) => (c.id === op.id ? { ...c, approved, problem: undefined } : c));
      return commit({ ...doc, changes }, `${approved ? "Approved" : "Unapproved"} ${op.id}`);
    }

    case "approveAll": {
      if (author.kind !== "you") {
        throw new Error("Only the user can approve changes in the view.");
      }
      const approved = op.approved === undefined ? true : Boolean(op.approved);
      const changes = doc.changes.map((c) => ({ ...c, approved, problem: undefined }));
      return commit({ ...doc, changes }, `${approved ? "Approved" : "Unapproved"} all ${changes.length} changes`);
    }

    case "drop": {
      if (typeof op.id !== "string") throw new Error('drop requires "id".');
      const target = doc.changes.find((c) => c.id === op.id);
      if (!target) throw new Error(`No pending change with ID "${op.id}".`);
      const changes = doc.changes.filter((c) => {
        if (c.id === op.id) return false;
        // If dropping an addSlide or duplicateSlide, also drop edits targeting that pending slide.
        if ((target.kind === "addSlide" || target.kind === "duplicateSlide") && "slideId" in c && c.slideId === target.newSlideId) {
          return false;
        }
        return true;
      });
      return commit({ ...doc, changes }, `Dropped ${op.id}`);
    }

    case "mark": {
      const { snapshot, deck } = requireSnapshot(doc);
      if (typeof op.note !== "string" || !op.note.trim()) throw new Error('A mark needs a "note": what the agent should do there.');
      if (!Array.isArray(op.marks) || op.marks.length === 0) throw new Error('mark needs "marks": a list of { "slide", "box", "element"?, "cell"? }.');
      if (op.marks.length > MAX_MARKS_PER_MESSAGE) throw new Error(`At most ${MAX_MARKS_PER_MESSAGE} marks go in one message.`);
      const note = op.note.trim();
      const marks: SlideMark[] = op.marks.map((raw, index) => {
        const item = (raw ?? {}) as Record<string, unknown>;
        const slide = resolveSlide(deck, parseSlideRef(item.slide));
        const box = parseMarkBox(item.box, snapshot.pageSize.widthPt, snapshot.pageSize.heightPt);
        const elementId = typeof item.element === "string" && item.element.trim() ? item.element.trim() : undefined;
        if (elementId && !slide.elements.some((el) => el.objectId === elementId)) {
          throw new Error(`Slide ${slide.slideNumber ?? slide.objectId} has no element ${elementId}.`);
        }
        const cell = parseMarkCell(item.cell);
        return {
          id: `m${doc.nextMark + index}`,
          slideId: slide.objectId,
          box,
          ...(elementId ? { elementId } : {}),
          ...(elementId && cell ? { cell } : {}),
          note,
          done: false,
        };
      });
      if (new Set(marks.map((mark) => mark.slideId)).size > MAX_MARKED_SLIDES_PER_MESSAGE) {
        throw new Error(`Marks on at most ${MAX_MARKED_SLIDES_PER_MESSAGE} slides go in one message.`);
      }
      const named = marks.map((mark) => `${mark.id} ${describeMarkPlace(deck, mark)}`).join("; ");
      return commit(
        { ...doc, marks: [...doc.marks, ...marks], nextMark: doc.nextMark + marks.length },
        `Marked ${named}: ${note}`,
        marks.map((mark) => `marks.${mark.id}`),
      );
    }

    case "markDone": {
      const mark = existingMark(doc, op.mark);
      const done = op.done !== false;
      const marks = doc.marks.map((candidate) => (candidate === mark ? { ...mark, done } : candidate));
      return commit({ ...doc, marks }, done ? `Marked ${mark.id} done` : `Opened ${mark.id} again`, [`marks.${mark.id}`]);
    }

    case "removeMark": {
      const mark = existingMark(doc, op.mark);
      return commit({ ...doc, marks: doc.marks.filter((candidate) => candidate !== mark) }, `Removed mark ${markNumber(mark)}`, [`marks.${mark.id}`]);
    }

    case "pulled": {
      const snapshot = op.snapshot as Snapshot | undefined;
      if (!snapshot || typeof snapshot !== "object") throw new Error("pulled requires a snapshot.");
      return commit({ ...doc, snapshot }, `Read “${snapshot.title}” (${snapshot.slides.length} slides)`);
    }

    case "pushed": {
      const snapshot = op.snapshot as Snapshot | undefined;
      const sent = Array.isArray(op.sent) ? (op.sent as string[]) : [];
      const problems = (op.problems ?? {}) as Record<string, string>;
      const lastSend = (op.lastSend ?? null) as LastSend | null;
      const sentSet = new Set(sent);
      const remaining = doc.changes
        .filter((c) => !sentSet.has(c.id))
        .map((c) => (problems[c.id] ? { ...c, approved: false, problem: problems[c.id] } : c));
      const next: GoogleSlides = {
        ...doc,
        ...(snapshot ? { snapshot } : {}),
        changes: remaining,
        lastSend: sent.length > 0 ? lastSend : doc.lastSend,
      };
      return commit(next, `Sent ${sent.length} change${sent.length === 1 ? "" : "s"}`);
    }

    case "undoneSend": {
      const snapshot = op.snapshot as Snapshot | undefined;
      return commit({ ...doc, ...(snapshot ? { snapshot } : {}), lastSend: null }, "Undid last send");
    }

    default:
      throw new Error(`Unknown operation "${String(op.op)}".`);
  }
}
