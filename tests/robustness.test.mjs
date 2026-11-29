// 定时安装的可靠性（密钥目录传进定时任务、重装失败能恢复、cron 只认自己的行、卸载失败不报成功）、
// setup 的参数和退出码、Ctrl+C、错误分类、页面数据里的日志目录、收录旧错误不冒充“这次”、README。
// 系统命令、网络、输入全部注入；只有 Ctrl+C 那条真的起一个 setup.mjs 进程（密钥目录是空的临时目录，走不到联网那一步）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { main } from '../lib/setup.mjs';
import * as S from '../lib/schedule.mjs';
import { configDirFrom } from '../lib/cli.mjs';
import { buildBoard } from '../lib/board.mjs';
import { run as realRun } from '../lib/run.mjs';
import { makeFetch, makeDirs, cleanup, LOOKUP } from './fixtures.mjs';
// 抓站点网页前的 DNS 查询一律用假的（不连网）
let run = o => realRun({ lookup: LOOKUP, ...o });

let repo = dirname(dirname(fileURLToPath(import.meta.url)));
let req = createRequire(import.meta.url);
let I = req('../i18n.js');
let C = req('../calc.js');
let read = f => readFileSync(join(repo, f), 'utf8');

function fakeIo(answers) {
    let q = [...answers], prompts = [], printed = [];
    let next = p => { prompts.push(p); return Promise.resolve(q.length ? q.shift() : null); };
    return { ask: next, askSecret: p => { prompts.push('[secret] ' + p); return Promise.resolve(q.length ? q.shift() : null); }, print: s => printed.push(s), prompts, printed };
}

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

let down = async () => { throw new TypeError('fetch failed'); };

// ---------- 密钥目录传进定时任务 ----------

test('定时任务带上 setup 用的密钥目录：plist、crontab、.cmd 都有 --config-dir；fetch.mjs 认它，优先于环境变量', async () => {
    let custom = '/srv/my keys';
    let opts = { node: '/n', repo: '/r', logDir: '/l', lang: 'en', configDir: custom };
    let plist = S.launchdPlist(read('launchd/local.search-board.fetch.plist.template'), opts);
    assert.match(plist, /<string>--config-dir<\/string>\s*<string>\/srv\/my keys<\/string>/);
    assert.ok(S.cronLines(opts).every(l => l.includes("--config-dir '/srv/my keys'")));
    assert.ok(S.winWrapper({ ...opts, configDir: 'D:\\my keys' }).includes('--config-dir "D:\\my keys"'));
    // setup 的自定义目录（SEARCH_BOARD_CONFIG_DIR）一路传到 crontab 里
    let d = makeDirs();
    try {
        let cmd = fakeCmd({ 'crontab -l': { code: 1, stderr: 'no crontab for u' } });
        assert.equal(await main(deps(d, { platform: 'linux', io: fakeIo(['', '', 'n', '']), runCmd: cmd })), 0);
        let w = cmd.calls.find(c => c.args[0] === '-').input;
        assert.equal(w.split('\n').filter(l => l.includes("--config-dir '" + d.configDir + "'")).length, 2, w);
    } finally { cleanup(d.base); }
    // fetch.mjs 读目录的顺序：--config-dir > SEARCH_BOARD_CONFIG_DIR > 默认
    assert.equal(configDirFrom(['--config-dir', '/a'], { SEARCH_BOARD_CONFIG_DIR: '/b' }, '/c'), '/a');
    assert.equal(configDirFrom(['--config-dir=/a'], {}, '/c'), '/a');
    assert.equal(configDirFrom([], { SEARCH_BOARD_CONFIG_DIR: '/b' }, '/c'), '/b');
    assert.equal(configDirFrom([], {}, '/c'), '/c');
    assert.match(read('fetch.mjs'), /let configDir = configDirFrom\(process\.argv\.slice\(2\), process\.env, DEFAULT_CONFIG_DIR\);/);
    // setup 第一次拉取也显式传 --config-dir
    assert.match(read('setup.mjs'), /'--config-dir', configDir\]/);
});

// ---------- macOS 重装 ----------

// 临时文件（.new）和备份（.bak，文件名带时间）都放在日志目录；LaunchAgents 里也不能有
function leftovers(plist) {
    let ls = d => { try { return readdirSync(d).map(n => join(d, n)); } catch { return []; } };
    let logs = join(dirname(dirname(dirname(plist))), 'Library', 'Logs', 'search-board');
    return [...ls(logs), ...ls(dirname(plist))].filter(f => /\.(new|bak)$/.test(f));
}

function macSetup(d, cmd, answers = ['', '', 'n', 'y']) {
    let io = fakeIo(answers);
    return { io, run: () => main(deps(d, { io, runCmd: cmd })) };
}

test('定时 macOS 重装：plutil -lint 不过时旧任务一点不动（不 bootout、旧 plist 原样），退出码 1', async () => {
    let d = makeDirs();
    try {
        let plist = join(d.base, 'home', 'Library', 'LaunchAgents', 'local.search-board.fetch.plist');
        mkdirSync(dirname(plist), { recursive: true });
        writeFileSync(plist, 'OLD');
        let cmd = fakeCmd({ 'plutil -lint': { code: 1, stderr: 'bad plist' } });
        let m = macSetup(d, cmd);
        assert.equal(await m.run(), 1);
        assert.equal(readFileSync(plist, 'utf8'), 'OLD');
        // 临时文件（放在日志目录）和备份都不留
        assert.deepEqual(leftovers(plist), []);
        assert.deepEqual(cmd.calls.map(c => c.cmd + ' ' + c.args[0]), ['plutil -lint']);
        assert.ok(m.io.printed.includes('    原来的定时任务没动。'), m.io.printed.join('\n'));
    } finally { cleanup(d.base); }
});

test('定时 macOS 重装：bootstrap 两次都失败时换回旧 plist 并重新 bootstrap，报告失败；原来没装过时拿掉新 plist', async () => {
    let d = makeDirs();
    try {
        let plist = join(d.base, 'home', 'Library', 'LaunchAgents', 'local.search-board.fetch.plist');
        mkdirSync(dirname(plist), { recursive: true });
        writeFileSync(plist, 'OLD');
        let n = 0;
        // 新的两次都失败，第三次（换回旧的）成功
        let cmd = fakeCmd({ 'launchctl bootstrap': () => (++n <= 2 ? { code: 5, stderr: 'Bootstrap failed: 5: Input/output error' } : { code: 0 }) });
        let m = macSetup(d, cmd);
        assert.equal(await m.run(), 1);
        assert.equal(readFileSync(plist, 'utf8'), 'OLD', '旧 plist 放回去了');
        assert.equal(cmd.calls.filter(c => c.args[0] === 'bootstrap').length, 3);
        let out = m.io.printed.join('\n');
        assert.match(out, /定时拉取没装上：launchctl bootstrap 退出码 5/);
        assert.match(out, /现在的实际状态：\n {4}已经换回原来的定时任务，它照旧在跑。/);

        // 换回旧的也失败：如实说现在没有定时任务在跑，给手动加载的命令
        // 现在的状态是再问一次 launchctl print 得来的（这里说找不到 = 没加载），不是推断；加载命令里的路径带引号
        let cmd2 = fakeCmd({ 'launchctl bootstrap': { code: 5, stderr: 'Bootstrap failed: 5: Input/output error' }, 'launchctl print': { code: 113, stderr: 'Could not find service' } });
        let m2 = macSetup(d, cmd2);
        assert.equal(await m2.run(), 1);
        assert.equal(readFileSync(plist, 'utf8'), 'OLD');
        let out2 = m2.io.printed.join('\n');
        assert.match(out2, /想换回原来的定时任务也没成功：launchctl bootstrap 退出码 5[\s\S]*定时任务现在没有加载（不会按时跑）。\n {4}这次已经把原来的定时任务停掉了。\n {4}配置文件 .*：在，是原来的配置/);
        assert.ok(m2.io.printed.includes("    launchctl bootstrap gui/501 '" + plist + "'"), out2);

    } finally { cleanup(d.base); }
    // 原来没装过：两次都失败后把这次写的 plist 拿掉，不留一个下次登录会被加载的文件
    let e = makeDirs();
    try {
        let plist = join(e.base, 'home', 'Library', 'LaunchAgents', 'local.search-board.fetch.plist');
        let m3 = macSetup(e, fakeCmd({ 'launchctl bootstrap': { code: 5, stderr: 'x' } }));
        assert.equal(await m3.run(), 1);
        assert.ok(!existsSync(plist));
        // 临时文件（放在日志目录）和备份都不留
        assert.deepEqual(leftovers(plist), []);
        assert.ok(m3.io.printed.includes('    这次写的配置已经拿掉，定时任务没有装。'), m3.io.printed.join('\n'));
    } finally { cleanup(e.base); }
});

// ---------- cron 只认自己的行 ----------

test('定时 Linux：用户自己的注释里含标记文字、或标记出现在行中间，安装卸载都不动它；只认整行相同或行尾是完整标记的任务行', async () => {
    let mine = S.cronLines({ node: '/n', repo: '/r', logDir: '/l', lang: 'zh', configDir: '/k' });
    let user = [
        '# 我的备注：' + S.CRON_MARK + ' 这两行是看板装的',
        '# ' + S.CRON_MARK,
        '0 1 * * * /usr/bin/backup ' + S.CRON_MARK + ' --keep',
        '*/5 * * * * /usr/bin/other'
    ].join('\n') + '\n';
    let installed = S.mergeCrontab(user, mine);
    assert.equal(installed, user + mine.join('\n') + '\n', '用户的四行原样保留');
    assert.equal(S.mergeCrontab(installed, mine), installed, '重复装不重复加');
    assert.equal(S.mergeCrontab(installed, []), user, '卸载只去掉自己的两行');
    // 旧版装的（node 路径不同）也认得：行尾是完整标记的任务行
    let older = '30 9 * * * cd /old && /old/node fetch.mjs ' + S.CRON_MARK + '\n';
    assert.equal(S.mergeCrontab(user + older, mine), user + mine.join('\n') + '\n');
    assert.equal(S.isOwnCronLine('# ' + S.CRON_MARK), false);
    assert.equal(S.isOwnCronLine(mine[0]), true);

    let d = makeDirs();
    try {
        // 卸载：只有用户自己的行（含标记文字的注释）时说“不用卸”，crontab 不写
        let cmd = fakeCmd({ 'crontab -l': { code: 0, stdout: user } });
        let io = fakeIo([]);
        assert.equal(await main(deps(d, { platform: 'linux', argv: ['--uninstall-schedule'], io, runCmd: cmd })), 0);
        assert.deepEqual(io.printed, ['没找到 setup 装的定时任务，不用卸。']);
        assert.ok(!cmd.calls.some(c => c.args[0] === '-'));
        // 装：写回去的内容里用户的行一行不少
        let cmd2 = fakeCmd({ 'crontab -l': { code: 0, stdout: user } });
        await main(deps(d, { platform: 'linux', io: fakeIo(['', '', 'n', '']), runCmd: cmd2 }));
        let w = cmd2.calls.find(c => c.args[0] === '-').input;
        assert.ok(w.startsWith(user), w);
        assert.equal(w.split('\n').filter(l => S.isOwnCronLine(l)).length, 2);
    } finally { cleanup(d.base); }
});

// ---------- setup 的参数、退出码 ----------

test('setup 参数：--check 和 --uninstall-schedule 一起给是用法错误；--check=1 这类带等号的开关报错，不走完整流程', async () => {
    let d = makeDirs();
    try {
        for (let argv of [['--check', '--uninstall-schedule'], ['--uninstall-schedule', '--check'], ['--check=1'], ['--uninstall-schedule=yes'], ['--help=1']]) {
            let io = fakeIo([]);
            let dep = deps(d, { argv, io });
            assert.equal(await main(dep), 1, argv.join(' '));
            assert.deepEqual(io.prompts, [], argv.join(' '));
            assert.deepEqual(dep.runCmd.calls, [], argv.join(' '));
            assert.ok(io.printed.some(l => l.startsWith('用法：')), argv.join(' '));
        }
        let io = fakeIo([]);
        await main(deps(d, { argv: ['--check', '--uninstall-schedule'], io }));
        assert.equal(io.printed[0], '--check 和 --uninstall-schedule 不能一起用，一次只做一件事。');
        let io2 = fakeIo([]);
        await main(deps(d, { argv: ['--check=1'], io: io2 }));
        assert.equal(io2.printed[0], '--check 不带值，写成 --check 就行（现在是 --check=1）');
        // --lang=en 照常认
        assert.equal(await main(deps(d, { argv: ['--lang=en', '--check'], io: fakeIo([]) })), 0);
    } finally { cleanup(d.base); }
});

test('--check：只看配了密钥的那几家；只配了一家且通 → 0；配了的有一家不通 → 1；一家都没配 → 1', async () => {
    let g = makeDirs({ bing: false });
    try {
        let io = fakeIo([]);
        assert.equal(await main(deps(g, { argv: ['--check'], io })), 0);
        assert.equal(io.printed[io.printed.length - 1], '配了密钥的谷歌是通的（另一家没配，不算失败）。');
        let en = fakeIo([]);
        assert.equal(await main(deps(g, { argv: ['--check', '--lang', 'en'], io: en })), 0);
        assert.match(en.printed[en.printed.length - 1], /^Google, the only source with a key, works/);
        assert.equal(await main(deps(g, { argv: ['--check'], io: fakeIo([]), fetchImpl: makeFetch({ googleTokenFail: true }) })), 1);
    } finally { cleanup(g.base); }
    let b = makeDirs({ google: false });
    try {
        assert.equal(await main(deps(b, { argv: ['--check'], io: fakeIo([]) })), 0);
        assert.equal(await main(deps(b, { argv: ['--check'], io: fakeIo([]), fetchImpl: down })), 1);
    } finally { cleanup(b.base); }
    let none = makeDirs({ google: false, bing: false });
    try {
        let io = fakeIo([]);
        assert.equal(await main(deps(none, { argv: ['--check'], io })), 1);
        assert.match(io.printed[io.printed.length - 1], /^一家都没配密钥/);
    } finally { cleanup(none.base); }
});

test('setup：第 4 步一家都没连通时，第 6 步定时默认不装并说明原因；硬要装也行；结尾说还没连通、退出码 1', async () => {
    let d = makeDirs();
    try {
        // 密钥都在，但网络不通：直接回车 = 不装
        let io = fakeIo(['', '', '']);
        let dep = deps(d, { io, fetchImpl: down });
        assert.equal(await main(dep), 1);
        assert.deepEqual(dep.runCmd.calls, [], '默认不装');
        assert.ok(io.printed.includes('上面一家都没连通，现在装定时也只会每次都失败，默认不装。'));
        assert.ok(io.prompts.some(p => /\[y\/N\] $/.test(p) && p.startsWith('还是要装定时拉取吗')), io.prompts.join('\n'));
        assert.equal(io.printed[io.printed.length - 1], '还没有连通任何一家。按上面的提示修好后，再跑一次 node setup.mjs。');
        assert.ok(!io.printed.some(l => l.startsWith('设置完了')));
        // 答 y：照装，但结尾照样说没连通、退出码 1
        let io2 = fakeIo(['', '', 'y']);
        let dep2 = deps(d, { io: io2, fetchImpl: down });
        assert.equal(await main(dep2), 1);
        assert.ok(dep2.runCmd.calls.some(c => c.args[0] === 'bootstrap'));
        // 有一家通：照旧默认装，退出码 0
        let io3 = fakeIo(['', '', 'n', '']);
        let dep3 = deps(d, { io: io3 });
        assert.equal(await main(dep3), 0);
        assert.ok(dep3.runCmd.calls.some(c => c.args[0] === 'bootstrap'));
        assert.match(io3.printed[io3.printed.length - 1], /^设置完了/);
    } finally { cleanup(d.base); }
});

test('setup：Windows 上如实说密钥文件的权限依赖用户目录（不说“只有你自己能读”）', async () => {
    let d = makeDirs({ google: false, bing: false });
    try {
        let io = fakeIo(['', '', '']);
        await main(deps(d, { platform: 'win32', env: { LANG: 'zh_CN.UTF-8', SEARCH_BOARD_CONFIG_DIR: d.configDir, LOCALAPPDATA: 'C:\\L' }, io, fs: { mkdirSync() {}, writeFileSync() {}, readFileSync: () => '', existsSync: () => false, unlinkSync() {}, renameSync() {} } }));
        let line = io.printed.find(l => l.startsWith('密钥放在 '));
        assert.match(line, /Windows 上不改权限，能不能被别人读取决于你用户目录本身的权限/);
        assert.doesNotMatch(line, /只有你自己能读/);
        assert.match(I.t('en', 'setup_mode_win'), /depends on the permissions of your user folder/);
    } finally { cleanup(d.base); }
});

// ---------- Ctrl+C ----------

// 真起一个 setup.mjs：HOME、密钥目录都指向空的临时目录；在第 2 步等输入时按 Ctrl+C，后面的步骤（测连通、装定时）走不到
function tempEnv() {
    let base = mkdtempSync(join(tmpdir(), 'search-board-test-sigint-'));
    return { base, env: { PATH: process.env.PATH || '', HOME: base, LANG: 'en_US.UTF-8', SEARCH_BOARD_CONFIG_DIR: join(base, 'cfg') } };
}

test('Ctrl+C：输入是管道时，SIGINT 立刻退出，退出码 130，不往下跑', async () => {
    let { base, env } = tempEnv();
    try {
        let child = spawn(process.execPath, [join(repo, 'setup.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '';
        let code = await new Promise((resolve, reject) => {
            let timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('超时：' + out)); }, 15000);
            child.stdout.on('data', b => {
                out += b;
                if (/Path to the service account JSON file/.test(out) && !child.sent) { child.sent = true; child.kill('SIGINT'); }
            });
            child.on('exit', (c, sig) => { clearTimeout(timer); resolve(c ?? sig); });
        });
        assert.equal(code, 130, out);
        assert.doesNotMatch(out, /\[3\/6\]|No more input/);
    } finally { cleanup(base); }
});

// 终端（TTY）里 Ctrl+C 被 readline 接住，走的是另一条路；用 python 的 pty 模拟一个终端按 Ctrl+C。没有 python3 时跳过
let PTY = `
import os, pty, select, sys, time
node, script = sys.argv[1], sys.argv[2]
pid, fd = pty.fork()
if pid == 0:
    os.execv(node, [node, script])
buf = b''
end = time.time() + 15
sent = False
while time.time() < end:
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try:
            chunk = os.read(fd, 4096)
        except OSError:
            break
        if not chunk:
            break
        buf += chunk
    if not sent and b'service account JSON file' in buf:
        os.write(fd, b'\\x03')
        sent = True
_, status = os.waitpid(pid, 0)
sys.stdout.write(str(os.WEXITSTATUS(status) if os.WIFEXITED(status) else -1) + '\\n' + buf.decode('utf8', 'replace'))
`;

test('Ctrl+C：在终端里（readline 接住的 Ctrl+C）也立刻退出，退出码 130，不当成“输入读完”', { skip: !existsSync('/usr/bin/python3') && 'no python3' }, () => {
    let { base, env } = tempEnv();
    try {
        let r = spawnSync('/usr/bin/python3', ['-I', '-c', PTY, process.execPath, join(repo, 'setup.mjs')], { env, encoding: 'utf8', timeout: 30000 });
        let [code, ...rest] = String(r.stdout).split('\n');
        let out = rest.join('\n');
        assert.equal(code, '130', out + r.stderr);
        assert.doesNotMatch(out, /\[3\/6\]|No more input/);
    } finally { cleanup(base); }
});

// ---------- 页面数据里的日志目录 ----------

test('红条里的日志目录按本机系统给：fetch 把日志目录写进页面数据，页面直接显示，不写死 macOS 路径', () => {
    let store = { sites: {}, lastRunAt: null };
    assert.equal(buildBoard(store, { logDir: '~/.local/state/search-board' }).logDir, '~/.local/state/search-board');
    assert.equal(buildBoard(store, {}).logDir, null);
    assert.equal(S.paths({ platform: 'linux', home: '/h' }).logDir, '/h/.local/state/search-board');
    assert.equal(S.paths({ platform: 'win32', home: 'C:\\U', env: { LOCALAPPDATA: 'C:\\U\\L' } }).logDir, 'C:\\U\\L\\search-board\\logs');
    let app = read('app.js');
    assert.doesNotMatch(app, /Library\/Logs/);
    assert.match(app, /mx\.code\(D\.logDir\)/);
    assert.match(app, /tx\.t\('stale_banner_nolog', \{ days: stale\.days \}\)/);
    for (let l of ['zh', 'en']) assert.doesNotMatch(I.t(l, 'stale_banner_nolog', { days: 3 }), /undefined|Library/);
    // fetch.mjs --board-only 写出的页面数据带着本机的日志目录（家目录换成 ~）
    let d = makeDirs();
    try {
        execFileSync(process.execPath, [join(repo, 'fetch.mjs'), '--board-only'], { env: { PATH: '', HOME: d.base, LANG: 'en_US.UTF-8', SEARCH_BOARD_DATA_DIR: d.dataDir, SEARCH_BOARD_CONFIG_DIR: d.configDir }, encoding: 'utf8' });
        let js = readFileSync(join(d.dataDir, 'board-data.js'), 'utf8');
        let board = JSON.parse(js.slice(js.indexOf('=') + 1).trim().replace(/;$/, ''));
        let want = process.platform === 'darwin' ? '~/Library/Logs/search-board' : process.platform === 'linux' ? '~/.local/state/search-board' : null;
        if (want) assert.equal(board.logDir, want);
        else assert.ok(board.logDir);
    } finally { cleanup(d.base); }
});

// ---------- 收录旧错误不冒充“这次” ----------

test('收录：sitemap 出错记下时间；下一次两家都拉取失败（收录检查没跑）时，清单写“上次检查（日期）”，不说“这次”', async () => {
    let d = makeDirs();
    try {
        let t1 = new Date(2026, 10, 25, 9), t2 = new Date(2026, 10, 26, 9);
        let r1 = await run({ fetchImpl: makeFetch({ sitemapDown: true }), now: t1, configDir: d.configDir, dataDir: d.dataDir });
        let site = r1.board.sites.find(s => s.index.sitemap.error);
        assert.ok(site, '有个站的 sitemap 出错');
        assert.equal(site.index.sitemap.failedAt, t1.toISOString());
        assert.equal(r1.board.fetchedAt, t1.toISOString());
        let a1 = C.attentionList(r1.board, t1).filter(i => i.msg.code === 'attn_sitemap_failed');
        assert.ok(a1.length && a1.every(i => /这次 sitemap 没抓到/.test(I.msg('zh', i.msg))));
        // 第二次：两家都连不上，收录检查不跑，上次的错误还在数据里
        let r2 = await run({ fetchImpl: down, now: t2, configDir: d.configDir, dataDir: d.dataDir });
        let a2 = C.attentionList(r2.board, t2).filter(i => i.msg.code === 'attn_sitemap_failed');
        assert.ok(a2.length);
        for (let i of a2) {
            assert.match(I.msg('zh', i.msg), /上次检查（2026-11-25）没抓到 sitemap/);
            assert.doesNotMatch(I.msg('zh', i.msg) + I.msg('en', i.msg), /这次|this time/);
        }
        // 再成功一次：错误清掉
        let r3 = await run({ fetchImpl: makeFetch(), now: new Date(2026, 10, 27, 9), configDir: d.configDir, dataDir: d.dataDir });
        assert.ok(r3.board.sites.every(s => !s.index.sitemap.error && s.index.sitemap.failedAt === null));
    } finally { cleanup(d.base); }
});

// ---------- README、文案、内部用语 ----------

test('README：截图在 assets/screenshot.png；常见问题有禁止下载密钥、只有所有者能加用户、macOS 隐私权限三条；Linux 两份日志、Windows 的 run-fetch.cmd 全文', () => {
    assert.ok(existsSync(join(repo, 'assets')), 'assets/ 存在');
    for (let f of ['README.md', 'README.zh-CN.md']) {
        let t = read(f);
        assert.match(t, /assets\/screenshot\.png/, f);
        assert.doesNotMatch(t, /docs\/screenshot|\]\(docs\//, f + '：不链接 docs/');
        assert.match(t, /iam\.disableServiceAccountKeyCreation/, f);
        assert.match(t, f === 'README.md' ? /only an? (site )?owner/i : /只有.{0,6}所有者/, f);
        assert.match(t, /Operation not permitted/, f);
        assert.match(t, /fetch\.err\.log/, f);
        assert.match(t, /setlocal DisableDelayedExpansion/, f + '：Windows 的 .cmd 全文');
        assert.match(t, /--config-dir/, f);
        assert.match(t, /Windows/, f);
    }
});

test('文案：缺密钥提示让运行 node setup.mjs；英文界面里拼出来的 Bing 报错不用全角括号；演示数据的提示跟 LANG 走', () => {
    for (let code of ['google_key_missing', 'bing_key_missing']) {
        assert.match(I.msg('zh', { code, path: 'p' }), /node setup\.mjs/);
        assert.match(I.msg('en', { code, path: 'p' }), /node setup\.mjs/);
    }
    assert.doesNotMatch(read('lib/http.mjs').split('\n').filter(l => !l.trim().startsWith('//')).join('\n'), /[（）]/);
    // 演示数据：数据目录换到临时目录，已有 store.json 时拒绝，提示按 LANG 出
    let d = makeDirs();
    try {
        mkdirSync(d.dataDir, { recursive: true });
        writeFileSync(join(d.dataDir, 'store.json'), '{}');
        for (let [lang, re] of [['en_US.UTF-8', /^data\/store\.json already exists/], ['zh_CN.UTF-8', /^data\/store\.json 已存在/]]) {
            let r = spawnSync(process.execPath, [join(repo, 'tools', 'demo-data.mjs')], { env: { PATH: '', HOME: d.base, LANG: lang, SEARCH_BOARD_DATA_DIR: d.dataDir }, encoding: 'utf8' });
            assert.equal(r.status, 1);
            assert.match(r.stderr, re);
        }
        let empty = join(d.base, 'demo');
        mkdirSync(empty);
        let r = spawnSync(process.execPath, [join(repo, 'tools', 'demo-data.mjs')], { env: { PATH: '', HOME: d.base, LANG: 'en_US.UTF-8', SEARCH_BOARD_DATA_DIR: empty }, encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        assert.match(r.stdout, /^Wrote demo data to data\/board-data\.js/);
        assert.ok(existsSync(join(empty, 'board-data.js')));
    } finally { cleanup(d.base); }
});

test('代码和测试里不提内部文档（返工单、任务书）；index.html 的 lang 不写死中文', () => {
    let files = execFileSync('/usr/bin/git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: repo, encoding: 'utf8' }).split('\n')
        .filter(f => f && !f.startsWith('docs/') && !f.startsWith('data/') && /\.(mjs|js|html|css|json|template|md|txt)$/.test(f) && f !== 'tests/robustness.test.mjs');
    assert.ok(files.includes('lib/run.mjs') && files.includes('tests/calc.test.mjs'));
    let words = [['返工', '单'], ['任务', '书'], ['二', '期']].map(w => w.join(''));
    let hits = [];
    for (let f of files) for (let w of words) if (read(f).includes(w)) hits.push(f + '：' + w);
    assert.deepEqual(hits, []);
    assert.doesNotMatch(read('index.html'), /<html lang="zh-CN">/);
    assert.match(read('app.js'), /document\.documentElement\.lang = I\.HTML_LANG\[lang\]/);
});
