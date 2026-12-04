# Google Slides for Mirador

A Mirador app plugin (plugin API 28) for editing Google Slides with your agent. The presentation opens in a canvas tab with a filmstrip, a slide stage showing Google's own rendering of each slide, a speaker notes pane, and an approval sidebar. Your agent proposes changes, you edit slides and notes directly and approve each change, and only you send approved changes to Google Slides.

## What it does

- **Open a deck:** create or open a `.gslides` link file (add `*.gslides` to your repo's `.gitignore` so cached snapshots stay out of git), link a Google Slides URL, and run `pull`.
- **Slides as Google draws them:** each read fetches Google's picture of every slide whose content changed (`pages.getThumbnail`, 1600 px) into `.gslides-pictures/` next to the `.gslides` file, which keeps itself out of git. Clicks and double-clicks land on the real text boxes and table cells over the picture; a pending edit covers just the element it changes, and new slides, or slides whose picture couldn't be fetched, are drawn from their content. Google allows 60 pictures a minute, so a large deck's first read waits out that limit. The agent sees each slide's picture path and can open it.
- **Shared Google sign-in:** reuses `~/.mirador/google-docs/gcloud` (`gcloud auth login --enable-gdrive-access`), so one sign-in works across Google Docs, Google Sheets, and Google Slides. When a sign-in lapses, click **Sign in a Google account** directly in the Slides view.
- **Propose changes:** the agent (or you) can edit text boxes (`setText` by objectId or placeholder aliases like `"title"`, `"subtitle"`, `"body"`), edit table cells (`setTableCell`), update speaker notes (`setNotes`), format text (`formatText` for bold, italic, underline, font size, colour, alignment), insert/duplicate/reorder/delete slides (`addSlide`, `duplicateSlide`, `moveSlide`, `deleteSlide`), add or delete text boxes (`addTextBox`, `deleteElement`), and change slide backgrounds (`setBackground`).
- **Edit & ask in place:** double-click any text box, table cell, or speaker notes block to edit directly on the slide; toggle **Diffs on / Preview** to inspect inline diffs or clean output; click **Ask agent** to send the current slide or selected text box straight to your conversation's agent.
- **Mark what you mean:** turn on **Mark**, then drag a box on a slide, or click a text box, shape or table cell to mark just that, on up to four slides. Each mark gets a number; write what the agent should do and press **Send marks to agent**. The message names each mark's slide, element and box in points, and carries Google's picture of each marked slide with the numbered marks drawn on. The marks stay on the slides until the agent applies `markDone`, or you remove one with its ×.
- **Approve & send safely:** before sending, the plugin re-reads the live presentation from Google Slides, keeps any change whose text or target changed meanwhile pending with a conflict note, and sends the rest in an atomic `presentations.batchUpdate` with `writeControl.requiredRevisionId`.
- **Undo last send:** after sending, press **Undo last send** to restore previous text, table cells, speaker notes, and backgrounds, and remove newly added slides or text boxes if nobody changed them since.
- **Comments:** reads Google Drive v3 comment threads on the presentation and lets you or the agent propose new comments, replies, and resolve/reopen actions in the **Comments** tab.
- **Desktop and phone layouts:** on wide panels the filmstrip, stage, and **To send** sidebar sit side by side; on narrow panels and phones the filmstrip becomes a horizontal strip with a slim bottom bar that opens **To send** as a foldable sheet.

## Development

```bash
bun install
bun run typecheck
bun run test
bun run build
scripts/e2e.sh
```

`GOOGLE_SLIDES_API_URL`, `GOOGLE_DRIVE_API_URL`, `GOOGLE_SLIDES_GCLOUD`, and `GOOGLE_SLIDES_GCLOUD_CONFIG` override the Slides API base URL, Drive API base URL, `gcloud` executable, and `gcloud` config directory for tests.
