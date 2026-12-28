import fetch from 'node-fetch';

/**
 * Sending email (used for parent/guardian consent links). Uses Resend (resend.com) when set up on
 * the server:  RESEND_API_KEY  and  EMAIL_FROM  (e.g. "Pointer <no-reply@yourdomain.com>", on a
 * domain verified in Resend). Without them, email is simply not offered.
 */
export const emailAvailable = () => Boolean((process.env.RESEND_API_KEY || '').trim() && (process.env.EMAIL_FROM || '').trim());

export async function sendEmail(msg: { to: string; subject: string; html: string; text: string }): Promise<boolean> {
    if (!emailAvailable()) return false;
    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: process.env.EMAIL_FROM!.trim(), to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
        });
        const body: any = await res.json().catch(() => ({}));
        if ((res as any).ok === false || body?.error || body?.statusCode >= 400) {
            console.warn('Email not sent:', body?.message || body?.error || (res as any).status);
            return false;
        }
        return true;
    } catch (e: any) {
        console.warn('Email send error:', e?.message);
        return false;
    }
}
