// 定时拉取（每天 09:30 和 15:30 跑一次 fetch.mjs）：按系统生成配置、安装、卸载。
//   macOS   launchd：~/Library/LaunchAgents/local.search-board.fetch.plist，launchctl bootstrap gui/<uid>
//   Linux   用户 crontab：两行，行尾带标记注释；重复装只替换自己的行，别的行不动
//   Windows schtasks：两个任务 search-board-fetch-0930 / -1530，跑 %LOCALAPPDATA%\search-board\run-fetch.cmd
// 三种任务都带 --config-dir，定时拉取和 setup 用同一个密钥目录。
// 系统命令一律走注入的 runCmd(cmd, args, { input }) → { code, stdout, stderr }，测试里不碰真实系统。
// 文件读写默认用 node:fs（ctx.fs 可以换掉），路径都从 home / env 推出来，测试里指向临时目录。
// 失败时抛 SchedError：info 是给人看的那句（字典键 + 参数），notes 是“现在实际是什么状态”，fix 是修复命令。
import * as nodeFs from 'node:fs';
import { existsSync, realpathSync } from 'node:fs';
import { posix, win32 } from 'node:path';

export let LABEL = 'local.search-board.fetch';
export let TIMES = [[9, 30], [15, 30]];
export let CRON_MARK = '# search-board (node setup.mjs)';
export let WIN_TASKS = TIMES.map(([h, m]) => ({ name: 'search-board-fetch-' + pad(h) + pad(m), time: pad(h) + ':' + pad(m) }));
// schtasks /TR 最多 261 个字符
export let TR_MAX = 261;

function pad(n) { return String(n).padStart(2, '0'); }

export function kindFor(platform) {
    return platform === 'darwin' ? 'launchd' : platform === 'linux' ? 'cron' : platform === 'win32' ? 'schtasks' : null;
}

// 各系统的文件位置
export function paths({ platform, home, env = {} }) {
    if (platform === 'win32') {
        let base = win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local'), 'search-board');
        return { logDir: win32.join(base, 'logs'), wrapper: win32.join(base, 'run-fetch.cmd') };
    }
    if (platform === 'darwin') return {
        logDir: posix.join(home, 'Library', 'Logs', 'search-board'),
        plist: posix.join(home, 'Library', 'LaunchAgents', LABEL + '.plist')
    };
    return { logDir: posix.join(home, '.local', 'state', 'search-board') };
}

// process.execPath 是解析过软链接的真实路径；Homebrew 下是 .../Cellar/node@24/24.x.y/bin/node，
// 升级 Node 后这个目录就没了。能找到指向同一个文件、不带版本号的路径（<前缀>/opt/<包名>/bin/node、<前缀>/bin/node）就用它。
export function stableNodePath(execPath, { realpath = realpathSync, exists = existsSync } = {}) {
    let m = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(execPath);
    if (!m) return execPath;
    let real;
    try { real = realpath(execPath); } catch { return execPath; }
    for (let c of [m[1] + '/opt/' + m[2] + '/bin/node', m[1] + '/bin/node']) {
        try { if (exists(c) && realpath(c) === real) return c; } catch { /* 换下一个 */ }
    }
    return execPath;
}

// ---------- 错误 ----------

export class SchedError extends Error {
    constructor(info, { notes = [], fix = [] } = {}) {
        super(info.code + ': ' + JSON.stringify(info));
        this.info = info;
        this.notes = notes;
        this.fix = fix;
    }
}

// 系统命令失败：{ code: 'setup_cmd_failed', cmd, exit, text }
function cmdInfo(cmd, args, r) {
    return { code: 'setup_cmd_failed', cmd: cmd + ' ' + args[0], exit: String(r.code), text: String(r.stderr || r.stdout || '').trim() };
}

function must(runCmd, cmd, args, opts) {
    let r = runCmd(cmd, args, opts);
    if (r.code !== 0) throw new SchedError(cmdInfo(cmd, args, r));
    return r;
}

// 文件操作失败（改名、写、删、建目录）：{ code: 'setup_file_failed', op, file, text }
function fileInfo(op, file, e) {
    return { code: 'setup_file_failed', op, file: String(file), text: String(e?.message || e) };
}

// 路径里有换行：plist、crontab、.cmd 都会被拆坏，直接拒绝
function checkPaths(list) {
    for (let [what, p] of list) if (/[\r\n]/.test(String(p))) throw new SchedError({ code: 'setup_sched_bad_path', what, path: JSON.stringify(String(p)) });
}

// 打印给人粘贴的命令里的路径：macOS / Linux 用单引号包起来（里面的单引号写成 '\''），Windows 的 cmd 用双引号（Windows 路径里不会有双引号）
export let sh = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
export let winq = s => '"' + String(s) + '"';

// 删临时文件 / 备份：删掉了（或本来就没有）返回 null；删不掉返回一条给人看的提示（带文件路径），由调用方放进报告，不静默
function cleanUp(F, p) {
    try { if (F.existsSync(p)) F.unlinkSync(p); return null; } catch (e) { return { code: 'setup_state_cleanup_failed', file: String(p), text: String(e?.message || e) }; }
}
let notesOf = (...list) => list.filter(Boolean);

// 日志目录、临时文件、备份只给自己看（macOS / Linux）；Windows 不传 mode
let DIR_MODE = { recursive: true, mode: 0o700 }, FILE_MODE = { mode: 0o600 };

// ---------- macOS ----------

let xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function launchdPlist(template, { node, repo, logDir, lang, configDir }) {
    return template
        .replace(/<!--[\s\S]*?-->\n?/g, '')
        .replace(/__NODE__/g, xml(node))
        .replace(/__REPO__/g, xml(repo))
        .replace(/__LOGDIR__/g, xml(logDir))
        .replace(/__CONFIG__/g, xml(configDir))
        .replace(/__LANG__/g, xml(lang));
}

// ---------- Linux ----------

// crontab 里 % 有特殊意思（换行），要写成 \%
let cronEscape = s => s.replace(/%/g, '\\%');

export function cronLines({ node, repo, logDir, lang, configDir }) {
    let cmd = 'cd ' + sh(repo) + ' && ' + sh(node) + ' fetch.mjs --lang ' + lang + ' --config-dir ' + sh(configDir)
        + ' >> ' + sh(posix.join(logDir, 'fetch.log')) + ' 2>> ' + sh(posix.join(logDir, 'fetch.err.log'));
    return TIMES.map(([h, m]) => m + ' ' + h + ' * * * ' + cronEscape(cmd) + ' ' + CRON_MARK);
}

// 自己的行：和这次要写的某一行一模一样，或者是一条任务（不是 # 开头的注释）且行尾正好是完整的标记。
// 用户自己的注释里提到标记文字、或者标记出现在行中间，都不算
export function isOwnCronLine(line, own = []) {
    let l = String(line).replace(/\r$/, '');
    if (own.includes(l)) return true;
    let s = l.trim();
    return !!s && !s.startsWith('#') && s.endsWith(' ' + CRON_MARK);
}

// 去掉自己的行，别的行原样留着；add 是要加上的新行
export function mergeCrontab(existing, add = []) {
    let keep = String(existing || '').split('\n').filter(l => !isOwnCronLine(l, add));
    while (keep.length && keep[keep.length - 1].trim() === '') keep.pop();
    let all = [...keep, ...add];
    return all.length ? all.join('\n') + '\n' : '';
}

// crontab -l：没有 crontab 时退出码非 0 且写 “no crontab for xxx”，当空的；别的失败直接报错，免得把用户原有的行覆盖掉
export function readCrontab(runCmd) {
    let r = runCmd('crontab', ['-l']);
    if (r.code === 0) return r.stdout || '';
    if (/no crontab/i.test(r.stderr || '')) return '';
    throw new SchedError(cmdInfo('crontab', ['-l'], r));
}

// ---------- Windows ----------

// 计划任务的 /TR 最长 261 个字符、引号难配，所以让任务只跑一个小 .cmd，路径和重定向都写在里面。
// .cmd 里 % 要写成 %%；关掉延迟展开，路径里的 ! 照原样；chcp 65001 让 UTF-8 写的非英文路径能被认出来
export function winWrapper({ node, repo, logDir, lang, configDir }) {
    let q = s => '"' + String(s).replace(/%/g, '%%') + '"';
    return ['@echo off', 'setlocal DisableDelayedExpansion', 'chcp 65001 >nul', 'cd /d ' + q(repo),
        q(node) + ' ' + q(win32.join(repo, 'fetch.mjs')) + ' --lang ' + lang + ' --config-dir ' + q(configDir)
        + ' >> ' + q(win32.join(logDir, 'fetch.log')) + ' 2>> ' + q(win32.join(logDir, 'fetch.err.log')), ''].join('\r\n');
}

export function schtasksCreateArgs(task, wrapper) {
    return ['/Create', '/TN', task.name, '/TR', '"' + wrapper + '"', '/SC', 'DAILY', '/ST', task.time, '/F'];
}

// 一次列出所有计划任务（CSV、无表头），看自己的两个在不在。
// 不用 /Query /TN 名字：那样“不存在”和“查询失败”退出码一样，只能靠报错文字分，而报错文字随系统语言变。
// 一行能按 CSV 解析出第一个字段（任务名，带不带引号都行）、且这个字段以 \ 开头，才算认出一行任务。
// 看着像任务行（以 \ 或 "\ 开头）却解析不出字段的，记进 bad；bad 不为空、或一行任务都没认出来，都按状态不明报错，调用方不会因此删 .cmd
export function firstCsvField(line) {
    if (line[0] !== '"') {
        let f = line.split(',')[0];
        return f.includes('"') ? null : f.trim();
    }
    let out = '';
    for (let i = 1; i < line.length; i++) {
        if (line[i] !== '"') { out += line[i]; continue; }
        if (line[i + 1] === '"') { out += '"'; i++; continue; }
        let rest = line.slice(i + 1);
        return rest === '' || rest[0] === ',' ? out : null;
    }
    return null;
}

export function parseTaskNames(stdout) {
    let names = new Set, rows = 0, bad = [];
    for (let raw of String(stdout || '').split(/\r?\n/)) {
        let line = raw.trim();
        if (!line) continue;
        let first = firstCsvField(line);
        if (first != null && first.startsWith('\\')) { rows++; names.add(first.replace(/^\\/, '')); continue; }
        if (/^"?\\/.test(line)) bad.push(line);
    }
    return { names, rows, bad };
}

export function queryWinTasks(runCmd) {
    let args = ['/Query', '/FO', 'CSV', '/NH'];
    let r = runCmd('schtasks', args);
    if (r.code !== 0) throw new SchedError(cmdInfo('schtasks', args, r));
    let { names, rows, bad } = parseTaskNames(r.stdout);
    if (!rows || bad.length) throw new SchedError({ code: 'setup_sched_query_unparsed', sample: (bad[0] ?? String(r.stdout || '').trim().split(/\r?\n/)[0]).slice(0, 120) });
    return new Set(WIN_TASKS.map(t => t.name).filter(n => names.has(n)));
}

// Windows 装 / 卸失败时：现在两个任务、.cmd 各是什么状态
function winState(ctx, F, p) {
    let notes = [];
    try {
        let have = queryWinTasks(ctx.runCmd);
        for (let t of WIN_TASKS) notes.push({ code: have.has(t.name) ? 'setup_state_task_on' : 'setup_state_task_off', name: t.name });
    } catch (e) {
        notes.push({ code: 'setup_state_task_unknown', detail: e.info || { code: 'raw', text: String(e.message || e) } });
    }
    // 查 .cmd 在不在本身出错（权限）：照实说查不到，不说成“在”
    let code;
    try { code = F.existsSync(p.wrapper) ? 'setup_state_file_on' : 'setup_state_file_off'; } catch { code = 'setup_state_file_unknown'; }
    notes.push({ code, file: p.wrapper });
    return notes;
}

// 查文件在不在本身也可能出错（权限）；出错当作“在”，宁可不删、不说成已经没了
function exists(F, f) {
    try { return F.existsSync(f); } catch { return true; }
}

let winFix = () => [
    { note: 'setup_fix_retry', cmd: 'node setup.mjs' },
    { note: 'setup_fix_remove', cmd: 'node setup.mjs --uninstall-schedule' },
    { note: 'setup_note_by_hand', cmd: WIN_TASKS.map(t => 'schtasks /Delete /TN ' + t.name + ' /F').join(' & ') }
];

// ---------- 给人看的命令 ----------

// 每条 { note: 字典键 | null（这条命令前面单独一行的说明）, cmd }。命令里不带注释，Windows 的 cmd 不认 #。
// 路径一律按对应的 shell 引好，含空格、单引号也能直接粘贴
export function helpCommands(kind, { uid, plist, logDir }) {
    if (kind === 'launchd') return {
        verify: [
            { note: null, cmd: 'launchctl print gui/' + uid + '/' + LABEL + ' | grep -E "state|last exit"' },
            { note: 'setup_note_run_now', cmd: 'launchctl kickstart gui/' + uid + '/' + LABEL },
            { note: 'setup_note_log', cmd: 'tail -n 30 ' + sh(posix.join(logDir, 'fetch.log')) }
        ],
        remove: [
            { note: null, cmd: 'node setup.mjs --uninstall-schedule' },
            { note: 'setup_note_by_hand', cmd: 'launchctl bootout gui/' + uid + '/' + LABEL + ' && rm ' + sh(plist) }
        ]
    };
    if (kind === 'cron') return {
        verify: [
            { note: null, cmd: 'crontab -l | grep search-board' },
            { note: 'setup_note_log', cmd: 'tail -n 30 ' + sh(posix.join(logDir, 'fetch.log')) }
        ],
        remove: [
            { note: null, cmd: 'node setup.mjs --uninstall-schedule' },
            { note: 'setup_note_cron_edit', cmd: 'crontab -e' }
        ]
    };
    return {
        verify: [
            ...WIN_TASKS.map(t => ({ note: null, cmd: 'schtasks /Query /TN ' + t.name + ' /V /FO LIST' })),
            { note: 'setup_note_run_now', cmd: 'schtasks /Run /TN ' + WIN_TASKS[0].name },
            { note: 'setup_note_log', cmd: 'type ' + winq(win32.join(logDir, 'fetch.log')) }
        ],
        remove: [
            { note: null, cmd: 'node setup.mjs --uninstall-schedule' },
            { note: 'setup_note_by_hand', cmd: WIN_TASKS.map(t => 'schtasks /Delete /TN ' + t.name + ' /F').join(' & ') }
        ]
    };
}

// ---------- 装 ----------

let defaultSleep = ms => new Promise(f => setTimeout(f, ms));

// ctx = { platform, home, env, repo, node, lang, uid, configDir, runCmd, sleep, fs, now（备份文件名里的时间，测试用） }
// 返回 { kind, logDir, node, warnings（成功了但临时文件 / 备份没删掉时的提示）, help }；失败抛 SchedError
export async function install(ctx) {
    let kind = kindFor(ctx.platform);
    if (!kind) return { kind: null };
    let F = ctx.fs || nodeFs;
    let p = paths(ctx);
    let opts = { node: ctx.node, repo: ctx.repo, logDir: p.logDir, lang: ctx.lang, configDir: ctx.configDir };
    checkPaths([['node', opts.node], ['repo', opts.repo], ['config', opts.configDir], ['logs', opts.logDir], ['file', p.plist || p.wrapper || '']]);
    let warnings = [];
    if (kind === 'launchd') warnings = await installLaunchd(ctx, F, p, opts);
    else if (kind === 'cron') {
        let cur = readCrontab(ctx.runCmd);
        F.mkdirSync(p.logDir, DIR_MODE);
        must(ctx.runCmd, 'crontab', ['-'], { input: mergeCrontab(cur, cronLines(opts)) });
    } else installWin(ctx, F, p, opts);
    return { kind, logDir: p.logDir, node: ctx.node, warnings, help: helpCommands(kind, { uid: ctx.uid, plist: p.plist, logDir: p.logDir }) };
}

// launchctl print：任务现在加没加载。'on' | 'off' | 'unknown'
// 'off' 要两样都对上：退出码 113，且输出里写着找不到这个服务（Could not find service 或同义说法）；只对上一样按状态不明
let NOT_FOUND_TEXT = /could not find (?:specified )?service|service (?:could not be found|not found)/i;
export function launchdLoaded(runCmd, svc) {
    let r = runCmd('launchctl', ['print', svc]);
    if (r.code === 0) return { state: 'on' };
    if (r.code === 113 && NOT_FOUND_TEXT.test(String(r.stderr || '') + ' ' + String(r.stdout || ''))) return { state: 'off' };
    return { state: 'unknown', info: cmdInfo('launchctl', ['print', svc], r) };
}

// macOS 装到一半失败时：现在实际是什么状态（再问一次 launchctl，不靠推断）。s = { stopped, old, fresh, tmp, bak }
function launchdState(ctx, F, p, svc, s) {
    let notes = [];
    let now = launchdLoaded(ctx.runCmd, svc);
    notes.push(now.state === 'unknown' ? { code: 'setup_state_ld_unknown', detail: now.info } : { code: now.state === 'on' ? 'setup_state_ld_on' : 'setup_state_ld_off' });
    if (s.stopped) notes.push({ code: 'setup_state_ld_stopped' });
    let cur = null, read = 'missing';
    if (exists(F, p.plist)) {
        try { cur = F.readFileSync(p.plist, 'utf8'); read = 'ok'; } catch { read = 'unknown'; }
    }
    let file = p.plist;
    if (read === 'missing') notes.push({ code: 'setup_state_plist_missing', file });
    else if (read === 'unknown') notes.push({ code: 'setup_state_plist_unknown', file });
    else if (cur === s.fresh && cur === s.old) notes.push({ code: 'setup_state_plist_same', file });
    else if (cur === s.fresh) notes.push({ code: 'setup_state_plist_new', file });
    else if (s.old != null && cur === s.old) notes.push({ code: 'setup_state_plist_old', file });
    else notes.push({ code: 'setup_state_plist_other', file });
    if (exists(F, s.tmp)) notes.push({ code: 'setup_state_plist_tmp', file: s.tmp });
    if (s.bak && exists(F, s.bak)) notes.push({ code: 'setup_state_plist_bak', file: s.bak });
    for (let f of olderBackups(F, p.logDir, s.bak)) notes.push({ code: 'setup_state_plist_bak_older', file: f });
    // 修复命令：能把原来的任务装回去就给那条；再给重装、全部卸掉
    let target = 'gui/' + ctx.uid;
    let fix = [];
    if (now.state === 'off' && s.old != null) {
        if (read === 'ok' && cur === s.old) fix.push({ note: 'setup_fix_load_old', cmd: 'launchctl bootstrap ' + target + ' ' + sh(p.plist) });
        else if (s.bak && exists(F, s.bak)) fix.push({ note: 'setup_fix_load_old', cmd: 'cp ' + sh(s.bak) + ' ' + sh(p.plist) + ' && launchctl bootstrap ' + target + ' ' + sh(p.plist) });
    }
    if (now.state === 'unknown') fix.push({ note: 'setup_fix_check_state', cmd: 'launchctl print ' + svc });
    fix.push({ note: 'setup_fix_retry', cmd: 'node setup.mjs' }, { note: 'setup_fix_remove', cmd: 'node setup.mjs --uninstall-schedule' });
    return { notes, fix };
}

// 以前几次安装失败留下的备份（按时间从早到晚），不含这次的
function olderBackups(F, logDir, mine) {
    let list;
    try { list = F.readdirSync(logDir); } catch { return []; }
    return list.filter(n => n.startsWith(LABEL + '.plist.') && n.endsWith('.bak')).sort().map(n => posix.join(logDir, n)).filter(f => f !== mine);
}

// 步骤：
//   1. 新 plist 写到日志目录里的 .new，plutil -lint 过了才往下（失败：什么都没动）
//   2. 原来有 plist 就先备份到日志目录里，文件名带这次的时间（<LABEL>.plist.<时间>.bak），
//      不覆盖以前失败留下的备份：上一次失败报告里给的恢复命令照样能用（失败：什么都没动）
//   3. bootout 旧任务。失败时用 launchctl print 分：明确找不到 = 本来就没加载，接着装；
//      还在加载、或 print 自己也失败（状态不明）就停手，不替换 plist
//   4. .new 改名成正式的 plist
//   5. bootstrap，失败等一下再试一次
//   6. 两次都失败：原来有 plist 就写回去；原来在跑就重新 bootstrap 它。原来没有就把这次写的 plist 拿掉
// 4~6 任何一步失败都不往外抛原始异常：再查一次实际状态，连同修复命令一起报。
// .new、.bak 删不掉时在报告里写出文件路径（成功时放在返回值的 warnings 里）
async function installLaunchd(ctx, F, p, opts) {
    let template = F.readFileSync(posix.join(ctx.repo, 'launchd', LABEL + '.plist.template'), 'utf8');
    // 临时文件和备份放在日志目录，不放 LaunchAgents：那里的文件登录时会被 launchd 扫到，留下一份同名任务的副本说不清会加载哪个
    let tmp = posix.join(p.logDir, LABEL + '.plist.new'), bak = null;
    let fresh = launchdPlist(template, opts);
    let untouched = (info, more = []) => new SchedError(info, { notes: [{ code: 'setup_state_untouched' }, ...notesOf(cleanUp(F, tmp), ...more)], fix: [{ note: 'setup_fix_retry', cmd: 'node setup.mjs' }] });
    try {
        F.mkdirSync(p.logDir, DIR_MODE);
        F.mkdirSync(posix.dirname(p.plist), { recursive: true });
        F.writeFileSync(tmp, fresh, FILE_MODE);
    } catch (e) { throw untouched(fileInfo('write', tmp, e)); }
    let lint = ctx.runCmd('plutil', ['-lint', tmp]);
    if (lint.code !== 0) throw untouched(cmdInfo('plutil', ['-lint', tmp], lint));
    let old = null;
    try {
        if (F.existsSync(p.plist)) {
            old = F.readFileSync(p.plist, 'utf8');
            bak = backupPath(F, p.logDir, ctx.now);
            F.writeFileSync(bak, old, FILE_MODE);
        }
    } catch (e) { throw untouched(fileInfo('backup', p.plist, e), bak ? [cleanUp(F, bak)] : []); }
    let done = () => bak ? cleanUp(F, bak) : null;

    let target = 'gui/' + ctx.uid, svc = target + '/' + LABEL;
    let out = ctx.runCmd('launchctl', ['bootout', svc]);
    let stopped = out.code === 0;
    if (!stopped) {
        let s = launchdLoaded(ctx.runCmd, svc);
        if (s.state !== 'off') {
            let left = notesOf(cleanUp(F, tmp), done());
            let notes = s.state === 'on' ? [{ code: 'setup_state_old_running' }] : [{ code: 'setup_state_ld_unknown', detail: s.info }, { code: 'setup_state_untouched' }];
            let fix = s.state === 'on'
                ? [{ note: 'setup_fix_stop_first', cmd: 'launchctl bootout ' + svc }, { note: 'setup_fix_retry', cmd: 'node setup.mjs' }]
                : [{ note: 'setup_fix_check_state', cmd: 'launchctl print ' + svc }, { note: 'setup_fix_retry', cmd: 'node setup.mjs' }];
            throw new SchedError(cmdInfo('launchctl', ['bootout', svc], out), { notes: [...notes, ...left], fix });
        }
    }
    let state = { stopped, old, fresh, tmp, bak };
    let fail = (info, lead = []) => { let r = launchdState(ctx, F, p, svc, state); return new SchedError(info, { notes: [...lead, ...r.notes], fix: r.fix }); };

    try { F.renameSync(tmp, p.plist); } catch (e) { throw fail(fileInfo('rename', tmp, e)); }

    let args = ['bootstrap', target, p.plist];
    let r = ctx.runCmd('launchctl', args);
    // 刚 bootout 完马上 bootstrap，偶尔报 “5: Input/output error”，等一下再试一次
    if (r.code !== 0) { await (ctx.sleep || defaultSleep)(1500); r = ctx.runCmd('launchctl', args); }
    if (r.code === 0) return notesOf(done());
    let info = cmdInfo('launchctl', args, r);

    if (old == null) {
        // 原来没装过：把这次写的 plist 拿掉，免得下次登录时被自动加载，变成“说没装上、其实装了”
        try { F.unlinkSync(p.plist); } catch (e) { throw fail(info, [{ code: 'setup_state_remove_failed', detail: fileInfo('unlink', p.plist, e) }]); }
        throw new SchedError(info, { notes: [{ code: 'setup_state_not_installed' }], fix: [{ note: 'setup_fix_retry', cmd: 'node setup.mjs' }] });
    }
    try { F.writeFileSync(p.plist, old); } catch (e) { throw fail(info, [{ code: 'setup_state_restore_failed', detail: fileInfo('write', p.plist, e) }]); }
    // 旧 plist 已经原样放回正式位置，备份用不着了
    let left = notesOf(done());
    if (!stopped) {
        // 原来那份本来就没加载：只把文件放回去，不替它加载
        throw new SchedError(info, { notes: [{ code: 'setup_state_restored_file' }, ...left], fix: [{ note: 'setup_fix_retry', cmd: 'node setup.mjs' }] });
    }
    let back = ctx.runCmd('launchctl', args);
    if (back.code !== 0) throw fail(info, [{ code: 'setup_state_restore_failed', detail: cmdInfo('launchctl', args, back) }, ...left]);
    throw new SchedError(info, { notes: [{ code: 'setup_state_restored' }, ...left], fix: [{ note: 'setup_fix_retry', cmd: 'node setup.mjs' }] });
}

// 这次的备份文件名：<LABEL>.plist.<UTC 时间到毫秒>.bak；同名已经有了（同一毫秒）就加 -2、-3…，绝不覆盖已有的备份
export function backupPath(F, logDir, now) {
    let d = now != null ? new Date(now) : new Date();
    let stamp = d.toISOString().replace(/[-:]/g, '').replace('.', '');
    let base = posix.join(logDir, LABEL + '.plist.' + stamp);
    let f = base + '.bak';
    for (let i = 2; F.existsSync(f); i++) f = base + '-' + i + '.bak';
    return f;
}

// 先把新 .cmd 写成旁边的临时文件、两个任务都建好了，再换上新 .cmd；任一步（含建目录、写临时文件）失败都报出现在的实际状态和修复命令
function installWin(ctx, F, p, opts) {
    let tr = schtasksCreateArgs(WIN_TASKS[0], p.wrapper)[4];
    if (tr.length > TR_MAX) throw new SchedError({ code: 'setup_sched_tr_long', len: tr.length, max: TR_MAX, file: p.wrapper }, { notes: [{ code: 'setup_state_untouched' }] });
    let tmp = p.wrapper + '.new';
    let step = 'mkdir', file = p.logDir;
    try {
        F.mkdirSync(p.logDir, { recursive: true });
        step = 'write'; file = tmp;
        F.writeFileSync(tmp, winWrapper(opts));
        step = null;
        for (let t of WIN_TASKS) must(ctx.runCmd, 'schtasks', schtasksCreateArgs(t, p.wrapper));
        step = 'rename'; file = tmp;
        F.renameSync(tmp, p.wrapper);
    } catch (e) {
        let left = notesOf(cleanUp(F, tmp));
        let info = e instanceof SchedError ? e.info : step ? fileInfo(step, file, e) : { code: 'raw', text: String(e?.message || e) };
        throw new SchedError(info, { notes: [...winState(ctx, F, p), ...left], fix: winFix() });
    }
}

// ---------- 卸 ----------

// 返回 { kind, removed: true|false }；只动 setup 自己装的东西，不碰密钥和数据。失败抛 SchedError，状态不明时不删文件
export function uninstall(ctx) {
    let kind = kindFor(ctx.platform);
    if (!kind) return { kind: null, removed: false };
    let F = ctx.fs || nodeFs;
    let p = paths(ctx);
    if (kind === 'launchd') {
        let svc = 'gui/' + ctx.uid + '/' + LABEL;
        let byHand = { note: 'setup_note_by_hand', cmd: 'launchctl bootout ' + svc + ' && rm ' + sh(p.plist) };
        let r = ctx.runCmd('launchctl', ['bootout', svc]);
        // bootout 失败：launchctl print 明确说找不到（本来就没加载）才接着删 plist；还在、或 print 自己也失败（状态不明）就报失败，plist 留着
        if (r.code !== 0) {
            let s = launchdLoaded(ctx.runCmd, svc);
            if (s.state === 'on')
                throw new SchedError(cmdInfo('launchctl', ['bootout', svc], r), { notes: [{ code: 'setup_state_still_loaded' }], fix: [byHand] });
            if (s.state === 'unknown')
                throw new SchedError(cmdInfo('launchctl', ['bootout', svc], r), { notes: [{ code: 'setup_state_ld_unknown', detail: s.info }, { code: 'setup_state_file_kept', file: p.plist }], fix: [{ note: 'setup_fix_check_state', cmd: 'launchctl print ' + svc }, byHand] });
        }
        let had = exists(F, p.plist);
        if (had) {
            try { F.unlinkSync(p.plist); } catch (e) {
                throw new SchedError(fileInfo('unlink', p.plist, e), { notes: [{ code: r.code === 0 ? 'setup_state_ld_stopped' : 'setup_state_ld_off' }, { code: 'setup_state_file_on', file: p.plist }], fix: [{ note: 'setup_fix_rm_file', cmd: 'rm ' + sh(p.plist) }] });
            }
        }
        return { kind, removed: r.code === 0 || had };
    }
    if (kind === 'cron') {
        let cur = readCrontab(ctx.runCmd);
        if (!cur.split('\n').some(l => isOwnCronLine(l))) return { kind, removed: false };
        must(ctx.runCmd, 'crontab', ['-'], { input: mergeCrontab(cur, []) });
        return { kind, removed: true };
    }
    let removed = false;
    let have;
    try { have = queryWinTasks(ctx.runCmd); } catch (e) { e.notes = [{ code: 'setup_state_file_kept', file: p.wrapper }]; throw e; }
    try {
        for (let t of WIN_TASKS) {
            if (!have.has(t.name)) continue;
            must(ctx.runCmd, 'schtasks', ['/Delete', '/TN', t.name, '/F']);
            removed = true;
        }
        if (F.existsSync(p.wrapper)) { F.unlinkSync(p.wrapper); removed = true; }
    } catch (e) {
        let info = e instanceof SchedError ? e.info : fileInfo('unlink', p.wrapper, e);
        throw new SchedError(info, { notes: winState(ctx, F, p), fix: winFix() });
    }
    return { kind, removed };
}
