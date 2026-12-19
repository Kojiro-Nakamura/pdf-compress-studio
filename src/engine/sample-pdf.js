import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

let cachedSampleBytes = null;

function createSeededRandom(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function renderArtworkCanvas(width, height, seed, colors, titleJp, subtitleJp) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const rng = createSeededRandom(seed * 97 + 13);

  // Rich atmospheric gradient
  const grad = ctx.createLinearGradient(0, 0, width * 0.4, height);
  grad.addColorStop(0, colors[0]);
  grad.addColorStop(0.55, colors[1]);
  grad.addColorStop(1, colors[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Soft photographic bokeh shapes
  for (let i = 0; i < 90; i++) {
    const x = rng() * width;
    const y = rng() * height;
    const r = 30 + rng() * 170;
    const alpha = 0.08 + rng() * 0.16;
    ctx.fillStyle = `rgba(255, ${180 + Math.floor(rng() * 75)}, ${150 + Math.floor(rng() * 100)}, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Horizon ridge silhouette
  ctx.fillStyle = "rgba(18, 22, 30, 0.34)";
  ctx.beginPath();
  ctx.moveTo(0, height);
  for (let x = 0; x <= width; x += 32) {
    const y = height * 0.72 + Math.sin(x * 0.005 + seed) * (height * 0.08) + Math.cos(x * 0.013 + seed * 2) * (height * 0.03);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  // Subtle photographic grain so lossless PNG is realistically heavy (~1-1.5 MB per page)
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rng() - 0.5) * 18;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(imgData, 0, 0);

  // Crisp Japanese editorial typography overlay
  ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
  ctx.font = `700 ${Math.round(width * 0.018)}px "Plus Jakarta Sans", "Noto Sans JP", sans-serif`;
  ctx.fillText(`ANNUAL REPORT 2026  /  0${seed}`, width * 0.06, height * 0.14);

  ctx.fillStyle = "#ffffff";
  ctx.font = `800 ${Math.round(width * 0.056)}px "Noto Sans JP", "Hiragino Sans", sans-serif`;
  ctx.fillText(titleJp, width * 0.06, height * 0.27);

  ctx.fillStyle = "rgba(248, 246, 242, 0.92)";
  ctx.font = `500 ${Math.round(width * 0.025)}px "Noto Sans JP", "Hiragino Sans", sans-serif`;
  ctx.fillText(subtitleJp, width * 0.06, height * 0.36);

  return canvas;
}

function renderStampCanvas() {
  const size = 280;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#e5322d";
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size * 0.39, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = '800 68px "Plus Jakarta Sans", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("PDF", size / 2, size / 2 + 2);
  return canvas;
}

async function canvasToBytes(canvas, type = "image/png", quality = 1) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  return new Uint8Array(await blob.arrayBuffer());
}

export async function generateSamplePdfBytes() {
  if (cachedSampleBytes) {
    return cachedSampleBytes.slice();
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle("サンプル資料_年次レポート2026");
  pdfDoc.setAuthor("PDF圧縮スタジオ");
  pdfDoc.setSubject("Ghostscript WASM圧縮検証用サンプルPDF");

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const stampCanvas = renderStampCanvas();
  const stampPngBytes = await canvasToBytes(stampCanvas, "image/png");

  const pagesConfig = [
    {
      seed: 1,
      colors: ["#1a2744", "#c74230", "#f2a95e"],
      titleJp: "高解像度サンプル資料",
      subJp: "写真・図表・日本語タイポグラフィを含む検証用PDF",
      heading: "High-Resolution Asset Audit 2026",
      body: [
        "This 3-page sample brochure embeds large 1400x920 RGB visuals, vector charts,",
        "repeated stamp graphics, and selectable text to showcase Ghostscript WASM compression.",
        "Try Recommended (150 DPI) or Extreme (72 DPI) to see dramatic size reduction.",
      ],
      chart: true,
    },
    {
      seed: 2,
      colors: ["#133f39", "#349480", "#ddd6bd"],
      titleJp: "ブラウザ完結の最適化",
      subJp: "ファイルは端末外へ送信されず、Web Worker上で安全に処理",
      heading: "Section 02: Zero-Upload WebAssembly Pipeline",
      body: [
        "- Bicubic downsampling & JPEG recompression (-dPassThroughJPEGImages=false)",
        "- Duplicate image & resource deduplication (-dDetectDuplicateImages=true)",
        "- Font subsetting & crisp selectable vector text preservation",
        "- Binary search Target Size Mode (e.g. 500 KB / 1 MB)",
      ],
      chart: false,
    },
    {
      seed: 3,
      colors: ["#2a2522", "#ba5233", "#e5d1b3"],
      titleJp: "圧縮前後の画質比較",
      subJp: "スライダーと並列表示で、文字やグラデーションの品質を確認",
      heading: "Section 03: Visual Quality Review Checklist",
      body: [
        "1. Click 'Compare Quality' on the results view to open the split-curtain modal.",
        "2. Inspect gradients, fine lines, and text sharpness at 100% or 175% zoom.",
        "3. Toggle Grayscale inside Advanced Options for ultra-compact archival files.",
        "4. Already-optimized PDFs are kept untouched (never-larger guarantee).",
      ],
      chart: false,
    },
  ];

  for (let i = 0; i < pagesConfig.length; i++) {
    const cfg = pagesConfig[i];
    const page = pdfDoc.addPage([595, 842]);

    // White background
    page.drawRectangle({ x: 0, y: 0, width: 595, height: 842, color: rgb(1, 1, 1) });

    // Large PNG artwork (~1-1.5 MB uncompressed-equivalent RGB)
    const artCanvas = renderArtworkCanvas(1400, 920, cfg.seed, cfg.colors, cfg.titleJp, cfg.subJp);
    const artPngBytes = await canvasToBytes(artCanvas, "image/png");
    const artImage = await pdfDoc.embedPng(artPngBytes);
    page.drawImage(artImage, { x: 36, y: 392, width: 523, height: 344 });

    // Re-embed stamp separately per page so Ghostscript duplicate detection gets exercised
    const stampImage = await pdfDoc.embedPng(stampPngBytes);
    page.drawImage(stampImage, { x: 502, y: 758, width: 56, height: 56 });

    // Header text
    page.drawText("PDF Compression Studio - Sample Brochure", {
      x: 36,
      y: 786,
      size: 14,
      font: boldFont,
      color: rgb(0.1, 0.1, 0.09),
    });
    page.drawText(`Page ${i + 1} of 3  |  Client-Side Ghostscript WASM Demo`, {
      x: 36,
      y: 766,
      size: 9.5,
      font,
      color: rgb(0.4, 0.38, 0.35),
    });

    // Accent bar
    page.drawRectangle({
      x: 36,
      y: 358,
      width: 64,
      height: 5,
      color: i === 1 ? rgb(0.08, 0.5, 0.24) : rgb(0.898, 0.196, 0.176),
    });

    // Heading & selectable body
    page.drawText(cfg.heading, {
      x: 36,
      y: 326,
      size: 18,
      font: boldFont,
      color: rgb(0.1, 0.1, 0.09),
    });

    cfg.body.forEach((line, idx) => {
      page.drawText(line, {
        x: 36,
        y: 294 - idx * 20,
        size: 10.5,
        font,
        color: rgb(0.28, 0.27, 0.25),
      });
    });

    if (cfg.chart) {
      // Clean vector bar chart illustrating file size reduction
      page.drawRectangle({ x: 36, y: 92, width: 523, height: 132, color: rgb(0.96, 0.95, 0.93) });
      const bars = [
        { x: 66, h: 96, color: rgb(0.15, 0.14, 0.13), label: "Original" },
        { x: 146, h: 32, color: rgb(0.39, 0.37, 0.35), label: "Less" },
        { x: 226, h: 16, color: rgb(0.08, 0.5, 0.24), label: "Recom." },
        { x: 306, h: 8, color: rgb(0.898, 0.196, 0.176), label: "Extreme" },
      ];
      bars.forEach((b) => {
        page.drawRectangle({ x: b.x, y: 118, width: 46, height: b.h, color: b.color });
        page.drawText(b.label, { x: b.x + 2, y: 102, size: 8.5, font, color: rgb(0.35, 0.33, 0.3) });
      });
      page.drawText("Vector chart stays razor-sharp", {
        x: 382,
        y: 170,
        size: 11,
        font: boldFont,
        color: rgb(0.1, 0.1, 0.09),
      });
      page.drawText("Images are recompressed cleanly.", {
        x: 382,
        y: 150,
        size: 9.5,
        font,
        color: rgb(0.35, 0.33, 0.3),
      });
    }

    page.drawText(`Page ${i + 1} / 3  |  Generated locally in browser via pdf-lib`, {
      x: 36,
      y: 42,
      size: 9,
      font,
      color: rgb(0.52, 0.5, 0.47),
    });
  }

  cachedSampleBytes = await pdfDoc.save({ useObjectStreams: false });
  return cachedSampleBytes.slice();
}
