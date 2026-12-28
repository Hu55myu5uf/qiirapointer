import { ImageFormat, Skia } from '@shopify/react-native-skia';
import { filterMatrix, hasFilter } from './filters';

/**
 * Bake a filter into a photo (before upload). Returns a JPEG data URI, or null when there is no
 * filter or it could not be applied (the photo is then posted as it is).
 */
export async function bakeImageFilter(uri: string, filter?: string | null): Promise<string | null> {
    if (!hasFilter(filter)) return null;
    try {
        const data = await Skia.Data.fromURI(uri);
        const image = Skia.Image.MakeImageFromEncoded(data);
        if (!image) return null;
        const w = image.width(), h = image.height();
        const surface = Skia.Surface.Make(w, h); // in memory (CPU), so it can be encoded
        if (!surface) return null;
        const paint = Skia.Paint();
        paint.setColorFilter(Skia.ColorFilter.MakeMatrix(filterMatrix(filter)));
        surface.getCanvas().drawImage(image, 0, 0, paint);
        surface.flush();
        const b64 = surface.makeImageSnapshot().encodeToBase64(ImageFormat.JPEG, 88);
        return b64 ? `data:image/jpeg;base64,${b64}` : null;
    } catch (e) {
        console.warn('Filter error:', e);
        return null;
    }
}

export const FILTERS_AVAILABLE = true;
