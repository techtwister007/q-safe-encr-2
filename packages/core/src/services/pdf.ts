/**
 * PDF exports: the monthly impact report (O10) and printable QR artwork per placement with the NFC guide (N5).
 * Uses DejaVu Sans when installed (it has the ₹ sign; the Docker image installs it), else Helvetica with "Rs.".
 */
import { existsSync } from 'node:fs';
import QRCode from 'qrcode';

const FONT_CANDIDATES = [process.env.PDF_FONT, '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/dejavu/DejaVuSans.ttf'].filter(Boolean) as string[];
const BOLD_CANDIDATES = [process.env.PDF_FONT_BOLD, '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf'].filter(Boolean) as string[];

async function newDoc() {
  const { default: PDFDocument } = await import('pdfkit');
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Producer: 'VectorScale', Creator: 'VectorScale' } });
  const regular = FONT_CANDIDATES.find((f) => existsSync(f));
  const bold = BOLD_CANDIDATES.find((f) => existsSync(f));
  const fonts = { regular: 'Helvetica', bold: 'Helvetica-Bold', rupee: 'Rs. ' };
  if (regular) { doc.registerFont('body', regular); fonts.regular = 'body'; fonts.rupee = '₹'; }
  if (bold) { doc.registerFont('bold', bold); fonts.bold = 'bold'; }
  else if (regular) fonts.bold = 'body';
  doc.font(fonts.regular);
  if (!regular) {
    // built-in Helvetica has no ₹ or ★: rewrite them so text from report data stays readable
    const text = doc.text.bind(doc);
    (doc as any).text = (str: any, ...rest: any[]) => text(typeof str === 'string' ? str.replace(/₹\s?/g, 'Rs. ').replace(/★/g, ' stars') : str, ...rest);
  }
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  return { doc, fonts, done };
}

function money(rupee: string, paise: number | null | undefined) {
  const v = Math.round((paise ?? 0) / 100);
  return `${rupee}${v.toLocaleString('en-IN')}`;
}

/** Monthly impact report as PDF. `report` is a row from `reports` (period + data). */
export async function reportPdf(report: { period: string; data: any }, businessName: string): Promise<Buffer> {
  const { doc, fonts, done } = await newDoc();
  const d = report.data ?? {};
  const i = d.insights ?? {}, g = d.growth ?? {}, cm = d.customers ?? {}, fb = d.feedback ?? {};
  const rs = (p: number) => money(fonts.rupee, p);
  const h1 = (t: string) => doc.font(fonts.bold).fontSize(20).fillColor('#111').text(t).moveDown(0.3).font(fonts.regular);
  const h2 = (t: string) => { if (doc.y > 700) doc.addPage(); doc.moveDown(0.6).font(fonts.bold).fontSize(13).fillColor('#111').text(t).moveDown(0.3).font(fonts.regular).fontSize(10.5).fillColor('#222'); };
  const tiles = (items: [string, string][]) => {
    const w = (doc.page.width - 96 - 3 * 8) / 4;
    const y = doc.y;
    items.slice(0, 4).forEach(([label, value], k) => {
      const x = 48 + k * (w + 8);
      doc.roundedRect(x, y, w, 52, 6).fillAndStroke('#f6f6f6', '#e5e5e5');
      doc.fillColor('#666').fontSize(9).text(label, x + 8, y + 8, { width: w - 16, height: 12, ellipsis: true, lineBreak: false });
      doc.fillColor('#111').font(fonts.bold).fontSize(14).text(value, x + 8, y + 24, { width: w - 16 }).font(fonts.regular);
    });
    doc.x = 48; doc.y = y + 62; doc.fontSize(10.5).fillColor('#222');
  };
  const table = (head: string[], rows: string[][], widths: number[]) => {
    const total = doc.page.width - 96;
    const ws = widths.map((w) => (w / widths.reduce((a, b) => a + b, 0)) * total);
    const line = (cells: string[], bold = false) => {
      if (doc.y > 760) doc.addPage();
      const y = doc.y;
      let x = 48;
      doc.font(bold ? fonts.bold : fonts.regular).fontSize(10);
      cells.forEach((c, k) => { doc.text(c, x, y, { width: ws[k] - 6 }); x += ws[k]; });
      doc.y = y + 16; doc.moveTo(48, doc.y - 3).lineTo(48 + total, doc.y - 3).strokeColor('#eee').stroke();
    };
    line(head, true);
    rows.forEach((r) => line(r));
    doc.x = 48; doc.font(fonts.regular);
  };

  h1(`${businessName}`);
  doc.fontSize(12).fillColor('#555').text(`Monthly report · ${report.period}`).moveDown(0.6);
  if (d.agency_note) { doc.fontSize(10.5).fillColor('#333').text(d.agency_note, { width: doc.page.width - 96 }).moveDown(0.4); }
  if (Array.isArray(d.highlights) && d.highlights.length) {
    h2('Highlights');
    for (const t of d.highlights) doc.text(`•  ${t}`, { width: doc.page.width - 96 });
  }
  h2('Sales');
  tiles([['Sales', rs(i.sales)], ['Collected', rs(i.collected_paise)], ['Bills', String(i.bills ?? 0)], ['Average bill', rs(i.avg_bill_paise)]]);
  if (d.previous?.sales != null) doc.fontSize(9.5).fillColor('#666').text(`Last month: ${rs(d.previous.sales)} from ${d.previous.bills} bills · repeat customers ${i.repeat_rate_percent ?? 0}%`).fillColor('#222');
  if (Array.isArray(i.by_staff) && i.by_staff.length) {
    h2('By stylist');
    table(['Stylist', 'Services', 'Revenue', 'Commission'], i.by_staff.map((s: any) => [s.name, String(s.services), rs(s.revenue_paise), rs(s.commission_paise)]), [3, 1.2, 1.6, 1.6]);
  }
  if (Array.isArray(i.top_services) && i.top_services.length) {
    h2('Top services');
    table(['Service', 'Count', 'Revenue'], i.top_services.slice(0, 8).map((s: any) => [s.name, String(s.count ?? s.n ?? ''), rs(s.revenue_paise)]), [3, 1, 1.6]);
  }
  h2('What VectorScale did for you');
  const taps = (g.taps ?? []).reduce((a: number, x: any) => a + (x.opens ?? 0), 0);
  tiles([
    ['Came back (reminders)', `${g.returned_after_reminders?.customers ?? 0}`],
    ['Their spend', rs(g.returned_after_reminders?.revenue_paise)],
    ['Messages sent', String(g.messages_sent_total ?? 0)],
    ['Card taps / scans', String(taps)],
  ]);
  const rep = g.reputation;
  if (rep) doc.text(`Google rating ${rep.rating}★ with ${rep.reviews} reviews${rep.reviews_gained != null ? ` (+${rep.reviews_gained} this month)` : ''}.`);
  if (Array.isArray(g.leads) && g.leads.length) doc.text(`Leads: ${g.leads.map((l: any) => `${l.source} ${l.n ?? l.total ?? ''}`).join(', ')}.`);
  h2('Customers & feedback');
  doc.text(`${cm.total ?? 0} customers · ${cm.members ?? 0} members · ${fb.responses ?? 0} feedback responses${fb.avg_rating ? ` (average ${fb.avg_rating}★)` : ''} · ${fb.complaints?.open ?? 0} open complaints.`);
  doc.moveDown(2).fontSize(8.5).fillColor('#999').text('Crafted by VectorScale', { align: 'center' });
  doc.end();
  return done;
}

/** Printable QR artwork: one A4 page per placement, then a page with NFC write-and-lock instructions. */
export async function qrSheetPdf(businessName: string, links: { code: string; label?: string | null; placement?: string | null; url: string }[]): Promise<Buffer> {
  const { doc, fonts, done } = await newDoc();
  for (let k = 0; k < links.length; k++) {
    const l = links[k];
    const png = await QRCode.toBuffer(`${l.url}?s=qr`, { type: 'png', width: 900, margin: 1, errorCorrectionLevel: 'M' });
    if (k) doc.addPage();
    const W = doc.page.width, size = 320;
    doc.font(fonts.bold).fontSize(26).fillColor('#111').text(businessName, 48, 70, { align: 'center', width: W - 96 });
    doc.font(fonts.regular).fontSize(14).fillColor('#444').text('Scan or tap to rate us, see your card, pay or book', { align: 'center', width: W - 96 });
    doc.image(png, (W - size) / 2, 170, { width: size, height: size });
    doc.font(fonts.bold).fontSize(16).fillColor('#111').text(l.url.replace(/^https?:\/\//, ''), 48, 170 + size + 24, { align: 'center', width: W - 96 });
    doc.font(fonts.regular).fontSize(10).fillColor('#888').text(`${l.label ?? l.placement ?? ''} · code ${l.code}`, { align: 'center', width: W - 96 });
  }
  if (links.length) doc.addPage();
  doc.font(fonts.bold).fontSize(18).fillColor('#111').text('Writing and locking the NFC cards', 48, 60).moveDown(0.5);
  doc.font(fonts.regular).fontSize(11).fillColor('#222');
  const steps = [
    'Use NTAG213/215 stickers or cards. Install "NFC Tools" (Android or iPhone).',
    'Open NFC Tools → Write → Add a record → URL. Enter the link printed under the QR code for that placement (each placement has its own code so taps are counted separately).',
    'Tap "Write" and hold the card to the back of the phone until it confirms.',
    'Test it: tap the card with a different phone. The salon tap page must open.',
    'Lock it: NFC Tools → Other → Lock tag. Locking is permanent and stops anyone from rewriting the card. Only lock after the test works.',
    'If the salon later wants the card to do something else, re-point it from the Control Centre (Smart links). The card itself never needs rewriting.',
    'Phones without NFC: the QR code and the printed short link go to the same page.',
  ];
  steps.forEach((s, k) => doc.text(`${k + 1}.  ${s}`, { width: doc.page.width - 96 }).moveDown(0.4));
  doc.end();
  return done;
}
