// 抓站点网页（sitemap、首页、图标、标题）的安全与上限：只连公网、跳转逐跳检查、边读边截断、内联图标、非 HTML、整轮预算、缓存上限。
// DNS 和 fetch 全部注入假的，不连网。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as M from '../lib/sitemeta.mjs';
import * as G from '../lib/netguard.mjs';
import { collectSitemapUrls, mergeWithPrevious, MAX_SITEMAP_BYTES } from '../lib/sitemap.mjs';
import { run as realRun } from '../lib/run.mjs';
import { makeFetch, makeDirs, cleanup, PNG_1PX, LOOKUP, fakeLookup } from './fixtures.mjs';

let I = createRequire(import.meta.url)('../i18n.js');
let repo = dirname(dirname(fileURLToPath(import.meta.url)));
let read = f => readFileSync(join(repo, f), 'utf8');
let made = [];
after(() => { for (let b of made) cleanup(b); });

let NOW = '2026-11-29T08:00:00.000Z';
let html = (body, type = 'text/html; charset=utf-8') => new Response(body, { status: 200, headers: { 'content-type': type } });
let PNG_SIG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let png = () => new Response(PNG_1PX, { headers: { 'content-type': 'image/png' } });
let redirect = (to, status = 302) => new Response(null, { status, headers: { location: to } });

// 按完整网址回应的假 fetch；calls 记下真正发出去的每个请求
function routes(map) {
    let f = async (url, init) => {
        f.calls.push(String(url));
        f.inits.push(init);
        let r = map[String(url)];
        if (typeof r === 'function') return r(url, init);
        if (r) return r.clone ? r.clone() : r;
        return new Response('not found', { status: 404 });
    };
    f.calls = [];
    f.inits = [];
    return f;
}
let net = (f, dnsMap = {}) => ({ fetch: f, lookup: fakeLookup(dnsMap) });

// 一个不带长度头、按需一块一块吐的流：记下吐了多少、有没有被取消
function slowBody(total, prefix = '', chunk = 16 * 1024) {
    let st = { sent: 0, cancelled: false };
    let head = typeof prefix === 'string' ? new TextEncoder().encode(prefix) : prefix;
    st.stream = new ReadableStream({
        pull(c) {
            if (st.sent >= total) { c.close(); return; }
            let n = Math.min(chunk, total - st.sent);
            let buf = new Uint8Array(n).fill(0x61);
            if (st.sent < head.length) buf.set(head.subarray(st.sent, st.sent + n));
            c.enqueue(buf);
            st.sent += n;
        },
        cancel() { st.cancelled = true; }
    }, { highWaterMark: 0 });
    return st;
}

// ---------- 1. 只连公网地址 ----------

test('地址判断：回环、私网、链路本地（含云元数据）、CGNAT、0/8、组播、保留、IPv6 回环/唯一本地/链路本地/映射地址都拒；公网放行', () => {
    for (let ip of ['127.0.0.1', '127.255.255.254', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '100.127.255.255',
        '0.0.0.0', '0.1.2.3', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.1',
        '::', '::1', '[::1]', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%en0', 'febf::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '::ffff:7f00:1',
        '::127.0.0.1', '64:ff9b::10.0.0.1', '64:ff9b::a9fe:a9fe', '2002:c0a8:0101::1', '2001:db8::1', 'not-an-ip', ''])
        assert.equal(G.blockedAddress(ip), true, ip + ' 应拒');
    for (let ip of ['93.184.215.14', '8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255', '100.128.0.1', '169.253.255.255', '11.0.0.1', '223.255.255.255',
        '2606:4700::1111', '2a00:1450:4001::200e', '64:ff9b::808:808', '2002:0808:0808::1'])
        assert.equal(G.blockedAddress(ip), false, ip + ' 应放行');
});

test('主机名本身是内网 IP 字面量：不查 DNS、不发请求，记成“指向内网地址”', async () => {
    for (let key of ['127.0.0.1', '169.254.169.254', '10.0.0.8', '[::1]', '[::ffff:127.0.0.1]', '[fe80::1]']) {
        let f = routes({});
        let n = net(f);
        await assert.rejects(M.fetchHome(n, key), e => e.info.code === 'err_blocked_addr' && e.info.step.code === 'step_home', key);
        assert.deepEqual(f.calls, [], key + ' 不该发请求');
        assert.deepEqual(n.lookup.calls, [], key + ' 是 IP 字面量，不查 DNS');
    }
    // 别的写法的 127.0.0.1（十进制整数、十六进制）URL 会先规范化，照样拒
    for (let u of ['https://2130706433/x', 'https://0x7f.0.0.1/x']) {
        let f = routes({});
        let titles = {};
        await M.fetchTitles(net(f), [u], titles, NOW);
        assert.equal(titles[u].error.code, 'err_blocked_addr', u);
        assert.deepEqual(f.calls, []);
    }
});

test('只连 http/https 的 80、443 端口：别的端口、别的协议不发请求', async () => {
    let f = routes({});
    let titles = {};
    let urls = ['https://a.com:8443/x', 'http://a.com:22/x', 'https://a.com:6379/'];
    await M.fetchTitles(net(f), urls, titles, NOW);
    for (let u of urls) assert.equal(titles[u].error.code, 'err_blocked_url', u);
    assert.deepEqual(f.calls, []);
    // 80、443 写出来也行
    let ok = routes({ 'https://a.com/y': html('<title>Y</title>'), 'http://a.com:443/z': html('<title>Z</title>') });
    let t2 = {};
    await M.fetchTitles(net(ok), ['https://a.com:443/y', 'http://a.com:443/z'], t2, NOW);
    assert.equal(t2['https://a.com:443/y'].title, 'Y');
    assert.equal(t2['http://a.com:443/z'].title, 'Z');
    await assert.rejects(G.vetUrl(net(ok), 'file:///etc/passwd', { code: 'step_favicon', url: 'x' }), e => e.info.code === 'err_blocked_url');
    await assert.rejects(G.vetUrl(net(ok), 'ftp://a.com/x', { code: 'step_favicon', url: 'x' }), e => e.info.code === 'err_blocked_url');
});

test('公网域名解析到内网：不发请求；解析出几个地址时只要有一个是内网就不连', async () => {
    let f = routes({ 'https://a.com/': html('<title>A</title>') });
    let n = net(f, { 'a.com': '192.168.1.5' });
    await assert.rejects(M.fetchHome(n, 'a.com'), e => e.info.code === 'err_blocked_addr' && e.info.host === 'a.com' && e.info.addr === '192.168.1.5');
    assert.deepEqual(f.calls, []);
    assert.deepEqual(n.lookup.calls, ['a.com'], '连接前查了 DNS');
    let mixed = net(f, { 'a.com': ['93.184.215.14', 'fd00::1'] });
    await assert.rejects(M.fetchHome(mixed, 'a.com'), e => e.info.code === 'err_blocked_addr' && e.info.addr === 'fd00::1');
    assert.deepEqual(f.calls, []);
    // 公网地址照常连
    let fine = net(f, { 'a.com': ['93.184.215.14', '2606:4700::1'] });
    let h = await M.fetchHome(fine, 'a.com');
    assert.equal(h.description, null);
    assert.equal(f.calls[0], 'https://a.com/');
    // 中英文说明都有
    let info = { code: 'err_blocked_addr', step: { code: 'step_home', url: 'https://a.com/' }, host: 'a.com', addr: '192.168.1.5' };
    assert.equal(I.msg('zh', info), '抓取首页 https://a.com/失败：a.com 指向本机、内网或保留地址（192.168.1.5），不连');
    assert.match(I.msg('en', info), /a\.com points to a local, private or reserved address \(192\.168\.1\.5\)/);
});

test('sitemap（顶层和子 sitemap）也过闸：子 sitemap 指到内网的不连，记成失败，其余照收', async () => {
    let idx = '<sitemapindex><sitemap><loc>https://a.com/s1.xml</loc></sitemap><sitemap><loc>https://internal.a.com/s2.xml</loc></sitemap><sitemap><loc>http://169.254.169.254/latest/meta-data/</loc></sitemap></sitemapindex>';
    let set = '<urlset><url><loc>https://a.com/p</loc></url></urlset>';
    let f = routes({ 'https://a.com/sitemap.xml': html(idx, 'application/xml'), 'https://a.com/s1.xml': html(set, 'application/xml'), 'https://internal.a.com/s2.xml': html(set, 'application/xml') });
    let r = await collectSitemapUrls(net(f, { 'internal.a.com': '10.0.0.5' }), ['https://a.com/sitemap.xml']);
    assert.deepEqual(r.urls, ['https://a.com/p']);
    assert.deepEqual(r.errors.map(e => [e.code, e.step.code, e.addr]), [['err_blocked_addr', 'step_sitemap', '10.0.0.5'], ['err_blocked_addr', 'step_sitemap', '169.254.169.254']]);
    assert.deepEqual(f.calls, ['https://a.com/sitemap.xml', 'https://a.com/s1.xml']);
    // 顶层 sitemap 跳到内网：不跟
    let g = routes({ 'https://b.com/sitemap.xml': redirect('http://127.0.0.1:80/sitemap.xml'), 'http://127.0.0.1/sitemap.xml': html(set, 'application/xml') });
    await assert.rejects(collectSitemapUrls(net(g), ['https://b.com/sitemap.xml']), e => e.info.code === 'list' && e.info.items[0].code === 'err_blocked_addr');
    assert.deepEqual(g.calls, ['https://b.com/sitemap.xml']);
    // sitemap 放在别的公网域名上可以（跳过去也行）
    let h = routes({ 'https://c.com/sitemap.xml': redirect('https://cdn.example/c.xml'), 'https://cdn.example/c.xml': html(set, 'application/xml') });
    assert.deepEqual((await collectSitemapUrls(net(h), ['https://c.com/sitemap.xml'])).urls, ['https://a.com/p']);
});

test('sitemap 边读边截断：单份超过 10MB 就取消流，这份算失败，上次属于它的网址照留；正好 10MB 照收', async () => {
    assert.equal(MAX_SITEMAP_BYTES, 10 * 1024 * 1024);
    let head = '<urlset><url><loc>https://a.com/new</loc></url>';
    let big = slowBody(12 * 1024 * 1024, head, 256 * 1024);
    let idx = '<sitemapindex><sitemap><loc>https://a.com/s1.xml</loc></sitemap><sitemap><loc>https://a.com/s2.xml</loc></sitemap></sitemapindex>';
    let f = routes({
        'https://a.com/sitemap.xml': html(idx, 'application/xml'),
        'https://a.com/s1.xml': () => new Response(big.stream, { headers: { 'content-type': 'application/xml' } }),
        'https://a.com/s2.xml': html('<urlset><url><loc>https://a.com/b</loc></url></urlset>', 'application/xml')
    });
    let r = await collectSitemapUrls(net(f), ['https://a.com/sitemap.xml']);
    assert.equal(big.cancelled, true, '流被取消了');
    assert.ok(big.sent <= 10 * 1024 * 1024 + 256 * 1024, '只吐了 ' + big.sent + ' 字节');
    assert.deepEqual(r.urls, ['https://a.com/b']);
    assert.deepEqual(r.failed, [{ path: 'https://a.com/s1.xml', top: 'https://a.com/sitemap.xml' }]);
    assert.deepEqual([r.errors[0].code, r.errors[0].mb, r.errors[0].step.url], ['err_too_large', 10, 'https://a.com/s1.xml']);
    let prev = { urls: ['https://a.com/old1', 'https://a.com/b'], parts: { 'https://a.com/s1.xml': { from: 'https://a.com/sitemap.xml', urls: ['https://a.com/old1'] }, 'https://a.com/s2.xml': { from: 'https://a.com/sitemap.xml', urls: ['https://a.com/b'] } } };
    assert.deepEqual(mergeWithPrevious(r, prev).urls, ['https://a.com/b', 'https://a.com/old1'], '超限那份上次的网址并回来');
    assert.match(I.msg('zh', r.errors[0]), /内容超过 10 MB/);
    // 正好 10MB（没有长度头、流式给）：照收
    let pad = '<urlset><url><loc>https://a.com/edge</loc></url>';
    let exact = slowBody(MAX_SITEMAP_BYTES, pad, 256 * 1024);
    let g = routes({ 'https://c.com/sitemap.xml': () => new Response(exact.stream, { headers: { 'content-type': 'application/xml' } }) });
    let r2 = await collectSitemapUrls(net(g), ['https://c.com/sitemap.xml']);
    assert.deepEqual(r2.urls, ['https://a.com/edge']);
    assert.equal(exact.cancelled, false);
});

// ---------- 2. 重定向逐跳检查 ----------

test('不让 fetch 自己跟跳转：每个请求都是 redirect: manual，带 10 秒超时信号', async () => {
    let f = routes({ 'https://a.com/': redirect('https://www.a.com/'), 'https://www.a.com/': html('<head></head>') });
    await M.fetchHome(net(f), 'a.com');
    assert.ok(f.inits.length >= 2);
    for (let i of f.inits) {
        assert.equal(i.redirect, 'manual');
        assert.ok(i.signal instanceof AbortSignal);
    }
});

test('重定向跳到内网：首页、标题、图标、sitemap 都不跟（DNS 解析到内网的也一样）', async () => {
    let f = routes({
        'https://a.com/': redirect('http://169.254.169.254/latest/meta-data/'),
        'https://a.com/p': redirect('https://www.a.com/p'),
        'https://a.com/i.png': redirect('https://cdn.evil/i.png')
    });
    await assert.rejects(M.fetchHome(net(f), 'a.com'), e => e.info.code === 'err_blocked_addr' && e.info.addr === '169.254.169.254');
    assert.deepEqual(f.calls, ['https://a.com/']);
    // 标题：跳到同站的 www，但 www 解析到内网：不连
    let titles = {};
    await M.fetchTitles(net(f, { 'www.a.com': '127.0.0.1' }), ['https://a.com/p'], titles, NOW);
    assert.equal(titles['https://a.com/p'].error.code, 'err_blocked_addr');
    // 图标跳到别的公网域名可以，但那个域名解析到内网时不连
    f.calls.length = 0;
    await assert.rejects(M.fetchIcon(net(f, { 'cdn.evil': '172.20.0.9' }), 'https://a.com/i.png'), e => e.info.code === 'err_blocked_addr' && e.info.step.code === 'step_favicon');
    assert.deepEqual(f.calls, ['https://a.com/i.png']);
});

test('重定向跳到别的站：首页、标题拒（https 降到 http 也拒）；www 与裸域互跳、http→https 允许；图标允许跳到别的公网站', async () => {
    let f = routes({
        'https://a.com/': redirect('https://evil.com/'),
        'https://a.com/t': redirect('https://other.net/t'),
        'https://a.com/down': redirect('http://a.com/down'),
        'https://b.com/': redirect('https://www.b.com/en/', 301),
        'https://www.b.com/en/': html('<head><meta name="description" content="B"><link rel="icon" href="/i.png"></head>'),
        'https://www.b.com/i.png': redirect('https://cdn.other.io/b.png'),
        'https://cdn.other.io/b.png': png(),
        'http://b.com/x': redirect('https://b.com/x', 308),
        'https://b.com/x': redirect('https://www.b.com/x'),
        'https://www.b.com/x': html('<title>X</title>')
    });
    await assert.rejects(M.fetchHome(net(f), 'a.com'), e => e.info.code === 'err_redirect_offsite' && e.info.url === 'https://evil.com/');
    assert.ok(!f.calls.includes('https://evil.com/'), '别的站一个请求都不发');
    let titles = {};
    await M.fetchTitles(net(f), ['https://a.com/t', 'https://a.com/down', 'http://b.com/x'], titles, NOW);
    assert.equal(titles['https://a.com/t'].error.code, 'err_redirect_offsite');
    assert.equal(titles['https://a.com/down'].error.code, 'err_redirect_offsite', 'https → http 降级不跟');
    assert.deepEqual(titles['http://b.com/x'], { title: 'X', at: NOW }, 'http→https、裸域→www 都允许');
    assert.ok(!f.calls.includes('https://other.net/t') && !f.calls.includes('http://a.com/down'));
    // 首页 www 跳转允许；相对图标地址按跳转后的网址解析；图标跳到别的公网站允许
    let h = await M.fetchHome(net(f), 'b.com');
    assert.equal(h.description, 'B');
    assert.match(h.favicon, /^data:image\/png;base64,/);
    assert.ok(f.calls.includes('https://cdn.other.io/b.png'));
});

test('跳转最多跟 5 次：5 次能到，第 6 次就停', async () => {
    let chain = n => {
        let m = {};
        for (let i = 0; i < n; i++) m['https://a.com/r' + i] = redirect('https://a.com/r' + (i + 1));
        m['https://a.com/r' + n] = html('<title>End ' + n + '</title>');
        return m;
    };
    assert.equal(G.MAX_REDIRECTS, 5);
    let t5 = {};
    await M.fetchTitles(net(routes(chain(5))), ['https://a.com/r0'], t5, NOW);
    assert.equal(t5['https://a.com/r0'].title, 'End 5');
    let f6 = routes(chain(6));
    let t6 = {};
    await M.fetchTitles(net(f6), ['https://a.com/r0'], t6, NOW);
    assert.equal(t6['https://a.com/r0'].error.code, 'err_redirect_many');
    assert.equal(t6['https://a.com/r0'].error.n, 5);
    assert.equal(f6.calls.length, 6, '只发了 6 个请求（原始 + 5 次跳转），第 6 次跳转不跟');
    // 图标、sitemap 也一样
    let fi = routes(Object.assign(chain(6), { 'https://a.com/r6': png() }));
    await assert.rejects(M.fetchIcon(net(fi), 'https://a.com/r0'), e => e.info.code === 'err_redirect_many');
});

// ---------- 3. 边读边截断 ----------

test('标题页：没有长度头的 1MB 响应只读 512KB 就取消流，标题照样取到', async () => {
    assert.equal(M.HTML_MAX_BYTES, 512 * 1024);
    let st = slowBody(1024 * 1024, '<html><head><title>Big page</title></head><body>');
    let f = routes({ 'https://a.com/big': () => new Response(st.stream, { headers: { 'content-type': 'text/html' } }) });
    let titles = {};
    await M.fetchTitles(net(f), ['https://a.com/big'], titles, NOW);
    assert.equal(titles['https://a.com/big'].title, 'Big page');
    assert.equal(st.cancelled, true, '流被取消了');
    assert.ok(st.sent <= 512 * 1024 + 16 * 1024, '只吐了 ' + st.sent + ' 字节');
    // 首页也一样
    let sh = slowBody(1024 * 1024, '<head><meta name="description" content="Huge"></head>');
    let g = routes({ 'https://b.com/': () => new Response(sh.stream, { headers: { 'content-type': 'text/html', 'content-length': '100' } }) });
    let h = await M.fetchHome(net(g), 'b.com');
    assert.equal(h.description, 'Huge');
    assert.equal(sh.cancelled, true);
    assert.ok(sh.sent <= 512 * 1024 + 16 * 1024);
});

test('图标：没有长度头（或长度头报小了）的 1MB 响应读到 64KB 就取消流，不存', async () => {
    let make = headers => {
        let st = slowBody(1024 * 1024, PNG_SIG);
        return { st, f: routes({ 'https://a.com/i.png': () => new Response(st.stream, { headers }) }) };
    };
    for (let headers of [{ 'content-type': 'image/png' }, { 'content-type': 'image/png', 'content-length': '200' }]) {
        let { st, f } = make(headers);
        assert.equal(await M.fetchIcon(net(f), 'https://a.com/i.png'), null);
        assert.equal(st.cancelled, true, '流被取消了');
        assert.ok(st.sent <= 64 * 1024 + 16 * 1024, '只吐了 ' + st.sent + ' 字节');
    }
    // 正好 64KB、流式给：存
    let st = slowBody(64 * 1024, PNG_SIG);
    let ok = await M.fetchIcon(net(routes({ 'https://a.com/i.png': () => new Response(st.stream, { headers: { 'content-type': 'image/png' } }) })), 'https://a.com/i.png');
    assert.match(ok, /^data:image\/png;base64,/);
    assert.equal(st.cancelled, false);
});

// ---------- 4. 内联 data:image/ 图标 ----------

test('内联图标：只认 png/jpeg/gif/webp/ico/svg；按解码后的字节数限 64KB；统一存成 base64', () => {
    let b64 = n => Buffer.alloc(n, 7).toString('base64');
    assert.equal(M.dataIcon('data:image/png;base64,' + b64(64 * 1024)), 'data:image/png;base64,' + b64(64 * 1024), '正好 64KB 存');
    assert.equal(M.dataIcon('data:image/png;base64,' + b64(64 * 1024 + 1)), null, '超过 64KB 不存');
    // 不压缩的百分号编码 SVG：按解码后的字节算
    let svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>';
    assert.equal(M.dataIcon('data:image/svg+xml,' + encodeURIComponent(svg)), 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'));
    assert.equal(M.dataIcon('data:image/svg+xml;charset=utf-8,' + '%41'.repeat(64 * 1024)), 'data:image/svg+xml;base64,' + Buffer.alloc(64 * 1024, 0x41).toString('base64'), '编码后 192KB、解码后 64KB：存');
    assert.equal(M.dataIcon('data:image/svg+xml,' + '%41'.repeat(64 * 1024 + 1)), null, '解码后超过 64KB：不存');
    for (let t of ['image/jpeg', 'image/gif', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon', 'IMAGE/PNG'])
        assert.match(M.dataIcon('data:' + t + ';base64,AAAA'), /^data:image\/[\w.+-]+;base64,AAAA$/, t);
    for (let bad of ['data:image/bmp;base64,AAAA', 'data:image/tiff;base64,AAAA', 'data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,!!!', 'data:image/png;base64,', 'data:image/png', 'data:,x'])
        assert.equal(M.dataIcon(bad), null, bad);
});

test('内联图标经由首页：超过 64KB 的不存也不发请求，退到 /favicon.ico', async () => {
    let big = 'data:image/png;base64,' + Buffer.alloc(64 * 1024 + 10, 1).toString('base64');
    let f = routes({ 'https://a.com/': html('<head><link rel="icon" href="' + big + '"></head>'), 'https://a.com/favicon.ico': png() });
    let h = await M.fetchHome(net(f), 'a.com');
    assert.match(h.favicon, /^data:image\/png;base64,/);
    assert.ok(h.favicon.length < 1000, '用的是 /favicon.ico，不是那个大的');
    assert.deepEqual(f.calls, ['https://a.com/', 'https://a.com/favicon.ico']);
});

test('SVG 图标只能用 <img src> 显示（不执行脚本）：不得改成 inline <svg>、<object>、<iframe>、<embed> 或 innerHTML 嵌入', () => {
    // 抓取层的注释写明了这条约束
    assert.match(read('lib/sitemeta.mjs'), /不得改成 inline <svg>、<object>、<iframe>、<embed> 或 innerHTML 嵌入/);
    // 页面里用到 favicon 的地方：只有 mx.img({ src: meta.favicon }) 这一种显示方式
    let app = read('app.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    let lines = app.split('\n').filter(l => /favicon/.test(l));
    assert.ok(lines.length >= 1);
    assert.ok(lines.some(l => /mx\.img\(\{\s*src:\s*meta\.favicon\b/.test(l)), '用 <img src> 显示');
    for (let l of lines) assert.doesNotMatch(l, /innerHTML|outerHTML|insertAdjacentHTML|srcdoc|mx\.(object|iframe|embed|svg)\b|['"](object|iframe|embed)['"]|\.data\s*=|background(-image)?\s*:/i, l.trim());
    assert.equal((app.match(/favicon/g) || []).length, lines.reduce((n, l) => n + l.match(/favicon/g).length, 0));
});

// ---------- 5. 非 HTML 响应 ----------

test('标题页返回的不是 HTML（PDF、图片、没有 content-type）：立刻取消 body，记为无标题，算失败，下次照抓（不按 7 天缓存）', async () => {
    let bodies = {};
    let mk = (path, type) => () => {
        let st = bodies[path] = slowBody(1024 * 1024, '%PDF-1.7');
        return new Response(st.stream, { headers: type ? { 'content-type': type } : {} });
    };
    let f = routes({ 'https://a.com/doc.pdf': mk('pdf', 'application/pdf'), 'https://a.com/img': mk('img', 'image/png'), 'https://a.com/none': mk('none', null), 'https://a.com/xml': mk('xml', 'application/xml') });
    let urls = ['https://a.com/doc.pdf', 'https://a.com/img', 'https://a.com/none', 'https://a.com/xml'];
    let titles = { 'https://a.com/doc.pdf': { title: 'Old title', at: '2026-11-01T00:00:00.000Z' } };
    let r = await M.fetchTitles(net(f), urls, titles, NOW);
    assert.deepEqual(r, { ok: 0, failed: 4 });
    for (let [k, u] of [['pdf', urls[0]], ['img', urls[1]], ['none', urls[2]], ['xml', urls[3]]]) {
        assert.equal(bodies[k].cancelled, true, k + ' 的 body 被取消');
        assert.ok(bodies[k].sent <= 16 * 1024, k + ' 没读内容');
        assert.equal(titles[u].title, null, k + ' 记为无标题');
        assert.equal(titles[u].error.code, 'err_not_html');
        assert.equal(titles[u].failedAt, NOW);
    }
    assert.equal(titles[urls[0]].error.type, 'application/pdf');
    // 一小时后再跑：这几个照样在要抓的名单里（不是 7 天后）
    let next = M.pickTitles(urls, titles, 'a.com', { now: new Date('2026-11-29T09:00:00.000Z') });
    assert.deepEqual(next.sort(), [...urls].sort());
    assert.match(I.msg('zh', titles[urls[0]].error), /返回的不是网页（application\/pdf），记为无标题/);
});

// ---------- 6. 整轮预算 ----------

test('整轮预算默认 600 个请求、120 秒', () => {
    assert.equal(M.META_MAX_REQUESTS, 600);
    assert.equal(M.META_MAX_MS, 120000);
    let b = M.makeBudget();
    for (let i = 0; i < 600; i++) assert.equal(b.take(), true);
    assert.equal(b.take(), false);
    assert.equal(b.short, true);
    assert.equal(b.used, 600);
});

test('预算按请求数用完：不再派新请求，没轮到的标题一条不动（下次再抓）', async () => {
    let f = routes({});
    let page = async url => { await new Promise(r => setTimeout(r, 2)); return html('<title>' + new URL(url).pathname + '</title>'); };
    let urls = Array.from({ length: 20 }, (_, i) => 'https://a.com/p' + i);
    let g = async (url, init) => { f.calls.push(String(url)); return page(url, init); };
    let budget = M.makeBudget({ requests: 6 });
    let titles = {};
    let r = await M.fetchTitles({ fetch: g, lookup: LOOKUP, budget }, urls, titles, NOW);
    assert.equal(f.calls.length, 6);
    assert.deepEqual(r, { ok: 6, failed: 0, deferred: 14 });
    assert.equal(Object.keys(titles).length, 6, '没轮到的不记失败');
    assert.equal(budget.short, true);
    // 首页抓到了、图标没轮到：整个首页这次算没轮到（什么都不改），下次连图标一起重抓
    let one = M.makeBudget({ requests: 1 });
    let h = routes({ 'https://b.com/': html('<head><meta name="description" content="New"><link rel="icon" href="/i.png"></head>'), 'https://b.com/i.png': png() });
    let old = { description: 'Old', favicon: null, fetchedAt: '2026-11-20T08:00:00.000Z', error: null, failedAt: null };
    let s = { meta: { ...old }, titles: {} };
    let out = await M.refreshSiteMeta({ fetch: h, lookup: LOOKUP, budget: one }, s, 'b.com', null, NOW);
    assert.equal(out.home, 'deferred');
    assert.deepEqual(h.calls, ['https://b.com/']);
    assert.deepEqual(s.meta, old);
});

test('预算按时间到点：停止派新请求，已经在跑的等它跑完；时间只算门面信息那一段', async () => {
    let t = 0;
    let budget = M.makeBudget({ ms: 1000, clock: () => t });
    // 门面信息之外花掉的时间不算
    t = 50000;
    let started = [], finished = [];
    let f = async url => {
        started.push(String(url));
        t += 300;                       // 每个请求花 300ms（假时钟）
        await new Promise(r => setTimeout(r, 1));
        finished.push(String(url));
        return html('<title>x</title>');
    };
    let urls = Array.from({ length: 30 }, (_, i) => 'https://a.com/p' + i);
    let titles = {};
    let r = await budget.phase(() => M.fetchTitles({ fetch: f, lookup: LOOKUP, budget }, urls, titles, NOW));
    assert.ok(started.length >= 4 && started.length < 30, '派出去 ' + started.length + ' 个');
    assert.deepEqual(finished.sort(), started.sort(), '派出去的都跑完了');
    assert.equal(r.ok, started.length);
    assert.equal(r.deferred, 30 - started.length);
    assert.equal(budget.short, true);
    // 到点后下一段（下一个站）直接不派
    let n0 = started.length;
    let s = { meta: { description: 'Old', favicon: 'data:image/png;base64,AAAA', fetchedAt: null, error: null, failedAt: null }, titles: {} };
    let out = await budget.phase(() => M.refreshSiteMeta({ fetch: f, lookup: LOOKUP, budget }, s, 'b.com', { urls: ['https://b.com/x'], errors: [] }, NOW));
    assert.equal(started.length, n0, '一个新请求都没发');
    assert.equal(out.home, 'deferred');
    assert.deepEqual(s.meta, { description: 'Old', favicon: 'data:image/png;base64,AAAA', fetchedAt: null, error: null, failedAt: null }, '首页没轮到：什么都不改，下次照抓');
    assert.deepEqual(s.titles, {});
    assert.equal(out.titlesDeferred, 1);
});

test('一整轮拉取：预算用完时日志写“这次没抓完，下次继续”，没轮到的首页下次照抓；搜索数据和退出码不受影响', async () => {
    let d = makeDirs(); made.push(d.base);
    let lines = [];
    let base = makeDirs(); made.push(base.base);
    let full = await realRun({ fetchImpl: makeFetch(), lookup: LOOKUP, now: new Date(2026, 10, 26, 9), configDir: base.configDir, dataDir: base.dataDir });
    let r = await realRun({ fetchImpl: makeFetch(), lookup: LOOKUP, metaBudget: M.makeBudget({ requests: 3 }), now: new Date(2026, 10, 26, 9), configDir: d.configDir, dataDir: d.dataDir, log: s => lines.push(s) });
    assert.equal(r.failed, full.failed);
    assert.deepEqual(r.results, full.results);
    assert.ok(lines.includes('首页、图标和页面标题：这次没抓完，下次继续'), lines.join('\n'));
    let store = JSON.parse(readFileSync(join(d.dataDir, 'store.json'), 'utf8'));
    let deferred = Object.values(store.sites).filter(s => s.meta && !s.meta.fetchedAt);
    assert.ok(deferred.length >= 1, '有站的首页这次没轮到');
    for (let s of deferred) assert.equal(s.meta.error, null, '没轮到不算失败');
    // 同一天下午再跑（预算充足）：没轮到的那几个首页这次抓
    let lines2 = [];
    await realRun({ fetchImpl: makeFetch(), lookup: LOOKUP, now: new Date(2026, 10, 26, 15), configDir: d.configDir, dataDir: d.dataDir, log: s => lines2.push(s) });
    let store2 = JSON.parse(readFileSync(join(d.dataDir, 'store.json'), 'utf8'));
    for (let [k, s] of Object.entries(store2.sites)) if (s.meta) assert.ok(s.meta.fetchedAt, k + ' 的首页补抓了');
    assert.ok(!lines2.some(l => l.includes('这次没抓完')));
    assert.equal(I.t('en', 'log_meta_budget'), 'Home pages, icons and page titles: not all fetched this time, will continue next run');
});

// ---------- 7. 缓存上限 ----------

test('每站标题缓存最多 2000 条：按最近一次抓到的时间淘汰最旧的（从没抓到过的最先），sitemap 不完整时也执行', async () => {
    assert.equal(M.TITLE_CACHE_MAX, 2000);
    let titles = {};
    let at = i => new Date(Date.UTC(2026, 10, 20) + i * 1000).toISOString();
    for (let i = 0; i < 2003; i++) titles['https://a.com/p' + i] = { title: 'P' + i, at: at(i) };
    titles['https://a.com/never'] = { error: { code: 'err_network' }, failedAt: at(5000) };
    titles['https://a.com/old-first'] = { title: 'X', at: at(-1) };
    // 当前 sitemap 只有其中一部分而且这次抓得不完整（不清不在里面的），首页今天抓过（不发请求）
    let s = { meta: { description: null, favicon: null, fetchedAt: '2026-11-29T07:00:00.000Z', error: null, failedAt: null }, titles };
    let sm = { urls: ['https://a.com/p1', 'https://a.com/p2000'], error: null, errors: [{ code: 'err_timeout' }] };
    let f = async () => { throw new Error('不该发请求'); };
    await M.refreshSiteMeta({ fetch: f, lookup: LOOKUP }, s, 'a.com', sm, '2026-11-29T08:00:00.000Z');
    let keys = Object.keys(s.titles);
    assert.equal(keys.length, 2000);
    for (let gone of ['https://a.com/never', 'https://a.com/old-first', 'https://a.com/p0', 'https://a.com/p1', 'https://a.com/p2'])
        assert.ok(!(gone in s.titles), gone + ' 被淘汰');
    assert.ok('https://a.com/p3' in s.titles && 'https://a.com/p2002' in s.titles);
    // 没超过就不动
    let small = { 'https://a.com/a': { title: 'A', at: at(1) } };
    assert.equal(M.capTitles(small), 0);
    assert.deepEqual(Object.keys(small), ['https://a.com/a']);
});

test('简介、图标每站只留一份：重抓首页时新的覆盖旧的，不累积', async () => {
    let n = 0;
    let f = routes({ 'https://a.com/': () => html('<head><meta name="description" content="D' + (++n) + '"><link rel="icon" href="/i.png"></head>'), 'https://a.com/i.png': png() });
    let s = {};
    await M.refreshSiteMeta(net(f), s, 'a.com', null, '2026-11-28T08:00:00.000Z');
    await M.refreshSiteMeta(net(f), s, 'a.com', null, '2026-11-29T08:00:00.000Z');
    assert.deepEqual(Object.keys(s.meta).sort(), ['description', 'error', 'failedAt', 'favicon', 'fetchedAt']);
    assert.equal(s.meta.description, 'D2');
    assert.equal(typeof s.meta.favicon, 'string');
});
