/* AUTOLAXY admin: what the lists of courses, simulators and challenges share.
   AXlist.finder: a search box and menus above a table; the rows that do not match are hidden (never drawn again, so their
   buttons keep working). AXlist.zip: a ZIP file made in the browser, so that its size does not matter to the server. */
window.AXlist = (function(){
  const T = (s, ...a) => window.AXapp.t(s, ...a), esc = s => window.AXapp.esc(s);
  const LANGS = ["en", "es", "fr", "de"];
  const langIn = l => { try { return new Intl.DisplayNames([window.I18N ? I18N.lang : "en"], { type:"language" }).of(l) || l; } catch(e){ return l; } };
  const plain = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");   // "é" is found by typing "e"
  const kept = {};   // list -> what was typed and chosen, kept while the admin site is open

  /* box: the empty element above the table; o = {key, label, none, rows: the <tr> in the order of items, items,
     text(item) -> what the search reads, menus: [{id, label, all, options: [[value, text, own words?]], is(item, value)}],
     sorts: [[value, text, compare(a, b)]] (the first = the list's own order)} */
  function finder(box, o){
    if (!box || !o.rows.length) return;
    const st = kept[o.key] = kept[o.key] || { q:"" }, menus = o.menus.filter(m => m.options.length > 1);
    const words = o.items.map(i => plain(o.text(i))), body = o.rows[0].parentNode;
    menus.forEach(m => { if (!m.options.some(x => x[0] === st[m.id])) st[m.id] = ""; });
    const select = (id, label, options) => `<select data-f="${id}" aria-label="${esc(label)}">${options.map(([v, t, own]) =>
      `<option value="${esc(v)}"${own ? ` translate="no"` : ""} ${v === (st[id] || "") ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
    box.innerHTML = `<input type="search" maxlength="80" placeholder="${esc(o.label)}" aria-label="${esc(o.label)}" value="${esc(st.q)}">
      ${menus.map(m => select(m.id, m.label, [["", m.all], ...m.options])).join("")}
      ${o.sorts ? select("sort", "Sort", o.sorts) : ""}
      <button type="button" class="ghost small" hidden>Clear the filters</button><span class="small muted" role="status" translate="no"></span>`;
    const input = box.querySelector("input"), clear = box.querySelector("button"), count = box.querySelector("[role=status]");
    const none = document.createElement("tr");
    none.innerHTML = `<td colspan="${o.rows[0].children.length}" class="muted">${esc(o.none)}</td>`;
    body.appendChild(none);
    function apply(){
      const ask = plain(st.q).split(/\s+/).filter(Boolean), on = ask.length || menus.some(m => st[m.id]);
      let n = 0;
      o.items.forEach((it, i) => {
        const ok = ask.every(w => words[i].includes(w)) && menus.every(m => !st[m.id] || m.is(it, st[m.id]));
        o.rows[i].hidden = !ok; if (ok) n++;
      });
      if (o.sorts){
        const by = (o.sorts.find(s => s[0] === st.sort) || [])[2], order = o.items.map((_, i) => i);
        if (by) order.sort((a, b) => by(o.items[a], o.items[b]) || a - b);
        order.forEach(i => body.insertBefore(o.rows[i], none));
      }
      none.hidden = n > 0; clear.hidden = !on;
      body.closest("table").classList.toggle("found", !!on);   // no ↑ ↓ then: they move an item past hidden ones
      count.textContent = on ? T("{0} of {1} shown", n, o.items.length) : "";
    }
    input.oninput = () => { st.q = input.value; apply(); };
    box.querySelectorAll("select").forEach(s => s.onchange = () => { st[s.dataset.f] = s.value; apply(); });
    clear.onclick = () => { st.q = input.value = ""; menus.forEach(m => { st[m.id] = ""; box.querySelector(`[data-f="${m.id}"]`).value = ""; }); apply(); input.focus(); };
    apply();
  }
  const language = has => ({ id:"lang", label:"Language", all:"All languages", options:LANGS.map(l => [l, langIn(l), true]), is:has });

  const TABLE = Array.from({ length:256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = TABLE[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  /* files: [{name: "folder/file.html", data: Uint8Array}] -> Blob */
  async function zip(files){
    const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
    const date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
    const parts = [], index = []; let at = 0, size = 0;
    for (const f of files){
      const name = new TextEncoder().encode(f.name);
      let body = f.data, how = 0;
      if (window.CompressionStream) try {
        body = new Uint8Array(await new Response(new Blob([f.data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()); how = 8;
      } catch(e){}   // an older browser: stored without compression
      const head = new DataView(new ArrayBuffer(26));   // the part that both records of a file have in common
      [[0, 20], [2, 0x800], [4, how], [6, time], [8, date], [22, name.length]].forEach(([p, v]) => head.setUint16(p, v, true));
      [[10, crc(f.data)], [14, body.length], [18, f.data.length]].forEach(([p, v]) => head.setUint32(p, v, true));
      const local = [new Uint8Array([80, 75, 3, 4]), head.buffer, name, body];
      const tail = new DataView(new ArrayBuffer(14)); tail.setUint32(10, at, true);
      index.push(new Uint8Array([80, 75, 1, 2, 20, 0]), head.buffer, tail.buffer, name);
      size += 6 + 26 + 14 + name.length; at += 4 + 26 + name.length + body.length;
      parts.push(...local);
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054B50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, size, true); end.setUint32(16, at, true);
    return new Blob([...parts, ...index, end.buffer], { type:"application/zip" });
  }
  function save(blob, name){
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  return { finder, language, zip, save };
})();
