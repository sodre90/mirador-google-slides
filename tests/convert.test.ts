import { describe, expect, test } from "bun:test";
import { snapshotOf } from "../shared/convert.ts";
import { makePresentationFixture } from "./fake-slides.ts";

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
    }
    // Grouped shape inherits parent translateX=360, translateY=270 + child (10, 5) = (370, 275).
    const groupedCaption = s2.elements[3]!;
    expect(groupedCaption.objectId).toBe("s2_caption");
    expect(groupedCaption.bounds).toEqual({ x: 370, y: 275, w: 300, h: 40 });

    expect(snap.comments).toHaveLength(1);
    expect(snap.comments![0]!.replies[0]!.content).toBe("Will do");
  });
});
