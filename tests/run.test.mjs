import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { run as realRun, GOOGLE_REFETCH_DAYS, GOOGLE_INSPECT_CONCURRENCY } from '../lib/run.mjs';
import { makeFetch, makeDirs, cleanup, googleDataset, bingDataset, SERVICE_ACCOUNT, FAKE_BING_KEY, FAKE_TOKEN, LOOKUP } from './fixtures.mjs';
// 抓站点网页前的 DNS 查询一律用假的（不连网）
let run = o => realRun({ lookup: LOOKUP, ...o });
import { createRequire } from 'node:module';

// 存进数据里的提示和报错是“代码 + 参数”，这里翻成中文再比
let I18N = createRequire(import.meta.url)('../i18n.js');
let zh = m => I18N.msg('zh', m);

let NOW = new Date(2026, 10, 26, 9, 0, 0); // 本地 2026-11-26 09:00
let made = [];
let dirs = opts => { let d = makeDirs(opts); made.push(d.base); return d; };
after(() => { for (let b of made) cleanup(b); });

let readStore = d => JSON.parse(readFileSync(join(d.dataDir, 'store.json'), 'utf8'));
let readBoard = d => {
    let ctx = { window: {} };
    vm.runInNewContext(readFileSync(join(d.dataDir, 'board-data.js'), 'utf8'), ctx);
    return JSON.parse(JSON.stringify(ctx.window.BOARD_DATA)); // 换回本 realm 的对象，deepEqual 才认
};
let site = (board, key) => board.sites.find(s => s.key === key);

test('完整一轮：发现三个站，配对正确，状态分清“正常 / 未接入”', async () => {
    let d = dirs();
    let r = await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r.failed, false);
    let b = readBoard(d);
    assert.deepEqual(b.sites.map(s => s.key), ['example.com', 'example.net', 'example.org']);
    let ph = site(b, 'example.net');
    assert.equal(ph.google.status, 'ok');
    assert.equal(ph.google.property, 'sc-domain:example.net');
    assert.equal(ph.bing.status, 'ok');
    assert.equal(site(b, 'example.org').bing.status, 'not_connected');
    assert.equal(site(b, 'example.com').google.status, 'not_connected');
    // 谷歌 11-10 没行：存储里也没有这一天，但在首末日期之间 → 页面算 0
    assert.equal(ph.google.firstDate, '2026-11-01');
    assert.equal(ph.google.dataThrough, '2026-11-24');
    assert.ok(!ph.google.daily.some(x => x[0] === '2026-11-10'));
    assert.equal(ph.bing.dataThrough, '2026-11-25');
    assert.equal(ph.endDate, '2026-11-25');
});

test('第一次拉谷歌往回 16 个月，第二次只重拉最近几天', async () => {
    let d = dirs();
    let f = makeFetch();
    await run({ fetchImpl: f, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let sa = c => c.url.includes('sc-domain%3Aexample.net/searchAnalytics');
    let q1 = f.calls.filter(sa).map(c => JSON.parse(c.init.body));
    assert.equal(q1[0].startDate, '2025-07-28');
    assert.equal(q1[0].endDate, '2026-11-26');
    // 每日汇总带 dataState:'all' 拿 firstIncompleteDate；明细只拉到已确认的那天（假数据里 11-25 起未完成 → 11-24）
    assert.equal(q1[0].dataState, 'all');
    assert.ok(q1.slice(1).every(q => q.endDate === '2026-11-24' && !q.dataState));
    let f2 = makeFetch();
    await run({ fetchImpl: f2, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let q2 = f2.calls.filter(sa).map(c => JSON.parse(c.init.body));
    assert.equal(q2[0].startDate, '2026-11-' + String(24 - GOOGLE_REFETCH_DAYS).padStart(2, '0'));
    assert.deepEqual(q2.map(q => q.dimensions.join('+')), ['date', 'date+query', 'date+page', 'date+country', 'date+device']);
});

test('重复跑结果不变（幂等）', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let s1 = readFileSync(join(d.dataDir, 'store.json'), 'utf8');
    let b1 = readFileSync(join(d.dataDir, 'board-data.js'), 'utf8');
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(readFileSync(join(d.dataDir, 'store.json'), 'utf8'), s1);
    assert.equal(readFileSync(join(d.dataDir, 'board-data.js'), 'utf8'), b1);
});

test('按日期覆盖：窗口内被谷歌修正的数会更新，消失的行会删掉；窗口外的老数据保留', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let ds = googleDataset();
    let p = ds['sc-domain:example.net'];
    p['2026-11-23'] = [999, 9990, 1];  // 修正
    delete p['2026-11-22'];            // 修正成 0 展示
    delete p['2026-11-02'];            // 窗口外：谷歌已经不给了，本地应保留
    await run({ fetchImpl: makeFetch({ googleDataset: ds }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let daily = readStore(d).sites['example.net'].google.daily;
    assert.deepEqual(daily['2026-11-23'], [999, 9990, 1]);
    assert.equal(daily['2026-11-22'], undefined);
    assert.deepEqual(daily['2026-11-02'], [2, 20, 5.2]);
    let q = readStore(d).sites['example.net'].google.queries;
    assert.equal(q['2026-11-22'], undefined);
    assert.ok(q['2026-11-02']);
});

test('Bing 挂了：谷歌照常；Bing 标“拉取失败+原因”，旧数据留着，不变成 0', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let NOW2 = new Date(2026, 10, 27, 9, 0, 0);
    let r = await run({ fetchImpl: makeFetch({ bingDown: true }), now: NOW2, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r.failed, true);
    assert.equal(r.account.bing.status, 'error');
    let b = readBoard(d);
    let ph = site(b, 'example.net');
    assert.equal(ph.google.status, 'ok');
    assert.equal(ph.google.lastSuccessAt, NOW2.toISOString());
    assert.equal(ph.bing.status, 'error');
    assert.match(zh(ph.bing.error), /Bing 读取站点列表失败/);
    assert.match(zh(ph.bing.error), /HTTP 500/);
    assert.ok(!JSON.stringify(ph.bing.error).includes(FAKE_BING_KEY));
    assert.equal(ph.bing.daily.length, 25);           // 旧数据还在
    assert.equal(ph.bing.lastSuccessAt, NOW.toISOString()); // 页面据此写“显示的是哪天拉到的旧数据”
    assert.equal(site(b, 'example.com').bing.status, 'error');
});

test('谷歌挂了（网络不通）：Bing 照常', async () => {
    let d = dirs();
    let r = await run({ fetchImpl: makeFetch({ googleDown: true }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r.account.google.status, 'error');
    assert.match(zh(r.account.google.error), /网络错误/);
    let b = readBoard(d);
    assert.deepEqual(b.sites.map(s => s.key), ['example.com', 'example.net']);
    assert.equal(site(b, 'example.net').bing.status, 'ok');
    assert.equal(site(b, 'example.net').google.status, 'error');
});

test('单个站 403：只这个站失败，并提示去加服务账号', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch({ googleForbidden: ['https://example.org/'] }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let b = readBoard(d);
    assert.equal(site(b, 'example.org').google.status, 'error');
    assert.match(zh(site(b, 'example.org').google.error), /403/);
    assert.match(zh(site(b, 'example.org').google.error), /服务账号/);
    assert.equal(site(b, 'example.net').google.status, 'ok');
});

test('密钥缺失：不崩，给中文提示，状态是 no_key；另一边照常', async () => {
    let d = dirs({ google: false });
    let r = await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r.account.google.status, 'no_key');
    assert.match(zh(r.account.google.error), /没找到谷歌密钥文件/);
    assert.match(zh(r.account.google.error), /google-sa\.json/);
    let b = readBoard(d);
    assert.equal(site(b, 'example.net').google.status, 'no_key');
    assert.equal(site(b, 'example.net').bing.status, 'ok');

    let d2 = dirs({ google: false, bing: false });
    let r2 = await run({ fetchImpl: makeFetch(), now: NOW, configDir: d2.configDir, dataDir: d2.dataDir });
    assert.equal(r2.account.bing.status, 'no_key');
    assert.match(zh(r2.account.bing.error), /没找到 Bing 密钥文件/);
    assert.equal(readBoard(d2).sites.length, 0);
    assert.ok(existsSync(join(d2.dataDir, 'board-data.js')));
});

test('密钥文件坏了也给中文原因', async () => {
    let { writeFileSync } = await import('node:fs');
    let d = dirs();
    writeFileSync(join(d.configDir, 'google-sa.json'), '{not json');
    writeFileSync(join(d.configDir, 'bing-apikey.txt'), '\n');
    let r = await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.match(zh(r.account.google.error), /不是有效的 JSON/);
    assert.match(zh(r.account.bing.error), /是空的/);
});

test('存储和页面数据里不出现任何密钥或令牌；也不打印', async () => {
    let d = dirs();
    let logs = [];
    await run({ fetchImpl: makeFetch({ googleForbidden: ['https://example.org/'] }), now: NOW, configDir: d.configDir, dataDir: d.dataDir, log: s => logs.push(s) });
    await run({ fetchImpl: makeFetch({ bingDown: true }), now: NOW, configDir: d.configDir, dataDir: d.dataDir, log: s => logs.push(s) });
    let all = readFileSync(join(d.dataDir, 'store.json'), 'utf8') + readFileSync(join(d.dataDir, 'board-data.js'), 'utf8') + logs.join('\n');
    for (let secret of [FAKE_BING_KEY, FAKE_TOKEN, SERVICE_ACCOUNT.private_key.split('\n')[1]]) assert.ok(!all.includes(secret), '泄漏了 ' + secret.slice(0, 8));
});

test('页面数据：谷歌热门词按范围预汇总；Bing 是按日期分份的词报，不跟范围走', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let ph = site(readBoard(d), 'example.net');
    let r7 = ph.ranges['7'];
    assert.deepEqual(r7.bounds, { from: '2026-11-19', to: '2026-11-25' });
    assert.deepEqual(r7.prevBounds, { from: '2026-11-12', to: '2026-11-18' });
    // 谷歌 11-19..11-24：'hue puzzle' 点击 = 19+20+...+24
    let hue = r7.google.queries.find(x => x.key === 'hue puzzle');
    assert.equal(hue.clicks, 19 + 20 + 21 + 22 + 23 + 24);
    assert.equal(r7.google.queries[0].key, 'hue puzzle');
    assert.equal(r7.bing, undefined);
    // Bing 词报：最新的在前，每份只含那一天的行
    assert.deepEqual(ph.bingReports.map(r => r.date), ['2026-11-23', '2026-11-16']);
    let rep = ph.bingReports[0];
    assert.deepEqual(rep.queries.map(q => q.key), ['hue game', 'color puzzle', 'no rank']);
    assert.equal(rep.queries[0].clicks, 6);
    assert.equal(rep.queries[2].position, null);
    assert.equal(rep.pages[0].key, 'https://example.net/');
});

test('页面数据：国家、设备按范围汇总；新出现的搜索词只算本段有、上一段没有的', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let ph = site(readBoard(d), 'example.net');
    let r7 = ph.ranges['7'];
    assert.deepEqual(r7.google.countries.map(c => c.key), ['usa', 'swe']);
    assert.equal(r7.google.countries[1].impressions, 3 * 6);
    assert.deepEqual(r7.google.devices.map(c => c.key), ['MOBILE']);
    // 'new word a' 从 11-20 起有；上一段 11-12..11-18 没有 → 新词。'hue puzzle' 两段都有 → 不是
    assert.deepEqual(r7.google.newQueries.map(q => q.key).sort(), ['new word a', 'new word b']);
    // 28 天：上一段 10-01..10-28 虽然没有行，但第一次拉就从 16 个月前查起（覆盖了），所以是确认的 0 → 都算新词
    assert.deepEqual(ph.ranges['28'].google.newQueries.map(q => q.key).sort(), ['daily color game', 'hue puzzle', 'new word a', 'new word b']);
    assert.equal(ph.ranges.all.google.newQueries, null);
    assert.equal(ph.ranges.all.google.newQueriesNote, null);
});

test('范围终点用“已确认到哪天”：谷歌最后一行是 11-01，但已确认到 11-26，7 天就是 11-20..11-26，点击为 0', async () => {
    let d = dirs();
    let ds = { 'sc-domain:example.net': { '2026-10-20': [3, 30, 5], '2026-11-01': [2, 20, 5] } };
    let gs = { siteEntry: [{ siteUrl: 'sc-domain:example.net', permissionLevel: 'siteOwner' }] };
    await run({ fetchImpl: makeFetch({ googleSites: gs, googleDataset: ds, firstIncompleteDate: '2026-11-27', bingSites: { d: [] } }), now: new Date(2026, 10, 27, 9), configDir: d.configDir, dataDir: d.dataDir });
    let ph = site(readBoard(d), 'example.net');
    assert.equal(ph.google.dataThrough, '2026-11-01');
    assert.equal(ph.google.confirmedThrough, '2026-11-26');
    assert.equal(ph.endDate, '2026-11-26');
    assert.deepEqual(ph.ranges['7'].bounds, { from: '2026-11-20', to: '2026-11-26' });
    let C = (await import('node:module')).createRequire(import.meta.url)('../calc.js');
    let vm = C.viewModel({ sites: [ph], generatedAt: NOW.toISOString() }, 'example.net', '7', new Date(2026, 10, 27, 10));
    let g = vm.cards[0].rows.find(r => r.source === 'google');
    assert.equal(zh(g.msg), '0');
    assert.equal(vm.statuses.google.kind, 'warn');
    assert.match(zh(vm.statuses.google.msg), /这段时间 0 展示/);
});

test('谷歌没给 firstIncompleteDate 时，已确认日期 = max(最后一行, 今天 - 3 天)，不超过今天', async () => {
    let G = await import('../lib/google.mjs');
    assert.equal(G.confirmedThrough('2026-11-26', '2026-11-27', '2026-11-27'), '2026-11-25');
    assert.equal(G.confirmedThrough('2026-11-30', '2026-11-27', null), '2026-11-27');
    assert.equal(G.confirmedThrough(null, '2026-11-27', '2026-11-01'), '2026-11-24');
    assert.equal(G.confirmedThrough(null, '2026-11-27', '2026-11-26'), '2026-11-26');
    assert.equal(G.confirmedThrough(null, '2026-11-27', null), '2026-11-24');
});

test('谷歌还没统计完的日子不存（下次再拉），已经存过的未完成日子会被清掉', async () => {
    let d = dirs();
    let ds = googleDataset();
    ds['sc-domain:example.net']['2026-11-26'] = [50, 500, 3];
    await run({ fetchImpl: makeFetch({ googleDataset: ds, firstIncompleteDate: '2026-11-26' }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let g = readStore(d).sites['example.net'].google;
    assert.equal(g.confirmedThrough, '2026-11-25');
    assert.equal(g.daily['2026-11-26'], undefined);
    assert.equal(g.queries['2026-11-26'], undefined);
    // 先按“到 11-26 已确认”存下 11-26；下一次谷歌说 11-26 还没统计完 → 那天的旧行要清掉，不能留着当真
    let d2 = dirs();
    await run({ fetchImpl: makeFetch({ googleDataset: ds, firstIncompleteDate: '2026-11-27' }), now: NOW, configDir: d2.configDir, dataDir: d2.dataDir });
    assert.ok(readStore(d2).sites['example.net'].google.daily['2026-11-26']);
    await run({ fetchImpl: makeFetch({ googleDataset: ds, firstIncompleteDate: '2026-11-26' }), now: NOW, configDir: d2.configDir, dataDir: d2.dataDir });
    assert.equal(readStore(d2).sites['example.net'].google.daily['2026-11-26'], undefined);
});

test('资源换了（https 换成网域资源）：旧资源的数据清掉重拉，不混在一起', async () => {
    let d = dirs();
    let sites = { siteEntry: [{ siteUrl: 'https://example.org/', permissionLevel: 'siteOwner' }] };
    await run({ fetchImpl: makeFetch({ googleSites: sites }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(Object.keys(readStore(d).sites['example.org'].google.daily).length, 23); // 11-10 没行
    let ds = googleDataset();
    ds['sc-domain:example.org'] = { '2026-11-20': [5, 50, 3] };
    let sites2 = { siteEntry: [...sites.siteEntry, { siteUrl: 'sc-domain:example.org', permissionLevel: 'siteOwner' }] };
    await run({ fetchImpl: makeFetch({ googleSites: sites2, googleDataset: ds }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let g = readStore(d).sites['example.org'].google;
    assert.equal(g.property, 'sc-domain:example.org');
    assert.deepEqual(Object.keys(g.daily), ['2026-11-20']);
});

test('资源换了但新资源拉到一半失败：旧资源和旧数据原样保留，不先清空', async () => {
    let d = dirs();
    let sites = { siteEntry: [{ siteUrl: 'https://example.org/', permissionLevel: 'siteOwner' }] };
    await run({ fetchImpl: makeFetch({ googleSites: sites }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let before = readStore(d).sites['example.org'].google;
    let ds = googleDataset();
    ds['sc-domain:example.org'] = { '2026-11-20': [5, 50, 3] };
    let sites2 = { siteEntry: [...sites.siteEntry, { siteUrl: 'sc-domain:example.org', permissionLevel: 'siteOwner' }] };
    // 每日汇总成功、搜索词那一步失败
    let fail = (prop, body) => prop === 'sc-domain:example.org' && body.dimensions[1] === 'page';
    await run({ fetchImpl: makeFetch({ googleSites: sites2, googleDataset: ds, googleQueryFail: fail }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let g = readStore(d).sites['example.org'].google;
    assert.equal(g.status, 'error');
    assert.equal(g.property, 'https://example.org/');
    assert.deepEqual(g.daily, before.daily);
    assert.deepEqual(g.queries, before.queries);
    assert.equal(g.lastSuccessAt, before.lastSuccessAt);
    assert.deepEqual(g.index, before.index);
});

test('Bing 有一行日期解析不出来：这家这次算失败，报错写明方法和坏了几行，旧数据不覆盖', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let before = readStore(d).sites['example.net'].bing;
    let bds = bingDataset();
    let p = bds['https://example.net/'];
    p.daily = p.daily.map(r => ({ ...r, Clicks: 99 }));
    p.daily[3] = { ...p.daily[3], Date: '2026-11-04' };
    p.daily[4] = { ...p.daily[4], Date: null };
    await run({ fetchImpl: makeFetch({ bingDataset: bds }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let b = readStore(d).sites['example.net'].bing;
    assert.equal(b.status, 'error');
    assert.match(zh(b.error), /GetRankAndTrafficStats/);
    assert.match(zh(b.error), /2 行日期解析不出来/);
    assert.deepEqual(b.daily, before.daily);
    // 搜索词那份坏了也一样
    let bds2 = bingDataset();
    bds2['https://example.net/'].queries[0].Date = 'garbage';
    await run({ fetchImpl: makeFetch({ bingDataset: bds2 }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    b = readStore(d).sites['example.net'].bing;
    assert.equal(b.status, 'error');
    assert.match(zh(b.error), /GetQueryStats.*1 行/);
});

test('Bing 上未验证的站：标失败并说明原因，不去拉数据', async () => {
    let d = dirs();
    let bingSites = { d: [{ Url: 'https://example.org/', IsVerified: false }] };
    let f = makeFetch({ bingSites });
    await run({ fetchImpl: f, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let rr = site(readBoard(d), 'example.org');
    assert.equal(rr.bing.status, 'error');
    assert.match(zh(rr.bing.error), /还没验证/);
    assert.ok(!f.calls.some(c => c.url.includes('GetRankAndTrafficStats')));
});

test('排在前面的站失败，不影响后面的站（同一家）', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch({ googleForbidden: ['sc-domain:example.net'] }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let b = readBoard(d);
    assert.equal(site(b, 'example.net').google.status, 'error');
    assert.equal(site(b, 'example.org').google.status, 'ok');
    assert.equal(site(b, 'example.org').google.daily.length, 23);
});

// ---------- 收录 ----------

test('收录：从谷歌的 sitemap 拿网址，只有谷歌逐个查（按 verdict 判收录）；Bing 一个 GetUrlInfo 都不发，只给收录总数', async () => {
    let d = dirs();
    let f = makeFetch();
    let r = await run({ fetchImpl: f, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let ph = site(readBoard(d), 'example.net');
    let idx = ph.index;
    assert.equal(idx.sitemap.count, 3);
    assert.equal(idx.sitemap.source, 'google');
    assert.deepEqual(idx.rows.map(x => x.url), ['https://example.net/', 'https://example.net/about', 'https://example.net/not-indexed']);
    assert.deepEqual(idx.rows.map(x => x.google.state), ['indexed', 'indexed', 'not_indexed']);
    assert.equal(I18N.coverage('zh', idx.rows[2].google.raw), '已发现，还没收录');
    assert.equal(idx.rows[0].google.lastCrawl, '2026-11-20');
    assert.ok(idx.rows.every(x => !('bing' in x)), '收录表只有网址和谷歌两列');
    assert.equal(f.calls.filter(c => c.url.includes('GetUrlInfo')).length, 0);
    assert.deepEqual(Object.keys(idx.bing).sort(), ['crawlError', 'date', 'inIndex', 'trend']);
    assert.deepEqual({ indexed: idx.google.indexed, total: idx.google.total, checked: idx.google.checked }, { indexed: 2, total: 3, checked: 3 });
    // Bing 收录页数来自抓取统计最新一天：11-26 → floor(26/10) = 2
    assert.equal(idx.bing.inIndex, 2);
    assert.equal(idx.bing.date, '2026-11-26');
    assert.equal(idx.bing.trend.length, 26);
    let st = r.indexing.find(x => x.site === 'example.net');
    assert.equal(st.googleInspections, 3);
    // 网址检查请求带的是网域资源
    let insp = f.calls.filter(c => c.url.includes('urlInspection')).map(c => JSON.parse(c.init.body));
    assert.ok(insp.some(b => b.siteUrl === 'sc-domain:example.net' && b.inspectionUrl === 'https://example.net/'));
    // 只有 Bing 的站（example.com）：谷歌那列为 null，sitemap 用猜的地址
    let lm = site(readBoard(d), 'example.com');
    assert.equal(lm.index.sitemap.source, 'guess');
    assert.equal(lm.index.google, null);
    assert.equal(lm.index.rows[0].google, null);
});

test('收录：每站每次最多查 50 个；同一天再跑只查上次没轮到的，第三次一个都不查', async () => {
    let d = dirs();
    let urls = Array.from({ length: 70 }, (_, i) => 'https://example.org/p' + i);
    let xml = '<?xml version="1.0"?><urlset>' + urls.map(u => '<url><loc>' + u + '</loc></url>').join('') + '</urlset>';
    let opts = { sitemapXml: { 'https://example.org/sitemap.xml': xml } };
    let inspected = f => f.calls.filter(c => c.url.includes('urlInspection')).map(c => JSON.parse(c.init.body)).filter(b => b.siteUrl === 'https://example.org/').map(b => b.inspectionUrl);
    let f1 = makeFetch(opts);
    await run({ fetchImpl: f1, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.deepEqual([...inspected(f1)].sort(), [...urls.slice(0, 50)].sort());
    let f2 = makeFetch(opts);
    await run({ fetchImpl: f2, now: new Date(2026, 10, 26, 15), configDir: d.configDir, dataDir: d.dataDir });
    assert.deepEqual([...inspected(f2)].sort(), [...urls.slice(50)].sort());
    assert.equal(site(readBoard(d), 'example.org').index.google.checked, 70);
    let f3 = makeFetch(opts);
    await run({ fetchImpl: f3, now: new Date(2026, 10, 26, 18), configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(inspected(f3).length, 0);
});

test('收录：谷歌额度用完（429）就停，不再继续发；记下原因；搜索数据照常算成功', async () => {
    let d = dirs();
    let urls = Array.from({ length: 40 }, (_, i) => 'https://example.org/p' + i);
    let xml = '<urlset>' + urls.map(u => '<url><loc>' + u + '</loc></url>').join('') + '</urlset>';
    let gs = { siteEntry: [{ siteUrl: 'https://example.org/', permissionLevel: 'siteOwner' }] };
    let f = makeFetch({ inspectQuotaAfter: 2, googleSites: gs, bingSites: { d: [] }, sitemapXml: { 'https://example.org/sitemap.xml': xml } });
    let r = await run({ fetchImpl: f, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let insp = f.calls.filter(c => c.url.includes('urlInspection'));
    assert.ok(insp.length <= 2 + GOOGLE_INSPECT_CONCURRENCY, '额度用完后最多再有并发中的几个请求，实际 ' + insp.length);
    let rr = site(readBoard(d), 'example.org');
    assert.equal(rr.google.status, 'ok');
    assert.match(zh(rr.index.google.error), /额度用完/);
    assert.ok(rr.index.google.checked <= 2 + GOOGLE_INSPECT_CONCURRENCY && rr.index.google.checked < 40);
    assert.equal(r.failed, true);
});

test('收录：sitemap 抓不到时保留上次的网址列表并记下原因；sitemap 索引展开一层', async () => {
    let d = dirs();
    let index = '<?xml version="1.0"?><sitemapindex><sitemap><loc>https://example.org/sitemap-a.xml</loc></sitemap><sitemap><loc>https://example.org/sitemap-b.xml</loc></sitemap></sitemapindex>';
    let a = '<urlset><url><loc>https://example.org/a?x=1&amp;y=2</loc></url></urlset>';
    let b = '<urlset><url><loc><![CDATA[https://example.org/b]]></loc></url><url><loc>https://example.org/a?x=1&amp;y=2</loc></url></urlset>';
    let opts = { sitemapXml: { 'https://example.org/sitemap.xml': index, 'https://example.org/sitemap-a.xml': a, 'https://example.org/sitemap-b.xml': b } };
    await run({ fetchImpl: makeFetch(opts), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.deepEqual(site(readBoard(d), 'example.org').index.rows.map(x => x.url), ['https://example.org/a?x=1&y=2', 'https://example.org/b']);
    let r = await run({ fetchImpl: makeFetch({ ...opts, sitemapDown: true }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let rr = site(readBoard(d), 'example.org');
    assert.equal(rr.index.sitemap.count, 2);
    assert.match(zh(rr.index.sitemap.error), /网络错误/);
    assert.equal(rr.google.status, 'ok');
    assert.equal(r.failed, true);
});

test('页面数据带上次真正拉取的时间；--board-only 重新生成不改它', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let b = readBoard(d);
    assert.equal(b.fetchedAt, NOW.toISOString());
    let { buildBoard } = await import('../lib/board.mjs');
    let { loadStore } = await import('../lib/store.mjs');
    let later = buildBoard(loadStore(d.dataDir), { now: new Date(2026, 11, 5) });
    assert.equal(later.fetchedAt, NOW.toISOString());
    assert.notEqual(later.generatedAt, NOW.toISOString());
});

test('上一版存下的 store.json（没有新字段）照样能读、能接着拉', async () => {
    let d = dirs();
    let { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(d.dataDir, { recursive: true });
    let old = { version: 1, sites: { 'example.net': {
        google: { property: 'sc-domain:example.net', status: 'ok', error: null, lastAttemptAt: null, lastSuccessAt: null, daily: { '2026-11-01': [1, 10, 5] }, queries: {}, pages: {} },
        bing: { property: 'https://example.net/', status: 'ok', error: null, lastAttemptAt: null, lastSuccessAt: null, daily: {}, queries: {}, pages: {} }
    } } };
    writeFileSync(join(d.dataDir, 'store.json'), JSON.stringify(old));
    let { buildBoard } = await import('../lib/board.mjs');
    let { loadStore } = await import('../lib/store.mjs');
    let b0 = buildBoard(loadStore(d.dataDir));
    assert.equal(b0.sites[0].google.confirmedThrough, '2026-11-01');
    let r = await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r.failed, false);
    assert.equal(readStore(d).sites['example.net'].google.confirmedThrough, '2026-11-24');
});

// ---------- 覆盖起点等边界情况 ----------

let readCalls = (f, pred) => f.calls.filter(c => c.url.includes('searchAnalytics') && pred(JSON.parse(c.init.body), c)).map(c => JSON.parse(c.init.body));

test('覆盖起点：谷歌每类记请求过的最早 start，Bing 每日记返回的最早日期；再跑只往前扩不往后缩', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let s = readStore(d).sites['example.net'];
    assert.deepEqual(s.google.coveredFrom, { daily: '2025-07-28', queries: '2025-07-28', pages: '2025-07-28', countries: '2025-07-28', devices: '2025-07-28' });
    assert.deepEqual(s.bing.coveredFrom, { daily: '2026-11-01' });
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.deepEqual(readStore(d).sites['example.net'].google.coveredFrom, s.google.coveredFrom);
    let ph = site(readBoard(d), 'example.net');
    assert.equal(ph.google.coveredFrom, '2025-07-28');
    assert.equal(ph.firstDate, '2025-07-28'); // 灰底“还没有数据”只画在这天之前
});

test('谷歌查询成功但一行都没有（全 0 站）：页面数据带覆盖起点和已确认日，显示为确认的 0', async () => {
    let d = dirs();
    let gs = { siteEntry: [{ siteUrl: 'https://example.org/', permissionLevel: 'siteOwner' }] };
    await run({ fetchImpl: makeFetch({ googleSites: gs, googleDataset: { 'https://example.org/': {} }, bingSites: { d: [] } }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let rr = site(readBoard(d), 'example.org');
    assert.equal(rr.google.daily.length, 0);
    assert.equal(rr.google.coveredFrom, '2025-07-28');
    assert.equal(rr.google.confirmedThrough, '2026-11-24');
    let C = (await import('node:module')).createRequire(import.meta.url)('../calc.js');
    let vm = C.viewModel({ sites: [rr] }, 'example.org', '28', NOW);
    let g = vm.cards[0].rows.find(r => r.source === 'google');
    assert.deepEqual([zh(g.msg), g.kind], ['0', 'zero']);
    assert.match(zh(vm.statuses.google.msg), /这段时间 0 展示/);
    assert.deepEqual(vm.series.google.map(x => x.clicks).filter(x => x !== 0), []);
});

test('旧 store.json 没有 coveredFrom：谷歌按“lastSuccessAt − 16 个月”推断，后加没回填的类只认已存的；下次拉取把它补回填', async () => {
    let d = dirs();
    let { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(d.dataDir, { recursive: true });
    let days = (from, to, v) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => ['2026-11-' + String(from + i).padStart(2, '0'), v]));
    let detail = days(11, 24, [['x', 1, 10, 3]]);
    let old = { version: 1, lastRunAt: '2026-11-20T12:00:00.000Z', sites: { 'example.net': {
        google: { property: 'sc-domain:example.net', status: 'ok', error: null, lastAttemptAt: null, lastSuccessAt: '2026-11-20T12:00:00.000Z', confirmedThrough: '2026-11-24',
            daily: { '2026-11-01': [0, 0, 0], ...days(11, 24, [1, 10, 3]) }, queries: detail, pages: detail,
            countries: days(20, 24, [['usa', 1, 10, 3]]), devices: {}, crawl: {}, index: { urls: {} } },
        bing: { property: 'https://example.net/', status: 'ok', error: null, lastAttemptAt: null, lastSuccessAt: '2026-11-20T12:00:00.000Z', confirmedThrough: '2026-11-24',
            daily: days(14, 24, [0, 0, null]), queries: {}, pages: {}, crawl: {}, index: { urls: {} } }
    } } };
    writeFileSync(join(d.dataDir, 'store.json'), JSON.stringify(old));
    let { loadStore, inferCoverage } = await import('../lib/store.mjs');
    let s = loadStore(d.dataDir).sites['example.net'];
    // 11-20 − 486 天 = 2025-07-22；国家 11-20 才有、设备一行都没有，而每日 11-11 就有展示 → 不算回填过
    assert.deepEqual(s.google.coveredFrom, { daily: '2025-07-22', queries: '2025-07-22', pages: '2025-07-22', countries: '2026-11-20', devices: null });
    assert.deepEqual(s.bing.coveredFrom, { daily: '2026-11-14' });
    // 一次展示都没有过的站：没法从数据看出缺了哪类，各类都按 16 个月算（反正全是 0）
    assert.deepEqual(inferCoverage({ lastSuccessAt: '2026-11-20T12:00:00.000Z', daily: { '2026-11-01': [0, 0, 0] } }, 'google').countries, '2025-07-22');
    assert.equal(inferCoverage({ daily: {} }, 'google').daily, null);
    // 下一次拉：国家、设备从每日的覆盖起点补回填；搜索词照常只重拉最近几天
    let f = makeFetch();
    await run({ fetchImpl: f, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let ph = c => c.url.includes('sc-domain%3Aexample.net');
    let byDim = dim => readCalls(f, (b, c) => ph(c) && b.dimensions.join('+') === dim)[0];
    assert.equal(byDim('date').startDate, '2026-11-19');
    assert.equal(byDim('date+query').startDate, '2026-11-19');
    assert.equal(byDim('date+country').startDate, '2025-07-22');
    assert.equal(byDim('date+device').startDate, '2025-07-22');
    let g = readStore(d).sites['example.net'].google;
    assert.equal(g.coveredFrom.countries, '2025-07-22');
    assert.equal(g.coveredFrom.devices, '2025-07-22');
    assert.ok(g.countries['2026-11-05']); // 补回来了
});

test('新出现的词：上一段不全在覆盖范围里时不比，写“上一段数据不全，没法比”', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let { buildBoard } = await import('../lib/board.mjs');
    let { loadStore } = await import('../lib/store.mjs');
    let st = loadStore(d.dataDir);
    st.sites['example.net'].google.coveredFrom.queries = '2026-11-15'; // 7 天的上一段是 11-12..11-18
    let r7 = buildBoard(st).sites.find(s => s.key === 'example.net').ranges['7'].google;
    assert.equal(r7.newQueries, null);
    assert.equal(zh(r7.newQueriesNote), '上一段数据不全，没法比');
    st.sites['example.net'].google.coveredFrom.queries = '2026-11-12';
    assert.ok(buildBoard(st).sites.find(s => s.key === 'example.net').ranges['7'].google.newQueries.length);
});

test('确认终点往回退：之后存过的旧行全部删掉（Bing 少给了两天；谷歌存着窗口外的未来日期）', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let raw = readStore(d);
    raw.sites['example.net'].google.daily['2026-12-30'] = [9, 9, 9];
    raw.sites['example.net'].google.countries['2026-12-30'] = [['usa', 9, 9, 9]];
    (await import('node:fs')).writeFileSync(join(d.dataDir, 'store.json'), JSON.stringify(raw));
    let bds = bingDataset();
    bds['https://example.net/'].daily = bds['https://example.net/'].daily.slice(0, 23); // 只到 11-23
    await run({ fetchImpl: makeFetch({ bingDataset: bds }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let s = readStore(d).sites['example.net'];
    assert.equal(s.bing.confirmedThrough, '2026-11-23');
    assert.deepEqual(Object.keys(s.bing.daily).sort().slice(-1), ['2026-11-23']);
    assert.equal(s.google.daily['2026-12-30'], undefined);
    assert.equal(s.google.countries['2026-12-30'], undefined);
    assert.equal(site(readBoard(d), 'example.net').bing.dataThrough, '2026-11-23');
});

test('sitemap 两个子 sitemap 一成一败：失败那份上次的网址照留，一个检查结论都不删，记问题、退出码 2', async () => {
    let d = dirs();
    let index = '<sitemapindex><sitemap><loc>https://example.org/sitemap-a.xml</loc></sitemap><sitemap><loc>https://example.org/sitemap-b.xml</loc></sitemap></sitemapindex>';
    let a1 = '<urlset><url><loc>https://example.org/a1</loc></url><url><loc>https://example.org/a2</loc></url></urlset>';
    let b = '<urlset><url><loc>https://example.org/b1</loc></url><url><loc>https://example.org/b2</loc></url></urlset>';
    let xml = { 'https://example.org/sitemap.xml': index, 'https://example.org/sitemap-a.xml': a1, 'https://example.org/sitemap-b.xml': b };
    let r1 = await run({ fetchImpl: makeFetch({ sitemapXml: xml }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r1.failed, false);
    let before = readStore(d).sites['example.org'].google.index.urls;
    assert.deepEqual(Object.keys(before).sort(), ['https://example.org/a1', 'https://example.org/a2', 'https://example.org/b1', 'https://example.org/b2']);
    // 第二次：a 那份把 a2 去掉了，b 那份抓失败
    let xml2 = { ...xml, 'https://example.org/sitemap-a.xml': '<urlset><url><loc>https://example.org/a1</loc></url></urlset>' };
    let r2 = await run({ fetchImpl: makeFetch({ sitemapXml: xml2, sitemapFail: ['https://example.org/sitemap-b.xml'] }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r2.failed, true);
    assert.ok(r2.indexing.find(x => x.site === 'example.org').problems.some(p => /sitemap/.test(p) && /HTTP 500/.test(p)));
    let rr = site(readBoard(d), 'example.org');
    assert.deepEqual(rr.index.rows.map(x => x.url), ['https://example.org/a1', 'https://example.org/b1', 'https://example.org/b2']);
    assert.equal(rr.index.sitemap.errors.length, 1);
    // a2 已经不在列表里，但这次 sitemap 不完整，检查结论一个不删
    assert.deepEqual(Object.keys(readStore(d).sites['example.org'].google.index.urls).sort(), Object.keys(before).sort());
    // 都抓成功后才清掉不在 sitemap 里的
    await run({ fetchImpl: makeFetch({ sitemapXml: xml2 }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.deepEqual(Object.keys(readStore(d).sites['example.org'].google.index.urls).sort(), ['https://example.org/a1', 'https://example.org/b1', 'https://example.org/b2']);
});

test('收录查询频率：同一批网址同一天再跑几乎不查；第二天只查未收录的；7 天后全部再查一遍', async () => {
    let d = dirs();
    let count = f => f.calls.filter(c => c.url.includes('urlInspection') && JSON.parse(c.init.body).siteUrl === 'sc-domain:example.net').length;
    let go = async now => { let f = makeFetch(); await run({ fetchImpl: f, now, configDir: d.configDir, dataDir: d.dataDir }); return count(f); };
    assert.equal(await go(new Date(2026, 10, 26, 9, 30)), 3);
    assert.equal(await go(new Date(2026, 10, 26, 15, 30)), 0);
    // 第二天 09:30（离上次不到 24 小时也算隔了一天）：只有 /not-indexed 那个
    assert.equal(await go(new Date(2026, 10, 27, 9, 29)), 1);
    assert.equal(await go(new Date(2026, 10, 27, 15, 30)), 0);
    // 第 7 天：已收录的到期了，未收录的也隔了一天
    assert.equal(await go(new Date(2026, 11, 3, 9, 30)), 3);
});

// ---------- 旧数据兼容等边界情况 ----------

test('旧版 store 里存过的 Bing 逐网址结果：读进来时清掉，页面数据不带；再跑一次存档也不再带', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let st = readStore(d);
    st.sites['example.net'].bing.index.urls = { 'https://example.net/': { crawled: true, lastCrawled: '2026-11-21', checkedAt: NOW.toISOString() } };
    st.sites['example.net'].bing.index.error = 'Bing 网址信息被限流（额度用完）';
    writeFileSync(join(d.dataDir, 'store.json'), JSON.stringify(st));
    let f = makeFetch();
    await run({ fetchImpl: f, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let ix = readStore(d).sites['example.net'].bing.index;
    assert.deepEqual([ix.urls, ix.error], [{}, null]);
    let ph = site(readBoard(d), 'example.net');
    assert.ok(ph.index.rows.every(x => !('bing' in x)));
    assert.equal(ph.index.bing.inIndex, 2);
    assert.equal(f.calls.filter(c => c.url.includes('GetUrlInfo')).length, 0);
});

test('页面数据“全部”范围：从两家第一天有展示的那天开始，不是覆盖起点；上一段不比', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    for (let s of readBoard(d).sites) {
        let firstShown = ['google', 'bing'].map(k => s[k].daily.find(r => r[2] > 0)?.[0]).filter(Boolean).sort()[0];
        if (!firstShown) continue;
        assert.equal(s.allFrom, firstShown, s.key);
        assert.deepEqual(s.ranges.all.bounds, { from: firstShown, to: s.endDate }, s.key);
        assert.equal(s.ranges.all.prevBounds, null);
    }
    let ph = site(readBoard(d), 'example.net');
    assert.ok(ph.allFrom > ph.firstDate, '覆盖起点 ' + ph.firstDate + ' 之后才有展示');
});
