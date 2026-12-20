import { PDFDocument, PDFHexString, PDFName, PDFNumber, StandardFonts, degrees, rgb } from "pdf-lib";

function parseHexColor(hex) {
  const clean = String(hex || "#1a1918").replace("#", "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return rgb(0.1, 0.098, 0.094);
  }
  const n = parseInt(full, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/**
 * Write a 2-level ISO 32000-1 compliant /Outlines bookmark tree with UTF-16BE Japanese support.
 */
export function applyBookmarksToDoc(pdfDoc, bookmarks) {
  const pages = pdfDoc.getPages();
  if (!pages.length || !Array.isArray(bookmarks) || bookmarks.length === 0) {
    return 0;
  }

  const valid = [];
  for (const raw of bookmarks) {
    const title = String(raw?.title || "").replace(/\s+/g, " ").trim();
    const pageIndex = Number(raw?.pageIndex);
    if (!title || !Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pages.length) {
      continue;
    }
    const level = raw?.level === 2 ? 2 : 1;
    valid.push({ title, pageIndex, level });
  }

  if (valid.length === 0) return 0;

  // Build 2-level hierarchy; promote orphan level-2 entries to root level
  const roots = [];
  for (const item of valid) {
    if (item.level === 2 && roots.length > 0) {
      roots[roots.length - 1].children.push({ ...item, children: [] });
    } else {
      roots.push({ ...item, level: 1, children: [] });
    }
  }

  const ctx = pdfDoc.context;
  const outlinesDict = ctx.obj({
    Type: PDFName.of("Outlines"),
  });
  const outlinesRef = ctx.register(outlinesDict);

  function createItemNode(item, parentRef) {
    const page = pages[item.pageIndex];
    const box = page.getCropBox() || page.getMediaBox();
    const topY = Math.round(box.y + box.height);
    const dest = ctx.obj([page.ref, PDFName.of("FitH"), PDFNumber.of(topY)]);
    const dict = ctx.obj({
      Title: PDFHexString.fromText(item.title),
      Parent: parentRef,
      Dest: dest,
    });
    const ref = ctx.register(dict);
    return { item, dict, ref };
  }

  let totalVisibleCount = 0;
  const rootNodes = roots.map((r) => createItemNode(r, outlinesRef));

  for (let i = 0; i < rootNodes.length; i++) {
    const node = rootNodes[i];
    totalVisibleCount += 1;
    if (i > 0) node.dict.set(PDFName.of("Prev"), rootNodes[i - 1].ref);
    if (i < rootNodes.length - 1) node.dict.set(PDFName.of("Next"), rootNodes[i + 1].ref);

    if (node.item.children.length > 0) {
      const childNodes = node.item.children.map((c) => createItemNode(c, node.ref));
      for (let j = 0; j < childNodes.length; j++) {
        const cNode = childNodes[j];
        if (j > 0) cNode.dict.set(PDFName.of("Prev"), childNodes[j - 1].ref);
        if (j < childNodes.length - 1) cNode.dict.set(PDFName.of("Next"), childNodes[j + 1].ref);
      }
      node.dict.set(PDFName.of("First"), childNodes[0].ref);
      node.dict.set(PDFName.of("Last"), childNodes[childNodes.length - 1].ref);
      node.dict.set(PDFName.of("Count"), PDFNumber.of(childNodes.length));
      totalVisibleCount += childNodes.length;
    }
  }

  outlinesDict.set(PDFName.of("First"), rootNodes[0].ref);
  outlinesDict.set(PDFName.of("Last"), rootNodes[rootNodes.length - 1].ref);
  outlinesDict.set(PDFName.of("Count"), PDFNumber.of(totalVisibleCount));
  pdfDoc.catalog.set(PDFName.of("Outlines"), outlinesRef);
  return totalVisibleCount;
}

export function applyPageModeToDoc(pdfDoc, openMode) {
  if (openMode === "UseOutlines") {
    pdfDoc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
    return "UseOutlines";
  }
  if (openMode === "UseNone") {
    pdfDoc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseNone"));
    return "UseNone";
  }
  return null;
}

function mapVisualToPageCoords(box, angle, vx, vy) {
  switch (angle) {
    case 90:
      return { x: box.x + box.width - vy, y: box.y + vx, rot: 90 };
    case 180:
      return { x: box.x + box.width - vx, y: box.y + box.height - vy, rot: 180 };
    case 270:
      return { x: box.x + vy, y: box.y + box.height - vx, rot: 270 };
    default:
      return { x: box.x + vx, y: box.y + vy, rot: 0 };
  }
}

async function renderUnicodeLabelPng(label, fontSize, colorHex, backgroundBox) {
  if (typeof document === "undefined") {
    throw new Error("日本語ページ番号の描画にはブラウザ環境が必要です。");
  }
  const scale = 4;
  const fontSpec = `600 ${fontSize * scale}px "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif`;
  const padX = backgroundBox ? 6 * scale : 2 * scale;
  const padY = backgroundBox ? 2.8 * scale : 1.5 * scale;

  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  mctx.font = fontSpec;
  const metrics = mctx.measureText(label);
  const textW = Math.ceil(metrics.width);
  const textH = Math.ceil(fontSize * scale * 1.25);

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, textW + padX * 2);
  canvas.height = Math.max(2, textH + padY * 2);
  const ctx = canvas.getContext("2d");

  if (backgroundBox) {
    const r = Math.min(canvas.height / 2, 4 * scale);
    ctx.fillStyle = "rgba(255, 255, 255, 0.90)";
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(canvas.width - r, 0);
    ctx.quadraticCurveTo(canvas.width, 0, canvas.width, r);
    ctx.lineTo(canvas.width, canvas.height - r);
    ctx.quadraticCurveTo(canvas.width, canvas.height, canvas.width - r, canvas.height);
    ctx.lineTo(r, canvas.height);
    ctx.quadraticCurveTo(0, canvas.height, 0, canvas.height - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.fill();
  }

  ctx.font = fontSpec;
  ctx.fillStyle = colorHex || "#1a1918";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, canvas.width / 2, canvas.height / 2 + scale * 0.4);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  const pngBytes = new Uint8Array(await blob.arrayBuffer());
  return { pngBytes, widthPt: canvas.width / scale, heightPt: canvas.height / scale };
}

export async function applyPageNumbersToDoc(pdfDoc, config) {
  if (!config || !config.enabled) return 0;

  const pages = pdfDoc.getPages();
  if (!pages.length) return 0;

  const format = String(config.format || "{n}").trim() || "{n}";
  const position = config.position || "bottom-center";
  const skipFirst = Boolean(config.skipFirstPage);
  const startFromPage = Math.max(skipFirst ? 2 : 1, Math.floor(Number(config.startFromPage) || 1));
  const startNumber = Math.max(0, Math.floor(Number(config.startNumber ?? 1)));
  const fontSize = Math.max(6, Math.min(36, Number(config.fontSize) || 10));
  const colorHex = String(config.colorHex || "#1a1918");
  const colorRgb = parseHexColor(colorHex);
  const backgroundBox = Boolean(config.backgroundBox);
  const marginX = Math.max(4, Math.min(120, Number(config.marginX) || 28));
  const marginY = Math.max(4, Math.min(120, Number(config.marginY) || 22));

  if (startFromPage > pages.length) return 0;

  const totalDisplay = startNumber + (pages.length - startFromPage);
  const asciiFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  let stamped = 0;

  for (let idx = startFromPage - 1; idx < pages.length; idx++) {
    const page = pages[idx];
    const n = startNumber + (idx + 1 - startFromPage);
    const label = format.replaceAll("{n}", String(n)).replaceAll("{total}", String(totalDisplay));
    if (!label) continue;

    const box = page.getCropBox() || page.getMediaBox();
    const angle = ((page.getRotation().angle % 360) + 360) % 360;
    const isRotatedSideways = angle === 90 || angle === 270;
    const visualW = isRotatedSideways ? box.height : box.width;
    const visualH = isRotatedSideways ? box.width : box.height;

    const isAscii = /^[\x20-\x7E]*$/.test(label);

    if (isAscii) {
      const textW = asciiFont.widthOfTextAtSize(label, fontSize);
      const textH = asciiFont.heightAtSize(fontSize, { descender: false });
      const padX = backgroundBox ? 6 : 0;
      const padY = backgroundBox ? 3 : 0;
      const pillW = textW + padX * 2;
      const pillH = textH + padY * 2;

      let vx;
      if (position.endsWith("left")) {
        vx = marginX + padX;
      } else if (position.endsWith("right")) {
        vx = visualW - marginX - textW - padX;
      } else {
        vx = (visualW - textW) / 2;
      }

      let vy;
      if (position.startsWith("top")) {
        vy = visualH - marginY - textH - padY;
      } else {
        vy = marginY + padY;
      }

      if (backgroundBox) {
        const bgPos = mapVisualToPageCoords(box, angle, vx - padX, vy - padY);
        page.drawRectangle({
          x: bgPos.x,
          y: bgPos.y,
          width: pillW,
          height: pillH,
          color: rgb(1, 1, 1),
          opacity: 0.9,
          rotate: degrees(bgPos.rot),
        });
      }

      const txtPos = mapVisualToPageCoords(box, angle, vx, vy);
      page.drawText(label, {
        x: txtPos.x,
        y: txtPos.y,
        size: fontSize,
        font: asciiFont,
        color: colorRgb,
        rotate: degrees(txtPos.rot),
      });
    } else {
      const { pngBytes, widthPt, heightPt } = await renderUnicodeLabelPng(label, fontSize, colorHex, backgroundBox);
      const img = await pdfDoc.embedPng(pngBytes);

      let vx;
      if (position.endsWith("left")) {
        vx = marginX;
      } else if (position.endsWith("right")) {
        vx = visualW - marginX - widthPt;
      } else {
        vx = (visualW - widthPt) / 2;
      }

      let vy;
      if (position.startsWith("top")) {
        vy = visualH - marginY - heightPt;
      } else {
        vy = marginY;
      }

      const pos = mapVisualToPageCoords(box, angle, vx, vy);
      page.drawImage(img, {
        x: pos.x,
        y: pos.y,
        width: widthPt,
        height: heightPt,
        rotate: degrees(pos.rot),
      });
    }

    stamped += 1;
  }

  return stamped;
}

export async function enhancePdfBytes(
  pdfBytes,
  { bookmarks = null, pageNumbers = null, openMode = "keep", useObjectStreams = true } = {}
) {
  const pdfDoc = await PDFDocument.load(pdfBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const appliedPageNumbers = pageNumbers?.enabled ? await applyPageNumbersToDoc(pdfDoc, pageNumbers) : 0;
  const appliedBookmarksCount = bookmarks && bookmarks.length > 0 ? applyBookmarksToDoc(pdfDoc, bookmarks) : 0;
  const appliedOpenMode = applyPageModeToDoc(pdfDoc, openMode);

  const saved = await pdfDoc.save({ useObjectStreams, addDefaultPage: false });
  return {
    bytes: new Uint8Array(saved),
    appliedBookmarksCount,
    appliedPageNumbers,
    appliedOpenMode,
  };
}
