import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

let C = createRequire(import.meta.url)('../calc.js');
let I = createRequire(import.meta.url)('../i18n.js');
// 计算层返回“代码 + 参数”，这里统一翻成中文再比，期望值和改造前一样
let zh = m => I.msg('zh', m);
let chg = ch => ch ? { text: zh(ch), kind: ch.kind } : ch;
let txt = st => ({ text: zh(st.msg), kind: st.kind });

test('addDays 跨月、跨年、跨夏令时都按日历天算', () => {
    assert.equal(C.addDays('2026-11-30', 1), '2026-12-01');
    assert.equal(C.addDays('2026-01-01', -1), '2025-12-31');
    assert.equal(C.addDays('2026-03-29', 1), '2026-03-30'); // 欧洲夏令时那天
    assert.equal(C.addDays('2024-02-28', 1), '2024-02-29');
    assert.deepEqual(C.daysBetween('2026-11-29', '2026-12-02'), ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
});

test('rangeBounds：7 天含终点共 7 天，全部从最早一天开始，没数据返回 null', () => {
    assert.deepEqual(C.rangeBounds('7', '2026-11-24', '2026-01-01'), { from: '2026-11-18', to: '2026-11-24' });
    assert.deepEqual(C.rangeBounds('28', '2026-11-24', null), { from: '2026-10-28', to: '2026-11-24' });
    assert.deepEqual(C.rangeBounds('90', '2026-11-24', null), { from: '2026-08-27', to: '2026-11-24' });
    assert.deepEqual(C.rangeBounds('all', '2026-11-24', '2025-07-01'), { from: '2025-07-01', to: '2026-11-24' });
    assert.equal(C.rangeBounds('7', null, null), null);
    assert.throws(() => C.rangeBounds('365', '2026-11-24'));
    assert.equal(C.daysBetween(...Object.values(C.rangeBounds('7', '2026-11-24'))).length, 7);
});

test('siteEndDate / siteFirstDate 取两家的最晚 / 最早（没有已确认日期时退回最后一天）', () => {
    let site = { google: { dataThrough: '2026-11-24', firstDate: '2025-08-01' }, bing: { dataThrough: '2026-11-25', firstDate: '2026-05-01' } };
    assert.equal(C.siteEndDate(site), '2026-11-25');
    assert.equal(C.siteFirstDate(site), '2025-08-01');
    assert.equal(C.siteEndDate({ google: {}, bing: null }), null);
});

test('dailySeries：区间内缺行 = 0，区间外 = null（没数据），两者分得开', () => {
    let src = { firstDate: '2026-11-02', dataThrough: '2026-11-04', daily: [['2026-11-02', 3, 30, 5], ['2026-11-04', 1, 10, 7]] };
    let s = C.dailySeries(src, '2026-11-01', '2026-11-05');
    assert.deepEqual(s.map(d => d.clicks), [null, 3, 0, 1, null]);
    assert.deepEqual(s.map(d => d.impressions), [null, 30, 0, 10, null]);
    assert.equal(s[2].position, null);
    // 没接入的源：全是 null
    assert.ok(C.dailySeries(null, '2026-11-01', '2026-11-03').every(d => d.clicks === null));
});

test('平均排名按展示加权，不是简单平均；排名 <= 0 或空的不参与', () => {
    let rows = [{ impressions: 100, position: 2 }, { impressions: 10, position: 20 }, { impressions: 50, position: -1 }, { impressions: 5, position: null }];
    // (2*100 + 20*10) / 110 = 3.636...
    assert.ok(Math.abs(C.weightedPosition(rows) - 400 / 110) < 1e-9);
    assert.equal(C.weightedPosition([{ impressions: 0, position: 3 }]), null);
});

test('sumSeries：点击率 = 总点击 / 总展示（不是每天点击率的平均）', () => {
    let series = [
        { clicks: 1, impressions: 100, position: 10 },
        { clicks: 9, impressions: 10, position: 1 },
        { clicks: null, impressions: null, position: null }
    ];
    let s = C.sumSeries(series);
    assert.equal(s.clicks, 10);
    assert.equal(s.impressions, 110);
    assert.ok(Math.abs(s.ctr - 10 / 110) < 1e-12);
    assert.ok(Math.abs(s.position - (10 * 100 + 1 * 10) / 110) < 1e-12);
    assert.equal(s.days, 2);
    assert.equal(C.sumSeries([{ clicks: null }]).hasData, false);
    let zero = C.sumSeries([{ clicks: 0, impressions: 0, position: null }]);
    assert.equal(zero.hasData, true);
    assert.equal(zero.clicks, 0);
    assert.equal(zero.ctr, null); // 0 展示时点击率没意义，不显示 0%
});

test('combine：合计只加有数据的一边并标 partial；点击率重新算；没有排名字段', () => {
    let g = { hasData: true, clicks: 10, impressions: 100 };
    let b = { hasData: true, clicks: 5, impressions: 400 };
    let t = C.combine(g, b);
    assert.equal(t.clicks, 15);
    assert.equal(t.impressions, 500);
    assert.equal(t.ctr, 15 / 500);
    assert.equal(t.partial, false);
    assert.equal('position' in t, false);
    let only = C.combine(g, { hasData: false });
    assert.equal(only.clicks, 10);
    assert.equal(only.partial, true);
    assert.equal(C.combine(null, { hasData: false }).hasData, false);
});

test('aggregateRows / topRows：跨天合并、加权排名、按点击再按展示排序、只算范围内', () => {
    let byDate = {
        '2026-11-01': [['a', 1, 10, 4], ['b', 2, 5, 1]],
        '2026-11-02': [['a', 3, 30, 8], ['c', 2, 50, -1]],
        '2026-11-09': [['a', 100, 100, 1]]
    };
    let r = C.aggregateRows(byDate, '2026-11-01', '2026-11-02');
    assert.deepEqual(r.dates, ['2026-11-01', '2026-11-02']);
    assert.deepEqual(r.rows.map(x => x.key), ['a', 'c', 'b']); // a=4 点击；c、b 都是 2，c 展示多排前
    let a = r.rows[0];
    assert.equal(a.clicks, 4);
    assert.equal(a.impressions, 40);
    assert.equal(a.ctr, 0.1);
    assert.equal(a.position, (4 * 10 + 8 * 30) / 40);
    assert.equal(r.rows[1].position, null);
    let t = C.topRows(byDate, '2026-11-01', '2026-11-30', 1);
    assert.equal(t.rows.length, 1);
    assert.equal(t.total, 3);
});

test('chartGeometry：空值断开折线，不画到 0；y 轴取整到好看的数', () => {
    let s = d => d.map((v, i) => ({ date: 'd' + i, clicks: v }));
    let g = C.chartGeometry({ google: s([1, 2, null, 4]), bing: s([null, null, null, null]) }, 'clicks', { width: 130, height: 100, padL: 0, padR: 0, padT: 0, padB: 0 });
    assert.equal(g.yMax, 4);
    assert.deepEqual(g.ticks.map(t => t.value), [0, 1, 2, 3, 4]);
    assert.equal((g.paths.google.match(/M/g) || []).length, 2);
    assert.equal(g.paths.google, 'M0.0,75.0L43.3,50.0M130.0,0.0');
    assert.equal(g.paths.bing, '');
    assert.equal(C.indexAtX(0, g), 0);
    assert.equal(C.indexAtX(70, g), 2);
    assert.equal(C.indexAtX(999, g), 3);
});

test('niceScale：刻度是整数、不重复、最多 5 格', () => {
    assert.deepEqual(C.niceScale(0), { yMax: 1, step: 1 });
    assert.deepEqual(C.niceScale(2), { yMax: 2, step: 1 });
    assert.deepEqual(C.niceScale(7), { yMax: 8, step: 2 });
    assert.deepEqual(C.niceScale(101), { yMax: 125, step: 25 });
    assert.deepEqual(C.niceScale(2400), { yMax: 2500, step: 500 });
    for (let m of [1, 3, 9, 13, 47, 99, 1234, 98765]) {
        let s = C.niceScale(m);
        assert.ok(s.yMax >= m && s.yMax / s.step <= 5 && Number.isInteger(s.step), String(m));
    }
});

test('noDataLabel：未接入 / 拉取失败 / 没数据', () => {
    let nd = src => zh(C.noDataLabel(src));
    assert.equal(nd(null), '未接入');
    assert.equal(nd({ status: 'not_connected' }), '未接入');
    assert.equal(nd({ status: 'error', dataThrough: null }), '拉取失败');
    assert.equal(nd({ status: 'error', dataThrough: '2026-11-01' }), '没数据');
    assert.equal(nd({ status: 'ok', dataThrough: '2026-11-01' }), '没数据');
});

test('格式化：null 显示空串（由页面写成文字），数字千分位', () => {
    assert.equal(C.fmtInt(12345), '12,345');
    assert.equal(C.fmtInt(null), '');
    assert.equal(C.fmtPct(0.0456), '4.56%');
    assert.equal(C.fmtPct(0.25), '25.0%');
    assert.equal(C.fmtPos(3.456), '3.5');
    assert.equal(C.fmtPos(null), '');
});

test('localDate 用本机时区的日历日', () => {
    let d = new Date(2026, 10, 26, 23, 30);
    assert.equal(C.localDate(d), '2026-11-26');
});

// ---------- 页面视图模型 ----------

function boardFixture() {
    let gDaily = [['2026-11-13', 5, 50, 6], ['2026-11-20', 10, 100, 4], ['2026-11-22', 30, 300, 8]];
    let bDaily = [['2026-11-14', 0, 0, null], ['2026-11-20', 1, 50, null], ['2026-11-21', 2, 50, null], ['2026-11-23', 0, 0, null]];
    let mk = (daily, status, extra) => Object.assign({ status, error: null, property: 'p', lastSuccessAt: '2026-11-25T08:00:00.000Z', firstDate: daily[0] && daily[0][0] || null, dataThrough: daily.length ? daily[daily.length - 1][0] : null, confirmedThrough: daily.length ? daily[daily.length - 1][0] : null, daily }, extra || {});
    let index = {
        sitemap: { count: 3 },
        google: { indexed: 0, checked: 3, total: 3 },
        bing: { inIndex: 0, date: '2026-11-23' }
    };
    return {
        generatedAt: '2026-11-25T08:00:00.000Z',
        fetchedAt: '2026-11-25T08:00:00.000Z',
        sites: [
            {
                key: 'a.com', endDate: '2026-11-23', firstDate: '2026-11-13',
                // 两家都从 11-01 开始查过：11-01 到首行之间没行的日子是 0
                google: mk(gDaily, 'ok', { coveredFrom: '2026-11-01' }), bing: mk(bDaily, 'ok', { coveredFrom: '2026-11-01' }), index,
                ranges: { '7': { google: { queries: [] } }, '28': { google: {} }, '90': {}, all: {} },
                bingReports: [{ date: '2026-11-20', queries: [], pages: [] }]
            },
            {
                key: 'b.com', endDate: '2026-11-22', firstDate: '2026-11-13',
                google: mk(gDaily, 'ok'),
                bing: mk([], 'error', { error: 'HTTP 500', lastSuccessAt: null }),
                ranges: { '7': { google: {} } }
            },
            {
                key: 'c.com', endDate: null, firstDate: null,
                google: mk([], 'ok'), bing: mk([], 'not_connected'),
                ranges: { '7': { bounds: null, google: {} } }
            }
        ]
    };
}

let NOW = new Date('2026-11-25T09:00:00Z');
let FIELD = { '点击': 'clicks', '展示': 'impressions', '点击率': 'ctr', '平均排名': 'position' };
let SRC = { '谷歌': 'google', 'Bing': 'bing' };
let card = (vm, label) => vm.cards.find(c => c.field === FIELD[label]);
let cell = (vm, label, name) => {
    let r = card(vm, label).rows.find(x => x.source === SRC[name]);
    return r && Object.assign({}, r, { text: zh(r.msg), change: chg(r.change) });
};

test('viewModel：卡片只有谷歌、Bing 两行，没有合计行；排名卡没有 Bing；合计缩成一行小字', () => {
    let vm = C.viewModel(boardFixture(), 'a.com', '7', NOW);
    assert.deepEqual(vm.bounds, { from: '2026-11-17', to: '2026-11-23' });
    assert.equal(cell(vm, '点击', '谷歌').text, '40');
    assert.equal(cell(vm, '点击', 'Bing').text, '3');
    assert.ok(vm.cards.every(c => c.rows.every(r => r.source === 'google' || r.source === 'bing')));
    assert.ok(vm.cards.every(c => c.rows.length <= 2));
    assert.equal(cell(vm, '平均排名', 'Bing'), undefined);
    assert.match(zh(card(vm, '平均排名').note), /Bing/);
    // 谷歌排名按展示加权：(4*100 + 8*300)/400 = 7
    assert.equal(cell(vm, '平均排名', '谷歌').text, '7.0');
    assert.equal(zh(vm.totalLine), '两家合计：点击 43，展示 500。两家口径不同，仅供参考');
    // 谷歌 11-21 在首末之间没行 → 0；11-23 之后（谷歌确认到 22 号）→ null
    let g = vm.series.google;
    assert.equal(g.find(d => d.date === '2026-11-21').clicks, 0);
    assert.equal(g.find(d => d.date === '2026-11-23').clicks, null);
});

test('viewModel：和上一段比。谷歌点击 40 对 5 是 +700%；Bing 上一段是 0、这段 > 0 写“新增”，不写无穷大', () => {
    // 本段对这一家不完整时不给百分比。夹具里谷歌只确认到 11-22（范围终点 11-23 是 Bing 的），
    // 这里让谷歌也确认到 11-23（那天没行 = 0），才是完整的 7 天
    let f = boardFixture();
    f.sites[0].google.confirmedThrough = '2026-11-23';
    let vm = C.viewModel(f, 'a.com', '7', NOW);
    assert.deepEqual(vm.prevBounds, { from: '2026-11-10', to: '2026-11-16' });
    assert.deepEqual(cell(vm, '点击', '谷歌').change, { text: '+700%', kind: 'up' });
    assert.deepEqual(cell(vm, '点击', 'Bing').change, { text: '新增', kind: 'new' });
    assert.equal(C.showsChange(card(vm, '点击').rows[1].change), true);
    // 排名从 6 变到 7 是变差，写位数不写百分比
    assert.deepEqual(cell(vm, '平均排名', '谷歌').change, { text: '下降 1.0 位', kind: 'down' });
    // “全部”不比
    let all = C.viewModel(boardFixture(), 'a.com', 'all', NOW);
    assert.equal(cell(all, '点击', '谷歌').change, undefined);
    assert.equal(all.prevBounds, null);
});

test('change：百分比、持平、上一段为 0、上一段没有数据', () => {
    let c = (...a) => chg(C.change(...a));
    assert.deepEqual(c(150, 100), { text: '+50%', kind: 'up' });
    assert.deepEqual(c(95, 100), { text: '-5%', kind: 'down' });
    assert.deepEqual(c(100, 100), { text: '持平', kind: 'flat' });
    // 上一段为 0、这段 > 0 是真变化：“新增”；两段都是 0 不标（null）
    assert.deepEqual(c(5, 0), { text: '新增', kind: 'new' });
    assert.equal(C.change(0, 0), null);
    assert.deepEqual(c(5, null), { text: '上一段没有数据', kind: 'na' });
    // 排名：数字变小算上升，写位数
    assert.deepEqual(c(3, 6, true), { text: '上升 3.0 位', kind: 'up' });
    assert.deepEqual(c(5.2, 4, true), { text: '下降 1.2 位', kind: 'down' });
    assert.deepEqual(c(4.02, 4, true), { text: '持平', kind: 'flat' });
    assert.deepEqual(c(4, null, true), { text: '上一段没有数据', kind: 'na' });
    assert.equal(C.change(null, 4), null);
    assert.deepEqual(c(1013, 1000), { text: '+1.3%', kind: 'up' });
});

test('prevBounds：紧挨着之前的同样天数；全部不比', () => {
    assert.deepEqual(C.prevBounds({ from: '2026-11-20', to: '2026-11-26' }, '7'), { from: '2026-11-13', to: '2026-11-19' });
    assert.deepEqual(C.prevBounds({ from: '2026-10-30', to: '2026-11-26' }, '28'), { from: '2026-10-02', to: '2026-10-29' });
    assert.equal(C.prevBounds({ from: '2026-01-01', to: '2026-11-26' }, 'all'), null);
    assert.equal(C.prevBounds(null, '7'), null);
});

test('范围终点 = 两家“已确认到哪天”的较新者，不是最后一条有数据的日子', () => {
    let site = {
        google: { firstDate: '2026-10-01', dataThrough: '2026-11-01', confirmedThrough: '2026-11-26', daily: [['2026-10-01', 4, 40, 3], ['2026-11-01', 1, 10, 3]] },
        bing: { firstDate: '2026-10-01', dataThrough: '2026-11-25', confirmedThrough: '2026-11-25', daily: [] }
    };
    assert.equal(C.siteEndDate(site), '2026-11-26');
    let b = C.rangeBounds('7', C.siteEndDate(site), C.siteFirstDate(site));
    assert.deepEqual(b, { from: '2026-11-20', to: '2026-11-26' });
    let s = C.sumSeries(C.dailySeries(site.google, b.from, b.to));
    assert.equal(s.hasData, true);
    assert.equal(s.clicks, 0);
    // 没有 confirmedThrough 的旧数据退回 dataThrough
    assert.equal(C.siteEndDate({ google: { dataThrough: '2026-11-01' } }), '2026-11-01');
});

test('viewModel：拉取失败、未接入、已接入但 0 展示，三种显示不一样，都不是一个光秃秃的 0', () => {
    let b = C.viewModel(boardFixture(), 'b.com', '7', NOW);
    assert.equal(cell(b, '点击', 'Bing').text, '拉取失败');
    assert.equal(cell(b, '点击', 'Bing').change, undefined);
    assert.equal(b.statuses.bing.kind, 'error');
    assert.match(zh(b.statuses.bing.msg), /Bing 拉取失败：HTTP 500/);
    assert.match(zh(b.statuses.bing.msg), /还没有成功拉过/);
    assert.match(zh(b.totalLine), /只有谷歌/);

    // 接入正常但从没确认过任何日期：状态条写“还没有任何数据”，格子也写“没数据”（以前是 0，会被当成真的 0 展示）
    let c = C.viewModel(boardFixture(), 'c.com', '7', NOW);
    assert.equal(cell(c, '点击', '谷歌').text, '没数据');
    assert.equal(cell(c, '点击', '谷歌').kind, 'off');
    assert.equal(cell(c, '点击率', '谷歌').text, '没数据');
    assert.match(zh(c.statuses.google.msg), /还没有任何数据/);
    assert.equal(cell(c, '点击', 'Bing').text, '未接入');
    assert.equal(c.statuses.google.kind, 'empty');
    assert.equal(c.statuses.bing.kind, 'off');
    assert.equal(c.bounds, null);
    assert.equal(c.totalLine, null);
});

test('状态条按所选范围判断：这段时间 0 展示时不写“正常”，用警示色并带上收录信息', () => {
    let f = boardFixture();
    // Bing 只看 11-23 那天：0 展示
    f.sites[0].bing.daily = [['2026-11-23', 0, 0, null]];
    f.sites[0].bing.firstDate = '2026-11-23';
    let vm = C.viewModel(f, 'a.com', '7', NOW);
    assert.equal(vm.statuses.bing.kind, 'warn');
    assert.match(zh(vm.statuses.bing.msg), /^Bing：已接入，这段时间 0 展示，Bing 已收录 0 页，可能还没收录/);
    assert.ok(!/正常/.test(zh(vm.statuses.bing.msg)));
    assert.equal(vm.statuses.google.kind, 'ok');
    // 谷歌 0 展示时写谷歌的收录
    let st = C.sourceStatus({ status: 'ok', confirmedThrough: '2026-11-23', dataThrough: '2026-11-23' }, 'google', '2026-11-25', { hasData: true, impressions: 0 }, f.sites[0].index);
    assert.match(zh(st.msg), /谷歌已收录 0\/共 3，可能还没收录/);
});

test('状态条“比今天晚 N 天”的今天用浏览器当前时间，不是生成数据的时间', () => {
    let f = boardFixture();
    let vm = C.viewModel(f, 'a.com', '7', new Date(2026, 10, 30, 12));
    assert.equal(zh(vm.statuses.google.msg), '谷歌：正常，数据确认到 2026-11-22（比今天晚 8 天）');
});

test('staleness：离上次拉取超过 36 小时才报，天数按浏览器时间算', () => {
    let b = { fetchedAt: '2026-11-25T08:00:00.000Z', generatedAt: '2026-11-28T08:00:00.000Z' };
    assert.equal(C.staleness(b, new Date('2026-11-26T19:00:00Z')), null); // 35 小时
    let s = C.staleness(b, new Date('2026-11-26T21:00:00Z'));              // 37 小时
    assert.equal(s.days, 1);
    assert.equal(zh(s.msg), '定时拉取已经 1 天没跑了');
    assert.equal(I.t('zh', 'stale_banner', { days: s.days }) + '~/Library/Logs/search-board/', '定时拉取已经 1 天没跑了，看日志 ~/Library/Logs/search-board/');
    assert.equal(C.staleness(b, new Date('2026-11-29T09:00:00Z')).days, 4);
    // 没有 fetchedAt（老数据）退回 generatedAt
    assert.equal(C.staleness({ generatedAt: '2026-11-25T08:00:00.000Z' }, new Date('2026-11-27T09:00:00Z')).days, 2);
    let vm = C.viewModel(boardFixture(), 'a.com', '7', new Date('2026-11-28T08:00:00Z'));
    assert.equal(vm.stale.days, 3);
});

test('viewModel：失败但有旧数据时照常显示数字，状态条写明是哪天的旧数据', () => {
    let f = boardFixture();
    f.sites[0].bing.status = 'error';
    f.sites[0].bing.error = '超时';
    let vm = C.viewModel(f, 'a.com', '7', NOW);
    assert.equal(cell(vm, '点击', 'Bing').text, '3');
    assert.match(zh(vm.statuses.bing.msg), /拉取失败：超时。下面显示的是 2026-11-25 拉到的旧数据（到 2026-11-23）/);
});

test('viewModel：范围内没数据时写“范围内无数据”，不是 0', () => {
    let f = boardFixture();
    f.sites[0].google.daily = [['2026-01-01', 5, 5, 1]];
    f.sites[0].google.firstDate = f.sites[0].google.dataThrough = f.sites[0].google.confirmedThrough = '2026-01-01';
    let vm = C.viewModel(f, 'a.com', '7', NOW);
    assert.equal(cell(vm, '点击', '谷歌').text, '范围内无数据');
    assert.match(zh(vm.totalLine), /只有 Bing/);
});

test('viewModel：站点不存在返回 null（页面显示总览）', () => {
    assert.equal(C.viewModel(boardFixture(), 'zzz', '7', NOW), null);
    assert.equal(C.viewModel({ sites: [] }, 'a', '7'), null);
    assert.equal(C.viewModel(undefined, 'a', '7'), null);
});

test('overviewModel：每站一行，两家点击展示带变化，收录和短状态', () => {
    let f = boardFixture();
    f.sites[0].google.confirmedThrough = '2026-11-23';   // 谷歌本段完整，才给百分比
    let o = C.overviewModel(f, '7', NOW);
    assert.deepEqual(o.rows.map(r => r.key), ['a.com', 'b.com', 'c.com']);
    let a = o.rows[0];
    assert.equal(zh(a.google.clicks.msg), '40');
    assert.equal(zh(a.google.clicks.change), '+700%');
    assert.equal(zh(a.bing.impressions.msg), '100');
    assert.equal(zh(a.google.status.msg), '正常');
    assert.equal(zh(a.index.google), '0/3');
    assert.equal(zh(a.index.bing), '0 页');
    let b = o.rows[1];
    assert.equal(zh(b.bing.status.msg), '拉取失败');
    assert.equal(b.bing.status.kind, 'error');
    assert.equal(zh(b.index.google), '未接入');
    let c = o.rows[2];
    assert.equal(zh(c.bing.status.msg), '未接入');
    assert.equal(c.google.status.kind, 'warn');
});

test('shortStatus：0 展示单独标出来', () => {
    assert.deepEqual(txt(C.shortStatus({ status: 'ok', confirmedThrough: '2026-11-01' }, { hasData: true, impressions: 0 })), { text: '0 展示', kind: 'warn' });
    assert.deepEqual(txt(C.shortStatus({ status: 'ok', confirmedThrough: '2026-11-01' }, { hasData: true, impressions: 3 })), { text: '正常', kind: 'ok' });
    assert.deepEqual(txt(C.shortStatus({ status: 'no_key' }, null)), { text: '未配置密钥', kind: 'error' });
});

test('newQueries：本段有展示、上一段没有展示，按展示排，最多 N 条', () => {
    let cur = [{ key: 'a', clicks: 1, impressions: 5 }, { key: 'b', clicks: 0, impressions: 9 }, { key: 'c', clicks: 0, impressions: 2 }, { key: 'd', clicks: 0, impressions: 0 }];
    let prev = [{ key: 'a', clicks: 0, impressions: 1 }, { key: 'c', clicks: 0, impressions: 0 }];
    assert.deepEqual(C.newQueries(cur, prev, 20).map(r => r.key), ['b', 'c']);
    assert.deepEqual(C.newQueries(cur, prev, 1).map(r => r.key), ['b']);
});

test('热门表排序：有点击的排前面（按点击），其余按展示排', () => {
    let r = C.aggregateRows({ '2026-11-01': [['many-imp', 0, 900, 3], ['one-click', 1, 2, 3], ['two-click', 2, 1, 3], ['few-imp', 0, 5, 3]] }, '2026-11-01', '2026-11-01');
    assert.deepEqual(r.rows.map(x => x.key), ['two-click', 'one-click', 'many-imp', 'few-imp']);
});

test('收录状态：谷歌 PASS = 已收录，其他 verdict = 未收录 + 中文原因；Bing 不逐网址查', () => {
    assert.equal(C.googleIndexState(null).state, 'unchecked');
    let label = st => I.t('zh', 'ix_' + st.state);
    let ok = C.googleIndexState({ verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-11-27T13:04:33Z', checkedAt: 'x' });
    assert.deepEqual([ok.state, label(ok), ok.lastCrawl], ['indexed', '已收录', '2026-11-27']);
    let no = C.googleIndexState({ verdict: 'NEUTRAL', coverageState: 'Crawled - currently not indexed' });
    assert.deepEqual([no.state, I.coverage('zh', no.raw)], ['not_indexed', '已抓取，还没收录']);
    assert.equal(I.coverage('zh', C.googleIndexState({ verdict: 'FAIL', coverageState: 'Some new state' }).raw), 'Some new state');
    // 英文界面原样显示谷歌给的英文
    assert.equal(I.coverage('en', no.raw), 'Crawled - currently not indexed');
    // 查失败但上次有结论：沿用上次结论
    let stale = C.googleIndexState({ verdict: 'PASS', error: '超时' });
    assert.deepEqual([stale.state, stale.failed], ['indexed', '超时']);
    // 从没查到过结论：灰色“这次没查到”，原因不放进格子文字
    let fail = C.googleIndexState({ error: 'HTTP 400：ERROR!!! ThrottleUser' });
    assert.deepEqual([fail.state, label(fail), fail.raw], ['error', '这次没查到', '']);
    assert.equal(C.bingCrawlState, undefined); // Bing 不再逐网址查
    assert.equal(zh(C.indexSummary({ google: { indexed: 5, total: 7, checked: 7 }, bing: { inIndex: 0 } })), '谷歌已收录 5/共 7，Bing 已收录 0 页');
    assert.equal(zh(C.indexSummary({ google: { indexed: 1, total: 7, checked: 3 }, bing: null })), '谷歌已收录 1/共 7（已查 3 个）');
});

test('国家代码转中文，不认识的显示代码；设备转中文', () => {
    assert.equal(I.countryName('zh', 'usa'), '美国');
    assert.equal(I.countryName('zh', 'swe'), '瑞典');
    assert.equal(I.countryName('zh', 'xkx'), 'XKX');
    // 照参考图写“桌面设备 / 移动设备 / 平板设备”
    assert.equal(I.deviceName('zh', 'MOBILE'), '移动设备');
    assert.equal(I.deviceName('zh', 'DESKTOP'), '桌面设备');
});

test('axisLabels：28 天时末尾两个标签不重叠，最后一天一定有；标签之间留出间距', () => {
    // 起点选 10 月：末尾是“11月24日”这种 6 个字符的长标签，最容易挤
    for (let [start, len] of [['2026-10-30', 28], ['2026-11-01', 28], ['2026-10-01', 7], ['2026-09-01', 29], ['2026-09-01', 90], ['2026-01-01', 300]]) {
        let dates = C.daysBetween(start, C.addDays(start, len - 1));
        let geo = C.chartGeometry({ google: dates.map(date => ({ date, clicks: 1 })), bing: [] }, 'clicks', { width: 720, height: 200 });
        let format = d => I.shortDate('zh', d);
        let idx = C.axisLabels(dates, geo.x, { fontSize: 11, gap: 8, format });
        assert.equal(idx[0], 0, String(len));
        assert.equal(idx[idx.length - 1], len - 1, String(len));
        let box = i => {
            let w = C.labelWidth(format(dates[i]), 11), x = geo.x(i);
            return i === 0 ? [x, x + w] : i === len - 1 ? [x - w, x] : [x - w / 2, x + w / 2];
        };
        for (let k = 1; k < idx.length; k++) assert.ok(box(idx[k - 1])[1] + 8 <= box(idx[k])[0], len + ' 天：' + idx[k - 1] + ' 和 ' + idx[k] + ' 挤在一起');
        assert.ok(idx.length >= 2);
    }
    assert.deepEqual(C.axisLabels(['2026-01-01'], () => 100), [0]);
});

test('leadingGap：范围起点早于站点第一天时，左边空出几天', () => {
    assert.equal(C.leadingGap({ from: '2026-11-01', to: '2026-11-28' }, '2026-11-21'), 20);
    assert.equal(C.leadingGap({ from: '2026-11-01', to: '2026-11-28' }, '2026-10-01'), 0);
    assert.equal(C.leadingGap({ from: '2026-11-01', to: '2026-11-07' }, '2026-12-01'), 7);
    assert.equal(C.leadingGap(null, '2026-11-01'), 0);
});

// ---------- 覆盖起点 ----------

test('覆盖起点：coveredFrom 到已确认日之间没行算 0，coveredFrom 之前才是没数据', () => {
    let src = { coveredFrom: '2026-11-02', firstDate: '2026-11-04', confirmedThrough: '2026-11-05', daily: [['2026-11-04', 1, 10, 7]] };
    let s = C.dailySeries(src, '2026-11-01', '2026-11-06');
    assert.deepEqual(s.map(d => d.clicks), [null, 0, 0, 1, 0, null]);
    // 站点的第一天（“全部”起点、灰底边界）取两家覆盖起点里较早的
    assert.equal(C.siteFirstDate({ google: src, bing: { coveredFrom: '2026-10-20', firstDate: '2026-11-03' } }), '2026-10-20');
    assert.equal(C.siteFirstDate({ google: { firstDate: '2026-11-04' } }), '2026-11-04'); // 旧数据没有 coveredFrom
});

test('谷歌查询成功但一行都没有（全 0 站）：显示为已确认的 0，不是“范围内无数据”', () => {
    let g = { status: 'ok', property: 'sc-domain:z.com', lastSuccessAt: '2026-11-26T08:00:00Z', firstDate: null, dataThrough: null, coveredFrom: '2025-07-28', confirmedThrough: '2026-11-24', daily: [] };
    let site = { key: 'z.com', google: g, bing: { status: 'not_connected', daily: [] }, endDate: '2026-11-24', firstDate: '2025-07-28', ranges: {} };
    let vm = C.viewModel({ sites: [site], fetchedAt: '2026-11-26T08:00:00Z' }, 'z.com', '7', new Date('2026-11-26T09:00:00Z'));
    let c = cell(vm, '点击', '谷歌');
    assert.deepEqual([c.text, c.kind], ['0', 'zero']);
    assert.equal(cell(vm, '展示', '谷歌').text, '0');
    assert.equal(vm.statuses.google.kind, 'warn');
    assert.match(zh(vm.statuses.google.msg), /这段时间 0 展示/);
    assert.equal(vm.gap, 0);
});

test('上一段有一部分落在覆盖起点之前：不给百分比，写“上一段只有 N 天数据”', () => {
    let f = boardFixture();
    // 谷歌从 11-13 才开始查（第一行那天），上一段 11-10..11-16 只有 13~16 这 4 天
    delete f.sites[0].google.coveredFrom;
    f.sites[0].google.confirmedThrough = '2026-11-23';   // 本段完整，单看上一段不完整
    f.sites[0].bing.coveredFrom = '2026-11-14';
    let vm = C.viewModel(f, 'a.com', '7', NOW);
    assert.deepEqual(cell(vm, '点击', '谷歌').change, { text: '上一段只有 4 天数据', kind: 'na' });
    assert.deepEqual(cell(vm, '平均排名', '谷歌').change, { text: '上一段只有 4 天数据', kind: 'na' });
    assert.deepEqual(cell(vm, '展示', 'Bing').change, { text: '上一段只有 3 天数据', kind: 'na' });
    // 本段自己没有值（无展示/无排名）的格子不挂变化
    let f0 = boardFixture();
    f0.sites[0].bing.daily = f0.sites[0].bing.daily.map(r => [r[0], 0, 0, null]);
    f0.sites[0].bing.coveredFrom = '2026-11-14';
    assert.equal(cell(C.viewModel(f0, 'a.com', '7', NOW), '点击率', 'Bing').change, undefined);
    // 上一段整段都在覆盖之前：上一段没有数据
    f.sites[0].bing.coveredFrom = '2026-11-17';
    f.sites[0].bing.daily = f.sites[0].bing.daily.filter(r => r[0] >= '2026-11-17');
    assert.deepEqual(cell(C.viewModel(f, 'a.com', '7', NOW), '点击', 'Bing').change, { text: '上一段没有数据', kind: 'na' });
    // 总览用同一套
    f = boardFixture();
    delete f.sites[0].google.coveredFrom;
    f.sites[0].google.confirmedThrough = '2026-11-23';
    assert.equal(zh(C.overviewModel(f, '7', NOW).rows[0].google.clicks.change), '上一段只有 4 天数据');
});

test('收录表“上次抓取”：查到过结论但没抓取日期写“无”，没查到结论留空', () => {
    let lc = r => zh(C.lastCrawlText(C.googleIndexState(r)));
    assert.equal(lc({ verdict: 'PASS', lastCrawlTime: '2026-11-20T13:04:33Z' }), '2026-11-20');
    assert.equal(lc({ verdict: 'NEUTRAL', coverageState: 'URL is unknown to Google' }), '无');
    assert.equal(lc(null), '');
    assert.equal(lc({ error: '超时' }), '');
});

test('展开按钮：被截在 500 条时写“展开前 500 条（共 N 条）”，没截写“展开全部”，不足 20 条不给按钮', () => {
    assert.equal(zh(C.moreLabel(500, 1234, false, 20)), '展开前 500 条（共 1234 条）');
    assert.equal(zh(C.moreLabel(37, 37, false, 20)), '展开全部（共 37 条）');
    assert.equal(zh(C.moreLabel(37, undefined, false, 20)), '展开全部（共 37 条）');
    assert.equal(zh(C.moreLabel(500, 1234, true, 20)), '收起');
    assert.equal(C.moreLabel(20, 20, false, 20), null);
});

// ---------- “全部”起点 ----------

test('“全部”起点：两家里第一天有展示的那天；前面的 0 展示日不算；没有任何展示退回覆盖起点和终点之间最近 28 天', () => {
    let g = { coveredFrom: '2025-07-28', confirmedThrough: '2026-11-24', daily: [['2025-08-01', 0, 0, null], ['2026-03-10', 0, 5, 9], ['2026-11-01', 1, 10, 3]] };
    let b = { coveredFrom: '2026-01-01', confirmedThrough: '2026-11-25', daily: [['2026-01-01', 0, 0, null], ['2026-02-14', 0, 3, null]] };
    let site = { google: g, bing: b };
    assert.equal(C.siteAllStart(site), '2026-02-14');
    assert.equal(C.siteAllStart({ google: g, bing: { coveredFrom: '2026-01-01', confirmedThrough: '2026-11-25', daily: [] } }), '2026-03-10');
    // 已确认终点之后的展示不算
    assert.equal(C.siteAllStart({ google: { coveredFrom: '2026-11-01', confirmedThrough: '2026-11-20', daily: [['2026-11-22', 1, 4, 2]] } }), '2026-11-01'); // 退回：28 天前早于覆盖起点，从覆盖起点开始
    // 一次展示都没有：最近 28 天（终点取两家里较晚的 11-25）
    let zero = { google: { coveredFrom: '2025-07-28', confirmedThrough: '2026-11-24', daily: [] }, bing: { coveredFrom: '2026-01-01', confirmedThrough: '2026-11-25', daily: [['2026-11-02', 0, 0, null]] } };
    assert.equal(C.siteAllStart(zero), '2026-10-29');
    // 覆盖起点比 28 天前还晚：从覆盖起点开始
    assert.equal(C.siteAllStart({ google: { coveredFrom: '2026-11-20', confirmedThrough: '2026-11-24', daily: [] } }), '2026-11-20');
    assert.equal(C.siteAllStart({ google: { daily: [] } }), null);
    // viewModel 的“全部”用这个起点，上一段照旧不比
    let full = Object.assign({ key: 'x.com', endDate: '2026-11-25', firstDate: '2025-07-28', ranges: {} }, site);
    full.google = Object.assign({ status: 'ok', property: 'sc-domain:x.com', lastSuccessAt: '2026-11-26T08:00:00Z' }, g);
    full.bing = Object.assign({ status: 'ok', property: 'https://x.com/', lastSuccessAt: '2026-11-26T08:00:00Z' }, b);
    let vm = C.viewModel({ sites: [full], fetchedAt: '2026-11-26T08:00:00Z' }, 'x.com', 'all', new Date('2026-11-26T09:00:00Z'));
    assert.deepEqual(vm.bounds, { from: '2026-02-14', to: '2026-11-25' });
    assert.equal(vm.prevBounds, null);
    assert.equal(vm.compare, false);
    assert.equal(vm.gap, 0);
});
