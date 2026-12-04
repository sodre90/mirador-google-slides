import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import type { GoogleDriveComment, GooglePresentationResponse } from "../shared/convert.ts";
import { fakeGcloud, makePresentationFixture, picturePathPattern, SLIDE_PICTURE, thumbnailPathPattern } from "../tests/fake-slides.ts";

const miradorDir = process.env.MIRADOR_DIR ?? join(import.meta.dirname, "..", "..", "visualized-claude-sessions");
const pluginDir = process.env.GOOGLE_SLIDES_PLUGIN_DIR ?? join(import.meta.dirname, "..");
const profileName = "slides";
const URL = "https://docs.google.com/presentation/d/1testPresentationIdForMiradorSlides/edit";

type Helpers = typeof import("../../visualized-claude-sessions/e2e/helpers.ts");
type TestHostModule = typeof import("../../visualized-claude-sessions/e2e/test-host.ts");
let mirador: Helpers;
let host: InstanceType<TestHostModule["TestHost"]>;
let gcloud: ReturnType<typeof fakeGcloud>;

const google = {
  batches: [] as Array<{ requests: unknown[]; writeControl?: { requiredRevisionId?: string } }>,
  drivePosts: [] as Array<{ pathname: string; body: unknown }>,
  gets: 0,
  url: "",
  server: null as Server | null,
  presentation: makePresentationFixture() as GooglePresentationResponse,
  comments: [] as GoogleDriveComment[],
};

function startGoogle(): Promise<string> {
  google.server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const reqUrl = request.url ?? "/";
      const path = reqUrl.split("?")[0]!;
      if (picturePathPattern.test(path)) {
        response.setHeader("Content-Type", "image/png");
        response.end(SLIDE_PICTURE);
        return;
      }
      response.setHeader("Content-Type", "application/json");
      if (request.headers.authorization !== "Bearer token-for-ana@example.com") {
        response.statusCode = 403;
        response.end(JSON.stringify({ error: { message: "The caller does not have permission" } }));
        return;
      }
      const thumbnailOf = thumbnailPathPattern.exec(path)?.[1];
      if (request.method === "GET" && thumbnailOf) {
        response.end(JSON.stringify({ width: 1600, height: 900, contentUrl: `${google.url}/pictures/${thumbnailOf}.png` }));
      } else if (request.method === "POST" && reqUrl.includes(":batchUpdate")) {
        const parsed = JSON.parse(body) as { requests: unknown[]; writeControl?: { requiredRevisionId?: string } };
        google.batches.push(parsed);
        for (const req of parsed.requests as Array<Record<string, unknown>>) {
          if (req.createSlide) {
            const cs = req.createSlide as { objectId?: string };
            if (cs.objectId && !(google.presentation.slides ?? []).some((s) => s.objectId === cs.objectId)) {
              google.presentation.slides = [
                ...(google.presentation.slides ?? []),
                {
                  objectId: cs.objectId,
                  slideProperties: {
                    notesPage: {
                      objectId: `notes_page_${cs.objectId}`,
                      notesProperties: { speakerNotesObjectId: `notes_shape_${cs.objectId}` },
                      pageElements: [],
                    },
                  },
                  pageElements: [],
                },
              ];
            }
          }
        }
        response.end(
          JSON.stringify({
            presentationId: google.presentation.presentationId,
            replies: [],
            writeControl: { requiredRevisionId: google.presentation.revisionId },
          }),
        );
      } else if (request.method === "GET" && reqUrl.includes("/drive/v3/files/") && reqUrl.includes("/comments")) {
        response.end(JSON.stringify({ comments: google.comments }));
      } else if (request.method === "POST" && reqUrl.includes("/drive/v3/files/")) {
        google.drivePosts.push({ pathname: reqUrl.split("?")[0]!, body: JSON.parse(body) });
        response.end(JSON.stringify({ id: `drive_${google.drivePosts.length}` }));
      } else if (request.method === "GET" && reqUrl.startsWith("/v1/presentations/")) {
        google.gets++;
        response.end(JSON.stringify(google.presentation));
      } else {
        response.statusCode = 404;
        response.end(JSON.stringify({ error: { message: "Not found" } }));
      }
    });
  });
  return new Promise((resolve) =>
    google.server!.listen(0, "127.0.0.1", () => {
      google.url = `http://127.0.0.1:${(google.server!.address() as AddressInfo).port}`;
      resolve(google.url);
    }),
  );
}

const view = (page: Page): FrameLocator => page.frameLocator(".canvas-panel:visible .canvas-frame.app iframe");
const pictureLoaded = (picture: HTMLImageElement) => picture.complete && picture.naturalWidth > 0;
const tool = (conversation: string, name: string, args: Record<string, unknown>) => mirador.callCanvasTool(host, conversation, name, args);

test.beforeAll(async () => {
  const { TestHost, writeBunProgram } = (await import(join(miradorDir, "e2e", "test-host.ts"))) as TestHostModule;
  mirador = (await import(join(miradorDir, "e2e", "helpers.ts"))) as Helpers;
  const apiUrl = await startGoogle();
  gcloud = fakeGcloud(["ana@example.com"]);
  host = new TestHost({
    fakePrograms: true,
    environment: {
      GOOGLE_SLIDES_API_URL: apiUrl,
      GOOGLE_DRIVE_API_URL: apiUrl,
      GOOGLE_SLIDES_GCLOUD: gcloud.program,
    },
  });
  writeBunProgram(host.fakeProgramsDir, "opencode", join(miradorDir, "e2e", "fake-acp-agent.ts"), {
    FAKE_ACP_PROMPTS: join(host.root, "prompts"),
  });
  writeFileSync(join(host.root, "prompts"), "");
  mkdirSync(join(host.dataDir, "plugins"), { recursive: true });
  symlinkSync(pluginDir, join(host.dataDir, "plugins", "google-slides"));
  await host.start();
});

test.afterAll(async () => {
  await host?.stop();
  await host?.cleanUp();
  google.server?.close();
});

test.afterEach(() => {
  google.presentation = makePresentationFixture();
  google.comments = [];
  google.batches.length = 0;
  google.drivePosts.length = 0;
  google.gets = 0;
});

let workspaceAdded = false;

async function startWithTheAgent(page: Page) {
  await mirador.signIn(page, host);
  if (!workspaceAdded) {
    await mirador.addWorkspace(page, host.projectDir);
    const profiles = await mirador.createProfile(page, profileName, "", "", "opencode");
    await profiles.getByRole("button", { name: "Close" }).click();
    workspaceAdded = true;
  }
  await page.getByLabel("Agent", { exact: true }).selectOption({ label: `${profileName} · opencode` });
  const previousUrl = page.url();
  await page.getByRole("button", { name: "+ New conversation" }).click();
  await expect(page).not.toHaveURL(previousUrl);
  const conversation = page.url().match(/#\/c\/(.+)$/)![1]!;
  await mirador.sendMessage(page, "Start");
  await expect(page.locator(".chat-header:visible .badge")).toHaveText("idle", { timeout: 60_000 });
  return conversation;
}

test("agent pulls deck, proposes edits/table/notes/new slide, user edits inline, approves and sends", async ({ page }) => {
  const conv = await startWithTheAgent(page);

  await tool(conv, "app_open", { app: "google-slides", file: "launch.gslides" });
  await tool(conv, "apply", { op: { op: "link", url: URL } });
  await tool(conv, "app_run", { task: "pull" });

  const stateText = await tool(conv, "app_state", {});
  expect(stateText).toContain("# Q4 Product Launch");
  expect(stateText).toContain("Activation up 24%");
  expect(stateText).toContain("Welcome everyone to Q4 launch.");

  const frame = view(page);
  await expect(frame.locator("h2")).toHaveText("Q4 Product Launch");
  await expect(frame.locator(".thumb-item")).toHaveCount(2);
  await expect(frame.locator('[data-element-id="s1_title"]')).toContainText("Q4 Product Launch");
  await expect(frame.getByTestId("speaker-notes")).toContainText("Welcome everyone to Q4 launch.");

  // Slides show Google's own picture of them, with the elements as click targets over it.
  await expect(frame.locator(".stage.pictured .slide-picture")).toBeVisible();
  await expect.poll(() => frame.locator(".stage .slide-picture").evaluate(pictureLoaded)).toBe(true);
  await expect(frame.locator(".thumb-item .slide-surface.pictured")).toHaveCount(2);
  await expect(frame.locator('[data-element-id="s1_title"]')).toHaveClass(/\bhit\b/);
  expect(stateText).toMatch(/picture: \.gslides-pictures\/1testPresentationIdForMiradorSlides\/slide_1-\w+\.png/);
  expect(existsSync(join(host.projectDir, ".gslides-pictures", ".gitignore"))).toBe(true);

  // Agent proposes edits across slides + new slide with notes.
  await tool(conv, "apply", { op: { op: "setText", slide: 2, element: "title", text: "Q4 Key Metrics" } });
  await tool(conv, "apply", { op: { op: "setTableCell", slide: 2, row: 1, col: 1, text: "74" } });
  await tool(conv, "apply", { op: { op: "setNotes", slide: 2, notes: "Call out 24% activation lift." } });
  await tool(conv, "apply", {
    op: { op: "addSlide", at: 3, layout: "TITLE_AND_BODY", title: "Roadmap", body: "Ship v2\nExpand beta", notes: "Q&A slide" },
  });
  await tool(conv, "apply", { op: { op: "formatText", slide: 1, element: "subtitle", bold: true, color: "#188038" } });

  await expect(frame.locator(".thumb-item")).toHaveCount(3);
  await expect(frame.locator(".change-card")).toHaveCount(5);
  // A new slide has no picture from Google yet, so the view draws it.
  await expect(frame.locator('.thumb-item[data-slide-number="3"] .slide-surface.drawn')).toContainText("Roadmap");

  // Agent cannot approve or push.
  const badApprove = await tool(conv, "apply", { op: { op: "approve", id: "c1" } });
  expect(badApprove).toContain("Only the user");
  const badPush = await tool(conv, "app_run", { task: "push" });
  expect(badPush).toContain("Only the user");

  // Clicking c1 (Slide 2 title) jumps to Slide 2 and highlights s2_title with inline diff!
  await frame.locator('[data-change-id="c1"]').click();
  await expect(frame.getByTestId("slide-counter")).toHaveText("Slide 2 / 3");
  await expect(frame.locator('[data-element-id="s2_title"]')).toHaveClass(/highlighted/);
  await expect(frame.locator('[data-element-id="s2_title"]')).toHaveClass(/\bcovered\b/);
  await expect(frame.locator('[data-element-id="s2_title"] del.diff-old')).toHaveText("Key Metrics");
  await expect(frame.locator('[data-element-id="s2_title"] ins.diff-new')).toHaveText("Q4 Key Metrics");
  await expect(frame.locator('[data-table-cell="1,1"] ins.diff-new')).toHaveText("74");

  // Switch back to Slide 1 and edit title directly on the stage.
  await frame.locator('[data-slide-id="slide_1"]').click();
  await frame.locator('[data-element-id="s1_title"]').dblclick();
  const editor = frame.locator('[data-element-id="s1_title"] textarea.shape-editor');
  await expect(editor).toBeVisible();
  await editor.fill("Q4 Launch Keynote");
  await editor.blur();

  await expect(frame.locator(".change-card")).toHaveCount(6);
  await expect(frame.locator('[data-element-id="s1_title"] ins.diff-new')).toHaveText("Q4 Launch Keynote");

  // Approve all and send.
  await frame.getByRole("button", { name: "Approve all" }).click();
  await frame.getByRole("button", { name: /Send to Google Slides \(6\)/ }).click();

  await expect(frame.locator(".task.done")).toContainText("Sent 6 changes");
  await expect(frame.locator(".change-card")).toHaveCount(0);

  expect(google.batches).toHaveLength(2);
  expect(google.batches[0]!.writeControl).toEqual({ requiredRevisionId: "rev-001" });
  const sentJson = JSON.stringify(google.batches[0]!.requests);
  expect(sentJson).toContain("Q4 Launch Keynote");
  expect(sentJson).toContain("Q4 Key Metrics");
  expect(sentJson).toContain("Roadmap");
  expect(JSON.stringify(google.batches[1]!.requests)).toContain("Q&A slide");
});

test("conflicting slide edit stays pending while non-conflicting change sends", async ({ page }) => {
  const conv = await startWithTheAgent(page);
  await tool(conv, "app_open", { app: "google-slides", file: "conflict.gslides" });
  await tool(conv, "apply", { op: { op: "link", url: URL } });
  await tool(conv, "app_run", { task: "pull" });

  await tool(conv, "apply", { op: { op: "setText", slide: 1, element: "title", text: "Our Title" } });
  await tool(conv, "apply", { op: { op: "setText", slide: 1, element: "subtitle", text: "Our Subtitle" } });

  // Collaborator edits Slide 1 title on Google Slides.
  google.presentation.slides![0]!.pageElements![0]!.shape!.text = {
    textElements: [{ textRun: { content: "Collaborator Title\n" } }],
  };

  const frame = view(page);
  await frame.getByRole("button", { name: "Approve all" }).click();
  await frame.getByRole("button", { name: /Send to Google Slides \(2\)/ }).click();

  await expect(frame.locator(".task.done")).toContainText("Sent 1 change; 1 conflicted");
  await expect(frame.locator(".change-card")).toHaveCount(1);
  await expect(frame.locator(".change-card .card-problem")).toContainText("changed in Google Slides");
  expect(google.batches).toHaveLength(1);
});

test("expired sign-in shows Sign in button, and deleteSlide + drop restores slide", async ({ page }) => {
  const conv = await startWithTheAgent(page);
  writeFileSync(join(gcloud.folder, "expired"), "ana@example.com\n");
  writeFileSync(join(gcloud.folder, "next-sign-in"), "ana@example.com\n");

  await tool(conv, "app_open", { app: "google-slides", file: "reauth.gslides" });
  await tool(conv, "apply", { op: { op: "link", url: URL } });
  const pullFailed = await tool(conv, "app_run", { task: "pull" });
  expect(pullFailed).toContain("Sign in a Google account");

  const frame = view(page);
  await expect(frame.locator(".problem")).toContainText("Sign in a Google account");
  await mirador.untilFramePainted(page, page.locator(".canvas-panel:visible .canvas-frame.app iframe"));
  writeFileSync(join(gcloud.folder, "expired"), "");
  await frame.locator(".problem").getByRole("button", { name: "Sign in a Google account" }).click();
  await expect(frame.locator(".task.done")).toContainText("Signed in");

  await frame.getByRole("button", { name: "Read the presentation" }).click();
  await expect(frame.locator("h2")).toHaveText("Q4 Product Launch");

  await tool(conv, "apply", { op: { op: "deleteSlide", slide: 2 } });
  await expect(frame.locator('[data-slide-id="slide_2"]')).toHaveClass(/deleted/);

  await frame.locator(".change-card").getByRole("button", { name: "Drop" }).click();
  await expect(frame.locator('[data-slide-id="slide_2"]')).not.toHaveClass(/deleted/);
});

test("user can undo last send, manage comments, and ask agent about a slide", async ({ page }) => {
  google.comments = [
    { id: "cm_1", content: "Can we shorten the subtitle?", resolved: false, author: { displayName: "Ben" }, replies: [] },
  ];

  const conv = await startWithTheAgent(page);
  await tool(conv, "app_open", { app: "google-slides", file: "undo-comments.gslides" });
  await tool(conv, "apply", { op: { op: "link", url: URL } });
  await tool(conv, "app_run", { task: "pull" });

  await tool(conv, "apply", { op: { op: "setText", slide: 1, element: "title", text: "Updated Title" } });

  const frame = view(page);
  // Open Comments tab, reply and resolve Ben's comment, plus add a new comment.
  await frame.getByRole("tab", { name: /^Comments/ }).click();
  await expect(frame.locator('[data-comment-id="cm_1"]')).toContainText("Can we shorten the subtitle?");
  await frame.getByLabel("Reply to Ben").fill("Tightened it");
  await frame.locator('[data-comment-id="cm_1"]').getByRole("button", { name: "Reply" }).click();
  await frame.locator('[data-comment-id="cm_1"]').getByRole("button", { name: "Resolve" }).click();

  await frame.getByRole("tab", { name: /^To send/ }).click();
  await frame.getByRole("button", { name: "Approve all" }).click();
  await frame.getByRole("button", { name: /Send to Google Slides \(3\)/ }).click();
  await expect(frame.locator(".task.done")).toContainText("Sent 3 changes");
  expect(google.drivePosts).toHaveLength(2);

  // Reflect sent title on fake server before Undo last send.
  google.presentation.slides![0]!.pageElements![0]!.shape!.text = {
    textElements: [{ textRun: { content: "Updated Title\n" } }],
  };
  await frame.getByRole("button", { name: "Undo last send" }).click();
  await expect(frame.locator(".task.done")).toContainText("Undid the last send");
  expect(JSON.stringify(google.batches[1]!.requests)).toContain("Q4 Product Launch");

  // Ask agent about Slide 1.
  await frame.getByRole("button", { name: "Ask agent" }).click();
  await frame.getByLabel(/Ask the agent about Slide 1/).fill("Make this punchier");
  await frame.getByRole("button", { name: "Send to agent" }).click();
  await expect.poll(() => readFileSync(join(host.root, "prompts"), "utf8")).toContain("Make this punchier");
});

async function dragAcross(page: Page, area: { x: number; y: number; width: number; height: number }, from: [number, number], to: [number, number]) {
  await page.mouse.move(area.x + area.width * from[0], area.y + area.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * to[0], area.y + area.height * to[1], { steps: 6 });
  await page.mouse.up();
}

async function clickMiddleOf(page: Page, target: { boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> }) {
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test("user marks places on two slides and sends them in one message with the slides' pictures", async ({ page }) => {
  const conv = await startWithTheAgent(page);
  await tool(conv, "app_open", { app: "google-slides", file: "marks.gslides" });
  await tool(conv, "apply", { op: { op: "link", url: URL } });
  await tool(conv, "app_run", { task: "pull" });

  const frame = view(page);
  await expect.poll(() => frame.locator(".stage .slide-picture").evaluate(pictureLoaded)).toBe(true);
  const markToggle = frame.getByRole("button", { name: "Mark", exact: true });
  await markToggle.click();
  await expect(markToggle).toHaveAttribute("aria-pressed", "true");
  await expect(frame.locator(".mark-hint")).toContainText("Drag a box");

  // A drag draws a box on Slide 1.
  await dragAcross(page, (await frame.getByTestId("mark-layer").boundingBox())!, [0.05, 0.7], [0.35, 0.95]);
  await expect(frame.locator('.stage [data-mark="1"]')).toHaveClass(/draft/);

  // On Slide 2 a click marks the title, and a click in the table marks just that cell.
  await frame.locator('[data-slide-id="slide_2"]').click();
  await clickMiddleOf(page, frame.locator('[data-element-id="s2_title"]'));
  await clickMiddleOf(page, frame.locator('[data-element-id="s2_table"] [data-table-cell="1,1"]'));
  await expect(frame.locator(".stage .mark-box")).toHaveCount(2);
  await expect(frame.locator('[data-slide-id="slide_1"] .mark-box')).toHaveCount(1);

  const drafts = frame.getByRole("list", { name: "Marks to send" }).getByRole("listitem");
  await expect(drafts).toHaveText([/1\s*Slide 1 · box/, /2\s*Slide 2 · “Key Metrics”/, /3\s*Slide 2 · table cell 2, 2/]);
  await frame.getByRole("button", { name: "Remove mark 1" }).first().click();
  await expect(drafts).toHaveCount(2);
  await frame.locator('[data-slide-id="slide_1"]').click();
  await dragAcross(page, (await frame.getByTestId("mark-layer").boundingBox())!, [0.05, 0.7], [0.35, 0.95]);
  await expect(drafts).toHaveCount(3);

  await frame.getByLabel("What the agent should do with the marks").fill("Make these stand out");
  await frame.getByRole("button", { name: "Send marks to agent" }).click();

  const promptOf = () => readFileSync(join(host.root, "prompts"), "utf8");
  await expect.poll(promptOf).toContain("Make these stand out");
  const sent = promptOf();
  expect(sent).toContain("- Mark 1 (m1) on Slide 2 “Key Metrics” [slide_2]: title [s2_title] “Key Metrics”");
  expect(sent).toContain("- Mark 2 (m2) on Slide 2 “Key Metrics” [slide_2]: the cell { row: 1, col: 1 } of table [s2_table] “68”");
  expect(sent).toMatch(/- Mark 3 \(m3\) on Slide 1 “Q4 Product Launch” \[slide_1\]: a box at/);
  expect(sent).toContain("Attached: Google's picture of Slide 2 and Slide 1");
  expect(sent.match(/\[image:image\/png:\d+\]/g)).toHaveLength(2);

  // The marks stay on the slides, numbered, until the agent marks them done.
  await expect(markToggle).toHaveAttribute("aria-pressed", "false");
  await expect(frame.locator('.stage [data-mark="3"]')).toHaveClass(/open/);
  const stateText = await tool(conv, "app_state", {});
  expect(stateText).toContain("## Marks the user made, open first");
  expect(stateText).toContain('- m2 on Slide 2 “Key Metrics” [slide_2]: the cell { row: 1, col: 1 } of table [s2_table] “68”');

  await frame.locator('[data-slide-id="slide_2"]').click();
  await expect(frame.locator(".stage .mark-box.open")).toHaveCount(2);
  await tool(conv, "apply", { op: { op: "markDone", mark: "m1" } });
  await expect(frame.locator('.stage [data-mark="1"]')).toHaveCount(0);
  await frame.getByRole("button", { name: "Remove mark 2" }).click();
  await expect(frame.locator(".stage .mark-box")).toHaveCount(0);
  expect(await tool(conv, "app_state", {})).not.toContain("- m2 ");
});

test.describe("phone / narrow layout", () => {
  test.use({ hasTouch: true, viewport: { width: 1000, height: 900 } });

  test("narrow phone layout shows slim bottom bar and foldable To send sheet", async ({ page }) => {
    const conv = await startWithTheAgent(page);
    await tool(conv, "app_open", { app: "google-slides", file: "phone.gslides" });
    await tool(conv, "apply", { op: { op: "link", url: URL } });
    await tool(conv, "app_run", { task: "pull" });
    await tool(conv, "apply", { op: { op: "setText", slide: 1, element: "title", text: "Mobile Title" } });

    const frame = view(page);
    await expect(frame.locator("h2")).toHaveText("Q4 Product Launch");
    await expect(frame.locator(".sidebar.narrow.folded .slim-bar")).toBeVisible();
    await expect(frame.locator(".slim-count .count-badge")).toHaveText("1");
    await expect(frame.locator(".slim-bar").getByRole("button", { name: "Send", exact: true })).toBeDisabled();

    await frame.locator(".slim-count").tap();
    await expect(frame.locator(".sidebar.narrow.sheet-open")).toBeVisible();
    await frame.locator(".change-card").getByRole("button", { name: "Approve" }).tap();

    await frame.getByRole("button", { name: "Fold To send sheet" }).tap();
    await expect(frame.locator(".sidebar.narrow.folded .slim-bar")).toBeVisible();
    await expect(frame.locator(".slim-bar").getByRole("button", { name: "Send (1)" })).toBeEnabled();
  });
});
