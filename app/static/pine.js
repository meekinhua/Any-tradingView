'use strict';
/* ตัวอ่าน Pine Script (v4-v6): แปลเป็น JavaScript แล้วรันทีละแท่งจากซ้ายไปขวา ไม่มีทางเห็นแท่งข้างหน้า
   PINE_CORE.compile(โค้ด) -> prog, PINE_CORE.run(prog, ข้อมูล) -> สิ่งที่ต้องวาด
   ไฟล์นี้ใช้ได้ 3 ที่: Worker (รันจริง), หน้าเว็บ (compile อย่างเดียว ไว้ดูชื่อ/เส้น), node (เทส)  ไม่แตะ DOM และ network */
(root => {
  class PineError extends Error { constructor(msg, line) { super(msg); this.line = line; } }
  const isNa = v => v === undefined || v === null || v !== v, own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /* ---------- 1. ตัดคำ ---------- */
  const OPS = ['=>', ':=', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<=', '>=', ...'?:=<>+-*/%()[],.'], GLUE = new Set(['?', ':', '=', ':=', '==', '!=', '<', '>', '<=', '>=', '+', '-', '*', '/', '%', ',', 'and', 'or', '+=', '-=', '*=', '/=', '%=']), LEAD = new Set(['?', ':', 'and', 'or', '==', '!=', '<=', '>=', '*', '/', '%', '=', ':=']);
  function lex(src) {
    const out = [], indents = [0]; let depth = 0, version = 0, long = null; // long = ข้อความ """ ที่ยังไม่ปิด
    src.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').forEach((s, n) => {
      const line = n + 1, open = long, ver = !long && s.match(/^\s*\/\/\s*@version\s*=\s*(\d+)/); if (ver) version = +ver[1];
      const esc = t => t.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t' })[c] ?? c);
      let i = 0, ind = 0; if (!open) for (; /[ \t\u00a0]/.test(s[i] ?? ''); i++) ind += s[i] === '\t' ? 4 - ind % 4 : 1;
      const row = []; const add = (t, v, raw) => row.push({ t, v, raw, line });
      if (open) { const e = s.indexOf(open.q); if (e < 0) { open.v += '\n' + s; return; } out.push({ t: 'str', v: esc(open.v + '\n' + s.slice(0, e)), line: open.line }); long = null; i = e + 3; }
      while (i < s.length) {
        const c = s[i], rest = s.slice(i); let m;
        if (/\s|\u00a0/.test(c)) { i++; continue; }
        if (rest.startsWith('//')) break;
        if (rest.startsWith('"""') || rest.startsWith("'''")) { const q = rest.slice(0, 3), e = s.indexOf(q, i + 3); if (e < 0) { long = { q, v: s.slice(i + 3), line }; break; } add('str', esc(s.slice(i + 3, e))); i = e + 3; continue; }
        if (c === '"' || c === "'") {
          let v = '', j = i + 1; for (; j < s.length && s[j] !== c; j++) if (s[j] === '\\') { j++; v += { n: '\n', t: '\t' }[s[j]] ?? s[j] ?? ''; } else v += s[j];
          if (j >= s.length) throw new PineError('ข้อความไม่มีเครื่องหมายคำพูดปิด', line); add('str', v); i = j + 1; continue;
        }
        if (m = rest.match(/^#([0-9a-fA-F]{8}|[0-9a-fA-F]{6})\b/)) { add('col', '#' + m[1].toUpperCase()); i += m[0].length; continue; }
        if (m = rest.match(/^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/)) { add('num', Number(m[0]), m[0]); i += m[0].length; continue; }
        if (m = rest.match(/^[A-Za-z_]\w*/)) { add('id', m[0]); i += m[0].length; continue; }
        const op = OPS.find(o => rest.startsWith(o)); if (!op) throw new PineError(`อ่านตัว "${c}" ไม่ออก`, line); add('op', op); i += op.length;
      }
      if (!row.length && !long) return; if (!row.length) row.push();
      const last = out.at(-1), first = row[0] ?? { t: 'str' }, glued = open || depth > 0 || last && ((last.t === 'op' || last.t === 'id') && GLUE.has(last.v) || ind % 4 !== 0 || first.t !== 'str' && LEAD.has(first.v)); // บรรทัดต่อของคำสั่งเดิม
      if (!glued) {
        if (last) out.push({ t: 'nl', line });
        if (ind > indents.at(-1)) { indents.push(ind); out.push({ t: 'in', line }); }
        while (ind < indents.at(-1)) { indents.pop(); out.push({ t: 'de', line }); }
        if (ind !== indents.at(-1)) throw new PineError('ย่อหน้าไม่ตรงกับบรรทัดก่อน', line);
      }
      for (const t of row) if (t.t === 'op') depth += '(['.includes(t.v) ? 1 : ')]'.includes(t.v) ? -1 : 0;
      out.push(...row);
    });
    if (long) throw new PineError('ข้อความ """ ไม่มีตัวปิด', long.line);
    const line = out.at(-1)?.line ?? 1; out.push({ t: 'nl', line }); while (indents.pop() > 0) out.push({ t: 'de', line }); out.push({ t: 'eof', line });
    return { toks: out, version };
  }

  /* ---------- 2. แปลงเป็นต้นไม้คำสั่ง ---------- */
  const QUAL = new Set(['const', 'simple', 'series', 'input']), WORDS = new Set(['if', 'for', 'while', 'switch']);
  function parse({ toks }) {
    let p = 0; const T = (k = 0) => toks[Math.min(p + k, toks.length - 1)], is = (v, k = 0) => { const t = T(k); return (t.t === 'op' || t.t === 'id') && t.v === v; };
    const say = t => t.t === 'nl' || t.t === 'de' || t.t === 'eof' ? 'จบบรรทัด' : t.t === 'in' ? 'ย่อหน้า' : `"${t.raw ?? t.v}"`, fail = (msg, t = T()) => { throw new PineError(msg, t.line); };
    const eat = v => is(v) ? toks[p++] : null, need = v => eat(v) ?? fail(`ตรงนี้ควรเป็น "${v}" แต่เจอ ${say(T())}`), ident = () => T().t === 'id' ? toks[p++].v : fail(`ตรงนี้ควรเป็นชื่อ แต่เจอ ${say(T())}`);
    const node = (k, o, line = T().line) => ({ k, line, ...o });
    const close = q => { let d = 0; for (; q < toks.length; q++) { const t = toks[q]; if (t.t !== 'op') continue; if ('(['.includes(t.v)) d++; else if (')]'.includes(t.v) && !--d) return q; } return -1; };
    const op = (q, v) => toks[q]?.t === 'op' && toks[q].v === v;
    function skipType(q) { // ตำแหน่งหลังชื่อชนิด หรือ -1
      if (toks[q]?.t !== 'id') return -1; q++; while (op(q, '.') && toks[q + 1]?.t === 'id') q += 2;
      if (op(q, '<')) { let d = 0; for (; q < toks.length; q++) { if (op(q, '<')) d++; else if (op(q, '>')) { if (!--d) break; } else if (toks[q].t !== 'id' && !op(q, ',') && !op(q, '.') && !op(q, '[') && !op(q, ']')) return -1; } q++; }
      if (op(q, '[') && op(q + 1, ']')) q += 2; return q;
    }
    const typeText = (a, b) => toks.slice(a, b).map(t => t.v).join('');
    function typed(q, end) { // [คุณสมบัติ] [ชนิด] ชื่อ แล้วตามด้วย end -> { type, at }
      let s = q; while (toks[s]?.t === 'id' && QUAL.has(toks[s].v) && toks[s + 1]?.t === 'id') s++;
      if (toks[s]?.t === 'id' && end(s + 1)) return { type: '', at: s };
      const e = skipType(s); return e > 0 && toks[e]?.t === 'id' && end(e + 1) ? { type: typeText(s, e), at: e } : null;
    }
    function block() { // หลัง => หรือหัวของ if/for: เยื้องเข้าไป หรือบรรทัดเดียว
      if (T().t === 'nl' && T(1).t === 'in') { p += 2; const a = body('de'); p++; return a; }
      if (T().t === 'nl') fail('ข้างในว่างเปล่า ต้องเยื้องเข้าไป 4 ช่อง'); return row();
    }
    function row() { const a = [stmt()]; while (eat(',')) a.push(stmt()); return a; }
    function body(end) { const a = []; for (;;) { while (T().t === 'nl') p++; if (T().t === end) return a; if (T().t === 'in') fail('เยื้องเกินมา'); if (T().t === 'eof' || T().t === 'de') return a; a.push(...row()); if (T().t !== 'nl' && T().t !== end && toks[p - 1]?.t !== 'de') fail(`อ่าน ${say(T())} ตรงนี้ไม่ออก`); } }
    function params() { need('('); const a = []; while (!is(')')) { const t = typed(p, q => op(q, ',') || op(q, ')') || op(q, '=')); if (!t) fail('อ่านตัวแปรของฟังก์ชันไม่ออก'); p = t.at + 1; a.push({ name: toks[t.at].v, type: t.type, def: eat('=') ? expr() : null }); if (!eat(',')) break; } need(')'); return a; }
    function stmt() {
      const t = T(), line = t.line;
      if (t.t === 'id') {
        if (t.v === 'import' && T(1).t === 'id') { p++; const user = ident(); need('/'); const name = ident(); let ver = ''; if (eat('/')) ver = toks[p++].raw; return { k: 'import', line, user, name, ver, as: eat('as') ? ident() : name }; }
        if (t.v === 'once' && T(1).t !== 'op') { let q = p; while (toks[q].t !== 'nl' && toks[q].t !== 'eof') q++; if (toks[q + 1]?.t === 'in') { p++; const c = expr(); return { k: 'once', line, c, a: block() }; } }
        if (t.v === 'export' && T(1).t === 'id') { p++; return stmt(); }
        if ((t.v === 'type' || t.v === 'enum') && T(1).t === 'id' && T(2).t === 'nl') { p++; const name = ident(); p++; return t.v === 'type' ? typeDef(name, line) : enumDef(name, line); }
        if (t.v === 'break' || t.v === 'continue') { p++; return { k: t.v, line }; }
        const method = t.v === 'method' && T(1).t === 'id' && op(p + 2, '('); if (method) p++;
        if (op(p + 1, '(') && !WORDS.has(T().v)) { const c = close(p + 1); if (c > 0 && op(c + 1, '=>')) { const name = ident(), args = params(); need('=>'); return { k: 'fn', line, name, args, body: block(), method }; } }
        const keep = (t.v === 'var' || t.v === 'varip') && T(1).t === 'id' ? toks[p++].v : ''; const d = WORDS.has(T().v) && !op(p + 1, '=') ? null : typed(p, q => op(q, '='));
        if (d) { p = d.at + 2; return { k: 'let', line, keep, type: d.type, name: toks[d.at].v, v: expr() }; }
        if (keep) fail(`หลัง ${keep} ต้องเป็น ชื่อ = ค่า`);
      }
      if (is('[')) { const c = close(p); if (c > 0 && op(c + 1, '=')) { p++; const names = []; while (!is(']')) { names.push(ident()); if (!eat(',')) break; } need(']'); need('='); return { k: 'lets', line, names, v: expr() }; } }
      const e = expr(), a = T(); if (a.t === 'op' && [':=', '+=', '-=', '*=', '/=', '%='].includes(a.v)) { if (e.k !== 'id' && e.k !== 'mem') fail('แก้ค่าได้เฉพาะตัวแปร'); p++; return { k: 'set', line, to: e, op: a.v, v: expr() }; }
      return { k: 'do', line, v: e };
    }
    function typeDef(name, line) {
      const fields = []; if (T().t === 'in') { p++; while (T().t !== 'de') { if (T().t === 'nl') { p++; continue; } if (is('varip')) p++; const e = skipType(p); if (e < 0) fail('อ่านช่องของ type ไม่ออก'); const type = typeText(p, e); p = e; fields.push({ type, name: ident(), def: eat('=') ? expr() : null }); } p++; } return { k: 'type', line, name, fields };
    }
    function enumDef(name, line) { const items = []; if (T().t === 'in') { p++; while (T().t !== 'de') { if (T().t === 'nl') { p++; continue; } const n = ident(); items.push([n, eat('=') ? toks[p++].v : n]); } p++; } return { k: 'enum', line, name, items }; }
    function expr() {
      const line = T().line;
      if (T().t === 'id' && !op(p + 1, '=')) {
        if (eat('if')) { const c = expr(), a = block(); let b = null; const q = p; while (T().t === 'nl') p++; if (is('else')) { p++; b = is('if') ? [{ k: 'do', line: T().line, v: expr() }] : block(); } else p = q; return { k: 'if', line, c, a, b }; }
        if (is('while')) { p++; const c = expr(); return { k: 'while', line, c, a: block() }; }
        if (is('for')) {
          p++; if (is('[')) { p++; const i = ident(); need(','); const v = ident(); need(']'); need('in'); const o = expr(); return { k: 'each', line, i, v, o, a: block() }; }
          if (is('in', 1)) { const v = ident(); p++; const o = expr(); return { k: 'each', line, v, o, a: block() }; }
          const t = typed(p, q => op(q, '=')); if (!t) fail('อ่าน for ไม่ออก'); p = t.at + 2; const from = expr(); need('to'); const to = expr(), by = eat('by') ? expr() : null; return { k: 'for', line, v: toks[t.at].v, from, to, by, a: block() };
        }
        if (is('switch')) {
          p++; const on = T().t === 'nl' ? null : expr(), cases = []; if (T().t !== 'nl' || T(1).t !== 'in') fail('switch ต้องมีกรณีข้างใน'); p += 2;
          for (;;) { while (T().t === 'nl') p++; if (T().t === 'de') { p++; break; } const c = is('=>') ? null : expr(); need('=>'); cases.push({ c, a: block() }); } return { k: 'switch', line, on, cases };
        }
      }
      return tern();
    }
    function tern() { const c = bin(0); if (!is('?')) return c; const line = toks[p++].line, a = tern(); need(':'); return { k: 'tern', line, c, a, b: tern() }; }
    const LEVEL = [['or'], ['and'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
    function bin(l) { if (l === LEVEL.length) return unary(); let a = bin(l + 1); while (LEVEL[l].some(o => is(o))) { const t = toks[p++]; a = { k: 'bin', line: t.line, op: t.v, a, b: bin(l + 1) }; } return a; }
    function unary() { for (const o of ['-', '+', 'not']) if (is(o)) { const line = toks[p++].line; return { k: 'un', line, op: o, a: unary() }; } return post(); }
    function args() { need('('); const a = []; while (!is(')')) { const n = T().t === 'id' && op(p + 1, '=') ? (p += 2, toks[p - 2].v) : null; a.push({ n, v: expr() }); if (!eat(',')) break; } need(')'); return a; }
    function post() {
      let e = prim();
      for (;;) {
        const line = T().line;
        if (is('.') && T(1).t === 'id') { p += 2; e = { k: 'mem', line, o: e, name: toks[p - 1].v }; }
        else if (is('(')) e = { k: 'call', line, f: e, args: args() };
        else if (is('[')) { p++; const i = expr(); need(']'); e = { k: 'idx', line, o: e, i }; }
        else if (is('<') && e.k === 'mem' && e.name === 'new' && e.o.k === 'id' && ['array', 'map', 'matrix'].includes(e.o.name)) { const q = skipType(p - 1); if (q > 0 && op(q, '(')) { e.type = typeText(p + 1, q - 1); p = q; } else return e; }
        else return e;
      }
    }
    function prim() {
      const t = T(); if (t.t === 'num' || t.t === 'str' || t.t === 'col') { p++; return { k: t.t, line: t.line, v: t.v, int: t.t === 'num' && /^\d+$/.test(t.raw) }; }
      if (t.t === 'id') { p++; return { k: 'id', line: t.line, name: t.v }; }
      if (eat('(')) { const e = expr(); need(')'); return { k: 'par', line: t.line, a: e }; }
      if (eat('[')) { const a = []; while (!is(']')) { a.push(expr()); if (!eat(',')) break; } need(']'); return { k: 'tup', line: t.line, a }; }
      return fail(`อ่าน ${say(t)} ตรงนี้ไม่ออก`);
    }
    const all = body('eof'); if (T().t !== 'eof') fail(`อ่าน ${say(T())} ตรงนี้ไม่ออก`); return all;
  }

  /* ---------- 3. ชื่อที่ Pine มีให้ ---------- */
  // ลำดับช่องของแต่ละคำสั่ง (ใช้จับคู่ตอนเรียกแบบใส่ชื่อ)
  const INP = ' tooltip inline group confirm display active', DISP = ' display format precision force_overlay';
  const SIG = Object.fromEntries(`indicator:title shorttitle overlay format precision scale max_bars_back timeframe timeframe_gaps explicit_plot_zorder max_lines_count max_labels_count max_boxes_count calc_bars_count max_polylines_count dynamic_requests behind_chart linktoseries
strategy:title shorttitle overlay format precision scale pyramiding calc_on_order_fills calc_on_every_tick max_bars_back backtest_fill_limits_assumption default_qty_type default_qty_value initial_capital currency slippage commission_type commission_value process_orders_on_close close_entries_rule margin_long margin_short explicit_plot_zorder max_lines_count max_labels_count max_boxes_count calc_bars_count risk_free_rate use_bar_magnifier fill_orders_on_standard_ohlc max_polylines_count dynamic_requests behind_chart calc_on_every_history_tick
input:defval title tooltip inline group display active type minval maxval confirm step options
input.int:defval title minval maxval step${INP} options
input.float:defval title minval maxval step${INP} options
input.bool:defval title${INP}
input.color:defval title${INP}
input.source:defval title${INP}
input.string:defval title options${INP}
input.timeframe:defval title options${INP}
input.session:defval title options${INP}
input.enum:defval title options${INP}
input.symbol:defval title${INP}
input.price:defval title${INP}
input.time:defval title${INP}
input.text_area:defval title tooltip group confirm display active
plot:series title color linewidth style trackprice histbase offset join editable show_last${DISP} linestyle transp
plotshape:series title style location color offset text textcolor editable size show_last${DISP} transp
plotchar:series title char location color offset text textcolor editable size show_last${DISP} transp
plotarrow:series title colorup colordown offset minheight maxheight editable show_last${DISP} transp
plotcandle:open high low close title color wickcolor editable show_last bordercolor${DISP}
plotbar:open high low close title color editable show_last${DISP}
hline:price title color linestyle linewidth editable display
fill:plot1 plot2 color title editable show_last fillgaps display transp
fill2:plot1 plot2 top_value bottom_value top_color bottom_color title display fillgaps
bgcolor:color offset editable show_last title display force_overlay transp
barcolor:color offset editable show_last title display
request.security:symbol timeframe expression gaps lookahead ignore_invalid_symbol currency calc_bars_count
request.security_lower_tf:symbol timeframe expression ignore_invalid_symbol currency ignore_invalid_timeframe calc_bars_count
label.new:x y text xloc yloc color style textcolor size textalign tooltip text_font_family force_overlay text_formatting
line.new:x1 y1 x2 y2 xloc extend color style width force_overlay
box.new:left top right bottom border_color border_width border_style extend xloc bgcolor text text_size text_color text_halign text_valign text_wrap text_font_family force_overlay text_formatting
polyline.new:points curved closed xloc line_color fill_color line_style line_width force_overlay
linefill.new:line1 line2 color
table.new:position columns rows bgcolor frame_color frame_width border_color border_width force_overlay
table.cell:table_id column row text width height text_color text_halign text_valign text_size bgcolor tooltip text_font_family text_formatting
table.merge_cells:table_id start_column start_row end_column end_row
table.clear:table_id start_column start_row end_column end_row
chart.point.new:time index price
chart.point.from_index:index price
chart.point.from_time:time price
chart.point.now:price
color.new:color transp
color.rgb:red green blue transp
color.from_gradient:value bottom_value top_value bottom_color top_color
ta.sma:source length
ta.ema:source length
ta.rma:source length
ta.wma:source length
ta.vwma:source length
ta.hma:source length
ta.swma:source
ta.alma:series length offset sigma floor
ta.rsi:source length
ta.atr:length
ta.tr:handle_na
ta.stoch:source high low length
ta.macd:source fastlen slowlen siglen
ta.bb:series length mult
ta.bbw:series length mult
ta.kc:series length mult useTrueRange
ta.kcw:series length mult useTrueRange
ta.cci:source length
ta.mfi:series length
ta.wpr:length
ta.cmo:series length
ta.tsi:source short_length long_length
ta.cog:source length
ta.mom:source length
ta.roc:source length
ta.change:source length
ta.cum:source
ta.highest:source length
ta.lowest:source length
ta.highestbars:source length
ta.lowestbars:source length
ta.max:source
ta.min:source
ta.crossover:source1 source2
ta.crossunder:source1 source2
ta.cross:source1 source2
ta.valuewhen:condition source occurrence
ta.barssince:condition
ta.pivothigh:source leftbars rightbars
ta.pivotlow:source leftbars rightbars
ta.stdev:source length biased
ta.variance:source length biased
ta.dev:source length
ta.median:source length
ta.mode:source length
ta.range:source length
ta.percentrank:source length
ta.percentile_linear_interpolation:source length percentage
ta.percentile_nearest_rank:source length percentage
ta.correlation:source1 source2 length
ta.linreg:source length offset
ta.rising:source length
ta.falling:source length
ta.supertrend:factor atrPeriod
ta.dmi:diLength adxSmoothing
ta.sar:start inc max
ta.vwap:source anchor stdev_mult
math.sum:source length
math.round:number precision
math.round_to_mintick:number
math.random:min max seed
math.pow:base exponent
nz:source replacement
fixnan:source
time:timeframe session timezone bars_back timeframe_bars_back
time_close:timeframe session timezone bars_back timeframe_bars_back
timestamp:a b c d e f g
timeframe.change:timeframe
timeframe.in_seconds:timeframe
timeframe.from_seconds:seconds
str.tostring:value format
str.format_time:time format timezone
str.substring:source begin_pos end_pos
str.replace:source target replacement occurrence
str.replace_all:source target replacement
str.split:string separator
str.contains:source str
str.pos:source str
str.startswith:source str
str.endswith:source str
str.match:source regex
str.repeat:source repeat separator
array.new:size initial_value
array.sort:id order sort_field
array.sort_indices:id order sort_field
array.binary_search:id val sort_field
array.binary_search_leftmost:id val sort_field
array.binary_search_rightmost:id val sort_field
matrix.sort:id column order sort_field
array.join:id separator
array.slice:id index_from index_to
array.insert:id index value
array.set:id index value
array.get:id index
array.push:id value
array.fill:id value index_from index_to
array.stdev:id biased
array.variance:id biased
matrix.new:rows columns initial_value
alertcondition:condition title message
strategy.entry:id direction qty limit stop oca_name oca_type comment when alert_message disable_alert
strategy.order:id direction qty limit stop oca_name oca_type comment when alert_message disable_alert
strategy.exit:id from_entry qty qty_percent profit limit loss stop trail_price trail_points trail_offset oca_name comment when comment_profit comment_loss comment_trailing alert_message alert_profit alert_loss alert_trailing disable_alert
strategy.close:id comment qty qty_percent alert_message immediately disable_alert when
strategy.close_all:comment alert_message immediately disable_alert when
strategy.cancel:id when
strategy.cancel_all:when
strategy.risk.allow_entry_in:value
strategy.default_entry_qty:fill_price
ta.rci:source length
ta.pivot_point_levels:type anchor developing
alert:message freq
max_bars_back:var num
iff:condition then _else`.split('\n').map(l => { const i = l.indexOf(':'); return [l.slice(0, i), l.slice(i + 1).split(' ')]; }));
  for (const t of ['float', 'int', 'bool', 'color', 'string', 'line', 'label', 'box', 'table', 'linefill']) SIG['array.new_' + t] = SIG['array.new'];
  for (const f of ['hour', 'minute', 'second', 'dayofmonth', 'dayofweek', 'month', 'year', 'weekofyear']) SIG[f] = ['time', 'timezone'];

  // ค่าคงที่ที่เป็นแค่ชื่อ เช่น size.small ใช้ข้อความชื่อตัวเองแทน
  const NAMES = /^(size|shape|location|xloc|yloc|extend|position|text|format|barmerge|currency|order|scale|font|adjustment|alert|session|earnings|dividends|splits|settlement_as_close|backadjustment)\.\w+$|^(plot|line|label|hline)\.(style|linestyle)_\w+$|^strategy\.(long|short|cash|fixed|percent_of_equity|direction\.\w+|commission\.\w+|oca\.\w+)$|^input\.(bool|integer|float|string|resolution|source|symbol|session|color|time|price)$/;
  const COLORS = { aqua: '#00BCD4', black: '#363A45', blue: '#2962FF', fuchsia: '#E040FB', gray: '#787B86', green: '#4CAF50', lime: '#00E676', maroon: '#880E4F', navy: '#311B92', olive: '#808000', orange: '#FF9800', purple: '#9C27B0', red: '#F23645', silver: '#B2B5BE', teal: '#089981', white: '#FFFFFF', yellow: '#FDD835' };
  const DISPLAY = { none: 0, pane: 1, data_window: 2, price_scale: 4, status_line: 8, all: 15 }, DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const SERIES = ['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'time'];
  const VARS = { ...Object.fromEntries(SERIES.map(s => [s, `D.${s}[I]`])), na: 'NaN', true: 'true', false: 'false', bar_index: 'I', n: 'I', last_bar_index: 'R.last', last_bar_time: 'D.time[R.last]', timenow: 'R.env.now', time_close: 'R.shut(I)', time_tradingday: 'R.floor(D.time[I],"D")',
    'barstate.isfirst': '(I===0)', 'barstate.islast': '(I===R.last)', 'barstate.ishistory': '(I<R.last)', 'barstate.isrealtime': '(I===R.last)', 'barstate.isnew': 'true', 'barstate.isconfirmed': '(I<R.last)', 'barstate.islastconfirmedhistory': '(I===R.last-1)',
    'syminfo.tickerid': 'R.env.symbol', 'syminfo.ticker': 'R.env.symbol', 'syminfo.root': 'R.env.symbol', tickerid: 'R.env.symbol', ticker: 'R.env.symbol', 'syminfo.main_tickerid': 'R.env.symbol', 'syminfo.prefix': '""', 'syminfo.description': '(R.env.desc??"")', 'syminfo.mintick': 'R.tick', 'syminfo.minmove': '1', 'syminfo.pricescale': 'Math.round(1/R.tick)', 'syminfo.pointvalue': '1', 'syminfo.currency': '"USD"', 'syminfo.basecurrency': '""', 'syminfo.type': '(R.env.kind??"")', 'syminfo.timezone': '"Etc/UTC"', 'syminfo.session': '"24x7"', 'syminfo.volumetype': '"tick"', 'syminfo.country': '""', 'syminfo.sector': '""', 'syminfo.industry': '""',
    'timeframe.period': 'R.tf', 'timeframe.main_period': 'R.tf', period: 'R.tf', 'timeframe.multiplier': 'R.mult', 'timeframe.isintraday': 'R.intra', 'timeframe.isminutes': 'R.intra', 'timeframe.isseconds': 'false', 'timeframe.isticks': 'false', 'timeframe.isdaily': 'R.tf.endsWith("D")', 'timeframe.isweekly': 'R.tf.endsWith("W")', 'timeframe.ismonthly': 'R.tf.endsWith("M")', 'timeframe.isdwm': '!R.intra',
    'session.ismarket': 'true', 'session.ispremarket': 'false', 'session.ispostmarket': 'false', 'session.isfirstbar': 'R.newDay(I)', 'session.isfirstbar_regular': 'R.newDay(I)',
    'chart.bg_color': 'R.env.bg', 'chart.fg_color': 'R.env.fg', 'chart.is_standard': 'true', 'chart.is_heikinashi': 'false', 'chart.is_renko': 'false', 'chart.is_range': 'false', 'chart.is_kagi': 'false', 'chart.is_linebreak': 'false', 'chart.is_pnf': 'false', 'chart.left_visible_bar_time': 'D.time[0]', 'chart.right_visible_bar_time': 'D.time[R.last]',
    'math.pi': 'Math.PI', 'math.e': 'Math.E', 'math.phi': '1.618033988749895', 'math.rphi': '0.6180339887498949',
    'label.all': 'R.all("label")', 'line.all': 'R.all("line")', 'box.all': 'R.all("box")', 'table.all': 'R.all("table")', 'polyline.all': 'R.all("polyline")', 'linefill.all': 'R.all("linefill")', 'strategy.closedtrades.first_index': '0', 'strategy.opentrades.capital_held': 'R.st.get("capital_held")' };
  for (const [k, v] of Object.entries(COLORS)) VARS['color.' + k] = JSON.stringify(v);
  for (const [k, v] of Object.entries(DISPLAY)) VARS['display.' + k] = String(v);
  DAYS.forEach((d, i) => { VARS['dayofweek.' + d] = String(i + 1); });
  const COLOR5 = { 'color.red': '#FF5252', 'color.teal': '#00897B', 'color.yellow': '#FFEB3B' };
  Object.assign(VARS, { bid: 'NaN', ask: 'NaN', aggressor_side: 'NaN', 'aggressor.buy': '1', 'aggressor.sell': '2', 'timeframe.period': 'R.period', 'timeframe.main_period': 'R.period' });
  const LIVEVAR = ['ta.tr', 'ta.vwap', 'ta.obv', 'ta.accdist', 'ta.pvt', 'ta.nvi', 'ta.pvi', 'ta.wad', 'ta.wvad', 'ta.iii', 'hour', 'minute', 'second', 'dayofmonth', 'dayofweek', 'month', 'year', 'weekofyear']; // ชื่อเดียวเป็นได้ทั้งตัวแปรและฟังก์ชัน
  const STATE = new Set(['fixnan', 'math.sum', 'timeframe.change']); // ฟังก์ชันที่ต้องจำค่าจากแท่งก่อน (ta.* ทุกตัวด้วย)
  const stateful = n => n.startsWith('ta.') || STATE.has(n);
  const PLOTS = ['plot', 'plotshape', 'plotchar', 'plotarrow', 'plotcandle', 'plotbar', 'hline', 'fill', 'bgcolor', 'barcolor'], RAW = ['label.new', 'line.new', 'box.new'], CAST = ['int', 'float', 'bool', 'string', 'color', 'line', 'label', 'box', 'table', 'linefill', 'polyline'];
  const OLD = { study: 'indicator', security: 'request.security', tostring: 'str.tostring', tonumber: 'str.tonumber', rsi: 'ta.rsi', tickerid: 'ticker.new', heikinashi: 'ticker.heikinashi', renko: 'ticker.renko', linebreak: 'ticker.linebreak', kagi: 'ticker.kagi', pointfigure: 'ticker.pointfigure', financial: 'request.financial', quandl: 'request.quandl', dividends: 'request.dividends', earnings: 'request.earnings', splits: 'request.splits' }; // ชื่อใน v4
  const NEEDS = 'ใช้ไม่ได้ในโปรแกรมนี้';

  /* ---------- 4. แปลเป็น JavaScript ---------- */
  let known = null; // ชื่อฟังก์ชันทั้งหมดใน lib
  function shelve(tree, libs, deep = 0) { // เอาโค้ดของ library มารวมในสคริปต์ ตั้งชื่อใหม่เป็น ชื่อย่อ__ชื่อเดิม กันชนกัน
    const has = tree.filter(n => n.k === 'import'); if (!has.length) return tree; if (deep > 5) throw new PineError('library เรียกกันเองไม่จบ', has[0].line);
    const each = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(x => each(x, f)); if (n.k && f(n) === false) return; for (const k in n) if (typeof n[k] === 'object') each(n[k], f); }, turn = (n, to) => { for (const k in n) delete n[k]; Object.assign(n, to); }, out = [];
    for (const m of has) {
      const code = own(libs, m.name) ? libs[m.name] : null; if (!code) { const e = new PineError(`สคริปต์นี้เรียกใช้ library ชื่อ ${m.name} ของ ${m.user} เปิดหน้า library นั้นใน TradingView ก๊อปโค้ดมาวางที่นี่ก่อน แล้ววางสคริปต์นี้อีกครั้ง`, m.line); e.lib = m.name; throw e; }
      let sub; try { sub = shelve(parse(lex(code)), libs, deep + 1); } catch (e) { if (!e.lib) e.message = `ใน library ${m.name} บรรทัด ${e.line}: ${e.message}`, e.line = m.line; throw e; }
      sub = sub.filter(n => ['fn', 'type', 'enum', 'let', 'lets'].includes(n.k)); const names = new Set(sub.flatMap(n => n.k === 'lets' ? n.names : [n.name])), pre = x => names.has(x) ? `${m.as}__${x}` : x;
      const rename = (n, hide) => each(n, x => { if (x.k === 'fn' && x !== n) return true; if (x.k === 'id' && !hide.has(x.name)) x.name = pre(x.name); });
      for (const n of sub) { const hide = new Set(); if (n.k === 'fn') { n.args.forEach(a => { hide.add(a.name); a.type = a.type.replace(/^\w+/, pre); }); each(n.body, x => { if (x.k === 'let') hide.add(x.name); if (x.k === 'lets') x.names.forEach(v => hide.add(v)); if (['for', 'each'].includes(x.k)) { hide.add(x.v); if (x.i) hide.add(x.i); } }); n.plain = n.plain ?? n.name; } rename(n, hide); if (n.k === 'lets') n.names = n.names.map(pre); else n.name = pre(n.name); }
      out.push(...sub); each(tree, x => { if (x.k === 'mem' && x.o.k === 'id' && x.o.name === m.as && names.has(x.name)) turn(x, { k: 'id', line: x.line, name: pre(x.name) }); });
    }
    return [...out, ...tree.filter(n => n.k !== 'import')];
  }
  function compile(src, libs = {}) {
    const L = lex(src), version = L.version || 4, tree = shelve(parse(L), libs); known ??= new Set(Object.keys(lib(null)));
    const top = [], plots = [], secs = [], inputs = [], notes = new Set(), bad = new Map(), funcs = new Map(), types = new Map(), enums = new Map(), indexed = new Set(), calls = { alert: false, conds: [] }; let uid = 0, meta = null, fnDepth = 0;
    const fail = (msg, n) => { throw new PineError(msg, n.line); }, str = JSON.stringify, id = () => ++uid;
    const walk = (n, f) => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) return n.forEach(x => walk(x, f)); if (n.k) f(n); for (const k in n) if (typeof n[k] === 'object') walk(n[k], f); };
    walk(tree, n => { if (n.k === 'idx' && n.o.k === 'id') indexed.add(n.o.name); if (n.k === 'type') types.set(n.name, n); if (n.k === 'enum') enums.set(n.name, n); });
    // ตัวแปรระดับนอกสุดตัวไหนมาจากตัวไหน ใช้ดูว่า request.security ตัวหนึ่งต้องใช้ผลของอีกตัวหรือไม่
    const uses = new Map(); { const add = (name, n) => { const s = uses.get(name) ?? uses.set(name, []).get(name); s.push(n); }, dig = (list, cond) => { for (const n of list ?? []) { if (n.k === 'let') { add(n.name, [n.v, cond]); inner(n.v, cond); } else if (n.k === 'lets') n.names.forEach(x => add(x, [n.v, cond])); else if (n.k === 'set') { let o = n.to; while (o.k === 'mem') o = o.o; if (o.k === 'id') add(o.name, [n.v, cond]); } else if (n.k === 'fn') add(n.name, n.body); else if (n.k === 'do') inner(n.v, cond); } },
      inner = (n, cond) => { if (n?.k === 'if') { dig(n.a, [cond, n.c]); dig(n.b, [cond, n.c]); } else if (n?.k === 'for' || n?.k === 'while' || n?.k === 'each') dig(n.a, [cond, n.c, n.from, n.to, n.o]); else if (n?.k === 'switch') n.cases.forEach(c => dig(c.a, [cond, n.on, c.c])); }; dig(tree); }
    const reach = n => { const seen = new Set(), found = new Set(), go = x => walk(x, m => { if (m.sec !== undefined) found.add(m.sec); if (m.k === 'id' && !seen.has(m.name)) { seen.add(m.name); go(uses.get(m.name)); } }); go(n); return found; };

    const scope = up => ({ up, m: new Map() }); let S = scope(null);
    const find = name => { for (let s = S; s; s = s.up) if (s.m.has(name)) return s.m.get(name); return null; };
    const inScope = f => { const was = S; S = scope(was); try { return f(); } finally { S = was; } };
    const inFn = () => fnDepth > 0;
    function declare(name, keep) { // -> { js, hist, head } ; ในฟังก์ชัน ค่าที่ต้องจำอยู่ใน $ ของจุดที่เรียก
      const n = id(), v = { js: keep && inFn() ? `$.v${n}` : `v_${name}_${n}`, hist: null, open: false };
      if (indexed.has(name)) { v.hist = inFn() ? `($.h${n}??=[-1])` : `h${n}`; if (!inFn()) top.push(`const h${n}=[-1];`); }
      if (!inFn()) top.push(`let ${v.js};`); v.local = inFn() && !keep; S.m.set(name, v); return v;
    }
    const store = v => v.hist ? `hs(${v.hist},${v.js});` : '';
    const path = n => n.k === 'id' ? n.name : n.k === 'mem' ? (o => o && `${o}.${n.name}`)(path(n.o)) : null;
    const root = n => n.k === 'mem' ? root(n.o) : n.k === 'id' ? n.name : null;

    function ex(n) {
      switch (n.k) {
        case 'raw': return n.js; case 'num': return String(n.v); case 'str': case 'col': return str(n.v); case 'par': return `(${ex(n.a)})`; case 'tup': return `[${n.a.map(ex).join(',')}]`;
        case 'un': return n.op === 'not' ? `!(${ex(n.a)})` : `(${n.op}(${ex(n.a)}))`;
        case 'tern': return `((${ex(n.c)})?(${ex(n.a)}):(${ex(n.b)}))`;
        case 'bin': return binary(n);
        case 'id': case 'mem': return name(n);
        case 'idx': return history(n);
        case 'call': return call(n);
        default: return fail('คำสั่งนี้ต้องอยู่หลัง = หรือขึ้นบรรทัดใหม่', n);
      }
    }
    function binary(n) {
      const a = ex(n.a), b = ex(n.b), o = n.op;
      if (o === 'and' || o === 'or') { let late = false; if (version < 6) walk(n.b, m => { if (m.k === 'call') late = true; }); return late ? `(${o === 'and' ? 'AND' : 'OR'}(${a},${b}))` : `(${a}${o === 'and' ? '&&' : '||'}${b})`; } // ก่อน v6 คิดทั้งสองฝั่งเสมอ
      if (o === '==') return `(${a}===${b})`; if (o === '!=') return `NE(${a},${b})`;
      if (o === '/' && version < 6 && n.a.int && n.b.int) return `Math.trunc(${a}/${b})`;
      return `(${a}${o}${b})`;
    }
    function name(n) {
      const r = root(n), v = r && find(r);
      if (n.k === 'id') { if (v) return v.js; } else if (v || !r) return `fd(${ex(n.o)},${str(n.name)})`;
      const p = path(n), e = n.k === 'mem' && n.o.k === 'id' && enums.get(n.o.name);
      if (e) { if (!e.items.some(x => x[0] === n.name)) fail(`ไม่มี ${p}`, n); return str(p); }
      if (version < 6 && own(COLOR5, p)) return str(COLOR5[p]);
      if (own(VARS, p)) return VARS[p];
      if (p.startsWith('tile.')) { notes.add('tile'); return '""'; }
      if (p.startsWith('syminfo.')) return 'NaN';
      if (LIVEVAR.includes(p)) return `B[${str(p)}](${stateful(p) ? slot() : ''})`;
      if (NAMES.test(p)) return str(p);
      if (/^strategy\.\w+$/.test(p)) return `R.st.get(${str(p.slice(9))})`;
      if (n.k === 'mem' && path(n.o) && !path(n.o).includes('.') && !/^(ta|math|str|array|request|syminfo|barstate|timeframe|chart|color|display|input|map|matrix|ticker|dayofweek)$/.test(r)) fail(`ไม่รู้จัก ${r}`, n);
      if (version < 4) { if (own(COLOR5, 'color.' + p)) return str(COLOR5['color.' + p]); if (/^(line|stepline|histogram|cross|circles|columns|area|linebr|areabr)$/.test(p)) return str('plot.style_' + p); if (/^(dotted|dashed|solid)$/.test(p)) return str('hline.style_' + p); }
      if (version < 5 && LIVEVAR.includes('ta.' + p)) return `B[${str('ta.' + p)}](${stateful('ta.' + p) ? slot() : ''})`; if (version < 5 && { tickerid: 1, ticker: 1, period: 1, interval: 1, isintraday: 1, isdaily: 1, isweekly: 1, ismonthly: 1 }[p]) return VARS[{ tickerid: 'syminfo.tickerid', ticker: 'syminfo.ticker', period: 'timeframe.period', interval: 'timeframe.multiplier' }[p] ?? 'timeframe.' + p];
      return fail(funcs.has(p) ? `${p} เป็นฟังก์ชัน ต้องมีวงเล็บ` : `ไม่รู้จัก ${p}`, n);
    }
    let hold = null; const pre = [], owner = () => hold ?? (inFn() ? '$' : ''); // hold = กล่องความจำของ request.security แต่ละครั้ง
    const slot = () => { const n = id(), o = owner(); if (o) return `(${o}.s${n}??={})`; top.push(`const s${n}={};`); return `s${n}`; };
    function history(n) {
      const o = n.o.k === 'par' ? n.o.a : n.o, i = ex(n.i);
      if (o.k === 'id') { const v = find(o.name); if (v) return `hg(${v.hist},${i})`; if (SERIES.includes(o.name)) return `at(D.${o.name},I-(${i}))`; if (o.name === 'bar_index') return `at(D.index,I-(${i}))`; }
      const base = path(o); if (base && !find(root(o)) && !funcs.has(base) && (LIVEVAR.includes(base) || version < 5 && LIVEVAR.includes('ta.' + base) || /^strategy\.\w+$/.test(base) && !NAMES.test(base) || own(VARS, base) && /\(/.test(VARS[base]))) { const deep = fnDepth, was = hold; fnDepth = 0; hold = null; const h = `h${id()}`; top.push(`const ${h}=[-1];`); pre.push(`hs(${h},${ex(o)});`); fnDepth = deep; hold = was; return `hg(${h},${i})`; }
      const w = owner(), h = w ? `(${w}.h${id()}??=[-1])` : (top.push(`const h${id()}=[-1];`), `h${uid}`); return `hx(${h},${ex(o)},${i})`;
    }
    // จับคู่ค่าที่ส่งเข้ากับช่อง -> [ข้อความ JS หรือ undefined ตามลำดับช่อง]
    function match(sig, args, n, what) {
      const out = []; let pos = 0;
      for (const a of args) { let i = a.n === null ? pos++ : sig.indexOf(a.n === 'long' ? 'direction' : a.n); if (i < 0) fail(`${what} ไม่มีช่องชื่อ ${a.n}`, n); if (a.n === null && i >= sig.length) fail(`${what} ใส่ค่าเกิน (รับได้ ${sig.length})`, n); out[i] = a.v; } return out;
    }
    const list = out => Array.from(out, x => x ? ex(x) : 'undefined').join(',');
    const LEN = /length|len$|period$|bars$|smoothing$|occurrence$/i, whole = (p, i, v) => (p.startsWith('ta.') || p === 'math.sum') && own(SIG, p) && LEN.test(SIG[p][i] ?? '') && v.k !== 'num' ? `B.len(${ex(v)})` : ex(v); // 55 / 2 แท่ง = 27 แท่ง
    const lit = n => { // ค่าที่รู้ได้โดยไม่ต้องรัน
      if (!n) return undefined; if (n.k === 'num' || n.k === 'str' || n.k === 'col') return n.v; if (n.k === 'par') return lit(n.a); if (n.k === 'un' && n.op === '-') return -lit(n.a); if (n.k === 'bin' && n.op === '+') { const a = lit(n.a), b = lit(n.b); return a === undefined || b === undefined ? undefined : a + b; }
      const p = path(n); if (p === 'true') return true; if (p === 'false') return false; if (p && !find(root(n))) { if (NAMES.test(p)) return p; if (/^display\./.test(p)) return DISPLAY[p.slice(8)]; } return undefined;
    };
    function call(n) {
      const f = n.f, r = root(f), v = r && find(r); let p = path(f), args = n.args;
      if (f.k === 'mem' && (!p || v) && !(p && known.has(p) && args.length)) return method(n, f);
      if (!p) fail('เรียกใช้แบบนี้ไม่ได้', n);
      if (f.k === 'mem' && !v && !known.has(p) && own(VARS, path(f.o) ?? '') && !['ticker', 'n'].includes(path(f.o))) return method(n, f); // label.all.size(), close.myMethod()
      if (version < 5 && p === 'offset' && !funcs.has(p) && args.length === 2) return ex({ k: 'idx', line: n.line, o: args[0].v, i: args[1].v });
      if (funcs.has(p) && !funcs.get(p).every(x => x.method && !args.length)) return userCall(funcs.get(p), args, n, p);
      const [tn, act] = p.split('.');
      if (types.has(tn) && act === 'new' && f.k === 'mem') { const t = types.get(tn), a = match(t.fields.map(x => x.name), args, n, p); return `N_${tn}(${list(a)})`; }
      if (types.has(tn) && act === 'copy') return `B.copyOf(${ex(args[0].v)})`;
      p = OLD[p] ?? p; if (!p.includes('.') && !known.has(p) && !own(SIG, p)) for (const s of /^(max|min)$/.test(p) ? ['math.'] : ['ta.', 'math.', 'str.']) if (known.has(s + p)) { p = s + p; break; } // ชื่อ v4
      if (p === 'indicator' || p === 'strategy') return head(p, args, n);
      if (p === 'library') fail('นี่คือ library ไม่ใช่ indicator เอามาวาดบนกราฟไม่ได้', n);
      if (p === 'input' || p.startsWith('input.')) return input(p, args, n);
      if (PLOTS.includes(p)) return plot(p, args, n);
      if (p === 'request.security' || p === 'request.security_lower_tf') {
        const a = match(SIG[p], args, n, p), k = n.sec = secs.length; if (!a[2]) fail(`${p} ต้องมี symbol, timeframe และค่าที่จะเอา`, n); secs.push(null); const who = owner(), was = hold, box = `Q${id()}`, from = `${a[0] ? ex(a[0]) : '""'},${a[1] ? ex(a[1]) : '""'}`; hold = box; const want = wrap(ex(a[2])); hold = was; const code = `R.sec(${k},${who || 'null'},${from},${box}=>${want},${p.endsWith('tf') ? `0,0,${a[2].k === 'tup' ? a[2].a.length + 1 : 1}` : `${a[3] ? ex(a[3]) : 0},${a[4] ? ex(a[4]) : 0},0`})`; secs[k] = a[2]; return code;
      }
      if (p === 'alert' || p === 'alertcondition') { // k = จุดที่เรียก ใช้แยกว่าแท่งนี้จุดนี้เตือนไปแล้วหรือยัง
        const a = match(SIG[p], args, n, p), k = id(); notes.add('alert'); if (p === 'alert') { calls.alert = true; return `R.tell('alert',${k},true,"",${a[0] ? ex(a[0]) : '""'},${a[1] ? ex(a[1]) : '""'})`; }
        const at = calls.conds.length, t = lit(a[1]); calls.conds.push(t ? String(t) : `เงื่อนไข ${at + 1}`); return `R.tell('cond',${at},${a[0] ? ex(a[0]) : 'false'},${str(calls.conds[at])},${a[2] ? ex(a[2]) : '""'},"")`;
      }
      if (p.startsWith('strategy.risk.') && !known.has(p)) { notes.add(p); return 'NaN'; }
      if (p.startsWith('tile.')) { notes.add('tile'); return '({$:"tile"})'; }
      if (RAW.includes(p)) return `R.draw(${str(p.split('.')[0])},[${args.filter(a => a.n === null).map(a => ex(a.v)).join(',')}],{${args.filter(a => a.n !== null).map(a => { if (!SIG[p].includes(a.n) && !['point', 'first_point', 'second_point', 'top_left', 'bottom_right'].includes(a.n)) fail(`${p} ไม่มีช่องชื่อ ${a.n}`, n); return `${a.n}:${ex(a.v)}`; }).join(',')}})`;
      if (CAST.includes(p) && args.length === 1) return `B.cast(${str(p)},${ex(args[0].v)})`;
      if (/^(request|ticker)\./.test(p) && !known.has(p)) { notes.add(p); return 'NaN'; }
      if (!known.has(p)) { bad.set(p, n.line); return 'NaN'; }
      const a = args.some(x => x.n !== null) ? (own(SIG, p) ? Array.from(match(SIG[p], args, n, p), (x, i) => x ? whole(p, i, x) : 'undefined').join(',') : args.map(x => ex(x.v)).join(',')) : args.map((x, i) => whole(p, i, x.v)).join(',');
      return `B[${str(p)}](${[stateful(p) ? slot() : '', a].filter(Boolean).join(',')})`;
    }
    const wrap = s => s.startsWith('{') ? `(${s})` : s, kid = () => { const o = owner(), n = id(); if (o) return `(${o}.c${n}??={p:(${o}.p??"")+"/${n}"})`; top.push(`const c${n}={p:"/${n}"};`); return `c${n}`; };
    const fits = (f, args) => args.length <= f.args.length && args.every(a => a.n === null || f.args.some(x => x.name === a.n)) && f.args.every((x, i) => x.def || i < args.length || args.some(a => a.n === x.name));
    function userCall(fs, args, n, name) {
      const fit = fs.filter(f => fits(f, args));
      if (!fit.length) fail(`${name} ใส่ค่าไม่ครบหรือเกิน`, n);
      const f = fit[0], a = match(f.args.map(x => x.name), args, n, name), full = Array.from({ length: f.args.length }, (_, i) => a[i] ? ex(a[i]) : ex(f.args[i].def)).join(',');
      return fit.length > 1 ? `B.pick([${fit.map(x => `[${str(x.args[0]?.type ?? '')},${x.js}]`).join(',')}],${kid()},${full})` : `${f.js}(${kid()}${full ? ',' + full : ''})`;
    }
    function method(n, f) {
      const mine = funcs.get(f.name)?.filter(x => x.args.length), self = { n: null, v: f.o };
      const plain = o => `R.method(${slot()},${o},${str(f.name)},[${n.args.filter(a => a.n === null).map(a => ex(a.v)).join(',')}],{${n.args.filter(a => a.n !== null).map(a => `${a.n}:${ex(a.v)}`).join(',')}})`;
      if (mine?.some(x => x.method)) { // ชื่อซ้ำกับของในตัว เช่น method push(MyType this, x) ต้องไม่บัง array.push
        if (mine.some(x => !types.has(x.args[0].type))) return userCall(mine, [self, ...n.args], n, f.name); if (!mine.some(x => fits(x, [self, ...n.args]))) return plain(ex(f.o));
        const o = `o${id()}`; return `(${o}=>B.native(${o})?${plain(o)}:${userCall(mine, [{ n: null, v: { k: 'raw', js: o } }, ...n.args], n, f.name)})(${ex(f.o)})`; }
      if (f.name === 'copy' && !n.args.length) return `B.copyOf(${ex(f.o)})`;
      return plain(ex(f.o));
    }
    function head(kind, args, n) {
      if (version < 5) for (const x of args) if (x.n === 'resolution') x.n = 'timeframe'; const a = match(SIG[kind], args, n, kind), g = k => lit(a[SIG[kind].indexOf(k)]); if (g('timeframe')) notes.add('indicator timeframe');
      meta = { title: String(g('title') ?? 'Pine'), short: g('shorttitle'), overlay: !!g('overlay'), precision: g('precision'), format: g('format'), lines: g('max_lines_count') ?? 50, labels: g('max_labels_count') ?? 50, boxes: g('max_boxes_count') ?? 50, polylines: g('max_polylines_count') ?? 50, line: n.line };
      if (kind === 'strategy') meta.strategy = Object.fromEntries(['pyramiding', 'default_qty_type', 'default_qty_value', 'initial_capital', 'slippage', 'commission_type', 'commission_value', 'process_orders_on_close', 'margin_long', 'margin_short'].map(k => [k, g(k)])); return '0';
    }
    function input(p, args, n) {
      let kind = p === 'input' ? 'any' : p.slice(6); const a = match(SIG[p] ?? fail(`ไม่รู้จัก ${p}`, n), args, n, p), sig = SIG[p], d = a[0], k = inputs.length, name = d && path(d), isSrc = name && SERIES.includes(name) && !find(name);
      if (kind === 'any') { const t = lit(a[sig.indexOf('type')]); kind = isSrc ? 'source' : { 'input.integer': 'int', 'input.resolution': 'timeframe' }[t] ?? t?.slice(6) ?? 'any'; }
      if (kind === 'source' && !isSrc) return d ? ex(d) : 'NaN';
      const e = d && path(d)?.split('.')[0], en = enums.get(e); inputs.push({ line: n.line }); top.push(`let i${k};`);
      const get = `(i${k}??=R.input(${k},${str(en ? 'enum' : kind)},{${sig.map((s, i) => a[i] && s !== 'type' ? `${s}:${i === 0 && isSrc ? str(name) : ex(a[i])}` : '').filter(Boolean).join(',')}}${en ? `,${str(en.items.map(([x, t]) => [`${e}.${x}`, t]))}` : ''}))`;
      return kind === 'source' ? `D[${get}][I]` : get;
    }
    function plot(p, args, n) {
      if (inFn()) fail(`${p} ต้องอยู่นอกฟังก์ชัน`, n);
      const two = p === 'fill' && (args.some(a => /^(top|bottom)_/.test(a.n ?? '')) || args.filter(a => a.n === null).length >= 6), sig = SIG[two ? 'fill2' : p], a = match(sig, args, n, p), k = plots.length, g = s => lit(a[sig.indexOf(s)]);
      plots.push({ kind: two ? 'fill2' : p, title: g('title'), display: g('display') ?? 15, style: g('style'), location: g('location'), color: g('color'), main: g('force_overlay') === true, line: n.line }); return `R.plot(${k},${list(a)})`;
    }

    /* คำสั่งเป็นบรรทัด: to = ตัวแปรที่รับค่าสุดท้ายของบล็อก (ถ้ามี) */
    const struct = n => n && ['if', 'for', 'while', 'each', 'switch'].includes(n.k);
    const bodyOf = (list, to) => inScope(() => list.map((s, i) => st(s, i === list.length - 1 ? to : '')).join(''));
    function into(n, to) { // โครงสร้างที่ให้ค่าได้
      const t = to ? to : '';
      if (n.k === 'if') return `if(${ex(n.c)}){${bodyOf(n.a, t)}}${n.b ? `else{${bodyOf(n.b, t)}}` : ''}`;
      if (n.k === 'while') return `while(${ex(n.c)}){R.beat();${bodyOf(n.a, t)}}`;
      if (n.k === 'switch') { const s = id(); return `{const w${s}=${n.on ? ex(n.on) : 'true'};${n.cases.map(({ c, a }, i) => `${i ? 'else ' : ''}${c ? `if(${n.on ? `w${s}===(${ex(c)})` : ex(c)})` : ''}{${bodyOf(a, t)}}`).join('')}}`; }
      return inScope(() => {
        const q = id(), one = (name) => { const v = { js: `v_${name}_${id()}`, hist: null }; if (indexed.has(name)) { v.hist = `h${uid}`; if (inFn()) v.hist = `($.h${uid}??=[-1])`; else top.push(`const h${uid}=[-1];`); } S.m.set(name, v); return v; };
        if (n.k === 'for') { const a = ex(n.from), b = ex(n.to), by = n.by ? ex(n.by) : '1', v = one(n.v); return `{const a${q}=${a},d${q}=a${q}<=(${b})?1:-1,b${q}=Math.abs(${by})||1;for(let ${v.js}=a${q};d${q}>0?${v.js}<=(${b}):${v.js}>=(${b});${v.js}+=d${q}*b${q}){R.beat();${store(v)}${bodyOf(n.a, t)}}}`; }
        const o = ex(n.o), i = n.i && one(n.i), v = one(n.v); return `for(const [k${q},e${q}] of B.each(${o})){R.beat();${i ? `let ${i.js}=k${q};` : ''}let ${v.js}=e${q};${bodyOf(n.a, t)}}`;
      });
    }
    function st(n, to = '') {
      const at = `L=${n.line};`;
      if (n.k === 'break' || n.k === 'continue') return n.k + ';';
      if (n.k === 'type') { const t = n; const f = inScope(() => t.fields.map(x => x.def ? ex(x.def) : 'NaN')); top.push(`const N_${t.name}=(...a)=>({$:${str('u:' + t.name)},${t.fields.map((x, i) => `${x.name}:a[${i}]===undefined?${f[i]}:a[${i}]`).join(',')}});`); return ''; }
      if (n.k === 'enum') return '';
      if (n.k === 'once') { const s = slot(); return `${at}{const o=${s};if(!o.done&&I<R.last&&(${ex(n.c)})){o.done=true;${bodyOf(n.a, '')}}}`; } // ครั้งเดียว บนแท่งที่ปิดแล้ว
      if (n.k === 'fn') { define(n); return ''; }
      if (n.k === 'do') { if (struct(n.v)) return at + into(n.v, to); const e = ex(n.v); return e === '0' && !to ? '' : `${at}${to ? `${to}=` : ''}${wrap(e)};`; }
      if (n.k === 'let') {
        let code = at; if (struct(n.v)) { const t = `t${id()}`, body = into(n.v, t), v = declare(n.name, n.keep); code += n.keep ? `if(${v.js}===undefined){let ${t}=NaN;${body}${v.js}=${t};}` : `${v.local ? `let ${v.js};` : ''}{let ${t}=NaN;${body}${v.js}=F(${t});}`; return code + store(v) + (to ? `${to}=${v.js};` : ''); }
        const e = ex(n.v), v = declare(n.name, n.keep); return `${code}${n.keep ? `if(${v.js}===undefined)${v.js}=F(${e});` : `${v.local ? 'let ' : ''}${v.js}=F(${e});`}${store(v)}${to ? `${to}=${v.js};` : ''}`;
      }
      if (n.k === 'lets') {
        const t = `t${id()}`, code = struct(n.v) ? `let ${t}=NaN;${into(n.v, t)}` : `const ${t}=${ex(n.v)};`, vs = n.names.map(x => x === '_' ? null : declare(x));
        return `${at}${vs.filter(v => v?.local).map(v => `let ${v.js};`).join('')}{${code}const u=tup(${t});${vs.map((v, i) => v ? `${v.js}=F(u[${i}]);${store(v)}` : '').join('')}}`;
      }
      if (n.k === 'set') {
        const o = n.op.slice(0, -1); let from = '', val;
        if (struct(n.v)) { const t = `t${id()}`; from = `let ${t}=NaN;${into(n.v, t)}`; val = `F(${t})`; } else val = `F(${ex(n.v)})`;
        if (n.to.k === 'mem') { const b = ex(n.to.o), k = str(n.to.name); return `${at}{${from}fs(${b},${k},${o === ':' ? val : `fd(${b},${k})${o}${val}`});}`; }
        const v = find(n.to.name) ?? fail(`ยังไม่ได้ประกาศ ${n.to.name}`, n); return `${at}{${from}${v.js}=${o === ':' ? val : `${v.js}${o}${val}`};${store(v)}}${to ? `${to}=${v.js};` : ''}`;
      }
      return fail('อ่านคำสั่งไม่ออก', n);
    }
    function define(n) {
      const f = { ...n, js: `f_${n.name}_${id()}` }, was = S; S = scope(was); fnDepth++;
      const ps = n.args.map(a => { const v = { js: `p_${a.name}_${id()}`, hist: null, local: true }; if (indexed.has(a.name)) v.hist = `($.h${uid}??=[-1])`; S.m.set(a.name, v); return v; }), code = bodyOf(n.body, 'r');
      fnDepth--; S = was; for (const k of new Set([n.name, n.method ? n.plain ?? n.name : n.name])) (funcs.get(k) ?? funcs.set(k, []).get(k)).push(f); top.push(`function ${f.js}($${ps.map(v => ',' + v.js).join('')}){let r=NaN;${ps.map(store).join('')}${code}return F(r);}`);
    }
    const code = tree.map(s => st(s)).join('\n');
    if (bad.size) throw new PineError(`ยังไม่รองรับคำสั่ง ${[...bad.keys()].slice(0, 6).join(', ')}${bad.size > 6 ? ` และอีก ${bad.size - 6} คำสั่ง` : ''}`, [...bad.values()][0]);
    if (!meta) throw new PineError('ไม่มีบรรทัด indicator(...) หรือ strategy(...)', 1);
    const js = `'use strict';const D=R.D,F=x=>x===undefined?NaN:x,AND=(a,b)=>a&&b,OR=(a,b)=>a||b,NE=(a,b)=>a===a&&b===b&&a!==b,tup=t=>Array.isArray(t)?t:[];let I=0,L=0;
const at=(a,k)=>{if(k>I)R.future();const v=a[k];return v===undefined?NaN:v};
const hs=(h,v)=>{if(h[0]!==I){h[0]=I;h.push(v)}else h[h.length-1]=v};
const hg=(h,n)=>{if(n<0)R.future();const k=(h[0]===I?h.length-1:h.length)-Math.trunc(n);return k>0?h[k]:NaN};
const hx=(h,v,n)=>{hs(h,v);return hg(h,n)};
const fd=(o,k)=>{if(o===null||typeof o!=='object')R.empty(k);const v=o[k];return v===undefined?NaN:v},fs=(o,k,v)=>{if(o===null||typeof o!=='object')R.empty(k);o[k]=v};
${top.join('\n')}
R.line=()=>L;return i=>{I=i;
${pre.join('')}
${code}
};`;
    const deps = secs.map(n => reach(n));
    return { version, meta, plots, js, deps, alerts: calls, notes: [...notes], make: new Function('R', 'B', js) };
  }

  /* ---------- 5. เวลาและ Timeframe ---------- */
  const DAY = 864e5, tfKey = t => { let s = String(t ?? '').trim().toUpperCase(); if (/^\d*H$/.test(s)) s = String((parseInt(s) || 1) * 60); return /^[DWM]$/.test(s) ? '1' + s : s === '1440' ? '1D' : s; };
  const tfMs = t => { const s = tfKey(t), n = parseInt(s) || 1; return n * (s.endsWith('S') ? 1e3 : s.endsWith('D') ? DAY : s.endsWith('W') ? 7 * DAY : s.endsWith('M') ? 30 * DAY : 6e4); };
  const tfFloor = (t, tf) => { const s = tfKey(tf), n = parseInt(s) || 1; if (s.endsWith('M')) { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / n) * n, 1); } if (s.endsWith('W')) { const w = Math.floor((t / DAY + 3) / (7 * n)); return (w * 7 * n - 3) * DAY; } return Math.floor(t / tfMs(s)) * tfMs(s); };
  const zones = {}; const zoneMs = (t, z) => { // เขตเวลานั้นห่างจาก UTC เท่าไร ณ เวลานั้น
    const m = String(z).match(/^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/i); if (m) return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] ?? 0)) * 6e4; if (/^(Etc\/)?(UTC|GMT)$/i.test(z)) return 0;
    let f = zones[z]; if (f === undefined) { try { f = new Intl.DateTimeFormat('en-US', { timeZone: z, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); } catch { f = null; } zones[z] = f; } if (!f) return null;
    const p = Object.fromEntries(f.formatToParts(t).map(x => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
  };

  /* ---------- 6. การรันหนึ่งรอบ ---------- */
  const heikin = bars => { let o, c; return bars.map(b => { const x = (b.open + b.high + b.low + b.close) / 4; o = o === undefined ? (b.open + b.close) / 2 : (o + c) / 2; c = x; return { ...b, open: o, close: c, high: Math.max(b.high, o, c), low: Math.min(b.low, o, c) }; }); };
  const TYPE = v => Array.isArray(v) ? 'array' : v instanceof Map ? 'map' : v?.$ ?? '';
  class Run {
    constructor(prog, bars, env, opt = {}) {
      const col = k => Float64Array.from(bars, b => b[k]), D = this.D = { open: col('open'), high: col('high'), low: col('low'), close: col('close'), volume: Float64Array.from(bars, b => b.volume ?? 0), time: col('timestamp'), index: Float64Array.from(bars, (_, i) => i) }, mix = f => Float64Array.from(bars, (_, i) => f(i));
      D.hl2 = mix(i => (D.high[i] + D.low[i]) / 2); D.hlc3 = mix(i => (D.high[i] + D.low[i] + D.close[i]) / 3); D.ohlc4 = mix(i => (D.open[i] + D.high[i] + D.low[i] + D.close[i]) / 4); D.hlcc4 = mix(i => (D.high[i] + D.low[i] + 2 * D.close[i]) / 4);
      Object.assign(this, { prog, env, only: opt.only ?? null, seat: opt.seat, calls: [], depth: opt.depth ?? 0, n: bars.length, last: bars.length - 1, i: 0, inputs: [], plots: [], things: { label: new Set(), line: new Set(), box: new Set(), table: new Set(), polyline: new Set(), linefill: new Set() }, rec: [], said: [], secs: new Map(), count: 0, uid: 0 });
      this.tf = tfKey(env.tf).replace(/^1([DWM])$/, '$1'); this.tick = 10 ** -(env.digits ?? 2); this.intra = !/[DWM]$/.test(this.tf); this.period = prog.version >= 6 && /^[DWM]$/.test(this.tf) ? '1' + this.tf : this.tf; this.mult = parseInt(this.tf) || 1; this.max = { label: prog.meta.labels, line: prog.meta.lines, box: prog.meta.boxes, polyline: prog.meta.polylines };
      const lb = this.lib = lib(this); this.st = new Broker(this, prog.meta.strategy ?? {}, this.only !== null || !prog.meta.strategy); this.main = prog.make(this, lb);
    }
    go() { const need = this.env.need; for (let i = 0; i < this.n; i++) { this.i = i; this.beat(); this.st.bar(i); this.main(i); if (need.size) return; this.st.after(i); } }
    tell(kind, k, on, title, msg, freq, more) { // เก็บเฉพาะแท่งท้ายๆ ที่ยังเตือนย้อนหลังได้
      if (this.only !== null || on !== true && !(on > 0) || this.i < this.last - 300) return NaN; const i = this.i, st = this.st; this.said.push({ kind, k, i, t: this.D.time[i], title, msg: isNa(msg) ? '' : String(msg), freq: isNa(freq) ? '' : String(freq).replace('alert.freq_', ''), size: st.off ? 0 : st.pos, ...more }); return NaN;
    }
    words(a) { // {{close}} {{ticker}} {{plot_0}} ... แบบเดียวกับ TradingView
      const D = this.D, i = a.i, num = v => isNa(v) ? 'NaN' : String(+Number(v).toFixed(8)), iso = t => new Date(t - (this.env.offset ?? 0) * 36e5).toISOString().slice(0, 19) + 'Z', o = a.order ?? {}, plot = v => v === undefined ? 'NaN' : num(v);
      return a.msg.replace(/\{\{\s*(.*?)\s*\}\}/g, (all, w) => { let m; if (/^(open|high|low|close|volume)$/.test(w)) return num(D[w][i]); if ((m = w.match(/^plot_(\d+)$/))) return plot(this.plots[+m[1]]?.v?.[i]); if ((m = w.match(/^plot\((["'])(.*?)\1\)$/))) return plot(this.plots.find(p => p?.title === m[2])?.v?.[i]);
        switch (w) { case 'ticker': return this.env.symbol; case 'exchange': return this.env.exchange ?? ''; case 'interval': return this.period; case 'time': return iso(D.time[i]); case 'timenow': return iso(this.env.now); case 'syminfo.currency': return 'USD'; case 'strategy.order.action': return o.dir > 0 ? 'buy' : o.dir < 0 ? 'sell' : ''; case 'strategy.order.contracts': return num(o.qty); case 'strategy.order.price': return num(o.price); case 'strategy.order.id': return o.id ?? ''; case 'strategy.order.comment': return o.note ?? ''; case 'strategy.order.alert_message': return o.say ?? ''; case 'strategy.position_size': return num(a.size); case 'strategy.market_position': return a.size > 0 ? 'long' : a.size < 0 ? 'short' : 'flat'; case 'strategy.market_position_size': return num(Math.abs(a.size)); default: return all; } });
    }
    beat() { if ((++this.count & 4095) === 0 && Date.now() > this.env.until) throw new PineError('ทำงานนานเกินไป อาจวนไม่จบ หรือคำนวณหนักเกิน'); }
    future() { throw new PineError('ขอแท่งในอนาคตไม่ได้ ([ ] ต้องไม่ติดลบ)'); }
    empty(k) { throw new PineError(`อ่านช่อง ${k} ไม่ได้ เพราะตัวแปรยังว่าง (na)`); }
    shut(i) { return i < this.last ? Math.min(this.D.time[i + 1], this.D.time[i] + tfMs(this.tf)) : this.D.time[i] + tfMs(this.tf); }
    floor(t, tf) { return tfFloor(t, tf); }
    newDay(i) { return i === 0 || tfFloor(this.D.time[i], 'D') !== tfFloor(this.D.time[i - 1], 'D'); }
    input(k, kind, o, list) {
      if (kind === 'any') kind = typeof o.defval === 'boolean' ? 'bool' : typeof o.defval === 'string' ? (/^#[0-9A-F]{6,8}$/.test(o.defval) ? 'color' : 'string') : 'float';
      if (Array.isArray(o.minval)) { o.options = o.minval; delete o.minval; }
      const title = isNa(o.title) ? '' : String(o.title), base = title || 'i' + k, same = this.inputs.filter(x => x?.base === base).length, key = same ? `${base}#${same + 1}` : base, num = kind === 'int' || kind === 'float' || kind === 'price';
      const opts = kind === 'enum' ? (o.options ? list.filter(x => o.options.includes(x[0])) : list) : kind === 'source' ? SERIES.slice(0, 9).map(s => [s, s]) : o.options?.map(x => [x, String(x)]);
      let v = this.env.inputs?.[key]; if (v === undefined || num && !Number.isFinite(v) || opts && !opts.some(x => x[0] === v) || kind === 'bool' && typeof v !== 'boolean') v = o.defval; if (kind === 'enum') this.enumText = { ...this.enumText, ...Object.fromEntries(list) };
      this.inputs[k] = { base, key, kind, title, value: v, defval: o.defval, min: num && !isNa(o.minval) ? o.minval : undefined, max: num && !isNa(o.maxval) ? o.maxval : undefined, step: o.step, options: opts, group: isNa(o.group) ? '' : o.group, inline: isNa(o.inline) ? '' : String(o.inline ?? ''), tooltip: isNa(o.tooltip) ? '' : o.tooltip }; return v;
    }
    plot(k, ...a) {
      const ref = { $: 'plot', k }; if (this.only !== null) return ref; const { kind } = this.prog.plots[k], sig = SIG[kind], g = s => a[sig.indexOf(s)], i = this.i; let P = this.plots[k];
      if (!P) { P = this.plots[k] = { kind, at: k, color: [] }; for (const s of sig) if (!['series', 'color', 'plot1', 'plot2', 'open', 'high', 'low', 'close', 'text', 'colorup', 'colordown'].includes(s) && !isNa(g(s))) P[s] = g(s); if (kind.startsWith('fill')) { P.a = a[0]; P.b = a[1]; } else if (kind === 'plotcandle' || kind === 'plotbar') P.rows = [0, 1, 2, 3].map(() => new Float64Array(this.n).fill(NaN)); else P.v = new Float64Array(this.n).fill(NaN); }
      if (P.rows) P.rows.forEach((r, j) => { r[i] = a[j]; }); else if (kind === 'hline') { P.v[i] = a[0]; } else if (kind === 'fill2') { (P.g ??= [])[i] = a.slice(2, 6); } else if (P.v && kind !== 'bgcolor' && kind !== 'barcolor') { const v = a[0]; P.v[i] = typeof v === 'boolean' ? (v ? 1 : NaN) : isNa(v) ? NaN : typeof v === 'number' ? v : 1; }
      if (kind === 'plotarrow') { P.color[i] = a[0] > 0 ? g('colorup') ?? '#089981' : g('colordown') ?? '#F23645'; } else if (sig.includes('color')) { let c = g('color'); const t = g('transp'); if (!isNa(c) && !isNa(t)) c = this.lib['color.new'](c, t); P.color[i] = c === undefined ? null : isNa(c) ? '' : c; } // null = ไม่ได้ตั้ง, '' = ไม่วาด
      if (g('text') && !isNa(g('text'))) (P.text ??= [])[i] = g('text'); return ref;
    }
    /* เส้น ป้าย กล่อง */
    draw(kind, pos, named) {
      let sig = SIG[kind + '.new']; if (pos[0]?.$ === 'point' || named.point || named.first_point || named.top_left) sig = { label: ['point', ...sig.slice(2)], line: ['first_point', 'second_point', ...sig.slice(4)], box: ['top_left', 'bottom_right', ...sig.slice(4)] }[kind];
      const o = { $: kind, id: ++this.uid }; pos.forEach((v, i) => { if (v !== undefined) o[sig[i]] = v; }); Object.assign(o, named); const pt = (p, x, y) => { if (!p) return; o[x] = o.xloc === 'xloc.bar_time' ? p.time : p.index; o[y] = p.price; };
      pt(o.point, 'x', 'y'); pt(o.first_point, 'x1', 'y1'); pt(o.second_point, 'x2', 'y2'); pt(o.top_left, 'left', 'top'); pt(o.bottom_right, 'right', 'bottom'); for (const k of ['point', 'first_point', 'second_point', 'top_left', 'bottom_right']) delete o[k]; o.bar = this.i; return this.keep(kind, o);
    }
    keep(kind, o) { const s = this.things[kind], max = this.max[kind]; s.add(o); if (s.size > max) s.delete(s.values().next().value); return o; }
    all(kind) { return [...this.things[kind]]; }
    method(st, o, name, pos, named) {
      const t = TYPE(o); if (t === 'tile') return o; if (!t) { if (name === 'delete') return NaN; throw new PineError(`เรียก .${name}() ไม่ได้ เพราะตัวแปรยังว่าง (na)`); } const p = `${t}.${name}`, f = own(this.lib, p) ? this.lib[p] : null; if (!f) throw new PineError(`ยังไม่รองรับ ${p}`);
      const a = [o, ...pos]; for (const k in named) { const i = (SIG[p] ?? []).indexOf(k); if (i < 0) throw new PineError(`${p} ไม่มีช่องชื่อ ${k}`); a[i] = named[k]; } return f(...a);
    }
    /* request.security: รันสคริปต์ทั้งตัวบนแท่งของ TF นั้น แล้วเอาเฉพาะค่าที่ขอ */
    sec(k, $, sym, tf, fn, gaps, look, lower) {
      const path = $?.p ?? '', all = this.calls[k] ??= new Map(); let seat = all.get(path); if (!seat) all.set(path, seat = { i: -1, n: 0, box: [] }); if (seat.i !== this.i) { seat.i = this.i; seat.n = 0; } const turn = seat.n++, box = seat.box[turn] ??= { p: `${path}#${turn}` }; // จุดเรียกเดียวกันในลูป รอบที่เท่าไร
      if (this.only === k) { if (box.p !== this.seat) return !lower ? NaN : lower > 1 ? Array.from({ length: lower - 1 }, () => []) : []; const v = fn(box); this.rec[this.i] = Array.isArray(v) ? v.slice() : v; return !lower ? v : lower > 1 ? v.map(x => [x]) : [v]; }
      const none = () => !lower ? NaN : lower > 1 ? Array.from({ length: lower - 1 }, () => []) : [];
      if (this.only !== null && !this.prog.deps[this.only].has(k)) return none();
      const env = this.env, ha = String(sym).startsWith('HA~'), s = this.lib.symbol(ha ? sym.slice(3) : sym), T = isNa(tf) || tf === '' ? this.tf : tfKey(tf).replace(/^1([DWM])$/, '$1'), key = `${s}|${T}`; if (s === env.symbol && T === this.tf && !lower && !ha) return fn(box);
      const id = `${k}${box.p}${ha ? '~' : ''}|${key}`; let c = this.secs.get(id); if (!c) {
        let bars = env.data[key]; if (bars && ha) bars = heikin(bars); if (bars === undefined) { env.need.add(key); return none(); }
        c = { t: bars?.map(b => b.timestamp) ?? [], out: [], j: -1 }; if (bars?.length) { if (this.depth > 2) throw new PineError('request.security ซ้อนกันลึกเกินไป'); const r = new Run(this.prog, bars, { ...env, symbol: s, tf: T, digits: env.digitsOf?.[s] ?? env.digits }, { only: k, seat: box.p, depth: this.depth + 1 }); try { r.go(); } catch (e) { e.line ??= r.line(); throw e; } c.out = r.rec; } this.secs.set(id, c);
      }
      const i = this.i, D = this.D.time, end = i < this.last ? D[i + 1] : Infinity, was = c.j, m = c.t.length;
      if (lower) { const out = []; while (c.j + 1 < m && c.t[c.j + 1] < end) { c.j++; if (c.t[c.j] >= D[i]) out.push(c.out[c.j]); } return lower > 1 ? Array.from({ length: lower - 1 }, (_, q) => out.map(v => v?.[q] ?? NaN)) : out; }
      if (look === 'barmerge.lookahead_on') while (c.j + 1 < m && c.t[c.j + 1] <= D[i]) c.j++; else if (i === this.last) c.j = m - 1; else while (c.j + 2 < m && c.t[c.j + 2] <= end) c.j++; // แท่งของ TF นั้นต้องปิดแล้ว ยกเว้นแท่งล่าสุดที่กำลังวิ่ง
      return c.j < 0 || gaps === 'barmerge.gaps_on' && c.j === was ? NaN : c.out[c.j] ?? NaN;
    }
    result() {
      const plain = s => [...s].map(o => ({ ...o })), t = this.things;
      return { alerts: this.said.map(a => ({ ...a, msg: this.words(a) })), test: this.prog.meta.strategy ? this.st.report() : null, inputs: Array.from(this.inputs, x => x ?? null), plots: Array.from(this.plots, p => { if (!p) return null; const c = p.color, one = c.length && c.every(x => x === c[0]) ? c[0] : undefined; return { ...p, color: one === undefined ? c : one, a: p.a?.k, b: p.b?.k }; }), labels: plain(t.label), lines: plain(t.line), boxes: plain(t.box), polylines: plain(t.polyline).map(p => ({ ...p, points: p.points.map(q => ({ ...q })) })), linefills: [...t.linefill].filter(f => t.line.has(f.line1) && t.line.has(f.line2)).map(f => ({ color: f.color, a: { ...f.line1 }, b: { ...f.line2 } })), tables: plain(t.table) };
    }
  }

  /* ---------- 6.5 จำลองออเดอร์ของ strategy: สั่งตอนปิดแท่ง ได้ราคาเปิดแท่งถัดไป ---------- */
  class Broker {
    constructor(R, m, off) { Object.assign(this, { R, m, off, cash: 0, allow: 0, orders: [], exits: [], open: [], closed: [], peak: 0, dd: 0, ddp: 0, runup: 0, low: 0, held: 0, heldUp: 0, heldDn: 0, fees: 0, refused: 0 }); this.cap = m.initial_capital ?? (R.prog.version < 5 ? 1e5 : 1e6); this.max = Math.max(1, m.pyramiding ?? 0); }
    get sum() { if (this.now) return this.now; let q = 0, c = 0, f = 0; for (const t of this.open) { q += t.dir * t.qty; c += t.dir * t.qty * t.ep; f += t.fee; } return this.now = { q, c, f }; } // รวมไว้ใช้ซ้ำจนกว่าไม้จะเปลี่ยน
    get pos() { return this.sum.q; }
    float(t, p = this.R.D.close[this.R.i]) { return (p - t.ep) * t.dir * t.qty - t.fee; }
    get equity() { const { q, c, f } = this.sum; return this.cap + this.cash + (this.open.length ? this.R.D.close[this.R.i] * q - c - f : 0); }
    size(p) { const v = this.m.default_qty_value ?? 1, t = this.m.default_qty_type; return t === 'strategy.cash' ? v / p : t === 'strategy.percent_of_equity' ? this.equity * v / 100 / p : v; }
    fee(q, p) { const v = this.m.commission_value ?? 0, t = this.m.commission_type ?? 'strategy.commission.percent'; const f = t.endsWith('percent') ? q * p * v / 100 : t.endsWith('per_contract') ? q * v : v; this.fees += f; return f; }
    get(k) {
      const w = this.closed.filter(t => t.pnl > 0), l = this.closed.filter(t => t.pnl < 0), sum = a => a.reduce((x, t) => x + t.pnl, 0), q = Math.abs(this.pos), n = this.closed.length, pc = v => 100 * v / this.cap;
      switch (k) {
        case 'position_size': return this.pos; case 'position_avg_price': return q ? this.open.reduce((t, x) => t + x.ep * x.qty, 0) / q : NaN; case 'position_entry_name': return this.open[0]?.id ?? ''; case 'equity': return this.equity; case 'initial_capital': return this.cap; case 'netprofit': return this.cash; case 'openprofit': return this.equity - this.cap - this.cash;
        case 'netprofit_percent': return pc(this.cash); case 'openprofit_percent': return 100 * (this.equity - this.cap - this.cash) / (this.cap + this.cash); case 'grossprofit': return sum(w); case 'grossloss': return -sum(l); case 'grossprofit_percent': return pc(sum(w)); case 'grossloss_percent': return pc(-sum(l)); case 'closedtrades': return n; case 'opentrades': return this.open.length; case 'wintrades': return w.length; case 'losstrades': return l.length; case 'eventrades': return n - w.length - l.length;
        case 'max_drawdown': return this.dd; case 'max_drawdown_percent': return this.ddp; case 'max_runup': return this.runup; case 'max_runup_percent': return pc(this.runup); case 'max_contracts_held_all': return this.held; case 'avg_trade': return n ? this.cash / n : NaN; case 'avg_winning_trade': return w.length ? sum(w) / w.length : NaN; case 'avg_losing_trade': return l.length ? -sum(l) / l.length : NaN; case 'account_currency': return 'USD'; case 'margin_liquidation_price': return NaN; case 'capital_held': return this.open.reduce((t, x) => t + x.ep * x.qty, 0); case 'max_contracts_held_long': return this.heldUp; case 'max_contracts_held_short': return this.heldDn;
        case 'avg_trade_percent': case 'avg_winning_trade_percent': case 'avg_losing_trade_percent': { const a = k === 'avg_trade_percent' ? this.closed : k[4] === 'w' ? w : l, v = a.reduce((t, x) => t + 100 * x.pnl / (x.ep * x.qty), 0) / a.length; return a.length ? k[4] === 'l' ? -v : v : NaN; }
        default: throw new PineError(`ยังไม่รองรับ strategy.${k}`);
      }
    }
    /* คำสั่งจากสคริปต์ */
    place(kind, o) {
      if (this.off) return; const dir = o.direction === true || o.direction === 'strategy.long' ? 1 : -1, lvl = own(o, 'limit') || own(o, 'stop'); this.orders = this.orders.filter(x => x.id !== o.id || x.kind === 'close'); if (kind === 'entry' && this.full(dir)) return;
      const qty = own(o, 'qty') ? Math.abs(o.qty) : this.size(this.R.D.close[this.R.i]); const need = m => { if (!(m > 0)) return false; const now = this.pos * dir, to = kind === 'entry' && now < 0 ? qty : now + qty; return to > 0 && to * (o.limit ?? o.stop ?? this.R.D.close[this.R.i]) * m / 100 > this.equity * 1.000001; }; if (qty > 0 && need(this.m[dir > 0 ? 'margin_long' : 'margin_short'] ?? (this.R.prog.version < 6 ? 0 : 100))) { this.refused++; return; }
      if (qty > 0) this.orders.push({ kind, id: String(o.id), dir, qty, limit: o.limit, stop: o.stop, market: !lvl, group: o.oca_name, type: o.oca_type, note: o.comment, say: o.alert_message, mute: o.disable_alert === true });
    }
    full(dir) { return this.open.length > 0 && this.open[0].dir === dir && this.open.length >= this.max; }
    entry(o) { this.place('entry', o); } order(o) { this.place('order', o); }
    exit(o) {
      if (this.off) return; const key = `${o.id}|${o.from_entry ?? ''}`, i = this.exits.findIndex(e => e.key === key), live = ['profit', 'limit', 'loss', 'stop'].some(k => own(o, k)) || (own(o, 'trail_price') || own(o, 'trail_points')) && own(o, 'trail_offset'), fits = x => o.from_entry === undefined || x.id === o.from_entry;
      if (!live || !(this.open.some(fits) || this.orders.some(x => x.kind !== 'close' && fits(x)))) { if (i >= 0) this.exits.splice(i, 1); return; }
      const e = { ...o, key, fits }; if (this.R.prog.version < 6) { if (own(e, 'limit')) delete e.profit; if (own(e, 'stop')) delete e.loss; } if (i >= 0) this.exits[i] = e; else this.exits.push(e);
    }
    close(o) { if (!this.off && this.open.some(t => t.id === o.id)) this.orders.push({ kind: 'close', market: true, only: o.id, id: `Close ${o.id}`, qty: o.qty, pct: o.qty_percent, note: o.comment, soon: o.immediately, say: o.alert_message, mute: o.disable_alert === true }); }
    close_all(o) { if (!this.off && this.open.length) this.orders.push({ kind: 'close', market: true, id: 'Close all', note: o.comment, soon: o.immediately, say: o.alert_message, mute: o.disable_alert === true }); }
    cancel(o) { this.orders = this.orders.filter(x => x.id !== o.id); this.exits = this.exits.filter(e => e.id !== o.id); } cancel_all() { this.orders = []; this.exits = []; }
    /* ราคาเดินในแท่ง: เปิด -> ปลายที่ใกล้กว่า -> อีกปลาย -> ปิด */
    bar(i) {
      if (this.off || !(this.orders.length || this.open.length)) return; const { open: O, high: H, low: L, close: C } = this.R.D, o = O[i]; this.market(o, () => true); this.sweep(o, o); let p = o; for (const q of H[i] - o < o - L[i] ? [H[i], L[i], C[i]] : [L[i], H[i], C[i]]) { this.sweep(p, q); p = q; }
      for (const t of this.open) { const a = t.dir > 0 ? H[i] : L[i], b = t.dir > 0 ? L[i] : H[i]; t.up = Math.max(t.up, (a - t.ep) * t.dir * t.qty); t.dd = Math.max(t.dd, (t.ep - b) * t.dir * t.qty); }
    }
    after(i) { if (this.off) return; this.market(this.R.D.close[i], x => this.m.process_orders_on_close === true || x.soon === true); const e = this.equity; this.peak = Math.max(this.peak || this.cap, e); this.low = Math.min(this.low || this.cap, e); if (this.peak - e > this.dd) this.dd = this.peak - e; this.ddp = Math.max(this.ddp, 100 * (this.peak - e) / this.peak); this.runup = Math.max(this.runup, e - this.low); this.held = Math.max(this.held, Math.abs(this.pos)); this.heldUp = Math.max(this.heldUp, this.pos); this.heldDn = Math.max(this.heldDn, -this.pos); this.tidy(); }
    tidy() { this.exits = this.exits.filter(e => e.lot ? this.open.some(t => e.lot.has(t) && !t.done.has(e.key)) : this.open.some(e.fits) || this.orders.some(x => x.kind !== 'close' && e.fits(x))); }
    told(x, dir, qty, price) { if (qty > 1e-12 && !x.mute) this.R.tell('order', `${x.id}|${dir}`, true, '', x.say ?? '', '', { order: { id: x.id, dir, qty, price, note: x.note, say: x.say } }); }
    slip(p, dir) { return p + dir * (this.m.slippage ?? 0) * this.R.tick; }
    market(p, ok) { const go = this.orders.filter(x => x.market && ok(x)); this.orders = this.orders.filter(x => !go.includes(x)); for (const x of go) { if (x.kind === 'close') { const was = this.pos; for (const t of this.open.filter(t => x.only === undefined || t.id === x.only)) this.shut(t, x.qty ?? t.qty * (x.pct ?? 100) / 100, this.slip(p, -t.dir), x.id, x.note); this.told(x, was > 0 ? -1 : 1, Math.abs(was - this.pos), p); } else if (x.kind !== 'entry' || !this.full(x.dir)) this.fill(x, this.slip(p, x.dir)); } }
    fill(x, p) {
      this.orders = this.orders.filter(q => q !== x); if (x.group !== undefined) { if (x.type === 'strategy.oca.cancel') this.orders = this.orders.filter(q => q.group !== x.group); else if (x.type === 'strategy.oca.reduce') for (const q of this.orders) if (q.group === x.group) q.qty = Math.max(0, q.qty - x.qty); this.orders = this.orders.filter(q => q.kind === 'close' || q.qty > 0); }
      const was = this.pos; let qty = x.qty; if (this.open.length && this.open[0].dir !== x.dir) for (const t of this.open.slice()) { if (x.kind === 'entry') this.shut(t, t.qty, p, x.id, x.note); else if (qty > 1e-12) { const q = Math.min(qty, t.qty); this.shut(t, q, p, x.id, x.note); qty -= q; } }
      if (qty <= 1e-12 || x.kind === 'entry' && this.allow && this.allow !== x.dir) return this.told(x, x.dir, Math.abs(this.pos - was), p); const i = this.R.i; this.now = null; this.open.push({ id: x.id, dir: x.dir, qty, all: qty, ep: p, ei: i, et: this.R.D.time[i], fee: this.fee(qty, p), up: 0, dd: 0, note: x.note, done: new Set(), trail: new Map() }); this.told(x, x.dir, Math.abs(this.pos - was), p);
    }
    shut(t, qty, p, by, why) {
      qty = Math.min(qty, t.qty); if (!(qty > 0)) return; this.now = null; const i = this.R.i, part = qty / t.qty, fee = t.fee * part + this.fee(qty, p), pnl = (p - t.ep) * t.dir * qty - fee; this.cash += pnl; this.closed.push({ id: t.id, dir: t.dir, qty, ep: t.ep, ei: t.ei, et: t.et, xp: p, xi: i, xt: this.R.D.time[i], pnl, fee, by, why, note: t.note, up: t.up * part, dd: t.dd * part }); t.fee -= t.fee * part; t.up -= t.up * part; t.dd -= t.dd * part; t.qty -= qty; if (t.qty < 1e-12) this.open = this.open.filter(x => x !== t);
    }
    sweep(p, q) {
      const tick = this.R.tick, cross = (lv, up) => lv === undefined ? null : up ? (p >= lv ? p : q >= lv ? lv : null) : p <= lv ? p : q <= lv ? lv : null;
      const trails = this.exits.some(e => e.trail_offset !== undefined);
      for (let n = 0; n < 50000; n++) {
        this.R.beat(); let best = null; const see = (x, run, t) => { if (x === null) return; const d = Math.abs(x - p); if (!best || d < best.d) best = { x, d, run, t, more: [] }; else if (t && best.t && x === best.x) best.more.push([t, run]); }; // หลายไม้ออกราคาเดียวกัน ปิดในรอบเดียว
        for (const o of this.orders) { if (o.market) continue; const up = o.dir > 0; if (o.stop !== undefined && !o.hit) see(cross(o.stop, up), x => { if (o.limit !== undefined) o.hit = true; else this.fill(o, this.slip(x, o.dir)); }); else see(cross(o.limit, !up), x => this.fill(o, x)); }
        const up0 = this.open[0]?.dir > 0, away = this.exits.every(e => e.profit === undefined && e.loss === undefined && e.trail_offset === undefined && cross(e.limit, up0) === null && cross(e.stop, !up0) === null); // จุดออกเดียวกันทุกไม้และราคายังไปไม่ถึง
        if (!away) for (const t of this.open) {
          let held = 0; for (const e of this.exits) {
            if (!e.fits(t) || t.done.has(e.key) || e.lot && !e.lot.has(t)) continue; const want = e.qty ?? t.all * (e.qty_percent ?? 100) / 100, qty = Math.min(want, t.qty - held); if (qty <= 1e-12) continue; held += qty; const d = t.dir, up = d > 0, first = (...a) => { const v = a.filter(x => x !== undefined && x === x); return v.length ? (up ? Math.min(...v) : Math.max(...v)) : undefined; }, near = (...a) => { const v = a.filter(x => x !== undefined && x === x); return v.length ? (up ? Math.max(...v) : Math.min(...v)) : undefined; }, off = v => v === undefined ? undefined : t.ep + d * v * tick, out = (x, why, say) => { e.lot ??= new Set(this.open); t.done.add(e.key); this.shut(t, qty, x, e.id, why ?? e.comment); this.told({ id: e.id, note: why ?? e.comment, say: say ?? e.alert_message, mute: e.disable_alert === true }, -d, qty, x); };
            see(cross(first(e.limit, off(e.profit)), up), x => out(x, e.comment_profit, e.alert_profit), t); see(cross(near(e.stop, e.loss === undefined ? undefined : off(-e.loss)), !up), x => out(this.slip(x, -d), e.comment_loss, e.alert_loss), t);
            if (e.trail_offset !== undefined && (e.trail_price !== undefined || e.trail_points !== undefined)) { const s = t.trail.get(e.key); if (s === undefined) see(cross(first(e.trail_price, off(e.trail_points)), up), x => t.trail.set(e.key, x), t); else see(cross(s - d * e.trail_offset * tick, !up), x => out(this.slip(x, -d), e.comment_trailing, e.alert_trailing), t); }
          }
        }
        const to = best ? best.x : q; if (trails) for (const t of this.open) if (t.trail.size) for (const [k, v] of t.trail) t.trail.set(k, t.dir > 0 ? Math.max(v, to) : Math.min(v, to)); if (!best) return; p = to; best.run(to); for (const [, run] of best.more) run(to);
      }
    }
    report() { const g = k => this.get(k), D = this.R.D; return { cap: this.cap, net: this.cash, open: g('openprofit'), n: this.closed.length, win: g('wintrades'), gain: g('grossprofit'), loss: g('grossloss'), dd: this.dd, ddp: this.ddp, fees: this.fees, refused: this.refused, hold: 100 * (D.close[this.R.last] / D.open[0] - 1), from: D.time[0], to: D.time[this.R.last], trades: this.closed.map(t => ({ ...t })), live: this.open.map(t => ({ id: t.id, dir: t.dir, qty: t.qty, ep: t.ep, ei: t.ei, et: t.et, note: t.note, pnl: this.float(t) })) }; }
  }

  /* ---------- 7. คำสั่งสำเร็จรูป ---------- */
  function lib(R) {
    const B = {}, N = NaN, num = v => typeof v === 'number' && v === v, nz = (v, r = 0) => isNa(v) ? r : v, sub = (s, k) => s[k] ??= {}, D = R?.D, err = m => { throw new PineError(m); };
    /* พื้นฐาน */
    B.na = v => isNa(v); B.nz = (v, r) => isNa(v) ? r ?? 0 : v; B.fixnan = (s, v) => isNa(v) ? s.v ?? N : s.v = v; B.iff = (c, a, b) => c ? a : b; B.max_bars_back = B['log.info'] = B['log.warning'] = B['log.error'] = () => N; B['runtime.error'] = m => err(String(m));
    B.cast = (t, v) => t === 'int' ? (isNa(v) ? N : Math.trunc(v)) : t === 'bool' ? !isNa(v) && !!v : t === 'string' ? (isNa(v) ? N : String(v)) : isNa(v) ? N : v;
    B.copyOf = o => Array.isArray(o) ? o.slice() : o instanceof Map ? new Map(o) : isNa(o) ? N : o.$ in (R.things ?? {}) ? R.keep(o.$, { ...o, id: ++R.uid }) : o.$ === 'matrix' ? { ...o, a: o.a.map(r => r.slice()) } : { ...o };
    B.len = n => n % 1 ? Math.trunc(n) : n; B.native = o => { const t = TYPE(o); return !!t && !t.startsWith('u:'); };
    B.pick = (fs, $, ...a) => { const t = TYPE(a[0]), of = typeof a[0]; const hit = fs.find(([k]) => { const b = k.replace(/<.*|\[\]$/, m => m === '[]' ? '' : ''); return /\[\]$/.test(k) ? t === 'array' : t.startsWith('u:') ? t.slice(2) === k : t ? t === b : of === 'number' ? k === 'int' && Number.isInteger(a[0]) || k === 'float' : of === 'boolean' ? k === 'bool' : of === 'string' && (k === 'string' || k === 'color'); }) ?? fs[0]; return hit[1]($, ...a); };
    B.each = o => o instanceof Map ? [...o] : Array.isArray(o) ? o.map((v, i) => [i, v]) : o?.$ === 'matrix' ? o.a.map((v, i) => [i, v]) : err('for ... in ต้องใช้กับ array');
    B.symbol = s => isNa(s) || s === '' ? R.env.symbol : String(s).split(':').pop();
    B['ticker.new'] = (p, t) => t; B['ticker.heikinashi'] = t => 'HA~' + B.symbol(t); B['syminfo.ticker'] = s => B.symbol(s); B['syminfo.prefix'] = s => String(s).includes(':') ? String(s).split(':')[0] : ''; B['ticker.modify'] = B['ticker.standard'] = t => t ?? R.env.symbol;
    /* สี */
    const hx = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase(), rgba = c => [1, 3, 5, 7].map((i, j) => j === 3 && c.length < 9 ? 255 : parseInt(c.slice(i, i + 2), 16));
    B['color.new'] = (c, t = 0) => isNa(c) ? N : c.slice(0, 7) + hx(255 * (1 - nz(t) / 100)); B['color.rgb'] = (r, g, b, t = 0) => [r, g, b].some(isNa) ? N : '#' + hx(r) + hx(g) + hx(b) + hx(255 * (1 - nz(t) / 100));
    B['color.r'] = c => isNa(c) ? N : rgba(c)[0]; B['color.g'] = c => isNa(c) ? N : rgba(c)[1]; B['color.b'] = c => isNa(c) ? N : rgba(c)[2]; B['color.t'] = c => isNa(c) ? N : 100 - rgba(c)[3] / 2.55;
    B['color.from_gradient'] = (v, a, b, ca, cb) => { if ([v, a, b, ca, cb].some(isNa)) return N; const f = b === a ? 1 : Math.max(0, Math.min(1, (v - a) / (b - a))), x = rgba(ca), y = rgba(cb); return '#' + x.map((q, i) => hx(q + (y[i] - q) * f)).join(''); };
    /* math */
    for (const f of ['abs', 'sqrt', 'exp', 'log', 'log10', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'ceil', 'floor', 'sign']) B['math.' + f] = v => isNa(v) ? N : Math[f](v);
    B['math.pow'] = (a, b) => Math.pow(a, b); B['math.max'] = (...a) => a.some(isNa) ? N : Math.max(...a); B['math.min'] = (...a) => a.some(isNa) ? N : Math.min(...a); B['math.avg'] = (...a) => a.reduce((x, y) => x + y, 0) / a.length;
    const round = v => Math.sign(v) * Math.round(Math.abs(v)); B['math.round'] = (v, p) => isNa(v) ? N : p ? round(+(v * 10 ** p).toPrecision(15)) / 10 ** p : round(v); B['math.round_to_mintick'] = v => isNa(v) ? N : +(Math.round(v / R.tick) * R.tick).toFixed(10); B['math.todegrees'] = v => v * 180 / Math.PI; B['math.toradians'] = v => v * Math.PI / 180;
    let seed = 1; B['math.random'] = (a = 0, b = 1, s) => { if (s && seed === 1) seed = s; seed = (seed * 16807 + 7) % 2147483647; return a + (b - a) * (seed % 1e6) / 1e6; }; // ชุดเดิมทุกครั้ง ภาพจึงไม่กะพริบ
    /* ta: s = ความจำของจุดที่เรียก */
    const push = (s, v) => { const a = s.a ??= []; if (!isNa(v)) a.push(v); return a; }, tail = (s, v, n) => { const a = push(s, v); return n >= 1 && a.length >= n ? a.slice(a.length - n) : null; }, raw = (s, v) => { const a = s.a ??= []; a.push(v); return a; }, back = (a, n) => a.length > n ? a[a.length - 1 - n] : N, sum = a => { let t = 0; for (const x of a) t += x; return t; }, mean = a => sum(a) / a.length;
    const smooth = (s, v, n, k) => { if (isNa(v)) return s.v ?? N; if (s.v !== undefined) return s.v = v * k + s.v * (1 - k); const a = push(s, v); return a.length >= n ? s.v = mean(a.slice(-n)) : N; };
    const ta = (n, f) => { B['ta.' + n] = f; return f; }, sma = ta('sma', (s, v, n) => { const a = tail(s, v, n); return a ? mean(a) : N; }), ema = ta('ema', (s, v, n) => smooth(s, v, n, 2 / (n + 1))), rma = ta('rma', (s, v, n) => smooth(s, v, n, 1 / n));
    B['math.sum'] = (s, v, n) => { const a = tail(s, v, n); return a ? sum(a) : N; };
    const wma = ta('wma', (s, v, n) => { const a = tail(s, v, n); if (!a) return N; let t = 0; a.forEach((x, i) => { t += x * (i + 1); }); return t / (n * (n + 1) / 2); }); ta('hma', (s, v, n) => wma(sub(s, 'c'), 2 * wma(sub(s, 'a1'), v, Math.floor(n / 2)) - wma(sub(s, 'b'), v, n), Math.floor(Math.sqrt(n))));
    ta('vwma', (s, v, n) => sma(sub(s, 'p'), v * D.volume[R.i], n) / sma(sub(s, 'q'), D.volume[R.i], n)); ta('swma', (s, v) => { const a = tail(s, v, 4); return a ? (a[0] + 2 * a[1] + 2 * a[2] + a[3]) / 6 : N; });
    ta('alma', (s, v, n, o, g, fl) => { const a = tail(s, v, n); if (!a) return N; const m = fl ? Math.floor(o * (n - 1)) : o * (n - 1), q = n / g; let t = 0, w = 0; a.forEach((x, i) => { const e = Math.exp(-((i - m) ** 2) / (2 * q * q)); t += x * e; w += e; }); return t / w; });
    const change = ta('change', (s, v, n = 1) => { const a = raw(s, v), p = back(a, n); return typeof v === 'boolean' ? (a.length > n ? v !== p : false) : v - p; }); ta('mom', (s, v, n) => change(s, v, n)); ta('roc', (s, v, n) => { const p = back(raw(s, v), n); return 100 * (v - p) / p; });
    ta('rsi', (s, v, n) => { const c = change(sub(s, 'c'), v), u = rma(sub(s, 'u'), isNa(c) ? N : Math.max(c, 0), n), d = rma(sub(s, 'd'), isNa(c) ? N : Math.max(-c, 0), n); return isNa(u) || isNa(d) ? N : d === 0 ? 100 : u === 0 ? 0 : 100 - 100 / (1 + u / d); });
    const trOf = first => { const i = R.i; return i === 0 ? (first ? D.high[0] - D.low[0] : N) : Math.max(D.high[i] - D.low[i], Math.abs(D.high[i] - D.close[i - 1]), Math.abs(D.low[i] - D.close[i - 1])); }; ta('tr', (s, h) => trOf(!!h)); const atr = ta('atr', (s, n) => rma(s, trOf(true), n));
    const pair = (a, b, src) => b === undefined ? [src[R.i], a] : [a, b], peak = (n, src, f) => ta(n, (s, a, b) => { const [v, k] = pair(a, b, D?.[src]), w = tail(s, v, k); return w ? f(w) : N; }), top = a => { let m = a[0]; for (const x of a) if (x > m) m = x; return m; }, low = a => { let m = a[0]; for (const x of a) if (x < m) m = x; return m; };
    const highest = peak('highest', 'high', top), lowest = peak('lowest', 'low', low); peak('highestbars', 'high', a => a.lastIndexOf(top(a)) - a.length + 1); peak('lowestbars', 'low', a => a.lastIndexOf(low(a)) - a.length + 1); ta('range', (s, v, n) => { const a = tail(s, v, n); return a ? top(a) - low(a) : N; }); ta('max', (s, v) => s.v = isNa(v) ? s.v ?? N : Math.max(s.v ?? v, v)); ta('min', (s, v) => s.v = isNa(v) ? s.v ?? N : Math.min(s.v ?? v, v));
    ta('stoch', (s, v, h, l, n) => { const a = highest(sub(s, 'h'), h, n), b = lowest(sub(s, 'l'), l, n); return a === b ? N : 100 * (v - b) / (a - b); });
    ta('macd', (s, v, f, w, g) => { const m = ema(sub(s, 'f'), v, f) - ema(sub(s, 'w'), v, w), q = ema(sub(s, 'g'), m, g); return [m, q, m - q]; });
    const variance = ta('variance', (s, v, n, b = true) => { const a = tail(s, v, n); if (!a) return N; const m = mean(a); return sum(a.map(x => (x - m) ** 2)) / (b ? n : n - 1); }), stdev = ta('stdev', (s, v, n, b = true) => Math.sqrt(variance(s, v, n, b))); const dev = ta('dev', (s, v, n) => { const a = tail(s, v, n); if (!a) return N; const m = mean(a); return mean(a.map(x => Math.abs(x - m))); });
    const bb = ta('bb', (s, v, n, m) => { const b = sma(sub(s, 'm'), v, n), d = m * stdev(sub(s, 'd'), v, n); return [b, b + d, b - d]; }); ta('bbw', (s, v, n, m) => { const [b, u, l] = bb(s, v, n, m); return 100 * (u - l) / b; });
    const kc = ta('kc', (s, v, n, m, tr = true) => { const b = ema(sub(s, 'm'), v, n), r = ema(sub(s, 'r'), tr ? trOf(true) : D.high[R.i] - D.low[R.i], n); return [b, b + r * m, b - r * m]; }); ta('kcw', (s, v, n, m, tr) => { const [b, u, l] = kc(s, v, n, m, tr); return (u - l) / b; });
    ta('cci', (s, v, n) => (v - sma(sub(s, 'm'), v, n)) / (.015 * dev(sub(s, 'd'), v, n))); ta('wpr', (s, n) => { const h = highest(sub(s, 'h'), D.high[R.i], n), l = lowest(sub(s, 'l'), D.low[R.i], n); return 100 * (D.close[R.i] - h) / (h - l); });
    ta('mfi', (s, v, n) => { const c = change(sub(s, 'c'), v), q = D.volume[R.i] * v, u = B['math.sum'](sub(s, 'u'), c > 0 ? q : 0, n), d = B['math.sum'](sub(s, 'd'), c < 0 ? q : 0, n); return d === 0 ? 100 : 100 - 100 / (1 + u / d); });
    ta('cmo', (s, v, n) => { const c = change(sub(s, 'c'), v), u = B['math.sum'](sub(s, 'u'), isNa(c) ? N : Math.max(c, 0), n), d = B['math.sum'](sub(s, 'd'), isNa(c) ? N : Math.max(-c, 0), n); return 100 * (u - d) / (u + d); }); ta('tsi', (s, v, a, b) => { const c = change(sub(s, 'c'), v), f = (k, x) => ema(sub(s, k + 2), ema(sub(s, k), x, b), a); return f('p', c) / f('q', Math.abs(c)); }); ta('cog', (s, v, n) => { const a = tail(s, v, n); if (!a) return N; let t = 0; a.forEach((x, i) => { t += x * (n - i); }); return -t / sum(a); });
    ta('cum', (s, v) => s.v = (s.v ?? 0) + nz(v)); ta('crossover', (s, a, b) => { const [x, y] = [s.x, s.y]; s.x = a; s.y = b; return a > b && x <= y; }); ta('crossunder', (s, a, b) => { const [x, y] = [s.x, s.y]; s.x = a; s.y = b; return a < b && x >= y; }); ta('cross', (s, a, b) => { const [x, y] = [s.x, s.y]; s.x = a; s.y = b; return a > b && x <= y || a < b && x >= y; });
    ta('valuewhen', (s, c, v, n = 0) => { const a = s.a ??= []; if (c && !isNa(c)) a.push(v); return back(a, n); }); ta('barssince', (s, c) => { if (c && !isNa(c)) s.i = R.i; return s.i === undefined ? N : R.i - s.i; });
    const pivot = (n, src, over) => ta(n, (s, a, b, c) => { if (c === undefined) { c = b; b = a; a = D[src][R.i]; } const w = raw(s, a), k = b + c + 1; if (w.length < k) return N; const o = w.length - 1 - c, p = w[o]; if (isNa(p)) return N; for (let i = 1; i <= b; i++) if (over(w[o - i], p) || isNa(w[o - i])) return N; for (let i = 1; i <= c; i++) if (over(w[o + i], p) || w[o + i] === p || isNa(w[o + i])) return N; return p; }); pivot('pivothigh', 'high', (x, p) => x > p); pivot('pivotlow', 'low', (x, p) => x < p);
    const sorted = a => a.slice().sort((x, y) => x - y), pct = (a, q) => { const b = sorted(a), k = q / 100 * (b.length - 1), i = Math.floor(k); return b[i] + ((b[i + 1] ?? b[i]) - b[i]) * (k - i); }, near = (a, q) => sorted(a)[Math.max(0, Math.ceil(q / 100 * a.length) - 1)], mode = a => { const m = new Map(); sorted(a).forEach(x => m.set(x, (m.get(x) ?? 0) + 1)); return [...m].reduce((p, q) => q[1] > p[1] ? q : p)[0]; };
    ta('median', (s, v, n) => { const a = tail(s, v, n); return a ? pct(a, 50) : N; }); ta('mode', (s, v, n) => { const a = tail(s, v, n); return a ? mode(a) : N; }); ta('percentile_linear_interpolation', (s, v, n, q) => { const a = tail(s, v, n); return a ? pct(a, q) : N; }); ta('percentile_nearest_rank', (s, v, n, q) => { const a = tail(s, v, n); return a ? near(a, q) : N; }); ta('percentrank', (s, v, n) => { const a = tail(s, v, n + 1); return a ? 100 * a.slice(0, -1).filter(x => x <= v).length / n : N; });
    const cov = (a, b) => { const x = mean(a), y = mean(b); return mean(a.map((q, i) => (q - x) * (b[i] - y))); }; ta('correlation', (s, a, b, n) => { const x = tail(sub(s, 'x'), a, n), y = tail(sub(s, 'y'), b, n); return x && y ? cov(x, y) / Math.sqrt(cov(x, x) * cov(y, y)) : N; });
    ta('linreg', (s, v, n, o = 0) => { const a = tail(s, v, n); if (!a) return N; const mx = (n - 1) / 2, my = mean(a); let p = 0, q = 0; a.forEach((y, x) => { p += (x - mx) * (y - my); q += (x - mx) ** 2; }); const k = q ? p / q : 0; return my + k * (n - 1 - o - mx); });
    const trend = (n, ok) => ta(n, (s, v, k) => { const a = raw(s, v); if (a.length <= k) return false; for (let i = 0; i < k; i++) if (!ok(back(a, i), back(a, i + 1))) return false; return true; }); trend('rising', (a, b) => a > b); trend('falling', (a, b) => a < b);
    ta('supertrend', (s, f, n) => { const a = atr(sub(s, 'a'), n), i = R.i, m = D.hl2[i], c = D.close[i], pc = D.close[i - 1]; if (isNa(a)) return [N, 1]; let u = m + f * a, l = m - f * a; if (s.u !== undefined) { l = l > s.l || pc < s.l ? l : s.l; u = u < s.u || pc > s.u ? u : s.u; } const d = s.u === undefined ? 1 : s.v === s.u ? (c > u ? -1 : 1) : c < l ? 1 : -1; s.u = u; s.l = l; s.v = d < 0 ? l : u; return [s.v, d]; });
    ta('dmi', (s, n, m) => { const i = R.i, u = i ? D.high[i] - D.high[i - 1] : N, d = i ? D.low[i - 1] - D.low[i] : N, t = rma(sub(s, 't'), trOf(false), n), p = 100 * rma(sub(s, 'p'), isNa(u) ? N : u > d && u > 0 ? u : 0, n) / t, q = 100 * rma(sub(s, 'q'), isNa(d) ? N : d > u && d > 0 ? d : 0, n) / t, z = p + q; return [p, q, 100 * rma(sub(s, 'x'), Math.abs(p - q) / (z === 0 ? 1 : z), m)]; });
    ta('sar', (s, st, inc, mx) => { const i = R.i, h = D.high, l = D.low; if (i === 0) return N; if (s.v === undefined) { s.up = D.close[i] > D.close[i - 1]; s.e = s.up ? h[i] : l[i]; s.v = s.up ? l[i - 1] : h[i - 1]; s.f = st; return s.v; } s.v += s.f * (s.e - s.v); let flip = false; if (s.up ? s.v > l[i] : s.v < h[i]) { flip = true; s.v = s.up ? Math.max(h[i], s.e) : Math.min(l[i], s.e); s.up = !s.up; s.e = s.up ? h[i] : l[i]; s.f = st; } if (!flip && (s.up ? h[i] > s.e : l[i] < s.e)) { s.e = s.up ? h[i] : l[i]; s.f = Math.min(s.f + inc, mx); } if (s.up) s.v = Math.min(s.v, l[i - 1], i > 1 ? l[i - 2] : Infinity); else s.v = Math.max(s.v, h[i - 1], i > 1 ? h[i - 2] : -Infinity); return s.v; });
    ta('vwap', (s, src, anchor, m) => { const i = R.i, v = src ?? D.hlc3[i], q = D.volume[i]; if (anchor === undefined ? R.newDay(i) : anchor) s.p = s.q = s.r = 0; if (s.q === undefined) s.p = s.q = s.r = 0; s.p += v * q; s.q += q; s.r += v * v * q; const w = s.p / s.q; if (m === undefined) return w; const d = m * Math.sqrt(Math.max(0, s.r / s.q - w * w)); return [w, w + d, w - d]; });
    const flow = (n, f) => ta(n, s => { const i = R.i; return s.v = (s.v ?? 0) + nz(f(i, D.close[i], i ? D.close[i - 1] : N)); }); flow('obv', (i, c, p) => c > p ? D.volume[i] : c < p ? -D.volume[i] : 0); flow('pvt', (i, c, p) => (c - p) / p * D.volume[i]); flow('accdist', (i, c) => D.high[i] === D.low[i] ? 0 : (2 * c - D.low[i] - D.high[i]) / (D.high[i] - D.low[i]) * D.volume[i]); flow('wad', (i, c, p) => c > p ? c - Math.min(D.low[i], p) : c < p ? c - Math.max(D.high[i], p) : 0);
    ta('wvad', () => { const i = R.i; return (D.close[i] - D.open[i]) / (D.high[i] - D.low[i]) * D.volume[i]; }); ta('iii', () => { const i = R.i; return (2 * D.close[i] - D.high[i] - D.low[i]) / ((D.high[i] - D.low[i]) * D.volume[i]); }); for (const [n, ok] of [['nvi', (a, b) => a < b], ['pvi', (a, b) => a > b]]) ta(n, s => { const i = R.i; s.v ??= 1; if (i && ok(D.volume[i], D.volume[i - 1])) s.v *= D.close[i] / D.close[i - 1]; return s.v; });
    /* เวลา: แท่งใช้เวลาเซิร์ฟเวอร์ของแหล่งราคา ถ้าระบุเขตเวลาจึงแปลงผ่าน UTC จริง */
    const off = () => (R.env.offset ?? 0) * 36e5, local = (t, z) => { if (isNa(z) || z === undefined || z === 'Etc/UTC') return t; const m = zoneMs(t - off(), z); return m === null ? t : t - off() + m; }, part = (n, f) => { B[n] = (t, z) => { t = t === undefined ? D.time[R.i] : t; return isNa(t) ? N : f(new Date(local(t, z))); }; };
    part('year', d => d.getUTCFullYear()); part('month', d => d.getUTCMonth() + 1); part('dayofmonth', d => d.getUTCDate()); part('dayofweek', d => d.getUTCDay() + 1); part('hour', d => d.getUTCHours()); part('minute', d => d.getUTCMinutes()); part('second', d => d.getUTCSeconds()); part('weekofyear', d => { const q = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); q.setUTCDate(q.getUTCDate() + 4 - (q.getUTCDay() || 7)); return Math.ceil(((q - Date.UTC(q.getUTCFullYear(), 0, 1)) / DAY + 1) / 7); });
    B.timestamp = (...a) => { if (a.length === 1) { if (isNa(a[0])) return N; const x = String(a[0]).trim(), zone = /([+-]\d{2}:?\d{2}|Z|GMT|UTC)$/.test(x) && /:|T/.test(x), t = Date.parse(/^\d{4}-\d{2}-\d{2}T/.test(x) ? x + (zone ? '' : 'Z') : zone ? x.replace(/(\d)\s+(\+|-)(\d{4})$/, '$1 $2$3') : x + ' UTC'); return isNa(t) ? N : t; } const z = typeof a[0] === 'string' ? a.shift() : null, t = Date.UTC(a[0], a[1] - 1, a[2] ?? 1, a[3] ?? 0, a[4] ?? 0, a[5] ?? 0); if (!z || z === 'Etc/UTC') return t; const m = zoneMs(t, z); return m === null ? t : t - m + off(); };
    const inside = (t, ses, z) => { if (R.prog.version < 5 && typeof ses === 'string' && ses && !ses.includes(':')) ses += ':23456'; if (isNa(ses) || ses === '' || ses === undefined) return true; const d = new Date(local(t, z)), now = d.getUTCHours() * 60 + d.getUTCMinutes(), [hours, days] = String(ses).split(':'), dow = d.getUTCDay() + 1; return hours.split(',').some(h => { if (h === '24x7') return true; const m = h.match(/^(\d\d)(\d\d)-(\d\d)(\d\d)$/); if (!m) return false; const a = +m[1] * 60 + +m[2], b = (+m[3] * 60 + +m[4]) || 1440, late = a >= b, on = late ? now >= a || now < b : now >= a && now < b, day = late && now < b ? (dow + 5) % 7 + 1 : dow; return on && (!days || days.includes(day)); }); };
    B.time = (tf, ses, z, k) => { if (typeof ses === 'number') { k = ses; ses = undefined; } const t = D.time[R.i - (k ?? 0)]; return t === undefined || !inside(t, ses, z) ? N : tf === undefined || tf === '' ? t : Math.max(tfFloor(t, tf), 0); }; B.time_close = (tf, ses, z, k) => { const t = B.time(tf, ses, z, k); return isNa(t) ? N : t + tfMs(tf || R.tf); };
    B['timeframe.in_seconds'] = tf => tfMs(tf === undefined || tf === '' ? R.tf : tf) / 1000; B['timeframe.change'] = (s, tf) => { const t = tfFloor(D.time[R.i], tf), was = s.t; s.t = t; return was !== undefined && was !== t; }; B['timeframe.from_seconds'] = s => s < 86400 ? String(Math.ceil(s / 60)) : s < 604800 ? `${Math.ceil(s / 86400)}D` : `${Math.ceil(s / 604800)}W`;
    /* ข้อความ */
    const pretty = (v, f) => { // รูปแบบ #.## หรือ 0.00
      if (isNa(v)) return 'NaN'; if (typeof v !== 'number') return Array.isArray(v) ? `[${v.map(x => pretty(x)).join(', ')}]` : R.enumText?.[v] ?? String(v); if (f === 'format.mintick') return v.toFixed(R.env.digits ?? 2); if (f === 'format.percent') return v.toFixed(2) + '%'; if (f === 'format.volume') return Math.abs(v) >= 1e9 ? (v / 1e9).toFixed(3) + 'B' : Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(3) + 'M' : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(3) + 'K' : String(+v.toFixed(3));
      const m = typeof f === 'string' && !f.startsWith('format.') && f.match(/^([^#0]*)([#0,]*)(?:\.([#0]*))?(%?)([^#0]*)$/); if (!m) return String(+v.toPrecision(12)); const d = m[3] ?? '', least = (d.match(/0/g) ?? []).length; let s = (m[4] ? v * 100 : v).toFixed(d.length); if (d.length > least) s = s.replace(new RegExp(`(\\.\\d{${least}}\\d*?)0+$`), '$1').replace(/\.$/, '');
      if (/^-0(\.0*)?$/.test(s)) s = s.slice(1); let [w, r] = s.split('.'); const z = (m[2].match(/0/g) ?? []).length; w = w.replace(/\d+/, q => q.padStart(z, '0')); if (m[2].includes(',')) w = w.replace(/\B(?=(\d{3})+$)/g, ','); return m[1] + w + (r ? '.' + r : '') + m[4] + m[5];
    };
    const stamp = (t, f = "yyyy-MM-dd'T'HH:mm:ssZ", z) => { if (isNa(t)) return 'NaN'; const d = new Date(local(t, z)), p = (v, n = 2) => String(v).padStart(n, '0'), H = d.getUTCHours(), mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']; return f.replace(/'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|hh|h|mm|m|ss|s|a|EEEE|E+|Z/g, (k, q) => q ?? ({ yyyy: d.getUTCFullYear(), yy: p(d.getUTCFullYear() % 100), MMMM: d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }), MMM: mon[d.getUTCMonth()], MM: p(d.getUTCMonth() + 1), M: d.getUTCMonth() + 1, dd: p(d.getUTCDate()), d: d.getUTCDate(), HH: p(H), H, hh: p(H % 12 || 12), h: H % 12 || 12, mm: p(d.getUTCMinutes()), m: d.getUTCMinutes(), ss: p(d.getUTCSeconds()), s: d.getUTCSeconds(), a: H < 12 ? 'AM' : 'PM', EEEE: day[d.getUTCDay()], Z: '+0000' }[k] ?? day[d.getUTCDay()].slice(0, 3))); };
    B['str.tostring'] = pretty; B['str.format_time'] = stamp; B['str.format'] = (f, ...a) => String(f).replace(/\{(\d+)(?:,\s*(number|date|time)(?:,\s*([^}]*))?)?\}/g, (_, i, k, p) => { const v = a[i]; return k === 'number' ? pretty(v, p === 'integer' ? '#' : p === 'percent' ? '#%' : p === 'currency' ? '$#,##0.00' : p || '#.###') : k ? stamp(v, p || (k === 'date' ? 'yyyy-MM-dd' : 'HH:mm:ss')) : typeof v === 'number' ? pretty(v, '#.###') : pretty(v); }).replace(/''/g, "'");
    const S = (n, f) => { B['str.' + n] = f; }; S('length', s => isNa(s) ? 0 : s.length); S('contains', (s, x) => s.includes(x)); S('pos', (s, x) => { const i = s.indexOf(x); return i < 0 ? N : i; }); S('substring', (s, a, b) => s.slice(a, b)); S('upper', s => s.toUpperCase()); S('lower', s => s.toLowerCase()); S('startswith', (s, x) => s.startsWith(x)); S('endswith', (s, x) => s.endsWith(x)); S('split', (s, x) => s.split(x)); S('trim', s => isNa(s) ? '' : s.trim()); S('repeat', (s, n, x = '') => Array(Math.max(0, n)).fill(s).join(x)); S('tonumber', s => { const v = parseFloat(s); return String(s).trim() === '' || !/^[\s\d.eE+-]+$/.test(s) ? N : v; });
    S('replace', (s, a, b, n = 0) => { let i = -1; for (let k = 0; k <= n; k++) { i = s.indexOf(a, i + 1); if (i < 0) return s; } return s.slice(0, i) + b + s.slice(i + a.length); }); S('replace_all', (s, a, b) => s.split(a).join(b)); S('match', (s, r) => { try { return s.match(new RegExp(r))?.[0] ?? ''; } catch { return err(`รูปแบบค้นหา ${r} ใช้ไม่ได้`); } });
    /* array */
    const A = (n, f) => { B['array.' + n] = (a, ...x) => Array.isArray(a) ? f(a, ...x) : err(`array.${n}: ตัวแปรนี้ไม่ใช่ array หรือยังว่าง (na)`); }, ix = (a, i, n) => { const k = i < 0 ? a.length + i : i; if (!(k >= 0 && k < a.length)) err(`array.${n}: ช่องที่ ${i} ไม่มีอยู่ (มี ${a.length} ช่อง)`); return Math.trunc(k); }, clean = a => a.filter(v => !isNa(v)), some = (a, f) => { const c = clean(a); return c.length ? f(c) : N; };
    const fresh = (n = 0, v) => n > 1e5 ? err('array ใหญ่เกิน 100,000 ช่อง') : Array(Math.max(0, n)).fill(v === undefined ? N : v); B['array.new'] = fresh; for (const t of ['float', 'int', 'bool', 'color', 'string', 'line', 'label', 'box', 'table', 'linefill']) B['array.new_' + t] = fresh; B['array.from'] = (...a) => a;
    A('push', (a, v) => { if (a.length >= 1e5) err('array ใหญ่เกิน 100,000 ช่อง'); a.push(v); }); A('pop', a => a.length ? a.pop() : err('array.pop: array ว่าง')); A('shift', a => a.length ? a.shift() : err('array.shift: array ว่าง')); A('unshift', (a, v) => { a.unshift(v); }); A('size', a => a.length); A('get', (a, i) => a[ix(a, i, 'get')]); A('set', (a, i, v) => { a[ix(a, i, 'set')] = v; }); A('insert', (a, i, v) => { a.splice(i < 0 ? a.length + i : i, 0, v); }); A('remove', (a, i) => a.splice(ix(a, i, 'remove'), 1)[0]); A('clear', a => { a.length = 0; }); A('copy', a => a.slice()); A('concat', (a, b) => { a.push(...b); return a; }); A('reverse', a => { a.reverse(); }); A('slice', (a, i, j) => a.slice(i, j));
    A('includes', (a, v) => a.includes(v)); A('indexof', (a, v) => a.indexOf(v)); A('lastindexof', (a, v) => a.lastIndexOf(v)); A('join', (a, s = ',') => a.map(x => pretty(x)).join(s)); A('first', a => a.length ? a[0] : err('array.first: array ว่าง')); A('last', a => a.length ? a.at(-1) : err('array.last: array ว่าง')); A('fill', (a, v, i = 0, j) => { a.fill(v, i, isNa(j) ? a.length : j); }); A('every', a => a.every(x => x && !isNa(x))); A('some', a => a.some(x => x && !isNa(x)));
    const cmp = (x, y) => typeof x === 'string' ? (x < y ? -1 : x > y ? 1 : 0) : nz(x, -Infinity) - nz(y, -Infinity) || 0; const field = f => x => x?.$?.startsWith?.('u:') ? (typeof f === 'string' ? x[f] : Object.values(x)[(f ?? 0) + 1]) : x, order = (o, f) => { const g = field(f); return (x, y) => o === 'order.descending' ? cmp(g(y), g(x)) : cmp(g(x), g(y)); }; A('sort', (a, o, f) => { a.sort(order(o, f)); }); A('sort_indices', (a, o, f) => { const c = order(o, f); return a.map((_, i) => i).sort((x, y) => c(a[x], a[y])); });
    A('max', (a, n = 0) => some(a, c => n ? sorted(c).at(-1 - n) ?? N : top(c))); A('min', (a, n = 0) => some(a, c => n ? sorted(c)[n] ?? N : low(c))); A('sum', a => some(a, sum)); A('avg', a => some(a, mean)); A('median', a => some(a, c => pct(c, 50))); A('mode', a => some(a, mode)); A('range', a => some(a, c => top(c) - low(c))); A('abs', a => a.map(Math.abs)); A('variance', (a, b = true) => some(a, c => { const m = mean(c); return sum(c.map(x => (x - m) ** 2)) / (b ? c.length : c.length - 1); })); A('stdev', (a, b = true) => Math.sqrt(B['array.variance'](a, b))); A('covariance', (a, b) => cov(a, b)); A('standardize', a => { const m = mean(a), d = B['array.stdev'](a); return a.map(x => d ? (x - m) / d : 1); });
    A('percentile_linear_interpolation', (a, q) => some(a, c => pct(c, q))); A('percentile_nearest_rank', (a, q) => some(a, c => near(c, q))); A('percentrank', (a, i) => 100 * a.filter((x, j) => j !== i && x <= a[i]).length / (a.length - 1)); const bs = (a, v) => { let l = 0, h = a.length; while (l < h) { const m = (l + h) >> 1; if (a[m] < v) l = m + 1; else h = m; } return l; }; const flat = (a, f) => { const g = field(f); return a.map(g); }; A('binary_search', (a, v, f) => { a = flat(a, f); const i = bs(a, v); return a[i] === v ? i : -1; }); A('binary_search_leftmost', (a, v, f) => { a = flat(a, f); const i = bs(a, v); return a[i] === v ? i : i - 1; }); A('binary_search_rightmost', (a, v, f) => { a = flat(a, f); let i = bs(a, v); if (a[i] !== v) return i; while (a[i + 1] === v) i++; return i; });
    /* map, matrix */
    const M = (n, f) => { B['map.' + n] = (m, ...x) => m instanceof Map ? f(m, ...x) : err(`map.${n}: ตัวแปรยังว่าง (na)`); }; B['map.new'] = () => new Map(); M('put', (m, k, v) => { const o = m.get(k); m.set(k, v); return o; }); M('get', (m, k) => m.has(k) ? m.get(k) : N); M('contains', (m, k) => m.has(k)); M('remove', (m, k) => { const o = m.get(k); m.delete(k); return o; }); M('keys', m => [...m.keys()]); M('values', m => [...m.values()]); M('size', m => m.size); M('clear', m => { m.clear(); }); M('copy', m => new Map(m)); M('put_all', (m, o) => { o.forEach((v, k) => m.set(k, v)); });
    const X = (n, f) => { B['matrix.' + n] = (m, ...x) => m?.$ === 'matrix' ? f(m, ...x) : err(`matrix.${n}: ตัวแปรยังว่าง (na)`); }, cell = (m, r, c) => { if (!(r >= 0 && r < m.a.length && c >= 0 && c < m.a[0].length)) err(`matrix: ไม่มีช่องแถว ${r} คอลัมน์ ${c}`); }; B['matrix.new'] = (r = 0, c = 0, v) => ({ $: 'matrix', a: Array.from({ length: r }, () => fresh(c, v)) });
    X('get', (m, r, c) => { cell(m, r, c); return m.a[r][c]; }); X('set', (m, r, c, v) => { cell(m, r, c); m.a[r][c] = v; }); X('rows', m => m.a.length); X('columns', m => m.a[0]?.length ?? 0); X('elements_count', m => m.a.length * (m.a[0]?.length ?? 0)); X('row', (m, r) => m.a[r].slice()); X('col', (m, c) => m.a.map(r => r[c])); X('fill', (m, v) => { m.a.forEach(r => r.fill(v)); }); X('add_row', (m, i, v) => { i ??= m.a.length; m.a.splice(i, 0, v ? v.slice() : fresh(m.a[0]?.length ?? 0)); }); X('add_col', (m, i, v) => { if (!m.a.length && v) m.a = v.map(() => []); m.a.forEach((r, k) => r.splice(i ?? r.length, 0, v ? v[k] : N)); }); X('remove_row', (m, i) => m.a.splice(i ?? m.a.length - 1, 1)[0]); X('remove_col', (m, i) => m.a.map(r => r.splice(i ?? r.length - 1, 1)[0])); X('transpose', m => ({ $: 'matrix', a: (m.a[0] ?? []).map((_, c) => m.a.map(r => r[c])) }));
    const mx = a => ({ $: 'matrix', a }), all = m => m.a.flat(), size = (m, o) => { if (m.a.length !== o.a.length || m.a[0]?.length !== o.a[0]?.length) err('matrix: ขนาดไม่เท่ากัน'); }, square = m => { if (m.a.length !== m.a[0]?.length) err('matrix: ต้องเป็นตารางจัตุรัส'); }, by = (n, f) => X(n, (m, o) => o?.$ === 'matrix' ? (size(m, o), mx(m.a.map((r, i) => r.map((v, j) => f(v, o.a[i][j]))))) : mx(m.a.map(r => r.map(v => f(v, o)))));
    by('sum', (a, b) => a + b); by('diff', (a, b) => a - b); const mul = (m, o) => o?.$ === 'matrix' ? (m.a[0]?.length !== o.a.length && err('matrix.mult: จำนวนคอลัมน์กับแถวไม่ตรงกัน'), mx(m.a.map(r => o.a[0].map((_, j) => r.reduce((t, v, k) => t + v * o.a[k][j], 0))))) : Array.isArray(o) ? m.a.map(r => r.reduce((t, v, k) => t + v * o[k], 0)) : mx(m.a.map(r => r.map(v => v * o))); X('mult', mul); X('pow', (m, n) => { square(m); let r = mx(m.a.map((q, i) => q.map((_, j) => +(i === j)))); for (let i = 0; i < n; i++) r = mul(r, m); return r; });
    X('copy', m => mx(m.a.map(r => r.slice()))); for (const n of ['avg', 'max', 'min', 'median', 'mode']) X(n, m => B['array.' + n](all(m))); X('trace', m => { square(m); return m.a.reduce((t, r, i) => t + r[i], 0); }); X('reverse', m => { m.a.reverse().forEach(r => r.reverse()); }); X('reshape', (m, r, c) => { const v = all(m); if (v.length !== r * c) err('matrix.reshape: จำนวนช่องไม่เท่าเดิม'); m.a = Array.from({ length: r }, (_, i) => v.slice(i * c, i * c + c)); }); X('swap_rows', (m, a, b) => { [m.a[a], m.a[b]] = [m.a[b], m.a[a]]; }); X('swap_columns', (m, a, b) => { m.a.forEach(r => { [r[a], r[b]] = [r[b], r[a]]; }); }); X('submatrix', (m, a = 0, b = m.a.length, c = 0, d = m.a[0]?.length ?? 0) => mx(m.a.slice(a, b).map(r => r.slice(c, d)))); X('concat', (m, o) => { m.a.push(...o.a.map(r => r.slice())); return m; }); X('sort', (m, c = 0, o, f) => { const k = order(o, f); m.a.sort((x, y) => k(x[c], y[c])); }); X('is_square', m => m.a.length === m.a[0]?.length); X('is_zero', m => all(m).every(v => v === 0)); X('is_symmetric', m => m.a.length === m.a[0]?.length && m.a.every((r, i) => r.every((v, j) => v === m.a[j][i])));
    const solve = m => { square(m); const n = m.a.length, a = m.a.map((r, i) => [...r, ...r.map((_, j) => +(i === j))]); let det = 1; for (let i = 0; i < n; i++) { let k = i; for (let j = i + 1; j < n; j++) if (Math.abs(a[j][i]) > Math.abs(a[k][i])) k = j; if (!a[k][i]) return [0, null]; if (k !== i) { [a[i], a[k]] = [a[k], a[i]]; det = -det; } det *= a[i][i]; const d = a[i][i]; a[i] = a[i].map(v => v / d); a.forEach((r, j) => { if (j !== i && r[i]) { const q = r[i]; a[j] = r.map((v, c) => v - q * a[i][c]); } }); } return [det, mx(a.map(r => r.slice(n)))]; }; X('det', m => solve(m)[0]); X('inv', m => solve(m)[1] ?? N);
    X('kron', (m, o) => mx(m.a.flatMap(r => o.a.map(q => r.flatMap(v => q.map(w => v * w)))))); X('is_identity', m => m.a.length === (m.a[0]?.length ?? 0) && m.a.every((r, i) => r.every((v, j) => v === +(i === j)))); const flip = m => mx((m.a[0] ?? []).map((_, j) => m.a.map(r => r[j])));
    X('pinv', m => { const t = flip(m), tall = m.a.length >= (m.a[0]?.length ?? 0), q = solve(tall ? mul(t, m) : mul(m, t))[1]; return q ? (tall ? mul(q, t) : mul(t, q)) : err('matrix.pinv: ทำไม่ได้กับ matrix นี้'); });
    const eigen = m => { // หมุนทีละคู่ (Jacobi) ใช้ได้กับ matrix สมมาตร เช่น covariance
      square(m); const n = m.a.length, a = m.a.map(r => r.slice()), v = a.map((_, i) => a.map((_, j) => +(i === j))), big = Math.max(...all(m).map(Math.abs)) || 1; if (a.some((r, i) => r.some((x, j) => Math.abs(x - a[j][i]) > big * 1e-9))) err('matrix.eigenvalues / eigenvectors รองรับเฉพาะ matrix สมมาตร');
      for (let k = 0; k < 60; k++) { let off = 0; for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) { off = Math.max(off, Math.abs(a[p][q])); if (Math.abs(a[p][q]) < big * 1e-15) continue; const h = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (h < 0 ? -1 : 1) / (Math.abs(h) + Math.hypot(h, 1)), c = 1 / Math.hypot(t, 1), z = t * c; for (let i = 0; i < n; i++) { const x = a[i][p], y = a[i][q]; a[i][p] = c * x - z * y; a[i][q] = z * x + c * y; } for (let i = 0; i < n; i++) { const x = a[p][i], y = a[q][i]; a[p][i] = c * x - z * y; a[q][i] = z * x + c * y; const e = v[i][p], f = v[i][q]; v[i][p] = c * e - z * f; v[i][q] = z * e + c * f; } } if (off < big * 1e-13) break; }
      const o = a.map((_, i) => i).sort((x, y) => a[y][y] - a[x][x]); return [o.map(i => a[i][i]), mx(v.map(r => o.map(i => r[i])))]; };
    X('eigenvalues', m => eigen(m)[0]); X('eigenvectors', m => eigen(m)[1]); X('rank', m => { const a = m.a.map(r => r.slice()); let k = 0; for (let c = 0; c < (a[0]?.length ?? 0) && k < a.length; c++) { let p = k; for (let j = k; j < a.length; j++) if (Math.abs(a[j][c]) > Math.abs(a[p][c])) p = j; if (Math.abs(a[p][c]) < 1e-10) continue; [a[k], a[p]] = [a[p], a[k]]; for (let j = k + 1; j < a.length; j++) { const q = a[j][c] / a[k][c]; a[j] = a[j].map((v, i) => v - q * a[k][i]); } k++; } return k; });
    ta('rci', (s, v, n) => { const a = tail(s, v, n); if (!a) return N; const rank = a.map(x => 1 + a.filter(y => y > x).length + (a.filter(y => y === x).length - 1) / 2); let d = 0; rank.forEach((r, i) => { d += (n - i - r) ** 2; }); return 100 * (1 - 6 * d / (n * (n * n - 1))); });
    ta('pivot_point_levels', (s, type, anchor, live) => { // P R1 S1 R2 S2 ... R5 S5
      const i = R.i, now = s.now; if (anchor || !now) { s.old = now; s.now = { o: D.open[i], h: D.high[i], l: D.low[i], c: D.close[i] }; } else { now.h = Math.max(now.h, D.high[i]); now.l = Math.min(now.l, D.low[i]); now.c = D.close[i]; }
      const q = live ? s.now : s.old, out = Array(11).fill(N); if (!q) return out; const { o, h, l, c } = q, r = h - l, set = (...a) => { a.forEach((x, k) => { out[k] = x; }); return out; }, p = (h + l + c) / 3;
      if (type === 'Fibonacci') return set(p, p + .382 * r, p - .382 * r, p + .618 * r, p - .618 * r, p + r, p - r); if (type === 'Classic') return set(p, 2 * p - l, 2 * p - h, p + r, p - r, p + 2 * r, p - 2 * r, p + 3 * r, p - 3 * r); if (type === 'Camarilla') return set(p, c + 1.1 * r / 12, c - 1.1 * r / 12, c + 1.1 * r / 6, c - 1.1 * r / 6, c + 1.1 * r / 4, c - 1.1 * r / 4, c + 1.1 * r / 2, c - 1.1 * r / 2, h / l * c, c - (h / l * c - c));
      if (type === 'DM') { const x = o === c ? h + l + 2 * c : c > o ? 2 * h + l + c : 2 * l + h + c; return set(x / 4, x / 2 - l, x / 2 - h); } if (type === 'Woodie') { const w = (h + l + 2 * (live ? D.open[i] : s.now.o)) / 4, r3 = h + 2 * (w - l), s3 = l - 2 * (h - w); return set(w, 2 * w - l, 2 * w - h, w + r, w - r, r3, s3, r3 + r, s3 - r); }
      return set(p, 2 * p - l, 2 * p - h, p + r, p - r, 2 * p + h - 2 * l, 2 * p - (2 * h - l), 3 * p + h - 3 * l, 3 * p - (3 * h - l), 4 * p + h - 4 * l, 4 * p - (4 * h - l)); });
    /* strategy */
    for (const k of ['entry', 'order', 'exit', 'close', 'close_all', 'cancel', 'cancel_all']) B['strategy.' + k] = (...a) => { const o = {}; SIG['strategy.' + k].forEach((n, i) => { if (!isNa(a[i])) o[n] = a[i]; }); if (typeof o.comment === 'boolean') { o.when = o.comment; delete o.comment; } if (o.when !== false && !(own(o, 'when') && !o.when)) R.st[k](o); return N; };
    B['strategy.risk.allow_entry_in'] = v => { R.st.allow = v === 'strategy.direction.long' ? 1 : v === 'strategy.direction.short' ? -1 : 0; }; B['strategy.default_entry_qty'] = p => R.st.size(p); B['strategy.convert_to_account'] = B['strategy.convert_to_symbol'] = v => v;
    const TF = { entry_price: t => t.ep, exit_price: t => t.xp, profit: t => t.pnl, profit_percent: t => 100 * t.pnl / (t.ep * t.qty), size: t => t.dir * t.qty, entry_bar_index: t => t.ei, exit_bar_index: t => t.xi, entry_time: t => t.et, exit_time: t => t.xt, entry_id: t => t.id, exit_id: t => t.by, entry_comment: t => t.note ?? '', exit_comment: t => t.why ?? '', commission: t => t.fee, max_runup: t => t.up, max_drawdown: t => t.dd, max_runup_percent: t => 100 * t.up / (t.ep * t.qty), max_drawdown_percent: t => 100 * t.dd / (t.ep * t.qty) };
    for (const k in TF) { B['strategy.closedtrades.' + k] = i => { const t = R.st.closed[i]; return t ? TF[k](t) ?? N : N; }; if (!k.startsWith('exit')) B['strategy.opentrades.' + k] = i => { const t = R.st.open[i]; return t ? TF[k]({ ...t, pnl: R.st.float(t) }) ?? N : N; }; }
    B['chart.point.copy'] = p => ({ ...p });
    /* ของที่วาด */
    B['chart.point.new'] = (time, index, price) => ({ $: 'point', time, index, price }); B['chart.point.from_index'] = (index, price) => ({ $: 'point', index, time: D.time[index] ?? N, price }); B['chart.point.from_time'] = (time, price) => ({ $: 'point', time, index: N, price }); B['chart.point.now'] = price => ({ $: 'point', time: D.time[R.i], index: R.i, price: price ?? D.close[R.i] });
    const has = o => !isNa(o) && o.$, W = (kind, gets, sets) => { B[kind + '.delete'] = o => { if (has(o)) { R.things[kind].delete(o); o.gone = true; if (kind === 'line') for (const f of R.things.linefill) if (f.line1 === o || f.line2 === o) R.things.linefill.delete(f); } }; if (kind !== 'table' && kind !== 'polyline') B[kind + '.copy'] = o => B.copyOf(o); for (const k of gets) B[`${kind}.get_${k}`] = o => has(o) ? o[k] ?? N : N; for (const k of sets) B[`${kind}.set_${k}`] = (o, v) => { if (has(o)) o[k] = v; }; };
    W('label', ['x', 'y', 'text'], ['x', 'y', 'text', 'xloc', 'yloc', 'color', 'style', 'textcolor', 'size', 'textalign', 'tooltip', 'text_font_family', 'text_formatting']); W('line', ['x1', 'y1', 'x2', 'y2'], ['x1', 'y1', 'x2', 'y2', 'extend', 'color', 'style', 'width']); W('box', ['left', 'top', 'right', 'bottom'], ['left', 'top', 'right', 'bottom', 'border_color', 'border_width', 'border_style', 'extend', 'bgcolor', 'text', 'text_size', 'text_color', 'text_halign', 'text_valign', 'text_wrap', 'text_font_family', 'text_formatting']); W('linefill', ['line1', 'line2'], ['color']); W('table', [], ['position', 'bgcolor', 'frame_color', 'frame_width', 'border_color', 'border_width']); W('polyline', [], []);
    const both = (n, a, b) => { B[n] = (o, x, y) => { if (has(o)) { o[a] = x; o[b] = y; } }; }, spot = (n, a, b) => { B[n] = (o, p) => { if (has(o)) { o[a] = o.xloc === 'xloc.bar_time' ? p.time : p.index; o[b] = p.price; } }; }; both('label.set_xy', 'x', 'y'); both('line.set_xy1', 'x1', 'y1'); both('line.set_xy2', 'x2', 'y2'); both('box.set_lefttop', 'left', 'top'); both('box.set_rightbottom', 'right', 'bottom'); spot('label.set_point', 'x', 'y'); spot('line.set_first_point', 'x1', 'y1'); spot('line.set_second_point', 'x2', 'y2'); spot('box.set_top_left_point', 'left', 'top'); spot('box.set_bottom_right_point', 'right', 'bottom');
    B['line.set_xloc'] = (o, a, b, x) => { if (has(o)) Object.assign(o, { x1: a, x2: b, xloc: x }); }; B['box.set_xloc'] = (o, a, b, x) => { if (has(o)) Object.assign(o, { left: a, right: b, xloc: x }); }; B['line.get_price'] = (o, x) => has(o) ? o.y1 + (o.y2 - o.y1) * (x - o.x1) / (o.x2 - o.x1) : N;
    const make = (kind, n) => { B[n] = (...a) => { const o = { $: kind, id: ++R.uid, bar: R.i }; SIG[n].forEach((k, i) => { if (a[i] !== undefined) o[k] = a[i]; }); return R.keep(kind, o); }; }; make('polyline', 'polyline.new'); make('linefill', 'linefill.new'); B['table.new'] = (...a) => { const o = { $: 'table', id: ++R.uid, cells: {}, merged: [] }; SIG['table.new'].forEach((k, i) => { if (a[i] !== undefined) o[k] = a[i]; }); return R.keep('table', o); };
    for (const k of RAW) B[k] = (...a) => R.draw(k.split('.')[0], a, {});
    B['table.cell'] = (t, ...a) => { if (!has(t)) return; const [c, r] = a; if (!(c < t.columns && r < t.rows)) err(`table.cell: ไม่มีคอลัมน์ ${c} แถว ${r}`); const o = {}; SIG['table.cell'].slice(1).forEach((k, i) => { if (a[i] !== undefined) o[k] = a[i]; }); t.cells[`${c},${r}`] = o; }; for (const k of SIG['table.cell'].slice(3)) B['table.cell_set_' + k] = (t, c, r, v) => { if (has(t)) (t.cells[`${c},${r}`] ??= { column: c, row: r })[k] = v; };
    B['table.merge_cells'] = (t, a, b, c, d) => { if (has(t)) t.merged.push([a, b, c, d]); }; B['table.clear'] = (t, a, b, c = a, d = b) => { if (has(t)) for (let x = a; x <= c; x++) for (let y = b; y <= d; y++) delete t.cells[`${x},${y}`]; };
    return B;
  }

  /* ---------- 8. ทางเข้า ---------- */
  // env: { symbol, tf (แบบ Pine), digits, offset, data: { 'SYMBOL|TF': แท่ง }, inputs: ค่าที่ผู้ใช้ตั้ง } -> { need } = ขอแท่งเพิ่มก่อน | ผลลัพธ์
  function run(prog, bars, env) {
    const e = { now: Date.now(), bg: '#FFFFFF', fg: '#131722', data: {}, inputs: {}, ...env, need: new Set() }, t0 = Date.now(); e.until = t0 + (env.limit ?? 8000); const R = new Run(prog, bars, e);
    try { R.go(); } catch (x) { if (e.need.size) return { need: [...e.need] }; if (x instanceof RangeError) x = new PineError('เรียกฟังก์ชันซ้อนกันไม่จบ หรือข้อมูลใหญ่เกินไป'); x.line ??= R.line?.(); throw x; }
    return e.need.size ? { need: [...e.need] } : { ...R.result(), n: bars.length, first: bars[0]?.timestamp, ms: Date.now() - t0 };
  }
  root.PINE_CORE = { compile, run, PineError, tfMs, NOTE: { alert: 'สคริปต์นี้มี alert กด 🔔 ด้านบนเพื่อเปิดแจ้งเตือน', tile: 'Pine Tiles ยังไม่แสดง ส่วนอื่นของสคริปต์ทำงานปกติ', 'indicator timeframe': 'ช่อง timeframe ใน indicator() ใช้ไม่ได้ จะคิดตาม TF ของกราฟ' }, note: n => root.PINE_CORE.NOTE[n] ?? `${n} ${NEEDS} (ได้ค่าว่าง)` };

  /* ---------- 9. ใน Worker: รันแยกจากหน้าเว็บ ไม่มีทางออกเน็ตหรือแตะข้อมูลอื่น ---------- */
  if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
    const post = root.postMessage.bind(root), add = root.addEventListener.bind(root); for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'Worker', 'WebTransport']) { try { Object.defineProperty(root, k, { value: undefined, configurable: false, writable: false }); } catch { /* บาง browser ไม่มี */ } }
    const kept = new Map(); add('message', ({ data: m }) => {
      try { const key = m.code + JSON.stringify(m.libs ?? {}); let p = kept.get(key); if (!p) { p = compile(m.code, m.libs); kept.set(key, p); if (kept.size > 20) kept.delete(kept.keys().next().value); } post({ id: m.id, out: run(p, m.bars, m.env) }); } catch (e) { post({ id: m.id, error: e.message, line: e.line, own: e instanceof PineError }); }
    });
  }
})(typeof self !== 'undefined' ? self : globalThis);
