import {
  DEFAULT_PAGE_SIZE,
  rgbColorToHex,
  type Bounds,
  type CommentThread,
  type LayoutMeta,
  type LayoutPlaceholderMeta,
  type PageSize,
  type ParagraphAlign,
  type SlideElement,
  type SlideSnapshot,
  type Snapshot,
  type TableCellSnapshot,
  type TableElement,
  type TextStyle,
  type VerticalAlign,
} from "./document.ts";

export const EMU_PER_PT = 12_700;

export interface GoogleDimension {
  magnitude?: number;
  unit?: "EMU" | "PT" | string;
}

export interface GoogleSize {
  width?: GoogleDimension;
  height?: GoogleDimension;
}

export interface GoogleAffineTransform {
  scaleX?: number;
  scaleY?: number;
  shearX?: number;
  shearY?: number;
  translateX?: number;
  translateY?: number;
  unit?: "EMU" | "PT" | string;
}

export interface GoogleRgbColor {
  red?: number;
  green?: number;
  blue?: number;
}

export interface GoogleOpaqueColor {
  rgbColor?: GoogleRgbColor;
  themeColor?: string;
}

export interface GoogleOptionalColor {
  opaqueColor?: GoogleOpaqueColor;
}

export interface GoogleSolidFill {
  color?: GoogleOpaqueColor;
  alpha?: number;
}

export interface GoogleTextStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  fontSize?: GoogleDimension;
  foregroundColor?: GoogleOptionalColor;
  fontFamily?: string;
  link?: { url?: string };
}

export interface GoogleParagraphMarker {
  style?: { alignment?: ParagraphAlign | string };
  bullet?: { listId?: string; nestingLevel?: number };
}

export interface GoogleTextElement {
  startIndex?: number;
  endIndex?: number;
  paragraphMarker?: GoogleParagraphMarker;
  textRun?: {
    content?: string;
    style?: GoogleTextStyle;
  };
}

export interface GoogleTextContent {
  textElements?: GoogleTextElement[];
}

export interface GoogleShape {
  shapeType?: string;
  text?: GoogleTextContent;
  placeholder?: {
    type?: string;
    index?: number;
    parentObjectId?: string;
  };
  shapeProperties?: {
    shapeBackgroundFill?: {
      propertyState?: string;
      solidFill?: GoogleSolidFill;
    };
    outline?: {
      propertyState?: string;
      outlineFill?: { solidFill?: GoogleSolidFill };
    };
    contentAlignment?: string;
    autofit?: { autofitType?: string; fontScale?: number };
  };
}

export interface GoogleTableCell {
  location?: { rowIndex?: number; columnIndex?: number };
  rowSpan?: number;
  columnSpan?: number;
  text?: GoogleTextContent;
  tableCellProperties?: {
    tableCellBackgroundFill?: {
      propertyState?: string;
      solidFill?: GoogleSolidFill;
    };
    contentAlignment?: string;
  };
}

export interface GoogleTable {
  rows?: number;
  columns?: number;
  tableColumns?: Array<{ columnWidth?: GoogleDimension }>;
  tableRows?: Array<{
    rowHeight?: GoogleDimension;
    tableCells?: GoogleTableCell[];
  }>;
}

export interface GoogleImage {
  contentUrl?: string;
  sourceUrl?: string;
}

export interface GoogleLine {
  lineProperties?: {
    lineFill?: { solidFill?: GoogleSolidFill };
  };
}

export interface GooglePageElement {
  objectId: string;
  size?: GoogleSize;
  transform?: GoogleAffineTransform;
  title?: string;
  description?: string;
  shape?: GoogleShape;
  table?: GoogleTable;
  image?: GoogleImage;
  line?: GoogleLine;
  elementGroup?: {
    children?: GooglePageElement[];
  };
}

export interface GooglePageProperties {
  pageBackgroundFill?: {
    propertyState?: string;
    solidFill?: GoogleSolidFill;
  };
  colorScheme?: {
    colors?: Array<{ type?: string; color?: GoogleRgbColor }>;
  };
}

export interface GooglePage {
  objectId: string;
  pageType?: string;
  pageElements?: GooglePageElement[];
  pageProperties?: GooglePageProperties;
  layoutProperties?: {
    masterObjectId?: string;
    name?: string;
    displayName?: string;
  };
  slideProperties?: {
    layoutObjectId?: string;
    masterObjectId?: string;
    isSkipped?: boolean;
    notesPage?: {
      objectId?: string;
      pageElements?: GooglePageElement[];
      notesProperties?: {
        speakerNotesObjectId?: string;
      };
    };
  };
}

export interface GooglePresentationResponse {
  presentationId: string;
  title?: string;
  revisionId?: string;
  pageSize?: GoogleSize;
  masters?: GooglePage[];
  layouts?: GooglePage[];
  slides?: GooglePage[];
}

export interface GoogleDriveComment {
  id: string;
  content?: string;
  resolved?: boolean;
  deleted?: boolean;
  createdTime?: string;
  author?: { displayName?: string };
  quotedFileContent?: { value?: string };
  replies?: Array<{
    id: string;
    content?: string;
    deleted?: boolean;
    createdTime?: string;
    author?: { displayName?: string };
  }>;
}

export interface GoogleDriveCommentsResponse {
  comments?: GoogleDriveComment[];
}

export function dimensionToPt(dim?: GoogleDimension): number {
  if (!dim || dim.magnitude === undefined) return 0;
  if (dim.unit === "PT") return dim.magnitude;
  return dim.magnitude / EMU_PER_PT;
}

export function ptToEmu(pt: number): number {
  return Math.round(pt * EMU_PER_PT);
}

interface Matrix2D {
  scaleX: number;
  scaleY: number;
  shearX: number;
  shearY: number;
  translateX: number;
  translateY: number;
}

const IDENTITY_MATRIX: Matrix2D = {
  scaleX: 1,
  scaleY: 1,
  shearX: 0,
  shearY: 0,
  translateX: 0,
  translateY: 0,
};

function transformToMatrix(t?: GoogleAffineTransform): Matrix2D {
  if (!t) return IDENTITY_MATRIX;
  const factor = t.unit === "PT" ? 1 : 1 / EMU_PER_PT;
  return {
    scaleX: t.scaleX ?? 1,
    scaleY: t.scaleY ?? 1,
    shearX: t.shearX ?? 0,
    shearY: t.shearY ?? 0,
    translateX: (t.translateX ?? 0) * factor,
    translateY: (t.translateY ?? 0) * factor,
  };
}

function composeMatrices(parent: Matrix2D, child: Matrix2D): Matrix2D {
  return {
    scaleX: parent.scaleX * child.scaleX + parent.shearX * child.shearY,
    shearX: parent.scaleX * child.shearX + parent.shearX * child.scaleY,
    shearY: parent.shearY * child.scaleX + parent.scaleY * child.shearY,
    scaleY: parent.shearY * child.shearX + parent.scaleY * child.scaleY,
    translateX: parent.scaleX * child.translateX + parent.shearX * child.translateY + parent.translateX,
    translateY: parent.shearY * child.translateX + parent.scaleY * child.translateY + parent.translateY,
  };
}

function computeBounds(size: GoogleSize | undefined, matrix: Matrix2D): Bounds {
  const rawW = dimensionToPt(size?.width);
  const rawH = dimensionToPt(size?.height);
  const corners = [
    { x: 0, y: 0 },
    { x: rawW, y: 0 },
    { x: 0, y: rawH },
    { x: rawW, y: rawH },
  ].map((p) => ({
    x: matrix.scaleX * p.x + matrix.shearX * p.y + matrix.translateX,
    y: matrix.shearY * p.x + matrix.scaleY * p.y + matrix.translateY,
  }));
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    x: Math.round(minX * 10) / 10,
    y: Math.round(minY * 10) / 10,
    w: Math.max(1, Math.round((maxX - minX) * 10) / 10),
    h: Math.max(1, Math.round((maxY - minY) * 10) / 10),
  };
}

const DEFAULT_THEME_COLORS: Record<string, string> = {
  DARK1: "#000000",
  LIGHT1: "#ffffff",
  DARK2: "#595959",
  LIGHT2: "#eeeeee",
  ACCENT1: "#4285f4",
  ACCENT2: "#ea4335",
  ACCENT3: "#fbbc04",
  ACCENT4: "#34a853",
  ACCENT5: "#ff6d01",
  ACCENT6: "#46bdc6",
  HYPERLINK: "#1155cc",
  FOLLOWED_HYPERLINK: "#741b47",
  TEXT1: "#000000",
  BACKGROUND1: "#ffffff",
  TEXT2: "#595959",
  BACKGROUND2: "#eeeeee",
};

function buildColorScheme(masters?: GooglePage[]): Map<string, Record<string, string>> {
  const byMaster = new Map<string, Record<string, string>>();
  for (const master of masters ?? []) {
    const scheme: Record<string, string> = { ...DEFAULT_THEME_COLORS };
    for (const entry of master.pageProperties?.colorScheme?.colors ?? []) {
      if (!entry.type) continue;
      const hex = rgbColorToHex(entry.color);
      if (hex) scheme[entry.type] = hex;
    }
    if (scheme.DARK1) scheme.TEXT1 = scheme.DARK1;
    if (scheme.LIGHT1) scheme.BACKGROUND1 = scheme.LIGHT1;
    if (scheme.DARK2) scheme.TEXT2 = scheme.DARK2;
    if (scheme.LIGHT2) scheme.BACKGROUND2 = scheme.LIGHT2;
    byMaster.set(master.objectId, scheme);
  }
  return byMaster;
}

function resolveOpaqueColor(color: GoogleOpaqueColor | undefined, scheme: Record<string, string>): string | null {
  if (!color) return null;
  if (color.rgbColor) return rgbColorToHex(color.rgbColor);
  if (color.themeColor) return scheme[color.themeColor] ?? DEFAULT_THEME_COLORS[color.themeColor] ?? null;
  return null;
}

function resolveSolidFill(
  fill: { propertyState?: string; solidFill?: GoogleSolidFill } | undefined,
  scheme: Record<string, string>,
): string | null {
  if (!fill || fill.propertyState === "NOT_RENDERED" || !fill.solidFill) return null;
  if (fill.solidFill.alpha === 0) return null;
  return resolveOpaqueColor(fill.solidFill.color, scheme);
}

/** Extracts plain text from Google Slides TextContent, stripping the trailing sentinel newline. */
export function extractPlainText(text?: GoogleTextContent): string {
  if (!text?.textElements) return "";
  let out = "";
  for (const el of text.textElements) {
    if (el.textRun?.content) out += el.textRun.content;
  }
  return out.endsWith("\n") ? out.slice(0, -1) : out;
}

const PARAGRAPH_ALIGNS: readonly string[] = ["START", "CENTER", "END", "JUSTIFIED"];
const VERTICAL_ALIGNS: readonly string[] = ["TOP", "MIDDLE", "BOTTOM"];

const paragraphAlignOf = (value?: string): ParagraphAlign | undefined =>
  value && PARAGRAPH_ALIGNS.includes(value) ? (value as ParagraphAlign) : undefined;

const verticalAlignOf = (value?: string): VerticalAlign | undefined =>
  value && VERTICAL_ALIGNS.includes(value) ? (value as VerticalAlign) : undefined;

const hasVisibleText = (content?: string) => Boolean(content && content.replace(/[\n\u000b]/g, "").length > 0);

/** The style of the first run that shows text; a layout or master placeholder holds only empty paragraphs, so it takes its first run. */
function firstRunStyle(text: GoogleTextContent | undefined, emptyRunsCount: boolean): GoogleTextStyle | undefined {
  const runs = (text?.textElements ?? []).flatMap((el) => (el.textRun ? [el.textRun] : []));
  const shown = runs.find((run) => run.style && (emptyRunsCount || hasVisibleText(run.content)));
  return shown?.style;
}

const firstParagraphAlign = (text?: GoogleTextContent) =>
  paragraphAlignOf((text?.textElements ?? []).find((el) => el.paragraphMarker?.style?.alignment)?.paragraphMarker?.style?.alignment);

const hasBulletsIn = (text?: GoogleTextContent) => (text?.textElements ?? []).some((el) => el.paragraphMarker?.bullet);

function textStyleOf(raw: GoogleTextStyle | undefined, scheme: Record<string, string>): TextStyle | undefined {
  if (!raw) return undefined;
  const color = resolveOpaqueColor(raw.foregroundColor?.opaqueColor, scheme) ?? undefined;
  const fontSize = raw.fontSize?.magnitude !== undefined ? Math.round(dimensionToPt(raw.fontSize) * 10) / 10 : undefined;
  const style: TextStyle = {
    ...(raw.bold ? { bold: true } : {}),
    ...(raw.italic ? { italic: true } : {}),
    ...(raw.underline ? { underline: true } : {}),
    ...(raw.strikethrough ? { strikethrough: true } : {}),
    ...(fontSize ? { fontSize } : {}),
    ...(color ? { color } : {}),
    ...(raw.fontFamily ? { fontFamily: raw.fontFamily } : {}),
    ...(raw.link?.url ? { link: raw.link.url } : {}),
  };
  return Object.keys(style).length > 0 ? style : undefined;
}

/** What a placeholder on a layout or master hands down to the shapes that fill it on slides. */
interface PlaceholderLook {
  style: GoogleTextStyle;
  align?: ParagraphAlign;
  verticalAlign?: VerticalAlign;
}

interface PlaceholderTemplate {
  look: PlaceholderLook;
  parentId?: string;
}

function placeholderTemplates(pages: GooglePage[]): Map<string, PlaceholderTemplate> {
  const templates = new Map<string, PlaceholderTemplate>();
  for (const el of pages.flatMap((page) => page.pageElements ?? [])) {
    if (!el.shape?.placeholder) continue;
    templates.set(el.objectId, {
      look: {
        style: firstRunStyle(el.shape.text, true) ?? {},
        align: firstParagraphAlign(el.shape.text),
        verticalAlign: verticalAlignOf(el.shape.shapeProperties?.contentAlignment),
      },
      parentId: el.shape.placeholder.parentObjectId,
    });
  }
  return templates;
}

const MAX_PLACEHOLDER_DEPTH = 4;

function inheritedLook(templates: Map<string, PlaceholderTemplate>, objectId: string | undefined, depth = 0): PlaceholderLook {
  const template = objectId ? templates.get(objectId) : undefined;
  if (!template || depth > MAX_PLACEHOLDER_DEPTH) return { style: {} };
  const parent = inheritedLook(templates, template.parentId, depth + 1);
  return {
    style: { ...parent.style, ...template.look.style },
    align: template.look.align ?? parent.align,
    verticalAlign: template.look.verticalAlign ?? parent.verticalAlign,
  };
}

interface ConvertContext {
  scheme: Record<string, string>;
  templates: Map<string, PlaceholderTemplate>;
}

function shapeOf(el: GooglePageElement, shape: GoogleShape, bounds: Bounds, context: ConvertContext): SlideElement {
  const inherited = inheritedLook(context.templates, shape.placeholder?.parentObjectId);
  const style = textStyleOf({ ...inherited.style, ...firstRunStyle(shape.text, false) }, context.scheme);
  const align = firstParagraphAlign(shape.text) ?? inherited.align;
  const verticalAlign = verticalAlignOf(shape.shapeProperties?.contentAlignment) ?? inherited.verticalAlign;
  const fontScale = shape.shapeProperties?.autofit?.fontScale;
  const fill = resolveSolidFill(shape.shapeProperties?.shapeBackgroundFill, context.scheme);
  const stroke =
    shape.shapeProperties?.outline?.propertyState === "NOT_RENDERED"
      ? null
      : resolveOpaqueColor(shape.shapeProperties?.outline?.outlineFill?.solidFill?.color, context.scheme);
  return {
    kind: "shape",
    objectId: el.objectId,
    shapeType: shape.shapeType ?? "TEXT_BOX",
    ...(shape.placeholder?.type ? { placeholderType: shape.placeholder.type } : {}),
    ...(shape.placeholder?.index !== undefined ? { placeholderIndex: shape.placeholder.index } : {}),
    bounds,
    text: extractPlainText(shape.text),
    ...(style ? { textStyle: style } : {}),
    ...(align ? { align } : {}),
    ...(verticalAlign ? { verticalAlign } : {}),
    ...(fontScale !== undefined && fontScale < 1 ? { fontScale } : {}),
    ...(hasBulletsIn(shape.text) ? { hasBullets: true } : {}),
    ...(fill !== null ? { fill } : {}),
    ...(stroke !== null ? { stroke } : {}),
  };
}

const roundPt = (pt: number) => Math.round(pt * 10) / 10;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const evenSplit = (total: number, parts: number) => Array.from({ length: parts }, () => roundPt(total / Math.max(1, parts)));

/** Google reports a placeholder size for tables; their drawn size is the sum of their columns and rows. */
function tableGeometry(el: GooglePageElement, table: GoogleTable, matrix: Matrix2D, rows: number, cols: number) {
  const widths = (table.tableColumns ?? []).map((column) => dimensionToPt(column.columnWidth));
  const heights = (table.tableRows ?? []).map((row) => dimensionToPt(row.rowHeight));
  const measured = widths.length === cols && heights.length === rows && [...widths, ...heights].every((value) => value > 0);
  if (!measured) {
    const bounds = computeBounds(el.size, matrix);
    return { bounds, columnWidths: evenSplit(bounds.w, cols), rowHeights: evenSplit(bounds.h, rows) };
  }
  const drawnSize = { width: { magnitude: sum(widths), unit: "PT" }, height: { magnitude: sum(heights), unit: "PT" } };
  const bounds = computeBounds(drawnSize, matrix);
  const scaleX = bounds.w / sum(widths);
  const scaleY = bounds.h / sum(heights);
  return {
    bounds,
    columnWidths: widths.map((width) => roundPt(width * scaleX)),
    rowHeights: heights.map((height) => roundPt(height * scaleY)),
  };
}

function tableCellOf(cell: GoogleTableCell, row: number, col: number, scheme: Record<string, string>): TableCellSnapshot {
  const fill = resolveSolidFill(cell.tableCellProperties?.tableCellBackgroundFill, scheme);
  const style = textStyleOf(firstRunStyle(cell.text, false), scheme);
  const align = firstParagraphAlign(cell.text);
  const verticalAlign = verticalAlignOf(cell.tableCellProperties?.contentAlignment);
  return {
    row: cell.location?.rowIndex ?? row,
    col: cell.location?.columnIndex ?? col,
    ...((cell.rowSpan ?? 1) > 1 ? { rowSpan: cell.rowSpan } : {}),
    ...((cell.columnSpan ?? 1) > 1 ? { colSpan: cell.columnSpan } : {}),
    text: extractPlainText(cell.text),
    ...(fill ? { fill } : {}),
    ...(style ? { textStyle: style } : {}),
    ...(align ? { align } : {}),
    ...(verticalAlign ? { verticalAlign } : {}),
  };
}

function tableOf(el: GooglePageElement, table: GoogleTable, matrix: Matrix2D, scheme: Record<string, string>): TableElement {
  const rows = table.tableRows?.length ?? table.rows ?? 0;
  const cols = table.columns ?? table.tableRows?.[0]?.tableCells?.length ?? 0;
  const cells = (table.tableRows ?? []).flatMap((rowObj, r) => (rowObj.tableCells ?? []).map((cell, c) => tableCellOf(cell, r, c, scheme)));
  return { kind: "table", objectId: el.objectId, ...tableGeometry(el, table, matrix, rows, cols), rows, cols, cells };
}

function convertElements(
  elements: GooglePageElement[] | undefined,
  parentMatrix: Matrix2D,
  context: ConvertContext,
  out: SlideElement[],
): void {
  const { scheme } = context;
  for (const el of elements ?? []) {
    const matrix = composeMatrices(parentMatrix, transformToMatrix(el.transform));
    if (el.elementGroup?.children) {
      convertElements(el.elementGroup.children, matrix, context, out);
      continue;
    }
    const bounds = computeBounds(el.size, matrix);
    if (el.shape) {
      out.push(shapeOf(el, el.shape, bounds, context));
    } else if (el.table) {
      out.push(tableOf(el, el.table, matrix, scheme));
    } else if (el.image) {
      out.push({
        kind: "image",
        objectId: el.objectId,
        bounds,
        ...(el.title ? { title: el.title } : {}),
        ...(el.description ? { description: el.description } : {}),
        ...(el.image.contentUrl ? { contentUrl: el.image.contentUrl } : {}),
      });
    } else if (el.line) {
      const stroke = resolveOpaqueColor(el.line.lineProperties?.lineFill?.solidFill?.color, scheme);
      out.push({
        kind: "line",
        objectId: el.objectId,
        bounds,
        ...(stroke ? { stroke } : {}),
      });
    }
  }
}

export function commentsOf(response?: GoogleDriveCommentsResponse | null): CommentThread[] {
  if (!response?.comments) return [];
  const out: CommentThread[] = [];
  for (const c of response.comments) {
    if (c.deleted) continue;
    out.push({
      commentId: c.id,
      content: c.content ?? "",
      author: c.author?.displayName ?? "Unknown",
      resolved: Boolean(c.resolved),
      ...(c.quotedFileContent?.value ? { quotedText: c.quotedFileContent.value } : {}),
      ...(c.createdTime ? { createTime: c.createdTime } : {}),
      replies: (c.replies ?? [])
        .filter((r) => !r.deleted && (r.content ?? "").length > 0)
        .map((r) => ({
          replyId: r.id,
          content: r.content ?? "",
          author: r.author?.displayName ?? "Unknown",
          ...(r.createdTime ? { createTime: r.createdTime } : {}),
        })),
    });
  }
  return out;
}

/** Image addresses Google signs anew on every read, so they would make every read look like a change. */
const withoutSignedUrls = (key: string, value: unknown) => (key === "contentUrl" ? undefined : value);

const drawnJson = (page: GooglePage) => JSON.stringify(page, withoutSignedUrls);

const slideWithoutNotes = (slide: GooglePage): GooglePage =>
  slide.slideProperties ? { ...slide, slideProperties: { ...slide.slideProperties, notesPage: undefined } } : slide;

/** cyrb53: a fast 53-bit string hash, enough to tell whether a slide's picture is stale. */
export function hashOf(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function snapshotOf(
  presentation: GooglePresentationResponse,
  account: string,
  pulledAt: number,
  commentsResponse?: GoogleDriveCommentsResponse | null,
): Snapshot {
  const pageSize: PageSize =
    presentation.pageSize?.width?.magnitude && presentation.pageSize?.height?.magnitude
      ? {
          widthPt: Math.round(dimensionToPt(presentation.pageSize.width) * 10) / 10,
          heightPt: Math.round(dimensionToPt(presentation.pageSize.height) * 10) / 10,
        }
      : DEFAULT_PAGE_SIZE;

  const schemesByMaster = buildColorScheme(presentation.masters);
  const fallbackScheme = schemesByMaster.values().next().value ?? DEFAULT_THEME_COLORS;

  const layoutById = new Map<string, LayoutMeta>();
  const layouts: LayoutMeta[] = [];
  for (const layout of presentation.layouts ?? []) {
    const placeholders: LayoutPlaceholderMeta[] = [];
    for (const el of layout.pageElements ?? []) {
      if (el.shape?.placeholder?.type) {
        placeholders.push({
          objectId: el.objectId,
          type: el.shape.placeholder.type,
          index: el.shape.placeholder.index ?? 0,
        });
      }
    }
    const meta: LayoutMeta = {
      objectId: layout.objectId,
      name: layout.layoutProperties?.name ?? layout.objectId,
      displayName: layout.layoutProperties?.displayName ?? layout.layoutProperties?.name ?? layout.objectId,
      placeholders,
    };
    layouts.push(meta);
    layoutById.set(meta.objectId, meta);
  }

  const masterBgById = new Map<string, string | null>();
  for (const master of presentation.masters ?? []) {
    const scheme = schemesByMaster.get(master.objectId) ?? fallbackScheme;
    masterBgById.set(master.objectId, resolveSolidFill(master.pageProperties?.pageBackgroundFill, scheme));
  }

  const layoutBgById = new Map<string, string | null>();
  for (const layout of presentation.layouts ?? []) {
    const scheme = (layout.layoutProperties?.masterObjectId && schemesByMaster.get(layout.layoutProperties.masterObjectId)) || fallbackScheme;
    layoutBgById.set(layout.objectId, resolveSolidFill(layout.pageProperties?.pageBackgroundFill, scheme));
  }

  const templates = placeholderTemplates([...(presentation.masters ?? []), ...(presentation.layouts ?? [])]);
  const pageHashes = new Map(
    [...(presentation.masters ?? []), ...(presentation.layouts ?? [])].map((page) => [page.objectId, hashOf(drawnJson(page))]),
  );

  const slides: SlideSnapshot[] = (presentation.slides ?? []).map((slide) => {
    const masterId = slide.slideProperties?.masterObjectId;
    const layoutId = slide.slideProperties?.layoutObjectId;
    const scheme = (masterId && schemesByMaster.get(masterId)) || fallbackScheme;
    const elements: SlideElement[] = [];
    convertElements(slide.pageElements, IDENTITY_MATRIX, { scheme, templates }, elements);
    const contentHash = hashOf(
      [drawnJson(slideWithoutNotes(slide)), layoutId && pageHashes.get(layoutId), masterId && pageHashes.get(masterId)].join("\0"),
    );

    const background =
      resolveSolidFill(slide.pageProperties?.pageBackgroundFill, scheme) ??
      (layoutId ? layoutBgById.get(layoutId) ?? null : null) ??
      (masterId ? masterBgById.get(masterId) ?? null : null);

    const notesPage = slide.slideProperties?.notesPage;
    const speakerNotesObjectId = notesPage?.notesProperties?.speakerNotesObjectId;
    let speakerNotes = "";
    if (speakerNotesObjectId && notesPage?.pageElements) {
      const notesShape = notesPage.pageElements.find((el) => el.objectId === speakerNotesObjectId)?.shape;
      speakerNotes = extractPlainText(notesShape?.text);
    }

    return {
      objectId: slide.objectId,
      contentHash,
      ...(layoutId ? { layoutObjectId: layoutId } : {}),
      ...(layoutId && layoutById.get(layoutId) ? { layoutName: layoutById.get(layoutId)!.displayName } : {}),
      ...(slide.slideProperties?.isSkipped ? { skipped: true } : {}),
      ...(background ? { background } : {}),
      elements,
      ...(speakerNotesObjectId ? { speakerNotesObjectId } : {}),
      speakerNotes,
    };
  });

  const comments = commentsOf(commentsResponse);

  return {
    title: presentation.title || "Untitled presentation",
    revisionId: presentation.revisionId ?? null,
    account,
    pulledAt,
    pageSize,
    layouts,
    slides,
    ...(comments.length > 0 ? { comments } : {}),
  };
}
