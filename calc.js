// 纯函数：日期、范围、汇总、热门词、图表几何、状态和对比。
// 页面（file:// 下的普通 <script>）和 Node（fetch.mjs、测试）共用这一份。
// 浏览器里挂到 window.BoardCalc；Node 里走 module.exports。
// 这里不写界面文字：要显示的东西一律返回“代码 + 参数”（{ code, ... }），由 i18n.js 按语言翻译。
(function (root) {
    'use strict';

    let DAY = 86400000;

    // 'YYYY-MM-DD' 加减天数，用 UTC 算，避免夏令时把一天算成 23 小时
    function addDays(date, n) {
        let t = Date.parse(date + 'T00:00:00Z') + n * DAY;
        return new Date(t).toISOString().slice(0, 10);
    }

    function daysBetween(from, to) {
        let out = [];
        for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
        return out;
    }

    // 本地日历日期（Mac 上 launchd 跑时用本机时区）
    function localDate(now) {
        let d = now instanceof Date ? now : new Date(now);
        let p = n => String(n).padStart(2, '0');
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }

    let RANGES = [
        { key: '7', code: 'range_7', days: 7 },
        { key: '28', code: 'range_28', days: 28 },
        { key: '90', code: 'range_90', days: 90 },
        { key: 'all', code: 'range_all', days: null }
    ];
    let DEFAULT_RANGE = '28';

    // 某家“已经确认查询到哪天”：这天及以前没有行的日子就是 0。旧数据没有这个字段时退回最后一条有数据的日子
    function confirmedOf(src) {
        return (src && (src.confirmedThrough || src.dataThrough)) || null;
    }

    // 一个站的时间轴终点：两家“已确认到哪天”里较新的那天（不是最后一条有数据的日子，
    // 否则站没人搜了，页面会一直停在几周前）
    function siteEndDate(site) {
        let ends = ['google', 'bing'].map(s => confirmedOf(site[s])).filter(Boolean);
        return ends.length ? ends.sort().pop() : null;
    }

    // 某家每日数据“从哪天开始查过”；旧数据没有这个字段时退回第一条有数据的日子
    function coveredOf(src) {
        return (src && (src.coveredFrom || src.firstDate)) || null;
    }

    // 一个站最早从哪天开始有（查过的）数据：两家覆盖起点里较早的那天。“全部”范围从这天开始，之前画灰底
    function siteFirstDate(site) {
        let firsts = ['google', 'bing'].map(s => coveredOf(site[s])).filter(Boolean);
        return firsts.length ? firsts.sort()[0] : null;
    }

    // “全部”范围的起点：两家里第一天有展示的那天（只看已确认终点以内的行）。
    // 一次展示都没有的站：退回覆盖起点和终点之间最近 28 天（覆盖起点更晚就从覆盖起点开始）
    function siteAllStart(site) {
        let end = siteEndDate(site);
        if (!end) return null;
        let shown = [];
        for (let s of ['google', 'bing']) {
            let src = site[s], last = confirmedOf(src);
            let row = ((src && src.daily) || []).find(r => r[2] > 0 && (!last || r[0] <= last));
            if (row) shown.push(row[0]);
        }
        if (shown.length) return shown.sort()[0];
        let from = addDays(end, -27), first = siteFirstDate(site);
        return first && first > from ? (first > end ? end : first) : from;
    }

    // 范围 → { from, to }；没有任何数据时返回 null
    function rangeBounds(key, endDate, firstDate) {
        if (!endDate) return null;
        let r = RANGES.find(x => x.key === key);
        if (!r) throw new Error('unknown range ' + key);
        if (r.days === null) return { from: firstDate || endDate, to: endDate };
        return { from: addDays(endDate, -(r.days - 1)), to: endDate };
    }

    // 紧挨着之前的同样长度的一段；“全部”不比，返回 null
    function prevBounds(bounds, key) {
        if (!bounds || key === 'all') return null;
        let n = daysBetween(bounds.from, bounds.to).length;
        return { from: addDays(bounds.from, -n), to: addDays(bounds.from, -1) };
    }

    // 某数据源这一天是什么状态：
    //   数字 = 有数据（0 也是真 0）；null = 这天没数据（还没拉到/还没出/在历史之外）
    // 规则：在 [覆盖起点 coveredFrom, 已确认到哪天] 之间、但没有行的日子算 0（查过了，没有就是 0）；
    //       之外一律 null。
    function dayIndex(src) {
        let map = new Map;
        for (let row of (src && src.daily) || []) map.set(row[0], row);
        return map;
    }

    function dailySeries(src, from, to) {
        let idx = dayIndex(src);
        let first = coveredOf(src), last = confirmedOf(src);
        return daysBetween(from, to).map(date => {
            let row = idx.get(date);
            if (row) return { date, clicks: row[1], impressions: row[2], position: row[3] == null ? null : row[3] };
            if (first && last && date >= first && date <= last) return { date, clicks: 0, impressions: 0, position: null };
            return { date, clicks: null, impressions: null, position: null };
        });
    }

    function ctr(clicks, impressions) {
        return impressions > 0 ? clicks / impressions : null;
    }

    // 平均排名按展示加权：sum(排名 × 展示) / sum(展示)。没排名或排名 <= 0（Bing 用 -1 表示没有）的行不参与
    function weightedPosition(rows) {
        let w = 0, s = 0;
        for (let r of rows) {
            if (r.position == null || !(r.position > 0) || !(r.impressions > 0)) continue;
            w += r.impressions;
            s += r.position * r.impressions;
        }
        return w > 0 ? s / w : null;
    }

    // 一段日子的汇总；hasData=false 表示这段里一天数据都没有（不是 0）
    function sumSeries(series) {
        let clicks = 0, impressions = 0, days = 0;
        for (let d of series) {
            if (d.clicks == null) continue;
            days++;
            clicks += d.clicks;
            impressions += d.impressions;
        }
        if (!days) return { hasData: false, clicks: null, impressions: null, ctr: null, position: null, days: 0 };
        return { hasData: true, clicks, impressions, ctr: ctr(clicks, impressions), position: weightedPosition(series), days };
    }

    // 合计：只把有数据的一边加进来；排名不合计（两家口径不同）
    function combine(g, b) {
        let parts = [g, b].filter(x => x && x.hasData);
        if (!parts.length) return { hasData: false, clicks: null, impressions: null, ctr: null, partial: false };
        let clicks = parts.reduce((a, x) => a + x.clicks, 0);
        let impressions = parts.reduce((a, x) => a + x.impressions, 0);
        return { hasData: true, clicks, impressions, ctr: ctr(clicks, impressions), partial: parts.length < 2 };
    }

    // byDate: { 'YYYY-MM-DD': [[键, 点击, 展示, 排名], ...] }
    // 把 [from, to] 里的日子（或周）合并成 [{key, clicks, impressions, ctr, position}]，按点击、展示排序
    function aggregateRows(byDate, from, to) {
        let acc = new Map, dates = [];
        for (let date of Object.keys(byDate || {}).sort()) {
            if (date < from || date > to) continue;
            dates.push(date);
            for (let [key, c, i, p] of byDate[date]) {
                let a = acc.get(key);
                if (!a) acc.set(key, a = { key, clicks: 0, impressions: 0, posW: 0, posImp: 0 });
                a.clicks += c;
                a.impressions += i;
                if (p > 0 && i > 0) { a.posW += p * i; a.posImp += i; }
            }
        }
        let rows = [...acc.values()].map(a => ({
            key: a.key, clicks: a.clicks, impressions: a.impressions,
            ctr: ctr(a.clicks, a.impressions),
            position: a.posImp > 0 ? a.posW / a.posImp : null
        }));
        rows.sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
        return { rows, dates };
    }

    function topRows(byDate, from, to, limit) {
        let r = aggregateRows(byDate, from, to);
        return { rows: r.rows.slice(0, limit || 50), total: r.rows.length, dates: r.dates };
    }

    // 图表几何：series = { google: [...], bing: [...] }，各自是 dailySeries 的结果，field = 'clicks' | 'impressions'
    // 空值断开折线（M 重新起笔），不画成 0
    // y 轴刻度：步长取 1/2/2.5/5 × 10^k（至少 1，点击展示都是整数），刻度最多 5 格
    function niceScale(max) {
        if (!(max > 0)) return { yMax: 1, step: 1 };
        for (let k = 0; ; k++) {
            for (let m of [1, 2, 2.5, 5]) {
                let step = m * Math.pow(10, k);
                if (step !== Math.round(step)) continue;
                let n = Math.ceil(max / step);
                if (n <= 5) return { yMax: n * step, step };
            }
        }
    }

    function chartGeometry(series, field, opts) {
        let o = Object.assign({ width: 720, height: 200, padL: 44, padR: 12, padT: 12, padB: 24 }, opts || {});
        let names = Object.keys(series);
        let len = Math.max(0, ...names.map(n => series[n].length));
        let max = 0;
        for (let n of names) for (let d of series[n]) if (d[field] != null && d[field] > max) max = d[field];
        let scale = niceScale(max), yMax = scale.yMax;
        let iw = o.width - o.padL - o.padR, ih = o.height - o.padT - o.padB;
        let x = i => o.padL + (len <= 1 ? iw / 2 : i * iw / (len - 1));
        let y = v => o.padT + ih - v / yMax * ih;
        let paths = {}, areas = {};
        let base = (o.padT + ih).toFixed(1);
        for (let n of names) {
            // 折线；面积填充按同样的断点分段，每段从底边起、回到底边收口（空值那几天不填）
            let d = '', a = '', run = [];
            let close = () => {
                if (run.length) a += 'M' + run[0][0] + ',' + base + run.map(p => 'L' + p[0] + ',' + p[1]).join('') + 'L' + run[run.length - 1][0] + ',' + base + 'Z';
                run = [];
            };
            series[n].forEach((pt, i) => {
                let v = pt[field];
                if (v == null) { close(); return; }
                let px = x(i).toFixed(1), py = y(v).toFixed(1);
                d += (run.length ? 'L' : 'M') + px + ',' + py;
                run.push([px, py]);
            });
            close();
            paths[n] = d;
            areas[n] = a;
        }
        let ticks = [];
        for (let v = 0; v <= yMax; v += scale.step) ticks.push({ value: v, y: y(v) });
        return { paths, areas, ticks, yMax, x, y, len, width: o.width, height: o.height, padL: o.padL, padR: o.padR, padT: o.padT, padB: o.padB };
    }

    // 鼠标横坐标 → 第几天
    function indexAtX(px, geo) {
        if (geo.len <= 1) return 0;
        let iw = geo.width - geo.padL - geo.padR;
        let i = Math.round((px - geo.padL) / iw * (geo.len - 1));
        return Math.max(0, Math.min(geo.len - 1, i));
    }

    // 某一天没数字时提示框里写什么
    function noDataLabel(src) {
        if (!src || src.status === 'not_connected') return { code: 'tip_not_connected' };
        if (!src.dataThrough && (src.status === 'error' || src.status === 'no_key')) return { code: 'tip_fetch_failed' };
        return { code: 'tip_no_data' };
    }

    function fmtInt(n) {
        if (n == null) return '';
        return Math.round(n).toLocaleString('en-US');
    }

    function fmtPct(r) {
        if (r == null) return '';
        return (r * 100).toFixed(r < 0.1 ? 2 : 1) + '%';
    }

    function fmtPos(p) {
        if (p == null) return '';
        return p.toFixed(1);
    }

    // 变化：本段对上一段。返回 { kind, code, ... }：
    //   kind up/down：真百分比（chg_pct, pct）或排名升降（chg_pos, delta，正数 = 上升，数字变小算上升）
    //   kind new：上一段为 0、本段 > 0（格子里显示“新增”，这也是真变化）
    //   kind flat：持平；kind na：上一段没有数据（/ 只有 N 天、上一段 0 展示，见 cellWithChange）
    //   两段都是 0：返回 null（不标、不计数、不提）
    // prev 为 null（上一段没有数据）、为 0 时都不算百分比
    function change(cur, prev, lowerIsBetter) {
        if (cur == null) return null;
        if (prev == null) return { kind: 'na', code: 'chg_prev_none' };
        if (lowerIsBetter) {
            let d = Math.round((prev - cur) * 10) / 10;
            if (d === 0) return { kind: 'flat', code: 'chg_flat' };
            return { kind: d > 0 ? 'up' : 'down', code: 'chg_pos', delta: d };
        }
        if (prev === 0) return cur === 0 ? null : { kind: 'new', code: 'chg_new' };
        // 照参考图：百分比一律保留一位小数（整数时不补 .0）
        let pct = (cur - prev) / prev * 100;
        let r = Math.round(pct * 10) / 10;
        if (r === 0) return { kind: 'flat', code: 'chg_flat' };
        return { kind: r > 0 ? 'up' : 'down', code: 'chg_pct', pct: r };
    }

    // 格子里显不显示对比：真百分比、排名升降显示箭头 + 数字，上一段为 0、本段 > 0 显示“新增”；
    // 持平、上一段没有数据、只有 N 天、上一段 0 展示这些原因不进格子，放悬停，并在区块底部合成一句（naSummary）
    function showsChange(ch) {
        return !!ch && (ch.kind === 'up' || ch.kind === 'down' || ch.kind === 'new');
    }

    // 一组格子里没标对比的，按原因数个数：{ code: 'na_summary', total, parts: [{ change, count }] }；全都标了返回 null。
    // “只有 N 天”按天数分开数；两段都是 0 的格子没有 change，不计数
    function naSummary(cells) {
        let parts = [], total = 0;
        for (let c of cells || []) {
            let ch = c && c.change;
            if (!ch || showsChange(ch)) continue;
            total++;
            let same = parts.find(p => p.change.code === ch.code && p.change.days === ch.days);
            if (same) same.count++;
            else parts.push({ change: ch.days != null ? { code: ch.code, days: ch.days } : { code: ch.code }, count: 1 });
        }
        return total ? { code: 'na_summary', total, parts } : null;
    }

    // 新出现的搜索词：本段有展示、上一段没有展示，按展示排
    function newQueries(cur, prev, limit) {
        let before = new Set(prev.filter(r => r.impressions > 0).map(r => r.key));
        return cur.filter(r => r.impressions > 0 && !before.has(r.key))
            .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks || (a.key < b.key ? -1 : 1))
            .slice(0, limit || 20);
    }

    // ---------- 收录 ----------

    // ISO 时间或 'YYYY-MM-DD' → 'YYYY-MM-DD'
    let dayOf = s => s ? String(s).slice(0, 10) : null;

    // 谷歌网址检查结果 → 页面上的一格。state: indexed | not_indexed | error | unchecked（字典键 ix_<state>）
    // raw = 谷歌给的 coverageState 原文（页面按语言翻译）
    // 这次查失败（限流、超时等）：有上次结论就照旧显示上次结论，failed 记这次的原因（悬停看）；
    // 从没查到过结论的显示灰色“这次没查到”，原因只放悬停，不在格子里显示英文原文
    function googleIndexState(r) {
        if (!r) return { state: 'unchecked', raw: '', lastCrawl: null, checkedAt: null, failed: null };
        let base = { lastCrawl: dayOf(r.lastCrawlTime), checkedAt: r.checkedAt || null, raw: r.coverageState || '', failed: r.error || null };
        if (r.verdict === 'PASS') return Object.assign({ state: 'indexed' }, base);
        if (r.verdict) return Object.assign({ state: 'not_indexed' }, base);
        if (r.error) return { state: 'error', raw: '', failed: r.error, lastCrawl: null, checkedAt: null };
        return { state: 'unchecked', raw: '', lastCrawl: null, checkedAt: null, failed: null };
    }

    // 上次抓取那格：查到过结论但没有抓取日期写“无”（{ code: 'none' }）；没查到结论的留空
    function lastCrawlText(st) {
        if (!st || st.state === 'unchecked' || st.state === 'error') return '';
        return st.lastCrawl || { code: 'none' };
    }

    // 摘要：“谷歌已收录 x/共 y，Bing 已收录 z 页”。返回 { code: 'ix_summary', items } 或 null
    function indexSummary(index) {
        let items = [];
        if (index && index.google) {
            let g = index.google;
            items.push({ code: 'ix_sum_google', indexed: g.indexed, total: g.total, checked: g.checked });
        }
        if (index && index.bing) items.push(index.bing.inIndex == null ? { code: 'ix_sum_bing_unknown' } : { code: 'ix_sum_bing', n: index.bing.inIndex });
        return items.length ? { code: 'ix_summary', items } : null;
    }

    // ---------- 图表辅助 ----------

    // 估一个标签在 SVG 里多宽：汉字算一个字号，数字字母算 0.6 个
    function labelWidth(text, fontSize) {
        let w = 0;
        for (let ch of String(text)) w += /[\u0000-ÿ]/.test(ch) ? 0.6 : 1;
        return w * fontSize;
    }

    // X 轴要显示哪些日期标签：第一个左对齐、最后一个右对齐、中间居中；
    // 两个标签之间至少留 gap，挤了就跳过（最后一个一定留，挤了就去掉它前面那个）。
    // opts.format：日期 → 标签文字（按语言，见 I18N.shortDate），宽度按它估
    function axisLabels(dates, x, opts) {
        let o = Object.assign({ fontSize: 11, gap: 8, format: d => d.slice(5) }, opts || {});
        let n = dates.length;
        if (!n) return [];
        let box = i => {
            let w = labelWidth(o.format(dates[i]), o.fontSize), px = x(i);
            if (i === 0) return [px, px + w];
            if (i === n - 1) return [px - w, px];
            return [px - w / 2, px + w / 2];
        };
        let fits = (a, b) => box(a)[1] + o.gap <= box(b)[0];
        let kept = [0];
        let step = Math.max(1, Math.ceil(n / 7));
        for (let i = step; i < n - 1; i += step) if (fits(kept[kept.length - 1], i)) kept.push(i);
        if (n > 1) {
            while (kept.length && !fits(kept[kept.length - 1], n - 1)) kept.pop();
            kept.push(n - 1);
        }
        return kept;
    }

    // 大图右端两家终点的标签：pts = [{ x, ly }]（ly = 标签基线），bottom = 画图区底边。
    // 两个标签挨得太近（横向 60、纵向 14 以内）时错开一行：底下放得下就把下面那个往下挪，
    // 放不下（比如两家终点都是 0，贴着底边）就把上面那个往上挪。原地改 ly，返回 pts
    let LABEL_STEP = 14;
    function spreadEndLabels(pts, bottom) {
        if (pts.length !== 2 || Math.abs(pts[0].x - pts[1].x) >= 60 || Math.abs(pts[0].ly - pts[1].ly) >= LABEL_STEP) return pts;
        let [hi, lo] = pts[0].ly <= pts[1].ly ? pts : [pts[1], pts[0]];
        if (hi.ly + LABEL_STEP <= bottom) lo.ly = hi.ly + LABEL_STEP;
        else hi.ly = lo.ly - LABEL_STEP;
        return pts;
    }

    // 范围起点早于站点第一天数据时，左边有几天是“还没有数据”
    function leadingGap(bounds, firstDate) {
        if (!bounds || !firstDate || firstDate <= bounds.from) return 0;
        let total = daysBetween(bounds.from, bounds.to).length;
        return Math.min(total, dayDiff(bounds.from, firstDate));
    }

    // 长表默认显示几行
    let SHOW_ROWS = 10;

    // 长表底部按钮的字。shown = 带进页面的行数，total = 实际一共多少条（页面数据最多带 500 条）
    function moreLabel(shown, total, expanded, showRows) {
        if (shown <= (showRows || SHOW_ROWS)) return null;
        if (expanded) return { code: 'more_collapse' };
        return total && total > shown ? { code: 'more_truncated', shown, total } : { code: 'more_all', n: shown };
    }

    // ---------- 页面视图模型 ----------

    let SOURCES = ['google', 'bing'];
    let STALE_HOURS = 36;

    function dayDiff(a, b) {
        return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
    }

    // 离上次真正拉取过了多久（用浏览器当前时间）。超过 36 小时算定时任务停了
    function staleness(board, now) {
        let ref = board && (board.fetchedAt || board.generatedAt);
        if (!ref || !now) return null;
        let hours = (new Date(now).getTime() - Date.parse(ref)) / 3600000;
        if (!(hours > STALE_HOURS)) return null;
        let days = Math.max(1, Math.floor(hours / 24));
        return { hours, days, msg: { code: 'attn_stale', days } };
    }

    // 状态条里跟着的收录信息（0 展示、还没数据时）
    function indexNote(source, index) {
        if (!index) return null;
        if (source === 'google' && index.google && index.google.checked)
            return { code: 'ix_note_google', indexed: index.google.indexed, total: index.google.total };
        if (source === 'bing' && index.bing && index.bing.inIndex != null)
            return { code: 'ix_note_bing', n: index.bing.inIndex };
        return null;
    }

    // 状态条：kind = ok | warn | empty | off | error，msg = { code: st_*, ... }。sum = 所选范围的汇总
    function sourceStatus(src, source, today, sum, index) {
        if (!src || src.status === 'not_connected') {
            return { kind: 'off', msg: { code: 'st_off', src: source, hasOld: !!(src && src.dataThrough) } };
        }
        if (src.status === 'no_key' || src.status === 'error') {
            return { kind: 'error', msg: {
                code: 'st_error', src: source, noKey: src.status === 'no_key', error: src.error || null,
                lastSuccess: src.lastSuccessAt ? src.lastSuccessAt.slice(0, 10) : null, through: confirmedOf(src)
            } };
        }
        let through = confirmedOf(src);
        if (!through) return { kind: 'empty', msg: { code: 'st_empty', src: source, index: indexNote(source, index) } };
        let lag = today ? dayDiff(through, today) : null;
        if (sum && sum.hasData && sum.impressions === 0)
            return { kind: 'warn', msg: { code: 'st_zero', src: source, index: indexNote(source, index), through, lag } };
        if (sum && !sum.hasData)
            return { kind: 'warn', msg: { code: 'st_nodata', src: source, through, lag } };
        return { kind: 'ok', msg: { code: 'st_ok', src: source, through, lag } };
    }

    // 总览里的短状态：{ kind, msg: { code: ss_* } }
    function shortStatus(src, sum) {
        let out = (code, kind) => ({ kind, msg: { code } });
        if (!src || src.status === 'not_connected') return out('ss_off', 'off');
        if (src.status === 'no_key') return out('ss_no_key', 'error');
        if (src.status === 'error') return out('ss_error', 'error');
        if (!confirmedOf(src) || !sum || !sum.hasData) return out('ss_no_data', 'warn');
        if (sum.impressions === 0) return out('ss_zero', 'warn');
        return out('ss_ok', 'ok');
    }

    // 一个格子显示什么。field: clicks | impressions | ctr | position
    // 返回 { kind, msg }：有数字时 msg = { code: 'val', field, value }，否则是 cell_* 说明
    function cellText(src, sum, field) {
        let out = (code, kind) => ({ kind, msg: { code } });
        let val = v => ({ kind: v === 0 ? 'zero' : 'value', msg: { code: 'val', field, value: v } });
        let neverHad = !src || !confirmedOf(src);
        if (neverHad) {
            if (!src || src.status === 'not_connected') return out('cell_not_connected', 'off');
            if (src.status === 'no_key') return out('cell_no_key', 'error');
            if (src.status === 'error') return out('cell_fetch_failed', 'error');
            // 接入正常但从没确认过任何日期：状态条写“还没有任何数据”，格子也写“没数据”，不写 0
            return out('cell_no_data', 'off');
        }
        if (!sum || !sum.hasData) return out('cell_range_empty', 'off');
        let v = sum[field];
        if (v == null) return out(field === 'ctr' ? 'cell_no_imp' : 'cell_no_pos', 'zero');
        return val(v);
    }

    // 一个站在某个范围里的汇总 + 上一段的汇总
    function siteSums(site, rangeKey) {
        let bounds = rangeBounds(rangeKey, site.endDate, site.allFrom !== undefined ? site.allFrom : siteAllStart(site));
        let prev = prevBounds(bounds, rangeKey);
        let out = { bounds, prev, curLen: bounds ? daysBetween(bounds.from, bounds.to).length : 0, prevLen: prev ? daysBetween(prev.from, prev.to).length : 0, series: { google: [], bing: [] }, sums: { google: null, bing: null }, prevSums: { google: null, bing: null } };
        if (!bounds) return out;
        for (let s of ['google', 'bing']) {
            out.series[s] = dailySeries(site[s], bounds.from, bounds.to);
            out.sums[s] = sumSeries(out.series[s]);
            if (prev) out.prevSums[s] = sumSeries(dailySeries(site[s], prev.from, prev.to));
        }
        return out;
    }

    let prevVal = (prevSum, field) => prevSum && prevSum.hasData ? prevSum[field] : null;

    // curLen / prevLen：本段 / 上一段一共几天。
    // 本段对这一家不完整（范围终点取两家较新的那天，较旧那家本段只有部分天确认）、
    // 上一段有一部分落在覆盖起点之前，都不给百分比，写“只有 N 天”。
    // 上一段 0 展示时点击率、排名没有值：写“上一段 0 展示，没法比”，不混成“上一段没有数据”。
    // 两段都是 0：不挂 change
    function cellWithChange(src, sum, prevSum, field, compare, prevLen, curLen) {
        let c = cellText(src, sum, field);
        if (!compare || !sum || !sum.hasData || c.kind === 'off' || c.kind === 'error') return c;
        let cur = sum[field];
        if (cur == null) return c;
        let prev = prevVal(prevSum, field);
        let ch;
        if (cur === 0 && prev === 0) ch = null;
        else if (curLen && sum.days < curLen) ch = { kind: 'na', code: 'chg_cur_partial', days: sum.days };
        else if (prevSum && prevSum.hasData && prevLen && prevSum.days < prevLen) ch = { kind: 'na', code: 'chg_prev_partial', days: prevSum.days };
        else if (prev == null && prevSum && prevSum.hasData && prevSum.impressions === 0 && (field === 'ctr' || field === 'position')) ch = { kind: 'na', code: 'chg_prev_zero_imp' };
        else ch = change(cur, prev, field === 'position');
        if (ch) c.change = ch;
        return c;
    }

    // 卡片下面那行合计小字：{ code: 'total_line', clicks, impressions, only }（数字已按千分位排好）
    function totalLine(g, b) {
        let t = combine(g, b);
        if (!t.hasData) return null;
        let only = t.partial ? (g && g.hasData ? 'google' : 'bing') : null;
        return { code: 'total_line', clicks: fmtInt(t.clicks), impressions: fmtInt(t.impressions), only };
    }

    // 指标块里的合计格子（只有点击、展示有；点击率、排名两家口径不同不合计）：
    // { value, only }，only = 只有一家有数据时是哪家；两家都没数据返回 null
    function totalCell(g, b, field) {
        if (field !== 'clicks' && field !== 'impressions') return null;
        let t = combine(g, b);
        if (!t.hasData) return null;
        return { value: t[field], only: t.partial ? (g && g.hasData ? 'google' : 'bing') : null };
    }

    // 不认识的范围（或没选过）用默认的 28 天
    function pickRange(rangeKey) {
        return RANGES.some(r => r.key === rangeKey) ? rangeKey : DEFAULT_RANGE;
    }

    let CARDS = [
        { field: 'clicks', code: 'metric_clicks' },
        { field: 'impressions', code: 'metric_impressions' },
        { field: 'ctr', code: 'metric_ctr' },
        { field: 'position', code: 'metric_position' }
    ];

    function viewModel(board, siteKey, rangeKey, now) {
        let sites = (board && board.sites) || [];
        let site = sites.find(s => s.key === siteKey);
        if (!site) return null;
        let range = pickRange(rangeKey);
        let today = localDate(now ? new Date(now) : board.generatedAt ? new Date(board.generatedAt) : new Date());
        let ss = siteSums(site, range);
        let compare = range !== 'all';
        let top = (site.ranges && site.ranges[range]) || null;
        let cards = CARDS.map(c => {
            let rows = [Object.assign({ source: 'google' }, cellWithChange(site.google, ss.sums.google, ss.prevSums.google, c.field, compare, ss.prevLen, ss.curLen))];
            // Bing 每日接口没有排名，排名卡只放谷歌
            if (c.field !== 'position')
                rows.push(Object.assign({ source: 'bing' }, cellWithChange(site.bing, ss.sums.bing, ss.prevSums.bing, c.field, compare, ss.prevLen, ss.curLen)));
            return { code: c.code, field: c.field, rows, note: c.field === 'position' ? { code: 'position_note' } : null, total: totalCell(ss.sums.google, ss.sums.bing, c.field) };
        });
        let cellsOf = f => cards.find(c => c.field === f).rows;
        // 合计也和上一段比：上一段只算这段有数据的那几家（不然少了一家会被当成跌）
        let cur = combine(ss.sums.google, ss.sums.bing);
        let prev = combine(ss.sums.google && ss.sums.google.hasData ? ss.prevSums.google : null, ss.sums.bing && ss.sums.bing.hasData ? ss.prevSums.bing : null);
        let prevOf = f => prev.hasData ? prev[f] : null;
        let combined = {
            clicks: { value: cur.hasData ? cur.clicks : null, change: sumChange(cellsOf('clicks'), cur.hasData ? cur.clicks : null, prevOf('clicks'), compare) },
            impressions: { value: cur.hasData ? cur.impressions : null, change: sumChange(cellsOf('impressions'), cur.hasData ? cur.impressions : null, prevOf('impressions'), compare) },
            ctr: { value: cur.ctr, change: ppChange(cellsOf('ctr'), cur, prev, compare) },
            index: siteIndex(site, range)
        };
        return {
            site, siteKey: site.key, range, bounds: ss.bounds, prevBounds: ss.prev, today, compare, combined,
            health: siteHealth(board, site.key, now),
            pages: pageTable(site, range),
            meta: site.meta || null,
            stale: staleness(board, now),
            statuses: {
                google: sourceStatus(site.google, 'google', today, ss.sums.google, site.index),
                bing: sourceStatus(site.bing, 'bing', today, ss.sums.bing, site.index)
            },
            series: ss.series, sums: ss.sums, prevSums: ss.prevSums, cards,
            totalLine: totalLine(ss.sums.google, ss.sums.bing),
            gap: leadingGap(ss.bounds, site.firstDate),
            top, bingReports: site.bingReports || [], index: site.index || null,
            indexSummary: indexSummary(site.index)
        };
    }

    // 多站总览：每站一张卡
    //   index.google / index.bing：摘要文字（msg）；indexRaw：画收录条用的数
    //   notes：0 展示、还没数据时卡片里那行黄字
    function overviewModel(board, rangeKey, now) {
        let sites = (board && board.sites) || [];
        let range = pickRange(rangeKey);
        let compare = range !== 'all';
        let rows = sites.map(site => {
            let ss = siteSums(site, range);
            let cell = (s, f) => cellWithChange(site[s], ss.sums[s], ss.prevSums[s], f, compare, ss.prevLen, ss.curLen);
            let idx = site.index || {};
            let row = {
                key: site.key, bounds: ss.bounds, series: ss.series, gap: leadingGap(ss.bounds, site.firstDate),
                google: { clicks: cell('google', 'clicks'), impressions: cell('google', 'impressions'), status: shortStatus(site.google, ss.sums.google) },
                bing: { clicks: cell('bing', 'clicks'), impressions: cell('bing', 'impressions'), status: shortStatus(site.bing, ss.sums.bing) },
                index: {
                    google: !idx.google ? { code: 'cell_not_connected' } : googleIndexKnown(idx.google)
                        ? { code: 'ov_ix_google', indexed: idx.google.indexed, total: idx.google.total, checked: idx.google.checked }
                        : { code: 'ix_unknown' },
                    bing: idx.bing ? (idx.bing.inIndex == null ? { code: 'ix_unknown' } : { code: 'ov_ix_bing', n: idx.bing.inIndex }) : { code: 'cell_not_connected' }
                },
                indexRaw: { google: idx.google || null, bing: idx.bing || null },
                // 卡片中间的“收录页面”：谷歌已收录网址数 + 和上一段比的变化；两家各自的数放悬停
                ix: siteIndex(site, range),
                meta: site.meta || null,
                notes: [],
                na: null
            };
            // 卡片底部那句：这张卡里没标对比的数字和原因
            row.na = naSummary(SOURCES.flatMap(s => [row[s].clicks, row[s].impressions]));
            for (let s of SOURCES) {
                let st = row[s].status;
                if (st.msg.code === 'ss_zero') row.notes.push({ code: 'tile_zero', src: s, index: indexNote(s, site.index) });
                else if (st.msg.code === 'ss_no_data' && confirmedOf(site[s])) row.notes.push({ code: 'tile_nodata', src: s });
            }
            return row;
        });
        return { range, compare, rows, totals: overviewTotals(sites, rows, range), stale: staleness(board, now), attention: attentionList(board, now), attentionRange: ATTN_RANGE };
    }

    // 范围是几天（“全部”是 null）
    function rangeDays(rangeKey) {
        let r = RANGES.find(x => x.key === rangeKey);
        return r ? r.days : null;
    }

    // 趋势 [[日期, 值], ...] 里最后一条和 days 天前的那条（那天没记录取之前最近的一条）。
    // days 为空（“全部”）、没有记录返回 null；历史不够 days 天时 ref 为 null
    function trendPair(trend, days) {
        let rows = (trend || []).filter(r => r && r[1] != null);
        if (!rows.length || !days) return null;
        let last = rows[rows.length - 1];
        let cutoff = addDays(last[0], -days);
        let ref = null;
        for (let r of rows) if (r[0] <= cutoff) ref = r;
        return ref ? { cur: last[1], ref: ref[1], since: ref[0] } : null;
    }

    // 收录数的变化（和所选范围天数之前比）：上一段为 0 写“新增”，没有那时的记录写原因（不进格子，悬停看）
    function trendChange(trend, days) {
        if (!days) return null;
        let p = trendPair(trend, days);
        if (!p) return (trend || []).length ? { kind: 'na', code: 'chg_ix_history', days } : null;
        let ch = changeOf(p.cur, p.ref);
        return ch ? Object.assign(ch, { since: p.since }) : null;
    }

    // 一个站的“收录页面”：数字是谷歌已收录网址数（未知时 null，页面写“—”），变化按谷歌收录历史算；
    // tip = 两家分别多少（悬停看）
    function siteIndex(site, rangeKey) {
        let ix = site.index || {};
        let g = ix.google;
        let value = g && googleIndexKnown(g) ? g.indexed : null;
        return {
            value,
            change: value != null ? trendChange(g.trend, rangeDays(rangeKey)) : null,
            tip: indexSummary(ix)
        };
    }

    // 合计的变化（单站详情的总点击、总展示）：两家里有一家没法比（只有 N 天、上一段没有数据……）就用那家的原因，不硬算
    function sumChange(cells, cur, prev, compare) {
        if (!compare || cur == null) return null;
        let na = (cells || []).find(c => c && c.change && c.change.kind === 'na');
        if (na) return na.change;
        if (prev == null) return { kind: 'na', code: 'chg_prev_none' };
        return changeOf(cur, prev);
    }

    // 点击率的变化写“个百分点”：pp = 本段 − 上一段（百分数），保留两位小数
    function ppChange(cells, cur, prev, compare) {
        if (!compare || cur.ctr == null) return null;
        let na = (cells || []).find(c => c && c.change && c.change.kind === 'na');
        if (na) return na.change;
        if (!prev.hasData) return { kind: 'na', code: 'chg_prev_none' };
        if (prev.ctr == null) return { kind: 'na', code: 'chg_prev_zero_imp' };
        let pp = Math.round((cur.ctr - prev.ctr) * 10000) / 100;
        if (pp === 0) return { kind: 'flat', code: 'chg_flat' };
        return { kind: pp > 0 ? 'up' : 'down', code: 'chg_pp', pp };
    }

    // 网址比对用：去掉 #、主机小写、去掉 www.、路径末尾的 /（根路径留 /）
    function normUrl(u) {
        try {
            let x = new URL(u);
            return x.protocol + '//' + x.hostname.toLowerCase().replace(/^www\./, '') + (x.pathname.replace(/\/+$/, '') || '/') + x.search;
        } catch (e) { return String(u); }
    }

    // 页面详情表：谷歌按页面的点击、展示（跟着所选范围）并上 sitemap 里的网址（收录状态、页面标题）。
    // 只在 sitemap 里、这段没有展示的页面点击、展示记 0；只在谷歌数据里、不在 sitemap 里的页面收录写“未查”。
    // ix：indexed | not_indexed | error | unchecked，谷歌没接入时 off。默认按点击排（再按展示、sitemap 顺序）
    function pageTable(site, rangeKey) {
        let top = site.ranges && site.ranges[rangeKey];
        let g = top && top.google;
        let perf = (g && g.pages) || [];
        let ix = site.index || {};
        let titles = new Map(Object.entries(site.titles || {}).map(([u, t]) => [normUrl(u), t]));
        let map = new Map;
        perf.forEach(r => map.set(normUrl(r.key), { url: r.key, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, index: null, order: Infinity }));
        (ix.rows || []).forEach((r, i) => {
            let k = normUrl(r.url), e = map.get(k);
            if (!e) map.set(k, e = { url: r.url, clicks: 0, impressions: 0, ctr: null, index: null, order: i });
            e.index = r.google;
            e.order = Math.min(e.order, i);
        });
        let rows = [...map.entries()].map(([k, e]) => ({
            url: e.url, title: titles.get(k) || null, clicks: e.clicks, impressions: e.impressions, ctr: e.ctr,
            ix: !ix.google ? 'off' : e.index ? e.index.state : 'unchecked', index: e.index
        }));
        let order = new Map([...map.entries()].map(([k, e]) => [e.url, e.order]));
        rows.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || order.get(a.url) - order.get(b.url) || (a.url < b.url ? -1 : 1));
        return { rows, total: rows.length, perfTotal: g ? g.pageCount : 0, perfLoaded: perf.length };
    }

    // 总览顶部那排合计（所有站加起来）：点击、展示、收录页、网站数。
    // 每项都带谷歌、Bing 各自的数，合计只是第三个数（两家口径不同，页面上标“仅供参考”）。
    // 每家和上一段比：所有有数据的站都能比（没有“上一段没有数据 / 只有 N 天”这类原因）才给变化，
    // 否则 change 是 { kind: 'na', code: 'chg_sites_partial' }，不拿不完整的上一段硬算百分比。
    // 合计本身不和上一段比（两家口径不同，合起来的涨跌没有意义）
    function overviewTotals(sites, rows, range) {
        let compare = range !== 'all';
        let sumOf = (s, field) => {
            let cur = 0, prev = 0, n = 0, comparable = true, connected = 0;
            sites.forEach((site, i) => {
                let src = site[s];
                if (src && src.status !== 'not_connected') connected++;
                let ss = siteSums(site, range), sum = ss.sums[s];
                if (!sum || !sum.hasData) return;
                n++;
                cur += sum[field];
                let cell = rows[i][s][field], ch = cell && cell.change;
                if (ch && ch.kind === 'na') comparable = false;
                let p = ss.prevSums[s];
                if (p && p.hasData) prev += p[field];
            });
            if (!n) return { has: false, kind: 'off', msg: { code: connected ? 'cell_no_data' : 'cell_not_connected' } };
            let change = !compare ? null : comparable ? changeOf(cur, prev) : { kind: 'na', code: 'chg_sites_partial' };
            let out = { has: true, value: cur, prev, kind: cur === 0 ? 'zero' : 'value', msg: { code: 'val', field, value: cur }, sites: n };
            if (change) out.change = change;
            return out;
        };
        // 合计也和上一段比（本段两家合计 vs 上一段两家合计）；有一家没法比（有的站上一段数据不全）时合计也不比
        let metric = field => {
            let g = sumOf('google', field), b = sumOf('bing', field);
            let parts = [g, b].filter(x => x.has);
            let total = parts.length ? { value: parts.reduce((a, x) => a + x.value, 0), only: parts.length < 2 ? (g.has ? 'google' : 'bing') : null } : null;
            if (total && compare) {
                let na = parts.find(x => x.change && x.change.kind === 'na');
                let ch = na ? na.change : changeOf(total.value, parts.reduce((a, x) => a + x.prev, 0));
                if (ch) total.change = ch;
            }
            return { google: g, bing: b, total };
        };
        // 收录页：谷歌 = 各站 sitemap 里已收录的网址数（和 sitemap 网址总数），Bing = 各站最近一次已收录页数。
        // 接入了但收录数“未知”的站（谷歌一个网址都还没查出结论、Bing 没有收录数）不当 0 加，
        // unknown 记每家有几个这样的站；合计只加已知的部分。一家都不知道时 total.value 是 null（页面写“未知”）
        let gi = { indexed: 0, total: 0, sites: 0 }, bi = { n: 0, sites: 0 }, unknown = { google: 0, bing: 0 };
        for (let site of sites) {
            let ix = site.index || {};
            if (ix.google) {
                if (googleIndexKnown(ix.google)) { gi.indexed += ix.google.indexed; gi.total += ix.google.total; gi.sites++; }
                else unknown.google++;
            }
            if (ix.bing) {
                if (ix.bing.inIndex != null) { bi.n += ix.bing.inIndex; bi.sites++; }
                else unknown.bing++;
            }
        }
        let anyIx = gi.sites || bi.sites || unknown.google || unknown.bing;
        // 收录合计的变化：每个算进合计的部分都要有 N 天前的收录记录，缺一个就不比（注明没有记录）
        let ixCur = 0, ixRef = 0, ixOk = true, days = rangeDays(range);
        for (let site of sites) {
            let ix = site.index || {};
            let parts = [];
            if (ix.google && googleIndexKnown(ix.google)) parts.push(ix.google.trend);
            if (ix.bing && ix.bing.inIndex != null) parts.push(ix.bing.trend);
            for (let t of parts) {
                let p = trendPair(t, days);
                if (!p) ixOk = false;
                else { ixCur += p.cur; ixRef += p.ref; }
            }
        }
        let index = {
            google: gi.sites ? gi : null,
            bing: bi.sites ? bi : null,
            unknown,
            total: !anyIx ? null
                : withUnknown(!gi.sites && !bi.sites ? { value: null, only: null }
                    : { value: gi.indexed + bi.n, only: gi.sites && bi.sites ? null : gi.sites ? 'google' : 'bing' }, unknownParts(unknown, gi, bi))
        };
        if (index.total && index.total.value != null && compare) {
            let ch = ixOk ? changeOf(ixCur, ixRef) : { kind: 'na', code: 'chg_ix_history', days };
            if (ch) index.total.change = ch;
        }
        let count = s => sites.filter(x => x[s] && x[s].status !== 'not_connected').length;
        return {
            clicks: metric('clicks'), impressions: metric('impressions'), index,
            sites: { n: sites.length, google: count('google'), bing: count('bing') }
        };
    }
    // 谷歌收录数知不知道：查出过结论（已收录 / 未收录）的网址一个都没有时（sitemap 为空、检查全部失败、还没查过）是“未知”，
    // 不是 0。旧数据没有 checked 字段时照旧当已知
    function googleIndexKnown(g) {
        return !!g && (g.checked == null || g.checked > 0);
    }
    let withUnknown = (t, parts) => parts.length ? Object.assign(t, { unknown: parts }) : t;
    // 合计旁边注明哪家未知：[{ src, all, n }]，all = 这家接入的站全都未知（写“谷歌未知”），否则写“谷歌有 n 个站未知”
    function unknownParts(unknown, gi, bi) {
        let out = [];
        if (unknown.google) out.push({ src: 'google', all: !gi.sites, n: unknown.google });
        if (unknown.bing) out.push({ src: 'bing', all: !bi.sites, n: unknown.bing });
        return out;
    }
    // 合计里每家的变化：和单站格子同一套规则（上一段为 0 写“新增”，两段都是 0 不标）
    function changeOf(cur, prev) {
        return cur === 0 && prev === 0 ? null : change(cur, prev, false);
    }

    // 总览顶部“需要注意”清单。固定按最近 28 天判断，不跟顶栏范围走（标题小字注明）。
    // 每条 { kind: error | warn, site, src, msg }，点一条进该站详情（site 为空的不跳）。
    // 顺序：拉取失败 / 未配置密钥 → 0 展示 / 还没数据 / 收录为 0 / 某家单独落后 / sitemap 没抓到 / 网址检查全部失败。
    // 不进清单的：定时任务停了（顶部红条已经说了）、未接入（卡片上灰色状态就够了）。
    // 未配置密钥是整个账号的事，一家一条，不按站重复。0 展示那条已经带了收录数时，不再单列这家的收录为 0；
    // 某家拉取失败、未配置密钥时，收录数是旧的，也不另报收录为 0
    let ATTN_RANGE = '28';

    // 收录检查的错误是不是最近这次拉取留下的。两家都拉取失败时这次不跑收录检查，上次的错误还留在数据里，
    // 这时写“上次检查（日期）”，不说成“这次”。at 是出错那次的时间，和 board.fetchedAt 一样时就是这次；
    // 旧数据没记时间的也算“上次”，不带日期
    function whenFailed(at, board) {
        let fetched = board && board.fetchedAt;
        if (at && fetched && at === fetched) return { old: false };
        return { old: true, at: at ? localDate(new Date(at)) : null };
    }
    let LAG_DAYS = 5;
    function attentionList(board, now) {
        let sites = (board && board.sites) || [];
        let errors = [], warns = [];
        let stale = staleness(board, now);
        let today = localDate(now ? new Date(now) : board && board.generatedAt ? new Date(board.generatedAt) : new Date());
        let noKey = { google: [], bing: [] };
        for (let site of sites) {
            let ss = siteSums(site, ATTN_RANGE);
            let idx = site.index || {};
            for (let s of SOURCES) {
                let src = site[s], code = shortStatus(src, ss.sums[s]).msg.code;
                let item = (kind, msg) => ({ kind, site: site.key, src: s, msg });
                if (code === 'ss_off') continue;
                if (code === 'ss_no_key') { noKey[s].push(site.key); continue; }
                if (code === 'ss_error') { errors.push(item('error', { code: 'attn_fetch_failed', site: site.key, src: s, hasOld: !!confirmedOf(src) })); continue; }
                if (code === 'ss_zero') warns.push(item('warn', { code: 'attn_zero', site: site.key, src: s, index: indexNote(s, site.index) }));
                else if (code === 'ss_no_data') warns.push(item('warn', { code: 'attn_nodata', site: site.key, src: s }));
                // Bing 收录页数骤降：比 28 天前少一半以上。报了骤降就不再单报“收录 0”（骤降那句已经写了降到几页）
                let drop = s === 'bing' && idx.bing ? bingIndexDrop(idx.bing.trend) : null;
                if (drop) warns.push(item('warn', { code: 'attn_bing_ix_drop', site: site.key, from: drop.from, to: drop.to, since: drop.since, pct: drop.pct, asOf: bingIndexStale(idx.bing, board) }));
                // 收录为 0（谷歌：查过的里一个都没收录；Bing：已收录 0 页）
                let zeroIdx = s === 'google' ? idx.google && idx.google.checked > 0 && idx.google.indexed === 0 : idx.bing && idx.bing.inIndex === 0;
                if (zeroIdx && code !== 'ss_zero' && !drop)
                    warns.push(item('warn', s === 'google' ? { code: 'attn_google_ix_zero', site: site.key, total: idx.google.total } : { code: 'attn_bing_ix_zero', site: site.key }));
                // 这家单独落后：整页没过期，但这家确认日比今天晚 5 天以上
                let through = confirmedOf(src), lag = through ? dayDiff(through, today) : null;
                if (!stale && lag != null && lag >= LAG_DAYS)
                    warns.push(item('warn', { code: 'attn_lagging', site: site.key, src: s, through, lag }));
            }
            if (idx.sitemap && idx.sitemap.error)
                warns.push({ kind: 'warn', site: site.key, src: null, msg: { code: 'attn_sitemap_failed', site: site.key, hasPrev: !!idx.sitemap.count, ...whenFailed(idx.sitemap.failedAt, board) } });
            if (idx.google && idx.google.error && idx.google.error.code === 'inspect_all_failed')
                warns.push({ kind: 'warn', site: site.key, src: 'google', msg: { code: 'attn_inspect_failed', site: site.key, ...whenFailed(idx.google.checkedAt, board) } });
        }
        for (let s of SOURCES) if (noKey[s].length)
            errors.unshift({ kind: 'error', site: null, src: s, msg: { code: 'attn_no_key', src: s, count: noKey[s].length } });
        return [...errors, ...warns].map(it => Object.assign(it, attentionExtras(it)));
    }

    // 每条提醒右边的短标签（严重程度用 kind 区分：error = 需要处理，warn = 留意）和一句“怎么查”。
    // 建议只写确定成立的普通操作（去哪里确认什么、跑哪条命令），不猜原因
    // icon：清单左边那格画什么。src = 这家的字母标（谷歌 G、Bing b），cloud = 获取失败，drop = 下跌折线，clock = 落后
    let ATTN_EXTRAS = {
        attn_no_key: { tag: 'tag_no_key', icon: 'src', tip: () => ({ code: 'tip_setup' }) },
        attn_fetch_failed: { tag: 'tag_fetch_failed', icon: 'cloud', tip: () => ({ code: 'tip_attn_fetch_failed' }) },
        attn_zero: { tag: 'tag_zero', icon: 'src', tip: m => ({ code: 'tip_verify', src: m.src }) },
        attn_nodata: { tag: 'tag_nodata', icon: 'src', tip: m => ({ code: 'tip_verify', src: m.src }) },
        attn_google_ix_zero: { tag: 'tag_not_indexed', icon: 'src', tip: () => ({ code: 'tip_google_ix' }) },
        attn_bing_ix_zero: { tag: 'tag_not_indexed', icon: 'src', tip: () => ({ code: 'tip_verify', src: 'bing' }) },
        attn_bing_ix_drop: { tag: 'tag_ix_drop', icon: 'drop', tip: () => ({ code: 'tip_bing_drop' }) },
        attn_lagging: { tag: 'tag_lagging', icon: 'clock', tip: () => ({ code: 'tip_check' }) },
        attn_sitemap_failed: { tag: 'tag_sitemap', icon: 'cloud', tip: () => ({ code: 'tip_sitemap' }) },
        attn_inspect_failed: { tag: 'tag_inspect', icon: 'cloud', tip: () => ({ code: 'tip_check' }) }
    };
    // attn_zero → 短标题键 ah_zero、说明键 ad_zero
    function attnKey(code, part) {
        return (part === 'head' ? 'ah_' : 'ad_') + String(code).replace(/^attn_/, '');
    }
    // 每条还带：head = 加粗短标题（ah_*），desc = 下面那行灰字（ad_* 的说明 + “建议”那句）。站名单独一栏，这两句里不再带站名
    function attentionExtras(it) {
        let x = ATTN_EXTRAS[it.msg.code];
        if (!x) return { tag: null, tip: null, head: null, desc: null, icon: null };
        let tip = x.tip(it.msg);
        return {
            tag: { code: x.tag, src: it.src },
            tip,
            head: Object.assign({}, it.msg, { code: attnKey(it.msg.code, 'head') }),
            desc: { code: 'ad_line', detail: Object.assign({}, it.msg, { code: attnKey(it.msg.code, 'desc') }), tip },
            icon: x.icon
        };
    }

    // 详情页站点头右边的状态胶囊：这个站在“需要注意”里没有条目时是绿色“正常收录”，有就用第一条的短标签（红色）。
    // 账号级的“未配置密钥”（site 为空）算到这家状态是 no_key 的站上
    function siteHealth(board, key, now) {
        let site = ((board && board.sites) || []).find(s => s.key === key);
        let items = attentionList(board, now).filter(i => i.site === key || (!i.site && i.src && site && site[i.src] && site[i.src].status === 'no_key'));
        return { ok: !items.length, items, pill: items.length ? items[0].tag : { code: 'pill_healthy' } };
    }

    // Bing 收录页数骤降：最近一天的已收录页数比 28 天前少一半以上（严格少于一半）。
    // trend = [[日期, 已收录页数], ...]（按日期排）。28 天前那天没有记录时取那天之前最近的一条；
    // 那天之前一条都没有（历史不够 28 天）、或者那时是 0，不判断，返回 null。
    // 返回 { from, to, since, pct }：since = 拿来比的那条的日期，pct = 少了百分之几
    let BING_DROP_DAYS = 28;
    function bingIndexDrop(trend) {
        let rows = (trend || []).filter(r => r && r[1] != null);
        if (rows.length < 2) return null;
        let last = rows[rows.length - 1];
        let cutoff = addDays(last[0], -BING_DROP_DAYS);
        let ref = null;
        for (let r of rows) if (r[0] <= cutoff) ref = r;
        if (!ref || !(ref[1] > 0)) return null;
        if (!(last[1] < ref[1] / 2)) return null;
        return { from: ref[1], to: last[1], since: ref[0], pct: Math.round((ref[1] - last[1]) / ref[1] * 100) };
    }

    // 骤降用的收录数是不是旧的：这次 Bing 抓取统计没拿到（crawlError），或者收录趋势最后一天比这次拉取那天早 2 天以上。
    // Bing 抓取统计本来就晚一天出（这次拉取的前一天是最新的，属正常），所以容 2 天；这时提醒照报，文字注明“按 X 日的收录数据”
    // 返回收录数据那天（旧的时候），不旧返回 null
    let BING_CRAWL_LAG_OK = 2;
    function bingIndexStale(bing, board) {
        let rows = ((bing && bing.trend) || []).filter(r => r && r[1] != null);
        let lastDate = rows.length ? rows[rows.length - 1][0] : null;
        if (!lastDate) return null;
        if (bing.crawlError) return lastDate;
        let fetched = board && board.fetchedAt;
        if (!fetched) return null;
        return dayDiff(lastDate, localDate(new Date(fetched))) > BING_CRAWL_LAG_OK ? lastDate : null;
    }

    // 总览卡片上 Bing 收录的变化：最近一天比 28 天前（那天没记录取之前最近的一条）多了 / 少了百分之几。
    // 历史不够 28 天、那时是 0、变化不到 5% 时返回 null（不写）。exact = 拿来比的正好是 28 天前那天
    let BING_CHANGE_MIN = 5;
    function bingIndexChange(trend) {
        let rows = (trend || []).filter(r => r && r[1] != null);
        if (rows.length < 2) return null;
        let last = rows[rows.length - 1];
        let cutoff = addDays(last[0], -BING_DROP_DAYS);
        let ref = null;
        for (let r of rows) if (r[0] <= cutoff) ref = r;
        if (!ref || !(ref[1] > 0)) return null;
        let pct = Math.round((last[1] - ref[1]) / ref[1] * 100);
        if (Math.abs(pct) < BING_CHANGE_MIN) return null;
        return { code: 'ix_bing_change', pct, since: ref[0], exact: ref[0] === cutoff };
    }

    // 站名首字母块的底色：按站名算一个固定的序号（0..n-1），同一个站每次都是同一种颜色。
    // FNV-1a 哈希，取第 8 位往上（最低几位在短域名上分得不开）
    let AVATAR_TONES = 4;
    function avatarTone(key, n) {
        let s = String(key || '').replace(/^www\./, ''), h = 2166136261;
        for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
        return (h >>> 8) % (n || AVATAR_TONES);
    }

    // 表格筛选的计数：页面数据只带前 500 行（loaded），实际一共 total 行。被截断时说明只在已载入的里面搜
    function filterCount(shown, loaded, total) {
        if (total && total > loaded) return { code: 'filter_count_truncated', shown, loaded, total };
        return { code: 'filter_count', shown, total: loaded };
    }

    // 总览合计那行说明：按所选范围写“最近 N 个已确认的日子”，“全部”写“全部已确认的日子”
    function totalsNote(rangeKey) {
        let r = RANGES.find(x => x.key === rangeKey);
        return { code: 'totals_note_sites', days: r ? r.days : null };
    }

    // ---------- 主题 ----------
    // 默认深色，不跟系统；记下的值只认 dark / light
    let THEMES = ['dark', 'light'];
    let DEFAULT_THEME = 'dark';
    function pickTheme(stored) {
        return THEMES.includes(stored) ? stored : DEFAULT_THEME;
    }

    // ---------- 环形图、搜索 ----------

    // 环形图的扇区：按 field 取前 limit 个，剩下的合成一块“其他”（other: true）。
    // share 是占比（0..1），列表里显示的数字就是这里的 value 和 share，环形图只是陪衬
    function donutSegments(rows, field, limit) {
        let list = (rows || []).filter(r => r[field] > 0).slice().sort((a, b) => b[field] - a[field]);
        let total = list.reduce((a, r) => a + r[field], 0);
        if (!total) return { total: 0, segments: [] };
        let n = limit || 5;
        let head = list.length > n + 1 ? list.slice(0, n) : list;
        let rest = list.slice(head.length);
        let segments = head.map(r => ({ key: r.key, value: r[field], share: r[field] / total, other: false }));
        if (rest.length) {
            let v = rest.reduce((a, r) => a + r[field], 0);
            segments.push({ key: null, value: v, share: v / total, other: true, count: rest.length });
        }
        return { total, segments };
    }

    // 表格搜索框：不分大小写，按显示的文字和原始键都能搜到
    function filterRows(rows, query, text) {
        let q = String(query || '').trim().toLowerCase();
        if (!q) return rows || [];
        return (rows || []).filter(r => [r.key, r.url, text ? text(r) : null].some(v => v != null && String(v).toLowerCase().includes(q)));
    }

    // 网址里的 #site=...（页面刷新时停在原来的站）→ { siteKey, clear }。
    // 指向的站不在数据里（站被删了、链接是别处拷来的）：退回总览，clear 为 true，页面把这个片段清掉
    function siteFromHash(hash, board) {
        let m = /^#site=(.+)$/.exec(String(hash || ''));
        if (!m) return { siteKey: null, clear: false };
        let key;
        try { key = decodeURIComponent(m[1]); } catch (e) { return { siteKey: null, clear: true }; }
        let ok = !!(board && board.sites && board.sites.some(s => s.key === key));
        return ok ? { siteKey: key, clear: false } : { siteKey: null, clear: true };
    }

    let api = {
        siteFromHash, sourceStatus, shortStatus, cellText, viewModel, overviewModel, attentionList, siteSums, staleness, totalLine, dayDiff,
        change, showsChange, naSummary, ATTN_RANGE, LAG_DAYS, newQueries, googleIndexState, indexSummary,
        overviewTotals, bingIndexDrop, BING_DROP_DAYS, bingIndexStale, BING_CRAWL_LAG_OK, bingIndexChange, BING_CHANGE_MIN, googleIndexKnown,
        avatarTone, AVATAR_TONES, rangeDays, trendPair, trendChange, attnKey, siteIndex, sumChange, ppChange, normUrl, pageTable, siteHealth, filterCount, totalsNote, ATTN_EXTRAS, pickTheme, THEMES, DEFAULT_THEME, donutSegments, filterRows,
        labelWidth, axisLabels, spreadEndLabels, leadingGap, confirmedOf, coveredOf, prevBounds, lastCrawlText, moreLabel, SHOW_ROWS,
        addDays, daysBetween, localDate, RANGES, DEFAULT_RANGE, pickRange, siteEndDate, siteFirstDate, siteAllStart, rangeBounds,
        dailySeries, ctr, weightedPosition, sumSeries, combine, aggregateRows, topRows,
        niceScale, noDataLabel, chartGeometry, indexAtX, fmtInt, fmtPct, fmtPos
    };

    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BoardCalc = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
