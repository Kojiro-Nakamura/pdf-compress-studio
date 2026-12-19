import "./styles.css";
import JSZip from "jszip";
import { compressPdfInBrowser, initGhostscriptEngine, onEngineStatus } from "./engine/gs-client.js";
import { inspectPdfBytes, isPdfHeaderValid, renderPageToDataUrl } from "./engine/pdf-analyzer.js";
import { generateSamplePdfBytes } from "./engine/sample-pdf.js";

const PRESET_DEFAULTS = {
  extreme: {
    dpi: 72,
    jpeg_quality: 45,
    strip_metadata: true,
    summary: "最小ファイルサイズを優先（メール添付・Web共有向け）",
  },
  recommended: {
    dpi: 150,
    jpeg_quality: 72,
    strip_metadata: true,
    summary: "画質とファイルサイズの最適なバランス",
  },
  less: {
    dpi: 240,
    jpeg_quality: 88,
    strip_metadata: false,
    summary: "高い鮮明さを保ちながら構造・画像を最適化",
  },
};

const state = {
  view: "hero", // "hero" | "workspace" | "results"
  files: [], // { file_id, filename, bytes, password, size, pages, pageSizeLabel, imageCount, encrypted, needsPassword, thumbnailUrl, optimizationHint }
  results: [], // { result_id, file_id, filename, output_filename, bytes, download_url, original_size, compressed_size, saved_bytes, reduction_percent, pages, engine_used, applied_dpi, applied_quality, grayscale, already_optimized, target_size_kb, target_met, elapsed_ms }
  preset: "recommended",
  targetEnabled: false,
  targetUnit: "MB",
  custom: {
    dpi: 150,
    jpeg_quality: 72,
    downsample_type: "Bicubic",
    grayscale: false,
    strip_metadata: true,
    linearize: true,
    compatibility: "1.5",
  },
  isCompressing: false,
  isUploading: false,
  compare: {
    result: null,
    srcBytes: null,
    srcPassword: null,
    page: 1,
    mode: "slider",
    zoom: 100,
    split: 50,
    dragging: false,
    cache: new Map(), // `${result_id}_${page}_${variant}` -> dataUrl
  },
};

const $ = (id) => document.getElementById(id);

const el = {
  brandHomeLink: $("brand-home-link"),
  engineStatus: $("engine-status"),
  engineStatusText: $("engine-status-text"),
  headerAddBtn: $("header-add-btn"),
  headerResetBtn: $("header-reset-btn"),
  fileInput: $("pdf-file-input"),
  heroView: $("hero-view"),
  workspaceView: $("workspace-view"),
  resultsView: $("results-view"),
  dropzone: $("dropzone"),
  selectFilesBtn: $("select-files-btn"),
  trySampleBtn: $("try-sample-btn"),
  trySampleLabel: $("try-sample-label"),
  fileCountPill: $("file-count-pill"),
  totalUploadSize: $("total-upload-size"),
  clearAllBtn: $("clear-all-btn"),
  fileGrid: $("file-grid"),
  modeSummaryText: $("mode-summary-text"),
  presetGroup: $("preset-group"),
  targetSizeToggle: $("target-size-toggle"),
  targetSizePanel: $("target-size-panel"),
  targetSizeValue: $("target-size-value"),
  unitKbBtn: $("unit-kb-btn"),
  unitMbBtn: $("unit-mb-btn"),
  customAccordionBtn: $("custom-accordion-btn"),
  customAccordionPanel: $("custom-accordion-panel"),
  customActivePill: $("custom-active-pill"),
  dpiRange: $("custom-dpi-range"),
  dpiReadout: $("custom-dpi-readout"),
  qualityRange: $("custom-quality-range"),
  qualityReadout: $("custom-quality-readout"),
  downsampleSelect: $("custom-downsample-select"),
  grayscaleCheck: $("custom-grayscale"),
  stripMetadataCheck: $("custom-strip-metadata"),
  linearizeCheck: $("custom-linearize"),
  lockedWarning: $("locked-warning"),
  progressPanel: $("progress-panel"),
  progressStatusText: $("progress-status-text"),
  progressPercentText: $("progress-percent-text"),
  progressBarFill: $("progress-bar-fill"),
  compressBtn: $("compress-btn"),
  compressBtnLabel: $("compress-btn-label"),
  summaryRingProgress: $("summary-ring-progress"),
  summaryReductionPct: $("summary-reduction-pct"),
  resultsTitle: $("results-title"),
  summaryOriginalSize: $("summary-original-size"),
  summaryCompressedSize: $("summary-compressed-size"),
  summarySavedPill: $("summary-saved-pill"),
  primaryDownloadBtn: $("primary-download-btn"),
  primaryDownloadLabel: $("primary-download-label"),
  recompressBtn: $("recompress-btn"),
  newUploadBtn: $("new-upload-btn"),
  resultList: $("result-list"),
  toastRegion: $("toast-region"),
  globalDropOverlay: $("global-drop-overlay"),
  compareModal: $("compare-modal"),
  compareFilename: $("compare-filename"),
  compareOrigSize: $("compare-orig-size"),
  compareCompSize: $("compare-comp-size"),
  comparePct: $("compare-pct"),
  compareCloseBtn: $("compare-close-btn"),
  modeSliderBtn: $("mode-slider-btn"),
  modeSideBtn: $("mode-side-btn"),
  comparePrevPage: $("compare-prev-page"),
  compareNextPage: $("compare-next-page"),
  comparePageIndicator: $("compare-page-indicator"),
  zoom100Btn: $("zoom-100-btn"),
  zoom175Btn: $("zoom-175-btn"),
  compareLoading: $("compare-loading"),
  compareError: $("compare-error"),
  curtainScroll: $("curtain-scroll"),
  curtainFrame: $("curtain-frame"),
  curtainImgOriginal: $("curtain-img-original"),
  curtainImgCompressed: $("curtain-img-compressed"),
  curtainDivider: $("curtain-divider"),
  sideBySide: $("side-by-side"),
  sideImgOriginal: $("side-img-original"),
  sideImgCompressed: $("side-img-compressed"),
};

function makeId() {
  return (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`).replaceAll("-", "");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 100 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
}

function makeOutputFilename(originalName) {
  const clean = (originalName || "document.pdf").replace(/\.pdf$/i, "");
  return `${clean || "document"}_compressed.pdf`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showToast(message, variant = "info", durationMs = 3800) {
  const node = document.createElement("div");
  node.className = `toast${variant === "error" ? " is-error" : variant === "success" ? " is-success" : ""}`;
  node.textContent = message;
  el.toastRegion.appendChild(node);
  window.setTimeout(() => node.remove(), durationMs);
}

function revokeResultsUrls() {
  state.results.forEach((r) => {
    if (r.download_url) URL.revokeObjectURL(r.download_url);
  });
  state.compare.cache.clear();
}

function switchView(nextView) {
  state.view = nextView;
  el.heroView.hidden = nextView !== "hero";
  el.workspaceView.hidden = nextView !== "workspace";
  el.resultsView.hidden = nextView !== "results";
  el.headerAddBtn.hidden = nextView !== "workspace";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function getTargetSizeKb() {
  if (!state.targetEnabled) return null;
  const raw = parseFloat(el.targetSizeValue.value);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return Math.max(10, Math.round(state.targetUnit === "MB" ? raw * 1024 : raw));
}

function syncSidebarUI() {
  const isCustom = state.preset === "custom";
  document.querySelectorAll(".preset-card").forEach((card) => {
    const p = card.dataset.preset;
    const selected = !state.targetEnabled && state.preset === p;
    card.classList.toggle("is-selected", selected);
    const radio = card.querySelector('input[type="radio"]');
    if (radio) radio.checked = selected;
  });

  el.customActivePill.hidden = !isCustom || state.targetEnabled;

  if (state.targetEnabled) {
    const kb = getTargetSizeKb();
    el.modeSummaryText.textContent = `目標 ${kb ? formatBytes(kb * 1024) : "-"} 以下に自動最適化`;
  } else if (isCustom) {
    el.modeSummaryText.textContent = `カスタム設定（${state.custom.dpi} DPI / Q${state.custom.jpeg_quality}）`;
  } else {
    el.modeSummaryText.textContent = PRESET_DEFAULTS[state.preset]?.summary || "";
  }

  el.dpiRange.value = String(state.custom.dpi);
  el.dpiReadout.textContent = `${state.custom.dpi} DPI`;
  el.qualityRange.value = String(state.custom.jpeg_quality);
  el.qualityReadout.textContent = `Q ${state.custom.jpeg_quality}`;
  el.downsampleSelect.value = state.custom.downsample_type;
  el.grayscaleCheck.checked = state.custom.grayscale;
  el.stripMetadataCheck.checked = state.custom.strip_metadata;
  el.linearizeCheck.checked = state.custom.linearize;

  el.targetSizeToggle.checked = state.targetEnabled;
  el.targetSizePanel.hidden = !state.targetEnabled;
  el.unitKbBtn.classList.toggle("is-active", state.targetUnit === "KB");
  el.unitMbBtn.classList.toggle("is-active", state.targetUnit === "MB");

  const currentKb = getTargetSizeKb();
  document.querySelectorAll(".size-chip").forEach((chip) => {
    chip.classList.toggle("is-active", currentKb !== null && Number(chip.dataset.kb) === Math.round(currentKb));
  });

  const hasLocked = state.files.some((f) => f.needsPassword);
  el.lockedWarning.hidden = !hasLocked;
  el.compressBtn.disabled = state.isCompressing || state.files.length === 0 || hasLocked;
  el.headerResetBtn.disabled = state.isCompressing;
  el.compressBtnLabel.textContent = state.files.length > 1 ? `${state.files.length} 件のPDFを圧縮する` : "PDFを圧縮する";
}

function applyPreset(presetName) {
  state.preset = presetName;
  state.targetEnabled = false;
  const def = PRESET_DEFAULTS[presetName];
  if (def) {
    state.custom.dpi = def.dpi;
    state.custom.jpeg_quality = def.jpeg_quality;
    state.custom.strip_metadata = def.strip_metadata;
  }
  syncSidebarUI();
}

function markCustomChanged() {
  state.preset = "custom";
  syncSidebarUI();
}

function renderFileGrid() {
  const totalBytes = state.files.reduce((sum, f) => sum + (f.size || 0), 0);
  el.fileCountPill.textContent = `${state.files.length} 件`;
  el.totalUploadSize.textContent = `合計 ${formatBytes(totalBytes)}`;
  el.fileGrid.innerHTML = "";

  state.files.forEach((file) => {
    const card = document.createElement("article");
    card.className = `file-card${file.needsPassword ? " is-locked" : ""}`;
    card.dataset.fileId = file.file_id;

    const thumbHtml = file.thumbnailUrl
      ? `<img src="${escapeHtml(file.thumbnailUrl)}" alt="${escapeHtml(file.filename)} の1ページ目プレビュー" loading="lazy" />`
      : file.needsPassword
        ? `<div class="thumb-placeholder">
             <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="#d97706" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
               <rect x="4" y="11" width="16" height="10" rx="2"/>
               <path d="M8 11V7a4 4 0 0 1 8 0v4"/>
             </svg>
             <span>パスワード保護</span>
           </div>`
        : `<div class="thumb-placeholder">
             <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.6">
               <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/>
               <path d="M14 2v6h6"/>
             </svg>
             <span>プレビューなし</span>
           </div>`;

    const imgBadge = file.imageCount > 0 ? `<span class="meta-chip is-dpi">画像 ${file.imageCount}点</span>` : "";
    const pagesBadge = file.pages > 0 ? `<span class="meta-chip">${file.pages} ページ</span>` : "";
    const sizeLabelBadge =
      file.pageSizeLabel && file.pageSizeLabel !== "不明"
        ? `<span class="meta-chip">${escapeHtml(file.pageSizeLabel)}</span>`
        : "";

    const unlockHtml = file.needsPassword
      ? `<div class="unlock-box">
           <label for="pw-${escapeHtml(file.file_id)}">PDFパスワードを入力して解除</label>
           <div class="unlock-row">
             <input type="password" id="pw-${escapeHtml(file.file_id)}" placeholder="パスワード" autocomplete="off" />
             <button type="button" class="btn-secondary btn-xs" data-action="unlock">解除</button>
           </div>
           <div class="unlock-error" data-role="unlock-error" hidden></div>
         </div>`
      : "";

    card.innerHTML = `
      <button type="button" class="file-remove-btn" data-action="remove" aria-label="${escapeHtml(file.filename)} を削除" title="削除">
        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <path d="M5 5l10 10M15 5 5 15"/>
        </svg>
      </button>
      <div class="file-thumb-wrap">${thumbHtml}</div>
      <div class="file-card-body">
        <h3 class="file-card-name" title="${escapeHtml(file.filename)}">${escapeHtml(file.filename)}</h3>
        <div class="file-meta-row">
          <span class="meta-chip is-strong">${formatBytes(file.size)}</span>
          ${pagesBadge}
          ${sizeLabelBadge}
          ${imgBadge}
        </div>
        <p class="file-hint">${escapeHtml(file.optimizationHint)}</p>
        ${unlockHtml}
      </div>
    `;

    card.querySelector('[data-action="remove"]').addEventListener("click", () => removeFile(file.file_id));

    const unlockBtn = card.querySelector('[data-action="unlock"]');
    if (unlockBtn) {
      const input = card.querySelector(`#pw-${file.file_id}`);
      const errEl = card.querySelector('[data-role="unlock-error"]');
      const doUnlock = async () => {
        const pw = input.value;
        unlockBtn.disabled = true;
        errEl.hidden = true;
        try {
          const info = await inspectPdfBytes(file.bytes, pw);
          if (info.needsPassword) {
            throw new Error("パスワードが正しくありません。");
          }
          if (file.thumbnailUrl) URL.revokeObjectURL(file.thumbnailUrl);
          Object.assign(file, info, { password: pw });
          renderFileGrid();
          showToast(`「${file.filename}」のロックを解除しました`, "success");
        } catch (err) {
          errEl.textContent = err.message || "パスワードが正しくありません。";
          errEl.hidden = false;
          unlockBtn.disabled = false;
        }
      };
      unlockBtn.addEventListener("click", doUnlock);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") doUnlock();
      });
    }

    el.fileGrid.appendChild(card);
  });

  const addCard = document.createElement("button");
  addCard.type = "button";
  addCard.className = "add-more-card";
  addCard.id = "add-more-files-card";
  addCard.innerHTML = `
    <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M12 5v14M5 12h14"/>
    </svg>
    <span>PDFファイルを追加</span>
  `;
  addCard.addEventListener("click", () => el.fileInput.click());
  el.fileGrid.appendChild(addCard);

  syncSidebarUI();
}

function removeFile(fileId) {
  const target = state.files.find((f) => f.file_id === fileId);
  if (target?.thumbnailUrl) URL.revokeObjectURL(target.thumbnailUrl);
  state.files = state.files.filter((f) => f.file_id !== fileId);
  if (state.files.length === 0) {
    revokeResultsUrls();
    state.results = [];
    switchView("hero");
  } else {
    renderFileGrid();
  }
}

function clearAllFiles() {
  state.files.forEach((f) => {
    if (f.thumbnailUrl) URL.revokeObjectURL(f.thumbnailUrl);
  });
  revokeResultsUrls();
  state.files = [];
  state.results = [];
  switchView("hero");
}

function resetApp() {
  if (state.isCompressing || state.isUploading) return;
  if (!el.compareModal.hidden) closeCompareModal();
  state.files.forEach((f) => {
    if (f.thumbnailUrl) URL.revokeObjectURL(f.thumbnailUrl);
  });
  revokeResultsUrls();
  state.files = [];
  state.results = [];
  el.fileInput.value = "";
  state.preset = "recommended";
  state.targetEnabled = false;
  state.targetUnit = "MB";
  el.targetSizeValue.value = "1";
  state.custom = {
    dpi: 150,
    jpeg_quality: 72,
    downsample_type: "Bicubic",
    grayscale: false,
    strip_metadata: true,
    linearize: true,
    compatibility: "1.5",
  };
  el.customAccordionBtn.setAttribute("aria-expanded", "false");
  el.customAccordionPanel.hidden = true;
  syncSidebarUI();
  switchView("hero");
  showToast("初期状態にリセットしました", "info", 2600);
}

const MAX_FILE_BYTES = 200 * 1024 * 1024; // 200 MB

async function addLocalFiles(fileList) {
  const arr = Array.from(fileList || []).filter((f) => f && f.size > 0);
  if (!arr.length || state.isUploading) return;

  state.isUploading = true;
  let addedCount = 0;

  try {
    for (const f of arr) {
      if (f.size > MAX_FILE_BYTES) {
        showToast(`「${f.name}」は上限サイズ（200 MB）を超えているためスキップしました。`, "error", 5500);
        continue;
      }
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (!isPdfHeaderValid(bytes)) {
        showToast(`「${f.name}」は有効なPDFファイルではありません。`, "error", 5000);
        continue;
      }
      try {
        const info = await inspectPdfBytes(bytes);
        state.files.push({
          file_id: makeId(),
          filename: f.name || "document.pdf",
          bytes,
          password: null,
          ...info,
        });
        addedCount++;
      } catch (err) {
        showToast(`「${f.name}」の解析に失敗しました: ${err.message}`, "error", 5000);
      }
    }

    if (addedCount > 0) {
      renderFileGrid();
      switchView("workspace");
      showToast(`${addedCount} 件のPDFを読み込みました`, "success");
    }
  } finally {
    state.isUploading = false;
    el.fileInput.value = "";
  }
}

async function loadSamplePdf() {
  if (state.isUploading) return;
  state.isUploading = true;
  el.trySampleBtn.disabled = true;
  const prevLabel = el.trySampleLabel.textContent;
  el.trySampleLabel.textContent = "サンプルPDFを生成中...";

  try {
    const bytes = await generateSamplePdfBytes();
    const info = await inspectPdfBytes(bytes);
    state.files.push({
      file_id: makeId(),
      filename: "サンプル資料_年次レポート2026.pdf",
      bytes,
      password: null,
      ...info,
    });
    renderFileGrid();
    switchView("workspace");
    showToast("サンプルPDFを読み込みました", "success");
  } catch (err) {
    showToast(`サンプルPDFの生成に失敗しました: ${err.message}`, "error", 5000);
  } finally {
    state.isUploading = false;
    el.trySampleBtn.disabled = false;
    el.trySampleLabel.textContent = prevLabel;
  }
}

async function runCompression() {
  if (state.isCompressing || state.files.length === 0) return;

  const targetKb = getTargetSizeKb();
  if (state.targetEnabled && targetKb === null) {
    showToast("目標ファイルサイズに正の数値を入力してください。", "error");
    return;
  }

  state.isCompressing = true;
  revokeResultsUrls();
  state.results = [];
  el.compressBtn.disabled = true;
  el.headerResetBtn.disabled = true;
  el.progressPanel.hidden = false;
  el.progressBarFill.style.width = "6%";
  el.progressPercentText.textContent = "0%";
  el.progressStatusText.textContent = "Ghostscript WASMエンジンを準備中...";

  const total = state.files.length;
  let hadError = false;

  for (let i = 0; i < total; i++) {
    const file = state.files[i];
    const basePct = Math.round((i / total) * 100);
    el.progressStatusText.textContent = `圧縮中 (${i + 1}/${total}): ${file.filename}`;
    el.progressPercentText.textContent = `${basePct}%`;
    el.progressBarFill.style.width = `${Math.max(10, basePct + Math.round(25 / total))}%`;

    try {
      const res = await compressPdfInBrowser({
        bytes: file.bytes,
        preset: state.preset,
        custom: { ...state.custom },
        targetSizeKb: targetKb,
        password: file.password,
        onProgress: (p) => {
          const inner = p.totalSteps > 0 ? p.step / p.totalSteps : 0.5;
          const pct = Math.min(99, Math.round(((i + inner * 0.9) / total) * 100));
          el.progressPercentText.textContent = `${pct}%`;
          el.progressBarFill.style.width = `${Math.max(12, pct)}%`;
          el.progressStatusText.textContent = `${p.message} (${i + 1}/${total})`;
        },
      });

      const outName = makeOutputFilename(file.filename);
      const blob = new Blob([res.bytes], { type: "application/pdf" });
      const downloadUrl = URL.createObjectURL(blob);

      state.results.push({
        result_id: makeId(),
        file_id: file.file_id,
        filename: file.filename,
        output_filename: outName,
        bytes: res.bytes,
        download_url: downloadUrl,
        original_size: res.originalSize,
        compressed_size: res.compressedSize,
        saved_bytes: res.savedBytes,
        reduction_percent: res.reductionPercent,
        pages: file.pages || 1,
        engine_used: res.engineUsed,
        applied_dpi: res.appliedDpi,
        applied_quality: res.appliedQuality,
        grayscale: res.grayscale,
        already_optimized: res.alreadyOptimized,
        target_size_kb: res.targetSizeKb,
        target_met: res.targetMet,
        elapsed_ms: res.elapsedMs,
      });

      const donePct = Math.round(((i + 1) / total) * 100);
      el.progressPercentText.textContent = `${donePct}%`;
      el.progressBarFill.style.width = `${donePct}%`;
    } catch (err) {
      hadError = true;
      if (err?.code === "PASSWORD_REQUIRED") {
        file.needsPassword = true;
        renderFileGrid();
      }
      showToast(err.message || `「${file.filename}」の圧縮に失敗しました。`, "error", 5200);
    }
  }

  state.isCompressing = false;
  el.progressPanel.hidden = true;
  syncSidebarUI();

  if (state.results.length > 0) {
    renderResults();
    switchView("results");
    if (hadError) {
      showToast("一部のファイルでエラーが発生しましたが、完了分を表示しています。", "info", 4500);
    }
  }
}

function renderResults() {
  const totalOrig = state.results.reduce((s, r) => s + r.original_size, 0);
  const totalComp = state.results.reduce((s, r) => s + r.compressed_size, 0);
  const totalSaved = Math.max(0, totalOrig - totalComp);
  const totalPct = totalOrig > 0 ? Math.max(0, ((totalOrig - totalComp) / totalOrig) * 100) : 0;

  const circumference = 2 * Math.PI * 50;
  const offset = circumference * (1 - Math.min(100, totalPct) / 100);
  el.summaryRingProgress.style.strokeDasharray = circumference.toFixed(2);
  el.summaryRingProgress.style.strokeDashoffset = circumference.toFixed(2);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.summaryRingProgress.style.strokeDashoffset = offset.toFixed(2);
    });
  });

  el.summaryReductionPct.textContent = totalSaved > 0 ? `-${totalPct.toFixed(1)}%` : "0%";
  el.summaryOriginalSize.textContent = formatBytes(totalOrig);
  el.summaryCompressedSize.textContent = formatBytes(totalComp);
  el.summarySavedPill.textContent = totalSaved > 0 ? `${formatBytes(totalSaved)} 削減` : "すでに最適化済み";

  if (state.results.length === 1) {
    el.resultsTitle.textContent = "PDFの圧縮が完了しました";
    el.primaryDownloadLabel.textContent = "圧縮済みPDFをダウンロード";
  } else {
    el.resultsTitle.textContent = `${state.results.length} 件のPDFの圧縮が完了しました`;
    el.primaryDownloadLabel.textContent = `まとめてZIPダウンロード (${state.results.length}件)`;
  }

  el.resultList.innerHTML = "";

  state.results.forEach((res) => {
    const srcFile = state.files.find((f) => f.file_id === res.file_id);
    const thumbUrl = srcFile?.thumbnailUrl || null;
    const ratioPct = res.original_size > 0 ? Math.max(2, Math.min(100, (res.compressed_size / res.original_size) * 100)) : 100;

    const badges = [];
    if (res.already_optimized) {
      badges.push(`<span class="badge-inline badge-neutral">すでに最適化済み</span>`);
    } else if (res.reduction_percent > 0) {
      badges.push(`<span class="badge-inline badge-green">-${res.reduction_percent.toFixed(1)}%</span>`);
    }
    if (res.target_size_kb !== null) {
      if (res.target_met) {
        badges.push(`<span class="badge-inline badge-green">目標達成 (≤ ${formatBytes(res.target_size_kb * 1024)})</span>`);
      } else {
        badges.push(`<span class="badge-inline badge-amber">目標未達 (最小サイズで出力)</span>`);
      }
    }
    if (res.grayscale) {
      badges.push(`<span class="badge-inline badge-neutral">グレースケール</span>`);
    }

    const row = document.createElement("article");
    row.className = "result-row";
    row.innerHTML = `
      <div class="result-thumb">
        ${thumbUrl ? `<img src="${escapeHtml(thumbUrl)}" alt="" />` : `<span class="mono" style="font-size:11px;color:#8c867d;">PDF</span>`}
      </div>
      <div class="result-info">
        <div class="result-name-line">
          <h2 class="result-filename">${escapeHtml(res.filename)}</h2>
          ${badges.join("")}
        </div>
        <div class="size-bar-group">
          <div class="size-bar-track">
            <div class="size-bar-after${res.already_optimized ? " is-neutral" : ""}" style="width: 100%;" data-target-width="${ratioPct.toFixed(1)}%"></div>
          </div>
          <div class="size-numbers mono">
            <span>${formatBytes(res.original_size)}</span>
            <span>→</span>
            <strong>${formatBytes(res.compressed_size)}</strong>
            <span>(${res.saved_bytes > 0 ? `${formatBytes(res.saved_bytes)} 削減` : "変化なし"} / ${(res.elapsed_ms / 1000).toFixed(2)}秒)</span>
          </div>
        </div>
        <div class="result-engine-meta">${escapeHtml(res.engine_used)} ・ ${res.pages} ページ</div>
      </div>
      <div class="result-actions">
        <button type="button" class="btn-secondary btn-sm" data-action="compare">画質を比較</button>
        <a class="btn-primary btn-sm" href="${escapeHtml(res.download_url)}" download="${escapeHtml(res.output_filename)}" style="text-decoration:none;">
          ダウンロード
        </a>
      </div>
    `;

    row.querySelector('[data-action="compare"]').addEventListener("click", () => openCompareModal(res));
    el.resultList.appendChild(row);
  });

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.resultList.querySelectorAll(".size-bar-after").forEach((bar) => {
        bar.style.width = bar.dataset.targetWidth || "100%";
      });
    });
  });
}

async function triggerPrimaryDownload() {
  if (state.results.length === 0) return;
  if (state.results.length === 1) {
    const r = state.results[0];
    const a = document.createElement("a");
    a.href = r.download_url;
    a.download = r.output_filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }

  el.primaryDownloadBtn.disabled = true;
  try {
    const zip = new JSZip();
    const used = new Map();
    for (const r of state.results) {
      let name = r.output_filename;
      if (used.has(name)) {
        const count = used.get(name) + 1;
        used.set(name, count);
        name = name.replace(/\.pdf$/i, `_${count}.pdf`);
      } else {
        used.set(name, 1);
      }
      zip.file(name, r.bytes);
    }
    const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "compressed_pdfs.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    showToast(`ZIP生成に失敗しました: ${err.message}`, "error");
  } finally {
    el.primaryDownloadBtn.disabled = false;
  }
}

// ==================== COMPARISON MODAL ====================
function openCompareModal(result) {
  const srcFile = state.files.find((f) => f.file_id === result.file_id);
  if (!srcFile) {
    showToast("比較元のPDFデータが見つかりません。", "error");
    return;
  }

  state.compare.result = result;
  state.compare.srcBytes = srcFile.bytes;
  state.compare.srcPassword = srcFile.password;
  state.compare.page = 1;
  state.compare.mode = "slider";
  state.compare.zoom = 100;
  state.compare.split = 50;

  el.compareFilename.textContent = result.filename;
  el.compareOrigSize.textContent = formatBytes(result.original_size);
  el.compareCompSize.textContent = formatBytes(result.compressed_size);
  el.comparePct.textContent = result.saved_bytes > 0 ? `-${result.reduction_percent.toFixed(1)}%` : "0%";
  el.compareModal.hidden = false;
  document.body.style.overflow = "hidden";

  setCompareMode("slider");
  setCompareZoom(100);
  setSplit(50);
  loadComparePage(1);
  el.compareCloseBtn.focus();
}

function closeCompareModal() {
  el.compareModal.hidden = true;
  document.body.style.overflow = "";
  state.compare.result = null;
}

function setCompareMode(mode) {
  state.compare.mode = mode;
  el.modeSliderBtn.classList.toggle("is-active", mode === "slider");
  el.modeSideBtn.classList.toggle("is-active", mode === "side");
  el.curtainScroll.hidden = mode !== "slider";
  el.sideBySide.hidden = mode !== "side";
}

function setCompareZoom(zoom) {
  state.compare.zoom = zoom;
  el.zoom100Btn.classList.toggle("is-active", zoom === 100);
  el.zoom175Btn.classList.toggle("is-active", zoom === 175);
  if (zoom === 175) {
    el.curtainFrame.classList.add("is-zoomed");
    el.curtainFrame.style.width = "175%";
  } else {
    el.curtainFrame.classList.remove("is-zoomed");
    el.curtainFrame.style.width = "min(100%, 760px)";
  }
}

function setSplit(pct) {
  const clamped = Math.max(0, Math.min(100, pct));
  state.compare.split = clamped;
  el.curtainFrame.style.setProperty("--split", `${clamped}%`);
  el.curtainDivider.setAttribute("aria-valuenow", String(Math.round(clamped)));
}

async function getCachedPageImage(key, bytes, pageNum, password) {
  if (state.compare.cache.has(key)) return state.compare.cache.get(key);
  const url = await renderPageToDataUrl(bytes, pageNum, 150, password);
  state.compare.cache.set(key, url);
  return url;
}

async function loadComparePage(pageNum) {
  const res = state.compare.result;
  if (!res) return;
  const totalPages = Math.max(1, res.pages || 1);
  const clamped = Math.max(1, Math.min(totalPages, pageNum));
  state.compare.page = clamped;

  el.comparePageIndicator.textContent = `${clamped} / ${totalPages}`;
  el.comparePrevPage.disabled = clamped <= 1;
  el.compareNextPage.disabled = clamped >= totalPages;

  el.compareLoading.hidden = false;
  el.compareError.hidden = true;

  try {
    const [origUrl, compUrl] = await Promise.all([
      getCachedPageImage(`${res.result_id}_p${clamped}_orig`, state.compare.srcBytes, clamped, state.compare.srcPassword),
      getCachedPageImage(`${res.result_id}_p${clamped}_comp`, res.bytes, clamped, null),
    ]);
    el.curtainImgOriginal.src = origUrl;
    el.curtainImgCompressed.src = compUrl;
    el.sideImgOriginal.src = origUrl;
    el.sideImgCompressed.src = compUrl;
  } catch (err) {
    el.compareError.textContent = `プレビュー生成エラー: ${err.message}`;
    el.compareError.hidden = false;
  } finally {
    el.compareLoading.hidden = true;
  }
}

function updateSplitFromPointer(clientX) {
  const rect = el.curtainFrame.getBoundingClientRect();
  if (rect.width <= 0) return;
  const pct = ((clientX - rect.left) / rect.width) * 100;
  setSplit(pct);
}

// ==================== EVENT BINDINGS ====================
function bindEvents() {
  el.brandHomeLink.addEventListener("click", (e) => {
    e.preventDefault();
    if (state.files.length > 0 && state.view === "results") {
      switchView("workspace");
    } else if (state.files.length === 0) {
      switchView("hero");
    }
  });

  el.selectFilesBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    el.fileInput.click();
  });

  el.headerAddBtn.addEventListener("click", () => el.fileInput.click());
  el.headerResetBtn.addEventListener("click", resetApp);

  el.dropzone.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    el.fileInput.click();
  });

  el.dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      el.fileInput.click();
    }
  });

  el.trySampleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    loadSamplePdf();
  });

  el.fileInput.addEventListener("change", () => {
    if (el.fileInput.files?.length) addLocalFiles(el.fileInput.files);
  });

  ["dragenter", "dragover"].forEach((evt) => {
    el.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.dropzone.classList.add("is-dragover");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    el.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.dropzone.classList.remove("is-dragover");
    });
  });
  el.dropzone.addEventListener("drop", (e) => {
    if (e.dataTransfer?.files?.length) addLocalFiles(e.dataTransfer.files);
  });

  let dragCounter = 0;
  window.addEventListener("dragenter", (e) => {
    if (state.view === "hero" || !e.dataTransfer?.types?.includes("Files")) return;
    dragCounter++;
    el.globalDropOverlay.hidden = false;
  });
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    if (state.view === "hero") return;
    dragCounter = Math.max(0, dragCounter - 1);
    if (dragCounter === 0) el.globalDropOverlay.hidden = true;
  });
  window.addEventListener("drop", (e) => {
    if (state.view === "hero") return;
    e.preventDefault();
    dragCounter = 0;
    el.globalDropOverlay.hidden = true;
    if (e.dataTransfer?.files?.length) addLocalFiles(e.dataTransfer.files);
  });

  el.clearAllBtn.addEventListener("click", clearAllFiles);

  el.presetGroup.querySelectorAll(".preset-card").forEach((card) => {
    card.addEventListener("click", () => applyPreset(card.dataset.preset));
  });

  el.targetSizeToggle.addEventListener("change", () => {
    state.targetEnabled = el.targetSizeToggle.checked;
    syncSidebarUI();
  });

  document.querySelectorAll(".size-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const kb = Number(chip.dataset.kb);
      if (kb >= 1024 && kb % 1024 === 0) {
        state.targetUnit = "MB";
        el.targetSizeValue.value = String(kb / 1024);
      } else {
        state.targetUnit = "KB";
        el.targetSizeValue.value = String(kb);
      }
      state.targetEnabled = true;
      syncSidebarUI();
    });
  });

  el.targetSizeValue.addEventListener("input", () => syncSidebarUI());

  [el.unitKbBtn, el.unitMbBtn].forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextUnit = btn.dataset.unit;
      if (nextUnit === state.targetUnit) return;
      const val = parseFloat(el.targetSizeValue.value);
      if (Number.isFinite(val) && val > 0) {
        el.targetSizeValue.value =
          nextUnit === "MB" ? String(Math.max(0.1, Number((val / 1024).toFixed(2)))) : String(Math.round(val * 1024));
      }
      state.targetUnit = nextUnit;
      syncSidebarUI();
    });
  });

  el.customAccordionBtn.addEventListener("click", () => {
    const expanded = el.customAccordionBtn.getAttribute("aria-expanded") === "true";
    el.customAccordionBtn.setAttribute("aria-expanded", String(!expanded));
    el.customAccordionPanel.hidden = expanded;
  });

  el.dpiRange.addEventListener("input", () => {
    state.custom.dpi = Number(el.dpiRange.value);
    markCustomChanged();
  });
  el.qualityRange.addEventListener("input", () => {
    state.custom.jpeg_quality = Number(el.qualityRange.value);
    markCustomChanged();
  });
  el.downsampleSelect.addEventListener("change", () => {
    state.custom.downsample_type = el.downsampleSelect.value;
    markCustomChanged();
  });
  el.grayscaleCheck.addEventListener("change", () => {
    state.custom.grayscale = el.grayscaleCheck.checked;
    syncSidebarUI();
  });
  el.stripMetadataCheck.addEventListener("change", () => {
    state.custom.strip_metadata = el.stripMetadataCheck.checked;
    syncSidebarUI();
  });
  el.linearizeCheck.addEventListener("change", () => {
    state.custom.linearize = el.linearizeCheck.checked;
    syncSidebarUI();
  });

  el.compressBtn.addEventListener("click", runCompression);
  el.primaryDownloadBtn.addEventListener("click", triggerPrimaryDownload);
  el.recompressBtn.addEventListener("click", () => {
    renderFileGrid();
    switchView("workspace");
  });
  el.newUploadBtn.addEventListener("click", clearAllFiles);

  el.compareCloseBtn.addEventListener("click", closeCompareModal);
  el.compareModal.addEventListener("click", (e) => {
    if (e.target === el.compareModal) closeCompareModal();
  });
  el.modeSliderBtn.addEventListener("click", () => setCompareMode("slider"));
  el.modeSideBtn.addEventListener("click", () => setCompareMode("side"));
  el.zoom100Btn.addEventListener("click", () => setCompareZoom(100));
  el.zoom175Btn.addEventListener("click", () => setCompareZoom(175));
  el.comparePrevPage.addEventListener("click", () => loadComparePage(state.compare.page - 1));
  el.compareNextPage.addEventListener("click", () => loadComparePage(state.compare.page + 1));

  el.curtainFrame.addEventListener("pointerdown", (e) => {
    state.compare.dragging = true;
    el.curtainFrame.setPointerCapture(e.pointerId);
    updateSplitFromPointer(e.clientX);
  });
  el.curtainFrame.addEventListener("pointermove", (e) => {
    if (!state.compare.dragging) return;
    updateSplitFromPointer(e.clientX);
  });
  ["pointerup", "pointercancel"].forEach((evt) => {
    el.curtainFrame.addEventListener(evt, () => {
      state.compare.dragging = false;
    });
  });
  el.curtainDivider.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setSplit(state.compare.split - 5);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setSplit(state.compare.split + 5);
    }
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !el.compareModal.hidden) closeCompareModal();
  });
}

// Engine status subscription + background WASM warm-up
onEngineStatus((status, detail) => {
  el.engineStatus.classList.remove("is-ready", "is-error");
  if (status === "ready") {
    el.engineStatus.classList.add("is-ready");
    el.engineStatusText.textContent = detail ? `圧縮エンジン準備完了 (${detail})` : "圧縮エンジン準備完了";
  } else if (status === "error") {
    el.engineStatus.classList.add("is-error");
    el.engineStatusText.textContent = "WASM読込エラー";
  } else {
    el.engineStatusText.textContent = "WASMエンジン読込中...";
  }
});

bindEvents();
syncSidebarUI();
initGhostscriptEngine().catch(() => {});
