import { Platform, Alert, Linking } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * "Save" a post's photos and videos to the phone.
 *  - Android: into a folder the person picks once (e.g. Download or Pictures), remembered after.
 *    Uses Android's own folder picker, so Pointer needs no storage permission.
 *  - iPhone: the share sheet ("Save Image" / "Save Video").
 *  - Web: the browser downloads the file.
 * For now this is the original file (without text or voice-over added in Pointer).
 */

const DIR_KEY = 'pointer.downloadDir';
const SAF = FileSystem.StorageAccessFramework;

function fileInfo(url: string, postId: string, index: number) {
    let path = url.split('?')[0];
    try { path = decodeURIComponent(path); } catch {}
    const ext = (path.match(/\.(jpe?g|png|webp|heic|mp4|mov|m4v|webm)$/i)?.[1] || (/\.(mp4|mov)/i.test(url) ? 'mp4' : 'jpg')).toLowerCase();
    const isVideo = ['mp4', 'mov', 'm4v', 'webm'].includes(ext);
    const mime = isVideo ? (ext === 'mov' ? 'video/quicktime' : 'video/mp4') : (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
    const safeId = String(postId).replace(/[^a-zA-Z0-9_-]/g, '').slice(-24) || 'post';
    return { name: `Pointer_${safeId}_${index + 1}`, ext, mime, isVideo };
}

async function pickFolder(): Promise<string | null> {
    const perm = await SAF.requestDirectoryPermissionsAsync();
    if (!perm.granted) return null;
    await AsyncStorage.setItem(DIR_KEY, perm.directoryUri);
    return perm.directoryUri;
}

async function saveAndroid(local: string, info: ReturnType<typeof fileInfo>, retry = true): Promise<boolean> {
    let dir = await AsyncStorage.getItem(DIR_KEY);
    if (!dir) {
        await new Promise<void>(resolve => Alert.alert(
            'Choose where to save',
            'Pick a folder for things you save from Pointer, for example "Download" or "Pictures". You only do this once.',
            [{ text: 'OK', onPress: () => resolve() }],
            { cancelable: false },
        ));
        dir = await pickFolder();
        if (!dir) return false;
    }
    try {
        const target = await SAF.createFileAsync(dir, `${info.name}.${info.ext}`, info.mime);
        const b64 = await FileSystem.readAsStringAsync(local, { encoding: FileSystem.EncodingType.Base64 });
        await FileSystem.writeAsStringAsync(target, b64, { encoding: FileSystem.EncodingType.Base64 });
        return true;
    } catch (e) {
        // The folder was removed or access withdrawn: ask again once
        if (!retry) throw e;
        await AsyncStorage.removeItem(DIR_KEY);
        return saveAndroid(local, info, false);
    }
}

/** Save the given media (one or more links) of a post. Returns true when everything was saved. */
export async function downloadPostMedia(urls: string[], postId: string): Promise<boolean> {
    const list = urls.filter(Boolean);
    if (!list.length) return false;

    if (Platform.OS === 'web') {
        list.forEach(u => { try { (globalThis as any).open?.(u, '_blank'); } catch { Linking.openURL(u); } });
        return true;
    }

    let saved = 0;
    let cancelled = false;
    for (const [i, url] of list.entries()) {
        const info = fileInfo(url, postId, i);
        const local = `${FileSystem.cacheDirectory}${info.name}.${info.ext}`;
        try {
            const res = await FileSystem.downloadAsync(url, local);
            if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
            if (Platform.OS === 'android') {
                if (!(await saveAndroid(res.uri, info))) { cancelled = true; break; } // folder choice cancelled
            } else {
                await Sharing.shareAsync(res.uri, { mimeType: info.mime, dialogTitle: 'Save' });
            }
            saved++;
        } catch (e) {
            console.warn('Download error:', e);
        } finally {
            FileSystem.deleteAsync(local, { idempotent: true }).catch(() => {});
        }
    }
    if (Platform.OS === 'android' && !cancelled) {
        if (saved === list.length) Alert.alert('Saved', saved > 1 ? `${saved} files saved to your phone.` : 'Saved to your phone.');
        else if (saved > 0) Alert.alert('Partly saved', `${saved} of ${list.length} files were saved.`);
        else Alert.alert('Not saved', 'Could not save this. Check your connection and try again.');
    }
    return saved === list.length;
}

/** Let the person choose a different folder next time. */
export const resetDownloadFolder = () => AsyncStorage.removeItem(DIR_KEY);
