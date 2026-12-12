/* Makes a real PDF file of a learner's notes, in the browser, without any library.
   notesPdf({ title, sub, items:[{ label, head, text }] }) -> Promise<Blob>
   Western text is written as text (it can be selected and searched). When the notes hold characters the standard PDF
   fonts don't have (Arabic, emoji, …), the browser draws the pages and they are stored as pictures instead. */
(function(){
  const W = 595, H = 842, M = 56, FONT = "Arial, Helvetica, sans-serif";   // A4 in points; Arial is as wide as the PDF font Helvetica
  const INK = [28, 35, 45], MUTED = [85, 100, 111], TEAL = [18, 122, 102];
  // the characters of the PDF font's encoding (WinAnsi) that are not at their Unicode place
  const WIN = {}; [..."€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ"].forEach((c, i) => WIN[c] = 0x80 + i);
  WIN[" "] = WIN[" "] = 0xa0;
  const code = c => { const n = c.codePointAt(0); return WIN[c] || ((n >= 32 && n < 127) || (n >= 160 && n < 256) ? n : 0); };
  const clean = s => String(s || "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f​﻿]/g, "").normalize("NFC");
  const ctx = document.createElement("canvas").getContext("2d");

  const font = (size, bold) => `${bold ? "bold " : ""}${size}px ${FONT}`;
  function wrap(text, size, bold){
    ctx.font = font(100, bold);
    const fits = s => ctx.measureText(s).width * size / 100 <= W - 2 * M, lines = [];
    clean(text).split("\n").forEach(par => {
      let line = "";
      par.split(/(?<= )/).forEach(word => {                       // a word keeps the space after it
        if (fits((line + word).trimEnd())){ line += word; return; }
        if (line) lines.push(line.trimEnd());
        line = "";
        for (const ch of word){ if (line && !fits(line + ch)){ lines.push(line); line = ""; } line += ch; }   // longer than a line: cut
      });
      lines.push(line.trimEnd());
    });
    return lines;
  }

  function layout(doc){
    const pages = [[]]; let y = M;
    const room = h => { if (y + h > H - M){ pages.push([]); y = M; } };
    const put = (text, size, bold, color) => wrap(text, size, bold).forEach(t => { room(size * 1.4); y += size * 1.4; pages[pages.length - 1].push({ t, y, size, bold, color }); });
    put(doc.title, 20, true, INK); put(doc.sub, 10, false, MUTED);
    doc.items.forEach(it => {
      y += 20; room(60);                                          // a heading never stands alone at the end of a page
      put(it.label, 9, false, TEAL); put(it.head, 13, true, INK); y += 3; put(it.text.trim(), 11, false, INK);
    });
    pages.forEach((p, i) => p.push({ t:`AUTOLAXY · ${i + 1} / ${pages.length}`, y:H - 28, size:8, color:MUTED }));
    return pages;
  }

  const asText = page => "BT\n" + page.map(o => `/F${o.bold ? 2 : 1} ${o.size} Tf ${o.color.map(c => (c / 255).toFixed(3)).join(" ")} rg 1 0 0 1 ${M} ${(H - o.y).toFixed(2)} Tm <${
    [...o.t].map(c => code(c).toString(16).padStart(2, "0")).join("")}> Tj`).join("\n") + "\nET";
  async function asPicture(page){
    const c = document.createElement("canvas"), k = 2.5, x = c.getContext("2d"); c.width = W * k; c.height = H * k;
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.scale(k, k);
    page.forEach(o => {
      const rtl = /^[^A-Za-zÀ-ɏ]*[֐-ࣿיִ-ﻼ]/.test(o.t);   // Arabic, Hebrew…: from the right margin
      x.font = font(o.size, o.bold); x.fillStyle = `rgb(${o.color})`; x.direction = rtl ? "rtl" : "ltr"; x.textAlign = rtl ? "right" : "left";
      x.fillText(o.t, rtl ? W - M : M, o.y);
    });
    const b = await new Promise(r => c.toBlob(r, "image/jpeg", .9));
    return { w:c.width, h:c.height, bytes:new Uint8Array(await b.arrayBuffer()) };
  }

  window.notesPdf = async doc => {
    const pages = layout(doc), text = pages.every(p => p.every(o => [...o.t].every(code)));
    const enc = new TextEncoder(), parts = [], at = []; let size = 0;
    const add = x => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); size += b.length; };
    const obj = (n, dict, stream) => {
      at[n] = size; add(`${n} 0 obj\n`);
      if (stream === undefined) add(dict);
      else { const b = typeof stream === "string" ? enc.encode(stream) : stream; add(`<<${dict}/Length ${b.length}>>\nstream\n`); add(b); add("\nendstream"); }
      add("\nendobj\n");
    };
    const hex = s => "FEFF" + [...Array(s.length).keys()].map(i => s.charCodeAt(i).toString(16).padStart(4, "0")).join("");
    // objects: 1 catalog, 2 page list, 3 + 4 fonts, 5 title, then 3 for each page (page, its drawing, its picture)
    add("%PDF-1.4\n");
    obj(1, "<</Type/Catalog/Pages 2 0 R>>");
    obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${6 + i * 3} 0 R`).join(" ")}]>>`);
    ["Helvetica", "Helvetica-Bold"].forEach((f, i) => obj(3 + i, `<</Type/Font/Subtype/Type1/BaseFont/${f}/Encoding/WinAnsiEncoding>>`));
    obj(5, `<</Title<${hex(clean(doc.title))}>/Creator(AUTOLAXY)>>`);
    for (let i = 0; i < pages.length; i++){
      const n = 6 + i * 3;
      obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Contents ${n + 1} 0 R/Resources<</Font<</F1 3 0 R/F2 4 0 R>>${text ? "" : `/XObject<</P ${n + 2} 0 R>>`}>>>>`);
      obj(n + 1, "", text ? asText(pages[i]) : `q ${W} 0 0 ${H} 0 0 cm /P Do Q`);
      if (text) obj(n + 2, "null");
      else { const p = await asPicture(pages[i]); obj(n + 2, `/Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, p.bytes); }
    }
    const xref = size;
    add(`xref\n0 ${at.length}\n0000000000 65535 f \n` + at.slice(1).map(o => String(o).padStart(10, "0") + " 00000 n \n").join(""));
    add(`trailer\n<</Size ${at.length}/Root 1 0 R/Info 5 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type:"application/pdf" });
  };
})();
