import { naira } from './listings';

export const JOB_WHEN: Array<{ key: string; label: string }> = [
    { key: 'asap', label: 'As soon as possible' },
    { key: 'this_week', label: 'This week' },
    { key: 'this_month', label: 'This month' },
    { key: 'flexible', label: 'Flexible' },
];
export const whenLabel = (k?: string) => JOB_WHEN.find(w => w.key === k)?.label || 'Flexible';

export const JOB_EXPIRY_CHOICES = [7, 14, 30];

/** "₦10,000 – ₦25,000", "From ₦10,000", "Up to ₦25,000" or '' */
export function budgetLabel(min?: number | null, max?: number | null): string {
    if (min != null && max != null) return min === max ? naira(min) : `${naira(min)} – ${naira(max)}`;
    if (min != null) return `From ${naira(min)}`;
    if (max != null) return `Up to ${naira(max)}`;
    return '';
}

/** "2h ago", "3d ago" */
export function ago(iso?: string): string {
    const t = iso ? new Date(iso).getTime() : NaN;
    if (!Number.isFinite(t)) return '';
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 60) return m <= 1 ? 'just now' : `${m}m ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.round(h / 24)}d ago`;
}

export const SAFETY_TIP = 'Stay safe: talk in Pointer chat, meet in public places, and never pay anyone upfront before the work is done.';
