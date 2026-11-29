#!/usr/bin/env node
// 拉谷歌 + Bing 搜索数据，存进 data/，生成 data/board-data.js。
// 用法：
//   node fetch.mjs                 拉数据并生成页面数据
//   node fetch.mjs --board-only    不联网，只用 data/store.json 重新生成页面数据
//   --lang zh|en                   终端日志的语言（默认跟 LANG / LC_ALL，zh 开头用中文，否则英文）
//   --config-dir 路径              密钥目录（定时任务用它，和 setup 用同一个目录），优先于环境变量
// 环境变量：SEARCH_BOARD_CONFIG_DIR（默认 ~/.config/search-board，Windows 是 %APPDATA%\search-board）、
//           SEARCH_BOARD_DATA_DIR（默认 本目录/data）
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { run } from './lib/run.mjs';
import { DEFAULT_CONFIG_DIR } from './lib/keys.mjs';
import { loadStore, writeAtomic } from './lib/store.mjs';
import { buildBoard, boardScript } from './lib/board.mjs';
import { errInfo } from './lib/http.mjs';
import { cliLang, stamp, configDirFrom } from './lib/cli.mjs';
import { paths as schedulePaths } from './lib/schedule.mjs';

let i18n = createRequire(import.meta.url)('./i18n.js');
let here = dirname(fileURLToPath(import.meta.url));
let configDir = configDirFrom(process.argv.slice(2), process.env, DEFAULT_CONFIG_DIR);
let dataDir = process.env.SEARCH_BOARD_DATA_DIR || join(here, 'data');
let lang = cliLang(process.env, process.argv.slice(2));
let say = s => console.log(stamp() + ' ' + s);
// 定时任务的日志目录（setup 装定时时用的那个），写进页面数据，页面的“定时拉取停了”红条直接显示
let logDir = prettyHome(schedulePaths({ platform: process.platform, home: homedir(), env: process.env }).logDir);

function prettyHome(p) {
    let h = homedir();
    if (process.platform === 'win32' || !h || !p.startsWith(h + '/')) return p;
    return '~' + p.slice(h.length);
}

async function main() {
    if (process.argv.includes('--board-only')) {
        let board = buildBoard(loadStore(dataDir), { now: new Date(), logDir });
        mkdirSync(dataDir, { recursive: true });
        writeAtomic(join(dataDir, 'board-data.js'), boardScript(board));
        say(i18n.t(lang, 'log_board_only', { count: board.sites.length }));
        return 0;
    }
    say(i18n.t(lang, 'log_start'));
    let r = await run({ configDir, dataDir, log: say, lang, logDir });
    let ok = r.results.filter(x => x.status === 'ok').length;
    let gi = r.indexing.reduce((a, x) => a + x.googleInspections, 0);
    say(i18n.t(lang, 'log_inspections', { count: gi }));
    say(i18n.t(lang, 'log_end', { sites: r.board.sites.length, ok, failed: r.failed }));
    return r.failed ? 2 : 0;
}

main().then(code => { process.exitCode = code; }, e => {
    console.error(i18n.t(lang, 'log_fatal', { text: i18n.msg(lang, errInfo(e)) }));
    process.exitCode = 1;
});
