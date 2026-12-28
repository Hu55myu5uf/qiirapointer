/** Filters are made in the phone app (the web build has no Skia). */
export async function bakeImageFilter(_uri: string, _filter?: string | null): Promise<string | null> {
    return null;
}

export const FILTERS_AVAILABLE = false;
