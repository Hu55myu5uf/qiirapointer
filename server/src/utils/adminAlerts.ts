import { db } from '../config/firebase';
import { createNotification } from './notifications';
import { notifyUser } from './pushNotifications';

/**
 * Tell every admin that something needs them (a promotion request, an event to review, a
 * vendor stopping a paid promotion): a line on their Notifications page and a push.
 * Tapping either opens the admin screen named in `screen`.
 *
 * `key` makes it idempotent: the same key overwrites the same notification instead of adding
 * another, so a retried request never doubles up. Best effort: never throws.
 */
export type AdminScreen = 'AdminPromotions' | 'AdminEvents';

export async function notifyAdmins(
    alert: { title: string; body: string; screen: AdminScreen; tab?: string; eventId?: string },
    key: string,
): Promise<void> {
    try {
        const admins = await db.collection('users').where('role', '==', 'admin').limit(20).get();
        const data: Record<string, string> = { screen: alert.screen };
        if (alert.tab) data.tab = alert.tab;
        if (alert.eventId) data.eventId = alert.eventId;
        await Promise.all(admins.docs.map(async d => {
            await createNotification(d.id, { type: 'admin', title: alert.title, body: alert.body, data }, key);
            await notifyUser(d.id, alert.title, alert.body, { type: 'admin', ...data }).catch(() => false);
        }));
    } catch (e: any) {
        console.warn('Admin alert not sent:', e?.message);
    }
}
