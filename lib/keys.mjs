// 读密钥。缺了、坏了都返回原因（{ code, path }，页面按语言翻译），不抛错、不打印密钥内容。
import { readFileSync, existsSync } from 'node:fs';
import { join, posix, win32 } from 'node:path';
import { homedir } from 'node:os';
import { registerSecret } from './http.mjs';

// 密钥目录：macOS、Linux 是 ~/.config/search-board（老用户的位置不变）；Windows 是 %APPDATA%\search-board。
// 参数都能传进来，测试里不碰真实系统
export function defaultConfigDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
    if (platform === 'win32') return win32.join(env.APPDATA || win32.join(home, 'AppData', 'Roaming'), 'search-board');
    return posix.join(home, '.config', 'search-board');
}

export let DEFAULT_CONFIG_DIR = defaultConfigDir();

let pretty = p => p.startsWith(homedir()) ? '~' + p.slice(homedir().length) : p;

export function loadGoogleKey(configDir) {
    let file = join(configDir, 'google-sa.json');
    if (!existsSync(file)) return { ok: false, reason: { code: 'google_key_missing', path: pretty(file) } };
    let sa;
    try { sa = JSON.parse(readFileSync(file, 'utf8')); } catch { return { ok: false, reason: { code: 'google_key_bad_json', path: pretty(file) } }; }
    if (!sa || typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string' || !sa.private_key.includes('PRIVATE KEY'))
        return { ok: false, reason: { code: 'google_key_fields' } };
    registerSecret(sa.private_key);
    return { ok: true, sa };
}

export function loadBingKey(configDir) {
    let file = join(configDir, 'bing-apikey.txt');
    if (!existsSync(file)) return { ok: false, reason: { code: 'bing_key_missing', path: pretty(file) } };
    let key = readFileSync(file, 'utf8').trim();
    if (!key) return { ok: false, reason: { code: 'bing_key_empty', path: pretty(file) } };
    if (/\s/.test(key)) return { ok: false, reason: { code: 'bing_key_format' } };
    registerSecret(key);
    return { ok: true, key };
}
