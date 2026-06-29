# データモデル仕様（SSOT）— 汎用アンケート／報告集計システム

> 本書は本システムの **唯一の正本（Single Source of Truth）** である。
> 画面・処理・ファイル入出力はすべて本書のデータモデルから派生させる。
> 対象範囲：プロンプト「3. データモデル」「3.5 CSV往復仕様」「3.6 選択肢マスタ仕様」。
>
> **ステータス：Phase 0 ドラフト（レビュー待ち）**
> 末尾「9. 要レビュー：トレードオフと推奨案」に決定が必要な論点をまとめた。
> 合意後に Phase 1 以降の実装へ進む。

---

## 0. 用語と表記

| 用語 | 意味 |
|---|---|
| 定義 / テンプレート | `SurveyDefinition`。アンケートの設計（質問項目の集合）。 |
| 回答 / 報告 | `ResponseRecord`。1件の提出データ。時系列で蓄積される。 |
| 選択肢マスタ | `OptionSet`。コード値とラベルの対応表。 |
| 集計設定 | `AggregationConfig`。後付けの分析軸（集計カラム）定義。 |
| code | 選択肢の**安定キー**（機械可読・不変が原則）。格納・集計・突合に使う。 |
| label | 選択肢の**表示名**（可変）。表示時に code から解決する。 |

- 日付時刻はすべて **ISO 8601**（例：`2026-06-29T09:30:00+09:00`）を既定とする。
- 文字コードは内部 UTF-8。ファイル入出力の方針は本書「7. 文字コードとエンコーディング」を参照。
- ID は UUID v4 文字列。

---

## 1. エンティティ全体像

```
SurveyDefinition (*.survey.json)
   │  fields[].optionsRef ─────────┐
   │                               ▼
   │                        OptionSet (*.options.json)   ← 外部参照 or 定義に同梱
   │
   ├─(定義スナップショットとして同梱)─┐
   ▼                                 ▼
ResponseRecord[] (*.responses.json) ── CSV往復 ──> *.responses.csv (Excel編集)
   │
   ▼
AggregationConfig (*.aggconfig.json)  ← 回答・定義から独立して保存・再利用
```

ファイル交換まとめ：

| 種別 | 拡張子 | 役割 |
|---|---|---|
| アンケート定義 | `*.survey.json` | テンプレートの正本 |
| 選択肢マスタ | `*.options.json`（CSV入出力可） | コード値とラベルのマスタ |
| 回答／報告 | `*.responses.json` | 入力データの正本。定義・マスタ同梱 |
| 回答（Excel往復） | `*.responses.csv` | Excel編集・再取込用（→ 6章） |
| 集計設定 | `*.aggconfig.json` | 分析軸の定義。再利用可能 |

---

## 2. SurveyDefinition（アンケート定義 / テンプレート）

### 2.1 トップレベル

| キー | 型 | 必須 | 説明 |
|---|---|---|---|
| `id` | UUID | ✓ | 定義の同一性。改訂しても不変。 |
| `version` | 整数 | ✓ | 改訂で +1。回答は参照した版を記録する。 |
| `title` | string | ✓ | 表示名。 |
| `description` | string |  | 説明。 |
| `createdAt` | ISO8601 | ✓ | 作成時刻。 |
| `updatedAt` | ISO8601 | ✓ | 最終更新時刻。 |
| `fields` | Field[] | ✓ | 質問項目（後述）。 |
| `optionSets` | OptionSet[] |  | 定義に**同梱**する選択肢マスタ（自己完結用）。 |
| `changelog` | ChangeLogEntry[] |  | 改訂履歴。`{ version, at, note }`。 |

### 2.2 Field（質問項目）

| キー | 型 | 必須 | 説明 |
|---|---|---|---|
| `key` | string | ✓ | **一意・機械可読**。CSVヘッダ・`answers`のキー。`^[a-zA-Z_][a-zA-Z0-9_]*$` を推奨。 |
| `label` | string | ✓ | 表示ラベル。 |
| `type` | enum | ✓ | 下表の型。 |
| `required` | boolean |  | 既定 `false`。 |
| `help` | string |  | 補助説明。 |
| `min` / `max` / `step` | number |  | `number`/`scale` 用。 |
| `labels` | string[] |  | `scale` の目盛ラベル。 |
| `rows` / `cols` | object[] |  | `matrix` 用（`{ key, label }` の配列）。 |
| `optionsRef` | string |  | 選択肢系：外部/同梱マスタの `OptionSet.id` を参照。 |
| `optionsInline` | `{code,label}[]` |  | 選択肢系：定義に埋め込む選択肢配列。 |
| `multiSeparator` | string |  | `multi_choice` のCSV連結区切り。既定 `;`。 |

#### type 最低セット

| type | 値の格納形 | 備考 |
|---|---|---|
| `text` | string | 短文。 |
| `textarea` | string | **長文＝記事本文**。全文検索・ハイライト対象。改行含む。 |
| `number` | number | `min`/`max`/`step`。 |
| `single_choice` | code (string) | 選択肢ソース必須（`optionsRef` か `optionsInline`）。 |
| `multi_choice` | code[] (string[]) | 同上。空配列可。 |
| `date` | ISO8601 日付 `YYYY-MM-DD` | |
| `datetime` | ISO8601 日時 | |
| `scale` | number | `min`/`max`/`labels`。例：1–5。 |
| `matrix` | `{ [rowKey]: code }` | 行ごとに `single_choice` 相当。`cols` を選択肢として扱う。 |

- **選択肢ソースの排他**：`single_choice`/`multi_choice`/`matrix` は `optionsRef` または `optionsInline` のいずれか一方を必須とする。両方ある場合は `optionsInline` を優先し、警告を出す（→ 9章の論点）。
- `reportedAt`（報告時刻）は**全レコード必須のメタ項目**として常に存在する（2.3）。`fields` には書かなくてよいが、定義の `type` としては `datetime` 相当に扱う。

### 2.3 既定メタ項目（fieldsに書かずとも常に存在）

| キー | 型 | 説明 |
|---|---|---|
| `reportedAt` | ISO8601 | **時系列キー**。報告対象の発生・報告時刻。入力画面で必須入力。 |
| `responseId` | UUID | レコード同一性（2.4 で詳述）。 |
| `submittedAt` | ISO8601 | 提出（保存）時刻。upsert の新旧判定に使う。 |
| `submittedBy` | string | 任意。PII配慮（空可）。 |

### 2.4 バリデーション規則（定義段階）

- `key` はファイル内で一意。重複はエラー。
- 選択肢系は選択肢ソースを持つこと。
- `number`/`scale` は `min <= max`。
- `version` は単調増加。

---

## 3. OptionSet（選択肢マスタ）

### 3.1 構造

```jsonc
{
  "id": "dept-master",         // 一意。field.optionsRef がこれを指す
  "name": "部署マスタ",
  "items": [
    { "code": "D001", "label": "情報システム部" },
    { "code": "D002", "label": "製造部" }
  ]
}
```

- **code とラベルを分離**。格納・集計・突合は **code を安定キー**として行い、表示は label。
  → ラベルを変更しても過去データの集計連続性が保たれる。
- `code` はマスタ内で一意。空文字不可。
- 階層・カスケード／マスタのバージョン管理は **今回は持たない**（必要時に拡張）。

### 3.2 参照方式（両対応）

1. **外部マスタ参照**：`field.optionsRef` → 別ファイル `*.options.json`。作成画面で読込・編集・保存。
2. **インライン**：`field.optionsInline` に直接 `{code,label}[]` を埋め込む。小規模・固定選択肢向け。
3. **定義への同梱**：`SurveyDefinition.optionSets[]` にマスタ実体を入れて配布。
   → 回答画面・集計画面がオフラインでマスタ未同梱でも `optionsRef` を解決できる。

**解決順序（描画・集計時）**：
`optionsInline` があればそれを使用 → 無ければ `optionsRef` を
(a) ロード済み外部マスタ → (b) 定義同梱 `optionSets[]` の順で解決。
いずれも解決できない code は**ラベル未解決**として code をそのまま表示し、警告を出す。

### 3.3 CSV入出力（選択肢マスタ）

- 2列 `code,label`、ヘッダ付き、BOM付きUTF-8で出力。
- 取込はエンコーディング自動判定（7章）。`code` 空行はスキップしエラー報告。

---

## 4. ResponseRecord（回答／報告レコード）

### 4.1 単一レコード

| キー | 型 | 必須 | 説明 |
|---|---|---|---|
| `responseId` | UUID | ✓ | **入力時に採番**。upsert・重複排除の基準キー。 |
| `surveyId` | UUID | ✓ | 参照した定義の `id`。 |
| `surveyVersion` | 整数 | ✓ | 参照した定義の `version`。 |
| `reportedAt` | ISO8601 | ✓ | 時系列キー。 |
| `submittedAt` | ISO8601 | ✓ | 提出時刻。新旧判定に使用。 |
| `submittedBy` | string |  | 任意。 |
| `answers` | object | ✓ | `field.key` をキーにした回答値。 |

- **選択肢系の値は「code」で格納**。`multi_choice` は code 配列。`matrix` は `{rowKey: code}`。
- 未回答は当該キーを省略 or `null`。`multi_choice` 未選択は `[]`。

### 4.2 回答ファイル（`*.responses.json`）— 自己記述性

回答ファイルは集計側が**定義なしでも解釈できる**よう自己完結させる。

```jsonc
{
  "fileType": "responses",
  "schemaVersion": 1,
  "survey": { /* SurveyDefinition のスナップショット（id/version/fields/同梱optionSets含む） */ },
  "records": [ /* ResponseRecord[] */ ],
  "exportedAt": "2026-06-29T10:00:00+09:00",
  "appVersion": "0.1.0"
}
```

- `survey` に定義スナップショット（選択肢マスタ同梱）を埋め込むことで、受領側はファイル単体で表示・集計できる。
- 複数ファイルを結合する際、`survey` が版違いで混在しても各レコードの `surveyVersion` と各ファイルのスナップショットで解釈する（→ 5章 集計側の結合規則）。

### 4.3 結合・重複排除（集計側）

- 複数の `*.responses.json` / `*.responses.csv` を読込。
- **重複排除キー = `responseId`**。同一IDが複数あれば **`submittedAt` が新しい方を採用**。
- `submittedAt` 同値の衝突は、後勝ち（読み込み順で後）。UIで衝突件数を報告。
- 異なる `surveyVersion` 混在に耐える（各ファイルのスナップショットで解釈、共通 `key` で横断集計）。

---

## 5. AggregationConfig（集計項目設定）

時系列の非定型報告に、**後付けで分析軸（集計カラム）を定義**する設定。回答・定義から独立して保存・再利用する。

```jsonc
{
  "fileType": "aggconfig",
  "schemaVersion": 1,
  "id": "incident-basic",
  "name": "インシデント基本集計",
  "targetSurveyId": "（任意）対象定義の目安",
  "columns": [ /* Column[] */ ],
  "filters": [ /* Filter[] */ ],
  "search": { /* SearchSpec */ },
  "crosstab": { /* CrosstabSpec */ },
  "timeseries": { /* TimeseriesSpec */ }
}
```

### 5.1 Column（集計カラム）種別

| `kind` | 説明 | 主なプロパティ |
|---|---|---|
| `direct` | 既存fieldをそのまま列に。選択肢は**ラベル解決して表示**。 | `field`(key), `label` |
| `tag` | 分類・タグ。手動付与 or ルール付与。 | `label`, `rules[]`(任意) |
| `derived` | **自由記述本文への キーワード／正規表現ルール**で値を導出。 | `label`, `sourceField`, `rules[]` |
| `computed` | 集計値（件数/合計/平均/最大/最小/構成比）。 | `label`, `op`, `field`, `groupBy`(任意) |

#### derived ルール（記事本文からの抽出）

```jsonc
{
  "kind": "derived",
  "label": "再発フラグ",
  "sourceField": "body",
  "outputType": "boolean",   // boolean | label | number
  "rules": [
    { "type": "keyword", "any": ["再発", "再度発生"], "output": true },
    { "type": "regex", "pattern": "再発(率|傾向)", "flags": "i", "output": true }
  ],
  "default": false
}
```

- `type`：`keyword`（`any`/`all` 配列）または `regex`（`pattern`/`flags`）。
- マッチ評価は上から順、最初にマッチした `output` を採用。どれもマッチしなければ `default`。
- **プレビューと本番で同一エンジンを使う**（受け入れ基準）。正規表現は `RegExp` を直接使用。

### 5.2 Filter（抽出条件）

```jsonc
[
  { "type": "dateRange", "field": "reportedAt", "from": "2026-01-01", "to": "2026-12-31" },
  { "type": "fieldValue", "field": "department", "op": "in", "values": ["D001","D002"] },
  { "type": "fullText", "query": "停止", "fields": ["body","title"] }
]
```

`op`：`eq` / `ne` / `in` / `notIn` / `gte` / `lte` / `contains`。

### 5.3 SearchSpec（全文検索）

```jsonc
{
  "query": "サーバ 停止",
  "mode": "AND",            // AND | OR
  "phrases": ["緊急停止"],   // フレーズ完全一致
  "fields": ["body","title"], // 横断対象（空=全textarea/text）
  "highlight": true
}
```

- 数千件前提：**線形走査**を基本とし、必要に応じ簡易インデックス。ヒット箇所をハイライト。

### 5.4 CrosstabSpec / TimeseriesSpec

```jsonc
// クロス集計
{ "rows": "department", "cols": "severity", "value": { "op": "count" } }

// 時系列集計
{ "granularity": "month", "dateField": "reportedAt", "value": { "op": "count" }, "groupBy": "category" }
```

- `granularity`：`day` / `week` / `month`。
- `value.op`：`count` / `sum` / `avg` / `min` / `max` / `ratio`。

---

## 6. CSV往復（インポート／エクスポート）仕様 ★Excel編集→再取込を堅牢に

### 6.1 共通：RFC 4180 準拠

- カンマ・改行・ダブルクォートを含む長文セルを正しくクォート／エスケープ。
- セル内のダブルクォートは `""` にエスケープ。改行を含むセルは全体を `"` で囲む（埋め込み改行はCRLF）。
- レコード区切りは CRLF を出力（Excel互換）。読込は LF/CRLF 双方許容。

### 6.2 エクスポート（`*.responses.csv`）

- **BOM付きUTF-8**。
- 固定先頭列：`responseId`, `reportedAt`, `submittedAt`（必要に応じ `submittedBy`）。
- 以降は `field.key` をヘッダに、定義の field 順で出力。
- 選択肢列は **code を出力**。
- 任意オプション：可読性のため `<key>_label`（**読み取り専用ヘルパ列、取込時は無視**）を併記可。
- `multi_choice` はセル内を `multiSeparator`（既定 `;`）で連結し、必要に応じクォート。
- `matrix` は `<key>.<rowKey>` の複数列に展開（→ 9章の論点）。

### 6.3 インポート（再取込）

1. **対応する SurveyDefinition の読込を必須**とする（CSVはスキーマを持たないため定義に対して解釈）。
   - 回答JSON同梱のスナップショット、または別途読み込んだ `*.survey.json` を使用。
2. エンコーディング自動判定（7章）。
3. ヘッダ→field 対応は `key` 優先、なければ `label` でフォールバック。`_label` 列は無視。未対応列はUIでマッピング確認。
4. 行処理：
   - `responseId` あり → **upsert**（同一IDは `submittedAt` が新しい方で上書き）。
   - `responseId` 空欄/新規行 → **新規UUID採番**。
5. 選択肢列：**code を正**とする。値が label のみ（code 不一致）の場合はマスタ照合で code へ解決。解決不能は行エラー。
6. セルごとに **型・必須・選択肢妥当性をバリデーション**。
   - 不正行は**握り潰さず隔離**し、**行単位でエラー報告**（行番号・列・理由）。正常行のみ取込。
7. `reportedAt`/`submittedAt` のパース：**ISO 8601 を既定**。Excelが書き出しがちな `YYYY/MM/DD HH:mm` 等も寛容にパースし、内部でISOへ正規化（→ 9章の論点）。

---

## 7. 文字コードとエンコーディング

- **エクスポートは BOM付きUTF-8 に統一**（Excel 2016以降でダブルクリック時に文字化けしない）。
- **インポートは自動判定**：
  - 先頭にUTF-8 BOM（`EF BB BF`）→ UTF-8。
  - BOM無し → **Shift-JIS（`TextDecoder('shift_jis')`）として読む**（ExcelのANSI保存対応）。
  - 判定結果はUIに表示し、**手動切替**も可能。
- `TextEncoder` はUTF-8のみのため、**真のShift-JIS書き出しは行わない**（外部依存なし原則のため既定非対応）。

---

## 8. サンプルファイル

`samples/` に Phase 0 の代表ユースケース（インシデント報告アンケート）を用意した。

| ファイル | 内容 |
|---|---|
| `samples/incident.survey.json` | 定義（同梱マスタ含む） |
| `samples/dept.options.json` | 外部選択肢マスタ（部署） |
| `samples/incident.responses.json` | 回答3件（自己記述・スナップショット同梱） |
| `samples/incident.aggconfig.json` | 集計設定（derived「再発フラグ」等） |
| `samples/incident.responses.csv` | Excel往復用エクスポート例（参考） |

---

## 9. 要レビュー：トレードオフと推奨案

> **2026-06-29 確定：全論点で推奨案を採用。** A=後段実装 / B=ISO優先＋Excel書式寛容 / C=inline優先＋警告 / D=label列既定オフ / E=入力下書きのみ退避。

実装前に以下の論点について方針確認をお願いします。各項、**推奨案を太字**で示します。

### 論点A：`matrix` 型を Phase 1 から実装するか
- 案A1：**Phase 0 ではデータモデルに定義だけ置き、実装は後段（Phase 5付近）に回す。** ← 推奨
  - 理由：代表ユースケース（インシデント報告）に matrix は不要。CSV展開（`<key>.<rowKey>`）が往復を複雑化するため、縦串E2Eを軽くしたい。
- 案A2：最初から実装。

### 論点B：CSVの日付パースの寛容度
- 案B1：**ISO 8601 を正とし、Excelが出しがちな `YYYY/MM/DD HH:mm` も寛容に受理して内部でISO正規化。** ← 推奨
  - 利点：実運用のExcel往復で事故りにくい。欠点：曖昧書式（`MM/DD/YYYY`等）の解釈はロケール依存になり得るため、年が先頭 or 4桁の書式のみ受理し、それ以外は行エラーにする。
- 案B2：ISO 8601 のみ受理（厳格）。往復時にユーザがExcel側で書式を維持する責任を負う。

### 論点C：選択肢の `optionsInline` と `optionsRef` 両方が指定された場合
- 案C1：**`optionsInline` を優先し、警告を表示。** ← 推奨（「インラインは個別上書き」という直感に合う）
- 案C2：定義不正としてエラー。

### 論点D：CSVヘルパ列 `<key>_label` の既定
- 案D1：**既定オフ（code列のみ）。オプションで併記可。** ← 推奨（往復の素直さ優先。`_label` は取込時無視）
- 案D2：既定オン（可読性優先）。

### 論点E：一時退避（localStorage）の対象
- 案E1：**入力画面の下書きのみ localStorage に退避。正本は常に明示保存ファイル。** ← 推奨
- 案E2：集計設定なども広く退避。

---

## 10. 次フェーズ計画（参考）

- **Phase 1**：入力画面（定義読込→複数件追記→`*.responses.json`保存）／集計画面（読込→結合→一覧）の縦串E2E。
- **Phase 2**：CSV往復（6章）。
- **Phase 3**：作成画面＋選択肢マスタ管理。
- **Phase 4**：集計項目設定（ダミープレビュー・derived）。
- **Phase 5**：集計・分析（クロス集計・時系列・全文検索ハイライト・出力）。
