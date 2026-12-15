/**
 * Minimal, dependency-free PDF writer.
 *
 * Produces a valid PDF 1.4 document with built-in Helvetica text, lines and
 * rectangles — enough for the landscape submissions grid and the one-page
 * record sheet. No external packages, so it works in the App Service runtime
 * without adding a native dependency.
 */

export interface PdfPage {
  width: number;
  height: number;
  content: string[];
}

const FONT_REGULAR = 0;
const FONT_BOLD = 1;

/** PDF string literal; escapes special characters and non-ASCII bytes. */
function pdfString(text: string): string {
  const ascii = text.replace(/[^\x20-\x7E]/g, "?");
  return `(${ascii.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")})`;
}

/** Approximate Helvetica text width in points (used to truncate cells). */
export function textWidth(text: string, size: number): number {
  return text.length * size * 0.5;
}

export function truncate(text: string, maxWidth: number, size: number): string {
  if (textWidth(text, size) <= maxWidth) return text;
  const maxChars = Math.max(1, Math.floor(maxWidth / (size * 0.5)) - 1);
  return text.slice(0, maxChars) + "…";
}

export class PdfBuilder {
  private pages: PdfPage[] = [];

  addPage(width: number, height: number): PdfPage {
    const page: PdfPage = { width, height, content: [] };
    this.pages.push(page);
    return page;
  }

  /** Draws text at (x, y) where y is measured from the top of the page. */
  text(page: PdfPage, x: number, y: number, text: string, size = 9, bold = false, color = "0 0 0 rg"): void {
    page.content.push(
      `BT /F${bold ? FONT_BOLD : FONT_REGULAR} ${size} Tf ${color} 1 0 0 1 ${x.toFixed(2)} ${(page.height - y).toFixed(2)} Tm ${pdfString(text)} Tj ET`
    );
  }

  line(page: PdfPage, x1: number, y1: number, x2: number, y2: number, width = 0.5, color = "0.75 0.8 0.86 RG"): void {
    page.content.push(
      `${color} ${width} w ${x1.toFixed(2)} ${(page.height - y1).toFixed(2)} m ${x2.toFixed(2)} ${(page.height - y2).toFixed(2)} l S`
    );
  }

  rect(page: PdfPage, x: number, y: number, w: number, h: number, color = "0.96 0.97 0.98 rg"): void {
    page.content.push(`${color} ${x.toFixed(2)} ${(page.height - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  toBuffer(): Buffer {
    const pageObjectIds: number[] = [];

    // Reserve object ids: 1 catalog, 2 pages, 3 font regular, 4 font bold,
    // then pairs of (page, content stream) for each page.
    let nextId = 5;
    for (let i = 0; i < this.pages.length; i++) {
      pageObjectIds.push(nextId);
      nextId += 2;
    }

    const contentStreams: Array<{ id: number; body: string }> = [];
    const pageObjects: string[] = [];
    this.pages.forEach((page, index) => {
      const pageId = pageObjectIds[index]!;
      const contentId = pageId + 1;
      const stream = page.content.join("\n");
      contentStreams.push({ id: contentId, body: stream });
      pageObjects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] ` +
          `/Resources << /Font << /F0 3 0 R /F1 4 0 R >> >> /Contents ${contentId} 0 R >>`
      );
    });

    const parts: string[] = [];
    parts.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
    parts.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${this.pages.length} >>\nendobj\n`);
    parts.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
    parts.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);
    pageObjectIds.forEach((id, index) => {
      parts.push(`${id} 0 obj\n${pageObjects[index]}\nendobj\n`);
      const stream = contentStreams[index]!;
      parts.push(`${stream.id} 0 obj\n<< /Length ${Buffer.byteLength(stream.body, "latin1")} >>\nstream\n${stream.body}\nendstream\nendobj\n`);
    });

    let output = "%PDF-1.4\n";
    const offsets: number[] = [0];
    for (const part of parts) {
      offsets.push(Buffer.byteLength(output, "latin1"));
      output += part;
    }
    const xrefOffset = Buffer.byteLength(output, "latin1");
    const count = parts.length + 1;
    output += `xref\n0 ${count}\n`;
    output += "0000000000 65535 f \n";
    for (let i = 1; i < count; i++) {
      output += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
    }
    output += `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    return Buffer.from(output, "latin1");
  }
}
