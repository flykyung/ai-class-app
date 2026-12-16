// 결과 저장: 방 데이터를 엑셀 파일(.xlsx)로 만듦. 라이브러리 없이 zip(무압축)을 직접 만듦.
// 이름 포함: 수업결과.xlsx + 모둠 사진을 묶은 .zip / 이름 빼고: 학생1, 학생2… 로 바꾼 .xlsx (사진 없음)
(function (root) {
  var CIRC = ['①', '②', '③', '④'];

  // ---------- zip (무압축) ----------
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  var enc = new TextEncoder();
  function zip(files) { // files: [{ name, data: Uint8Array|string }]
    var parts = [], central = [], off = 0;
    var d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
    files.forEach(function (f) {
      var name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
      h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    });
    var csize = central.reduce(function (a, b) { return a + b.length; }, 0);
    var e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
    return parts.concat(central, [new Uint8Array(e.buffer)]);
  }

  // ---------- xlsx ----------
  function x(s) { return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function col(i) { var s = ''; i++; while (i) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function sheetXml(rows, widths) {
    var h = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
    if (widths && widths.length) h += '<cols>' + widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols>';
    h += '<sheetData>';
    rows.forEach(function (r, ri) {
      h += '<row r="' + (ri + 1) + '">';
      r.forEach(function (v, ci) {
        var ref = col(ci) + (ri + 1), st = ri === 0 ? ' s="1"' : ' s="2"';
        if (v === '' || v == null) return;
        if (typeof v === 'number') h += '<c r="' + ref + '"' + st + '><v>' + v + '</v></c>';
        else h += '<c r="' + ref + '"' + st + ' t="inlineStr"><is><t xml:space="preserve">' + x(v) + '</t></is></c>';
      });
      h += '</row>';
    });
    return h + '</sheetData></worksheet>';
  }
  function xlsx(sheets) { // sheets: [{ name, rows, widths }]
    var files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') + '</Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        sheets.map(function (s, i) { return '<sheet name="' + x(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8F1EC"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' }
    ];
    sheets.forEach(function (s, i) { files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s.rows, s.widths) }); });
    return zip(files);
  }

  // ---------- 방 데이터 → 시트 ----------
  function sheetsFor(room, cfg, anon) {
    var byId = {}, nameOf = {};
    room.students.forEach(function (st, i) { byId[st.sid] = st; nameOf[st.sid] = anon ? '학생' + (i + 1) : st.name; });
    var card = function (id) { var c = cfg.cards.find(function (c) { return c.id === id; }); return c ? id + '. ' + c.title : ''; };
    var groups = room.groups.filter(function (g) { return g.members && g.members.length; }).sort(function (a, b) { return a.id - b.id; });
    var typeOf = {};
    groups.forEach(function (g) {
      g.members.forEach(function (sid, i) {
        var t = cfg.qTypes[Math.min(i, cfg.qTypes.length - 1)];
        typeOf[sid] = t.key + ' ' + t.name + (g.members.length === 3 && i === 2 ? ' + ' + cfg.qTypes[3].key + ' ' + cfg.qTypes[3].name : '');
      });
    });
    var nR = room.bet.answers.length, comments = {};
    room.items.forEach(function (it) { if (it.kind === 'comment') comments[it.owner] = it; });

    // 학생
    var head = ['번호', '이름', '모둠', '질문 유형', '내 생각', '남은 칩'];
    for (var r = 0; r < nR; r++) head.push('라운드' + (r + 1) + ' 고른 문장', '라운드' + (r + 1) + ' 건 칩', '라운드' + (r + 1) + ' 결과', '라운드' + (r + 1) + ' 이유');
    head.push('근거 한 줄');
    var stu = [head];
    room.students.forEach(function (st, i) {
      var row = [i + 1, nameOf[st.sid], st.groupId ? card(st.groupId) : '', typeOf[st.sid] || '', st.thought || '', st.chips];
      for (var r = 0; r < nR; r++) {
        var a = (room.bet.answers[r] || {})[st.sid];
        if (!a) { row.push('', '', '', ''); continue; }
        row.push(CIRC[a.choice] || '', a.chips, a.result ? (a.result.ok ? '맞힘 +' : '틀림 ') + a.result.delta : '공개 전', (a.tags || []).map(function (t) { return cfg.tags[t]; }).join(', '));
      }
      var c = comments[st.sid]; row.push(c ? c.text + (c.hidden ? ' (교사가 숨김)' : '') : '');
      stu.push(row);
    });
    var stuW = [6, 10, 26, 18, 40, 8]; for (r = 0; r < nR; r++) stuW.push(10, 8, 10, 22); stuW.push(36);

    // 모둠
    var gr = [['모둠', '모둠원', '탐구 질문', '확인할 주장 1', '판정 1', '근거 1', '링크 1', '확인할 주장 2', '판정 2', '근거 2', '링크 2', '제안한 수칙', '수칙 하트', '비교판 사진', '발표함']];
    groups.forEach(function (g) {
      var c0 = g.claims[0] || {}, c1 = g.claims[1] || {};
      var rule = room.items.find(function (it) { return it.id === 'r-' + g.id; });
      gr.push([card(g.id), g.members.map(function (s) { return nameOf[s]; }).join(', '), g.question || '',
        c0.text || '', c0.verdict || '', c0.evidence || '', c0.link || '', c1.text || '', c1.verdict || '', c1.evidence || '', c1.link || '',
        g.rule || '', rule ? rule.hearts.length : '', g.photo ? (anon ? '있음 (이 파일에는 넣지 않음)' : '있음 (사진 폴더)') : '없음', room.present.done.indexOf(g.id) >= 0 ? '예' : '']);
    });

    // 피드백
    var fb = [['발표 모둠', '보낸 학생', '평가', '질문']];
    room.fb.forEach(function (e) {
      e[1].forEach(function (f) { fb.push([card(e[0]), nameOf[f[0]] || '(나간 학생)', cfg.ratings[f[1].rating] || '', f[1].q || '']); });
    });

    // 근거·수칙 글 (하트)
    var it = [['종류', '글', '쓴 사람', '하트', '교사가 숨김']];
    room.items.forEach(function (i) {
      it.push([i.kind === 'comment' ? '근거 한 줄' : '수칙 제안', i.text, i.kind === 'comment' ? (nameOf[i.owner] || '(나간 학생)') : card(i.owner), i.hearts.length, i.hidden ? '예' : '']);
    });

    var fr = [['번호', '우리 반 AI 사용 수칙']];
    (room.finalRules || []).forEach(function (t, i) { fr.push([i + 1, t]); });

    var info = [['항목', '내용'], ['방 코드', room.code], ['저장한 때', new Date().toLocaleString('ko-KR')], ['수업 만든 때', new Date(room.created).toLocaleString('ko-KR')],
      ['학생 수', room.students.length], ['모둠 수', groups.length], ['저장 방식', anon ? '이름 빼고 저장 (학생1, 학생2… 번호는 학생 시트 순서). 학생이 쓴 글 안의 이름은 바뀌지 않아요.' : '이름 포함 저장']];

    return [
      { name: '수업 정보', rows: info, widths: [14, 70] },
      { name: '학생', rows: stu, widths: stuW },
      { name: '모둠', rows: gr, widths: [26, 24, 36, 36, 10, 36, 30, 36, 10, 36, 30, 30, 8, 20, 8] },
      { name: '발표 피드백', rows: fb, widths: [26, 12, 18, 40] },
      { name: '근거·수칙 글', rows: it, widths: [12, 50, 26, 8, 10] },
      { name: '우리 반 수칙', rows: fr, widths: [8, 60] }
    ];
  }

  function stamp() { var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()); }

  // photos: { gid: Uint8Array } (이름 포함일 때만)
  function build(room, cfg, opts) {
    var anon = !!(opts && opts.anon), base = '수업결과_' + room.code + '_' + stamp();
    var book = xlsx(sheetsFor(room, cfg, anon));
    if (anon) return { name: base + '_이름제외.xlsx', parts: book, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    var bookBytes = concat(book), files = [{ name: base + '.xlsx', data: bookBytes }];
    var photos = (opts && opts.photos) || {};
    Object.keys(photos).forEach(function (gid) {
      var c = cfg.cards.find(function (c) { return c.id === +gid; });
      files.push({ name: '모둠사진/' + gid + '모둠_' + (c ? c.title : '').replace(/[\\/:*?"<>|]/g, '').slice(0, 30) + '.jpg', data: photos[gid] });
    });
    return { name: base + '.zip', parts: zip(files), type: 'application/zip' };
  }
  function concat(parts) { var n = parts.reduce(function (a, b) { return a + b.length; }, 0), out = new Uint8Array(n), o = 0; parts.forEach(function (p) { out.set(p, o); o += p.length; }); return out; }

  root.ResultExport = { build: build, concat: concat, sheetsFor: sheetsFor };
})(typeof window !== 'undefined' ? window : globalThis);
