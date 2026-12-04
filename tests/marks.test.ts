import { describe, expect, test } from "bun:test";
import type { AppAuthor } from "../mirador/api.ts";
import { snapshotOf } from "../shared/convert.ts";
import { projectDeck } from "../shared/deck.ts";
import { describeDocument } from "../shared/describe.ts";
import { newDocument, type GoogleSlides } from "../shared/document.ts";
import { elementsUnder, markLabel, markMessage, targetAt } from "../shared/marks.ts";
import { applyOperation, parseDocument } from "../shared/operations.ts";
import { makePresentationFixture } from "./fake-slides.ts";

const YOU: AppAuthor = { kind: "you" };
const AGENT: AppAuthor = { kind: "agent", conversationId: "conv-1", turnSeq: 1 };

function loadedDoc(): GoogleSlides {
  const snap = snapshotOf(makePresentationFixture(), "ana@example.com", 1000, {});
  let doc = newDocument();
  doc = applyOperation(doc, { op: "link", url: "https://docs.google.com/presentation/d/1testPresentationIdForMiradorSlides/edit" }, YOU).document;
  return applyOperation(doc, { op: "pulled", snapshot: snap }, YOU).document;
}

const deckOf = (doc: GoogleSlides) => projectDeck(doc.snapshot!, doc.changes);
const slideNamed = (doc: GoogleSlides, id: string) => deckOf(doc).slides.find((slide) => slide.objectId === id)!;

const titleAndCell = {
  op: "mark",
  marks: [
    { slide: "slide_1", box: { x: 60, y: 110, w: 600, h: 80 }, element: "s1_title" },
    { slide: "slide_2", box: { x: 540, y: 175, w: 120, h: 70 }, element: "s2_table", cell: { row: 1, col: 1 } },
  ],
  note: "Make these stand out",
};

describe("what a click or a drag marks", () => {
  test("a click marks the topmost element under it, and a table click narrows to the cell", () => {
    const doc = loadedDoc();
    expect(targetAt(slideNamed(doc, "slide_1"), { x: 300, y: 150 })).toEqual({ box: { x: 60, y: 110, w: 600, h: 80 }, elementId: "s1_title" });
    expect(targetAt(slideNamed(doc, "slide_2"), { x: 600, y: 200 })).toEqual({
      box: { x: 540, y: 175, w: 120, h: 70 },
      elementId: "s2_table",
      cell: { row: 1, col: 1 },
    });
    expect(targetAt(slideNamed(doc, "slide_1"), { x: 10, y: 10 })).toBeNull();
  });

  test("a click skips an element pending delete", () => {
    const doc = applyOperation(loadedDoc(), { op: "deleteElement", slide: 1, element: "s1_title" }, AGENT).document;
    expect(targetAt(slideNamed(doc, "slide_1"), { x: 300, y: 150 })).toBeNull();
  });

  test("a dragged box covers the elements mostly inside it, or else the smallest one holding it", () => {
    const slide = slideNamed(loadedDoc(), "slide_2");
    expect(elementsUnder(slide, { x: 40, y: 20, w: 640, h: 80 }).map((el) => el.objectId)).toEqual(["s2_title"]);
    expect(elementsUnder(slide, { x: 380, y: 120, w: 40, h: 20 }).map((el) => el.objectId)).toEqual(["s2_table"]);
    expect(elementsUnder(slide, { x: 5, y: 350, w: 30, h: 30 })).toEqual([]);
  });
});

describe("mark operations", () => {
  test("mark numbers each place, keeps the note, and never reuses a removed mark's number", () => {
    let doc = applyOperation(loadedDoc(), titleAndCell, YOU).document;
    expect(doc.marks.map((mark) => [mark.id, mark.slideId, mark.elementId, mark.cell, mark.done])).toEqual([
      ["m1", "slide_1", "s1_title", undefined, false],
      ["m2", "slide_2", "s2_table", { row: 1, col: 1 }, false],
    ]);
    expect(doc.marks.every((mark) => mark.note === "Make these stand out")).toBe(true);

    doc = applyOperation(doc, { op: "removeMark", mark: "m2" }, YOU).document;
    doc = applyOperation(doc, { op: "mark", marks: [{ slide: 2, box: { x: 10, y: 10, w: 50, h: 20 } }], note: "Logo here?" }, YOU).document;
    expect(doc.marks.map((mark) => mark.id)).toEqual(["m1", "m3"]);
    expect(doc.nextMark).toBe(4);
  });

  test("the agent marks one done, by its id or its number, and can open it again", () => {
    let doc = applyOperation(loadedDoc(), titleAndCell, YOU).document;
    const done = applyOperation(doc, { op: "markDone", mark: "m1" }, AGENT);
    expect(done.summary).toBe("Marked m1 done");
    doc = applyOperation(done.document, { op: "markDone", mark: 2 }, AGENT).document;
    expect(doc.marks.map((mark) => mark.done)).toEqual([true, true]);
    doc = applyOperation(doc, { op: "markDone", mark: "1", done: false }, AGENT).document;
    expect(doc.marks.map((mark) => mark.done)).toEqual([false, true]);
    expect(() => applyOperation(doc, { op: "markDone", mark: "m9" }, AGENT)).toThrow("There is no mark m9");
  });

  test("a box is kept on the page and rounded, and a mark needs a note, a deck and a known element", () => {
    const doc = loadedDoc();
    const clamped = applyOperation(doc, { op: "mark", marks: [{ slide: 1, box: { x: -20, y: 380.04, w: 100.26, h: 60 } }], note: "Here" }, YOU).document;
    expect(clamped.marks[0]!.box).toEqual({ x: 0, y: 380, w: 80.3, h: 25 });

    expect(() => applyOperation(doc, { ...titleAndCell, note: "  " }, YOU)).toThrow('needs a "note"');
    expect(() => applyOperation(newDocument(), titleAndCell, YOU)).toThrow();
    expect(() =>
      applyOperation(doc, { op: "mark", marks: [{ slide: 1, box: { x: 1, y: 1, w: 9, h: 9 }, element: "nope" }], note: "x" }, YOU),
    ).toThrow("has no element nope");
    const tooMany = { op: "mark", marks: Array.from({ length: 21 }, () => ({ slide: 1, box: { x: 1, y: 1, w: 9, h: 9 } })), note: "x" };
    expect(() => applyOperation(doc, tooMany, YOU)).toThrow("At most 20 marks");
  });

  test("marks survive a round trip and a pull, and linking another deck clears them", () => {
    const doc = applyOperation(loadedDoc(), titleAndCell, YOU).document;
    const reread = parseDocument(JSON.stringify(doc));
    expect(reread.marks).toEqual(doc.marks);
    expect(reread.nextMark).toBe(3);

    const pulledAgain = applyOperation(doc, { op: "pulled", snapshot: doc.snapshot }, YOU).document;
    expect(pulledAgain.marks).toHaveLength(2);

    const relinked = applyOperation(doc, { op: "link", url: "https://docs.google.com/presentation/d/1anotherPresentationIdForMirador/edit" }, YOU).document;
    expect(relinked.marks).toEqual([]);
  });
});

describe("what the agent reads about marks", () => {
  test("the message names each mark's slide, element and box, the user's words, and the pictures", () => {
    const doc = loadedDoc();
    const marks = [
      { id: "m1", slideId: "slide_1", box: { x: 60, y: 110, w: 600, h: 80 }, elementId: "s1_title" },
      { id: "m2", slideId: "slide_2", box: { x: 540, y: 175, w: 120, h: 70 }, elementId: "s2_table", cell: { row: 1, col: 1 } },
      { id: "m3", slideId: "slide_2", box: { x: 40, y: 20, w: 640, h: 80 } },
    ];
    const text = markMessage("Q4 Product Launch", deckOf(doc), marks, "Make these stand out\n", ["slide_2"]);
    expect(text).toBe(
      [
        "I marked places on the slides of “Q4 Product Launch”:",
        "- Mark 1 (m1) on Slide 1 “Q4 Product Launch” [slide_1]: centered title [s1_title] “Q4 Product Launch”, at (60, 110) 600×80 pt",
        "- Mark 2 (m2) on Slide 2 “Key Metrics” [slide_2]: the cell { row: 1, col: 1 } of table [s2_table] “68”, at (540, 175) 120×70 pt",
        "- Mark 3 (m3) on Slide 2 “Key Metrics” [slide_2]: a box at (40, 20) 640×80 pt, over title [s2_title] “Key Metrics”",
        "",
        "Make these stand out",
        "",
        "(Attached: Google's picture of Slide 2 as of the last read, without the pending changes, with the marks drawn on as numbered pink boxes. Slide 1 has no picture from Google yet. When you've dealt with a mark, apply { \"op\": \"markDone\", \"mark\": \"m1\" }.)",
      ].join("\n"),
    );
  });

  test("the list of marks to send says where each one is in a few words", () => {
    const deck = deckOf(loadedDoc());
    expect(markLabel(deck, { slideId: "slide_1", elementId: "s1_title" })).toBe("Slide 1 · “Q4 Product Launch”");
    expect(markLabel(deck, { slideId: "slide_2", elementId: "s2_table", cell: { row: 1, col: 1 } })).toBe("Slide 2 · table cell 2, 2");
    expect(markLabel(deck, { slideId: "slide_2" })).toBe("Slide 2 · box");
  });

  test("the description lists open marks before done ones, with how to mark them done", () => {
    let doc = applyOperation(loadedDoc(), titleAndCell, YOU).document;
    doc = applyOperation(doc, { op: "markDone", mark: "m1" }, AGENT).document;
    const text = describeDocument(doc);
    const section = text.slice(text.indexOf("## Marks the user made"));
    expect(section.indexOf("- m2 on Slide 2")).toBeLessThan(section.indexOf("- m1 (done) on Slide 1"));
    expect(section).toContain("— \"Make these stand out\"");
    expect(text).toContain('{ "op": "markDone", "mark": "m1" }');
    expect(describeDocument(loadedDoc())).not.toContain("## Marks the user made");
  });
});
