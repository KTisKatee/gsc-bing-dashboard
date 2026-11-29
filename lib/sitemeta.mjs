// 站点的门面信息：首页简介（meta description）、站点图标（favicon，转成 data URL）、sitemap 里每页的 <title>。
// 页面上的站点图标块、站名下面那行简介、页面详情表的“页面标题”列都从这里来。
// 这些只是让页面好认，抓失败不影响搜索数据、不算这次拉取失败，下次再试。
// 第一个参数 net 是 { fetch, lookup, budget }（也可以是裸 fetch 函数），由调用方注入（测试里是假的，不连真网）。
// 每次连接都过 netguard 的安全闸：只连公网地址、跳转逐跳检查、首页和标题不许跳到别的站。
import { FetchError, errInfo } from './http.mjs';
import { pool } from './sitemap.mjs';
import { safeFetch, readCapped, cancelBody, isBudgetStop, sameSite } from './netguard.mjs';

export { sameSite };
export let META_TIMEOUT_MS = 10000;     // 首页、图标、每页标题：每个请求 10 秒超时（含跳转和读内容）
export let TITLE_CONCURRENCY = 4;
export let TITLE_MAX_PER_RUN = 200;     // 每站每次最多抓这么多页的标题
export let TITLE_FRESH_DAYS = 7;        // 抓到过标题的页面 7 天内不重抓
export let TITLE_CACHE_MAX = 2000;      // 每站最多留这么多条标题（按最近一次抓到的时间，淘汰最旧的）
export let HOME_FRESH_DAYS = 1;         // 首页（简介、图标）每个日历日最多抓一次
export let FAVICON_MAX_BYTES = 64 * 1024;
export let HTML_MAX_BYTES = 512 * 1024; // 首页、标题页最多读这么多，读到就停
export let META_MAX_REQUESTS = 600;     // 一次 fetch.mjs 里首页/标题/图标合计最多这么多个请求
export let META_MAX_MS = 120000;        // ……合计最多这么久（到点不再派新请求，已在跑的等完或超时）
let DESC_MAX = 300;
let TITLE_MAX = 200;

let dayNum = iso => {
    let d = new Date(iso);
    return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
};
let daysSince = (iso, now) => iso ? dayNum(now) - dayNum(iso) : Infinity;

// 整轮预算：take() 扣一个请求，用完（次数或时间）返回 false，short 记下“这次没抓完”。
// 时间只算 phase() 里面花掉的（各站门面信息那一段加起来），收录检查等别的步骤不算
export function makeBudget({ requests = META_MAX_REQUESTS, ms = META_MAX_MS, clock = () => Date.now() } = {}) {
    let used = 0, spent = 0, startedAt = null, short = false;
    let elapsed = () => spent + (startedAt == null ? 0 : clock() - startedAt);
    return {
        take() {
            if (used >= requests || elapsed() >= ms) { short = true; return false; }
            used++;
            return true;
        },
        async phase(fn) {
            startedAt = clock();
            try { return await fn(); } finally { spent += clock() - startedAt; startedAt = null; }
        },
        get short() { return short; },
        get used() { return used; }
    };
}

let ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
    return String(s)
        .replace(/&#(\d+);/g, (_, n) => safeChar(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => safeChar(parseInt(n, 16)))
        .replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, (_, k) => ENT[k.toLowerCase()]);
}
function safeChar(n) {
    try { return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; } catch { return ''; }
}
let tidy = (s, max) => {
    let t = decode(s).replace(/\s+/g, ' ').trim();
    return t ? (t.length > max ? t.slice(0, max - 1) + '…' : t) : null;
};

// 一个标签里的属性：{ name: value }（名字小写）
function attrs(tag) {
    let out = {};
    for (let m of tag.matchAll(/([^\s"'<>\/=]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
        let k = m[1].toLowerCase();
        if (!(k in out)) out[k] = m[2] ?? m[3] ?? m[4] ?? '';
    }
    return out;
}

// 首页 HTML → { description, iconHref }。
// 简介：<meta name="description">，没有（或是空的）就用 og:description；
// 图标：第一个 rel 里带 icon 这个词的 <link>（icon、shortcut icon），地址按 base 解析成绝对网址
export function parseHomeMeta(html, base) {
    let text = String(html || '');
    let head = text.slice(0, (text.search(/<body[\s>]/i) + 1 || text.length + 1) - 1) || text;
    let desc = null, og = null, iconHref = null;
    for (let m of head.matchAll(/<meta\b[^>]*>/gi)) {
        let a = attrs(m[0].slice(5));
        let name = (a.name || '').toLowerCase(), prop = (a.property || '').toLowerCase();
        if (desc == null && name === 'description') desc = tidy(a.content || '', DESC_MAX);
        if (og == null && (prop === 'og:description' || name === 'og:description')) og = tidy(a.content || '', DESC_MAX);
    }
    for (let m of head.matchAll(/<link\b[^>]*>/gi)) {
        let a = attrs(m[0].slice(5));
        let rel = (a.rel || '').toLowerCase().split(/\s+/);
        if (!rel.includes('icon') || !a.href) continue;
        try { iconHref = new URL(decode(a.href.trim()), base).href; } catch { continue; }
        break;
    }
    return { description: desc || og || null, iconHref };
}

// 页面 HTML → <title> 的文字（解码实体、合并空白）；没有返回 null
export function parseTitle(html) {
    let m = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ''));
    return m ? tidy(m[1], TITLE_MAX) : null;
}

// 按内容认图片类型（不全信 content-type：很多站找不到 favicon 时回一个 200 的 HTML 页面）
export function sniffImage(bytes, contentType) {
    let b = bytes, ct = String(contentType || '').toLowerCase().split(';')[0].trim();
    let starts = (...sig) => sig.every((x, i) => b[i] === x);
    if (b.length >= 8 && starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
    if (b.length >= 4 && starts(0x00, 0x00, 0x01, 0x00)) return 'image/x-icon';
    if (b.length >= 4 && starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
    if (b.length >= 3 && starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
    if (b.length >= 12 && starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
    let head = Buffer.from(b.slice(0, 1024)).toString('utf8').replace(/^﻿/, '').trimStart();
    if (/^(<\?xml[\s\S]*?\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return 'image/svg+xml';
    return null;
}

// 过闸请求 + 统一记错：非 2xx、超时、网络错都抛 FetchError（step 写清楚是哪一步）。
// site：首页、标题传站点键（跳转后必须还是这个站）；图标传 null（允许跳到别的站，但同样只连公网）
async function get(net, url, accept, step, site) {
    let r;
    try {
        r = await safeFetch(net, url, { signal: AbortSignal.timeout(META_TIMEOUT_MS), headers: { accept } }, { step, site });
    } catch (e) {
        if (e instanceof FetchError) throw e;
        if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new FetchError({ code: 'err_timeout_s', step, s: META_TIMEOUT_MS / 1000 });
        throw new FetchError({ code: 'err_network', step, detail: String(e?.message || e) });
    }
    if (!r.res.ok) {
        await cancelBody(r.res);
        throw new FetchError({ code: 'err_http', step, status: r.res.status, detail: r.res.statusText || '' }, { status: r.res.status });
    }
    return r;
}

let contentType = res => (res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
// 只认 text/html（和 XHTML）。没有 content-type 的也不认
let isHtml = res => ['text/html', 'application/xhtml+xml'].includes(contentType(res));
let readHtml = async res => new TextDecoder().decode((await readCapped(res, HTML_MAX_BYTES)).bytes);
let siteOf = url => new URL(url).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

// 内联图标（<link rel="icon" href="data:image/...">）：只认这几种类型，按解码后的字节数限 64KB，
// 统一改写成 base64 的 data URL 存下来（不原样存对方的字符串）。
// 注意：svg+xml 的图标在页面上只能用 <img src> 显示（<img> 里的 SVG 不执行脚本、不加载外部资源）；
// 不得改成 inline <svg>、<object>、<iframe>、<embed> 或 innerHTML 嵌入，否则对方的 SVG 里的脚本会在本地页面里跑。
export let ICON_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/svg+xml']);

function percentBytes(s) {
    let out = [];
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '%' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
        else { let cp = s.codePointAt(i); if (cp > 0xffff) i++; out.push(...Buffer.from(String.fromCodePoint(cp), 'utf8')); }
        if (out.length > FAVICON_MAX_BYTES) return null;
    }
    return Buffer.from(out);
}

export function dataIcon(href) {
    let m = /^data:([^,]*),([\s\S]*)$/i.exec(String(href || ''));
    if (!m) return null;
    let params = m[1].split(';').map(x => x.trim().toLowerCase());
    let type = params[0];
    if (!ICON_TYPES.has(type)) return null;
    let bytes;
    if (params.includes('base64')) {
        let b64 = m[2].replace(/%20|\s+/g, '');
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length > Math.ceil(FAVICON_MAX_BYTES / 3) * 4 + 4) return null;
        bytes = Buffer.from(b64, 'base64');
    } else bytes = percentBytes(m[2]);
    if (!bytes || !bytes.length || bytes.length > FAVICON_MAX_BYTES) return null;
    return 'data:' + type + ';base64,' + bytes.toString('base64');
}

// 图标网址 → data URL；不是图片、超过 64KB 返回 null（不算出错）。
// 边读边数，超过 64KB 立刻停并取消流，不存（不管 content-length 有没有、报的对不对）
export async function fetchIcon(net, href) {
    if (/^data:/i.test(href)) return dataIcon(href);
    let u;
    try { u = new URL(href); } catch { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    let { res } = await get(net, u.href, 'image/*', { code: 'step_favicon', url: u.href }, null);
    let declared = Number(res.headers.get('content-length'));
    if (declared > FAVICON_MAX_BYTES) { await cancelBody(res); return null; }
    let { bytes, over } = await readCapped(res, FAVICON_MAX_BYTES);
    if (over || !bytes.length) return null;
    let type = sniffImage(bytes, res.headers.get('content-type'));
    return type ? 'data:' + type + ';base64,' + Buffer.from(bytes).toString('base64') : null;
}

// 抓首页：简介 + 图标（先用 <link rel="icon">，拿不到再试 /favicon.ico）。
// 首页只读前 512KB；跳转后必须还是这个站；不是 HTML 时不读内容（直接取消），简介为空，图标照试 /favicon.ico
export async function fetchHome(net, key) {
    let url = 'https://' + key + '/';
    let { res, url: base } = await get(net, url, 'text/html,application/xhtml+xml', { code: 'step_home', url }, key);
    let html = '';
    if (isHtml(res)) html = await readHtml(res);
    else await cancelBody(res);
    let { description, iconHref } = parseHomeMeta(html, base);
    let fallback = new URL('/favicon.ico', base).href;
    let favicon = null, iconError = null;
    for (let href of [...new Set([iconHref, fallback].filter(Boolean))]) {
        try {
            favicon = await fetchIcon(net, href);
            if (favicon) { iconError = null; break; }
        } catch (e) {
            // 预算用完：整个首页这次算没轮到，下次重来
            if (isBudgetStop(e)) throw e;
            iconError = errInfo(e);
        }
    }
    return { description, favicon, iconError };
}

// 这次该抓哪些页的标题：只抓 sitemap 里、和站点同域名的网址。
// 从没抓过的（按 sitemap 顺序）→ 上次抓失败的 → 抓到过但已经 7 天以上的（最早抓的先）；最多 limit 个
export function pickTitles(urls, titles, key, { now = new Date(), limit = TITLE_MAX_PER_RUN } = {}) {
    let order = [];
    (urls || []).forEach((u, i) => {
        if (!sameSite(u, key)) return;
        let r = titles?.[u];
        let rank = !r ? 0 : r.error || !r.at ? 1 : daysSince(r.at, now) >= TITLE_FRESH_DAYS ? 2 : null;
        if (rank != null) order.push({ u, i, rank, at: r?.at || '' });
    });
    order.sort((a, b) => a.rank - b.rank || (a.at < b.at ? -1 : a.at > b.at ? 1 : a.i - b.i));
    return order.slice(0, limit).map(x => x.u);
}

// 抓一批页面的标题，结果写进 titles（{ 网址: { title, at } }）。
// 抓失败：留着上次的标题和时间，记下 error / failedAt，下次再试。
// 返回的不是 HTML（PDF、图片……）：不读内容直接取消，记成“无标题”（title: null）并算失败，下次再试，不按 7 天缓存。
// 预算用完：不再派新的，没轮到的一条不动（下次再抓），返回里 deferred 记个数
export async function fetchTitles(net, todo, titles, nowIso) {
    let ok = 0, failed = 0;
    await pool(todo, TITLE_CONCURRENCY, async u => {
        let step = { code: 'step_page_title', url: u };
        try {
            let { res } = await get(net, u, 'text/html,application/xhtml+xml', step, siteOf(u));
            if (!isHtml(res)) {
                await cancelBody(res);
                throw new FetchError({ code: 'err_not_html', step, type: contentType(res) || '-' });
            }
            titles[u] = { title: parseTitle(await readHtml(res)), at: nowIso };
            ok++;
        } catch (e) {
            if (isBudgetStop(e)) return false;
            let info = errInfo(e);
            titles[u] = { ...(titles[u] || {}), ...(info.code === 'err_not_html' ? { title: null } : {}), error: info, failedAt: nowIso };
            failed++;
        }
    });
    let deferred = todo.length - ok - failed;
    return deferred ? { ok, failed, deferred } : { ok, failed };
}

// 每站标题最多留 max 条：按最近一次抓到的时间（at）从旧到新淘汰；从没抓到过的（没有 at）最先淘汰
export function capTitles(titles, max = TITLE_CACHE_MAX) {
    let keys = Object.keys(titles || {});
    if (keys.length <= max) return 0;
    let order = keys.map((u, i) => ({ u, i, at: titles[u]?.at || '', f: titles[u]?.failedAt || '' }))
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.f < b.f ? -1 : a.f > b.f ? 1 : a.i - b.i));
    let drop = order.slice(0, keys.length - max);
    for (let x of drop) delete titles[x.u];
    return drop.length;
}

// 一个站的门面信息：store.sites[key].meta 和 .titles。sm = 这次刷新过的 sitemap（{ urls, error, errors }）。
// 简介、图标每站只存一份（meta 里各一个字段，新的覆盖旧的）
export async function refreshSiteMeta(net, siteStore, key, sm, nowIso) {
    let now = new Date(nowIso);
    let meta = siteStore.meta ||= { description: null, favicon: null, fetchedAt: null, error: null, failedAt: null };
    let out = { home: 'skipped', titles: 0, titlesFailed: 0 };
    if (daysSince(meta.fetchedAt, now) >= HOME_FRESH_DAYS) {
        try {
            let h = await fetchHome(net, key);
            // 这次没拿到图标（图标请求出错）时沿用上次的
            Object.assign(meta, { description: h.description, favicon: h.favicon || (h.iconError ? meta.favicon : null), fetchedAt: nowIso, error: h.iconError, failedAt: h.iconError ? nowIso : null });
            out.home = 'ok';
        } catch (e) {
            // 预算用完：什么都不记，下次照抓
            if (isBudgetStop(e)) out.home = 'deferred';
            else {
                Object.assign(meta, { error: errInfo(e), failedAt: nowIso });
                out.home = 'failed';
            }
        }
    }
    let titles = siteStore.titles ||= {};
    let urls = (sm && sm.urls) || [];
    // sitemap 这次完整抓到时，已经不在里面的网址的标题不再留
    if (sm && !sm.error && !(sm.errors || []).length) {
        let keep = new Set(urls);
        for (let u of Object.keys(titles)) if (!keep.has(u)) delete titles[u];
    }
    let todo = pickTitles(urls, titles, key, { now });
    if (todo.length) {
        let r = await fetchTitles(net, todo, titles, nowIso);
        out.titles = r.ok;
        out.titlesFailed = r.failed;
        if (r.deferred) out.titlesDeferred = r.deferred;
    }
    // 不管 sitemap 这次完不完整，都限条数
    capTitles(titles);
    return out;
}
