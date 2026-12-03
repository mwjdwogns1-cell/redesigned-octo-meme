/**
 * ============================================================
 *  현장 데이터 취합 시스템  (Google Apps Script)
 *
 *  - 제출처: 휴대폰에서 링크 열고 사진·내용 제출 (로그인 불필요)
 *  - 저장  : 파일명 규칙화 + 연/월/제출처별 자동 분류
 *  - 집계  : 주간 현황 + 미제출 자동 알림
 *  - 보고서: 기간별 집계를 시트 + 마크다운(.md)으로 생성
 *
 *  ⚠️ 아래 [설정] 과 [제출처 목록] 두 군데만 바꾸면 어떤 조직에서든 씁니다.
 *  설치 방법은 설치가이드.md 참고
 * ============================================================
 */


/* ============================================================
 * ① 설정 — 여기를 내 상황에 맞게 바꾸세요
 * ============================================================ */

const CFG = {
  /** 시스템 이름 (제출 화면·현황판 상단에 표시) */
  TITLE: '현장 데이터 취합',

  /** 제출 단위를 뭐라고 부를지. 지점 / 매장 / 부서 / 팀 / 현장 / 거래처 ... */
  UNIT_LABEL: '제출처',

  /** 제출처를 묶는 상위 구분. 지역 / 본부 / 사업부 / 권역 ... */
  GROUP_LABEL: '그룹',

  /** 구글 드라이브에 만들어질 최상위 폴더명 */
  ROOT_FOLDER_NAME: '취합자료',

  /** 제출 마감 요일 (0=일 … 5=금 6=토). 이 요일 17시에 미제출 알림 발송 */
  DEADLINE_WEEKDAY: 5,

  /** 한 번에 올릴 수 있는 사진 수 */
  MAX_PHOTOS: 10,

  TZ: 'Asia/Seoul',

  S_UNIT: '제출처목록',
  S_LOG:  '제출대장',
  S_WEEK: '주간현황',
  S_REP:  '보고서',
  S_SET:  '설정'
};

/** 취합 항목 — 여기만 고치면 제출 화면·현황판·집계·보고서에 모두 반영됩니다 */
const CHECK_ITEMS = [
  '정기 점검',
  '현황 사진',
  '완료 보고',
  '이슈 신고',
  '기타'
];

/**
 * 제출처 목록 — [이름, 그룹, 유형]
 * 아래는 예시입니다. 실제 목록으로 바꾸고 [최초 설정]을 실행하세요.
 * (이미 설정을 실행한 뒤라면 '제출처목록' 시트에서 직접 추가·수정하면 됩니다)
 */
const UNIT_MASTER = [
  ['1번 제출처', 'A그룹', '본사'],
  ['2번 제출처', 'A그룹', '현장'],
  ['3번 제출처', 'A그룹', '현장'],
  ['4번 제출처', 'B그룹', '본사'],
  ['5번 제출처', 'B그룹', '현장'],
  ['6번 제출처', 'B그룹', '현장']
];


/* ============================================================
 * 이하 수정 불필요
 * ============================================================ */

const LOG_HEADERS = [
  '제출일시', '주시작일', '주차', '제출처', '그룹', '제출자',
  '취합항목', '기준일', '사진수', '사진보기', '폴더ID',
  '특이사항', '검토상태', '코멘트'
];


/* ============================================================
 *  메뉴
 * ============================================================ */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📋 취합 관리')
    .addItem('① 최초 설정 실행', 'setup')
    .addItem('② 제출 링크 보기', 'showLinks')
    .addItem('③ 제출처별 전용 링크 만들기', 'buildUnitLinks')
    .addItem('④ 기간 보고서 만들기', 'openReportDialog')
    .addSeparator()
    .addItem('이번 주 현황 새로고침', 'refreshWeekSheet')
    .addItem('미제출 알림 지금 보내기', 'sendReminderNow')
    .addToUi();
}


/* ============================================================
 *  ① 최초 설정
 * ============================================================ */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(CFG.TZ);
  const U = CFG.UNIT_LABEL, G = CFG.GROUP_LABEL;

  // --- 제출처목록 ---
  const st = getOrCreateSheet_(ss, CFG.S_UNIT);
  if (st.getLastRow() < 2) {
    st.clear();
    st.getRange(1, 1, 1, 7)
      .setValues([[U + '명', G, '유형', '담당자', '알림이메일', '활성', '제출링크']])
      .setFontWeight('bold').setBackground('#1E293B').setFontColor('#ffffff');
    const rows = UNIT_MASTER.map(function (s) { return [s[0], s[1], s[2], '', '', 'Y', '']; });
    st.getRange(2, 1, rows.length, 7).setValues(rows);
    st.setFrozenRows(1);
    st.setColumnWidth(1, 130);
    st.setColumnWidth(5, 200);
    st.setColumnWidth(7, 320);
  }

  // --- 제출대장 ---
  const lg = getOrCreateSheet_(ss, CFG.S_LOG);
  if (lg.getLastRow() < 1 || lg.getRange(1, 1).getValue() !== LOG_HEADERS[0]) {
    const h = LOG_HEADERS.slice();
    h[3] = U; h[4] = G;
    lg.getRange(1, 1, 1, h.length).setValues([h])
      .setFontWeight('bold').setBackground('#1E293B').setFontColor('#ffffff');
    lg.setFrozenRows(1);
    lg.hideColumns(11);
    lg.setColumnWidth(7, 200);
    lg.setColumnWidth(12, 280);
  }

  getOrCreateSheet_(ss, CFG.S_WEEK);

  // --- 설정 ---
  const cf = getOrCreateSheet_(ss, CFG.S_SET);
  if (cf.getLastRow() < 2) {
    cf.clear();
    cf.getRange(1, 1, 1, 3).setValues([['항목', '값', '설명']])
      .setFontWeight('bold').setBackground('#1E293B').setFontColor('#ffffff');
    cf.getRange(2, 1, 4, 3).setValues([
      ['관리자이메일', Session.getEffectiveUser().getEmail(), '미제출 알림을 받을 주소'],
      ['현황판PIN',    String(Math.floor(1000 + Math.random() * 9000)), '현황판 주소 뒤 &k= 에 붙는 숫자'],
      ['사진최대크기', '1600', '긴 변 픽셀. 작을수록 용량 절약'],
      ['시스템이름',   CFG.TITLE, '제출 화면 상단에 표시될 이름']
    ]);
    cf.setColumnWidth(2, 240);
    cf.setColumnWidth(3, 320);
    cf.setFrozenRows(1);
  }

  const root = getRootFolder_();
  getOrCreateFolder_(root, '보고서');

  // --- 마감일 알림 트리거 ---
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'weeklyReminder') ScriptApp.deleteTrigger(t);
  });
  const WD = [ScriptApp.WeekDay.SUNDAY, ScriptApp.WeekDay.MONDAY, ScriptApp.WeekDay.TUESDAY,
              ScriptApp.WeekDay.WEDNESDAY, ScriptApp.WeekDay.THURSDAY,
              ScriptApp.WeekDay.FRIDAY, ScriptApp.WeekDay.SATURDAY];
  ScriptApp.newTrigger('weeklyReminder')
    .timeBased().onWeekDay(WD[CFG.DEADLINE_WEEKDAY]).atHour(17)
    .inTimezone(CFG.TZ).create();

  refreshWeekSheet();

  SpreadsheetApp.getUi().alert('설정 완료',
    '시트와 드라이브 폴더(' + CFG.ROOT_FOLDER_NAME + '), 주간 알림이 준비됐습니다.\n\n' +
    '다음 단계\n' +
    '1) ' + CFG.S_UNIT + ' 시트를 실제 목록으로 수정\n' +
    '2) 배포 ▸ 새 배포 ▸ 웹 앱 으로 배포\n' +
    '3) 메뉴 [② 제출 링크 보기]',
    SpreadsheetApp.getUi().ButtonSet.OK);
}


/* ============================================================
 *  ② 제출 링크 보기
 * ============================================================ */
function showLinks() {
  const url = webAppUrl_();
  if (!url) { alertNotDeployed_(); return; }
  const pin = getSetting_('현황판PIN', '');
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:-apple-system,Malgun Gothic,sans-serif;padding:8px;line-height:1.7">' +
    '<h3 style="margin:0 0 10px">제출용 링크</h3>' +
    '<p style="margin:0 0 6px;color:#555;font-size:13px">' + CFG.UNIT_LABEL +
    ' 담당자에게 공유하세요. 로그인 필요 없습니다.</p>' +
    '<input style="width:100%;padding:8px;font-size:12px" value="' + url + '" onclick="this.select()">' +
    '<h3 style="margin:20px 0 10px">관리자 현황판</h3>' +
    '<input style="width:100%;padding:8px;font-size:12px" value="' + url + '?page=admin&k=' + pin + '" onclick="this.select()">' +
    '<p style="margin:14px 0 0;color:#888;font-size:12px">폰 홈화면에 추가하면 앱처럼 쓸 수 있습니다.</p>' +
    '</div>').setWidth(520).setHeight(330);
  SpreadsheetApp.getUi().showModalDialog(html, '제출 링크');
}


/* ============================================================
 *  ③ 제출처별 전용 링크
 * ============================================================ */
function buildUnitLinks() {
  const ui = SpreadsheetApp.getUi();
  const url = webAppUrl_();
  if (!url) { alertNotDeployed_(); return; }

  const st = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.S_UNIT);
  const n = st.getLastRow() - 1;
  if (n < 1) { ui.alert(CFG.S_UNIT + ' 시트가 비어 있습니다. 먼저 [① 최초 설정 실행]을 눌러주세요.'); return; }

  st.getRange(1, 7).setValue('제출링크')
    .setFontWeight('bold').setBackground('#1E293B').setFontColor('#ffffff');
  const names = st.getRange(2, 1, n, 1).getValues();
  st.getRange(2, 7, n, 1).setValues(names.map(function (r) {
    return [r[0] ? url + '?s=' + encodeURIComponent(r[0]) : ''];
  })).setFontSize(9);
  st.setColumnWidth(7, 320);

  ui.alert('완료', CFG.S_UNIT + ' 시트 G열에 전용 링크 ' + n + '개를 만들었습니다.\n\n' +
    '각 ' + CFG.UNIT_LABEL + '에 해당 줄의 링크를 보내면 ' + CFG.UNIT_LABEL +
    '가 자동 선택된 상태로 열립니다.', ui.ButtonSet.OK);
}


/* ============================================================
 *  ④ 기간 보고서
 * ============================================================ */
function openReportDialog() {
  const t = HtmlService.createTemplateFromFile('report');
  t.unitLabel = CFG.UNIT_LABEL;
  SpreadsheetApp.getUi().showModalDialog(
    t.evaluate().setWidth(620).setHeight(560), '기간 보고서 만들기');
}

/**
 * 기간 집계 → 보고서 시트 + 마크다운(.md) 파일 생성
 * @return {{markdown:string, fileUrl:string, summary:object}}
 */
function buildReport(fromStr, toStr) {
  const from = new Date(fromStr + 'T00:00:00+09:00');
  const to   = new Date(toStr   + 'T23:59:59+09:00');
  if (isNaN(from) || isNaN(to) || from > to) throw new Error('기간을 다시 확인해주세요.');

  const U = CFG.UNIT_LABEL, G = CFG.GROUP_LABEL;
  const units = getActiveUnits_();
  const lg = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.S_LOG);

  const perUnit = {};   // 제출처 → {count, photos, last, items:{}, notes:[]}
  const perItem = {};   // 항목 → {count, units:{}}
  let totalSubs = 0, totalPhotos = 0;

  if (lg.getLastRow() > 1) {
    lg.getRange(2, 1, lg.getLastRow() - 1, LOG_HEADERS.length).getValues().forEach(function (v) {
      if (!v[0]) return;
      const at = new Date(v[0]);
      if (at < from || at > to) return;

      const name = v[3];
      if (!perUnit[name]) perUnit[name] = { count: 0, photos: 0, last: '', items: {}, notes: [] };
      const u = perUnit[name];
      u.count++;
      u.photos += Number(v[8] || 0);
      const ts = Utilities.formatDate(at, CFG.TZ, 'yyyy-MM-dd HH:mm');
      if (ts > u.last) u.last = ts;

      String(v[6] || '').split(',').forEach(function (it) {
        it = it.trim(); if (!it) return;
        u.items[it] = true;
        if (!perItem[it]) perItem[it] = { count: 0, units: {} };
        perItem[it].count++;
        perItem[it].units[name] = true;
      });

      if (v[11]) u.notes.push({ date: Utilities.formatDate(at, CFG.TZ, 'MM/dd'), text: String(v[11]) });

      totalSubs++;
      totalPhotos += Number(v[8] || 0);
    });
  }

  const submitted = units.filter(function (u) { return perUnit[u.name]; });
  const missing   = units.filter(function (u) { return !perUnit[u.name]; });
  const rate = units.length ? Math.round(submitted.length / units.length * 100) : 0;

  const period = fromStr + ' ~ ' + toStr;
  const today  = Utilities.formatDate(new Date(), CFG.TZ, 'yyyy-MM-dd');

  /* ---------- 마크다운 ---------- */
  const md = [];
  md.push('# ' + getSetting_('시스템이름', CFG.TITLE) + ' 보고서');
  md.push('');
  md.push('- **기간**: ' + period);
  md.push('- **생성일**: ' + today);
  md.push('');
  md.push('## 1. 요약');
  md.push('');
  md.push('| 구분 | 값 |');
  md.push('|---|---|');
  md.push('| 대상 ' + U + ' | ' + units.length + ' |');
  md.push('| 제출한 ' + U + ' | ' + submitted.length + ' (' + rate + '%) |');
  md.push('| 미제출 ' + U + ' | ' + missing.length + ' |');
  md.push('| 총 제출 건수 | ' + totalSubs + ' |');
  md.push('| 총 사진 수 | ' + totalPhotos + ' |');
  md.push('');

  md.push('## 2. ' + U + '별 현황');
  md.push('');
  md.push('| ' + U + ' | ' + G + ' | 제출건수 | 사진 | 취합항목 | 최종제출 |');
  md.push('|---|---|---:|---:|---|---|');
  units.forEach(function (u) {
    const d = perUnit[u.name];
    md.push('| ' + u.name + ' | ' + (u.group || '') + ' | ' + (d ? d.count : 0) + ' | ' +
      (d ? d.photos : 0) + ' | ' + (d ? Object.keys(d.items).join(', ') : '—') + ' | ' +
      (d ? d.last : '미제출') + ' |');
  });
  md.push('');

  md.push('## 3. 항목별 집계');
  md.push('');
  md.push('| 취합항목 | 제출건수 | 제출한 ' + U + ' 수 |');
  md.push('|---|---:|---:|');
  CHECK_ITEMS.forEach(function (it) {
    const d = perItem[it];
    md.push('| ' + it + ' | ' + (d ? d.count : 0) + ' | ' +
      (d ? Object.keys(d.units).length : 0) + ' |');
  });
  md.push('');

  md.push('## 4. 미제출 ' + U + ' (' + missing.length + ')');
  md.push('');
  if (missing.length) {
    missing.forEach(function (u) {
      md.push('- ' + u.name + (u.group ? ' (' + u.group + ')' : '') +
        (u.manager ? ' · ' + u.manager : ''));
    });
  } else {
    md.push('전원 제출 완료');
  }
  md.push('');

  md.push('## 5. 특이사항');
  md.push('');
  let noteCount = 0;
  units.forEach(function (u) {
    const d = perUnit[u.name];
    if (!d || !d.notes.length) return;
    noteCount += d.notes.length;
    md.push('### ' + u.name);
    d.notes.forEach(function (n) { md.push('- (' + n.date + ') ' + n.text); });
    md.push('');
  });
  if (!noteCount) { md.push('접수된 특이사항 없음'); md.push(''); }

  const markdown = md.join('\n');

  /* ---------- 보고서 시트 ---------- */
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rp = getOrCreateSheet_(ss, CFG.S_REP);
  rp.clear();
  let r = 1;
  rp.getRange(r++, 1).setValue(getSetting_('시스템이름', CFG.TITLE) + ' 보고서')
    .setFontSize(14).setFontWeight('bold');
  rp.getRange(r++, 1).setValue('기간 ' + period + '   |   생성 ' + today).setFontColor('#64748B');
  r++;
  rp.getRange(r, 1, 1, 5).setValues([['대상 ' + U, '제출', '미제출', '제출건수', '사진']])
    .setFontWeight('bold').setBackground('#1E293B').setFontColor('#ffffff');
  r++;
  rp.getRange(r++, 1, 1, 5).setValues([[units.length,
    submitted.length + ' (' + rate + '%)', missing.length, totalSubs, totalPhotos]]);
  r++;

  const head = [U, G, '제출건수', '사진', '취합항목', '최종제출'];
  rp.getRange(r, 1, 1, head.length).setValues([head])
    .setFontWeight('bold').setBackground('#1E293B').setFontColor('#ffffff');
  r++;
  const body = units.map(function (u) {
    const d = perUnit[u.name];
    return [u.name, u.group || '', d ? d.count : 0, d ? d.photos : 0,
            d ? Object.keys(d.items).join(', ') : '', d ? d.last : '미제출'];
  });
  if (body.length) {
    rp.getRange(r, 1, body.length, head.length).setValues(body);
    body.forEach(function (b, i) {
      if (b[5] === '미제출') rp.getRange(r + i, 1, 1, head.length).setBackground('#FEF2F2');
    });
  }
  rp.setFrozenRows(4);
  rp.setColumnWidth(1, 140);
  rp.setColumnWidth(5, 220);
  rp.setColumnWidth(6, 140);

  /* ---------- .md 파일 저장 ---------- */
  const folder = getOrCreateFolder_(getRootFolder_(), '보고서');
  const fname = '보고서_' + fromStr.replace(/-/g, '') + '-' + toStr.replace(/-/g, '') + '.md';
  folder.getFilesByName(fname);
  const it = folder.getFilesByName(fname);
  while (it.hasNext()) it.next().setTrashed(true);
  const file = folder.createFile(Utilities.newBlob(markdown, 'text/markdown', fname));

  return {
    markdown: markdown,
    fileUrl: file.getUrl(),
    fileName: fname,
    summary: { units: units.length, submitted: submitted.length, rate: rate,
               subs: totalSubs, photos: totalPhotos, missing: missing.length }
  };
}


/* ============================================================
 *  웹앱 진입점
 * ============================================================ */
function doGet(e) {
  const p = (e && e.parameter) || {};

  if (p.page === 'admin') {
    const pin = String(getSetting_('현황판PIN', ''));
    if (pin && String(p.k || '') !== pin) {
      return HtmlService.createHtmlOutput(
        '<div style="font-family:sans-serif;padding:40px;text-align:center;color:#666">접근 권한이 없습니다.</div>');
    }
    const ta = HtmlService.createTemplateFromFile('admin');
    ta.title = getSetting_('시스템이름', CFG.TITLE);
    ta.unitLabel = CFG.UNIT_LABEL;
    ta.groupLabel = CFG.GROUP_LABEL;
    return ta.evaluate().setTitle(ta.title + ' 현황')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }

  const t = HtmlService.createTemplateFromFile('form');
  t.title = getSetting_('시스템이름', CFG.TITLE);
  t.unitLabel = CFG.UNIT_LABEL;
  t.units = getActiveUnits_().map(function (s) { return s.name; });
  t.items = CHECK_ITEMS;
  t.preUnit = p.s || '';
  t.maxSide = Number(getSetting_('사진최대크기', 1600)) || 1600;
  t.maxPhotos = CFG.MAX_PHOTOS;
  return t.evaluate().setTitle(t.title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}


/* ============================================================
 *  제출 처리
 * ============================================================ */
function createSubmission(meta) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const lg = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.S_LOG);

    const unit = String(meta.unit || '').trim();
    if (!unit) throw new Error(CFG.UNIT_LABEL + '를 선택해주세요.');
    const group = unitGroup_(unit);

    const base = meta.baseDate ? new Date(meta.baseDate + 'T00:00:00+09:00') : new Date();
    const items = (meta.items || []).join(', ');
    const primary = ((meta.items || [])[0] || '기타').replace(/\s/g, '');

    const root = getRootFolder_();
    const yF = getOrCreateFolder_(root, Utilities.formatDate(base, CFG.TZ, 'yyyy'));
    const mF = getOrCreateFolder_(yF, Utilities.formatDate(base, CFG.TZ, 'MM') + '월');
    const uF = getOrCreateFolder_(mF, unit);
    const stamp = Utilities.formatDate(new Date(), CFG.TZ, 'HHmm');
    const sub = uF.createFolder(Utilities.formatDate(base, CFG.TZ, 'yyMMdd') + '_' + primary + '_' + stamp);

    const ws = weekStart_(base);
    lg.appendRow([new Date(), ws, weekLabel_(ws), unit, group,
      String(meta.reporter || '').trim(), items, base, 0, '', sub.getId(),
      String(meta.note || '').trim(), '대기', '']);

    const r = lg.getLastRow();
    lg.getRange(r, 1).setNumberFormat('yyyy-mm-dd hh:mm');
    lg.getRange(r, 2).setNumberFormat('yyyy-mm-dd');
    lg.getRange(r, 8).setNumberFormat('yyyy-mm-dd');
    lg.getRange(r, 10).setFormula('=HYPERLINK("' + sub.getUrl() + '","📷 사진 보기")');

    return { row: r, folderId: sub.getId(),
             prefix: Utilities.formatDate(base, CFG.TZ, 'yyMMdd') + '_' + unit + '_' + primary };
  } finally {
    lock.releaseLock();
  }
}

function addPhoto(folderId, prefix, index, file) {
  const folder = DriveApp.getFolderById(folderId);
  const ext = (file.mimeType === 'image/png') ? 'png' : 'jpg';
  const name = prefix + '_' + pad2_(index) + '.' + ext;
  return folder.createFile(
    Utilities.newBlob(Utilities.base64Decode(file.data), file.mimeType, name)).getId();
}

function finalizeSubmission(row, count) {
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.S_LOG)
    .getRange(row, 9).setValue(count);
  try { refreshWeekSheet(); } catch (e) {}
  return true;
}


/* ============================================================
 *  주간현황
 * ============================================================ */
function refreshWeekSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getOrCreateSheet_(ss, CFG.S_WEEK);
  const units = getActiveUnits_();
  const ws = weekStart_(new Date());
  const data = weekData_(ws);

  sh.clear();
  sh.getRange(1, 1).setValue('이번 주 제출 현황  (' + weekLabel_(ws) + ')')
    .setFontSize(13).setFontWeight('bold');

  const header = [CFG.UNIT_LABEL, CFG.GROUP_LABEL, '유형'].concat(CHECK_ITEMS).concat(['사진', '최종제출']);
  sh.getRange(3, 1, 1, header.length).setValues([header])
    .setFontWeight('bold').setBackground('#1E293B').setFontColor('#ffffff')
    .setHorizontalAlignment('center');

  const rows = units.map(function (s) {
    const d = data[s.name];
    const line = [s.name, s.group, s.type];
    CHECK_ITEMS.forEach(function (it) { line.push(d && d.items[it] ? '●' : ''); });
    line.push(d ? d.photos : 0);
    line.push(d ? d.last : '');
    return line;
  });
  if (rows.length) {
    sh.getRange(4, 1, rows.length, header.length).setValues(rows);
    sh.getRange(4, 4, rows.length, CHECK_ITEMS.length)
      .setHorizontalAlignment('center').setFontColor('#4338CA').setFontSize(13);
    rows.forEach(function (r, i) {
      const done = CHECK_ITEMS.some(function (it, j) { return r[3 + j] === '●'; });
      if (!done) sh.getRange(4 + i, 1, 1, header.length).setBackground('#FEF2F2');
    });
  }

  const submitted = rows.filter(function (r) {
    return CHECK_ITEMS.some(function (it, j) { return r[3 + j] === '●'; });
  }).length;
  sh.getRange(1, 5).setValue('제출 ' + submitted + ' / ' + units.length +
    (units.length ? '  (' + Math.round(submitted / units.length * 100) + '%)' : ''))
    .setFontWeight('bold');

  sh.setFrozenRows(3);
  sh.setColumnWidth(1, 130);
}


/* ============================================================
 *  미제출 알림
 * ============================================================ */
function weeklyReminder() {
  const ws = weekStart_(new Date());
  const data = weekData_(ws);
  const units = getActiveUnits_();
  const missing = units.filter(function (s) { return !data[s.name]; });
  const title = getSetting_('시스템이름', CFG.TITLE);
  const admin = getSetting_('관리자이메일', Session.getEffectiveUser().getEmail());
  const url = webAppUrl_();

  const body = '[' + title + '] ' + weekLabel_(ws) + '\n\n' +
    '제출 ' + (units.length - missing.length) + ' / ' + units.length + '\n\n' +
    (missing.length
      ? '■ 미제출 (' + missing.length + ')\n' + missing.map(function (s) {
          return ' · ' + s.name + (s.manager ? ' / ' + s.manager : ''); }).join('\n')
      : '■ 전원 제출 완료') +
    '\n\n제출 링크: ' + url + '\n';

  if (admin) MailApp.sendEmail(admin, '[' + title + '] ' + weekLabel_(ws) +
    ' 미제출 ' + missing.length + '건', body);

  missing.forEach(function (s) {
    if (!s.email) return;
    MailApp.sendEmail(s.email, '[' + title + '] ' + s.name + ' 제출 요청 (' + weekLabel_(ws) + ')',
      s.name + ' 담당자님,\n\n' + weekLabel_(ws) + ' 제출이 아직 확인되지 않았습니다.\n' +
      '아래 링크에서 제출 부탁드립니다.\n\n' + url + '\n');
  });

  refreshWeekSheet();
  return missing.length;
}

function sendReminderNow() {
  SpreadsheetApp.getUi().alert('알림을 보냈습니다. 미제출 ' + weeklyReminder() + '건');
}


/* ============================================================
 *  현황판 조회
 * ============================================================ */
function listWeeks() {
  const lg = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.S_LOG);
  const out = [], seen = {};
  if (lg.getLastRow() > 1) {
    lg.getRange(2, 2, lg.getLastRow() - 1, 1).getValues().forEach(function (r) {
      if (!r[0]) return;
      const k = Utilities.formatDate(new Date(r[0]), CFG.TZ, 'yyyy-MM-dd');
      if (!seen[k]) { seen[k] = 1; out.push(k); }
    });
  }
  const cur = Utilities.formatDate(weekStart_(new Date()), CFG.TZ, 'yyyy-MM-dd');
  if (!seen[cur]) out.push(cur);
  out.sort().reverse();
  return out.slice(0, 16).map(function (k) {
    return { key: k, label: weekLabel_(new Date(k + 'T00:00:00+09:00')) };
  });
}

function getBoard(weekKey) {
  const ws = new Date(weekKey + 'T00:00:00+09:00');
  const data = weekData_(ws);
  const units = getActiveUnits_();
  return {
    weekKey: weekKey,
    weekLabel: weekLabel_(ws),
    items: CHECK_ITEMS,
    total: units.length,
    done: units.filter(function (s) { return !!data[s.name]; }).length,
    groups: units.map(function (u) { return u.group; })
      .filter(function (v, i, a) { return v && a.indexOf(v) === i; }),
    units: units.map(function (s) {
      const d = data[s.name];
      return { name: s.name, group: s.group, type: s.type, manager: s.manager,
               submitted: !!d, items: d ? d.items : {}, photos: d ? d.photos : 0,
               last: d ? d.last : '', subs: d ? d.subs : [] };
    })
  };
}

function getPhotos(folderId) {
  const out = [];
  try {
    const it = DriveApp.getFolderById(folderId).getFiles();
    while (it.hasNext() && out.length < 30) {
      const f = it.next();
      let thumb = '';
      try {
        const b = f.getThumbnail();
        if (b) thumb = 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes());
      } catch (e) {}
      out.push({ name: f.getName(), url: f.getUrl(), thumb: thumb });
    }
  } catch (e) {}
  return out;
}


/* ============================================================
 *  내부 유틸
 * ============================================================ */
function weekData_(ws) {
  const lg = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.S_LOG);
  const map = {};
  if (lg.getLastRow() < 2) return map;
  const key = Utilities.formatDate(ws, CFG.TZ, 'yyyy-MM-dd');

  lg.getRange(2, 1, lg.getLastRow() - 1, LOG_HEADERS.length).getValues().forEach(function (v) {
    if (!v[1]) return;
    if (Utilities.formatDate(new Date(v[1]), CFG.TZ, 'yyyy-MM-dd') !== key) return;
    const name = v[3];
    if (!map[name]) map[name] = { items: {}, photos: 0, last: '', subs: [] };
    String(v[6] || '').split(',').forEach(function (it) {
      it = it.trim(); if (it) map[name].items[it] = true;
    });
    map[name].photos += Number(v[8] || 0);
    const ts = Utilities.formatDate(new Date(v[0]), CFG.TZ, 'MM/dd HH:mm');
    if (ts > map[name].last) map[name].last = ts;
    map[name].subs.push({ at: ts, reporter: v[5], items: String(v[6] || ''),
      photos: Number(v[8] || 0), folderId: v[10], note: v[11], status: v[12] });
  });
  return map;
}

function getActiveUnits_() {
  const st = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.S_UNIT);
  if (!st || st.getLastRow() < 2) {
    return UNIT_MASTER.map(function (s) {
      return { name: s[0], group: s[1], type: s[2], manager: '', email: '' };
    });
  }
  return st.getRange(2, 1, st.getLastRow() - 1, 6).getValues()
    .filter(function (r) { return r[0] && String(r[5]).toUpperCase() !== 'N'; })
    .map(function (r) {
      return { name: r[0], group: r[1], type: r[2], manager: r[3], email: r[4] };
    });
}

function unitGroup_(name) {
  const hit = getActiveUnits_().filter(function (s) { return s.name === name; })[0];
  return hit ? hit.group : '';
}

function getSetting_(key, dflt) {
  const cf = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CFG.S_SET);
  if (!cf || cf.getLastRow() < 2) return dflt;
  const v = cf.getRange(2, 1, cf.getLastRow() - 1, 2).getValues();
  for (let i = 0; i < v.length; i++) if (v[i][0] === key) return v[i][1] || dflt;
  return dflt;
}

function webAppUrl_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

function alertNotDeployed_() {
  SpreadsheetApp.getUi().alert(
    '아직 웹앱으로 배포되지 않았습니다.\n\n' +
    '배포 ▸ 새 배포 ▸ 유형 [웹 앱]\n' +
    '실행 계정: 나\n액세스 권한: 모든 사용자\n\n배포 후 다시 눌러주세요.');
}

function getRootFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('ROOT_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = getOrCreateFolder_(DriveApp.getRootFolder(), CFG.ROOT_FOLDER_NAME);
  props.setProperty('ROOT_ID', f.getId());
  return f;
}

function getOrCreateSheet_(ss, name) { return ss.getSheetByName(name) || ss.insertSheet(name); }

function getOrCreateFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

/** 월요일 기준 주 시작일 */
function weekStart_(d) {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  return t;
}

function weekLabel_(ws) {
  const we = new Date(ws); we.setDate(we.getDate() + 6);
  return Utilities.formatDate(ws, CFG.TZ, 'M/d') + '~' + Utilities.formatDate(we, CFG.TZ, 'M/d');
}

function pad2_(n) { return (n < 10 ? '0' : '') + n; }
