import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearTaskCaches, pull, push, signInTask, undoSend } from "../host/tasks.ts";
import type { AppAuthor, AppTaskContext } from "../mirador/api.ts";
import { describeDocument } from "../shared/describe.ts";
import { newDocument, type GoogleSlides } from "../shared/document.ts";
import { applyOperation } from "../shared/operations.ts";
import { fakeGcloud, fakeSlides, makePresentationFixture, SLIDE_PICTURE, type FakeSlides } from "./fake-slides.ts";

const AGENT: AppAuthor = { kind: "agent", conversationId: "conv-1", turnSeq: 1 };
const YOU: AppAuthor = { kind: "you" };
const URL = "https://docs.google.com/presentation/d/1testPresentationIdForMiradorSlides/edit";

let server: FakeSlides | null = null;
const origEnv = {
  api: process.env.GOOGLE_SLIDES_API_URL,
  drive: process.env.GOOGLE_DRIVE_API_URL,
  gcloud: process.env.GOOGLE_SLIDES_GCLOUD,
};

afterEach(() => {
  server?.stop();
  server = null;
  clearTaskCaches();
  if (origEnv.api === undefined) delete process.env.GOOGLE_SLIDES_API_URL;
  else process.env.GOOGLE_SLIDES_API_URL = origEnv.api;
  if (origEnv.drive === undefined) delete process.env.GOOGLE_DRIVE_API_URL;
  else process.env.GOOGLE_DRIVE_API_URL = origEnv.drive;
  if (origEnv.gcloud === undefined) delete process.env.GOOGLE_SLIDES_GCLOUD;
  else process.env.GOOGLE_SLIDES_GCLOUD = origEnv.gcloud;
});

function setup(accounts: string[], readers = accounts) {
  const fixture = makePresentationFixture();
  server = fakeSlides(fixture, readers, [
    { id: "cm_1", content: "Check Q4 NPS", resolved: false, author: { displayName: "Ben" }, replies: [] },
  ]);
  const gcloud = fakeGcloud(accounts);
  process.env.GOOGLE_SLIDES_API_URL = server.url;
  process.env.GOOGLE_DRIVE_API_URL = server.url;
  process.env.GOOGLE_SLIDES_GCLOUD = gcloud.program;
  return { server, gcloud };
}

function makeCtx(docRef: { doc: GoogleSlides }, author: AppAuthor, folder = mkdtempSync(join(tmpdir(), "slides-doc-"))): AppTaskContext<GoogleSlides> {
  let seq = 1;
  return {
    get document() {
      return docRef.doc;
    },
    file: (p) => join(folder, p),
    documentFolder: folder,
    workspaceFolder: folder,
    pluginFolder: "/tmp",
    author,
    async apply(op) {
      const res = applyOperation(docRef.doc, op, author);
      docRef.doc = res.document;
      return { seq: seq++, author, summary: res.summary, touched: res.touched ?? [], at: Date.now() };
    },
    progress() {},
    signal: new AbortController().signal,
  };
}

describe("Google Slides tasks", () => {
  test("pull reads presentation + comments, retries 401 token once", async () => {
    const { server } = setup(["ana@example.com"]);
    server.expireNextToken = "token-for-ana@example.com";

    const state = { doc: applyOperation(newDocument(), { op: "link", url: URL }, AGENT).document };
    const summary = await pull.run(makeCtx(state, AGENT));

    expect(summary).toContain("Q4 Product Launch");
    expect(summary).toContain("2 slides");
    expect(summary).toContain("1 open comment");
    expect(state.doc.snapshot?.slides).toHaveLength(2);
    expect(state.doc.snapshot?.comments).toHaveLength(1);
  });

  test("push sends atomic batchUpdate with writeControl, skips deleteText on empty notes, populates new slide notes, and sends Drive comments", async () => {
    const { server } = setup(["ana@example.com"]);
    const state = { doc: applyOperation(newDocument(), { op: "link", url: URL }, AGENT).document };
    await pull.run(makeCtx(state, AGENT));

    // Agent proposes: text edit, empty-notes edit (must NOT emit deleteText!), table cell edit, addSlide with notes, comment & reply.
    state.doc = applyOperation(state.doc, { op: "setText", slide: 1, element: "title", text: "Q4 Launch v2" }, AGENT).document;
    state.doc = applyOperation(state.doc, { op: "setNotes", slide: 2, notes: "Explain latency win" }, AGENT).document;
    state.doc = applyOperation(state.doc, { op: "setTableCell", slide: 2, row: 1, col: 1, text: "75" }, AGENT).document;
    state.doc = applyOperation(
      state.doc,
      { op: "addSlide", at: 3, layout: "TITLE_AND_BODY", title: "Next Steps", body: "Ship beta", notes: "Close with Q&A" },
      AGENT,
    ).document;
    state.doc = applyOperation(state.doc, { op: "comment", slide: 1, content: "Great opening" }, AGENT).document;
    state.doc = applyOperation(state.doc, { op: "reply", commentId: "cm_1", content: "Updated to 75" }, AGENT).document;

    // Agent cannot push.
    await expect(push.run(makeCtx(state, AGENT))).rejects.toThrow("Only the user");

    // User approves all and pushes.
    state.doc = applyOperation(state.doc, { op: "approveAll" }, YOU).document;
    const summary = await push.run(makeCtx(state, YOU));
    expect(summary).toContain("Sent 6 changes");
    expect(state.doc.changes).toHaveLength(0);

    // First batch is main Slides batchUpdate with writeControl.requiredRevisionId.
    expect(server.batches.length).toBe(2); // main batch + follow-up notes for newly created slide
    expect(server.batches[0]!.writeControl).toEqual({ requiredRevisionId: "rev-001" });

    const reqs = server.batches[0]!.requests as Array<Record<string, unknown>>;
    // s1_title had existing text -> deleteText + insertText.
    expect(reqs.some((r) => (r.deleteText as { objectId?: string } | undefined)?.objectId === "s1_title")).toBe(true);
    expect(reqs.some((r) => (r.insertText as { objectId?: string; text?: string } | undefined)?.text === "Q4 Launch v2")).toBe(true);

    // notes_shape_2 was empty -> MUST NOT emit deleteText for notes_shape_2, only insertText!
    expect(reqs.some((r) => (r.deleteText as { objectId?: string } | undefined)?.objectId === "notes_shape_2")).toBe(false);
    expect(reqs.some((r) => (r.insertText as { objectId?: string; text?: string } | undefined)?.objectId === "notes_shape_2")).toBe(true);

    // createSlide used matched layoutId from presentation.layouts.
    const createReq = reqs.find((r) => "createSlide" in r) as { createSlide: { slideLayoutReference: { layoutId?: string } } };
    expect(createReq.createSlide.slideLayoutReference.layoutId).toBe("layout_title_body");

    // Follow-up batch wrote speaker notes onto the new slide's speakerNotesObjectId.
    const notesBatchJson = JSON.stringify(server.batches[1]!.requests);
    expect(notesBatchJson).toContain("Close with Q&A");

    // Drive v3 comment and reply posted.
    expect(server.drivePosts).toHaveLength(2);
    expect(server.drivePosts[0]!.body).toEqual({ content: "[Slide 1] Great opening" });
    expect(server.drivePosts[1]!.body).toEqual({ content: "Updated to 75" });
  });

  test("push detects conflicts on modified shapes while sending non-conflicting edits", async () => {
    const { server } = setup(["ana@example.com"]);
    const state = { doc: applyOperation(newDocument(), { op: "link", url: URL }, AGENT).document };
    await pull.run(makeCtx(state, AGENT));

    state.doc = applyOperation(state.doc, { op: "setText", slide: 1, element: "title", text: "Our Title" }, AGENT).document;
    state.doc = applyOperation(state.doc, { op: "setText", slide: 1, element: "subtitle", text: "Our Subtitle" }, AGENT).document;
    state.doc = applyOperation(state.doc, { op: "approveAll" }, YOU).document;

    // Collaborator edits Slide 1 title directly on Google Slides.
    server.presentation.slides![0]!.pageElements![0]!.shape!.text = {
      textElements: [{ textRun: { content: "Someone Else's Title\n" } }],
    };

    const summary = await push.run(makeCtx(state, YOU));
    expect(summary).toContain("Sent 1 change; 1 conflicted");
    expect(state.doc.changes).toHaveLength(1);
    expect(state.doc.changes[0]!.id).toBe("c1");
    expect(state.doc.changes[0]!.problem).toContain("changed in Google Slides");
    expect(server.batches).toHaveLength(1);
    expect(JSON.stringify(server.batches[0]!.requests)).toContain("Our Subtitle");
    expect(JSON.stringify(server.batches[0]!.requests)).not.toContain("Our Title");
  });

  test("undo-send restores previous text and deletes added text box when unchanged", async () => {
    const { server } = setup(["ana@example.com"]);
    const state = { doc: applyOperation(newDocument(), { op: "link", url: URL }, AGENT).document };
    await pull.run(makeCtx(state, AGENT));

    state.doc = applyOperation(state.doc, { op: "setText", slide: 1, element: "title", text: "Changed Title" }, YOU).document;
    state.doc = applyOperation(state.doc, { op: "addTextBox", slide: 1, text: "Footnote" }, YOU).document;
    await push.run(makeCtx(state, YOU));
    expect(state.doc.lastSend).toBeTruthy();

    // Reflect sent edits on fake server.
    server.presentation.slides![0]!.pageElements![0]!.shape!.text = {
      textElements: [{ textRun: { content: "Changed Title\n" } }],
    };
    const addedId = state.doc.lastSend!.entries.find((e) => e.kind === "createdObject")!.objectId;
    server.presentation.slides![0]!.pageElements!.push({
      objectId: addedId,
      shape: { shapeType: "TEXT_BOX", text: { textElements: [{ textRun: { content: "Footnote\n" } }] } },
    });

    const undoSummary = await undoSend.run(makeCtx(state, YOU));
    expect(undoSummary).toContain("Undid the last send (2 changes restored)");
    expect(state.doc.lastSend).toBeNull();
    const undoJson = JSON.stringify(server.batches[1]!.requests);
    expect(undoJson).toContain("Q4 Product Launch");
    expect(undoJson).toContain(`"deleteObject":{"objectId":"${addedId}"}`);
  });

  test("pull keeps Google's picture of each slide next to the document, and fetches a slide again only when it changed", async () => {
    const { server } = setup(["ana@example.com"]);
    const folder = mkdtempSync(join(tmpdir(), "slides-doc-"));
    const pictures = join(folder, ".gslides-pictures", "1testPresentationIdForMiradorSlides");
    const state = { doc: applyOperation(newDocument(), { op: "link", url: URL }, AGENT).document };

    await pull.run(makeCtx(state, AGENT, folder));
    const firstPaths = state.doc.snapshot!.slides.map((slide) => slide.picture!);
    expect(server.thumbnailsAsked.toSorted()).toEqual(["slide_1", "slide_2"]);
    expect(firstPaths.every((path) => readFileSync(join(folder, path)).equals(SLIDE_PICTURE))).toBe(true);
    expect(readFileSync(join(folder, ".gslides-pictures", ".gitignore"), "utf8")).toBe("*\n");
    expect(describeDocument(state.doc)).toContain(`picture: ${firstPaths[1]}`);

    server.presentation.slides![0]!.slideProperties!.notesPage!.pageElements![0]!.shape!.text = {
      textElements: [{ textRun: { content: "New talking points\n" } }],
    };
    await pull.run(makeCtx(state, AGENT, folder));
    expect(server.thumbnailsAsked).toHaveLength(2);

    server.presentation.slides![1]!.pageElements![0]!.shape!.text = { textElements: [{ textRun: { content: "Renamed\n" } }] };
    await pull.run(makeCtx(state, AGENT, folder));
    expect(server.thumbnailsAsked.slice(2)).toEqual(["slide_2"]);
    const secondPaths = state.doc.snapshot!.slides.map((slide) => slide.picture!);
    expect(secondPaths[0]).toBe(firstPaths[0]!);
    expect(secondPaths[1]).not.toBe(firstPaths[1]!);
    expect(existsSync(join(folder, firstPaths[1]!))).toBe(false);
    expect(readdirSync(pictures).toSorted()).toEqual(secondPaths.map((path) => path.split("/").at(-1)!).toSorted());
  });

  test("pull waits out Google's picture rate limit, and still reads the deck when pictures can't be had", async () => {
    const { server } = setup(["ana@example.com"]);
    const state = { doc: applyOperation(newDocument(), { op: "link", url: URL }, AGENT).document };

    server.rateLimitedThumbnails = 3;
    await pull.run(makeCtx(state, AGENT));
    expect(server.rateLimitedThumbnails).toBe(0);
    expect(state.doc.snapshot!.slides.every((slide) => slide.picture)).toBe(true);

    server.failThumbnails = true;
    const summary = await pull.run(makeCtx(state, AGENT));
    expect(summary).toContain("Google's pictures of 2 slides couldn't be fetched");
    expect(state.doc.snapshot!.slides.some((slide) => slide.picture)).toBe(false);
  });

  test("sign-in task runs gcloud auth login and reports accounts", async () => {
    const { gcloud } = setup([]);
    writeFileSync(join(gcloud.folder, "next-sign-in"), "ana@example.com\n");
    const state = { doc: newDocument() };
    const summary = await signInTask.run(makeCtx(state, YOU));
    expect(summary).toContain("Signed in (ana@example.com)");
  });

  test("surfaces quota project error when slides.googleapis.com requires x-goog-user-project and succeeds once set", async () => {
    const { server } = setup(["ana@example.com"]);
    server.requiredQuotaProject = "my-slides-gcp-proj";

    const state = { doc: applyOperation(newDocument(), { op: "link", url: URL }, AGENT).document };
    await expect(pull.run(makeCtx(state, AGENT))).rejects.toThrow("quota project");

    state.doc = applyOperation(state.doc, { op: "setQuotaProject", project: "my-slides-gcp-proj" }, YOU).document;
    const summary = await pull.run(makeCtx(state, YOU));
    expect(summary).toContain("Q4 Product Launch");
    expect(server.quotaProjectsSeen).toContain("my-slides-gcp-proj");

    state.doc = applyOperation(state.doc, { op: "setText", slide: 1, element: "title", text: "Quota Works" }, YOU).document;
    const pushSummary = await push.run(makeCtx(state, YOU));
    expect(pushSummary).toContain("Sent 1 change");
  });
});
