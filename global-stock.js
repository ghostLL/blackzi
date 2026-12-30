// Egern 小组件：全球股市（国内 + 国外指数）
// 数据源：东方财富（行情 + 日K），设计参考 jadkg/egern「A股走势」
// 可选环境变量（env）：
//   CN_INDEXES     国内指数，逗号分隔，默认 "1.000001,0.399001,0.399006"
//   GLOBAL_INDEXES 国外指数，逗号分隔，默认 "100.HSI,100.DJIA,100.NDX,100.SPX"
//                  常用：100.HSI 恒生、100.DJIA 道琼斯、100.NDX 纳斯达克、100.SPX 标普500、
//                        100.N225 日经225、100.FTSE 富时100、100.GDAXI 德国DAX、100.KS11 韩国KOSPI
//   CHART_TYPE     图表类型：分时（实时分时线）/ 日K（蜡烛），默认 分时
//   DAYS           迷你K线根数（日K模式），默认 30
//   REFRESH        刷新间隔（分钟），默认 10
//   UP_COLOR / DOWN_COLOR 涨跌颜色，默认红涨绿跌

const NAMES = {
  '1.000001': '上证指数', '0.399001': '深证成指', '0.399006': '创业板指',
  '1.000300': '沪深300', '1.000688': '科创50', '1.000016': '上证50', '1.000905': '中证500',
  '100.HSI': '恒生指数', '100.DJIA': '道琼斯', '100.NDX': '纳斯达克', '100.SPX': '标普500',
  '100.N225': '日经225', '100.FTSE': '富时100', '100.GDAXI': '德国DAX', '100.KS11': '韩国KOSPI',
};
const SHORT = { '上证指数': '上证', '深证成指': '深证', '创业板指': '创业板', '恒生指数': '恒生' };

const rgb = (hex) => {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return `rgb(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255})`;
};
const fmt = (v) => Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sign = (v) => (v > 0 ? '+' : '');

async function getQuotes(ctx, secids) {
  const url = 'https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&fields=f2,f3,f4,f12,f14&secids=' + secids.join(',');
  const resp = await ctx.http.get(url);
  const json = await resp.json();
  const diff = (json && json.data && json.data.diff) || [];
  return secids.map((id) => {
    const code = id.split('.')[1];
    const d = diff.find((x) => String(x.f12) === code);
    if (!d || d.f2 === '-') return null;
    return { id, code, name: NAMES[id] || d.f14, price: Number(d.f2), pct: Number(d.f3), chg: Number(d.f4) };
  }).filter(Boolean);
}

async function getKline(ctx, secid, days) {
  try {
    const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?klt=101&fqt=1&end=20500101&lmt=' + days +
      '&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55&secid=' + secid;
    const resp = await ctx.http.get(url);
    const json = await resp.json();
    return ((json && json.data && json.data.klines) || []).map((l) => {
      const p = l.split(',');
      return { date: p[0], o: +p[1], c: +p[2], h: +p[3], l: +p[4] };
    }).filter((k) => !isNaN(k.o) && !isNaN(k.c));
  } catch (e) { return []; }
}

// 实时分时：每行 时间,开,收,高,低,量,额,均价；preClose 为昨收基准
async function getTrend(ctx, secid) {
  try {
    const url = 'https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=' + secid +
      '&fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58&iscr=0&ndays=1';
    const resp = await ctx.http.get(url);
    const json = await resp.json();
    const d = (json && json.data) || {};
    const pts = (d.trends || []).map((l) => {
      const p = l.split(',');
      return { t: p[0], c: +p[2], avg: +p[7] };
    }).filter((x) => !isNaN(x.c) && x.c > 0);
    return { preClose: Number(d.preClose) || 0, total: Number(d.trendsTotal) || pts.length, pts };
  } catch (e) { return { preClose: 0, total: 0, pts: [] }; }
}

// 分时线迷你图：价格线+面积填充（涨跌色）+均价线（黄）+昨收虚线
function trendChart(tr, w, h, o) {
  const pts = (tr && tr.pts) || [];
  if (pts.length < 2) return { type: 'stack', width: w, height: h, children: [] };
  const col = rgb(o.color);
  const vals = pts.map((p) => p.c).concat(tr.preClose ? [tr.preClose] : []);
  const hi = Math.max(...vals), lo = Math.min(...vals);
  const pad = (hi - lo) * 0.1 || 1;
  const total = Math.max(tr.total || pts.length, pts.length);
  const X = (i) => ((i / (total - 1)) * (w - 2) + 1).toFixed(1);
  const Y = (v) => (h - 1 - ((v - lo + pad) / (hi - lo + pad * 2)) * (h - 2)).toFixed(1);
  const line = pts.map((p, i) => X(i) + ',' + Y(p.c)).join(' ');
  // 均价线：只画落在价格区间附近的点，异常值断开，避免尖刺
  let avg = '', seg = [];
  const flush = () => { if (seg.length > 1) avg += `<polyline points='${seg.join(' ')}' fill='none' stroke='rgb(245,166,35)' stroke-width='0.8'/>`; seg = []; };
  pts.forEach((p, i) => {
    if (p.avg >= lo - pad && p.avg <= hi + pad) seg.push(X(i) + ',' + Y(p.avg)); else flush();
  });
  flush();
  const base = tr.preClose
    ? `<line x1='0' x2='${w}' y1='${Y(tr.preClose)}' y2='${Y(tr.preClose)}' stroke='rgb(142,142,147)' stroke-width='0.7' stroke-dasharray='3,2'/>` : '';
  const area = `<polygon points='1,${h - 1} ${line} ${X(pts.length - 1)},${h - 1}' fill='${col}' fill-opacity='0.15'/>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>${area}${base}${avg}` +
    `<polyline points='${line}' fill='none' stroke='${col}' stroke-width='1.3' stroke-linejoin='round'/></svg>`;
  return { type: 'image', src: 'data:image/svg+xml,' + svg, width: w, height: h };
}

// 蜡烛迷你图（SVG data URI）
function kline(all, w, h, o) {
  if (!all || all.length < 2) return { type: 'stack', width: w, height: h, children: [] };
  const up = rgb(o.up), down = rgb(o.down);
  const hi = Math.max(...all.map((k) => k.h)), lo = Math.min(...all.map((k) => k.l));
  const pad = (hi - lo) * 0.08 || 1;
  const Y = (v) => (h - ((v - lo + pad) / (hi - lo + pad * 2)) * h).toFixed(1);
  const slot = w / all.length, bw = Math.max(1, slot * 0.62);
  let body = '';
  all.forEach((k, i) => {
    const x = (slot * (i + 0.5)).toFixed(1);
    const col = k.c >= k.o ? up : down;
    const yo = +Y(k.o), yc = +Y(k.c);
    body += `<line x1='${x}' x2='${x}' y1='${Y(k.h)}' y2='${Y(k.l)}' stroke='${col}' stroke-width='1'/>` +
      `<rect x='${(x - bw / 2).toFixed(1)}' y='${Math.min(yo, yc).toFixed(1)}' width='${bw.toFixed(1)}' height='${Math.max(1, Math.abs(yo - yc)).toFixed(1)}' fill='${col}'/>`;
  });
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>${body}</svg>`;
  return { type: 'image', src: 'data:image/svg+xml,' + svg, width: w, height: h };
}


// 周期走势线（休市时）：收盘价折线+面积，颜色按周期涨跌，虚线为期初价
function periodChart(kl, w, h, o) {
  if (!kl || kl.length < 2) return { type: 'stack', width: w, height: h, children: [] };
  const step = Math.max(1, Math.floor(kl.length / 140));
  const pts = kl.filter((_, i) => i % step === 0 || i === kl.length - 1);
  const up = pts[pts.length - 1].c >= pts[0].c;
  const col = rgb(up ? o.up : o.down);
  const hi = Math.max(...pts.map((p) => p.c)), lo = Math.min(...pts.map((p) => p.c));
  const pad = (hi - lo) * 0.1 || 1;
  const X = (i) => ((i / (pts.length - 1)) * (w - 2) + 1).toFixed(1);
  const Y = (v) => (h - 1 - ((v - lo + pad) / (hi - lo + pad * 2)) * (h - 2)).toFixed(1);
  const line = pts.map((p, i) => X(i) + ',' + Y(p.c)).join(' ');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>` +
    `<polygon points='1,${h - 1} ${line} ${w - 1},${h - 1}' fill='${col}' fill-opacity='0.15'/>` +
    `<line x1='0' x2='${w}' y1='${Y(pts[0].c)}' y2='${Y(pts[0].c)}' stroke='rgb(142,142,147)' stroke-width='0.7' stroke-dasharray='3,2'/>` +
    `<polyline points='${line}' fill='none' stroke='${col}' stroke-width='1.3' stroke-linejoin='round'/></svg>`;
  return { type: 'image', src: 'data:image/svg+xml,' + svg, width: w, height: h };
}

// 是否开盘时段（北京时间）。美股按夏令时近似：3月第二个周日–11月第一个周日 21:30开，否则22:30开
function isOpen(secid, now) {
  const bj = new Date(now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000);
  const day = bj.getDay(), mins = bj.getHours() * 60 + bj.getMinutes();
  const weekday = day >= 1 && day <= 5;
  if (secid.startsWith('1.') || secid.startsWith('0.')) return weekday && mins >= 565 && mins <= 905; // A股 9:25-15:05
  if (secid === '100.HSI' || secid === '100.HSCE' || secid === '100.HSTECH') return weekday && mins >= 565 && mins <= 965; // 港股
  if (['100.DJIA', '100.NDX', '100.SPX', '100.IXIC'].includes(secid)) {
    const y = bj.getFullYear();
    const nthSun = (m, n) => { const d = new Date(y, m, 1); return 1 + ((7 - d.getDay()) % 7) + (n - 1) * 7; };
    const dstStart = new Date(y, 2, nthSun(2, 2)), dstEnd = new Date(y, 10, nthSun(10, 1));
    const dst = bj >= dstStart && bj < dstEnd;
    const open = dst ? 21 * 60 + 25 : 22 * 60 + 25, close = dst ? 4 * 60 + 5 : 5 * 60 + 5;
    if (mins >= open) return weekday; // 当晚开盘（周一至周五晚）
    if (mins <= close) return day >= 2 && day <= 6; // 次日凌晨（周二至周六）
    return false;
  }
  if (secid === '100.N225' || secid === '100.KS11') return weekday && mins >= 475 && mins <= 875; // 日韩
  if (secid === '100.FTSE' || secid === '100.GDAXI') return (weekday && mins >= 955) || (day >= 2 && day <= 6 && mins <= 35); // 欧洲
  return weekday && mins >= 565 && mins <= 965;
}

export default async function (ctx) {
  const env = ctx.env || {};
  const UP = env.UP_COLOR || '#FF4D4F';
  const DOWN = env.DOWN_COLOR || '#22C55E';
  const GRAY = '#8E8E93';
  const days = Number(env.DAYS) || 30;
  const chartType = env.CHART_TYPE === '日K' ? '日K' : '分时';
  const PERIOD_DAYS = { '一周': 6, '一个月': 23, '一年': 250 };
  const periodName = PERIOD_DAYS[env.PERIOD] ? env.PERIOD : '一个月';
  const refreshMin = Number(env.REFRESH) || 10;
  const parse = (s, dft) => (s || dft).split(',').map((x) => x.trim()).filter(Boolean);
  const cnIds = parse(env.CN_INDEXES, '1.000001,0.399001,0.399006');
  const glIds = parse(env.GLOBAL_INDEXES, '100.HSI,100.DJIA,100.NDX,100.SPX');
  const fam = ctx.widgetFamily || 'systemMedium';
  const refreshAfter = new Date(Date.now() + refreshMin * 60000).toISOString();
  const colorOf = (v) => (v > 0 ? UP : v < 0 ? DOWN : GRAY);
  const tint = (hex, a) => hex + a;
  const pctText = (q) => sign(q.pct) + q.pct.toFixed(2) + '%';
  const bg = { light: '#FFFFFF', dark: '#1C1C1E' };
  const PANEL_BG = { light: '#F4F6FA', dark: '#2B2B2E' };
  const PANEL_BORDER = { light: '#E1E5EC', dark: '#3C3C40' };

  let cn = [], gl = [];
  try {
    const all = await getQuotes(ctx, cnIds.concat(glIds));
    cn = all.filter((q) => cnIds.includes(q.id));
    gl = all.filter((q) => glIds.includes(q.id));
    if (!cn.length && !gl.length) throw new Error('empty');
  } catch (e) {
    return { type: 'widget', padding: 16, refreshAfter, backgroundColor: bg, children: [
      { type: 'text', text: '行情获取失败', font: { size: 'headline' }, textColor: DOWN },
      { type: 'text', text: String((e && e.message) || e), font: { size: 'caption1' }, textColor: GRAY },
    ] };
  }
  const shown = cn.concat(gl);
  const kmap = {};
  const now = new Date();
  await Promise.all(shown.map(async (q) => {
    if (chartType === '日K') { kmap[q.id] = { kind: 'k', data: await getKline(ctx, q.id, days) }; return; }
    if (isOpen(q.id, now)) {
      const tr = await getTrend(ctx, q.id);
      const last = tr.pts[tr.pts.length - 1];
      const fresh = last && (now - new Date(last.t.replace(' ', 'T') + '+08:00')) < 36 * 3600000;
      if (tr.pts.length > 1 && fresh) { kmap[q.id] = { kind: 'trend', data: tr }; return; }
    }
    kmap[q.id] = { kind: 'period', data: await getKline(ctx, q.id, PERIOD_DAYS[periodName]) };
  }));
  const chart = (q, w, h) => {
    const m = kmap[q.id] || {};
    if (m.kind === 'trend') return trendChart(m.data, w, h, { color: colorOf(q.pct) });
    if (m.kind === 'period') return periodChart(m.data, w, h, { up: UP, down: DOWN });
    return kline(m.data, w, h, { up: UP, down: DOWN });
  };
  const q0 = cn[0] || gl[0];

  const pill = (text, color, size) => ({
    type: 'stack', direction: 'row', alignItems: 'center', padding: [1, 6],
    backgroundColor: color, borderRadius: 6,
    children: [{ type: 'text', text, font: { size: size || 11, weight: 'bold' }, textColor: '#FFFFFF', maxLines: 1 }],
  });
  const chartPanel = (q, w, h, radius) => ({
    type: 'stack', direction: 'row', alignItems: 'center', padding: [3, 4],
    backgroundColor: PANEL_BG, borderWidth: 1, borderColor: PANEL_BORDER, borderRadius: radius || 6,
    children: [{ type: 'spacer' }, chart(q, w, h), { type: 'spacer' }],
  });
  const section = (t) => ({
    type: 'stack', direction: 'row', alignItems: 'center', gap: 4,
    children: [
      { type: 'text', text: t, font: { size: 11, weight: 'bold' }, textColor: GRAY },
      { type: 'spacer' },
    ],
  });
  // 一行指数：名称 | 迷你K | 点位+涨跌胶囊
  const row = (q, compact) => {
    const c = colorOf(q.pct);
    return {
      type: 'stack', direction: 'row', alignItems: 'center', gap: 6,
      padding: compact ? [3, 8] : [4, 8], borderRadius: 10, borderWidth: 1,
      backgroundColor: tint(c, '12'), borderColor: tint(c, '45'),
      children: [
        { type: 'stack', direction: 'column', gap: 1, width: 58, children: [
          { type: 'stack', direction: 'row', children: [
            { type: 'text', text: SHORT[q.name] || q.name, font: { size: 13, weight: 'semibold' }, maxLines: 1, minScale: 0.7 },
            { type: 'spacer' } ] },
          { type: 'stack', direction: 'row', children: [
            { type: 'text', text: q.code, font: { size: 10 }, textColor: GRAY }, { type: 'spacer' } ] },
        ] },
        { type: 'spacer' },
        chartPanel(q, compact ? 120 : 150, compact ? 24 : 32),
        { type: 'spacer' },
        { type: 'stack', direction: 'column', gap: 2, width: 78, children: [
          { type: 'stack', direction: 'row', children: [{ type: 'spacer' },
            { type: 'text', text: fmt(q.price), font: { size: 13, weight: 'bold' }, textColor: c, maxLines: 1, minScale: 0.7 }] },
          { type: 'stack', direction: 'row', children: [{ type: 'spacer' }, pill(pctText(q), c, 11)] },
        ] },
      ],
    };
  };
  const footer = {
    type: 'stack', direction: 'row', children: [
      { type: 'text', text: '全球股市 · ' + (chartType === '日K' ? '日K' : '分时/近' + periodName), font: { size: 'caption2', weight: 'semibold' }, textColor: GRAY },
      { type: 'spacer' },
      { type: 'date', date: new Date().toISOString(), format: 'time', font: { size: 'caption2' }, textColor: GRAY },
    ],
  };

  // ---------- 锁屏 ----------
  if (fam === 'accessoryInline') {
    return { type: 'widget', refreshAfter, children: [{ type: 'text', text: `${q0.name} ${fmt(q0.price)} ${pctText(q0)}` }] };
  }
  if (fam === 'accessoryCircular') {
    return { type: 'widget', refreshAfter, padding: 4, gap: 2, children: [
      { type: 'text', text: (SHORT[q0.name] || q0.name).slice(0, 2), font: { size: 10 }, textAlign: 'center' },
      { type: 'text', text: pctText(q0), font: { size: 12, weight: 'bold' }, minScale: 0.5, maxLines: 1 },
    ] };
  }
  if (fam === 'accessoryRectangular') {
    const line = (q) => ({ type: 'stack', direction: 'row', children: [
      { type: 'text', text: SHORT[q.name] || q.name, font: { size: 'footnote', weight: 'semibold' } },
      { type: 'spacer' },
      { type: 'text', text: fmt(q.price) + '  ' + pctText(q), font: { size: 'footnote', weight: 'bold' } },
    ] });
    return { type: 'widget', refreshAfter, gap: 2, children: [cn[0], gl[0], gl[2] || gl[1]].filter(Boolean).map(line) };
  }

  // ---------- 小尺寸：上证大图 + 恒生/纳指一行 ----------
  if (fam === 'systemSmall') {
    const c0 = colorOf(q0.pct);
    const mini = (q) => q && ({ type: 'stack', direction: 'row', alignItems: 'center', children: [
      { type: 'text', text: SHORT[q.name] || q.name, font: { size: 11, weight: 'semibold' } },
      { type: 'spacer' },
      { type: 'text', text: pctText(q), font: { size: 11, weight: 'bold' }, textColor: colorOf(q.pct) },
    ] });
    return { type: 'widget', padding: 12, gap: 4, backgroundColor: bg, refreshAfter, children: [
      { type: 'stack', direction: 'row', alignItems: 'center', children: [
        { type: 'text', text: q0.name, font: { size: 14, weight: 'semibold' }, maxLines: 1, minScale: 0.7 },
        { type: 'spacer' }, pill(pctText(q0), c0, 11) ] },
      { type: 'stack', direction: 'row', children: [
        { type: 'text', text: fmt(q0.price), font: { size: 22, weight: 'bold' }, textColor: c0, minScale: 0.6, maxLines: 1 },
        { type: 'spacer' } ] },
      chartPanel(q0, 132, 40, 10),
      mini(gl[0]), mini(gl.find((q) => q.id === '100.NDX') || gl[1]),
    ].filter(Boolean) };
  }

  // ---------- 中尺寸：左右两栏，国内3 | 国外3 ----------
  if (fam === 'systemMedium') {
    const cell = (q) => {
      const c = colorOf(q.pct);
      return { type: 'stack', direction: 'column', gap: 1, padding: [4, 7], borderRadius: 9, borderWidth: 1,
        backgroundColor: tint(c, '12'), borderColor: tint(c, '45'), children: [
        { type: 'stack', direction: 'row', alignItems: 'center', children: [
          { type: 'text', text: SHORT[q.name] || q.name, font: { size: 12, weight: 'semibold' }, maxLines: 1, minScale: 0.7 },
          { type: 'spacer' }, pill(pctText(q), c, 10) ] },
        { type: 'stack', direction: 'row', alignItems: 'center', children: [
          { type: 'text', text: fmt(q.price), font: { size: 13, weight: 'bold' }, textColor: c, maxLines: 1, minScale: 0.65 },
          { type: 'spacer' }, chart(q, 64, 18) ] },
      ] };
    };
    const col = (title, list) => ({ type: 'stack', direction: 'column', gap: 4, flex: 1, children: [
      section(title), ...list.slice(0, 3).map(cell) ] });
    return { type: 'widget', padding: [8, 10], backgroundColor: bg, refreshAfter, children: [
      { type: 'stack', direction: 'row', gap: 8, children: [col('🇨🇳 国内', cn), col('🌍 国外', gl)] },
    ] };
  }

  // ---------- 大尺寸：国内全 + 国外全 + 页脚 ----------
  return { type: 'widget', padding: 12, gap: 5, backgroundColor: bg, refreshAfter, children: [
    section('🇨🇳 国内股市'), ...cn.map((q) => row(q)),
    section('🌍 国外股市'), ...gl.map((q) => row(q)),
    { type: 'spacer' }, footer,
  ] };
}
