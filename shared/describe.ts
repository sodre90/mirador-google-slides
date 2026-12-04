import { changeSummary, elementLabel, projectDeck, slideDisplayTitle } from "./deck.ts";
import type { GoogleSlides } from "./document.ts";
import { describeMarkPlace } from "./marks.ts";

export function describeDocument(doc: GoogleSlides): string {
  const lines: string[] = [];

  if (!doc.presentationId) {
    lines.push("No Google Slides presentation is linked yet.");
    lines.push('Apply { "op": "link", "url": "https://docs.google.com/presentation/d/<id>/edit" }, then run the task "pull".');
    return lines.join("\n");
  }

  if (!doc.snapshot) {
    lines.push(`Linked to ${doc.url ?? doc.presentationId}.`);
    lines.push('Run the task "pull" to read the presentation.');
    return lines.join("\n");
  }

  const snap = doc.snapshot;
  const deck = projectDeck(snap, doc.changes);

  lines.push(`# ${snap.title}`);
  lines.push(`URL: ${doc.url ?? snap.title}`);
  lines.push(`Account: ${snap.account} · Page size: ${snap.pageSize.widthPt}×${snap.pageSize.heightPt} pt · Slides: ${deck.activeSlides.length}`);
  if (snap.layouts.length > 0) {
    lines.push(`Layouts: ${snap.layouts.map((l) => l.name).join(", ")}`);
  }

  if (snap.slides.some((slide) => slide.picture)) {
    lines.push("Each slide's `picture` is Google's own rendering of it as of the last read, without the pending changes, a PNG relative to this document's folder: open it to see how the slide looks.");
  }

  lines.push("");
  lines.push("## Slides");
  for (const slide of deck.slides) {
    const flags: string[] = [];
    if (slide.addedBy) flags.push("NEW");
    if (slide.duplicatedBy) flags.push("DUPLICATED");
    if (slide.deletedBy) flags.push("PENDING DELETE");
    if (slide.movedBy) flags.push("MOVED");
    if (slide.skipped) flags.push("skipped");
    if (slide.background) flags.push(`bg:${slide.background}`);
    const numLabel = slide.slideNumber !== null ? `Slide ${slide.slideNumber}` : `Slide (deleted)`;
    const title = slideDisplayTitle(slide);
    lines.push(
      `### ${numLabel}: ${title} [${slide.objectId}]${slide.layoutName ? ` (${slide.layoutName})` : ""}${flags.length ? ` {${flags.join(", ")}}` : ""}`,
    );
    if (slide.picture) lines.push(`  picture: ${slide.picture}`);

    if (slide.elements.length === 0) {
      lines.push("  (no elements)");
    } else {
      for (const el of slide.elements) {
        const b = `(${Math.round(el.bounds.x)},${Math.round(el.bounds.y)} ${Math.round(el.bounds.w)}×${Math.round(el.bounds.h)}pt)`;
        const tags: string[] = [];
        if (el.deletedBy) tags.push("PENDING DELETE");
        if (el.kind === "shape") {
          if (el.addedBy) tags.push("NEW");
          if (el.textChange) tags.push("pending text");
          if (el.formatChange) tags.push("pending format");
          if (el.textStyle?.bold) tags.push("bold");
          if (el.textStyle?.italic) tags.push("italic");
          if (el.textStyle?.fontSize) tags.push(`${el.textStyle.fontSize}pt`);
          const textPreview = el.text ? JSON.stringify(el.text) : "(empty)";
          lines.push(`  - [${el.objectId}] ${elementLabel(el)} ${b}: ${textPreview}${tags.length ? ` {${tags.join(", ")}}` : ""}`);
        } else if (el.kind === "table") {
          lines.push(`  - [${el.objectId}] table (${el.rows}×${el.cols}) ${b}${tags.length ? ` {${tags.join(", ")}}` : ""}`);
          for (let r = 0; r < el.rows; r++) {
            const rowCells: string[] = [];
            for (let col = 0; col < el.cols; col++) {
              const cell = el.cells.find((item) => item.row === r && item.col === col);
              const val = cell?.text ?? "";
              rowCells.push(`${cell?.cellChange ? "*" : ""}${JSON.stringify(val)}`);
            }
            lines.push(`      Row ${r}: ${rowCells.join(" | ")}`);
          }
        } else if (el.kind === "image") {
          const label = el.title || el.description || "image";
          lines.push(`  - [${el.objectId}] image ${b}: ${JSON.stringify(label)}${tags.length ? ` {${tags.join(", ")}}` : ""}`);
        } else if (el.kind === "line") {
          lines.push(`  - [${el.objectId}] line ${b}${tags.length ? ` {${tags.join(", ")}}` : ""}`);
        }
      }
    }

    if (slide.speakerNotes || slide.notesChange) {
      lines.push(`  Speaker notes${slide.notesChange ? " [pending]" : ""}: ${JSON.stringify(slide.speakerNotes)}`);
    }
  }

  const allComments = snap.comments ?? [];
  const openComments = allComments.filter((t) => !t.resolved);
  const resolvedCount = allComments.length - openComments.length;
  if (allComments.length > 0) {
    lines.push("");
    lines.push(`## Comments (${openComments.length} open${resolvedCount > 0 ? `, ${resolvedCount} resolved` : ""})`);
    for (const t of openComments) {
      const quote = t.quotedText ? ` [“${t.quotedText}”]` : "";
      lines.push(`- ${t.commentId} ${t.author}${quote}: ${JSON.stringify(t.content)}`);
      for (const r of t.replies) {
        lines.push(`  - ${r.author}: ${JSON.stringify(r.content)}`);
      }
    }
  }

  if (doc.marks.length > 0) {
    const marks = doc.marks.toSorted((a, b) => Number(a.done) - Number(b.done));
    lines.push("");
    lines.push("## Marks the user made, open first");
    for (const mark of marks) {
      lines.push(`- ${mark.id}${mark.done ? " (done)" : ""} ${describeMarkPlace(deck, mark)} — ${JSON.stringify(mark.note)}`);
    }
  }

  lines.push("");
  if (doc.changes.length === 0) {
    lines.push("## Pending changes\nNone.");
  } else {
    const approvedCount = doc.changes.filter((c) => c.approved).length;
    lines.push(`## Pending changes (${doc.changes.length}, ${approvedCount} approved)`);
    for (const c of doc.changes) {
      const status = c.approved ? "approved" : "pending";
      const problem = c.problem ? ` — CONFLICT: ${c.problem}` : "";
      lines.push(`- ${c.id} [${status}, ${c.author}]: ${changeSummary(c, deck)}${problem}`);
    }
  }

  if (doc.lastSend) {
    lines.push(`Last send: ${doc.lastSend.summary} (user can undo if unchanged in Google Slides).`);
  }

  lines.push("");
  lines.push("Operations (one per apply call):");
  lines.push('- { "op": "setText", "slide": 1, "element": "title" | "body" | "<objectId>", "text": "New text" }');
  lines.push('- { "op": "setTableCell", "slide": 2, "table": "<tableId>", "row": 0, "col": 1, "text": "42%" }');
  lines.push('- { "op": "setNotes", "slide": 1, "notes": "Speaker talking points…" }');
  lines.push('- { "op": "formatText", "slide": 1, "element": "title", "bold": true, "italic": false, "fontSize": 28, "color": "#1a73e8", "align": "CENTER" }');
  lines.push('- { "op": "addSlide", "at": 2, "layout": "TITLE_AND_BODY", "title": "Roadmap", "body": "Q1\\nQ2", "notes": "Walk through milestones" }');
  lines.push('- { "op": "duplicateSlide", "slide": 1, "at": 2 } | { "op": "moveSlide", "slide": 3, "to": 1 } | { "op": "deleteSlide", "slide": 2 }');
  lines.push('- { "op": "addTextBox", "slide": 1, "text": "Footnote", "x": 40, "y": 340, "w": 300, "h": 40, "fontSize": 12, "fill": "#fef7e0" }');
  lines.push('- { "op": "deleteElement", "slide": 1, "element": "<objectId>" } | { "op": "setBackground", "slide": 1, "color": "#f8f9fa" }');
  lines.push('- { "op": "comment", "slide": 1, "content": "Tighten the subtitle" } | { "op": "reply", "commentId": "<id>", "content": "Done" } | { "op": "resolveComment", "commentId": "<id>" }');
  lines.push('- { "op": "setQuotaProject", "project": "<gcp-project-id>" } (if Slides API requires an explicit Google Cloud quota project)');
  lines.push('- { "op": "drop", "id": "c1" }');
  lines.push('- { "op": "markDone", "mark": "m1" } once you\'ve dealt with a mark the user made ("done": false opens it again) | { "op": "removeMark", "mark": "m1" }');
  lines.push("Only the user can approve changes and send them to Google Slides.");

  return lines.join("\n");
}
