// 一次完整的拉取：读密钥 → 发现站点 → 逐站逐家拉 → 写 store.json → 写 board-data.js。
// 谷歌、Bing 各自 try，一边炸了另一边照常；每个站每家也各自 try。
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import * as google from './google.mjs';
import * as bing from './bing.mjs';
import { pairSites } from './sites.mjs';
import { loadStore, saveStore, sourceEntry, siteSitemap, blankData, replaceWindow, rowsToMap, dateSpan, writeAtomic, pruneAfter, extendCoverage, GOOGLE_KINDS, GOOGLE_BACKFILL_DAYS } from './store.mjs';
import { collectSitemapUrls, mergeWithPrevious, pickToCheck, pool } from './sitemap.mjs';
import { refreshSiteMeta, makeBudget } from './sitemeta.mjs';
import { loadGoogleKey, loadBingKey } from './keys.mjs';
import { buildBoard, boardScript } from './board.mjs';
import { errInfo } from './http.mjs';

let req = createRequire(import.meta.url);
let calc = req('../calc.js');
let i18n = req('../i18n.js');

export let GOOGLE_REFETCH_DAYS = 5;    // 谷歌最近几天会修正，每次往回重拉这么多天
export { GOOGLE_BACKFILL_DAYS };

// 存进数据里的错误一律是 { code, ...参数 }（errInfo，已脱敏），页面按语言翻译；终端日志按 run({ lang }) 的语言翻译
let errText = (lang, e) => i18n.msg(lang, errInfo(e));

// 403 时在原因后面加一句提示（字典键）
function hint403(e, source) {
    if (e?.status !== 403) return null;
    return source === 'google' ? 'hint_google_403' : 'hint_bing_403';
}

function markAccountProblem(entry, status, error, nowIso) {
    entry.status = status;
    entry.error = error;
    entry.lastAttemptAt = nowIso;
}

// 资源换了（比如 https 换成网域资源）：新资源的数据全部拉成功后再整体替换；
// 拉的过程中出错，旧资源、旧数据一点不动。
function startFrom(base, today, backfillDays) {
    let last = base.confirmedThrough || dateSpan(Object.keys(base.daily))?.to;
    return last ? calc.addDays(last, -GOOGLE_REFETCH_DAYS) : calc.addDays(today, -backfillDays);
}

function swapIn(entry, property, changed) {
    if (changed) {
        Object.assign(entry, blankData());
        entry.lastSuccessAt = null;
    }
    entry.property = property;
}

let GOOGLE_BREAKDOWNS = [['query', 'queries'], ['page', 'pages'], ['country', 'countries'], ['device', 'devices']];

async function fetchGoogleSite(fetchImpl, token, entry, property, today) {
    let changed = !!entry.property && entry.property !== property;
    let base = changed ? blankData() : entry;
    let start = startFrom(base, today, GOOGLE_BACKFILL_DAYS);
    // 全部拉成功再一起写，避免只覆盖了一半
    let daily = await google.dailyStats(fetchImpl, token, property, start, today);
    let end = daily.confirmedThrough;
    let dailyFrom = [base.coveredFrom?.daily, start].filter(Boolean).sort()[0];
    let parts = {}, from = {};
    for (let [dim, kind] of GOOGLE_BREAKDOWNS) {
        // 某类比每日起得晚（后来才加的维度、或旧数据推断出来的），这次顺便从每日的起点补回填，一次补齐
        let have = base.coveredFrom?.[kind];
        from[kind] = !have || have > dailyFrom ? dailyFrom : start;
        parts[kind] = end >= from[kind] ? await google.dailyBreakdown(fetchImpl, token, property, from[kind], end, dim) : null;
    }
    swapIn(entry, property, changed);
    // 窗口到今天：以前存过、但现在还没确认的日子也清掉
    replaceWindow(entry.daily, start, today, rowsToMap(daily.rows));
    extendCoverage(entry, 'daily', start);
    for (let [, kind] of GOOGLE_BREAKDOWNS) {
        if (!parts[kind]) continue;
        replaceWindow(entry[kind], from[kind], today, parts[kind]);
        extendCoverage(entry, kind, from[kind]);
    }
    // 确认终点往回退时，之后所有旧行都删（不只是这次重拉的窗口里）
    for (let kind of GOOGLE_KINDS) pruneAfter(entry[kind], end);
    entry.confirmedThrough = end;
    return { start, end, days: daily.rows.length };
}

async function fetchBingSite(fetchImpl, apiKey, entry, property) {
    let changed = !!entry.property && entry.property !== property;
    let daily = await bing.dailyStats(fetchImpl, apiKey, property);
    let queries = await bing.queryStats(fetchImpl, apiKey, property);
    let pages = await bing.pageStats(fetchImpl, apiKey, property);
    swapIn(entry, property, changed);
    let put = (map, fresh) => {
        let span = dateSpan(Object.keys(fresh));
        if (span) replaceWindow(map, span.from, span.to, fresh);
    };
    put(entry.daily, rowsToMap(daily));
    put(entry.queries, queries);
    put(entry.pages, pages);
    // Bing 0 展示的日子也给行，所以拿到的最后一天就是已确认的那天；拿到的第一天就是覆盖起点
    if (daily.length) {
        entry.confirmedThrough = daily[daily.length - 1][0];
        extendCoverage(entry, 'daily', daily[0][0]);
        pruneAfter(entry.daily, entry.confirmedThrough);
    }
    return { days: daily.length, end: entry.confirmedThrough };
}

// ---------- 收录 ----------

// sitemap 网址：优先用谷歌里提交过的 sitemap；谷歌没有（或没接入）时试 https://域名/sitemap.xml。
// 谷歌的 sitemap 列表这次没拿到、但上次拿到过：沿用上次的地址，不退回去猜。
// 有子 sitemap 抓失败：失败那份上次的网址并回来，errors 记原因（调用方据此不删任何检查结论、退出码 2）
async function refreshSitemap(fetchImpl, net, store, pair, gToken, googleOk, nowIso) {
    let sm = siteSitemap(store, pair.key);
    let paths = [], source = 'guess';
    let errors = [];
    if (googleOk && pair.google) {
        try {
            paths = await google.listSitemaps(fetchImpl, gToken, pair.google);
            if (paths.length) source = 'google';
        } catch (e) {
            errors.push(errInfo(e));
            if (sm.source === 'google' && sm.paths?.length) { paths = sm.paths; source = 'google'; }
        }
    }
    if (!paths.length) paths = ['https://' + pair.key + '/sitemap.xml'];
    try {
        let r = await collectSitemapUrls(net, paths);
        let merged = mergeWithPrevious(r, sm);
        Object.assign(sm, { urls: merged.urls, parts: merged.parts, source, paths, fetchedAt: nowIso, error: null, failedAt: null, errors: [...errors, ...r.errors], notes: r.notes });
    } catch (e) {
        // 一份都抓不到就保留上次的列表
        Object.assign(sm, { error: errInfo(e), failedAt: nowIso, errors });
    }
    return sm;
}

// 谷歌额度用完是 429
let isQuota = e => e?.status === 429 || /quota|rate limit|throttle/i.test(e?.message || '');

// 逐个网址查。查失败时保留上次的结论和上次的查询时间，记下 error/failedAt，下次照查
async function inspectUrls(todo, concurrency, entry, nowIso, once) {
    let used = 0, failed = 0, stopped = null;
    await pool(todo, concurrency, async u => {
        used++;
        try {
            entry.index.urls[u] = { ...(await once(u)), checkedAt: nowIso };
        } catch (e) {
            failed++;
            let quota = isQuota(e);
            entry.index.urls[u] = { ...(entry.index.urls[u] || {}), error: quota ? { code: 'url_throttled', cause: errInfo(e) } : errInfo(e), failedAt: nowIso };
            if (quota) { stopped = errInfo(e); return false; }
        }
    });
    return { used, failed, stopped };
}

function inspectError(r, todo, entry) {
    if (r.stopped) return { error: { code: 'inspect_stopped', used: r.used }, detail: r.stopped };
    if (r.failed && r.failed === todo.length) return { error: { code: 'inspect_all_failed' }, detail: entry.index.urls[todo[0]]?.error || null };
    return { error: null, detail: null };
}

async function inspectGoogle(fetchImpl, token, entry, urls, nowIso) {
    let todo = pickToCheck(urls, entry.index.urls, { now: new Date(nowIso) });
    let r = await inspectUrls(todo, GOOGLE_INSPECT_CONCURRENCY, entry, nowIso, u => google.inspectUrl(fetchImpl, token, entry.property, u));
    entry.index.checkedAt = nowIso;
    Object.assign(entry.index, inspectError(r, todo, entry));
    return r;
}

// 每次检查完记下当天谷歌已收录多少个网址（sitemap 里的），页面拿它和上一段比“收录页面”的变化。
// 一个网址都还没查出结论时不记（那是“未知”，不是 0）
export function recordGoogleCount(entry, urls, nowIso) {
    let indexed = 0, checked = 0;
    for (let u of urls) {
        let v = entry.index.urls[u]?.verdict;
        if (!v) continue;
        checked++;
        if (v === 'PASS') indexed++;
    }
    if (!checked) return;
    let counts = entry.index.counts ||= {};
    counts[calc.localDate(new Date(nowIso))] = [indexed, checked, urls.length];
}

// 谷歌网址检查实测一次要 6~7 秒（2026-11-27），并发开到 6；额度是每分钟 600 次，远够
export let GOOGLE_INSPECT_CONCURRENCY = 6;

// 收录这一步出错不影响上面拉到的搜索数据，错误记在 index.error / sitemap.error
async function fetchIndexing(fetchImpl, store, pair, ctx, nowIso, log, lang) {
    let say = m => i18n.msg(lang, m);
    let g = store.sites[pair.key].google, b = store.sites[pair.key].bing;
    let googleOk = g.status === 'ok' && !!pair.google;
    let bingOk = b.status === 'ok' && !!pair.bing;
    let out = { site: pair.key, googleInspections: 0, problems: [] };
    if (!googleOk && !bingOk) return out;
    let sm = await refreshSitemap(fetchImpl, ctx.net, store, pair, ctx.gToken, googleOk, nowIso);
    if (sm.error) out.problems.push(i18n.t(lang, 'log_problem_sitemap', { error: sm.error }));
    else if (sm.errors?.length) out.problems.push(i18n.t(lang, 'log_problem_sitemap_part', { items: sm.errors }));
    // 已经不在 sitemap 里的网址不再留；但这次 sitemap 只要有一份没抓到，就一个检查结论都不删
    else for (let u of Object.keys(g.index.urls)) if (!sm.urls.includes(u)) delete g.index.urls[u];
    // Bing 不逐个网址查（GetUrlInfo 每轮十几次就被限流），收录总数看 GetCrawlStats 的 InIndex。
    // 两边同时跑
    let googleSide = async () => {
        if (!googleOk || !sm.urls.length) return;
        let r = await inspectGoogle(fetchImpl, ctx.gToken, g, sm.urls, nowIso);
        out.googleInspections = r.used;
        if (g.index.error) out.problems.push(say(g.index.error));
        recordGoogleCount(g, sm.urls, nowIso);
    };
    let bingSide = async () => {
        if (!bingOk) return;
        try {
            let crawl = await bing.crawlStats(fetchImpl, ctx.bingKey, pair.bing);
            let span = dateSpan(Object.keys(crawl));
            if (span) replaceWindow(b.crawl, span.from, span.to, crawl);
            b.index.crawlError = null;
        } catch (e) {
            b.index.crawlError = errInfo(e);
            out.problems.push(say(b.index.crawlError));
        }
    };
    await Promise.all([googleSide(), bingSide()]);
    log(i18n.t(lang, 'log_index', { site: pair.key, urls: sm.urls.length, checked: out.googleInspections, problems: out.problems }));
    return out;
}

// lang：终端日志的语言（'zh' | 'en'），只影响 log() 的文字，不影响存下来的数据。
// logDir：定时任务的日志目录，原样写进页面数据（页面红条里显示）
// lookup：DNS 查询（默认系统 DNS；测试注入假的）。抓站点自己的网页（sitemap、首页、图标、标题）前用它确认只连公网地址。
// metaBudget：首页/标题/图标的整轮预算（默认 600 个请求、120 秒，见 sitemeta.makeBudget；测试可以换小的）
export async function run({ fetchImpl = globalThis.fetch, lookup, metaBudget, now = new Date(), configDir, dataDir, log = () => {}, lang = 'zh', logDir = null }) {
    let nowIso = new Date(now).toISOString();
    let today = calc.localDate(now);
    let store = loadStore(dataDir);
    let account = {
        google: { status: 'ok', error: null, sites: null },
        bing: { status: 'ok', error: null, sites: null }
    };

    // 谷歌：密钥 → 令牌 → 站点列表
    let gKey = loadGoogleKey(configDir), gToken = null;
    if (!gKey.ok) Object.assign(account.google, { status: 'no_key', error: gKey.reason });
    else {
        try {
            gToken = await google.getAccessToken(fetchImpl, gKey.sa, Math.floor(new Date(now).getTime() / 1000));
            account.google.sites = (await google.listSites(fetchImpl, gToken)).map(s => s.url);
        } catch (e) {
            Object.assign(account.google, { status: 'error', error: errInfo(e) });
        }
    }

    // Bing：密钥 → 站点列表
    let bKey = loadBingKey(configDir);
    let bingUnverified = new Set;
    if (!bKey.ok) Object.assign(account.bing, { status: 'no_key', error: bKey.reason });
    else {
        try {
            let list = await bing.listSites(fetchImpl, bKey.key);
            account.bing.sites = list.map(s => s.url);
            for (let s of list) if (!s.verified) bingUnverified.add(s.url);
        } catch (e) {
            Object.assign(account.bing, { status: 'error', error: errInfo(e) });
        }
    }

    let pairs = pairSites(account.google.sites, account.bing.sites, Object.keys(store.sites));
    let results = [], indexing = [];
    let net = { fetch: fetchImpl, lookup };
    let metaNet = { ...net, budget: metaBudget || makeBudget() };
    let ctx = { gToken, bingKey: bKey.key, net };

    for (let pair of pairs) {
        for (let source of ['google', 'bing']) {
            let entry = sourceEntry(store, pair.key, source);
            let acc = account[source];
            if (acc.status !== 'ok') {
                // 整个账号没拿到：保留以前的数据和属性，只更新状态
                markAccountProblem(entry, acc.status, acc.error, nowIso);
                results.push({ site: pair.key, source, status: acc.status, error: acc.error });
                continue;
            }
            let property = pair[source];
            if (!property) {
                entry.status = 'not_connected';
                entry.error = null;
                entry.lastAttemptAt = nowIso;
                results.push({ site: pair.key, source, status: 'not_connected' });
                continue;
            }
            entry.lastAttemptAt = nowIso;
            if (source === 'bing' && bingUnverified.has(property)) {
                entry.property ||= property;
                entry.status = 'error';
                entry.error = { code: 'bing_unverified' };
                results.push({ site: pair.key, source, status: 'error', error: entry.error });
                continue;
            }
            try {
                let r = source === 'google'
                    ? await fetchGoogleSite(fetchImpl, gToken, entry, property, today)
                    : await fetchBingSite(fetchImpl, bKey.key, entry, property);
                entry.status = 'ok';
                entry.error = null;
                entry.lastSuccessAt = nowIso;
                results.push({ site: pair.key, source, status: 'ok', ...r });
                log(i18n.t(lang, 'log_site_ok', { src: source, site: pair.key, days: r.days }));
            } catch (e) {
                entry.status = 'error';
                let hint = hint403(e, source);
                entry.error = hint ? { ...errInfo(e), hint } : errInfo(e);
                results.push({ site: pair.key, source, status: 'error', error: entry.error });
                log(i18n.t(lang, 'log_site_fail', { src: source, site: pair.key, error: entry.error }));
            }
        }
        try {
            indexing.push(await fetchIndexing(fetchImpl, store, pair, ctx, nowIso, log, lang));
        } catch (e) {
            // 兜底：收录这一步无论如何不能把整次拉取弄崩
            indexing.push({ site: pair.key, googleInspections: 0, problems: [errText(lang, e)] });
            log(i18n.t(lang, 'log_index_crash', { site: pair.key, text: errText(lang, e) }));
        }
        // 首页简介、站点图标、每页标题：只是让页面好认，抓失败不算这次拉取失败（不影响退出码），下次再试
        try {
            let s = store.sites[pair.key];
            if (s.google?.status === 'ok' || s.bing?.status === 'ok') {
                let m = await metaNet.budget.phase(() => refreshSiteMeta(metaNet, s, pair.key, s.sitemap, nowIso));
                if (m.home !== 'skipped' || m.titles || m.titlesFailed) log(i18n.t(lang, 'log_meta', { site: pair.key, home: m.home, titles: m.titles, failed: m.titlesFailed }));
            }
        } catch (e) {
            log(i18n.t(lang, 'log_meta_crash', { site: pair.key, text: errText(lang, e) }));
        }
    }

    // 首页/标题/图标的整轮预算用完了：没轮到的下次再抓
    if (metaNet.budget.short) log(i18n.t(lang, 'log_meta_budget'));

    for (let source of ['google', 'bing'])
        if (account[source].status !== 'ok') log(i18n.t(lang, 'log_account', { src: source, error: account[source].error }));

    store.lastRunAt = nowIso;
    saveStore(dataDir, store);
    let board = buildBoard(store, { now, account, logDir });
    mkdirSync(dataDir, { recursive: true });
    writeAtomic(join(dataDir, 'board-data.js'), boardScript(board));
    let failed = results.some(r => r.status === 'error' || r.status === 'no_key') || account.google.status !== 'ok' || account.bing.status !== 'ok'
        || indexing.some(x => x.problems.length);
    return { results, indexing, account: { google: { status: account.google.status, error: account.google.error }, bing: { status: account.bing.status, error: account.bing.error } }, failed, board };
}
