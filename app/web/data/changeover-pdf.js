/* A selectable, paginated A4 crew-change report. All assets are local. */
window.CrewPDF = (() => {
  "use strict";
  const width = 841.89, height = 595.28, margin = 27, pageBottom = height - 31;
  const tableWidth = width - 2 * margin;
  const weights = [0.115, 0.225, 0.082, 0.102, 0.158, 0.160, 0.158];
  const colors = {
    navy: [0.08, 0.18, 0.24], text: [0.10, 0.16, 0.19], muted: [0.26, 0.34, 0.38],
    teal: [0.04, 0.35, 0.32], accent: [0.02, 0.43, 0.39], pale: [0.89, 0.94, 0.93],
    edge: [0.79, 0.83, 0.84], off: [0.48, 0.20, 0.12], paper: [1, 1, 1]
  };
  const clean = value => String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '  ');
  const hex4 = number => number.toString(16).padStart(4, '0');
  const dateLabel = (iso, options) => {
    const d = new Date(iso + 'T12:00:00Z');
    return Number.isFinite(+d) ? d.toLocaleDateString('en-GB', {...options, timeZone: 'UTC'}) : clean(iso);
  };

  // Allocate one PDF character ID for each distinct character used in the report.
  // Mapping IDs to both font glyphs and Unicode keeps accented names searchable.
  function makeFace(doc, assets, key) {
    const {PDFName, PDFString, PDFHexString, pushGraphicsState, popGraphicsState, beginText, endText,
      showText, setTextMatrix, setFillingRgbColor, setFontAndSize} = window.PDFLib;
    const lookup = new Map(assets.chars.map(([code, glyph, advance]) => [code, {glyph, advance}]));
    const used = new Map();
    const reference = doc.context.nextRef();
    const name = PDFName.of(key);
    function get(ch) {
      const cp = ch.codePointAt(0), metrics = lookup.get(cp);
      if (!metrics) throw new Error('The PDF font cannot display “' + ch + '”. Use Print and choose Save as PDF to keep this character.');
      return metrics;
    }
    function measure(value, size) {
      let advance = 0;
      for (const ch of value) advance += get(ch).advance;
      return advance * size / assets.units;
    }
    function draw(page, value, x, baseline, size, color = colors.text) {
      if (!value) return;
      let encoded = '';
      for (const ch of value) {
        if (!used.has(ch)) used.set(ch, {id: used.size + 1, ...get(ch)});
        encoded += hex4(used.get(ch).id);
      }
      page.pushOperators(pushGraphicsState(), beginText(), setFillingRgbColor(...color), setFontAndSize(name, size),
        setTextMatrix(1, 0, 0, 1, x, page.getHeight() - baseline), showText(PDFHexString.of(encoded)), endText(), popGraphicsState());
    }
    function finish() {
      const ctx = doc.context;
      const binary = Uint8Array.from(atob(assets.data), c => c.charCodeAt(0));
      const file = ctx.register(ctx.flateStream(binary, {Length1: binary.length}));
      const scale = n => Math.round(n * 1000 / assets.units);
      const descriptor = ctx.register(ctx.obj({Type: 'FontDescriptor', FontName: assets.name, Flags: 4,
        FontBBox: assets.box.map(scale), ItalicAngle: 0, Ascent: scale(assets.ascent), Descent: scale(assets.descent),
        CapHeight: scale(assets.cap), StemV: assets.weight >= 600 ? 120 : 85, FontFile2: file}));
      const map = new Uint8Array((used.size + 1) * 2);
      const widths = [], pairs = [];
      for (const [ch, {id, glyph, advance}] of used) {
        map[id * 2] = glyph >> 8;
        map[id * 2 + 1] = glyph & 255;
        widths.push(scale(advance));
        const unicode = ch.split('').map(unit => hex4(unit.charCodeAt(0))).join('');
        pairs.push('<' + hex4(id) + '> <' + unicode + '>');
      }
      const cid = ctx.register(ctx.obj({Type: 'Font', Subtype: 'CIDFontType2', BaseFont: assets.name,
        CIDSystemInfo: {Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0},
        FontDescriptor: descriptor, CIDToGIDMap: ctx.register(ctx.flateStream(map)), W: widths.length ? [1, widths] : []}));
      const cmap = ['/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
        '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
        '/CMapName /CrewRosterUnicode def', '/CMapType 2 def',
        '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange'];
      for (let i = 0; i < pairs.length; i += 100) {
        const part = pairs.slice(i, i + 100);
        cmap.push(part.length + ' beginbfchar', ...part, 'endbfchar');
      }
      cmap.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
      ctx.assign(reference, ctx.obj({Type: 'Font', Subtype: 'Type0', BaseFont: assets.name,
        Encoding: 'Identity-H', DescendantFonts: [cid], ToUnicode: ctx.register(ctx.flateStream(cmap.join('\n')))}));
    }
    return {measure, draw, finish, attach: page => page.node.setFontDictionary(name, reference)};
  }

  function wrap(value, face, size, limit) {
    return clean(value).split('\n').flatMap(paragraph => {
      if (!paragraph) return [''];
      const lines = [];
      let line = '', lineWidth = 0;
      for (const word of paragraph.trim().split(/\s+/u)) {
        const w = face.measure(word, size), gap = line ? face.measure(' ', size) : 0;
        if (line && lineWidth + gap + w > limit) {
          lines.push(line);
          line = ''; lineWidth = 0;
        }
        if (w <= limit) {
          if (line) { line += ' '; lineWidth += gap; }
          line += word; lineWidth += w;
        } else {
          for (const ch of word) {
            const cw = face.measure(ch, size);
            if (line && lineWidth + cw > limit) {
              lines.push(line); line = ''; lineWidth = 0;
            }
            line += ch; lineWidth += cw;
          }
        }
      }
      lines.push(line);
      return lines;
    });
  }

  async function create(report) {
    if (!window.PDFLib || !window.CrewFontData) throw new Error('The PDF files are missing. Extract the entire Inishmore OS folder, or use Print and choose Save as PDF.');
    const {PDFDocument, rgb} = window.PDFLib;
    const doc = await PDFDocument.create();
    doc.setTitle(clean(report.title) + ' · ' + clean(report.date));
    doc.setSubject('Isle of Inishmore crew-change working hours');
    doc.setCreator('Inishmore OS');
    const regular = makeFace(doc, window.CrewFontData.Regular, 'CrewRegular');
    const bold = makeFace(doc, window.CrewFontData.Bold, 'CrewBold');
    const date = dateLabel(report.date, {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'});
    const dates = report.dates.map(d => dateLabel(d, {weekday: 'short', day: '2-digit', month: 'short'}));
    const shown = weights.map((_,i)=>i).filter(i=>!report.visibleColumns || report.visibleColumns.includes(i));
    const total = shown.reduce((sum,i)=>sum+weights[i],0);
    const columns = shown.map(i=>tableWidth*weights[i]/total);
    const left = columns.map((_,i)=>margin+columns.slice(0,i).reduce((sum,w)=>sum+w,0));
    const headings = shown.map(i=>['Position', 'Name', 'Day / night', 'Sign on / off', ...dates][i]);
    const rowFont = 8.25, leading = 10.1, groupHeight = 15;
    let page, top, bodyStart;
    const rect = (x, y, w, h, fill) => page.drawRectangle({x, y: height - y - h, width: w, height: h, color: rgb(...fill)});
    const lineAt = (x1, x2, y, color, thickness = 0.45) => page.drawLine({
      start: {x: x1, y: height - y}, end: {x: x2, y: height - y}, color: rgb(...color), thickness
    });
    function newPage() {
      page = doc.addPage([width, height]);
      regular.attach(page); bold.attach(page);
      const first = doc.getPageCount() === 1;
      const title = clean(report.title || 'Crew changeover');
      bold.draw(page, 'ISLE OF INISHMORE', margin, 27, 8.1, colors.teal);
      const rightDate = date + (report.watch ? '  /  ' + clean(report.watch) : '');
      const info = wrap(rightDate, regular, 9, tableWidth - 190);
      info.forEach((s, i) => regular.draw(page, s, width - margin - regular.measure(s, 9), 27 + i * 11, 9, colors.muted));
      top = 39 + (info.length - 1) * 11;
      const titleSize = first ? 21 : 15;
      const titleLines = wrap(title, bold, titleSize, tableWidth);
      for (const s of titleLines) { bold.draw(page, s, margin, top + titleSize * 0.78, titleSize, colors.navy); top += titleSize + 1; }
      top += 3;
      const workingHours = 'Working hours   ·   Day shift  ' + clean(report.dayHours || '—') + '     /     Night shift  ' + clean(report.nightHours || '—');
      const shiftLines = wrap(workingHours, regular, 9.1, tableWidth);
      for (const s of shiftLines) { regular.draw(page, s, margin, top + 7, 9.1, colors.muted); top += 11; }
      top += 4;
      if (top + 60 >= pageBottom) throw new Error('The PDF header is too long to fit on a page. Shorten the report title or shift details, or use Print.');
      rect(margin, top, tableWidth, 18, colors.navy);
      headings.forEach((s, i) => bold.draw(page, s, left[i] + 5, top + 12.3, 8.2, colors.paper));
      top += 18;
      bodyStart = top;
    }
    function section(label, continued, firstLines = 1) {
      const title = clean(label) + (continued ? '  (continued)' : '');
      if (top > bodyStart && top + groupHeight + leading * firstLines + 3.2 > pageBottom) newPage();
      rect(margin, top, tableWidth, groupHeight, colors.pale);
      rect(margin, top, 2, groupHeight, colors.accent);
      bold.draw(page, title, margin + 5, top + 10.6, 8.4, colors.teal);
      top += groupHeight;
    }
    newPage();
    for (const group of report.groups) {
      let firstRow = true;
      for (const row of group.rows.length ? group.rows : [new Array(7).fill('')]) {
        const cells = columns.map((w, i) => wrap(row[shown[i]], regular, rowFont, w - 10));
        const rowLines = Math.max(...cells.map(c => c.length));
        if (firstRow) {
          section(group.name, false, rowLines <= 20 ? rowLines : 1);
          firstRow = false;
        }
        let start = 0;
        while (start < rowLines) {
          const available = Math.floor((pageBottom - top - 3.2) / leading);
          if (available < 1 || (start === 0 && available < rowLines && rowLines <= 20 && top > bodyStart + groupHeight)) {
            newPage(); section(group.name, true);
            continue;
          }
          const count = Math.min(rowLines - start, available);
          cells.forEach((cell, i) => {
            const sign = clean(row[shown[i]]).toLowerCase();
            const color = shown[i] === 3 && sign === 'off' ? colors.off : shown[i] === 3 && sign === 'on' ? colors.teal : colors.text;
            cell.slice(start, start + count).forEach((s, j) => regular.draw(page, s, left[i] + 5, top + 9.0 + j * leading, rowFont, color));
          });
          top += count * leading + 3.2;
          lineAt(margin, width - margin, top, colors.edge);
          start += count;
        }
      }
    }
    const pages = doc.getPages();
    pages.forEach((p, i) => {
      page = p;
      lineAt(margin, width - margin, height - 23, colors.edge);
      regular.draw(page, 'Deck department  /  Crew changeover', margin, height - 12, 7.6, colors.muted);
      const label = 'Page ' + (i + 1) + ' of ' + pages.length;
      regular.draw(page, label, width - margin - regular.measure(label, 7.6), height - 12, 7.6, colors.muted);
    });
    regular.finish(); bold.finish();
    return doc.save();
  }
  async function download(report) {
    const bytes = await create(report);
    const url = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Inishmore-Crew-Changeover-' + clean(report.date).replace(/[^0-9-]/g, '') + '.pdf';
    document.body.appendChild(link);
    link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return {create, download, text: {makeFace, wrap}};
})();
