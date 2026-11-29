// 抓别人控制的网址（sitemap、首页、站点图标、每页标题）时的安全闸。
// 这是开源工具，会在别人电脑上定时跑；sitemap 内容、首页里的图标链接、跳转目标都可能被别人改，
// 所以每一次实际连接前都要过这道闸：
//   只连 http/https 的 80、443 端口；主机先用 DNS 解析（主机名本身是 IP 也一样判断），
//   解析出来只要有一个地址是本机、内网、链路本地（含云元数据 169.254.169.254）、CGNAT、组播、保留地址，就不连；
//   不让 fetch 自己跟跳转（redirect: 'manual'），自己跟最多 5 跳，每一跳都重新过闸；
//   site 给了站点键时（首页、标题），跳转后必须还是这个站（带不带 www 都算，允许 http→https，不许 https→http）。
// 已知做不到的：这里先解析、检查，fetch 连接时会自己再解析一次；对方 DNS 两次给不同答案（DNS rebinding）时
// 第二次的地址没被检查。要堵这个得把检查后的地址钉进连接（自定义 dispatcher / http.request 的 lookup），这次没做。
// DNS 查询（lookup）和 fetch 都由调用方注入（测试里是假的，不连真网）。
import dns from 'node:dns';
import { isIP } from 'node:net';
import { FetchError } from './http.mjs';

export let MAX_REDIRECTS = 5;
let REDIRECT = new Set([301, 302, 303, 307, 308]);
let PORTS = new Set(['', '80', '443']);

// 默认用系统 DNS。调用时才取 dns.promises.lookup（测试里会把它换成直接报错，防止漏注入时真去查）
let systemLookup = (host, opts) => dns.promises.lookup(host, opts);

// 调用方给的可以是裸 fetch 函数，也可以是 { fetch, lookup, budget }
export function toNet(x) {
    if (typeof x === 'function') return { fetch: x, lookup: systemLookup, budget: null };
    return { ...x, lookup: x?.lookup || systemLookup, budget: x?.budget || null };
}

// 网址是不是这个站自己的（站点键是去掉 www. 的域名；sitemap 里可能带 www.）
export function sameSite(url, key) {
    let u;
    try { u = new URL(url); } catch { return false; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    let host = u.hostname.toLowerCase().replace(/\.$/, '');
    let k = String(key || '').toLowerCase();
    return !!k && (host === k || host === 'www.' + k);
}

// ---------- 地址判断 ----------

let v4num = s => s.split('.').reduce((n, x) => n * 256 + Number(x), 0);
let V4_BLOCKED = [
    ['0.0.0.0', 8],        // “本网络”
    ['10.0.0.0', 8],       // 私网
    ['100.64.0.0', 10],    // CGNAT
    ['127.0.0.0', 8],      // 回环
    ['169.254.0.0', 16],   // 链路本地（含云元数据 169.254.169.254）
    ['172.16.0.0', 12],    // 私网
    ['192.0.0.0', 24],     // IETF 协议分配
    ['192.0.2.0', 24],     // 文档用
    ['192.168.0.0', 16],   // 私网
    ['198.18.0.0', 15],    // 基准测试
    ['198.51.100.0', 24],  // 文档用
    ['203.0.113.0', 24],   // 文档用
    ['224.0.0.0', 4],      // 组播
    ['240.0.0.0', 4]       // 保留（含 255.255.255.255 广播）
].map(([a, bits]) => [v4num(a), bits]);

function blockedV4(n) {
    return V4_BLOCKED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
}

// IPv6 文本 → 8 组 16 位数字（只在 isIP(...) === 6 之后调用）
function v6groups(s) {
    let m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (m) {
        let n = v4num(m[2]);
        s = m[1] + Math.floor(n / 65536).toString(16) + ':' + (n % 65536).toString(16);
    }
    let [a, b] = s.split('::');
    let head = a ? a.split(':') : [], tail = b ? b.split(':') : [];
    let mid = s.includes('::') ? Array(8 - head.length - tail.length).fill('0') : [];
    return [...head, ...mid, ...tail].map(x => parseInt(x, 16));
}

function blockedV6(g) {
    let zero = (from, to) => g.slice(from, to).every(x => x === 0);
    let embedded = (hi, lo) => blockedV4(hi * 65536 + lo);
    if (zero(0, 6)) return true;                                     // ::、::1、IPv4 兼容地址 ::a.b.c.d
    if (zero(0, 5) && g[5] === 0xffff) return true;                  // IPv4 映射地址 ::ffff:a.b.c.d
    if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return embedded(g[6], g[7]); // NAT64：看里面的 IPv4
    if (g[0] === 0x64 && g[1] === 0xff9b) return true;               // 64:ff9b:1::/48 本地用
    if (g[0] === 0x100 && zero(1, 4)) return true;                   // 100::/64 丢弃
    if (g[0] === 0x2001 && g[1] === 0) return true;                  // Teredo（里面的地址是混淆过的，看不出来）
    if (g[0] === 0x2001 && g[1] === 0xdb8) return true;              // 文档用
    if (g[0] === 0x2002) return embedded(g[1], g[2]);                // 6to4：看里面的 IPv4
    if ((g[0] & 0xfe00) === 0xfc00) return true;                     // fc00::/7 唯一本地
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true; // fe80::/10 链路本地、fec0::/10 站点本地
    if ((g[0] & 0xff00) === 0xff00) return true;                     // 组播
    return (g[0] & 0xe000) !== 0x2000;                               // 其余只认全球单播 2000::/3
}

// 这个 IP 能不能连：不是 IP 也算不能
export function blockedAddress(ip) {
    let s = String(ip || '').replace(/^\[|\]$/g, '').split('%')[0];
    let v = isIP(s);
    if (v === 4) return blockedV4(v4num(s));
    if (v === 6) return blockedV6(v6groups(s.toLowerCase()));
    return true;
}

// DNS 查询不认 signal：超时时不等它
function abortable(p, signal) {
    if (!signal) return p;
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
        let onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        p.then(v => { signal.removeEventListener('abort', onAbort); resolve(v); },
            e => { signal.removeEventListener('abort', onAbort); reject(e); });
    });
}

// 连接之前的检查：协议、端口、解析出来的每个地址。通过返回 URL 对象，不通过抛 FetchError。
// DNS 本身出错（查不到）原样抛出，由调用方记成网络错误
export async function vetUrl(net, href, step, signal) {
    let n = toNet(net);
    let u;
    try { u = new URL(href); } catch { throw new FetchError({ code: 'err_blocked_url', step, url: String(href).slice(0, 200) }); }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !PORTS.has(u.port)) throw new FetchError({ code: 'err_blocked_url', step, url: u.href.slice(0, 200) });
    let host = u.hostname.replace(/^\[|\]$/g, '');
    let addrs = isIP(host) ? [host] : (await abortable(Promise.resolve(n.lookup(host, { all: true })), signal) || [])
        .map(a => typeof a === 'string' ? a : a?.address);
    if (!addrs.length) throw new FetchError({ code: 'err_network', step, detail: 'DNS: no address for ' + host });
    let bad = addrs.find(blockedAddress);
    if (bad !== undefined) throw new FetchError({ code: 'err_blocked_addr', step, host, addr: String(bad) });
    return u;
}

export async function cancelBody(res) {
    try { await res?.body?.cancel(); } catch { /* 忽略 */ }
}

export let isBudgetStop = e => e?.info?.code === 'meta_budget';

// 过闸的请求：每一跳先 vetUrl 再连；最多跟 maxRedirects 跳。
// init 原样交给 fetch（signal、headers），redirect 一律 manual。
// site：给了就要求每一跳都是这个站（首页、标题用）；不给就允许跨站（图标、sitemap），但同样过地址检查。
// net.budget 有的话先扣一次（一次逻辑请求算一次，跳转不另扣；跳转最多 5 次）。
// 返回 { res, url }：url 是最后那一跳的地址（跳转后的相对地址按它解析）
export async function safeFetch(net, href, init = {}, { step, site = null, maxRedirects = MAX_REDIRECTS } = {}) {
    let n = toNet(net);
    if (n.budget && !n.budget.take()) throw new FetchError({ code: 'meta_budget' });
    let url = href, prev = null;
    for (let hop = 0; ; hop++) {
        let u = await vetUrl(n, url, step, init.signal);
        if (site && (!sameSite(u.href, site) || (prev?.protocol === 'https:' && u.protocol === 'http:')))
            throw new FetchError({ code: 'err_redirect_offsite', step, url: u.href.slice(0, 200) });
        let res = await n.fetch(u.href, { ...init, redirect: 'manual' });
        let loc = REDIRECT.has(res.status) ? res.headers.get('location') : null;
        if (!loc) return { res, url: u.href };
        await cancelBody(res);
        if (hop >= maxRedirects) throw new FetchError({ code: 'err_redirect_many', step, n: maxRedirects });
        try { url = new URL(loc, u.href).href; } catch { throw new FetchError({ code: 'err_blocked_url', step, url: String(loc).slice(0, 200) }); }
        prev = u;
    }
}

// 边读边数：读到 max 字节就停并取消流（不管有没有 Content-Length、报的对不对）。
// 返回 { bytes（最多 max 字节）, over（后面还有没读的） }
export async function readCapped(res, max) {
    let reader = res.body?.getReader?.();
    if (!reader) return { bytes: new Uint8Array(0), over: false };
    let chunks = [], total = 0, over = false;
    try {
        for (;;) {
            let { done, value } = await reader.read();
            if (done) break;
            if (total + value.length > max) {
                chunks.push(value.subarray(0, max - total));
                total = max;
                over = true;
                break;
            }
            chunks.push(value);
            total += value.length;
        }
    } finally {
        if (over) { try { await reader.cancel(); } catch { /* 忽略 */ } }
        else { try { reader.releaseLock(); } catch { /* 忽略 */ } }
    }
    let bytes = new Uint8Array(total), at = 0;
    for (let c of chunks) { bytes.set(c, at); at += c.length; }
    return { bytes, over };
}
