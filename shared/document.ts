export interface PageSize {
  widthPt: number;
  heightPt: number;
}

export const DEFAULT_PAGE_SIZE: PageSize = { widthPt: 720, heightPt: 405 };

export type ParagraphAlign = "START" | "CENTER" | "END" | "JUSTIFIED";

export interface TextStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  fontSize?: number;
  color?: string;
  fontFamily?: string;
  link?: string;
}

export interface TextFormatPatch {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  fontSize?: number;
  color?: string;
  align?: ParagraphAlign;
}

export interface Bounds {
  /** Left edge in points (1 pt = 12700 EMU). */
  x: number;
  /** Top edge in points. */
  y: number;
  /** Width in points. */
  w: number;
  /** Height in points. */
  h: number;
}

export type VerticalAlign = "TOP" | "MIDDLE" | "BOTTOM";

export interface ShapeElement {
  kind: "shape";
  objectId: string;
  shapeType: string;
  placeholderType?: string;
  placeholderIndex?: number;
  bounds: Bounds;
  text: string;
  textStyle?: TextStyle;
  align?: ParagraphAlign;
  verticalAlign?: VerticalAlign;
  /** Google's autofit shrink factor, below 1 when text was shrunk to fit. */
  fontScale?: number;
  hasBullets?: boolean;
  fill?: string | null;
  stroke?: string | null;
}

export interface TableCellSnapshot {
  row: number;
  col: number;
  rowSpan?: number;
  colSpan?: number;
  text: string;
  fill?: string | null;
  textStyle?: TextStyle;
  align?: ParagraphAlign;
  verticalAlign?: VerticalAlign;
}

export interface TableElement {
  kind: "table";
  objectId: string;
  bounds: Bounds;
  rows: number;
  cols: number;
  /** Column widths in points, as drawn on the slide. */
  columnWidths: number[];
  /** Row heights in points, as drawn on the slide; Google grows a row past this when its text needs more room. */
  rowHeights: number[];
  cells: TableCellSnapshot[];
}

export interface ImageElement {
  kind: "image";
  objectId: string;
  bounds: Bounds;
  title?: string;
  description?: string;
  contentUrl?: string;
}

export interface LineElement {
  kind: "line";
  objectId: string;
  bounds: Bounds;
  stroke?: string | null;
}

export type SlideElement = ShapeElement | TableElement | ImageElement | LineElement;

export interface SlideSnapshot {
  objectId: string;
  /** Changes whenever anything Google draws on the slide changes, including its layout and master. */
  contentHash: string;
  /** Google's own rendering of the slide as of the last read: a PNG path relative to the document's folder. */
  picture?: string;
  layoutObjectId?: string;
  layoutName?: string;
  skipped?: boolean;
  background?: string | null;
  elements: SlideElement[];
  speakerNotesObjectId?: string;
  speakerNotes: string;
}

export interface LayoutPlaceholderMeta {
  objectId: string;
  type: string;
  index: number;
}

export interface LayoutMeta {
  objectId: string;
  name: string;
  displayName: string;
  placeholders: LayoutPlaceholderMeta[];
}

export interface CommentReply {
  replyId: string;
  content: string;
  author: string;
  createTime?: string;
}

export interface CommentThread {
  commentId: string;
  content: string;
  author: string;
  resolved: boolean;
  quotedText?: string;
  createTime?: string;
  replies: CommentReply[];
}

export interface Snapshot {
  title: string;
  revisionId: string | null;
  account: string;
  pulledAt: number;
  pageSize: PageSize;
  layouts: LayoutMeta[];
  slides: SlideSnapshot[];
  comments?: CommentThread[];
}

export type PredefinedLayout =
  | "TITLE"
  | "TITLE_AND_BODY"
  | "SECTION_HEADER"
  | "TITLE_AND_TWO_COLUMNS"
  | "TITLE_ONLY"
  | "ONE_COLUMN_TEXT"
  | "MAIN_POINT"
  | "BIG_NUMBER"
  | "BLANK";

export const PREDEFINED_LAYOUTS: readonly PredefinedLayout[] = [
  "TITLE",
  "TITLE_AND_BODY",
  "SECTION_HEADER",
  "TITLE_AND_TWO_COLUMNS",
  "TITLE_ONLY",
  "ONE_COLUMN_TEXT",
  "MAIN_POINT",
  "BIG_NUMBER",
  "BLANK",
] as const;

export type ChangeAuthor = "agent" | "you";

interface ChangeBase {
  id: string;
  author: ChangeAuthor;
  approved: boolean;
  problem?: string;
}

export interface SetTextChange extends ChangeBase {
  kind: "setText";
  slideId: string;
  elementId: string;
  elementLabel: string;
  text: string;
  before: string;
}

export interface SetTableCellChange extends ChangeBase {
  kind: "setTableCell";
  slideId: string;
  tableId: string;
  row: number;
  col: number;
  text: string;
  before: string;
}

export interface SetNotesChange extends ChangeBase {
  kind: "setNotes";
  slideId: string;
  speakerNotesObjectId?: string;
  notes: string;
  before: string;
}

export interface FormatTextChange extends ChangeBase {
  kind: "formatText";
  slideId: string;
  elementId: string;
  elementLabel: string;
  format: TextFormatPatch;
  before: TextFormatPatch;
}

export interface AddSlideChange extends ChangeBase {
  kind: "addSlide";
  newSlideId: string;
  /** 0-based insertion index. */
  atIndex: number;
  layout: PredefinedLayout;
  title?: string;
  body?: string;
  notes?: string;
}

export interface DuplicateSlideChange extends ChangeBase {
  kind: "duplicateSlide";
  sourceSlideId: string;
  newSlideId: string;
  /** 0-based target index (defaults to right after source slide). */
  atIndex: number;
}

export interface DeleteSlideChange extends ChangeBase {
  kind: "deleteSlide";
  slideId: string;
  beforeTitle: string;
  beforeIndex: number;
}

export interface MoveSlideChange extends ChangeBase {
  kind: "moveSlide";
  slideId: string;
  /** 0-based destination index. */
  toIndex: number;
  /** 0-based index before the move. */
  fromIndex: number;
}

export interface AddTextBoxChange extends ChangeBase {
  kind: "addTextBox";
  slideId: string;
  newElementId: string;
  text: string;
  bounds: Bounds;
  format?: TextFormatPatch;
  fill?: string | null;
}

export interface DeleteElementChange extends ChangeBase {
  kind: "deleteElement";
  slideId: string;
  elementId: string;
  elementLabel: string;
  beforeText?: string;
}

export interface SetBackgroundChange extends ChangeBase {
  kind: "setBackground";
  slideId: string;
  color: string;
  before: string | null;
}

export interface CommentChange extends ChangeBase {
  kind: "comment";
  content: string;
  slideNumber?: number;
}

export interface ReplyChange extends ChangeBase {
  kind: "reply";
  commentId: string;
  content: string;
}

export interface ResolveCommentChange extends ChangeBase {
  kind: "resolveComment";
  commentId: string;
  resolved: boolean;
}

export type Change =
  | SetTextChange
  | SetTableCellChange
  | SetNotesChange
  | FormatTextChange
  | AddSlideChange
  | DuplicateSlideChange
  | DeleteSlideChange
  | MoveSlideChange
  | AddTextBoxChange
  | DeleteElementChange
  | SetBackgroundChange
  | CommentChange
  | ReplyChange
  | ResolveCommentChange;

export interface SentTextUndo {
  kind: "text";
  slideId: string;
  elementId: string;
  before: string;
  after: string;
}

export interface SentTableCellUndo {
  kind: "tableCell";
  slideId: string;
  tableId: string;
  row: number;
  col: number;
  before: string;
  after: string;
}

export interface SentNotesUndo {
  kind: "notes";
  slideId: string;
  speakerNotesObjectId: string;
  before: string;
  after: string;
}

export interface SentBackgroundUndo {
  kind: "background";
  slideId: string;
  before: string | null;
  after: string;
}

export interface SentCreatedObjectUndo {
  kind: "createdObject";
  objectId: string;
  label: string;
}

export type SentUndoEntry =
  | SentTextUndo
  | SentTableCellUndo
  | SentNotesUndo
  | SentBackgroundUndo
  | SentCreatedObjectUndo;

export interface LastSend {
  sentAt: number;
  count: number;
  summary: string;
  entries: SentUndoEntry[];
}

/** A place on a slide the user pointed at for the agent, with what they asked about it. */
export interface SlideMark {
  /** "m1", "m2", …: the user sees the number on the slide and writes it in their message. */
  id: string;
  slideId: string;
  /** In points on the slide. */
  box: Bounds;
  /** The element the user clicked, when they marked one rather than dragging a box. */
  elementId?: string;
  cell?: { row: number; col: number };
  note: string;
  done: boolean;
}

export interface GoogleSlides {
  version: 1;
  url: string | null;
  presentationId: string | null;
  /** Optional Google Cloud quota project ID sent via x-goog-user-project for Slides API requests. */
  quotaProject?: string | null;
  snapshot: Snapshot | null;
  changes: Change[];
  lastSend?: LastSend | null;
  nextId: number;
  marks: SlideMark[];
  /** The number the next mark gets, so a removed mark's number is never used again. */
  nextMark: number;
}

export function newDocument(): GoogleSlides {
  return {
    version: 1,
    url: null,
    presentationId: null,
    quotaProject: null,
    snapshot: null,
    changes: [],
    lastSend: null,
    nextId: 1,
    marks: [],
    nextMark: 1,
  };
}

export function presentationIdFromUrl(url: string): string | null {
  const trimmed = url.trim();
  const match = /\/presentation\/d\/([a-zA-Z0-9_-]+)/.exec(trimmed);
  if (match) return match[1]!;
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

/** Extracts the slide objectId from a Google Slides URL (?slide=id.<id> or #slide=id.<id>). */
export function slideIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = /[?#&]slide=id\.([a-zA-Z0-9_-]+)/.exec(url);
  return match ? match[1]! : null;
}

export function normalizeHexColor(color: string): string {
  const trimmed = color.trim().toLowerCase();
  const short = /^#([0-9a-f]{3})$/.exec(trimmed);
  if (short) {
    const [r, g, b] = short[1]!.split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  throw new Error(`Colour must be a hex colour like "#1a73e8" (got "${color}").`);
}

export function hexToRgbColor(hex: string): { red: number; green: number; blue: number } {
  const norm = normalizeHexColor(hex);
  return {
    red: Number.parseInt(norm.slice(1, 3), 16) / 255,
    green: Number.parseInt(norm.slice(3, 5), 16) / 255,
    blue: Number.parseInt(norm.slice(5, 7), 16) / 255,
  };
}

export function rgbColorToHex(rgb?: { red?: number; green?: number; blue?: number } | null): string | null {
  if (!rgb) return null;
  const clamp = (n?: number) => Math.max(0, Math.min(255, Math.round((n ?? 0) * 255)));
  const toHex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${toHex(clamp(rgb.red))}${toHex(clamp(rgb.green))}${toHex(clamp(rgb.blue))}`;
}
