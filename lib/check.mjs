// 连通检查（setup.mjs 第 4 步和 --check）：两家各调一次只读接口，把失败翻译成人话。
//   谷歌：换令牌 + sites.list；Bing：GetUserSites。不写任何数据。
// 返回 { google: 结果, bing: 结果 }，结果 = { src, state, sites?, email?, info? }
//   state：ok | no_key | key_problem | network | error，
//          谷歌另有 no_sites | api_off | bad_private_key | token_rejected | quota | forbidden，Bing 另有 no_sites | bad_key
// describe(lang, 结果) 出一行给人看的文字（i18n.js 里的 check_* 词条）。
import * as google from './google.mjs';
import * as bing from './bing.mjs';
import { loadGoogleKey, loadBingKey } from './keys.mjs';
import { errInfo } from './http.mjs';
import { createRequire } from 'node:module';

let i18n = createRequire(import.meta.url)('../i18n.js');

let ENABLE_URL = 'https://console.cloud.google.com/apis/library/searchconsole.googleapis.com';

let isNetwork = info => info?.code === 'err_network' || info?.code === 'err_timeout';
let stepOf = info => info?.step?.code || null;
let detailOf = info => String(info?.detail || info?.text || '');

// 谷歌的报错 → 状态。拿不准的不说死，留给 describe 列出可能的原因并附原文
//   bad_private_key  本机就签不了名：密钥文件里的私钥无效
//   token_rejected   换令牌被拒（400/401）：密钥被删或停用、本机时钟不准、文件被改过，都有可能
//   api_off          Cloud 项目没启用 Search Console API
//   quota            配额用完、被限流（看报错原文里的 reason）
//   no_sites         没有权限（服务账号没加进站点）
//   forbidden        403 但看不出是哪一种
export function classifyGoogle(info) {
    if (isNetwork(info)) return 'network';
    if (info?.code === 'err_key_sign') return 'bad_private_key';
    let d = detailOf(info), reason = String(info?.reason || '');
    if (stepOf(info) === 'step_google_token' && info.code === 'err_http' && (info.status === 400 || info.status === 401)) return 'token_rejected';
    if (info?.code === 'err_http' && (info.status === 403 || info.status === 429)) {
        if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(d + ' ' + reason)) return 'api_off';
        if (info.status === 429 || /rateLimit|quota|RATE_LIMIT|RESOURCE_EXHAUSTED|dailyLimit/i.test(reason) || /quota|rate limit/i.test(d)) return 'quota';
        if (/forbidden|insufficientPermissions|PERMISSION_DENIED/i.test(reason) || /permission/i.test(d)) return 'no_sites';
        return 'forbidden';
    }
    return 'error';
}

// Bing 的报错 → 状态。先看接口返回的结构化错误码 info.errorCode（lib/bing.mjs、lib/http.mjs 从报错体的 ErrorCode 字段原样取的）：
// 3（InvalidApiKey）才说 Key 不对；是别的码（NotAuthorized 14 等）时，文字里写没写 InvalidApiKey、写了别的 ErrorCode 都按原文给出。
// 没有错误码时才看文字里有没有 InvalidApiKey；不从文字里抠错误码。401 等别的错误按原文给出，不猜成 Key 无效
export function classifyBing(info) {
    if (isNetwork(info)) return 'network';
    if (info?.errorCode != null) return String(info.errorCode).trim() === '3' ? 'bad_key' : 'error';
    return /InvalidApiKey/i.test(detailOf(info)) ? 'bad_key' : 'error';
}

// 谷歌报“API 没启用”时，报错原文里带着去启用的链接（含项目号），有就用它
export function enableUrl(info) {
    let m = /https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"'）)]+/.exec(detailOf(info));
    return m ? m[0].replace(/[.,;]+$/, '') : ENABLE_URL;
}

export async function checkGoogle({ fetchImpl, configDir, now = new Date() }) {
    let key = loadGoogleKey(configDir);
    if (!key.ok) return key.reason.code === 'google_key_missing'
        ? { src: 'google', state: 'no_key' }
        : { src: 'google', state: 'key_problem', info: key.reason };
    let email = key.sa.client_email;
    try {
        let token = await google.getAccessToken(fetchImpl, key.sa, Math.floor(new Date(now).getTime() / 1000));
        let sites = (await google.listSites(fetchImpl, token)).map(s => s.url);
        return sites.length ? { src: 'google', state: 'ok', sites, email } : { src: 'google', state: 'no_sites', sites, email };
    } catch (e) {
        let info = errInfo(e);
        return { src: 'google', state: classifyGoogle(info), info, email };
    }
}

export async function checkBing({ fetchImpl, configDir }) {
    let key = loadBingKey(configDir);
    if (!key.ok) return key.reason.code === 'bing_key_missing'
        ? { src: 'bing', state: 'no_key' }
        : { src: 'bing', state: 'key_problem', info: key.reason };
    try {
        let list = await bing.listSites(fetchImpl, key.key);
        let sites = list.map(s => s.url);
        let unverified = list.filter(s => !s.verified).map(s => s.url);
        return sites.length ? { src: 'bing', state: 'ok', sites, unverified } : { src: 'bing', state: 'no_sites', sites };
    } catch (e) {
        let info = errInfo(e);
        return { src: 'bing', state: classifyBing(info), info };
    }
}

// configured：配了密钥的那几家（没配的不算失败）；ok：至少配了一家，且配了的都通
export async function checkAll(opts) {
    let [g, b] = await Promise.all([checkGoogle(opts), checkBing(opts)]);
    let configured = [g, b].filter(r => r.state !== 'no_key').map(r => r.src);
    let ok = configured.length > 0 && [g, b].every(r => r.state === 'no_key' || r.state === 'ok');
    return { google: g, bing: b, configured, ok };
}

export function describe(lang, r) {
    let t = (k, p) => i18n.t(lang, k, p);
    let src = r.src;
    switch (r.state) {
        case 'ok': {
            let mark = new Set(r.unverified || []);
            return t('check_ok', { src, sites: r.sites.map(u => mark.has(u) ? u + t('check_unverified') : u) });
        }
        case 'no_key': return t('check_no_key', { src });
        case 'key_problem': return t('check_key_problem', { src, reason: r.info });
        case 'network': return t('check_network', { src, error: r.info });
        case 'no_sites':
            if (src === 'google') return t('check_google_no_sites', { email: r.email, detail: r.info ? i18n.msg(lang, r.info) : '' });
            return t('check_bing_no_sites');
        case 'api_off': return t('check_google_api_off', { url: enableUrl(r.info) });
        case 'bad_private_key': return t('check_google_bad_private_key', { detail: i18n.msg(lang, r.info) });
        case 'token_rejected': return t('check_google_token_rejected', { detail: detailOf(r.info) || i18n.msg(lang, r.info) });
        case 'quota': return t('check_google_quota', { detail: i18n.msg(lang, r.info) });
        case 'forbidden': return t('check_google_forbidden', { email: r.email, detail: i18n.msg(lang, r.info) });
        case 'bad_key': return t('check_bing_bad_key', { detail: detailOf(r.info) || i18n.msg(lang, r.info) });
        default: return t('check_other', { src, error: r.info });
    }
}
