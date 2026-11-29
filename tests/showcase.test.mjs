// README 截图用的演示数据（tools/demo-data.mjs --showcase）：看起来像真的、都正常、每次一样
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { run as realRun } from '../lib/run.mjs';
import { showcaseFetch } from '../tools/showcase.mjs';
import { makeFetch, makeDirs, cleanup, LOOKUP } from './fixtures.mjs';
// 抓站点网页前的 DNS 查询一律用假的（不连网）
let run = o => realRun({ lookup: LOOKUP, ...o });

let repo = dirname(dirname(fileURLToPath(import.meta.url)));
let calc = createRequire(import.meta.url)('../calc.js');
let I = createRequire(import.meta.url)('../i18n.js');
let NOW = new Date(2026, 10, 29, 10, 0, 0);

let readBoard = file => { let window = {}; new Function('window', readFileSync(file, 'utf8'))(window); return window.BOARD_DATA; };

async function showcase(now = NOW) {
    let d = makeDirs();
    try {
        let r = await run({ fetchImpl: showcaseFetch(now), now, configDir: d.configDir, dataDir: d.dataDir });
        return { r, text: readFileSync(join(d.dataDir, 'board-data.js'), 'utf8'), board: readBoard(join(d.dataDir, 'board-data.js')) };
    } finally { cleanup(d.base); }
}

let avg = xs => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
let isWeekend = date => [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay());

test('演示数据 --showcase：三个站、两家都接入且都正常，60 天左右；生成时间是“今天”，页面不报过期', async () => {
    let { r, board } = await showcase();
    assert.equal(r.failed, false, JSON.stringify(r.results.filter(x => x.status !== 'ok')));
    assert.deepEqual(board.sites.map(s => s.key), ['example.com', 'example.net', 'example.org']);
    assert.equal(board.account.google.status, 'ok');
    assert.equal(board.account.bing.status, 'ok');
    for (let s of board.sites) for (let src of ['google', 'bing']) {
        assert.equal(s[src].status, 'ok', s.key + ' ' + src);
        let n = s[src].daily.length;
        assert.ok(n >= 55 && n <= 65, s.key + ' ' + src + ' 天数 ' + n);
        // 已确认到前天：比今天只晚 2 天，不会被当成“落后”
        assert.equal(s[src].confirmedThrough, calc.addDays(calc.localDate(NOW), -2), s.key + ' ' + src);
    }
    assert.equal(board.generatedAt, NOW.toISOString());
    assert.equal(board.fetchedAt, NOW.toISOString());
    assert.equal(calc.staleness(board, NOW), null);
});

test('演示数据 --showcase：每日曲线有起伏（周末低、逐渐增长、偶尔小峰），量级和点击率、排名合理', async () => {
    let { board } = await showcase();
    for (let s of board.sites) {
        let g = s.google.daily, b = s.bing.daily;
        let imp = g.map(r => r[2]);
        // 量级：谷歌每天几百到两千展示
        assert.ok(Math.min(...imp) >= 100 && Math.max(...imp) <= 2000, s.key + ' ' + Math.min(...imp) + '..' + Math.max(...imp));
        // 不是直线：相邻两天的涨跌方向经常变
        let turns = 0;
        for (let i = 2; i < imp.length; i++) if (Math.sign(imp[i] - imp[i - 1]) !== Math.sign(imp[i - 1] - imp[i - 2])) turns++;
        assert.ok(turns >= 15, s.key + ' 起伏太少：' + turns);
        // 逐渐增长：最后 14 天比最早 14 天多三成以上
        assert.ok(avg(imp.slice(-14)) > avg(imp.slice(0, 14)) * 1.3, s.key + ' 没有增长');
        // 偶尔小峰：某天比前 7 天平均高三成以上
        assert.ok(imp.some((v, i) => i >= 7 && v > avg(imp.slice(i - 7, i)) * 1.3), s.key + ' 没有小峰');
        // 周末和工作日不一样（工具站周末低，游戏站周末略高）
        let we = avg(g.filter(r => isWeekend(r[0])).map(r => r[2])), wd = avg(g.filter(r => !isWeekend(r[0])).map(r => r[2]));
        assert.ok(Math.abs(we / wd - 1) > 0.05, s.key + ' 周末和工作日一样');
        if (s.key !== 'example.net') assert.ok(we < wd, s.key + ' 周末应该低');
        // Bing 约是谷歌的 1/5 到 1/3；example.org 在 Bing 是刚接入的新站：每天都有确认的行，但展示、点击全是 0
        let ratio = b.reduce((a, r) => a + r[2], 0) / imp.reduce((a, v) => a + v, 0);
        if (s.key === 'example.org') assert.ok(b.every(r => r[1] === 0 && r[2] === 0), 'example.org 的 Bing 全是 0');
        else assert.ok(ratio >= 0.2 && ratio <= 1 / 3, s.key + ' Bing/谷歌 = ' + ratio.toFixed(3));
        // 点击率、排名
        let clicks = g.reduce((a, r) => a + r[1], 0);
        let ctr = clicks / imp.reduce((a, v) => a + v, 0);
        assert.ok(ctr >= 0.01 && ctr <= 0.08, s.key + ' 点击率 ' + ctr);
        assert.ok(g.every(r => r[1] <= r[2] && r[3] >= 1 && r[3] <= 40), s.key + ' 点击不超过展示、排名在 1~40');
    }
    let total = s => s.google.daily.reduce((a, r) => a + r[2], 0);
    let [com, net, org] = board.sites;
    assert.ok(total(com) > total(net) && total(net) > total(org), '三个站大小不一样');
});

test('演示数据 --showcase：搜索词、页面、国家、设备、收录都有；“需要注意”只有一条温和提醒', async () => {
    let { board } = await showcase();
    for (let s of board.sites) {
        let g = s.ranges['28'].google;
        assert.ok(g.queries.length >= 8, s.key + ' 搜索词 ' + g.queries.length);
        assert.ok(g.queries.every(q => /^[a-z0-9 ]+$/.test(q.key) && !/hue|test|fake/.test(q.key)), '搜索词像真的');
        assert.ok(g.pages.length >= 5 && g.pages.every(p => p.key.startsWith('https://' + s.key + '/')), s.key + ' 页面');
        assert.ok(g.countries.length >= 8, s.key + ' 国家');
        assert.deepEqual(g.devices.map(d => d.key).sort(), ['DESKTOP', 'MOBILE', 'TABLET']);
        if (s.key === 'example.org') assert.equal(s.bingReports.length, 0, '新站还没有 Bing 词报');
        else assert.ok(s.bingReports.length >= 1 && s.bingReports[0].queryCount >= 5, s.key + ' Bing 词报');
        let ix = s.index.google;
        assert.equal(ix.checked, ix.total);
        assert.ok(ix.indexed < ix.total && ix.indexed / ix.total >= 0.7, s.key + ' 大部分已收录、少量未收录：' + ix.indexed + '/' + ix.total);
        assert.equal(s.index.sitemap.error, null);
    }
    let attn = calc.attentionList(board, NOW);
    assert.equal(attn.length, 1, JSON.stringify(attn));
    assert.equal(attn[0].kind, 'warn');
    // 和卡片一致：Bing 这段时间 0 展示，附带“Bing 已收录 0 页，可能还没收录”
    assert.deepEqual(attn[0].msg, { code: 'attn_zero', site: 'example.org', src: 'bing', index: { code: 'ix_note_bing', n: 0 } });
    assert.equal(I.msg('zh', attn[0].msg), 'example.org：Bing 这段时间 0 展示，Bing 已收录 0 页，可能还没收录');
    assert.equal(board.sites[2].bing.status, 'ok');
});

test('演示数据 --showcase：固定随机种子，同一个时间点生成两次一模一样；整整一周后再生成，数字照旧（只是日期往后挪）', async () => {
    let a = await showcase(), b = await showcase();
    assert.equal(a.text, b.text);
    // 周末低是按真实星期几算的，所以隔 7 天（星期几对得上）才逐个数字相同
    let c = await showcase(new Date(2026, 11, 6, 10));
    let shape = x => x.board.sites.map(s => [s.google.daily.map(r => r.slice(1)), s.bing.daily.map(r => r.slice(1))]);
    assert.deepEqual(shape(c), shape(a));
});

test('tools/demo-data.mjs --showcase：写进 SEARCH_BOARD_DATA_DIR，时间点是现在；已有 store.json 时拒绝，不写；默认模式照旧演示各种状态', () => {
    let d = makeDirs();
    try {
        let out = join(d.base, 'out');
        mkdirSync(out);
        let env = { PATH: '', HOME: d.base, LANG: 'en_US.UTF-8', SEARCH_BOARD_DATA_DIR: out };
        let before = Date.now();
        let r = spawnSync(process.execPath, [join(repo, 'tools', 'demo-data.mjs'), '--showcase'], { env, encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        let board = readBoard(join(out, 'board-data.js'));
        let at = Date.parse(board.generatedAt);
        assert.ok(at >= before - 1000 && at <= Date.now() + 1000, board.generatedAt);
        assert.ok(board.sites.every(s => s.google.status === 'ok' && s.bing.status === 'ok'));
        assert.ok(!existsSync(join(out, 'store.json')), '只写页面数据');

        let real = join(d.base, 'real');
        mkdirSync(real);
        writeFileSync(join(real, 'store.json'), '{"sites":{}}');
        let r2 = spawnSync(process.execPath, [join(repo, 'tools', 'demo-data.mjs'), '--showcase'], { env: { ...env, SEARCH_BOARD_DATA_DIR: real }, encoding: 'utf8' });
        assert.equal(r2.status, 1);
        assert.match(r2.stderr, /already exists/);
        assert.ok(!existsSync(join(real, 'board-data.js')));
        assert.equal(readFileSync(join(real, 'store.json'), 'utf8'), '{"sites":{}}');

        let plain = join(d.base, 'plain');
        mkdirSync(plain);
        let r3 = spawnSync(process.execPath, [join(repo, 'tools', 'demo-data.mjs')], { env: { ...env, SEARCH_BOARD_DATA_DIR: plain }, encoding: 'utf8' });
        assert.equal(r3.status, 0, r3.stderr);
        let demo = readBoard(join(plain, 'board-data.js'));
        assert.ok(demo.sites.some(s => s.google.status === 'error'), '默认模式还是演示拉取失败的样子');
    } finally { cleanup(d.base); }
});

test('README 两份都说明截图来自 --showcase 生成的假数据', () => {
    for (let f of ['README.md', 'README.zh-CN.md']) {
        let text = readFileSync(join(repo, f), 'utf8');
        let at = text.indexOf('assets/screenshot.png');
        assert.ok(at > 0, f);
        assert.match(text.slice(at, at + 400), /node tools\/demo-data\.mjs --showcase/, f);
    }
});
