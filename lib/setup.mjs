// setup.mjs 的全部逻辑。所有跟外界打交道的东西都从 deps 传进来，测试里不碰真实系统：
//   deps = {
//     argv, env, platform, home, cwd, uid, execPath, repo,
//     io: { ask(提示) → 字符串 | null（null = 没有输入了）, askSecret(提示) → 同上, print(文字) },
//     fetchImpl,                       连通检查用
//     runCmd(cmd, args, { input })     → { code, stdout, stderr }，launchctl / crontab / schtasks
//     runFetch()                       → 退出码，跑一次 fetch.mjs
//     now, sleep, realpath, exists, fs（定时任务的文件读写，默认 node:fs）
//   }
// 返回退出码。
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, chmodSync, renameSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { defaultConfigDir } from './keys.mjs';
import { checkAll, describe } from './check.mjs';
import * as schedule from './schedule.mjs';
import { cliLang, argValue } from './cli.mjs';
import { registerSecret } from './http.mjs';

let i18n = createRequire(import.meta.url)('../i18n.js');

let KNOWN = ['--check', '--uninstall-schedule', '--lang', '--help', '-h'];
// 只有 --lang 带值（--lang en 或 --lang=en）；别的开关写成 --check=1 这种直接报错，不能静默走完整流程
let TAKES_VALUE = ['--lang'];

export function pathLib(platform) {
    return platform === 'win32' ? win32 : posix;
}

// 用户粘贴或拖进终端的路径 → 真实路径。
//   拖文件进终端：macOS 的终端会把空格写成 “\ ”，有的终端会整个包上 '…' 或 "…"，末尾常带一个空格；
//   Windows 会包上 "…"（反斜杠是路径分隔符，不能当转义）。也认 file:// 地址和开头的 ~。
export function cleanPath(raw, { platform = process.platform, home = '', cwd = '' } = {}) {
    let s = String(raw ?? '').trim();
    if (!s) return '';
    let q = s[0];
    if ((q === '"' || q === "'") && s.length >= 2 && s[s.length - 1] === q) s = s.slice(1, -1);
    else if (platform !== 'win32') s = s.replace(/\\(.)/g, '$1');
    if (/^file:\/\//i.test(s)) {
        try { s = fileURLToPath(s); } catch { /* 不是合法的 file 地址，照原样当路径 */ }
    }
    let P = pathLib(platform);
    if (s === '~') s = home;
    else if (s.startsWith('~/') || (platform === 'win32' && s.startsWith('~\\'))) s = P.join(home, s.slice(2));
    return P.resolve(cwd || P.sep, s);
}

// 服务账号 JSON 校验：返回 { ok, sa, text（原文，原样复制用） } 或 { ok:false, error: 字典键 }
export function readServiceAccount(file) {
    let st;
    try { st = statSync(file); } catch { return { ok: false, error: 'setup_bad_path' }; }
    if (!st.isFile()) return { ok: false, error: 'setup_bad_path' };
    let sa, text;
    try { text = readFileSync(file, 'utf8'); sa = JSON.parse(text); } catch { return { ok: false, error: 'setup_bad_json' }; }
    if (!sa || typeof sa !== 'object' || typeof sa.client_email !== 'string' || !sa.client_email
        || typeof sa.private_key !== 'string' || !sa.private_key.includes('PRIVATE KEY')) return { ok: false, error: 'setup_bad_sa' };
    return { ok: true, sa, text };
}

// Bing Webmaster API Key：32 位十六进制
export function looksLikeBingKey(key) {
    return /^[0-9a-f]{32}$/i.test(String(key));
}

// y / n 回答；空的用默认值
export function yes(answer, def) {
    let a = String(answer ?? '').trim().toLowerCase();
    if (!a) return def;
    if (/^(y|yes|是|好|要|装|拉)/.test(a)) return true;
    if (/^(n|no|否|不)/.test(a)) return false;
    return def;
}

// 先写临时文件再改名，权限一开始就是 600（Windows 不管权限）
function writeSecret(file, content, platform) {
    let tmp = file + '.tmp-' + process.pid;
    writeFileSync(tmp, content, { mode: 0o600 });
    if (platform !== 'win32') chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    if (platform !== 'win32') chmodSync(file, 0o600);
}

export async function main(deps) {
    let { argv = [], env = {}, platform, home, io } = deps;
    let lang = cliLang(env, argv);
    let t = (k, p) => i18n.t(lang, k, p);
    let say = s => io.print(s);

    let usage = (key, p) => { say(t(key, p)); say(t('setup_usage')); return 1; };
    for (let i = 0; i < argv.length; i++) {
        let a = argv[i];
        if (!a.startsWith('-')) {
            if (argv[i - 1] === '--lang') continue;
            return usage('setup_bad_arg', { arg: a });
        }
        let name = a.split('=')[0];
        if (!KNOWN.includes(name)) return usage('setup_bad_arg', { arg: a });
        if (a.includes('=') && !TAKES_VALUE.includes(name)) return usage('setup_arg_no_value', { arg: a, name });
    }
    if (argv.includes('--check') && argv.includes('--uninstall-schedule')) return usage('setup_args_exclusive');
    let lv = argValue(argv, '--lang');
    if (argv.some(a => a === '--lang' || a.startsWith('--lang=')) && lv !== 'zh' && lv !== 'en') return usage('setup_bad_arg', { arg: '--lang ' + (lv ?? '') });
    if (argv.includes('--help') || argv.includes('-h')) { say(t('setup_usage')); return 0; }

    let P = pathLib(platform);
    let configDir = env.SEARCH_BOARD_CONFIG_DIR || defaultConfigDir({ platform, env, home });
    let ctx = {
        platform, home, env, repo: deps.repo, lang, uid: deps.uid, runCmd: deps.runCmd, sleep: deps.sleep, fs: deps.fs, configDir,
        node: schedule.stableNodePath(deps.execPath, { realpath: deps.realpath, exists: deps.exists })
    };

    if (argv.includes('--uninstall-schedule')) return uninstallSchedule(ctx, t, say);

    // --check：只看配了密钥的那几家。配了的都通 → 0；配了的有一家不通、或一家都没配 → 1
    if (argv.includes('--check')) {
        let r = await checkAll({ fetchImpl: deps.fetchImpl, configDir, now: deps.now });
        say(describe(lang, r.google));
        say(describe(lang, r.bing));
        if (!r.configured.length) say(t('check_none_configured', { dir: configDir }));
        else if (!r.ok) say(t('check_some_failed'));
        else say(r.configured.length === 2 ? t('check_all_ok') : t('check_configured_ok', { src: r.configured[0] }));
        return r.ok ? 0 : 1;
    }

    // 没有输入了（管道读完、Ctrl+D）：说一次，之后所有问题都按“不”处理
    let eof = false;
    let ask = async (prompt, secret) => {
        if (eof) return null;
        let a = await (secret ? io.askSecret : io.ask)(prompt);
        if (a == null) { eof = true; say(t('setup_eof')); }
        return a;
    };
    let askYes = async (prompt, def) => { let a = await ask(prompt); return a == null ? false : yes(a, def); };
    let step = (n, name) => { say(''); say(t('setup_step', { n, name: t(name) })); };
    // Windows 不改权限：密钥文件能不能被别人读，取决于你用户目录本身的权限
    let mode = m => platform === 'win32' ? t('setup_mode_win') : t(m);

    say(t('setup_title'));
    say(t('setup_intro'));

    // 1. 配置目录
    step(1, 'setup_step_dir');
    mkdirSync(configDir, { recursive: true });
    if (platform !== 'win32') chmodSync(configDir, 0o700);
    say(t('setup_dir_ready', { dir: configDir, mode: mode('setup_mode_700') }));

    // 2. 谷歌
    step(2, 'setup_step_google');
    let gFile = P.join(configDir, 'google-sa.json');
    let replaceGoogle = true;
    if (existsSync(gFile)) {
        let cur = readServiceAccount(gFile);
        replaceGoogle = cur.ok
            ? await askYes(t('setup_google_exists', { email: cur.sa.client_email }), false)
            : await askYes(t('setup_google_exists_bad', { file: gFile }), true);
        if (!replaceGoogle) say(t('setup_kept'));
    }
    if (replaceGoogle) {
        say(t('setup_google_help'));
        for (;;) {
            let raw = await ask(t('setup_google_ask'));
            let file = cleanPath(raw, { platform, home, cwd: deps.cwd });
            if (!file) { say(t('setup_skipped')); break; }
            let r = readServiceAccount(file);
            if (!r.ok) { say(t(r.error, { path: file })); continue; }
            // 拿到就登记脱敏，之后任何报错里都不会带出私钥（不管多短）
            registerSecret(r.sa.private_key);
            writeSecret(gFile, r.text, platform);
            say(t('setup_saved', { file: gFile, mode: mode('setup_mode_600') }));
            say(t('setup_google_share', { email: r.sa.client_email }));
            break;
        }
    }

    // 3. Bing
    step(3, 'setup_step_bing');
    let bFile = P.join(configDir, 'bing-apikey.txt');
    let replaceBing = true;
    if (existsSync(bFile)) {
        replaceBing = await askYes(t('setup_bing_exists'), false);
        if (!replaceBing) say(t('setup_kept'));
    }
    if (replaceBing) {
        say(t('setup_bing_help'));
        for (;;) {
            let key = String((await ask(t('setup_bing_ask'), true)) ?? '').trim();
            if (!key) { say(t('setup_skipped')); break; }
            if (/\s/.test(key)) { say(t('setup_bing_bad')); continue; }
            registerSecret(key);
            // Bing 的 API Key 是 32 位十六进制。不像时提醒一句（多半是没复制完整），用户坚持就照存
            if (!looksLikeBingKey(key)) {
                say(t('setup_bing_odd', { len: key.length, hex: /^[0-9a-f]+$/i.test(key) }));
                if (!await askYes(t('setup_bing_odd_ask'), false)) continue;
            }
            writeSecret(bFile, key + '\n', platform);
            say(t('setup_saved', { file: bFile, mode: mode('setup_mode_600') }));
            break;
        }
    }

    // 4. 测连通
    step(4, 'setup_step_check');
    let check = await checkAll({ fetchImpl: deps.fetchImpl, configDir, now: deps.now });
    if (check.google.state === 'no_key' && check.bing.state === 'no_key') say(t('setup_check_none'));
    else { say(describe(lang, check.google)); say(describe(lang, check.bing)); }
    let anyOk = check.google.state === 'ok' || check.bing.state === 'ok';

    // 5. 第一次拉取
    step(5, 'setup_step_fetch');
    let index = P.join(deps.repo, 'index.html');
    if (!anyOk) {
        say(t('setup_fetch_nothing'));
    } else if (await askYes(t('setup_fetch_ask'), true)) {
        let code = await deps.runFetch({ lang, configDir });
        say(code === 0 ? t('setup_fetch_ok') : code === 2 ? t('setup_fetch_partial') : t('setup_fetch_failed', { code: String(code) }));
        if (code === 0 || code === 2) say(t('setup_open', { file: index, url: fileUrl(index, platform) }));
    } else {
        say(t('setup_open_later', { file: index }));
    }

    // 6. 定时拉取。一家都没连通时默认不装（装了也只会天天失败），先说原因
    step(6, 'setup_step_schedule');
    let kind = schedule.kindFor(platform);
    let schedFailed = false;
    if (!kind) say(t('setup_sched_unsupported', { platform }));
    else {
        if (!anyOk) say(t('setup_sched_none_ok'));
        if (await askYes(t(anyOk ? 'setup_sched_ask' : 'setup_sched_ask_no'), anyOk)) {
            try {
                let r = await schedule.install(ctx);
                say(t('setup_sched_done', { kind: r.kind }));
                for (let w of r.warnings || []) say('  ' + t(w.code, w));
                say(t('setup_sched_logs', { dir: r.logDir }));
                say(t('setup_sched_node', { node: r.node }));
                say(t('setup_sched_verify'));
                printCommands(t, say, r.help.verify);
                say(t('setup_sched_remove'));
                printCommands(t, say, r.help.remove);
            } catch (e) {
                schedFailed = true;
                say(t('setup_sched_fail', { detail: errDetail(t, e) }));
                printProblem(t, say, e);
            }
        } else say(t('setup_skipped'));
    }

    say('');
    if (!anyOk) { say(t('setup_done_none_ok')); return 1; }
    if (schedFailed) { say(t('setup_done_sched_failed')); return 1; }
    say(t('setup_done'));
    return 0;
}

// 给人看的命令：说明单独一行（跟界面语言），命令本身另起一行、不带注释（Windows 的 cmd 不认 #）
function printCommands(t, say, list) {
    for (let c of list) {
        if (c.note) say('  ' + t(c.note));
        say('    ' + c.cmd);
    }
}

function errDetail(t, e) {
    return e?.info ? t(e.info.code, e.info) : String(e?.message || e);
}

// 失败时：现在实际是什么状态、怎么修
function printProblem(t, say, e) {
    if (e?.notes?.length) { say(t('setup_state_now')); for (let n of e.notes) say('    ' + t(n.code, n)); }
    if (e?.fix?.length) { say(t('setup_fix_title')); printCommands(t, say, e.fix); }
}

function uninstallSchedule(ctx, t, say) {
    if (!schedule.kindFor(ctx.platform)) { say(t('setup_sched_unsupported', { platform: ctx.platform })); return 1; }
    try {
        let r = schedule.uninstall(ctx);
        say(r.removed ? t('setup_unsched_done', { kind: r.kind }) : t('setup_unsched_none'));
        return 0;
    } catch (e) {
        say(t('setup_unsched_fail', { detail: errDetail(t, e) }));
        printProblem(t, say, e);
        return 1;
    }
}

// index.html 的 file:// 地址（空格、中文会被转义，可以直接粘进浏览器地址栏）
export function fileUrl(file, platform) {
    return pathToFileURL(file, { windows: platform === 'win32' }).href;
}
