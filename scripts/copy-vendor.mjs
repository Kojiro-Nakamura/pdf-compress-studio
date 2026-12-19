import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const nm = path.join(root, "node_modules");
const vendor = path.join(root, "public", "vendor");

rmSync(vendor, { recursive: true, force: true });

// Copy PDF.js CMaps & standard fonts (needed for Japanese CJK PDF rendering)
const pdfjsDstDir = path.join(vendor, "pdfjs");
mkdirSync(pdfjsDstDir, { recursive: true });

const cmapsSrc = path.join(nm, "pdfjs-dist", "cmaps");
if (existsSync(cmapsSrc)) {
  cpSync(cmapsSrc, path.join(pdfjsDstDir, "cmaps"), { recursive: true });
}

const stdFontsSrc = path.join(nm, "pdfjs-dist", "standard_fonts");
if (existsSync(stdFontsSrc)) {
  cpSync(stdFontsSrc, path.join(pdfjsDstDir, "standard_fonts"), { recursive: true });
}

console.log("[prepare-vendor] Copied PDF.js CMap/font assets to public/vendor/");
