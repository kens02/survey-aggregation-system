/*
 * core.js — 汎用アンケート／報告集計システム 共有コアロジック
 *
 * 純粋バニラJS。外部依存なし。file:// での classic <script src> 読み込み、
 * および Node(require) の両方で動作する（末尾の UMD 風エクスポート参照）。
 *
 * ここには「画面に依存しない純粋ロジック」のみを置く（DOM操作はしない）。
 * データモデルは docs/data-model.md（SSOT）に従う。
 */
(function (global) {
  'use strict';

  var Core = {};

  // ---- UUID v4 -----------------------------------------------------------
  Core.uuid = function () {
    // crypto があれば使う。なければ Math.random フォールバック。
    var c = (typeof crypto !== 'undefined' && crypto) ||
            (typeof require === 'function' ? safeRequireCrypto() : null);
    if (c && c.getRandomValues) {
      var b = new Uint8Array(16);
      c.getRandomValues(b);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      var h = [];
      for (var i = 0; i < 16; i++) h.push((b[i] + 0x100).toString(16).slice(1));
      return h[0]+h[1]+h[2]+h[3]+'-'+h[4]+h[5]+'-'+h[6]+h[7]+'-'+h[8]+h[9]+'-'+h[10]+h[11]+h[12]+h[13]+h[14]+h[15];
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (ch) {
      var r = (Math.random() * 16) | 0;
      var v = ch === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  };
  function safeRequireCrypto() { try { return require('crypto').webcrypto; } catch (e) { return null; } }

  // ---- 選択肢マスタ解決 ---------------------------------------------------
  // field の選択肢を [{code,label}] で返す。解決順序: inline → ref(外部) → ref(定義同梱)
  // externalSets: { [optionSetId]: OptionSet } 任意
  Core.resolveOptions = function (survey, field, externalSets) {
    if (!field) return [];
    if (Array.isArray(field.optionsInline) && field.optionsInline.length) {
      return field.optionsInline.slice();
    }
    if (field.optionsRef) {
      if (externalSets && externalSets[field.optionsRef] && externalSets[field.optionsRef].items) {
        return externalSets[field.optionsRef].items.slice();
      }
      var sets = (survey && survey.optionSets) || [];
      for (var i = 0; i < sets.length; i++) {
        if (sets[i].id === field.optionsRef) return (sets[i].items || []).slice();
      }
    }
    return [];
  };

  // code → label 解決。未解決なら code をそのまま返す。
  Core.labelForCode = function (survey, field, code, externalSets) {
    if (code == null || code === '') return '';
    var items = Core.resolveOptions(survey, field, externalSets);
    for (var i = 0; i < items.length; i++) {
      if (String(items[i].code) === String(code)) return items[i].label;
    }
    return String(code); // ラベル未解決
  };

  // label → code 解決（CSV取込のフォールバック用）。見つからなければ null。
  Core.codeForLabel = function (survey, field, label, externalSets) {
    var items = Core.resolveOptions(survey, field, externalSets);
    for (var i = 0; i < items.length; i++) {
      if (String(items[i].label) === String(label)) return items[i].code;
    }
    return null;
  };

  // ---- フィールド一覧（メタ + 定義fields）--------------------------------
  Core.getFields = function (survey) {
    return (survey && survey.fields) || [];
  };

  // ---- 回答値の表示文字列化 ----------------------------------------------
  Core.displayValue = function (survey, field, value, externalSets) {
    if (value == null) return '';
    switch (field.type) {
      case 'single_choice':
        return Core.labelForCode(survey, field, value, externalSets);
      case 'multi_choice':
        if (!Array.isArray(value)) return '';
        return value.map(function (c) { return Core.labelForCode(survey, field, c, externalSets); }).join(', ');
      case 'scale':
        if (field.labels && field.labels.length) {
          var idx = Number(value) - (field.min != null ? field.min : 1);
          if (idx >= 0 && idx < field.labels.length) return value + '（' + field.labels[idx] + '）';
        }
        return String(value);
      case 'matrix':
        if (value && typeof value === 'object') {
          return Object.keys(value).map(function (rk) {
            return rk + ':' + Core.labelForCode(survey, field, value[rk], externalSets);
          }).join(' / ');
        }
        return '';
      default:
        return String(value);
    }
  };

  // ---- バリデーション（1レコード）---------------------------------------
  // 戻り値: { ok: bool, errors: [{field, message}] }
  Core.validateRecord = function (survey, record, externalSets) {
    var errors = [];
    var fields = Core.getFields(survey);
    var answers = (record && record.answers) || {};
    if (!record.reportedAt) errors.push({ field: 'reportedAt', message: '報告時刻は必須です' });
    fields.forEach(function (f) {
      var v = answers[f.key];
      var empty = (v == null || v === '' || (Array.isArray(v) && v.length === 0));
      if (f.required && empty) {
        errors.push({ field: f.key, message: f.label + ' は必須です' });
        return;
      }
      if (empty) return;
      if (f.type === 'number' || f.type === 'scale') {
        var n = Number(v);
        if (isNaN(n)) { errors.push({ field: f.key, message: f.label + ' は数値で入力してください' }); return; }
        if (f.min != null && n < f.min) errors.push({ field: f.key, message: f.label + ' は ' + f.min + ' 以上' });
        if (f.max != null && n > f.max) errors.push({ field: f.key, message: f.label + ' は ' + f.max + ' 以下' });
      }
      if (f.type === 'single_choice') {
        if (!isValidCode(survey, f, v, externalSets)) errors.push({ field: f.key, message: f.label + ' の選択肢コードが不正: ' + v });
      }
      if (f.type === 'multi_choice') {
        if (!Array.isArray(v)) { errors.push({ field: f.key, message: f.label + ' は配列で格納してください' }); return; }
        v.forEach(function (c) {
          if (!isValidCode(survey, f, c, externalSets)) errors.push({ field: f.key, message: f.label + ' の選択肢コードが不正: ' + c });
        });
      }
    });
    return { ok: errors.length === 0, errors: errors };
  };
  function isValidCode(survey, field, code, externalSets) {
    var items = Core.resolveOptions(survey, field, externalSets);
    if (!items.length) return true; // マスタ未解決時は突合不能 → 通す（警告は別途）
    for (var i = 0; i < items.length; i++) if (String(items[i].code) === String(code)) return true;
    return false;
  }

  // ---- 結合・重複排除 -----------------------------------------------------
  // inputs: [{ survey, records }] の配列（各回答ファイルのパース結果）
  // 戻り値: { records: [], surveys: {surveyId+ver: survey}, stats: {...} }
  Core.mergeResponses = function (inputs) {
    var byId = {};
    var surveys = {};
    var total = 0, duplicates = 0, conflicts = 0;
    (inputs || []).forEach(function (inp) {
      var survey = inp.survey;
      if (survey) surveys[survey.id + '@' + survey.version] = survey;
      (inp.records || []).forEach(function (rec) {
        total++;
        var id = rec.responseId;
        if (!id) { id = Core.uuid(); rec.responseId = id; }
        if (!byId[id]) { byId[id] = rec; return; }
        duplicates++;
        // submittedAt 新しい方を採用
        var a = byId[id].submittedAt || '';
        var b = rec.submittedAt || '';
        if (b > a) byId[id] = rec;
        else if (b === a) conflicts++; // 同値衝突（後勝ちにせず既存維持＝報告のみ）
      });
    });
    var records = Object.keys(byId).map(function (k) { return byId[k]; });
    // reportedAt 昇順
    records.sort(function (x, y) {
      return String(x.reportedAt || '').localeCompare(String(y.reportedAt || ''));
    });
    return {
      records: records,
      surveys: surveys,
      stats: { total: total, unique: records.length, duplicates: duplicates, conflicts: conflicts }
    };
  };

  // 結合済みレコードに対応する survey を引く（surveyId@version 優先、無ければ先頭）
  Core.surveyForRecord = function (mergeResult, record) {
    var key = record.surveyId + '@' + record.surveyVersion;
    if (mergeResult.surveys[key]) return mergeResult.surveys[key];
    var keys = Object.keys(mergeResult.surveys);
    return keys.length ? mergeResult.surveys[keys[0]] : null;
  };

  // ---- 回答ファイル(JSON)の組み立て --------------------------------------
  Core.buildResponsesFile = function (survey, records, appVersion) {
    return {
      fileType: 'responses',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      appVersion: appVersion || '0.1.0',
      survey: survey,
      records: records
    };
  };

  // ---- パース（回答ファイル）---------------------------------------------
  // 受理: {fileType:'responses', survey, records} 形式
  Core.parseResponsesFile = function (obj) {
    if (!obj || typeof obj !== 'object') throw new Error('JSONが不正です');
    if (obj.fileType && obj.fileType !== 'responses') {
      throw new Error('fileType が responses ではありません: ' + obj.fileType);
    }
    if (!Array.isArray(obj.records)) throw new Error('records 配列がありません');
    return { survey: obj.survey || null, records: obj.records };
  };

  // ======================================================================
  // CSV往復（RFC 4180準拠）— docs/data-model.md 6章
  // ======================================================================

  // RFC4180 パーサ: テキスト → 行配列(各行は文字列配列)。埋め込み改行/クォート対応。
  Core.parseCsv = function (text) {
    var rows = [], row = [], field = '', i = 0, inQuotes = false;
    text = String(text).replace(/^﻿/, ''); // 念のためBOM除去
    var n = text.length;
    while (i < n) {
      var c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"') { inQuotes = true; i++; continue; }
      if (c === ',') { row.push(field); field = ''; i++; continue; }
      if (c === '\r') { i++; if (text[i] === '\n') i++; rows.push(row.concat(field)); row = []; field = ''; continue; }
      if (c === '\n') { i++; rows.push(row.concat(field)); row = []; field = ''; continue; }
      field += c; i++;
    }
    // 末尾フィールド/行（末尾改行が無い場合）
    if (field !== '' || row.length) rows.push(row.concat(field));
    // 完全な空行（1セルで空）は末尾のみ除去
    while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
    return rows;
  };

  // 1セルのクォート（必要時のみ）
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  // 行配列 → CSV文字列（CRLF区切り、BOMは付けない）
  Core.toCsv = function (rows) {
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
  };

  // エンコーディング自動判定 + デコード。bytes: Uint8Array
  // 戻り値 { text, encoding, bomStripped }
  Core.decodeBytes = function (bytes, forced) {
    var enc = forced || null;
    var hasBom = bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF;
    if (!enc) enc = hasBom ? 'utf-8' : 'shift_jis';
    var body = hasBom ? bytes.subarray(3) : bytes;
    var text;
    try { text = new TextDecoder(enc, { fatal: false }).decode(body); }
    catch (e) { text = new TextDecoder('utf-8').decode(body); enc = 'utf-8'; }
    return { text: text, encoding: enc, bomStripped: hasBom };
  };

  var BOM = '﻿';
  Core.BOM = BOM;

  // ---- 回答 → CSV行 ------------------------------------------------------
  // options: { labelColumns:bool } 既定オフ(論点D)
  Core.responsesToCsvRows = function (survey, records, options) {
    options = options || {};
    var fields = Core.getFields(survey);
    var header = ['responseId', 'reportedAt', 'submittedAt'];
    fields.forEach(function (f) {
      header.push(f.key);
      if (options.labelColumns && (f.type === 'single_choice' || f.type === 'multi_choice')) header.push(f.key + '_label');
    });
    var rows = [header];
    (records || []).forEach(function (rec) {
      var ans = rec.answers || {};
      var line = [rec.responseId || '', rec.reportedAt || '', rec.submittedAt || ''];
      fields.forEach(function (f) {
        var v = ans[f.key];
        var sep = f.multiSeparator || ';';
        if (f.type === 'multi_choice') {
          var codes = Array.isArray(v) ? v : [];
          line.push(codes.join(sep));
          if (options.labelColumns) line.push(codes.map(function (c) { return Core.labelForCode(survey, f, c); }).join(sep));
        } else if (f.type === 'single_choice') {
          line.push(v == null ? '' : v);
          if (options.labelColumns) line.push(Core.labelForCode(survey, f, v));
        } else {
          line.push(v == null ? '' : v);
        }
      });
      rows.push(line);
    });
    return rows;
  };

  // 完成CSV文字列（BOM付き）
  Core.responsesToCsv = function (survey, records, options) {
    return BOM + Core.toCsv(Core.responsesToCsvRows(survey, records, options));
  };

  // ---- CSV行 → 回答（再取込・upsert・行単位エラー）-----------------------
  // rows: parseCsv 結果, survey: 解釈に使う定義, existing: 既存records配列(任意)
  // 戻り値 { records, errors:[{row,key,message}], stats:{inserted,updated,skipped,total} }
  Core.csvToRecords = function (survey, rows, existing) {
    var result = { records: (existing || []).slice(), errors: [], stats: { inserted: 0, updated: 0, skipped: 0, total: 0 } };
    if (!rows || !rows.length) { result.errors.push({ row: 0, key: '', message: 'CSVが空です' }); return result; }
    if (!survey) { result.errors.push({ row: 0, key: '', message: 'SurveyDefinition が必要です（CSV解釈に必須）' }); return result; }

    var header = rows[0].map(function (h) { return String(h).trim(); });
    var fields = Core.getFields(survey);
    // ヘッダ→field 対応（key優先, label fallback）。_label列は無視。固定列も対応。
    var fixed = { responseId: 'responseId', reportedAt: 'reportedAt', submittedAt: 'submittedAt', submittedBy: 'submittedBy' };
    var colMap = []; // index -> {kind:'fixed'|'field'|'ignore', field?}
    header.forEach(function (h) {
      if (fixed[h]) { colMap.push({ kind: 'fixed', name: h }); return; }
      if (/_label$/.test(h)) { colMap.push({ kind: 'ignore' }); return; }
      var f = fields.find(function (x) { return x.key === h; });
      if (!f) f = fields.find(function (x) { return x.label === h; });
      colMap.push(f ? { kind: 'field', field: f } : { kind: 'ignore', unknown: h });
    });

    var indexById = {};
    result.records.forEach(function (r, i) { if (r.responseId) indexById[r.responseId] = i; });

    for (var ri = 1; ri < rows.length; ri++) {
      var raw = rows[ri];
      if (raw.length === 1 && raw[0] === '') continue;
      result.stats.total++;
      var rowErrs = [];
      var rec = { responseId: '', surveyId: survey.id, surveyVersion: survey.version, reportedAt: '', submittedAt: '', answers: {} };
      colMap.forEach(function (cm, ci) {
        var cell = raw[ci] != null ? raw[ci] : '';
        if (cm.kind === 'fixed') {
          if (cm.name === 'responseId') rec.responseId = cell.trim();
          else if (cm.name === 'reportedAt') rec.reportedAt = Core.normalizeDateTime(cell, rowErrs, ri, 'reportedAt');
          else if (cm.name === 'submittedAt') rec.submittedAt = Core.normalizeDateTime(cell, rowErrs, ri, 'submittedAt');
          else if (cm.name === 'submittedBy') rec.submittedBy = cell;
        } else if (cm.kind === 'field') {
          rec.answers[cm.field.key] = parseCell(survey, cm.field, cell, rowErrs, ri);
        }
      });
      if (!rec.submittedAt) rec.submittedAt = new Date().toISOString();
      // バリデーション
      var v = Core.validateRecord(survey, rec);
      v.errors.forEach(function (e) { rowErrs.push({ row: ri, key: e.field, message: e.message }); });
      if (rowErrs.length) { result.errors = result.errors.concat(rowErrs); result.stats.skipped++; continue; }

      if (!rec.responseId) { rec.responseId = Core.uuid(); }
      if (indexById[rec.responseId] != null) {
        var ei = indexById[rec.responseId];
        var cur = result.records[ei];
        if ((rec.submittedAt || '') >= (cur.submittedAt || '')) { result.records[ei] = rec; result.stats.updated++; }
        else { result.stats.skipped++; } // 既存の方が新しい→無視
      } else {
        indexById[rec.responseId] = result.records.length;
        result.records.push(rec);
        result.stats.inserted++;
      }
    }
    return result;
  };

  // セル値→型付き値。エラーは rowErrs に push。
  function parseCell(survey, f, cell, rowErrs, ri) {
    var s = cell == null ? '' : String(cell);
    switch (f.type) {
      case 'number':
      case 'scale':
        if (s.trim() === '') return null;
        var num = Number(s);
        if (isNaN(num)) { rowErrs.push({ row: ri, key: f.key, message: f.label + ': 数値変換不可「' + s + '」' }); return null; }
        return num;
      case 'multi_choice': {
        if (s.trim() === '') return [];
        var sep = f.multiSeparator || ';';
        var parts = s.split(sep).map(function (x) { return x.trim(); }).filter(function (x) { return x !== ''; });
        return parts.map(function (p) { return resolveCodeOrLabel(survey, f, p); });
      }
      case 'single_choice':
        if (s.trim() === '') return '';
        return resolveCodeOrLabel(survey, f, s.trim());
      default:
        return s;
    }
  }
  // codeを正とし、code一致が無ければlabel照合でcodeへ。どちらも無ければ原値（後段validateで検出）。
  function resolveCodeOrLabel(survey, f, val) {
    var items = Core.resolveOptions(survey, f);
    if (!items.length) return val;
    for (var i = 0; i < items.length; i++) if (String(items[i].code) === val) return items[i].code;
    var byLabel = Core.codeForLabel(survey, f, val);
    return byLabel != null ? byLabel : val;
  }

  // 日付正規化（論点B: ISO優先 + Excelの YYYY/MM/DD HH:mm 等を寛容受理）
  Core.normalizeDateTime = function (s, rowErrs, ri, key) {
    s = String(s == null ? '' : s).trim();
    if (s === '') return '';
    // ISO そのまま
    if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/.test(s)) {
      var d0 = new Date(s.replace(' ', 'T'));
      if (!isNaN(d0)) return d0.toISOString();
    }
    // YYYY/MM/DD [HH:mm[:ss]]（年が4桁先頭のみ受理。曖昧書式は弾く）
    var m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) {
      var d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
      if (!isNaN(d)) return d.toISOString();
    }
    if (rowErrs) rowErrs.push({ row: ri, key: key, message: key + ': 日付書式を解釈できません「' + s + '」（ISO 8601 または YYYY/MM/DD HH:mm）' });
    return s;
  };

  // ======================================================================
  // 選択肢マスタ CSV入出力 / 定義ユーティリティ
  // ======================================================================
  Core.optionSetToCsv = function (optionSet) {
    var rows = [['code', 'label']];
    (optionSet.items || []).forEach(function (it) { rows.push([it.code, it.label]); });
    return BOM + Core.toCsv(rows);
  };
  // CSVテキスト → items[]。code空行はスキップしエラー報告。
  Core.csvToOptionItems = function (text) {
    var rows = Core.parseCsv(text);
    var items = [], errors = [];
    if (!rows.length) return { items: items, errors: [{ row: 0, message: 'CSVが空です' }] };
    var start = 0;
    var h0 = String(rows[0][0] || '').trim().toLowerCase();
    if (h0 === 'code') start = 1; // ヘッダ行スキップ
    for (var i = start; i < rows.length; i++) {
      var code = String(rows[i][0] == null ? '' : rows[i][0]).trim();
      var label = String(rows[i][1] == null ? '' : rows[i][1]).trim();
      if (code === '' && label === '') continue;
      if (code === '') { errors.push({ row: i + 1, message: 'code が空です（label=' + label + '）' }); continue; }
      items.push({ code: code, label: label });
    }
    return { items: items, errors: errors };
  };

  Core.makeEmptySurvey = function () {
    var now = new Date().toISOString();
    return { id: Core.uuid(), version: 1, title: '新規アンケート', description: '', createdAt: now, updatedAt: now, changelog: [{ version: 1, at: now, note: '初版' }], optionSets: [], fields: [] };
  };

  // 定義の整合性チェック（作成画面の保存前検査）。戻り: 文字列配列(エラー)
  Core.validateSurvey = function (survey) {
    var errs = [];
    if (!survey.title) errs.push('タイトルが空です');
    var keys = {};
    (survey.fields || []).forEach(function (f, i) {
      var pos = '項目' + (i + 1);
      if (!f.key) errs.push(pos + ': key が空です');
      else if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(f.key)) errs.push(pos + ': key「' + f.key + '」は英字始まり英数字_のみ');
      else if (keys[f.key]) errs.push(pos + ': key「' + f.key + '」が重複');
      keys[f.key] = true;
      if (!f.label) errs.push(pos + ': ラベルが空です');
      if (['single_choice', 'multi_choice', 'matrix'].indexOf(f.type) >= 0) {
        var hasInline = Array.isArray(f.optionsInline) && f.optionsInline.length;
        var hasRef = !!f.optionsRef;
        if (!hasInline && !hasRef) errs.push(pos + '「' + f.label + '」: 選択肢ソース(optionsInline/optionsRef)が未設定');
      }
      if ((f.type === 'number' || f.type === 'scale') && f.min != null && f.max != null && Number(f.min) > Number(f.max)) {
        errs.push(pos + '「' + f.label + '」: min > max');
      }
    });
    return errs;
  };

  // ======================================================================
  // Phase 4: derived抽出エンジン / ダミーデータ生成
  // ======================================================================

  // derived ルール評価（プレビューと本番で共有する単一エンジン）
  // column: { sourceField, rules:[{type:'keyword'|'regex',...,output}], default }
  // record: ResponseRecord。戻り: マッチ output または default。
  Core.evalDerived = function (column, record) {
    var ans = (record && record.answers) || {};
    var text = String(ans[column.sourceField] == null ? '' : ans[column.sourceField]);
    var rules = column.rules || [];
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      var hit = false;
      if (r.type === 'keyword') {
        if (Array.isArray(r.all) && r.all.length) hit = r.all.every(function (w) { return w && text.indexOf(w) >= 0; });
        else if (Array.isArray(r.any) && r.any.length) hit = r.any.some(function (w) { return w && text.indexOf(w) >= 0; });
      } else if (r.type === 'regex') {
        try { hit = new RegExp(r.pattern, r.flags || '').test(text); }
        catch (e) { hit = false; }
      }
      if (hit) return r.output;
    }
    return column.default != null ? column.default : null;
  };

  // ダミーデータ生成（定義から型に応じたサンプル）
  var DUMMY_BODIES = [
    '14時頃よりシステムの応答が遅延。原因はバッチ処理のロック競合と判明し、停止操作により復旧した。再発防止のため監視閾値を見直す。',
    '製造ラインで設備が停止。センサ誤検知に作業員の手動介入が重なった。過去にも同様の再発があり、再発傾向が見られるため恒久対策を起案。',
    '外部からの不審なアクセスを検知。多要素認証により未然に防止し被害はなかった。該当アカウントを一時ロックし注意喚起を実施。',
    '在庫管理システムの集計値に不整合。締め処理の二重実行が原因で、データ補正と再発防止の排他制御を追加した。',
    '定期メンテナンス中に想定外の停止が発生。手順書の不備が一因で、チェックリストを改訂し再発を防ぐ。'
  ];
  Core.generateDummyRecords = function (survey, n) {
    n = n || 10;
    var fields = Core.getFields(survey);
    var out = [];
    var base = Date.now();
    for (var i = 0; i < n; i++) {
      var answers = {};
      fields.forEach(function (f, fi) {
        answers[f.key] = dummyValue(survey, f, i, fi);
      });
      var rep = new Date(base - i * 86400000 * (1 + (i % 5))).toISOString();
      out.push({
        responseId: Core.uuid(), surveyId: survey.id, surveyVersion: survey.version,
        reportedAt: rep, submittedAt: rep, submittedBy: 'dummy' + (i % 3 + 1), answers: answers
      });
    }
    return out;
  };
  function dummyValue(survey, f, i, fi) {
    var items;
    switch (f.type) {
      case 'text': return f.label + 'サンプル' + (i + 1);
      case 'textarea': return DUMMY_BODIES[i % DUMMY_BODIES.length];
      case 'number': {
        var mn = f.min != null ? f.min : 0, mx = f.max != null ? f.max : 100;
        return mn + (i * 7 + fi * 3) % (mx - mn + 1);
      }
      case 'scale': {
        var s0 = f.min != null ? f.min : 1, s1 = f.max != null ? f.max : 5;
        return s0 + (i + fi) % (s1 - s0 + 1);
      }
      case 'date': return new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      case 'datetime': return new Date(Date.now() - i * 3600000).toISOString();
      case 'single_choice':
        items = Core.resolveOptions(survey, f);
        return items.length ? items[i % items.length].code : '';
      case 'multi_choice':
        items = Core.resolveOptions(survey, f);
        if (!items.length) return [];
        var k = (i % items.length);
        var picks = [items[k].code];
        if (items.length > 1 && i % 2 === 0) picks.push(items[(k + 1) % items.length].code);
        return picks;
      default: return '';
    }
  }

  // ======================================================================
  // Phase 5: 全文検索 / クロス集計 / 時系列 / 集計値 / フィルタ / 出力
  // ======================================================================

  function escHtml(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]); }); }
  Core.escapeHtml = escHtml;

  // レコードの検索対象テキスト（指定フィールド or 全 text/textarea）。選択肢はラベルも含める。
  Core.recordText = function (survey, record, fields) {
    var ans = record.answers || {};
    var keys;
    if (fields && fields.length) keys = fields;
    else keys = Core.getFields(survey).filter(function (f) { return f.type === 'text' || f.type === 'textarea'; }).map(function (f) { return f.key; });
    var parts = [];
    keys.forEach(function (k) {
      var f = Core.getFields(survey).find(function (x) { return x.key === k; });
      if (!f) { if (k === 'reportedAt') parts.push(record.reportedAt || ''); return; }
      parts.push(Core.displayValue(survey, f, ans[k]));
      if (f.type === 'single_choice' || f.type === 'multi_choice') {
        var v = ans[k];
        if (Array.isArray(v)) parts.push(v.join(' ')); else if (v != null) parts.push(String(v));
      }
    });
    return parts.join('\n');
  };

  // 検索語の抽出（クエリ空白分割 + フレーズ）
  Core.searchTerms = function (spec) {
    var terms = [];
    if (spec && spec.query) String(spec.query).split(/\s+/).forEach(function (t) { if (t) terms.push(t); });
    if (spec && Array.isArray(spec.phrases)) spec.phrases.forEach(function (p) { if (p) terms.push(p); });
    return terms;
  };

  // 全文検索: マッチするレコードのみ返す。mode AND/OR。
  Core.searchRecords = function (records, survey, spec) {
    var terms = Core.searchTerms(spec);
    if (!terms.length) return records.slice();
    var mode = (spec && spec.mode) || 'AND';
    var fields = spec && spec.fields;
    return records.filter(function (rec) {
      var text = Core.recordText(survey, rec, fields);
      var hits = terms.map(function (t) { return text.indexOf(t) >= 0; });
      return mode === 'OR' ? hits.some(Boolean) : hits.every(Boolean);
    });
  };

  // ハイライト: HTMLエスケープしつつ terms を <mark> で囲む。
  Core.highlight = function (text, terms) {
    var s = String(text == null ? '' : text);
    if (!terms || !terms.length) return escHtml(s);
    var valid = terms.filter(Boolean).slice().sort(function (a, b) { return b.length - a.length; });
    if (!valid.length) return escHtml(s);
    var pattern = valid.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|');
    var re = new RegExp('(' + pattern + ')', 'g');
    var out = '', last = 0, m;
    while ((m = re.exec(s)) !== null) {
      out += escHtml(s.slice(last, m.index)) + '<mark>' + escHtml(m[0]) + '</mark>';
      last = m.index + m[0].length;
      if (m.index === re.lastIndex) re.lastIndex++;
    }
    out += escHtml(s.slice(last));
    return out;
  };

  // 集計値
  Core.computeAgg = function (records, op, fieldKey) {
    if (op === 'count') return records.length;
    var nums = [];
    records.forEach(function (r) { var v = Number((r.answers || {})[fieldKey]); if (!isNaN(v)) nums.push(v); });
    if (op === 'sum') return nums.reduce(function (a, b) { return a + b; }, 0);
    if (op === 'avg') return nums.length ? Math.round(nums.reduce(function (a, b) { return a + b; }, 0) / nums.length * 100) / 100 : 0;
    if (op === 'min') return nums.length ? Math.min.apply(null, nums) : null;
    if (op === 'max') return nums.length ? Math.max.apply(null, nums) : null;
    if (op === 'ratio') return records.length; // 構成比は呼び出し側で全体比を計算
    return null;
  };

  // 軸の表示値（選択肢はラベル、multi_choiceは配列で返し展開対象）
  function axisValues(survey, rec, key) {
    if (!key) return [''];
    if (key === 'reportedAt') return [String(rec.reportedAt || '').slice(0, 10)];
    var f = Core.getFields(survey).find(function (x) { return x.key === key; });
    var v = (rec.answers || {})[key];
    if (f && f.type === 'multi_choice' && Array.isArray(v)) {
      if (!v.length) return ['(なし)'];
      return v.map(function (c) { return Core.labelForCode(survey, f, c); });
    }
    var disp = f ? Core.displayValue(survey, f, v) : (v == null ? '' : String(v));
    return [disp === '' ? '(空)' : disp];
  }

  // クロス集計
  Core.crosstab = function (records, survey, spec) {
    var rowsKey = spec.rows, colsKey = spec.cols;
    var op = (spec.value && spec.value.op) || 'count';
    var valField = spec.value && spec.value.field;
    var rowSet = {}, colSet = {}, cells = {};
    records.forEach(function (rec) {
      var rvs = axisValues(survey, rec, rowsKey);
      var cvs = axisValues(survey, rec, colsKey);
      rvs.forEach(function (rv) {
        colSet[''] = colSet[''];
        rowSet[rv] = true;
        cvs.forEach(function (cv) {
          colSet[cv] = true;
          cells[rv] = cells[rv] || {};
          cells[rv][cv] = cells[rv][cv] || [];
          cells[rv][cv].push(rec);
        });
      });
    });
    var rowKeys = Object.keys(rowSet).sort(), colKeys = Object.keys(colSet).filter(function (k) { return k !== ''; }).sort();
    var matrix = rowKeys.map(function (rk) {
      return colKeys.map(function (ck) {
        var bucket = (cells[rk] && cells[rk][ck]) || [];
        return Core.computeAgg(bucket, op, valField);
      });
    });
    var rowTotals = rowKeys.map(function (rk, i) { return matrix[i].reduce(function (a, b) { return a + (b || 0); }, 0); });
    var colTotals = colKeys.map(function (ck, j) { return rowKeys.reduce(function (a, rk, i) { return a + (matrix[i][j] || 0); }, 0); });
    var grand = rowTotals.reduce(function (a, b) { return a + b; }, 0);
    return { rowKeys: rowKeys, colKeys: colKeys, matrix: matrix, rowTotals: rowTotals, colTotals: colTotals, grand: grand, op: op };
  };

  // 時系列バケットキー
  Core.bucketKey = function (iso, gran) {
    var d = new Date(iso);
    if (isNaN(d)) return '(不明)';
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    if (gran === 'day') return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    if (gran === 'week') {
      var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
      var day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
      var yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
      var week = Math.ceil((((t - yearStart) / 86400000) + 1) / 7);
      return t.getUTCFullYear() + '-W' + p(week);
    }
    return d.getFullYear() + '-' + p(d.getMonth() + 1); // month
  };

  // 時系列集計
  Core.timeseries = function (records, survey, spec) {
    var gran = spec.granularity || 'month';
    var dateField = spec.dateField || 'reportedAt';
    var groupBy = spec.groupBy;
    var op = (spec.value && spec.value.op) || 'count';
    var valField = spec.value && spec.value.field;
    var bucketSet = {}, seriesSet = {}, data = {};
    records.forEach(function (rec) {
      var dv = dateField === 'reportedAt' ? rec.reportedAt : (rec.answers || {})[dateField];
      var bk = Core.bucketKey(dv, gran);
      bucketSet[bk] = true;
      var svs = groupBy ? axisValues(survey, rec, groupBy) : ['全体'];
      svs.forEach(function (sv) {
        seriesSet[sv] = true;
        data[sv] = data[sv] || {};
        data[sv][bk] = data[sv][bk] || [];
        data[sv][bk].push(rec);
      });
    });
    var buckets = Object.keys(bucketSet).sort();
    var series = Object.keys(seriesSet).sort();
    var values = {};
    series.forEach(function (s) {
      values[s] = buckets.map(function (b) { return Core.computeAgg((data[s] && data[s][b]) || [], op, valField); });
    });
    return { buckets: buckets, series: series, values: values, op: op };
  };

  // フィルタ適用
  Core.applyFilters = function (records, survey, filters) {
    if (!filters || !filters.length) return records.slice();
    return records.filter(function (rec) {
      return filters.every(function (flt) {
        if (flt.type === 'dateRange') {
          var v = flt.field === 'reportedAt' ? rec.reportedAt : (rec.answers || {})[flt.field];
          var s = String(v || '');
          if (flt.from && s < flt.from) return false;
          if (flt.to && s.slice(0, 10) > flt.to) return false;
          return true;
        }
        if (flt.type === 'fieldValue') {
          var fv = (rec.answers || {})[flt.field];
          var arr = Array.isArray(fv) ? fv : [fv];
          if (flt.op === 'in') return arr.some(function (x) { return (flt.values || []).indexOf(x) >= 0; });
          if (flt.op === 'notIn') return !arr.some(function (x) { return (flt.values || []).indexOf(x) >= 0; });
          if (flt.op === 'eq') return fv === flt.values;
          return true;
        }
        if (flt.type === 'fullText') {
          return Core.searchRecords([rec], survey, { query: flt.query, mode: 'AND', fields: flt.fields }).length > 0;
        }
        return true;
      });
    });
  };

  // ---- エクスポート（後方互換: node からも参照）-------------------------
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
  global.Core = Core;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
