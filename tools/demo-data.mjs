// 用假 API 生成一份演示数据，方便没配密钥时先看页面长什么样。
// 不联网。如果 data/store.json 已存在（说明有真数据），拒绝覆盖。数据目录可以用 SEARCH_BOARD_DATA_DIR 换。
//   node tools/demo-data.mjs [--lang zh|en]              演示各种状态（拉取失败、0 展示、没接入……），数字是测试用的
//   node tools/demo-data.mjs --showcase [--lang zh|en]   README 截图用：三个站都正常，60 天有起伏的数据，时间点是现在
// 提示的语言跟 LANG / LC_ALL 走，和 fetch.mjs 一样
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { run } from '../lib/run.mjs';
import { makeFetch, makeDirs, cleanup, LOOKUP } from '../tests/fixtures.mjs';
import { cliLang } from '../lib/cli.mjs';
import { showcaseFetch } from './showcase.mjs';

let i18n = createRequire(import.meta.url)('../i18n.js');
let lang = cliLang(process.env, process.argv.slice(2));
let showcase = process.argv.slice(2).includes('--showcase');

let here = dirname(dirname(fileURLToPath(import.meta.url)));
// 和 fetch.mjs 一样认 SEARCH_BOARD_DATA_DIR
let dataDir = process.env.SEARCH_BOARD_DATA_DIR || join(here, 'data');
if (existsSync(join(dataDir, 'store.json'))) {
    console.error(i18n.t(lang, 'log_demo_exists'));
    process.exit(1);
}
let d = makeDirs();
try {
    if (showcase) {
        // 时间点用现在：页面不会因为数据过期整条标红
        let now = new Date();
        await run({ fetchImpl: showcaseFetch(now), lookup: LOOKUP, now, configDir: d.configDir, dataDir: d.dataDir });
    } else {
        // 先正常拉一次；第二次把 example.org 的谷歌设成 403，演示“拉取失败，显示旧数据”的样子
        await run({ fetchImpl: makeFetch(), lookup: LOOKUP, now: new Date(2026, 10, 25, 9), configDir: d.configDir, dataDir: d.dataDir });
        await run({ fetchImpl: makeFetch({ googleForbidden: ['https://example.org/'] }), lookup: LOOKUP, now: new Date(2026, 10, 26, 9), configDir: d.configDir, dataDir: d.dataDir });
    }
    mkdirSync(dataDir, { recursive: true });
    copyFileSync(join(d.dataDir, 'board-data.js'), join(dataDir, 'board-data.js'));
    console.log(i18n.t(lang, 'log_demo_done'));
} finally {
    cleanup(d.base);
}
