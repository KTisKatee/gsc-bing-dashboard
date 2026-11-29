// 站点配对：GSC 的 'sc-domain:x.com' / 'https://x.com/' / 'https://www.x.com/' 和 Bing 的 'https://x.com/' 都归到 'x.com'。

export function siteKey(property) {
    let s = String(property || '').trim().toLowerCase();
    if (!s) return null;
    if (s.startsWith('sc-domain:')) s = s.slice('sc-domain:'.length);
    else {
        try { s = new URL(s).hostname; } catch { s = s.replace(/^[a-z]+:\/\//, '').split('/')[0]; }
    }
    s = s.replace(/\.$/, '').replace(/^www\./, '');
    return s || null;
}

// 同一个域名在一边有多个资源时选哪个：网域资源 > https > http；同级按字母
function rank(property) {
    let p = property.toLowerCase();
    if (p.startsWith('sc-domain:')) return 0;
    if (p.startsWith('https://') && !/^https:\/\/www\./.test(p)) return 1;
    if (p.startsWith('https://')) return 2;
    return 3;
}

export function pickProperty(list) {
    return [...list].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))[0];
}

// google / bing: 属性网址数组，或 null（这一边没拿到列表，比如密钥缺失或拉失败）
// known: 以前存过的站点键（发现失败时不让旧站消失）
// 返回 [{ key, google: 属性|null, bing: 属性|null }]，按键排序
export function pairSites(google, bing, known = []) {
    let map = new Map;
    let add = (side, list) => {
        for (let p of list || []) {
            let k = siteKey(p);
            if (!k) continue;
            let e = map.get(k) || { key: k, google: [], bing: [] };
            e[side].push(p);
            map.set(k, e);
        }
    };
    add('google', google);
    add('bing', bing);
    for (let k of known) if (!map.has(k)) map.set(k, { key: k, google: [], bing: [] });
    return [...map.values()]
        .map(e => ({ key: e.key, google: e.google.length ? pickProperty(e.google) : null, bing: e.bing.length ? pickProperty(e.bing) : null }))
        .sort((a, b) => a.key < b.key ? -1 : 1);
}
