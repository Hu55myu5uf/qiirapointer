import React, { useEffect, useRef, useState } from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useVideoPlayer, VideoView } from 'expo-video';
import {
    useAudioRecorder, useAudioRecorderState, useAudioPlayer, RecordingPresets,
    requestRecordingPermissionsAsync, setAudioModeAsync,
} from 'expo-audio';
import { Image } from './CachedImage';
import { VoiceOver, MAX_VOICE_SECONDS } from '../utils/mediaEdits';

/**
 * Record your voice over a video (it plays silently while you talk) or over a photo. Afterwards
 * listen back, choose how loud your voice and the video's own sound are, re-record or remove.
 */

// Small mono file: about 0.5 MB a minute
const VOICE_PRESET = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000, sampleRate: 44100 };
const LEVELS = [0, 0.25, 0.5, 0.75, 1];
const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function VoiceOverSheet({
    visible, type, uri, aspect, start = 0, end, initial, onCancel, onDone,
}: {
    visible: boolean;
    type: 'image' | 'video';
    uri: string;
    aspect: number;
    /** Trimmed clip, seconds */
    start?: number;
    end?: number | null;
    initial?: VoiceOver | null;
    onCancel: () => void;
    /** null = remove the voice-over */
    onDone: (voice: VoiceOver | null) => void;
}) {
    const insets = useSafeAreaInsets();
    const { width: winW, height: winH } = useWindowDimensions();
    const clip = type === 'video' && end && end > start ? end - start : null;
    const limit = Math.min(MAX_VOICE_SECONDS, clip || MAX_VOICE_SECONDS);

    const recorder = useAudioRecorder(VOICE_PRESET);
    const recState = useAudioRecorderState(recorder, 200);
    const [voice, setVoice] = useState<VoiceOver | null>(initial || null);
    const [phase, setPhase] = useState<'idle' | 'recording' | 'saving'>('idle');
    const [listening, setListening] = useState(false);

    const video = useVideoPlayer(type === 'video' ? uri : null, p => { p.loop = false; p.muted = true; if (start > 0) p.currentTime = start; });
    const voicePlayer = useAudioPlayer(voice?.uri || voice?.url || null);
    const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const frame = (() => {
        const maxW = Math.min(winW, 640), maxH = winH - insets.top - insets.bottom - 300;
        let w = maxW, h = maxW / aspect;
        if (h > maxH) { h = maxH; w = maxH * aspect; }
        return { w: Math.round(w), h: Math.round(h) };
    })();

    useEffect(() => () => {
        if (stopTimer.current) clearTimeout(stopTimer.current);
        setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    }, []);

    const seconds = Math.floor((recState.durationMillis || 0) / 1000);

    const begin = async () => {
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted) {
            Alert.alert('Microphone needed', 'Allow Pointer to use the microphone to record a voice-over.');
            return;
        }
        stopListening();
        try {
            await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
            await recorder.prepareToRecordAsync();
            if (type === 'video') { video.currentTime = start; video.muted = true; video.play(); }
            recorder.record();
            setPhase('recording');
            stopTimer.current = setTimeout(() => { finish(); }, limit * 1000);
        } catch (e) {
            console.warn('Record error:', e);
            Alert.alert('Could not record', 'Please try again.');
            setPhase('idle');
        }
    };

    const finish = async () => {
        if (stopTimer.current) { clearTimeout(stopTimer.current); stopTimer.current = null; }
        setPhase('saving');
        try {
            const dur = Math.min(limit, (recorder.getStatus().durationMillis || 0) / 1000);
            await recorder.stop();
            if (type === 'video') video.pause();
            await setAudioModeAsync({ allowsRecording: false });
            if (recorder.uri && dur >= 0.5) {
                setVoice(v => ({ uri: recorder.uri!, volume: v?.volume ?? 1, originalVolume: v?.originalVolume ?? (type === 'video' ? 0.25 : 0), duration: Math.round(dur * 10) / 10 }));
            }
        } catch (e) {
            console.warn('Stop record error:', e);
        } finally {
            setPhase('idle');
        }
    };

    // Listen back: the video with its own sound at the chosen level, and the voice
    const listen = async () => {
        if (!voice) return;
        if (listening) { stopListening(); return; }
        try {
            voicePlayer.volume = voice.volume;
            await voicePlayer.seekTo(0);
            if (type === 'video') {
                video.currentTime = start;
                video.muted = voice.originalVolume === 0;
                video.volume = voice.originalVolume;
                video.play();
            }
            voicePlayer.play();
            setListening(true);
            stopTimer.current = setTimeout(stopListening, Math.max(1, Math.min(limit, voice.duration + 0.3)) * 1000);
        } catch {}
    };
    function stopListening() {
        if (stopTimer.current) { clearTimeout(stopTimer.current); stopTimer.current = null; }
        try { voicePlayer.pause(); } catch {}
        try { if (type === 'video') { video.pause(); video.muted = true; } } catch {}
        setListening(false);
    }

    useEffect(() => { try { voicePlayer.volume = voice?.volume ?? 1; } catch {} }, [voice?.volume]);
    useEffect(() => { try { if (type === 'video') video.volume = voice?.originalVolume ?? 0; } catch {} }, [voice?.originalVolume]);

    if (!visible) return null;
    const recording = phase === 'recording';

    return (
        <Modal visible animationType="slide" onRequestClose={onCancel} statusBarTranslucent>
            <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom + 10 }]}>
                <View style={styles.top}>
                    <TouchableOpacity onPress={() => { stopListening(); onCancel(); }} disabled={recording} accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={10}>
                        <Ionicons name="close" size={26} color="#fff" />
                    </TouchableOpacity>
                    <Text style={styles.title}>Voice-over</Text>
                    <TouchableOpacity onPress={() => { stopListening(); onDone(voice); }} disabled={recording || phase === 'saving'} accessibilityRole="button">
                        <Text style={[styles.done, (recording || phase === 'saving') && { opacity: 0.4 }]}>Done</Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.stage}>
                    <View style={{ width: frame.w, height: frame.h, overflow: 'hidden', backgroundColor: '#111' }}>
                        {type === 'video'
                            ? <VideoView player={video} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
                            : <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
                        {recording ? (
                            <View style={styles.recBadge}><View style={styles.recDot} /><Text style={styles.recText}>{seconds}s / {Math.floor(limit)}s</Text></View>
                        ) : null}
                    </View>
                </View>

                <View style={styles.controls}>
                    <Text style={styles.hint}>
                        {recording
                            ? (type === 'video' ? 'Talk while your video plays. Tap stop when you are done.' : 'Talk about your photo. Tap stop when you are done.')
                            : voice ? `Recorded ${Math.round(voice.duration)}s.` : `Up to ${Math.floor(limit)} seconds.`}
                    </Text>

                    <View style={styles.mainRow}>
                        {voice && !recording ? (
                            <TouchableOpacity style={styles.side} onPress={listen} accessibilityRole="button">
                                <Ionicons name={listening ? 'stop' : 'play'} size={22} color="#fff" />
                                <Text style={styles.sideText}>{listening ? 'Stop' : 'Listen'}</Text>
                            </TouchableOpacity>
                        ) : <View style={styles.side} />}

                        <TouchableOpacity
                            style={[styles.recBtn, recording && styles.recBtnOn]}
                            onPress={recording ? finish : begin}
                            disabled={phase === 'saving'}
                            accessibilityRole="button"
                            accessibilityLabel={recording ? 'Stop recording' : voice ? 'Record again' : 'Start recording'}
                        >
                            {phase === 'saving' ? <ActivityIndicator color="#fff" /> : <Ionicons name={recording ? 'stop' : 'mic'} size={30} color="#fff" />}
                        </TouchableOpacity>

                        {voice && !recording ? (
                            <TouchableOpacity style={styles.side} onPress={() => { stopListening(); setVoice(null); }} accessibilityRole="button">
                                <Ionicons name="trash-outline" size={22} color="#fff" />
                                <Text style={styles.sideText}>Remove</Text>
                            </TouchableOpacity>
                        ) : <View style={styles.side} />}
                    </View>

                    {voice && !recording ? (
                        <>
                            <Text style={styles.label}>Your voice</Text>
                            <View style={styles.levels}>
                                {LEVELS.slice(1).map(v => (
                                    <TouchableOpacity key={v} onPress={() => setVoice(x => x ? { ...x, volume: v } : x)} style={[styles.level, voice.volume === v && styles.levelOn]}>
                                        <Text style={[styles.levelText, voice.volume === v && styles.levelTextOn]}>{pct(v)}</Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                            {type === 'video' ? (
                                <>
                                    <Text style={styles.label}>Video's own sound</Text>
                                    <View style={styles.levels}>
                                        {LEVELS.map(v => (
                                            <TouchableOpacity key={v} onPress={() => setVoice(x => x ? { ...x, originalVolume: v } : x)} style={[styles.level, voice.originalVolume === v && styles.levelOn]}>
                                                <Text style={[styles.levelText, voice.originalVolume === v && styles.levelTextOn]}>{v === 0 ? 'Off' : pct(v)}</Text>
                                            </TouchableOpacity>
                                        ))}
                                    </View>
                                </>
                            ) : null}
                        </>
                    ) : null}
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#000' },
    top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, height: 52 },
    title: { color: '#fff', fontWeight: '800', fontSize: 16 },
    done: { color: '#E2B96B', fontWeight: '900', fontSize: 16 },
    stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    recBadge: { position: 'absolute', top: 10, left: 10, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
    recDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#EF4444' },
    recText: { color: '#fff', fontWeight: '700', fontSize: 12 },
    controls: { paddingHorizontal: 16, gap: 10 },
    hint: { color: 'rgba(255,255,255,0.7)', fontSize: 13, textAlign: 'center' },
    mainRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 },
    side: { width: 70, alignItems: 'center', gap: 4 },
    sideText: { color: '#fff', fontSize: 12, fontWeight: '600' },
    recBtn: { width: 76, height: 76, borderRadius: 38, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: 'rgba(255,255,255,0.35)' },
    recBtnOn: { backgroundColor: '#B91C1C' },
    label: { color: '#fff', fontWeight: '700', fontSize: 13, marginTop: 4 },
    levels: { flexDirection: 'row', gap: 8 },
    level: { flex: 1, height: 34, borderRadius: 17, borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', alignItems: 'center', justifyContent: 'center' },
    levelOn: { backgroundColor: '#fff', borderColor: '#fff' },
    levelText: { color: '#fff', fontWeight: '700', fontSize: 12 },
    levelTextOn: { color: '#000' },
});
