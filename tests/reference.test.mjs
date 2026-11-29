// 照参考图还原：站点门面信息（首页简介、站点图标、每页标题）的抓取和缓存、谷歌收录历史、
// 合计和单站的涨跌（含点击率的百分点）、收录页面的变化、页面详情表、站点状态胶囊、“需要注意”的短标题和说明、页签和版式结构。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import * as M0 from '../lib/sitemeta.mjs';
import { run as realRun } from '../lib/run.mjs';
import { buildBoard } from '../lib/board.mjs';
import { makeFetch, makeDirs, cleanup, PNG_1PX, LOOKUP } from './fixtures.mjs';
// 抓站点网页前的 DNS 查询一律用假的（不连网）
let run = o => realRun({ lookup: LOOKUP, ...o });
// 抓取函数的第一个参数是 net（{ fetch, lookup }）；这里的老用例传裸 fetch，统一配上假 DNS
let withDns = f => typeof f === 'function' ? { fetch: f, lookup: LOOKUP } : f;
let M = { ...M0 };
for (let k of ['fetchIcon', 'fetchHome', 'fetchTitles', 'refreshSiteMeta']) M[k] = (f, ...a) => M0[k](withDns(f), ...a);

let req = createRequire(import.meta.url);
let I = req('../i18n.js');
let C = req('../calc.js');
let repo = dirname(dirname(fileURLToPath(import.meta.url)));
let read = f => readFileSync(join(repo, f), 'utf8');
let zh = m => I.msg('zh', m);
let en = m => I.msg('en', m).replace(/ /g, ' ');
let made = [];
let dirs = opts => { let d = makeDirs(opts); made.push(d.base); return d; };
after(() => { for (let b of made) cleanup(b); });

let html = (body, type = 'text/html; charset=utf-8', status = 200) => new Response(body, { status, headers: { 'content-type': type } });

// ---------- 首页简介、站点图标、页面标题：解析 ----------

test('首页解析：简介取 meta description，没有（或为空）取 og:description；实体解码、空白合并；只看 <head>', () => {
    let h = '<html><head><meta charset="utf-8"><META NAME="Description" content="  Free &amp; fast\n  image  tools "><link rel="icon" href="/i.png"></head><body><meta name="description" content="not this"></body></html>';
    assert.deepEqual(M.parseHomeMeta(h, 'https://a.com/'), { description: 'Free & fast image tools', iconHref: 'https://a.com/i.png' });
    let og = '<head><meta name="description" content=""><meta property="og:description" content="From OG"></head>';
    assert.equal(M.parseHomeMeta(og, 'https://a.com/').description, 'From OG');
    assert.equal(M.parseHomeMeta('<head><title>x</title></head>', 'https://a.com/').description, null);
    // 中文实体、单引号属性
    assert.equal(M.parseHomeMeta("<head><meta name='description' content='&#x8DA3;味小游戏'></head>", 'https://a.com/').description, '趣味小游戏');
});

test('首页解析：图标取第一个 rel 里带 icon 这个词的 <link>（shortcut icon 也算，apple-touch-icon 不算），地址按首页网址解析成绝对地址', () => {
    let base = 'https://www.a.com/en/';
    assert.equal(M.parseHomeMeta('<head><link rel="apple-touch-icon" href="/t.png"><link rel="shortcut icon" href="fav.svg"></head>', base).iconHref, 'https://www.a.com/en/fav.svg');
    assert.equal(M.parseHomeMeta('<head><link href="//cdn.a.com/i.ico" rel="icon"></head>', base).iconHref, 'https://cdn.a.com/i.ico');
    assert.equal(M.parseHomeMeta('<head><link rel="apple-touch-icon" href="/t.png"></head>', base).iconHref, null);
    assert.equal(M.parseHomeMeta('<head><link rel="icon"></head>', base).iconHref, null, '没有 href 不算');
});

test('页面标题：取 <title>，解码实体、合并空白；没有 <title> 是 null；太长截断', () => {
    assert.equal(M.parseTitle('<html><head><title>\n  Huedle Play &ndash; x &amp; y\n</title></head>'), 'Huedle Play &ndash; x & y');
    assert.equal(M.parseTitle('<TITLE data-x="1">开始游戏 &#8211; Huedle</TITLE>'), '开始游戏 – Huedle');
    assert.equal(M.parseTitle('<html><body>no title</body></html>'), null);
    assert.equal(M.parseTitle('<title>   </title>'), null);
    assert.equal(M.parseTitle('<title>' + 'x'.repeat(500) + '</title>').length, 200);
});

test('图片类型按内容认：PNG、ICO、GIF、JPEG、WebP、SVG 认；服务器回 200 的 HTML 页面（找不到图标时常见）不认', () => {
    let b = s => Uint8Array.from(Buffer.from(s, 'latin1'));
    assert.equal(M.sniffImage(PNG_1PX, 'image/png'), 'image/png');
    assert.equal(M.sniffImage(Uint8Array.from([0, 0, 1, 0, 1, 0, 16, 16]), 'image/vnd.microsoft.icon'), 'image/x-icon');
    assert.equal(M.sniffImage(b('GIF89a....'), ''), 'image/gif');
    assert.equal(M.sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg'), 'image/jpeg');
    assert.equal(M.sniffImage(b('RIFF\0\0\0\0WEBPVP8 '), 'image/webp'), 'image/webp');
    assert.equal(M.sniffImage(b('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml'), 'image/svg+xml');
    assert.equal(M.sniffImage(b('<!doctype html><html><body>404</body></html>'), 'image/x-icon'), null, '标着图片但其实是 HTML');
    assert.equal(M.sniffImage(b('hello'), 'text/plain'), null);
});

// ---------- 抓取 ----------

test('站点图标：转成 data URL；超过 64KB 不存（看 content-length，也看实际大小）；不是图片不存；data: 地址原样用；不是 http(s) 不抓', async () => {
    assert.equal(M.FAVICON_MAX_BYTES, 64 * 1024);
    let ok = await M.fetchIcon(async () => new Response(PNG_1PX, { headers: { 'content-type': 'image/png' } }), 'https://a.com/i.png');
    assert.equal(ok, 'data:image/png;base64,' + Buffer.from(PNG_1PX).toString('base64'));
    let big = new Uint8Array(M.FAVICON_MAX_BYTES + 1); big.set(PNG_1PX);
    assert.equal(await M.fetchIcon(async () => new Response(big, { headers: { 'content-type': 'image/png' } }), 'https://a.com/i.png'), null, '实际超过 64KB');
    assert.equal(await M.fetchIcon(async () => new Response(PNG_1PX, { headers: { 'content-type': 'image/png', 'content-length': String(M.FAVICON_MAX_BYTES + 1) } }), 'https://a.com/i.png'), null, '声明超过 64KB');
    let edge = new Uint8Array(M.FAVICON_MAX_BYTES); edge.set(PNG_1PX);
    assert.match(await M.fetchIcon(async () => new Response(edge, { headers: { 'content-type': 'image/png' } }), 'https://a.com/i.png'), /^data:image\/png;base64,/, '正好 64KB 存');
    assert.equal(await M.fetchIcon(async () => html('<html>404</html>'), 'https://a.com/favicon.ico'), null);
    let calls = 0;
    assert.equal(await M.fetchIcon(async () => { calls++; }, 'data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
    assert.equal(await M.fetchIcon(async () => { calls++; }, 'ftp://a.com/i.png'), null);
    assert.equal(calls, 0, 'data: 和非 http(s) 都不发请求');
});

test('首页：简介 + 图标；<link rel="icon"> 那个拿不到时退到 /favicon.ico；都拿不到时图标为空并记下原因；首页本身失败抛错', async () => {
    let seen = [];
    let f = async url => {
        seen.push(String(url));
        if (url === 'https://a.com/') return html('<head><meta name="description" content="Fun games"><link rel="icon" href="/missing.png"></head>');
        if (url === 'https://a.com/missing.png') return new Response('nope', { status: 404 });
        if (url === 'https://a.com/favicon.ico') return new Response(PNG_1PX, { headers: { 'content-type': 'image/x-icon' } });
        throw new Error('unexpected ' + url);
    };
    let h = await M.fetchHome(f, 'a.com');
    assert.equal(h.description, 'Fun games');
    assert.match(h.favicon, /^data:image\/png;base64,/);
    assert.equal(h.iconError, null);
    assert.deepEqual(seen, ['https://a.com/', 'https://a.com/missing.png', 'https://a.com/favicon.ico']);
    let none = await M.fetchHome(async url => url === 'https://b.com/' ? html('<head></head>') : new Response('x', { status: 404 }), 'b.com');
    assert.deepEqual([none.description, none.favicon, none.iconError.code, none.iconError.status], [null, null, 'err_http', 404]);
    await assert.rejects(M.fetchHome(async () => new Response('x', { status: 500 }), 'c.com'), e => e.info.code === 'err_http' && e.info.step.code === 'step_home');
});

test('每个请求 10 秒超时：请求带 signal；超时记成“超时（10 秒没回应）”', async () => {
    assert.equal(M.META_TIMEOUT_MS, 10000);
    let init = null;
    await M.fetchHome(async (url, i) => { init ||= i; return html('<head></head>'); }, 'a.com').catch(() => {});
    assert.ok(init.signal instanceof AbortSignal, '带了超时信号');
    let timeout = async () => { let e = new Error('t'); e.name = 'TimeoutError'; throw e; };
    let titles = {};
    await M.fetchTitles(timeout, ['https://a.com/x'], titles, '2026-11-29T08:00:00.000Z');
    assert.deepEqual(titles['https://a.com/x'].error, { code: 'err_timeout_s', step: { code: 'step_page_title', url: 'https://a.com/x' }, s: 10 });
    assert.equal(zh(titles['https://a.com/x'].error), '抓取页面标题 https://a.com/x失败，超时（10 秒没回应）');
});

test('选哪些页抓标题：只抓 sitemap 里和站点同域名的（带不带 www 都算）；从没抓过的先、上次失败的其次、抓到过 7 天以上的再次；7 天内的不抓；一次最多 200 个', () => {
    let now = new Date('2026-11-29T10:00:00');
    let urls = ['https://a.com/', 'https://www.a.com/b', 'https://cdn.other.com/x', 'https://a.com.evil.net/', 'https://a.com/c', 'https://a.com/d', 'https://a.com/e', 'mailto:x@a.com'];
    let titles = {
        'https://a.com/': { title: 'Home', at: '2026-11-25T08:00:00.000Z' },          // 4 天前：不抓
        'https://a.com/c': { title: 'C', at: '2026-11-22T08:00:00.000Z' },            // 7 天前：抓
        'https://a.com/d': { title: 'D', at: '2026-11-28T08:00:00.000Z', error: { code: 'err_timeout_s' }, failedAt: '2026-11-28T08:00:00.000Z' }, // 上次失败
        'https://a.com/e': { title: 'E', at: '2026-11-10T08:00:00.000Z' }             // 更早：比 c 先
    };
    assert.deepEqual(M.pickTitles(urls, titles, 'a.com', { now }), ['https://www.a.com/b', 'https://a.com/d', 'https://a.com/e', 'https://a.com/c']);
    assert.equal(M.TITLE_FRESH_DAYS, 7);
    assert.equal(M.TITLE_MAX_PER_RUN, 200);
    let many = Array.from({ length: 450 }, (_, i) => 'https://a.com/p' + i);
    let picked = M.pickTitles(many, {}, 'a.com', { now });
    assert.equal(picked.length, 200);
    assert.deepEqual(picked.slice(0, 2), ['https://a.com/p0', 'https://a.com/p1']);
    assert.equal(M.sameSite('https://WWW.A.com/x', 'a.com'), true);
    assert.equal(M.sameSite('https://b.a.com/x', 'a.com'), false);
    assert.equal(M.sameSite('javascript:alert(1)', 'a.com'), false);
});

test('抓标题：最多同时 4 个；抓到的记标题和时间（清掉上次的错误）；失败的留着上次的标题，记下原因，下次再试', async () => {
    assert.equal(M.TITLE_CONCURRENCY, 4);
    let live = 0, peak = 0;
    let f = async url => {
        live++; peak = Math.max(peak, live);
        await new Promise(r => setTimeout(r, 5));
        live--;
        if (url.endsWith('/bad')) return new Response('x', { status: 503 });
        return html('<title>T ' + new URL(url).pathname + '</title>');
    };
    let urls = Array.from({ length: 12 }, (_, i) => 'https://a.com/p' + i).concat('https://a.com/bad');
    let titles = { 'https://a.com/bad': { title: 'Old bad', at: '2026-11-01T00:00:00.000Z' }, 'https://a.com/p0': { title: 'old', at: 'x', error: { code: 'err_network' }, failedAt: 'x' } };
    let r = await M.fetchTitles(f, urls, titles, '2026-11-29T08:00:00.000Z');
    assert.deepEqual(r, { ok: 12, failed: 1 });
    assert.ok(peak <= 4 && peak >= 2, '并发峰值 ' + peak);
    assert.deepEqual(titles['https://a.com/p0'], { title: 'T /p0', at: '2026-11-29T08:00:00.000Z' });
    assert.equal(titles['https://a.com/bad'].title, 'Old bad');
    assert.equal(titles['https://a.com/bad'].at, '2026-11-01T00:00:00.000Z');
    assert.equal(titles['https://a.com/bad'].error.status, 503);
    assert.equal(titles['https://a.com/bad'].failedAt, '2026-11-29T08:00:00.000Z');
});

test('站点门面：首页每个日历日最多抓一次；首页抓失败时留着上次的简介和图标；sitemap 完整抓到时清掉已经不在里面的网址的标题，抓得不完整时不清', async () => {
    let calls = [];
    let homeUp = true;
    let f = async url => {
        calls.push(String(url));
        if (url === 'https://a.com/') return homeUp ? html('<head><meta name="description" content="Desc"><link rel="icon" href="/i.png"></head>') : new Response('x', { status: 502 });
        if (url === 'https://a.com/i.png') return new Response(PNG_1PX, { headers: { 'content-type': 'image/png' } });
        return html('<title>Page</title>');
    };
    let s = { titles: { 'https://a.com/gone': { title: 'Gone', at: '2026-11-28T00:00:00.000Z' } } };
    let sm = { urls: ['https://a.com/x'], error: null, errors: [] };
    let r1 = await M.refreshSiteMeta(f, s, 'a.com', sm, '2026-11-29T08:30:00.000Z');
    assert.deepEqual(r1, { home: 'ok', titles: 1, titlesFailed: 0 });
    assert.equal(s.meta.description, 'Desc');
    assert.match(s.meta.favicon, /^data:image\/png/);
    assert.deepEqual(Object.keys(s.titles), ['https://a.com/x'], '不在 sitemap 里的标题清掉');
    // 同一天下午再跑：首页不再抓，标题 7 天内也不重抓
    calls = [];
    let r2 = await M.refreshSiteMeta(f, s, 'a.com', sm, '2026-11-29T14:30:00.000Z');
    assert.deepEqual(r2, { home: 'skipped', titles: 0, titlesFailed: 0 });
    assert.deepEqual(calls, []);
    // 第二天首页挂了：简介、图标照旧，记下原因
    homeUp = false;
    let r3 = await M.refreshSiteMeta(f, s, 'a.com', { urls: ['https://a.com/x', 'https://a.com/new'], error: null, errors: [{ code: 'err_timeout' }] }, '2026-11-30T08:30:00.000Z');
    assert.equal(r3.home, 'failed');
    assert.equal(s.meta.description, 'Desc');
    assert.match(s.meta.favicon, /^data:image\/png/);
    assert.equal(s.meta.error.status, 502);
    // sitemap 这次有一份没抓到：不清旧标题
    s.titles['https://a.com/old'] = { title: 'Old', at: '2026-11-30T00:00:00.000Z' };
    await M.refreshSiteMeta(f, s, 'a.com', { urls: ['https://a.com/x'], error: null, errors: [{ code: 'err_timeout' }] }, '2026-11-30T09:30:00.000Z');
    assert.ok(s.titles['https://a.com/old'], 'sitemap 不完整时不清');
});

// ---------- 接进 fetch 的一整轮 ----------

let NOW = new Date(2026, 10, 26, 9, 0, 0);
let readBoard = d => {
    let ctx = { window: {} };
    vm.runInNewContext(readFileSync(join(d.dataDir, 'board-data.js'), 'utf8'), ctx);
    return JSON.parse(JSON.stringify(ctx.window.BOARD_DATA));
};

test('一整轮拉取：页面数据带上每站简介、图标（data URL）、sitemap 里每页的标题；只请求站点自己的网址', async () => {
    let d = dirs();
    let f = makeFetch();
    let r = await run({ fetchImpl: f, now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r.failed, false);
    let b = readBoard(d);
    assert.equal(b.version, 4);
    let net = b.sites.find(s => s.key === 'example.net');
    assert.deepEqual(net.meta, { description: 'Demo site example.net', favicon: 'data:image/png;base64,' + Buffer.from(PNG_1PX).toString('base64') });
    assert.deepEqual(net.titles, { 'https://example.net/': 'example.net home', 'https://example.net/about': 'example.net /about', 'https://example.net/not-indexed': 'example.net /not-indexed' });
    // 网页请求只发到这三个站自己
    let pageHosts = new Set(f.calls.map(c => new URL(c.url).host).filter(h => !/googleapis\.com$|bing\.com$/.test(h)));
    assert.deepEqual([...pageHosts].sort(), ['example.com', 'example.net', 'example.org']);
});

test('一整轮拉取：站点网页全都打不开时，搜索数据、收录照常，这次拉取不算失败（退出码不受影响），页面数据里没有简介和图标', async () => {
    let d = dirs();
    let ok = dirs();
    let base = await run({ fetchImpl: makeFetch(), now: NOW, configDir: ok.configDir, dataDir: ok.dataDir });
    let r = await run({ fetchImpl: makeFetch({ siteDown: true, sitemapDown: false }), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    assert.equal(r.failed, base.failed);
    assert.deepEqual(r.results, base.results);
    let b = readBoard(d), bb = readBoard(ok);
    for (let s of b.sites) {
        assert.equal(s.meta, null, s.key);
        assert.deepEqual(s.titles, {}, s.key);
        let same = bb.sites.find(x => x.key === s.key);
        assert.deepEqual(s.google.daily, same.google.daily);
        assert.deepEqual(s.index.rows, same.index.rows);
    }
    let store = JSON.parse(readFileSync(join(d.dataDir, 'store.json'), 'utf8'));
    assert.equal(store.sites['example.net'].meta.error.code, 'err_network');
    assert.equal(store.sites['example.net'].titles['https://example.net/about'].error.code, 'err_network');
});

test('谷歌收录历史：每次检查完按本地日期记 [已收录, 查出结论的, sitemap 网址数]，页面数据给成 index.google.trend；一个都没查出结论时不记', async () => {
    let d = dirs();
    await run({ fetchImpl: makeFetch(), now: NOW, configDir: d.configDir, dataDir: d.dataDir });
    let store = JSON.parse(readFileSync(join(d.dataDir, 'store.json'), 'utf8'));
    // example.net 的 sitemap：/、/about、/not-indexed，其中 /not-indexed 没收录
    assert.deepEqual(store.sites['example.net'].google.index.counts, { '2026-11-26': [2, 3, 3] });
    let b = readBoard(d);
    assert.deepEqual(b.sites.find(s => s.key === 'example.net').index.google.trend, [['2026-11-26', 2]]);
    // 第二天再跑一次：多一条
    await run({ fetchImpl: makeFetch(), now: new Date(2026, 10, 27, 9), configDir: d.configDir, dataDir: d.dataDir });
    assert.deepEqual(readBoard(d).sites.find(s => s.key === 'example.net').index.google.trend, [['2026-11-26', 2], ['2026-11-27', 2]]);
    // 一个都没查出结论（全部查失败）：不记
    let { recordGoogleCount } = await import('../lib/run.mjs');
    let e = { index: { urls: { 'https://a.com/': { error: { code: 'err_timeout' } } } } };
    recordGoogleCount(e, ['https://a.com/'], '2026-11-26T08:00:00.000Z');
    assert.equal(e.index.counts, undefined);
});

test('页面数据：meta 只在有简介或图标时给，titles 只带抓到过标题的页；旧数据没有这些字段时是 null / {}', () => {
    let store = { sites: {
        'a.com': { meta: { description: 'D', favicon: null, fetchedAt: 'x', error: null }, titles: { 'https://a.com/': { title: 'Home', at: 'x' }, 'https://a.com/b': { title: null, at: 'x' }, 'https://a.com/c': { error: { code: 'err_network' }, failedAt: 'x' } } },
        'b.com': {}
    } };
    let b = buildBoard(store, { now: new Date('2026-11-29T00:00:00Z') });
    assert.deepEqual(b.sites[0].meta, { description: 'D', favicon: null });
    assert.deepEqual(b.sites[0].titles, { 'https://a.com/': 'Home' });
    assert.equal(b.sites[1].meta, null);
    assert.deepEqual(b.sites[1].titles, {});
});

// ---------- 涨跌、收录变化 ----------

function mk(daily, extra) {
    return Object.assign({ status: 'ok', daily, coveredFrom: '2026-09-01', confirmedThrough: '2026-11-23', dataThrough: '2026-11-23', firstDate: '2026-09-01', lastSuccessAt: '2026-11-24T08:00:00.000Z' }, extra || {});
}
function oneSite(key, g, b, index, extra) {
    return Object.assign({ key, endDate: '2026-11-23', firstDate: '2026-09-01', google: mk(g), bing: mk(b), index: index || null }, extra || {});
}
let board = (...sites) => ({ version: 4, fetchedAt: '2026-11-24T08:00:00.000Z', generatedAt: '2026-11-24T08:00:00.000Z', sites });
let T = new Date('2026-11-24T10:00:00Z');

test('收录变化：最后一条和 N 天前（那天没记录取之前最近一条）比；历史不够写原因不硬算；那时是 0 写“新增”；“全部”不比', () => {
    let trend = [['2026-10-20', 40], ['2026-10-30', 45], ['2026-11-23', 50]];
    assert.deepEqual(C.trendPair(trend, 28), { cur: 50, ref: 40, since: '2026-10-20' });
    assert.deepEqual(C.trendChange(trend, 28), { kind: 'up', code: 'chg_pct', pct: 25, since: '2026-10-20' });
    assert.deepEqual(C.trendChange(trend, 7), { kind: 'up', code: 'chg_pct', pct: 11.1, since: '2026-10-30' });
    assert.deepEqual(C.trendChange([['2026-11-01', 9], ['2026-11-23', 10]], 28), { kind: 'na', code: 'chg_ix_history', days: 28 });
    assert.equal(zh({ code: 'chg_ix_history', days: 28 }), '还没有 28 天前的收录记录，没法比');
    assert.deepEqual(C.trendChange([['2026-10-01', 0], ['2026-11-23', 3]], 28), { kind: 'new', code: 'chg_new', since: '2026-10-01' });
    assert.equal(C.trendChange(trend, null), null);
    assert.equal(C.trendChange([], 28), null);
    assert.equal(C.rangeDays('90'), 90);
    assert.equal(C.rangeDays('all'), null);
});

test('单站“收录页面”：数字是谷歌已收录网址数，变化按谷歌收录历史、跟所选范围；谷歌未知时为空；悬停给两家分别多少', () => {
    let ix = { sitemap: { count: 12 }, google: { indexed: 11, checked: 12, total: 12, trend: [['2026-10-20', 10], ['2026-11-23', 11]] }, bing: { inIndex: 9, trend: [] } };
    let s = oneSite('a.com', [['2026-11-20', 3, 30, 5]], [['2026-11-20', 1, 20, null]], ix);
    let v = C.siteIndex(s, '28');
    assert.deepEqual([v.value, v.change], [11, { kind: 'up', code: 'chg_pct', pct: 10, since: '2026-10-20' }]);
    assert.equal(zh(v.tip), '谷歌已收录 11/共 12，Bing 已收录 9 页');
    assert.equal(C.siteIndex(s, 'all').change, null);
    let unknown = oneSite('b.com', [], [], { sitemap: { count: 5 }, google: { indexed: 0, checked: 0, total: 5, trend: [] }, bing: null });
    assert.deepEqual([C.siteIndex(unknown, '28').value, C.siteIndex(unknown, '28').change], [null, null]);
    // 总览每行、详情指标块用的都是它
    let b = board(s);
    assert.deepEqual(C.overviewModel(b, '28', T).rows[0].ix, v);
    assert.deepEqual(C.viewModel(b, 'a.com', '28', T).combined.index, v);
});

test('总收录页面的变化：每个算进合计的部分都有 N 天前记录时才比（两家收录历史相加）；缺一个就写原因', () => {
    let a = oneSite('a.com', [], [], { sitemap: {}, google: { indexed: 10, checked: 10, total: 10, trend: [['2026-10-20', 8], ['2026-11-23', 10]] }, bing: { inIndex: 20, trend: [['2026-10-25', 12], ['2026-11-23', 20]] } });
    let b = oneSite('b.com', [], [], { sitemap: {}, google: { indexed: 5, checked: 5, total: 6, trend: [['2026-10-01', 5], ['2026-11-23', 5]] }, bing: null });
    let t = C.overviewModel(board(a, b), '28', T).totals.index.total;
    // 现在 10 + 20 + 5 = 35，28 天前 8 + 12 + 5 = 25：+40%
    assert.deepEqual(t, { value: 35, only: null, change: { kind: 'up', code: 'chg_pct', pct: 40 } });
    b.index.google.trend = [['2026-11-23', 5]];
    assert.deepEqual(C.overviewModel(board(a, b), '28', T).totals.index.total.change, { kind: 'na', code: 'chg_ix_history', days: 28 });
    assert.equal(C.overviewModel(board(a, b), 'all', T).totals.index.total.change, undefined);
});

test('单站合计的涨跌：总点击、总展示两家合计和上一段两家合计比；点击率写“个百分点”；有一家没法比时用那家的原因', () => {
    // 这段（10-27 到 11-23）：谷歌 3/30 + 2/20，Bing 1/50；上一段（09-29 到 10-26）：谷歌 2/40，Bing 1/60
    let s = oneSite('a.com', [['2026-11-20', 3, 30, 5], ['2026-11-01', 2, 20, 5], ['2026-10-10', 2, 40, 5]], [['2026-11-20', 1, 50, null], ['2026-10-10', 1, 60, null]]);
    let c = C.viewModel(board(s), 'a.com', '28', T).combined;
    assert.deepEqual(c.clicks, { value: 6, change: { kind: 'up', code: 'chg_pct', pct: 100 } });
    assert.deepEqual(c.impressions, { value: 100, change: { kind: 'flat', code: 'chg_flat' } });
    // 点击率 6% 对 3%：+3.00 个百分点
    assert.equal(c.ctr.value, 0.06);
    assert.deepEqual(c.ctr.change, { kind: 'up', code: 'chg_pp', pp: 3 });
    assert.equal(zh(c.ctr.change), '+3.00 个百分点');
    assert.equal(zh({ code: 'chg_pp', pp: -0.12 }), '−0.12 个百分点');
    assert.equal(en({ code: 'chg_pp', pp: -0.12 }), '−0.12 pts');
    assert.equal(C.showsChange(c.ctr.change), true);
    // Bing 这段只确认到前几天（本段不完整）：合计不比，原因写这家的
    s.bing.confirmedThrough = s.bing.dataThrough = '2026-11-20';
    let p = C.viewModel(board(s), 'a.com', '28', T).combined;
    assert.deepEqual(p.clicks.change, { kind: 'na', code: 'chg_cur_partial', days: 25 });
    assert.deepEqual(p.ctr.change, { kind: 'na', code: 'chg_cur_partial', days: 25 });
    // 上一段 0 展示：点击率没法比；“全部”不比
    assert.deepEqual(C.ppChange([], { ctr: 0.1 }, { hasData: true, ctr: null }, true), { kind: 'na', code: 'chg_prev_zero_imp' });
    assert.equal(C.viewModel(board(oneSite('a.com', [['2026-11-20', 3, 30, 5]], [])), 'a.com', 'all', T).combined.clicks.change, null);
    // 百分比照图一律保留一位小数
    assert.deepEqual(C.change(1543, 1000), { kind: 'up', code: 'chg_pct', pct: 54.3 });
});

// ---------- 页面详情表 ----------

test('页面详情：谷歌按页面的点击展示并上 sitemap 网址（收录状态、标题），网址按去掉 www、末尾 / 对齐；按点击、展示、sitemap 顺序排', () => {
    let st = state => ({ state, raw: '', lastCrawl: null, checkedAt: null, failed: null });
    let s = oneSite('a.com', [], [], {
        rows: [{ url: 'https://a.com/', google: st('indexed') }, { url: 'https://a.com/play', google: st('not_indexed') }, { url: 'https://a.com/about', google: st('unchecked') }, { url: 'https://a.com/new', google: st('indexed') }],
        google: { indexed: 2, checked: 3, total: 4 }, bing: null, sitemap: { count: 4 }
    }, {
        titles: { 'https://a.com/': 'Home', 'https://a.com/play': 'Play now' },
        ranges: { 28: { google: { pages: [
            { key: 'https://www.a.com/play/', clicks: 9, impressions: 90, ctr: 0.1 },
            { key: 'https://a.com/', clicks: 9, impressions: 120, ctr: 0.075 },
            { key: 'https://a.com/blog', clicks: 1, impressions: 5, ctr: 0.2 }
        ], pageCount: 3 } } }
    });
    let t = C.pageTable(s, '28');
    assert.equal(t.total, 5);
    assert.deepEqual(t.rows.map(r => [r.url, r.title, r.ix, r.clicks, r.impressions]), [
        ['https://a.com/', 'Home', 'indexed', 9, 120],
        ['https://www.a.com/play/', 'Play now', 'not_indexed', 9, 90],
        ['https://a.com/blog', null, 'unchecked', 1, 5],          // 不在 sitemap 里：未查
        ['https://a.com/about', null, 'unchecked', 0, 0],         // 只在 sitemap 里：点击、展示 0
        ['https://a.com/new', null, 'indexed', 0, 0]
    ]);
    assert.equal(t.rows[3].ctr, null);
    // 谷歌没接入：收录状态是 off（“未接入”）
    s.index.google = null;
    assert.ok(C.pageTable(s, '28').rows.every(r => r.ix === 'off'));
    // 详情视图模型带着它
    assert.equal(C.viewModel(board(s), 'a.com', '28', T).pages.total, 5);
});

// ---------- 站点状态胶囊、“需要注意”的短标题和说明 ----------

test('站点状态胶囊：这个站在“需要注意”里没有条目时是“正常收录”；有就用第一条的短标签；账号级“未配置密钥”算到这家没密钥的站上', () => {
    let good = oneSite('a.com', [['2026-11-20', 3, 30, 5]], [['2026-11-20', 1, 20, null]]);
    let zero = oneSite('b.com', [['2026-11-20', 3, 30, 5]], [['2026-11-20', 0, 0, null]]);
    let b = board(good, zero);
    let h = C.siteHealth(b, 'a.com', T);
    assert.deepEqual([h.ok, h.pill], [true, { code: 'pill_healthy' }]);
    assert.equal(zh(h.pill), '正常收录');
    let z = C.siteHealth(b, 'b.com', T);
    assert.equal(z.ok, false);
    assert.equal(zh(z.pill), 'Bing 无展示');
    assert.equal(en(z.pill), 'Bing: no impressions');
    good.google.status = 'no_key';
    assert.equal(zh(C.siteHealth(b, 'a.com', T).pill), '未配置密钥');
    assert.deepEqual(C.viewModel(b, 'b.com', '28', T).health, z);
});

test('需要注意：每种提醒都有加粗短标题（ah_*）和说明（ad_*，后面接“建议……”），两种语言；图标照图（Bing / 谷歌用字母标、获取失败用云、收录骤降用下跌折线、落后用时钟）；标签照图', () => {
    let codes = Object.keys(C.ATTN_EXTRAS);
    let params = { site: 'a.com', src: 'bing', count: 2, hasOld: true, total: 5, from: 1248, to: 482, since: '2026-10-20', pct: 61, through: '2026-11-18', lag: 6, old: false, hasPrev: true };
    for (let code of codes) for (let lang of ['zh', 'en']) {
        for (let key of [C.attnKey(code, 'head'), C.attnKey(code, 'desc')]) {
            assert.ok(key in I.DICT[lang], lang + ' 缺 ' + key);
            let out = I.msg(lang, Object.assign({}, params, { code: key }));
            assert.doesNotMatch(out, /undefined|missing details|缺少内容|a\.com/, key + '：' + out + '（站名单独一栏，句子里不带）');
            assert.doesNotMatch(out, /——/, key);
        }
    }
    assert.deepEqual(Object.fromEntries(codes.map(c => [c, C.ATTN_EXTRAS[c].icon])), {
        attn_no_key: 'src', attn_fetch_failed: 'cloud', attn_zero: 'src', attn_nodata: 'src', attn_google_ix_zero: 'src',
        attn_bing_ix_zero: 'src', attn_bing_ix_drop: 'drop', attn_lagging: 'clock', attn_sitemap_failed: 'cloud', attn_inspect_failed: 'cloud'
    });
    // 一条 Bing 0 展示：照图的短标题、说明（建议并进说明）、标签
    let b = board(oneSite('a.com', [['2026-11-20', 3, 30, 5]], [['2026-11-20', 0, 0, null]]));
    let it = C.attentionList(b, T)[0];
    assert.equal(zh(it.head), 'Bing 搜索 0 次展示');
    assert.equal(zh(it.desc), '近 28 天在 Bing 没有获取到任何展示，建议到 Bing 站长工具确认这个站已验证、sitemap 已提交。');
    assert.equal(en(it.desc), 'No impressions on Bing in the last 28 days. In Bing Webmaster Tools, make sure the site is verified and the sitemap is submitted.');
    assert.equal(it.icon, 'src');
    assert.deepEqual(it.tag, { code: 'tag_zero', src: 'bing' });
    assert.deepEqual([zh({ code: 'tag_zero', src: 'bing' }), I.t('zh', 'tag_not_indexed'), I.t('zh', 'tag_fetch_failed'), I.t('zh', 'tag_ix_drop')], ['Bing 无展示', '未收录', '获取失败', '收录骤降']);
    assert.deepEqual(['ah_google_ix_zero', 'ah_fetch_failed', 'ah_bing_ix_drop'].map(k => I.t('zh', k)), ['尚未被索引', '数据获取失败', '收录页面数骤降']);
    assert.equal(zh({ code: 'ad_bing_ix_drop', from: 1248, to: 482, since: '2026-10-20', pct: 61 }), 'Bing 收录页面数从 1,248 降至 482（和 2026-10-20 比 −61%）');
});

// ---------- 版式结构 ----------

test('标题区照图：产品标记 + “GSC Bing Dashboard”、大标题、副标题、“更新时间：…”后面跟刷新图标；右上语言（和深浅切换），下面时间范围；没有站点下拉、没有左侧导航', () => {
    assert.equal(I.t('zh', 'app_title'), '独立站搜索数据看板');
    assert.equal(I.t('en', 'app_title'), 'Indie Site Search Dashboard');
    assert.equal(I.t('zh', 'app_sub'), '集中监控多个独立站的 Google 与 Bing 搜索表现');
    assert.equal(I.t('zh', 'product_name'), 'GSC Bing Dashboard');
    assert.equal(I.t('zh', 'updated_at', { time: '2026-11-29 10:24' }), '更新时间：2026-11-29 10:24');
    let app = read('app.js');
    let hero = app.slice(app.indexOf('function hero('), app.indexOf('function runFirst('));
    assert.match(hero, /mx\.div\(\{ class: 'product' \}, brandMark\(\), mx\.span\(tx\.t\('product_name'\)\)\),\s*mx\.h1\(tx\.t\('app_title'\)\),\s*mx\.p\(\{ class: 'sub' \}, tx\.t\('app_sub'\)\)/);
    assert.match(hero, /mx\.button\(\{ class: 'icon-btn', 'aria-label': tx\.t\('refresh_aria'\)[^\n]*icon\('refresh'\)\)/);
    assert.match(hero, /mx\.div\(\{ class: 'hero-r' \},\s*o\.toggles,\s*o\.range \|\| null\)/);
    assert.doesNotMatch(app, /site-pick|site_all|sidebar|nav-/);
});

test('刷新图标和“更新数据”按钮：弹同一段说明（定时任务拉取，要马上更新在终端跑 node fetch.mjs），页面不假装能刷新；Esc 和关闭按钮能关', () => {
    assert.equal(I.t('zh', 'refresh_pre') + 'node fetch.mjs' + I.t('zh', 'refresh_post'), '数据由定时任务定时拉取，页面上不能直接刷新。想马上更新，在终端运行 node fetch.mjs，跑完刷新这个页面。');
    assert.match(I.t('en', 'refresh_pre'), /cannot refresh/);
    let app = read('app.js');
    assert.match(app, /function refreshPop\(tx, close\) \{[\s\S]*?mx\.p\(tx\.t\('refresh_pre'\), mx\.code\(FETCH_CMD\), tx\.t\('refresh_post'\)\)/);
    assert.match(app, /o\.hint === 'top' \? refreshPop\(tx, _ => o\.toggleHint\(null\)\) : null/);
    assert.match(app, /st\.hint === 'detail' \? refreshPop\(tx, _ => ctl\.hint\(null\)\) : null/);
    assert.match(app, /this\.onkeydown = e => \{ if \(e\.key === 'Escape' && this\.\$state\.hint\) this\.\$\(\{ hint: null \}\); \};/);
    // 不调任何会改数据的东西
    assert.doesNotMatch(app, /fetch\(|XMLHttpRequest|location\.reload/);
});

test('“需要注意”超过 4 条时只显示前 4 条，“查看全部”展开、“收起”收回；不到 5 条不显示这个按钮', () => {
    let app = read('app.js');
    assert.match(app, /let ATTN_SHOW = 4;/);
    let attn = app.slice(app.indexOf('function attention('), app.indexOf('function partsTitle('));
    assert.match(attn, /let shown = all \? items : items\.slice\(0, ATTN_SHOW\);/);
    assert.match(attn, /items\.length > ATTN_SHOW \? mx\.button\(\{ class: 'link'[^\n]*all \? tx\.t\('attn_collapse'\) : tx\.t\('attn_see_all'\), icon\('arrow'\)\) : null/);
    assert.match(app, /overview\(tx, o, go, attnAll, _ => this\.\$\(\{ attnAll: !attnAll \}\)\)/);
});

test('合计块照图：大数字下面“+18.7% 对比上期”；没法比时写“—”，原因悬停看；网站数量下面是“—”', () => {
    assert.equal(I.t('zh', 'vs_prev'), '对比上期');
    let app = read('app.js');
    assert.match(app, /function chgLine\(tx, ch, withVs\) \{\s*let tag = chgTag\(tx, ch\);\s*if \(!tag\) return \[mx\.span\(\{ class: 'dim', title: naText\(tx, ch\) \}, '—'\)\];\s*return \[tag, withVs \? mx\.span\(\{ class: 'vs' \}, tx\.t\('vs_prev'\)\) : null\];/);
    let tile = app.slice(app.indexOf('function totalTile('), app.indexOf('function totalsRow('));
    assert.match(tile, /value: tx\.num\(totals\.sites\.n\), sub: \[mx\.span\(\{ class: 'dim' \}, '—'\)\]/);
    assert.match(tile, /sub: chgLine\(tx, total && total\.change, true\)/);
});

test('详情照图：顶部“返回总览” + “更新数据” + “过去 28 天”下拉；站点头（图标、站名、外链、简介、状态胶囊）；概览页签依次是指标块、大图、两张搜索词表、国家和设备、页面详情', () => {
    let app = read('app.js');
    let det = app.slice(app.indexOf('function detail('), app.indexOf('// ---------- 整页'));
    assert.match(det, /mx\.button\(\{ class: 'back', onclick: _ => ctl\.go\(null\) \}, icon\('back'\), tx\.t\('back'\)\)/);
    assert.match(det, /icon\('refresh'\), tx\.t\('update_btn'\)\)/);
    assert.match(det, /\.\.\.C\.RANGES\.map\(r => mx\.option\(\{ value: r\.key \}, tx\.m\(RANGE_PICK\[r\.key\]\)\)\)/);
    assert.deepEqual(C.RANGES.map(r => I.t('zh', 'rangep_' + r.key)), ['过去 7 天', '过去 28 天', '过去 3 个月', '全部日期']);
    assert.match(det, /siteIcon\(vm\.siteKey, vm\.meta, true\),\s*mx\.div\(\{ class: 'dt-title' \},\s*mx\.div\(\{ class: 'dt-name' \}, mx\.h2\(\{ title: vm\.siteKey \}, vm\.siteKey\), extLink\(tx, vm\.siteKey\)\),\s*vm\.meta && vm\.meta\.description \? mx\.p\(\{ class: 'dt-desc' \}, vm\.meta\.description\) : null\),\s*healthPill\(tx, vm\)\)/);
    let body = app.slice(app.indexOf('function tabBody('), app.indexOf('function healthPill('));
    assert.match(body, /return \[\s*metricRow\(tx, vm\),\s*mainChart\(tx, vm, st\.field, f => set\(\{ field: f \}\)\),\s*queryCards\(tx, vm, _ => set\(\{ dtab: 'keywords', filter: '' \}\)\),\s*mx\.div\(\{ class: 'two' \}, countriesCard\(tx, vm\), devicesCard\(tx, vm\)\),\s*pagesCard\(tx, vm, st, toggle, onfilter\)\s*\];/);
    // 页面页签：收录摘要 + 页面详情（全部行、筛选、展开）+ Bing 热门页面；关键词页签：谷歌搜索词、新出现的搜索词、Bing 词报
    assert.match(body, /if \(st\.dtab === 'pages'\) \{[\s\S]*?pagesCard\(tx, vm, st, toggle, onfilter\),[\s\S]*?bingTop\(tx, vm, 'pages'/);
    assert.match(body, /if \(st\.dtab === 'keywords'\) \{[\s\S]*?googleTop\(tx, vm, 'queries'[\s\S]*?bingTop\(tx, vm, 'queries'/);
    // 详情里不再有两家状态条、“合计 = …”一行、“没标对比”一行
    assert.doesNotMatch(app, /st-row|metrics-h|na-line/);
});

test('大图照图：一张宽图“展示次数与点击次数趋势”，右上“展示 / 点击”切换 + 谷歌实线、Bing 虚线图例；悬停提示框写日期和两家的数', () => {
    assert.equal(I.t('zh', 'main_chart'), '展示次数与点击次数趋势');
    let app = read('app.js');
    let mc = app.slice(app.indexOf('function mainChart('), app.indexOf('function miniQueryTable('));
    assert.match(mc, /let FIELDS|FIELDS\.map\(x => mx\.button/);
    assert.match(mc, /legend\(tx\)/);
    assert.match(mc, /mx\.trendChart\(\{ series: vm\.series, field: f\.key, height: 260/);
    assert.match(app, /let FIELDS = \[\{ key: 'impressions', code: 'chart_show_impressions' \}, \{ key: 'clicks', code: 'chart_show_clicks' \}\];/);
    assert.match(app, /mx\.div\(\{ class: 'tip-date' \}, tx\.day\(dates\[idx\], crossYear\)\), \.\.\.rows/);
    // 小图纵轴写 8K
    assert.match(app, /let yText = v => compact \? compactNum\(tx, v\) : tx\.num\(v\);/);
});

test('页面详情表照图：右上“搜索 URL 或页面标题…”；列 页面 URL（链接）、页面标题、收录状态（绿“已收录”/红“未收录”/灰“未查”）、点击 ↓、展示、CTR', () => {
    assert.equal(I.t('zh', 'pages_ph'), '搜索 URL 或页面标题…');
    assert.equal(I.t('zh', 'pages_count', { n: 1286 }), '（共 1286 个页面）');
    let app = read('app.js');
    let pc = app.slice(app.indexOf('function pagesCard('), app.indexOf('// ---------- 环形图'));
    assert.match(pc, /C\.filterRows\(pt\.rows, q, r => pagePath\(r\.url\) \+ ' ' \+ \(r\.title \|\| ''\)\)/);
    assert.match(pc, /tx\.t\('th_page_url'\)[\s\S]*tx\.t\('th_page_title'\)[\s\S]*tx\.t\('th_ix_status'\)[\s\S]*tx\.t\('th_clicks'\), mx\.span\(\{ 'aria-hidden': 'true' \}, ' ↓'\)[\s\S]*tx\.t\('th_impressions'\)[\s\S]*tx\.t\('th_ctr_short'\)/);
    assert.match(pc, /mx\.a\(\{ class: 'url', href: r\.url, target: '_blank', rel: 'noopener noreferrer'/);
    let pill = eval('(' + /let IX_PILL = (\{[\s\S]*?\n    \})/.exec(app)[1] + ')');
    assert.deepEqual(Object.fromEntries(Object.entries(pill).map(([k, v]) => [k, v.tone])), { indexed: 'ok', not_indexed: 'bad', error: 'off', unchecked: 'off', off: 'off' });
    assert.deepEqual(['ix_indexed', 'ix_not_indexed', 'ix_unchecked'].map(k => I.t('zh', k)), ['已收录', '未收录', '未查']);
    let css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(css, /\.ixp-ok \{[^}]*color: var\(--ok\)/);
    assert.match(css, /\.ixp-bad \{[^}]*color: var\(--err\)/);
});

test('长站名不在词中间断：需要注意的站名栏、卡片站名、详情站名都单行省略号，悬停看全名；总览页底只放完整的口径句子', () => {
    let css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
    for (let sel of ['.attn-site', '.t-title b', '.dt-name h2']) {
        let m = css.match(new RegExp('(^|\\n)' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{([^}]*)\\}'));
        assert.ok(m, sel);
        assert.match(m[2], /white-space:\s*nowrap/, sel);
        assert.match(m[2], /text-overflow:\s*ellipsis/, sel);
        assert.doesNotMatch(m[2], /overflow-wrap:\s*anywhere|word-break/, sel);
    }
    let app = read('app.js');
    assert.match(app, /mx\.b\(\{ class: 'attn-site', title: it\.site \|\| null \}/);
    assert.match(app, /mx\.b\(\{ title: r\.key \}, r\.key\)/);
    assert.match(app, /mx\.h2\(\{ title: vm\.siteKey \}, vm\.siteKey\)/);
    let foot = /mx\.footer\(\{ class: 'foot' \}, \.\.\.\[tx\.m\(C\.totalsNote\(range\)\)[^\]]*\]/.exec(app)[0];
    assert.doesNotMatch(foot, /attn_basis/);
});

test('字母标（用户点头的例外）：不用官方 logo，自制蓝色 G 块、橙色 b 块；卡片两行、“需要注意”的 Bing / 谷歌条目都用它', () => {
    let app = read('app.js');
    assert.match(app, /function letterMark\(s, cls\) \{\s*return mx\.span\(\{ class: 'lm lm-' \+ s[^\n]*s === 'google' \? 'G' : 'b'\);/);
    assert.match(app, /if \(it\.icon === 'src' && it\.src\) return mx\.span\(\{ class: 'attn-ic' \}, letterMark\(it\.src, 'lm-lg'\)\);/);
    assert.doesNotMatch(app, /<img[^>]*(google|bing)|logo\.(png|svg)/i);
    let css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(css, /\.lm-google \{ background: var\(--google\); \}/);
    assert.match(css, /\.lm-bing \{ background: var\(--bing\); \}/);
});
