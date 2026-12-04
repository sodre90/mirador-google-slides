import { describe, expect, test } from "bun:test";
import { snapshotOf, type GooglePresentationResponse } from "../shared/convert.ts";
import { slideDisplayTitle } from "../shared/deck.ts";
import { makePresentationFixture } from "./fake-slides.ts";

const PT = (magnitude: number) => ({ magnitude, unit: "PT" });

/** A deck whose slide title takes its look from a layout placeholder, which takes it from the master's. */
function inheritingDeck(): GooglePresentationResponse {
  return {
    presentationId: "deck",
    masters: [
      {
        objectId: "master",
        pageElements: [
          {
            objectId: "master_title",
            shape: {
              placeholder: { type: "TITLE" },
              shapeProperties: { contentAlignment: "MIDDLE" },
              text: {
                textElements: [
                  { paragraphMarker: { style: { alignment: "CENTER" } } },
                  { textRun: { content: "\n", style: { fontSize: PT(30), fontFamily: "Plus Jakarta Sans", foregroundColor: { opaqueColor: { rgbColor: {} } } } } },
                ],
              },
            },
          },
        ],
      },
    ],
    layouts: [
      {
        objectId: "layout",
        layoutProperties: { masterObjectId: "master" },
        pageElements: [
          {
            objectId: "layout_title",
            shape: { placeholder: { type: "TITLE", parentObjectId: "master_title" }, text: { textElements: [{ textRun: { content: "\n", style: { italic: true } } }] } },
          },
        ],
      },
    ],
    slides: [
      {
        objectId: "slide",
        slideProperties: { layoutObjectId: "layout", masterObjectId: "master" },
        pageElements: [
          {
            objectId: "title",
            size: { width: PT(400), height: PT(60) },
            shape: {
              shapeType: "TEXT_BOX",
              placeholder: { type: "TITLE", parentObjectId: "layout_title" },
              text: { textElements: [{ textRun: { content: "Data Platform\u000bScrum of Scrums\n", style: { bold: true } } }] },
            },
          },
          { objectId: "logo", image: { contentUrl: "https://lh7.googleusercontent.com/signed-1" } },
        ],
      },
    ],
  };
}

describe("snapshotOf", () => {
  test("converts slides, theme colors, bullets, tables, grouped elements, layouts, speaker notes, and comments", () => {
    const fixture = makePresentationFixture();
    const snap = snapshotOf(fixture, "ana@example.com", 1_700_000_000_000, {
      comments: [
        {
          id: "cm_1",
          content: "Tighten the subtitle",
          resolved: false,
          author: { displayName: "Ben" },
          quotedFileContent: { value: "Shipping faster together" },
          replies: [{ id: "r_1", content: "Will do", author: { displayName: "Ana" } }],
        },
      ],
    });

    expect(snap.title).toBe("Q4 Product Launch");
    expect(snap.revisionId).toBe("rev-001");
    expect(snap.pageSize).toEqual({ widthPt: 720, heightPt: 405 });
    expect(snap.layouts).toHaveLength(2);
    expect(snap.layouts[1]!.placeholders).toHaveLength(2);

    expect(snap.slides).toHaveLength(2);
    const s1 = snap.slides[0]!;
    expect(s1.background).toBe("#ffffff");
    expect(s1.speakerNotesObjectId).toBe("notes_shape_1");
    expect(s1.speakerNotes).toBe("Welcome everyone to Q4 launch.");
    expect(s1.elements).toHaveLength(2);

    const title = s1.elements[0]!;
    expect(title.kind).toBe("shape");
    if (title.kind === "shape") {
      expect(title.text).toBe("Q4 Product Launch");
      expect(title.placeholderType).toBe("CENTERED_TITLE");
      expect(title.bounds).toEqual({ x: 60, y: 110, w: 600, h: 80 });
      expect(title.align).toBe("CENTER");
      expect(title.textStyle?.bold).toBe(true);
      expect(title.textStyle?.fontSize).toBe(36);
      // Resolved from master colorScheme DARK1.
      expect(title.textStyle?.color).toBe("#1f2124");
    }

    const subtitle = s1.elements[1]!;
    if (subtitle.kind === "shape") {
      expect(subtitle.textStyle?.color).toBe("#1a73e8");
    }

    const s2 = snap.slides[1]!;
    expect(s2.speakerNotes).toBe("");
    // 2 shapes + 1 table + 1 flattened grouped shape = 4 elements
    expect(s2.elements).toHaveLength(4);
    const body = s2.elements[1]!;
    if (body.kind === "shape") {
      expect(body.hasBullets).toBe(true);
      expect(body.text).toBe("Activation up 24%\nLatency cut in half");
    }
    const table = s2.elements[2]!;
    expect(table.kind).toBe("table");
    if (table.kind === "table") {
      expect(table.rows).toBe(2);
      expect(table.cols).toBe(2);
      expect(table.cells.find((c) => c.row === 1 && c.col === 1)?.text).toBe("68");
      // Google's placeholder table size is ignored in favour of its columns and rows.
      expect(table.bounds).toEqual({ x: 360, y: 105, w: 300, h: 140 });
      expect(table.columnWidths).toEqual([180, 120]);
      expect(table.rowHeights).toEqual([70, 70]);
    }
    // Grouped shape inherits parent translateX=360, translateY=270 + child (10, 5) = (370, 275).
    const groupedCaption = s2.elements[3]!;
    expect(groupedCaption.objectId).toBe("s2_caption");
    expect(groupedCaption.bounds).toEqual({ x: 370, y: 275, w: 300, h: 40 });

    expect(snap.comments).toHaveLength(1);
    expect(snap.comments![0]!.replies[0]!.content).toBe("Will do");
  });

  test("a placeholder shape takes the look its layout and master give it, and its own run style wins", () => {
    const title = snapshotOf(inheritingDeck(), "ana@example.com", 0).slides[0]!.elements[0]!;
    expect(title.kind === "shape" && title.textStyle).toEqual({ bold: true, italic: true, fontSize: 30, color: "#000000", fontFamily: "Plus Jakarta Sans" });
    expect(title.kind === "shape" && [title.align, title.verticalAlign]).toEqual(["CENTER", "MIDDLE"]);
  });

  test("a soft line break in a title reads as a space in the slide's name", () => {
    const snap = snapshotOf(inheritingDeck(), "ana@example.com", 0);
    expect(slideDisplayTitle(snap.slides[0]!)).toBe("Data Platform Scrum of Scrums");
  });

  test("a slide's content hash ignores re-signed image addresses and speaker notes, and follows its text and layout", () => {
    const hashOf = (edit: (deck: GooglePresentationResponse) => void) => {
      const deck = inheritingDeck();
      edit(deck);
      return snapshotOf(deck, "ana@example.com", 0).slides[0]!.contentHash;
    };
    const original = hashOf(() => {});
    expect(hashOf((deck) => (deck.slides![0]!.pageElements![1]!.image!.contentUrl = "https://lh7.googleusercontent.com/signed-2"))).toBe(original);
    expect(hashOf((deck) => (deck.slides![0]!.slideProperties!.notesPage = { objectId: "notes", pageElements: [] }))).toBe(original);
    expect(hashOf((deck) => (deck.slides![0]!.pageElements![0]!.shape!.text = { textElements: [{ textRun: { content: "Other\n" } }] }))).not.toBe(original);
    expect(hashOf((deck) => (deck.layouts![0]!.pageElements![0]!.shape!.shapeType = "RECTANGLE"))).not.toBe(original);
  });
});
