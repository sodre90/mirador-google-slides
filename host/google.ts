import { homedir } from "node:os";
import { join } from "node:path";
import type { GoogleDriveCommentsResponse, GooglePresentationResponse } from "../shared/convert.ts";

/**
 * Reuses the Google Docs plugin's gcloud config folder (~/.mirador/google-docs/gcloud) so one Google sign-in
 * works across Docs, Sheets, and Slides. gcloud's client project has Slides v1 and Drive v3 enabled with --enable-gdrive-access.
 */
const gcloudProgram = () => process.env.GOOGLE_SLIDES_GCLOUD ?? "gcloud";
export const gcloudConfig = () => process.env.GOOGLE_SLIDES_GCLOUD_CONFIG ?? join(homedir(), ".mirador", "google-docs", "gcloud");
const slidesApi = () => process.env.GOOGLE_SLIDES_API_URL ?? "https://slides.googleapis.com";
const driveApi = () => process.env.GOOGLE_DRIVE_API_URL ?? "https://www.googleapis.com";

const ACCOUNTS_TTL_MS = 5 * 60 * 1000;
const TOKEN_TTL_MS = 45 * 60 * 1000;

let cachedAccounts: { key: string; accounts: string[]; at: number } | null = null;
const cachedTokens = new Map<string, { token: string; at: number }>();

const envKey = () => `${gcloudProgram()}\0${gcloudConfig()}`;

export function invalidateToken(account: string) {
  cachedTokens.delete(`${envKey()}\0${account}`);
}

export function clearAuthCache() {
  cachedAccounts = null;
  cachedTokens.clear();
}

export class SignInNeeded extends Error {}

async function gcloud(args: string[], signal?: AbortSignal) {
  let child;
  try {
    child = Bun.spawn([gcloudProgram(), ...args], {
      env: { ...process.env, CLOUDSDK_CONFIG: gcloudConfig(), CLOUDSDK_CORE_DISABLE_PROMPTS: "1" },
      stdout: "pipe",
      stderr: "pipe",
      signal,
    });
  } catch {
    throw new SignInNeeded("gcloud, which this app signs in to Google with, isn't installed or isn't on the PATH: install the Google Cloud CLI.");
  }
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, stdout, stderr };
}

const reasonOf = (stderr: string) =>
  stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^(To |\$ |gcloud )/.test(line))
    .slice(0, 2)
    .join(" ");

export async function signedInAccounts(forceFresh = false): Promise<string[]> {
  const key = envKey();
  const now = Date.now();
  if (!forceFresh && cachedAccounts && cachedAccounts.key === key && now - cachedAccounts.at < ACCOUNTS_TTL_MS) {
    return cachedAccounts.accounts;
  }
  const { code, stdout, stderr } = await gcloud(["auth", "list", "--format=value(account)"]);
  if (code !== 0) throw new Error(`gcloud couldn't list the signed-in accounts: ${reasonOf(stderr)}`);
  const accounts = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  cachedAccounts = { key, accounts, at: now };
  return accounts;
}

export async function tokenFor(account: string, forceFresh = false): Promise<string> {
  const key = `${envKey()}\0${account}`;
  const now = Date.now();
  const hit = cachedTokens.get(key);
  if (!forceFresh && hit && now - hit.at < TOKEN_TTL_MS) {
    return hit.token;
  }
  const { code, stdout, stderr } = await gcloud(["auth", "print-access-token", account]);
  if (code !== 0) {
    cachedTokens.delete(key);
    throw new SignInNeeded(
      `${account}'s Google sign-in has ended or needs confirming (${reasonOf(stderr) || `gcloud exited with ${code}`}): sign it in again.`,
    );
  }
  const token = stdout.trim();
  cachedTokens.set(key, { token, at: now });
  return token;
}

/** Opens the browser on Google's sign-in and stores the credentials in the shared gcloud folder. */
export async function signIn(signal: AbortSignal): Promise<void> {
  clearAuthCache();
  const { code, stderr } = await gcloud(["auth", "login", "--enable-gdrive-access", "--no-activate", "--force", "--brief"], signal);
  if (signal.aborted) throw new Error("Stopped before the sign-in ended.");
  if (code !== 0) throw new Error(`The sign-in didn't finish: ${reasonOf(stderr) || `gcloud exited with ${code}`}`);
  clearAuthCache();
}

export class GoogleError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<Reply>(
  baseUrl: string,
  serviceLabel: string,
  token: string,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<Reply> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined && { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  });
  const reply = (await response.json().catch(() => ({}))) as Reply & { error?: { message?: string } };
  if (!response.ok) {
    throw new GoogleError(response.status, `${serviceLabel} said ${response.status}: ${reply.error?.message ?? response.statusText}`);
  }
  return reply;
}

export const getPresentation = (token: string, presentationId: string, signal?: AbortSignal) =>
  call<GooglePresentationResponse>(
    slidesApi(),
    "Google Slides",
    token,
    `/v1/presentations/${encodeURIComponent(presentationId)}`,
    { signal },
  );

export const batchUpdate = (
  token: string,
  presentationId: string,
  body: { requests: unknown[]; writeControl?: { requiredRevisionId: string } },
  signal?: AbortSignal,
) =>
  call<{ presentationId?: string; replies?: unknown[]; writeControl?: { requiredRevisionId?: string } }>(
    slidesApi(),
    "Google Slides",
    token,
    `/v1/presentations/${encodeURIComponent(presentationId)}:batchUpdate`,
    { method: "POST", body, signal },
  );

const COMMENTS_FIELDS =
  "comments(id,content,resolved,deleted,createdTime,author(displayName),quotedFileContent(value),replies(id,content,deleted,createdTime,author(displayName)))";

export async function listComments(
  token: string,
  fileId: string,
  signal?: AbortSignal,
): Promise<GoogleDriveCommentsResponse | null> {
  try {
    return await call<GoogleDriveCommentsResponse>(
      driveApi(),
      "Google Drive",
      token,
      `/drive/v3/files/${encodeURIComponent(fileId)}/comments?fields=${encodeURIComponent(COMMENTS_FIELDS)}&includeDeleted=false&pageSize=100`,
      { signal },
    );
  } catch (error) {
    if (error instanceof GoogleError && [403, 404].includes(error.status)) return null;
    // Comments are optional when reading a presentation; don't block reading slides if Drive comments are unreachable.
    return null;
  }
}

export const createComment = (token: string, fileId: string, content: string, signal?: AbortSignal) =>
  call<{ id: string }>(
    driveApi(),
    "Google Drive",
    token,
    `/drive/v3/files/${encodeURIComponent(fileId)}/comments?fields=id`,
    { method: "POST", body: { content }, signal },
  );

export const createReply = (
  token: string,
  fileId: string,
  commentId: string,
  body: { content?: string; action?: "resolve" | "reopen" },
  signal?: AbortSignal,
) =>
  call<{ id: string }>(
    driveApi(),
    "Google Drive",
    token,
    `/drive/v3/files/${encodeURIComponent(fileId)}/comments/${encodeURIComponent(commentId)}/replies?fields=id`,
    { method: "POST", body, signal },
  );
