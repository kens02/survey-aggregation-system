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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
