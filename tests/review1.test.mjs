// 对比箭头的形状（新增、两段都 0、本段不完整、上一段 0 展示）、i18n 防御、英文日期和句子、排版几处。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

let req = createRequire(import.meta.url);
let I = req('../i18n.js');
let C = req('../calc.js');
let repo = dirname(dirname(fileURLToPath(import.meta.url)));
let read = f => readFileSync(join(repo, f), 'utf8');
let zh = m => I.msg('zh', m);
let en = m => I.msg('en', m);
let NOW = new Date('2026-11-25T09:00:00Z');
let NB = ' ';

function site(google, bing) {
    let mk = (daily, extra) => Object.assign({ status: 'ok', error: null, property: 'p', lastSuccessAt: '2026-11-25T08:00:00.000Z', coveredFrom: '2026-11-01',
        firstDate: daily[0] ? daily[0][0] : null, dataThrough: '2026-11-23', confirmedThrough: '2026-11-23', daily }, extra || {});
    return { key: 'a.com', endDate: '2026-11-23', firstDate: '2026-11-01', google: mk(google.daily, google.extra), bing: mk(bing.daily, bing.extra), ranges: {}, index: null };
}
let board = s => ({ version: 3, fetchedAt: '2026-11-25T08:00:00.000Z', generatedAt: '2026-11-25T08:00:00.000Z', sites: [s] });
let cellOf = (vm, field, src) => vm.cards.find(c => c.field === field).rows.find(r => r.source === src);

// ---------- 对比 ----------

test('对比：本段对这一家不完整（范围终点是另一家的，这家只确认到前一天）不给百分比，写“这段只有 N 天数据”', () => {
    // 谷歌只确认到 11-22，Bing 到 11-23：范围 11-17..11-23，谷歌本段只有 6 天
    let s = site({ daily: [['2026-11-13', 5, 50, 6], ['2026-11-20', 10, 100, 4]], extra: { confirmedThrough: '2026-11-22' } },
        { daily: [['2026-11-14', 1, 10, null], ['2026-11-20', 2, 20, null]] });
    let vm = C.viewModel(board(s), 'a.com', '7', NOW);
    let g = cellOf(vm, 'clicks', 'google');
    assert.deepEqual([g.change.kind, zh(g.change), en(g.change)], ['na', '这段只有 6 天数据', 'this period has only 6 days of data']);
    assert.equal(C.showsChange(g.change), false);
    // Bing 本段完整：照常给百分比（2 对 1 = +100%）
    assert.equal(zh(cellOf(vm, 'clicks', 'bing').change), '+100%');
    // 补齐那一天以后谷歌也给百分比（10 对 5 = +100%）
    s.google.confirmedThrough = '2026-11-23';
    assert.equal(zh(cellOf(C.viewModel(board(s), 'a.com', '7', NOW), 'clicks', 'google').change), '+100%');
});

test('对比：上一段 0 展示时，点击率、排名写“上一段 0 展示，没法比”，不写“上一段没有数据”；点击、展示写“新增”', () => {
    let s = site({ daily: [['2026-11-13', 0, 0, null], ['2026-11-20', 10, 100, 4]] }, { daily: [] });
    let vm = C.viewModel(board(s), 'a.com', '7', NOW);
    for (let f of ['ctr', 'position']) {
        let c = cellOf(vm, f, 'google');
        assert.deepEqual([c.change.kind, zh(c.change)], ['na', '上一段 0 展示，没法比'], f);
        assert.equal(en(c.change), 'previous period had 0 impressions, nothing to compare');
    }
    for (let f of ['clicks', 'impressions']) assert.deepEqual([cellOf(vm, f, 'google').change.kind, zh(cellOf(vm, f, 'google').change)], ['new', '新增'], f);
    // 上一段真的没有数据（在覆盖起点之前）时才写“上一段没有数据”
    s.google.coveredFrom = '2026-11-17';
    s.google.daily = s.google.daily.filter(r => r[0] >= '2026-11-17');
    let vm2 = C.viewModel(board(s), 'a.com', '7', NOW);
    assert.equal(zh(cellOf(vm2, 'ctr', 'google').change), '上一段没有数据');
});

test('对比：两段都是 0 的格子不挂对比、不计数、不提；“新增”显示在格子里，也不进汇总', () => {
    // Bing 两段都是 0 展示 0 点击；谷歌点击 0 → 3（新增），展示 20 → 30（+50%），点击率 0% → 10%（新增），排名 5 对 5（持平）
    let s = site({ daily: [['2026-11-13', 0, 20, 5], ['2026-11-20', 3, 30, 5]] }, { daily: [['2026-11-13', 0, 0, null], ['2026-11-20', 0, 0, null]] });
    let vm = C.viewModel(board(s), 'a.com', '7', NOW);
    assert.equal(cellOf(vm, 'clicks', 'bing').change, undefined);
    assert.equal(cellOf(vm, 'impressions', 'bing').change, undefined);
    assert.equal(cellOf(vm, 'clicks', 'google').change.kind, 'new');
    assert.equal(zh(cellOf(vm, 'impressions', 'google').change), '+50%');
    // 汇总只数持平（排名 5 对 5）这一个
    let cells = vm.cards.flatMap(c => c.rows);
    let na = C.naSummary(cells);
    assert.equal(na.total, 1);
    assert.equal(zh(na), '有 1 个数字没标对比（持平：1 个），鼠标停在数字上看原因');
    // 本段不完整、但两段都是 0：照样不挂（不报“这段只有 N 天”）
    s.bing.confirmedThrough = '2026-11-22';
    s.google.confirmedThrough = '2026-11-23';
    let vm3 = C.viewModel(board(s), 'a.com', '7', NOW);
    assert.equal(cellOf(vm3, 'clicks', 'bing').change, undefined);
    assert.equal(cellOf(vm3, 'impressions', 'bing').change, undefined);
});

test('没标对比的数字：模型照旧按卡片合成一句；照参考图卡片和指标块里不再单占一行，原因放在每个数字的悬停里', () => {
    let s = site({ daily: [['2026-11-13', 5, 50, 6], ['2026-11-20', 10, 100, 4]], extra: { confirmedThrough: '2026-11-22' } }, { daily: [['2026-11-13', 1, 10, null], ['2026-11-20', 1, 10, null]] });
    let s2 = Object.assign(site({ daily: [['2026-11-13', 5, 50, 6], ['2026-11-20', 10, 100, 4]] }, { daily: [['2026-11-13', 1, 10, null], ['2026-11-20', 2, 30, null]] }), { key: 'b.com' });
    let o = C.overviewModel({ ...board(s), sites: [s, s2] }, '7', NOW);
    // a.com：谷歌两格本段不完整、Bing 两格持平
    assert.equal(zh(o.rows[0].na), '有 4 个数字没标对比（这段只有 6 天数据：2 个，持平：2 个），鼠标停在数字上看原因');
    assert.equal(o.rows[1].na, null);
    let app = read('app.js');
    // 参考图里没有“有 N 个数字没标对比”那一行
    assert.doesNotMatch(app, /na-line|naSummary/);
    // 每个数字的悬停里写没标对比的原因
    assert.match(app, /mx\.span\(\{ class: valClass\(cell\) \+ ' tm-v', title: naTitle\(tx, cell\) \}, tx\.m\(cell\.msg\)\)/);
    assert.equal(I.t('zh', 'chg_title_na', { change: { code: 'chg_cur_partial', days: 6 } }), '没标对比：这段只有 6 天数据');
});

test('格子：状态 ok 但从没确认过任何日期时写“没数据”，和状态条“还没有任何数据”一致，不写 0', () => {
    let src = { status: 'ok', confirmedThrough: null, dataThrough: null, daily: [] };
    for (let f of ['clicks', 'impressions', 'ctr', 'position']) {
        let c = C.cellText(src, null, f);
        assert.deepEqual([c.kind, zh(c.msg), en(c.msg)], ['off', '没数据', 'No data'], f);
    }
    assert.match(zh(C.sourceStatus(src, 'google', '2026-11-25', null, null).msg), /还没有任何数据/);
});

// ---------- i18n 防御 ----------

test('i18n.msg：必需参数缺了显示退路文字，不出现 undefined；没有 code 的对象不显示 [object Object]', () => {
    let bad = /undefined|NaN|\[object Object\]/;
    let cases = [
        { code: 'attn_fetch_failed' },                       // 函数：缺 site、src
        { code: 'google_key_missing' },                      // 模板：缺 path
        { code: 'st_ok', src: 'google' },                    // 嵌套 lag：缺 through
        { code: 'err_http', status: 500 },                   // 缺 step
        { code: 'url_throttled', cause: { code: 'err_http' } }, // 套娃里缺
        { code: 'account_error' },
        { code: 'chg_cur_partial' }
    ];
    for (let m of cases) for (let lang of ['zh', 'en']) {
        let out = I.msg(lang, m);
        assert.doesNotMatch(out, bad, lang + ' ' + m.code + ' → ' + out);
        assert.ok(out.includes(m.code), '退路文字带上代码，方便查：' + out);
    }
    assert.equal(zh({ code: 'google_key_missing' }), '这条提示缺少内容（google_key_missing）');
    assert.equal(en({ code: 'google_key_missing' }), 'This message is missing details (google_key_missing)');
    // 没有 code 的对象：有 text / message 用它，都没有写“原因不明”
    assert.equal(zh({ status: 500 }), '原因不明');
    assert.equal(en({ status: 500 }), 'Unknown reason');
    assert.equal(en({ message: 'socket hang up' }), 'socket hang up');
    assert.equal(zh({ code: 'st_error', src: 'bing', noKey: false, error: { status: 500 } }), 'Bing 拉取失败：原因不明。还没有成功拉过，没有数据');
    // t() 同样兜底
    assert.doesNotMatch(I.t('en', 'range_line', {}), bad);
    assert.doesNotMatch(I.t('zh', 'stale_banner', {}), bad);
    // 对方接口原文里本来就有 undefined 的，照原样显示，不当成缺参数
    assert.equal(en({ code: 'err_api', step: { code: 'step_bing_daily' }, detail: 'x is undefined' }), 'Bing daily traffic failed: x is undefined');
    // 但只放行那段原文自己：别的参数缺了照样兜底，不能被一个本来就带 undefined 的无关参数带过去
    let leak = { code: 'err_http', step: { code: 'step_bing_sites' }, detail: 'x is undefined' };
    assert.equal(zh(leak), zh({ code: 'err_http' }), '缺了 status：中文退路文字');
    assert.doesNotMatch(zh(leak), /HTTP undefined/);
    assert.doesNotMatch(en(leak), /HTTP undefined/);
    assert.match(en(leak), /missing details \(err_http\)/);
    assert.equal(I.t('en', 'setup_cmd_failed', { cmd: 'crontab -', text: 'got undefined from x' }), I.t('en', 'setup_cmd_failed', {}), 't() 同样：缺了 exit 就兜底');
    // 原文带 undefined、参数都齐：照常
    assert.equal(en({ ...leak, status: 500 }), 'Bing site list failed: HTTP 500: x is undefined');
    // 参数齐全的照常
    assert.equal(zh({ code: 'attn_fetch_failed', site: 'a.com', src: 'bing', hasOld: false }), 'a.com：Bing 拉取失败');
    assert.equal(en(0), '0');
});

// ---------- 英文日期、句子 ----------

test('英文日期：Nov 27 / Oct 31 – Nov 27，跨年带年份，月和日之间不换行；中文照原样', () => {
    assert.equal(I.day('en', '2026-11-27'), 'Nov' + NB + '27');
    assert.equal(I.day('en', '2026-11-27', true), 'Nov' + NB + '27,' + NB + '2026');
    assert.equal(I.day('zh', '2026-11-27'), '2026-11-27');
    assert.equal(I.span('en', '2026-10-31', '2026-11-27'), 'Oct' + NB + '31' + NB + '– Nov' + NB + '27');
    assert.equal(I.span('en', '2025-12-30', '2026-01-05'), 'Dec' + NB + '30,' + NB + '2025' + NB + '– Jan' + NB + '5,' + NB + '2026');
    let plain = s => s.replace(/ /g, ' ');
    // 卡片范围、Range 行、状态条、词报日期
    assert.equal(plain(I.t('en', 'range_short', { from: '2026-10-31', to: '2026-11-27' })), 'Oct 31 – Nov 27');
    assert.equal(I.t('zh', 'range_short', { from: '2026-10-31', to: '2026-11-27' }), '2026-10-31 至 2026-11-27');
    assert.match(plain(I.t('en', 'range_line', { from: '2026-10-31', to: '2026-11-27', prevFrom: '2026-10-03', prevTo: '2026-10-30' })), /^Range Oct 31 – Nov 27 .*compared with Oct 3 – Oct 30$/);
    // 本段在 1 月、上一段在去年 12 月：每段自己不跨年，但两段之间跨年，两段都带年份
    assert.match(plain(I.t('en', 'range_line', { from: '2026-01-02', to: '2026-01-29', prevFrom: '2025-12-05', prevTo: '2026-01-01' })), /^Range Jan 2, 2026 – Jan 29, 2026 .*compared with Dec 5, 2025 – Jan 1, 2026$/);
    assert.match(plain(I.t('en', 'range_line', { from: '2026-01-05', to: '2026-01-11', prevFrom: '2025-12-29', prevTo: '2026-01-04' })), /^Range Jan 5, 2026 – Jan 11, 2026 .*compared with Dec 29, 2025 – Jan 4, 2026$/);
    assert.match(plain(I.t('en', 'range_line', { from: '2026-12-01', to: '2026-12-28', prevFrom: '2026-11-03', prevTo: '2026-11-30' })), /^Range Dec 1 – Dec 28 .*compared with Nov 3 – Nov 30$/, '同一年里不带年份');
    assert.match(plain(I.t('en', 'range_line', { from: '2026-01-02', to: '2026-01-29' })), /^Range Jan 2 – Jan 29 /, '没有上一段时不带年份');
    assert.match(I.t('zh', 'range_line', { from: '2026-01-02', to: '2026-01-29', prevFrom: '2025-12-05', prevTo: '2026-01-01' }), /2026-01-02 至 2026-01-29.*对比 2025-12-05 至 2026-01-01/);
    assert.equal(plain(en({ code: 'st_ok', src: 'google', through: '2026-11-27', lag: 2 })), 'Google: OK, data confirmed through Nov 27 (2 days behind today)');
    assert.match(plain(I.t('en', 'bing_report_note', { date: '2026-11-23' })), /^Dated Nov 23\. /);
    assert.match(plain(I.t('en', 'index_method', { date: '2026-11-23' })), /\(Nov 23\)\.$/);
    // 图表悬停、词报下拉也走同一个格式
    let app = read('app.js');
    assert.match(app, /tx\.day\(dates\[idx\], crossYear\)/);
    assert.match(app, /mx\.option\(\{ value: r\.date \}, tx\.day\(r\.date\)\)/);
});

test('英文句子：接在句号后面的“data confirmed”句首大写；pill 统一成 “Google: not connected” 一种写法', () => {
    let z = en({ code: 'st_zero', src: 'google', through: '2026-11-23', lag: 2, index: { code: 'ix_note_google', indexed: 0, total: 3 } });
    assert.match(z, /may not be indexed yet\. Data confirmed through/);
    assert.match(en({ code: 'st_nodata', src: 'bing', through: '2026-11-23', lag: null }), /no data in this period yet\. Data confirmed/);
    assert.match(en({ code: 'st_ok', src: 'bing', through: '2026-11-23' }), /^Bing: OK, data confirmed/);
    let pills = ['ss_ok', 'ss_no_key', 'ss_error', 'ss_no_data', 'ss_zero', 'ss_off'].map(c => I.t('en', 'pill', { src: 'google', status: { code: c } }));
    assert.deepEqual(pills, ['Google: OK', 'Google: no key', 'Google: fetch failed', 'Google: no data', 'Google: 0 impressions', 'Google: not connected']);
    // Bing 收录未知：大写开头，页面上不加粗
    assert.equal(I.t('en', 'ix_unknown'), 'Unknown');
});

test('Bing 词报切到旧一期时标题写“Bing 词报（日期 X）”，不写“最近一份”', () => {
    assert.equal(I.t('zh', 'bing_report_title_dated', { date: '2026-11-16' }), 'Bing 词报（日期 2026-11-16）');
    assert.equal(I.t('en', 'bing_report_title_dated', { date: '2026-11-16' }).replace(/ /g, ' '), 'Bing report (Nov 16)');
    assert.match(read('app.js'), /rep && rep !== reports\[0\] \? tx\.t\('bing_report_title_dated', \{ date: rep\.date \}\) : tx\.t\('bing_report_title'\)/);
});

// ---------- 图表、排版 ----------

test('大图终点标签：两家挨着且贴着底边（都是 0）时把上面那个往上挪，不叠在一起；底下放得下就往下挪', () => {
    let bottom = 234;
    let both0 = C.spreadEndLabels([{ x: 900, ly: 238 }, { x: 900, ly: 238 }], bottom);
    assert.equal(Math.abs(both0[0].ly - both0[1].ly), 14);
    assert.ok(Math.max(both0[0].ly, both0[1].ly) <= 238, '不往底边外面挪');
    let mid = C.spreadEndLabels([{ x: 900, ly: 100 }, { x: 900, ly: 105 }], bottom);
    assert.deepEqual(mid.map(p => p.ly), [100, 114]);
    // 离得够远不动
    assert.deepEqual(C.spreadEndLabels([{ x: 900, ly: 100 }, { x: 900, ly: 130 }], bottom).map(p => p.ly), [100, 130]);
    assert.deepEqual(C.spreadEndLabels([{ x: 100, ly: 100 }, { x: 900, ly: 100 }], bottom).map(p => p.ly), [100, 100]);
});

test('排版：数值和日期不在词中间断开；表格搜索词按词换行；页签放不下时换行', () => {
    let css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
    let rule = sel => { let m = css.match(new RegExp('(^|\\n)' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}')); return m ? m[2] : ''; };
    assert.match(rule('.v-num'), /white-space:\s*nowrap/);
    assert.match(rule('.v-txt'), /overflow-wrap:\s*normal/);
    assert.doesNotMatch(rule('.tbl .k'), /break-all/);
    assert.match(rule('.tbl .k'), /word-break:\s*normal/);
    assert.match(rule('.tabs'), /flex-wrap:\s*wrap/);
    assert.doesNotMatch(rule('.tabs'), /overflow-x/);
    // 总览卡片：“点击 3,420 +35.6%”标签、数字、变化各占一列（数字、变化各自不换行）
    assert.match(rule('.t-ms'), /grid-template-columns:\s*auto minmax\(0, max-content\) auto/);
    assert.match(rule('.chg'), /white-space:\s*nowrap/);
    assert.match(rule('.stat-v'), /white-space:\s*nowrap/);
    // 数值格子按“数字 / 说明”分 class
    assert.match(read('app.js'), /cell\.msg\.code === 'val' \? ' v-num' : ' v-txt'/);
});

test('切语言只改语言，当前站、页签、范围原样留着；当前站记在 #site=，刷新也停在原处；切页签把选中项滚进视野', () => {
    let app = read('app.js');
    assert.match(app, /let setLang = l => set\(\{ lang: l \}\);/);
    assert.match(app, /let go = key => \{ saveSiteHash\(key\); set\(/);
    assert.match(app, /let hashSite = C\.siteFromHash\(location\.hash, D\);\s*if \(hashSite\.clear\) saveSiteHash\(null\);/);
    assert.match(app, /siteKey: hashSite\.siteKey,/);
    assert.match(app, /if \(patch\.dtab\) \{[\s\S]{0,200}scrollIntoView\(\{ block: 'nearest', inline: 'nearest' \}\)/);
});

test('#site= 指向数据里没有的站：退回总览并清掉这个片段；指向有的站照旧停在那里', () => {
    let C = createRequire(import.meta.url)('../calc.js');
    let board = { sites: [{ key: 'example.net' }, { key: 'b c.example.org' }] };
    assert.deepEqual(C.siteFromHash('#site=example.net', board), { siteKey: 'example.net', clear: false });
    assert.deepEqual(C.siteFromHash('#site=' + encodeURIComponent('b c.example.org'), board), { siteKey: 'b c.example.org', clear: false });
    assert.deepEqual(C.siteFromHash('#site=gone.example.com', board), { siteKey: null, clear: true });
    assert.deepEqual(C.siteFromHash('#site=%E0%A4%A', board), { siteKey: null, clear: true }, '解码失败也清掉');
    assert.deepEqual(C.siteFromHash('#site=example.net', null), { siteKey: null, clear: true }, '没有数据时退回总览');
    assert.deepEqual(C.siteFromHash('', board), { siteKey: null, clear: false }, '没有片段时什么都不动');
    assert.deepEqual(C.siteFromHash('#other', board), { siteKey: null, clear: false });
});
