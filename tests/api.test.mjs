import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify } from 'node:crypto';
import * as bing from '../lib/bing.mjs';
import * as google from '../lib/google.mjs';
import { siteKey, pairSites } from '../lib/sites.mjs';
import { redact, registerSecret, requestJson } from '../lib/http.mjs';
import { makeFetch, SERVICE_ACCOUNT, PUBLIC_KEY, FAKE_TOKEN, FAKE_BING_KEY, bingDate } from './fixtures.mjs';

// ---------- Bing 日期 ----------

test('parseBingDate：官方样例 /Date(1316156400000-0700)/ 是 2011-09-16', () => {
    assert.equal(bing.parseBingDate('/Date(1316156400000-0700)/'), '2011-09-16');
});

test('parseBingDate：按后缀时区换算日历日，UTC 已经是第二天也不跑偏', () => {
    // 2026-11-24 00:00 太平洋时间 = 2026-11-24T08:00Z
    assert.equal(bing.parseBingDate('/Date(' + Date.parse('2026-11-24T08:00:00Z') + '-0800)/'), '2026-11-24');
    // 2026-11-24 23:30 太平洋时间 = 2026-11-25T07:30Z，日历日仍是 24 号
    assert.equal(bing.parseBingDate('/Date(' + Date.parse('2026-11-25T07:30:00Z') + '-0800)/'), '2026-11-24');
    // 东八区 00:30 = 前一天 16:30Z，日历日是当天
    assert.equal(bing.parseBingDate('/Date(' + Date.parse('2026-11-23T16:30:00Z') + '+0800)/'), '2026-11-24');
    // 没有时区后缀按 UTC
    assert.equal(bing.parseBingDate('/Date(' + Date.parse('2026-11-24T23:59:00Z') + ')/'), '2026-11-24');
    assert.equal(bing.parseBingDate(bingDate('2026-03-08')), '2026-03-08');
});

test('parseBingDate：不认识的格式返回 null，不乱猜', () => {
    for (let s of ['2026-11-24', '/Date()/', null, undefined, '', '/Date(abc)/']) assert.equal(bing.parseBingDate(s), null);
});

test('Bing 每日流量和按周搜索词：日期换算、排名 -1 记为空', async () => {
    let f = makeFetch();
    let daily = await bing.dailyStats(f, FAKE_BING_KEY, 'https://example.net/');
    assert.equal(daily.length, 25);
    assert.deepEqual(daily[0], ['2026-11-01', 1, 2, null]);
    let q = await bing.queryStats(f, FAKE_BING_KEY, 'https://example.net/');
    assert.deepEqual(Object.keys(q).sort(), ['2026-11-16', '2026-11-23']);
    let noRank = q['2026-11-23'].find(r => r[0] === 'no rank');
    assert.equal(noRank[3], null);
    assert.ok(f.calls.every(c => c.url.startsWith('https://ssl.bing.com/webmaster/api.svc/json/')));
});

test('Bing 出错：错误信息里写原因、不带 API Key', async () => {
    registerSecret(FAKE_BING_KEY);
    let f = makeFetch({ bingDown: true });
    await assert.rejects(bing.listSites(f, FAKE_BING_KEY), e => {
        assert.match(e.message, /HTTP 500/);
        assert.match(e.message, /InternalError/);
        assert.ok(!e.message.includes(FAKE_BING_KEY));
        return true;
    });
    await assert.rejects(bing.listSites(makeFetch(), 'wrong-key-123'), /InvalidApiKey/);
});

// ---------- 谷歌 ----------

test('谷歌 JWT：RS256 签名能用公钥验过，声明字段正确', () => {
    let jwt = google.signJwt(SERVICE_ACCOUNT, 1_800_000_000);
    let [h, p, s] = jwt.split('.');
    let header = JSON.parse(Buffer.from(h, 'base64url'));
    let claims = JSON.parse(Buffer.from(p, 'base64url'));
    assert.deepEqual(header, { alg: 'RS256', typ: 'JWT', kid: 'kid-123' });
    assert.equal(claims.iss, SERVICE_ACCOUNT.client_email);
    assert.equal(claims.scope, 'https://www.googleapis.com/auth/webmasters.readonly');
    assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
    assert.equal(claims.exp - claims.iat, 3600);
    let v = createVerify('RSA-SHA256');
    v.update(h + '.' + p);
    assert.ok(v.verify(PUBLIC_KEY, Buffer.from(s, 'base64url')));
});

test('谷歌令牌：用 jwt-bearer 换 token，失败给出谷歌的原因', async () => {
    let f = makeFetch();
    let tok = await google.getAccessToken(f, SERVICE_ACCOUNT, 1_800_000_000);
    assert.equal(tok, FAKE_TOKEN);
    let body = new URLSearchParams(f.calls[0].init.body);
    assert.equal(body.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    assert.equal(body.get('assertion').split('.').length, 3);
    await assert.rejects(google.getAccessToken(makeFetch({ googleTokenFail: true }), SERVICE_ACCOUNT, 1), /invalid_grant/);
});

test('谷歌站点列表：去掉未验证的资源', async () => {
    let sites = await google.listSites(makeFetch(), FAKE_TOKEN);
    assert.deepEqual(sites.map(s => s.url), ['sc-domain:example.net', 'https://example.net/', 'https://example.org/']);
});

test('谷歌查询：满 25000 行会翻页，直到不满一页', async () => {
    let pages = 0;
    let f = async (url, init) => {
        let body = JSON.parse(init.body);
        pages++;
        let n = body.startRow === 0 ? google.ROW_LIMIT : 3;
        let rows = Array.from({ length: n }, (_, i) => ({ keys: ['2026-11-01', 'q' + (body.startRow + i)], clicks: 1, impressions: 1, position: 1 }));
        return new Response(JSON.stringify({ rows }), { status: 200 });
    };
    let rows = await google.query(f, FAKE_TOKEN, 'sc-domain:x.com', { startDate: '2026-11-01', endDate: '2026-11-01', dimensions: ['date', 'query'] });
    assert.equal(pages, 2);
    assert.equal(rows.length, google.ROW_LIMIT + 3);
});

test('谷歌查询：网址里属性要编码（sc-domain: 带冒号）', async () => {
    let f = makeFetch();
    await google.dailyStats(f, FAKE_TOKEN, 'sc-domain:example.net', '2026-11-01', '2026-11-02');
    assert.ok(f.calls[0].url.endsWith('/sites/sc-domain%3Aexample.net/searchAnalytics/query'));
});

// ---------- 站点配对 ----------

test('siteKey：各种写法归到同一个域名', () => {
    assert.equal(siteKey('sc-domain:Example.NET'), 'example.net');
    assert.equal(siteKey('https://example.net/'), 'example.net');
    assert.equal(siteKey('https://www.example.net/games/'), 'example.net');
    assert.equal(siteKey('http://example.org'), 'example.org');
    assert.equal(siteKey(''), null);
});

test('pairSites：两边配对，只有一边的也列出，网域资源优先', () => {
    let pairs = pairSites(
        ['https://example.net/', 'sc-domain:example.net', 'https://example.org/'],
        ['https://example.net/', 'https://example.com/'],
        []
    );
    assert.deepEqual(pairs, [
        { key: 'example.com', google: null, bing: 'https://example.com/' },
        { key: 'example.net', google: 'sc-domain:example.net', bing: 'https://example.net/' },
        { key: 'example.org', google: 'https://example.org/', bing: null }
    ]);
});

test('pairSites：一边列表拿不到（null）时，以前存过的站不消失', () => {
    let pairs = pairSites(null, ['https://example.com/'], ['example.org']);
    assert.deepEqual(pairs.map(p => p.key), ['example.com', 'example.org']);
    assert.equal(pairs[1].google, null);
});

// ---------- 脱敏 ----------

test('redact：抹掉 apikey 参数、Bearer 令牌、私钥、登记过的密钥', () => {
    registerSecret('supersecretvalue99');
    let s = redact('GET https://ssl.bing.com/x?siteUrl=a&apikey=abc123 Bearer ya29.xyz supersecretvalue99 -----BEGIN PRIVATE KEY-----\nAAA\n-----END PRIVATE KEY-----');
    assert.ok(!s.includes('abc123'));
    assert.ok(!s.includes('ya29.xyz'));
    assert.ok(!s.includes('supersecretvalue99'));
    assert.ok(!s.includes('AAA'));
});

test('requestJson：网络错误、非 JSON 都变成中文原因', async () => {
    let step = { code: 'step_bing_sites' };
    await assert.rejects(requestJson(async () => { throw new TypeError('fetch failed'); }, 'https://x', {}, step), /Bing 读取站点列表失败，网络错误/);
    await assert.rejects(requestJson(async () => new Response('<html>', { status: 200 }), 'https://x', {}, step), /不是 JSON/);
});

// ---------- 收录相关接口 ----------

import { parseSitemap, pickToCheck, dueRank, mergeWithPrevious, pool } from '../lib/sitemap.mjs';

test('Bing 抓取统计：按天存已收录页数等字段；日期不带时区后缀按 UTC', async () => {
    let c = await bing.crawlStats(makeFetch(), FAKE_BING_KEY, 'https://example.net/');
    assert.equal(Object.keys(c).length, 26);
    assert.deepEqual(c['2026-11-26'].slice(0, 3), [2, 2, 0]);
    assert.equal(bing.CRAWL_FIELDS[0], 'InIndex');
    // 真实样例里的 /Date(1795046400000)/ 是 2026-11-19
    assert.equal(bing.parseBingDate('/Date(1795046400000)/'), '2026-11-19');
});

test('谷歌每日汇总：用 dataState all 拿 firstIncompleteDate，丢掉没统计完的日子', async () => {
    let f = async (url, init) => new Response(JSON.stringify({
        rows: ['2026-11-24', '2026-11-25', '2026-11-26'].map(d => ({ keys: [d], clicks: 1, impressions: 2, position: 3 })),
        metadata: { firstIncompleteDate: '2026-11-26' }
    }), { status: 200 });
    let r = await google.dailyStats(f, FAKE_TOKEN, 'sc-domain:x.com', '2026-11-20', '2026-11-27');
    assert.equal(r.confirmedThrough, '2026-11-25');
    assert.deepEqual(r.rows.map(x => x[0]), ['2026-11-24', '2026-11-25']);
    let sent = [];
    await google.dailyStats(async (u, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); }, FAKE_TOKEN, 'sc-domain:x.com', '2026-11-20', '2026-11-27');
    assert.equal(sent[0].dataState, 'all');
});

test('谷歌网址检查：取 verdict、coverageState、lastCrawlTime；返回缺字段算失败', async () => {
    let r = await google.inspectUrl(makeFetch(), FAKE_TOKEN, 'sc-domain:example.net', 'https://example.net/');
    assert.deepEqual(r, { verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-11-20T13:04:33Z', pageFetchState: 'SUCCESSFUL' });
    await assert.rejects(google.inspectUrl(async () => new Response('{"inspectionResult":{}}', { status: 200 }), FAKE_TOKEN, 's', 'u'), /没有 indexStatusResult/);
    let paths = await google.listSitemaps(makeFetch(), FAKE_TOKEN, 'sc-domain:example.net');
    assert.deepEqual(paths, ['https://example.net/sitemap.xml']);
});

test('parseSitemap：urlset / sitemapindex / 带命名空间前缀 / 实体转义；认不出来报错', () => {
    assert.deepEqual(parseSitemap('<urlset><url><loc> https://a.com/x?a=1&amp;b=2 </loc></url></urlset>'), { kind: 'urlset', locs: ['https://a.com/x?a=1&b=2'] });
    assert.deepEqual(parseSitemap('<sitemapindex xmlns="x"><sitemap><loc>https://a.com/s1.xml</loc></sitemap></sitemapindex>'), { kind: 'index', locs: ['https://a.com/s1.xml'] });
    assert.deepEqual(parseSitemap('<ns:urlset xmlns:ns="x"><ns:url><ns:loc>https://a.com/</ns:loc></ns:url></ns:urlset>').locs, ['https://a.com/']);
    assert.throws(() => parseSitemap('<html>404</html>'), /格式不认识/);
});

test('pickToCheck：没查过的先查；谷歌未收录隔 1 天、已收录隔 7 天；上次失败的照查；上限保留', () => {
    let now = new Date(2026, 10, 27, 9, 30);
    let at = d => new Date(2026, 10, d, 15, 30).toISOString(); // 本地某天 15:30
    let res = {
        pass1: { verdict: 'PASS', checkedAt: at(26) },        // 已收录，昨天查过 → 不查
        pass7: { verdict: 'PASS', checkedAt: at(20) },        // 已收录，7 天前 → 查
        no0: { verdict: 'NEUTRAL', checkedAt: new Date(2026, 10, 27, 8).toISOString() }, // 未收录，今天查过 → 不查
        no1: { verdict: 'NEUTRAL', checkedAt: at(26) },       // 未收录，昨天下午查过（不到 24 小时）→ 按日历日算，查
        failed: { verdict: 'PASS', checkedAt: at(26), error: '限流', failedAt: at(27) }, // 上次失败 → 查
        failNever: { error: '超时', failedAt: at(26) }        // 从没查到过结论、上次失败 → 查
    };
    let urls = ['pass1', 'pass7', 'no0', 'no1', 'failed', 'new1', 'failNever', 'new2'];
    assert.deepEqual(pickToCheck(urls, res, { now }), ['new1', 'new2', 'failNever', 'failed', 'pass7', 'no1']);
    assert.deepEqual(pickToCheck(urls, res, { now, limit: 3 }), ['new1', 'new2', 'failNever']);
    // 6 天前查过的已收录还不到期
    assert.equal(dueRank({ verdict: 'PASS', checkedAt: at(21) }, now), null);
});

test('mergeWithPrevious：一份子 sitemap 抓失败时，把它上次的网址并回来；旧数据没有 parts 就整份上次列表并回来', () => {
    let prev = { urls: ['a1', 'a2', 'b1', 'b2'], parts: { 'https://x/a.xml': { from: 'https://x/i.xml', urls: ['a1', 'a2'] }, 'https://x/b.xml': { from: 'https://x/i.xml', urls: ['b1', 'b2'] } } };
    let fresh = { urls: ['a1', 'a3'], parts: { 'https://x/a.xml': { from: 'https://x/i.xml', urls: ['a1', 'a3'] } }, failed: [{ path: 'https://x/b.xml', top: 'https://x/i.xml' }] };
    let m = mergeWithPrevious(fresh, prev);
    assert.deepEqual(m.urls, ['a1', 'a3', 'b1', 'b2']); // a2 是从抓成功那份里真没了
    assert.deepEqual(Object.keys(m.parts).sort(), ['https://x/a.xml', 'https://x/b.xml']);
    assert.deepEqual(mergeWithPrevious(fresh, { urls: ['a2', 'zz'] }).urls, ['a1', 'a3', 'a2', 'zz']);
    // 顶层本身失败：并回所有属于它的叶子
    let top = { urls: [], parts: {}, failed: [{ path: 'https://x/i.xml', top: 'https://x/i.xml' }] };
    assert.deepEqual(mergeWithPrevious(top, prev).urls, ['a1', 'a2', 'b1', 'b2']);
    // 都成功：原样
    assert.deepEqual(mergeWithPrevious({ urls: ['q'], parts: {}, failed: [] }, prev).urls, ['q']);
});

test('pool：并发上限生效；任务返回 false 后不再派新任务', async () => {
    let running = 0, peak = 0, done = [];
    await pool([1, 2, 3, 4, 5, 6, 7, 8], 3, async n => {
        running++; peak = Math.max(peak, running);
        await new Promise(r => setTimeout(r, 2));
        running--; done.push(n);
        return n === 2 ? false : undefined;
    });
    assert.ok(peak <= 3);
    assert.ok(done.length < 8);
});
