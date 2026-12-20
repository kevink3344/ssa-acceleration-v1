// Minimal ambient types for the PDF.js build we import dynamically.
declare module "pdfjs-dist/build/pdf.mjs" {
  export const GlobalWorkerOptions: { workerSrc: string };
  export function getDocument(src: { data: ArrayBuffer }): { promise: Promise<PdfDocument> };
  export interface PdfDocument {
    numPages: number;
    getPage(page: number): Promise<PdfPage>;
    destroy(): Promise<void>;
  }
  export interface PdfPage {
    getViewport(args: { scale: number }): { width: number; height: number };
    render(args: Record<string, unknown>): { promise: Promise<void>; cancel(): void };
  }
}
