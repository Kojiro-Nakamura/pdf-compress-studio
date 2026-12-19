# PDF圧縮スタジオ（PDF Compression Studio）

iLovePDFのような操作感で、テキストやベクターの鮮明さを保ちながらPDFのファイルサイズを大きく圧縮できるWebツールです。  
**Ghostscript 10 WebAssembly** をWeb Worker上で実行しているため、**PDFファイルは外部サーバーへ一切送信されず、すべてお使いのブラウザ内で安全に完結します。**

## 公開URL（GitHub Pages）

- https://kojiro-nakamura.github.io/pdf-compress-studio/

## 主な機能

- **完全ブラウザ完結・プライバシー保護**: ファイルは端末外へ送信されず、サーバー通信ゼロで圧縮します。
- **3段階プリセット**:
  - **極限圧縮**（72 DPI / Q45）: メール添付やWeb共有向けの最小サイズ
  - **推奨圧縮**（150 DPI / Q72・おすすめ）: 画質と容量のバランス重視
  - **低圧縮**（240 DPI / Q88）: 印刷や写真資料向けの高鮮明度最適化
- **目標サイズ指定モード**: 「500 KB」「1 MB」「2 MB」「5 MB」または任意容量（KB / MB）を指定すると、二分探索（最大4回）で目標以下に収まる最高画質を自動選択します。
- **詳細カスタム設定**: DPI（50–300）、JPEG画質（20–95）、縮小補間方式（Bicubic / Average / Subsample）、グレースケール変換、メタデータ削除、Web表示高速化を細かく調整できます。
- **圧縮前後の画質比較モーダル**: ドラッグ可能なスライダー比較、左右並列表示、100% / 175%拡大、ページ切替に対応。
- **複数ファイル一括圧縮 & ZIP保存**: JSZipで圧縮済みPDFをまとめてZIPダウンロード可能。
- **パスワード保護PDF対応**: 閲覧パスワード入力でロック解除し、解析・圧縮できます。
- **膨張防止ガード**: すでに最適化済みの軽量PDFは元サイズを超えないようオリジナルを保持します。

## ローカル開発

```bash
npm install
npm run dev
```

本番ビルド：

```bash
npm run build
npm run preview
```

## ライセンス

本リポジトリは [Ghostscript WebAssembly (`@wasmedia/wghostscript`)](https://www.npmjs.com/package/@wasmedia/wghostscript) を利用しているため、**AGPL-3.0** ライセンスの下で公開されています。詳細は [LICENSE](./LICENSE) をご覧ください。
