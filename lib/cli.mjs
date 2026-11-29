// 终端（fetch.mjs、setup.mjs）共用：选语言、给日志加时间。
// 语言：命令行 --lang zh|en 优先；否则看 LC_ALL、LC_MESSAGES、LANG（按 POSIX 的优先顺序取第一个有值的），
// 以 zh 开头用中文，其他（包括都没设，比如 launchd、cron、Windows 计划任务里）用英文。
export function cliLang(env = {}, argv = []) {
    let flag = argValue(argv, '--lang');
    if (flag === 'zh' || flag === 'en') return flag;
    let loc = env.LC_ALL || env.LC_MESSAGES || env.LANG || '';
    return /^zh/i.test(loc) ? 'zh' : 'en';
}

// --name value 或 --name=value；没有返回 null
export function argValue(argv, name) {
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === name) return argv[i + 1] ?? null;
        if (argv[i].startsWith(name + '=')) return argv[i].slice(name.length + 1);
    }
    return null;
}

// 密钥目录：命令行 --config-dir 优先（定时任务这样传），其次环境变量 SEARCH_BOARD_CONFIG_DIR，最后是默认目录
export function configDirFrom(argv = [], env = {}, fallback) {
    return argValue(argv, '--config-dir') || env.SEARCH_BOARD_CONFIG_DIR || fallback;
}

// 日志行前面的本机时间：2026-11-29 09:30:05（两种语言一样）
export function stamp(date = new Date()) {
    let p = n => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate()) + ' ' + p(date.getHours()) + ':' + p(date.getMinutes()) + ':' + p(date.getSeconds());
}
