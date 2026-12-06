// LEGADO 2026 — "recuerdo" en PDF (temporal, se borra con el subsistema).
// Función PURA: dibuja sobre un doc jsPDF ya creado (A4, unidades pt). No usa React
// ni el DOM (salvo el propio doc) → se puede verificar en Node rasterizando el PDF.
// El logo entra como data URI PNG opcional. Diseño: obsidiana + estrellas doradas,
// portada con el logo oficial, y los legados en lista legible (interlineado real que
// coincide con el dibujo de jsPDF, corte duro de palabras largas, paginado).

const INK = [10, 8, 6];
const CREAM = [243, 236, 220];
const GOLD = [255, 196, 90];
const DIM = [176, 165, 140];
const LOGO_ASPECT = 373 / 1080;

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// La fuente estándar de jsPDF sólo dibuja Latin-1 (WinAnsi). Los emojis y símbolos
// fuera de rango se caen (de ahí los glifos ilegibles del PDF viejo). Conservamos
// los acentos del español (están en Latin-1) y la puntuación tipográfica la pasamos
// a ASCII; el resto (emojis) se descarta. Colapsamos espacios y saltos de control.
const PUNCT = {
  '—': '-', '–': '-', '…': '...', '“': '"', '”': '"',
  '‘': "'", '’': "'", '•': '-', ' ': ' ',
};
export function pdfSafe(s) {
  return Array.from(s || '')
    .map((ch) => {
      const cp = ch.codePointAt(0);
      if (cp >= 0x20 && cp <= 0xFF) return ch;               // imprimible Latin-1 (incluye á é í ó ú ñ ¿ ¡ ·)
      return Object.prototype.hasOwnProperty.call(PUNCT, ch) ? PUNCT[ch] : '';
    })
    .join('')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function buildRecuerdoPdf(doc, approvedInput, opts = {}) {
  const { logoDataUri } = opts;
  const approved = Array.isArray(approvedInput) ? approvedInput : [];
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();

  const setAlpha = (a) => { try { doc.setGState(new doc.GState({ opacity: a })); } catch { /* sin transparencia: se ve igual */ } };
  const paintBg = () => { setAlpha(1); doc.setFillColor(INK[0], INK[1], INK[2]); doc.rect(0, 0, W, H, 'F'); };
  const drawStars = (n, seed, maxR, maxA) => {
    const rng = mulberry32(seed);
    for (let i = 0; i < n; i++) {
      const x = rng() * W; const y = rng() * H; const r = 0.4 + rng() * maxR; const a = 0.2 + rng() * maxA;
      setAlpha(a);
      if (rng() < 0.4) doc.setFillColor(255, 214, 120); else doc.setFillColor(255, 250, 240);
      doc.circle(x, y, r, 'F');
    }
    setAlpha(1);
  };
  const logoFallback = (centerY) => {
    doc.setTextColor(GOLD[0], GOLD[1], GOLD[2]); doc.setFont('helvetica', 'bold'); doc.setFontSize(42);
    doc.text('LEGADO 2026', W / 2, centerY, { align: 'center' });
  };

  // ───────────────────────── Portada ─────────────────────────
  paintBg();
  drawStars(150, 0x6c656761, 2.0, 0.6);
  const cy = 250;
  if (logoDataUri) {
    const lw = Math.min(W * 0.66, 360);
    const lh = lw * LOGO_ASPECT;
    try { doc.addImage(logoDataUri, 'PNG', (W - lw) / 2, cy - lh, lw, lh); } catch { logoFallback(cy); }
  } else { logoFallback(cy); }
  setAlpha(1);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(13); doc.setTextColor(DIM[0], DIM[1], DIM[2]);
  doc.text('La Cápsula del Futuro', W / 2, cy + 40, { align: 'center' });
  doc.setFontSize(11);
  doc.text('Los legados de nuestros jóvenes · Avivamiento Jóvenes · CAF', W / 2, cy + 62, { align: 'center' });
  const cnt = approved.length;
  doc.setTextColor(GOLD[0], GOLD[1], GOLD[2]); doc.setFontSize(13);
  doc.text(`${cnt} ${cnt === 1 ? 'legado que brilló' : 'legados que brillaron'} en la cruz`, W / 2, cy + 100, { align: 'center' });
  doc.setTextColor(DIM[0], DIM[1], DIM[2]); doc.setFontSize(10);
  doc.text('Congreso LEGADO 2026 · Adoración CAF', W / 2, H - 56, { align: 'center' });

  // ─────────────────────── Legados (lista) ───────────────────────
  const MX = 54; const TOP = 70; const BOT = H - 56;
  const NUMW = 36;                       // columna del número
  const FS = 12.5; const LHF = 1.36;     // tamaño + factor → interlineado
  const LH = FS * LHF;                   // alto de línea REAL (coincide con el dibujo de jsPDF)
  const GAP = 18;                        // aire entre legados
  const colW = W - MX * 2 - NUMW;        // ancho del texto del mensaje
  let pageSeed = 11;
  const contentPage = () => { doc.addPage(); paintBg(); drawStars(42, 0x2000 + pageSeed, 1.2, 0.35); pageSeed += 7; };

  // Corte en palabras; si una palabra sola excede el ancho, corte DURO por caracteres
  // (así ningún mensaje se sale de la hoja).
  const wrapLines = (text) => {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(FS);
    const out = [];
    for (const ln of doc.splitTextToSize(text, colW)) {
      if (doc.getTextWidth(ln) <= colW) { out.push(ln); continue; }
      let cur = '';
      for (const ch of ln) {
        if (cur && doc.getTextWidth(cur + ch) > colW) { out.push(cur); cur = ch; } else cur += ch;
      }
      if (cur) out.push(cur);
    }
    return out.length ? out : [''];
  };

  contentPage();
  setAlpha(1);
  doc.setTextColor(GOLD[0], GOLD[1], GOLD[2]); doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
  doc.text('Los legados', MX, TOP);
  let y = TOP + 28;

  if (approved.length === 0) {
    doc.setTextColor(DIM[0], DIM[1], DIM[2]); doc.setFont('helvetica', 'italic'); doc.setFontSize(12);
    doc.text('Todavía no hay legados aprobados.', MX, y + 10);
  }

  approved.forEach((r, i) => {
    const msg = pdfSafe(r && r.message) || '-';
    const sig = pdfSafe(r && r.signature);
    const lines = wrapLines(msg);
    const sigH = sig ? LH + 2 : 0;
    const blockH = lines.length * LH + sigH + GAP;

    if (y + blockH > BOT) { contentPage(); y = TOP; }

    setAlpha(1);
    doc.setTextColor(GOLD[0], GOLD[1], GOLD[2]); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text(String(i + 1).padStart(2, '0'), MX, y + FS);

    doc.setTextColor(CREAM[0], CREAM[1], CREAM[2]); doc.setFont('helvetica', 'normal'); doc.setFontSize(FS);
    doc.text(lines, MX + NUMW, y + FS, { lineHeightFactor: LHF });
    let yy = y + FS + (lines.length - 1) * LH;

    if (sig) {
      doc.setTextColor(GOLD[0], GOLD[1], GOLD[2]); doc.setFont('helvetica', 'italic'); doc.setFontSize(11.5);
      doc.text(`— ${sig}`, MX + NUMW, yy + LH);
      yy += LH;
    }

    setAlpha(0.45); doc.setDrawColor(90, 72, 38); doc.setLineWidth(0.6);
    doc.line(MX + NUMW, y + blockH - 9, W - MX, y + blockH - 9); setAlpha(1);

    y += blockH;
  });

  // Pie con numeración (sólo páginas de contenido, la portada es la 1).
  const pages = doc.getNumberOfPages();
  for (let p = 2; p <= pages; p++) {
    doc.setPage(p);
    setAlpha(1); doc.setTextColor(120, 108, 86); doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(`LEGADO 2026 · página ${p - 1} de ${pages - 1}`, W / 2, H - 28, { align: 'center' });
  }

  return doc;
}
