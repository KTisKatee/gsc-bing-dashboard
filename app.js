// 搜索数据看板页面（mx.js）。数据来自 data/board-data.js（window.BOARD_DATA），计算在 calc.js（window.BoardCalc），
// 界面文字和按语言格式化在 i18n.js（window.I18N）。这里不直接写显示文字，一律 tx.t('键') / tx.m({ code }) 取。
// 版式照参考图（docs/design/v3/reference-gpt.png）还原：默认深色（不跟系统），顶栏可切浅色，记在本机。
// 总览：标题区 → “需要注意” → 四个合计块 → 每站一行。点一行进详情：站点头 → 页签（概览、关键词、页面、国家/地区、设备）。
// 和参考图不一样的地方只有用户点头的几条：自制 G / b 字母标代替官方 logo；走势图谷歌、Bing 分两条线（谷歌实线、Bing 虚线）；
// 不要左侧导航栏（产品标记和名字挪到标题区）；保留浅色主题和深浅切换。
(function () {
    'use strict';

    let C = window.BoardCalc;
    let I = window.I18N;
    let D = window.BOARD_DATA;
    let root = document.getElementById('app');

    // 页面只认这一版数据（和 lib/board.mjs 的 BOARD_VERSION 一致）
    let BOARD_VERSION = 4;
    let SOURCES = ['google', 'bing'];
    let PREF_KEY = 'search-board-prefs';
    let FETCH_CMD = 'node fetch.mjs';
    let BOARD_ONLY_CMD = 'node fetch.mjs --board-only';
    let SVG_NS = 'http://www.w3.org/2000/svg';
    // “需要注意”默认显示几条，多了点“查看全部”展开
    let ATTN_SHOW = 4;
    // 详情概览里两张搜索词小表各显示几行
    let TOP_N = 5;
    // 环形图有颜色的扇区数（再多合成灰色的“其他”）
    let DONUT_N = 5;

    let LANG_BTNS = [{ key: 'zh', code: 'lang_zh' }, { key: 'en', code: 'lang_en' }];
    let THEME_BTNS = [{ key: 'dark', code: 'theme_dark' }, { key: 'light', code: 'theme_light' }];
    let TABS = [
        { key: 'overview', code: 'tab_overview', icon: 'dash' },
        { key: 'keywords', code: 'tab_keywords', icon: 'search' },
        { key: 'pages', code: 'tab_pages', icon: 'doc' },
        { key: 'countries', code: 'tab_countries', icon: 'globe' },
        { key: 'devices', code: 'tab_devices', icon: 'monitor' }
    ];
    let RANGE_PICK = { '7': { code: 'rangep_7' }, '28': { code: 'rangep_28' }, '90': { code: 'rangep_90' }, all: { code: 'rangep_all' } };
    let FIELDS = [{ key: 'impressions', code: 'chart_show_impressions' }, { key: 'clicks', code: 'chart_show_clicks' }];
    // 卡片里一家一行：点击、展示
    let TILE_METRICS = [{ field: 'clicks', code: 'th_clicks' }, { field: 'impressions', code: 'th_impressions' }];
    // 总览四个合计块：图标和颜色照图（蓝光标、青眼睛、紫层叠、绿柱状）
    let TOTALS = [
        { key: 'clicks', code: 'tot_clicks', icon: 'pointer', tone: 'blue' },
        { key: 'impressions', code: 'tot_impressions', icon: 'eye', tone: 'cyan' },
        { key: 'index', code: 'tot_index', icon: 'layers', tone: 'purple' },
        { key: 'sites', code: 'tot_sites', icon: 'bars', tone: 'green' }
    ];
    // 详情四个指标块（蓝光标、青眼睛、紫百分号、绿层叠）
    let METRICS = [
        { key: 'clicks', code: 'mt_clicks', icon: 'pointer', tone: 'blue' },
        { key: 'impressions', code: 'mt_impressions', icon: 'eye', tone: 'cyan' },
        { key: 'ctr', code: 'mt_ctr', icon: 'percent', tone: 'purple' },
        { key: 'index', code: 'ix_pages', icon: 'layers', tone: 'green' }
    ];
    let KEY_HEAD = { queries: { code: 'th_query' }, pages: { code: 'th_page' }, countries: { code: 'th_country' }, devices: { code: 'th_device' } };
    let NUM_COLS = [
        { field: 'clicks', head: { code: 'th_clicks' } },
        { field: 'impressions', head: { code: 'th_impressions' } },
        { field: 'ctr', head: { code: 'th_ctr' } },
        { field: 'position', head: { code: 'th_position' } }
    ];
    // 页面详情表的收录状态：绿色“已收录”、红色“未收录”、灰色“未查”
    let IX_PILL = {
        indexed: { tone: 'ok', code: 'ix_indexed' },
        not_indexed: { tone: 'bad', code: 'ix_not_indexed' },
        error: { tone: 'off', code: 'ix_error' },
        unchecked: { tone: 'off', code: 'ix_unchecked' },
        off: { tone: 'off', code: 'cell_not_connected' }
    };
    let EMPTY = { not_connected: { code: 'empty_not_connected' }, failed: { code: 'empty_failed' }, range: { code: 'empty_range' } };
    let SRC_NAME = { google: { code: 'src_google' }, bing: { code: 'src_bing' } };
    // 图上、字母标旁边照图写品牌名 Google / Bing
    let BRAND = { google: { code: 'name_google' }, bing: { code: 'name_bing' } };
    let DEV_ICON = { desktop: 'monitor', mobile: 'phone', tablet: 'tablet' };
    // 自己画的线条图标（24 × 24，描边）；不用第三方图标集
    let ICONS = {
        back: 'M19 12H5M11 6l-6 6 6 6',
        search: 'M10.5 4.5a6 6 0 1 0 0 12a6 6 0 1 0 0-12zM15 15l4.5 4.5',
        pointer: 'M6 4l12.5 6.2-5.4 1.7-1.8 5.6z',
        eye: 'M2.5 12s3.6-6 9.5-6 9.5 6 9.5 6-3.6 6-9.5 6-9.5-6-9.5-6zM12 9.4a2.6 2.6 0 1 0 0 5.2a2.6 2.6 0 1 0 0-5.2z',
        layers: 'M12 4l8.5 4.5L12 13 3.5 8.5zM3.5 12.5 12 17l8.5-4.5M3.5 16.5 12 21l8.5-4.5',
        bars: 'M6 20v-5M12 20V10M18 20V5',
        check: 'M5 12.5l4.5 4.5L19 7.5',
        percent: 'M18.5 5.5l-13 13M7.5 5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5zM16.5 14a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z',
        ext: 'M14 4h6v6M20 4l-8.5 8.5M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10',
        refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.6h-4.6',
        calendar: 'M4.5 6h15v14h-15zM4.5 10.5h15M8.5 3.5v4M15.5 3.5v4',
        chevron: 'M7 10l5 5 5-5',
        arrow: 'M5 12h13M13 7l5 5-5 5',
        cloud: 'M7.5 18.5h9.5a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.1 11.2 3.65 3.65 0 0 0 7.5 18.5z',
        drop: 'M3.5 6.5l6 6.5 4-4 7 7.5M20.5 11v5.5H15',
        clock: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM12 7.5V12l3 2',
        dash: 'M4 4h7v8H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 14h7v6H4z',
        doc: 'M7 3.5h7l4.5 4.5v12.5H7zM14 3.5V8h4.5',
        globe: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM3.5 12h17M12 3.5c3 2.6 3 14.4 0 17M12 3.5c-3 2.6-3 14.4 0 17',
        monitor: 'M3.5 5h17v11h-17zM9 20h6M12 16v4',
        phone: 'M8 3h8v18H8zM11 17.5h2',
        tablet: 'M5 3.5h14v17H5zM11 17.5h2',
        close: 'M6 6l12 12M18 6 6 18'
    };

    function loadPrefs() {
        try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { return {}; }
    }
    function savePrefs(p) {
        try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (e) { /* 隐私模式等，忽略 */ }
    }

    // 当前看的站记在网址的 #site=...：刷新、切语言都停在原来的站；新打开（没有 #）照旧是总览。
    // 读的逻辑在 calc.js 的 siteFromHash；写用 replaceState，不往浏览历史里塞记录
    function saveSiteHash(key) {
        try { history.replaceState(null, '', key ? '#site=' + encodeURIComponent(key) : location.pathname + location.search); } catch (e) { /* file:// 某些情况不让改，忽略 */ }
    }

    // 主题写在 <html data-theme>，样式表按它换一整套颜色；color-scheme 让滚动条、下拉框跟着变
    function applyTheme(theme) {
        let el = document.documentElement;
        el.setAttribute('data-theme', theme);
        el.style.colorScheme = theme;
    }

    // 绑定语言的取词工具，每次渲染按当前语言造一个
    function translator(lang) {
        return {
            lang,
            t: (key, p) => I.t(lang, key, p),
            m: x => I.msg(lang, x),
            num: n => I.num(lang, n),
            date: d => I.shortDate(lang, d),
            day: (d, withYear) => I.day(lang, d, withYear),
            src: s => I.msg(lang, SRC_NAME[s]),
            brand: s => I.msg(lang, BRAND[s])
        };
    }

    function pagePath(url) {
        try { let u = new URL(url); return (u.pathname + u.search) || '/'; } catch (e) { return url; }
    }

    // 图表提示框里两家的小记号：谷歌圆点、Bing 方块
    function marker(kind) {
        return mx.i({ class: 'mk mk-' + kind, 'aria-hidden': 'true' });
    }

    function icon(name, cls) {
        return mx.svg({ class: 'ic' + (cls ? ' ' + cls : ''), viewBox: '0 0 24 24', 'aria-hidden': 'true' }, mx.path({ d: ICONS[name] }));
    }

    // 自制的字母标（不用官方 logo）：蓝色 G 块、橙色 b 块
    function letterMark(s, cls) {
        return mx.span({ class: 'lm lm-' + s + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' }, s === 'google' ? 'G' : 'b');
    }

    // 产品标记：三根往上走的蓝色柱子（照图左上角那个位置的标记）
    function brandMark() {
        return mx.svg({ class: 'brand-mk', viewBox: '0 0 28 28', 'aria-hidden': 'true' },
            mx.rect({ class: 'bm1', x: 3, y: 15, width: 5.5, height: 10, rx: 1.6 }),
            mx.rect({ class: 'bm2', x: 11.25, y: 9, width: 5.5, height: 16, rx: 1.6 }),
            mx.rect({ class: 'bm3', x: 19.5, y: 3, width: 5.5, height: 22, rx: 1.6 }));
    }

    // 红色三角警告（“需要注意”标题前）
    function warnIcon() {
        return mx.svg({ class: 'warn-ic', viewBox: '0 0 24 24', 'aria-hidden': 'true' },
            mx.path({ class: 'wi-bg', d: 'M12 2.8 22.5 20.5h-21z' }),
            mx.path({ class: 'wi-fg', d: 'M12 9v5.5M12 17.4v.2' }));
    }

    // 站点图标块：有 favicon 用 favicon，没有用站名首字母（底色按站名固定取一种）
    function siteIcon(key, meta, big) {
        if (meta && meta.favicon) return mx.span({ class: 'fav' + (big ? ' fav-lg' : ''), 'aria-hidden': 'true' }, mx.img({ src: meta.favicon, alt: '' }));
        let letter = String(key || '?').replace(/^www\./, '').charAt(0).toUpperCase();
        return mx.span({ class: 'fav av-t' + C.avatarTone(key) + (big ? ' fav-lg' : ''), 'aria-hidden': 'true' }, letter);
    }

    // 站名后面的外链图标：新标签页打开这个站的首页；点它不触发卡片的“进详情”
    function extLink(tx, key) {
        return mx.a({
            class: 'ext', href: 'https://' + key + '/', target: '_blank', rel: 'noopener noreferrer',
            title: tx.t('ext_open', { site: key }), 'aria-label': tx.t('ext_open', { site: key }),
            onclick: e => e.stopPropagation(), onkeydown: e => e.stopPropagation()
        }, icon('ext'));
    }

    // ---------- 和上一段比 ----------

    // 真百分比、排名升降、百分点、“新增”显示在格子里（涨绿跌红）；其余原因只放悬停
    function chgTag(tx, ch) {
        if (!C.showsChange(ch)) return null;
        if (ch.kind === 'new') return mx.span({ class: 'chg chg-new', title: tx.t('chg_title_new') }, tx.m(ch));
        let title = ch.code === 'chg_pp' ? tx.t('chg_title_pp', ch) : ch.code === 'chg_pos' ? tx.t('chg_title_pos', ch) : tx.t('chg_title_pct', ch);
        return mx.span({ class: 'chg chg-' + ch.kind, title }, tx.m(ch));
    }

    // 没标对比的原因（悬停看）
    function naText(tx, ch) {
        return ch && !C.showsChange(ch) ? tx.t('chg_title_na', { change: ch }) : null;
    }
    function naTitle(tx, cell) {
        return cell ? naText(tx, cell.change) : null;
    }

    // 数值格子：数字用 v-num（不换行），“未接入”“无展示”这类说明用 v-txt（小一号，只在词与词之间换行）
    function valClass(cell) {
        return 'v v-' + cell.kind + (cell.msg && cell.msg.code === 'val' ? ' v-num' : ' v-txt');
    }

    // 图上纵轴的数字：小图写 8K，大图写完整的数
    function compactNum(tx, n) {
        if (n < 1000) return tx.num(n);
        let k = n / 1000;
        return (k >= 10 ? Math.round(k) : Math.round(k * 10) / 10) + 'K';
    }

    // ---------- 趋势图 ----------
    // 每家一条线：谷歌实线、Bing 虚线，下面各带一层渐变面积。宽度按真实容器量（ResizeObserver），
    // 文字不会跟着整张图缩小；量到之前先按 fallback 宽度画

    let chartSeq = 0;
    // mx 会把标签名里的大写字母转成连字符，linearGradient 只能用 DOM 接口造；每张图一份，id 不重复
    function gradientDefs(id) {
        let defs = document.createElementNS(SVG_NS, 'defs');
        for (let s of SOURCES) {
            let g = document.createElementNS(SVG_NS, 'linearGradient');
            g.setAttribute('id', id + '-' + s);
            g.setAttribute('x1', '0'); g.setAttribute('y1', '0'); g.setAttribute('x2', '0'); g.setAttribute('y2', '1');
            for (let [offset, cls] of [['0', 'stop-top'], ['1', 'stop-bot']]) {
                let st = document.createElementNS(SVG_NS, 'stop');
                st.setAttribute('offset', offset);
                st.setAttribute('class', cls + ' stop-' + s);
                g.appendChild(st);
            }
            defs.appendChild(g);
        }
        return defs;
    }

    define('trend-chart', {
        $({ series = null, field = 'clicks', title = '', empty = null, gap = 0, height = 200, compact = false, lang = 'zh', hover = null, w = 0 }) {
            this._watchWidth();
            this._gid ||= 'sbg' + (++chartSeq);
            this._defs ||= gradientDefs(this._gid);
            if (!series) return [];
            let tx = translator(lang);
            let width = w || (compact ? 320 : 1000);
            let h = compact ? height : Math.round(Math.min(height, Math.max(170, width * 0.3)));
            let pads = compact ? { padL: 32, padR: 6, padT: 8, padB: 20 } : { padL: 50, padR: 12, padT: 14, padB: 26 };
            let geo = C.chartGeometry(series, field, Object.assign({ width, height: h }, pads));
            let len = geo.len;
            if (!len) return [mx.div({ class: 'chart-empty' }, tx.t('chart_no_dates'))];
            let idx = hover != null && hover < len ? hover : null;
            let dates = (series.google.length ? series.google : series.bing).map(d => d.date);
            let labels = C.axisLabels(dates, geo.x, { fontSize: compact ? 10 : 11, gap: 10, format: tx.date });
            let yText = v => compact ? compactNum(tx, v) : tx.num(v);

            let onmove = e => {
                let box = e.currentTarget.getBoundingClientRect();
                if (!box.width) return;
                let i = C.indexAtX((e.clientX - box.left) / box.width * geo.width, geo);
                if (i !== this.$state.hover) this.$({ hover: i });
            };

            // 范围起点早于两家开始查的那天：左边浅灰底“还没有数据”
            let gapRect = [];
            if (gap > 0) {
                let half = len > 1 ? (geo.x(1) - geo.x(0)) / 2 : 0;
                let x0 = geo.padL, x1 = gap >= len ? geo.width - geo.padR : geo.x(gap) - half;
                let gw = Math.max(0, x1 - x0);
                gapRect = [
                    mx.rect({ class: 'gap', x: x0.toFixed(1), y: geo.padT, width: gw.toFixed(1), height: h - geo.padT - geo.padB }),
                    gw > 70 && mx.text({ class: 'gap-label', x: (x0 + gw / 2).toFixed(1), y: (geo.padT + 18).toFixed(1), 'text-anchor': 'middle' }, tx.t('no_data_yet'))
                ];
            }

            let tip = null;
            if (idx != null) {
                let rows = SOURCES.map(s => {
                    let v = series[s][idx] ? series[s][idx][field] : null;
                    let text = v != null ? tx.num(v) : idx < gap ? tx.t('no_data_yet') : tx.m(empty && empty[s] || { code: 'tip_no_data' });
                    return mx.div({ class: 'tip-row' }, marker(s), mx.span(tx.brand(s)), mx.b(text));
                });
                let left = geo.x(idx) / geo.width * 100;
                let crossYear = dates[0].slice(0, 4) !== dates[len - 1].slice(0, 4);
                tip = mx.div({ class: 'chart-tip' + (left > 60 ? ' tip-left' : ''), style: 'left:' + left.toFixed(2) + '%' },
                    mx.div({ class: 'tip-date' }, tx.day(dates[idx], crossYear)), ...rows);
            }

            // 画的顺序：Bing 面积、谷歌面积、Bing 线、谷歌线（谷歌通常更大，压在上面；线都在面积之上）
            let order = ['bing', 'google'];
            return [mx.div({ class: 'chart-wrap' },
                mx.svg({
                    class: 'chart' + (compact ? ' compact' : ''), viewBox: '0 0 ' + width + ' ' + h,
                    role: 'img', 'aria-label': title,
                    onmousemove: onmove,
                    onmouseleave: _ => this.$({ hover: null })
                },
                this._defs,
                ...gapRect,
                ...geo.ticks.map(t => mx.line({ class: 'grid', x1: geo.padL, x2: width - geo.padR, y1: t.y.toFixed(1), y2: t.y.toFixed(1) })),
                ...geo.ticks.map(t => mx.text({ class: 'axis', x: geo.padL - 7, y: (t.y + 4).toFixed(1), 'text-anchor': 'end' }, yText(t.value))),
                ...labels.map(i => mx.text({ class: 'axis', x: geo.x(i).toFixed(1), y: h - 5, 'text-anchor': i === 0 ? 'start' : i === len - 1 ? 'end' : 'middle' }, tx.date(dates[i]))),
                ...order.map(s => geo.areas[s] ? mx.path({ class: 'area area-' + s, d: geo.areas[s], fill: 'url(#' + this._gid + '-' + s + ')' }) : null),
                idx != null && mx.line({ class: 'cursor', x1: geo.x(idx).toFixed(1), x2: geo.x(idx).toFixed(1), y1: geo.padT, y2: h - geo.padB }),
                ...order.map(s => geo.paths[s] ? mx.path({ class: 'line line-' + s, d: geo.paths[s] }) : null),
                ...SOURCES.map(s => {
                    let pt = idx != null && series[s][idx];
                    if (!pt || pt[field] == null) return null;
                    return mx.circle({ class: 'pt pt-' + s, cx: geo.x(idx).toFixed(1), cy: geo.y(pt[field]).toFixed(1), r: compact ? 3 : 4 });
                })),
                tip)];
        },
        _watchWidth() {
            if (this._ro || typeof ResizeObserver !== 'function') return;
            this._ro = new ResizeObserver(entries => {
                let w = Math.round(entries[0].contentRect.width);
                if (w > 0 && Math.abs(w - (this.$state.w || 0)) > 2) this.$({ w });
            });
            this._ro.observe(this);
        }
    });

    // 图例：线型小样（谷歌实线、Bing 虚线）+ 品牌名
    function legend(tx) {
        return mx.span({ class: 'legend' }, ...SOURCES.map(s => mx.span(
            mx.svg({ class: 'lg-line lg-' + s, viewBox: '0 0 22 8', 'aria-hidden': 'true' }, mx.line({ x1: 1, x2: 21, y1: 4, y2: 4 })),
            tx.brand(s))));
    }

    // ---------- 表格 ----------

    // 长表默认 10 行，底部“展开全部（共 N 条）”；被 500 截断时“展开前 500 条（共 N 条）”
    function moreButton(tx, id, shown, expanded, toggle, total) {
        let label = C.moreLabel(shown, total, expanded, C.SHOW_ROWS);
        return label ? mx.button({ class: 'more', onclick: _ => toggle(id) }, tx.m(label)) : null;
    }

    function keyTextOf(tx, kind) {
        return r => kind === 'pages' ? pagePath(r.key) : kind === 'countries' ? I.countryName(tx.lang, r.key) : kind === 'devices' ? I.deviceName(tx.lang, r.key) : r.key;
    }

    // 总是返回节点数组（mx 的描述本身也是数组，所以调用处要展开）。
    // filter：表格上方搜索框里的字；有字时只显示匹配的行，底部按钮按匹配数算
    function dataTable(tx, rows, kind, empty, id, expanded, toggle, total, filter) {
        if (!rows || !rows.length) return [mx.div({ class: 'table-empty' }, tx.m(empty))];
        let keyText = keyTextOf(tx, kind);
        let q = String(filter || '').trim();
        let list = q ? C.filterRows(rows, q, keyText) : rows;
        if (!list.length) return [mx.div({ class: 'table-empty' }, tx.t('filter_none'))];
        let open = !!expanded[id];
        let shown = open ? list : list.slice(0, C.SHOW_ROWS);
        return [
            // 页面只带前 500 行：被截断时写明只在已载入的里面搜
            q ? mx.p({ class: 'note filter-count' }, tx.m(C.filterCount(list.length, rows.length, total))) : null,
            mx.div({ class: 'tbl-wrap' },
                mx.table({ class: 'tbl' },
                    mx.thead(mx.tr(mx.th({ class: 'k' }, tx.m(KEY_HEAD[kind] || KEY_HEAD.queries)), ...NUM_COLS.map(c => mx.th(tx.m(c.head))))),
                    mx.tbody(...shown.map(r => mx.tr(
                        mx.td({ class: 'k', title: r.key }, keyText(r)),
                        ...NUM_COLS.map(c => mx.td(I.fmt(tx.lang, c.field, r[c.field])))))))),
            moreButton(tx, id, list.length, open, toggle, q ? null : total)
        ];
    }

    // 表格上方的搜索框（只筛页面上这张表，不改数据）。ph 是已经翻好的占位文字
    function filterBox(tx, value, ph, onfilter) {
        return mx.label({ class: 'filter' },
            icon('search'),
            mx.span({ class: 'sr' }, tx.t('filter_label')),
            mx.input({ type: 'search', '.value': value || '', placeholder: ph, oninput: e => onfilter(e.target.value) }));
    }

    // 谷歌那栏的空表文字
    function emptyFor(src) {
        if (!src || src.status === 'not_connected') return EMPTY.not_connected;
        if (!C.confirmedOf(src) && src.status !== 'ok') return EMPTY.failed;
        return EMPTY.range;
    }

    // tools：标题行右边的东西（搜索框）
    function googleTop(tx, vm, sub, expanded, toggle, filter, tools) {
        let block = vm.top && vm.top.google;
        let rows = block ? block[sub] || [] : [];
        let count = block ? (sub === 'pages' ? block.pageCount : block.queryCount) : 0;
        let notes = [tx.t('note_follows_range')];
        if (sub === 'queries') notes.push(tx.t('note_hidden_queries'));
        if (count > rows.length) notes.push(tx.t('note_truncated', { count, shown: rows.length }));
        return mx.section({ class: 'card' },
            mx.div({ class: 'card-h' }, mx.h3({ class: 'col-h' }, letterMark('google', 'lm-sm'), tx.t('kw_google')), tools || null),
            mx.p({ class: 'note col-n' }, notes.join(tx.t('sep_list'))),
            ...dataTable(tx, rows, sub, emptyFor(vm.site.google), 'g-' + sub, expanded, toggle, count, filter));
    }

    function bingTop(tx, vm, sub, reportDate, expanded, toggle, pickReport, filter, title) {
        let src = vm.site.bing;
        let reports = vm.bingReports;
        let rep = reports.find(r => r.date === reportDate) || reports[0] || null;
        let body;
        if (rep) {
            let rows = rep[sub] || [];
            let count = sub === 'pages' ? rep.pageCount : rep.queryCount;
            body = dataTable(tx, rows, sub, EMPTY.range, 'b-' + sub + '-' + rep.date, expanded, toggle, count, filter);
        } else if (!src || src.status === 'not_connected' || !C.confirmedOf(src) && src.status !== 'ok') {
            body = [mx.div({ class: 'table-empty' }, tx.m(emptyFor(src)))];
        } else {
            body = [mx.div({ class: 'bing-empty' }, mx.b(tx.t('bing_empty_title')), mx.p(tx.t('bing_empty_body')))];
        }
        return mx.section({ class: 'card' },
            // 切到旧一期时标题不再写“最近一份”
            mx.div({ class: 'card-h' }, mx.h3({ class: 'col-h' }, letterMark('bing', 'lm-sm'), title || null, rep && rep !== reports[0] ? tx.t('bing_report_title_dated', { date: rep.date }) : tx.t('bing_report_title'))),
            mx.p({ class: 'note col-n' },
                rep ? tx.t('bing_report_note', { date: rep.date }) : tx.t('bing_report_note_none'),
                reports.length > 1 ? mx.label({ class: 'rep-pick' }, tx.t('bing_pick'),
                    mx.select({ '.value': rep.date, onchange: e => pickReport(e.target.value) },
                        ...reports.map(r => mx.option({ value: r.date }, tx.day(r.date))))) : null),
            ...body);
    }

    // ---------- 收录 ----------

    // 收录区要提醒的几条：[文字, 悬停看的原文]
    function indexNotes(tx, ix) {
        let notes = [];
        if (ix.sitemap.error) notes.push([tx.t('ixn_sitemap_failed', { hasPrev: !!ix.sitemap.count }), tx.m(ix.sitemap.error)]);
        else if (ix.sitemap.errors && ix.sitemap.errors.length) notes.push([tx.t('ixn_sitemap_partial'), ix.sitemap.errors.map(tx.m).join(tx.t('sep_list'))]);
        if (ix.sitemap.source === 'guess') notes.push([tx.t('ixn_sitemap_guess'), '']);
        if (ix.google && ix.google.error) notes.push([tx.m(ix.google.error), tx.m(ix.google.detail)]);
        if (ix.bing && ix.bing.crawlError) notes.push([tx.t('ixn_bing_crawl_failed'), tx.m(ix.bing.crawlError)]);
        return notes;
    }

    // 收录状态胶囊：悬停看谷歌给的原因、查询时间、上次抓取、这次没查到的原因
    function ixPill(tx, r) {
        let p = IX_PILL[r.ix] || IX_PILL.unchecked;
        let st = r.index;
        let title = null;
        if (st) {
            let reason = st.state === 'not_indexed' ? I.coverage(tx.lang, st.raw) : '';
            let crawl = C.lastCrawlText(st);
            title = [st.raw, reason !== st.raw ? reason : '', crawl ? tx.t('th_google_crawl') + ' ' + tx.m(crawl) : '',
                st.checkedAt ? tx.t('ix_checked_at', { at: I.time(st.checkedAt) }) : '', st.failed ? tx.t('ix_failed', { error: st.failed }) : '']
                .filter(Boolean).join(tx.t('sep_list')) || null;
        }
        return mx.span({ class: 'ixp ixp-' + p.tone, title }, p.tone === 'ok' ? icon('check') : null, tx.m({ code: p.code }));
    }

    // 页面详情：页面 URL（链接）、页面标题、收录状态、点击 ↓、展示、CTR。默认按点击排；搜索框按网址和标题筛
    function pagesCard(tx, vm, st, toggle, onfilter) {
        let pt = vm.pages;
        let q = String(st.filter || '').trim();
        let list = q ? C.filterRows(pt.rows, q, r => pagePath(r.url) + ' ' + (r.title || '')) : pt.rows;
        let open = !!st.expanded.pages;
        let shown = open ? list : list.slice(0, C.SHOW_ROWS);
        let body;
        if (!pt.rows.length) body = [mx.div({ class: 'table-empty' }, tx.t('ix_no_urls'))];
        else if (!list.length) body = [mx.div({ class: 'table-empty' }, tx.t('filter_none'))];
        else body = [
            q ? mx.p({ class: 'note filter-count' }, tx.m(C.filterCount(list.length, pt.rows.length))) : null,
            mx.div({ class: 'tbl-wrap' },
                mx.table({ class: 'tbl tbl-pages' },
                    mx.thead(mx.tr(
                        mx.th({ class: 'k' }, tx.t('th_page_url')),
                        mx.th({ class: 'l' }, tx.t('th_page_title')),
                        mx.th({ class: 'l' }, tx.t('th_ix_status')),
                        mx.th({ class: 'sorted', 'aria-sort': 'descending' }, tx.t('th_clicks'), mx.span({ 'aria-hidden': 'true' }, ' ↓')),
                        mx.th(tx.t('th_impressions')),
                        mx.th(tx.t('th_ctr_short')))),
                    mx.tbody(...shown.map(r => mx.tr(
                        mx.td({ class: 'k' }, mx.a({ class: 'url', href: r.url, target: '_blank', rel: 'noopener noreferrer', title: r.url }, pagePath(r.url))),
                        mx.td({ class: 'l ttl', title: r.title || null }, r.title || mx.span({ class: 'dim' }, '—')),
                        mx.td({ class: 'l' }, ixPill(tx, r)),
                        mx.td(tx.num(r.clicks)),
                        mx.td(tx.num(r.impressions)),
                        mx.td(r.ctr == null ? mx.span({ class: 'dim' }, '—') : I.fmt(tx.lang, 'ctr', r.ctr))))))),
            moreButton(tx, 'pages', list.length, open, toggle)
        ];
        return mx.section({ class: 'card pages-card' },
            mx.div({ class: 'card-h' },
                mx.h3(tx.t('pages_title'), mx.small(tx.t('pages_count', { n: pt.total }))),
                pt.rows.length ? filterBox(tx, st.filter, tx.t('pages_ph'), onfilter) : null),
            ...body,
            mx.p({ class: 'note card-foot' }, tx.t('pages_note_perf')));
    }

    // ---------- 环形图（国家、设备） ----------
    // 前 5 个各一种颜色，剩下合成灰色“其他”；中间写总数；右边列表：色点（设备是图标）、名称、占比、数

    function donutCard(tx, o) {
        let d = C.donutSegments(o.rows, o.field, DONUT_N);
        let name = keyTextOf(tx, o.kind);
        let pct = s => (s.share * 100).toFixed(1) + '%';
        let tone = (s, i) => s.other ? 'd-other' : 'd' + i;
        let body;
        if (!d.total) body = mx.div({ class: 'table-empty' }, o.empty);
        else {
            let r = 44, c = 2 * Math.PI * r, at = 0;
            let gapLen = d.segments.length > 1 ? 1.6 : 0;
            let arcs = d.segments.map((s, i) => {
                let len = Math.max(0.5, s.share * c - gapLen);
                let el = mx.circle({
                    class: 'seg-arc ' + tone(s, i), cx: 60, cy: 60, r,
                    'stroke-dasharray': len.toFixed(2) + ' ' + (c - len).toFixed(2),
                    'stroke-dashoffset': (-at).toFixed(2)
                });
                at += s.share * c;
                return el;
            });
            body = mx.div({ class: 'donut' },
                mx.svg({ class: 'donut-ring', viewBox: '0 0 120 120', role: 'img', 'aria-label': o.title },
                    mx.g({ transform: 'rotate(-90 60 60)' }, mx.circle({ class: 'seg-track', cx: 60, cy: 60, r }), ...arcs),
                    mx.text({ class: 'donut-v', x: 60, y: 61, 'text-anchor': 'middle' }, tx.num(d.total)),
                    mx.text({ class: 'donut-l', x: 60, y: 77, 'text-anchor': 'middle' }, o.center)),
                mx.ul({ class: 'donut-list' }, ...d.segments.map((s, i) => mx.li(
                    o.kind === 'devices' && !s.other
                        ? mx.span({ class: 'dl-ic ' + tone(s, i) }, icon(DEV_ICON[String(s.key).toLowerCase()] || 'monitor'))
                        : mx.i({ class: 'sw ' + tone(s, i), 'aria-hidden': 'true' }),
                    mx.span({ class: 'dl-name' }, s.other ? tx.t('donut_other_plain') : name(s)),
                    mx.span({ class: 'dl-pct' }, pct(s)),
                    mx.span({ class: 'dl-num' }, tx.num(s.value))))));
        }
        return mx.section({ class: 'card donut-card' },
            mx.div({ class: 'card-h' }, mx.h3(o.title, mx.small(o.basis))),
            body);
    }

    function countriesCard(tx, vm) {
        let g = vm.top && vm.top.google;
        return donutCard(tx, { kind: 'countries', rows: g ? g.countries || [] : [], field: 'impressions', title: tx.t('countries_card'), basis: tx.t('countries_basis'), center: tx.t('donut_total_imp'), empty: tx.t('no_countries') });
    }
    function devicesCard(tx, vm) {
        let g = vm.top && vm.top.google;
        return donutCard(tx, { kind: 'devices', rows: g ? g.devices || [] : [], field: 'clicks', title: tx.t('devices_card'), basis: tx.t('devices_basis'), center: tx.t('donut_total_clicks'), empty: tx.t('no_devices') });
    }

    // ---------- 大数字块（总览四个合计、详情四个指标） ----------

    // 左边大号彩色图标，右边小标签、大数字、下面一行变化
    function statTile(o) {
        return mx.div({ class: 'stat', title: o.title || null },
            mx.span({ class: 'stat-ic tone-' + o.tone }, icon(o.icon)),
            mx.div({ class: 'stat-t' },
                mx.span({ class: 'stat-l' }, o.label),
                mx.b({ class: 'stat-v' + (o.value == null ? ' stat-none' : '') }, o.value == null ? '—' : o.value),
                mx.span({ class: 'stat-c' }, ...o.sub)));
    }

    // 变化那一行：“+18.7% 对比上期”；没标对比时写“—”，原因悬停看
    function chgLine(tx, ch, withVs) {
        let tag = chgTag(tx, ch);
        if (!tag) return [mx.span({ class: 'dim', title: naText(tx, ch) }, '—')];
        return [tag, withVs ? mx.span({ class: 'vs' }, tx.t('vs_prev')) : null];
    }

    // ---------- 总览 ----------

    // 清单左边那格：Bing / 谷歌相关用字母标，获取失败用云，收录骤降用下跌折线，落后用时钟
    function attnIcon(it) {
        if (it.icon === 'src' && it.src) return mx.span({ class: 'attn-ic' }, letterMark(it.src, 'lm-lg'));
        return mx.span({ class: 'attn-ic ai-' + (it.icon || 'cloud') }, icon(it.icon || 'cloud'));
    }

    // 清单固定按最近 28 天判断（不跟顶栏范围走，标题悬停注明）。每行四栏：图标、站名、短标题 + 说明、红色胶囊标签。
    // 超过 4 条时只显示前 4 条，“查看全部”展开
    function attention(tx, items, go, stale, all, toggleAll) {
        let shown = all ? items : items.slice(0, ATTN_SHOW);
        return mx.section({ class: 'attn card' + (items.length ? ' attn-on' : ' attn-ok'), 'aria-label': tx.t('attn_title') },
            mx.div({ class: 'attn-h', title: tx.t('attn_basis') },
                items.length ? warnIcon() : icon('check', 'ok-ic'),
                mx.h2(tx.t('attn_title'), items.length ? mx.span({ class: 'attn-n' }, tx.t('attn_n', { n: items.length })) : null),
                items.length > ATTN_SHOW ? mx.button({ class: 'link', 'aria-expanded': all ? 'true' : 'false', onclick: toggleAll }, all ? tx.t('attn_collapse') : tx.t('attn_see_all'), icon('arrow')) : null),
            items.length
                ? mx.ul(...shown.map(it => mx.li({
                    class: 'attn-item' + (it.site ? ' go' : ''),
                    title: tx.m(it.msg),
                    role: it.site ? 'button' : null,
                    tabindex: it.site ? '0' : null,
                    onclick: it.site ? _ => go(it.site) : null,
                    onkeydown: it.site ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(it.site); } } : null
                },
                attnIcon(it),
                mx.b({ class: 'attn-site', title: it.site || null }, it.site || tx.t('attn_all_sites')),
                mx.div({ class: 'attn-body' },
                    mx.b({ class: 'attn-head' }, tx.m(it.head)),
                    mx.span({ class: 'attn-desc' }, tx.m(it.desc))),
                it.tag ? mx.span({ class: 'tag' }, tx.m(it.tag)) : null)))
                : mx.p({ class: 'none' }, stale ? tx.t('attn_none_stale') : tx.t('attn_none')));
    }

    // 合计块悬停里两家各自的数：“谷歌 12,840（+18.7%）；Bing 1,230”
    function partsTitle(tx, parts) {
        return parts.filter(Boolean).join(tx.t('sep_list'));
    }
    function srcPart(tx, s, cell) {
        if (!cell) return null;
        let ch = cell.change && C.showsChange(cell.change) ? ' (' + tx.m(cell.change) + ')' : '';
        return tx.t('tot_part', { src: s, text: tx.m(cell.msg) + ch });
    }

    function totalTile(tx, def, totals, range) {
        let label = tx.m(def);
        if (def.key === 'sites') {
            return statTile({ icon: def.icon, tone: def.tone, label, value: tx.num(totals.sites.n), sub: [mx.span({ class: 'dim' }, '—')],
                title: partsTitle(tx, SOURCES.map(s => tx.t('tot_part', { src: s, text: tx.t('tot_connected', { n: totals.sites[s] }) }))) });
        }
        if (def.key === 'index') {
            // 收录未知的站不当 0 加：合计只加已知的部分，悬停注明哪家未知；全都未知时写“—”
            let ix = totals.index, total = ix.total;
            let line = (s, text) => ix[s] ? text : ix.unknown && ix.unknown[s] ? tx.t('tot_unknown') : tx.t('tot_ix_none');
            let title = partsTitle(tx, [
                tx.t('tot_index_tip'),
                tx.t('tot_part', { src: 'google', text: line('google', ix.google && tx.t('tot_ix_google', ix.google)) }),
                tx.t('tot_part', { src: 'bing', text: line('bing', ix.bing && tx.m({ code: 'ov_ix_bing', n: ix.bing.n })) }),
                total && total.unknown && total.unknown.length ? tx.t('tot_ix_unknown', { parts: total.unknown }) : null,
                total && total.change && !C.showsChange(total.change) ? naText(tx, total.change) : null
            ]);
            return statTile({ icon: def.icon, tone: def.tone, label, title,
                value: total && total.value != null ? tx.num(total.value) : null,
                sub: chgLine(tx, total && total.change, true) });
        }
        let m = totals[def.key], total = m.total;
        let title = partsTitle(tx, [
            srcPart(tx, 'google', m.google), srcPart(tx, 'bing', m.bing),
            total && total.only ? tx.t('tot_only', total) : null,
            total && total.change && !C.showsChange(total.change) ? naText(tx, total.change) : null,
            tx.m(C.totalsNote(range))
        ]);
        return statTile({ icon: def.icon, tone: def.tone, label, title, value: total ? tx.num(total.value) : null, sub: chgLine(tx, total && total.change, true) });
    }

    function totalsRow(tx, totals, range) {
        return mx.section({ class: 'totals', 'aria-label': tx.t('ov_title') }, ...TOTALS.map(def => totalTile(tx, def, totals, range)));
    }

    // 卡片里一家一行里的一小行：“点击 3,420 +35.6%”
    function tileMetric(tx, label, cell) {
        return [
            mx.span({ class: 'tm-l' }, tx.m(label)),
            mx.span({ class: valClass(cell) + ' tm-v', title: naTitle(tx, cell) }, tx.m(cell.msg)),
            mx.span({ class: 'tm-c' }, chgTag(tx, cell.change))
        ];
    }

    function tile(tx, r, site, range, go) {
        let ix = r.ix;
        let ixTitle = partsTitle(tx, [ix.tip ? tx.m(ix.tip) : tx.t('ix_pages_none'), naText(tx, ix.change)]);
        return mx.article({
            class: 'tile card', tabindex: '0', title: tx.t('tile_open', { site: r.key }),
            onclick: _ => go(r.key),
            onkeydown: e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(r.key); } }
        },
        mx.div({ class: 't-site' },
            siteIcon(r.key, r.meta),
            mx.div({ class: 't-name' },
                mx.div({ class: 't-title' }, mx.b({ title: r.key }, r.key), extLink(tx, r.key)),
                r.meta && r.meta.description ? mx.p({ class: 't-desc', title: r.meta.description }, r.meta.description) : null)),
        mx.div({ class: 't-nums' }, ...SOURCES.map(s => mx.div({ class: 't-row' },
            mx.span({ class: 't-who' }, letterMark(s), tx.brand(s)),
            mx.div({ class: 't-ms' }, ...TILE_METRICS.flatMap(m => tileMetric(tx, m, r[s][m.field])))))),
        mx.div({ class: 't-ix', title: ixTitle },
            mx.span({ class: 't-lab' }, tx.t('ix_pages')),
            mx.b({ class: 't-ixv' + (ix.value == null ? ' dim' : '') }, ix.value == null ? '—' : tx.num(ix.value)),
            mx.span({ class: 't-ixc' }, ...chgLine(tx, ix.change, false))),
        mx.div({ class: 't-chart' },
            mx.div({ class: 'cap', title: r.bounds ? tx.t('range_short', r.bounds) : null }, tx.t('tile_chart', { days: C.rangeDays(range) })),
            r.bounds
                ? mx.trendChart({ series: r.series, field: 'impressions', compact: true, height: 118, gap: r.gap, lang: tx.lang, title: tx.t('chart_aria', { site: r.key, title: tx.t('tile_chart', { days: C.rangeDays(range) }) }),
                    empty: { google: C.noDataLabel(site.google), bing: C.noDataLabel(site.bing) } })
                : mx.div({ class: 'table-empty' }, tx.t('no_data_yet'))));
    }

    function overview(tx, o, go, all, toggleAll) {
        return mx.section({ class: 'ov' },
            attention(tx, o.attention, go, !!o.stale, all, toggleAll),
            totalsRow(tx, o.totals, o.range),
            mx.div({ class: 'tiles', 'aria-label': tx.t('ov_title') }, ...o.rows.map(r => tile(tx, r, D.sites.find(s => s.key === r.key), o.range, go))));
    }

    // ---------- 详情 ----------

    function metricRow(tx, vm) {
        let cm = vm.combined;
        let cellsTitle = field => {
            let card = vm.cards.find(c => c.field === field);
            return partsTitle(tx, card.rows.map(r => srcPart(tx, r.source, r)).concat([naText(tx, cm[field].change)]));
        };
        let tiles = METRICS.map(def => {
            let label = tx.m(def), c = cm[def.key];
            if (def.key === 'index') {
                return statTile({ icon: def.icon, tone: def.tone, label, value: c.value == null ? null : tx.num(c.value), sub: chgLine(tx, c.change, false),
                    title: partsTitle(tx, [c.tip ? tx.m(c.tip) : tx.t('ix_pages_none'), naText(tx, c.change)]) });
            }
            let value = c.value == null ? null : def.key === 'ctr' ? I.fmt(tx.lang, 'ctr', c.value) : tx.num(c.value);
            return statTile({ icon: def.icon, tone: def.tone, label, value, sub: chgLine(tx, c.change, false),
                title: partsTitle(tx, [cellsTitle(def.key), def.key === 'ctr' ? null : tx.t('totals_note')]) });
        });
        return mx.section({ class: 'metrics', 'aria-label': tx.t('this_period') }, ...tiles);
    }

    // 大图：一张宽图，右上切“展示 / 点击”，两条线（谷歌实线、Bing 虚线）
    function mainChart(tx, vm, field, setField) {
        let f = FIELDS.find(x => x.key === field) || FIELDS[0];
        let empty = { google: C.noDataLabel(vm.site.google), bing: C.noDataLabel(vm.site.bing) };
        return mx.section({ class: 'card chart-card' },
            mx.div({ class: 'card-h' },
                mx.h3(tx.t('main_chart')),
                mx.div({ class: 'chart-tools' },
                    mx.div({ class: 'seg seg-sm', role: 'group', 'aria-label': tx.t('chart_field_group') }, ...FIELDS.map(x => mx.button({
                        class: 'seg-btn' + (x.key === f.key ? ' on' : ''), 'aria-pressed': x.key === f.key ? 'true' : 'false',
                        onclick: _ => setField(x.key)
                    }, tx.m(x)))),
                    legend(tx))),
            vm.bounds
                ? mx.trendChart({ series: vm.series, field: f.key, height: 260, gap: vm.gap, empty, lang: tx.lang, title: tx.t('chart_aria', { site: vm.siteKey, title: tx.m(f) }) })
                : mx.div({ class: 'table-empty' }, tx.t('range_none')));
    }

    // 两张搜索词小表：搜索词、点击、展示、CTR
    function miniQueryTable(tx, rows, empty) {
        if (!rows || !rows.length) return mx.div({ class: 'table-empty' }, empty);
        return mx.div({ class: 'tbl-wrap' }, mx.table({ class: 'tbl tbl-mini' },
            mx.thead(mx.tr(mx.th({ class: 'k' }, tx.t('th_query')), mx.th(tx.t('th_clicks')), mx.th(tx.t('th_impressions')), mx.th(tx.t('th_ctr_short')))),
            mx.tbody(...rows.slice(0, TOP_N).map(r => mx.tr(
                mx.td({ class: 'k', title: r.key }, r.key),
                mx.td(tx.num(r.clicks)), mx.td(tx.num(r.impressions)), mx.td(I.fmt(tx.lang, 'ctr', r.ctr)))))));
    }

    function queryCards(tx, vm, openKeywords) {
        let g = vm.top && vm.top.google;
        let gEmpty = emptyFor(vm.site.google);
        let top = g && gEmpty === EMPTY.range ? g.queries : null;
        let newBody = !g || gEmpty !== EMPTY.range ? mx.div({ class: 'table-empty' }, tx.m(gEmpty))
            : !vm.compare ? mx.div({ class: 'table-empty' }, tx.t('new_all_range'))
            : g.newQueries == null ? mx.div({ class: 'table-empty' }, tx.m(g.newQueriesNote || { code: 'new_prev_incomplete' }))
            : miniQueryTable(tx, g.newQueries, tx.t('new_empty'));
        let seeAll = mx.button({ class: 'link', onclick: openKeywords }, tx.t('see_all'), icon('arrow'));
        return mx.div({ class: 'two' },
            mx.section({ class: 'card q-card' },
                mx.div({ class: 'card-h' }, mx.h3(tx.t('top_queries'), mx.small(tx.t('top_n', { n: TOP_N }))), seeAll),
                top ? miniQueryTable(tx, top, tx.t('no_queries')) : mx.div({ class: 'table-empty' }, tx.m(gEmpty))),
            mx.section({ class: 'card q-card' },
                mx.div({ class: 'card-h' }, mx.h3(tx.t('new_queries'), mx.small(tx.t('recent_days', { days: C.rangeDays(vm.range) }))), seeAll),
                newBody));
    }

    function tabBody(tx, vm, st, set, toggle, pickReport, onfilter) {
        let g = vm.top && vm.top.google;
        let gEmpty = emptyFor(vm.site.google);
        if (st.dtab === 'keywords') {
            let newRows = !g || gEmpty !== EMPTY.range ? [mx.div({ class: 'table-empty' }, tx.m(gEmpty))]
                : !vm.compare ? [mx.p({ class: 'note' }, tx.t('new_all_range'))]
                : g.newQueries == null ? [mx.p({ class: 'note' }, tx.m(g.newQueriesNote || { code: 'new_prev_incomplete' }))]
                : dataTable(tx, g.newQueries, 'queries', { code: 'new_empty' }, 'g-new', st.expanded, toggle, null, st.filter);
            return [
                googleTop(tx, vm, 'queries', st.expanded, toggle, st.filter, filterBox(tx, st.filter, tx.t('filter_ph_queries'), onfilter)),
                mx.section({ class: 'card' },
                    mx.div({ class: 'card-h' }, mx.h3(tx.t('new_title'), mx.small(tx.t('recent_days', { days: C.rangeDays(vm.range) })))),
                    mx.p({ class: 'note col-n' }, tx.t('new_note')),
                    ...newRows),
                bingTop(tx, vm, 'queries', st.bingReport, st.expanded, toggle, pickReport, st.filter)
            ];
        }
        if (st.dtab === 'pages') {
            let ix = vm.index;
            let notes = ix ? indexNotes(tx, ix) : [];
            return [
                mx.section({ class: 'card ix-sum-card' },
                    mx.p({ class: 'ix-sum' }, vm.indexSummary ? tx.m(vm.indexSummary) : tx.t('ix_none'),
                        ix && ix.bing ? mx.span({ class: 'note' }, tx.t('bing_total_only')) : null),
                    mx.p({ class: 'note' }, tx.t('index_method', { date: ix && ix.bing && ix.bing.date })),
                    !!notes.length && mx.ul({ class: 'ix-notes' }, ...notes.map(n => mx.li({ title: n[1] || null }, n[0])))),
                pagesCard(tx, vm, st, toggle, onfilter),
                bingTop(tx, vm, 'pages', st.bingReport, st.expanded, toggle, pickReport, st.filter, mx.span(tx.t('pages_bing'), tx.t('sep_comma')))
            ];
        }
        if (st.dtab === 'countries') {
            let rows = g ? g.countries || [] : [];
            return [countriesCard(tx, vm), mx.section({ class: 'card' },
                mx.div({ class: 'card-h' }, mx.h3(tx.t('countries_title'), mx.small(tx.t('countries_note', { count: g ? g.countryCount : 0 }))), filterBox(tx, st.filter, tx.t('filter_label'), onfilter)),
                ...dataTable(tx, rows, 'countries', gEmpty, 'g-country', st.expanded, toggle, null, st.filter))];
        }
        if (st.dtab === 'devices') {
            return [devicesCard(tx, vm), mx.section({ class: 'card' },
                mx.div({ class: 'card-h' }, mx.h3(tx.t('devices_title'), mx.small(tx.t('devices_note'))), filterBox(tx, st.filter, tx.t('filter_label'), onfilter)),
                ...dataTable(tx, g ? g.devices || [] : [], 'devices', gEmpty, 'g-device', st.expanded, toggle, null, st.filter))];
        }
        return [
            metricRow(tx, vm),
            mainChart(tx, vm, st.field, f => set({ field: f })),
            queryCards(tx, vm, _ => set({ dtab: 'keywords', filter: '' })),
            mx.div({ class: 'two' }, countriesCard(tx, vm), devicesCard(tx, vm)),
            pagesCard(tx, vm, st, toggle, onfilter)
        ];
    }

    // 站点头右边的状态胶囊：没有要注意的是绿色“正常收录”，有就用那条的短标签（红色）；悬停看两家状态
    function healthPill(tx, vm) {
        let h = vm.health;
        let title = [...SOURCES.map(s => tx.m(vm.statuses[s].msg)), ...h.items.map(i => tx.m(i.msg))].join('\n');
        return mx.span({ class: 'health ' + (h.ok ? 'health-ok' : 'health-bad'), title }, h.ok ? icon('check') : null, tx.m(h.pill));
    }

    // “更新数据”按钮和刷新图标都弹同一段说明：数据由定时任务拉，要马上更新在终端跑 node fetch.mjs
    function refreshPop(tx, close) {
        return mx.div({ class: 'pop', role: 'dialog', 'aria-label': tx.t('refresh_aria') },
            mx.p(tx.t('refresh_pre'), mx.code(FETCH_CMD), tx.t('refresh_post')),
            mx.button({ class: 'pop-x', onclick: close, 'aria-label': tx.t('close') }, icon('close')));
    }

    function detail(tx, vm, st, ctl) {
        return mx.section({ class: 'dt' },
            mx.div({ class: 'dt-bar' },
                mx.button({ class: 'back', onclick: _ => ctl.go(null) }, icon('back'), tx.t('back')),
                mx.div({ class: 'dt-actions' },
                    ctl.toggles,
                    mx.span({ class: 'pop-wrap' },
                        mx.button({ class: 'btn', 'aria-expanded': st.hint === 'detail' ? 'true' : 'false', onclick: _ => ctl.hint('detail') }, icon('refresh'), tx.t('update_btn')),
                        st.hint === 'detail' ? refreshPop(tx, _ => ctl.hint(null)) : null),
                    mx.label({ class: 'btn range-pick' }, icon('calendar'),
                        mx.span({ class: 'sr' }, tx.t('range_group')),
                        mx.select({ '.value': vm.range, onchange: e => ctl.set({ rangeKey: e.target.value }) },
                            ...C.RANGES.map(r => mx.option({ value: r.key }, tx.m(RANGE_PICK[r.key])))),
                        icon('chevron', 'chev')))),
            mx.div({ class: 'dt-head' },
                siteIcon(vm.siteKey, vm.meta, true),
                mx.div({ class: 'dt-title' },
                    mx.div({ class: 'dt-name' }, mx.h2({ title: vm.siteKey }, vm.siteKey), extLink(tx, vm.siteKey)),
                    vm.meta && vm.meta.description ? mx.p({ class: 'dt-desc' }, vm.meta.description) : null),
                healthPill(tx, vm)),
            mx.div({ class: 'tabs', role: 'tablist', 'aria-label': tx.t('tabs_label') }, ...TABS.map(t => mx.button({
                class: 'tab' + (t.key === st.dtab ? ' on' : ''), role: 'tab', 'aria-selected': t.key === st.dtab ? 'true' : 'false',
                onclick: _ => ctl.set({ dtab: t.key, filter: '' })
            }, icon(t.icon), tx.m(t)))),
            mx.div({ class: 'tab-body', role: 'tabpanel' }, ...tabBody(tx, vm, st, ctl.set, ctl.toggle, ctl.pickReport, ctl.onfilter)));
    }

    // ---------- 整页 ----------

    // label 是已经翻好的组名；extra = 'lang' 时每个按钮带自己的 lang 属性（读屏按那种语言念）
    function segGroup(tx, label, btns, current, pick, extra) {
        return mx.div({ class: 'seg' + (extra ? ' ' + extra : ''), role: 'group', 'aria-label': label }, ...btns.map(b => mx.button({
            class: 'seg-btn' + (b.key === current ? ' on' : ''), 'aria-pressed': b.key === current ? 'true' : 'false',
            lang: extra === 'lang' ? I.HTML_LANG[b.key] : null,
            onclick: _ => pick(b.key)
        }, tx.m(b))));
    }

    // 标题区：产品标记 + 名字、大标题、副标题、更新时间 + 刷新图标；右边语言和深浅切换、下面时间范围
    function hero(tx, o) {
        return mx.header({ class: 'hero' },
            mx.div({ class: 'hero-l' },
                mx.div({ class: 'product' }, brandMark(), mx.span(tx.t('product_name'))),
                mx.h1(tx.t('app_title')),
                mx.p({ class: 'sub' }, tx.t('app_sub')),
                o.updated ? mx.p({ class: 'updated', title: o.updatedTitle },
                    mx.span(tx.t('updated_at', { time: o.updated })),
                    mx.span({ class: 'pop-wrap' },
                        mx.button({ class: 'icon-btn', 'aria-label': tx.t('refresh_aria'), 'aria-expanded': o.hint === 'top' ? 'true' : 'false', onclick: _ => o.toggleHint('top') }, icon('refresh')),
                        o.hint === 'top' ? refreshPop(tx, _ => o.toggleHint(null)) : null)) : null),
            mx.div({ class: 'hero-r' },
                o.toggles,
                o.range || null));
    }

    function runFirst(tx) {
        return mx.p(tx.t('run_first_pre'), mx.code(FETCH_CMD), tx.t('run_first_post'));
    }

    define('board-app', {
        $({ siteKey = null, rangeKey = C.DEFAULT_RANGE, dtab = 'overview', bingReport = null, expanded = {}, lang = 'en', theme = C.DEFAULT_THEME, filter = '', field = 'impressions', hint = null, attnAll = false }) {
            let tx = translator(lang);
            document.documentElement.lang = I.HTML_LANG[lang];
            applyTheme(theme);
            document.title = tx.t('app_title');
            let now = new Date();
            let range = C.pickRange(rangeKey);
            // 切语言、切范围、切页签、切配色都只改传进来的那几项，当前站、页签、范围原样留着（mx 的 $ 是合并）
            let set = patch => {
                let next = Object.assign({ rangeKey: range, dtab, lang, theme }, patch);
                savePrefs({ rangeKey: next.rangeKey, dtab: next.dtab, lang: next.lang, theme: next.theme });
                this.$(patch);
                // 切页签后把选中的页签滚进视野（窄屏页签一行横滑）
                if (patch.dtab) {
                    let on = this.querySelector('.tab.on');
                    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                }
            };
            let setLang = l => set({ lang: l });
            let setTheme = t => set({ theme: C.pickTheme(t) });
            let toggle = id => this.$({ expanded: Object.assign({}, expanded, { [id]: !expanded[id] }) });
            let onfilter = v => this.$({ filter: v, expanded: {} });
            let toggleHint = which => this.$({ hint: which && hint !== which ? which : null });
            let go = key => { saveSiteHash(key); set({ siteKey: key, bingReport: null, expanded: {}, filter: '', hint: null }); window.scrollTo(0, 0); };
            // Esc 关掉“怎么更新数据”的小提示（属性赋值，不会每次渲染叠一个监听）
            this.onkeydown = e => { if (e.key === 'Escape' && this.$state.hint) this.$({ hint: null }); };
            let toggles = mx.div({ class: 'toggles' }, segGroup(tx, tx.t('lang_group'), LANG_BTNS, lang, setLang, 'lang'), segGroup(tx, tx.t('theme_group'), THEME_BTNS, theme, setTheme, 'theme'));

            if (D && D.version !== BOARD_VERSION) {
                return [mx.div({ class: 'frame' }, hero(tx, { toggles }), mx.div({ class: 'empty-page' },
                    mx.h2(tx.t('old_version', { version: D.version })),
                    runFirst(tx),
                    mx.p(tx.t('old_version_hint'), mx.code(BOARD_ONLY_CMD))))];
            }
            if (!D || !D.sites || !D.sites.length) {
                let errs = D && D.account ? SOURCES.filter(s => D.account[s] && D.account[s].error) : [];
                return [mx.div({ class: 'frame' }, hero(tx, { toggles }), mx.div({ class: 'empty-page' },
                    mx.h2(tx.t('no_sites')),
                    !!errs.length && mx.ul(...errs.map(s => mx.li(tx.t('account_error', { src: s, error: D.account[s].error })))),
                    runFirst(tx)))];
            }

            let vm = siteKey ? C.viewModel(D, siteKey, range, now) : null;
            let stale = C.staleness(D, now);
            // 日志目录由 fetch.mjs 按本机系统写进页面数据（macOS、Linux、Windows 各不同）；旧数据没有时不写路径
            let banner = !stale ? null : D.logDir
                ? mx.div({ class: 'stale', role: 'alert' }, tx.t('stale_banner', { days: stale.days }), mx.code(D.logDir))
                : mx.div({ class: 'stale', role: 'alert' }, tx.t('stale_banner_nolog', { days: stale.days }));

            if (!vm) {
                let o = C.overviewModel(D, range, now);
                let fetched = D.fetchedAt ? I.time(D.fetchedAt) : null;
                let head = hero(tx, {
                    toggles, hint, toggleHint,
                    updated: fetched || tx.t('unknown'),
                    updatedTitle: tx.t('fetched_line', { fetched, generated: D.generatedAt && D.generatedAt !== D.fetchedAt ? I.time(D.generatedAt) : null }),
                    range: segGroup(tx, tx.t('range_group'), C.RANGES, range, k => set({ rangeKey: k }), 'range')
                });
                return [banner, mx.div({ class: 'frame' }, head, overview(tx, o, go, attnAll, _ => this.$({ attnAll: !attnAll })),
                    mx.footer({ class: 'foot' }, ...[tx.m(C.totalsNote(range)), tx.t('ov_note'), tx.t('foot')].map(t => mx.p(t))))];
            }
            let st = { dtab, bingReport, expanded, filter, field, hint };
            let ctl = { go, set, toggle, onfilter, toggles, hint: toggleHint, pickReport: d => this.$({ bingReport: d }) };
            let rangeLine = vm.bounds
                ? tx.t('range_line', { from: vm.bounds.from, to: vm.bounds.to, prevFrom: vm.prevBounds ? vm.prevBounds.from : null, prevTo: vm.prevBounds ? vm.prevBounds.to : null })
                : tx.t('range_none');
            return [banner, mx.div({ class: 'frame' }, detail(tx, vm, st, ctl),
                mx.footer({ class: 'foot' }, ...[rangeLine, tx.t('totals_note'), tx.t('foot')].map(t => mx.p(t))))];
        }
    });

    let prefs = loadPrefs();
    // 开机先定主题，避免先闪一下别的配色（默认深色，不跟系统）
    applyTheme(C.pickTheme(prefs.theme));
    // 新打开默认总览；网址带着 #site= 时（刷新）停在那个站；那个站已经不在数据里时退回总览并清掉这个片段
    let hashSite = C.siteFromHash(location.hash, D);
    if (hashSite.clear) saveSiteHash(null);
    let app = dom.boardApp({
        siteKey: hashSite.siteKey,
        rangeKey: C.pickRange(prefs.rangeKey),
        dtab: TABS.some(t => t.key === prefs.dtab) ? prefs.dtab : 'overview',
        lang: I.pickLang(prefs.lang, navigator.language),
        theme: C.pickTheme(prefs.theme)
    });
    root.append(app);
    // 已打开的页面里改网址的 #site=（手改、点了别处拷来的链接）也切到对应的站；
    // 指向的站不在数据里时照旧回总览并清掉片段。写网址用的 replaceState 不触发 hashchange，不会来回打转
    window.addEventListener('hashchange', () => {
        let h = C.siteFromHash(location.hash, D);
        if (h.clear) saveSiteHash(null);
        if (h.siteKey !== (app.$state.siteKey || null)) {
            app.$({ siteKey: h.siteKey, bingReport: null, expanded: {}, filter: '' });
            window.scrollTo(0, 0);
        }
    });
})();
