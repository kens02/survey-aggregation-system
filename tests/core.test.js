/* 軽量テスト（Nodeで実行）: node tests/core.test.js */
const fs = require('fs');
const path = require('path');
const Core = require('../lib/core.js');

let pass = 0, fail = 0;
function eq(actual, expected, msg) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { pass++; }
  else { fail++; console.error('FAIL:', msg, '\n  expected', e, '\n  actual  ', a); }
}
function ok(cond, msg) { if (cond) pass++; else { fail++; console.error('FAIL:', msg); } }

const dir = path.join(__dirname, '..', 'samples');
const survey = JSON.parse(fs.readFileSync(path.join(dir, 'incident.survey.json'), 'utf8'));
const respFile = JSON.parse(fs.readFileSync(path.join(dir, 'incident.responses.json'), 'utf8'));

// uuid 形式
ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(Core.uuid()), 'uuid v4 format');

// 選択肢解決: optionsRef(同梱) と optionsInline
const fDept = survey.fields.find(f => f.key === 'department');
const fSev = survey.fields.find(f => f.key === 'severity');
eq(Core.labelForCode(survey, fDept, 'D002'), '製造部', 'ref label');
eq(Core.labelForCode(survey, fSev, 'S3'), '重大', 'inline label');
eq(Core.labelForCode(survey, fDept, 'ZZZ'), 'ZZZ', '未解決はcodeを返す');
eq(Core.codeForLabel(survey, fDept, '物流部'), 'D004', 'label->code');

// 表示値
const fCat = survey.fields.find(f => f.key === 'category');
eq(Core.displayValue(survey, fCat, ['C02', 'C03']), '設備故障, 人的ミス', 'multi表示');
const fScale = survey.fields.find(f => f.key === 'impactScore');
eq(Core.displayValue(survey, fScale, 3), '3（中）', 'scale表示');

// バリデーション: 正常レコード
const v0 = Core.validateRecord(respFile.survey, respFile.records[0]);
ok(v0.ok, 'sample record0 valid: ' + JSON.stringify(v0.errors));

// バリデーション: 不正code / 必須欠落
const bad = { reportedAt: '2026-06-01T00:00:00+09:00', answers: { title: 'x', department: 'XXX' } };
const vb = Core.validateRecord(survey, bad);
ok(!vb.ok, 'bad record invalid');
ok(vb.errors.some(e => e.field === 'department'), 'bad code detected');
ok(vb.errors.some(e => e.field === 'severity'), 'missing required detected');

// 結合・重複排除: 同IDで submittedAt 新しい方
const r1 = { responseId: 'X', surveyId: 's', surveyVersion: 1, reportedAt: '2026-01-01', submittedAt: '2026-01-01T00:00:00Z', answers: { title: 'old' } };
const r2 = { responseId: 'X', surveyId: 's', surveyVersion: 1, reportedAt: '2026-01-01', submittedAt: '2026-02-01T00:00:00Z', answers: { title: 'new' } };
const r3 = { responseId: 'Y', surveyId: 's', surveyVersion: 1, reportedAt: '2025-12-01', submittedAt: '2026-01-01T00:00:00Z', answers: { title: 'other' } };
const merged = Core.mergeResponses([{ survey, records: [r1, r3] }, { survey, records: [r2] }]);
eq(merged.stats.unique, 2, 'merge unique=2');
eq(merged.stats.duplicates, 1, 'merge duplicates=1');
eq(merged.records.find(r => r.responseId === 'X').answers.title, 'new', 'newer submittedAt wins');
eq(merged.records[0].responseId, 'Y', 'sorted by reportedAt asc');

// parse responses file
const parsed = Core.parseResponsesFile(respFile);
eq(parsed.records.length, 3, 'parse records=3');
ok(parsed.survey && parsed.survey.id, 'parse survey snapshot present');

// ===== CSV往復テスト =====
// RFC4180: 埋め込み改行・カンマ・クォートの往復
const rt = [['a', 'b,c', 'd"e', 'f\ng']];
eq(Core.parseCsv(Core.toCsv(rt)), rt, 'CSV round-trip quoting');

// 末尾改行あり/なし
eq(Core.parseCsv('x,y\r\n1,2\r\n'), [['x','y'],['1','2']], 'parse trailing CRLF');
eq(Core.parseCsv('x,y\n1,2'), [['x','y'],['1','2']], 'parse no trailing newline');

// responses -> CSV -> records 往復（codeで保持）
const csv = Core.responsesToCsv(survey, respFile.records);
ok(csv.charCodeAt(0) === 0xFEFF, 'export has BOM');
const rows = Core.parseCsv(csv.replace(/^﻿/, ''));
const back = Core.csvToRecords(survey, rows);
eq(back.errors.length, 0, 'csv reimport no errors: ' + JSON.stringify(back.errors));
eq(back.stats.inserted, 3, 'csv reimport inserted 3');
eq(back.records.find(r => r.responseId === 'a0000000-0000-4000-8000-000000000002').answers.category, ['C02','C03'], 'multi_choice codes preserved');
// 埋め込み改行を含む本文が保たれる
ok(back.records[0].answers.body.indexOf('\n') >= 0, 'embedded newline preserved in body');

// upsert: 既存より新しい submittedAt で更新、古いは無視
const existing = [{ responseId: 'a0000000-0000-4000-8000-000000000001', surveyId: survey.id, surveyVersion: 1, reportedAt: '2026-06-10T14:30:00+09:00', submittedAt: '2026-06-10T15:00:00+09:00', answers: { title: '旧', department: 'D001', severity: 'S2', occurredAt: '2026-06-10T13:50:00+09:00', body: 'x', recovered: 'Y' } }];
const upRows = [['responseId','reportedAt','submittedAt','title','department','severity','occurredAt','body','recovered'],
  ['a0000000-0000-4000-8000-000000000001','2026-06-10T14:30:00+09:00','2026-07-01T00:00:00Z','新','D001','S2','2026-06-10T13:50:00+09:00','x','Y']];
const up = Core.csvToRecords(survey, upRows, existing);
eq(up.stats.updated, 1, 'upsert updated=1');
eq(up.records[0].answers.title, '新', 'upsert took newer');

// label フォールバック: code列にlabelが入っていてもcodeへ解決
const labRows = [['responseId','reportedAt','submittedAt','title','department','severity','occurredAt','body','recovered'],
  ['','2026-06-10T14:30:00+09:00','2026-06-10T15:00:00Z','t','物流部','重大','2026-06-10T13:50:00+09:00','x','復旧済み']];
const lab = Core.csvToRecords(survey, labRows);
eq(lab.errors.length, 0, 'label fallback no errors: ' + JSON.stringify(lab.errors));
eq(lab.records[lab.records.length-1].answers.department, 'D004', 'label->code dept');
eq(lab.records[lab.records.length-1].answers.severity, 'S3', 'label->code severity');

// 不正行は隔離（行単位エラー、正常行は取込）
const badRows = [['responseId','reportedAt','submittedAt','title','department','severity','occurredAt','body','recovered'],
  ['','2026-06-10T10:00:00Z','2026-06-10T10:00:00Z','ok','D001','S1','2026-06-10T09:00:00Z','本文','Y'],
  ['','2026-06-10T10:00:00Z','2026-06-10T10:00:00Z','ng','ZZZ','S1','2026-06-10T09:00:00Z','本文','Y']];
const bad2 = Core.csvToRecords(survey, badRows);
eq(bad2.stats.inserted, 1, 'bad row isolated, good row inserted');
eq(bad2.stats.skipped, 1, 'bad row skipped');
ok(bad2.errors.some(e => e.row === 2 && e.key === 'department'), 'bad row reported with row number');

// 日付正規化: Excel書式 YYYY/MM/DD HH:mm
eq(Core.normalizeDateTime('2026/06/10 14:30'), new Date(2026,5,10,14,30).toISOString(), 'Excel date normalized');
const de = []; Core.normalizeDateTime('10-06-2026', de, 5, 'reportedAt');
ok(de.length === 1, 'ambiguous date rejected');

// エンコーディング: BOM付きUTF-8 と Shift-JIS 判定
const utf8 = new Uint8Array([0xEF,0xBB,0xBF, 0x41]); // BOM + 'A'
eq(Core.decodeBytes(utf8).encoding, 'utf-8', 'BOM -> utf-8');
eq(Core.decodeBytes(utf8).text, 'A', 'BOM stripped & decoded');
// '日' Shift-JIS = 0x93 0xFA
const sjis = new Uint8Array([0x93, 0xFA]);
const dec = Core.decodeBytes(sjis);
eq(dec.encoding, 'shift_jis', 'no BOM -> shift_jis');
eq(dec.text, '日', 'shift_jis decoded');

// ===== Phase3: 選択肢マスタCSV / 定義検査 =====
const optSet = { id: 'm', name: 'm', items: [{ code: 'A', label: 'りんご,赤' }, { code: 'B', label: 'みかん' }] };
const optCsv = Core.optionSetToCsv(optSet);
ok(optCsv.charCodeAt(0) === 0xFEFF, 'optionSet csv BOM');
const optBack = Core.csvToOptionItems(optCsv.replace(/^﻿/, ''));
eq(optBack.errors.length, 0, 'optionSet csv no errors');
eq(optBack.items, optSet.items, 'optionSet csv round-trip (comma in label)');
const optBad = Core.csvToOptionItems('code,label\n,ラベルのみ\nX,エックス');
eq(optBad.items.length, 1, 'optionSet csv skips empty code');
eq(optBad.errors.length, 1, 'optionSet csv reports empty code');

const empty = Core.makeEmptySurvey();
ok(empty.id && empty.version === 1 && empty.changelog.length === 1, 'makeEmptySurvey');

eq(Core.validateSurvey(survey), [], 'sample survey valid');
const badSurvey = { title: '', fields: [
  { key: '1bad', label: 'x', type: 'text' },
  { key: 'dup', label: 'a', type: 'single_choice' },
  { key: 'dup', label: 'b', type: 'text' }
] };
const sErrs = Core.validateSurvey(badSurvey);
ok(sErrs.some(e=>/タイトル/.test(e)), 'validateSurvey: title');
ok(sErrs.some(e=>/key「1bad」/.test(e)), 'validateSurvey: bad key');
ok(sErrs.some(e=>/重複/.test(e)), 'validateSurvey: dup key');
ok(sErrs.some(e=>/選択肢ソース/.test(e)), 'validateSurvey: missing options source');

// ===== Phase4: derived / ダミー生成 =====
const derivedCol = { sourceField: 'body', outputType: 'boolean',
  rules: [ { type: 'keyword', any: ['再発','再度発生'], output: true }, { type: 'regex', pattern: '再発(率|傾向)', flags: 'i', output: true } ], default: false };
eq(Core.evalDerived(derivedCol, { answers: { body: '今回は再発の可能性が高い' } }), true, 'derived keyword hit');
eq(Core.evalDerived(derivedCol, { answers: { body: '通常の事象で問題なし' } }), false, 'derived default');
eq(Core.evalDerived(derivedCol, respFile.records[1]), true, 'derived hit on sample record2 (再発傾向)');
eq(Core.evalDerived(derivedCol, respFile.records[2]), false, 'derived miss on sample record3');
// all条件
const allCol = { sourceField: 'body', rules: [{ type: 'keyword', all: ['停止','復旧'], output: '対応済' }], default: '未' };
eq(Core.evalDerived(allCol, { answers: { body: 'バッチを停止し復旧した' } }), '対応済', 'derived all hit');
eq(Core.evalDerived(allCol, { answers: { body: '停止のみ' } }), '未', 'derived all miss');

const dummies = Core.generateDummyRecords(survey, 12);
eq(dummies.length, 12, 'dummy count');
ok(dummies.every(d => d.responseId && d.reportedAt && d.answers), 'dummy shape');
ok(dummies.every(d => Core.resolveOptions(survey, survey.fields.find(f=>f.key==='department')).some(it=>it.code===d.answers.department)), 'dummy choice from master');
ok(dummies.every(d => Core.validateRecord(survey, d).ok), 'dummy records are valid');

// ===== Phase5: 検索/ハイライト/クロス集計/時系列/フィルタ =====
const recs = respFile.records;
// 全文検索
eq(Core.searchRecords(recs, survey, { query: 'ログイン' }).length, 1, 'search single term');
eq(Core.searchRecords(recs, survey, { query: '停止 再発', mode: 'OR' }).length, 2, 'search OR');
eq(Core.searchRecords(recs, survey, { query: '停止 再発', mode: 'AND' }).length, 2, 'search AND (both in rec1,rec2)');
eq(Core.searchRecords(recs, survey, { query: '停止 ログイン', mode: 'AND' }).length, 0, 'search AND no record has both');
eq(Core.searchRecords(recs, survey, { query: 'バッチ', fields: ['title'] }).length, 0, 'search field-scoped miss');
eq(Core.searchRecords(recs, survey, { query: '応答遅延', fields: ['title'] }).length, 1, 'search field-scoped hit');
// ハイライト（エスケープ + mark）
eq(Core.highlight('a<b>再発', ['再発']), 'a&lt;b&gt;<mark>再発</mark>', 'highlight escapes + marks');
eq(Core.highlight('再発と再度発生', ['再発','再度発生']), '<mark>再発</mark>と<mark>再度発生</mark>', 'highlight multi terms');
// 集計値
eq(Core.computeAgg(recs, 'count'), 3, 'agg count');
eq(Core.computeAgg(recs, 'avg', 'impactScore'), 3, 'agg avg impact (3+4+2)/3=3');
eq(Core.computeAgg(recs, 'max', 'impactScore'), 4, 'agg max');
// クロス集計: department x severity
const ct = Core.crosstab(recs, survey, { rows: 'department', cols: 'severity', value: { op: 'count' } });
eq(ct.grand, 3, 'crosstab grand=3');
ok(ct.rowKeys.indexOf('情報システム部') >= 0 && ct.colKeys.indexOf('中程度') >= 0, 'crosstab labels resolved');
// 情報システム部(D001) x 中程度(S2) = 2件(record1,3)
const ri = ct.rowKeys.indexOf('情報システム部'), ci = ct.colKeys.indexOf('中程度');
eq(ct.matrix[ri][ci], 2, 'crosstab cell D001xS2=2');
// 時系列(月) count
const ts = Core.timeseries(recs, survey, { granularity: 'month', dateField: 'reportedAt', value: { op: 'count' } });
eq(ts.buckets, ['2026-06'], 'timeseries bucket month');
eq(ts.values['全体'], [3], 'timeseries total=3');
eq(Core.bucketKey('2026-06-15T00:00:00+09:00', 'day'), '2026-06-15', 'bucketKey day');
// フィルタ
eq(Core.applyFilters(recs, survey, [{ type: 'fieldValue', field: 'department', op: 'in', values: ['D002'] }]).length, 1, 'filter fieldValue in');
eq(Core.applyFilters(recs, survey, [{ type: 'dateRange', field: 'reportedAt', from: '2026-06-18', to: '2026-06-30' }]).length, 1, 'filter dateRange');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
