import { PDFDocument } from "pdf-lib";
import { enhancePdfBytes } from "./pdf-enhancer.js";

let worker = null;
let reqCounter = 1;
const pending = new Map();
let initStatus = "idle"; // "idle" | "loading" | "ready" | "error"
let initPromise = null;
const statusListeners = new Set();

function getBaseUrl() {
  return new URL("./", window.location.href).href;
}

function setStatus(next, detail = "") {
  initStatus = next;
  statusListeners.forEach((fn) => fn(next, detail));
}

export function onEngineStatus(listener) {
  statusListeners.add(listener);
  listener(initStatus, "");
  return () => statusListeners.delete(listener);
}

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("../workers/gs-worker.js", import.meta.url), { type: "module" });
  worker.addEventListener("message", (event) => {
    const msg = event.data || {};
    const entry = pending.get(msg.id);
    if (!entry) return;

    if (msg.type === "progress") {
      entry.onProgress?.(msg);
      return;
    }

    pending.delete(msg.id);
    if (msg.ok) {
      entry.resolve(msg);
    } else {
      const err = new Error(msg.message || "PDF圧縮中にエラーが発生しました。");
      err.code = msg.code || "COMPRESSION_ERROR";
      entry.reject(err);
    }
  });
  worker.addEventListener("error", (event) => {
    const message = event?.message || "Web Workerの読み込みに失敗しました。";
    setStatus("error", message);
    pending.forEach((entry) => entry.reject(new Error(message)));
    pending.clear();
  });
  return worker;
}

function postRpc(type, payload, transfer = [], onProgress = null) {
  const id = reqCounter++;
  const w = ensureWorker();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    w.postMessage({ id, type, payload }, transfer);
  });
}

export function initGhostscriptEngine() {
  if (initPromise) return initPromise;
  setStatus("loading", "WASMエンジン読込中...");
  initPromise = postRpc("init", { baseUrl: getBaseUrl() })
    .then((res) => {
      const rev = res.version?.revision;
      let ver = "";
      if (rev) {
        const major = Math.floor(rev / 1000);
        const minor = Math.floor((rev % 1000) / 10);
        const patch = rev % 10;
        ver = `v${major}.${String(minor).padStart(2, "0")}.${patch}`;
      }
      setStatus("ready", ver);
      return res;
    })
    .catch((err) => {
      initPromise = null;
      setStatus("error", err.message || "読込エラー");
      throw err;
    });
  return initPromise;
}

async function tryPdfLibObjectStreamPass(bytes) {
  try {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const saved = await doc.save({ useObjectStreams: true, addDefaultPage: false });
    if (saved && saved.byteLength > 100 && saved.byteLength < bytes.byteLength) {
      return new Uint8Array(saved);
    }
  } catch {
    // Keep Ghostscript output unchanged if pdf-lib cannot repackage
  }
  return null;
}

function describeEnhancements(meta) {
  const parts = [];
  if (meta.appliedBookmarksCount > 0) parts.push(`しおり${meta.appliedBookmarksCount}件`);
  if (meta.appliedPageNumbers > 0) parts.push(`ページ番号(${meta.appliedPageNumbers}頁)`);
  if (meta.appliedOpenMode === "UseOutlines") parts.push("しおり自動表示");
  else if (meta.appliedOpenMode === "UseNone") parts.push("本文のみ表示");
  return parts;
}

export async function compressPdfInBrowser({
  bytes,
  preset = "recommended",
  custom = null,
  targetSizeKb = null,
  password = null,
  enhancements = null,
  onProgress = null,
}) {
  const hasBookmarks = Array.isArray(enhancements?.bookmarks) && enhancements.bookmarks.length > 0;
  const hasPageNumbers = Boolean(enhancements?.pageNumbers?.enabled);
  const openMode = enhancements?.openMode || "keep";
  const hasEnhancements = hasBookmarks || hasPageNumbers || openMode !== "keep";
  const useObjectStreams = custom?.linearize ?? true;

  // Edit-only mode: skip Ghostscript WASM compression and apply bookmarks / page numbers directly
  if (preset === "none") {
    const started = performance.now();
    onProgress?.({ step: 1, totalSteps: 1, message: "しおり・ページ番号を適用中..." });
    const originalSize = bytes.byteLength;
    let finalBytes = new Uint8Array(bytes);
    let enhMeta = { appliedBookmarksCount: 0, appliedPageNumbers: 0, appliedOpenMode: null };

    if (hasEnhancements) {
      const enhRes = await enhancePdfBytes(finalBytes, {
        bookmarks: hasBookmarks ? enhancements.bookmarks : null,
        pageNumbers: hasPageNumbers ? enhancements.pageNumbers : null,
        openMode,
        useObjectStreams,
      });
      finalBytes = enhRes.bytes;
      enhMeta = enhRes;
    }

    const parts = describeEnhancements(enhMeta);
    const compressedSize = finalBytes.byteLength;
    const savedBytes = Math.max(0, originalSize - compressedSize);
    const reductionPercent = originalSize > 0 ? Math.round((savedBytes / originalSize) * 1000) / 10 : 0;
    return {
      bytes: finalBytes,
      originalSize,
      compressedSize,
      savedBytes,
      reductionPercent,
      engineUsed: parts.length > 0 ? `圧縮なし（${parts.join("・")}）` : "圧縮なし（オリジナル保持）",
      appliedDpi: 0,
      appliedQuality: 0,
      grayscale: false,
      alreadyOptimized: !hasEnhancements,
      targetSizeKb: null,
      targetMet: null,
      elapsedMs: Math.round(performance.now() - started),
      bookmarksCount: enhMeta.appliedBookmarksCount,
      pageNumbersApplied: enhMeta.appliedPageNumbers,
      openModeApplied: enhMeta.appliedOpenMode,
    };
  }

  await initGhostscriptEngine();
  // Send a copy so original Uint8Array stays reusable for re-compression & comparison modal
  const copy = new Uint8Array(bytes);
  const res = await postRpc(
    "compress",
    {
      baseUrl: getBaseUrl(),
      bytes: copy,
      preset,
      custom,
      targetSizeKb,
      password,
    },
    [copy.buffer],
    onProgress
  );

  const data = res.data;
  let finalBytes = data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes);
  let engineUsed = data.engineUsed;
  let enhMeta = { appliedBookmarksCount: 0, appliedPageNumbers: 0, appliedOpenMode: null };

  if (hasEnhancements) {
    onProgress?.({ step: 1, totalSteps: 1, message: "しおり・ページ番号を反映中..." });
    const enhRes = await enhancePdfBytes(finalBytes, {
      bookmarks: hasBookmarks ? enhancements.bookmarks : null,
      pageNumbers: hasPageNumbers ? enhancements.pageNumbers : null,
      openMode,
      useObjectStreams,
    });
    finalBytes = enhRes.bytes;
    enhMeta = enhRes;
    const parts = describeEnhancements(enhMeta);
    if (parts.length > 0) {
      engineUsed = `${engineUsed} + ${parts.join("・")}`;
    }
  } else if (!data.alreadyOptimized && finalBytes.byteLength > 1024) {
    const repacked = await tryPdfLibObjectStreamPass(finalBytes);
    if (repacked && repacked.byteLength < finalBytes.byteLength) {
      finalBytes = repacked;
      engineUsed = `${engineUsed} + pdf-lib構造最適化`;
    }
  }

  const originalSize = data.originalSize;
  const compressedSize = finalBytes.byteLength;
  const savedBytes = Math.max(0, originalSize - compressedSize);
  const reductionPercent = originalSize > 0 ? Math.round((savedBytes / originalSize) * 1000) / 10 : 0;
  const targetMet = targetSizeKb ? compressedSize <= targetSizeKb * 1024 : null;

  return {
    ...data,
    bytes: finalBytes,
    compressedSize,
    savedBytes,
    reductionPercent,
    engineUsed,
    targetMet,
    alreadyOptimized: hasEnhancements ? false : data.alreadyOptimized,
    bookmarksCount: enhMeta.appliedBookmarksCount,
    pageNumbersApplied: enhMeta.appliedPageNumbers,
    openModeApplied: enhMeta.appliedOpenMode,
  };
}
