/** Pointer Events: labels and helpers (values must match the server's event.routes). */

export const EVENT_CATEGORIES: Array<{ key: string; icon: string; short: string }> = [
    { key: 'Concerts and Entertainment', icon: 'musical-notes-outline', short: 'Concerts' },
    { key: 'Conferences and Seminars', icon: 'mic-outline', short: 'Conferences' },
    { key: 'Workshops and Trainings', icon: 'construct-outline', short: 'Workshops' },
    { key: 'Business and Corporate Events', icon: 'briefcase-outline', short: 'Business' },
    { key: 'Exhibitions and Trade Fairs', icon: 'storefront-outline', short: 'Exhibitions' },
    { key: 'Sports and Competitions', icon: 'football-outline', short: 'Sports' },
    { key: 'Religious Programmes', icon: 'book-outline', short: 'Religious' },
    { key: 'Political and Government Events', icon: 'flag-outline', short: 'Civic' },
    { key: 'Educational Events', icon: 'school-outline', short: 'Education' },
    { key: 'Weddings and Social Events', icon: 'heart-outline', short: 'Weddings & social' },
    { key: 'Product Launches', icon: 'rocket-outline', short: 'Launches' },
    { key: 'Sales and Promotions', icon: 'pricetags-outline', short: 'Sales' },
    { key: 'Community Events', icon: 'people-outline', short: 'Community' },
    { key: 'Festivals and Cultural Events', icon: 'color-palette-outline', short: 'Festivals' },
    { key: 'Charity and Fundraising Events', icon: 'hand-left-outline', short: 'Charity' },
];
export const categoryIcon = (c?: string) => EVENT_CATEGORIES.find(x => x.key === c)?.icon || 'calendar-outline';

export const TICKET_KINDS = [
    { key: 'free', label: 'Free registration' },
    { key: 'regular', label: 'Regular' },
    { key: 'vip', label: 'VIP' },
    { key: 'vvip', label: 'VVIP' },
    { key: 'early_bird', label: 'Early bird' },
    { key: 'group', label: 'Group' },
    { key: 'special', label: 'Special access' },
] as const;
export const ticketKindLabel = (k: string) => TICKET_KINDS.find(t => t.key === k)?.label || k;

export const EVENT_MODES = [
    { key: 'physical', label: 'In person', icon: 'location-outline' },
    { key: 'virtual', label: 'Online', icon: 'videocam-outline' },
    { key: 'hybrid', label: 'Hybrid', icon: 'git-merge-outline' },
] as const;
export const modeLabel = (m: string) => EVENT_MODES.find(x => x.key === m)?.label || m;

export const GENDERS = [
    { key: 'female', label: 'Female' },
    { key: 'male', label: 'Male' },
    { key: 'prefer-not', label: 'Prefer not to say' },
];
export const AGE_BRACKETS = ['under-18', '18-24', '25-34', '35-44', '45-54', '55+'];

export const WHEN_FILTERS = [
    { key: '', label: 'Upcoming' },
    { key: 'today', label: 'Today' },
    { key: 'weekend', label: 'This weekend' },
    { key: 'month', label: 'Next 30 days' },
];

const pad = (n: number) => String(n).padStart(2, '0');

/** "Sat 6 Dec · 5:00 PM" (and "– 9:00 PM" or "– Sun 7 Dec" when it ends later) */
export function eventWhen(startAt: string, endAt?: string): string {
    const s = new Date(startAt), e = endAt ? new Date(endAt) : null;
    if (isNaN(s.getTime())) return '';
    const day = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    const time = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    let out = `${day(s)} · ${time(s)}`;
    if (e && !isNaN(e.getTime())) {
        out += s.toDateString() === e.toDateString() ? ` – ${time(e)}` : ` – ${day(e)}`;
    }
    return out;
}

/** Big calendar-style date for cards: { month: 'DEC', day: '6' } */
export function dateBadge(startAt: string) {
    const d = new Date(startAt);
    return { month: d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase(), day: String(d.getDate()) };
}

export const localDateTimeLabel = (d: Date) =>
    `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
