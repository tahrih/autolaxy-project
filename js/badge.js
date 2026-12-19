/* The badge of a challenge (server/challenges.py), shared by the platform (#/badge/:id, dashboard, profile, challenges)
   and the admin site (the challenge editor). Two sizes:
   - medal(b): the medal alone, an SVG for lists and cards;
   - draw(d): the whole badge, a small portrait sheet (A6: 105 × 148 mm) on a canvas, with the medal, the challenge, the
     member's name and the date. The page shows this canvas and the picture, the PDF and the print are made from it, so
     they are always the same. b: {icon, color}; d: {icon, color, title, name, date (text), lang}. */
window.AXBadge = (function(){
  // also COLORS in server/challenges.py: [light, dark]
  const COLORS = { teal:["#34D9B8", "#127A66"], blue:["#5AA9FF", "#1C4FA8"], violet:["#B08CFF", "#5A2FB0"], rose:["#FF8FC0", "#B0296E"],
    red:["#FF8A7A", "#B3261E"], amber:["#FFC94D", "#B86A00"], green:["#7ADB6E", "#247A2B"], slate:["#9FB1C4", "#34465A"] };
  const NAMES = { teal:"Teal", blue:"Blue", violet:"Violet", rose:"Pink", red:"Red", amber:"Gold", green:"Green", slate:"Grey" };
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
  const pair = c => COLORS[c] || COLORS.teal;
  let n = 0;

  /* A scalloped medal with a white ring, the emoji in the middle and two ribbon tails. */
  function medal(b, size = 0){
    const [light, dark] = pair(b.color), id = "md" + (++n), pt = [];
    for (let i = 0; i < 32; i++){ const a = i * Math.PI / 16, r = i % 2 ? 80 : 89; pt.push((100 + r * Math.sin(a)).toFixed(1) + "," + (96 - r * Math.cos(a)).toFixed(1)); }
    return `<svg xmlns="http://www.w3.org/2000/svg" class="medal" viewBox="0 0 200 236"${size ? ` width="${size}" height="${size * 1.18}"` : ""} aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient></defs>
      <path d="M62 150 40 228l27-12 17 18 22-72z" fill="${dark}"/><path d="M138 150l22 78-27-12-17 18-22-72z" fill="${dark}"/>
      <polygon points="${pt.join(" ")}" fill="url(#${id})" stroke="url(#${id})" stroke-width="8" stroke-linejoin="round"/>
      <circle cx="100" cy="96" r="69" fill="#fff"/><circle cx="100" cy="96" r="62" fill="${light}" fill-opacity=".2" stroke="${dark}" stroke-width="2.5"/>
      <text x="100" y="98" text-anchor="middle" dominant-baseline="central" font-size="76" font-family="'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif">${esc(b.icon || "🏆")}</text></svg>`;
  }

  const picture = async src => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const W = 1240, H = 1748;   // A6 at 300 dots per inch
  async function draw(d){
    const T = s => window.I18N ? I18N.t(s) : s, [light, dark] = pair(d.color), fam = `"Archivo",system-ui,"Segoe UI",sans-serif`;
    const font = (weight, size) => `${weight} ${size}px ${fam}`;
    // the page's font must be there before the canvas writes with it (without it: the computer's own font)
    if (document.fonts) await Promise.all([600, 800].map(w => document.fonts.load(font(w, 40), "Aé").catch(() => {})));
    const [logo, md] = await Promise.all([picture("/assets/favicon.png").catch(() => null), picture("data:image/svg+xml;charset=utf-8," + encodeURIComponent(medal(d, 600)))]);
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const x = cv.getContext("2d"), mid = W / 2;
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
    const frame = (inset, width, color, r) => { x.lineWidth = width; x.strokeStyle = color; x.beginPath(); x.roundRect ? x.roundRect(inset, inset, W - 2 * inset, H - 2 * inset, r) : x.rect(inset, inset, W - 2 * inset, H - 2 * inset); x.stroke(); };
    frame(40, 12, dark, 56); frame(62, 4, light, 40);
    x.textAlign = "center"; x.textBaseline = "alphabetic";
    const spacing = v => { if ("letterSpacing" in x) x.letterSpacing = v + "px"; };
    const write = (t, y, weight, size, color, space = 0, max = W - 260) => {   // one line, smaller when it is too long
      for (; size > 24; size -= 2){ x.font = font(weight, size); spacing(space); if (x.measureText(t).width <= max) break; }
      x.fillStyle = color; x.fillText(t, mid + space / 2, y); spacing(0); return size; };
    // the brand: the symbol, then the name
    x.font = font(800, 56); spacing(7); const bw = x.measureText("AUTOLAXY").width, lw = 108, all = lw + 24 + bw; spacing(0);
    if (logo) x.drawImage(logo, mid - all / 2, 190 - lw / 2 - 18, lw, lw);
    x.textAlign = "left"; spacing(7); x.fillStyle = "#1C232D"; x.fillText("AUTOLAXY", mid - all / 2 + lw + 24, 192); spacing(0); x.textAlign = "center";
    x.drawImage(md, mid - 290, 268, 580, 580 * 1.18);
    write(T("CHALLENGE BADGE"), 1052, 800, 36, dark, 11);
    // the title: up to three lines, as large as fits
    const lines = size => { x.font = font(800, size); const out = []; let l = "";
      for (const w of String(d.title || "").split(/\s+/)){ const t = l ? l + " " + w : w; if (l && x.measureText(t).width > W - 240){ out.push(l); l = w; } else l = t; }
      if (l) out.push(l); return out; };
    let size = 84, ls = lines(size);
    while (size > 44 && (ls.length > (size > 60 ? 2 : 3) || ls.some(l => x.measureText(l).width > W - 240))){ size -= 4; ls = lines(size); }
    const lh = size * 1.14, top = 1112 + (200 - ls.length * lh) / 2 + size * .84;   // centred in the space kept for it
    x.fillStyle = "#1C232D"; x.font = font(800, size); ls.forEach((l, i) => x.fillText(l, mid, top + i * lh, W - 200));
    x.fillStyle = light; x.fillRect(mid - 60, 1356, 120, 6);
    write(T("Awarded to"), 1436, 600, 34, "#55646F");
    write(d.name || "", 1520, 800, 68, dark);
    write(d.date ? T("Completed on") + " " + d.date : "", 1596, 600, 34, "#55646F");
    return cv;
  }

  const blob = (cv, type, q) => new Promise((ok, no) => cv.toBlob(b => b ? ok(b) : no(new Error("The picture could not be made.")), type, q));
  const png = cv => blob(cv, "image/png");
  /* One A6 portrait page holding the badge (js/certificate.js writes the file). */
  async function pdf(cv, title){
    const jpg = await blob(cv, "image/jpeg", .95);
    return AXCert.page(new Uint8Array(await jpg.arrayBuffer()), cv.width, cv.height, title, null, [297.64, 419.53]);
  }
  const PAGE = "@page{size:A4 portrait;margin:15mm}";   // ordinary paper; the badge keeps its small size on it (css/style.css)
  return { COLORS, NAMES, medal, draw, png, pdf, PAGE };
})();
