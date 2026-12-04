import type { AppTask, AppTaskContext } from "../mirador/api.ts";
import { snapshotOf } from "../shared/convert.ts";
import type { GoogleSlides, Snapshot } from "../shared/document.ts";
import { planPush, planUndoSend, type DriveAction } from "../shared/push.ts";
import { SIGN_IN } from "../shared/sign-in.ts";
import {
  batchUpdate,
  clearAuthCache,
  createComment,
  createReply,
  getPresentation,
  GoogleError,
  invalidateToken,
  listComments,
  signedInAccounts,
  signIn,
  SignInNeeded,
  tokenFor,
} from "./google.ts";

const NOBODY_SIGNED_IN = `No Google account is signed in yet: sign in with ${SIGN_IN} in the view.`;

export function clearTaskCaches() {
  clearAuthCache();
}

async function read(
  document: GoogleSlides,
  signal: AbortSignal,
  useCache = false,
): Promise<{ snapshot: Snapshot; token: string }> {
  if (!document.presentationId) {
    throw new Error('No presentation is linked yet: apply { "op": "link", "url": "<the presentation\'s address>" } first.');
  }
  const accounts = await signedInAccounts(!useCache);
  if (!accounts.length) throw new SignInNeeded(NOBODY_SIGNED_IN);
  const last = document.snapshot?.account;
  const ordered = last && accounts.includes(last) ? [last, ...accounts.filter((a) => a !== last)] : accounts;
  const refusals: string[] = [];

  const fetchWithToken = async (token: string, account: string) => {
    const [presentation, comments] = await Promise.all([
      getPresentation(token, document.presentationId!, signal),
      listComments(token, document.presentationId!, signal),
    ]);
    return snapshotOf(presentation, account, Date.now(), comments);
  };

  for (const account of ordered) {
    let token: string;
    try {
      token = await tokenFor(account, !useCache);
    } catch (error) {
      refusals.push((error as Error).message);
      continue;
    }
    try {
      const snapshot = await fetchWithToken(token, account);
      return { snapshot, token };
    } catch (error) {
      if (error instanceof GoogleError && error.status === 401) {
        invalidateToken(account);
        try {
          token = await tokenFor(account, true);
          const snapshot = await fetchWithToken(token, account);
          return { snapshot, token };
        } catch (retryError) {
          if (!(retryError instanceof GoogleError) || ![401, 403, 404].includes(retryError.status)) throw retryError;
          refusals.push(`${account} can't open it (${retryError.status}).`);
          continue;
        }
      }
      if (!(error instanceof GoogleError) || ![401, 403, 404].includes(error.status)) throw error;
      refusals.push(`${account} can't open it (${error.status}).`);
    }
  }

  throw new SignInNeeded(
    `None of the signed-in accounts could read ${document.url ?? document.presentationId}: ${refusals.join(" ")} Sign in an account that can open it with ${SIGN_IN}.`,
  );
}

async function runDriveAction(token: string, presentationId: string, action: DriveAction, signal: AbortSignal) {
  switch (action.kind) {
    case "comment": {
      const prefix = action.change.slideNumber ? `[Slide ${action.change.slideNumber}] ` : "";
      await createComment(token, presentationId, `${prefix}${action.change.content}`, signal);
      break;
    }
    case "reply":
      await createReply(token, presentationId, action.change.commentId, { content: action.change.content }, signal);
      break;
    case "resolveComment":
      await createReply(
        token,
        presentationId,
        action.change.commentId,
        { action: action.change.resolved ? "resolve" : "reopen" },
        signal,
      );
      break;
  }
}

export const pull: AppTask<GoogleSlides> = {
  title: "Read the presentation from Google Slides",
  async run({ document, apply, progress, signal }: AppTaskContext<GoogleSlides>) {
    progress(null, "Reading the presentation");
    const { snapshot } = await read(document, signal, false);
    await apply({ op: "pulled", snapshot });
    const slideCount = snapshot.slides.length;
    const openComments = (snapshot.comments ?? []).filter((c) => !c.resolved).length;
    const commentPart = openComments > 0 ? `, ${openComments} open comment${openComments === 1 ? "" : "s"}` : "";
    return `Read “${snapshot.title}” as ${snapshot.account}: ${slideCount} slide${slideCount === 1 ? "" : "s"}${commentPart}.`;
  },
};

export const push: AppTask<GoogleSlides> = {
  title: "Send the approved changes to Google Slides",
  async run({ document, author, apply, progress, signal }: AppTaskContext<GoogleSlides>) {
    if (author.kind !== "you") {
      throw new Error("Only the user sends changes to Google Slides, with Send in the view. Ask them to review and approve the pending changes.");
    }
    if (!document.changes.some((c) => c.approved)) {
      throw new Error("Nothing is approved yet: approve the changes to send first.");
    }
    if (!document.snapshot) {
      throw new Error("Read the presentation before sending changes.");
    }

    progress(null, "Checking Google Slides for conflicts");
    const { snapshot: fresh, token } = await read(document, signal, true);
    const plan = planPush(document, fresh);
    let latest = fresh;

    if (plan.requests.length > 0) {
      progress(null, `Sending ${plan.sent.length} change${plan.sent.length === 1 ? "" : "s"}`);
      const batchReply = await batchUpdate(
        token,
        document.presentationId!,
        {
          requests: plan.requests,
          ...(fresh.revisionId ? { writeControl: { requiredRevisionId: fresh.revisionId } } : {}),
        },
        signal,
      );

      // Populate speaker notes on any newly created slides once Google Slides allocates their speakerNotesObjectId.
      if (plan.postCreateNotes.length > 0) {
        progress(null, "Writing speaker notes for new slides");
        try {
          const afterCreate = await getPresentation(token, document.presentationId!, signal);
          const createdSnap = snapshotOf(afterCreate, fresh.account, Date.now());
          const noteReqs: unknown[] = [];
          for (const item of plan.postCreateNotes) {
            const slide = createdSnap.slides.find((s) => s.objectId === item.slideId);
            if (slide?.speakerNotesObjectId && item.notes.length > 0) {
              noteReqs.push({
                insertText: {
                  objectId: slide.speakerNotesObjectId,
                  insertionIndex: 0,
                  text: item.notes,
                },
              });
            }
          }
          if (noteReqs.length > 0) {
            const rev = batchReply.writeControl?.requiredRevisionId ?? createdSnap.revisionId;
            await batchUpdate(
              token,
              document.presentationId!,
              { requests: noteReqs, ...(rev ? { writeControl: { requiredRevisionId: rev } } : {}) },
              signal,
            );
          }
        } catch {
          // The main batchUpdate succeeded even if follow-up notes insertion failed.
        }
      }
    }

    if (plan.driveActions.length > 0) {
      progress(null, "Sending comments");
      for (const action of plan.driveActions) {
        await runDriveAction(token, document.presentationId!, action, signal);
      }
    }

    if (plan.requests.length > 0 || plan.driveActions.length > 0) {
      progress(null, "Reading the updated presentation");
      try {
        ({ snapshot: latest } = await read(document, signal, true));
      } catch {
        // The send succeeded even if the follow-up read failed.
      }
    }

    await apply({ op: "pushed", snapshot: latest, sent: plan.sent, problems: plan.problems, lastSend: plan.lastSend });

    const problemCount = Object.keys(plan.problems).length;
    if (plan.sent.length === 0 && problemCount > 0) {
      return `Nothing sent: ${problemCount} change${problemCount === 1 ? "" : "s"} conflicted with newer edits in Google Slides and stayed pending.`;
    }
    if (problemCount > 0) {
      return `Sent ${plan.sent.length} change${plan.sent.length === 1 ? "" : "s"}; ${problemCount} conflicted and stayed pending.`;
    }
    return `Sent ${plan.sent.length} change${plan.sent.length === 1 ? "" : "s"} to Google Slides.`;
  },
};

export const undoSend: AppTask<GoogleSlides> = {
  title: "Undo the last send to Google Slides",
  async run({ document, author, apply, progress, signal }: AppTaskContext<GoogleSlides>) {
    if (author.kind !== "you") {
      throw new Error("Only the user can undo the last send to Google Slides.");
    }
    const lastSend = document.lastSend;
    if (!lastSend) {
      throw new Error("There is no recent send to undo.");
    }

    progress(null, "Checking whether those slides changed since the send");
    const { snapshot: fresh, token } = await read(document, signal, true);
    const plan = planUndoSend(lastSend, fresh);

    if (plan.requests.length === 0) {
      throw new Error(`Couldn't undo the last send because those slides changed in Google Slides: ${plan.skipped.join("; ")}.`);
    }

    progress(null, "Restoring previous slides and text");
    await batchUpdate(
      token,
      document.presentationId!,
      {
        requests: plan.requests,
        ...(fresh.revisionId ? { writeControl: { requiredRevisionId: fresh.revisionId } } : {}),
      },
      signal,
    );

    let latest = fresh;
    progress(null, "Reading the restored presentation");
    try {
      ({ snapshot: latest } = await read(document, signal, true));
    } catch {
      // Undo batchUpdate succeeded even if follow-up read failed.
    }

    await apply({ op: "undoneSend", snapshot: latest });
    const base = `Undid the last send (${plan.restored} change${plan.restored === 1 ? "" : "s"} restored).`;
    return plan.skipped.length > 0 ? `${base} Skipped: ${plan.skipped.join("; ")}.` : base;
  },
};

export const signInTask: AppTask<GoogleSlides> = {
  title: SIGN_IN,
  async run({ progress, signal }: AppTaskContext<GoogleSlides>) {
    progress(null, "Finish signing in in the browser");
    await signIn(signal);
    const accounts = await signedInAccounts();
    return accounts.length
      ? `Signed in (${accounts.join(", ")}). Click Read the presentation to load it.`
      : "Signed in to Google.";
  },
};
