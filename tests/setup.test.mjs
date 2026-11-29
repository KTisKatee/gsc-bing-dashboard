// setup.mjs（输入、密钥文件、连通检查的错误翻译、三个平台的定时配置、--check / --uninstall-schedule）、
// 终端日志语言、跨平台默认配置目录。系统命令、网络、输入全部注入，不碰真实系统。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { main, cleanPath, readServiceAccount, yes, fileUrl } from '../lib/setup.mjs';
import { classifyGoogle, classifyBing, describe, checkAll, enableUrl } from '../lib/check.mjs';
import * as S from '../lib/schedule.mjs';
import { defaultConfigDir } from '../lib/keys.mjs';
import { cliLang } from '../lib/cli.mjs';
import { run as realRun } from '../lib/run.mjs';
import { makeFetch, makeDirs, cleanup, SERVICE_ACCOUNT, FAKE_BING_KEY, LOOKUP } from './fixtures.mjs';
// 抓站点网页前的 DNS 查询一律用假的（不连网）
let run = o => realRun({ lookup: LOOKUP, ...o });

let repo = dirname(dirname(fileURLToPath(import.meta.url)));
let I = createRequire(import.meta.url)('../i18n.js');

// 假终端：answers 按顺序回答 ask / askSecret，用完了返回 null（像管道读完）
function fakeIo(answers) {
    let q = [...answers], prompts = [], printed = [];
    let next = p => { prompts.push(p); return Promise.resolve(q.length ? q.shift() : null); };
    return { ask: next, askSecret: p => { prompts.push('[secret] ' + p); return Promise.resolve(q.length ? q.shift() : null); }, print: s => printed.push(s), prompts, printed, get text() { return printed.join('\n') + '\n' + prompts.join('\n'); } };
}

// 假系统命令：按 “cmd 第一个参数” 给结果，记下每次调用
function fakeCmd(results = {}) {
    let calls = [];
    let f = (cmd, args, opts = {}) => {
        calls.push({ cmd, args, input: opts.input });
        let r = results[cmd + ' ' + args[0]];
        if (typeof r === 'function') r = r(args, opts, calls);
        return r || { code: 0, stdout: '', stderr: '' };
    };
    f.calls = calls;
    return f;
}

function deps(d, extra = {}) {
    let fetchCalls = [];
    let dep = {
        argv: [], env: { LANG: 'zh_CN.UTF-8', SEARCH_BOARD_CONFIG_DIR: d.configDir },
        platform: 'darwin', home: join(d.base, 'home'), cwd: d.base, uid: 501,
        execPath: '/usr/local/bin/node', repo,
        io: fakeIo([]), fetchImpl: makeFetch(), runCmd: fakeCmd(),
        runFetch: o => { fetchCalls.push(o); return 0; }, now: new Date(2026, 10, 29, 10), sleep: async () => {},
        ...extra
    };
    dep.fetchCalls = fetchCalls;
    return dep;
}

let mode = f => statSync(f).mode & 0o777;

// ---------- 输入 ----------

test('setup：拖进终端的路径，引号、反斜杠转义的空格、末尾空格、~、file:// 都认；Windows 不把反斜杠当转义', () => {
    let o = { platform: 'darwin', home: '/h', cwd: '/w' };
    assert.equal(cleanPath('/a/My\\ Key\\ File.json ', o), '/a/My Key File.json');
    assert.equal(cleanPath("'/a/My Key.json'", o), '/a/My Key.json');
    assert.equal(cleanPath('"/a/My Key.json"', o), '/a/My Key.json');
    assert.equal(cleanPath('~/Downloads/k.json', o), '/h/Downloads/k.json');
    assert.equal(cleanPath('file:///a/My%20Key.json', o), '/a/My Key.json');
    assert.equal(cleanPath('k.json', o), '/w/k.json');
    assert.equal(cleanPath('   ', o), '');
    let w = { platform: 'win32', home: 'C:\\Users\\u', cwd: 'C:\\w' };
    assert.equal(cleanPath('"C:\\My Files\\key.json"', w), 'C:\\My Files\\key.json');
    assert.equal(cleanPath('C:\\keys\\k.json', w), 'C:\\keys\\k.json');
    assert.equal(cleanPath('~\\k.json', w), 'C:\\Users\\u\\k.json');
});

test('setup：服务账号 JSON 校验（找不到、不是 JSON、缺 client_email / private_key、正确）；y/n 回答', () => {
    let d = makeDirs({ google: false, bing: false });
    try {
        let f = n => join(d.base, n);
        writeFileSync(f('bad.json'), '{ not json');
        writeFileSync(f('nokey.json'), JSON.stringify({ client_email: 'a@b' }));
        writeFileSync(f('ok.json'), JSON.stringify(SERVICE_ACCOUNT));
        assert.equal(readServiceAccount(f('missing.json')).error, 'setup_bad_path');
        assert.equal(readServiceAccount(d.base).error, 'setup_bad_path');
        assert.equal(readServiceAccount(f('bad.json')).error, 'setup_bad_json');
        assert.equal(readServiceAccount(f('nokey.json')).error, 'setup_bad_sa');
        assert.equal(readServiceAccount(f('ok.json')).sa.client_email, SERVICE_ACCOUNT.client_email);
    } finally { cleanup(d.base); }
    assert.equal(yes('', true), true);
    assert.equal(yes('', false), false);
    assert.equal(yes('Y', false), true);
    assert.equal(yes('no', true), false);
    assert.equal(yes('是', false), true);
    assert.equal(yes('不要', true), false);
});

test('setup 一问一答：带空格的路径（转义）复制成 google-sa.json，目录 700、文件 600；打印服务账号邮箱，不打印私钥和 Bing Key', async () => {
    let d = makeDirs({ google: false, bing: false });
    try {
        let dir = join(d.base, 'My Downloads');
        mkdirSync(dir);
        let src = join(dir, 'key file.json');
        writeFileSync(src, JSON.stringify(SERVICE_ACCOUNT));
        let io = fakeIo([src.replace(/ /g, '\\ ') + ' ', FAKE_BING_KEY, 'y', 'n']);
        let dep = deps(d, { io });
        assert.equal(await main(dep), 0);
        let g = join(d.configDir, 'google-sa.json'), b = join(d.configDir, 'bing-apikey.txt');
        assert.equal(readFileSync(g, 'utf8'), readFileSync(src, 'utf8'), '原样复制');
        assert.equal(readFileSync(b, 'utf8'), FAKE_BING_KEY + '\n');
        assert.equal(mode(d.configDir), 0o700);
        assert.equal(mode(g), 0o600);
        assert.equal(mode(b), 0o600);
        assert.ok(io.printed.some(l => l.includes(SERVICE_ACCOUNT.client_email) && /Search Console/.test(l)), '要打印服务账号邮箱并说明加到 Search Console');
        assert.ok(!io.text.includes('PRIVATE KEY'), '私钥绝不打印');
        assert.ok(!io.text.includes(FAKE_BING_KEY), 'Bing Key 不打印');
        assert.ok(io.prompts.some(p => p.startsWith('[secret] ')), 'Bing Key 用不回显的方式问');
        // 第 4 步连通、第 5 步拉取跑了一次，打印 index.html 的绝对路径和 file:// 地址
        assert.ok(io.printed.some(l => /^谷歌：连通，看得到 3 个站/.test(l)), io.printed.join('\n'));
        assert.ok(io.printed.some(l => /^Bing：连通，看得到 2 个站/.test(l)));
        assert.equal(dep.fetchCalls.length, 1);
        assert.equal(dep.fetchCalls[0].configDir, d.configDir);
        assert.ok(io.printed.some(l => l.includes(join(repo, 'index.html')) && l.includes('file://')));
        // 第 6 步答了 n：不装
        assert.deepEqual(dep.runCmd.calls, []);
    } finally { cleanup(d.base); }
});

test('setup：已存在的密钥默认不替换（直接回车），原文件一个字不变', async () => {
    let d = makeDirs();
    try {
        let g = join(d.configDir, 'google-sa.json'), b = join(d.configDir, 'bing-apikey.txt');
        let before = [readFileSync(g, 'utf8'), readFileSync(b, 'utf8')];
        let io = fakeIo(['', '', 'n', 'n']);
        assert.equal(await main(deps(d, { io })), 0);
        assert.deepEqual([readFileSync(g, 'utf8'), readFileSync(b, 'utf8')], before);
        assert.ok(io.prompts.some(p => p.includes(SERVICE_ACCOUNT.client_email) && /\[y\/N\]/.test(p)), '问替换时带上现有的服务账号邮箱');
        assert.equal(io.printed.filter(l => l === '保留原来的。').length, 2);
    } finally { cleanup(d.base); }
});

test('setup：都跳过时不建密钥文件、不测不拉；输错的路径和坏 JSON 会再问；Key 里有空格会再问', async () => {
    let d = makeDirs({ google: false, bing: false });
    try {
        let io = fakeIo(['', '', 'n']);
        let dep = deps(d, { io });
        // 一家都没连通：结尾不说“设置完了”，明确说还没连通，退出码非 0（以前是 0）
        assert.equal(await main(dep), 1);
        assert.ok(!io.printed.some(l => l.startsWith('设置完了')), io.printed.join('\n'));
        assert.equal(io.printed[io.printed.length - 1], '还没有连通任何一家。按上面的提示修好后，再跑一次 node setup.mjs。');
        assert.ok(!existsSync(join(d.configDir, 'google-sa.json')));
        assert.ok(!existsSync(join(d.configDir, 'bing-apikey.txt')));
        assert.ok(io.printed.includes('两家都没配密钥，没什么可测的。'));
        assert.equal(dep.fetchCalls.length, 0);

        let bad = join(d.base, 'bad.json');
        writeFileSync(bad, '{');
        let io2 = fakeIo([join(d.base, 'nope.json'), bad, '', 'has space', '', 'n']);
        await main(deps(d, { io: io2 }));
        assert.ok(io2.printed.some(l => l.startsWith('找不到这个文件：')));
        assert.ok(io2.printed.some(l => l.startsWith('这个文件不是 JSON：')));
        assert.ok(io2.printed.includes('Key 里不能有空格或换行，再贴一次。'));
        assert.equal(io2.prompts.filter(p => p.startsWith('服务账号 JSON')).length, 3);
    } finally { cleanup(d.base); }
});

test('setup：输入中途读完（管道、Ctrl+D）时后面全按“不”处理，不拉、不装定时', async () => {
    let d = makeDirs();
    try {
        let io = fakeIo(['']);
        let dep = deps(d, { io });
        assert.equal(await main(dep), 0);
        assert.equal(dep.fetchCalls.length, 0);
        assert.deepEqual(dep.runCmd.calls, []);
        assert.ok(io.printed.includes('没有输入了，后面的步骤都按跳过处理。'));
    } finally { cleanup(d.base); }
});

// ---------- 连通检查的错误翻译 ----------

let json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
// 包一层：某些网址换成自己给的响应，其余走 fixtures 的假 API
function overrideFetch(map) {
    let base = makeFetch();
    return async (url, init) => {
        for (let [re, f] of map) if (re.test(String(url))) return f(url, init);
        return base(url, init);
    };
}

async function checkWith(fetchImpl, dirs = {}) {
    let d = makeDirs(dirs);
    try { return await checkAll({ fetchImpl, configDir: d.configDir, now: new Date(2026, 10, 29) }); } finally { cleanup(d.base); }
}

test('连通检查：谷歌 403 / 列表为空 → 让把服务账号邮箱加进 Search Console；API 未启用 → 给启用链接；JWT 签名失败 → 密钥坏了', async () => {
    let email = SERVICE_ACCOUNT.client_email;
    let r = await checkWith(overrideFetch([[/webmasters\/v3\/sites$/, () => json(200, {})]]));
    assert.equal(r.google.state, 'no_sites');
    assert.match(describe('zh', r.google), new RegExp('还没加进任何站的 Search Console 用户里。把\\n    ' + email.replace(/\./g, '\\.')));
    assert.match(describe('en', r.google), /has not been added as a user of any site/);
    assert.equal(r.ok, false);

    r = await checkWith(overrideFetch([[/webmasters\/v3\/sites$/, () => json(403, { error: { code: 403, message: 'User does not have sufficient permission', status: 'PERMISSION_DENIED' } })]]));
    assert.equal(r.google.state, 'no_sites');
    assert.ok(describe('zh', r.google).includes(email));

    let off = 'Google Search Console API has not been used in project 1234 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/searchconsole.googleapis.com/overview?project=1234 then retry.';
    r = await checkWith(overrideFetch([[/webmasters\/v3\/sites$/, () => json(403, { error: { code: 403, message: off, status: 'PERMISSION_DENIED' } })]]));
    assert.equal(r.google.state, 'api_off');
    assert.ok(describe('zh', r.google).includes('https://console.developers.google.com/apis/api/searchconsole.googleapis.com/overview?project=1234'));
    assert.match(describe('en', r.google), /not enabled/);

    // 换令牌被拒（400 invalid_grant）：不说死是哪一种，列出密钥被删 / 停用、本机时钟不准，附原文（以前只说“密钥坏了”）
    r = await checkWith(makeFetch({ googleTokenFail: true }));
    assert.equal(r.google.state, 'token_rejected');
    let tz = describe('zh', r.google), te = describe('en', r.google);
    assert.ok(tz.includes('invalid_grant (Invalid JWT Signature.)'), tz);
    assert.match(tz, /删掉或停用/);
    assert.match(tz, /本机时钟不准/);
    assert.match(te, /deleted or disabled/);
    assert.match(te, /clock on this computer is off/);
    assert.doesNotMatch(tz, /密钥文件坏了/);
    assert.equal(classifyGoogle({ code: 'err_http', step: { code: 'step_google_token' }, status: 401, detail: 'invalid_client' }), 'token_rejected');
    // 私钥本地就签不了名：说私钥无效，不说“被谷歌拒绝”
    assert.equal(classifyGoogle({ code: 'err_key_sign' }), 'bad_private_key');
    let bz = describe('zh', { src: 'google', state: 'bad_private_key', info: { code: 'err_key_sign' } });
    assert.match(bz, /^谷歌：密钥文件里的私钥无效/);
    assert.doesNotMatch(bz, /拒绝/);
    assert.doesNotMatch(describe('en', { src: 'google', state: 'bad_private_key', info: { code: 'err_key_sign' } }), /reject/i);
    // 403：看错误原文里的 reason 区分配额 / 限流和没权限；拿不准时列出可能原因并附原文
    let g403 = (error) => overrideFetch([[/webmasters\/v3\/sites$/, () => json(403, { error })]]);
    r = await checkWith(g403({ code: 403, message: 'Quota exceeded for quota metric', errors: [{ reason: 'rateLimitExceeded' }], status: 'PERMISSION_DENIED' }));
    assert.equal(r.google.state, 'quota');
    assert.match(describe('zh', r.google), /^谷歌：配额用完或被限流了.*不是权限问题/);
    assert.doesNotMatch(describe('zh', r.google), /加进/);
    r = await checkWith(g403({ code: 403, message: 'Too many requests', details: [{ reason: 'RATE_LIMIT_EXCEEDED' }] }));
    assert.equal(r.google.state, 'quota');
    r = await checkWith(g403({ code: 403, message: 'Forbidden', errors: [{ reason: 'forbidden' }] }));
    assert.equal(r.google.state, 'no_sites');
    r = await checkWith(g403({ code: 403, message: 'Request had a problem' }));
    assert.equal(r.google.state, 'forbidden');
    let fz = describe('zh', r.google);
    assert.ok(fz.includes(email) && /启用 Search Console API/.test(fz) && /配额/.test(fz), fz);
    assert.ok(fz.includes('谷歌的原文：') && fz.includes('Request had a problem'), fz);
    assert.match(describe('en', r.google), /reason is not clear[\s\S]*Google said: .*Request had a problem/);
    // 连通时列出看得到的站（没验证的已被过滤）
    r = await checkWith(makeFetch());
    assert.equal(r.google.state, 'ok');
    assert.deepEqual(r.google.sites, ['sc-domain:example.net', 'https://example.net/', 'https://example.org/']);
    assert.equal(r.ok, true);
});

test('连通检查：Bing 只有 InvalidApiKey 才说 Key 不对（401、NotAuthorized 按原文）；列表为空 → 账号下没有站；两家网络不通 → 直说', async () => {
    // 401 没说是 Key 的问题：按原文给出，不说成 Key 无效（以前是 bad_key）
    let r = await checkWith(overrideFetch([[/GetUserSites/, () => json(401, { Message: 'Unauthorized' })]]));
    assert.equal(r.bing.state, 'error');
    assert.equal(describe('zh', r.bing), 'Bing：没连通：Bing 读取站点列表失败，HTTP 401：Unauthorized');
    assert.doesNotMatch(describe('en', r.bing), /key is wrong/);
    // NotAuthorized（ErrorCode 14）同样按原文
    r = await checkWith(overrideFetch([[/GetUserSites/, () => json(400, { ErrorCode: 14, Message: 'NotAuthorized' })]]));
    assert.equal(r.bing.state, 'error');
    assert.match(describe('en', r.bing), /^Bing: not connected: .*NotAuthorized \(ErrorCode 14\)$/);
    assert.equal(classifyBing({ code: 'err_api', step: { code: 'step_bing_sites' }, detail: 'NotAuthorized (ErrorCode 14)' }), 'error');
    // InvalidApiKey（ErrorCode 3）：Key 不对；英文界面里的原文用半角括号
    r = await checkWith(overrideFetch([[/GetUserSites/, () => json(400, { ErrorCode: 3, Message: 'ERROR!!! InvalidApiKey' })]]));
    assert.equal(r.bing.state, 'bad_key');
    assert.match(describe('zh', r.bing), /^Bing：Key 不对/);
    assert.equal(describe('en', r.bing).split(' Generate')[0], 'Bing: the key is wrong (ERROR!!! InvalidApiKey (ErrorCode 3)).');
    assert.doesNotMatch(describe('en', r.bing), /[（）]/);
    // fixtures 的假 Bing 对错 Key 回 400 { ErrorCode: 3, Message: 'InvalidApiKey' }
    let d = makeDirs();
    try {
        writeFileSync(join(d.configDir, 'bing-apikey.txt'), 'wrongkey123456\n');
        r = await checkAll({ fetchImpl: makeFetch(), configDir: d.configDir });
        assert.equal(r.bing.state, 'bad_key');
    } finally { cleanup(d.base); }
    // 200 但回的是 ApiFault
    assert.equal(classifyBing({ code: 'err_api', step: { code: 'step_bing_sites' }, detail: 'ERROR!!! InvalidApiKey' }), 'bad_key');

    r = await checkWith(overrideFetch([[/GetUserSites/, () => json(200, { d: [] })]]));
    assert.equal(r.bing.state, 'no_sites');
    assert.equal(describe('zh', r.bing), 'Bing：Key 是对的，但这个账号下没有站。先在 Bing 站长工具里添加并验证站点。');

    let down = async () => { throw new TypeError('fetch failed'); };
    r = await checkWith(down);
    assert.equal(r.google.state, 'network');
    assert.equal(r.bing.state, 'network');
    assert.match(describe('zh', r.google), /^谷歌：网络不通/);
    assert.match(describe('en', r.bing), /^Bing: network problem/);
    assert.equal(classifyGoogle({ code: 'err_timeout', step: { code: 'step_google_token' } }), 'network');
    // 不认识的错误原样带出
    assert.equal(classifyBing({ code: 'err_http', status: 500, step: { code: 'step_bing_sites' }, detail: 'x' }), 'error');
    assert.equal(enableUrl({ detail: 'nothing here' }), 'https://console.cloud.google.com/apis/library/searchconsole.googleapis.com');
});

test('--check：不问问题；两家都通退出码 0，有一家不通（或没配）退出码 1', async () => {
    let d = makeDirs();
    try {
        let io = fakeIo([]);
        assert.equal(await main(deps(d, { argv: ['--check'], io })), 0);
        assert.deepEqual(io.prompts, []);
        assert.equal(io.printed[io.printed.length - 1], '两家都通。');
        let io2 = fakeIo([]);
        assert.equal(await main(deps(d, { argv: ['--check'], io: io2, fetchImpl: makeFetch({ googleTokenFail: true }) })), 1);
        assert.deepEqual(io2.prompts, []);
        writeFileSync(join(d.configDir, 'bing-apikey.txt'), '');
        assert.equal(await main(deps(d, { argv: ['--check'], io: fakeIo([]) })), 1);
    } finally { cleanup(d.base); }
    let e = makeDirs({ google: false, bing: false });
    try { assert.equal(await main(deps(e, { argv: ['--check'], io: fakeIo([]) })), 1); } finally { cleanup(e.base); }
});

test('setup：不认识的参数、--lang 值不对退出码 1；--help 退出码 0', async () => {
    let d = makeDirs();
    try {
        for (let argv of [['--bogus'], ['extra'], ['--lang', 'fr'], ['--lang']]) {
            let io = fakeIo([]);
            assert.equal(await main(deps(d, { argv, io })), 1, argv.join(' '));
            assert.deepEqual(io.prompts, []);
        }
        assert.equal(await main(deps(d, { argv: ['--help'], io: fakeIo([]) })), 0);
        assert.equal(await main(deps(d, { argv: ['--lang', 'en', '--check'], io: fakeIo([]) })), 0);
    } finally { cleanup(d.base); }
});

// ---------- 定时：macOS ----------

test('定时 macOS：plist 用模板生成（node 绝对路径、仓库、日志目录、语言，XML 转义，去掉注释），先 bootout 再 bootstrap gui/<uid>', async () => {
    let d = makeDirs();
    try {
        let home = join(d.base, 'home');
        // 没装过：bootout 失败，launchctl print 明确说找不到，才算“本来就没加载”接着装
        let cmd = fakeCmd({ 'launchctl bootout': { code: 3, stdout: '', stderr: 'Boot-out failed: 3: No such process' }, 'launchctl print': { code: 113, stderr: 'Could not find service "local.search-board.fetch" in domain for user gui: 501' } });
        let io = fakeIo(['', '', 'n', '']);
        let dep = deps(d, { io, runCmd: cmd, env: { LANG: 'en_US.UTF-8', SEARCH_BOARD_CONFIG_DIR: d.configDir } });
        assert.equal(await main(dep), 0);
        let plist = join(home, 'Library', 'LaunchAgents', 'local.search-board.fetch.plist');
        let x = readFileSync(plist, 'utf8');
        assert.ok(x.includes('<string>/usr/local/bin/node</string>'));
        assert.ok(x.includes('<string>' + repo + '/fetch.mjs</string>'));
        assert.ok(x.includes('<string>--lang</string>\n        <string>en</string>'));
        assert.ok(x.includes('<string>' + join(home, 'Library', 'Logs', 'search-board') + '/fetch.log</string>'));
        assert.ok(x.includes('<string>--config-dir</string>\n        <string>' + d.configDir + '</string>'), '密钥目录传给定时拉取');
        assert.ok(!/__\w+__|<!--/.test(x), '占位符都换掉了、注释去掉了');
        let logDir = join(home, 'Library', 'Logs', 'search-board');
        assert.ok(!existsSync(plist + '.new') && !existsSync(join(logDir, 'local.search-board.fetch.plist.new')), '临时文件不留');
        // 只读的格式检查（不装、不加载）；没有 plutil 的系统跳过
        if (existsSync('/usr/bin/plutil')) execFileSync('/usr/bin/plutil', ['-lint', plist]);
        assert.ok(existsSync(join(home, 'Library', 'Logs', 'search-board')));
        // 新 plist 先写到临时文件并 lint，过了才停旧任务、换上、加载
        assert.deepEqual(cmd.calls.map(c => [c.cmd, ...c.args]), [
            ['plutil', '-lint', join(logDir, 'local.search-board.fetch.plist.new')],
            ['launchctl', 'bootout', 'gui/501/local.search-board.fetch'],
            ['launchctl', 'print', 'gui/501/local.search-board.fetch'],
            ['launchctl', 'bootstrap', 'gui/501', plist]
        ]);
        assert.ok(io.printed.some(l => l.includes('launchctl print gui/501/local.search-board.fetch')), '打印怎么确认');
        assert.ok(io.printed.some(l => l.includes('node setup.mjs --uninstall-schedule')), '打印怎么卸载');
        // 特殊字符要转义
        let t = S.launchdPlist('<string>__REPO__</string><!-- c -->', { node: 'n', repo: '/a&b<c>', logDir: 'l', lang: 'zh', configDir: 'c' });
        assert.equal(t, '<string>/a&amp;b&lt;c&gt;</string>');
    } finally { cleanup(d.base); }
});

test('定时 macOS：bootstrap 第一次失败（刚 bootout 完）会再试一次；还失败就报出命令和原因，不崩', async () => {
    let d = makeDirs();
    try {
        let n = 0;
        let cmd = fakeCmd({ 'launchctl bootstrap': () => (++n === 1 ? { code: 5, stderr: 'Bootstrap failed: 5: Input/output error' } : { code: 0 }) });
        let io = fakeIo(['', '', 'n', 'y']);
        assert.equal(await main(deps(d, { io, runCmd: cmd })), 0);
        assert.equal(cmd.calls.filter(c => c.args[0] === 'bootstrap').length, 2);
        assert.ok(io.printed.some(l => /^定时拉取装好了/.test(l)));

        // 两次都失败：报出命令和原因，最终退出码非 0（以前是 0）
        let cmd2 = fakeCmd({ 'launchctl bootstrap': { code: 5, stderr: 'Bootstrap failed: 5: Input/output error' } });
        let io2 = fakeIo(['', '', 'n', 'y']);
        assert.equal(await main(deps(d, { io: io2, runCmd: cmd2 })), 1);
        assert.ok(io2.printed.some(l => l.startsWith('定时拉取没装上：launchctl bootstrap 退出码 5：Bootstrap failed')), io2.printed.join('\n'));
        assert.equal(io2.printed[io2.printed.length - 1], '密钥和连通没问题，但定时拉取没装上。按上面的提示处理后，再跑一次 node setup.mjs。');
    } finally { cleanup(d.base); }
});

test('定时 macOS：node 路径在 Homebrew Cellar 里时换成不带版本号、指向同一个文件的路径', () => {
    let real = '/opt/homebrew/Cellar/node@24/24.22.2/bin/node';
    let links = { [real]: real, '/opt/homebrew/opt/node@24/bin/node': real, '/opt/homebrew/bin/node': '/opt/homebrew/Cellar/node/25.0.0/bin/node' };
    let fsx = { realpath: p => { if (!(p in links)) throw new Error('ENOENT'); return links[p]; }, exists: p => p in links };
    assert.equal(S.stableNodePath(real, fsx), '/opt/homebrew/opt/node@24/bin/node');
    // opt 链接不在了：退回 <前缀>/bin/node，但它指向别的版本，不用；最后用原路径
    delete links['/opt/homebrew/opt/node@24/bin/node'];
    assert.equal(S.stableNodePath(real, fsx), real);
    assert.equal(S.stableNodePath('/usr/local/bin/node', fsx), '/usr/local/bin/node');
});

// ---------- 定时：Linux ----------

test('定时 Linux：crontab 只加、只替换带标记的两行，别的行原样；% 和引号转义；重复装结果一样', async () => {
    let lines = S.cronLines({ node: "/opt/no'de", repo: '/srv/my repo', logDir: '/h/.local/state/search-board', lang: 'zh', configDir: '/h/my keys' });
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^30 9 \* \* \* cd '\/srv\/my repo' && '\/opt\/no'\\''de' fetch\.mjs --lang zh --config-dir '\/h\/my keys' >> '\/h\/\.local\/state\/search-board\/fetch\.log' 2>> '[^']+fetch\.err\.log' # search-board \(node setup\.mjs\)$/);
    assert.match(lines[1], /^30 15 \* \* \* /);
    assert.match(S.cronLines({ node: '/n', repo: '/a%b', logDir: '/l', lang: 'en', configDir: '/c%d' })[0], /\/a\\%b.*--config-dir '\/c\\%d'/);

    let other = 'MAILTO=me@example.com\n0 * * * * /usr/bin/other-job\n';
    let once = S.mergeCrontab(other, lines);
    assert.equal(once, other + lines.join('\n') + '\n');
    assert.equal(S.mergeCrontab(once, lines), once, '重复装不重复加');
    assert.equal(S.mergeCrontab(once, []), other, '卸载只去掉自己的行');

    // 走一遍 main：crontab -l 的现有内容 + 两行写回 crontab -
    let d = makeDirs();
    try {
        let cmd = fakeCmd({ 'crontab -l': { code: 0, stdout: other } });
        let io = fakeIo(['', '', 'n', '']);
        assert.equal(await main(deps(d, { platform: 'linux', io, runCmd: cmd })), 0);
        let w = cmd.calls.find(c => c.cmd === 'crontab' && c.args[0] === '-');
        assert.ok(w.input.startsWith(other));
        assert.equal(w.input.split('\n').filter(l => l.includes(S.CRON_MARK)).length, 2);
        assert.ok(w.input.includes(join(d.base, 'home', '.local', 'state', 'search-board', 'fetch.log')));
        assert.ok(existsSync(join(d.base, 'home', '.local', 'state', 'search-board')));
        // 没有 crontab：当空的
        let cmd2 = fakeCmd({ 'crontab -l': { code: 1, stderr: 'no crontab for u' } });
        await main(deps(d, { platform: 'linux', io: fakeIo(['', '', 'n', '']), runCmd: cmd2 }));
        let w2 = cmd2.calls.find(c => c.args[0] === '-').input;
        assert.equal(w2.split('\n').filter(Boolean).length, 2);
        assert.ok(w2.split('\n').filter(Boolean).every(l => l.endsWith(S.CRON_MARK) && l.includes("'/usr/local/bin/node' fetch.mjs --lang zh --config-dir '" + d.configDir + "'")));
        // crontab -l 别的失败：不写，免得覆盖用户原有的行
        let cmd3 = fakeCmd({ 'crontab -l': { code: 1, stderr: 'permission denied' } });
        let io3 = fakeIo(['', '', 'n', '']);
        await main(deps(d, { platform: 'linux', io: io3, runCmd: cmd3 }));
        assert.ok(!cmd3.calls.some(c => c.args[0] === '-'));
        assert.ok(io3.printed.some(l => l.startsWith('定时拉取没装上：crontab -l 退出码 1：permission denied')));
    } finally { cleanup(d.base); }
});

// ---------- 定时：Windows ----------

test('定时 Windows：两个 schtasks 任务（09:30、15:30，/F 覆盖），任务跑 %LOCALAPPDATA%\\search-board\\run-fetch.cmd，日志进 logs\\', () => {
    let env = { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', APPDATA: 'C:\\Users\\u\\AppData\\Roaming' };
    let p = S.paths({ platform: 'win32', home: 'C:\\Users\\u', env });
    assert.equal(p.wrapper, 'C:\\Users\\u\\AppData\\Local\\search-board\\run-fetch.cmd');
    assert.equal(p.logDir, 'C:\\Users\\u\\AppData\\Local\\search-board\\logs');
    assert.deepEqual(S.WIN_TASKS.map(t => S.schtasksCreateArgs(t, p.wrapper)), [
        ['/Create', '/TN', 'search-board-fetch-0930', '/TR', '"' + p.wrapper + '"', '/SC', 'DAILY', '/ST', '09:30', '/F'],
        ['/Create', '/TN', 'search-board-fetch-1530', '/TR', '"' + p.wrapper + '"', '/SC', 'DAILY', '/ST', '15:30', '/F']
    ]);
    let w = S.winWrapper({ node: 'C:\\Program Files\\nodejs\\node.exe', repo: 'D:\\code\\search 100%', logDir: p.logDir, lang: 'en', configDir: 'D:\\keys!\\50%' });
    assert.equal(w, '@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul\r\ncd /d "D:\\code\\search 100%%"\r\n'
        + '"C:\\Program Files\\nodejs\\node.exe" "D:\\code\\search 100%%\\fetch.mjs" --lang en --config-dir "D:\\keys!\\50%%" >> "C:\\Users\\u\\AppData\\Local\\search-board\\logs\\fetch.log" 2>> "C:\\Users\\u\\AppData\\Local\\search-board\\logs\\fetch.err.log"\r\n');
    assert.ok(S.helpCommands('schtasks', { logDir: p.logDir }).verify[0].cmd.startsWith('schtasks /Query /TN search-board-fetch-0930'));
});

// 内存里的假文件系统（Windows 路径在这台机器上不能真写）
function memFs() {
    let files = new Map, dirs = new Set;
    return {
        files, dirs,
        mkdirSync: p => { dirs.add(p); },
        writeFileSync: (p, c) => { files.set(p, String(c)); },
        readFileSync: p => readFileSync(p, 'utf8'),
        existsSync: p => files.has(p) || dirs.has(p),
        unlinkSync: p => { files.delete(p); },
        renameSync: (a, b) => { if (!files.has(a)) throw new Error('ENOENT ' + a); files.set(b, files.get(a)); files.delete(a); }
    };
}

// schtasks /Query /FO CSV /NH 的输出：列出的任务名
let taskList = (...names) => ({ code: 0, stdout: names.map(n => '"\\' + n + '","N/A","Ready"').join('\r\n') + '\r\n', stderr: '' });

test('定时 Windows：装时写 run-fetch.cmd、建两个任务；卸时删任务和 .cmd；没装过时卸载说“不用卸”，退出码 0', async () => {
    let env = { LANG: 'zh_CN.UTF-8', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
    let F = memFs();
    let cmd = fakeCmd();
    let ctx = { platform: 'win32', home: 'C:\\Users\\u', env, repo: 'D:\\code\\search-board', node: 'C:\\Program Files\\nodejs\\node.exe', lang: 'zh', uid: null, configDir: 'C:\\keys', runCmd: cmd, fs: F };
    let r = await S.install(ctx);
    assert.equal(r.kind, 'schtasks');
    let wrapper = 'C:\\Users\\u\\AppData\\Local\\search-board\\run-fetch.cmd';
    assert.ok(F.files.get(wrapper).includes('"D:\\code\\search-board\\fetch.mjs" --lang zh --config-dir "C:\\keys"'));
    assert.ok(!F.files.has(wrapper + '.new'));
    assert.ok(F.dirs.has('C:\\Users\\u\\AppData\\Local\\search-board\\logs'));
    assert.deepEqual(cmd.calls.map(c => [c.cmd, c.args[0], c.args[2]]), [['schtasks', '/Create', 'search-board-fetch-0930'], ['schtasks', '/Create', 'search-board-fetch-1530']]);

    // 卸：一次列出全部任务（不靠 /Query /TN 的退出码猜“不存在”），只删在的那几个，再删 .cmd
    let un = fakeCmd({ 'schtasks /Query': taskList('Other Task', 'search-board-fetch-0930', 'search-board-fetch-1530') });
    assert.equal(S.uninstall({ ...ctx, runCmd: un }).removed, true);
    assert.deepEqual(un.calls.map(c => c.args.join(' ')), ['/Query /FO CSV /NH', '/Delete /TN search-board-fetch-0930 /F', '/Delete /TN search-board-fetch-1530 /F']);
    assert.ok(!F.files.has(wrapper));

    let none = fakeCmd({ 'schtasks /Query': taskList('Other Task') });
    let d = makeDirs();
    try {
        let io = fakeIo([]);
        assert.equal(await main(deps(d, { platform: 'win32', env, argv: ['--uninstall-schedule'], io, runCmd: none, fs: F })), 0);
        assert.deepEqual(io.printed, ['没找到 setup 装的定时任务，不用卸。']);
        assert.ok(!none.calls.some(c => c.args[0] === '/Delete'));
    } finally { cleanup(d.base); }
});

test('定时 Windows：/Query 查询失败不当成“不存在”，.cmd 不删、退出码 1；/Delete 失败也不删 .cmd', async () => {
    let env = { LANG: 'zh_CN.UTF-8', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
    let wrapper = 'C:\\Users\\u\\AppData\\Local\\search-board\\run-fetch.cmd';
    let d = makeDirs();
    try {
        let F = memFs();
        F.files.set(wrapper, '@echo off');
        let bad = fakeCmd({ 'schtasks /Query': { code: 1, stderr: 'ERROR: Access is denied.' } });
        let io = fakeIo([]);
        assert.equal(await main(deps(d, { platform: 'win32', env, argv: ['--uninstall-schedule'], io, runCmd: bad, fs: F })), 1);
        assert.ok(F.files.has(wrapper), '.cmd 留着');
        assert.ok(!bad.calls.some(c => c.args[0] === '/Delete'));
        assert.match(io.printed[0], /^卸载没成功：schtasks \/Query 退出码 1：ERROR: Access is denied\./);
        assert.ok(io.printed.includes('    ' + wrapper + ' 没删。'), io.printed.join('\n'));

        let del = fakeCmd({ 'schtasks /Query': taskList('search-board-fetch-0930', 'search-board-fetch-1530'), 'schtasks /Delete': { code: 1, stderr: 'ERROR: denied' } });
        let io2 = fakeIo([]);
        assert.equal(await main(deps(d, { platform: 'win32', env, argv: ['--uninstall-schedule'], io: io2, runCmd: del, fs: F })), 1);
        assert.ok(F.files.has(wrapper), '.cmd 留着');
        assert.ok(io2.printed.includes('    计划任务 search-board-fetch-0930：在'), io2.printed.join('\n'));
    } finally { cleanup(d.base); }
});

test('定时 Windows：先建好两个任务再换 .cmd；第二个任务建失败时旧 .cmd 不动，打印实际状态和修复命令（不带 # 注释），退出码 1', async () => {
    let env = { LANG: 'zh_CN.UTF-8', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
    let wrapper = 'C:\\Users\\u\\AppData\\Local\\search-board\\run-fetch.cmd';
    let d = makeDirs();
    env.SEARCH_BOARD_CONFIG_DIR = d.configDir;
    try {
        let F = memFs();
        F.files.set(wrapper, 'OLD');
        let cmd = fakeCmd({
            'schtasks /Create': args => args[2] === 'search-board-fetch-1530' ? { code: 1, stderr: 'ERROR: Access is denied.' } : { code: 0 },
            'schtasks /Query': taskList('search-board-fetch-0930')
        });
        let io = fakeIo(['', '', 'n', 'y']);
        assert.equal(await main(deps(d, { platform: 'win32', env, io, runCmd: cmd, fs: F, execPath: 'C:\\nodejs\\node.exe', repo: 'D:\\code\\sb' })), 1);
        assert.equal(F.files.get(wrapper), 'OLD', '旧 .cmd 没被换掉');
        assert.ok(!F.files.has(wrapper + '.new'), '临时文件拿掉了');
        let out = io.printed.join('\n');
        assert.match(out, /定时拉取没装上：schtasks \/Create 退出码 1：ERROR: Access is denied\./);
        assert.match(out, /现在的实际状态：\n {4}计划任务 search-board-fetch-0930：在\n {4}计划任务 search-board-fetch-1530：不在\n {4}.*run-fetch\.cmd：在/);
        assert.match(out, /怎么修：\n {2}处理好上面的问题后重装：\n {4}node setup\.mjs\n {2}或者全部卸掉：\n {4}node setup\.mjs --uninstall-schedule\n {2}不用 setup，手动卸：\n {4}schtasks \/Delete \/TN search-board-fetch-0930 \/F & schtasks \/Delete \/TN search-board-fetch-1530 \/F/);
        // 打印给 cmd 用的命令行里没有 # 注释
        for (let l of io.printed) if (/^ {4}schtasks /.test(l)) assert.ok(!l.includes('#'), l);
    } finally { cleanup(d.base); }
});

test('定时 Windows：成功时打印的命令不带 # 注释，说明单独一行并跟界面语言；/TR 超长、路径含换行直接报错不装', async () => {
    let env = { LANG: 'en_US.UTF-8', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
    let d = makeDirs();
    env.SEARCH_BOARD_CONFIG_DIR = d.configDir;
    try {
        let F = memFs();
        let io = fakeIo(['', '', 'n', 'y']);
        assert.equal(await main(deps(d, { platform: 'win32', env, io, runCmd: fakeCmd(), fs: F, execPath: 'C:\\nodejs\\node.exe', repo: 'D:\\code\\sb' })), 0);
        let cmds = io.printed.filter(l => /^ {4}(schtasks|type|node) /.test(l));
        assert.ok(cmds.length >= 5, io.printed.join('\n'));
        assert.ok(cmds.every(l => !l.includes('#')), cmds.join('\n'));
        assert.ok(io.printed.includes('  Run it once now:'));
        assert.ok(io.printed.includes('    schtasks /Run /TN search-board-fetch-0930'));
        let zh = fakeIo(['', '', 'n', 'y']);
        await main(deps(d, { platform: 'win32', env: { ...env, LANG: 'zh_CN.UTF-8' }, io: zh, runCmd: fakeCmd(), fs: memFs(), execPath: 'C:\\nodejs\\node.exe', repo: 'D:\\code\\sb' }));
        assert.ok(zh.printed.includes('  马上跑一次：'));

        // /TR 超过 261 个字符
        let long = 'C:\\' + 'x'.repeat(260);
        let F2 = memFs();
        let c2 = fakeCmd();
        await assert.rejects(S.install({ platform: 'win32', home: 'C:\\Users\\u', env: { LOCALAPPDATA: long }, repo: 'D:\\r', node: 'C:\\n.exe', lang: 'en', configDir: 'C:\\k', runCmd: c2, fs: F2 }), e => e.info.code === 'setup_sched_tr_long' && e.info.max === 261);
        assert.deepEqual(c2.calls, []);
        assert.equal(F2.files.size, 0);
        // 路径里有换行：三个系统都直接拒绝，不跑任何命令
        for (let platform of ['win32', 'darwin', 'linux']) {
            let c3 = fakeCmd();
            let F3 = memFs();
            let base = { platform, home: platform === 'win32' ? 'C:\\Users\\u' : '/h', env: {}, repo: platform === 'win32' ? 'D:\\r' : repo, node: '/n', lang: 'en', uid: 501, runCmd: c3, fs: F3 };
            await assert.rejects(S.install({ ...base, configDir: '/k\nx' }), e => e.info.code === 'setup_sched_bad_path', platform);
            await assert.rejects(S.install({ ...base, configDir: '/k', node: '/n\r' }), e => e.info.code === 'setup_sched_bad_path', platform);
            assert.deepEqual(c3.calls, [], platform);
            assert.equal(F3.files.size, 0, platform);
        }
        assert.match(I.t('zh', 'setup_sched_bad_path', { path: '"a\\nb"' }), /路径里有换行符/);
    } finally { cleanup(d.base); }
});

// ---------- --uninstall-schedule ----------

test('--uninstall-schedule：只卸定时，不动密钥和数据；卸成功 / 没装过退出码 0，系统命令失败退出码 1', async () => {
    let d = makeDirs();
    try {
        let home = join(d.base, 'home');
        let plist = join(home, 'Library', 'LaunchAgents', 'local.search-board.fetch.plist');
        mkdirSync(dirname(plist), { recursive: true });
        writeFileSync(plist, '<plist/>');
        let keys = [readFileSync(join(d.configDir, 'google-sa.json'), 'utf8'), readFileSync(join(d.configDir, 'bing-apikey.txt'), 'utf8')];
        let cmd = fakeCmd();
        let io = fakeIo([]);
        assert.equal(await main(deps(d, { argv: ['--uninstall-schedule'], io, runCmd: cmd })), 0);
        assert.ok(!existsSync(plist));
        assert.deepEqual(cmd.calls.map(c => [c.cmd, ...c.args]), [['launchctl', 'bootout', 'gui/501/local.search-board.fetch']]);
        assert.match(io.printed[0], /^定时拉取已卸载（launchd），密钥和数据没动/);
        assert.deepEqual([readFileSync(join(d.configDir, 'google-sa.json'), 'utf8'), readFileSync(join(d.configDir, 'bing-apikey.txt'), 'utf8')], keys);
        assert.deepEqual(io.prompts, []);
        // 再卸一次：bootout 失败、launchctl print 也查不到这个任务、plist 也没了 → 没装过
        let io2 = fakeIo([]);
        assert.equal(await main(deps(d, { argv: ['--uninstall-schedule'], io: io2, runCmd: fakeCmd({ 'launchctl bootout': { code: 3 }, 'launchctl print': { code: 113, stderr: 'Could not find service' } }) })), 0);
        assert.deepEqual(io2.printed, ['没找到 setup 装的定时任务，不用卸。']);
        // bootout 失败而任务还在：报失败、退出码 1，plist 不删
        writeFileSync(plist, '<plist/>');
        let io2b = fakeIo([]);
        let still = fakeCmd({ 'launchctl bootout': { code: 1, stderr: 'Boot-out failed: 1: Operation not permitted' } });
        assert.equal(await main(deps(d, { argv: ['--uninstall-schedule'], io: io2b, runCmd: still })), 1);
        assert.ok(existsSync(plist), 'plist 留着');
        assert.match(io2b.printed[0], /^卸载没成功：launchctl bootout 退出码 1：Boot-out failed/);
        assert.ok(io2b.printed.includes('    定时任务还在，配置文件没删。'));
        assert.deepEqual(still.calls.map(c => c.args[0]), ['bootout', 'print']);
        // bootout 失败但任务已经不在（只剩 plist）：删 plist，算卸掉了
        let gone = fakeCmd({ 'launchctl bootout': { code: 3 }, 'launchctl print': { code: 113, stderr: 'Could not find service "local.search-board.fetch" in domain for user gui: 501' } });
        assert.equal(await main(deps(d, { argv: ['--uninstall-schedule'], io: fakeIo([]), runCmd: gone })), 0);
        assert.ok(!existsSync(plist));

        // Linux：只去掉自己的两行
        let mine = S.cronLines({ node: '/n', repo: '/r', logDir: '/l', lang: 'zh' });
        let cur = '0 * * * * other\n' + mine.join('\n') + '\n';
        let cmd3 = fakeCmd({ 'crontab -l': { code: 0, stdout: cur } });
        assert.equal(await main(deps(d, { platform: 'linux', argv: ['--uninstall-schedule'], io: fakeIo([]), runCmd: cmd3 })), 0);
        assert.equal(cmd3.calls.find(c => c.args[0] === '-').input, '0 * * * * other\n');
        // crontab 写回失败 → 退出码 1
        let cmd4 = fakeCmd({ 'crontab -l': { code: 0, stdout: cur }, 'crontab -': { code: 1, stderr: 'disk full' } });
        let io4 = fakeIo([]);
        assert.equal(await main(deps(d, { platform: 'linux', argv: ['--uninstall-schedule'], io: io4, runCmd: cmd4 })), 1);
        assert.match(io4.printed[0], /^卸载没成功：crontab - 退出码 1：disk full/);
        // 不支持的系统
        assert.equal(await main(deps(d, { platform: 'freebsd', argv: ['--uninstall-schedule'], io: fakeIo([]) })), 1);
    } finally { cleanup(d.base); }
});

// ---------- 配置目录、语言 ----------

test('默认配置目录：macOS / Linux 照旧 ~/.config/search-board；Windows 是 %APPDATA%\\search-board（没设 APPDATA 时用 AppData\\Roaming）', () => {
    assert.equal(defaultConfigDir({ platform: 'darwin', env: {}, home: '/home/x' }), '/home/x/.config/search-board');
    assert.equal(defaultConfigDir({ platform: 'linux', env: { APPDATA: 'ignored' }, home: '/home/x' }), '/home/x/.config/search-board');
    assert.equal(defaultConfigDir({ platform: 'win32', env: { APPDATA: 'C:\\Users\\x\\AppData\\Roaming' }, home: 'C:\\Users\\x' }), 'C:\\Users\\x\\AppData\\Roaming\\search-board');
    assert.equal(defaultConfigDir({ platform: 'win32', env: {}, home: 'C:\\Users\\x' }), 'C:\\Users\\x\\AppData\\Roaming\\search-board');
});

test('终端语言：--lang 优先，其次 LC_ALL > LC_MESSAGES > LANG，zh 开头用中文，都没设用英文', () => {
    assert.equal(cliLang({ LANG: 'zh_CN.UTF-8' }), 'zh');
    assert.equal(cliLang({ LANG: 'en_US.UTF-8' }), 'en');
    assert.equal(cliLang({}), 'en');
    assert.equal(cliLang({ LANG: 'zh_CN.UTF-8', LC_ALL: 'en_US.UTF-8' }), 'en');
    assert.equal(cliLang({ LANG: 'en_US', LC_ALL: 'zh_TW.UTF-8' }), 'zh');
    assert.equal(cliLang({ LANG: 'zh_CN' }, ['--lang', 'en']), 'en');
    assert.equal(cliLang({}, ['--lang=zh']), 'zh');
    assert.equal(cliLang({ LANG: 'zh_CN' }, ['--lang', 'fr']), 'zh');
});

test('终端日志跟语言走：run({ lang }) 的每行日志，fetch.mjs --board-only 按 LANG 出中文或英文', async () => {
    for (let [lang, re, bad] of [['zh', /^谷歌 example\.net：完成，\d+ 天有数据$/, /[A-Za-z]+ed\b/], ['en', /^Google example\.net: done, \d+ days with data$/, /[一-鿿]/]]) {
        let d = makeDirs();
        try {
            let lines = [];
            await run({ fetchImpl: makeFetch({ googleForbidden: ['https://example.org/'] }), now: new Date(2026, 10, 25, 9), configDir: d.configDir, dataDir: d.dataDir, log: s => lines.push(s), lang });
            assert.ok(lines.some(l => re.test(l)), lines.join('\n'));
            if (lang === 'en') assert.deepEqual(lines.filter(l => bad.test(l.replace(/'[^']*'/g, ''))), [], '英文日志里不该有中文');
            else assert.ok(lines.some(l => /^谷歌 example\.org：失败，谷歌查询每日汇总失败，HTTP 403/.test(l)));
        } finally { cleanup(d.base); }
    }
    let d = makeDirs();
    try {
        let node = process.execPath;
        let env = l => ({ PATH: '', HOME: d.base, LANG: l, SEARCH_BOARD_DATA_DIR: d.dataDir, SEARCH_BOARD_CONFIG_DIR: d.configDir });
        let zhOut = execFileSync(node, [join(repo, 'fetch.mjs'), '--board-only'], { env: env('zh_CN.UTF-8'), encoding: 'utf8' });
        assert.match(zhOut, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d 已用本地数据重新生成 data\/board-data\.js，共 0 个站\n$/);
        let enOut = execFileSync(node, [join(repo, 'fetch.mjs'), '--board-only'], { env: env('en_US.UTF-8'), encoding: 'utf8' });
        assert.match(enOut, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d Rebuilt data\/board-data\.js from local data, 0 sites\n$/);
        let flag = execFileSync(node, [join(repo, 'fetch.mjs'), '--board-only', '--lang', 'zh'], { env: env('en_US.UTF-8'), encoding: 'utf8' });
        assert.match(flag, /已用本地数据/);
    } finally { cleanup(d.base); }
});

test('终端词条：setup / check / fetch / run 里写死的 log_、setup_、check_ 键两种语言都有', () => {
    let files = ['setup.mjs', 'fetch.mjs', 'lib/setup.mjs', 'lib/check.mjs', 'lib/run.mjs', 'lib/schedule.mjs', 'tools/demo-data.mjs'];
    let keys = new Set;
    for (let f of files) for (let m of readFileSync(join(repo, f), 'utf8').matchAll(/'((?:log|setup|check)_\w+)'/g)) keys.add(m[1]);
    assert.ok(keys.size > 50, '扫到的键太少：' + keys.size);
    let missing = [...keys].filter(k => !(k in I.DICT.zh) || !(k in I.DICT.en));
    assert.deepEqual(missing, []);
    // 终端词条里不用破折号、不用 emoji
    for (let lang of ['zh', 'en']) for (let [k, v] of Object.entries(I.DICT[lang])) {
        if (!/^(log|setup|check)_/.test(k) || typeof v !== 'string') continue;
        assert.ok(!/[\u2014\u2013]|\p{Extended_Pictographic}/u.test(v), lang + '.' + k);
    }
    assert.equal(fileUrl('C:\\a b\\index.html', 'win32'), 'file:///C:/a%20b/index.html');
});

// ---------- 开源整理 ----------

// 要查的词拆开写，免得这个测试文件自己被扫到
let PERSONAL = [['play', 'huedle'], ['raru', 'mo'], ['lookma', 'nocode'], ['crush', 'svg'], ['ka', 'te']].map(p => p.join(''));
let ABS_HOME = '/' + 'Users/';

function walk(dir, out = []) {
    for (let name of execFileSync('/bin/ls', ['-A', dir], { encoding: 'utf8' }).split('\n').filter(Boolean)) {
        let rel = dir === repo ? name : dir.slice(repo.length + 1) + '/' + name;
        if (['.git', 'docs', 'data', 'node_modules'].includes(rel)) continue;
        let full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, out);
        else out.push(rel);
    }
    return out;
}

test('开源：仓库里（除 docs/ data/ .git）搜不到真实域名、用户名、家目录绝对路径（斜杠 Users 斜杠）', () => {
    let files = walk(repo).filter(f => !/\.(woff2|png|jpg|ico)$/.test(f) && !f.endsWith('.DS_Store'));
    assert.ok(files.includes('README.md') && files.includes('tests/fixtures.mjs') && files.includes('vendor/mx.min.js'), '文件列表不对');
    let hits = [];
    for (let f of files) {
        let text = readFileSync(join(repo, f), 'utf8');
        for (let w of PERSONAL) if (text.toLowerCase().includes(w)) hits.push(f + '：' + w);
        if (text.includes(ABS_HOME)) hits.push(f + '：' + ABS_HOME);
    }
    assert.deepEqual(hits, []);
});
