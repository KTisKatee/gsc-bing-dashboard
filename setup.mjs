#!/usr/bin/env node
// 设置脚本：配密钥、测连通、第一次拉取、装定时拉取。零依赖。
//   node setup.mjs                       一问一答
//   node setup.mjs --check               只测连通，不问问题（配了密钥的都通退出码 0；有不通的、或一家都没配，退出码 1）
//   node setup.mjs --uninstall-schedule  只卸载定时任务，不动密钥和数据
//   --lang zh|en                         界面语言（默认跟 LANG / LC_ALL）
// 逻辑都在 lib/setup.mjs，这里只把真实的终端、网络、系统命令接上。
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './lib/setup.mjs';

let repo = dirname(fileURLToPath(import.meta.url));

// Ctrl+C：立刻退出，退出码 130（128 + SIGINT），不当成“输入读完”接着往下跑。
// 终端里 Ctrl+C 被 readline 接住（rl 的 SIGINT 事件）；输入是管道、或者正在跑子进程时，信号直接到进程
function interrupted() {
    if (muted) muted = false;
    process.stdout.write('\n');
    process.exit(130);
}
process.on('SIGINT', interrupted);

// 输入密钥时不回显：输出流在 muted 时把终端回显吞掉
let muted = false;
let out = new Writable({ write(chunk, enc, cb) { if (!muted) process.stdout.write(chunk, enc); cb(); } });

// 自己排队收行，不用 rl.question：输入是管道时几行会一起到，question 没在等的那几行会丢
let rl = null, closed = false, lines = [], waiting = null;
function getRl() {
    if (!rl) {
        rl = createInterface({ input: process.stdin, output: out, terminal: !!process.stdin.isTTY, prompt: '' });
        rl.on('line', l => { if (waiting) { let w = waiting; waiting = null; w(l); } else lines.push(l); });
        rl.on('close', () => { closed = true; if (waiting) { let w = waiting; waiting = null; w(null); } });
        rl.on('SIGINT', interrupted);
    }
    return rl;
}

// 没有输入了（管道读完、Ctrl+D）返回 null。提示交给 readline 写，按退格重画这一行时提示还在
function ask(prompt) {
    getRl();
    if (closed) {
        // 管道已经读完：还排着的行照样用，提示直接写（关掉的 readline 不能再 prompt）
        if (!lines.length) return Promise.resolve(null);
        out.write(prompt);
        return Promise.resolve(lines.shift());
    }
    rl.setPrompt(prompt);
    rl.prompt(true);
    if (lines.length) return Promise.resolve(lines.shift());
    return new Promise(res => { waiting = res; });
}

// 密钥：提示直接写到终端，之后整行静音（readline 的回显和重画都被吞掉）
async function askSecret(prompt) {
    process.stdout.write(prompt);
    muted = true;
    let p = ask('');
    try { return await p; } finally { muted = false; process.stdout.write('\n'); }
}

function runCmd(cmd, args, opts = {}) {
    let r = spawnSync(cmd, args, { input: opts.input, encoding: 'utf8' });
    if (r.error) return { code: -1, stdout: '', stderr: String(r.error.message || r.error) };
    return { code: r.status ?? -1, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function runFetch({ lang, configDir }) {
    let r = spawnSync(process.execPath, [join(repo, 'fetch.mjs'), '--lang', lang, '--config-dir', configDir], {
        cwd: repo, stdio: 'inherit', env: { ...process.env, SEARCH_BOARD_CONFIG_DIR: configDir }
    });
    // 拉取途中按了 Ctrl+C：子进程被信号停掉，这边也退出
    if (r.signal === 'SIGINT') process.exit(130);
    return r.status ?? 1;
}

let code = await main({
    argv: process.argv.slice(2),
    env: process.env,
    platform: process.platform,
    home: homedir(),
    cwd: process.cwd(),
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    execPath: process.execPath,
    repo,
    io: { ask, askSecret, print: s => console.log(s) },
    fetchImpl: globalThis.fetch,
    runCmd,
    runFetch,
    now: new Date()
});
rl?.close();
process.exitCode = code;
