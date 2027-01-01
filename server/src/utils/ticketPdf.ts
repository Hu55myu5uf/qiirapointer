import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

/**
 * An event ticket as a printable PDF: the event banner, the event's name, date, time and place,
 * the ticket type, the attendee's name and photo, the ticket code and a large QR code on a
 * tear-off stub. Built on the server so it looks the same on every phone and can be printed.
 *
 * Pictures are only fetched from Pointer's own storage (and Google profile photos), over HTTPS,
 * with a size and time limit. A picture that can't be used (wrong format, too big, slow) is
 * simply left out: the ticket still works without it.
 */

const BRAND = '#B28A45';
const BRAND_DARK = '#6A5329';
const INK = '#1F1A12';
const MUTED = '#6B6358';
const LINE = '#E4DCCB';

const IMAGE_HOSTS = [
    /^firebasestorage\.googleapis\.com$/,
    /^storage\.googleapis\.com$/,
    /\.firebasestorage\.app$/,
    /^lh\d\.googleusercontent\.com$/,
];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Download a picture for the ticket, or null if it isn't from an allowed place or can't be used. */
export async function fetchTicketImage(url: unknown): Promise<Buffer | null> {
    if (typeof url !== 'string' || !url) return null;
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:' || !IMAGE_HOSTS.some(rx => rx.test(u.hostname))) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
        const res = await fetch(u, { signal: ctrl.signal, redirect: 'error' });
        if (!res.ok) return null;
        const len = Number(res.headers.get('content-length') || 0);
        if (len > MAX_IMAGE_BYTES) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MAX_IMAGE_BYTES) return null;
        // PDFKit draws JPEG and PNG only
        const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
        const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
        return isJpeg || isPng ? buf : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export interface TicketPdfInput {
    qrPayload: string;
    code: string;
    ticketId: string;
    ticketName: string;
    ticketKind?: string | null;
    holderName: string;
    holderAvatar?: Buffer | null;
    checkedIn?: boolean;
    event: {
        title: string;
        startAt: string;
        endAt?: string;
        mode?: string;
        venueName?: string;
        address?: string;
        city?: string;
        state?: string;
        organiserName?: string;
        banner?: Buffer | null;
    };
}

const KIND_LABEL: Record<string, string> = { free: 'Free', regular: 'Regular', vip: 'VIP', vvip: 'VVIP', early_bird: 'Early bird', group: 'Group', special: 'Special' };

const fmtDate = (iso: string) => {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });
};
const fmtTime = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });
};

/** Build the ticket PDF. Resolves with the file's bytes. */
export async function buildTicketPdf(t: TicketPdfInput): Promise<Buffer> {
    const qr = await QRCode.toBuffer(t.qrPayload, { margin: 1, width: 600, errorCorrectionLevel: 'M' });
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Ticket: ${t.event.title}`, Author: 'Pointer' } });
    const chunks: Buffer[] = [];
    doc.on('data', c => chunks.push(c as Buffer));
    const done = new Promise<Buffer>(resolve => doc.on('end', () => resolve(Buffer.concat(chunks))));

    const pageW = doc.page.width;
    const cardW = 460;
    const x = (pageW - cardW) / 2;
    let y = 48;
    const radius = 18;

    // Header line above the ticket
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(20).text('Pointer', x, y, { width: cardW / 2 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(10).text('Event ticket', x + cardW / 2, y + 6, { width: cardW / 2, align: 'right' });
    y += 36;

    const bannerH = 170;
    const mainH = 290;
    const stubH = 250;
    const cardH = bannerH + mainH + stubH;

    // Card background and border
    doc.save().roundedRect(x, y, cardW, cardH, radius).fill('#FFFFFF').restore();
    doc.save().roundedRect(x, y, cardW, cardH, radius).lineWidth(1).stroke(LINE).restore();

    // Banner (clipped to the card's rounded top)
    doc.save();
    doc.roundedRect(x, y, cardW, bannerH + radius, radius).clip();
    if (t.event.banner) {
        try {
            doc.image(t.event.banner, x, y, { cover: [cardW, bannerH], align: 'center', valign: 'center' });
        } catch {
            doc.rect(x, y, cardW, bannerH).fill(BRAND);
        }
    } else {
        doc.rect(x, y, cardW, bannerH).fill(BRAND);
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(28).text('Pointer Events', x, y + bannerH / 2 - 16, { width: cardW, align: 'center' });
    }
    doc.restore();
    // cover the rounded overflow under the banner with white
    doc.rect(x + 1, y + bannerH, cardW - 2, radius).fill('#FFFFFF');

    // Main section
    let cy = y + bannerH + 18;
    const pad = 24;
    const innerW = cardW - pad * 2;
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(20).text(t.event.title, x + pad, cy, { width: innerW, lineGap: 2 });
    cy = doc.y + 4;
    if (t.event.organiserName) {
        doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(`By ${t.event.organiserName}`, x + pad, cy, { width: innerW });
        cy = doc.y + 10;
    }

    const field = (label: string, value: string, fx: number, fy: number, w: number) => {
        doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(label.toUpperCase(), fx, fy, { width: w, characterSpacing: 0.6 });
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text(value || '-', fx, fy + 11, { width: w, lineGap: 1 });
        return doc.y;
    };
    const colW = innerW / 2 - 8;
    const place = t.event.mode === 'virtual'
        ? 'Online event'
        : [t.event.venueName, t.event.address, [t.event.city, t.event.state].filter(Boolean).join(', ')].filter(Boolean).join(', ');
    const time = [fmtTime(t.event.startAt), fmtTime(t.event.endAt)].filter(Boolean).join(' - ');
    const kind = t.ticketKind ? KIND_LABEL[t.ticketKind] || t.ticketKind : '';
    const typeText = kind && kind.toLowerCase() !== String(t.ticketName).toLowerCase() ? `${t.ticketName} (${kind})` : t.ticketName;

    let rowEnd = Math.max(field('Date', fmtDate(t.event.startAt), x + pad, cy, colW), field('Time (WAT)', time, x + pad + colW + 16, cy, colW));
    cy = rowEnd + 10;
    rowEnd = Math.max(field('Venue', place, x + pad, cy, colW), field('Ticket type', typeText, x + pad + colW + 16, cy, colW));
    cy = rowEnd + 14;

    // Attendee with photo
    const av = 44;
    if (t.holderAvatar) {
        try {
            doc.save().circle(x + pad + av / 2, cy + av / 2, av / 2).clip();
            doc.image(t.holderAvatar, x + pad, cy, { cover: [av, av], align: 'center', valign: 'center' });
            doc.restore();
        } catch {
            doc.restore();
            doc.circle(x + pad + av / 2, cy + av / 2, av / 2).fill('#F3E6C8');
        }
    } else {
        doc.circle(x + pad + av / 2, cy + av / 2, av / 2).fill('#F3E6C8');
        const initial = (t.holderName || '?').trim().charAt(0).toUpperCase();
        doc.fillColor(BRAND_DARK).font('Helvetica-Bold').fontSize(18).text(initial, x + pad, cy + 13, { width: av, align: 'center' });
    }
    field('Attendee', t.holderName, x + pad + av + 12, cy + 4, innerW - av - 12);

    // Tear line with notches
    const tearY = y + bannerH + mainH;
    // half-circle cut-outs on both edges, like a real tear-off ticket
    doc.save().circle(x, tearY, 12).fillAndStroke('#FFFFFF', LINE).restore();
    doc.save().circle(x + cardW, tearY, 12).fillAndStroke('#FFFFFF', LINE).restore();
    doc.rect(x - 13, tearY - 13, 13, 26).fill('#FFFFFF');
    doc.rect(x + cardW, tearY - 13, 13, 26).fill('#FFFFFF');
    doc.save().moveTo(x + 18, tearY).lineTo(x + cardW - 18, tearY).dash(5, { space: 5 }).lineWidth(1).stroke(LINE).undash().restore();

    // Stub: QR code and the code people can type
    const qrSize = 170;
    const sy = tearY + 20;
    doc.image(qr, x + pad, sy, { width: qrSize, height: qrSize });
    const tx = x + pad + qrSize + 20;
    const tw = cardW - (tx - x) - pad;
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text('TICKET CODE', tx, sy + 6, { width: tw, characterSpacing: 0.6 });
    doc.fillColor(INK).font('Courier-Bold').fontSize(24).text(t.code, tx, sy + 20, { width: tw, characterSpacing: 2 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(9.5).text(
        'Show this QR code at the entrance. If it will not scan, the door staff can type the code above.',
        tx, doc.y + 8, { width: tw, lineGap: 2 },
    );
    if (t.checkedIn) {
        doc.fillColor('#0E9F6E').font('Helvetica-Bold').fontSize(10).text('Already checked in', tx, doc.y + 8, { width: tw });
    }
    doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(`Ticket ${t.ticketId}`, tx, sy + qrSize - 10, { width: tw });

    // Footer
    doc.fillColor(MUTED).font('Helvetica').fontSize(8.5).text(
        'One ticket admits one person. Do not share this code: whoever shows it first gets in.',
        x, y + cardH + 14, { width: cardW, align: 'center' },
    );

    doc.end();
    return done;
}
