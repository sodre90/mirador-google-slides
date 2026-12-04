import { describe, expect, test } from "bun:test";
import type { AppAuthor } from "../mirador/api.ts";
import { snapshotOf } from "../shared/convert.ts";
import { projectDeck } from "../shared/deck.ts";
import { describeDocument } from "../shared/describe.ts";
import { newDocument, presentationIdFromUrl, slideIdFromUrl, type GoogleSlides } from "../shared/document.ts";
import { applyOperation, parseDocument } from "../shared/operations.ts";
import { makePresentationFixture } from "./fake-slides.ts";

const AGENT: AppAuthor = { kind: "agent", conversationId: "conv-1", turnSeq: 1 };
const YOU: AppAuthor = { kind: "you" };

function loadedDoc(): GoogleSlides {
  const snap = snapshotOf(makePresentationFixture(), "ana@example.com", 1000, {
    comments: [{ id: "cm_1", content: "Check NPS", resolved: false, author: { displayName: "Ben" }, replies: [] }],
  });
  let doc = newDocument();
  doc = applyOperation(doc, { op: "link", url: "https://docs.google.com/presentation/d/1testPresentationIdForMiradorSlides/edit#slide=id.p" }, AGENT).document;
  doc = applyOperation(doc, { op: "pulled", snapshot: snap }, AGENT).document;
  return doc;
}

describe("presentationIdFromUrl", () => {
  test("extracts ID from Google Slides URLs and raw IDs", () => {
    expect(presentationIdFromUrl("https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit#slide=id.g123")).toBe(
      "1AbCdEfGhIjKlMnOpQrStUvWxYz",
    );
    expect(presentationIdFromUrl("1AbCdEfGhIjKlMnOpQrStUvWxYz")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(presentationIdFromUrl("https://example.com/nope")).toBeNull();
    expect(slideIdFromUrl("https://docs.google.com/presentation/d/abc/edit?slide=id.h5bf1_0_123#slide=id.h5bf1_0_123")).toBe("h5bf1_0_123");
    expect(slideIdFromUrl("https://docs.google.com/presentation/d/abc/edit#slide=id.g99")).toBe("g99");
    expect(slideIdFromUrl("https://docs.google.com/presentation/d/abc/edit")).toBeNull();
  });
});

describe("operations & projection", () => {
  test("agent proposes text, table cell, notes, format, addSlide, moveSlide, addTextBox, background, deleteSlide", () => {
    let doc = loadedDoc();

    doc = applyOperation(doc, { op: "setText", slide: 1, element: "title", text: "Q4 Launch Plan" }, AGENT).document;
    doc = applyOperation(doc, { op: "setTableCell", slide: 2, row: 1, col: 1, text: "72" }, AGENT).document;
    doc = applyOperation(doc, { op: "setNotes", slide: 2, notes: "Highlight the 24% activation jump." }, AGENT).document;
    doc = applyOperation(doc, { op: "formatText", slide: 1, element: "subtitle", bold: true, color: "#188038", align: "LEFT" }, AGENT).document;
    doc = applyOperation(doc, { op: "addSlide", at: 2, layout: "TITLE_AND_BODY", title: "Agenda", body: "1. Recap\n2. Metrics", notes: "Quick intro" }, AGENT).document;
    doc = applyOperation(doc, { op: "addTextBox", slide: 1, text: "Confidential", x: 520, y: 360, w: 160, h: 30, fontSize: 10 }, AGENT).document;
    doc = applyOperation(doc, { op: "setBackground", slide: 1, color: "#f8f9fa" }, AGENT).document;

    expect(doc.changes).toHaveLength(7);
    expect(doc.changes.every((c) => !c.approved && c.author === "agent")).toBe(true);

    const deck = projectDeck(doc.snapshot!, doc.changes);
    expect(deck.activeSlides).toHaveLength(3);
    expect(deck.activeSlides[0]!.background).toBe("#f8f9fa");
    expect(deck.activeSlides[1]!.addedBy?.title).toBe("Agenda");
    expect(deck.activeSlides[2]!.speakerNotes).toBe("Highlight the 24% activation jump.");

    // Agent can also edit a pending added slide's title directly in place.
    const edited = applyOperation(doc, { op: "setText", slide: 2, element: "title", text: "Updated Agenda" }, AGENT).document;
    expect(edited.changes).toHaveLength(7);
    const updatedDeck = projectDeck(edited.snapshot!, edited.changes);
    expect(updatedDeck.activeSlides[1]!.addedBy?.title).toBe("Updated Agenda");

    // Moving Slide 3 to position 1 reorders the projected deck.
    const moved = applyOperation(edited, { op: "moveSlide", slide: 3, to: 1 }, AGENT).document;
    const movedDeck = projectDeck(moved.snapshot!, moved.changes);
    expect(movedDeck.activeSlides[0]!.objectId).toBe("slide_2");

    // Describe lists all slides, pending changes, and operations.
    const desc = describeDocument(moved);
    expect(desc).toContain("# Q4 Product Launch");
    expect(desc).toContain("Updated Agenda");
    expect(desc).toContain("Highlight the 24% activation jump.");
    expect(desc).toContain("## Pending changes (8, 0 approved)");
  });

  test("only user can approve changes; user edits are pre-approved and support inverse restore", () => {
    let doc = loadedDoc();
    doc = applyOperation(doc, { op: "setText", slide: 1, element: "title", text: "New Title" }, AGENT).document;

    expect(() => applyOperation(doc, { op: "approve", id: "c1" }, AGENT)).toThrow("Only the user");
    expect(() => applyOperation(doc, { op: "approveAll" }, AGENT)).toThrow("Only the user");

    const approved = applyOperation(doc, { op: "approve", id: "c1" }, YOU);
    expect(approved.document.changes[0]!.approved).toBe(true);

    // Inverse restores previous state.
    const undone = applyOperation(approved.document, approved.inverse, YOU).document;
    expect(undone.changes[0]!.approved).toBe(false);

    // User's own edit is immediately approved.
    const userEdit = applyOperation(doc, { op: "setNotes", slide: 1, notes: "My note" }, YOU).document;
    expect(userEdit.changes[1]!.approved).toBe(true);
    expect(userEdit.changes[1]!.author).toBe("you");
  });

  test("deleteSlide refuses deleting the only remaining slide, and parseDocument round-trips JSON", () => {
    let doc = loadedDoc();
    doc = applyOperation(doc, { op: "deleteSlide", slide: 2 }, YOU).document;
    expect(() => applyOperation(doc, { op: "deleteSlide", slide: 1 }, YOU)).toThrow("only remaining slide");

    const serialized = JSON.stringify(doc);
    const parsed = parseDocument(serialized);
    expect(parsed.presentationId).toBe(doc.presentationId);
    expect(parsed.changes).toHaveLength(1);
  });

  test("comments operations validate existing threads", () => {
    let doc = loadedDoc();
    doc = applyOperation(doc, { op: "comment", slide: 1, content: "Looks sharp" }, AGENT).document;
    doc = applyOperation(doc, { op: "reply", commentId: "cm_1", content: "Updated to 72" }, AGENT).document;
    doc = applyOperation(doc, { op: "resolveComment", commentId: "cm_1", resolved: true }, YOU).document;
    expect(doc.changes).toHaveLength(3);
    expect(() => applyOperation(doc, { op: "reply", commentId: "missing", content: "Hi" }, AGENT)).toThrow("No comment thread");
  });
});
