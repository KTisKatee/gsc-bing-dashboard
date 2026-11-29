// 假的 API 响应。格式照官方文档造，数字是编的。
//
// 谷歌（出处）：
//   sites.list            https://developers.google.com/webmaster-tools/v1/sites/list
//                         { siteEntry: [{ siteUrl, permissionLevel }] }
//   searchanalytics.query https://developers.google.com/webmaster-tools/v1/searchanalytics/query
//                         { rows: [{ keys: [...], clicks, impressions, ctr, position }], responseAggregationType }
//   令牌                  https://developers.google.com/identity/protocols/oauth2/service-account#httprest
//                         { access_token, expires_in, token_type }
// Bing（出处，JSON response sample 一节）：
//   https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi.getusersites
//   https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi.getrankandtrafficstats
//   https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi.getquerystats
//   https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi.getpagestats
//   { d: [ { __type, ... , Date: "/Date(1316156400000-0700)/" } ] }
//   出错：ApiFault { ErrorCode, Message }
//   GetCrawlStats：字段照 2026-11-27 对真实接口的只读请求核对过（数字是编的）
// 谷歌收录：
//   sitemaps.list  https://developers.google.com/webmaster-tools/v1/sitemaps/list  { sitemap: [{ path, contents:[{submitted, indexed}] }] }
//   urlInspection  https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect
//                  { inspectionResult: { indexStatusResult: { verdict, coverageState, lastCrawlTime, pageFetchState } } }
//   dataState:'all' 时 searchanalytics 返回 metadata.firstIncompleteDate（2026-11-27 实测核对）

import { generateKeyPairSync } from 'node:crypto';
import dns from 'node:dns';
import { isIP } from 'node:net';

// 测试里绝不真查 DNS：漏注入 lookup 时直接报错（抓取层调用时才取 dns.promises.lookup，所以换掉就管用）
let noRealDns = host => { process.stderr.write('REALDNS ' + host + '\n'); throw new Error('测试里不该真查 DNS：' + host); };
dns.promises.lookup = async host => noRealDns(host);
dns.lookup = host => noRealDns(host);

// 假 DNS：默认每个主机都解析到一个公网地址；map 里按主机名覆盖（字符串或数组）。calls 记下查过哪些主机
export let PUBLIC_IP = '93.184.215.14';
export function fakeLookup(map = {}) {
    let f = async host => {
        f.calls.push(host);
        let a = map[host] ?? PUBLIC_IP;
        return [].concat(a).map(address => ({ address, family: isIP(address) }));
    };
    f.calls = [];
    return f;
}
export let LOOKUP = fakeLookup();
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export let FAKE_TOKEN = 'ya29.fake-access-token-for-tests-1234567890';
// 32 位十六进制，和真的 Bing Key 一个格式（setup 会检查格式）
export let FAKE_BING_KEY = 'fa4eb1a9c0ffee0123456789abcdef00';

let keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
export let PUBLIC_KEY = keys.publicKey;
export let SERVICE_ACCOUNT = {
    type: 'service_account',
    project_id: 'test-project',
    private_key_id: 'kid-123',
    private_key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    client_email: 'board@test-project.iam.gserviceaccount.com',
    token_uri: 'https://oauth2.googleapis.com/token'
};

export let GOOGLE_SITES = {
    siteEntry: [
        { siteUrl: 'sc-domain:example.net', permissionLevel: 'siteFullUser' },
        { siteUrl: 'https://example.net/', permissionLevel: 'siteFullUser' },
        { siteUrl: 'https://example.org/', permissionLevel: 'siteOwner' },
        { siteUrl: 'https://notmine.example/', permissionLevel: 'siteUnverifiedUser' }
    ]
};

export let BING_SITES = {
    d: [
        { __type: 'Site:#Microsoft.Bing.Webmaster.Api', AuthenticationCode: 'X', DnsVerificationCode: 'x', IsVerified: true, Url: 'https://example.net/' },
        { __type: 'Site:#Microsoft.Bing.Webmaster.Api', AuthenticationCode: 'Y', DnsVerificationCode: 'y', IsVerified: true, Url: 'https://example.com/' }
    ]
};

// 谷歌每日数据集：property → { date: [clicks, impressions, position] }
// 11-10 刻意没有行（那天 0 展示，谷歌不出行）
export function googleDataset() {
    let ds = { 'sc-domain:example.net': {}, 'https://example.org/': {} };
    for (let d = 1; d <= 24; d++) {
        if (d === 10) continue;
        let date = '2026-11-' + String(d).padStart(2, '0');
        ds['sc-domain:example.net'][date] = [d, d * 10, 5 + d / 10];
        ds['https://example.org/'][date] = [1, 20, 12];
    }
    return ds;
}

// Bing 时间戳：太平洋时间当天 0 点（-0800，11 月已是冬令时）
export function bingDate(date, offset = '-0800') {
    let sign = offset[0] === '-' ? -1 : 1;
    let mins = sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(3, 5)));
    let ms = Date.parse(date + 'T00:00:00Z') - mins * 60000;
    return '/Date(' + ms + offset + ')/';
}

export function bingDataset() {
    let daily = [];
    for (let d = 1; d <= 25; d++) {
        let date = '2026-11-' + String(d).padStart(2, '0');
        daily.push({ __type: 'RankAndTrafficStats:#Microsoft.Bing.Webmaster.Api', Clicks: d % 3, Impressions: d * 2, Date: bingDate(date) });
    }
    let q = (query, date, c, i, pos) => ({ __type: 'QueryStats:#Microsoft.Bing.Webmaster.Api', AvgClickPosition: pos, AvgImpressionPosition: pos, Clicks: c, Date: bingDate(date), Impressions: i, Query: query });
    return {
        'https://example.net/': {
            daily,
            crawl: bingCrawl(),
            queries: [q('hue game', '2026-11-16', 4, 40, 3), q('hue game', '2026-11-23', 6, 60, 2), q('color puzzle', '2026-11-23', 1, 100, 8), q('no rank', '2026-11-23', 0, 5, -1)],
            pages: [q('https://example.net/', '2026-11-23', 7, 120, 4)]
        },
        'https://example.com/': { daily: daily.slice(0, 20), queries: [], pages: [] }
    };
}

// 抓取统计：每天一行，已收录页数慢慢涨
export function bingCrawl(days = 26) {
    let out = [];
    for (let d = 1; d <= days; d++) {
        let date = '2026-11-' + String(d).padStart(2, '0');
        out.push({ __type: 'CrawlStats:#Microsoft.Bing.Webmaster.Api', AllOtherCodes: 0, BlockedByRobotsTxt: 0, Code2xx: d, Code301: 1, Code302: 0, Code4xx: 0, Code5xx: 0, ConnectionTimeout: 0, ContainsMalware: 0, CrawledPages: 2, CrawlErrors: 0, Date: bingDate(date, '+0000').replace('+0000', ''), DnsFailures: 0, InIndex: Math.floor(d / 10), InLinks: 0 });
    }
    return out;
}

// 1 × 1 的 PNG（站点图标用）
export let PNG_1PX = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

function json(status, body) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// 假 fetch：按网址分发。opts 可以让某一家整体失败、换数据集。
// 返回的函数上挂 calls，记录每次请求（测试检查有没有带上密钥等）
export function makeFetch(opts = {}) {
    let gds = opts.googleDataset || googleDataset();
    let bds = opts.bingDataset || bingDataset();
    let calls = [];
    let f = async (url, init = {}) => {
        let u = new URL(url);
        calls.push({ url: String(url), init });
        if (u.host === 'oauth2.googleapis.com') {
            if (opts.googleTokenFail) return json(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
            return json(200, { access_token: FAKE_TOKEN, expires_in: 3599, token_type: 'Bearer' });
        }
        if (u.host === 'www.googleapis.com') {
            if (opts.googleDown) throw new TypeError('fetch failed');
            if (init.headers?.authorization !== 'Bearer ' + FAKE_TOKEN) return json(401, { error: { code: 401, message: 'Request had invalid authentication credentials.', status: 'UNAUTHENTICATED' } });
            if (u.pathname === '/webmasters/v3/sites') return json(200, opts.googleSites || GOOGLE_SITES);
            let m = /^\/webmasters\/v3\/sites\/(.+)\/searchAnalytics\/query$/.exec(u.pathname);
            if (m) {
                let prop = decodeURIComponent(m[1]);
                if (opts.googleForbidden?.includes(prop)) return json(403, { error: { code: 403, message: "User does not have sufficient permission for site '" + prop + "'.", status: 'PERMISSION_DENIED' } });
                let body = JSON.parse(init.body);
                if (opts.googleQueryFail?.(prop, body)) return json(500, { error: { code: 500, message: 'Backend Error' } });
                let days = gds[prop] || {};
                let rows = [];
                for (let [date, [c, i, p]] of Object.entries(days).sort()) {
                    if (date < body.startDate || date > body.endDate) continue;
                    if (body.dimensions.length === 1) rows.push({ keys: [date], clicks: c, impressions: i, ctr: c / i, position: p });
                    else if (body.dimensions[1] === 'query') {
                        rows.push({ keys: [date, 'hue puzzle'], clicks: c, impressions: i - 5, ctr: 0, position: p });
                        rows.push({ keys: [date, 'daily color game'], clicks: 0, impressions: 5, ctr: 0, position: 20 });
                        if (date >= '2026-11-20') rows.push({ keys: [date, 'new word ' + (date >= '2026-11-22' ? 'b' : 'a')], clicks: 0, impressions: 2, ctr: 0, position: 30 });
                    } else if (body.dimensions[1] === 'country') {
                        rows.push({ keys: [date, 'usa'], clicks: c, impressions: i - 3, ctr: 0, position: p });
                        rows.push({ keys: [date, 'swe'], clicks: 0, impressions: 3, ctr: 0, position: 9 });
                    } else if (body.dimensions[1] === 'device') {
                        rows.push({ keys: [date, 'MOBILE'], clicks: c, impressions: i, ctr: 0, position: p });
                    } else rows.push({ keys: [date, 'https://example.net/'], clicks: c, impressions: i, ctr: 0, position: p });
                }
                rows = rows.slice(body.startRow || 0, (body.startRow || 0) + body.rowLimit);
                let out = { responseAggregationType: 'byProperty' };
                if (rows.length) out.rows = rows;
                let fid = 'firstIncompleteDate' in opts ? opts.firstIncompleteDate : '2026-11-25';
                if (body.dataState === 'all' && body.dimensions[0] === 'date' && fid) out.metadata = { firstIncompleteDate: fid };
                return json(200, out);
            }
            let sm = /^\/webmasters\/v3\/sites\/(.+)\/sitemaps$/.exec(u.pathname);
            if (sm) {
                let prop = decodeURIComponent(sm[1]);
                let paths = (opts.googleSitemaps || {})[prop] ?? ['https://' + prop.replace(/^sc-domain:/, '').replace(/^https:\/\//, '').replace(/\/$/, '') + '/sitemap.xml'];
                return json(200, paths.length ? { sitemap: paths.map(path => ({ path, isSitemapsIndex: false, contents: [{ type: 'web', submitted: '3', indexed: '0' }] })) } : {});
            }
            return json(404, { error: { code: 404, message: 'Not Found' } });
        }
        if (u.host === 'searchconsole.googleapis.com' && u.pathname === '/v1/urlInspection/index:inspect') {
            if (init.headers?.authorization !== 'Bearer ' + FAKE_TOKEN) return json(401, { error: { code: 401, message: 'UNAUTHENTICATED' } });
            let body = JSON.parse(init.body);
            if (opts.inspectQuotaAfter != null && calls.filter(c => c.url.includes('urlInspection')).length > opts.inspectQuotaAfter)
                return json(429, { error: { code: 429, message: 'Quota exceeded for quota metric', status: 'RESOURCE_EXHAUSTED' } });
            let indexed = !/not-indexed/.test(body.inspectionUrl);
            return json(200, { inspectionResult: { inspectionResultLink: 'https://search.google.com/x', indexStatusResult: indexed
                ? { verdict: 'PASS', coverageState: 'Submitted and indexed', robotsTxtState: 'ALLOWED', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: '2026-11-20T13:04:33Z', pageFetchState: 'SUCCESSFUL', crawledAs: 'MOBILE' }
                : { verdict: 'NEUTRAL', coverageState: 'Discovered - currently not indexed', robotsTxtState: 'ALLOWED', indexingState: 'INDEXING_ALLOWED', pageFetchState: 'PAGE_FETCH_STATE_UNSPECIFIED' } } });
        }
        if (/^(www\.)?example\.(net|org|com)$/.test(u.host) && /sitemap/.test(u.pathname)) {
            if (opts.sitemapDown) throw new TypeError('fetch failed');
            if (opts.sitemapFail?.includes(String(url))) return new Response('<html>Server Error</html>', { status: 500 });
            let xml = (opts.sitemapXml || {})[String(url)];
            if (xml == null) {
                let base = 'https://' + u.host;
                xml = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                    + ['/', '/about', '/not-indexed'].map(p => '<url><loc>' + base + p + '</loc></url>').join('') + '</urlset>';
            }
            return new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } });
        }
        // 站点自己的网页：首页（简介 + 图标链接）、图标、其余页面（<title>）。opts.sitePages 按完整网址覆盖（字符串当 HTML，函数自己回 Response）
        if (/^(www\.)?example\.(net|org|com)$/.test(u.host)) {
            if (opts.siteDown) throw new TypeError('fetch failed');
            let custom = (opts.sitePages || {})[String(url)];
            if (typeof custom === 'function') return custom(url, init);
            if (typeof custom === 'string') return new Response(custom, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
            if (u.pathname === '/icon.png') return new Response(PNG_1PX, { status: 200, headers: { 'content-type': 'image/png' } });
            if (u.pathname === '/favicon.ico') return new Response('<html>Not found</html>', { status: 404 });
            let head = u.pathname === '/'
                ? '<title>' + u.host + ' home</title><meta name="description" content="Demo site ' + u.host + '"><link rel="icon" href="/icon.png">'
                : '<title>' + u.host + ' ' + u.pathname + '</title>';
            return new Response('<!doctype html><html><head>' + head + '</head><body></body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        if (u.host === 'ssl.bing.com') {
            if (opts.bingDown) return json(500, { ErrorCode: 0, Message: 'InternalError apikey=' + u.searchParams.get('apikey') });
            if (u.searchParams.get('apikey') !== FAKE_BING_KEY) return json(400, { ErrorCode: 3, Message: 'InvalidApiKey' });
            let method = u.pathname.split('/').pop();
            if (method === 'GetUserSites') return json(200, opts.bingSites || BING_SITES);
            let site = bds[u.searchParams.get('siteUrl')];
            if (!site) return json(400, { ErrorCode: 7, Message: 'NotAuthorized' });
            if (method === 'GetRankAndTrafficStats') return json(200, { d: site.daily });
            if (method === 'GetQueryStats') return json(200, { d: site.queries });
            if (method === 'GetPageStats') return json(200, { d: site.pages });
            if (method === 'GetCrawlStats') return json(200, { d: site.crawl || [] });
            return json(404, { ErrorCode: 1, Message: 'UnknownMethod' });
        }
        throw new Error('测试里不该请求这个网址：' + url);
    };
    f.calls = calls;
    return f;
}

// 临时配置目录（放假密钥）+ 数据目录。测试结束由调用方 trash 掉
export function makeDirs({ google = true, bing = true, root } = {}) {
    let base = root || mkdtempSync(join(tmpdir(), 'search-board-test-'));
    let configDir = join(base, 'config'), dataDir = join(base, 'data');
    mkdirSync(configDir, { recursive: true });
    if (google) writeFileSync(join(configDir, 'google-sa.json'), JSON.stringify(SERVICE_ACCOUNT));
    if (bing) writeFileSync(join(configDir, 'bing-apikey.txt'), FAKE_BING_KEY + '\n');
    return { base, configDir, dataDir };
}

// 收尾：只挪自己 mktemp 出来的目录进废纸篓（不用 rm）
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { basename } from 'node:path';
export function cleanup(base) {
    if (!base || !basename(base).startsWith('search-board-test-')) throw new Error('拒绝清理非测试目录：' + base);
    let real = realpathSync(base), tmp = realpathSync(tmpdir());
    if (!real.startsWith(tmp + '/')) throw new Error('拒绝清理临时目录以外的路径：' + real);
    execFileSync('/usr/bin/trash', [real]);
}
