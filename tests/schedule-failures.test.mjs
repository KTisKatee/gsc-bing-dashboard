// 定时安装 / 卸载的每个失败点：系统实际状态 = 报告内容；状态不明时不删文件、不报成功。
// 另外：给人粘贴的命令里路径的引用、Bing 错误码优先、密钥不管多短都脱敏、Bing Key 格式提示
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as S from '../lib/schedule.mjs';
import { main } from '../lib/setup.mjs';
import { classifyBing, describe } from '../lib/check.mjs';
import { redact, registerSecret } from '../lib/http.mjs';
import { makeDirs, makeFetch, cleanup, SERVICE_ACCOUNT, FAKE_BING_KEY } from './fixtures.mjs';

let repo = dirname(dirname(fileURLToPath(import.meta.url)));
let I = createRequire(import.meta.url)('../i18n.js');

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

function fakeIo(answers) {
    let q = [...answers], prompts = [], printed = [];
    let next = p => { prompts.push(p); return Promise.resolve(q.length ? q.shift() : null); };
    return { ask: next, askSecret: p => { prompts.push('[secret] ' + p); return Promise.resolve(q.length ? q.shift() : null); }, print: s => printed.push(s), prompts, printed, get text() { return printed.join('\n') + '\n' + prompts.join('\n'); } };
}

// 内存文件系统；fail = { 操作名: 路径 => true } 时那一步抛错。模板从仓库里真读
function memFs(fail = {}) {
    let files = new Map, dirs = new Set, modes = new Map;
    let boom = (op, p) => { if (fail[op]?.(p)) throw new Error('EACCES: ' + op + ' ' + p); };
    return {
        files, dirs, modes,
        mkdirSync: (p, o) => { boom('mkdir', p); dirs.add(p); if (o?.mode != null) modes.set(p, o.mode); },
        writeFileSync: (p, c, o) => { boom('write', p); if (!files.has(p) && o?.mode != null) modes.set(p, o.mode); files.set(p, String(c)); },
        readdirSync: d => { boom('readdir', d); return [...files.keys()].filter(f => f.slice(0, f.lastIndexOf('/')) === d).map(f => f.slice(f.lastIndexOf('/') + 1)); },
        readFileSync: p => p.endsWith('.template') ? readFileSync(p, 'utf8') : (() => { boom('read', p); if (!files.has(p)) throw new Error('ENOENT ' + p); return files.get(p); })(),
        existsSync: p => { boom('exists', p); return files.has(p) || dirs.has(p); },
        unlinkSync: p => { boom('unlink', p); files.delete(p); },
        renameSync: (a, b) => { boom('rename', a); if (!files.has(a)) throw new Error('ENOENT ' + a); files.set(b, files.get(a)); files.delete(a); }
    };
}

// 家目录里带空格和单引号，顺便检查打印的命令引用对了
let HOME = "/h/my home/it's";
let PLIST = HOME + '/Library/LaunchAgents/local.search-board.fetch.plist';
let TMP = HOME + '/Library/Logs/search-board/local.search-board.fetch.plist.new';
// 备份文件名带这次安装的时间（UTC 到毫秒）
let NOW = Date.UTC(2026, 10, 29, 1, 2, 3, 456);
let LOGS = HOME + '/Library/Logs/search-board';
let BAK = LOGS + '/local.search-board.fetch.plist.20261129T010203456Z.bak';
let SVC = 'gui/501/local.search-board.fetch';
let mac = (runCmd, fs) => ({ platform: 'darwin', home: HOME, env: {}, repo, node: '/usr/local/bin/node', lang: 'zh', uid: 501, configDir: '/k', runCmd, fs, sleep: async () => {}, now: NOW });
let text = (lang, e) => [I.t(lang, e.info.code, e.info), ...e.notes.map(n => I.t(lang, n.code, n)), ...e.fix.map(f => (f.note ? I.t(lang, f.note) + ' ' : '') + f.cmd)].join('\n');
let NOT_FOUND = { code: 113, stderr: 'Could not find service "local.search-board.fetch" in domain for user gui: 501' };
let q = S.sh;

async function failure(p) {
    try { await p; } catch (e) { return e; }
    assert.fail('应该失败');
}

// ---------- 1. macOS 重装：bootout 失败时先问 launchctl print ----------

test('macOS 重装：bootout 失败而 print 说任务还在加载：停手，不替换 plist、不 bootstrap，报告失败', async () => {
    let F = memFs();
    F.files.set(PLIST, 'OLD');
    let cmd = fakeCmd({ 'launchctl bootout': { code: 5, stderr: 'Boot-out failed: 5: Input/output error' }, 'launchctl print': { code: 0, stdout: 'state = running' } });
    let e = await failure(S.install(mac(cmd, F)));
    assert.ok(e instanceof S.SchedError);
    assert.equal(F.files.get(PLIST), 'OLD', '旧 plist 没换');
    assert.ok(!F.files.has(TMP) && !F.files.has(BAK), '临时文件和备份拿掉了');
    assert.deepEqual(cmd.calls.map(c => c.args[0]), ['-lint', 'bootout', 'print']);
    assert.deepEqual(e.notes, [{ code: 'setup_state_old_running' }]);
    assert.deepEqual(e.fix.map(f => f.cmd), ['launchctl bootout ' + SVC, 'node setup.mjs']);
});

test('macOS 重装：bootout 失败、print 自己也失败（不是“找不到”）：按状态不明停手，不替换 plist', async () => {
    let F = memFs();
    F.files.set(PLIST, 'OLD');
    let cmd = fakeCmd({ 'launchctl bootout': { code: 5, stderr: 'Input/output error' }, 'launchctl print': { code: 1, stderr: 'Operation not permitted' } });
    let e = await failure(S.install(mac(cmd, F)));
    assert.equal(F.files.get(PLIST), 'OLD');
    assert.ok(!cmd.calls.some(c => c.args[0] === 'bootstrap'));
    assert.equal(e.notes[0].code, 'setup_state_ld_unknown');
    assert.match(text('zh', e), /查不到定时任务现在是什么状态：launchctl print 退出码 1：Operation not permitted\n原来的定时任务没动。/);
    assert.ok(e.fix.some(f => f.cmd === 'launchctl print ' + SVC));
});

// ---------- 2. macOS 重装：bootout 之后每一步失败都报实际状态 + 修复命令 ----------

test('macOS 重装：改名换上新 plist 失败：不抛原始异常，报“旧任务已停、新 plist 还在 .new、旧 plist 还在”，给加载旧任务的命令（路径引好）', async () => {
    let F = memFs({ rename: p => p === TMP });
    F.files.set(PLIST, 'OLD');
    let cmd = fakeCmd({ 'launchctl print': NOT_FOUND });
    let e = await failure(S.install(mac(cmd, F)));
    assert.ok(e instanceof S.SchedError, String(e));
    assert.equal(e.info.code, 'setup_file_failed');
    assert.equal(e.info.op, 'rename');
    assert.deepEqual(e.notes.map(n => n.code), ['setup_state_ld_off', 'setup_state_ld_stopped', 'setup_state_plist_old', 'setup_state_plist_tmp', 'setup_state_plist_bak']);
    assert.ok(!cmd.calls.some(c => c.args[0] === 'bootstrap'));
    assert.equal(e.fix[0].cmd, 'launchctl bootstrap gui/501 ' + q(PLIST));
    assert.match(text('zh', e), /^改名 .*\.new 没成功：EACCES/);
});

test('macOS 重装：两次 bootstrap 失败后回写旧 plist 也失败：报“新 plist 在正式位置、旧的在 .bak”，给从备份恢复的命令', async () => {
    let F = memFs({ write: p => p === PLIST });
    F.files.set(PLIST, 'OLD');
    let cmd = fakeCmd({ 'launchctl bootstrap': { code: 5, stderr: 'Bootstrap failed: 5' }, 'launchctl print': NOT_FOUND });
    let e = await failure(S.install(mac(cmd, F)));
    assert.ok(e instanceof S.SchedError);
    assert.equal(e.info.code, 'setup_cmd_failed');
    assert.equal(e.notes[0].code, 'setup_state_restore_failed');
    assert.equal(e.notes[0].detail.code, 'setup_file_failed');
    assert.deepEqual(e.notes.slice(1).map(n => n.code), ['setup_state_ld_off', 'setup_state_ld_stopped', 'setup_state_plist_new', 'setup_state_plist_bak']);
    assert.equal(F.files.get(BAK), 'OLD', '备份留着');
    assert.equal(e.fix[0].cmd, 'cp ' + q(BAK) + ' ' + q(PLIST) + ' && launchctl bootstrap gui/501 ' + q(PLIST));
    assert.equal(cmd.calls.filter(c => c.args[0] === 'bootstrap').length, 2);
});

test('macOS 重装：回写后重新 bootstrap 旧任务失败：状态是再查一次得来的（print 说还加载着就照实说）', async () => {
    let F = memFs();
    F.files.set(PLIST, 'OLD');
    let printed = 0;
    let cmd = fakeCmd({ 'launchctl bootstrap': { code: 5, stderr: 'x' }, 'launchctl print': () => (++printed, { code: 0 }) });
    let e = await failure(S.install(mac(cmd, F)));
    assert.equal(e.notes[0].code, 'setup_state_restore_failed');
    assert.equal(e.notes[1].code, 'setup_state_ld_on');
    assert.equal(printed, 1);
    assert.equal(F.files.get(PLIST), 'OLD');
    assert.ok(!F.files.has(BAK), '旧 plist 已经放回去，备份不留');
    assert.ok(!e.fix.some(f => /bootstrap/.test(f.cmd)), '还加载着时不叫用户再加载一次');
});

test('macOS 重装：原来的 plist 存在但本来就没加载：两次 bootstrap 失败后只放回文件，不替它加载', async () => {
    let F = memFs();
    F.files.set(PLIST, 'OLD');
    let cmd = fakeCmd({ 'launchctl bootout': { code: 3, stderr: 'No such process' }, 'launchctl print': NOT_FOUND, 'launchctl bootstrap': { code: 5, stderr: 'x' } });
    let e = await failure(S.install(mac(cmd, F)));
    assert.equal(F.files.get(PLIST), 'OLD');
    assert.equal(cmd.calls.filter(c => c.args[0] === 'bootstrap').length, 2);
    assert.deepEqual(e.notes, [{ code: 'setup_state_restored_file' }]);
});

test('macOS 首次安装：两次 bootstrap 失败后删新 plist 也失败：不说“已经拿掉”，报 plist 还在', async () => {
    let F = memFs({ unlink: p => p === PLIST });
    let cmd = fakeCmd({ 'launchctl bootout': { code: 3 }, 'launchctl print': NOT_FOUND, 'launchctl bootstrap': { code: 5, stderr: 'x' } });
    let e = await failure(S.install(mac(cmd, F)));
    assert.ok(F.files.has(PLIST));
    assert.equal(e.notes[0].code, 'setup_state_remove_failed');
    assert.ok(e.notes.some(n => n.code === 'setup_state_plist_new'));
    assert.ok(!e.notes.some(n => n.code === 'setup_state_not_installed'));
});

test('macOS 安装：写 .new、备份旧 plist 失败都报“原来的没动”，不碰 launchctl', async () => {
    for (let [fail, op] of [[{ write: p => p === TMP }, 'write'], [{ write: p => p === BAK }, 'backup']]) {
        let F = memFs(fail);
        F.files.set(PLIST, 'OLD');
        let cmd = fakeCmd();
        let e = await failure(S.install(mac(cmd, F)));
        assert.equal(e.info.op, op);
        assert.deepEqual(e.notes, [{ code: 'setup_state_untouched' }]);
        assert.ok(!cmd.calls.some(c => c.cmd === 'launchctl'), op);
        assert.equal(F.files.get(PLIST), 'OLD');
    }
});

test('macOS 重装成功：备份文件不留', async () => {
    let F = memFs();
    F.files.set(PLIST, 'OLD');
    await S.install(mac(fakeCmd(), F));
    assert.ok(!F.files.has(BAK) && !F.files.has(TMP));
    assert.notEqual(F.files.get(PLIST), 'OLD');
});

// ---------- 3. macOS 卸载 ----------

test('macOS 卸载：bootout 失败、print 不是“找不到”而是别的失败：状态不明，不删 plist、退出码 1', async () => {
    let F = memFs();
    F.files.set(PLIST, 'X');
    let cmd = fakeCmd({ 'launchctl bootout': { code: 5, stderr: 'Input/output error' }, 'launchctl print': { code: 1, stderr: 'Operation not permitted' } });
    let e = (() => { try { S.uninstall(mac(cmd, F)); } catch (e) { return e; } })();
    assert.ok(e instanceof S.SchedError);
    assert.ok(F.files.has(PLIST), 'plist 没删');
    assert.deepEqual(e.notes.map(n => n.code), ['setup_state_ld_unknown', 'setup_state_file_kept']);
    // 走 main：退出码 1
    let d = makeDirs();
    try {
        let io = fakeIo([]);
        let code = await main({ argv: ['--uninstall-schedule'], env: { LANG: 'zh_CN.UTF-8', SEARCH_BOARD_CONFIG_DIR: d.configDir }, platform: 'darwin', home: HOME, cwd: d.base, uid: 501, execPath: '/usr/local/bin/node', repo, io, runCmd: cmd, fs: F });
        assert.equal(code, 1);
        assert.ok(F.files.has(PLIST));
        assert.match(io.printed[0], /^卸载没成功：launchctl bootout 退出码 5/);
    } finally { cleanup(d.base); }
});

test('macOS 卸载：任务停了但删 plist 失败：报失败，说清任务已停、plist 还在，给删除命令（路径引好）', () => {
    let F = memFs({ unlink: () => true });
    F.files.set(PLIST, 'X');
    let e = (() => { try { S.uninstall(mac(fakeCmd(), F)); } catch (e) { return e; } })();
    assert.ok(e instanceof S.SchedError);
    assert.deepEqual(e.notes.map(n => n.code), ['setup_state_ld_stopped', 'setup_state_file_on']);
    assert.equal(e.fix[0].cmd, 'rm ' + q(PLIST));
});

// ---------- 4. Windows 安装：建目录、写 .cmd.new 也在同一套失败报告里 ----------

let WIN_ENV = { LOCALAPPDATA: 'C:\\Users\\a b\\AppData\\Local' };
let WRAP = 'C:\\Users\\a b\\AppData\\Local\\search-board\\run-fetch.cmd';
let win = (runCmd, fs) => ({ platform: 'win32', home: 'C:\\Users\\a b', env: WIN_ENV, repo: 'D:\\r', node: 'C:\\n.exe', lang: 'zh', configDir: 'C:\\k', runCmd, fs });
let tasks = (...lines) => ({ code: 0, stdout: lines.join('\r\n') + '\r\n', stderr: '' });

test('Windows 安装：建日志目录、写 .cmd.new 失败时不抛原始错误：报出两个任务和 .cmd 的实际状态 + 修复命令，不建任务', async () => {
    for (let [fail, op] of [[{ mkdir: () => true }, 'mkdir'], [{ write: p => p.endsWith('.new') }, 'write']]) {
        let F = memFs(fail);
        F.files.set(WRAP, 'OLD');
        let cmd = fakeCmd({ 'schtasks /Query': tasks('"\\search-board-fetch-0930","N/A","Ready"', '"\\search-board-fetch-1530","N/A","Ready"') });
        let e = await failure(S.install(win(cmd, F)));
        assert.ok(e instanceof S.SchedError, op);
        assert.equal(e.info.code, 'setup_file_failed');
        assert.equal(e.info.op, op);
        assert.ok(!cmd.calls.some(c => c.args[0] === '/Create'), op);
        assert.deepEqual(e.notes.map(n => n.code), ['setup_state_task_on', 'setup_state_task_on', 'setup_state_file_on']);
        assert.equal(F.files.get(WRAP), 'OLD');
        assert.ok(e.fix.length >= 2);
    }
});

// ---------- 5. Windows CSV ----------

test('Windows CSV：任务名带不带引号都认；一行任务都认不出来（命令却成功）时按状态不明处理，不删 .cmd', async () => {
    let quoted = S.parseTaskNames('"\\search-board-fetch-0930","N/A","Ready"\r\n"\\Microsoft\\Windows\\X","N/A","Ready"\r\n');
    let bare = S.parseTaskNames('\\search-board-fetch-0930,N/A,Ready\r\n\\search-board-fetch-1530,N/A,Ready\r\n');
    assert.ok(quoted.names.has('search-board-fetch-0930') && quoted.rows === 2);
    assert.ok(bare.names.has('search-board-fetch-0930') && bare.names.has('search-board-fetch-1530') && bare.rows === 2);
    // 不带引号时也删得掉
    let F = memFs();
    F.files.set(WRAP, '@echo off');
    let cmd = fakeCmd({ 'schtasks /Query': tasks('\\search-board-fetch-0930,N/A,Ready', '\\search-board-fetch-1530,N/A,Ready') });
    assert.equal(S.uninstall(win(cmd, F)).removed, true);
    assert.deepEqual(cmd.calls.filter(c => c.args[0] === '/Delete').map(c => c.args[2]), ['search-board-fetch-0930', 'search-board-fetch-1530']);
    // 认不出任何一行：报错、不删
    for (let out of ['', 'INFO: 输出格式变了\r\n', 'TaskName,Next Run Time,Status\r\n']) {
        let F2 = memFs();
        F2.files.set(WRAP, '@echo off');
        let c2 = fakeCmd({ 'schtasks /Query': { code: 0, stdout: out, stderr: '' } });
        let e = (() => { try { S.uninstall(win(c2, F2)); } catch (e) { return e; } })();
        assert.ok(e instanceof S.SchedError, JSON.stringify(out));
        assert.equal(e.info.code, 'setup_sched_query_unparsed');
        assert.ok(F2.files.has(WRAP), '.cmd 留着');
        assert.ok(!c2.calls.some(c => c.args[0] === '/Delete'));
    }
});

// ---------- 6. 粘贴用的命令：路径按 shell 引好 ----------

test('粘贴用的命令：macOS / Linux 路径用单引号（单引号转义），Windows 用双引号；含空格、单引号的路径都对', () => {
    // 交给真的 /bin/sh 解析一遍（只是 printf，不动任何东西）
    for (let p of ['/a b/c', "/it's/x", "/a b/it's '' q/fetch.log", '/$HOME/`x`/!']) {
        assert.equal(execFileSync('/bin/sh', ['-c', 'printf %s ' + q(p)], { encoding: 'utf8' }), p);
    }
    let logDir = "/h/my logs/it's";
    let ld = S.helpCommands('launchd', { uid: 501, plist: PLIST, logDir });
    assert.equal(ld.verify[2].cmd, "tail -n 30 '/h/my logs/it'\\''s/fetch.log'");
    assert.equal(ld.remove[1].cmd, 'launchctl bootout ' + SVC + " && rm '/h/my home/it'\\''s/Library/LaunchAgents/local.search-board.fetch.plist'");
    assert.equal(S.helpCommands('cron', { logDir }).verify[1].cmd, "tail -n 30 '/h/my logs/it'\\''s/fetch.log'");
    let w = S.helpCommands('schtasks', { logDir: "C:\\Users\\a b\\it's\\logs" });
    assert.equal(w.verify[3].cmd, 'type "C:\\Users\\a b\\it\'s\\logs\\fetch.log"');
});

// ---------- 7. Bing 错误码：只认接口返回的结构化错误码 ----------

test('Bing 错误分类只认结构化的 errorCode：3 才是 Key 不对；文字里写着别的 ErrorCode 不会带偏', () => {
    let info = (errorCode, detail) => ({ code: 'err_api', step: { code: 'step_bing_sites' }, ...(errorCode != null ? { errorCode } : {}), detail });
    assert.equal(classifyBing(info(14, 'InvalidApiKey (ErrorCode 14)')), 'error');
    assert.equal(classifyBing(info(7, 'Something InvalidApiKey related (ErrorCode 7)')), 'error');
    assert.equal(classifyBing(info(3, 'Whatever (ErrorCode 3)')), 'bad_key');
    // 文字里先出现别的错误码：结构化的码是 3 → 仍是 Key 不对；结构化的码是 14 而文字里写着 ErrorCode 3 → 不是
    assert.equal(classifyBing(info(3, 'see ErrorCode 14 in docs (ErrorCode 3)')), 'bad_key');
    assert.equal(classifyBing(info(14, 'retry, ErrorCode 3 was earlier (ErrorCode 14)')), 'error');
    assert.equal(classifyBing(info(31, 'ErrorCode 31')), 'error');
    // 没有结构化错误码时：只看文字里有没有 InvalidApiKey，不从文字里抠错误码
    assert.equal(classifyBing(info(null, 'InvalidApiKey')), 'bad_key', '没有错误码时才看文字');
    assert.equal(classifyBing(info(null, 'Whatever (ErrorCode 3)')), 'error');
    assert.match(describe('zh', { src: 'bing', state: classifyBing(info(14, 'InvalidApiKey (ErrorCode 14)')), info: info(14, 'InvalidApiKey (ErrorCode 14)') }), /InvalidApiKey \(ErrorCode 14\)/);
});

test('Bing 错误码从接口返回体原样取：HTTP 失败和 200 带 ErrorCode 两条路都带上 errorCode，文字里别的码不影响分类', async () => {
    let { listSites } = await import('../lib/bing.mjs');
    let { errInfo } = await import('../lib/http.mjs');
    let reply = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    for (let status of [400, 200]) {
        let e = await failure(listSites(reply(status, { ErrorCode: 3, Message: 'Previously ErrorCode 14 was returned' }), 'abcd1234'));
        let i = errInfo(e);
        assert.equal(i.errorCode, 3, String(status));
        assert.equal(classifyBing(i), 'bad_key', String(status));
        let e2 = await failure(listSites(reply(status, { ErrorCode: 14, Message: 'ErrorCode 3 InvalidApiKey mentioned' }), 'abcd1234'));
        assert.equal(classifyBing(errInfo(e2)), 'error', String(status));
    }
});

// ---------- 8. 脱敏与 Bing Key 格式 ----------

test('脱敏：4 个字符及以上的密钥做子串替换；少于 4 个字符的不替换（不会把整段打成 ***）', () => {
    registerSecret('q7zx');
    assert.equal(redact('key q7zx was rejected'), 'key *** was rejected');
    registerSecret('e');
    registerSecret('3');
    assert.equal(redact('the key was rejected (ErrorCode 3)'), 'the key was rejected (ErrorCode 3)');
    // 网址里的 apikey 参数不管多短都照样抹掉（靠参数名，不靠子串）
    assert.equal(redact('GET /x?apikey=e&y=1'), 'GET /x?apikey=***&y=1');
});

test('脱敏不动内部标识：1 字符 Key 时 err_http 的 code、step.code、Bing 错误码 3 的分类都不受影响', async () => {
    let { listSites } = await import('../lib/bing.mjs');
    let { errInfo, FetchError } = await import('../lib/http.mjs');
    for (let k of ['e', 'r', 'p', '3', '_']) {
        registerSecret(k);
        let e = await failure(listSites(async () => new Response(JSON.stringify({ ErrorCode: 3, Message: 'InvalidApiKey' }), { status: 401 }), k));
        let i = errInfo(e);
        assert.equal(i.code, 'err_http', k);
        assert.equal(i.step.code, 'step_bing_sites', k);
        assert.equal(i.errorCode, 3, k);
        assert.equal(i.detail, 'InvalidApiKey (ErrorCode 3)', k);
        assert.equal(classifyBing(i), 'bad_key', k);
        let f = new FetchError({ code: 'err_api', step: { code: 'step_bing_sites' }, errorCode: '3', detail: 'x' });
        assert.deepEqual([f.info.code, f.info.step.code, f.info.errorCode], ['err_api', 'step_bing_sites', '3'], k);
    }
    // 够长的密钥正好是标识的一部分：给人看的文字照样抹，code / step.code / errorCode 不动
    registerSecret('bing');
    registerSecret('1234');
    let g = new FetchError({ code: 'err_api', step: { code: 'step_bing_sites' }, errorCode: '1234', detail: 'bing said 1234' });
    assert.deepEqual([g.info.code, g.info.step.code, g.info.errorCode, g.info.detail], ['err_api', 'step_bing_sites', '1234', '*** said ***']);
});

let bingEcho = key => async (url, init) => {
    if (String(url).includes('ssl.bing.com')) return new Response(JSON.stringify({ ErrorCode: 14, Message: 'NotAuthorized for ' + key }), { status: 400, headers: { 'content-type': 'application/json' } });
    return makeFetch()(url, init);
};

test('setup：Bing Key 不像 32 位十六进制时提示确认是否复制完整；答 n 重新输，坚持 y 照存；收到的短 Key 立刻脱敏', async () => {
    let d = makeDirs({ google: false, bing: false });
    try {
        let env = { LANG: 'zh_CN.UTF-8', SEARCH_BOARD_CONFIG_DIR: d.configDir };
        let base = { argv: [], env, platform: 'darwin', home: join(d.base, 'home'), cwd: d.base, uid: 501, execPath: '/usr/local/bin/node', repo, runCmd: fakeCmd(), runFetch: () => 0, now: new Date(2026, 10, 29, 10), sleep: async () => {} };
        // 第一次贴了半截，答 n；再贴完整的：不再提示
        let io = fakeIo(['', FAKE_BING_KEY.slice(0, 20), 'n', FAKE_BING_KEY, 'n', 'n']);
        await main({ ...base, io, fetchImpl: makeFetch() });
        let warn = io.printed.filter(l => l.startsWith('这个 Key 看起来不像 Bing API Key'));
        assert.equal(warn.length, 1, io.printed.join('\n'));
        assert.match(warn[0], /32 位十六进制.*20 个字符.*确认是否复制完整/);
        assert.equal(readFileSync(join(d.configDir, 'bing-apikey.txt'), 'utf8'), FAKE_BING_KEY + '\n');
        assert.equal(io.prompts.filter(p => p.startsWith('[secret] ')).length, 2);

        // 坚持保存一个很短的 Key：照存；Bing 的报错原文里带着它，打印出来的也是 ***
        let short = 'k-9z';
        let io2 = fakeIo(['', 'y', short, 'y', 'n']);
        await main({ ...base, io: io2, fetchImpl: bingEcho(short) });
        assert.equal(readFileSync(join(d.configDir, 'bing-apikey.txt'), 'utf8'), short + '\n');
        assert.ok(io2.printed.some(l => /^Bing：没连通：.*NotAuthorized for \*\*\*/.test(l)), io2.printed.join('\n'));
        assert.ok(!io2.printed.join('\n').includes(short), '短 Key 不打印');
        assert.match(I.t('en', 'setup_bing_odd', { len: 3, hex: false }), /32 hexadecimal.*3 characters and other characters.*copied all of it/);
    } finally { cleanup(d.base); }
});

test('setup：收到的私钥立刻登记脱敏（不管多短）', async () => {
    let d = makeDirs({ google: false, bing: false });
    try {
        let pk = 'PRIVATE KEY zz';
        let src = join(d.base, 'sa.json');
        let { writeFileSync } = await import('node:fs');
        writeFileSync(src, JSON.stringify({ ...SERVICE_ACCOUNT, private_key: pk }));
        let io = fakeIo([src, '', 'n']);
        await main({ argv: [], env: { LANG: 'zh_CN.UTF-8', SEARCH_BOARD_CONFIG_DIR: d.configDir }, platform: 'darwin', home: join(d.base, 'home'), cwd: d.base, uid: 501, execPath: '/usr/local/bin/node', repo, io, fetchImpl: makeFetch(), runCmd: fakeCmd(), runFetch: () => 0, now: new Date(2026, 10, 29, 10), sleep: async () => {} });
        assert.equal(redact('x ' + pk + ' y'), 'x *** y');
        assert.ok(!io.text.includes(pk));
    } finally { cleanup(d.base); }
});

// ---------- 备份不覆盖、print 判定、CSV 解析、查不到状态、清理失败与权限 ----------

test('macOS 备份不被重试覆盖：连续两次失败后，第一次报告给的恢复命令照样能把最早那份旧 plist 恢复回来', async () => {
    let F = memFs({ write: p => p === PLIST });
    F.files.set(PLIST, 'OLD');
    let cmd = fakeCmd({ 'launchctl bootstrap': { code: 5, stderr: 'Bootstrap failed: 5' }, 'launchctl print': NOT_FOUND });
    let ctx1 = mac(cmd, F);
    let e1 = await failure(S.install(ctx1));
    let bak1 = e1.notes.find(n => n.code === 'setup_state_plist_bak').file;
    assert.equal(bak1, BAK, '报告里给的是确切的备份路径');
    assert.equal(F.files.get(PLIST) === 'OLD', false, '正式位置现在是新 plist');
    // 第二次（时间不同）照样失败
    let e2 = await failure(S.install({ ...ctx1, now: NOW + 60000 }));
    let bak2 = e2.notes.find(n => n.code === 'setup_state_plist_bak').file;
    assert.notEqual(bak2, bak1);
    assert.equal(F.files.get(bak1), 'OLD', '第一次的备份没被覆盖');
    assert.deepEqual(e2.notes.filter(n => n.code === 'setup_state_plist_bak_older').map(n => n.file), [bak1], '第二次报告里也列出更早的备份');
    // 按第一次报告里的命令恢复（cp 备份 正式位置）：拿回的是最早那份
    let restore = e1.fix.find(f => f.note === 'setup_fix_load_old').cmd;
    assert.equal(restore, 'cp ' + q(bak1) + ' ' + q(PLIST) + ' && launchctl bootstrap gui/501 ' + q(PLIST));
    let [, src] = /^cp '((?:[^']|'\\'')*)' /.exec(restore);
    F.files.set(PLIST, F.files.get(src.replace(/'\\''/g, "'")));
    assert.equal(F.files.get(PLIST), 'OLD');
    // 同一毫秒里已经有同名备份：换个名字，不覆盖
    let G = memFs();
    G.files.set(BAK, 'EARLIER');
    assert.equal(S.backupPath(G, LOGS, NOW), LOGS + '/local.search-board.fetch.plist.20261129T010203456Z-2.bak');
});

test('launchctl print 判“找不到”要退出码 113 且输出写着找不到服务；只对上一样按状态不明', async () => {
    let one = r => S.launchdLoaded(() => r, SVC).state;
    assert.equal(one(NOT_FOUND), 'off');
    assert.equal(one({ code: 113, stdout: 'Could not find service "x" in domain' }), 'off');
    assert.equal(one({ code: 113, stderr: '' }), 'unknown', '只有 113');
    assert.equal(one({ code: 113, stderr: 'Operation not permitted' }), 'unknown');
    assert.equal(one({ code: 3, stderr: 'Could not find service "x"' }), 'unknown', '只有文字');
    // 装的时候：bootout 失败、print 只给 113 没有文字 → 停手，不替换 plist
    let F = memFs();
    F.files.set(PLIST, 'OLD');
    let cmd = fakeCmd({ 'launchctl bootout': { code: 5, stderr: 'x' }, 'launchctl print': { code: 113, stderr: '' } });
    let e = await failure(S.install(mac(cmd, F)));
    assert.equal(e.notes[0].code, 'setup_state_ld_unknown');
    assert.equal(F.files.get(PLIST), 'OLD');
    assert.ok(!cmd.calls.some(c => c.args[0] === 'bootstrap'));
    // 卸的时候：print 只说了找不到、退出码却不是 113 → 不删 plist
    let G = memFs();
    G.files.set(PLIST, 'X');
    let u = (() => { try { S.uninstall(mac(fakeCmd({ 'launchctl bootout': { code: 5 }, 'launchctl print': { code: 1, stderr: 'Could not find service' } }), G)); } catch (e) { return e; } })();
    assert.ok(u instanceof S.SchedError);
    assert.ok(G.files.has(PLIST));
});

test('Windows CSV：任务名字段要能按 CSV 解析出来且以 \\ 开头；以 \\ 开头却解析不出字段的行按状态不明，不删 .cmd', () => {
    assert.deepEqual(S.firstCsvField('"\\a ""b"",c","N/A"'), '\\a "b",c');
    assert.equal(S.firstCsvField('"\\search-board-fetch-0930,N/A,Ready'), null, '引号没收口');
    assert.equal(S.firstCsvField('"\\search-board-fetch-0930"x,N/A'), null, '引号后面不是逗号');
    assert.equal(S.firstCsvField('\\a"b,N/A'), null, '不带引号的字段里有引号');
    let p = S.parseTaskNames('"\\search-board-fetch-0930","N/A","Ready"\r\n"\\search-board-fetch-1530,N/A,Ready\r\n');
    assert.equal(p.rows, 1);
    assert.equal(p.bad.length, 1);
    // 不以 \ 开头的任务名不算认出（哪怕和我们的名字一样）
    assert.equal(S.parseTaskNames('search-board-fetch-0930,N/A,Ready\r\n').rows, 0);
    for (let out of ['"\\search-board-fetch-0930","N/A","Ready"\r\n"\\search-board-fetch-1530,N/A,Ready\r\n', 'search-board-fetch-0930,N/A,Ready\r\nsearch-board-fetch-1530,N/A,Ready\r\n']) {
        let F = memFs();
        F.files.set(WRAP, '@echo off');
        let c = fakeCmd({ 'schtasks /Query': { code: 0, stdout: out, stderr: '' } });
        let e = (() => { try { S.uninstall(win(c, F)); } catch (e) { return e; } })();
        assert.ok(e instanceof S.SchedError, JSON.stringify(out));
        assert.equal(e.info.code, 'setup_sched_query_unparsed');
        assert.ok(F.files.has(WRAP), '.cmd 留着');
        assert.ok(!c.calls.some(x => x.args[0] === '/Delete'));
    }
});

test('Windows：查 .cmd 在不在本身抛错时报“查不到”，不报“在”', async () => {
    let F = memFs({ write: p => p.endsWith('.new'), exists: p => p === WRAP });
    let cmd = fakeCmd({ 'schtasks /Query': tasks('"\\search-board-fetch-0930","N/A","Ready"', '"\\search-board-fetch-1530","N/A","Ready"') });
    let e = await failure(S.install(win(cmd, F)));
    let last = e.notes[e.notes.length - 1];
    assert.deepEqual(last, { code: 'setup_state_file_unknown', file: WRAP });
    assert.ok(!e.notes.some(n => n.code === 'setup_state_file_on'));
    assert.equal(I.t('zh', last.code, last), WRAP + '：查不到在不在');
});

test('.new / .bak 删不掉时报告里写出文件路径；日志目录 700、临时文件和备份 600（Windows 不设）', async () => {
    // plutil 不过、.new 删不掉
    let F = memFs({ unlink: p => p === TMP });
    let e = await failure(S.install(mac(fakeCmd({ 'plutil -lint': { code: 1, stderr: 'bad' } }), F)));
    assert.deepEqual(e.notes.map(n => [n.code, n.file]), [['setup_state_untouched', undefined], ['setup_state_cleanup_failed', TMP]]);
    assert.match(text('zh', e), new RegExp(TMP.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' 没删掉（EACCES'));
    // bootout 失败而任务还在、.new 和 .bak 都删不掉
    let G = memFs({ unlink: p => p === TMP || p === BAK });
    G.files.set(PLIST, 'OLD');
    let e2 = await failure(S.install(mac(fakeCmd({ 'launchctl bootout': { code: 5 }, 'launchctl print': { code: 0 } }), G)));
    assert.deepEqual(e2.notes.filter(n => n.code === 'setup_state_cleanup_failed').map(n => n.file), [TMP, BAK]);
    // 装成功了、但 .bak 删不掉：返回值里带提示，setup 照样打印出来
    let H = memFs({ unlink: p => p === BAK });
    H.files.set(PLIST, 'OLD');
    let r = await S.install(mac(fakeCmd(), H));
    assert.deepEqual(r.warnings.map(n => [n.code, n.file]), [['setup_state_cleanup_failed', BAK]]);
    assert.equal(H.modes.get(LOGS), 0o700);
    assert.equal(H.modes.get(TMP), 0o600);
    assert.equal(H.modes.get(BAK), 0o600);
    let d = makeDirs();
    try {
        let M = memFs({ unlink: p => p.endsWith('.bak') });
        M.files.set(PLIST, 'OLD');
        let io = fakeIo(['', '', 'n', 'y']);
        let code = await main({ argv: [], env: { LANG: 'zh_CN.UTF-8', SEARCH_BOARD_CONFIG_DIR: d.configDir }, platform: 'darwin', home: HOME, cwd: d.base, uid: 501, execPath: '/usr/local/bin/node', repo, io, fetchImpl: makeFetch(), runCmd: fakeCmd(), runFetch: () => 0, now: new Date(2026, 10, 29, 10), sleep: async () => {}, fs: M });
        assert.equal(code, 0, io.printed.join('\n'));
        assert.ok(io.printed.some(l => /^ {2}.*\/Library\/Logs\/search-board\/local\.search-board\.fetch\.plist\.\d{8}T\d{9}Z\.bak 没删掉（EACCES/.test(l)), io.printed.join('\n'));
    } finally { cleanup(d.base); }
    // Linux：日志目录 700
    let L = memFs();
    await S.install({ platform: 'linux', home: '/h', env: {}, repo, node: '/n', lang: 'zh', configDir: '/k', runCmd: fakeCmd({ 'crontab -l': { code: 0, stdout: '' } }), fs: L });
    assert.equal(L.modes.get('/h/.local/state/search-board'), 0o700);
    // Windows：.cmd.new 删不掉时报告里写出路径；不设 mode
    let W = memFs({ unlink: p => p.endsWith('.new') });
    let wc = fakeCmd({ 'schtasks /Create': { code: 1, stderr: 'denied' }, 'schtasks /Query': tasks('"\\search-board-fetch-0930","N/A","Ready"') });
    let we = await failure(S.install(win(wc, W)));
    assert.deepEqual(we.notes[we.notes.length - 1].file, WRAP + '.new');
    assert.equal(we.notes[we.notes.length - 1].code, 'setup_state_cleanup_failed');
    assert.equal(W.modes.size, 0);
});
