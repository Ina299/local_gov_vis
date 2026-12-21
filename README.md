# 地方自治体予算マップ

日本の地方自治体（47都道府県・1,741市区町村）の財政・人口データを地図上で可視化するWebアプリです。

**🌐 デモ: https://ina299.github.io/local_gov_vis/**

## 機能

- **収支図**（中心機能）: 自治体を選ぶと「どの財源が、何に使われたか」をサンキー形式で表示。金額は住民1人あたりに換算し、全国中央値との差（中央値±、赤=多い・青=少ない）を併記。款・項・財源の各項目は行政用語のままホバー/タップで生活の言葉の解説が出る
- **[年度推移](https://ina299.github.io/local_gov_vis/?sel=04&panel=changes&item=教育費&from=2020&to=2025)**　収支図の「年度推移」で歳入・歳出の推移と項目別の増減を表示。総額と1人当たりを切り替えられます。合計の下は比較先の年度の金額順です。上のグラフを見ながら一覧をスクロールし、行を選ぶと表示項目が切り替わります。各行にマウスを合わせるかタップすると解説が開きます。
- **コロプレス地図**: 選択した指標の5分位で全国を塗り分け（Leaflet + 国土数値情報の行政区域境界）。初期表示は「歳出・一人当たり」
- **指標カテゴリ**（ハンバーガーメニューで切替。2020〜2025年度）
  - 歳入・歳出: 歳出（款別含む）・歳入・地方税・地方交付税・国庫支出金、総額／一人当たり切替
  - 人口: 人口・人口密度・高齢化比率・出生数・地域人口再生産率（RRR）・外国人比率・外国人出生割合・増減数（増減数はマイナス=赤／プラス=青の発散配色）
  - 財政指標: 財政力指数・経常収支比率・実質公債費比率・将来負担比率（財政力指数は低いほど濃い）
  - 就労・所得: 平均所得・産業別の就業構成（医療福祉・公務・建設業・製造業・農林業・宿泊飲食・運輸郵便・情報通信など）
  - インフラ: 道路の長さ・橋の要修繕率・水道管の老朽化・下水道普及率・公園・公営住宅・病院・病床数
  - 安全: 交通事故・交通事故死者数、刑法犯・殺人・強盗・侵入盗・不同意性交等（犯罪統計は都道府県のみ）
- **ランキング**: 表示中の指標の全団体順位表（地図右上）
- **2階層の表示粒度**: 都道府県 ⇔ 全国市区町村を右上のトグルで切替。都道府県クリック→「市区町村を表示」で県内ドリルダウンも可能
- **[決算比較](https://ina299.github.io/local_gov_vis/m/expenditureEducation/?y=2025&v=20&sel=20202)**　市区町村を選択すると、同規模・都道府県内・全国の順位と中央値、差が大きい費目を確認できます。「同規模」は同じ年度の市・町・村・特別区別に人口帯でまとめたアプリ独自の区分です。費目から年度推移へ進むか、「決算比較」で県外を含む任意の団体と比べられます。
- **指標比較**　地図で選択した数値指標をX軸に置き、選択中の団体を散布図で強調します。軸ごとに対象時期と出典を表示します。
- **サイドバー**: 選択指標の値・前年度比・順位・中央値比較、年度推移グラフ、歳出入の内訳（目的別・性質別）、人口統計・財政指標の一覧
- **検索**: 都道府県・市区町村名のインクリメンタル検索（左上）
- **URL共有**: 年度・指標・粒度・選択自治体・収支図の開閉・年度推移の比較条件がURLクエリに反映され、リンクで状態を共有可能
  - 例: [`?sel=32&f=1`](https://ina299.github.io/local_gov_vis/?sel=32&f=1)（島根県の収支図を直接開く）

## 事務事業評価

[事務事業評価の地図](https://ina299.github.io/local_gov_vis/evaluations/)で自治体を選ぶと、事業票や資料の一覧を先読みします。自治体名の下の「事業評価」から開けます。事業名で検索すると、同じ年度・区分の金額を「総額」と「1人当たり」で切り替え、2〜3団体の内訳を横に並べて確認できます。[2025年度の「防災」を人口当たりで比較](https://ina299.github.io/local_gov_vis/evaluations/?g=muni&project=防災&amountYear=2025&amountKind=actual&amountScale=perCapita&pick=20202,33202,14100&panel=compare&fy=2025&kind=actual)

未収録だった[85市町村に208件を追加](docs/price-relief.md)し、全国1,741市区町村すべてで1件以上、計120,519件の事業票を収録しました。収録分野は自治体によって異なります。物価高騰対策の交付金事業だけを収録した1,049団体は「交付金事業のみ」と表示します。金額は総事業費など支出実績を確認できたものに限り、交付金の充当額を二重に足しません。[学校給食費無償化の3団体比較](https://ina299.github.io/local_gov_vis/evaluations/?g=muni&project=学校給食費無償化&amountYear=2025&amountKind=actual&amountOnly=1&amountScale=perCapita&pick=01430,30390,37203&panel=compare&kind=actual&fy=2025)で、対象学年などの違いも確認できます。[収録範囲と集計方法](docs/price-relief.md)に自治体数、対象年度、出典の照合方法をまとめました。

[事務事業評価マップ](https://ina299.github.io/local_gov_vis/evaluations/)は2024年度の事業別決算額の収録率を市区町村別に表示します。年度を選ぶと、地図とランキングを同じ年度で比較できます。自治体を選ぶと、収録した決算額の内訳を開けます。「資料の収録状況を見る」からは全年度の資料の種類を確認できます。事業を選ぶと決算額と予算額を年度ごとに追えます。比較表は棒の長さで金額の差を、上位3事業とその構成比で内訳の違いを示します。[愛知県の国民健康保険事業（9027）の推移](https://ina299.github.io/local_gov_vis/evaluations/?sel=23&panel=costs&kind=actual&fy=2025&record=cached-23000-022bc4a0e023795816d82926)

単独の事業の決算額が同年度の歳出総額を超える場合、検索結果、事業比較、流れ図の集計から外して「要確認」と表示します。事業票には原資料の表記を残します。会計の対象範囲が異なる場合もあるため、超過だけで誤記とは判定できません。歳出総額を取得できない年度と予算額はこの判定の対象外です。

選択した自治体の確認済み公式ページ・資料・取得テキストを読み込み、資料ごとの本文検索もできます。案内ページ・評価資料・関連資料を区別し、事務事業／施策／施設／教育点検などの評価区分も表示します。読めるテキストは数値の構造化が未対応でも閲覧できます。

従来の整理済み事業票は同じ自治体内の別表示として保持しています。全国一覧、原資料の取得、本文を読める範囲、整理済み事業票の範囲は別です。全自治体の評価資料・全事業・最新版の網羅を示しません。未発見や取得制約を未公開と判断せず、年度不明・抽出欠落・テキスト省略を明示し、財政マップの集計には混ぜません。

```bash
npm run -w @local-gov/crawler import:evaluations
```

取得範囲、上限、原典の再現、失敗時の扱いは [事務事業評価の取得と閲覧](docs/project-evaluations.md) を参照してください。

## データソース

| データ | 出典 |
|---|---|
| 財政（決算・財政指標） | [地方財政状況調査](https://www.e-stat.go.jp/stat-search/files?toukei=00200251&tstat=000001077755)・[主要財政指標一覧](https://www.soumu.go.jp/iken/shihyo_ichiran.html)（総務省） |
| 自治体名・コードの元データ | [Japan Dashboard 地方財政（都道府県）](https://www.digital.go.jp/resources/japandashboard/prefectural-finance)・[市区町村](https://www.digital.go.jp/resources/japandashboard/municipal-finance)（デジタル庁・総務省） |
| 目的別歳出の財源内訳・性質別内訳（収支図） | [地方財政状況調査 調査表「歳出内訳及び財源内訳」](https://www.e-stat.go.jp/stat-search/files?toukei=00200251&tstat=000001077755)（総務省・e-Stat） |
| 人口・出生・増減・外国人 | [住民基本台帳に基づく人口、人口動態及び世帯数](https://www.soumu.go.jp/main_sosiki/jichi_gyousei/daityo/jinkou_jinkoudoutai-setaisuu.html)（総務省・各年度） |
| 地域人口再生産率（RRR） | [人口動態保健所・市区町村別統計](https://www.e-stat.go.jp/stat-search/files?stat_infid=000040174881)の年齢別出生率（厚生労働省、2018〜2022年）と住民基本台帳の日本人女性年齢階級別人口（総務省、2016〜2026年）から、[丸山（2023）](https://doi.org/10.24454/jps.2301005)が整理する地域人口再生産率の定義で算出 |
| 面積 | [全国都道府県市区町村別面積調](https://www.gsi.go.jp/KOKUJYOHO/MENCHO-title.htm)（国土地理院） |
| 就労・所得 | 市町村税課税状況等の調（総務省）・国勢調査の産業別就業者数（総務省統計局） |
| インフラ | 公共施設状況調（総務省）／内閣府「見える化DB」（水道管・病院は2024年度まで）／[医療施設調査](https://www.e-stat.go.jp/stat-search/files?stat_infid=000040501271)（厚生労働省、2025年）／道路メンテナンス年報の橋梁点検（国土交通省） |
| 交通事故 | 交通事故統計オープンデータ（警察庁・暦年） |
| 犯罪統計 | 犯罪統計資料（警察庁・暦年。都道府県のみ） |
| 行政区域境界 | 国土交通省 国土数値情報（行政区域）を [smartnews-smri/japan-topography](https://github.com/smartnews-smri/japan-topography) が1%簡略化したもの |

就労・所得（課税状況調・国勢調査）は単年公表の静的値のため、年度切替の対象外です（選択中は年度トグルが非表示になります）。

## 開発

```bash
npm install

# 開発サーバー（http://localhost:3000）
npm run web

# テスト・型チェック
npm run -w @local-gov/web test
npm run -w @local-gov/web typecheck
npm run -w @local-gov/crawler typecheck
```

### データ更新

生成済みJSONはリポジトリにコミットされているため、通常は再取得不要。更新する場合は一括スクリプトを使います（全インポートを正しい順序で実行し、最後に欠落チェックが走ります）。

```bash
npm run -w @local-gov/crawler update:all
```

決算に限って更新する場合は、自治体マスタ `apps/web/public/search-index.json` を使って次の順に実行します。既存の人口統計や安全などの付与項目は同じ団体・年度で保持します。新年度に他の年次統計も追加するときは `update:all` を使用します。

```bash
npm run -w @local-gov/crawler build:evaluation-population
npm run -w @local-gov/crawler import:finance
npm run -w @local-gov/crawler build:municipal-all
npm run -w @local-gov/crawler build:averages
npm run -w @local-gov/crawler build:evaluation-coverage
npm run -w @local-gov/crawler verify:data
```

[調査年度と決算年度、内訳の対応、照合方法](docs/finance.md)をまとめています。

個別コマンドの一覧と実行順序は [CLAUDE.md](CLAUDE.md) を参照してください。

## 構成

```
apps/
├── crawler/   # データ取得・変換（Node.js + tsx）
└── web/       # 可視化（Next.js App Router + Leaflet、静的エクスポート）
```

masterへのpushで GitHub Actions が GitHub Pages へ自動デプロイします（`.github/workflows/deploy.yml`）。

## ライセンス

コードは [MIT License](LICENSE) です。データの出典・利用条件は上記「データソース」の各提供元の規約に従ってください。
