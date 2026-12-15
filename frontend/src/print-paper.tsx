/// <reference types="vite/client" />
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MathRendererContext } from "./components";
import MathContent from "./math";
import { PdfPaper } from "./pdf-paper";
import type { Paper, PdfMode } from "./pdf-export";
import styles from "./pdf-paper.css?inline";

function fitContent(doc: Document) {
  // Measure each group at its natural width before changing any column widths.
  const columns = new Map<HTMLElement, number>();
  for (const list of doc.querySelectorAll<HTMLElement>(".choices")) {
    const widest = Math.max(
      ...Array.from(list.children, (child) => child.scrollWidth),
    );
    const count = list.childElementCount;
    const fits = (n: number) => n * (widest + 14) <= list.clientWidth;
    columns.set(list, fits(count) ? count : fits(2) ? 2 : 1);
  }
  for (const [list, cols] of columns) {
    list.style.gridTemplateColumns = `repeat(${cols}, minmax(0,1fr))`;
  }
  for (const math of doc.querySelectorAll<HTMLElement>(".katex")) {
    const container = math.closest(".blocks, td, .solution");
    const width = Math.max(math.scrollWidth, math.getBoundingClientRect().width);
    if (container && width > container.clientWidth) {
      const size = parseFloat(getComputedStyle(math).fontSize);
      math.style.fontSize = `${size * container.clientWidth / width}px`;
    }
  }
}

export async function printPaper(paper: Paper, mode: PdfMode) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;left:-300mm;top:0;width:180mm;height:265mm;border:0";
  document.body.append(frame);
  const win = frame.contentWindow!;
  const doc = win.document;
  const root = createRoot(doc.body);
  function cleanup() {
    root.unmount();
    frame.remove();
  }
  try {
    doc.documentElement.lang = "vi";
    doc.title = paper.title;
    const style = doc.createElement("style");
    style.textContent = styles;
    doc.head.append(style);
    flushSync(() =>
      root.render(
        <MathRendererContext.Provider value={MathContent}>
          <PdfPaper paper={paper} mode={mode} />
        </MathRendererContext.Provider>,
      ),
    );
    const images = Array.from(doc.images);
    for (const img of images) img.loading = "eager";
    try {
      await Promise.all(images.map((img) => img.decode()));
    } catch {
      throw new Error(
        "Không tải được ảnh trong đề. Hãy kiểm tra ảnh và thử lại.",
      );
    }
    // Trigger layout before waiting for the KaTeX fonts used by this paper.
    doc.body.getBoundingClientRect();
    await doc.fonts.ready;
    fitContent(doc);
    win.addEventListener("afterprint", cleanup, { once: true });
    win.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
