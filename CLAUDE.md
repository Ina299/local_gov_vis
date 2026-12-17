# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

地方自治体（都道府県・市区町村）の予算データを収集し、地図上に可視化するアプリケーション。モノレポ構成で2つのアプリを管理。

## Commands

```bash
# 依存関係インストール
npm install

# データ更新（一括・推奨）: 全インポートを正しい順序で実行し、最後に build:municipal-all → build:averages → build:evaluation-coverage → verify:data を実行
npm run -w @local-gov/crawler update:all

# データ検証: enrichment（人口・安全・インフラ等）の欠落を検査。import系を単体実行した後は必ず確認すること
npm run -w @local-gov/crawler verify:data

# 既存の同じ団体・年度の付与データは保持される。決算更新後は全国地図・平均・事業評価を再生成する。
npm run -w @local-gov/crawler build:evaluation-population # 年度内1月1日の住基人口
npm run -w @local-gov/crawler import:finance          # 全団体の決算・財源・財政指標を一括取込（旧 import:funding も同じ処理）
npm run -w @local-gov/crawler import:dashboard        # 都道府県
npm run -w @local-gov/crawler import:municipal        # 市区町村（都道府県別JSON＋検索インデックス。読み仮名付与までチェーン）
npm run -w @local-gov/crawler import:yomi             # 検索インデックスに読み仮名・ローマ字を付与（総務省コード表。単体でも実行可）
npm run -w @local-gov/crawler build:municipal-all     # 全国市区町村ビュー用の結合データ（年度別分割 municipal-all/{年度}.json。import:municipal後に実行）
npm run -w @local-gov/crawler import:demographics     # 人口統計（住基・面積調、2020〜2025年度の年度別）を既存JSONに付与＋municipal-all再生成
npm run -w @local-gov/crawler import:employment       # 就労・所得（課税状況調・国勢調査）を付与（実行後にbuild:municipal-all再実行）
npm run -w @local-gov/crawler import:infrastructure   # インフラ（公共施設状況調: 道路・公園・公営住宅・下水道＋見える化DB: 水道管・病院＋メンテ年報: 橋梁点検）を付与＋municipal-all再生成
npm run -w @local-gov/crawler import:safety           # 安全（警察庁 交通事故オープンデータの市区町村別集計・年度別）を付与＋municipal-all再生成
npm run -w @local-gov/crawler import:crime            # 犯罪統計（刑法犯・殺人・強盗・侵入盗・不同意性交等。都道府県のみ・年度別）を付与
npm run -w @local-gov/crawler import:road-allocations  # 国交省 道路局の都道府県別 箇所表 PDF（令和5〜8年度）から市区町村別の道路分想定国費を抽出 → data/road-allocations/
npm run -w @local-gov/crawler import:road-funding      # 道路分の国費（配分）を予算JSONに付与＋municipal-all再生成（import:road-allocations の後）
npm run -w @local-gov/crawler import:election          # 衆院選（小選挙区）の候補者別・市区町村別得票数（総務省）から当選者・地元得票率・地元での差を付与＋municipal-all再生成
npm run -w @local-gov/crawler analyze:road-allocations # 市区町村別の前年度比を全国分布で順位付けした検証レポート（apps/crawler/output/road-allocations/report.md）
npm run -w @local-gov/crawler build:averages          # 全国中央値等の集計（budget-averages.json。金額を変える再取込後に必須）
npm run -w @local-gov/crawler build:evaluation-coverage # 事務事業評価の整備状況（evaluation-coverage.json。地図の層・収支図からの遷移先。評価データ更新後に実行）
npm run -w @local-gov/crawler build:topo              # 境界GeoJSON（data/geo）→TopoJSONに変換してapps/web/publicへ配置（geo更新時のみ）
npm run -w @local-gov/crawler build:og                # OGP画像を生成（トップ用og.png＋指標別og/{指標}.png。手動実行・要日本語フォント環境）

# Web開発サーバー
npm run web

# ビルド
npm run build

# Lint
npm run lint

# 型チェック
npm run -w @local-gov/crawler typecheck
npm run -w @local-gov/web typecheck

# ユニットテスト（vitest: 色分け・指標ロジック）
npm run -w @local-gov/web test
```

## Deploy

masterへのpushで `.github/workflows/deploy.yml` がGitHub Pagesへ自動デプロイする
（`NEXT_PUBLIC_BASE_PATH=/local_gov_vis` でビルド。データfetchは `lib/paths.ts` の `dataUrl()` を必ず経由すること）。
`next build` はdevサーバー起動中に実行しない（`.next` が壊れる）。

## Architecture

```
local_gov_crawler/
├── apps/
│   ├── crawler/          # データ収集（Node.js + tsx。公式CSVインポーター群）
│   │   └── src/
│   │       ├── data/     # 静的データ（都道府県コード等）
│   │       └── types/    # 型定義
│   └── web/              # 可視化（Next.js + Leaflet）
│       └── src/
│           ├── app/      # App Router
│           ├── components/
│           └── types/
├── data/
│   ├── budgets/          # クロール済み予算データ（JSON）
│   └── geo/              # 境界GeoJSONソース（build:topoがTopoJSONへ変換してwebに配置）
└── packages/             # 共有パッケージ（将来用）
```

## Data Flow

1. **Importer** (`finance/load.ts`) → 総務省「地方財政状況調査」・主要財政指標一覧・住民基本台帳人口を決算年度で照合し、2020〜2025年度の都道府県・市区町村決算を生成。詳細は [財政データの更新手順](docs/finance.md) を参照。
2. **Web** → JSONデータ読み込み → GeoJSONと結合 → Leaflet地図で描画（年度・指標切替あり）

財政の出典には総務省「地方財政状況調査」「主要財政指標一覧」を表示する。自治体マスタの出典は Japan Dashboard 地方財政（デジタル庁・総務省）。
旧Playwrightクローラー・PDF/VLM抽出は公式CSV移行により削除済み（履歴はgitに残っている）。

## Key Types

`LocalGovBudget`: 予算データの中心的な型。自治体コード（JIS X 0401/0402）、歳入歳出、カテゴリ別内訳を含む。

## Notes

- 都道府県コードはJIS X 0401準拠（01:北海道〜47:沖縄）
- 金額は円単位で保存、表示時に億/兆に変換
- クローラーはレート制限対策で1秒間隔
- Leafletはクライアントサイドのみで動作（`dynamic import`使用）
- Webアプリは静的エクスポート対応（`output: 'export'`）
