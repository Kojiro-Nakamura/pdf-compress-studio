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
        optimizationHint: "パスワードで保護されています — 解除後に解析・処理できます",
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

const CJK_CHAR_RE = /[\u3000-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;
const PURE_PAGE_NUM_RE = /^[-–—・\s]*(?:p\.?|page\s*|ページ\s*)?\d+(?:\s*[/／]\s*\d+)?[-–—・\s]*(?:ページ|頁)?$/i;

function truncateBookmarkTitle(text, maxLen = 50) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function normalizeForHeaderCheck(text) {
  return String(text || "")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function groupTextItemsIntoLines(items, viewport) {
  const mapped = [];
  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const raw = item.str;
    if (!raw.trim()) continue;
    const t = item.transform || [10, 0, 0, 10, 0, 0];
    const fontSize = Math.max(1, Math.hypot(t[0], t[1]) || item.height || 10);
    const [vx, vy] = viewport.convertToViewportPoint(t[4], t[5]);
    const width = Math.max(0, Number(item.width) || 0);
    mapped.push({ str: raw, vx, vy, width, fontSize });
  }

  if (mapped.length === 0) return [];

  mapped.sort((a, b) => (Math.abs(a.vy - b.vy) <= 3 ? a.vx - b.vx : a.vy - b.vy));

  const groups = [];
  for (const cur of mapped) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(cur.vy - last.vy) <= Math.max(4, Math.min(cur.fontSize, last.maxFontSize) * 0.6)) {
      last.items.push(cur);
      last.maxFontSize = Math.max(last.maxFontSize, cur.fontSize);
      last.vy = (last.vy * (last.items.length - 1) + cur.vy) / last.items.length;
    } else {
      groups.push({ vy: cur.vy, maxFontSize: cur.fontSize, items: [cur] });
    }
  }

  const lines = [];
  for (const g of groups) {
    g.items.sort((a, b) => a.vx - b.vx);
    let text = "";
    let prevRight = null;
    let prevChar = "";
    for (const part of g.items) {
      const piece = part.str;
      if (text && prevRight !== null) {
        const gap = part.vx - prevRight;
        const firstChar = piece.trimStart()[0] || "";
        const bothCjk = CJK_CHAR_RE.test(prevChar) && CJK_CHAR_RE.test(firstChar);
        const alreadySpaced = /\s$/.test(text) || /^\s/.test(piece);
        if (!alreadySpaced && ((bothCjk && gap > part.fontSize * 0.55) || (!bothCjk && gap > part.fontSize * 0.18))) {
          text += " ";
        }
      }
      text += piece;
      prevRight = part.vx + part.width;
      const trimmedEnd = text.trimEnd();
      prevChar = trimmedEnd[trimmedEnd.length - 1] || "";
    }
    const cleanText = text.replace(/\s+/g, " ").trim();
    if (!cleanText) continue;
    lines.push({
      text: cleanText,
      yRatio: Math.max(0, Math.min(1, g.vy / Math.max(viewport.height, 1))),
      fontSize: Math.round(g.maxFontSize * 10) / 10,
    });
  }

  return lines;
}

function pickTitleAndCandidates(lines, pageNumber, repeatedHeaders) {
  if (!lines.length) {
    return {
      suggestedTitle: `ページ ${pageNumber}`,
      candidates: [],
    };
  }

  const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
  const medianSize = sizes[Math.floor(sizes.length / 2)] || 10;

  const scored = lines.map((line, index) => {
    const t = line.text;
    const isPageNum = PURE_PAGE_NUM_RE.test(t);
    const isRepeatedHeader = line.yRatio <= 0.16 && repeatedHeaders.has(normalizeForHeaderCheck(t));
    const isFooter = line.yRatio > 0.88;
    const isVeryShort = t.length <= 1;
    const isTooLong = t.length > 90;

    let score = 0;

    // Strong vertical preference toward upper heading area
    if (line.yRatio >= 0.03 && line.yRatio <= 0.38) {
      score += 42;
    } else if (line.yRatio <= 0.55) {
      score += 24;
    } else if (line.yRatio < 0.03) {
      score += 12;
    } else if (!isFooter) {
      score += 6;
    }

    // Prefer larger heading typography
    const sizeRatio = line.fontSize / Math.max(medianSize, 1);
    if (sizeRatio >= 1.6) score += 38;
    else if (sizeRatio >= 1.25) score += 26;
    else if (sizeRatio >= 1.08) score += 12;

    // Slight boost for earlier reading position
    score += Math.max(0, 12 - index * 1.5);

    // Ideal heading length
    if (t.length >= 3 && t.length <= 42) score += 10;
    if (isTooLong) score -= 18;
    if (isVeryShort) score -= 40;
    if (isPageNum) score -= 80;
    if (isFooter) score -= 45;
    if (isRepeatedHeader) score -= 50;

    return { line, score, index, isPageNum, isFooter, isRepeatedHeader };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const best = scored.find((s) => !s.isPageNum && s.line.text.length >= 2) || scored[0];
  const suggestedTitle = best ? truncateBookmarkTitle(best.line.text, 50) : `ページ ${pageNumber}`;

  // Build up to 5 distinct candidate chips (preferring non-footer/non-page-num lines)
  const candidates = [];
  const seen = new Set();
  for (const s of scored) {
    if (s.isPageNum || s.isFooter || s.line.text.length < 2) continue;
    const candidate = truncateBookmarkTitle(s.line.text, 50);
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    candidates.push(candidate);
    if (candidates.length >= 5) break;
  }

  return { suggestedTitle, candidates };
}

async function resolveOutlineItems(pdf, outlineItems, level, acc) {
  if (!Array.isArray(outlineItems) || level > 2) return;
  for (const item of outlineItems) {
    const title = String(item?.title || "").replace(/\s+/g, " ").trim();
    let pageIndex = -1;
    try {
      let dest = item?.dest;
      if (typeof dest === "string") {
        dest = await pdf.getDestination(dest);
      }
      if (Array.isArray(dest) && dest[0]) {
        pageIndex = await pdf.getPageIndex(dest[0]);
      }
    } catch {
      pageIndex = -1;
    }

    if (title && pageIndex >= 0 && pageIndex < pdf.numPages) {
      acc.push({ title: truncateBookmarkTitle(title, 80), pageIndex, level });
    }
    if (Array.isArray(item?.items) && item.items.length > 0 && level < 2) {
      await resolveOutlineItems(pdf, item.items, level + 1, acc);
    }
  }
}

export async function extractPagesAndOutlines(uint8Array, password = undefined) {
  const cfg = getPdfJsConfig();
  const loadingTask = pdfjsLib.getDocument({
    data: uint8Array.slice(),
    password: password || undefined,
    isEvalSupported: false,
    ...cfg,
  });

  const pdf = await loadingTask.promise;
  try {
    const totalPages = pdf.numPages || 1;
    const rawPages = [];

    for (let p = 1; p <= totalPages; p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      let lines = [];
      try {
        const textContent = await page.getTextContent();
        lines = groupTextItemsIntoLines(textContent.items || [], viewport);
      } catch {
        lines = [];
      }
      rawPages.push({ pageNumber: p, lines });
    }

    // Detect repeated running headers across multi-page documents
    const repeatedHeaders = new Set();
    if (totalPages >= 3) {
      const counts = new Map();
      for (const pg of rawPages) {
        const seenOnPage = new Set();
        for (const line of pg.lines) {
          if (line.yRatio > 0.16) continue;
          const key = normalizeForHeaderCheck(line.text);
          if (!key || seenOnPage.has(key)) continue;
          seenOnPage.add(key);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
      }
      const threshold = Math.max(2, Math.ceil(totalPages * 0.6));
      for (const [key, count] of counts.entries()) {
        if (count >= threshold) repeatedHeaders.add(key);
      }
    }

    const pages = rawPages.map((pg) => {
      const { suggestedTitle, candidates } = pickTitleAndCandidates(pg.lines, pg.pageNumber, repeatedHeaders);
      return {
        pageNumber: pg.pageNumber,
        suggestedTitle,
        candidates,
        lines: pg.lines,
        fullText: pg.lines.map((l) => l.text).join("\n"),
      };
    });

    const existingBookmarks = [];
    try {
      const outline = await pdf.getOutline();
      if (outline && outline.length > 0) {
        await resolveOutlineItems(pdf, outline, 1, existingBookmarks);
      }
    } catch {
      // Ignore malformed outline metadata
    }

    return { pages, existingBookmarks };
  } finally {
    await pdf.cleanup();
  }
}
