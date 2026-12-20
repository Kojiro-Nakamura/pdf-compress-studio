import "./styles.css";
import JSZip from "jszip";
import { compressPdfInBrowser, initGhostscriptEngine, onEngineStatus } from "./engine/gs-client.js";
import { extractPagesAndOutlines, inspectPdfBytes, isPdfHeaderValid, renderPageToDataUrl } from "./engine/pdf-analyzer.js";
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
  none: {
    dpi: 150,
    jpeg_quality: 72,
    strip_metadata: false,
    summary: "画質を変えず、しおり・ページ番号・開く表示のみ適用",
  },
};

function defaultPageNumbers() {
  return {
    enabled: false,
    format: "{n} / {total}",
    position: "bottom-center",
    skipFirstPage: false,
    startFromPage: 1,
    startNumber: 1,
    fontSize: 10,
    colorHex: "#1a1918",
    backgroundBox: false,
    marginY: 22,
    marginX: 28,
  };
}

const state = {
  view: "hero", // "hero" | "workspace" | "results"
  files: [], // { file_id, filename, bytes, password, size, pages, pageSizeLabel, imageCount, encrypted, needsPassword, thumbnailUrl, optimizationHint, extracted?, bookmarks?, existingBookmarks? }
  results: [],
  preset: "recommended",
  targetEnabled: false,
  targetUnit: "MB",
  bookmarksEnabled: false,
  openMode: "keep", // "keep" | "UseOutlines" | "UseNone"
  pageNumbers: defaultPageNumbers(),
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
  isExtractingBookmarks: false,
  bmEditor: {
    fileId: null,
    activeIndex: 0,
    previewCache: new Map(), // `${fileId}_${pageNum}` -> dataUrl
  },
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
  bookmarksToggle: $("bookmarks-toggle"),
  bookmarksScopePill: $("bookmarks-scope-pill"),
  bookmarksPanel: $("bookmarks-panel"),
  bmTargetFilesBox: $("bm-target-files-box"),
  bmTargetFilesTitle: $("bm-target-files-title"),
  bmTargetAllBtn: $("bm-target-all-btn"),
  bmTargetNoneBtn: $("bm-target-none-btn"),
  bmTargetFilesChips: $("bm-target-files-chips"),
  openBookmarksModalBtn: $("open-bookmarks-modal-btn"),
  bookmarksCountBadge: $("bookmarks-count-badge"),
  bookmarksHintNote: $("bookmarks-hint-note"),
  openModeSelect: $("open-mode-select"),
  pageNumToggle: $("page-num-toggle"),
  pageNumScopePill: $("page-num-scope-pill"),
  pageNumPanel: $("page-num-panel"),
  pnTargetFilesBox: $("pn-target-files-box"),
  pnTargetFilesTitle: $("pn-target-files-title"),
  pnTargetAllBtn: $("pn-target-all-btn"),
  pnTargetNoneBtn: $("pn-target-none-btn"),
  pnTargetFilesChips: $("pn-target-files-chips"),
  pageNumExample: $("page-num-example"),
  pageNumFormat: $("page-num-format"),
  posPreviewPage: $("pos-preview-page"),
  pageNumSkipFirst: $("page-num-skip-first"),
  pageNumStartPage: $("page-num-start-page"),
  pageNumStartNum: $("page-num-start-num"),
  pageNumSize: $("page-num-size"),
  pageNumSizeReadout: $("page-num-size-readout"),
  pageNumColor: $("page-num-color"),
  pageNumBg: $("page-num-bg"),
  pageNumMarginY: $("page-num-margin-y"),
  pageNumMarginYReadout: $("page-num-margin-y-readout"),
  pageNumMarginX: $("page-num-margin-x"),
  pageNumMarginXReadout: $("page-num-margin-x-readout"),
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
  inlineCompareSection: $("inline-compare-section"),
  compareFileSelect: $("compare-file-select"),
  compareFilename: $("compare-filename"),
  compareOrigSize: $("compare-orig-size"),
  compareCompSize: $("compare-comp-size"),
  comparePct: $("compare-pct"),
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
  // Bookmark modal
  bookmarkModal: $("bookmark-modal"),
  bmFileSelect: $("bm-file-select"),
  bmFilename: $("bm-filename"),
  bmActiveCount: $("bm-active-count"),
  bmCloseBtn: $("bm-close-btn"),
  bmAutoGenBtn: $("bm-auto-gen-btn"),
  bmImportExistingBtn: $("bm-import-existing-btn"),
  bmSelectAllBtn: $("bm-select-all-btn"),
  bmClearAllBtn: $("bm-clear-all-btn"),
  bmModalFileEnableWrap: $("bm-modal-file-enable-wrap"),
  bmModalFileEnable: $("bm-modal-file-enable"),
  bmModalOpenOutlines: $("bm-modal-open-outlines"),
  bmBody: document.querySelector(".bm-body"),
  bmAddEntryBtn: $("bm-add-entry-btn"),
  bmListScroll: $("bm-list-scroll"),
  bmInspectorTitle: $("bm-inspector-title"),
  bmApplySelectionBtn: $("bm-apply-selection-btn"),
  bmCandidateChips: $("bm-candidate-chips"),
  bmTextLines: $("bm-text-lines"),
  bmPreviewLoading: $("bm-preview-loading"),
  bmPagePreview: $("bm-page-preview"),
  bmDoneBtn: $("bm-done-btn"),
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

const MINI_CHECK_SVG =
  '<svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 6.2 4.8 8.8 9.8 3.2"/></svg>';

function countActiveBookmarksForFile(file) {
  if (!file || !Array.isArray(file.bookmarks)) return 0;
  return file.bookmarks.filter((b) => b.enabled && String(b.title || "").trim().length > 0).length;
}

function getEnabledBookmarkFiles() {
  return state.files.filter((f) => !f.needsPassword && f.applyBookmarks);
}

function getEnabledPageNumFiles() {
  return state.files.filter((f) => !f.needsPassword && f.applyPageNumbers);
}

function getTotalActiveBookmarks() {
  return getEnabledBookmarkFiles().reduce((sum, f) => sum + countActiveBookmarksForFile(f), 0);
}

function getPageNumberExample() {
  const refFile = state.files.find((f) => !f.needsPassword && f.applyPageNumbers) || state.files[0];
  const sampleTotal = refFile ? Math.max(1, refFile.pages || 3) : 3;
  const startFrom = Math.max(state.pageNumbers.skipFirstPage ? 2 : 1, Number(state.pageNumbers.startFromPage) || 1);
  const startNum = Math.max(0, Number(state.pageNumbers.startNumber ?? 1));
  const totalDisp = startNum + Math.max(0, sampleTotal - startFrom);
  const fmt = String(state.pageNumbers.format || "{n}").trim() || "{n}";
  return fmt.replaceAll("{n}", String(startNum)).replaceAll("{total}", String(totalDisp));
}

function updateScopePill(pillEl, enabledCount, totalCount, show) {
  if (!pillEl) return;
  pillEl.hidden = !show;
  if (!show) return;
  pillEl.textContent = `${enabledCount}/${totalCount}件`;
  pillEl.classList.toggle("is-partial", enabledCount > 0 && enabledCount < totalCount);
  pillEl.classList.toggle("is-empty", enabledCount === 0);
}

function renderTargetChipList(container, titleEl, propKey, onToggle) {
  if (!container) return;
  const unlockedTotal = state.files.filter((f) => !f.needsPassword).length;
  const enabledCount = state.files.filter((f) => !f.needsPassword && f[propKey]).length;
  if (titleEl) {
    titleEl.textContent =
      enabledCount === 0
        ? `適用対象（0/${unlockedTotal}件・未選択）`
        : `適用対象（${enabledCount}/${unlockedTotal}件）`;
  }
  container.innerHTML = "";
  state.files.forEach((file) => {
    const isOn = !file.needsPassword && Boolean(file[propKey]);
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `target-file-chip${isOn ? " is-on" : ""}`;
    chip.disabled = Boolean(file.needsPassword);
    chip.setAttribute("aria-pressed", String(isOn));
    chip.title = file.needsPassword
      ? `${file.filename}（パスワード解除後に選択可能）`
      : `${file.filename}（クリックでON/OFF切替）`;

    const check = document.createElement("span");
    check.className = "file-opt-check";
    check.innerHTML = MINI_CHECK_SVG;

    const name = document.createElement("span");
    name.className = "target-chip-name";
    name.textContent = file.filename;

    chip.appendChild(check);
    chip.appendChild(name);
    if (!file.needsPassword) {
      chip.addEventListener("click", () => onToggle(file.file_id));
    }
    container.appendChild(chip);
  });
}

function renderTargetFileChips() {
  const isMulti = state.files.length > 1;
  const unlockedTotal = state.files.filter((f) => !f.needsPassword).length;
  const bmEnabledCount = getEnabledBookmarkFiles().length;
  const pnEnabledCount = getEnabledPageNumFiles().length;

  updateScopePill(el.bookmarksScopePill, bmEnabledCount, unlockedTotal, isMulti && state.bookmarksEnabled);
  updateScopePill(el.pageNumScopePill, pnEnabledCount, unlockedTotal, isMulti && state.pageNumbers.enabled);

  const showBmBox = isMulti && state.bookmarksEnabled;
  const showPnBox = isMulti && state.pageNumbers.enabled;
  el.bmTargetFilesBox.hidden = !showBmBox;
  el.pnTargetFilesBox.hidden = !showPnBox;

  if (showBmBox) {
    renderTargetChipList(el.bmTargetFilesChips, el.bmTargetFilesTitle, "applyBookmarks", toggleFileBookmarks);
  }
  if (showPnBox) {
    renderTargetChipList(el.pnTargetFilesChips, el.pnTargetFilesTitle, "applyPageNumbers", toggleFilePageNumbers);
  }
}

async function toggleFileBookmarks(fileId) {
  const file = state.files.find((f) => f.file_id === fileId);
  if (!file || file.needsPassword) return;
  const next = !file.applyBookmarks;
  file.applyBookmarks = next;

  if (next) {
    if (!state.bookmarksEnabled) {
      state.bookmarksEnabled = true;
      if (state.openMode === "keep") state.openMode = "UseOutlines";
    }
    renderFileGrid();
    if (!file.extracted) {
      await ensureBookmarksExtractedForEnabledFiles();
      if (file.extracted) {
        showToast(`「${file.filename}」の見出しからしおり名を自動生成しました`, "success", 2600);
      }
    }
  } else {
    if (state.files.length <= 1) {
      state.bookmarksEnabled = false;
    }
    renderFileGrid();
  }
}

function toggleFilePageNumbers(fileId) {
  const file = state.files.find((f) => f.file_id === fileId);
  if (!file || file.needsPassword) return;
  const next = !file.applyPageNumbers;
  file.applyPageNumbers = next;

  if (next) {
    if (!state.pageNumbers.enabled) {
      state.pageNumbers.enabled = true;
    }
  } else if (state.files.length <= 1) {
    state.pageNumbers.enabled = false;
  }
  renderFileGrid();
}

async function setAllFilesBookmarks(enabled) {
  state.files.forEach((f) => {
    if (!f.needsPassword) f.applyBookmarks = enabled;
  });
  if (enabled && !state.bookmarksEnabled) {
    state.bookmarksEnabled = true;
    if (state.openMode === "keep") state.openMode = "UseOutlines";
  }
  renderFileGrid();
  if (enabled) {
    await ensureBookmarksExtractedForEnabledFiles();
  }
}

function setAllFilesPageNumbers(enabled) {
  state.files.forEach((f) => {
    if (!f.needsPassword) f.applyPageNumbers = enabled;
  });
  if (enabled && !state.pageNumbers.enabled) {
    state.pageNumbers.enabled = true;
  }
  renderFileGrid();
}

function syncSidebarUI() {
  const isCustom = state.preset === "custom";
  const isNone = state.preset === "none";
  document.querySelectorAll(".preset-card").forEach((card) => {
    const p = card.dataset.preset;
    const selected = (!state.targetEnabled || isNone) && state.preset === p;
    card.classList.toggle("is-selected", selected);
    const radio = card.querySelector('input[type="radio"]');
    if (radio) radio.checked = selected;
  });

  el.customActivePill.hidden = !isCustom || state.targetEnabled || isNone;

  if (isNone) {
    el.modeSummaryText.textContent = PRESET_DEFAULTS.none.summary;
  } else if (state.targetEnabled) {
    const kb = getTargetSizeKb();
    el.modeSummaryText.textContent = `目標 ${kb ? formatBytes(kb * 1024) : "-"} 以下に自動最適化`;
  } else if (isCustom) {
    el.modeSummaryText.textContent = `カスタム設定（${state.custom.dpi} DPI / Q${state.custom.jpeg_quality}）`;
  } else {
    el.modeSummaryText.textContent = PRESET_DEFAULTS[state.preset]?.summary || "";
  }

  // Bookmarks & Open Mode
  el.bookmarksToggle.checked = state.bookmarksEnabled;
  el.bookmarksPanel.hidden = !state.bookmarksEnabled;
  const totalBm = getTotalActiveBookmarks();
  el.bookmarksCountBadge.textContent = state.isExtractingBookmarks ? "解析中..." : `${totalBm}件`;
  el.bookmarksCountBadge.classList.toggle("is-active", totalBm > 0);
  el.openBookmarksModalBtn.disabled = state.files.filter((f) => !f.needsPassword).length === 0 || state.isExtractingBookmarks;
  el.openModeSelect.value = state.openMode;
  el.bmModalOpenOutlines.checked = state.openMode === "UseOutlines";

  // Page numbers
  el.pageNumToggle.checked = state.pageNumbers.enabled;
  el.pageNumPanel.hidden = !state.pageNumbers.enabled;
  el.pageNumFormat.value = state.pageNumbers.format;
  el.pageNumExample.textContent = `例: ${getPageNumberExample()}`;
  document.querySelectorAll(".pn-chip").forEach((chip) => {
    chip.classList.toggle("is-active", chip.dataset.format === state.pageNumbers.format);
  });
  document.querySelectorAll(".pos-cell").forEach((cell) => {
    cell.classList.toggle("is-active", cell.dataset.pos === state.pageNumbers.position);
  });
  el.pageNumSkipFirst.checked = state.pageNumbers.skipFirstPage;
  el.pageNumStartPage.value = String(state.pageNumbers.startFromPage);
  el.pageNumStartNum.value = String(state.pageNumbers.startNumber);
  el.pageNumSize.value = String(state.pageNumbers.fontSize);
  el.pageNumSizeReadout.textContent = `${state.pageNumbers.fontSize} pt`;
  el.pageNumColor.value = state.pageNumbers.colorHex;
  document.querySelectorAll(".swatch").forEach((sw) => {
    sw.classList.toggle("is-active", sw.dataset.color.toLowerCase() === state.pageNumbers.colorHex.toLowerCase());
  });
  el.pageNumBg.checked = state.pageNumbers.backgroundBox;
  el.pageNumMarginY.value = String(state.pageNumbers.marginY);
  el.pageNumMarginYReadout.textContent = String(state.pageNumbers.marginY);
  el.pageNumMarginX.value = String(state.pageNumbers.marginX);
  el.pageNumMarginXReadout.textContent = String(state.pageNumbers.marginX);

  renderTargetFileChips();

  el.dpiRange.value = String(state.custom.dpi);
  el.dpiReadout.textContent = `${state.custom.dpi} DPI`;
  el.qualityRange.value = String(state.custom.jpeg_quality);
  el.qualityReadout.textContent = `Q ${state.custom.jpeg_quality}`;
  el.downsampleSelect.value = state.custom.downsample_type;
  el.grayscaleCheck.checked = state.custom.grayscale;
  el.stripMetadataCheck.checked = state.custom.strip_metadata;
  el.linearizeCheck.checked = state.custom.linearize;

  el.targetSizeToggle.checked = state.targetEnabled && !isNone;
  el.targetSizeToggle.disabled = isNone;
  el.targetSizePanel.hidden = !state.targetEnabled || isNone;
  el.unitKbBtn.classList.toggle("is-active", state.targetUnit === "KB");
  el.unitMbBtn.classList.toggle("is-active", state.targetUnit === "MB");

  const currentKb = getTargetSizeKb();
  document.querySelectorAll(".size-chip").forEach((chip) => {
    chip.classList.toggle("is-active", currentKb !== null && Number(chip.dataset.kb) === Math.round(currentKb));
  });

  const hasLocked = state.files.some((f) => f.needsPassword);
  const hasAnyBookmarks = state.bookmarksEnabled && getEnabledBookmarkFiles().length > 0;
  const hasAnyPageNumbers = state.pageNumbers.enabled && getEnabledPageNumFiles().length > 0;
  const hasEnhancements = hasAnyBookmarks || hasAnyPageNumbers || state.openMode !== "keep";
  el.lockedWarning.hidden = !hasLocked;
  el.compressBtn.disabled = state.isCompressing || state.files.length === 0 || hasLocked;
  el.headerResetBtn.disabled = state.isCompressing;

  if (isNone) {
    el.compressBtnLabel.textContent = state.files.length > 1
      ? `${state.files.length} 件のPDFに加工を適用`
      : hasEnhancements ? "しおり・ページ番号を適用する" : "PDFを出力する";
  } else if (hasEnhancements) {
    el.compressBtnLabel.textContent = state.files.length > 1
      ? `${state.files.length} 件のPDFを圧縮・加工`
      : "PDFを圧縮・加工する";
  } else {
    el.compressBtnLabel.textContent = state.files.length > 1
      ? `${state.files.length} 件のPDFを圧縮する`
      : "PDFを圧縮する";
  }
}

function applyPreset(presetName) {
  state.preset = presetName;
  if (presetName === "none") {
    state.targetEnabled = false;
  } else {
    state.targetEnabled = false;
    const def = PRESET_DEFAULTS[presetName];
    if (def) {
      state.custom.dpi = def.dpi;
      state.custom.jpeg_quality = def.jpeg_quality;
      state.custom.strip_metadata = def.strip_metadata;
    }
  }
  syncSidebarUI();
}

function markCustomChanged() {
  state.preset = "custom";
  syncSidebarUI();
}

function renderFileGrid() {
  const prevScrollTop = el.fileGrid.scrollTop;
  const totalBytes = state.files.reduce((sum, f) => sum + (f.size || 0), 0);
  const isMulti = state.files.length > 1;
  el.fileCountPill.textContent = `${state.files.length} 件`;
  el.totalUploadSize.textContent = `合計 ${formatBytes(totalBytes)}`;
  el.fileGrid.classList.toggle("is-multi", isMulti);
  el.fileGrid.innerHTML = "";

  state.files.forEach((file) => {
    const card = document.createElement("article");
    card.className = `file-card${file.needsPassword ? " is-locked" : ""}`;
    card.dataset.fileId = file.file_id;

    const thumbHtml = file.thumbnailUrl
      ? `<img src="${escapeHtml(file.thumbnailUrl)}" alt="${escapeHtml(file.filename)} の1ページ目プレビュー" loading="lazy" />`
      : file.needsPassword
        ? `<div class="thumb-placeholder">
             <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#d97706" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
               <rect x="4" y="11" width="16" height="10" rx="2"/>
               <path d="M8 11V7a4 4 0 0 1 8 0v4"/>
             </svg>
             ${isMulti ? "" : "<span>パスワード保護</span>"}
           </div>`
        : `<div class="thumb-placeholder">
             <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6">
               <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/>
               <path d="M14 2v6h6"/>
             </svg>
             ${isMulti ? "" : "<span>プレビューなし</span>"}
           </div>`;

    const imgBadge = file.imageCount > 0 ? `<span class="meta-chip is-dpi">画像 ${file.imageCount}点</span>` : "";
    const pagesBadge = file.pages > 0 ? `<span class="meta-chip">${file.pages} ページ</span>` : "";
    const sizeLabelBadge =
      file.pageSizeLabel && file.pageSizeLabel !== "不明"
        ? `<span class="meta-chip">${escapeHtml(file.pageSizeLabel)}</span>`
        : "";

    const bmOn = state.bookmarksEnabled && Boolean(file.applyBookmarks);
    const pnOn = state.pageNumbers.enabled && Boolean(file.applyPageNumbers);
    const activeBmCount = countActiveBookmarksForFile(file);
    const bmToggleLabel = bmOn && activeBmCount > 0 ? `しおり (${activeBmCount})` : "しおり";
    const bmButtonHtml = !file.needsPassword
      ? `<div class="file-card-actions">
           <div class="file-opt-toggles" role="group" aria-label="${escapeHtml(file.filename)} の適用オプション">
             <button type="button" class="file-opt-chip${bmOn ? " is-on" : ""}" data-action="toggle-bookmarks" aria-pressed="${String(bmOn)}" title="このPDFにしおりを付けるか切替">
               <span class="file-opt-check">${MINI_CHECK_SVG}</span>
               <span>${bmToggleLabel}</span>
             </button>
             <button type="button" class="file-opt-chip${pnOn ? " is-on" : ""}" data-action="toggle-page-numbers" aria-pressed="${String(pnOn)}" title="このPDFにページ番号を付けるか切替">
               <span class="file-opt-check">${MINI_CHECK_SVG}</span>
               <span>ページ番号</span>
             </button>
           </div>
           <button type="button" class="file-bm-btn${bmOn && activeBmCount > 0 ? " has-bookmarks" : ""}" data-action="edit-bookmarks">
             <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
               <path d="M5 3.5h10a1 1 0 0 1 1 1V17l-6-3.4L4 17V4.5a1 1 0 0 1 1-1Z"/>
             </svg>
             <span>${bmOn && activeBmCount > 0 ? `しおり内容を編集 (${activeBmCount}件)` : "しおり内容を編集"}</span>
           </button>
         </div>`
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
        <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <path d="M5 5l10 10M15 5 5 15"/>
        </svg>
      </button>
      <div class="file-card-head">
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
          ${isMulti ? "" : `${unlockHtml}${bmButtonHtml}`}
        </div>
      </div>
      ${isMulti ? `<div class="file-card-extra">${unlockHtml}${bmButtonHtml}</div>` : ""}
    `;

    card.querySelector('[data-action="remove"]').addEventListener("click", () => removeFile(file.file_id));

    const toggleBmBtn = card.querySelector('[data-action="toggle-bookmarks"]');
    if (toggleBmBtn) {
      toggleBmBtn.addEventListener("click", () => toggleFileBookmarks(file.file_id));
    }

    const togglePnBtn = card.querySelector('[data-action="toggle-page-numbers"]');
    if (togglePnBtn) {
      togglePnBtn.addEventListener("click", () => toggleFilePageNumbers(file.file_id));
    }

    const bmBtn = card.querySelector('[data-action="edit-bookmarks"]');
    if (bmBtn) {
      bmBtn.addEventListener("click", async () => {
        file.applyBookmarks = true;
        if (!state.bookmarksEnabled) {
          state.bookmarksEnabled = true;
          if (state.openMode === "keep") state.openMode = "UseOutlines";
        }
        await openBookmarkModal(file.file_id);
      });
    }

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
          if (state.bookmarksEnabled && file.applyBookmarks && !file.extracted) {
            await ensureBookmarksExtractedForFile(file);
          }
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
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M12 5v14M5 12h14"/>
    </svg>
    <span>PDFファイルを追加</span>
  `;
  addCard.addEventListener("click", () => el.fileInput.click());
  el.fileGrid.appendChild(addCard);

  el.fileGrid.scrollTop = prevScrollTop;
  syncSidebarUI();
}

function removeFile(fileId) {
  const target = state.files.find((f) => f.file_id === fileId);
  if (target?.thumbnailUrl) URL.revokeObjectURL(target.thumbnailUrl);
  clearBmPreviewCacheForFile(fileId);
  state.files = state.files.filter((f) => f.file_id !== fileId);
  if (state.files.length === 0) {
    revokeResultsUrls();
    state.results = [];
    switchView("hero");
  } else {
    if (state.files.length === 1) {
      state.bookmarksEnabled = Boolean(state.files[0].applyBookmarks);
      state.pageNumbers.enabled = Boolean(state.files[0].applyPageNumbers);
    }
    renderFileGrid();
  }
}

function clearBmPreviewCacheForFile(fileId) {
  for (const key of state.bmEditor.previewCache.keys()) {
    if (key.startsWith(`${fileId}_`)) state.bmEditor.previewCache.delete(key);
  }
}

function clearAllFiles() {
  state.files.forEach((f) => {
    if (f.thumbnailUrl) URL.revokeObjectURL(f.thumbnailUrl);
  });
  revokeResultsUrls();
  state.bmEditor.previewCache.clear();
  state.files = [];
  state.results = [];
  switchView("hero");
}

function resetApp() {
  if (state.isCompressing || state.isUploading) return;
  if (!el.bookmarkModal.hidden) closeBookmarkModal();
  state.compare.result = null;
  state.files.forEach((f) => {
    if (f.thumbnailUrl) URL.revokeObjectURL(f.thumbnailUrl);
  });
  revokeResultsUrls();
  state.bmEditor.previewCache.clear();
  state.files = [];
  state.results = [];
  el.fileInput.value = "";
  state.preset = "recommended";
  state.targetEnabled = false;
  state.targetUnit = "MB";
  el.targetSizeValue.value = "1";
  state.bookmarksEnabled = false;
  state.openMode = "keep";
  state.pageNumbers = defaultPageNumbers();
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
        const rec = {
          file_id: makeId(),
          filename: f.name || "document.pdf",
          bytes,
          password: null,
          applyBookmarks: Boolean(state.bookmarksEnabled),
          applyPageNumbers: Boolean(state.pageNumbers.enabled),
          ...info,
        };
        state.files.push(rec);
        addedCount++;
      } catch (err) {
        showToast(`「${f.name}」の解析に失敗しました: ${err.message}`, "error", 5000);
      }
    }

    if (addedCount > 0) {
      renderFileGrid();
      switchView("workspace");
      showToast(`${addedCount} 件のPDFを読み込みました`, "success");
      if (state.bookmarksEnabled) {
        await ensureBookmarksExtractedForEnabledFiles();
      }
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
      applyBookmarks: Boolean(state.bookmarksEnabled),
      applyPageNumbers: Boolean(state.pageNumbers.enabled),
      ...info,
    });
    renderFileGrid();
    switchView("workspace");
    showToast("サンプルPDFを読み込みました", "success");
    if (state.bookmarksEnabled) {
      await ensureBookmarksExtractedForEnabledFiles();
    }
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
  if (state.preset !== "none" && state.targetEnabled && targetKb === null) {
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
  el.progressStatusText.textContent = state.preset === "none" ? "加工処理を準備中..." : "Ghostscript WASMエンジンを準備中...";

  if (state.bookmarksEnabled) {
    await ensureBookmarksExtractedForEnabledFiles();
  }

  const total = state.files.length;
  let hadError = false;

  for (let i = 0; i < total; i++) {
    const file = state.files[i];
    const basePct = Math.round((i / total) * 100);
    el.progressStatusText.textContent = `${state.preset === "none" ? "加工中" : "圧縮中"} (${i + 1}/${total}): ${file.filename}`;
    el.progressPercentText.textContent = `${basePct}%`;
    el.progressBarFill.style.width = `${Math.max(10, basePct + Math.round(25 / total))}%`;

    const applyBm = Boolean(state.bookmarksEnabled && file.applyBookmarks);
    const applyPn = Boolean(state.pageNumbers.enabled && file.applyPageNumbers);

    const activeBookmarks =
      applyBm && Array.isArray(file.bookmarks)
        ? file.bookmarks
            .filter((b) => b.enabled && String(b.title || "").trim().length > 0)
            .map((b) => ({
              title: String(b.title).trim(),
              pageIndex: b.pageIndex,
              level: b.level === 2 ? 2 : 1,
            }))
        : null;

    const effectiveOpenMode =
      state.openMode === "UseOutlines" && state.bookmarksEnabled && !applyBm ? "keep" : state.openMode;

    const enhancements = {
      bookmarks: activeBookmarks && activeBookmarks.length > 0 ? activeBookmarks : null,
      pageNumbers: applyPn ? { ...state.pageNumbers, enabled: true } : null,
      openMode: effectiveOpenMode,
    };

    try {
      const res = await compressPdfInBrowser({
        bytes: file.bytes,
        preset: state.preset,
        custom: { ...state.custom },
        targetSizeKb: state.preset === "none" ? null : targetKb,
        password: file.password,
        enhancements,
        onProgress: (p) => {
          const inner = p.totalSteps > 0 ? p.step / p.totalSteps : 0.5;
          const pct = Math.min(99, Math.round(((i + inner * 0.9) / total) * 100));
          el.progressPercentText.textContent = `${pct}%`;
          el.progressBarFill.style.width = `${Math.max(12, pct)}%`;
          el.progressStatusText.textContent = `${p.message} (${i + 1}/${total})`;
        },
      });

      const baseName = (file.filename || "document.pdf").replace(/\.pdf$/i, "") || "document";
      const outName = state.preset === "none" ? `${baseName}_edited.pdf` : `${baseName}_compressed.pdf`;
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
        bookmarks_count: res.bookmarksCount || 0,
        page_numbers_applied: res.pageNumbersApplied || 0,
        open_mode_applied: res.openModeApplied || null,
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
      showToast(err.message || `「${file.filename}」の処理に失敗しました。`, "error", 5200);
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
  el.summarySavedPill.textContent = totalSaved > 0
    ? `${formatBytes(totalSaved)} 削減`
    : state.preset === "none" ? "加工適用済み" : "すでに最適化済み";

  if (state.results.length === 1) {
    const single = state.results[0];
    const hadEnhancements =
      single.bookmarks_count > 0 || single.page_numbers_applied > 0 || Boolean(single.open_mode_applied);
    if (state.preset === "none") {
      el.resultsTitle.textContent = "PDFの加工が完了しました";
      el.primaryDownloadLabel.textContent = "加工済みPDFをダウンロード";
    } else if (hadEnhancements) {
      el.resultsTitle.textContent = "PDFの圧縮・加工が完了しました";
      el.primaryDownloadLabel.textContent = "処理済みPDFをダウンロード";
    } else {
      el.resultsTitle.textContent = "PDFの圧縮が完了しました";
      el.primaryDownloadLabel.textContent = "圧縮済みPDFをダウンロード";
    }
  } else {
    el.resultsTitle.textContent = `${state.results.length} 件のPDFの処理が完了しました`;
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
    if (res.bookmarks_count > 0) {
      badges.push(`<span class="badge-inline badge-green">しおり ${res.bookmarks_count}件</span>`);
    }
    if (res.page_numbers_applied > 0) {
      badges.push(`<span class="badge-inline badge-neutral">ページ番号 (${res.page_numbers_applied}頁)</span>`);
    }
    if (res.open_mode_applied === "UseOutlines") {
      badges.push(`<span class="badge-inline badge-neutral">しおり自動表示</span>`);
    } else if (res.open_mode_applied === "UseNone") {
      badges.push(`<span class="badge-inline badge-neutral">本文のみ表示</span>`);
    }
    if (res.grayscale) {
      badges.push(`<span class="badge-inline badge-neutral">グレースケール</span>`);
    }

    const row = document.createElement("article");
    row.className = "result-row";
    row.dataset.resultId = res.result_id;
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
        <button type="button" class="btn-secondary btn-sm" data-action="compare">比較表示</button>
        <a class="btn-primary btn-sm" href="${escapeHtml(res.download_url)}" download="${escapeHtml(res.output_filename)}" style="text-decoration:none;">
          ダウンロード
        </a>
      </div>
    `;

    row.querySelector('[data-action="compare"]').addEventListener("click", () => showInlineCompare(res, true));
    el.resultList.appendChild(row);
  });

  if (state.results.length > 1) {
    el.compareFileSelect.innerHTML = "";
    state.results.forEach((r) => {
      const opt = document.createElement("option");
      opt.value = r.result_id;
      opt.textContent = r.filename;
      el.compareFileSelect.appendChild(opt);
    });
    el.compareFileSelect.hidden = false;
    el.compareFilename.hidden = true;
  } else {
    el.compareFileSelect.hidden = true;
    el.compareFilename.hidden = false;
  }

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.resultList.querySelectorAll(".size-bar-after").forEach((bar) => {
        bar.style.width = bar.dataset.targetWidth || "100%";
      });
    });
  });

  if (state.results.length > 0) {
    showInlineCompare(state.results[0], false);
  } else {
    el.inlineCompareSection.hidden = true;
  }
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
    a.download = state.preset === "none" ? "processed_pdfs.zip" : "compressed_pdfs.zip";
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

// ==================== INLINE COMPARISON VIEW ====================
function showInlineCompare(result, shouldScroll = false) {
  const srcFile = state.files.find((f) => f.file_id === result.file_id);
  if (!srcFile) {
    el.compareError.textContent = "比較元のPDFデータが見つかりません。";
    el.compareError.hidden = false;
    return;
  }

  state.compare.result = result;
  state.compare.srcBytes = srcFile.bytes;
  state.compare.srcPassword = srcFile.password;
  state.compare.page = 1;
  state.compare.split = 50;

  el.compareFilename.textContent = result.filename;
  if (!el.compareFileSelect.hidden) {
    el.compareFileSelect.value = result.result_id;
  }
  el.compareOrigSize.textContent = formatBytes(result.original_size);
  el.compareCompSize.textContent = formatBytes(result.compressed_size);
  el.comparePct.textContent = result.saved_bytes > 0 ? `-${result.reduction_percent.toFixed(1)}%` : "0%";
  el.inlineCompareSection.hidden = false;

  el.resultList.querySelectorAll(".result-row").forEach((r) => {
    r.classList.toggle("is-comparing", r.dataset.resultId === result.result_id);
  });

  setCompareMode(state.compare.mode || "slider");
  setCompareZoom(state.compare.zoom || 100);
  setSplit(50);
  loadComparePage(1);

  if (shouldScroll) {
    el.inlineCompareSection.scrollIntoView({ behavior: "smooth", block: "start" });
  }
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

// ==================== BOOKMARK EXTRACTION & EDITOR MODAL ====================
function buildAutoBookmarksFromExtracted(extracted) {
  if (!extracted || !Array.isArray(extracted.pages)) return [];
  return extracted.pages.map((pg) => ({
    id: makeId(),
    enabled: true,
    pageIndex: pg.pageNumber - 1,
    title: pg.suggestedTitle || `ページ ${pg.pageNumber}`,
    level: 1,
    isExtra: false,
  }));
}

async function ensureBookmarksExtractedForFile(file) {
  if (!file || file.needsPassword || file.extracted) return file;
  const extracted = await extractPagesAndOutlines(file.bytes, file.password || undefined);
  file.extracted = extracted;
  file.existingBookmarks = extracted.existingBookmarks || [];
  if (!Array.isArray(file.bookmarks) || file.bookmarks.length === 0) {
    file.bookmarks = buildAutoBookmarksFromExtracted(extracted);
  }
  return file;
}

async function ensureBookmarksExtractedForEnabledFiles() {
  if (state.isExtractingBookmarks) return;
  const attempted = new Set();
  const hasNext = () =>
    state.files.some((f) => !f.needsPassword && f.applyBookmarks && !f.extracted && !attempted.has(f.file_id));
  if (!hasNext()) return;

  state.isExtractingBookmarks = true;
  syncSidebarUI();
  try {
    while (hasNext()) {
      const f = state.files.find(
        (item) => !item.needsPassword && item.applyBookmarks && !item.extracted && !attempted.has(item.file_id)
      );
      if (!f) break;
      attempted.add(f.file_id);
      try {
        await ensureBookmarksExtractedForFile(f);
      } catch (err) {
        showToast(`「${f.filename}」のテキスト抽出に失敗しました: ${err.message}`, "error", 4500);
      }
    }
  } finally {
    state.isExtractingBookmarks = false;
    renderFileGrid();
    syncSidebarUI();
  }
}

function getEditingFile() {
  return state.files.find((f) => f.file_id === state.bmEditor.fileId) || null;
}

function updateBmModalHeaderCounts(file) {
  const total = file?.bookmarks?.length || 0;
  const active = countActiveBookmarksForFile(file);
  el.bmActiveCount.textContent = `${active} / ${total} 件`;
  el.bmImportExistingBtn.hidden = !(file?.existingBookmarks?.length > 0);
  el.bmModalOpenOutlines.checked = state.openMode === "UseOutlines";
  el.bmModalFileEnableWrap.hidden = state.files.length <= 1;
  el.bmModalFileEnable.checked = Boolean(file?.applyBookmarks);
  el.bmBody?.classList.toggle("is-file-disabled", Boolean(file && !file.applyBookmarks));
}

function ensureFileBookmarksEnabledFromModal(file) {
  if (!file || file.applyBookmarks) return;
  file.applyBookmarks = true;
  if (!state.bookmarksEnabled) {
    state.bookmarksEnabled = true;
    if (state.openMode === "keep") state.openMode = "UseOutlines";
  }
  const unlockedFiles = state.files.filter((f) => !f.needsPassword);
  renderBmFileSelector(unlockedFiles, file.file_id);
  updateBmModalHeaderCounts(file);
  renderFileGrid();
}

async function loadBmPagePreview(file, pageNumber) {
  if (!file) return;
  const key = `${file.file_id}_p${pageNumber}`;
  if (state.bmEditor.previewCache.has(key)) {
    el.bmPreviewLoading.hidden = true;
    el.bmPagePreview.src = state.bmEditor.previewCache.get(key);
    el.bmPagePreview.hidden = false;
    return;
  }

  el.bmPreviewLoading.hidden = false;
  el.bmPagePreview.hidden = true;
  try {
    const dataUrl = await renderPageToDataUrl(file.bytes, pageNumber, 110, file.password || undefined);
    state.bmEditor.previewCache.set(key, dataUrl);
    const curFile = getEditingFile();
    const curEntry = curFile?.bookmarks?.[state.bmEditor.activeIndex];
    if (curFile?.file_id === file.file_id && curEntry && curEntry.pageIndex + 1 === pageNumber) {
      el.bmPagePreview.src = dataUrl;
      el.bmPagePreview.hidden = false;
    }
  } catch {
    el.bmPagePreview.hidden = true;
  } finally {
    el.bmPreviewLoading.hidden = true;
  }
}

function applyTitleToActiveBookmark(newTitle) {
  const file = getEditingFile();
  if (!file || !Array.isArray(file.bookmarks)) return;
  const idx = state.bmEditor.activeIndex;
  const entry = file.bookmarks[idx];
  if (!entry) return;
  const clean = String(newTitle || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!clean) return;
  entry.title = clean;
  entry.enabled = true;
  ensureFileBookmarksEnabledFromModal(file);

  const input = el.bmListScroll.querySelector(`.bm-row[data-index="${idx}"] .bm-title-input`);
  if (input) input.value = clean;
  const cb = el.bmListScroll.querySelector(`.bm-row[data-index="${idx}"] input[type="checkbox"]`);
  if (cb) cb.checked = true;
  el.bmListScroll.querySelector(`.bm-row[data-index="${idx}"]`)?.classList.remove("is-disabled");
  updateBmModalHeaderCounts(file);
  syncSidebarUI();
  showToast(`P.${entry.pageIndex + 1} のしおり名を更新しました`, "success", 1800);
}

function renderBmInspector(file) {
  if (!file || !file.bookmarks?.length) {
    el.bmInspectorTitle.textContent = "ページ内容";
    el.bmCandidateChips.innerHTML = "";
    el.bmTextLines.innerHTML = '<div class="bm-empty-note">しおり項目を選択してください</div>';
    el.bmPagePreview.hidden = true;
    return;
  }

  const idx = Math.max(0, Math.min(file.bookmarks.length - 1, state.bmEditor.activeIndex));
  state.bmEditor.activeIndex = idx;
  const entry = file.bookmarks[idx];
  const pageNumber = entry.pageIndex + 1;
  const pageInfo = file.extracted?.pages?.[entry.pageIndex] || null;

  el.bmInspectorTitle.textContent = `P.${pageNumber} のページ内容`;

  el.bmCandidateChips.innerHTML = "";
  const candidates = pageInfo?.candidates || [];
  if (candidates.length === 0) {
    const empty = document.createElement("span");
    empty.className = "bm-empty-note";
    empty.style.padding = "4px 0";
    empty.textContent = "テキスト候補なし（スキャン画像など）";
    el.bmCandidateChips.appendChild(empty);
  } else {
    candidates.forEach((cand) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bm-cand-chip";
      btn.textContent = cand;
      btn.title = cand;
      btn.addEventListener("click", () => applyTitleToActiveBookmark(cand));
      el.bmCandidateChips.appendChild(btn);
    });
  }

  el.bmTextLines.innerHTML = "";
  const lines = pageInfo?.lines || [];
  if (lines.length === 0) {
    const note = document.createElement("div");
    note.className = "bm-empty-note";
    note.textContent = "選択可能なテキストが見つかりませんでした。下のプレビューを見ながら手入力できます。";
    el.bmTextLines.appendChild(note);
  } else {
    const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
    const medianSize = sizes[Math.floor(sizes.length / 2)] || 10;

    lines.slice(0, 80).forEach((line) => {
      const row = document.createElement("div");
      row.className = "bm-line-item";

      const span = document.createElement("span");
      span.className = `bm-line-text${line.fontSize >= medianSize * 1.2 ? " is-heading" : ""}`;
      span.textContent = line.text;

      const applyBtn = document.createElement("button");
      applyBtn.type = "button";
      applyBtn.className = "bm-line-apply";
      applyBtn.textContent = "適用";
      applyBtn.addEventListener("click", () => applyTitleToActiveBookmark(line.text));

      row.appendChild(span);
      row.appendChild(applyBtn);
      el.bmTextLines.appendChild(row);
    });
  }

  loadBmPagePreview(file, pageNumber);
}

function selectBmRow(index, focusInput = false) {
  const file = getEditingFile();
  if (!file || !file.bookmarks?.length) return;
  const clamped = Math.max(0, Math.min(file.bookmarks.length - 1, index));
  state.bmEditor.activeIndex = clamped;

  el.bmListScroll.querySelectorAll(".bm-row").forEach((row) => {
    row.classList.toggle("is-active", Number(row.dataset.index) === clamped);
  });

  if (focusInput) {
    const input = el.bmListScroll.querySelector(`.bm-row[data-index="${clamped}"] .bm-title-input`);
    if (input) {
      input.focus();
      input.scrollIntoView({ block: "nearest" });
    }
  }
  renderBmInspector(file);
}

function renderBmList(file) {
  el.bmListScroll.innerHTML = "";
  if (!file || !Array.isArray(file.bookmarks) || file.bookmarks.length === 0) {
    el.bmListScroll.innerHTML = '<div class="bm-empty-note">しおり項目がありません。「ページ上部から自動生成」または「＋ 選択ページに追加」を押してください。</div>';
    updateBmModalHeaderCounts(file);
    renderBmInspector(file);
    return;
  }

  file.bookmarks.forEach((entry, idx) => {
    const row = document.createElement("div");
    row.className = `bm-row${entry.level === 2 ? " is-level-2" : ""}${idx === state.bmEditor.activeIndex ? " is-active" : ""}${!entry.enabled ? " is-disabled" : ""}`;
    row.dataset.index = String(idx);

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = Boolean(entry.enabled);
    cb.setAttribute("aria-label", `P.${entry.pageIndex + 1} のしおりを有効化`);
    cb.addEventListener("change", () => {
      entry.enabled = cb.checked;
      if (cb.checked) ensureFileBookmarksEnabledFromModal(file);
      row.classList.toggle("is-disabled", !entry.enabled);
      updateBmModalHeaderCounts(file);
      syncSidebarUI();
    });

    const pageTag = document.createElement("span");
    pageTag.className = "bm-page-tag";
    pageTag.textContent = `P.${entry.pageIndex + 1}`;
    pageTag.addEventListener("click", () => selectBmRow(idx, true));

    const input = document.createElement("input");
    input.type = "text";
    input.className = "bm-title-input";
    input.value = entry.title || "";
    input.maxLength = 100;
    input.placeholder = `ページ ${entry.pageIndex + 1} のしおり名`;
    input.addEventListener("focus", () => {
      if (state.bmEditor.activeIndex !== idx) {
        selectBmRow(idx, false);
      }
    });
    input.addEventListener("input", () => {
      entry.title = input.value;
      updateBmModalHeaderCounts(file);
      syncSidebarUI();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "ArrowDown") {
        if (idx + 1 < file.bookmarks.length) {
          e.preventDefault();
          selectBmRow(idx + 1, true);
        }
      } else if (e.key === "ArrowUp") {
        if (idx - 1 >= 0) {
          e.preventDefault();
          selectBmRow(idx - 1, true);
        }
      }
    });

    const levelBtn = document.createElement("button");
    levelBtn.type = "button";
    levelBtn.className = `bm-level-btn${entry.level === 2 ? " is-sub" : ""}`;
    levelBtn.textContent = entry.level === 2 ? "Lv.2" : "Lv.1";
    levelBtn.title = "階層を切替（Lv.1 大見出し / Lv.2 小見出し）";
    levelBtn.addEventListener("click", () => {
      entry.level = entry.level === 2 ? 1 : 2;
      levelBtn.textContent = entry.level === 2 ? "Lv.2" : "Lv.1";
      levelBtn.classList.toggle("is-sub", entry.level === 2);
      row.classList.toggle("is-level-2", entry.level === 2);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "bm-del-btn";
    delBtn.title = "このしおり項目を削除";
    delBtn.setAttribute("aria-label", `P.${entry.pageIndex + 1} のしおり項目を削除`);
    delBtn.innerHTML = '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5l10 10M15 5 5 15"/></svg>';
    delBtn.addEventListener("click", () => {
      file.bookmarks.splice(idx, 1);
      if (state.bmEditor.activeIndex >= file.bookmarks.length) {
        state.bmEditor.activeIndex = Math.max(0, file.bookmarks.length - 1);
      }
      renderBmList(file);
      syncSidebarUI();
    });

    row.appendChild(cb);
    row.appendChild(pageTag);
    row.appendChild(input);
    row.appendChild(levelBtn);
    row.appendChild(delBtn);
    el.bmListScroll.appendChild(row);
  });

  updateBmModalHeaderCounts(file);
  renderBmInspector(file);
}

function renderBmFileSelector(unlockedFiles, selectedFileId) {
  if (unlockedFiles.length > 1) {
    el.bmFileSelect.hidden = false;
    el.bmFilename.hidden = true;
    el.bmFileSelect.innerHTML = "";
    unlockedFiles.forEach((f) => {
      const opt = document.createElement("option");
      opt.value = f.file_id;
      opt.textContent = `${f.applyBookmarks ? "✓ " : "− "}${f.filename}${f.applyBookmarks ? "" : "（OFF）"}`;
      opt.selected = f.file_id === selectedFileId;
      el.bmFileSelect.appendChild(opt);
    });
  } else {
    el.bmFileSelect.hidden = true;
    el.bmFilename.hidden = false;
    el.bmFilename.textContent = unlockedFiles[0]?.filename || "";
  }
}

async function openBookmarkModal(targetFileId = null) {
  const unlockedFiles = state.files.filter((f) => !f.needsPassword);
  if (unlockedFiles.length === 0) {
    showToast("先にPDFを読み込むか、パスワードを解除してください。", "info");
    return;
  }

  const chosen =
    unlockedFiles.find((f) => f.file_id === targetFileId) ||
    unlockedFiles.find((f) => f.applyBookmarks) ||
    unlockedFiles[0];
  state.bmEditor.fileId = chosen.file_id;
  state.bmEditor.activeIndex = 0;
  renderBmFileSelector(unlockedFiles, chosen.file_id);

  el.bookmarkModal.hidden = false;
  document.body.style.overflow = "hidden";
  el.bmListScroll.innerHTML = '<div class="bm-empty-note">ページの見出しと本文を抽出しています...</div>';

  try {
    await ensureBookmarksExtractedForFile(chosen);
    syncSidebarUI();
    renderFileGrid();
    renderBmList(chosen);
    el.bmCloseBtn.focus();
  } catch (err) {
    el.bmListScroll.innerHTML = `<div class="bm-empty-note">テキスト抽出エラー: ${escapeHtml(err.message)}</div>`;
  }
}

function closeBookmarkModal() {
  el.bookmarkModal.hidden = true;
  document.body.style.overflow = "";
  renderFileGrid();
  syncSidebarUI();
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

  el.compareFileSelect.addEventListener("change", () => {
    const found = state.results.find((r) => r.result_id === el.compareFileSelect.value);
    if (found) showInlineCompare(found, false);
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
    if (e.key === "Escape" && !el.bookmarkModal.hidden) {
      closeBookmarkModal();
    }
  });

  // Bookmarks & Open Mode sidebar controls
  el.bookmarksToggle.addEventListener("change", async () => {
    const checked = el.bookmarksToggle.checked;
    state.bookmarksEnabled = checked;
    state.files.forEach((f) => {
      if (!f.needsPassword) f.applyBookmarks = checked;
    });
    if (checked && state.openMode === "keep") {
      state.openMode = "UseOutlines";
    }
    renderFileGrid();
    if (checked && state.files.some((f) => !f.needsPassword && !f.extracted)) {
      await ensureBookmarksExtractedForEnabledFiles();
      showToast("ページ上部・見出しからしおり名を自動生成しました", "success", 2800);
    }
  });

  el.bmTargetAllBtn.addEventListener("click", () => setAllFilesBookmarks(true));
  el.bmTargetNoneBtn.addEventListener("click", () => setAllFilesBookmarks(false));

  el.openBookmarksModalBtn.addEventListener("click", () => openBookmarkModal());

  el.openModeSelect.addEventListener("change", () => {
    state.openMode = el.openModeSelect.value;
    syncSidebarUI();
  });

  // Page numbers controls
  el.pageNumToggle.addEventListener("change", () => {
    const checked = el.pageNumToggle.checked;
    state.pageNumbers.enabled = checked;
    state.files.forEach((f) => {
      if (!f.needsPassword) f.applyPageNumbers = checked;
    });
    renderFileGrid();
  });

  el.pnTargetAllBtn.addEventListener("click", () => setAllFilesPageNumbers(true));
  el.pnTargetNoneBtn.addEventListener("click", () => setAllFilesPageNumbers(false));

  document.querySelectorAll(".pn-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.pageNumbers.format = chip.dataset.format;
      syncSidebarUI();
    });
  });

  el.pageNumFormat.addEventListener("input", () => {
    state.pageNumbers.format = el.pageNumFormat.value;
    el.pageNumExample.textContent = `例: ${getPageNumberExample()}`;
    document.querySelectorAll(".pn-chip").forEach((chip) => {
      chip.classList.toggle("is-active", chip.dataset.format === state.pageNumbers.format);
    });
  });

  el.posPreviewPage.querySelectorAll(".pos-cell").forEach((cell) => {
    cell.addEventListener("click", () => {
      state.pageNumbers.position = cell.dataset.pos;
      syncSidebarUI();
    });
  });

  el.pageNumSkipFirst.addEventListener("change", () => {
    state.pageNumbers.skipFirstPage = el.pageNumSkipFirst.checked;
    if (state.pageNumbers.skipFirstPage && state.pageNumbers.startFromPage < 2) {
      state.pageNumbers.startFromPage = 2;
    } else if (!state.pageNumbers.skipFirstPage && state.pageNumbers.startFromPage === 2) {
      state.pageNumbers.startFromPage = 1;
    }
    syncSidebarUI();
  });

  el.pageNumStartPage.addEventListener("input", () => {
    const val = Math.max(1, Math.floor(Number(el.pageNumStartPage.value) || 1));
    state.pageNumbers.startFromPage = val;
    if (val >= 2) state.pageNumbers.skipFirstPage = true;
    else state.pageNumbers.skipFirstPage = false;
    el.pageNumSkipFirst.checked = state.pageNumbers.skipFirstPage;
    el.pageNumExample.textContent = `例: ${getPageNumberExample()}`;
  });

  el.pageNumStartNum.addEventListener("input", () => {
    state.pageNumbers.startNumber = Math.max(0, Math.floor(Number(el.pageNumStartNum.value) || 0));
    el.pageNumExample.textContent = `例: ${getPageNumberExample()}`;
  });

  el.pageNumSize.addEventListener("input", () => {
    state.pageNumbers.fontSize = Number(el.pageNumSize.value);
    el.pageNumSizeReadout.textContent = `${state.pageNumbers.fontSize} pt`;
  });

  document.querySelectorAll(".swatch").forEach((sw) => {
    sw.addEventListener("click", () => {
      state.pageNumbers.colorHex = sw.dataset.color;
      syncSidebarUI();
    });
  });

  el.pageNumColor.addEventListener("input", () => {
    state.pageNumbers.colorHex = el.pageNumColor.value;
    document.querySelectorAll(".swatch").forEach((sw) => {
      sw.classList.toggle("is-active", sw.dataset.color.toLowerCase() === state.pageNumbers.colorHex.toLowerCase());
    });
  });

  el.pageNumBg.addEventListener("change", () => {
    state.pageNumbers.backgroundBox = el.pageNumBg.checked;
  });

  el.pageNumMarginY.addEventListener("input", () => {
    state.pageNumbers.marginY = Number(el.pageNumMarginY.value);
    el.pageNumMarginYReadout.textContent = String(state.pageNumbers.marginY);
  });

  el.pageNumMarginX.addEventListener("input", () => {
    state.pageNumbers.marginX = Number(el.pageNumMarginX.value);
    el.pageNumMarginXReadout.textContent = String(state.pageNumbers.marginX);
  });

  // Bookmark Editor Modal controls
  el.bmCloseBtn.addEventListener("click", closeBookmarkModal);
  el.bmDoneBtn.addEventListener("click", closeBookmarkModal);
  el.bookmarkModal.addEventListener("click", (e) => {
    if (e.target === el.bookmarkModal) closeBookmarkModal();
  });

  el.bmFileSelect.addEventListener("change", () => {
    openBookmarkModal(el.bmFileSelect.value);
  });

  el.bmModalFileEnable.addEventListener("change", () => {
    const file = getEditingFile();
    if (!file) return;
    file.applyBookmarks = el.bmModalFileEnable.checked;
    if (file.applyBookmarks && !state.bookmarksEnabled) {
      state.bookmarksEnabled = true;
      if (state.openMode === "keep") state.openMode = "UseOutlines";
    }
    const unlockedFiles = state.files.filter((f) => !f.needsPassword);
    renderBmFileSelector(unlockedFiles, file.file_id);
    updateBmModalHeaderCounts(file);
    renderFileGrid();
  });

  el.bmModalOpenOutlines.addEventListener("change", () => {
    state.openMode = el.bmModalOpenOutlines.checked ? "UseOutlines" : "keep";
    syncSidebarUI();
  });

  el.bmAutoGenBtn.addEventListener("click", async () => {
    const file = getEditingFile();
    if (!file) return;
    try {
      file.extracted = null;
      await ensureBookmarksExtractedForFile(file);
      file.bookmarks = buildAutoBookmarksFromExtracted(file.extracted);
      ensureFileBookmarksEnabledFromModal(file);
      state.bmEditor.activeIndex = 0;
      renderBmList(file);
      syncSidebarUI();
      showToast("ページ上部・見出しからしおりを再生成しました", "success", 2400);
    } catch (err) {
      showToast(`自動生成エラー: ${err.message}`, "error");
    }
  });

  el.bmImportExistingBtn.addEventListener("click", () => {
    const file = getEditingFile();
    if (!file || !file.existingBookmarks?.length) return;
    file.bookmarks = file.existingBookmarks.map((b) => ({
      id: makeId(),
      enabled: true,
      pageIndex: b.pageIndex,
      title: b.title,
      level: b.level === 2 ? 2 : 1,
      isExtra: false,
    }));
    ensureFileBookmarksEnabledFromModal(file);
    state.bmEditor.activeIndex = 0;
    renderBmList(file);
    syncSidebarUI();
    showToast(`元のしおり（${file.bookmarks.length}件）を取り込みました`, "success", 2400);
  });

  el.bmSelectAllBtn.addEventListener("click", () => {
    const file = getEditingFile();
    if (!file?.bookmarks) return;
    file.bookmarks.forEach((b) => { b.enabled = true; });
    ensureFileBookmarksEnabledFromModal(file);
    renderBmList(file);
    syncSidebarUI();
  });

  el.bmClearAllBtn.addEventListener("click", () => {
    const file = getEditingFile();
    if (!file?.bookmarks) return;
    file.bookmarks.forEach((b) => { b.enabled = false; });
    renderBmList(file);
    syncSidebarUI();
  });

  el.bmAddEntryBtn.addEventListener("click", () => {
    const file = getEditingFile();
    if (!file) return;
    if (!Array.isArray(file.bookmarks)) file.bookmarks = [];
    const cur = file.bookmarks[state.bmEditor.activeIndex];
    const targetPageIndex = cur ? cur.pageIndex : 0;
    const insertAt = cur ? state.bmEditor.activeIndex + 1 : file.bookmarks.length;
    file.bookmarks.splice(insertAt, 0, {
      id: makeId(),
      enabled: true,
      pageIndex: targetPageIndex,
      title: file.extracted?.pages?.[targetPageIndex]?.suggestedTitle || `ページ ${targetPageIndex + 1}`,
      level: 2,
      isExtra: true,
    });
    ensureFileBookmarksEnabledFromModal(file);
    state.bmEditor.activeIndex = insertAt;
    renderBmList(file);
    selectBmRow(insertAt, true);
    syncSidebarUI();
  });

  el.bmApplySelectionBtn.addEventListener("click", () => {
    const selected = window.getSelection()?.toString()?.trim() || "";
    if (!selected) {
      showToast("右側の抽出テキストをドラッグ選択してから押してください", "info", 2800);
      return;
    }
    applyTitleToActiveBookmark(selected);
  });
}

// Engine status subscription + background WASM warm-up
onEngineStatus((status, detail) => {
  el.engineStatus.classList.remove("is-ready", "is-error");
  if (status === "ready") {
    el.engineStatus.classList.add("is-ready");
    el.engineStatusText.textContent = detail ? `エンジン準備完了 (${detail})` : "エンジン準備完了";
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
