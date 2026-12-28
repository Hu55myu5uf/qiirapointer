/**
 * Photo and video filters.
 *
 * Each filter is a short list of standard colour steps (brightness, contrast, saturation…).
 *  - Photos: the same steps are turned into one colour matrix and baked into the picture with
 *    Skia before upload (bakeImageFilter), so the post and anything saved from it look the same.
 *  - Videos: the steps are applied while the video plays (React Native's `filter` style; Android 12+).
 *    The file itself is not changed. `mediaEdits[i].filter` says which one.
 */

export type FilterKey = 'original' | 'bright' | 'warm' | 'cool' | 'vivid' | 'mono' | 'vintage' | 'fade' | 'dramatic';

type Step =
    | { brightness: number }
    | { contrast: number }
    | { saturate: number }
    | { grayscale: number }
    | { sepia: number }
    | { hueRotate: string };

/** A see-through colour laid over the picture after the steps (rgb 0–1, amount 0–1) */
interface Tint { rgb: [number, number, number]; amount: number }

export const FILTERS: { key: FilterKey; label: string; steps: Step[]; tint?: Tint }[] = [
    { key: 'original', label: 'Original', steps: [] },
    { key: 'bright', label: 'Bright', steps: [{ brightness: 1.15 }, { contrast: 1.05 }] },
    { key: 'warm', label: 'Warm', steps: [{ sepia: 0.25 }, { saturate: 1.25 }, { brightness: 1.04 }] },
    { key: 'cool', label: 'Cool', steps: [{ saturate: 0.92 }, { brightness: 1.05 }], tint: { rgb: [0.25, 0.55, 1], amount: 0.14 } },
    { key: 'vivid', label: 'Vivid', steps: [{ saturate: 1.45 }, { contrast: 1.1 }] },
    { key: 'mono', label: 'Mono', steps: [{ grayscale: 1 }, { contrast: 1.12 }] },
    { key: 'vintage', label: 'Vintage', steps: [{ sepia: 0.45 }, { contrast: 0.9 }, { brightness: 1.05 }, { saturate: 0.85 }] },
    { key: 'fade', label: 'Fade', steps: [{ contrast: 0.82 }, { brightness: 1.08 }, { saturate: 0.75 }] },
    { key: 'dramatic', label: 'Dramatic', steps: [{ contrast: 1.35 }, { brightness: 0.92 }, { saturate: 1.1 }] },
];

export const FILTER_KEYS = FILTERS.map(f => f.key);
export const isFilterKey = (k: unknown): k is FilterKey => typeof k === 'string' && (FILTER_KEYS as string[]).includes(k);
export const hasFilter = (k?: string | null): k is FilterKey => isFilterKey(k) && k !== 'original';

/** For a View's style: `{ filter: filterStyle(key) }` (undefined for none) */
export function filterStyle(key?: string | null): any[] | undefined {
    if (!hasFilter(key)) return undefined;
    return FILTERS.find(f => f.key === key)!.steps;
}

/** The tint to lay over a playing video (after the `filter` style), or null */
export function filterTint(key?: string | null): string | null {
    if (!hasFilter(key)) return null;
    const t = FILTERS.find(f => f.key === key)!.tint;
    if (!t) return null;
    const [r, g, b] = t.rgb.map(v => Math.round(v * 255));
    return `rgba(${r},${g},${b},${t.amount})`;
}

// ---------------------------------------------------------------------------------------------
// Colour matrix (4 rows × 5 columns, offsets 0–1), the same maths browsers and Android use for
// these steps, so a baked photo matches the preview.

type M = number[]; // 20 numbers

const ID: M = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

function rgb(m3: number[]): M {
    return [m3[0], m3[1], m3[2], 0, 0, m3[3], m3[4], m3[5], 0, 0, m3[6], m3[7], m3[8], 0, 0, 0, 0, 0, 1, 0];
}

function stepMatrix(s: Step): M {
    if ('brightness' in s) { const b = s.brightness; return [b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, 1, 0]; }
    if ('contrast' in s) { const c = s.contrast, o = 0.5 - 0.5 * c; return [c, 0, 0, 0, o, 0, c, 0, 0, o, 0, 0, c, 0, o, 0, 0, 0, 1, 0]; }
    if ('saturate' in s || 'grayscale' in s) {
        const v = 'saturate' in s ? s.saturate : 1 - Math.min(1, s.grayscale);
        return rgb([
            0.213 + 0.787 * v, 0.715 - 0.715 * v, 0.072 - 0.072 * v,
            0.213 - 0.213 * v, 0.715 + 0.285 * v, 0.072 - 0.072 * v,
            0.213 - 0.213 * v, 0.715 - 0.715 * v, 0.072 + 0.928 * v,
        ]);
    }
    if ('sepia' in s) {
        const a = 1 - Math.min(1, s.sepia);
        return rgb([
            0.393 + 0.607 * a, 0.769 - 0.769 * a, 0.189 - 0.189 * a,
            0.349 - 0.349 * a, 0.686 + 0.314 * a, 0.168 - 0.168 * a,
            0.272 - 0.272 * a, 0.534 - 0.534 * a, 0.131 + 0.869 * a,
        ]);
    }
    const deg = parseFloat(s.hueRotate) || 0;
    const r = (deg * Math.PI) / 180, c = Math.cos(r), n = Math.sin(r);
    return rgb([
        0.213 + c * 0.787 - n * 0.213, 0.715 - c * 0.715 - n * 0.715, 0.072 - c * 0.072 + n * 0.928,
        0.213 - c * 0.213 + n * 0.143, 0.715 + c * 0.285 + n * 0.140, 0.072 - c * 0.072 - n * 0.283,
        0.213 - c * 0.213 - n * 0.787, 0.715 - c * 0.715 + n * 0.715, 0.072 + c * 0.928 + n * 0.072,
    ]);
}

/** b after a */
function then(a: M, b: M): M {
    const out: M = new Array(20).fill(0);
    for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 5; col++) {
            let v = 0;
            for (let k = 0; k < 4; k++) v += b[row * 5 + k] * a[k * 5 + col];
            if (col === 4) v += b[row * 5 + 4];
            out[row * 5 + col] = v;
        }
    }
    return out;
}

export function filterMatrix(key?: string | null): M {
    if (!hasFilter(key)) return ID;
    const f = FILTERS.find(x => x.key === key)!;
    let m = f.steps.reduce((acc, s) => then(acc, stepMatrix(s)), ID);
    if (f.tint) {
        // Same as laying the see-through colour on top: c × (1 − a) + tint × a
        const a = f.tint.amount, k = 1 - a, [r, g, b] = f.tint.rgb;
        m = then(m, [k, 0, 0, 0, a * r, 0, k, 0, 0, a * g, 0, 0, k, 0, a * b, 0, 0, 0, 1, 0]);
    }
    return m;
}
