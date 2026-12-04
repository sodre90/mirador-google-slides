import { ptToEmu } from "./convert.ts";
import {
  hexToRgbColor,
  type AddSlideChange,
  type CommentChange,
  type GoogleSlides,
  type LastSend,
  type LayoutMeta,
  type ReplyChange,
  type ResolveCommentChange,
  type SentUndoEntry,
  type Snapshot,
  type TextFormatPatch,
} from "./document.ts";

export interface PostCreateNotes {
  slideId: string;
  notes: string;
}

export type DriveAction =
  | { kind: "comment"; change: CommentChange }
  | { kind: "reply"; change: ReplyChange }
  | { kind: "resolveComment"; change: ResolveCommentChange };

export interface PushPlan {
  requests: unknown[];
  postCreateNotes: PostCreateNotes[];
  driveActions: DriveAction[];
  sent: string[];
  problems: Record<string, string>;
  lastSend: LastSend | null;
}

function buildTextStyleUpdate(objectId: string, format: TextFormatPatch): unknown[] {
  const reqs: unknown[] = [];
  const style: Record<string, unknown> = {};
  const fields: string[] = [];

  if (format.bold !== undefined) {
    style.bold = format.bold;
    fields.push("bold");
  }
  if (format.italic !== undefined) {
    style.italic = format.italic;
    fields.push("italic");
  }
  if (format.underline !== undefined) {
    style.underline = format.underline;
    fields.push("underline");
  }
  if (format.fontSize !== undefined) {
    style.fontSize = { magnitude: format.fontSize, unit: "PT" };
    fields.push("fontSize");
  }
  if (format.color !== undefined) {
    style.foregroundColor = { opaqueColor: { rgbColor: hexToRgbColor(format.color) } };
    fields.push("foregroundColor");
  }
  if (fields.length > 0) {
    reqs.push({
      updateTextStyle: {
        objectId,
        style,
        textRange: { type: "ALL" },
        fields: fields.join(","),
      },
    });
  }
  if (format.align !== undefined) {
    reqs.push({
      updateParagraphStyle: {
        objectId,
        style: { alignment: format.align },
        textRange: { type: "ALL" },
        fields: "alignment",
      },
    });
  }
  return reqs;
}

function buildCreateSlideRequests(change: AddSlideChange, layouts: LayoutMeta[]): { requests: unknown[]; createdElementIds: string[] } {
  const requests: unknown[] = [];
  const createdElementIds: string[] = [];
  const matchedLayout = layouts.find((l) => l.name.toUpperCase() === change.layout);

  const titlePlaceholderType = change.layout === "TITLE" ? "CENTERED_TITLE" : "TITLE";
  const bodyPlaceholderType = change.layout === "TITLE" ? "SUBTITLE" : "BODY";

  const titleId = `${change.newSlideId}_title`;
  const bodyId = `${change.newSlideId}_body`;
  const mappings: unknown[] = [];
  let hasTitleSlot = false;
  let hasBodySlot = false;

  if (matchedLayout) {
    const titlePh = matchedLayout.placeholders.find((p) => p.type === titlePlaceholderType || p.type === "TITLE" || p.type === "CENTERED_TITLE");
    const bodyPh = matchedLayout.placeholders.find((p) => p.type === bodyPlaceholderType || p.type === "BODY" || p.type === "SUBTITLE");
    if (titlePh && change.title) {
      mappings.push({ layoutPlaceholderId: titlePh.objectId, objectId: titleId });
      hasTitleSlot = true;
    }
    if (bodyPh && change.body) {
      mappings.push({ layoutPlaceholderId: bodyPh.objectId, objectId: bodyId });
      hasBodySlot = true;
    }
  } else if (change.layout !== "BLANK") {
    if (change.title) {
      mappings.push({ layoutPlaceholder: { type: titlePlaceholderType, index: 0 }, objectId: titleId });
      hasTitleSlot = true;
    }
    if (change.body && change.layout !== "TITLE_ONLY" && change.layout !== "MAIN_POINT") {
      mappings.push({ layoutPlaceholder: { type: bodyPlaceholderType, index: 0 }, objectId: bodyId });
      hasBodySlot = true;
    }
  }

  const createSlide: Record<string, unknown> = {
    objectId: change.newSlideId,
    insertionIndex: change.atIndex,
    slideLayoutReference: matchedLayout ? { layoutId: matchedLayout.objectId } : { predefinedLayout: change.layout },
  };
  if (mappings.length > 0) createSlide.placeholderIdMappings = mappings;
  requests.push({ createSlide });

  if (hasTitleSlot && change.title) {
    requests.push({ insertText: { objectId: titleId, insertionIndex: 0, text: change.title } });
    createdElementIds.push(titleId);
  }
  if (hasBodySlot && change.body) {
    requests.push({ insertText: { objectId: bodyId, insertionIndex: 0, text: change.body } });
    createdElementIds.push(bodyId);
  }

  return { requests, createdElementIds };
}

/** Plans conflict-checked Google Slides batchUpdate requests and Drive comment actions for all approved changes. */
export function planPush(doc: GoogleSlides, fresh: Snapshot): PushPlan {
  const approved = doc.changes.filter((c) => c.approved);
  const requests: unknown[] = [];
  const deleteRequests: unknown[] = [];
  const postCreateNotes: PostCreateNotes[] = [];
  const driveActions: DriveAction[] = [];
  const sent: string[] = [];
  const problems: Record<string, string> = {};
  const undoEntries: SentUndoEntry[] = [];

  // Track live state across the fresh snapshot + earlier requests in the same batch.
  const slideIds = new Set(fresh.slides.map((s) => s.objectId));
  const slideIndexMap = new Map<string, number>();
  fresh.slides.forEach((s, i) => slideIndexMap.set(s.objectId, i));

  const liveShapeText = new Map<string, string>();
  const liveTableCellText = new Map<string, string>();
  const liveNotesText = new Map<string, string>();
  const liveNotesObjId = new Map<string, string>();
  const liveBackground = new Map<string, string | null>();
  const elementIds = new Set<string>();

  for (const slide of fresh.slides) {
    liveNotesText.set(slide.objectId, slide.speakerNotes);
    if (slide.speakerNotesObjectId) liveNotesObjId.set(slide.objectId, slide.speakerNotesObjectId);
    liveBackground.set(slide.objectId, slide.background ?? null);
    for (const el of slide.elements) {
      elementIds.add(`${slide.objectId}\0${el.objectId}`);
      if (el.kind === "shape") {
        liveShapeText.set(`${slide.objectId}\0${el.objectId}`, el.text);
      } else if (el.kind === "table") {
        for (const cell of el.cells) {
          liveTableCellText.set(`${slide.objectId}\0${el.objectId}\0${cell.row}\0${cell.col}`, cell.text);
        }
      }
    }
  }

  const slideLabel = (slideId: string) => {
    const idx = slideIndexMap.get(slideId);
    return idx !== undefined ? `Slide ${idx + 1}` : slideId;
  };

  for (const c of approved) {
    switch (c.kind) {
      case "addSlide": {
        const { requests: slideReqs } = buildCreateSlideRequests(c, fresh.layouts);
        requests.push(...slideReqs);
        slideIds.add(c.newSlideId);
        liveBackground.set(c.newSlideId, "#ffffff");
        liveNotesText.set(c.newSlideId, c.notes ?? "");
        if (c.notes) {
          postCreateNotes.push({ slideId: c.newSlideId, notes: c.notes });
        }
        undoEntries.push({ kind: "createdObject", objectId: c.newSlideId, label: c.title ? `slide “${c.title}”` : "added slide" });
        sent.push(c.id);
        break;
      }

      case "duplicateSlide": {
        if (!slideIds.has(c.sourceSlideId)) {
          problems[c.id] = `Source slide ${slideLabel(c.sourceSlideId)} was deleted in Google Slides.`;
          break;
        }
        requests.push({
          duplicateObject: {
            objectId: c.sourceSlideId,
            objectIds: { [c.sourceSlideId]: c.newSlideId },
          },
        });
        const srcIdx = slideIndexMap.get(c.sourceSlideId);
        if (srcIdx !== undefined && c.atIndex !== srcIdx + 1) {
          requests.push({
            updateSlidesPosition: {
              slideObjectIds: [c.newSlideId],
              insertionIndex: c.atIndex,
            },
          });
        }
        slideIds.add(c.newSlideId);
        undoEntries.push({ kind: "createdObject", objectId: c.newSlideId, label: "duplicated slide" });
        sent.push(c.id);
        break;
      }

      case "moveSlide": {
        if (!slideIds.has(c.slideId)) {
          problems[c.id] = `${slideLabel(c.slideId)} was deleted in Google Slides.`;
          break;
        }
        requests.push({
          updateSlidesPosition: {
            slideObjectIds: [c.slideId],
            insertionIndex: c.toIndex,
          },
        });
        sent.push(c.id);
        break;
      }

      case "addTextBox": {
        if (!slideIds.has(c.slideId)) {
          problems[c.id] = `${slideLabel(c.slideId)} no longer exists in Google Slides.`;
          break;
        }
        requests.push({
          createShape: {
            objectId: c.newElementId,
            shapeType: "TEXT_BOX",
            elementProperties: {
              pageObjectId: c.slideId,
              size: {
                width: { magnitude: ptToEmu(c.bounds.w), unit: "EMU" },
                height: { magnitude: ptToEmu(c.bounds.h), unit: "EMU" },
              },
              transform: {
                scaleX: 1,
                scaleY: 1,
                translateX: ptToEmu(c.bounds.x),
                translateY: ptToEmu(c.bounds.y),
                unit: "EMU",
              },
            },
          },
        });
        if (c.text.length > 0) {
          requests.push({
            insertText: {
              objectId: c.newElementId,
              insertionIndex: 0,
              text: c.text,
            },
          });
        }
        if (c.format) {
          requests.push(...buildTextStyleUpdate(c.newElementId, c.format));
        }
        if (c.fill) {
          requests.push({
            updateShapeProperties: {
              objectId: c.newElementId,
              shapeProperties: {
                shapeBackgroundFill: {
                  solidFill: { color: { rgbColor: hexToRgbColor(c.fill) } },
                },
              },
              fields: "shapeBackgroundFill.solidFill.color",
            },
          });
        }
        elementIds.add(`${c.slideId}\0${c.newElementId}`);
        liveShapeText.set(`${c.slideId}\0${c.newElementId}`, c.text);
        undoEntries.push({ kind: "createdObject", objectId: c.newElementId, label: "added text box" });
        sent.push(c.id);
        break;
      }

      case "setText": {
        const key = `${c.slideId}\0${c.elementId}`;
        if (!slideIds.has(c.slideId) || !elementIds.has(key)) {
          problems[c.id] = `${c.elementLabel} on ${slideLabel(c.slideId)} no longer exists in Google Slides.`;
          break;
        }
        const live = liveShapeText.get(key) ?? "";
        if (live !== c.before) {
          problems[c.id] = `${c.elementLabel} on ${slideLabel(c.slideId)} changed in Google Slides since it was read.`;
          break;
        }
        if (live.length > 0) {
          requests.push({
            deleteText: {
              objectId: c.elementId,
              textRange: { type: "ALL" },
            },
          });
        }
        if (c.text.length > 0) {
          requests.push({
            insertText: {
              objectId: c.elementId,
              insertionIndex: 0,
              text: c.text,
            },
          });
        }
        liveShapeText.set(key, c.text);
        undoEntries.push({ kind: "text", slideId: c.slideId, elementId: c.elementId, before: live, after: c.text });
        sent.push(c.id);
        break;
      }

      case "setTableCell": {
        const tableKey = `${c.slideId}\0${c.tableId}`;
        if (!slideIds.has(c.slideId) || !elementIds.has(tableKey)) {
          problems[c.id] = `Table on ${slideLabel(c.slideId)} no longer exists in Google Slides.`;
          break;
        }
        const cellKey = `${c.slideId}\0${c.tableId}\0${c.row}\0${c.col}`;
        const live = liveTableCellText.get(cellKey) ?? "";
        if (live !== c.before) {
          problems[c.id] = `Table cell (${c.row + 1}, ${c.col + 1}) on ${slideLabel(c.slideId)} changed in Google Slides since it was read.`;
          break;
        }
        const cellLocation = { rowIndex: c.row, columnIndex: c.col };
        if (live.length > 0) {
          requests.push({
            deleteText: {
              objectId: c.tableId,
              cellLocation,
              textRange: { type: "ALL" },
            },
          });
        }
        if (c.text.length > 0) {
          requests.push({
            insertText: {
              objectId: c.tableId,
              cellLocation,
              insertionIndex: 0,
              text: c.text,
            },
          });
        }
        liveTableCellText.set(cellKey, c.text);
        undoEntries.push({
          kind: "tableCell",
          slideId: c.slideId,
          tableId: c.tableId,
          row: c.row,
          col: c.col,
          before: live,
          after: c.text,
        });
        sent.push(c.id);
        break;
      }

      case "setNotes": {
        if (!slideIds.has(c.slideId)) {
          problems[c.id] = `${slideLabel(c.slideId)} was deleted in Google Slides.`;
          break;
        }
        const notesObjId = liveNotesObjId.get(c.slideId) ?? c.speakerNotesObjectId;
        if (!notesObjId) {
          problems[c.id] = `${slideLabel(c.slideId)} has no speaker notes container ID in Google Slides.`;
          break;
        }
        const live = liveNotesText.get(c.slideId) ?? "";
        if (live !== c.before) {
          problems[c.id] = `Speaker notes on ${slideLabel(c.slideId)} changed in Google Slides since they were read.`;
          break;
        }
        if (live.length > 0) {
          requests.push({
            deleteText: {
              objectId: notesObjId,
              textRange: { type: "ALL" },
            },
          });
        }
        if (c.notes.length > 0) {
          requests.push({
            insertText: {
              objectId: notesObjId,
              insertionIndex: 0,
              text: c.notes,
            },
          });
        }
        liveNotesText.set(c.slideId, c.notes);
        undoEntries.push({
          kind: "notes",
          slideId: c.slideId,
          speakerNotesObjectId: notesObjId,
          before: live,
          after: c.notes,
        });
        sent.push(c.id);
        break;
      }

      case "formatText": {
        const key = `${c.slideId}\0${c.elementId}`;
        if (!slideIds.has(c.slideId) || !elementIds.has(key)) {
          problems[c.id] = `${c.elementLabel} on ${slideLabel(c.slideId)} no longer exists in Google Slides.`;
          break;
        }
        requests.push(...buildTextStyleUpdate(c.elementId, c.format));
        sent.push(c.id);
        break;
      }

      case "setBackground": {
        if (!slideIds.has(c.slideId)) {
          problems[c.id] = `${slideLabel(c.slideId)} no longer exists in Google Slides.`;
          break;
        }
        const prevBg = liveBackground.get(c.slideId) ?? null;
        requests.push({
          updatePageProperties: {
            objectId: c.slideId,
            pageProperties: {
              pageBackgroundFill: {
                solidFill: { color: { rgbColor: hexToRgbColor(c.color) } },
              },
            },
            fields: "pageBackgroundFill.solidFill.color",
          },
        });
        liveBackground.set(c.slideId, c.color);
        undoEntries.push({ kind: "background", slideId: c.slideId, before: prevBg, after: c.color });
        sent.push(c.id);
        break;
      }

      case "deleteElement": {
        const key = `${c.slideId}\0${c.elementId}`;
        if (!slideIds.has(c.slideId) || !elementIds.has(key)) {
          problems[c.id] = `${c.elementLabel} on ${slideLabel(c.slideId)} was already deleted in Google Slides.`;
          break;
        }
        deleteRequests.push({ deleteObject: { objectId: c.elementId } });
        elementIds.delete(key);
        sent.push(c.id);
        break;
      }

      case "deleteSlide": {
        if (!slideIds.has(c.slideId)) {
          problems[c.id] = `Slide ${c.beforeIndex + 1} was already deleted in Google Slides.`;
          break;
        }
        deleteRequests.push({ deleteObject: { objectId: c.slideId } });
        slideIds.delete(c.slideId);
        sent.push(c.id);
        break;
      }

      case "comment": {
        driveActions.push({ kind: "comment", change: c });
        sent.push(c.id);
        break;
      }
      case "reply": {
        driveActions.push({ kind: "reply", change: c });
        sent.push(c.id);
        break;
      }
      case "resolveComment": {
        driveActions.push({ kind: "resolveComment", change: c });
        sent.push(c.id);
        break;
      }
    }
  }

  const allRequests = [...requests, ...deleteRequests];
  const lastSend: LastSend | null =
    undoEntries.length > 0
      ? {
          sentAt: Date.now(),
          count: sent.length,
          summary: `${sent.length} change${sent.length === 1 ? "" : "s"}`,
          entries: undoEntries,
        }
      : null;

  return { requests: allRequests, postCreateNotes, driveActions, sent, problems, lastSend };
}

export interface UndoPlan {
  requests: unknown[];
  restored: number;
  skipped: string[];
}

/** Plans Google Slides batchUpdate requests to undo the previous send if targets haven't been changed since. */
export function planUndoSend(lastSend: LastSend, fresh: Snapshot): UndoPlan {
  const requests: unknown[] = [];
  const skipped: string[] = [];
  let restored = 0;

  const slideById = new Map(fresh.slides.map((s) => [s.objectId, s]));

  // Undo in reverse order so chained edits on the same element roll back cleanly.
  const entries = [...lastSend.entries].reverse();
  const seenText = new Map<string, string>();
  const seenCell = new Map<string, string>();
  const seenNotes = new Map<string, string>();

  for (const entry of entries) {
    switch (entry.kind) {
      case "text": {
        const key = `${entry.slideId}\0${entry.elementId}`;
        const slide = slideById.get(entry.slideId);
        const shape = slide?.elements.find((el) => el.kind === "shape" && el.objectId === entry.elementId);
        if (!shape || shape.kind !== "shape") {
          skipped.push(`${entry.elementId} no longer exists`);
          break;
        }
        const current = seenText.has(key) ? seenText.get(key)! : shape.text;
        if (current !== entry.after) {
          skipped.push(`${entry.elementId} changed since the send`);
          break;
        }
        if (current.length > 0) {
          requests.push({ deleteText: { objectId: entry.elementId, textRange: { type: "ALL" } } });
        }
        if (entry.before.length > 0) {
          requests.push({ insertText: { objectId: entry.elementId, insertionIndex: 0, text: entry.before } });
        }
        seenText.set(key, entry.before);
        restored++;
        break;
      }

      case "tableCell": {
        const key = `${entry.slideId}\0${entry.tableId}\0${entry.row}\0${entry.col}`;
        const slide = slideById.get(entry.slideId);
        const table = slide?.elements.find((el) => el.kind === "table" && el.objectId === entry.tableId);
        if (!table || table.kind !== "table") {
          skipped.push(`table ${entry.tableId} no longer exists`);
          break;
        }
        const liveCell = table.cells.find((c) => c.row === entry.row && c.col === entry.col);
        const current = seenCell.has(key) ? seenCell.get(key)! : (liveCell?.text ?? "");
        if (current !== entry.after) {
          skipped.push(`table cell (${entry.row + 1}, ${entry.col + 1}) changed since the send`);
          break;
        }
        const cellLocation = { rowIndex: entry.row, columnIndex: entry.col };
        if (current.length > 0) {
          requests.push({ deleteText: { objectId: entry.tableId, cellLocation, textRange: { type: "ALL" } } });
        }
        if (entry.before.length > 0) {
          requests.push({ insertText: { objectId: entry.tableId, cellLocation, insertionIndex: 0, text: entry.before } });
        }
        seenCell.set(key, entry.before);
        restored++;
        break;
      }

      case "notes": {
        const slide = slideById.get(entry.slideId);
        if (!slide) {
          skipped.push(`slide ${entry.slideId} no longer exists`);
          break;
        }
        const current = seenNotes.has(entry.slideId) ? seenNotes.get(entry.slideId)! : slide.speakerNotes;
        if (current !== entry.after) {
          skipped.push(`speaker notes on ${entry.slideId} changed since the send`);
          break;
        }
        if (current.length > 0) {
          requests.push({ deleteText: { objectId: entry.speakerNotesObjectId, textRange: { type: "ALL" } } });
        }
        if (entry.before.length > 0) {
          requests.push({ insertText: { objectId: entry.speakerNotesObjectId, insertionIndex: 0, text: entry.before } });
        }
        seenNotes.set(entry.slideId, entry.before);
        restored++;
        break;
      }

      case "background": {
        const slide = slideById.get(entry.slideId);
        if (!slide) {
          skipped.push(`slide ${entry.slideId} no longer exists`);
          break;
        }
        if ((slide.background ?? null) !== entry.after) {
          skipped.push(`background on ${entry.slideId} changed since the send`);
          break;
        }
        if (entry.before) {
          requests.push({
            updatePageProperties: {
              objectId: entry.slideId,
              pageProperties: {
                pageBackgroundFill: { solidFill: { color: { rgbColor: hexToRgbColor(entry.before) } } },
              },
              fields: "pageBackgroundFill.solidFill.color",
            },
          });
        } else {
          requests.push({
            updatePageProperties: {
              objectId: entry.slideId,
              pageProperties: { pageBackgroundFill: { propertyState: "INHERIT" } },
              fields: "pageBackgroundFill.propertyState",
            },
          });
        }
        restored++;
        break;
      }

      case "createdObject": {
        const existsAsSlide = slideById.has(entry.objectId);
        const existsAsElement = fresh.slides.some((s) => s.elements.some((el) => el.objectId === entry.objectId));
        if (!existsAsSlide && !existsAsElement) {
          skipped.push(`${entry.label} was already deleted`);
          break;
        }
        requests.push({ deleteObject: { objectId: entry.objectId } });
        restored++;
        break;
      }
    }
  }

  return { requests, restored, skipped };
}
