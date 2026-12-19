import { initWGhostscript } from "@wasmedia/wghostscript";

let gsInstance = null;
let initPromise = null;

const PRESET_CONFIGS = {
  extreme: {
    dpi: 72,
    monoDpi: 150,
    jpegQuality: 45,
    threshold: 1.0,
    downsampleType: "Bicubic",
    grayscale: false,
    stripMetadata: true,
    linearize: true,
    compatibility: "1.5",
    colorStrategy: "sRGB",
  },
  recommended: {
    dpi: 150,
    monoDpi: 300,
    jpegQuality: 72,
    threshold: 1.1,
    downsampleType: "Bicubic",
    grayscale: false,
    stripMetadata: true,
    linearize: true,
    compatibility: "1.5",
    colorStrategy: "sRGB",
  },
  less: {
    dpi: 240,
    monoDpi: 300,
    jpegQuality: 88,
    threshold: 1.2,
    downsampleType: "Bicubic",
    grayscale: false,
    stripMetadata: false,
    linearize: true,
    compatibility: "1.5",
    colorStrategy: "LeaveColorUnchanged",
  },
};

const TARGET_SIZE_LADDER = [
  [240, 88, false],
  [200, 82, false],
  [170, 76, false],
  [150, 70, false],
  [130, 64, false],
  [110, 56, false],
  [96, 48, false],
  [80, 40, false],
  [72, 32, false],
  [60, 26, false],
  [55, 22, true],
];

async function ensureGs() {
  if (gsInstance) return gsInstance;
  if (!initPromise) {
    initPromise = initWGhostscript()
      .then((instance) => {
        gsInstance = instance;
        return instance;
      })
      .catch((err) => {
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}

function buildParams(preset, custom, overrides = {}) {
  let base;
  if (preset === "custom" && custom) {
    const baseDpi = Number(custom.dpi) || 150;
    const grayscale = Boolean(custom.grayscale);
    base = {
      dpi: baseDpi,
      jpegQuality: Number(custom.jpeg_quality ?? custom.jpegQuality ?? 72),
      downsampleType: custom.downsample_type || custom.downsampleType || "Bicubic",
      grayscale,
      stripMetadata: custom.strip_metadata ?? custom.stripMetadata ?? true,
      linearize: custom.linearize ?? true,
      compatibility: custom.compatibility || "1.5",
      threshold: baseDpi <= 96 ? 1.0 : baseDpi <= 180 ? 1.1 : 1.2,
      colorStrategy: baseDpi >= 220 && !grayscale ? "LeaveColorUnchanged" : "sRGB",
    };
  } else {
    const cfg = PRESET_CONFIGS[preset] || PRESET_CONFIGS.recommended;
    base = { ...cfg };
    if (custom) {
      base.grayscale = Boolean(custom.grayscale);
      base.stripMetadata = custom.strip_metadata ?? custom.stripMetadata ?? base.stripMetadata;
      base.linearize = custom.linearize ?? base.linearize;
      base.downsampleType = custom.downsample_type || custom.downsampleType || base.downsampleType;
      base.compatibility = custom.compatibility || base.compatibility;
    }
  }

  const dpi = overrides.dpi ?? base.dpi;
  const jpegQuality = overrides.jpegQuality ?? base.jpegQuality;
  const grayscale = overrides.grayscale ?? base.grayscale;
  const monoDpi = dpi <= 96 ? 150 : 300;
  const threshold = dpi <= 96 ? 1.0 : base.threshold;

  return {
    ...base,
    dpi,
    monoDpi,
    jpegQuality,
    grayscale,
    threshold,
    colorStrategy: grayscale ? "Gray" : base.colorStrategy,
  };
}

function buildGsArgs(params, password) {
  const args = [
    "-sDEVICE=pdfwrite",
    "-dSAFER",
    "-dNOPAUSE",
    "-dQUIET",
    "-dBATCH",
    `-dCompatibilityLevel=${params.compatibility}`,
    "-dCompressPages=true",
    "-dCompressFonts=true",
    "-dSubsetFonts=true",
    "-dEmbedAllFonts=true",
    "-dDetectDuplicateImages=true",
    "-dPassThroughJPEGImages=false",
    "-dDownsampleColorImages=true",
    `-dColorImageDownsampleType=/${params.downsampleType}`,
    `-dColorImageDownsampleThreshold=${params.threshold}`,
    `-dColorImageResolution=${params.dpi}`,
    "-dAutoFilterColorImages=false",
    "-dEncodeColorImages=true",
    "-dColorImageFilter=/DCTEncode",
    "-dDownsampleGrayImages=true",
    `-dGrayImageDownsampleType=/${params.downsampleType}`,
    `-dGrayImageDownsampleThreshold=${params.threshold}`,
    `-dGrayImageResolution=${params.dpi}`,
    "-dAutoFilterGrayImages=false",
    "-dEncodeGrayImages=true",
    "-dGrayImageFilter=/DCTEncode",
    "-dDownsampleMonoImages=true",
    "-dMonoImageDownsampleType=/Subsample",
    `-dMonoImageDownsampleThreshold=${params.threshold}`,
    `-dMonoImageResolution=${params.monoDpi}`,
    "-dEncodeMonoImages=true",
    "-dMonoImageFilter=/CCITTFaxEncode",
    `-dJPEGQ=${params.jpegQuality}`,
    "-dPreserveAnnots=true",
  ];

  if (params.grayscale) {
    args.push("-sColorConversionStrategy=Gray", "-dProcessColorModel=/DeviceGray");
  } else {
    args.push(`-sColorConversionStrategy=${params.colorStrategy}`);
  }

  if (params.stripMetadata) {
    args.push(
      "-dPreserveEPSInfo=false",
      "-dPreserveOPIComments=false",
      "-dPreserveOverprintSettings=false",
      "-dParseDSCComments=false",
      "-dPreserveHalftoneInfo=false",
      "-dPreserveMarkedContent=false"
    );
  }

  if (password) {
    args.push(`-sPDFPassword=${password}`);
  }

  args.push("-sOutputFile=out.pdf", "input.pdf");
  return args;
}

async function runSinglePass(gs, inputBytes, params, password) {
  const args = buildGsArgs(params, password);
  const result = await gs.execute(args, new Map([["input.pdf", inputBytes]]));
  const stderrText = `${result.stderr || ""}\n${result.stdout || ""}`;

  if (/password/i.test(stderrText) && /(incorrect|required|invalid|error)/i.test(stderrText)) {
    const err = new Error("パスワードが設定されたPDFです。正しいパスワードを入力してください。");
    err.code = "PASSWORD_REQUIRED";
    throw err;
  }

  const outBytes = result.outputFiles?.get("out.pdf");
  if (result.exitCode !== 0 || !outBytes || outBytes.byteLength < 100) {
    throw new Error(`Ghostscript圧縮エラー (code ${result.exitCode}): ${stderrText.trim().slice(0, 260) || "出力が空です"}`);
  }

  const label = `Ghostscript WASM (${params.dpi} DPI / Q${params.jpegQuality}${params.grayscale ? "・グレースケール" : ""})`;
  return { bytes: new Uint8Array(outBytes), label };
}

self.addEventListener("message", async (event) => {
  const { id, type, payload } = event.data || {};
  if (!id) return;

  try {
    if (type === "init") {
      const gs = await ensureGs(payload.baseUrl);
      self.postMessage({
        id,
        ok: true,
        version: gs.version || null,
      });
      return;
    }

    if (type === "compress") {
      const started = performance.now();
      const gs = await ensureGs(payload.baseUrl);
      const inputBytes = payload.bytes instanceof Uint8Array ? payload.bytes : new Uint8Array(payload.bytes);
      const originalSize = inputBytes.byteLength;
      const preset = payload.preset || "recommended";
      const custom = payload.custom || null;
      const targetSizeKb = payload.targetSizeKb ? Number(payload.targetSizeKb) : null;
      const password = payload.password || null;

      let chosen = null;
      let appliedParams = null;
      let engineUsed = "";
      let targetMet = null;

      if (targetSizeKb && targetSizeKb > 0) {
        const targetBytes = targetSizeKb * 1024;
        const forceGray = Boolean(custom?.grayscale);
        let low = 0;
        let high = TARGET_SIZE_LADDER.length - 1;
        let bestMeeting = null;
        let smallestOverall = null;
        let attempt = 0;

        while (low <= high && attempt < 4) {
          const mid = Math.floor((low + high) / 2);
          const [dpi, q, rungGray] = TARGET_SIZE_LADDER[mid];
          const useGray = forceGray ? true : rungGray;

          self.postMessage({
            id,
            type: "progress",
            step: attempt + 1,
            totalSteps: 4,
            message: `目標サイズ探索中 (${attempt + 1}/4): ${dpi} DPI / Q${q}`,
          });

          const params = buildParams(preset, custom, { dpi, jpegQuality: q, grayscale: useGray });
          const passRes = await runSinglePass(gs, inputBytes, params, password);
          const outSize = passRes.bytes.byteLength;

          if (!smallestOverall || outSize < smallestOverall.size) {
            smallestOverall = { size: outSize, bytes: passRes.bytes, params, label: passRes.label };
          }
          if (outSize <= targetBytes) {
            if (!bestMeeting || mid < bestMeeting.mid) {
              bestMeeting = { mid, size: outSize, bytes: passRes.bytes, params, label: passRes.label };
            }
            high = mid - 1;
          } else {
            low = mid + 1;
          }
          attempt += 1;
        }

        if (!bestMeeting && smallestOverall) {
          const [lastDpi, lastQ, lastGray] = TARGET_SIZE_LADDER[TARGET_SIZE_LADDER.length - 1];
          if (smallestOverall.params.dpi > lastDpi || smallestOverall.params.jpegQuality > lastQ) {
            self.postMessage({
              id,
              type: "progress",
              step: 4,
              totalSteps: 4,
              message: `最大圧縮テスト中: ${lastDpi} DPI / Q${lastQ}`,
            });
            const params = buildParams(preset, custom, {
              dpi: lastDpi,
              jpegQuality: lastQ,
              grayscale: forceGray ? true : lastGray,
            });
            const passRes = await runSinglePass(gs, inputBytes, params, password);
            const outSize = passRes.bytes.byteLength;
            if (outSize < smallestOverall.size) {
              smallestOverall = { size: outSize, bytes: passRes.bytes, params, label: passRes.label };
            }
            if (outSize <= targetBytes) {
              bestMeeting = {
                mid: TARGET_SIZE_LADDER.length - 1,
                size: outSize,
                bytes: passRes.bytes,
                params,
                label: passRes.label,
              };
            }
          }
        }

        if (bestMeeting) {
          chosen = bestMeeting.bytes;
          appliedParams = bestMeeting.params;
          engineUsed = `目標サイズ最適化: ${bestMeeting.label}`;
          targetMet = true;
        } else if (smallestOverall) {
          chosen = smallestOverall.bytes;
          appliedParams = smallestOverall.params;
          engineUsed = `最大圧縮適用: ${smallestOverall.label}`;
          targetMet = smallestOverall.size <= targetBytes;
        }
      } else {
        appliedParams = buildParams(preset, custom);
        self.postMessage({
          id,
          type: "progress",
          step: 1,
          totalSteps: 1,
          message: `圧縮中: ${appliedParams.dpi} DPI / Q${appliedParams.jpegQuality}`,
        });
        const passRes = await runSinglePass(gs, inputBytes, appliedParams, password);
        chosen = passRes.bytes;
        engineUsed = passRes.label;
      }

      let alreadyOptimized = false;
      let finalBytes = chosen;
      if (finalBytes.byteLength >= originalSize && !appliedParams.grayscale) {
        finalBytes = inputBytes.slice();
        alreadyOptimized = true;
        engineUsed = "オリジナル保持（すでに最適化済み）";
      }

      if (targetSizeKb && targetSizeKb > 0) {
        targetMet = finalBytes.byteLength <= targetSizeKb * 1024;
      }

      const compressedSize = finalBytes.byteLength;
      const savedBytes = Math.max(0, originalSize - compressedSize);
      const reductionPercent = originalSize > 0 ? Math.round((savedBytes / originalSize) * 1000) / 10 : 0;
      const elapsedMs = Math.round(performance.now() - started);

      self.postMessage(
        {
          id,
          ok: true,
          data: {
            bytes: finalBytes,
            originalSize,
            compressedSize,
            savedBytes,
            reductionPercent,
            engineUsed,
            appliedDpi: appliedParams.dpi,
            appliedQuality: appliedParams.jpegQuality,
            grayscale: appliedParams.grayscale,
            alreadyOptimized,
            targetSizeKb,
            targetMet,
            elapsedMs,
          },
        },
        [finalBytes.buffer]
      );
      return;
    }

    throw new Error(`Unknown worker action: ${type}`);
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      code: err?.code || "COMPRESSION_ERROR",
      message: err?.message || String(err),
    });
  }
});
