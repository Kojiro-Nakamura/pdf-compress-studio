import * as pdfjsLib from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker";

let configured = false;

function getPdfJsConfig() {
  const baseUrl = new URL("./", window.location.href).href;
  if (!configured) {
    pdfjsLib.GlobalWorkerOptions.workerPort = new PdfWorker();
    configured = true;
  }
  return {
    cMapUrl: `${baseUrl}vendor/pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${baseUrl}vendor/pdfjs/standard_fonts/`,
  };
}

function formatPageSizeLabel(widthPt, heightPt) {
  if (!widthPt || !heightPt) return "不明";
  const wMm = (widthPt * 25.4) / 72;
  const hMm = (heightPt * 25.4) / 72;
  const [shortMm, longMm] = [wMm, hMm].sort((a, b) => a - b);
  const orientation = wMm > hMm * 1.02 ? "横" : hMm > wMm * 1.02 ? "縦" : "正方形";

  const papers = [
    ["A3", 297, 420],
    ["A4", 210, 297],
    ["A5", 148, 210],
    ["B4", 257, 364],
    ["B5", 182, 257],
    ["Letter", 215.9, 279.4],
    ["Legal", 215.9, 355.6],
  ];
  for (const [name, sRef, lRef] of papers) {
    if (Math.abs(shortMm - sRef) <= 4 && Math.abs(longMm - lRef) <= 4) {
      return `${name} ${orientation}`;
    }
  }

  const ratio = wMm / hMm;
  if (Math.abs(ratio - 16 / 9) <= 0.04) return "16:9 スライド";
  if (Math.abs(ratio - 4 / 3) <= 0.04) return "4:3 スライド";
  return `${Math.round(wMm)} × ${Math.round(hMm)} mm`;
}

function buildHint(size, imageCount, pages) {
  if (imageCount >= 3 && size >= 500 * 1024) {
    return `埋め込み画像 ${imageCount} 点・${pages} ページを検出 — 大幅な圧縮が期待できます`;
  }
  if (imageCount > 0) {
    return `埋め込み画像 ${imageCount} 点を検出 — 画像再圧縮と構造最適化が有効です`;
  }
  if (size < 40 * 1024) {
    return "すでに軽量な文書です — 構造最適化で安全にチェックします";
  }
  if (pages >= 10) {
    return `全 ${pages} ページ — フォントサブセット化とストリーム圧縮が有効です`;
  }
  return "ストリーム再圧縮・不要リソース削除による最適化が可能です";
}

export function isPdfHeaderValid(bytes) {
  const limit = Math.min(bytes.byteLength, 1024);
  const decoder = new TextDecoder("latin1");
  const head = decoder.decode(bytes.subarray(0, limit));
  return head.includes("%PDF-");
}

export async function inspectPdfBytes(uint8Array, password = undefined) {
  const cfg = getPdfJsConfig();
  const loadingTask = pdfjsLib.getDocument({
    data: uint8Array.slice(),
    password: password || undefined,
    isEvalSupported: false,
    ...cfg,
  });

  let pdf;
  try {
    pdf = await loadingTask.promise;
  } catch (err) {
    if (err?.name === "PasswordException") {
      return {
        size: uint8Array.byteLength,
        pages: 0,
        pageSizeLabel: "保護済み",
        imageCount: 0,
        encrypted: true,
        needsPassword: true,
        thumbnailUrl: null,
        optimizationHint: "パスワードで保護されています — 解除後に解析・圧縮できます",
      };
    }
    throw err;
  }

  try {
    const pages = pdf.numPages || 1;
    const firstPage = await pdf.getPage(1);
    const baseVp = firstPage.getViewport({ scale: 1 });
    const pageSizeLabel = formatPageSizeLabel(baseVp.width, baseVp.height);

    // Count embedded image draw ops across up to first 10 pages
    let imageCount = 0;
    const maxScanPages = Math.min(pages, 10);
    const imgOps = new Set([
      pdfjsLib.OPS.paintImageXObject,
      pdfjsLib.OPS.paintInlineImageXObject,
      pdfjsLib.OPS.paintImageXObjectRepeat,
    ].filter((v) => typeof v === "number"));

    for (let p = 1; p <= maxScanPages; p++) {
      try {
        const pg = p === 1 ? firstPage : await pdf.getPage(p);
        const opList = await pg.getOperatorList();
        for (const fn of opList.fnArray) {
          if (imgOps.has(fn)) imageCount++;
        }
      } catch {
        // Ignore op inspection failure on quirky pages
      }
    }

    // Render page-1 thumbnail onto canvas
    let thumbnailUrl = null;
    try {
      const thumbScale = Math.min(1.5, 360 / Math.max(baseVp.width, 1));
      const vp = firstPage.getViewport({ scale: thumbScale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await firstPage.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (blob) {
        thumbnailUrl = URL.createObjectURL(blob);
      }
    } catch {
      thumbnailUrl = null;
    }

    return {
      size: uint8Array.byteLength,
      pages,
      pageSizeLabel,
      imageCount,
      encrypted: Boolean(password),
      needsPassword: false,
      thumbnailUrl,
      optimizationHint: buildHint(uint8Array.byteLength, imageCount, pages),
    };
  } finally {
    await pdf.cleanup();
  }
}

export async function renderPageToDataUrl(uint8Array, pageNum, dpi = 150, password = undefined) {
  const cfg = getPdfJsConfig();
  const loadingTask = pdfjsLib.getDocument({
    data: uint8Array.slice(),
    password: password || undefined,
    isEvalSupported: false,
    ...cfg,
  });

  const pdf = await loadingTask.promise;
  try {
    const safePage = Math.max(1, Math.min(pdf.numPages, pageNum));
    const page = await pdf.getPage(safePage);
    const scale = dpi / 72;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    return canvas.toDataURL("image/png");
  } finally {
    await pdf.cleanup();
  }
}
