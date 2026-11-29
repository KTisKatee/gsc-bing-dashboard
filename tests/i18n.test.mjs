// 双语字典、比较小字只在有真变化时显示、“需要注意”清单、状态码翻译、默认 28 天、数据版本。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

let req = createRequire(import.meta.url);
let I = req('../i18n.js');
let C = req('../calc.js');
let repo = dirname(dirname(fileURLToPath(import.meta.url)));
let read = f => readFileSync(join(repo, f), 'utf8');
let zh = m => I.msg('zh', m);
let en = m => I.msg('en', m);

// ---------- 字典 ----------

test('字典：中文、英文两套的键完全一致', () => {
    let z = Object.keys(I.DICT.zh).sort(), e = Object.keys(I.DICT.en).sort();
    assert.deepEqual(z.filter(k => !e.includes(k)), [], '英文缺这些键');
    assert.deepEqual(e.filter(k => !z.includes(k)), [], '中文缺这些键');
    // 同一个键两边要么都是字符串、要么都是函数，占位符也一样
    for (let k of z) {
        let a = I.DICT.zh[k], b = I.DICT.en[k];
        if (typeof a === 'string' && typeof b === 'string') {
            let ph = s => (s.match(/\{\w+\}/g) || []).sort().join(',');
            assert.equal(ph(a), ph(b), k + ' 两种语言的占位符不一样');
        }
    }
});

// 页面、计算层、抓取层用到的每个键：t('键')、t(lang, '键')、{ code: '键' }、提示键 'hint_*'
function usedKeys() {
    let files = ['app.js', 'calc.js', 'i18n.js', ...readdirSync(join(repo, 'lib')).filter(f => f.endsWith('.mjs')).map(f => 'lib/' + f)];
    let keys = new Map;
    let add = (k, f) => { if (!keys.has(k)) keys.set(k, f); };
    for (let f of files) {
        // 去掉注释再扫；键后面必须紧跟 , 或 )，拼字符串的（'src_' + k）不算
        let src = read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        for (let re of [/\bt\(\s*'(\w+)'\s*[,)]/g, /\bt\(\s*lang,\s*'(\w+)'\s*[,)]/g, /\bcode:\s*'(\w+)'/g, /'(hint_\w+)'/g]) for (let m of src.matchAll(re)) add(m[1], f);
    }
    // 拼出来的几类键：来源名、设备名
    for (let s of ['google', 'bing']) add('src_' + s, 'i18n.js');
    for (let d of ['desktop', 'mobile', 'tablet']) add('dev_' + d, 'i18n.js');
    return keys;
}

test('字典：页面和抓取层用到的每个键都在字典里（扫源码里的取词调用和 code）', () => {
    let keys = usedKeys();
    assert.ok(keys.size > 150, '扫到的键太少，正则可能失效了：' + keys.size);
    let missing = [...keys].filter(([k]) => !(k in I.DICT.zh) || !(k in I.DICT.en)).map(([k, f]) => k + '（' + f + '）');
    assert.deepEqual(missing, []);
    // 页面里取词一律写字面键，不拼字符串（拼的扫不到）
    let app = read('app.js');
    assert.deepEqual([...app.matchAll(/\btx\.t\(\s*([^'\s])/g)].map(m => m[0]), [], 'tx.t() 的键要写成字面字符串');
});

test('app.js、calc.js 的代码里不再直接写中文显示文字（注释除外）', () => {
    for (let f of ['app.js', 'calc.js']) {
        let code = read(f).replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.replace(/\/\/.*$/, ''));
        let bad = code.map((l, i) => [i + 1, l]).filter(([, l]) => /[一-鿿]/.test(l));
        assert.deepEqual(bad, [], f + ' 里还有中文');
    }
});

// ---------- 状态码翻译 ----------

test('状态码 → 两种语言的文字：抓取时存的代码 + 参数，对方的原文原样带上', () => {
    let http = { code: 'err_http', step: { code: 'step_bing_sites' }, status: 401, detail: 'InvalidApiKey (ErrorCode 3)' };
    assert.equal(zh(http), 'Bing 读取站点列表失败，HTTP 401：InvalidApiKey (ErrorCode 3)');
    assert.equal(en(http), 'Bing site list failed: HTTP 401: InvalidApiKey (ErrorCode 3)');
    let key = { code: 'google_key_missing', path: '~/.config/search-board/google-sa.json' };
    assert.equal(zh(key), '没找到谷歌密钥文件 ~/.config/search-board/google-sa.json。在终端里运行 node setup.mjs 配好（手动配置的办法见 README）');
    assert.match(en(key), /^Google key file ~\/\.config\/search-board\/google-sa\.json not found\. Run node setup\.mjs/);
    assert.match(zh({ code: 'bing_key_missing', path: 'x' }), /运行 node setup\.mjs/);
    assert.match(en({ code: 'bing_key_missing', path: 'x' }), /Run node setup\.mjs/);
    // 403 的提示跟在原因后面
    let forbidden = { code: 'err_http', step: { code: 'step_google_query', dim: 'date' }, status: 403, detail: 'User does not have sufficient permission', hint: 'hint_google_403' };
    assert.equal(zh(forbidden), '谷歌查询每日汇总失败，HTTP 403：User does not have sufficient permission（多半是服务账号邮箱还没加到这个资源的用户里，见 README）');
    assert.match(en(forbidden), /^Google daily totals query failed: HTTP 403: User does not have sufficient permission \(most likely/);
    // 套娃：被限流 → 里面是 HTTP 429
    let thr = { code: 'url_throttled', cause: { code: 'err_http', step: { code: 'step_google_inspect' }, status: 429, detail: 'Quota exceeded' } };
    assert.equal(zh(thr), '被限流，这次没查到：谷歌网址检查失败，HTTP 429：Quota exceeded');
    assert.equal(en(thr), 'Throttled, not checked this time: Google URL inspection failed: HTTP 429: Quota exceeded');
    // 状态条：未配置密钥、拉取失败带旧数据
    let st = { code: 'st_error', src: 'bing', noKey: true, error: { code: 'bing_key_empty', path: '~/x' }, lastSuccess: null, through: null };
    assert.equal(zh(st), 'Bing 未配置密钥：Bing 密钥文件 ~/x 是空的。还没有成功拉过，没有数据');
    assert.equal(en(st), 'Bing key not set up: Bing key file ~/x is empty. Never fetched successfully, no data');
    let old = { code: 'st_error', src: 'google', noKey: false, error: '超时', lastSuccess: '2026-11-25', through: '2026-11-23' };
    assert.equal(en(old), 'Google fetch failed: 超时. Showing data fetched on Nov\u00a025 (through Nov\u00a023)');
    // 复数
    assert.equal(en({ code: 'attn_stale', days: 1 }), 'The scheduled fetch has not run for 1 day');
    assert.equal(en({ code: 'attn_stale', days: 3 }), 'The scheduled fetch has not run for 3 days');
    // 旧版数据里的字符串、不认识的代码：原样显示，不崩
    assert.equal(en('这个站在 Bing 站长工具里还没验证'), '这个站在 Bing 站长工具里还没验证');
    assert.equal(en({ code: 'no_such_code', detail: 'raw text' }), 'raw text');
    assert.equal(en(null), '');
});

test('抓取层存下来的报错是代码 + 参数（中文版只用来打日志）', async () => {
    let { FetchError, errInfo, registerSecret } = await import('../lib/http.mjs');
    let { loadGoogleKey } = await import('../lib/keys.mjs');
    registerSecret('topsecret-abc');
    let e = new FetchError({ code: 'err_api', step: { code: 'step_bing_daily' }, detail: 'bad key topsecret-abc' });
    assert.equal(e.message, 'Bing 读取每日流量失败：bad key ***');
    assert.deepEqual(errInfo(e), { code: 'err_api', step: { code: 'step_bing_daily' }, detail: 'bad key ***' });
    assert.deepEqual(errInfo(new Error('boom')), { code: 'raw', text: 'boom' });
    let r = loadGoogleKey('/nonexistent-dir-for-test');
    assert.equal(r.ok, false);
    assert.equal(r.reason.code, 'google_key_missing');
});

// ---------- 格式化 ----------

test('数字、日期、国家、设备随语言', () => {
    assert.equal(I.num('en', 1654), '1,654');
    assert.equal(I.num('zh', 1654), '1,654');
    assert.equal(I.shortDate('en', '2026-11-27'), 'Nov 27');
    // 照参考图：中文横轴写 11-27
    assert.equal(I.shortDate('zh', '2026-11-27'), '11-27');
    assert.equal(I.shortDate('en', '2026-01-05'), 'Jan 5');
    assert.equal(I.countryName('zh', 'usa'), '美国');
    assert.equal(I.countryName('en', 'usa'), 'United States');
    assert.equal(I.countryName('en', 'swe'), 'Sweden');
    assert.equal(I.countryName('en', 'qqq'), 'QQQ');          // 拿不到时显示代码
    assert.equal(I.countryName('en', 'zzz'), 'Unknown region');
    assert.equal(I.deviceName('en', 'MOBILE'), 'Mobile');
    assert.equal(I.deviceName('en', 'watch'), 'watch');
});

test('默认语言：本机记下的选择优先，否则 navigator.language 以 zh 开头用中文，其他英文', () => {
    assert.equal(I.pickLang(null, 'zh-CN'), 'zh');
    assert.equal(I.pickLang(undefined, 'zh-TW'), 'zh');
    assert.equal(I.pickLang(null, 'en-US'), 'en');
    assert.equal(I.pickLang(null, 'sv-SE'), 'en');
    assert.equal(I.pickLang(null, undefined), 'en');
    assert.equal(I.pickLang('en', 'zh-CN'), 'en');
    assert.equal(I.pickLang('zh', 'en-US'), 'zh');
    assert.equal(I.pickLang('fr', 'zh-CN'), 'zh');   // 记下的值不认识就忽略
    assert.deepEqual(I.HTML_LANG, { zh: 'zh-CN', en: 'en' });
    // 页面开机时用它决定语言，切换时写回 localStorage、改 <html lang>
    let app = read('app.js');
    assert.match(app, /lang: I\.pickLang\(prefs\.lang, navigator\.language\)/);
    assert.match(app, /document\.documentElement\.lang = I\.HTML_LANG\[lang\]/);
    assert.match(app, /savePrefs\(\{[^}]*lang: next\.lang/);
});

// ---------- 比较小字 ----------

test('比较小字：真百分比、排名升降、上一段为 0 而这段 > 0（“新增”）才在格子里显示；持平、没有数据、只有 N 天都不显示', () => {
    assert.equal(C.showsChange(C.change(150, 100)), true);
    assert.equal(C.showsChange(C.change(95, 100)), true);
    assert.equal(C.showsChange(C.change(3, 6, true)), true);
    assert.equal(C.showsChange(C.change(5.2, 4, true)), true);
    assert.equal(C.showsChange(C.change(100, 100)), false);   // 持平
    assert.equal(C.showsChange(C.change(0, 0)), false);       // 两段都是 0
    assert.equal(C.showsChange(C.change(5, 0)), true);        // 上一段为 0、这段 > 0：新增
    assert.equal(zh(C.change(5, 0)), '新增');
    assert.equal(en(C.change(5, 0)), 'New');
    assert.equal(C.showsChange(C.change(5, null)), false);    // 上一段没有数据
    assert.equal(C.showsChange({ kind: 'na', code: 'chg_prev_partial', days: 4 }), false);
    assert.equal(C.showsChange(undefined), false);
});

test('比较小字：没标的原因在区块底部合成一句，按原因数个数；“只有 N 天”按天数分开', () => {
    let cells = [
        { change: C.change(150, 100) }, { change: C.change(5, 0) }, { change: C.change(7, 0) },
        { change: C.change(100, 100) }, { change: { kind: 'na', code: 'chg_prev_partial', days: 4 } },
        { change: { kind: 'na', code: 'chg_prev_partial', days: 2 } }, { change: undefined }, { change: C.change(3, 6, true) }, {}
    ];
    let s = C.naSummary(cells);
    // 上一段为 0 的两个是“新增”，显示在格子里，不进汇总
    assert.equal(s.total, 3);
    assert.equal(zh(s), '有 3 个数字没标对比（持平：1 个，上一段只有 4 天数据：1 个，上一段只有 2 天数据：1 个），鼠标停在数字上看原因');
    assert.equal(en(s), '3 numbers have no comparison (unchanged: 1, previous period has only 4 days of data: 1, previous period has only 2 days of data: 1). Hover a number for the reason.');
    assert.equal(C.naSummary([{ change: C.change(150, 100) }, { change: null }]), null);
    assert.equal(C.naSummary([{ change: C.change(5, 0) }, { change: C.change(0, 0) }]), null);
    // 悬停里的原因
    assert.equal(I.t('zh', 'chg_title_na', { change: C.change(5, null) }), '没标对比：上一段没有数据');
    assert.equal(I.t('en', 'chg_title_pct', C.change(150, 100)), '50% more than the previous period');
    assert.equal(I.t('zh', 'chg_title_pos', C.change(3, 6, true)), '排名上升 3.0 位');
});

// ---------- “需要注意”清单 ----------

function mk(daily, status, extra) {
    let last = daily.length ? daily[daily.length - 1][0] : null;
    return Object.assign({ status, error: null, property: 'p', lastSuccessAt: '2026-11-24T08:00:00.000Z', coveredFrom: '2026-11-01', firstDate: daily[0] ? daily[0][0] : null, dataThrough: last, confirmedThrough: last, daily }, extra || {});
}
function attnBoard() {
    let gDaily = [['2026-11-20', 3, 30, 5], ['2026-11-23', 1, 20, 4]];
    let bZero = [['2026-11-17', 0, 0, null], ['2026-11-23', 0, 0, null]];
    return {
        version: 3, fetchedAt: '2026-11-24T08:00:00.000Z', generatedAt: '2026-11-24T08:00:00.000Z',
        sites: [
            { key: 'a.com', endDate: '2026-11-23', firstDate: '2026-11-01', google: mk(gDaily, 'ok'), bing: mk(bZero, 'ok'),
                index: { sitemap: { count: 3 }, google: { indexed: 0, checked: 3, total: 3 }, bing: { inIndex: 0 } } },
            { key: 'b.com', endDate: '2026-11-23', firstDate: '2026-11-01', google: mk([], 'no_key', { confirmedThrough: null, coveredFrom: null, lastSuccessAt: null }),
                bing: mk([], 'error', { error: { code: 'err_http', status: 500 }, confirmedThrough: null, coveredFrom: null, lastSuccessAt: null }), index: null },
            { key: 'c.com', endDate: '2026-11-23', firstDate: '2026-11-01', google: mk([], 'no_key', { confirmedThrough: null, coveredFrom: null, lastSuccessAt: null }),
                bing: { status: 'not_connected', daily: [] }, index: null },
            { key: 'd.com', endDate: '2026-11-23', firstDate: '2026-11-01', google: mk(gDaily, 'ok'), bing: mk([['2026-11-21', 1, 9, null], ['2026-11-23', 0, 4, null]], 'ok'),
                index: { sitemap: { count: 1 }, google: { indexed: 1, checked: 1, total: 1 }, bing: { inIndex: 3 } } }
        ]
    };
}

test('需要注意：未配置密钥一家一条不按站重复；拉取失败；0 展示带收录数；收录为 0；没问题的站不出现；过期、未接入不进清单', () => {
    let o = C.overviewModel(attnBoard(), '7', new Date('2026-11-26T09:00:00Z')); // 49 小时没拉取
    let list = o.attention.map(i => [i.kind, i.site, zh(i.msg)]);
    // 整页过期：顶部红条已经说了，清单里不再重复；c.com 的 Bing 未接入只在卡片上显示灰色状态
    assert.deepEqual(list, [
        ['error', null, '谷歌 未配置密钥，2 个站都没拉'],
        ['error', 'b.com', 'b.com：Bing 拉取失败'],
        ['warn', 'a.com', 'a.com：谷歌已收录 0/共 3，可能还没收录'],
        ['warn', 'a.com', 'a.com：Bing 这段时间 0 展示，Bing 已收录 0 页，可能还没收录']
    ]);
    assert.ok(o.stale, '这块板确实过期了');
    assert.ok(!o.attention.some(i => i.site === 'd.com'), 'd.com 没有问题，不该出现');
    assert.ok(!o.attention.some(i => /not_connected|stale/.test(i.msg.code)));
    assert.equal(en(o.attention[1].msg), 'b.com: Bing fetch failed');
});

test('需要注意：都正常时清单是空的（页面显示“都正常”）；拉取失败但有旧数据时写明；以前有数据、最近 28 天没有时既报没数据也报落后', () => {
    let f = attnBoard();
    f.sites = [f.sites[3]];
    let o = C.overviewModel(f, '7', new Date('2026-11-24T10:00:00Z'));
    assert.deepEqual(o.attention, []);
    assert.equal(I.t('zh', 'attn_none'), '都正常');
    f.sites[0].bing.status = 'error';
    let o2 = C.overviewModel(f, '7', new Date('2026-11-24T10:00:00Z'));
    assert.deepEqual(o2.attention.map(i => zh(i.msg)), ['d.com：Bing 拉取失败，显示的是旧数据']);
    let g = attnBoard();
    g.sites = [g.sites[3]];
    g.sites[0].bing.daily = [['2026-10-01', 1, 1, null]];
    g.sites[0].bing.coveredFrom = '2026-10-01';
    g.sites[0].bing.confirmedThrough = g.sites[0].bing.dataThrough = '2026-10-01';
    assert.deepEqual(C.overviewModel(g, '7', new Date('2026-11-24T10:00:00Z')).attention.map(i => zh(i.msg)),
        ['d.com：Bing 这段时间还没有数据', 'd.com：Bing 数据只确认到 2026-10-01，比今天晚 54 天，比平常落后']);
});

test('需要注意：固定按最近 28 天判断，不跟顶栏范围走', () => {
    // d.com 的 Bing 最近 7 天（11-17..23）只有 0 展示，但 28 天里有展示：选 7 天时卡片报 0 展示，清单不报
    let f = attnBoard();
    f.sites = [f.sites[3]];
    f.sites[0].bing.daily = [['2026-11-01', 1, 9, null], ['2026-11-23', 0, 0, null]];
    let now = new Date('2026-11-24T10:00:00Z');
    let o = C.overviewModel(f, '7', now);
    assert.equal(o.rows[0].bing.status.msg.code, 'ss_zero');
    assert.deepEqual(o.attention, []);
    assert.equal(o.attentionRange, '28');
    for (let r of ['28', '90', 'all']) assert.deepEqual(C.overviewModel(f, r, now).attention, C.overviewModel(f, '7', now).attention);
    // 反过来：28 天里一次展示都没有，选“全部”时也照样报
    f.sites[0].bing.daily = [['2026-10-01', 1, 9, null], ['2026-11-23', 0, 0, null]];
    f.sites[0].bing.coveredFrom = '2026-10-01';
    assert.deepEqual(C.overviewModel(f, 'all', now).attention.map(i => i.msg.code), ['attn_zero']);
    assert.equal(I.t('zh', 'attn_basis'), '按各站最近 28 个已确认的日子');
    assert.equal(I.t('en', 'attn_basis'), 'Based on each site\'s last 28 confirmed days');
    assert.match(read('app.js'), /tx\.t\('attn_basis'\)/);
});

test('需要注意：补报某家单独落后、sitemap 没抓到、谷歌网址检查全部失败；过期时不报落后', () => {
    let f = attnBoard();
    f.sites = [f.sites[3]];
    let site = f.sites[0];
    // 谷歌确认到 11-23，今天 11-28（页面 11-28 刚拉过，没过期）：晚 5 天，报；Bing 确认到 11-24，晚 4 天，不报
    site.bing.daily.push(['2026-11-24', 1, 5, null]);
    site.bing.confirmedThrough = site.bing.dataThrough = '2026-11-24';
    site.endDate = '2026-11-24';
    f.fetchedAt = f.generatedAt = '2026-11-28T08:00:00.000Z';
    let now = new Date('2026-11-28T10:00:00Z');
    let codes = () => C.overviewModel(f, '28', now).attention;
    assert.deepEqual(codes().map(i => [i.site, zh(i.msg)]), [['d.com', 'd.com：谷歌 数据只确认到 2026-11-23，比今天晚 5 天，比平常落后']]);
    assert.equal(en(codes()[0].msg), 'd.com: Google data only confirmed through Nov 23, 5 days behind today, later than usual');
    // 晚 4 天不报
    site.google.confirmedThrough = '2026-11-24';
    assert.deepEqual(codes(), []);
    // 整页过期时不报落后（红条已经说了）
    site.google.confirmedThrough = '2026-11-20';
    assert.equal(codes().length, 1);
    assert.deepEqual(C.overviewModel(f, '28', new Date('2026-12-01T10:00:00Z')).attention, []);
    site.google.confirmedThrough = '2026-11-24';
    // sitemap 这次没抓到；谷歌网址检查这次全部失败（出错时间就是最近这次拉取的时间）
    site.index.sitemap.error = { code: 'err_sitemap_none' };
    site.index.sitemap.failedAt = f.fetchedAt;
    site.index.google.error = { code: 'inspect_all_failed' };
    site.index.google.checkedAt = f.fetchedAt;
    assert.deepEqual(codes().map(i => [i.kind, i.site, zh(i.msg)]), [
        ['warn', 'd.com', 'd.com：这次 sitemap 没抓到，收录用的是更早的网址列表'],
        ['warn', 'd.com', 'd.com：谷歌网址检查这次全部没查到']
    ]);
    // 错误是更早那次留下的（这次两家都拉取失败，收录检查没跑）：写“上次检查（日期）”，不说“这次”
    site.index.sitemap.failedAt = site.index.google.checkedAt = '2026-11-25T08:00:00.000Z';
    let old = codes();
    assert.deepEqual(old.map(i => zh(i.msg)), ['d.com：上次检查（2026-11-25）没抓到 sitemap，收录用的是更早的网址列表', 'd.com：上次检查（2026-11-25）谷歌网址检查全部没查到']);
    assert.deepEqual(old.map(i => en(i.msg).replace(/\u00a0/g, ' ')), ['d.com: could not fetch the sitemap at the last check (Nov 25), indexing uses an earlier URL list', 'd.com: Google URL inspection failed for every URL at the last check (Nov 25)']);
    assert.ok(old.every(i => !/这次|this time/.test(zh(i.msg) + en(i.msg))));
    // 旧数据没记出错时间：也算“上次”，不带日期
    delete site.index.sitemap.failedAt;
    assert.equal(zh(codes()[0].msg), 'd.com：上次检查没抓到 sitemap，收录用的是更早的网址列表');
    site.index.sitemap.failedAt = site.index.google.checkedAt = f.fetchedAt;
    // 只是被限流停了（不是全部失败）不报
    site.index.google.error = { code: 'inspect_stopped', used: 3 };
    assert.deepEqual(codes().map(i => i.msg.code), ['attn_sitemap_failed']);
});

test('需要注意：某家拉取失败、未配置密钥时，不用旧收录值另报“收录 0”', () => {
    let f = attnBoard();
    f.sites = [f.sites[0]];   // a.com：谷歌收录 0/3，Bing 收录 0 页
    let now = new Date('2026-11-24T10:00:00Z');
    let codes = () => C.overviewModel(f, '28', now).attention.map(i => i.msg.code);
    assert.deepEqual(codes(), ['attn_google_ix_zero', 'attn_zero']);
    f.sites[0].google.status = 'error';
    f.sites[0].bing.status = 'error';
    assert.deepEqual(codes(), ['attn_fetch_failed', 'attn_fetch_failed']);
    f.sites[0].google.status = 'no_key';
    assert.deepEqual(codes(), ['attn_no_key', 'attn_fetch_failed']);
});

// ---------- 默认 28 天、表格 10 行、数据版本 ----------

test('默认范围是 28 天：没选过、选了不认识的值都回到 28 天；页面开机也走这条', () => {
    assert.equal(C.DEFAULT_RANGE, '28');
    assert.equal(C.pickRange(undefined), '28');
    assert.equal(C.pickRange('365'), '28');
    assert.equal(C.pickRange('7'), '7');
    let b = attnBoard();
    assert.equal(C.overviewModel(b, undefined, new Date('2026-11-24T10:00:00Z')).range, '28');
    let vm = C.viewModel(b, 'd.com', undefined, new Date('2026-11-24T10:00:00Z'));
    assert.equal(vm.range, '28');
    assert.deepEqual(vm.bounds, { from: '2026-10-27', to: '2026-11-23' });
    let app = read('app.js');
    assert.match(app, /rangeKey: C\.pickRange\(prefs\.rangeKey\)/);
    assert.match(app, /rangeKey = C\.DEFAULT_RANGE/);
});

test('表格默认 10 行，多了才给“展开全部（共 N 条）”', () => {
    assert.equal(C.SHOW_ROWS, 10);
    assert.equal(C.moreLabel(10, 10, false), null);
    assert.equal(zh(C.moreLabel(11, 11, false)), '展开全部（共 11 条）');
    assert.equal(en(C.moreLabel(500, 812, false)), 'Show first 500 (812 in total)');
});

test('页面数据版本升到 4（带站点简介、图标、页面标题），页面认的版本和生成的一致；读到旧版本时提示先跑 node fetch.mjs（两种语言）', async () => {
    let { buildBoard, BOARD_VERSION } = await import('../lib/board.mjs');
    assert.equal(BOARD_VERSION, 4);
    assert.equal(buildBoard({ sites: {} }).version, 4);
    assert.match(read('app.js'), new RegExp('let BOARD_VERSION = ' + BOARD_VERSION + ';'));
    assert.match(read('app.js'), /D\.version !== BOARD_VERSION/);
    assert.match(I.t('zh', 'old_version', { version: 2 }) + I.t('zh', 'run_first_pre'), /旧版本.*先在终端跑一次/);
    assert.match(I.t('en', 'old_version', { version: 2 }), /older format \(version 2\)/);
});
