// 界面文字字典（中文 / 英文）和按语言格式化。
// 页面（file:// 下的普通 <script>，挂到 window.I18N）和 Node（lib/*.mjs、测试，走 module.exports）共用。
//
// 两种取词方式：
//   t(lang, 'key', params)         界面上的固定文字
//   msg(lang, { code, ...params }) 抓取时存下来的“代码 + 参数”（状态、报错、说明），按语言翻译。
//                                  传进来的是字符串时原样显示（旧版数据、对方接口的原文）。
// 字典的值是字符串（{name} 换成参数）或函数 (p, h) => 字符串（复数、条件句用）。
// 参数本身是 { code } 对象时会先翻译；数组按语言的分隔符连起来。
(function (root) {
    'use strict';

    let LANGS = ['zh', 'en'];

    let pl = (n, one, many) => n + ' ' + (n === 1 ? one : many);
    // 中文句子里嵌来源名：谷歌和汉字之间不留空格，Bing 两边留空格（“从谷歌获取”“从 Bing 获取”）
    let zsrc = s => s === 'bing' ? ' Bing ' : '谷歌';
    // 句首大写（英文把一句接在句号后面时用）
    let cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

    // ---------- 中文 ----------
    let zh = {
        app_title: '独立站搜索数据看板',
        noscript: '这个页面需要 JavaScript。',
        lang_group: '界面语言',
        lang_zh: '中文',
        lang_en: 'EN',
        src_google: '谷歌',
        src_bing: 'Bing',
        sep_list: '；',
        sep_comma: '，',
        unknown: '未知',
        none: '无',
        msg_fallback: '这条提示缺少内容（{code}）',
        msg_unknown: '原因不明',
        raw: '{text}',
        list: (p, h) => (p.items || []).map(h.msg).join('；'),

        // 顶栏
        fetched_line: (p, h) => '上次拉取 ' + (p.fetched || '未知') + (p.generated ? '，页面数据生成于 ' + p.generated : ''),
        site_label: '站点',
        site_all: '全部站点（总览）',
        range_group: '日期范围',
        range_7: '7 天',
        range_28: '28 天',
        range_90: '3 个月',
        range_all: '全部',
        stale_banner: '定时拉取已经 {days} 天没跑了，看日志 ',
        stale_banner_nolog: '定时拉取已经 {days} 天没跑了，看看定时任务的日志。',
        foot: '口径：谷歌点击/展示来自 Search Console，Bing 来自站长工具，两家定义不同，详见 README。',

        // 没有数据 / 旧版数据
        no_sites: '还没有站点数据。',
        run_first_pre: '先在终端跑一次 ',
        run_first_post: '，再刷新这个页面。配密钥的方法见 README。',
        account_error: (p, h) => h.src(p.src) + '：' + h.msg(p.error),
        old_version: (p) => '页面数据是旧版本格式（' + (p.version == null ? '没有版本号' : 'version ' + p.version) + '），这一版页面读不了。',
        old_version_hint: '不联网、只用本地已存的数据重新生成也行：',

        // 总览
        ov_title: '全部站点',
        ov_count: '{n} 个站，点一张卡看详情',
        ov_note: '每个站以自己的“已确认到哪天”为终点；数字和紧挨着之前同样天数的一段相比。',
        tile_open: '进入 {site} 详情',
        pill: (p, h) => h.src(p.src) + ' ' + h.msg(p.status),
        tile_zero: (p, h) => h.src(p.src) + '：已接入，这段时间 0 展示' + (p.index ? '，' + h.msg(p.index) : ''),
        tile_nodata: (p, h) => h.src(p.src) + '：已接入，这段时间还没有数据',
        ov_ix_google: (p) => p.indexed + '/' + p.total + (p.checked < p.total ? '（查了 ' + p.checked + '）' : ''),
        ov_ix_bing: '{n} 页',
        attn_title: '需要注意',
        attn_basis: '按各站最近 28 个已确认的日子',
        attn_none: '都正常',
        attn_none_stale: '除了顶部红条说的定时拉取，其余都正常（按上次拉到的数据）',
        attn_stale: '定时拉取已经 {days} 天没跑了',
        attn_no_key: (p, h) => h.src(p.src) + ' 未配置密钥，' + p.count + ' 个站都没拉',
        attn_fetch_failed: (p, h) => p.site + '：' + h.src(p.src) + ' 拉取失败' + (p.hasOld ? '，显示的是旧数据' : ''),
        attn_zero: (p, h) => p.site + '：' + h.src(p.src) + ' 这段时间 0 展示' + (p.index ? '，' + h.msg(p.index) : ''),
        attn_nodata: (p, h) => p.site + '：' + h.src(p.src) + ' 这段时间还没有数据',
        attn_google_ix_zero: (p) => p.site + '：谷歌已收录 0/共 ' + p.total + '，可能还没收录',
        attn_bing_ix_zero: (p) => p.site + '：Bing 已收录 0 页，可能还没收录',
        attn_lagging: (p, h) => p.site + '：' + h.src(p.src) + ' 数据只确认到 ' + p.through + '，比今天晚 ' + p.lag + ' 天，比平常落后',
        // old：错误不是最近这次拉取留下的（这次没跑收录检查），写“上次检查（日期）”，不冒充“这次”
        attn_sitemap_failed: (p) => p.site + '：' + (p.old ? '上次检查' + (p.at ? '（' + p.at + '）' : '') + '没抓到 sitemap' : '这次 sitemap 没抓到') + (p.hasPrev ? '，收录用的是更早的网址列表' : ''),
        attn_inspect_failed: (p) => p.site + '：' + (p.old ? '上次检查' + (p.at ? '（' + p.at + '）' : '') + '谷歌网址检查全部没查到' : '谷歌网址检查这次全部没查到'),
        attn_open: '点一条进该站详情',
        // asOf：这次 Bing 抓取统计没拿到、或收录数据比这次拉取旧时，注明用的是哪天的收录数据
        attn_bing_ix_drop: (p, h) => p.site + '：Bing 收录页数从 ' + p.from + ' 页降到 ' + p.to + ' 页（和 ' + h.day(p.since) + ' 比少了 ' + p.pct + '%）' + (p.asOf ? '，按 ' + h.day(p.asOf) + ' 的收录数据' : ''),
        sev_error: '需要处理',
        sev_warn: '留意',
        tag_no_key: '未配置密钥',
        tag_fetch_failed: '获取失败',
        tag_zero: (p) => (p.src === 'bing' ? 'Bing ' : '谷歌') + '无展示',
        tag_nodata: '没数据',
        tag_not_indexed: '未收录',
        tag_ix_drop: '收录骤降',
        tag_lagging: '数据落后',
        tag_sitemap: 'sitemap 没抓到',
        tag_inspect: '网址检查失败',
        tip_setup: '在终端运行 node setup.mjs 配好密钥。',
        tip_attn_fetch_failed: '点开这个站，鼠标停在右上的状态胶囊上看原因；在终端运行 node setup.mjs --check 测连通。',
        tip_verify: (p) => '到' + (p.src === 'bing' ? ' Bing 站长工具' : ' Google Search Console ') + '确认这个站已验证、sitemap 已提交。',
        tip_google_ix: '点开这个站的“页面”页签，鼠标停在“未收录”上看原因；确认 sitemap 已在 Google Search Console 提交。',
        tip_bing_drop: '到 Bing 站长工具确认这个站仍是已验证状态、sitemap 还在。',
        tip_check: '在终端运行 node setup.mjs --check 测连通，再看拉取日志里的报错。',
        tip_sitemap: '在浏览器里打开这个站的 sitemap 网址，确认能正常访问。',

        // 主题、标题区
        app_sub: '集中监控多个独立站的 Google 与 Bing 搜索表现',
        theme_group: '配色',
        theme_dark: '深色',
        theme_light: '浅色',

        // 合计
        totals_note: '合计 = 谷歌 + Bing，两家口径不同，仅供参考',
        tot_clicks: '总点击',
        tot_impressions: '总展示',
        tot_index: '总收录页面',
        tot_index_note: '同一页在两家各算一次，不是页面总数',
        totals_note_sites: (p) => '合计 = 谷歌 + Bing，各站' + (p.days ? '按自己最近 ' + p.days + ' 个已确认的日子' : '全部已确认的日子') + '相加；两家口径不同，仅供参考',
        tot_unknown: '未知',
        tot_ix_unknown: (p) => (p.parts || []).map(x => (x.src === 'bing' ? 'Bing ' : '谷歌') + (x.all ? '未知' : '有 ' + x.n + ' 个站未知')).join('，'),
        ix_bing_change: (p, h) => '比 ' + (p.exact ? '28 天前' : h.day(p.since)) + ' ' + (p.pct > 0 ? '+' : '−') + Math.abs(p.pct) + '%',
        tab_aria: '{name}，{n} 条',
        tot_sites: '网站数量',
        tot_combined: '合计',
        tot_only: (p) => p.only === 'google' ? '只有谷歌有数' : '只有 Bing 有数',
        tot_connected: '接入 {n} 个',
        tot_ix_google: (p) => p.indexed + '/' + p.total + ' 个网址',
        tot_ix_none: '没有收录数',
        chg_sites_partial: '有的站上一段数据不全，没法合起来比',
        ix_drop_short: (p, h) => '比 ' + h.day(p.since) + ' 少了 ' + p.pct + '%',

        // 搜索、环形图
        filter_label: '筛选',
        filter_ph_queries: '筛选搜索词',
        filter_ph_pages: '筛选页面网址',
        filter_ph_urls: '筛选网址',
        filter_count: '匹配 {shown} 条（共 {total} 条）',
        filter_count_truncated: '在已载入的前 {loaded} 条里匹配 {shown} 条（共 {total} 条）',
        filter_none: '没有匹配的行',
        donut_other: '其余 {n} 个',
        donut_total_imp: '总展示',
        donut_total_top: '前 {n} 个合计',
        geo_list_note: '谷歌，按展示占比；环形图只是示意，以列表里的数字为准',

        // 短状态
        ss_ok: '正常',
        ss_no_key: '未配置密钥',
        ss_error: '拉取失败',
        ss_no_data: '没数据',
        ss_zero: '0 展示',
        ss_off: '未接入',

        // 指标
        metric_clicks: '点击',
        metric_impressions: '展示',
        metric_ctr: '点击率',
        metric_position: '平均排名',
        position_note: 'Bing 每日数据不给排名',
        val: (p, h) => h.fmt(p.field, p.value),
        cell_not_connected: '未接入',
        cell_no_key: '未配置',
        cell_fetch_failed: '拉取失败',
        cell_no_imp: '无展示',
        cell_no_pos: '无排名',
        cell_no_data: '没数据',
        cell_range_empty: '范围内无数据',

        // 和上一段比
        chg_pct: (p) => (p.pct > 0 ? '+' : '') + p.pct + '%',
        chg_pos: (p) => (p.delta > 0 ? '上升 ' : '下降 ') + Math.abs(p.delta).toFixed(1) + ' 位',
        chg_flat: '持平',
        chg_new: '新增',
        chg_prev_none: '上一段没有数据',
        chg_prev_zero_imp: '上一段 0 展示，没法比',
        chg_prev_partial: '上一段只有 {days} 天数据',
        chg_cur_partial: '这段只有 {days} 天数据',
        chg_title_new: '上一段为 0，这段有了',
        chg_title_pct: (p) => (p.pct > 0 ? '比上一段多 ' : '比上一段少 ') + Math.abs(p.pct) + '%',
        chg_title_pos: (p) => (p.delta > 0 ? '排名上升 ' : '排名下降 ') + Math.abs(p.delta).toFixed(1) + ' 位',
        chg_title_na: (p, h) => '没标对比：' + h.msg(p.change),
        na_summary: (p, h) => '有 ' + p.total + ' 个数字没标对比（' + p.parts.map(x => h.msg(x.change) + '：' + x.count + ' 个').join('，') + '），鼠标停在数字上看原因',

        // 状态条
        st_off: (p, h) => h.src(p.src) + '：未接入（这个账号下没有这个站）' + (p.hasOld ? '，下面是以前存下的数据' : ''),
        st_error: (p, h) => h.src(p.src) + (p.src === 'bing' ? ' ' : '') + (p.noKey ? '未配置密钥：' : '拉取失败：') + (p.error ? h.msg(p.error) : '原因不明')
            + (p.lastSuccess ? '。下面显示的是 ' + p.lastSuccess + ' 拉到的旧数据' + (p.through ? '（到 ' + p.through + '）' : '') : '。还没有成功拉过，没有数据'),
        st_empty: (p, h) => h.src(p.src) + '：已接入，但还没有任何数据' + (p.index ? '，' + h.msg(p.index) : ''),
        st_zero: (p, h) => h.src(p.src) + '：已接入，这段时间 0 展示' + (p.index ? '，' + h.msg(p.index) : '') + '。' + h.t('lag', p),
        st_nodata: (p, h) => h.src(p.src) + '：已接入，这段时间还没有数据。' + h.t('lag', p),
        st_ok: (p, h) => h.src(p.src) + '：正常，' + h.t('lag', p),
        lag: (p) => '数据确认到 ' + p.through + (p.lag != null && p.lag >= 0 ? '（比今天晚 ' + p.lag + ' 天）' : ''),
        ix_note_google: (p) => '谷歌已收录 ' + p.indexed + '/共 ' + p.total + (p.indexed === 0 ? '，可能还没收录' : ''),
        ix_note_bing: (p) => 'Bing 已收录 ' + p.n + ' 页' + (p.n === 0 ? '，可能还没收录' : ''),

        // 详情
        back: '返回总览',
        range_line: (p) => '时间范围 ' + p.from + ' 至 ' + p.to + '（终点是两家“已确认到哪天”里较新的那天）' + (p.prevFrom ? '，对比 ' + p.prevFrom + ' 至 ' + p.prevTo : ''),
        range_none: '两家都还没有任何数据',
        range_short: '{from} 至 {to}',
        no_data_yet: '还没有数据',
        this_period: '这段时间',
        total_line: (p) => '两家合计' + (p.only === 'google' ? '（只有谷歌）' : p.only === 'bing' ? '（只有 Bing）' : '') + '：点击 ' + p.clicks + '，展示 ' + p.impressions + '。两家口径不同，仅供参考',
        status_title: '状态',

        // 图表
        chart_clicks: '每日点击',
        chart_impressions: '每日展示',
        chart_no_dates: '这个范围没有日期',
        tip_no_data: '没数据',
        tip_not_connected: '未接入',
        tip_fetch_failed: '拉取失败',
        chart_aria: '{site} {title}',

        // 收录
        index_title: '收录',
        bing_total_only: 'Bing 只给收录总页数，不说是哪几页',
        see_urls: '看每个网址',
        bing_ix_trend: 'Bing 已收录页数趋势',
        ix_unknown: '未知',
        ix_sum_google: (p) => '谷歌已收录 ' + p.indexed + '/共 ' + p.total + (p.checked < p.total ? '（已查 ' + p.checked + ' 个）' : ''),
        ix_sum_bing: 'Bing 已收录 {n} 页',
        ix_sum_bing_unknown: 'Bing 收录数未知',
        ix_summary: (p, h) => (p.items || []).map(h.msg).join('，'),
        ix_none: '还没有收录数据',
        index_method: (p) => '谷歌逐个网址查：没查过的和上次没查到的这次查；未收录的隔天再查、已收录的隔 7 天。Bing 已收录页数来自 Bing 抓取统计' + (p.date ? '（' + p.date + '）' : '') + '。',
        ixn_sitemap_failed: (p) => '这次 sitemap 没抓到' + (p.hasPrev ? '，下面是上次的网址列表' : ''),
        ixn_sitemap_partial: '这次有几份 sitemap 没抓到，那几份沿用上次的网址',
        ixn_sitemap_guess: '谷歌里没有提交过 sitemap，用的是 /sitemap.xml',
        ixn_bing_crawl_failed: 'Bing 抓取统计这次没拿到，已收录页数是上次的',
        ix_indexed: '已收录',
        ix_not_indexed: '未收录',
        ix_error: '这次没查到',
        ix_unchecked: '未查',
        ix_stale_note: '这次没查到，显示的是上次结论',
        ix_checked_at: '查询于 {at}',
        ix_failed: (p, h) => '这次没查到：' + h.msg(p.error),
        ix_no_urls: 'sitemap 里还没有网址',

        // 页签和表格
        tab_top: '热门搜索词和页面',
        tab_new: '新出现的搜索词',
        tab_geo: '国家和设备',
        tab_index: '收录',
        sub_group: '搜索词或页面',
        sub_queries: '搜索词',
        sub_pages: '页面',
        note_follows_range: '跟着上面选的时间范围',
        note_hidden_queries: '谷歌会隐去少量搜索词，加起来比总点击少',
        note_truncated: '共 {count} 条，带进页面的是前 {shown} 条',
        empty_not_connected: '未接入',
        empty_failed: '拉取失败，没有数据',
        empty_range: '这个范围里没有数据',
        bing_report_title: 'Bing 最近一份词报',
        bing_report_title_dated: 'Bing 词报（日期 {date}）',
        bing_report_note: '日期 {date}。Bing 每周更新，统计区间 Bing 未说明，不跟上面的时间范围走',
        bing_report_note_none: '不跟上面的时间范围走',
        bing_pick: '切换日期',
        bing_empty_title: 'Bing 还没有给出词报',
        bing_empty_body: 'Bing 的搜索词和页面报告每周更新。这个站还没有拿到过一份，拿到以后这里显示最近一份。',
        th_query: '搜索词',
        th_page: '页面',
        th_country: '国家',
        th_device: '设备',
        th_clicks: '点击',
        th_impressions: '展示',
        th_ctr: '点击率',
        th_position: '排名',
        th_url: '网址',
        th_google: '谷歌',
        th_google_crawl: '谷歌上次抓取',
        more_all: '展开全部（共 {n} 条）',
        more_truncated: '展开前 {shown} 条（共 {total} 条）',
        more_collapse: '收起',
        new_title: '新出现的搜索词',
        new_note: '谷歌：这段有展示、上一段没有展示的词，按展示排，最多 20 条',
        new_all_range: '选“全部”时不比较，没有新词',
        new_prev_incomplete: '上一段数据不全，没法比',
        new_empty: '这段时间没有新出现的搜索词',
        countries_title: '国家',
        countries_note: (p) => '谷歌，按展示，共 ' + p.count + ' 个',
        devices_title: '设备',
        devices_note: '谷歌，按点击',
        dev_desktop: '桌面设备',
        dev_mobile: '移动设备',
        dev_tablet: '平板设备',
        country_unknown: '未知地区',

        // ---------- 照参考图的版式 ----------
        product_name: 'GSC Bing Dashboard',
        updated_at: '更新时间：{time}',
        refresh_aria: '怎么更新数据',
        update_btn: '更新数据',
        refresh_pre: '数据由定时任务定时拉取，页面上不能直接刷新。想马上更新，在终端运行 ',
        refresh_post: '，跑完刷新这个页面。',
        close: '关闭',
        name_google: 'Google',
        name_bing: 'Bing',
        attn_n: '（{n}）',
        attn_see_all: '查看全部',
        attn_collapse: '收起',
        attn_all_sites: '全部站点',
        // 需要注意：加粗短标题（ah_*）和下面那行说明（ad_*，后面接“建议……”）
        ad_line: (p, h) => h.msg(p.detail) + '，建议' + h.msg(p.tip),
        ah_no_key: (p, h) => h.src(p.src) + (p.src === 'bing' ? ' ' : '') + '未配置密钥',
        ad_no_key: (p) => p.count + ' 个站都没拉到' + zsrc(p.src) + '数据',
        ah_fetch_failed: '数据获取失败',
        ad_fetch_failed: (p) => '最近一次从' + zsrc(p.src) + '获取数据失败' + (p.hasOld ? '，页面上显示的是旧数据' : ''),
        ah_zero: (p) => (p.src === 'bing' ? 'Bing ' : '谷歌') + '搜索 0 次展示',
        ad_zero: (p, h) => '近 28 天在' + zsrc(p.src) + '没有获取到任何展示' + (p.index ? '，' + h.msg(p.index) : ''),
        ah_nodata: (p) => zsrc(p.src).trim() + (p.src === 'bing' ? ' ' : '') + '还没有数据',
        ad_nodata: (p) => '近 28 天' + zsrc(p.src) + '已接入，但还没有数据',
        ah_google_ix_zero: '尚未被索引',
        ad_google_ix_zero: (p) => '网站在谷歌中暂无收录页面（sitemap 共 ' + p.total + ' 个网址）',
        ah_bing_ix_zero: '尚未被索引',
        ad_bing_ix_zero: '网站在 Bing 中已收录 0 页',
        ah_bing_ix_drop: '收录页面数骤降',
        ad_bing_ix_drop: (p, h) => 'Bing 收录页面数从 ' + h.num(p.from) + ' 降至 ' + h.num(p.to) + '（和 ' + h.day(p.since) + ' 比 −' + p.pct + '%）' + (p.asOf ? '，按 ' + h.day(p.asOf) + ' 的收录数据' : ''),
        ah_lagging: '数据更新落后',
        ad_lagging: (p) => zsrc(p.src).trim() + (p.src === 'bing' ? ' ' : '') + '数据只确认到 ' + p.through + '，比今天晚 ' + p.lag + ' 天',
        ah_sitemap_failed: 'Sitemap 获取失败',
        ad_sitemap_failed: (p) => (p.old ? '上次检查' + (p.at ? '（' + p.at + '）' : '') + '没抓到 sitemap' : '这次没抓到 sitemap') + (p.hasPrev ? '，收录用的是更早的网址列表' : ''),
        ah_inspect_failed: '网址检查失败',
        ad_inspect_failed: (p) => (p.old ? '上次检查' + (p.at ? '（' + p.at + '）' : '') + '谷歌网址检查全部没查到' : '谷歌网址检查这次全部没查到'),
        pill_healthy: '正常收录',
        vs_prev: '对比上期',
        tot_index_tip: '谷歌已收录网址数 + Bing 收录页数，同一页会算两次',
        tot_part: (p, h) => h.src(p.src) + ' ' + p.text,
        chg_pp: (p) => (p.pp > 0 ? '+' : '−') + Math.abs(p.pp).toFixed(2) + ' 个百分点',
        chg_title_pp: (p) => '点击率比上一段' + (p.pp > 0 ? '高 ' : '低 ') + Math.abs(p.pp).toFixed(2) + ' 个百分点',
        chg_ix_history: '还没有 {days} 天前的收录记录，没法比',
        ix_pages: '收录页面',
        ix_pages_none: '谷歌收录数未知',
        tile_chart: (p) => (p.days === 90 ? '3 个月' : p.days ? p.days + ' 天' : '全部日期') + '展示趋势（Google / Bing）',
        ext_open: '在新标签页打开 {site}',
        mt_clicks: '总点击',
        mt_impressions: '总展示',
        mt_ctr: '点击率 (CTR)',
        mt_parts: (p, h) => (p.items || []).map(h.msg).join('；'),
        main_chart: '展示次数与点击次数趋势',
        chart_field_group: '图上显示',
        chart_show_impressions: '展示',
        chart_show_clicks: '点击',
        top_queries: '热门搜索词',
        top_n: '(Top {n})',
        new_queries: '新出现的搜索词',
        recent_days: (p) => '（' + (p.days === 90 ? '近 3 个月' : p.days ? '近 ' + p.days + ' 天' : '全部日期') + '）',
        see_all: '查看全部',
        countries_card: '来访国家/地区',
        countries_basis: '（按展示次数）',
        devices_card: '设备',
        devices_basis: '（按点击次数）',
        donut_total_clicks: '总点击',
        donut_other_plain: '其他',
        pages_title: '页面详情',
        pages_count: '（共 {n} 个页面）',
        pages_ph: '搜索 URL 或页面标题…',
        pages_note_perf: '点击、展示来自谷歌（跟着所选时间范围）；收录状态和页面标题来自 sitemap 里的网址',
        th_page_url: '页面 URL',
        th_page_title: '页面标题',
        th_ix_status: '收录状态',
        th_ctr_short: 'CTR',
        tab_overview: '概览',
        tab_keywords: '关键词',
        tab_pages: '页面',
        tab_countries: '国家/地区',
        tab_devices: '设备',
        tabs_label: '这个站的数据',
        rangep_7: '过去 7 天',
        rangep_28: '过去 28 天',
        rangep_90: '过去 3 个月',
        rangep_all: '全部日期',
        kw_google: '谷歌搜索词',
        pages_bing: 'Bing 热门页面',
        no_queries: '这段时间没有搜索词',
        no_devices: '这段时间没有点击',
        no_countries: '这段时间没有展示',

        // ---------- 抓取时存下来的说明和报错（lib/*.mjs 存代码 + 参数，这里翻译；终端日志也用中文这一份） ----------
        step_google_token: '谷歌换取访问令牌',
        step_google_sites: '谷歌读取站点列表',
        step_google_query: (p) => '谷歌查询' + ({ date: '每日汇总', 'date+query': '搜索词', 'date+page': '页面', 'date+country': '国家', 'date+device': '设备' }[p.dim] || p.dim),
        step_google_sitemaps: '谷歌读取 sitemap 列表',
        step_google_inspect: '谷歌网址检查',
        step_bing_sites: 'Bing 读取站点列表',
        step_bing_daily: 'Bing 读取每日流量',
        step_bing_queries: 'Bing 读取搜索词',
        step_bing_pages: 'Bing 读取热门页面',
        step_bing_crawl: 'Bing 读取抓取统计',
        step_sitemap: '抓取 sitemap {url}',
        step_home: '抓取首页 {url}',
        step_favicon: '抓取站点图标 {url}',
        step_page_title: '抓取页面标题 {url}',
        step_request: '请求',
        err_timeout: '{step}失败，超时（30 秒没回应）',
        err_timeout_s: '{step}失败，超时（{s} 秒没回应）',
        err_network: '{step}失败，网络错误：{detail}',
        err_http: (p, h) => h.msg(p.step) + '失败，HTTP ' + p.status + (p.detail ? '：' + p.detail : ''),
        err_not_json: '{step}失败，返回的不是 JSON：{detail}',
        err_api: '{step}失败：{detail}',
        err_bad_format: '{step}失败，返回格式不对（没有 d 数组）',
        err_bad_dates: '{step}失败：{method} 返回的 {total} 行里有 {bad} 行日期解析不出来（{sample}），这次不写入',
        err_no_field: '{step}失败，返回里没有 {field}',
        err_too_many_rows: '{step}行数超过 {limit}，已停止翻页',
        err_key_sign: '谷歌密钥文件里的 private_key 无法用来签名（文件可能损坏或不是服务账号密钥）',
        err_sitemap_format: 'sitemap 格式不认识（既不是 urlset 也不是 sitemapindex）',
        err_sitemap_none: '没有 sitemap 地址',
        err_blocked_url: '{step}失败：只抓 http/https 的 80、443 端口，这个地址不抓（{url}）',
        err_blocked_addr: '{step}失败：{host} 指向本机、内网或保留地址（{addr}），不连',
        err_redirect_many: '{step}失败：跳转超过 {n} 次',
        err_too_large: '{step}失败：内容超过 {mb} MB，没读完，这份算没抓到',
        err_redirect_offsite: '{step}失败：跳到了别的站（{url}），不跟',
        err_not_html: '{step}：返回的不是网页（{type}），记为无标题，下次再试',
        meta_budget: '这次抓取的请求数或时间用完了，没轮到的下次再抓',
        hint_google_403: '（多半是服务账号邮箱还没加到这个资源的用户里，见 README）',
        hint_bing_403: '（多半是 API Key 不对或这个站不在该账号下）',
        bing_unverified: '这个站在 Bing 站长工具里还没验证，验证后才有数据',
        google_key_missing: '没找到谷歌密钥文件 {path}。在终端里运行 node setup.mjs 配好（手动配置的办法见 README）',
        google_key_bad_json: '谷歌密钥文件 {path} 不是有效的 JSON',
        google_key_fields: '谷歌密钥文件缺 client_email 或 private_key，确认下载的是服务账号的 JSON 密钥',
        bing_key_missing: '没找到 Bing 密钥文件 {path}。在终端里运行 node setup.mjs 配好（手动配置的办法见 README）',
        bing_key_empty: 'Bing 密钥文件 {path} 是空的',
        bing_key_format: 'Bing 密钥文件里应该只有一行 API Key，现在里面有空格或多行',
        url_throttled: '被限流，这次没查到：{cause}',
        inspect_stopped: '谷歌网址检查被限流（额度用完），查了 {used} 个就停了，没查到的下次接着查',
        inspect_all_failed: '谷歌网址检查这次全部没查到',
        sitemap_nested_index: '子 sitemap {url} 又是一个索引，只展开一层，跳过'
    };

    // ---------- English ----------
    let en = {
        app_title: 'Indie Site Search Dashboard',
        noscript: 'This page needs JavaScript.',
        lang_group: 'Language',
        lang_zh: '中文',
        lang_en: 'EN',
        src_google: 'Google',
        src_bing: 'Bing',
        sep_list: '; ',
        sep_comma: ', ',
        unknown: 'unknown',
        none: 'None',
        msg_fallback: 'This message is missing details ({code})',
        msg_unknown: 'Unknown reason',
        raw: '{text}',
        list: (p, h) => (p.items || []).map(h.msg).join('; '),

        fetched_line: (p) => 'Last fetched ' + (p.fetched || 'unknown') + (p.generated ? ', page data built ' + p.generated : ''),
        site_label: 'Site',
        site_all: 'All sites (overview)',
        range_group: 'Date range',
        range_7: '7 days',
        range_28: '28 days',
        range_90: '3 months',
        range_all: 'All',
        stale_banner: (p) => 'The scheduled fetch has not run for ' + pl(p.days, 'day', 'days') + '. Check the logs in ',
        stale_banner_nolog: (p) => 'The scheduled fetch has not run for ' + pl(p.days, 'day', 'days') + '. Check the logs of the scheduled task.',
        foot: 'Google clicks and impressions come from Search Console, Bing from Bing Webmaster Tools. The two define them differently, see README.',

        no_sites: 'No site data yet.',
        run_first_pre: 'Run ',
        run_first_post: ' in a terminal once, then reload this page. See README for setting up the keys.',
        account_error: (p, h) => h.src(p.src) + ': ' + h.msg(p.error),
        old_version: (p) => 'The page data is in an older format (' + (p.version == null ? 'no version' : 'version ' + p.version) + ') that this page cannot read.',
        old_version_hint: 'To rebuild it offline from the data already stored: ',

        ov_title: 'All sites',
        ov_count: (p) => pl(p.n, 'site', 'sites') + '. Click a card for details',
        ov_note: 'Each site ends on its own latest confirmed day; numbers are compared with the same number of days just before.',
        tile_open: 'Open {site} details',
        pill: (p, h) => h.src(p.src) + ': ' + h.msg(p.status),
        tile_zero: (p, h) => h.src(p.src) + ': connected, 0 impressions in this period' + (p.index ? ', ' + h.msg(p.index) : ''),
        tile_nodata: (p, h) => h.src(p.src) + ': connected, no data in this period yet',
        ov_ix_google: (p) => p.indexed + '/' + p.total + (p.checked < p.total ? ' (' + p.checked + ' checked)' : ''),
        ov_ix_bing: (p) => pl(p.n, 'page', 'pages'),
        attn_title: 'Needs attention',
        attn_basis: 'Based on each site\'s last 28 confirmed days',
        attn_none: 'All good',
        attn_none_stale: 'Apart from the scheduled fetch in the red bar above, all good (as of the last fetch)',
        attn_stale: (p) => 'The scheduled fetch has not run for ' + pl(p.days, 'day', 'days'),
        attn_no_key: (p, h) => h.src(p.src) + ' key not set up, ' + pl(p.count, 'site', 'sites') + ' not fetched',
        attn_fetch_failed: (p, h) => p.site + ': ' + h.src(p.src) + ' fetch failed' + (p.hasOld ? ', showing older data' : ''),
        attn_zero: (p, h) => p.site + ': ' + h.src(p.src) + ' had 0 impressions in this period' + (p.index ? ', ' + h.msg(p.index) : ''),
        attn_nodata: (p, h) => p.site + ': ' + h.src(p.src) + ' has no data in this period yet',
        attn_google_ix_zero: (p) => p.site + ': Google has indexed 0 of ' + p.total + ', may not be indexed yet',
        attn_bing_ix_zero: (p) => p.site + ': Bing has indexed 0 pages, may not be indexed yet',
        attn_lagging: (p, h) => p.site + ': ' + h.src(p.src) + ' data only confirmed through ' + h.day(p.through) + ', ' + pl(p.lag, 'day', 'days') + ' behind today, later than usual',
        attn_sitemap_failed: (p, h) => p.site + ': ' + (p.old ? 'could not fetch the sitemap at the last check' + (p.at ? ' (' + h.day(p.at) + ')' : '') : 'could not fetch the sitemap this time') + (p.hasPrev ? ', indexing uses an earlier URL list' : ''),
        attn_inspect_failed: (p, h) => p.site + ': ' + (p.old ? 'Google URL inspection failed for every URL at the last check' + (p.at ? ' (' + h.day(p.at) + ')' : '') : 'Google URL inspection failed for every URL this time'),
        attn_open: 'Click an item to open that site',
        attn_bing_ix_drop: (p, h) => p.site + ': Bing indexed pages fell from ' + p.from + ' to ' + p.to + ' (' + p.pct + '% fewer than on ' + h.day(p.since) + ')' + (p.asOf ? ', based on index data from ' + h.day(p.asOf) : ''),
        sev_error: 'Action needed',
        sev_warn: 'Worth a look',
        tag_no_key: 'No key',
        tag_fetch_failed: 'Fetch failed',
        tag_zero: (p) => (p.src === 'bing' ? 'Bing' : 'Google') + ': no impressions',
        tag_nodata: 'No data',
        tag_not_indexed: 'Not indexed',
        tag_ix_drop: 'Index drop',
        tag_lagging: 'Lagging',
        tag_sitemap: 'Sitemap failed',
        tag_inspect: 'URL check failed',
        tip_setup: 'Run node setup.mjs in a terminal to set up the key.',
        tip_attn_fetch_failed: 'Open the site and hover the status pill at the top right to see the reason; run node setup.mjs --check in a terminal to test the connection.',
        tip_verify: (p) => 'In ' + (p.src === 'bing' ? 'Bing Webmaster Tools' : 'Google Search Console') + ', make sure the site is verified and the sitemap is submitted.',
        tip_google_ix: 'Open the site\'s Pages tab and hover "Not indexed" to see why; make sure the sitemap is submitted in Google Search Console.',
        tip_bing_drop: 'In Bing Webmaster Tools, make sure the site is still verified and the sitemap is still there.',
        tip_check: 'Run node setup.mjs --check in a terminal to test the connection, then look for errors in the fetch log.',
        tip_sitemap: 'Open the site\'s sitemap URL in a browser and make sure it loads.',

        app_sub: 'Google and Bing search performance for all your indie sites in one place',
        theme_group: 'Theme',
        theme_dark: 'Dark',
        theme_light: 'Light',

        totals_note: 'Combined = Google + Bing. The two count differently, treat as a rough guide',
        tot_clicks: 'Total clicks',
        tot_impressions: 'Total impressions',
        tot_index: 'Total indexed pages',
        tot_index_note: 'A page indexed by both counts twice, so this is not a page total',
        totals_note_sites: (p) => 'Combined = Google + Bing, each site summed over ' + (p.days ? 'its own last ' + p.days + ' confirmed days' : 'all its confirmed days') + '. The two count differently, treat as a rough guide',
        tot_unknown: 'Unknown',
        tot_ix_unknown: (p) => (p.parts || []).map(x => (x.src === 'bing' ? 'Bing' : 'Google') + (x.all ? ' unknown' : ' unknown for ' + pl(x.n, 'site', 'sites'))).join(', '),
        ix_bing_change: (p, h) => (p.pct > 0 ? '+' : '−') + Math.abs(p.pct) + '% vs ' + (p.exact ? '28 days ago' : h.day(p.since)),
        tab_aria: '{name}, {n}',
        tot_sites: 'Sites',
        tot_combined: 'Combined',
        tot_only: (p) => p.only === 'google' ? 'Google only' : 'Bing only',
        tot_connected: '{n} connected',
        tot_ix_google: (p) => p.indexed + ' of ' + p.total + ' URLs',
        tot_ix_none: 'No index count',
        chg_sites_partial: 'some sites lack a full previous period, so the total is not compared',
        ix_drop_short: (p, h) => p.pct + '% fewer than on ' + h.day(p.since),

        filter_label: 'Filter',
        filter_ph_queries: 'Filter queries',
        filter_ph_pages: 'Filter page URLs',
        filter_ph_urls: 'Filter URLs',
        filter_count: (p) => p.shown + ' of ' + pl(p.total, 'row', 'rows') + (p.shown === 1 ? ' matches' : ' match'),
        filter_count_truncated: (p) => p.shown + ' of the first ' + pl(p.loaded, 'loaded row', 'loaded rows') + (p.shown === 1 ? ' matches' : ' match') + ' (' + p.total + ' in total)',
        filter_none: 'No matching rows',
        donut_other: (p) => pl(p.n, 'other', 'others'),
        donut_total_imp: 'impressions',
        donut_total_top: 'top {n} total',
        geo_list_note: 'Google, share of impressions. The ring is only a sketch; the numbers in the list are exact',

        ss_ok: 'OK',
        ss_no_key: 'no key',
        ss_error: 'fetch failed',
        ss_no_data: 'no data',
        ss_zero: '0 impressions',
        ss_off: 'not connected',

        metric_clicks: 'Clicks',
        metric_impressions: 'Impressions',
        metric_ctr: 'CTR',
        metric_position: 'Avg. position',
        position_note: 'Bing daily data has no position',
        val: (p, h) => h.fmt(p.field, p.value),
        cell_not_connected: 'Not connected',
        cell_no_key: 'No key',
        cell_fetch_failed: 'Fetch failed',
        cell_no_imp: 'No impressions',
        cell_no_pos: 'No position',
        cell_no_data: 'No data',
        cell_range_empty: 'No data in range',

        chg_pct: (p) => (p.pct > 0 ? '+' : '') + p.pct + '%',
        chg_pos: (p) => (p.delta > 0 ? 'up ' : 'down ') + Math.abs(p.delta).toFixed(1),
        chg_flat: 'unchanged',
        chg_new: 'New',
        chg_prev_none: 'no data in previous period',
        chg_prev_zero_imp: 'previous period had 0 impressions, nothing to compare',
        chg_prev_partial: (p) => 'previous period has only ' + pl(p.days, 'day', 'days') + ' of data',
        chg_cur_partial: (p) => 'this period has only ' + pl(p.days, 'day', 'days') + ' of data',
        chg_title_new: 'Previous period was 0, now above 0',
        chg_title_pct: (p) => Math.abs(p.pct) + '% ' + (p.pct > 0 ? 'more' : 'less') + ' than the previous period',
        chg_title_pos: (p) => 'Position ' + (p.delta > 0 ? 'up ' : 'down ') + Math.abs(p.delta).toFixed(1),
        chg_title_na: (p, h) => 'No comparison: ' + h.msg(p.change),
        na_summary: (p, h) => pl(p.total, 'number has', 'numbers have') + ' no comparison (' + p.parts.map(x => h.msg(x.change) + ': ' + x.count).join(', ') + '). Hover a number for the reason.',

        st_off: (p, h) => h.src(p.src) + ': not connected (this account has no such site)' + (p.hasOld ? ', showing data stored earlier' : ''),
        st_error: (p, h) => h.src(p.src) + (p.noKey ? ' key not set up: ' : ' fetch failed: ') + (p.error ? h.msg(p.error) : 'unknown reason')
            + (p.lastSuccess ? '. Showing data fetched on ' + h.day(p.lastSuccess) + (p.through ? ' (through ' + h.day(p.through) + ')' : '') : '. Never fetched successfully, no data'),
        st_empty: (p, h) => h.src(p.src) + ': connected, but no data yet' + (p.index ? ', ' + h.msg(p.index) : ''),
        st_zero: (p, h) => h.src(p.src) + ': connected, 0 impressions in this period' + (p.index ? ', ' + h.msg(p.index) : '') + '. ' + cap(h.t('lag', p)),
        st_nodata: (p, h) => h.src(p.src) + ': connected, no data in this period yet. ' + cap(h.t('lag', p)),
        st_ok: (p, h) => h.src(p.src) + ': OK, ' + h.t('lag', p),
        lag: (p, h) => 'data confirmed through ' + h.day(p.through) + (p.lag != null && p.lag >= 0 ? ' (' + pl(p.lag, 'day', 'days') + ' behind today)' : ''),
        ix_note_google: (p) => 'Google has indexed ' + p.indexed + ' of ' + p.total + (p.indexed === 0 ? ', may not be indexed yet' : ''),
        ix_note_bing: (p) => 'Bing has indexed ' + pl(p.n, 'page', 'pages') + (p.n === 0 ? ', may not be indexed yet' : ''),

        back: 'Back to overview',
        // 两段之间跨年（这一段在 1 月、上一段在去年 12 月）时两段都带年份，不然读不出上一段是哪年
        range_line: (p, h) => {
            let y = !!p.prevFrom && String(p.prevFrom).slice(0, 4) !== String(p.to).slice(0, 4);
            return 'Range ' + h.span(p.from, p.to, y) + ' (ends on the later of the two latest confirmed days)' + (p.prevFrom ? ', compared with ' + h.span(p.prevFrom, p.prevTo, y) : '');
        },
        range_none: 'Neither source has any data yet',
        range_short: (p, h) => h.span(p.from, p.to),
        no_data_yet: 'No data yet',
        this_period: 'This period',
        total_line: (p) => 'Both combined' + (p.only === 'google' ? ' (Google only)' : p.only === 'bing' ? ' (Bing only)' : '') + ': ' + p.clicks + ' clicks, ' + p.impressions + ' impressions. The two count differently, treat as a rough guide',
        status_title: 'Status',

        chart_clicks: 'Daily clicks',
        chart_impressions: 'Daily impressions',
        chart_no_dates: 'No dates in this range',
        tip_no_data: 'No data',
        tip_not_connected: 'Not connected',
        tip_fetch_failed: 'Fetch failed',
        chart_aria: '{site} {title}',

        index_title: 'Indexing',
        bing_total_only: 'Bing only reports a total page count, not which pages',
        see_urls: 'See each URL',
        bing_ix_trend: 'Bing indexed pages trend',
        ix_unknown: 'Unknown',
        ix_sum_google: (p) => 'Google indexed ' + p.indexed + ' of ' + p.total + (p.checked < p.total ? ' (' + p.checked + ' checked)' : ''),
        ix_sum_bing: (p) => 'Bing indexed ' + pl(p.n, 'page', 'pages'),
        ix_sum_bing_unknown: 'Bing index count unknown',
        ix_summary: (p, h) => (p.items || []).map(h.msg).join(', '),
        ix_none: 'No indexing data yet',
        index_method: (p, h) => 'Google is checked URL by URL: unchecked URLs and ones that failed last time are checked now; not indexed ones again the next day, indexed ones after 7 days. Bing indexed pages come from Bing crawl stats' + (p.date ? ' (' + h.day(p.date) + ')' : '') + '.',
        ixn_sitemap_failed: (p) => 'Could not fetch the sitemap this time' + (p.hasPrev ? ', showing the previous URL list' : ''),
        ixn_sitemap_partial: 'Some sitemaps could not be fetched this time, their previous URLs are kept',
        ixn_sitemap_guess: 'No sitemap submitted in Google, using /sitemap.xml',
        ixn_bing_crawl_failed: 'Could not get Bing crawl stats this time, the indexed count is from last time',
        ix_indexed: 'Indexed',
        ix_not_indexed: 'Not indexed',
        ix_error: 'Not checked this time',
        ix_unchecked: 'Not checked yet',
        ix_stale_note: 'Check failed this time, showing the previous result',
        ix_checked_at: 'Checked {at}',
        ix_failed: (p, h) => 'Check failed this time: ' + h.msg(p.error),
        ix_no_urls: 'No URLs in the sitemap yet',

        tab_top: 'Top queries and pages',
        tab_new: 'New queries',
        tab_geo: 'Countries and devices',
        tab_index: 'Indexing',
        sub_group: 'Queries or pages',
        sub_queries: 'Queries',
        sub_pages: 'Pages',
        note_follows_range: 'Follows the date range above',
        note_hidden_queries: 'Google hides some queries, so they add up to less than total clicks',
        note_truncated: '{count} in total, the first {shown} are included in the page',
        empty_not_connected: 'Not connected',
        empty_failed: 'Fetch failed, no data',
        empty_range: 'No data in this range',
        bing_report_title: 'Latest Bing report',
        bing_report_title_dated: (p, h) => 'Bing report (' + h.day(p.date) + ')',
        bing_report_note: (p, h) => 'Dated ' + h.day(p.date) + '. Bing updates it weekly and does not say which days it covers, so it does not follow the date range above',
        bing_report_note_none: 'Does not follow the date range above',
        bing_pick: 'Report date',
        bing_empty_title: 'Bing has not sent a report yet',
        bing_empty_body: 'Bing updates its query and page reports weekly. None has arrived for this site yet; the latest one will show here once it does.',
        th_query: 'Query',
        th_page: 'Page',
        th_country: 'Country',
        th_device: 'Device',
        th_clicks: 'Clicks',
        th_impressions: 'Impr.',
        th_ctr: 'CTR',
        th_position: 'Pos.',
        th_url: 'URL',
        th_google: 'Google',
        th_google_crawl: 'Google last crawl',
        more_all: 'Show all ({n})',
        more_truncated: 'Show first {shown} ({total} in total)',
        more_collapse: 'Show less',
        new_title: 'New queries',
        new_note: 'Google: queries with impressions in this period and none in the previous one, by impressions, up to 20',
        new_all_range: 'No comparison for "All", so no new queries',
        new_prev_incomplete: 'The previous period is not fully covered, cannot compare',
        new_empty: 'No new queries in this period',
        countries_title: 'Countries',
        countries_note: (p) => 'Google, by impressions, ' + pl(p.count, 'country', 'countries'),
        devices_title: 'Devices',
        devices_note: 'Google, by clicks',
        dev_desktop: 'Desktop',
        dev_mobile: 'Mobile',
        dev_tablet: 'Tablet',
        country_unknown: 'Unknown region',

        // ---------- Layout after the reference design ----------
        product_name: 'GSC Bing Dashboard',
        updated_at: 'Updated: {time}',
        refresh_aria: 'How to update the data',
        update_btn: 'Update data',
        refresh_pre: 'A scheduled job fetches the data; this page cannot refresh it. To update now, run ',
        refresh_post: ' in a terminal, then reload this page.',
        close: 'Close',
        name_google: 'Google',
        name_bing: 'Bing',
        attn_n: '({n})',
        attn_see_all: 'View all',
        attn_collapse: 'Show less',
        attn_all_sites: 'All sites',
        ad_line: (p, h) => h.msg(p.detail) + '. ' + h.msg(p.tip),
        ah_no_key: (p, h) => h.src(p.src) + ' key not set up',
        ad_no_key: (p, h) => pl(p.count, 'site has', 'sites have') + ' no ' + h.src(p.src) + ' data',
        ah_fetch_failed: 'Data fetch failed',
        ad_fetch_failed: (p, h) => 'The last fetch from ' + h.src(p.src) + ' failed' + (p.hasOld ? ', so the page shows older data' : ''),
        ah_zero: (p) => (p.src === 'bing' ? 'Bing' : 'Google') + ': 0 search impressions',
        ad_zero: (p, h) => 'No impressions on ' + h.src(p.src) + ' in the last 28 days' + (p.index ? ', ' + h.msg(p.index) : ''),
        ah_nodata: (p, h) => 'No ' + h.src(p.src) + ' data yet',
        ad_nodata: (p, h) => h.src(p.src) + ' is connected but has no data for the last 28 days yet',
        ah_google_ix_zero: 'Not indexed yet',
        ad_google_ix_zero: (p) => 'Google has no indexed pages for this site (' + pl(p.total, 'URL', 'URLs') + ' in the sitemap)',
        ah_bing_ix_zero: 'Not indexed yet',
        ad_bing_ix_zero: 'Bing has indexed 0 pages of this site',
        ah_bing_ix_drop: 'Indexed pages dropped',
        ad_bing_ix_drop: (p, h) => 'Bing indexed pages fell from ' + h.num(p.from) + ' to ' + h.num(p.to) + ' (−' + p.pct + '% vs ' + h.day(p.since) + ')' + (p.asOf ? ', based on index data from ' + h.day(p.asOf) : ''),
        ah_lagging: 'Data is lagging',
        ad_lagging: (p, h) => h.src(p.src) + ' data only confirmed through ' + h.day(p.through) + ', ' + pl(p.lag, 'day', 'days') + ' behind today',
        ah_sitemap_failed: 'Sitemap fetch failed',
        ad_sitemap_failed: (p, h) => (p.old ? 'Could not fetch the sitemap at the last check' + (p.at ? ' (' + h.day(p.at) + ')' : '') : 'Could not fetch the sitemap this time') + (p.hasPrev ? ', indexing uses an earlier URL list' : ''),
        ah_inspect_failed: 'URL check failed',
        ad_inspect_failed: (p, h) => p.old ? 'Google URL inspection failed for every URL at the last check' + (p.at ? ' (' + h.day(p.at) + ')' : '') : 'Google URL inspection failed for every URL this time',
        pill_healthy: 'Indexed normally',
        vs_prev: 'vs previous',
        tot_index_tip: 'Google indexed URLs + Bing indexed pages; a page indexed by both counts twice',
        tot_part: (p, h) => h.src(p.src) + ' ' + p.text,
        chg_pp: (p) => (p.pp > 0 ? '+' : '−') + Math.abs(p.pp).toFixed(2) + ' pts',
        chg_title_pp: (p) => 'Click rate ' + (p.pp > 0 ? 'up ' : 'down ') + Math.abs(p.pp).toFixed(2) + ' percentage points on the previous period',
        chg_ix_history: 'No index record from {days} days ago yet, nothing to compare',
        ix_pages: 'Indexed pages',
        ix_pages_none: 'Google index count unknown',
        tile_chart: (p) => 'Impressions, ' + (p.days === 90 ? 'last 3 months' : p.days ? 'last ' + p.days + ' days' : 'all dates') + ' (Google / Bing)',
        ext_open: 'Open {site} in a new tab',
        mt_clicks: 'Total clicks',
        mt_impressions: 'Total impressions',
        mt_ctr: 'Click rate (CTR)',
        mt_parts: (p, h) => (p.items || []).map(h.msg).join('; '),
        main_chart: 'Impressions and clicks over time',
        chart_field_group: 'Show on chart',
        chart_show_impressions: 'Impressions',
        chart_show_clicks: 'Clicks',
        top_queries: 'Top queries',
        top_n: '(Top {n})',
        new_queries: 'New queries',
        recent_days: (p) => '(' + (p.days === 90 ? 'last 3 months' : p.days ? 'last ' + p.days + ' days' : 'all dates') + ')',
        see_all: 'View all',
        countries_card: 'Countries and regions',
        countries_basis: '(by impressions)',
        devices_card: 'Devices',
        devices_basis: '(by clicks)',
        donut_total_clicks: 'clicks',
        donut_other_plain: 'Other',
        pages_title: 'Pages',
        pages_count: (p) => '(' + pl(p.n, 'page', 'pages') + ')',
        pages_ph: 'Search URL or page title…',
        pages_note_perf: 'Clicks and impressions come from Google (following the chosen date range); index status and page titles come from the URLs in the sitemap',
        th_page_url: 'Page URL',
        th_page_title: 'Page title',
        th_ix_status: 'Index status',
        th_ctr_short: 'CTR',
        tab_overview: 'Overview',
        tab_keywords: 'Keywords',
        tab_pages: 'Pages',
        tab_countries: 'Countries',
        tab_devices: 'Devices',
        tabs_label: 'Data for this site',
        rangep_7: 'Last 7 days',
        rangep_28: 'Last 28 days',
        rangep_90: 'Last 3 months',
        rangep_all: 'All dates',
        kw_google: 'Google queries',
        pages_bing: 'Bing top pages',
        no_queries: 'No queries in this period',
        no_devices: 'No clicks in this period',
        no_countries: 'No impressions in this period',

        step_google_token: 'Google token exchange',
        step_google_sites: 'Google site list',
        step_google_query: (p) => 'Google ' + ({ date: 'daily totals', 'date+query': 'queries', 'date+page': 'pages', 'date+country': 'countries', 'date+device': 'devices' }[p.dim] || p.dim) + ' query',
        step_google_sitemaps: 'Google sitemap list',
        step_google_inspect: 'Google URL inspection',
        step_bing_sites: 'Bing site list',
        step_bing_daily: 'Bing daily traffic',
        step_bing_queries: 'Bing query stats',
        step_bing_pages: 'Bing page stats',
        step_bing_crawl: 'Bing crawl stats',
        step_sitemap: 'Fetching sitemap {url}',
        step_home: 'Fetching home page {url}',
        step_favicon: 'Fetching site icon {url}',
        step_page_title: 'Fetching page title {url}',
        step_request: 'Request',
        err_timeout: '{step} failed: timed out (no response in 30 s)',
        err_timeout_s: '{step} failed: timed out (no response in {s} s)',
        err_network: '{step} failed: network error: {detail}',
        err_http: (p, h) => h.msg(p.step) + ' failed: HTTP ' + p.status + (p.detail ? ': ' + p.detail : ''),
        err_not_json: '{step} failed: the response is not JSON: {detail}',
        err_api: '{step} failed: {detail}',
        err_bad_format: '{step} failed: unexpected response (no d array)',
        err_bad_dates: (p, h) => h.msg(p.step) + ' failed: ' + p.bad + ' of ' + p.total + ' rows from ' + p.method + ' have an unreadable date (' + p.sample + '), nothing written this time',
        err_no_field: '{step} failed: no {field} in the response',
        err_too_many_rows: '{step} returned more than {limit} rows, stopped paging',
        err_key_sign: 'The private_key in the Google key file cannot sign (the file may be damaged or not a service account key)',
        err_sitemap_format: 'Unrecognized sitemap format (neither urlset nor sitemapindex)',
        err_sitemap_none: 'No sitemap URL',
        err_blocked_url: '{step} failed: only http/https on ports 80 and 443 are fetched, skipped ({url})',
        err_blocked_addr: '{step} failed: {host} points to a local, private or reserved address ({addr}), not connecting',
        err_redirect_many: '{step} failed: more than {n} redirects',
        err_too_large: '{step} failed: larger than {mb} MB, stopped reading, counted as not fetched',
        err_redirect_offsite: '{step} failed: redirected to another site ({url}), not followed',
        err_not_html: '{step}: the response is not a web page ({type}), recorded as no title, will retry next time',
        meta_budget: 'The request or time budget for this run ran out; the rest will be fetched next time',
        hint_google_403: ' (most likely the service account email has not been added as a user of this property, see README)',
        hint_bing_403: ' (most likely a wrong API key, or this site is not in the account)',
        bing_unverified: 'This site is not verified in Bing Webmaster Tools yet; data comes after verification',
        google_key_missing: 'Google key file {path} not found. Run node setup.mjs in a terminal to set it up (README describes the manual way)',
        google_key_bad_json: 'Google key file {path} is not valid JSON',
        google_key_fields: 'The Google key file has no client_email or private_key; make sure it is a service account JSON key',
        bing_key_missing: 'Bing key file {path} not found. Run node setup.mjs in a terminal to set it up (README describes the manual way)',
        bing_key_empty: 'Bing key file {path} is empty',
        bing_key_format: 'The Bing key file should hold only one line with the API key; it has spaces or several lines',
        url_throttled: 'Throttled, not checked this time: {cause}',
        inspect_stopped: (p) => 'Google URL inspection was throttled (quota used up) and stopped after ' + pl(p.used, 'URL', 'URLs') + '; the rest will be checked next time',
        inspect_all_failed: 'Google URL inspection failed for every URL this time',
        sitemap_nested_index: 'Child sitemap {url} is itself an index; only one level is expanded, skipped'
    };

    // ---------- 终端（fetch.mjs 的日志、setup.mjs）：只在终端里用，页面不用 ----------
    // 语言跟 LANG / LC_ALL（zh 开头用中文，否则英文），--lang zh|en 可以覆盖，见 lib/cli.mjs
    let SC_ROLE = '“受限”';
    let zhCli = {
        log_start: '开始拉取',
        log_board_only: '已用本地数据重新生成 data/board-data.js，共 {count} 个站',
        log_inspections: '逐网址查询：谷歌网址检查 {count} 次',
        log_end: (p) => '结束：' + p.sites + ' 个站，' + p.ok + ' 项成功' + (p.failed ? '，有失败项（看上面，或页面上站点的状态胶囊）' : ''),
        log_fatal: '出错了：{text}',
        log_site_ok: (p, h) => h.src(p.src) + ' ' + p.site + '：完成，' + p.days + ' 天有数据',
        log_site_fail: (p, h) => h.src(p.src) + ' ' + p.site + '：失败，' + h.msg(p.error),
        log_account: (p, h) => h.src(p.src) + '：' + h.msg(p.error),
        log_index: (p) => '收录 ' + p.site + '：sitemap ' + p.urls + ' 个网址，谷歌查了 ' + p.checked + ' 个' + (p.problems.length ? '；问题：' + p.problems.join('；') : ''),
        log_index_crash: '收录 {site}：出错，{text}',
        log_meta: (p) => '首页和页面标题 ' + p.site + '：' + (p.home === 'ok' ? '首页已更新' : p.home === 'failed' ? '首页没抓到' : p.home === 'deferred' ? '首页这次没轮到（下次继续）' : '首页今天抓过') + '，抓到 ' + p.titles + ' 个页面标题' + (p.failed ? '，' + p.failed + ' 个没抓到（下次再试）' : ''),
        log_meta_crash: '首页和页面标题 {site}：出错，{text}（不影响搜索数据）',
        log_meta_budget: '首页、图标和页面标题：这次没抓完，下次继续',
        log_problem_sitemap: (p, h) => 'sitemap：' + h.msg(p.error),
        log_problem_sitemap_part: (p, h) => 'sitemap 有几份没抓到（上次的网址照留）：' + p.items.map(h.msg).join('；'),
        log_demo_exists: 'data/store.json 已存在，里面是真数据，不生成演示数据。',
        log_demo_done: '已写入演示数据 data/board-data.js（假数据）。跑一次真的 node fetch.mjs 就会被替换。',

        setup_title: '搜索数据看板 设置',
        setup_intro: '一共 6 步：配置目录、谷歌密钥、Bing 密钥、测连通、第一次拉取、定时拉取。直接回车就是方括号里大写的那个选择。',
        setup_step: '[{n}/6] {name}',
        setup_step_dir: '配置目录',
        setup_step_google: '谷歌 Search Console',
        setup_step_bing: 'Bing 站长工具',
        setup_step_check: '测连通',
        setup_step_fetch: '第一次拉取',
        setup_step_schedule: '定时拉取',
        setup_dir_ready: '密钥放在 {dir}{mode}',
        setup_mode_700: '（权限 700，只有你自己能读）',
        setup_mode_600: '（权限 600）',
        setup_mode_win: '（Windows 上不改权限，能不能被别人读取决于你用户目录本身的权限）',
        setup_google_help: '谷歌要一个服务账号的 JSON 密钥：\n'
            + '  1. 打开 https://console.cloud.google.com/ ，选一个项目（没有就新建）。\n'
            + '  2. “API 和服务 → 库”里搜 Google Search Console API，点“启用”。\n'
            + '  3. “IAM 和管理 → 服务账号”新建一个服务账号，不用给任何角色。\n'
            + '  4. 进这个服务账号的“密钥”页，添加密钥，类型选 JSON，下载下来。\n'
            + '  5. 把下载的文件路径填在下面（可以直接把文件拖进终端）。',
        setup_google_exists: '已经有谷歌密钥（服务账号 {email}）。要换一个吗？[y/N] ',
        setup_google_exists_bad: '已经有谷歌密钥文件 {file}，但它不是有效的服务账号密钥。要换一个吗？[Y/n] ',
        setup_google_ask: '服务账号 JSON 文件的路径（直接回车跳过）：',
        setup_bad_path: '找不到这个文件：{path}',
        setup_bad_json: '这个文件不是 JSON：{path}',
        setup_bad_sa: '这不是服务账号密钥（缺 client_email 或 private_key）。要在“服务账号 → 密钥”里下载 JSON 类型的密钥。',
        setup_saved: '已存为 {file}{mode}',
        setup_google_share: (p) => '重要：把下面这个服务账号邮箱加到每个站的 Search Console 用户里，不加看不到数据：\n\n    ' + p.email
            + '\n\n  Search Console → 设置 → 用户和权限 → 添加用户，权限选' + SC_ROLE + '就够。只有站点的“所有者”才能添加用户。',
        setup_skipped: '跳过。',
        setup_kept: '保留原来的。',
        setup_bing_help: 'Bing 要一个 API Key：打开 https://www.bing.com/webmasters ，右上角齿轮“设置” → API 访问 → API 密钥，生成一个复制下来。',
        setup_bing_exists: '已经有 Bing 密钥。要换一个吗？[y/N] ',
        setup_bing_ask: 'Bing API Key（输入时不显示，直接回车跳过）：',
        setup_bing_bad: 'Key 里不能有空格或换行，再贴一次。',
        setup_bing_odd: (p) => '这个 Key 看起来不像 Bing API Key（Bing 的 Key 是 32 位十六进制，只有 0-9 和 a-f；这个是 ' + p.len + ' 个字符' + (p.hex ? '' : '，还有别的字符') + '），确认是否复制完整。',
        setup_bing_odd_ask: '仍然保存这个 Key 吗？[y/N] ',
        setup_check_none: '两家都没配密钥，没什么可测的。',
        setup_fetch_ask: '现在拉一次数据吗？第一次会往回拉 16 个月，要几十秒到几分钟。[Y/n] ',
        setup_fetch_nothing: '两家都没连通，先不拉。按上面的提示处理好后再跑 node setup.mjs。',
        setup_fetch_ok: '拉取完成。',
        setup_fetch_partial: '拉取完成，但有一部分失败（看上面的日志，页面上站点的状态胶囊也会写原因）。',
        setup_fetch_failed: '拉取没跑成（退出码 {code}），看上面的报错。',
        setup_open: (p) => '用浏览器打开这个文件看数据：\n    ' + p.file + '\n    ' + p.url,
        setup_open_later: (p) => '以后随时可以跑 node fetch.mjs 拉数据，然后用浏览器打开：\n    ' + p.file,
        setup_sched_ask: '装定时拉取吗？每天 09:30 和 15:30 各跑一次。[Y/n] ',
        setup_sched_none_ok: '上面一家都没连通，现在装定时也只会每次都失败，默认不装。',
        setup_sched_ask_no: '还是要装定时拉取吗？每天 09:30 和 15:30 各跑一次。[y/N] ',
        setup_sched_bad_path: '路径里有换行符，定时任务的配置会被拆坏，没有装：{path}。把它挪到不带换行的路径再试。',
        setup_sched_tr_long: (p) => '计划任务要跑的文件路径太长（' + p.len + ' 个字符，schtasks 最多 ' + p.max + ' 个），没有装：' + p.file + '。把 LOCALAPPDATA 换到短一点的路径再试。',
        setup_state_now: '现在的实际状态：',
        setup_state_untouched: '原来的定时任务没动。',
        setup_state_restored: '已经换回原来的定时任务，它照旧在跑。',
        setup_state_restore_failed: (p, h) => '想换回原来的定时任务也没成功：' + h.msg(p.detail),
        setup_state_restored_file: '原来的配置文件已经放回去了。它之前就没有加载，现在也没加载。',
        setup_state_remove_failed: (p, h) => '想把这次写的配置拿掉也没成功：' + h.msg(p.detail),
        setup_state_old_running: '原来的定时任务还在加载着，停不下来，所以没换新配置，原来的配置文件也没动。',
        setup_state_ld_on: '定时任务现在是加载着的。',
        setup_state_ld_off: '定时任务现在没有加载（不会按时跑）。',
        setup_state_ld_unknown: (p, h) => '查不到定时任务现在是什么状态：' + h.msg(p.detail),
        setup_state_ld_stopped: '这次已经把原来的定时任务停掉了。',
        setup_state_plist_missing: '配置文件 {file}：不在',
        setup_state_plist_unknown: '配置文件 {file}：在，但读不出来',
        setup_state_plist_same: '配置文件 {file}：在（和原来的一样）',
        setup_state_plist_new: '配置文件 {file}：在，是这次生成的新配置',
        setup_state_plist_old: '配置文件 {file}：在，是原来的配置',
        setup_state_plist_other: '配置文件 {file}：在，但内容既不是原来的也不是这次的',
        setup_state_plist_tmp: '这次生成的新配置还在 {file}',
        setup_state_plist_bak: '原来的配置备份在 {file}',
        setup_state_plist_bak_older: '以前安装失败时留下的备份：{file}',
        setup_state_cleanup_failed: '{file} 没删掉（{text}），可以手动删',
        setup_state_not_installed: '这次写的配置已经拿掉，定时任务没有装。',
        setup_state_still_loaded: '定时任务还在，配置文件没删。',
        setup_state_task_on: '计划任务 {name}：在',
        setup_state_task_off: '计划任务 {name}：不在',
        setup_state_task_unknown: (p, h) => '计划任务查不到状态：' + h.msg(p.detail),
        setup_state_file_on: '{file}：在',
        setup_state_file_off: '{file}：不在',
        setup_state_file_unknown: '{file}：查不到在不在',
        setup_state_file_kept: '{file} 没删。',
        setup_fix_title: '怎么修：',
        setup_fix_retry: '处理好上面的问题后重装：',
        setup_fix_remove: '或者全部卸掉：',
        setup_fix_load_old: '手动加载原来的定时任务：',
        setup_fix_check_state: '先看看定时任务现在的状态：',
        setup_fix_stop_first: '先手动停掉原来的定时任务：',
        setup_fix_rm_file: '手动删掉配置文件：',
        setup_note_run_now: '马上跑一次：',
        setup_note_log: '看日志：',
        setup_note_by_hand: '不用 setup，手动卸：',
        setup_note_cron_edit: '或者手动打开 crontab，删掉行尾是 “' + '# search-board (node setup.mjs)' + '” 的两行：',
        setup_sched_done: '定时拉取装好了（{kind}）。',
        setup_sched_fail: '定时拉取没装上：{detail}',
        setup_sched_unsupported: '这个系统（{platform}）不能自动装定时，用系统自己的计划任务每天跑一次 node fetch.mjs 就行。',
        setup_sched_logs: '日志在 {dir}',
        setup_sched_node: '定时任务用的 node 是 {node}。以后 Node 换了安装位置，重跑一次 node setup.mjs。',
        setup_sched_verify: '怎么确认装好了：',
        setup_sched_remove: '怎么卸载：',
        setup_unsched_done: '定时拉取已卸载（{kind}），密钥和数据没动。',
        setup_unsched_none: '没找到 setup 装的定时任务，不用卸。',
        setup_unsched_fail: '卸载没成功：{detail}',
        setup_done: '设置完了。以后想重新测连通：node setup.mjs --check',
        setup_done_none_ok: '还没有连通任何一家。按上面的提示修好后，再跑一次 node setup.mjs。',
        setup_done_sched_failed: '密钥和连通没问题，但定时拉取没装上。按上面的提示处理后，再跑一次 node setup.mjs。',
        setup_bad_arg: '不认识的参数：{arg}',
        setup_arg_no_value: '{name} 不带值，写成 {name} 就行（现在是 {arg}）',
        setup_args_exclusive: '--check 和 --uninstall-schedule 不能一起用，一次只做一件事。',
        setup_usage: '用法：node setup.mjs [--check] [--uninstall-schedule] [--lang zh|en]\n'
            + '  不带参数    一问一答，配密钥、测连通、第一次拉取、装定时\n'
            + '  --check     只测连通，不问问题。配了密钥的都通退出码 0；有不通的、或一家都没配，退出码 1\n'
            + '  --uninstall-schedule  只卸载定时任务，不动密钥和数据',
        setup_cmd_failed: '{cmd} 退出码 {exit}：{text}',
        setup_file_failed: (p) => ({ write: '写入', backup: '备份', rename: '改名', unlink: '删除', mkdir: '建目录' }[p.op] || p.op) + ' ' + p.file + ' 没成功：' + p.text,
        setup_sched_query_unparsed: (p) => 'schtasks /Query 的输出认不出来，没法判断任务在不在' + (p.sample ? '（第一行：' + p.sample + '）' : ''),
        setup_eof: '没有输入了，后面的步骤都按跳过处理。',

        check_ok: (p, h) => h.src(p.src) + '：连通，看得到 ' + p.sites.length + ' 个站：' + p.sites.join('，'),
        check_unverified: '（未验证）',
        check_no_key: (p, h) => h.src(p.src) + '：没配密钥，跳过',
        check_key_problem: (p, h) => h.src(p.src) + '：' + h.msg(p.reason),
        check_google_no_sites: (p) => '谷歌：连上了，但服务账号还没加进任何站的 Search Console 用户里' + (p.detail ? '（' + p.detail + '）' : '') + '。把\n    ' + p.email
            + '\n  加进去（Search Console → 设置 → 用户和权限 → 添加用户，' + SC_ROLE + '就够），过几分钟再跑 node setup.mjs --check。',
        check_google_api_off: '谷歌：这个 Cloud 项目还没启用 Search Console API。去这里启用，等一两分钟再试：\n    {url}',
        check_google_bad_private_key: '谷歌：密钥文件里的私钥无效，本机就签不了名（{detail}）。重新下载一份 JSON 密钥，再跑 node setup.mjs。',
        check_google_token_rejected: '谷歌：换访问令牌时被拒绝了（{detail}）。可能的原因：\n'
            + '    这把密钥已经在 Cloud Console 里删掉或停用了（重新下载一份 JSON 密钥）；\n'
            + '    本机时钟不准，差几分钟就会被拒（打开系统设置里的自动校时）；\n'
            + '    密钥文件被改过。\n'
            + '  处理后再跑 node setup.mjs。',
        check_google_quota: '谷歌：配额用完或被限流了（{detail}），不是权限问题。过一会儿再跑 node setup.mjs --check。',
        check_google_forbidden: (p) => '谷歌：被拒绝访问（403），看不出具体原因。可能是：\n'
            + '    服务账号还没加进站点的 Search Console 用户里（把 ' + p.email + ' 加进去）；\n'
            + '    这个 Cloud 项目没启用 Search Console API；\n'
            + '    配额用完或被限流。\n'
            + '  谷歌的原文：' + p.detail,
        check_bing_bad_key: 'Bing：Key 不对（{detail}）。去 Bing 站长工具 设置 → API 访问 重新生成一个，再跑 node setup.mjs。',
        check_bing_no_sites: 'Bing：Key 是对的，但这个账号下没有站。先在 Bing 站长工具里添加并验证站点。',
        check_network: (p, h) => h.src(p.src) + '：网络不通，连不上对方（' + h.msg(p.error) + '）。检查网络或代理后再试。',
        check_other: (p, h) => h.src(p.src) + '：没连通：' + h.msg(p.error),
        check_all_ok: '两家都通。',
        check_configured_ok: (p, h) => '配了密钥的' + h.src(p.src) + '是通的（另一家没配，不算失败）。',
        check_none_configured: '一家都没配密钥（{dir} 里没有密钥文件）。先跑 node setup.mjs 配好。',
        check_some_failed: '有一家没通。按上面的提示处理后，跑 node setup.mjs --check 再查一次。'
    };
    let enCli = {
        log_start: 'Fetch started',
        log_board_only: (p) => 'Rebuilt data/board-data.js from local data, ' + pl(p.count, 'site', 'sites'),
        log_inspections: (p) => 'Per-URL checks: ' + pl(p.count, 'Google URL inspection', 'Google URL inspections'),
        log_end: (p) => 'Done: ' + pl(p.sites, 'site', 'sites') + ', ' + p.ok + ' succeeded' + (p.failed ? ', some failed (see above, or the site status pills on the page)' : ''),
        log_fatal: 'Error: {text}',
        log_site_ok: (p, h) => h.src(p.src) + ' ' + p.site + ': done, ' + pl(p.days, 'day', 'days') + ' with data',
        log_site_fail: (p, h) => h.src(p.src) + ' ' + p.site + ': failed, ' + h.msg(p.error),
        log_account: (p, h) => h.src(p.src) + ': ' + h.msg(p.error),
        log_index: (p) => 'Indexing ' + p.site + ': sitemap has ' + pl(p.urls, 'URL', 'URLs') + ', Google checked ' + p.checked + (p.problems.length ? '; problems: ' + p.problems.join('; ') : ''),
        log_index_crash: 'Indexing {site}: error, {text}',
        log_meta: (p) => 'Home page and titles ' + p.site + ': ' + (p.home === 'ok' ? 'home page updated' : p.home === 'failed' ? 'home page fetch failed' : p.home === 'deferred' ? 'home page not reached this time (next run)' : 'home page already fetched today') + ', ' + pl(p.titles, 'page title', 'page titles') + ' fetched' + (p.failed ? ', ' + p.failed + ' failed (will retry next time)' : ''),
        log_meta_crash: 'Home page and titles {site}: error, {text} (search data not affected)',
        log_meta_budget: 'Home pages, icons and page titles: not all fetched this time, will continue next run',
        log_problem_sitemap: (p, h) => 'sitemap: ' + h.msg(p.error),
        log_problem_sitemap_part: (p, h) => 'some sitemaps could not be fetched (their previous URLs are kept): ' + p.items.map(h.msg).join('; '),
        log_demo_exists: 'data/store.json already exists and holds real data, so no demo data was written.',
        log_demo_done: 'Wrote demo data to data/board-data.js (fake data). Running the real node fetch.mjs once replaces it.',

        setup_title: 'GSC Bing Dashboard setup',
        setup_intro: 'Six steps: config folder, Google key, Bing key, connection test, first fetch, schedule. Press Enter to take the capitalised choice in brackets.',
        setup_step: '[{n}/6] {name}',
        setup_step_dir: 'Config folder',
        setup_step_google: 'Google Search Console',
        setup_step_bing: 'Bing Webmaster Tools',
        setup_step_check: 'Connection test',
        setup_step_fetch: 'First fetch',
        setup_step_schedule: 'Scheduled fetch',
        setup_dir_ready: 'Keys are kept in {dir}{mode}',
        setup_mode_700: ' (mode 700, only you can read it)',
        setup_mode_600: ' (mode 600)',
        setup_mode_win: ' (permissions are not changed on Windows; whether others can read it depends on the permissions of your user folder)',
        setup_google_help: 'Google needs a service account JSON key:\n'
            + '  1. Open https://console.cloud.google.com/ and pick a project (create one if you have none).\n'
            + '  2. In "APIs & Services > Library", search for Google Search Console API and click Enable.\n'
            + '  3. In "IAM & Admin > Service Accounts", create a service account. It needs no roles.\n'
            + '  4. Open that service account\'s "Keys" tab, add a key of type JSON and download it.\n'
            + '  5. Enter the path of the downloaded file below (you can drag the file into the terminal).',
        setup_google_exists: 'A Google key is already set up (service account {email}). Replace it? [y/N] ',
        setup_google_exists_bad: 'There is a Google key file at {file}, but it is not a valid service account key. Replace it? [Y/n] ',
        setup_google_ask: 'Path to the service account JSON file (Enter to skip): ',
        setup_bad_path: 'File not found: {path}',
        setup_bad_json: 'This file is not JSON: {path}',
        setup_bad_sa: 'This is not a service account key (client_email or private_key is missing). Download a key of type JSON under "Service Accounts > Keys".',
        setup_saved: 'Saved as {file}{mode}',
        setup_google_share: (p) => 'Important: add this service account email as a user of every site in Search Console, or you will see no data:\n\n    ' + p.email
            + '\n\n  Search Console > Settings > Users and permissions > Add user. "Restricted" permission is enough. Only an owner of the site can add users.',
        setup_skipped: 'Skipped.',
        setup_kept: 'Keeping the existing one.',
        setup_bing_help: 'Bing needs an API key: open https://www.bing.com/webmasters , click the gear (Settings) at the top right > API access > API Key, generate one and copy it.',
        setup_bing_exists: 'A Bing key is already set up. Replace it? [y/N] ',
        setup_bing_ask: 'Bing API key (hidden while you type, Enter to skip): ',
        setup_bing_bad: 'The key cannot contain spaces or line breaks. Paste it again.',
        setup_bing_odd: (p) => 'This does not look like a Bing API key (a Bing key is 32 hexadecimal characters, only 0-9 and a-f; this one has ' + p.len + ' characters' + (p.hex ? '' : ' and other characters') + '). Check that you copied all of it.',
        setup_bing_odd_ask: 'Save this key anyway? [y/N] ',
        setup_check_none: 'Neither key is set up, nothing to test.',
        setup_fetch_ask: 'Fetch the data now? The first run backfills 16 months and takes from tens of seconds to a few minutes. [Y/n] ',
        setup_fetch_nothing: 'Neither source is connected, not fetching. Fix the problems above, then run node setup.mjs again.',
        setup_fetch_ok: 'Fetch finished.',
        setup_fetch_partial: 'Fetch finished, but part of it failed (see the log above; the site status pills on the page show the reason too).',
        setup_fetch_failed: 'The fetch did not run (exit code {code}), see the error above.',
        setup_open: (p) => 'Open this file in your browser to see the data:\n    ' + p.file + '\n    ' + p.url,
        setup_open_later: (p) => 'You can run node fetch.mjs any time, then open this file in your browser:\n    ' + p.file,
        setup_sched_ask: 'Install the scheduled fetch? It runs every day at 09:30 and 15:30. [Y/n] ',
        setup_sched_none_ok: 'Neither source is connected, so a scheduled fetch would fail every time. Not installing it by default.',
        setup_sched_ask_no: 'Install the scheduled fetch anyway? It runs every day at 09:30 and 15:30. [y/N] ',
        setup_sched_bad_path: 'A path contains a line break, which would break the schedule configuration. Not installed: {path}. Move it to a path without line breaks and try again.',
        setup_sched_tr_long: (p) => 'The path of the file the task runs is too long (' + p.len + ' characters, schtasks allows ' + p.max + '). Not installed: ' + p.file + '. Point LOCALAPPDATA to a shorter path and try again.',
        setup_state_now: 'Current state:',
        setup_state_untouched: 'The existing schedule was not touched.',
        setup_state_restored: 'The previous schedule has been put back and is running as before.',
        setup_state_restore_failed: (p, h) => 'Putting the previous schedule back failed too: ' + h.msg(p.detail),
        setup_state_restored_file: 'The previous configuration file has been put back. It was not loaded before and is not loaded now.',
        setup_state_remove_failed: (p, h) => 'Removing the configuration written this time failed too: ' + h.msg(p.detail),
        setup_state_old_running: 'The previous schedule is still loaded and could not be stopped, so the new configuration was not put in place. The previous configuration file was not touched.',
        setup_state_ld_on: 'The schedule is loaded right now.',
        setup_state_ld_off: 'The schedule is not loaded right now (it will not run).',
        setup_state_ld_unknown: (p, h) => 'Could not tell whether the schedule is loaded: ' + h.msg(p.detail),
        setup_state_ld_stopped: 'The previous schedule was stopped during this install.',
        setup_state_plist_missing: 'Configuration file {file}: missing',
        setup_state_plist_unknown: 'Configuration file {file}: present, but it cannot be read',
        setup_state_plist_same: 'Configuration file {file}: present (same as before)',
        setup_state_plist_new: 'Configuration file {file}: present, it is the new configuration',
        setup_state_plist_old: 'Configuration file {file}: present, it is the previous configuration',
        setup_state_plist_other: 'Configuration file {file}: present, but it is neither the previous nor the new configuration',
        setup_state_plist_tmp: 'The new configuration is still at {file}',
        setup_state_plist_bak: 'A backup of the previous configuration is at {file}',
        setup_state_plist_bak_older: 'Backup left by an earlier failed install: {file}',
        setup_state_cleanup_failed: '{file} could not be deleted ({text}); you can delete it by hand',
        setup_state_not_installed: 'The configuration written this time was removed. No schedule is installed.',
        setup_state_still_loaded: 'The schedule is still loaded and its configuration file was not deleted.',
        setup_state_task_on: 'Task {name}: present',
        setup_state_task_off: 'Task {name}: missing',
        setup_state_task_unknown: (p, h) => 'Could not query the tasks: ' + h.msg(p.detail),
        setup_state_file_on: '{file}: present',
        setup_state_file_off: '{file}: missing',
        setup_state_file_unknown: '{file}: could not tell whether it exists',
        setup_state_file_kept: '{file} was not deleted.',
        setup_fix_title: 'To fix it:',
        setup_fix_retry: 'After fixing the problem above, install again:',
        setup_fix_remove: 'Or remove everything:',
        setup_fix_load_old: 'Load the previous schedule by hand:',
        setup_fix_check_state: 'First look at the current state of the schedule:',
        setup_fix_stop_first: 'First stop the previous schedule by hand:',
        setup_fix_rm_file: 'Delete the configuration file by hand:',
        setup_note_run_now: 'Run it once now:',
        setup_note_log: 'Read the log:',
        setup_note_by_hand: 'Remove it by hand, without setup:',
        setup_note_cron_edit: 'Or open your crontab by hand and delete the two lines ending in "' + '# search-board (node setup.mjs)' + '":',
        setup_sched_done: 'Scheduled fetch installed ({kind}).',
        setup_sched_fail: 'Could not install the scheduled fetch: {detail}',
        setup_sched_unsupported: 'Cannot install a schedule automatically on this system ({platform}). Use the system scheduler to run node fetch.mjs once a day.',
        setup_sched_logs: 'Logs go to {dir}',
        setup_sched_node: 'The schedule runs node from {node}. If you move or reinstall Node later, run node setup.mjs again.',
        setup_sched_verify: 'To check it is installed:',
        setup_sched_remove: 'To uninstall:',
        setup_unsched_done: 'Scheduled fetch removed ({kind}). Keys and data are untouched.',
        setup_unsched_none: 'No schedule installed by setup was found, nothing to remove.',
        setup_unsched_fail: 'Could not remove the schedule: {detail}',
        setup_done: 'Setup finished. To test the connections again later: node setup.mjs --check',
        setup_done_none_ok: 'No source is connected yet. Fix the problems above, then run node setup.mjs again.',
        setup_done_sched_failed: 'The keys and connections are fine, but the scheduled fetch was not installed. Fix the problem above, then run node setup.mjs again.',
        setup_bad_arg: 'Unknown option: {arg}',
        setup_arg_no_value: '{name} takes no value, write just {name} (got {arg})',
        setup_args_exclusive: '--check and --uninstall-schedule cannot be used together. Do one at a time.',
        setup_usage: 'Usage: node setup.mjs [--check] [--uninstall-schedule] [--lang zh|en]\n'
            + '  no options  interactive: keys, connection test, first fetch, schedule\n'
            + '  --check     only test the connections, no questions. Exit code 0 if every source with a key works; 1 if one fails or none is set up\n'
            + '  --uninstall-schedule  only remove the scheduled fetch; keys and data are kept',
        setup_cmd_failed: '{cmd} exited with {exit}: {text}',
        setup_file_failed: (p) => 'Could not ' + ({ write: 'write', backup: 'back up', rename: 'rename', unlink: 'delete', mkdir: 'create the folder' }[p.op] || p.op) + ' ' + p.file + ': ' + p.text,
        setup_sched_query_unparsed: (p) => 'Could not read the output of schtasks /Query, so it is unclear whether the tasks exist' + (p.sample ? ' (first line: ' + p.sample + ')' : ''),
        setup_eof: 'No more input, the remaining steps are skipped.',

        check_ok: (p, h) => h.src(p.src) + ': connected, ' + pl(p.sites.length, 'site', 'sites') + ' visible: ' + p.sites.join(', '),
        check_unverified: ' (not verified)',
        check_no_key: (p, h) => h.src(p.src) + ': no key set up, skipped',
        check_key_problem: (p, h) => h.src(p.src) + ': ' + h.msg(p.reason),
        check_google_no_sites: (p) => 'Google: connected, but the service account has not been added as a user of any site in Search Console' + (p.detail ? ' (' + p.detail + ')' : '') + '. Add\n    ' + p.email
            + '\n  (Search Console > Settings > Users and permissions > Add user, "Restricted" is enough), wait a few minutes, then run node setup.mjs --check.',
        check_google_api_off: 'Google: the Search Console API is not enabled in this Cloud project. Enable it here, wait a minute or two and try again:\n    {url}',
        check_google_bad_private_key: 'Google: the private key in the key file is invalid; it cannot sign anything on this computer ({detail}). Download a new JSON key and run node setup.mjs again.',
        check_google_token_rejected: 'Google: the access token request was rejected ({detail}). Possible causes:\n'
            + '    the key was deleted or disabled in Cloud Console (download a new JSON key);\n'
            + '    the clock on this computer is off, even a few minutes is enough to be rejected (turn on automatic time in the system settings);\n'
            + '    the key file was edited.\n'
            + '  Then run node setup.mjs again.',
        check_google_quota: 'Google: quota used up or rate limited ({detail}). This is not a permission problem. Run node setup.mjs --check again in a while.',
        check_google_forbidden: (p) => 'Google: access denied (403), and the reason is not clear. Possible causes:\n'
            + '    the service account has not been added as a user of the site in Search Console (add ' + p.email + ');\n'
            + '    the Search Console API is not enabled in this Cloud project;\n'
            + '    quota used up or rate limited.\n'
            + '  Google said: ' + p.detail,
        check_bing_bad_key: 'Bing: the key is wrong ({detail}). Generate a new one in Bing Webmaster Tools under Settings > API access, then run node setup.mjs again.',
        check_bing_no_sites: 'Bing: the key works, but this account has no sites. Add and verify a site in Bing Webmaster Tools first.',
        check_network: (p, h) => h.src(p.src) + ': network problem, could not reach the service (' + h.msg(p.error) + '). Check your connection or proxy and try again.',
        check_other: (p, h) => h.src(p.src) + ': not connected: ' + h.msg(p.error),
        check_all_ok: 'Both sources work.',
        check_configured_ok: (p, h) => h.src(p.src) + ', the only source with a key, works (the other one is not set up, which is fine).',
        check_none_configured: 'No key is set up for either source (no key files in {dir}). Run node setup.mjs first.',
        check_some_failed: 'At least one source is not connected. Fix it as described above, then run node setup.mjs --check again.'
    };
    Object.assign(zh, zhCli);
    Object.assign(en, enCli);

    let DICT = { zh, en };

    // ---------- 国家、谷歌收录说明 ----------

    // Search Console 的国家代码是 ISO 3166-1 alpha-3 小写。中文用对照表（不认识的显示代码）；
    // 英文换成 alpha-2 再交给 Intl.DisplayNames（拿不到时显示代码）
    let COUNTRY_ZH = {
        usa: '美国', gbr: '英国', can: '加拿大', aus: '澳大利亚', nzl: '新西兰', irl: '爱尔兰', ind: '印度', pak: '巴基斯坦',
        bgd: '孟加拉国', chn: '中国', hkg: '中国香港', twn: '中国台湾', mac: '中国澳门', jpn: '日本', kor: '韩国', sgp: '新加坡',
        mys: '马来西亚', idn: '印度尼西亚', tha: '泰国', vnm: '越南', phl: '菲律宾', deu: '德国', fra: '法国', ita: '意大利',
        esp: '西班牙', prt: '葡萄牙', nld: '荷兰', bel: '比利时', che: '瑞士', aut: '奥地利', swe: '瑞典', nor: '挪威',
        dnk: '丹麦', fin: '芬兰', isl: '冰岛', pol: '波兰', cze: '捷克', hun: '匈牙利', rou: '罗马尼亚', grc: '希腊',
        tur: '土耳其', rus: '俄罗斯', ukr: '乌克兰', isr: '以色列', are: '阿联酋', sau: '沙特阿拉伯', egy: '埃及', zaf: '南非',
        nga: '尼日利亚', ken: '肯尼亚', bra: '巴西', mex: '墨西哥', arg: '阿根廷', chl: '智利', col: '哥伦比亚', per: '秘鲁'
    };
    let A3_A2 = {};
    ('AFGAF ALAAX ALBAL DZADZ ASMAS ANDAD AGOAO AIAAI ATAAQ ATGAG ARGAR ARMAM ABWAW AUSAU AUTAT AZEAZ BHSBS BHRBH BGDBD BRBBB ' +
     'BLRBY BELBE BLZBZ BENBJ BMUBM BTNBT BOLBO BESBQ BIHBA BWABW BVTBV BRABR IOTIO BRNBN BGRBG BFABF BDIBI CPVCV KHMKH CMRCM ' +
     'CANCA CYMKY CAFCF TCDTD CHLCL CHNCN CXRCX CCKCC COLCO COMKM COGCG CODCD COKCK CRICR CIVCI HRVHR CUBCU CUWCW CYPCY CZECZ ' +
     'DNKDK DJIDJ DMADM DOMDO ECUEC EGYEG SLVSV GNQGQ ERIER ESTEE SWZSZ ETHET FLKFK FROFO FJIFJ FINFI FRAFR GUFGF PYFPF ATFTF ' +
     'GABGA GMBGM GEOGE DEUDE GHAGH GIBGI GRCGR GRLGL GRDGD GLPGP GUMGU GTMGT GGYGG GINGN GNBGW GUYGY HTIHT HMDHM VATVA HNDHN ' +
     'HKGHK HUNHU ISLIS INDIN IDNID IRNIR IRQIQ IRLIE IMNIM ISRIL ITAIT JAMJM JPNJP JEYJE JORJO KAZKZ KENKE KIRKI PRKKP KORKR ' +
     'KWTKW KGZKG LAOLA LVALV LBNLB LSOLS LBRLR LBYLY LIELI LTULT LUXLU MACMO MDGMG MWIMW MYSMY MDVMV MLIML MLTMT MHLMH MTQMQ ' +
     'MRTMR MUSMU MYTYT MEXMX FSMFM MDAMD MCOMC MNGMN MNEME MSRMS MARMA MOZMZ MMRMM NAMNA NRUNR NPLNP NLDNL NCLNC NZLNZ NICNI ' +
     'NERNE NGANG NIUNU NFKNF MKDMK MNPMP NORNO OMNOM PAKPK PLWPW PSEPS PANPA PNGPG PRYPY PERPE PHLPH PCNPN POLPL PRTPT PRIPR ' +
     'QATQA REURE ROURO RUSRU RWARW BLMBL SHNSH KNAKN LCALC MAFMF SPMPM VCTVC WSMWS SMRSM STPST SAUSA SENSN SRBRS SYCSC SLESL ' +
     'SGPSG SXMSX SVKSK SVNSI SLBSB SOMSO ZAFZA SGSGS SSDSS ESPES LKALK SDNSD SURSR SJMSJ SWESE CHECH SYRSY TWNTW TJKTJ TZATZ ' +
     'THATH TLSTL TGOTG TKLTK TONTO TTOTT TUNTN TURTR TKMTM TCATC TUVTV UGAUG UKRUA AREAE GBRGB USAUS UMIUM URYUY UZBUZ VUTVU ' +
     'VENVE VNMVN VGBVG VIRVI WLFWF ESHEH YEMYE ZMBZM ZWEZW XKXXK').split(' ').forEach(s => { A3_A2[s.slice(0, 3).toLowerCase()] = s.slice(3); });

    let regionNames = null;
    function countryName(lang, code) {
        let c = String(code || '').toLowerCase();
        if (c === 'zzz') return t(lang, 'country_unknown');
        if (lang === 'zh') return COUNTRY_ZH[c] || c.toUpperCase();
        let a2 = A3_A2[c];
        try {
            if (a2 && typeof Intl === 'object' && Intl.DisplayNames) {
                regionNames ||= new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' });
                let name = regionNames.of(a2);
                if (name && name !== a2) return name;
            }
        } catch (e) { /* 拿不到就显示代码 */ }
        return c.toUpperCase();
    }

    function deviceName(lang, code) {
        let c = String(code || '').toLowerCase();
        let key = 'dev_' + c;
        return DICT[lang] && DICT[lang][key] ? DICT[lang][key] : String(code || '');
    }

    // 谷歌网址检查的 coverageState 是英文原文：英文界面原样显示，中文界面用对照表
    let COVERAGE_ZH = {
        'Submitted and indexed': '已提交并收录',
        'Indexed, not submitted in sitemap': '已收录，未在 sitemap 里',
        'Discovered - currently not indexed': '已发现，还没收录',
        'Crawled - currently not indexed': '已抓取，还没收录',
        'URL is unknown to Google': '谷歌还不知道这个网址',
        'Page with redirect': '网址有跳转',
        'Not found (404)': '找不到页面（404）',
        'Soft 404': '软 404',
        'Blocked by robots.txt': '被 robots.txt 拦了',
        "Excluded by 'noindex' tag": '有 noindex 标记',
        'Excluded by ‘noindex’ tag': '有 noindex 标记',
        'Duplicate without user-selected canonical': '重复页面，没指定规范网址',
        'Duplicate, Google chose different canonical than user': '重复页面，谷歌选了别的规范网址',
        'Alternate page with proper canonical tag': '备用页面（规范网址指向别处）',
        'Server error (5xx)': '服务器错误（5xx）',
        'Redirect error': '跳转出错',
        'Blocked due to unauthorized request (401)': '需要登录（401）',
        'Blocked due to access forbidden (403)': '禁止访问（403）'
    };
    function coverage(lang, s) {
        if (!s) return '';
        return lang === 'zh' ? COVERAGE_ZH[s] || s : s;
    }

    // ---------- 数字、日期 ----------

    let LOCALE = { zh: 'zh-CN', en: 'en-US' };
    function num(lang, n) {
        if (n == null) return '';
        return Math.round(n).toLocaleString(LOCALE[lang] || 'en-US');
    }
    function pct(r) {
        if (r == null) return '';
        return (r * 100).toFixed(r < 0.1 ? 2 : 1) + '%';
    }
    function pos(p) {
        return p == null ? '' : p.toFixed(1);
    }
    function fmt(lang, field, v) {
        if (v == null) return '';
        return field === 'ctr' ? pct(v) : field === 'position' ? pos(v) : num(lang, v);
    }

    let MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    // 'YYYY-MM-DD' → 中文 “11-27”，英文 “Nov 27”（图表横轴用）
    function shortDate(lang, date) {
        if (!date) return '';
        let m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
        return lang === 'zh' ? date.slice(5, 10) : MONTHS[m - 1] + ' ' + d;
    }
    // 句子、卡片、悬停里的日期：中文照原样 'YYYY-MM-DD'；英文 “Nov 27”，withYear 时 “Nov 27, 2026”。
    // 英文月和日之间用不换行空格，日期不会被拆到两行
    let NBSP = '\u00a0';
    function day(lang, date, withYear) {
        if (!date) return '';
        date = String(date).slice(0, 10);
        if (norm(lang) === 'zh') return date;
        let m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
        if (!(m >= 1 && m <= 12) || !(d >= 1)) return date;
        return MONTHS[m - 1] + NBSP + d + (withYear ? ',' + NBSP + date.slice(0, 4) : '');
    }
    // 一段日期：中文 “2026-10-31 至 2026-11-27”；英文 “Oct 31 – Nov 27”，跨年（或 withYear）时两头都带年份
    function span(lang, from, to, withYear) {
        if (norm(lang) === 'zh') return from + ' 至 ' + to;
        let y = !!withYear || String(from).slice(0, 4) !== String(to).slice(0, 4);
        return day(lang, from, y) + NBSP + '\u2013 ' + day(lang, to, y);
    }
    // ISO 时间 → 本机时间 “2026-11-29 14:30”（两种语言一样）
    function time(iso) {
        if (!iso) return '';
        let d = new Date(iso);
        let p = n => String(n).padStart(2, '0');
        return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    // ---------- 取词 ----------

    function norm(lang) {
        return LANGS.includes(lang) ? lang : 'en';
    }

    // 必需参数缺了：内部抛这个，t() / msg() 接住后显示退路文字，页面上不出现 undefined
    let MISSING = { missing: true };
    // 拼出来的文字里有这些，说明某个参数缺了或者是个对象。
    // 参数原文里本来就带这些字（比如对方接口的报错 “x is undefined”）时，只放行那段原文自己：
    // 把这些原文从结果里抠掉后还有，就是别的参数漏了，不能被无关参数带过去
    let LEAK = /undefined|NaN|\[object Object\]/;
    function leakyParams(p, depth, out) {
        if (typeof p === 'string') { if (LEAK.test(p)) out.push(p); return out; }
        if (!p || typeof p !== 'object' || depth > 4) return out;
        for (let k of Object.keys(p)) leakyParams(p[k], depth + 1, out);
        return out;
    }
    function leaks(out, p) {
        if (!LEAK.test(out)) return false;
        let rest = out;
        for (let s of leakyParams(p, 0, []).sort((a, b) => b.length - a.length)) rest = rest.split(s).join('');
        return LEAK.test(rest);
    }

    function helpers(lang) {
        let need = v => { if (v == null) throw MISSING; return v; };
        return {
            src: k => render(lang, 'src_' + need(k), {}),
            msg: m => msgRaw(lang, need(m)),
            t: (k, p) => render(lang, k, p),
            fmt: (field, v) => fmt(lang, field, need(v)),
            num: n => num(lang, need(n)),
            day: (d, withYear) => day(lang, need(d), withYear),
            span: (a, b, withYear) => span(lang, need(a), need(b), withYear)
        };
    }

    function renderParam(lang, v) {
        if (v == null) throw MISSING;
        if (Array.isArray(v)) return v.map(x => renderParam(lang, x)).join(render(lang, 'sep_list', {}));
        if (typeof v === 'object') return msgRaw(lang, v);
        return String(v);
    }

    // 内部取词：缺参数时抛 MISSING
    function render(lang, key, params) {
        lang = norm(lang);
        let v = DICT[lang][key];
        let p = params || {};
        let out;
        if (typeof v === 'function') out = v(p, helpers(lang));
        else if (typeof v !== 'string') return key;   // 缺词：显示键名（测试保证不会缺）
        else out = v.replace(/\{(\w+)\}/g, (_, k) => renderParam(lang, p[k]));
        if (typeof out !== 'string' || leaks(out, p)) throw MISSING;
        return out;
    }

    function fallback(lang, code) {
        return DICT[norm(lang)].msg_fallback.replace('{code}', String(code || '?'));
    }

    function t(lang, key, params) {
        try { return render(lang, key, params); } catch (e) { if (e === MISSING) return fallback(lang, key); throw e; }
    }

    // 内部翻“代码 + 参数”：字符串（旧数据、原文）原样；没有 code 的对象用它的 text / message，都没有写“原因不明”；
    // 不认识的代码显示原文或代码本身
    function msgRaw(lang, m) {
        if (m == null) throw MISSING;
        if (typeof m === 'string') return m;
        if (typeof m !== 'object') return String(m);
        if (!m.code) {
            for (let k of ['text', 'message', 'detail']) if (typeof m[k] === 'string' && m[k]) return m[k];
            return render(lang, 'msg_unknown', {});
        }
        if (!(m.code in DICT[norm(lang)])) return m.text || m.detail || String(m.code);
        let out = render(lang, m.code, m);
        return m.hint ? out + render(lang, m.hint, {}) : out;
    }

    // 抓取时存下来的“代码 + 参数”，按语言翻译。必需参数缺了显示退路文字
    function msg(lang, m) {
        if (m == null) return '';
        try { return msgRaw(lang, m); } catch (e) { if (e === MISSING) return fallback(lang, m.code); throw e; }
    }

    // 默认语言：本机记下的选择优先，否则跟浏览器（zh 开头用中文，其他英文）
    function pickLang(stored, navLang) {
        if (LANGS.includes(stored)) return stored;
        return /^zh/i.test(String(navLang || '')) ? 'zh' : 'en';
    }

    let HTML_LANG = { zh: 'zh-CN', en: 'en' };

    let api = { LANGS, DICT, HTML_LANG, t, msg, pickLang, countryName, deviceName, coverage, num, pct, pos, fmt, shortDate, day, span, time };

    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.I18N = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
