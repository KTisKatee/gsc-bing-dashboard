// 从 store 生成页面要的数据：每日序列原样给，热门词/页面/国家/设备按 4 个范围预先汇总（明细太大，不塞进页面）。
import { createRequire } from 'node:module';

let calc = createRequire(import.meta.url)('../calc.js');
export let TOP_LIMIT = 500;      // 每张表最多带这么多行进页面（页面默认显示 10 行，可展开）
// 页面数据格式的版本。页面只认这一版，读到别的版本时提示先跑一次 node fetch.mjs。
// 3：所有要显示的提示和报错改成“代码 + 参数”（{ code, ... }），页面按语言翻译
// 4：每站带上首页简介、站点图标（meta）、每页标题（titles），谷歌收录带历史（index.google.trend）；国家带全部
export let BOARD_VERSION = 4;
export let NEW_QUERY_LIMIT = 20;
// 国家页签要显示完整的表，国家最多两百来个，全部带上
export let COUNTRY_LIMIT = TOP_LIMIT;

function sourceView(entry) {
    if (!entry) return { status: 'not_connected', error: null, property: null, lastSuccessAt: null, lastAttemptAt: null, firstDate: null, coveredFrom: null, dataThrough: null, confirmedThrough: null, daily: [] };
    // 旧版本存的数据没有 confirmedThrough，退回最后一条有数据的日子
    let all = Object.keys(entry.daily || {}).sort();
    let confirmed = entry.confirmedThrough || all[all.length - 1] || null;
    // 确认终点之后的行一律不读（写入时也会删，这里再兜一层）
    let dates = confirmed ? all.filter(d => d <= confirmed) : all;
    let last = dates[dates.length - 1] || null;
    return {
        status: entry.status,
        error: entry.error,
        property: entry.property,
        lastSuccessAt: entry.lastSuccessAt,
        lastAttemptAt: entry.lastAttemptAt,
        firstDate: dates[0] || null,
        // 每日数据“从哪天开始查过”：这天到 confirmedThrough 之间没行 = 0，之前 = 没数据
        coveredFrom: entry.coveredFrom?.daily || dates[0] || null,
        dataThrough: last,
        confirmedThrough: confirmed,
        daily: dates.map(d => [d, ...entry.daily[d]])
    };
}

let top = rows => rows.slice(0, TOP_LIMIT);

// 某类明细在 [from, to] 整段都查过吗（from 不早于覆盖起点、to 不晚于已确认日）
function fullyCovered(entry, kind, from, to) {
    let cov = entry.coveredFrom?.[kind];
    return !!(cov && entry.confirmedThrough && from >= cov && to <= entry.confirmedThrough);
}

function googleRange(entry, bounds, prev) {
    if (!entry || !bounds) return { queries: [], pages: [], queryCount: 0, pageCount: 0, newQueries: null, newQueriesNote: null, countries: [], countryCount: 0, devices: [] };
    let q = calc.aggregateRows(entry.queries, bounds.from, bounds.to);
    let p = calc.aggregateRows(entry.pages, bounds.from, bounds.to);
    let countries = calc.aggregateRows(entry.countries, bounds.from, bounds.to).rows;
    let out = {
        queries: top(q.rows),
        pages: top(p.rows),
        queryCount: q.rows.length,
        pageCount: p.rows.length,
        newQueries: null,
        newQueriesNote: null,
        countries: countries.slice(0, COUNTRY_LIMIT),
        countryCount: countries.length,
        devices: calc.aggregateRows(entry.devices, bounds.from, bounds.to).rows
    };
    // 新出现的搜索词：上一段整段都在覆盖范围内才比，否则说明没法比（不能把没查过的日子当成“上一段没有”）
    if (prev) {
        if (fullyCovered(entry, 'queries', prev.from, prev.to)) {
            let before = calc.aggregateRows(entry.queries, prev.from, prev.to).rows;
            out.newQueries = calc.newQueries(q.rows, before, NEW_QUERY_LIMIT);
        } else out.newQueriesNote = { code: 'new_prev_incomplete' };
    }
    return out;
}

// Bing 词报：每个日期一份，最新的在前
function bingReports(entry) {
    if (!entry) return [];
    let dates = [...new Set([...Object.keys(entry.queries || {}), ...Object.keys(entry.pages || {})])].sort().reverse();
    return dates.map(date => {
        let q = calc.aggregateRows(entry.queries, date, date).rows;
        let p = calc.aggregateRows(entry.pages, date, date).rows;
        return { date, queries: top(q), pages: top(p), queryCount: q.length, pageCount: p.length };
    });
}

function indexView(raw) {
    let sm = raw.sitemap || { urls: [], source: null, fetchedAt: null, error: null, errors: [] };
    let g = raw.google, b = raw.bing;
    // Bing 只给收录总页数；旧版存下的 Bing 逐网址结果（index.urls）不读
    let gUrls = (g && g.index && g.index.urls) || {};
    let rows = sm.urls.map(url => ({
        url,
        google: g && g.property ? calc.googleIndexState(gUrls[url]) : null
    }));
    let crawlDates = Object.keys((b && b.crawl) || {}).sort();
    let latest = crawlDates[crawlDates.length - 1];
    return {
        sitemap: { count: sm.urls.length, source: sm.source, fetchedAt: sm.fetchedAt, error: sm.error, failedAt: sm.failedAt || null, errors: sm.errors || [], notes: sm.notes || [] },
        rows,
        google: g && g.property ? {
            indexed: rows.filter(r => r.google.state === 'indexed').length,
            checked: rows.filter(r => r.google.state === 'indexed' || r.google.state === 'not_indexed').length,
            total: rows.length,
            error: g.index && g.index.error || null,
            detail: g.index && g.index.detail || null,
            checkedAt: g.index && g.index.checkedAt || null,
            // 每次检查完记下的已收录网址数：[[日期, 已收录], ...]
            trend: Object.keys((g.index && g.index.counts) || {}).sort().map(d => [d, g.index.counts[d][0]])
        } : null,
        bing: b && b.property ? {
            inIndex: latest ? b.crawl[latest][0] : null,
            date: latest || null,
            trend: crawlDates.map(d => [d, b.crawl[d][0]]),
            crawlError: b.index && b.index.crawlError || null
        } : null
    };
}

// 首页简介、站点图标（data URL）；都没有时 null
function metaView(m) {
    if (!m || (!m.description && !m.favicon)) return null;
    return { description: m.description || null, favicon: m.favicon || null };
}

// 每页标题：{ 网址: 标题 }，只带抓到过标题的
function titlesView(t) {
    let out = {};
    for (let [u, r] of Object.entries(t || {})) if (r && r.title) out[u] = r.title;
    return out;
}

export function buildBoard(store, { now = new Date(), account, logDir = null } = {}) {
    let sites = Object.keys(store.sites).sort().map(key => {
        let raw = store.sites[key];
        let site = { key, google: sourceView(raw.google), bing: sourceView(raw.bing) };
        let end = calc.siteEndDate(site), first = calc.siteFirstDate(site);
        site.endDate = end;
        site.firstDate = first;
        // “全部”从两家第一天有展示的那天开始（没有展示的站退回最近 28 天），灰底边界仍是 firstDate
        site.allFrom = calc.siteAllStart(site);
        site.ranges = {};
        for (let r of calc.RANGES) {
            let b = calc.rangeBounds(r.key, end, site.allFrom);
            let prev = calc.prevBounds(b, r.key);
            site.ranges[r.key] = { bounds: b, prevBounds: prev, google: googleRange(raw.google, b, prev) };
        }
        site.bingReports = bingReports(raw.bing);
        site.index = indexView(raw);
        site.meta = metaView(raw.meta);
        site.titles = titlesView(raw.titles);
        return site;
    });
    return {
        version: BOARD_VERSION,
        generatedAt: new Date(now).toISOString(),
        // 上一次真正联网拉取的时间（--board-only 不会改它），页面据此判断定时任务是不是停了
        fetchedAt: store.lastRunAt || null,
        // 定时任务的日志目录（按本机系统），页面“定时拉取停了”的红条里显示；不知道时为 null
        logDir: logDir || null,
        account: account ? {
            google: { status: account.google.status, error: account.google.error },
            bing: { status: account.bing.status, error: account.bing.error }
        } : null,
        sites
    };
}

// 写成 JS 文件，页面用 <script src> 读，file:// 也能开
export function boardScript(board) {
    let json = JSON.stringify(board).replace(/</g, '\\u003c');
    return '// 由 fetch.mjs 生成，不要手改\nwindow.BOARD_DATA = ' + json + ';\n';
}
