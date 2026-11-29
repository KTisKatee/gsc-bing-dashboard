// Google Search Console API，零依赖。
// 服务账号 JWT：https://developers.google.com/identity/protocols/oauth2/service-account#httprest
// 站点列表：GET  https://www.googleapis.com/webmasters/v3/sites              → { siteEntry: [{ siteUrl, permissionLevel }] }
// 查询：    POST https://www.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query
//           → { rows: [{ keys: [...], clicks, impressions, ctr, position }], responseAggregationType, metadata? }
//           dataState:'all' 且按 date 分组时，返回 metadata.firstIncompleteDate（第一个还没统计完的日子）。
//           实测 2026-11-27：final 只给到 11-25；all 给到 11-27，并带 firstIncompleteDate=11-26。
//           实测：0 展示的日子谷歌也给一行（impressions: 0），但不能依赖这一点。
// sitemap： GET  https://www.googleapis.com/webmasters/v3/sites/{siteUrl}/sitemaps → { sitemap: [{ path, isSitemapsIndex, contents:[{submitted, indexed}] }] }
//           实测 contents[].indexed 永远是 "0"，不能用来看收录。
// 网址检查：POST https://searchconsole.googleapis.com/v1/urlInspection/index:inspect { inspectionUrl, siteUrl }
//           → { inspectionResult: { indexStatusResult: { verdict, coverageState, lastCrawlTime, pageFetchState, ... } } }
//           额度：每个资源每天 2000 次、每分钟 600 次。
import { createSign } from 'node:crypto';
import { requestJson, FetchError, registerSecret } from './http.mjs';

let TOKEN_URL = 'https://oauth2.googleapis.com/token';
let API = 'https://www.googleapis.com/webmasters/v3';
let INSPECT_URL = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
let SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
export let ROW_LIMIT = 25000;
let MAX_PAGES = 40;
let queryStep = dims => ({ code: 'step_google_query', dim: dims.join('+') });

let b64url = buf => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

export function signJwt(sa, nowSec) {
    let header = { alg: 'RS256', typ: 'JWT' };
    if (sa.private_key_id) header.kid = sa.private_key_id;
    let claims = { iss: sa.client_email, scope: SCOPE, aud: sa.token_uri || TOKEN_URL, iat: nowSec, exp: nowSec + 3600 };
    let input = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(claims));
    let signer = createSign('RSA-SHA256');
    signer.update(input);
    let sig;
    try {
        sig = signer.sign(sa.private_key);
    } catch (e) {
        throw new FetchError({ code: 'err_key_sign' });
    }
    return input + '.' + b64url(sig);
}

export async function getAccessToken(fetchImpl, sa, nowSec) {
    let assertion = signJwt(sa, nowSec);
    let body = await requestJson(fetchImpl, sa.token_uri || TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString()
    }, { code: 'step_google_token' });
    if (!body.access_token) throw new FetchError({ code: 'err_no_field', step: { code: 'step_google_token' }, field: 'access_token' });
    registerSecret(body.access_token);
    return body.access_token;
}

let auth = token => ({ authorization: 'Bearer ' + token });

export async function listSites(fetchImpl, token) {
    let body = await requestJson(fetchImpl, API + '/sites', { headers: auth(token) }, { code: 'step_google_sites' });
    return (body.siteEntry || [])
        .filter(s => s.permissionLevel !== 'siteUnverifiedUser')
        .map(s => ({ url: s.siteUrl, permission: s.permissionLevel }));
}

// 按维度拉，自动翻页。返回原始 rows；数组上挂 firstIncompleteDate（谷歌给了才有）
export async function query(fetchImpl, token, siteUrl, { startDate, endDate, dimensions, dataState }) {
    let all = [];
    all.firstIncompleteDate = null;
    for (let page = 0; page < MAX_PAGES; page++) {
        let req = { startDate, endDate, dimensions, rowLimit: ROW_LIMIT, startRow: page * ROW_LIMIT };
        if (dataState) req.dataState = dataState;
        let body = await requestJson(fetchImpl, API + '/sites/' + encodeURIComponent(siteUrl) + '/searchAnalytics/query', {
            method: 'POST',
            headers: { ...auth(token), 'content-type': 'application/json' },
            body: JSON.stringify(req)
        }, queryStep(dimensions));
        if (page === 0 && body.metadata?.firstIncompleteDate) all.firstIncompleteDate = body.metadata.firstIncompleteDate;
        let rows = body.rows || [];
        all.push(...rows);
        if (rows.length < ROW_LIMIT) return all;
    }
    throw new FetchError({ code: 'err_too_many_rows', step: queryStep(dimensions), limit: MAX_PAGES * ROW_LIMIT });
}

// 谷歌正常延迟：拿不到 firstIncompleteDate 时，最多认为请求终点前 3 天已经统计完
export let GOOGLE_LAG_DAYS = 3;

function addDays(date, n) {
    return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}

// “已经确认查到哪天”：这天及以前，谷歌没给行的日子就是 0 展示。
//   有 firstIncompleteDate：它的前一天（不超过请求终点）。
//   没有：说明请求范围里没有还在统计的数据点，取 max(拿到的最后一天, 终点 - 3 天)，宁可保守。
export function confirmedThrough(firstIncompleteDate, endDate, lastRowDate) {
    if (firstIncompleteDate) {
        let d = addDays(firstIncompleteDate, -1);
        return d < endDate ? d : endDate;
    }
    let fallback = addDays(endDate, -GOOGLE_LAG_DAYS);
    return lastRowDate && lastRowDate > fallback ? (lastRowDate < endDate ? lastRowDate : endDate) : fallback;
}

// 每日汇总：{ rows: [[date, clicks, impressions, position]]（只含已确认的日子）, confirmedThrough }
// 用 dataState:'all' 拿 firstIncompleteDate，然后丢掉还没统计完的日子（它们会变，下次再拉）
export async function dailyStats(fetchImpl, token, siteUrl, startDate, endDate) {
    let rows = await query(fetchImpl, token, siteUrl, { startDate, endDate, dimensions: ['date'], dataState: 'all' });
    let all = rows.map(r => [r.keys[0], r.clicks, r.impressions, r.position]).sort((a, b) => a[0] < b[0] ? -1 : 1);
    let last = all.length ? all[all.length - 1][0] : null;
    let through = confirmedThrough(rows.firstIncompleteDate, endDate, last);
    return { rows: all.filter(r => r[0] <= through), confirmedThrough: through };
}

// 按天的明细：{ date: [[键, 点击, 展示, 排名]] }。dim = query | page | country | device
export async function dailyBreakdown(fetchImpl, token, siteUrl, startDate, endDate, dim) {
    let rows = await query(fetchImpl, token, siteUrl, { startDate, endDate, dimensions: ['date', dim] });
    let out = {};
    for (let r of rows) (out[r.keys[0]] ||= []).push([r.keys[1], r.clicks, r.impressions, r.position]);
    return out;
}

// 这个资源提交过的 sitemap 地址
export async function listSitemaps(fetchImpl, token, siteUrl) {
    let body = await requestJson(fetchImpl, API + '/sites/' + encodeURIComponent(siteUrl) + '/sitemaps', { headers: auth(token) }, { code: 'step_google_sitemaps' });
    return (body.sitemap || []).map(s => s.path).filter(Boolean);
}

// 检查一个网址的收录状态
export async function inspectUrl(fetchImpl, token, siteUrl, url) {
    let body = await requestJson(fetchImpl, INSPECT_URL, {
        method: 'POST',
        headers: { ...auth(token), 'content-type': 'application/json' },
        body: JSON.stringify({ inspectionUrl: url, siteUrl })
    }, { code: 'step_google_inspect' });
    let r = body?.inspectionResult?.indexStatusResult;
    if (!r) throw new FetchError({ code: 'err_no_field', step: { code: 'step_google_inspect' }, field: 'indexStatusResult' });
    return {
        verdict: r.verdict || null,
        coverageState: r.coverageState || null,
        lastCrawlTime: r.lastCrawlTime || null,
        pageFetchState: r.pageFetchState || null
    };
}
