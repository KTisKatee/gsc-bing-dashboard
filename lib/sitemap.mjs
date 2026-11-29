// sitemap 网址列表 + 收录检查的轮换。
// sitemap 格式：https://www.sitemaps.org/protocol.html
//   <urlset><url><loc>网址</loc></url>...</urlset>
//   <sitemapindex><sitemap><loc>子 sitemap 地址</loc></sitemap>...</sitemapindex>（只展开一层）
import { requestText, FetchError, errInfo } from './http.mjs';
import { safeFetch, readCapped } from './netguard.mjs';

export let MAX_SITEMAP_URLS = 2000;   // 再多也只记这么多（这几个小站远远不到）
export let MAX_CHILD_SITEMAPS = 20;
export let MAX_SITEMAP_BYTES = 10 * 1024 * 1024; // 单份 sitemap 最多读 10MB，超过就取消流，这份算失败
export let CHECK_PER_RUN = 50;        // 每站每次最多查几个网址（两家各自），防大站一次爆量

let ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescapeXml(s) {
    return s.replace(/&(amp|lt|gt|quot|apos);/g, (_, k) => ENT[k])
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

// → { kind: 'index' | 'urlset', locs: [...] }；认不出来抛错
export function parseSitemap(xml) {
    let text = String(xml || '');
    let kind = /<(?:[\w-]+:)?sitemapindex[\s>]/i.test(text) ? 'index' : /<(?:[\w-]+:)?urlset[\s>]/i.test(text) ? 'urlset' : null;
    if (!kind) throw new FetchError({ code: 'err_sitemap_format' });
    let locs = [];
    for (let m of text.matchAll(/<(?:[\w-]+:)?loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/(?:[\w-]+:)?loc>/gi)) {
        let u = unescapeXml(m[1].trim());
        if (u) locs.push(u);
    }
    return { kind, locs };
}

// 从若干 sitemap 地址收集网址（去重，保持出现顺序）。
// 返回 { urls, parts, failed, errors, notes }：
//   parts：{ 叶子 sitemap 地址: { from: 顶层地址, urls } }，下次某份抓失败时，靠它把那份的旧网址补回来
//   failed：[{ path, top }] 这次抓失败的 sitemap（top = 它属于哪个顶层地址；顶层本身失败时 path === top）
//   errors：失败原因（{ code, ... }）；notes：不算失败的说明（比如索引套索引，只展开一层）
// 一个都没抓到时抛错。
// net：{ fetch, lookup }（或裸 fetch）。顶层和子 sitemap 每一次连接都过 netguard 的闸（只连公网、跳转逐跳检查，
// sitemap 允许放在别的域名上，所以不要求同站）
export async function collectSitemapUrls(net, paths) {
    let urls = [], seen = new Set, errors = [], notes = [], failed = [], parts = {}, okCount = 0;
    let add = (part, u) => {
        part.urls.push(u);
        if (!seen.has(u) && urls.length < MAX_SITEMAP_URLS) { seen.add(u); urls.push(u); }
    };
    let fetchOne = async p => {
        let step = { code: 'step_sitemap', url: p };
        // 边读边数：读到 10MB 还没完就取消流，这份算失败（走“部分 sitemap 失败保留旧网址”）。出错页也只读这么多
        let guarded = async (url, init) => {
            let { res } = await safeFetch(net, url, init, { step });
            let { bytes, over } = await readCapped(res, MAX_SITEMAP_BYTES);
            if (over && res.ok) throw new FetchError({ code: 'err_too_large', step, mb: MAX_SITEMAP_BYTES / 1024 / 1024 });
            return new Response(bytes, { status: res.status, statusText: res.statusText, headers: res.headers });
        };
        return parseSitemap(await requestText(guarded, p, { headers: { accept: 'application/xml,text/xml,*/*' } }, step));
    };
    for (let p of paths) {
        try {
            let s = await fetchOne(p);
            okCount++;
            if (s.kind === 'urlset') { let part = parts[p] = { from: p, urls: [] }; s.locs.forEach(u => add(part, u)); continue; }
            for (let child of s.locs.slice(0, MAX_CHILD_SITEMAPS)) {
                try {
                    let c = await fetchOne(child);
                    if (c.kind === 'urlset') { let part = parts[child] = { from: p, urls: [] }; c.locs.forEach(u => add(part, u)); }
                    else notes.push({ code: 'sitemap_nested_index', url: child });
                } catch (e) {
                    failed.push({ path: child, top: p });
                    errors.push(errInfo(e));
                }
            }
        } catch (e) {
            failed.push({ path: p, top: p });
            errors.push(errInfo(e));
        }
    }
    if (!okCount) throw new FetchError(errors.length ? { code: 'list', items: errors } : { code: 'err_sitemap_none' });
    return { urls, parts, failed, errors, notes };
}

// 部分 sitemap 抓失败时，把失败那几份上次的网址并回来（新列表 ∪ 上次属于失败那份的网址）。
// 上次没记 parts（旧版数据）或认不出归属时，整份上次列表都并回来。
// prev：上次存的 { urls, parts }。返回 { urls, parts }
export function mergeWithPrevious(fresh, prev) {
    if (!fresh.failed.length) return { urls: fresh.urls, parts: fresh.parts };
    let urls = [...fresh.urls], seen = new Set(urls), parts = { ...fresh.parts };
    let keep = u => { if (!seen.has(u) && urls.length < MAX_SITEMAP_URLS) { seen.add(u); urls.push(u); } };
    let prevParts = prev?.parts;
    if (!prevParts || !Object.keys(prevParts).length) {
        (prev?.urls || []).forEach(keep);
        return { urls, parts };
    }
    for (let f of fresh.failed) {
        for (let [path, part] of Object.entries(prevParts)) {
            // 叶子本身失败：只并它；顶层失败：并所有属于这个顶层的叶子
            let hit = f.path === f.top ? part.from === f.top : path === f.path;
            if (!hit || parts[path]) continue;
            parts[path] = part;
            part.urls.forEach(keep);
        }
    }
    return { urls, parts };
}

// 每个网址多久再查一次（取代“每次最多 50 个、最久没查先查”的轮换）：
//   从没查过的、上次查失败的（限流等）：这次查
//   谷歌：未收录（verdict 不是 PASS）隔 ≥ 1 天再查；已收录隔 ≥ 7 天
//   （只有谷歌逐网址查；Bing 只看收录总数）
// 天数按本地日历日算（定时跑在 09:30/15:30，按小时算会因为几秒钟的误差错过一天）
export let RECHECK_DAYS = { pending: 1, done: 7 };

let dayNum = iso => {
    let d = new Date(iso);
    return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
};

function concluded(r) {
    if (!r) return null;
    return r.verdict ? (r.verdict === 'PASS' ? 'done' : 'pending') : null;
}

// 这个网址这次该不该查；返回排序用的优先级（数字越小越先查），不该查返回 null
export function dueRank(r, now) {
    let state = concluded(r);
    if (!r || !state && !r.error) return 0;          // 从没查过
    if (r.error || !state || !r.checkedAt) return 1; // 上次查失败
    let days = dayNum(now) - dayNum(r.checkedAt);
    return days >= RECHECK_DAYS[state] ? 2 : null;
}

// 选这次要查的网址：从没查过的（按 sitemap 顺序）→ 上次失败的 → 到期的（上次查得早的先）
// results: { url: { checkedAt, verdict, error } }
export function pickToCheck(urls, results, { now = new Date(), limit = CHECK_PER_RUN } = {}) {
    let order = [];
    urls.forEach((u, i) => {
        let rank = dueRank(results?.[u], now);
        if (rank != null) order.push({ u, i, rank, at: results?.[u]?.checkedAt || '' });
    });
    order.sort((a, b) => a.rank - b.rank || (a.at < b.at ? -1 : a.at > b.at ? 1 : a.i - b.i));
    return order.slice(0, limit).map(x => x.u);
}

// 小并发跑一组任务；task 返回 false 时停止派新任务（比如额度用完）
export async function pool(items, size, task) {
    let i = 0, stop = false;
    let worker = async () => {
        while (!stop && i < items.length) {
            let item = items[i++];
            if ((await task(item)) === false) stop = true;
        }
    };
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}
