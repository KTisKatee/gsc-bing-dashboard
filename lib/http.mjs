// 发请求 + 把错误整理成“代码 + 参数”（页面按语言翻译，终端日志用中文），且绝不带出密钥。
// 对方接口原样返回的报错原文（HTTP 状态、英文消息）放在 detail 里，原样显示，不翻译。
import { createRequire } from 'node:module';

let i18n = createRequire(import.meta.url)('../i18n.js');

let secrets = new Set;

// 拿到密钥后登记一下，之后所有给人看的错误文字都会把它抹掉。
// 少于 4 个字符的不做子串替换：这么短的不会是真密钥（setup 已经提示格式不对），替换了反而会把整段文字打成 ***
let MIN_SECRET = 4;
export function registerSecret(s) {
    if (s && typeof s === 'string') secrets.add(s);
}

export function clearSecrets() {
    secrets.clear();
}

export function redact(text) {
    let s = String(text ?? '');
    s = s.replace(/([?&](?:apikey|access_token|key)=)[^&\s"']+/gi, '$1***');
    s = s.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/g, '$1***');
    s = s.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '***PRIVATE KEY***');
    for (let sec of secrets) if (sec.length >= MIN_SECRET) s = s.split(sec).join('***');
    return s;
}

// 把一条信息（{ code, ...参数 }）里给人看的字符串都脱敏。code（含 step.code 这类嵌套的，是字典键）、errorCode（接口给的错误码）是内部标识，不动
let INTERNAL = new Set(['code', 'errorCode']);
export function redactInfo(v) {
    if (typeof v === 'string') return redact(v);
    if (Array.isArray(v)) return v.map(redactInfo);
    if (v && typeof v === 'object') {
        let out = {};
        for (let [k, x] of Object.entries(v)) out[k] = INTERNAL.has(k) ? x : redactInfo(x);
        return out;
    }
    return v;
}

// info：{ code, ...参数 }，code 是 i18n.js 字典里的键。message 是中文版（终端日志、正则匹配用）
export class FetchError extends Error {
    constructor(info, extra = {}) {
        let clean = redactInfo(typeof info === 'string' ? { code: 'raw', text: info } : info);
        super(i18n.msg('zh', clean));
        this.name = 'FetchError';
        this.info = clean;
        this.status = extra.status ?? null;
    }
}

// 任意错误 → 存进数据里的信息（已脱敏）
export function errInfo(e) {
    if (e?.info) return redactInfo(e.info);
    return { code: 'raw', text: redact(e?.message || String(e)) };
}

// 一条信息的中文版（终端日志用）
export function zh(info) {
    return i18n.msg('zh', info);
}

// fetchImpl 由调用方注入（测试里是假 fetch）。
// 非 2xx、超时、网络错，都抛 FetchError，信息里写清楚是哪一步（step = { code: step_*, ... }）。
let STEP_REQUEST = { code: 'step_request' };
let stepOf = what => typeof what === 'string' ? { code: 'raw', text: what } : what || STEP_REQUEST;

async function send(fetchImpl, url, init, what) {
    let step = stepOf(what);
    let res;
    try {
        res = await fetchImpl(url, { signal: AbortSignal.timeout(30000), ...init });
    } catch (e) {
        // 过闸请求（netguard）自己抛的 FetchError（地址不让连、跳转太多……）原样往上抛
        if (e instanceof FetchError) throw e;
        if (e?.name === 'TimeoutError') throw new FetchError({ code: 'err_timeout', step });
        throw new FetchError({ code: 'err_network', step, detail: String(e?.message || e) });
    }
    let text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!res.ok) {
        let detail = extractError(body) || text.slice(0, 200) || res.statusText || '';
        let reason = extractReason(body);
        let errorCode = bingErrorCode(body);
        throw new FetchError({ code: 'err_http', step, status: res.status, detail, ...(reason ? { reason } : {}), ...(errorCode != null ? { errorCode } : {}) }, { status: res.status });
    }
    return { text, body };
}

// 返回解析后的 JSON；不是 JSON 也算失败
export async function requestJson(fetchImpl, url, init = {}, what = STEP_REQUEST) {
    let { text, body } = await send(fetchImpl, url, init, what);
    if (body === null) throw new FetchError({ code: 'err_not_json', step: stepOf(what), detail: text.slice(0, 120) });
    return body;
}

// 返回原始文本（抓 sitemap.xml 用）
export async function requestText(fetchImpl, url, init = {}, what = STEP_REQUEST) {
    return (await send(fetchImpl, url, init, what)).text;
}

function extractError(body) {
    if (!body || typeof body !== 'object') return '';
    // 谷歌：{ error: { code, message, status } } 或 OAuth 的 { error, error_description }
    if (body.error && typeof body.error === 'object') return body.error.message || body.error.status || '';
    // 括号用半角：这是对方接口的原文，中英文界面都原样显示
    if (typeof body.error === 'string') return body.error + (body.error_description ? ' (' + body.error_description + ')' : '');
    // Bing：{ ErrorCode, Message }
    if (body.Message) return body.Message + (body.ErrorCode != null ? ' (ErrorCode ' + body.ErrorCode + ')' : '');
    return '';
}

// Bing 报错体里的错误码 { ErrorCode, Message }：原样留下（结构化字段），分类时只认它，不从文字里找
export function bingErrorCode(body) {
    if (!body || typeof body !== 'object' || !('ErrorCode' in body)) return null;
    let c = body.ErrorCode;
    return typeof c === 'number' || typeof c === 'string' ? c : null;
}

// 谷歌报错里的机器可读原因：error.errors[].reason（rateLimitExceeded、forbidden…）、error.details[].reason（RATE_LIMIT_EXCEEDED…）、
// 都没有时用 error.status（PERMISSION_DENIED、RESOURCE_EXHAUSTED…）。用来区分“没权限”和“配额 / 限流”
function extractReason(body) {
    let e = body && typeof body === 'object' && body.error && typeof body.error === 'object' ? body.error : null;
    if (!e) return '';
    let list = [];
    for (let x of [...(Array.isArray(e.errors) ? e.errors : []), ...(Array.isArray(e.details) ? e.details : [])])
        if (x && typeof x.reason === 'string' && x.reason) list.push(x.reason);
    if (typeof e.status === 'string' && e.status) list.push(e.status);
    return [...new Set(list)].join(', ');
}
