// 本地历史库：data/store.json。按日期为键，重拉的窗口整段覆盖，所以重复跑结果不变。
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

let calc = createRequire(import.meta.url)('../calc.js');

export let STORE_VERSION = 1;
export let GOOGLE_BACKFILL_DAYS = 486; // 谷歌第一次拉往回 16 个月
// 有“从哪天开始查过”的几类数据。谷歌五类都有；Bing 只有每日（词报是 Bing 给的周报，不按天覆盖）
export let GOOGLE_KINDS = ['daily', 'queries', 'pages', 'countries', 'devices'];
export let BING_KINDS = ['daily'];

export function emptyStore() {
    return { version: STORE_VERSION, sites: {} };
}

export function loadStore(dataDir) {
    let file = join(dataDir, 'store.json');
    if (!existsSync(file)) return emptyStore();
    let s = JSON.parse(readFileSync(file, 'utf8'));
    if (!s || s.version !== STORE_VERSION || typeof s.sites !== 'object') throw new Error('data/store.json 版本不认识，先备份再处理');
    migrateCoverage(s);
    dropBingUrlChecks(s);
    return s;
}

let earliest = map => Object.keys(map || {}).sort()[0] || null;
let minDate = (a, b) => !a ? b || null : !b ? a : a < b ? a : b;

// 旧版 store.json 没有 coveredFrom（“从哪天开始查过”），按下面的事实推断一次：
//   谷歌：第一次拉会请求 16 个月（GOOGLE_BACKFILL_DAYS），所以每类取
//         min(这类已存最早日期, lastSuccessAt 当天 − 16 个月)。
//         例外：国家、设备、页面、搜索词这几类如果比“有展示的每日数据”起得晚，说明这类是后来才加、没回填过
//         （实测本机 store：国家/设备从 11-20 才有，每日从 11-11 就有展示），这时只认这类已存最早日期，
//         之前算“没数据”；下次拉取会把它补回填到和每日一样长（见 run.mjs fetchGoogleSite）。
//   Bing 每日：已存最早日期（Bing 每次返回它手上的全部历史）。
// 推断宁可往晚了算：算晚了只是多一段“没数据”，算早了会把没拉过的日子当成 0。
export function inferCoverage(entry, source) {
    if (source === 'bing') return { daily: earliest(entry.daily) };
    let since = entry.lastSuccessAt ? calc.addDays(calc.localDate(new Date(entry.lastSuccessAt)), -GOOGLE_BACKFILL_DAYS) : null;
    let dailyFrom = minDate(earliest(entry.daily), since);
    let firstShown = Object.keys(entry.daily || {}).sort().find(d => entry.daily[d][1] > 0) || null;
    let out = { daily: dailyFrom };
    for (let k of GOOGLE_KINDS.slice(1)) {
        let first = earliest(entry[k]);
        // 每日早就有展示、这类却起得更晚（或一行都没有）：这类没回填过，只认已存的（可能是 null = 没查过）
        out[k] = firstShown && (!first || first > firstShown) ? first : minDate(first, since);
    }
    return out;
}

export function migrateCoverage(store) {
    for (let site of Object.values(store.sites || {}))
        for (let source of ['google', 'bing']) {
            let e = site[source];
            if (e && !e.coveredFrom) e.coveredFrom = inferCoverage(e, source);
        }
    return store;
}

// 旧版存过 Bing 逐网址结果（GetUrlInfo，现在不再查）：读进来时清掉，下次保存就不再带着
export function dropBingUrlChecks(store) {
    for (let site of Object.values(store.sites || {})) {
        let ix = site.bing && site.bing.index;
        if (!ix) continue;
        // 留下和 blankData 一样的空壳（crawlError 是抓取统计的，照留），重复读写结果不变
        ix.urls = {};
        ix.error = null;
        ix.checkedAt = null;
        delete ix.detail;
    }
    return store;
}

// 先写临时文件再改名，跑到一半被杀也不会留下半个文件
export function writeAtomic(file, text) {
    let tmp = file + '.tmp-' + process.pid;
    writeFileSync(tmp, text);
    renameSync(tmp, file);
}

export function saveStore(dataDir, store) {
    mkdirSync(dataDir, { recursive: true });
    writeAtomic(join(dataDir, 'store.json'), JSON.stringify(store));
}

// 一家数据源存的东西。旧版本存下来的条目缺字段时补上
//   daily / queries / pages / countries / devices：{ date: ... }
//   crawl（只有 Bing）：{ date: [已收录, ...] }
//   confirmedThrough：已经确认查到哪天（这天及以前没行 = 0）
//   coveredFrom：{ daily, queries, ... } 每类实际请求过的最早日期。coveredFrom 到 confirmedThrough 之间没行 = 0，
//               coveredFrom 之前 = 没数据
//   index：{ urls: { 网址: { ..., checkedAt } }, error, checkedAt }
export function blankData() {
    return { confirmedThrough: null, coveredFrom: {}, daily: {}, queries: {}, pages: {}, countries: {}, devices: {}, crawl: {}, index: { urls: {}, error: null, checkedAt: null } };
}

export function sourceEntry(store, siteKey, source) {
    let site = store.sites[siteKey] ||= {};
    let e = site[source] ||= { property: null, status: 'not_connected', error: null, lastAttemptAt: null, lastSuccessAt: null };
    for (let [k, v] of Object.entries(blankData())) if (e[k] === undefined) e[k] = v;
    return e;
}

// 站点级的 sitemap 网址列表：{ urls, source, fetchedAt, error, errors }
export function siteSitemap(store, siteKey) {
    let site = store.sites[siteKey] ||= {};
    return site.sitemap ||= { urls: [], source: null, fetchedAt: null, error: null, errors: [] };
}

// map: { date: value }；把 [from, to] 里的旧键全部删掉，再写入 fresh 里的键。
// fresh 里落在窗口外的键也照写（Bing 会多给），窗口外的旧键不动。
export function replaceWindow(map, from, to, fresh) {
    for (let k of Object.keys(map)) if (k >= from && k <= to) delete map[k];
    for (let [k, v] of Object.entries(fresh)) map[k] = v;
    return map;
}

// 把 [[date, ...rest]] 变成 { date: rest }
export function rowsToMap(rows) {
    let out = {};
    for (let [d, ...rest] of rows) out[d] = rest;
    return out;
}

// 删掉 date 之后的所有键（确认终点往回退时，之后存过的旧行不能留着当真）
export function pruneAfter(map, date) {
    if (!date) return map;
    for (let k of Object.keys(map)) if (k > date) delete map[k];
    return map;
}

// 覆盖起点只往前扩
export function extendCoverage(entry, kind, from) {
    entry.coveredFrom ||= {};
    entry.coveredFrom[kind] = minDate(entry.coveredFrom[kind], from);
}

export function dateSpan(keys) {
    let ks = [...keys].sort();
    return ks.length ? { from: ks[0], to: ks[ks.length - 1] } : null;
}
