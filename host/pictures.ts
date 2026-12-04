import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppTaskContext } from "../mirador/api.ts";
import type { SlideSnapshot, Snapshot } from "../shared/document.ts";
import { downloadThumbnail, getThumbnail, GoogleError } from "./google.ts";

export const PICTURES_FOLDER = ".gslides-pictures";
const PARALLEL_FETCHES = 6;
const RATE_LIMIT_RETRIES = 5;
const LONGEST_RATE_LIMIT_WAIT_SECONDS = 60;

export interface PictureSource {
  token: string;
  presentationId: string;
  quotaProject: string | null;
}

type PictureContext = Pick<AppTaskContext, "documentFolder" | "progress" | "signal">;

/** Where a slide's picture lives, relative to the document's folder; a new hash names a new file, so a view never shows a stale one. */
export const picturePath = (presentationId: string, slide: Pick<SlideSnapshot, "objectId" | "contentHash">) =>
  `${PICTURES_FOLDER}/${presentationId}/${slide.objectId}-${slide.contentHash}.png`;

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

const rateLimitWaitSeconds = (error: GoogleError, attempt: number) =>
  Math.min(LONGEST_RATE_LIMIT_WAIT_SECONDS, error.retryAfterSeconds ?? 15 * (attempt + 1));

const isRateLimit = (error: unknown): error is GoogleError => error instanceof GoogleError && error.status === 429;

function keepOutOfGit(root: string) {
  const ignore = join(root, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n");
}

function removeStalePictures(folder: string, kept: Set<string>) {
  for (const name of readdirSync(folder)) {
    if (!kept.has(name)) rmSync(join(folder, name), { force: true });
  }
}

/**
 * Gives each slide Google's own rendering of it, fetching only the slides whose content changed since their picture was taken.
 * A slide whose picture can't be had keeps none, and the view draws it itself.
 */
export async function withPictures(
  snapshot: Snapshot,
  source: PictureSource,
  context: PictureContext,
): Promise<{ snapshot: Snapshot; missing: number }> {
  const root = join(context.documentFolder, PICTURES_FOLDER);
  const folder = join(root, source.presentationId);
  mkdirSync(folder, { recursive: true });
  keepOutOfGit(root);

  const pathOf = (slide: SlideSnapshot) => picturePath(source.presentationId, slide);
  const onDisk = (slide: SlideSnapshot) => existsSync(join(context.documentFolder, pathOf(slide)));
  const queue = snapshot.slides.filter((slide) => !onDisk(slide));
  const total = queue.length;
  const failed = new Set<string>();
  let fetched = 0;
  let resumeAt = 0;

  const report = (waiting = false) =>
    context.progress(total ? fetched / total : 1, `Fetching slide pictures (${fetched}/${total})${waiting ? ", waiting for Google's rate limit" : ""}`);

  const fetchPicture = async (slide: SlideSnapshot) => {
    for (let attempt = 0; ; attempt++) {
      await pause(Math.max(0, resumeAt - Date.now()), context.signal);
      try {
        const { contentUrl } = await getThumbnail(source.token, source.presentationId, slide.objectId, context.signal, source.quotaProject);
        return await downloadThumbnail(contentUrl, context.signal);
      } catch (error) {
        if (!isRateLimit(error) || attempt >= RATE_LIMIT_RETRIES) throw error;
        resumeAt = Math.max(resumeAt, Date.now() + rateLimitWaitSeconds(error, attempt) * 1000);
        report(true);
      }
    }
  };

  const fetchQueued = async () => {
    for (let slide = queue.shift(); slide; slide = queue.shift()) {
      try {
        writeFileSync(join(context.documentFolder, pathOf(slide)), new Uint8Array(await fetchPicture(slide)));
      } catch (error) {
        if (context.signal.aborted) throw error;
        failed.add(slide.objectId);
      }
      fetched++;
      report();
    }
  };

  if (total > 0) report();
  await Promise.all(Array.from({ length: Math.min(PARALLEL_FETCHES, total) }, fetchQueued));

  const pictured = snapshot.slides.filter((slide) => !failed.has(slide.objectId));
  removeStalePictures(folder, new Set(pictured.map((slide) => `${slide.objectId}-${slide.contentHash}.png`)));
  return {
    snapshot: { ...snapshot, slides: snapshot.slides.map((slide) => (failed.has(slide.objectId) ? slide : { ...slide, picture: pathOf(slide) })) },
    missing: failed.size,
  };
}
