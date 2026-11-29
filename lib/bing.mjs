// Bing Webmaster API（JSON 端点）。
// 文档：https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi
//   GetUserSites            → { d: [{ Url, IsVerified, ... }] }
//   GetRankAndTrafficStats  → { d: [{ Date, Clicks, Impressions }] }      按天，"The data will be updated every day."，没有排名字段
//   GetQueryStats           → { d: [{ Query, Date, Clicks, Impressions, AvgClickPosition, AvgImpressionPosition }] }  "updated every week"
//   GetPageStats            → 同上，Query 字段里装的是页面网址                                                        "updated every week"
//   GetCrawlStats           → { d: [{ Date, InIndex, CrawledPages, CrawlErrors, Code2xx, Code301, Code302, Code4xx, Code5xx, BlockedByRobotsTxt, InLinks, ... }] } 按天
// 实测 2026-11-27：
//   - 每日流量 0 展示的日子也给一行，日期不带时区后缀（/Date(1795651200000)/，UTC 0 点）。
//   - GetQueryStats 只有一个日期（实测的一个站是 11-20，周五），合计 22 展示，和任何 7 天的每日合计都对不上，统计区间不明。
//     所以页面上不跟范围走，只当“最近一份词报”。
// 日期格式："/Date(1316156400000-0700)/"，毫秒是 UTC 时间戳，后面的 -0700 是该时刻所在时区。
import { requestJson, FetchError } from './http.mjs';

let BASE = 'https://ssl.bing.com/webmaster/api.svc/json/';

// "/Date(1316156400000-0700)/" → '2011-09-16'（按后缀时区换算成当地日历日期；没有后缀按 UTC）
export function parseBingDate(s) {
    let m = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/.exec(String(s ?? '').trim());
    if (!m) return null;
    let ms = Number(m[1]);
    if (m[2]) {
        let sign = m[2][0] === '-' ? -1 : 1;
        let off = sign * (Number(m[2].slice(1, 3)) * 60 + Number(m[2].slice(3, 5)));
        ms += off * 60000;
    }
    return new Date(ms).toISOString().slice(0, 10);
}

function url(method, apiKey, params = {}) {
    let q = new URLSearchParams({ ...params, apikey: apiKey });
    return BASE + method + '?' + q.toString();
}

async function call(fetchImpl, apiKey, method, params, what) {
    let body = await requestJson(fetchImpl, url(method, apiKey, params), { headers: { accept: 'application/json' } }, what);
    if (body && typeof body === 'object' && 'ErrorCode' in body && !('d' in body))
        throw new FetchError({ code: 'err_api', step: what, errorCode: body.ErrorCode, detail: body.Message ? body.Message + ' (ErrorCode ' + body.ErrorCode + ')' : 'ErrorCode ' + body.ErrorCode });
    if (!body || !Array.isArray(body.d)) throw new FetchError({ code: 'err_bad_format', step: what });
    return body.d;
}

export async function listSites(fetchImpl, apiKey) {
    let d = await call(fetchImpl, apiKey, 'GetUserSites', {}, { code: 'step_bing_sites' });
    return d.map(s => ({ url: s.Url, verified: s.IsVerified !== false }));
}

// 每行都要能解析出日期；有坏行就整次算失败，不静默丢（丢了会把那几天当成 0）
function datedRows(d, method, what) {
    let bad = 0, out = [];
    for (let r of d) {
        let date = parseBingDate(r?.Date);
        if (!date) { bad++; continue; }
        out.push([date, r]);
    }
    if (bad) throw new FetchError({ code: 'err_bad_dates', step: what, method, total: d.length, bad, sample: String(d.find(r => !parseBingDate(r?.Date))?.Date).slice(0, 40) });
    return out;
}

// 每日点击/展示。Bing 不给日期参数，返回它手上的全部历史（大约半年）
export async function dailyStats(fetchImpl, apiKey, siteUrl) {
    let what = { code: 'step_bing_daily' };
    let d = await call(fetchImpl, apiKey, 'GetRankAndTrafficStats', { siteUrl }, what);
    let byDate = new Map;
    for (let [date, r] of datedRows(d, 'GetRankAndTrafficStats', what)) {
        // 同一天出现多行（理论上不会）就相加
        let prev = byDate.get(date) || [date, 0, 0, null];
        byDate.set(date, [date, prev[1] + (r.Clicks || 0), prev[2] + (r.Impressions || 0), null]);
    }
    return [...byDate.values()].sort((a, b) => a[0] < b[0] ? -1 : 1);
}

// 搜索词或页面统计（按 Bing 给的日期分份）。返回 { 'YYYY-MM-DD': [[键, 点击, 展示, 平均展示排名], ...] }
async function weekly(fetchImpl, apiKey, siteUrl, method, what) {
    let d = await call(fetchImpl, apiKey, method, { siteUrl }, what);
    let out = {};
    for (let [date, r] of datedRows(d, method, what)) {
        if (r.Query == null) continue;
        let pos = r.AvgImpressionPosition > 0 ? r.AvgImpressionPosition : null;
        (out[date] ||= []).push([String(r.Query), r.Clicks || 0, r.Impressions || 0, pos]);
    }
    return out;
}

export function queryStats(fetchImpl, apiKey, siteUrl) {
    return weekly(fetchImpl, apiKey, siteUrl, 'GetQueryStats', { code: 'step_bing_queries' });
}

export function pageStats(fetchImpl, apiKey, siteUrl) {
    return weekly(fetchImpl, apiKey, siteUrl, 'GetPageStats', { code: 'step_bing_pages' });
}

// 每天的抓取/收录统计：{ date: [已收录, 抓取页数, 抓取错误, 2xx, 301, 302, 4xx, 5xx, robots 拦截, 外链] }
export let CRAWL_FIELDS = ['InIndex', 'CrawledPages', 'CrawlErrors', 'Code2xx', 'Code301', 'Code302', 'Code4xx', 'Code5xx', 'BlockedByRobotsTxt', 'InLinks'];
export async function crawlStats(fetchImpl, apiKey, siteUrl) {
    let what = { code: 'step_bing_crawl' };
    let d = await call(fetchImpl, apiKey, 'GetCrawlStats', { siteUrl }, what);
    let out = {};
    for (let [date, r] of datedRows(d, 'GetCrawlStats', what)) out[date] = CRAWL_FIELDS.map(k => Number(r[k]) || 0);
    return out;
}
