// 深色新版：Bing 收录骤降提醒、合计标注（谷歌 + Bing，仅供参考，各家的数都在）、主题切换和记忆、
// “需要注意”的标签和建议、面积图、环形图、表格筛选。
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
let en = m => I.msg('en', m).replace(/ /g, ' ');
let noComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// 两家都正常、28 天里都有展示的一个站；index.bing.trend 由各条用例自己填
function mk(daily) {
    return { status: 'ok', daily, coveredFrom: '2026-09-01', confirmedThrough: '2026-11-23', dataThrough: '2026-11-23', firstDate: '2026-09-01', lastSuccessAt: '2026-11-24T08:00:00.000Z' };
}
function boardWith(trend, inIndex, extra) {
    let site = Object.assign({
        key: 'a.com', endDate: '2026-11-23', firstDate: '2026-09-01',
        google: mk([['2026-11-01', 2, 40, 5], ['2026-11-20', 3, 30, 5], ['2026-10-10', 2, 30, 5]]),
        bing: mk([['2026-11-01', 1, 20, null], ['2026-11-20', 1, 20, null], ['2026-10-10', 1, 20, null]]),
        index: { sitemap: { count: 3 }, google: { indexed: 3, checked: 3, total: 3 }, bing: { inIndex, trend, date: trend.length ? trend[trend.length - 1][0] : null } }
    }, extra || {});
    return { version: 3, fetchedAt: '2026-11-24T08:00:00.000Z', generatedAt: '2026-11-24T08:00:00.000Z', sites: [site] };
}
let NOW = new Date('2026-11-24T10:00:00Z');

// ---------- Bing 收录骤降 ----------

test('Bing 收录骤降：最近一天比 28 天前少一半以上才报；正好一半不报；28 天前那天没有记录时取之前最近的一条', () => {
    assert.equal(C.BING_DROP_DAYS, 28);
    // 10-26 是 11-23 往前 28 天
    assert.deepEqual(C.bingIndexDrop([['2026-10-26', 100], ['2026-11-10', 80], ['2026-11-23', 49]]), { from: 100, to: 49, since: '2026-10-26', pct: 51 });
    assert.equal(C.bingIndexDrop([['2026-10-26', 100], ['2026-11-23', 50]]), null, '正好一半不算“少一半以上”');
    assert.equal(C.bingIndexDrop([['2026-10-26', 100], ['2026-11-23', 120]]), null);
    // 28 天前那天没有记录：取那天之前最近的一条（10-20 的 90），不取之后的 10-30
    assert.deepEqual(C.bingIndexDrop([['2026-10-01', 400], ['2026-10-20', 90], ['2026-10-30', 300], ['2026-11-23', 40]]), { from: 90, to: 40, since: '2026-10-20', pct: 56 });
    // 历史不够 28 天：不判断
    assert.equal(C.bingIndexDrop([['2026-10-27', 100], ['2026-11-23', 1]]), null);
    // 那时是 0、只有一条、空：不判断
    assert.equal(C.bingIndexDrop([['2026-10-26', 0], ['2026-11-23', 0]]), null);
    assert.equal(C.bingIndexDrop([['2026-11-23', 5]]), null);
    assert.equal(C.bingIndexDrop(null), null);
    // 降到 0 也报
    assert.deepEqual(C.bingIndexDrop([['2026-10-26', 12], ['2026-11-23', 0]]), { from: 12, to: 0, since: '2026-10-26', pct: 100 });
});

test('Bing 收录骤降进“需要注意”：留意级，带“收录骤降”标签和建议；降到 0 时不再另报“收录 0”；Bing 拉取失败时不报', () => {
    let b = boardWith([['2026-10-20', 1248], ['2026-11-23', 482]], 482);
    let items = C.attentionList(b, NOW);
    assert.deepEqual(items.map(i => [i.kind, i.site, i.src, i.msg.code, i.tag.code, i.tip.code]), [['warn', 'a.com', 'bing', 'attn_bing_ix_drop', 'tag_ix_drop', 'tip_bing_drop']]);
    assert.equal(zh(items[0].msg), 'a.com：Bing 收录页数从 1248 页降到 482 页（和 2026-10-20 比少了 61%）');
    assert.equal(en(items[0].msg), 'a.com: Bing indexed pages fell from 1248 to 482 (61% fewer than on Oct 20)');
    assert.equal(I.t('zh', 'tag_ix_drop'), '收录骤降');
    // 降到 0：只报骤降，不另报“Bing 已收录 0 页”
    let zero = C.attentionList(boardWith([['2026-10-20', 30], ['2026-11-23', 0]], 0), NOW).map(i => i.msg.code);
    assert.deepEqual(zero, ['attn_bing_ix_drop']);
    // 没降：照旧报收录 0（历史不够 28 天时没法判断骤降）
    assert.deepEqual(C.attentionList(boardWith([['2026-11-20', 30], ['2026-11-23', 0]], 0), NOW).map(i => i.msg.code), ['attn_bing_ix_zero']);
    // Bing 这次拉取失败：收录数是旧的，不报骤降
    let failed = boardWith([['2026-10-20', 1248], ['2026-11-23', 482]], 482);
    failed.sites[0].bing.status = 'error';
    assert.deepEqual(C.attentionList(failed, NOW).map(i => i.msg.code), ['attn_fetch_failed']);
    // 没有 Bing 收录数据（未接入）不报
    let none = boardWith([], null);
    none.sites[0].index.bing = null;
    assert.deepEqual(C.attentionList(none, NOW), []);
});

// ---------- “需要注意”的标签和建议 ----------

test('需要注意：每种提醒都有短标签和一句建议，两种语言都有；建议不写猜测', () => {
    let codes = Object.keys(C.ATTN_EXTRAS);
    assert.deepEqual(codes.sort(), ['attn_bing_ix_drop', 'attn_bing_ix_zero', 'attn_fetch_failed', 'attn_google_ix_zero', 'attn_inspect_failed', 'attn_lagging', 'attn_no_key', 'attn_nodata', 'attn_sitemap_failed', 'attn_zero']);
    // calc.js 里清单能产出的每个 attn_ 代码都有标签和建议（新加一种提醒忘了配会红）
    let made = [...new Set([...noComments(read('calc.js')).matchAll(/code: '(attn_(?!stale)\w+)'/g)].map(m => m[1]))].sort();
    assert.deepEqual(made, codes.sort());
    for (let code of codes) {
        let x = C.ATTN_EXTRAS[code];
        for (let lang of ['zh', 'en']) {
            assert.ok(x.tag in I.DICT[lang], lang + ' 缺标签 ' + x.tag);
            for (let src of ['google', 'bing']) {
                let tip = I.msg(lang, x.tip({ code, src }));
                assert.doesNotMatch(tip, /missing details|缺少内容|undefined/, code);
                assert.doesNotMatch(tip, /可能|也许|大概|maybe|probably|likely/i, '建议不写猜测：' + tip);
                assert.doesNotMatch(tip, /——|—/, '不用破折号：' + tip);
            }
        }
    }
    // 0 展示的建议按哪家指到对应后台
    assert.equal(I.msg('zh', { code: 'tip_verify', src: 'bing' }), '到 Bing 站长工具确认这个站已验证、sitemap 已提交。');
    assert.equal(I.msg('zh', { code: 'tip_verify', src: 'google' }), '到 Google Search Console 确认这个站已验证、sitemap 已提交。');
    assert.match(I.msg('en', { code: 'tip_verify', src: 'bing' }), /^In Bing Webmaster Tools, make sure the site is verified and the sitemap is submitted\.$/);
    // 清单里的每条都带上标签和建议；严重程度两档，两种语言都有字
    let f = boardWith([['2026-11-20', 3], ['2026-11-23', 0]], 0);
    f.sites[0].google.status = 'no_key';
    let items = C.attentionList(f, NOW);
    assert.ok(items.length >= 2);
    for (let it of items) { assert.ok(it.tag && it.tag.code, it.msg.code); assert.ok(it.tip && it.tip.code, it.msg.code); }
    assert.deepEqual(['sev_error', 'sev_warn'].map(k => I.t('zh', k)), ['需要处理', '留意']);
    // 照参考图：每行加粗短标题 + 下面一行灰色说明（建议并进说明里），右边红色胶囊标签；不再画紫色严重度
    let app = read('app.js');
    assert.match(app, /mx\.b\(\{ class: 'attn-head' \}, tx\.m\(it\.head\)\)/);
    assert.match(app, /mx\.span\(\{ class: 'attn-desc' \}, tx\.m\(it\.desc\)\)/);
    assert.match(app, /it\.tag \? mx\.span\(\{ class: 'tag' \}, tx\.m\(it\.tag\)\) : null/);
    assert.doesNotMatch(app, /sev-|SEV\[/);
});

// ---------- 合计 ----------

function twoSites() {
    let s1 = boardWith([], null).sites[0];
    let s2 = Object.assign(boardWith([], null).sites[0], { key: 'b.com' });
    s2.google = mk([['2026-11-20', 10, 100, 4], ['2026-10-20', 5, 50, 4]]);
    s2.bing = { status: 'not_connected', daily: [] };
    s2.index = { sitemap: { count: 5 }, google: { indexed: 4, checked: 5, total: 5 }, bing: null };
    s1.index.bing = { inIndex: 7, trend: [['2026-11-23', 7]] };
    return { version: 3, fetchedAt: '2026-11-24T08:00:00.000Z', generatedAt: '2026-11-24T08:00:00.000Z', sites: [s1, s2] };
}

test('合计：每项都有谷歌、Bing 各自的数，合计是两家相加；只有一家有数时注明；每家各自和上一段比，合计也和上一段比（两家合计 vs 两家合计）', () => {
    let o = C.overviewModel(twoSites(), '28', NOW);
    let t = o.totals;
    // 点击：谷歌 a.com 2+3 + b.com 10 = 15；Bing 只有 a.com 1+1 = 2
    assert.equal(t.clicks.google.value, 15);
    assert.equal(t.clicks.bing.value, 2);
    // 合计 17 次，上一段两家合计 7 + 1 = 8 次：+112.5%
    assert.deepEqual(t.clicks.total, { value: 17, only: null, change: { kind: 'up', code: 'chg_pct', pct: 112.5 } });
    assert.equal(t.impressions.total.value, 170 + 40);
    assert.equal(t.impressions.google.value, 70 + 100);
    assert.equal(t.impressions.bing.value, 40);
    // 每家和上一段比（上一段：谷歌 a.com 10-10 那天 2 次 + b.com 10-20 那天 5 次 = 7）
    assert.deepEqual(t.clicks.google.change, { kind: 'up', code: 'chg_pct', pct: 114.3 });
    // 收录页：谷歌 3/3 + 4/5，Bing 7 页；合计 7 + 7
    assert.deepEqual(t.index.google, { indexed: 7, total: 8, sites: 2 });
    assert.deepEqual(t.index.bing, { n: 7, sites: 1 });
    // 收录没有 28 天前的记录：合计不比，写明原因
    assert.deepEqual(t.index.total, { value: 14, only: null, change: { kind: 'na', code: 'chg_ix_history', days: 28 } });
    assert.deepEqual(t.sites, { n: 2, google: 2, bing: 1 });
    // 只有谷歌有数：合计注明“只有谷歌有数”
    let g = twoSites();
    g.sites.forEach(s => { s.bing = { status: 'not_connected', daily: [] }; });
    let tg = C.overviewModel(g, '28', NOW).totals;
    assert.deepEqual(tg.clicks.total, { value: 15, only: 'google', change: { kind: 'up', code: 'chg_pct', pct: 114.3 } });
    assert.deepEqual([tg.clicks.bing.has, tg.clicks.bing.msg.code], [false, 'cell_not_connected']);
    assert.equal(I.t('zh', 'tot_only', tg.clicks.total), '只有谷歌有数');
    // 有一个站上一段数据不全：这家不给百分比，原因悬停可看
    let p = twoSites();
    p.sites[1].google.coveredFrom = '2026-11-01';
    let tp = C.overviewModel(p, '28', NOW).totals;
    assert.deepEqual(tp.clicks.google.change, { kind: 'na', code: 'chg_sites_partial' });
    assert.equal(C.showsChange(tp.clicks.google.change), false);
    // 有一家没法比时合计也不比，原因同一条
    assert.deepEqual(tp.clicks.total.change, { kind: 'na', code: 'chg_sites_partial' });
    assert.match(I.t('zh', 'chg_title_na', { change: tp.clicks.google.change }), /有的站上一段数据不全/);
    // 选“全部”不比
    assert.equal(C.overviewModel(twoSites(), 'all', NOW).totals.clicks.google.change, undefined);
    assert.equal(C.overviewModel(twoSites(), 'all', NOW).totals.clicks.total.change, undefined);
});

test('合计标注：照参考图合计块只放大数字和变化，“谷歌 + Bing，两家口径不同，仅供参考”和两家各自的数放进悬停提示和页面底部口径说明', () => {
    assert.equal(I.t('zh', 'totals_note'), '合计 = 谷歌 + Bing，两家口径不同，仅供参考');
    assert.match(I.t('en', 'totals_note'), /^Combined = Google \+ Bing\. .*rough guide$/);
    let app = read('app.js');
    let totals = app.slice(app.indexOf('function totalTile('), app.indexOf('function totalsRow('));
    let metrics = app.slice(app.indexOf('function metricRow('), app.indexOf('function mainChart('));
    // 总览合计块的悬停：两家各自的数 + 按所选范围写天数的口径说明
    assert.match(totals, /srcPart\(tx, 'google', m\.google\), srcPart\(tx, 'bing', m\.bing\)/);
    assert.match(totals, /tx\.m\(C\.totalsNote\(range\)\)/);
    assert.match(I.msg('zh', C.totalsNote('28')), /^合计 = 谷歌 \+ Bing，.*两家口径不同，仅供参考$/);
    // 详情指标块的悬停：两家各自的数 + 口径说明
    assert.match(metrics, /card\.rows\.map\(r => srcPart\(tx, r\.source, r\)\)/);
    assert.match(metrics, /tx\.t\('totals_note'\)/);
    // 页面底部的口径说明
    assert.match(app, /mx\.footer\(\{ class: 'foot' \}, \.\.\.\[tx\.m\(C\.totalsNote\(range\)\)/);
    assert.match(app, /mx\.footer\(\{ class: 'foot' \}, \.\.\.\[rangeLine, tx\.t\('totals_note'\)/);
    assert.equal(I.t('zh', 'tot_part', { src: 'google', text: '1,234 (+5%)' }), '谷歌 1,234 (+5%)');
    // 详情：点击、展示两块带合计，同时每块里有谷歌、Bing 两行；点击率、排名不合计
    let vm = C.viewModel(twoSites(), 'a.com', '28', NOW);
    let card = f => vm.cards.find(c => c.field === f);
    assert.deepEqual(card('clicks').total, { value: 7, only: null });
    assert.deepEqual(card('clicks').rows.map(r => r.source), ['google', 'bing']);
    assert.deepEqual(card('impressions').total, { value: 110, only: null });
    assert.deepEqual(card('impressions').rows.map(r => r.source), ['google', 'bing']);
    assert.equal(card('ctr').total, null);
    assert.equal(card('position').total, null);
    // 只有一家有数据：合计注明是哪家
    let vb = C.viewModel(twoSites(), 'b.com', '28', NOW);
    assert.deepEqual(vb.cards[0].total, { value: 10, only: 'google' });
});

// ---------- 主题 ----------

test('主题：默认深色、不跟系统；记下的选择只认 dark / light，切换后写进本机记录', () => {
    assert.equal(C.DEFAULT_THEME, 'dark');
    assert.equal(C.pickTheme(undefined), 'dark');
    assert.equal(C.pickTheme(null), 'dark');
    assert.equal(C.pickTheme('light'), 'light');
    assert.equal(C.pickTheme('dark'), 'dark');
    assert.equal(C.pickTheme('auto'), 'dark', '不认识的值回到深色，不去读系统');
    let app = noComments(read('app.js'));
    assert.doesNotMatch(app, /matchMedia|prefers-color-scheme/, '不跟系统');
    assert.match(app, /theme: C\.pickTheme\(prefs\.theme\)/, '开机按记下的值');
    assert.match(app, /applyTheme\(C\.pickTheme\(prefs\.theme\)\);/, '开机先定主题，不闪');
    assert.match(app, /savePrefs\(\{[^}]*theme: next\.theme/, '切换后记下');
    assert.match(app, /let setTheme = t => set\(\{ theme: C\.pickTheme\(t\) \}\);/);
    assert.match(app, /el\.setAttribute\('data-theme', theme\)/);
    assert.match(app, /theme = C\.DEFAULT_THEME/);
    // 顶栏有“深色 / 浅色”两个按钮，两种语言都有字
    assert.deepEqual(['theme_dark', 'theme_light'].map(k => I.t('zh', k)), ['深色', '浅色']);
    assert.deepEqual(['theme_dark', 'theme_light'].map(k => I.t('en', k)), ['Dark', 'Light']);
    assert.match(app, /segGroup\(tx, tx\.t\('theme_group'\), THEME_BTNS, theme, setTheme, 'theme'\)/);
});

test('主题样式：去掉 prefers-color-scheme；:root 是深色，[data-theme="light"] 是“纯白墨印”浅色原值；两套变量一一对应', () => {
    let css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /prefers-color-scheme/);
    let block = sel => { let m = css.match(new RegExp('(^|\\n)' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}')); return m ? m[2] : ''; };
    let vars = text => Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
    let dark = vars(block(':root')), light = vars(block(':root[data-theme="light"]'));
    assert.equal(dark['--bg'], '#0a1222', '默认（没有 data-theme）就是深色');
    assert.deepEqual(Object.keys(light).sort(), Object.keys(dark).sort(), '深浅两套变量要一一对应');
    // 浅色照搬 palette-4 的浅色值
    let p4 = vars(read('tests/palette-4.css').replace(/\/\*[\s\S]*?\*\//g, '').match(/:root\s*\{([^}]*)\}/)[1]);
    for (let [k, v] of Object.entries(p4)) assert.equal(light[k], v, k);
    // 谷歌、Bing 深色下也是一蓝一橙；提醒不用黄、琥珀、金
    assert.equal(dark['--google'], '#4a94f0');
    assert.equal(dark['--bing'], '#f0703a');
    let hue = hex => {
        let [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
        let max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
        if (!d) return null;
        let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return (h * 60 + 360) % 360;
    };
    // 提醒色和环形图扇区色都不用黄、琥珀、金
    for (let t of [dark, light]) for (let k of ['--warn', '--warn-bg', '--d0', '--d1', '--d2']) {
        let h = hue(t[k]);
        assert.ok(h == null || h < 35 || h > 70, k + ' 色相 ' + h + ' 落在黄/琥珀/金一带');
    }
    // Bing 在图上是虚线，谷歌实线（色盲也能分）
    assert.match(block('.chart .line-bing'), /stroke-dasharray/);
    assert.doesNotMatch(block('.chart .line-google'), /stroke-dasharray/);
});

test('正文对比度：深色、浅色两套的正文和说明文字对卡片底色都 ≥ 4.5', () => {
    let css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
    let vars = sel => Object.fromEntries([...css.match(new RegExp('(^|\\n)' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}'))[2].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
    let lum = h => { let c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
    let ratio = (a, b) => { let x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    for (let sel of [':root', ':root[data-theme="light"]']) {
        let t = vars(sel);
        for (let [fg, bg] of [['--ink', '--panel'], ['--muted', '--panel'], ['--faint', '--panel'], ['--muted', '--panel-2'], ['--faint', '--panel-2'], ['--faint', '--bg'],
            ['--warn', '--warn-bg'], ['--err', '--err-bg'], ['--up', '--panel'], ['--down', '--panel'], ['--on-ink', '--on-bg']])
            assert.ok(ratio(t[fg], t[bg]) >= 4.5, sel + ' ' + fg + ' on ' + bg + ' = ' + ratio(t[fg], t[bg]).toFixed(2));
    }
});

// ---------- 图表、环形图、筛选 ----------

test('面积图：每家按折线同样的断点分段，每段从底边起、回到底边收口；空值那几天不填', () => {
    let s = d => d.map((v, i) => ({ date: '2026-11-0' + (i + 1), clicks: v, impressions: v }));
    let geo = C.chartGeometry({ google: s([4, 8, null, 6]), bing: s([null, null, null, null]) }, 'clicks', { width: 100, height: 60, padL: 10, padR: 10, padT: 10, padB: 10 });
    // 两段：0..1 和 3；底边 y = 50
    assert.equal(geo.areas.google, 'M10.0,50.0L10.0,30.0L36.7,10.0L36.7,50.0ZM90.0,50.0L90.0,20.0L90.0,50.0Z');
    assert.equal(geo.paths.google, 'M10.0,30.0L36.7,10.0M90.0,20.0');
    assert.equal(geo.areas.bing, '');
    // 页面用渐变填充面积，Bing 先画、谷歌后画，线压在面积上面
    let app = read('app.js');
    assert.match(app, /order\.map\(s => geo\.areas\[s\] \?/);
    assert.ok(app.indexOf('geo.areas[s]') < app.indexOf('geo.paths[s]'));
    assert.match(app, /createElementNS\(SVG_NS, 'linearGradient'\)/);
});

test('环形图：前 5 个 + 其他（只剩 1 个时不合并）；占比加起来是 1；照参考图旁边列表写名称、占比和数', () => {
    let rows = [['us', 50], ['in', 20], ['gb', 10], ['de', 8], ['br', 5], ['fr', 4], ['jp', 3]].map(([key, impressions]) => ({ key, impressions }));
    let d = C.donutSegments(rows, 'impressions', 5);
    assert.equal(d.total, 100);
    assert.deepEqual(d.segments.map(s => [s.key, s.value, s.other]), [['us', 50, false], ['in', 20, false], ['gb', 10, false], ['de', 8, false], ['br', 5, false], [null, 7, true]]);
    assert.equal(d.segments[5].count, 2);
    assert.ok(Math.abs(d.segments.reduce((a, s) => a + s.share, 0) - 1) < 1e-9);
    // 6 个时不合成“其他 1 个”，直接列出来
    assert.equal(C.donutSegments(rows.slice(0, 6), 'impressions', 5).segments.length, 6);
    assert.ok(C.donutSegments(rows.slice(0, 6), 'impressions', 5).segments.every(s => !s.other));
    assert.deepEqual(C.donutSegments([], 'impressions', 5), { total: 0, segments: [] });
    let app = read('app.js');
    assert.match(app, /mx\.span\(\{ class: 'dl-pct' \}, pct\(s\)\)/);
    assert.match(app, /mx\.span\(\{ class: 'dl-num' \}, tx\.num\(s\.value\)\)/);
    assert.match(app, /C\.donutSegments\(o\.rows, o\.field, DONUT_N\)/);
    assert.match(app, /let DONUT_N = 5;/);
});

test('表格筛选：不分大小写，原始键和显示文字都能搜到；空字原样返回', () => {
    let rows = [{ key: 'https://a.com/Blog/x' }, { key: 'https://a.com/about' }, { key: 'compress JPG' }];
    assert.deepEqual(C.filterRows(rows, 'blog').map(r => r.key), ['https://a.com/Blog/x']);
    assert.deepEqual(C.filterRows(rows, ' jpg ').map(r => r.key), ['compress JPG']);
    assert.equal(C.filterRows(rows, '').length, 3);
    assert.deepEqual(C.filterRows([{ key: 'usa' }], '美国', () => '美国').map(r => r.key), ['usa'], '按显示的国家名也能搜');
    assert.deepEqual(C.filterRows([{ url: 'https://a.com/p' }], '/p').length, 1, '收录表按网址搜');
});
