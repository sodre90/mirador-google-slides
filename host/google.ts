import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { GoogleDriveCommentsResponse, GooglePresentationResponse } from "../shared/convert.ts";

/**
 * Reuses the Google Docs plugin's gcloud config folder (~/.mirador/google-docs/gcloud) so one Google sign-in
 * works across Docs, Sheets, and Slides.
 *
 * Unlike Docs and Sheets, Google does not enable slides.googleapis.com on gcloud's built-in client project,
 * so Slides API requests also send an `x-goog-user-project` quota project header resolved from the user's
 * gcloud configuration (or a project explicitly set on the document).
 */
const gcloudProgram = () => process.env.GOOGLE_SLIDES_GCLOUD ?? "gcloud";
export const gcloudConfig = () => process.env.GOOGLE_SLIDES_GCLOUD_CONFIG ?? join(homedir(), ".mirador", "google-docs", "gcloud");
const slidesApi = () => process.env.GOOGLE_SLIDES_API_URL ?? "https://slides.googleapis.com";
const driveApi = () => process.env.GOOGLE_DRIVE_API_URL ?? "https://www.googleapis.com";
const quotaProjectsFile = () => process.env.GOOGLE_SLIDES_QUOTA_FILE ?? join(homedir(), ".mirador", "google-slides", "quota-projects.json");
const isCustomApi = () => Boolean(process.env.GOOGLE_SLIDES_API_URL);

const ACCOUNTS_TTL_MS = 5 * 60 * 1000;
const TOKEN_TTL_MS = 45 * 60 * 1000;

let cachedAccounts: { key: string; accounts: string[]; at: number } | null = null;
const cachedTokens = new Map<string, { token: string; at: number }>();
const cachedQuotaProjects = new Map<string, string>();

const envKey = () => `${gcloudProgram()}\0${gcloudConfig()}`;

export function invalidateToken(account: string) {
  cachedTokens.delete(`${envKey()}\0${account}`);
}

export function clearAuthCache() {
  cachedAccounts = null;
  cachedTokens.clear();
  cachedQuotaProjects.clear();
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

interface ParsedGcloudConfig {
  name: string;
  account?: string;
  project?: string;
  quotaProject?: string;
}

const SENTINEL_QUOTA_VALUES = new Set(["CURRENT_PROJECT", "CURRENT_PROJECT_WITH_FALLBACK", "NONE"]);

function parseGcloudConfigIni(text: string, name: string): ParsedGcloudConfig {
  const out: ParsedGcloudConfig = { name };
  let section = "";
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const secMatch = /^\[([^\]]+)\]$/.exec(line);
    if (secMatch) {
      section = secMatch[1]!.trim().toLowerCase();
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const val = line.slice(eq + 1).trim();
    if (!val) continue;
    if (section === "core" && key === "account") out.account = val;
    if (section === "core" && key === "project") out.project = val;
    if (section === "billing" && key === "quota_project" && !SENTINEL_QUOTA_VALUES.has(val.toUpperCase())) {
      out.quotaProject = val;
    }
  }
  return out;
}

function readGcloudDirProjects(configDir: string, account: string): string[] {
  const configsDir = join(configDir, "configurations");
  if (!existsSync(configsDir)) return [];
  let activeName = "default";
  try {
    const active = readFileSync(join(configDir, "active_config"), "utf8").trim();
    if (active) activeName = active;
  } catch {
    // Use "default".
  }
  let entries: string[] = [];
  try {
    entries = readdirSync(configsDir).filter((f) => f.startsWith("config_"));
  } catch {
    return [];
  }
  const parsed: ParsedGcloudConfig[] = [];
  for (const file of entries) {
    try {
      const name = file.slice("config_".length);
      parsed.push(parseGcloudConfigIni(readFileSync(join(configsDir, file), "utf8"), name));
    } catch {
      // Ignore unreadable config file.
    }
  }
  // Prefer configurations matching this exact Google account, then the active configuration, then others.
  parsed.sort((a, b) => {
    const score = (c: ParsedGcloudConfig) =>
      (c.account?.toLowerCase() === account.toLowerCase() ? 4 : 0) + (c.name === activeName ? 2 : 0);
    return score(b) - score(a);
  });
  const out: string[] = [];
  for (const cfg of parsed) {
    if (cfg.quotaProject) out.push(cfg.quotaProject);
    if (cfg.project) out.push(cfg.project);
  }
  return out;
}

function loadSavedQuotaProjects(): Record<string, string> {
  if (isCustomApi() && !process.env.GOOGLE_SLIDES_QUOTA_FILE) return {};
  try {
    const parsed = JSON.parse(readFileSync(quotaProjectsFile(), "utf8")) as unknown;
    if (parsed && typeof parsed === "object") return parsed as Record<string, string>;
  } catch {
    // No saved file yet.
  }
  return {};
}

export function rememberQuotaProject(account: string, project: string) {
  cachedQuotaProjects.set(account, project);
  if (isCustomApi() && !process.env.GOOGLE_SLIDES_QUOTA_FILE) return;
  try {
    const file = quotaProjectsFile();
    const existing = loadSavedQuotaProjects();
    if (existing[account] === project) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ ...existing, [account]: project }, null, 2)}\n`);
  } catch {
    // Best-effort persistence.
  }
}

/** Returns ordered candidate GCP quota projects for Slides API calls for `account`. */
export function candidateQuotaProjects(account: string, preferred?: string | null): string[] {
  const candidates: string[] = [];
  const add = (p?: string | null) => {
    const trimmed = p?.trim();
    if (trimmed && !candidates.includes(trimmed)) candidates.push(trimmed);
  };

  add(preferred);
  add(process.env.GOOGLE_SLIDES_QUOTA_PROJECT);
  add(cachedQuotaProjects.get(account));

  const saved = loadSavedQuotaProjects();
  add(saved[account]);

  if (!isCustomApi() || process.env.GOOGLE_SLIDES_GCLOUD_CONFIG) {
    for (const p of readGcloudDirProjects(gcloudConfig(), account)) add(p);
  }
  if (!isCustomApi()) {
    const defaultGcloudDir = process.env.CLOUDSDK_CONFIG ?? join(homedir(), ".config", "gcloud");
    if (defaultGcloudDir !== gcloudConfig()) {
      for (const p of readGcloudDirProjects(defaultGcloudDir, account)) add(p);
    }
  }
  return candidates;
}

/** Scans up to 10 active non-Apps-Script GCP projects for one that already has slides.googleapis.com enabled. */
export async function discoverSlidesQuotaProject(token: string, signal?: AbortSignal): Promise<string | null> {
  if (isCustomApi()) return null;
  try {
    const listRes = await fetch("https://cloudresourcemanager.googleapis.com/v1/projects?pageSize=200", {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!listRes.ok) return null;
    const data = (await listRes.json()) as { projects?: Array<{ projectId?: string; lifecycleState?: string }> };
    const candidates = (data.projects ?? [])
      .filter((p) => p.lifecycleState === "ACTIVE" && p.projectId && !p.projectId.startsWith("sys-"))
      .map((p) => p.projectId!)
      .slice(0, 10);

    for (const projectId of candidates) {
      const svcRes = await fetch(
        `https://serviceusage.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/services/slides.googleapis.com`,
        { headers: { Authorization: `Bearer ${token}` }, signal },
      );
      if (!svcRes.ok) continue;
      const svc = (await svcRes.json()) as { state?: string };
      if (svc.state === "ENABLED") return projectId;
    }
  } catch {
    // Best-effort discovery.
  }
  return null;
}

export class GoogleError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly reason?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

const retryAfterOf = (response: Response) => {
  const seconds = Number.parseFloat(response.headers.get("retry-after") ?? "");
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
};

export function isQuotaProjectError(error: unknown): boolean {
  if (!(error instanceof GoogleError) || error.status !== 403) return false;
  if (error.reason === "SERVICE_DISABLED" || error.reason === "USER_PROJECT_DENIED") return true;
  return /quota project|slides\.googleapis\.com.*(?:not been used|disabled)|x-goog-user-project/i.test(error.message);
}

async function call<Reply>(
  baseUrl: string,
  serviceLabel: string,
  token: string,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal; quotaProject?: string | null } = {},
): Promise<Reply> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.quotaProject ? { "x-goog-user-project": init.quotaProject } : {}),
      ...(init.body !== undefined && { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal,
  });
  const reply = (await response.json().catch(() => ({}))) as Reply & {
    error?: { message?: string; details?: Array<{ reason?: string }> };
  };
  if (!response.ok) {
    const reason = reply.error?.details?.find((d) => typeof d.reason === "string")?.reason;
    throw new GoogleError(
      response.status,
      `${serviceLabel} said ${response.status}: ${reply.error?.message ?? response.statusText}`,
      reason,
      retryAfterOf(response),
    );
  }
  return reply;
}

export const getPresentation = (token: string, presentationId: string, signal?: AbortSignal, quotaProject?: string | null) =>
  call<GooglePresentationResponse>(
    slidesApi(),
    "Google Slides",
    token,
    `/v1/presentations/${encodeURIComponent(presentationId)}`,
    { signal, quotaProject },
  );

/** Google's rendering of one slide, 1600 px wide; counts against the 60-a-minute "expensive read" quota. */
export const getThumbnail = (token: string, presentationId: string, pageId: string, signal?: AbortSignal, quotaProject?: string | null) =>
  call<{ contentUrl: string; width?: number; height?: number }>(
    slidesApi(),
    "Google Slides",
    token,
    `/v1/presentations/${encodeURIComponent(presentationId)}/pages/${encodeURIComponent(pageId)}/thumbnail?thumbnailProperties.mimeType=PNG&thumbnailProperties.thumbnailSize=LARGE`,
    { signal, quotaProject },
  );

/** A thumbnail's address is signed for the account that asked, so it downloads without a token. */
export async function downloadThumbnail(contentUrl: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(contentUrl, { signal });
  if (!response.ok) throw new GoogleError(response.status, `Google's slide picture said ${response.status}: ${response.statusText}`);
  return response.arrayBuffer();
}

export const batchUpdate = (
  token: string,
  presentationId: string,
  body: { requests: unknown[]; writeControl?: { requiredRevisionId: string } },
  signal?: AbortSignal,
  quotaProject?: string | null,
) =>
  call<{ presentationId?: string; replies?: unknown[]; writeControl?: { requiredRevisionId?: string } }>(
    slidesApi(),
    "Google Slides",
    token,
    `/v1/presentations/${encodeURIComponent(presentationId)}:batchUpdate`,
    { method: "POST", body, signal, quotaProject },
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
