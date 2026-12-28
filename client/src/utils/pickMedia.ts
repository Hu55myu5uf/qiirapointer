import * as ImagePicker from 'expo-image-picker';
import { Alert, Platform } from 'react-native';
import type { VideoEdits } from '../components/VideoEditSheet';
import type { MediaEdit } from './mediaEdits';
import { MAX_VIDEO_SECONDS } from './videoUpload';

/**
 * Picking photos and videos, the Google Play-safe way.
 *
 * The library uses Android's own photo picker (and iOS's PHPicker): the person chooses, and only
 * what they choose is handed to Pointer. The app never asks to read the whole gallery, so it
 * needs no photo/video permission (those are blocked in app.json) and Google Play's
 * "Photo and video permissions" declaration doesn't apply.
 */

export interface PickedMedia {
    id: string;
    uri: string;                 // local file (after editing: the cropped file)
    type: 'image' | 'video';
    width: number;
    height: number;
    mime?: string | null;
    size?: number | null;        // bytes
    duration?: number;           // videos, seconds
    edits?: VideoEdits;          // videos: trim / cover / sound
    dataUri?: string;            // images, when the caller asked for base64
    creative?: MediaEdit;        // text on it, voice-over
}

export const newMediaId = () => `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function toPicked(a: ImagePicker.ImagePickerAsset): PickedMedia | null {
    const isVideo = a.type === 'video' || Boolean(a.mimeType?.startsWith('video/'));
    if (isVideo && Platform.OS === 'web') {
        Alert.alert('Use the app', 'Videos can be posted from the Pointer app on your phone.');
        return null;
    }
    return {
        id: newMediaId(),
        uri: a.uri,
        type: isVideo ? 'video' : 'image',
        width: a.width || 0,
        height: a.height || 0,
        mime: a.mimeType,
        size: a.fileSize,
        duration: isVideo && a.duration ? a.duration / 1000 : undefined,
    };
}

export type PickKinds = 'images' | 'videos' | 'both';

/** Open the system photo picker. Returns [] when cancelled. */
export async function pickFromLibrary(opts: { kinds?: PickKinds; max?: number } = {}): Promise<PickedMedia[]> {
    const kinds = opts.kinds || 'images';
    const max = Math.max(1, opts.max || 1);
    try {
        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: kinds === 'both' ? ['images', 'videos'] : [kinds],
            allowsMultipleSelection: max > 1,
            selectionLimit: max,
            orderedSelection: true,
            quality: 1, // full quality here; the editor compresses once after cropping
            videoMaxDuration: MAX_VIDEO_SECONDS,
        });
        if (result.canceled || !result.assets?.length) return [];
        return result.assets.map(toPicked).filter(Boolean).slice(0, max) as PickedMedia[];
    } catch (e) {
        console.error('Pick media error:', e);
        Alert.alert('Error', 'Could not open your photos.');
        return [];
    }
}

/** Take a photo or record a video with the camera (camera permission only). */
export async function captureWithCamera(opts: { kinds?: PickKinds } = {}): Promise<PickedMedia[]> {
    const kinds = opts.kinds || 'images';
    try {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
            Alert.alert('Camera permission needed', 'Allow camera access in your phone settings to take photos in Pointer.');
            return [];
        }
        const result = await ImagePicker.launchCameraAsync({
            mediaTypes: kinds === 'both' ? ['images', 'videos'] : [kinds],
            quality: 1,
            videoMaxDuration: MAX_VIDEO_SECONDS,
        });
        if (result.canceled || !result.assets?.length) return [];
        const one = toPicked(result.assets[0]);
        return one ? [one] : [];
    } catch (e) {
        console.error('Camera error:', e);
        Alert.alert('Error', 'Could not open the camera.');
        return [];
    }
}
