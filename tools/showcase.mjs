// README 截图用的演示数据（node tools/demo-data.mjs --showcase）：三个站、两家都接入且都正常，
// 60 天左右有起伏的每日数据（周末低、慢慢涨、偶尔一个小峰），像样的搜索词、页面、国家、设备和收录。
// 全是编的，不联网：这里造一个假的 fetch，按网址回谷歌 / Bing 接口格式的数据，再交给真正的 run() 走一遍。
// 日期都相对“今天”往回排，打开页面不会因为过期整条标红；随机数用固定种子，同一天生成几次结果都一样。
import { createRequire } from 'node:module';

let calc = createRequire(import.meta.url)('../calc.js');

export let SHOWCASE_DAYS = 60;
export let SHOWCASE_TOKEN = 'showcase-access-token';

// ---------- 固定种子的随机数 ----------

function seedOf(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
}

// mulberry32
function rng(seed) {
    let a = seedOf(seed);
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

let around = (r, spread) => 1 + (r() * 2 - 1) * spread;

// 把 total 按权重分成整数，合计正好等于 total（最大余数法）
function alloc(total, weights) {
    let sum = weights.reduce((a, b) => a + b, 0) || 1;
    let raw = weights.map(w => total * w / sum);
    let out = raw.map(Math.floor);
    let left = total - out.reduce((a, b) => a + b, 0);
    raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, left).forEach(([, i]) => out[i]++);
    return out;
}

// 点击率随排名下降（大致是公开的 CTR 曲线的形状）
let ctrAt = pos => Math.min(0.3, 0.3 / Math.pow(Math.max(1, pos), 1.05));

let round1 = x => Math.round(x * 10) / 10;

// ---------- 三个站 ----------
// impr：谷歌每日展示从 start 慢慢涨到 end；weekend：周六日的系数；bingRatio：Bing 展示约是谷歌的几分之一
// bingNew：刚在 Bing 接入的新站：接入正常、每天都有确认的行，但展示、点击全是 0，还没有词报，收录 0 页
// spike：第几天（从最早一天数）有个小峰、峰高几倍
// pages / queries：[键, 权重, 平均排名]；index：sitemap 里的网址，not 是谷歌还没收录的
export let SITES = [
    {
        key: 'example.com', google: 'sc-domain:example.com', bing: 'https://example.com/',
        impr: [820, 1650], pos: [10.2, 8.1], weekend: [0.74, 0.7], bingRatio: 0.24, spike: [41, 1.55], bingIndex: [9, 11],
        devices: [['DESKTOP', 0.6], ['MOBILE', 0.36], ['TABLET', 0.04]],
        countries: [['usa', 30], ['ind', 14], ['gbr', 8], ['deu', 6], ['can', 5], ['bra', 5], ['phl', 4], ['fra', 4], ['aus', 3], ['idn', 3], ['mex', 2], ['tur', 2]],
        queries: [
            ['compress image', 18, 7.4], ['image compressor', 14, 6.1], ['compress jpg', 11, 5.2], ['reduce image size', 9, 9.8],
            ['compress png', 8, 6.6], ['compress image to 100kb', 6, 4.3], ['resize image online', 6, 14.5], ['jpg to webp', 5, 11.2],
            ['compress photo for email', 4, 8.7], ['image size reducer', 4, 12.3], ['convert png to jpg', 3, 17.9],
            ['compress image without losing quality', 3, 9.1], ['bulk image compressor', 2, 6.8], ['webp converter', 2, 19.4], ['shrink image file size', 2, 10.6]
        ],
        pages: [
            ['/', 34, 7.9], ['/compress-jpg', 17, 5.8], ['/compress-png', 11, 6.4], ['/resize-image', 9, 13.6], ['/jpg-to-webp', 7, 10.8],
            ['/png-to-jpg', 5, 16.2], ['/bulk-compress', 4, 7.1], ['/blog/how-to-reduce-image-size', 6, 11.7], ['/blog/webp-vs-jpg', 4, 15.3],
            ['/blog/compress-images-for-email', 3, 21.5]
        ],
        index: { urls: ['/', '/compress-jpg', '/compress-png', '/resize-image', '/jpg-to-webp', '/png-to-jpg', '/bulk-compress', '/blog/how-to-reduce-image-size', '/blog/webp-vs-jpg', '/blog/compress-images-for-email', '/about', '/privacy'], not: { '/blog/compress-images-for-email': 'Discovered - currently not indexed' } }
    },
    {
        key: 'example.net', google: 'https://example.net/', bing: 'https://example.net/',
        impr: [460, 880], pos: [14.6, 12.2], weekend: [1.12, 1.08], bingRatio: 0.31, spike: [23, 1.7], bingIndex: [7, 8],
        devices: [['MOBILE', 0.62], ['DESKTOP', 0.33], ['TABLET', 0.05]],
        countries: [['usa', 34], ['gbr', 10], ['can', 8], ['aus', 6], ['ind', 6], ['phl', 4], ['deu', 3], ['nzl', 2], ['irl', 2], ['zaf', 2], ['swe', 1]],
        queries: [
            ['daily word puzzle', 16, 9.3], ['word puzzle game', 12, 13.8], ['daily word game', 10, 8.2], ['word game online', 8, 18.4],
            ['five letter word game', 7, 15.1], ['word puzzle unlimited', 6, 6.9], ['free word puzzle', 5, 16.7], ['word guessing game', 5, 21.2],
            ['puzzle of the day', 4, 24.6], ['word ladder game', 3, 7.7], ['anagram game', 3, 19.8], ['word puzzle archive', 2, 5.4]
        ],
        pages: [
            ['/', 48, 11.4], ['/unlimited', 16, 8.3], ['/archive', 9, 6.9], ['/word-ladder', 8, 9.6], ['/anagram', 7, 18.1], ['/how-to-play', 6, 15.4]
        ],
        index: { urls: ['/', '/archive', '/unlimited', '/how-to-play', '/word-ladder', '/anagram', '/stats', '/about', '/privacy'], not: { '/stats': 'Crawled - currently not indexed' } }
    },
    {
        key: 'example.org', google: 'sc-domain:example.org', bing: 'https://example.org/',
        impr: [210, 450], pos: [23.5, 16.8], weekend: [0.62, 0.58], bingRatio: 0, bingNew: true, spike: [52, 1.45], bingIndex: [0, 0],
        devices: [['DESKTOP', 0.81], ['MOBILE', 0.17], ['TABLET', 0.02]],
        countries: [['usa', 24], ['ind', 18], ['deu', 7], ['gbr', 6], ['bra', 5], ['fra', 4], ['pol', 3], ['nld', 3], ['can', 3], ['vnm', 2]],
        queries: [
            ['json formatter', 20, 18.2], ['json viewer online', 12, 14.6], ['format json', 10, 21.3], ['json validator', 9, 16.4],
            ['pretty print json', 7, 12.9], ['json to csv', 6, 9.8], ['json beautifier', 5, 24.7], ['yaml to json', 4, 11.5], ['json diff', 3, 27.2]
        ],
        pages: [
            ['/', 46, 18.7], ['/json-validator', 16, 15.8], ['/json-to-csv', 13, 9.9], ['/yaml-to-json', 10, 11.8], ['/json-diff', 6, 26.4]
        ],
        index: { urls: ['/', '/json-validator', '/json-to-csv', '/yaml-to-json', '/json-diff', '/json-minify', '/about'], not: { '/json-diff': 'Discovered - currently not indexed', '/json-minify': 'Discovered - currently not indexed' } }
    }
];

// 首页简介、站点图标（SVG）、每页标题：首页和页面按普通网页回，fetch.mjs 抓简介、图标和 <title> 的那一步照常走一遍
let SITE_FACE = {
    'example.com': {
        desc: 'Compress and resize images in the browser. Free, no upload needed.',
        icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1f6feb"/><path d="M7 23l6-8 4 5 3-3 5 6z" fill="#fff"/><circle cx="21" cy="11" r="3" fill="#ffd166"/></svg>',
        titles: { '/': 'Image Compressor: shrink JPG, PNG and WebP online', '/compress-jpg': 'Compress JPG online', '/compress-png': 'Compress PNG online', '/resize-image': 'Resize an image', '/jpg-to-webp': 'Convert JPG to WebP', '/png-to-jpg': 'Convert PNG to JPG', '/bulk-compress': 'Compress many images at once', '/blog/how-to-reduce-image-size': 'How to reduce image size', '/blog/webp-vs-jpg': 'WebP vs JPG: which to use', '/blog/compress-images-for-email': 'Compress images for email', '/about': 'About', '/privacy': 'Privacy' }
    },
    'example.net': {
        desc: 'A new word puzzle every day, plus unlimited practice rounds.',
        icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#7c3aed"/><rect x="6" y="6" width="9" height="9" rx="2" fill="#fff"/><rect x="17" y="6" width="9" height="9" rx="2" fill="#c4b5fd"/><rect x="6" y="17" width="9" height="9" rx="2" fill="#c4b5fd"/><rect x="17" y="17" width="9" height="9" rx="2" fill="#fff"/></svg>',
        titles: { '/': 'Daily Word Puzzle', '/archive': 'Puzzle archive', '/unlimited': 'Unlimited word puzzles', '/how-to-play': 'How to play', '/word-ladder': 'Word ladder', '/anagram': 'Anagram game', '/stats': 'Your stats', '/about': 'About', '/privacy': 'Privacy' }
    },
    'example.org': {
        desc: 'Format, validate and convert JSON right in your browser.',
        icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#0f9d76"/><path d="M13 8c-3 0-3 2-3 4s-1 4-3 4c2 0 3 2 3 4s0 4 3 4M19 8c3 0 3 2 3 4s1 4 3 4c-2 0-3 2-3 4s0 4-3 4" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
        titles: { '/': 'JSON Formatter and Validator', '/json-validator': 'JSON validator', '/json-to-csv': 'Convert JSON to CSV', '/yaml-to-json': 'Convert YAML to JSON', '/json-diff': 'Compare two JSON files', '/json-minify': 'Minify JSON', '/about': 'About' }
    }
};
let escHtml = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
function sitePage(site, path) {
    let face = SITE_FACE[site.key];
    if (path === '/icon.svg') return new Response(face.icon, { status: 200, headers: { 'content-type': 'image/svg+xml' } });
    let title = face.titles[path];
    if (!title) return new Response('<html><body>Not found</body></html>', { status: 404, headers: { 'content-type': 'text/html' } });
    let head = '<title>' + escHtml(title) + '</title>' + (path === '/' ? '<meta name="description" content="' + escHtml(face.desc) + '"><link rel="icon" href="/icon.svg" type="image/svg+xml">' : '');
    return new Response('<!doctype html><html><head><meta charset="utf-8">' + head + '</head><body></body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

let dow = date => new Date(date + 'T00:00:00Z').getUTCDay();

// 每站每天的谷歌明细：{ date: { total: [点击, 展示, 排名], query: [[键, 点击, 展示, 排名]], page, country, device } }
function googleDays(site, days) {
    let r = rng('showcase:' + site.key);
    let n = days.length, out = {};
    days.forEach((date, i) => {
        let t = i / (n - 1);
        // 慢慢涨（前面平一点、后面快一点），加周末、噪声、一个两三天退下去的小峰
        let base = site.impr[0] + (site.impr[1] - site.impr[0]) * Math.pow(t, 1.35);
        let wd = dow(date), wk = wd === 6 ? site.weekend[0] : wd === 0 ? site.weekend[1] : 1;
        let k = i - site.spike[0], spike = k >= 0 && k < 3 ? 1 + (site.spike[1] - 1) * [1, 0.55, 0.2][k] : 1;
        let impressions = Math.max(1, Math.round(base * wk * spike * around(r, 0.09)));
        let posShift = (site.pos[1] - site.pos[0]) * t + (r() * 2 - 1) * 0.5;
        let row = (key, n, pos) => {
            let p = Math.max(1, pos + posShift);
            let clicks = Math.round(n * ctrAt(p) * around(r, 0.35));
            return [key, Math.min(clicks, n), n, round1(p)];
        };
        let split = (list, total) => {
            let parts = alloc(total, list.map(x => x[1] * around(r, 0.25)));
            return list.map((x, j) => [x[0], parts[j], x[2]]).filter(x => x[1] > 0);
        };
        // 页面合计 = 当天总数；搜索词只占八成多（谷歌会隐去一部分匿名搜索词）
        let page = split(site.pages, impressions).map(([k, n, p]) => row('https://' + site.key + k, n, p));
        let clicks = page.reduce((a, x) => a + x[1], 0);
        let position = round1(page.reduce((a, x) => a + x[3] * x[2], 0) / impressions);
        let query = split(site.queries, Math.round(impressions * 0.84)).map(([k, n, p]) => row(k, n, p));
        let country = split(site.countries.map(([c, w]) => [c, w, 0]), impressions).map(([c, n]) => row(c, n, position - posShift + (r() * 2 - 1) * 1.5));
        let device = split(site.devices.map(([d, w]) => [d, w, 0]), impressions).map(([d, n]) => row(d, n, position - posShift + (d === 'MOBILE' ? 0.6 : d === 'TABLET' ? 1.2 : -0.4)));
        out[date] = { total: [clicks, impressions, position], query, page, country, device };
    });
    return out;
}

// Bing：每日展示约是谷歌的几分之一，点击率略高；词报和页面报按周给（两份）；收录页数按天
function bingData(site, gdays, days, weeks) {
    let r = rng('showcase-bing:' + site.key);
    let daily = days.map(date => {
        if (site.bingNew) return { date, clicks: 0, impressions: 0 };
        let g = gdays[date].total;
        let impressions = Math.round(g[1] * site.bingRatio * around(r, 0.22));
        let clicks = Math.round(impressions * ctrAt(g[2]) * 1.25 * around(r, 0.4));
        return { date, clicks, impressions };
    });
    let report = (list, key, date, total) => {
        let parts = alloc(total, list.map(x => x[1] * around(r, 0.3)));
        return list.map((x, j) => {
            let pos = round1(Math.max(1, x[2] * around(r, 0.2) - 1));
            let n = parts[j];
            return { key: key(x[0]), date, clicks: Math.min(n, Math.round(n * ctrAt(pos) * 1.2)), impressions: n, pos };
        }).filter(x => x.impressions > 0);
    };
    let weekTotal = end => daily.filter(d => d.date <= end && d.date > calc.addDays(end, -7)).reduce((a, d) => a + d.impressions, 0);
    let queries = [], pages = [];
    for (let w of site.bingNew ? [] : weeks) {
        let total = weekTotal(w);
        queries.push(...report(site.queries.slice(0, 10), k => k, w, Math.round(total * 0.7)));
        pages.push(...report(site.pages, k => 'https://' + site.key + k, w, total));
    }
    let crawl = days.map((date, i) => {
        let [a, b] = site.bingIndex;
        let inIndex = Math.round(a + (b - a) * i / (days.length - 1));
        let crawled = Math.max(1, Math.round(around(r, 0.6) * 4));
        return { date, inIndex, crawled };
    });
    return { daily, queries, pages, crawl };
}

// Bing 的时间戳：UTC 0 点，不带时区后缀（实测每日数据就是这样）
let bingStamp = date => '/Date(' + Date.parse(date + 'T00:00:00Z') + ')/';

function json(status, body) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// 造好全部数据，返回假 fetch。now 是“今天”的时间点
export function showcaseFetch(now = new Date()) {
    let today = calc.localDate(now);
    // 谷歌：给到昨天，昨天还没统计完（firstIncompleteDate = 昨天），所以已确认到前天
    let gDays = Array.from({ length: SHOWCASE_DAYS + 1 }, (_, i) => calc.addDays(today, i - SHOWCASE_DAYS - 1));
    // Bing：已确认到前天
    let bDays = gDays.slice(0, -1);
    let weeks = [calc.addDays(today, -5), calc.addDays(today, -12)];
    let data = {};
    for (let s of SITES) {
        let g = googleDays(s, gDays);
        data[s.key] = { site: s, google: g, bing: bingData(s, g, bDays, weeks) };
    }
    let byGoogle = Object.fromEntries(SITES.map(s => [s.google, data[s.key]]));
    let byBing = Object.fromEntries(SITES.map(s => [s.bing, data[s.key]]));

    let f = async (url, init = {}) => {
        let u = new URL(url);
        if (u.host === 'oauth2.googleapis.com') return json(200, { access_token: SHOWCASE_TOKEN, expires_in: 3599, token_type: 'Bearer' });
        if (u.host === 'www.googleapis.com') {
            if (u.pathname === '/webmasters/v3/sites') return json(200, { siteEntry: SITES.map(s => ({ siteUrl: s.google, permissionLevel: 'siteOwner' })) });
            let m = /^\/webmasters\/v3\/sites\/(.+)\/(searchAnalytics\/query|sitemaps)$/.exec(u.pathname);
            let d = m && byGoogle[decodeURIComponent(m[1])];
            if (!d) return json(404, { error: { code: 404, message: 'Not Found' } });
            if (m[2] === 'sitemaps') return json(200, { sitemap: [{ path: 'https://' + d.site.key + '/sitemap.xml', isSitemapsIndex: false, contents: [{ type: 'web', submitted: String(d.site.index.urls.length), indexed: '0' }] }] });
            let body = JSON.parse(init.body);
            let dim = body.dimensions[1];
            let rows = [];
            for (let date of gDays) {
                if (date < body.startDate || date > body.endDate) continue;
                let day = d.google[date];
                if (!dim) rows.push({ keys: [date], clicks: day.total[0], impressions: day.total[1], ctr: day.total[0] / day.total[1], position: day.total[2] });
                else for (let [k, c, n, p] of day[dim]) rows.push({ keys: [date, k], clicks: c, impressions: n, ctr: c / n, position: p });
            }
            rows = rows.slice(body.startRow || 0, (body.startRow || 0) + body.rowLimit);
            let res = { responseAggregationType: 'byProperty' };
            if (rows.length) res.rows = rows;
            if (body.dataState === 'all' && !dim) res.metadata = { firstIncompleteDate: gDays[gDays.length - 1] };
            return json(200, res);
        }
        if (u.host === 'searchconsole.googleapis.com' && u.pathname === '/v1/urlInspection/index:inspect') {
            let body = JSON.parse(init.body);
            let iu = new URL(body.inspectionUrl);
            let site = SITES.find(s => s.key === iu.host);
            let not = site?.index.not[iu.pathname];
            let crawled = calc.addDays(today, -2 - (seedOf(body.inspectionUrl) % 9)) + 'T0' + (seedOf(iu.pathname) % 10) + ':14:27Z';
            return json(200, { inspectionResult: { inspectionResultLink: 'https://search.google.com/search-console/inspect', indexStatusResult: not
                ? { verdict: 'NEUTRAL', coverageState: not, robotsTxtState: 'ALLOWED', indexingState: 'INDEXING_ALLOWED', pageFetchState: 'PAGE_FETCH_STATE_UNSPECIFIED', ...(/^Crawled/.test(not) ? { lastCrawlTime: crawled } : {}) }
                : { verdict: 'PASS', coverageState: 'Submitted and indexed', robotsTxtState: 'ALLOWED', indexingState: 'INDEXING_ALLOWED', lastCrawlTime: crawled, pageFetchState: 'SUCCESSFUL', crawledAs: 'MOBILE' } } });
        }
        let site = SITES.find(s => s.key === u.host);
        if (site && u.pathname === '/sitemap.xml') {
            let xml = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                + site.index.urls.map(p => '<url><loc>https://' + site.key + p + '</loc></url>').join('') + '</urlset>';
            return new Response(xml, { status: 200, headers: { 'content-type': 'application/xml' } });
        }
        if (site) return sitePage(site, u.pathname);
        if (u.host === 'ssl.bing.com') {
            let method = u.pathname.split('/').pop();
            if (method === 'GetUserSites') return json(200, { d: SITES.map(s => ({ __type: 'Site:#Microsoft.Bing.Webmaster.Api', IsVerified: true, Url: s.bing })) });
            let d = byBing[u.searchParams.get('siteUrl')];
            if (!d) return json(400, { ErrorCode: 14, Message: 'NotAuthorized' });
            let b = d.bing;
            let stat = x => ({ __type: 'QueryStats:#Microsoft.Bing.Webmaster.Api', AvgClickPosition: x.pos, AvgImpressionPosition: x.pos, Clicks: x.clicks, Date: bingStamp(x.date), Impressions: x.impressions, Query: x.key });
            if (method === 'GetRankAndTrafficStats') return json(200, { d: b.daily.map(x => ({ __type: 'RankAndTrafficStats:#Microsoft.Bing.Webmaster.Api', Clicks: x.clicks, Impressions: x.impressions, Date: bingStamp(x.date) })) });
            if (method === 'GetQueryStats') return json(200, { d: b.queries.map(stat) });
            if (method === 'GetPageStats') return json(200, { d: b.pages.map(stat) });
            if (method === 'GetCrawlStats') return json(200, { d: b.crawl.map(x => ({ __type: 'CrawlStats:#Microsoft.Bing.Webmaster.Api', AllOtherCodes: 0, BlockedByRobotsTxt: 0, Code2xx: x.crawled, Code301: 0, Code302: 0, Code4xx: 0, Code5xx: 0, ConnectionTimeout: 0, ContainsMalware: 0, CrawledPages: x.crawled, CrawlErrors: 0, Date: bingStamp(x.date), DnsFailures: 0, InIndex: x.inIndex, InLinks: 0 })) });
            return json(404, { ErrorCode: 1, Message: 'UnknownMethod' });
        }
        throw new Error('showcase: unexpected request ' + url);
    };
    return f;
}
