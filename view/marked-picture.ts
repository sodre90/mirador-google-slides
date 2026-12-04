import type { Bounds, PageSize } from "../shared/document.ts";

export const MARK_COLOUR = "#db2777";

interface NumberedBox {
  number: string;
  box: Bounds;
}

/** Google's picture of a slide with the marks drawn on as numbered boxes, as the user saw them, for the agent. */
export async function markedPicture(picturePath: string, pageSize: PageSize, marks: NumberedBox[]): Promise<Blob> {
  const picture = await createImageBitmap(await window.mirador.readFile(picturePath));
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("This browser can't draw the marks on the slide's picture.");
  pen.drawImage(picture, 0, 0);
  picture.close();

  const pixelsPerPt = canvas.width / pageSize.widthPt;
  const line = Math.max(3, canvas.width / 320);
  const badge = Math.max(18, canvas.width / 40);
  for (const { number, box } of marks) {
    const x = box.x * pixelsPerPt;
    const y = box.y * pixelsPerPt;
    const w = box.w * pixelsPerPt;
    const h = box.h * pixelsPerPt;
    pen.lineWidth = line + 4;
    pen.strokeStyle = "rgba(0, 0, 0, 0.55)";
    pen.strokeRect(x, y, w, h);
    pen.lineWidth = line + 2;
    pen.strokeStyle = "#ffffff";
    pen.strokeRect(x, y, w, h);
    pen.lineWidth = line;
    pen.strokeStyle = MARK_COLOUR;
    pen.strokeRect(x, y, w, h);

    pen.font = `bold ${Math.round(badge * 0.7)}px Arial, sans-serif`;
    const badgeWidth = Math.max(badge, pen.measureText(number).width + badge * 0.5);
    const badgeX = Math.min(Math.max(0, x - line / 2), canvas.width - badgeWidth);
    const badgeY = Math.min(Math.max(0, y - line / 2), canvas.height - badge);
    pen.fillStyle = MARK_COLOUR;
    pen.fillRect(badgeX, badgeY, badgeWidth, badge);
    pen.lineWidth = 2;
    pen.strokeStyle = "#ffffff";
    pen.strokeRect(badgeX, badgeY, badgeWidth, badge);
    pen.fillStyle = "#ffffff";
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillText(number, badgeX + badgeWidth / 2, badgeY + badge / 2 + 1);
  }

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The marked picture couldn't be made."))), "image/png"),
  );
}
