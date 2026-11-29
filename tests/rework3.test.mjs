// 深色版收尾：数字口径（收录合计改名、合计时间窗、收录未知不当 0、筛选范围、Bing 骤降用旧数据时注明）、
// 实现缺陷（字典重复键、页签读屏名字）、设计打磨（中性强调色、卡片数据行、图标、需要注意随严重程度、
// 首字母块配色、环形图配色、Bing 收录变化文字、手机 2 × 2 和页签横滑、1024 卡片排法、hashchange 切站）。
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
let en = m => I.msg('en', m).replace(/\u00a0/g, ' ');
let css = () => read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
let esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 顶层规则（行首的选择器）
let rule = (text, sel) => { let m = text.match(new RegExp('(^|\\n)' + esc(sel) + '\\s*\\{([^}]*)\\}')); return m ? m[2] : ''; };
// @media / @container 块的内容（按花括号配对）
function atBlock(text, head) {
    let i = text.indexOf(head);
    if (i < 0) return '';
    let start = text.indexOf('{', i), depth = 0;
    for (let j = start; j < text.length; j++) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}' && --depth === 0) return text.slice(start + 1, j);
    }
    return '';
}
// 块里面缩进的规则
let inner = (block, sel) => { let m = block.match(new RegExp('(^|\\n)\\s*' + esc(sel) + '\\s*\\{([^}]*)\\}')); return m ? m[2] : ''; };
function themeVars(sel) {
    let m = css().match(new RegExp('(^|\\n)' + esc(sel) + '\\s*\\{([^}]*)\\}'));
    return Object.fromEntries([...m[2].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(x => [x[1], x[2].trim()]));
}
let THEMES = [':root', ':root[data-theme="light"]'];
let lum = h => { let c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
let ratio = (a, b) => { let x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
let hsl = hex => {
    let [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    let max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    let s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    // chroma：max - min（0..1）。很亮、很暗的颜色 HSL 饱和度会虚高，判断“是不是中性 / 低饱和”用它
    if (!d) return { h: null, s, l, c: 0 };
    let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s, l, c: d };
};
let hueGap = (a, b) => { let d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };
let NOW = new Date('2026-11-24T10:00:00Z');

function mk(daily) {
    return { status: 'ok', daily, coveredFrom: '2026-09-01', confirmedThrough: '2026-11-23', dataThrough: '2026-11-23', firstDate: '2026-09-01', lastSuccessAt: '2026-11-24T08:00:00.000Z' };
}
function site(key, index) {
    return {
        key, endDate: '2026-11-23', firstDate: '2026-09-01',
        google: mk([['2026-11-20', 3, 30, 5], ['2026-10-20', 2, 30, 5]]),
        bing: mk([['2026-11-20', 1, 20, null], ['2026-10-20', 1, 20, null]]),
        index
    };
}
let board = (...sites) => ({ version: 3, fetchedAt: '2026-11-24T08:00:00.000Z', generatedAt: '2026-11-24T08:00:00.000Z', sites });

// ---------- 一、数字口径 ----------

test('1. 收录块照图叫“总收录页面”，悬停写清“谷歌已收录网址数 + Bing 收录页数，同一页会算两次”', () => {
    assert.equal(I.t('zh', 'tot_index'), '总收录页面');
    assert.equal(I.t('en', 'tot_index'), 'Total indexed pages');
    assert.equal(I.t('zh', 'tot_index_tip'), '谷歌已收录网址数 + Bing 收录页数，同一页会算两次');
    assert.match(I.t('en', 'tot_index_tip'), /counts twice/);
    let app = read('app.js');
    let tile = app.slice(app.indexOf('function totalTile('), app.indexOf('function totalsRow('));
    assert.match(tile, /let title = partsTitle\(tx, \[\s*tx\.t\('tot_index_tip'\)/);
});

test('2. 多站合计的说明按所选范围写“各站按自己最近 N 个已确认的日子相加”，“全部”写“各站全部已确认的日子”', () => {
    assert.equal(zh(C.totalsNote('28')), '合计 = 谷歌 + Bing，各站按自己最近 28 个已确认的日子相加；两家口径不同，仅供参考');
    assert.equal(zh(C.totalsNote('7')), '合计 = 谷歌 + Bing，各站按自己最近 7 个已确认的日子相加；两家口径不同，仅供参考');
    assert.equal(zh(C.totalsNote('90')), '合计 = 谷歌 + Bing，各站按自己最近 90 个已确认的日子相加；两家口径不同，仅供参考');
    assert.equal(zh(C.totalsNote('all')), '合计 = 谷歌 + Bing，各站全部已确认的日子相加；两家口径不同，仅供参考');
    assert.equal(en(C.totalsNote('28')), 'Combined = Google + Bing, each site summed over its own last 28 confirmed days. The two count differently, treat as a rough guide');
    assert.match(en(C.totalsNote('all')), /each site summed over all its confirmed days/);
    assert.match(read('app.js'), /totalsRow\(tx, o\.totals, o\.range\)/);
});

test('3. 谷歌收录“未知”（checked 为 0）不当 0 进合计：只加已知的部分并注明哪家未知；全都未知时合计是“—”', () => {
    let known = { sitemap: { count: 3 }, google: { indexed: 3, checked: 3, total: 3 }, bing: { inIndex: 5, trend: [['2026-11-23', 5]] } };
    let gUnknown = { sitemap: { count: 0 }, google: { indexed: 0, checked: 0, total: 24 }, bing: { inIndex: 7, trend: [['2026-11-23', 7]] } };
    let hist = { kind: 'na', code: 'chg_ix_history', days: 28 };
    // 一个站谷歌未知：谷歌只加已知那个站，合计 = 3 + 5 + 7，注明“谷歌有 1 个站未知”
    let t = C.overviewModel(board(site('a.com', known), site('b.com', gUnknown)), '28', NOW).totals.index;
    assert.deepEqual(t.google, { indexed: 3, total: 3, sites: 1 });
    assert.deepEqual(t.bing, { n: 12, sites: 2 });
    assert.deepEqual(t.total, { value: 15, only: null, unknown: [{ src: 'google', all: false, n: 1 }], change: hist });
    assert.equal(I.t('zh', 'tot_ix_unknown', { parts: t.total.unknown }), '谷歌有 1 个站未知');
    assert.equal(I.t('en', 'tot_ix_unknown', { parts: t.total.unknown }), 'Google unknown for 1 site');
    // 只有这一个谷歌未知的站：谷歌整家未知，合计只有 Bing 的数，注明“谷歌未知”
    let only = C.overviewModel(board(site('b.com', gUnknown)), '28', NOW).totals.index;
    assert.equal(only.google, null);
    assert.deepEqual(only.total, { value: 7, only: 'bing', unknown: [{ src: 'google', all: true, n: 1 }], change: hist });
    assert.equal(I.t('zh', 'tot_ix_unknown', { parts: only.total.unknown }), '谷歌未知');
    // 两家都未知：合计 value 为 null（页面写“—”），不是 0，也不比
    let none = { sitemap: { count: 0 }, google: { indexed: 0, checked: 0, total: 0 }, bing: { inIndex: null, trend: [] } };
    let all = C.overviewModel(board(site('c.com', none)), '28', NOW).totals.index;
    assert.deepEqual(all.total, { value: null, only: null, unknown: [{ src: 'google', all: true, n: 1 }, { src: 'bing', all: true, n: 1 }] });
    assert.equal(I.t('zh', 'tot_ix_unknown', { parts: all.total.unknown }), '谷歌未知，Bing 未知');
    // 两家都没接入：照旧没有合计
    assert.equal(C.overviewModel(board(site('d.com', { sitemap: { count: 0 }, google: null, bing: null })), '28', NOW).totals.index.total, null);
    // 单站卡片：谷歌未知时“收录页面”是 null（页面写“—”），不画 0
    let row = C.overviewModel(board(site('b.com', gUnknown)), '28', NOW).rows[0];
    assert.equal(zh(row.index.google), '未知');
    assert.equal(row.ix.value, null);
    assert.equal(C.googleIndexKnown({ indexed: 0, checked: 0, total: 24 }), false);
    assert.equal(C.googleIndexKnown({ indexed: 0, checked: 2, total: 24 }), true);
    // 页面：value 为 null 时写“—”，未知的那家写进悬停
    let app = read('app.js');
    assert.match(app, /value: total && total\.value != null \? tx\.num\(total\.value\) : null,/);
    assert.match(app, /mx\.b\(\{ class: 'stat-v' \+ \(o\.value == null \? ' stat-none' : ''\) \}, o\.value == null \? '—' : o\.value\)/);
    assert.match(app, /tx\.t\('tot_ix_unknown', \{ parts: total\.unknown \}\)/);
});

test('4. 筛选计数：页面只带前 500 行，被截断时写“在已载入的前 500 条里匹配 N 条（共 M 条）”；没截断照旧；英文按单复数', () => {
    assert.deepEqual(C.filterCount(3, 500, 1234), { code: 'filter_count_truncated', shown: 3, loaded: 500, total: 1234 });
    assert.equal(zh(C.filterCount(3, 500, 1234)), '在已载入的前 500 条里匹配 3 条（共 1234 条）');
    assert.equal(en(C.filterCount(3, 500, 1234)), '3 of the first 500 loaded rows match (1234 in total)');
    assert.equal(zh(C.filterCount(3, 15, 15)), '匹配 3 条（共 15 条）');
    assert.equal(zh(C.filterCount(3, 15)), '匹配 3 条（共 15 条）');
    assert.equal(en(C.filterCount(3, 15, 15)), '3 of 15 rows match');
    assert.equal(en(C.filterCount(1, 1)), '1 of 1 row matches');
    let app = read('app.js');
    assert.match(app, /tx\.m\(C\.filterCount\(list\.length, rows\.length, total\)\)/);
    assert.doesNotMatch(app, /tx\.t\('filter_count'/);
});

test('5. Bing 收录骤降用的是旧收录数据时（抓取统计这次没拿到，或比这次拉取早 2 天以上）照报，文字注明“按 X 日的收录数据”', () => {
    let ix = (trend, extra) => Object.assign({ sitemap: { count: 3 }, google: { indexed: 3, checked: 3, total: 3 }, bing: { inIndex: trend[trend.length - 1][1], trend } }, extra || {});
    let drop = [['2026-10-20', 1248], ['2026-11-23', 482]];
    let item = b => C.attentionList(b, NOW).find(i => i.msg.code === 'attn_bing_ix_drop');
    // 正常：最后一天是这次拉取（11-24）的前一天，不注明
    let fresh = item(board(site('a.com', ix(drop))));
    assert.equal(fresh.msg.asOf, null);
    assert.doesNotMatch(zh(fresh.msg), /按/);
    // 抓取统计这次没拿到：注明
    let failed = ix(drop);
    failed.bing.crawlError = { code: 'err_timeout', step: { code: 'step_bing_crawl' } };
    let f = item(board(site('a.com', failed)));
    assert.equal(f.msg.asOf, '2026-11-23');
    assert.equal(zh(f.msg), 'a.com：Bing 收录页数从 1248 页降到 482 页（和 2026-10-20 比少了 61%），按 2026-11-23 的收录数据');
    assert.equal(en(f.msg), 'a.com: Bing indexed pages fell from 1248 to 482 (61% fewer than on Oct 20), based on index data from Nov 23');
    // 收录趋势最后一天比这次拉取早 3 天：注明；早 2 天：不注明（Bing 抓取统计本来就晚出）
    let old = item(board(site('a.com', ix([['2026-10-10', 1248], ['2026-11-21', 482]]))));
    assert.equal(old.msg.asOf, '2026-11-21');
    let edge = item(board(site('a.com', ix([['2026-10-10', 1248], ['2026-11-22', 482]]))));
    assert.equal(edge.msg.asOf, null);
    assert.equal(C.BING_CRAWL_LAG_OK, 2);
});

// ---------- 二、实现缺陷 ----------

// 从源码文本里数一个对象字面量的顶层键（不能用运行时对象：重复键运行时已经被后一个覆盖了）
function topKeys(src, decl) {
    let at = src.indexOf(decl);
    assert.ok(at >= 0, '找不到 ' + decl);
    let i = src.indexOf('{', at), depth = 0, keys = [], expectKey = true;
    for (; i < src.length; i++) {
        let ch = src[i];
        if (ch === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); continue; }
        if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
        if (ch === "'" || ch === '"' || ch === '`') {
            let j = i + 1;
            while (src[j] !== ch) { if (src[j] === '\\') j++; j++; }
            if (depth === 1 && expectKey && /^\s*:/.test(src.slice(j + 1))) keys.push(src.slice(i + 1, j));
            i = j; expectKey = false; continue;
        }
        if (ch === '{' || ch === '(' || ch === '[') { depth++; if (depth === 1) expectKey = true; continue; }
        if (ch === '}' || ch === ')' || ch === ']') { if (--depth === 0) break; continue; }
        if (depth === 1 && ch === ',') { expectKey = true; continue; }
        if (depth === 1 && expectKey && /[A-Za-z_$]/.test(ch)) {
            let m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
            if (/^\s*:/.test(src.slice(i + m[0].length))) keys.push(m[0]);
            i += m[0].length - 1; expectKey = false; continue;
        }
        if (!/\s/.test(ch)) expectKey = false;
    }
    return keys;
}
let dups = keys => [...new Set(keys.filter((k, i) => keys.indexOf(k) !== i))];

test('6. i18n.js 源码里同一语言没有重复键（各对象内部不重复，页面字典和终端字典合并后也不重复）；拉取失败那条建议显示建议本身', () => {
    let src = read('i18n.js');
    let objs = { zh: topKeys(src, 'let zh = {'), en: topKeys(src, 'let en = {'), zhCli: topKeys(src, 'let zhCli = {'), enCli: topKeys(src, 'let enCli = {') };
    // 解析器本身没数漏：每个对象的键数和运行时合并前的规模对得上（至少几百个），且认得出已知的键
    assert.ok(objs.zh.length > 250 && objs.en.length > 250, '键数 ' + objs.zh.length + ' / ' + objs.en.length);
    assert.ok(objs.zh.includes('tip_attn_fetch_failed') && objs.zh.includes('tip_fetch_failed') && objs.zhCli.length > 50);
    for (let [name, keys] of Object.entries(objs)) assert.deepEqual(dups(keys), [], name + ' 里有重复键');
    assert.deepEqual(dups([...objs.zh, ...objs.zhCli]), [], '中文页面字典和终端字典重名，合并时会覆盖');
    assert.deepEqual(dups([...objs.en, ...objs.enCli]), [], '英文页面字典和终端字典重名，合并时会覆盖');
    // 解析器能抓到重复键（自检）
    assert.deepEqual(dups(topKeys("let x = { a: 1, b: (p) => ({ a: 2 }), 'c': 3, a: '{,}' };", 'let x = {')), ['a']);
    // 拉取失败那条的建议：是建议本身，不是图表里的“拉取失败”
    let it = C.attentionList(board(Object.assign(site('a.com', null), { bing: Object.assign(mk([]), { status: 'error' }) })), NOW).find(i => i.msg.code === 'attn_fetch_failed');
    assert.equal(it.tip.code, 'tip_attn_fetch_failed');
    // 详情页没有状态条了：原因在站点头右边状态胶囊的悬停里
    assert.equal(zh(it.tip), '点开这个站，鼠标停在右上的状态胶囊上看原因；在终端运行 node setup.mjs --check 测连通。');
    assert.match(en(it.tip), /^Open the site and hover the status pill/);
    // 图表提示框里的“拉取失败”还在
    assert.equal(I.t('zh', 'tip_fetch_failed'), '拉取失败');
});

test('7. 详情页签照图带图标：概览、关键词、页面、国家/地区、设备（没有“设置”）；默认概览，记下的旧页签名不认时回到概览', () => {
    let app = read('app.js');
    let tabs = /let TABS = (\[[\s\S]*?\n    \]);/.exec(app)[1];
    let list = eval(tabs);
    assert.deepEqual(list.map(t => t.key), ['overview', 'keywords', 'pages', 'countries', 'devices']);
    assert.deepEqual(list.map(t => I.t('zh', t.code)), ['概览', '关键词', '页面', '国家/地区', '设备']);
    assert.deepEqual(list.map(t => I.t('en', t.code)), ['Overview', 'Keywords', 'Pages', 'Countries', 'Devices']);
    let icons = eval('(' + /let ICONS = (\{[\s\S]*?\n    \})/.exec(app)[1] + ')');
    for (let t of list) assert.ok(icons[t.icon], t.key + ' 没有图标');
    assert.match(app, /\}, icon\(t\.icon\), tx\.m\(t\)\)\)\),/);
    assert.match(app, /dtab: TABS\.some\(t => t\.key === prefs\.dtab\) \? prefs\.dtab : 'overview'/);
    assert.doesNotMatch(app, /tab_settings|'settings'/);
});

// ---------- 三、设计打磨 ----------

test('8. 选中态照图用亮蓝（语言、范围按钮蓝底白字，页签蓝字蓝下划线，焦点框）；对比度够', () => {
    for (let sel of THEMES) {
        let t = themeVars(sel);
        let h = hsl(t['--on-bg']).h;
        assert.ok(h > 200 && h < 235, sel + ' --on-bg 是蓝色：' + h);
        assert.ok(hsl(t['--accent']).h > 200 && hsl(t['--accent']).h < 235, sel + ' --accent 是蓝色');
        assert.ok(ratio(t['--accent'], t['--bg']) >= 3, sel + ' 焦点框对页面底');
        assert.ok(ratio(t['--accent'], t['--panel']) >= 3, sel + ' 下划线对卡片底');
        assert.ok(ratio(t['--on-ink'], t['--on-bg']) >= 4.5, sel + ' 选中按钮文字');
        assert.ok(ratio(t['--link'], t['--panel']) >= 4.5, sel + ' 链接文字');
    }
    let c = css();
    assert.match(rule(c, '.tab.on::after'), /background:\s*var\(--accent\)/);
    assert.match(rule(c, '.tab.on'), /color:\s*var\(--accent\)/);
    assert.match(c, /\.back:focus-visible, \.btn:focus-visible[\s\S]{0,120}\{\s*outline: 2px solid var\(--accent\)/);
    assert.match(rule(c, '.filter:focus-within'), /var\(--accent\)/);
    assert.match(rule(c, '.seg-btn.on'), /background:\s*var\(--on-bg\);\s*color:\s*var\(--on-ink\)/);
});

test('9. 站点卡照图：左边站点图标 + 站名 + 外链 + 简介，下面谷歌、Bing 各一行（字母标 + 名字，右边“点击 / 展示”两小行）；中间收录页面；右边走势图', () => {
    let app = read('app.js');
    let tile = app.slice(app.indexOf('function tile('), app.indexOf('function overview('));
    assert.match(tile, /mx\.div\(\{ class: 't-site' \},\s*siteIcon\(r\.key, r\.meta\),/);
    assert.match(tile, /mx\.div\(\{ class: 't-title' \}, mx\.b\(\{ title: r\.key \}, r\.key\), extLink\(tx, r\.key\)\)/);
    assert.match(tile, /r\.meta && r\.meta\.description \? mx\.p\(\{ class: 't-desc', title: r\.meta\.description \}, r\.meta\.description\) : null/);
    assert.match(tile, /mx\.span\(\{ class: 't-who' \}, letterMark\(s\), tx\.brand\(s\)\)/);
    assert.match(tile, /TILE_METRICS\.flatMap\(m => tileMetric\(tx, m, r\[s\]\[m\.field\]\)\)/);
    assert.match(tile, /mx\.span\(\{ class: 't-lab' \}, tx\.t\('ix_pages'\)\)/);
    assert.match(tile, /tx\.t\('tile_chart', \{ days: C\.rangeDays\(range\) \}\)/);
    // 卡片里不再有状态胶囊、黄紫提示条、“没标对比”那行
    assert.doesNotMatch(tile, /pill|t-empty|na-line|r\.notes/);
    let c = css();
    assert.match(rule(c, '.tile'), /grid-template-areas:\s*"site site chart" "nums ix chart"/);
    assert.equal(zh({ code: 'tile_chart', days: 28 }), '28 天展示趋势（Google / Bing）');
    assert.equal(I.t('zh', 'tile_chart', { days: null }), '全部日期展示趋势（Google / Bing）');
    // 外链：新标签页打开首页，点它不触发卡片的“进详情”
    assert.match(app, /href: 'https:\/\/' \+ key \+ '\/', target: '_blank', rel: 'noopener noreferrer'/);
    assert.match(app, /onclick: e => e\.stopPropagation\(\)/);
});

test('10. 大数字块照图：左边大号彩色图标（总览：蓝光标、青眼睛、紫层叠、绿柱状；详情：蓝光标、青眼睛、紫百分号、绿层叠），右边小标签、大数字、变化', () => {
    let app = read('app.js');
    let arr = name => eval(new RegExp('let ' + name + ' = (\\[[\\s\\S]*?\\n    \\]);').exec(app)[1]);
    let icons = eval('(' + /let ICONS = (\{[\s\S]*?\n    \})/.exec(app)[1] + ')');
    let totals = arr('TOTALS'), metrics = arr('METRICS');
    assert.deepEqual(totals.map(t => [t.key, t.icon, t.tone]), [['clicks', 'pointer', 'blue'], ['impressions', 'eye', 'cyan'], ['index', 'layers', 'purple'], ['sites', 'bars', 'green']]);
    assert.deepEqual(metrics.map(t => [t.key, t.icon, t.tone]), [['clicks', 'pointer', 'blue'], ['impressions', 'eye', 'cyan'], ['ctr', 'percent', 'purple'], ['index', 'layers', 'green']]);
    for (let t of [...totals, ...metrics]) assert.ok(icons[t.icon], t.icon);
    assert.deepEqual(metrics.map(t => I.t('zh', t.code)), ['总点击', '总展示', '点击率 (CTR)', '收录页面']);
    assert.deepEqual(totals.map(t => I.t('zh', t.code)), ['总点击', '总展示', '总收录页面', '网站数量']);
    let c = css();
    assert.match(rule(c, '.stat-ic .ic'), /width:\s*34px;\s*height:\s*34px/);
    for (let tone of ['blue', 'cyan', 'purple', 'green']) assert.match(rule(c, '.tone-' + tone), new RegExp('color:\\s*var\\(--t-' + tone + '\\)'));
    for (let sel of THEMES) for (let k of ['--t-blue', '--t-cyan', '--t-purple', '--t-green']) {
        let t = themeVars(sel);
        assert.ok(ratio(t[k], t['--panel']) >= 3, sel + ' ' + k + ' 对卡片底 ' + ratio(t[k], t['--panel']).toFixed(2));
    }
});

test('11. “需要注意”照图：红色三角 + “需要注意 （N）”，标题行淡红底；四栏（图标、站名、短标题 + 说明、红色胶囊）；没有紫色严重度条', () => {
    let app = read('app.js');
    let attn = app.slice(app.indexOf('function attention('), app.indexOf('function partsTitle('));
    assert.match(attn, /items\.length \? warnIcon\(\) : icon\('check', 'ok-ic'\)/);
    assert.match(attn, /mx\.h2\(tx\.t\('attn_title'\), items\.length \? mx\.span\(\{ class: 'attn-n' \}, tx\.t\('attn_n', \{ n: items\.length \}\)\) : null\)/);
    assert.match(attn, /attnIcon\(it\),\s*mx\.b\(\{ class: 'attn-site', title: it\.site \|\| null \}, it\.site \|\| tx\.t\('attn_all_sites'\)\),\s*mx\.div\(\{ class: 'attn-body' \}/);
    assert.equal(I.t('zh', 'attn_n', { n: 4 }), '（4）');
    let c = css();
    assert.match(rule(c, '.attn-on .attn-h'), /background:\s*var\(--attn-h-bg\)/);
    assert.match(rule(c, '.tag'), /border-radius:\s*999px/);
    assert.match(rule(c, '.tag'), /color:\s*var\(--err\);\s*background:\s*var\(--err-bg\)/);
    assert.match(rule(c, '.wi-bg'), /fill:\s*var\(--err\)/);
    assert.doesNotMatch(c, /\.attn-warn|\.sev-|attn-error::before/);
});

test('12. 站点图标块：有 favicon 用 favicon；没有时站名首字母，按站名哈希从 4 种低饱和色里取，同名同色；避开蓝、橙、绿、紫；字对底 ≥ 4.5', () => {
    assert.equal(C.AVATAR_TONES, 4);
    let keys = ['svg.example', 'code.example', 'game.example', 'tool.example', 'example.com', 'example.net', 'example.org', 'a.com', 'b.com', 'c.dev', 'news.site', 'shop.io'];
    let tones = keys.map(k => C.avatarTone(k));
    assert.ok(tones.every(t => Number.isInteger(t) && t >= 0 && t < 4));
    assert.deepEqual(keys.map(k => C.avatarTone(k)), tones, '同一个站每次同一种');
    assert.equal(C.avatarTone('www.a.com'), C.avatarTone('a.com'), '有没有 www 一样');
    assert.equal(new Set(tones).size, 4, '十几个站里四种都用得上：' + tones);
    let app = read('app.js');
    assert.match(app, /if \(meta && meta\.favicon\) return mx\.span\(\{ class: 'fav' \+ \(big \? ' fav-lg' : ''\), 'aria-hidden': 'true' \}, mx\.img\(\{ src: meta\.favicon, alt: '' \}\)\);/);
    assert.match(app, /class: 'fav av-t' \+ C\.avatarTone\(key\)/);
    let c = css();
    for (let sel of THEMES) {
        let t = themeVars(sel);
        let reserved = ['--google', '--bing', '--up', '--warn'].map(k => hsl(t[k]).h);
        for (let i = 0; i < 4; i++) {
            let bg = t['--av' + i + '-bg'], ink = t['--av' + i + '-ink'];
            assert.ok(bg && ink, sel + ' 缺 av' + i);
            assert.ok(ratio(ink, bg) >= 4.5, sel + ' av' + i + ' 对比度 ' + ratio(ink, bg).toFixed(2));
            assert.ok(hsl(bg).c < 0.15, sel + ' av' + i + ' 底色彩度 ' + hsl(bg).c.toFixed(2));
            let h = hsl(bg).h;
            if (hsl(bg).c > 0.03) for (let r of reserved) assert.ok(hueGap(h, r) >= 25, sel + ' av' + i + ' 色相 ' + h.toFixed(0) + ' 太接近 ' + r.toFixed(0));
        }
        assert.match(rule(c, '.av-t0'), /var\(--av0-bg\)/);
    }
});

test('13. 环形图照图：蓝、青一系的 5 种颜色 + 灰（其他），每段对卡片底 ≥ 3:1；不用黄色系；列表是色点（设备用图标）、名称、占比、数', () => {
    let c = css();
    for (let sel of THEMES) {
        let t = themeVars(sel);
        for (let k of ['--d0', '--d1', '--d2', '--d3', '--d4', '--d-other']) {
            assert.ok(ratio(t[k], t['--panel']) >= 3, sel + ' ' + k + ' 对比度 ' + ratio(t[k], t['--panel']).toFixed(2));
            if (k === '--d-other') { assert.ok(hsl(t[k]).c < 0.2, '其他是灰色'); continue; }
            let h = hsl(t[k]).h;
            assert.ok(h >= 160 && h <= 250, sel + ' ' + k + ' 色相 ' + h.toFixed(0) + ' 不在蓝青一系');
        }
    }
    for (let i of [0, 1, 2, 3, 4]) assert.match(rule(c, '.seg-arc.d' + i), new RegExp('var\\(--d' + i + '\\)'));
    assert.match(rule(c, '.sw.d-other'), /var\(--d-other\)/);
    assert.match(rule(c, '.donut-list li'), /grid-template-columns:\s*18px minmax\(0, 1fr\) auto auto;/);
    let app = read('app.js');
    assert.match(app, /let tone = \(s, i\) => s\.other \? 'd-other' : 'd' \+ i;/);
    assert.match(app, /o\.kind === 'devices' && !s\.other\s*\? mx\.span\(\{ class: 'dl-ic ' \+ tone\(s, i\) \}, icon\(DEV_ICON\[String\(s\.key\)\.toLowerCase\(\)\] \|\| 'monitor'\)\)/);
    assert.deepEqual(['devices_card', 'devices_basis', 'countries_card', 'countries_basis'].map(k => I.t('zh', k)), ['设备', '（按点击次数）', '来访国家/地区', '（按展示次数）']);
});

test('14. Bing 收录变化的文字（“比 28 天前 −X%”）规则照旧；卡片中间照图只放谷歌“收录页面”和它的变化（两家的数放悬停）', () => {
    assert.deepEqual(C.bingIndexChange([['2026-10-26', 100], ['2026-11-23', 88]]), { code: 'ix_bing_change', pct: -12, since: '2026-10-26', exact: true });
    assert.equal(zh(C.bingIndexChange([['2026-10-26', 100], ['2026-11-23', 88]])), '比 28 天前 −12%');
    assert.equal(en(C.bingIndexChange([['2026-10-26', 100], ['2026-11-23', 88]])), '−12% vs 28 days ago');
    let older = C.bingIndexChange([['2026-10-20', 100], ['2026-11-23', 80]]);
    assert.equal(older.exact, false);
    assert.equal(zh(older), '比 2026-10-20 −20%');
    assert.equal(C.bingIndexChange([['2026-10-26', 100], ['2026-11-23', 96]]), null, '不到 5%');
    assert.equal(C.bingIndexChange([['2026-10-27', 100], ['2026-11-23', 50]]), null, '历史不够 28 天');
    assert.equal(C.bingIndexChange(null), null);
    let app = read('app.js');
    let tile = app.slice(app.indexOf('function tile('), app.indexOf('function overview('));
    assert.doesNotMatch(tile, /sparkline\(|bingIndexChange/);
    assert.match(tile, /let ixTitle = partsTitle\(tx, \[ix\.tip \? tx\.m\(ix\.tip\) : tx\.t\('ix_pages_none'\), naText\(tx, ix\.change\)\]\);/);
});

test('15. 窄屏：合计块和指标块 2 × 2；详情页签一行横向滑动不换行（宽屏照旧换行），切页签把选中项滚进视野', () => {
    let c = css();
    let m1100 = atBlock(c, '@media (max-width: 1100px)');
    assert.match(inner(m1100, '.totals, .metrics'), /grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
    assert.match(rule(c, '.totals, .metrics'), /grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/);
    let m760 = atBlock(c, '@media (max-width: 760px)');
    assert.match(inner(m760, '.tabs'), /flex-wrap:\s*nowrap/);
    assert.match(inner(m760, '.tabs'), /overflow-x:\s*auto/);
    assert.match(inner(m760, '.tab'), /flex:\s*none/);
    assert.match(rule(c, '.tabs'), /flex-wrap:\s*wrap/, '宽屏照旧换行');
    assert.match(read('app.js'), /if \(patch\.dtab\) \{[\s\S]{0,200}scrollIntoView\(\{ block: 'nearest', inline: 'nearest' \}\)/);
});

test('16. 中等宽度（卡片 ≤ 880px）：站点在上，数据行和收录并排，走势图挪到下面整行；再窄一列', () => {
    let block = atBlock(css(), '@container (max-width: 880px)');
    assert.match(inner(block, '.tile'), /grid-template-areas:\s*"site site" "nums ix" "chart chart"/);
    let narrow = atBlock(css(), '@container (max-width: 520px)');
    assert.match(inner(narrow, '.tile'), /grid-template-areas:\s*"site" "nums" "ix" "chart"/);
});

test('17. 已打开的页面改网址里的 #site= 也切站：监听 hashchange；失效站回总览并清掉片段；已经在这个站就不动', () => {
    let app = read('app.js');
    let m = /window\.addEventListener\('hashchange', \(\) => \{([\s\S]*?)\n    \}\);/.exec(app);
    assert.ok(m, '没有监听 hashchange');
    let body = m[1];
    assert.match(body, /let h = C\.siteFromHash\(location\.hash, D\);/);
    assert.match(body, /if \(h\.clear\) saveSiteHash\(null\);/);
    assert.match(body, /if \(h\.siteKey !== \(app\.\$state\.siteKey \|\| null\)\) \{\s*app\.\$\(\{ siteKey: h\.siteKey, bingReport: null, expanded: \{\}, filter: '' \}\);/);
    // 写网址用 replaceState（不触发 hashchange，不会来回打转）
    assert.match(app, /history\.replaceState\(null, ''/);
    assert.doesNotMatch(app, /location\.hash = /);
});
