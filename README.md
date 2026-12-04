# 色スキャナー

画像をアップロードすると、左から右へスキャンバーが走り、通過した色が玉としてメーターに積み上がっていくビジュアライザー。複数画像をまとめて投入すると、全画像の色を集計してテーマカラーパレット（k-means）を生成します。画面録画して動画素材にすることを想定しています。

## 主な機能

- 画像のスキャンアニメーション（スキャンバー＋色の玉＋11色メーター）
- 複数画像の一括登録 → 1枚ずつスキャン → テーマパレット生成
- Lab色空間でのk-meansクラスタリング（k-means++・固定シードで再現性あり）
- 16:9フレーム＋スキャン/結果の2スライド構成
- クリーン表示モード（Cキー）・リプレイ（Space）などの録画向け機能
- 透過画像の透明部分は集計から除外

## 技術スタック

- React + Vite
- Canvas API / requestAnimationFrame
- 外部の色処理ライブラリなし（Lab変換・k-meansは自前実装）

## 開発

```bash
npm install
npm run dev      # 開発サーバー
npm run build    # 本番ビルド
npm run preview  # ビルドのプレビュー
```

## ディレクトリ

| ファイル | 役割 |
|---------|------|
| `src/color-scanner.jsx` | 全体のオーケストレーター（複数画像・スライド・録画機能） |
| `src/scanner-stage.jsx` | 1枚のスキャン演出（玉・メーター・サンプリング） |
| `src/collected-meters.jsx` | スキャン中の「集めた色」表示 |
| `src/palette-panel.jsx` | 結果スライド（集めた全色＋テーマパレット） |
| `src/color-clustering.js` | Lab変換・k-means++ |
| `src/color-classifier.js` | 11色分類（HSLベース） |

## 制作時期

2026年6月
