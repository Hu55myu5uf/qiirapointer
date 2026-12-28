import { Linking, Platform } from 'react-native';
import type { InfoTile } from '../components/ProfileKit';
import { DAY_LABELS, isCurrentlyOpen, getHoursDisplayString } from './businessHours';

const WEEK = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
import { mayContactNow, useConsentStore } from '../store/consentStore';
import { mainCategoryOf, subCategoryOf } from '../constants/categories';

/** Tile builders shared by the store page, a vendor's own profile and client profiles. */

export function verifiedTile(isVerified: boolean, isAdmin: boolean, who: 'business' | 'person' = 'business'): InfoTile {
    if (isAdmin) {
        return {
            key: 'verified', icon: 'shield-checkmark', label: 'Account', value: 'Pointer team', tone: 'good',
            sheet: { title: 'Official Pointer account', body: 'This account is run by the Pointer team. Official announcements and help come from here.' },
        };
    }
    return isVerified ? {
        key: 'verified', icon: 'shield-checkmark', label: 'Identity', value: 'Verified', tone: 'good',
        sheet: {
            title: 'ID verified',
            body: `Pointer has checked a government ID (NIN, driver's licence or passport) for this ${who}. It confirms who they are, not the quality of their work: read the reviews too, and never pay before you see what you are buying.`,
        },
    } : {
        key: 'verified', icon: 'shield-outline', label: 'Identity', value: 'Not verified', tone: 'neutral',
        sheet: {
            title: 'ID not verified yet',
            body: `This ${who} hasn't had a government ID checked by Pointer. That's common for new accounts. Meet in public, check reviews and never pay before you see what you are buying.`,
        },
    };
}

export function openDirections(location?: { latitude?: number; longitude?: number } | null, address?: string) {
    // Under-18s need a parent's or guardian's consent for location features
    if (!mayContactNow()) { useConsentStore.getState().openPrompt(); return; }
    const lat = Number(location?.latitude), lng = Number(location?.longitude);
    const dest = Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? `${lat},${lng}` : (address || '');
    if (!dest) return;
    Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`).catch(() => {});
}

/** Short area name for the tile: the last meaningful part of an address ("Wuse 2, Abuja" → "Abuja"). */
export function areaOf(address?: string | null): string {
    const parts = String(address || '').split(',').map(p => p.trim()).filter(Boolean);
    if (!parts.length) return '';
    const last = parts[parts.length - 1];
    return /^(nigeria|ng)$/i.test(last) && parts.length > 1 ? parts[parts.length - 2] : last;
}

export function locationTile(address?: string | null, location?: { latitude?: number; longitude?: number } | null): InfoTile | null {
    const hasPin = Boolean(location && (Number(location.latitude) || Number(location.longitude)));
    if (!address && !hasPin) return null;
    return {
        key: 'location', icon: 'location', label: 'Location', value: areaOf(address) || 'On the map', tone: 'neutral',
        sheet: {
            title: 'Location',
            body: address || 'This business has placed its shop on the map.',
            actions: [{ label: 'Get directions', icon: 'navigate', primary: true, onPress: () => openDirections(location, address || undefined) }],
        },
    };
}

export function hoursTile(businessHours: any): InfoTile {
    if (!businessHours) {
        return { key: 'hours', icon: 'time-outline', label: 'Hours', value: 'Hours not set', tone: 'neutral', sheet: { title: 'Opening hours', body: 'This business hasn’t added its opening hours yet. Send them a message to ask.' } };
    }
    const now = isCurrentlyOpen(businessHours);
    return {
        key: 'hours', icon: 'time-outline', label: 'Hours', value: now.isOpen ? 'Open now' : 'Closed now', tone: now.isOpen ? 'good' : 'neutral',
        sheet: {
            title: 'Opening hours',
            body: now.message || undefined,
            rows: WEEK.map(d => ({
                label: DAY_LABELS[d],
                value: businessHours[d] ? getHoursDisplayString(businessHours[d]) : 'Not set',
                muted: !businessHours[d] || businessHours[d]?.closed,
            })),
        },
    };
}

export function categoryTile(category?: string | null): InfoTile | null {
    const main = mainCategoryOf(category || '');
    if (!main) return null;
    const sub = subCategoryOf(category || '');
    return {
        key: 'category', icon: 'pricetag-outline', label: 'Category', value: sub || main, tone: 'neutral',
        sheet: { title: 'Category', rows: [{ label: 'Category', value: main }, ...(sub ? [{ label: 'Speciality', value: sub }] : [])] },
    };
}

export function sinceTile(createdAt?: string | null): InfoTile | null {
    const d = createdAt ? new Date(createdAt) : null;
    if (!d || isNaN(d.getTime())) return null;
    const label = d.toLocaleDateString(Platform.OS === 'web' ? undefined : 'en-GB', { month: 'short', year: 'numeric' });
    return {
        key: 'since', icon: 'calendar-outline', label: 'On Pointer', value: `Joined ${d.getFullYear()}`, tone: 'neutral',
        sheet: { title: 'Member since', body: `Joined Pointer in ${label}.` },
    };
}
