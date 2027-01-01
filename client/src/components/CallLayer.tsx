import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    Animated,
    StatusBar,
    Platform,
    Alert,
    Linking,
    BackHandler,
    PanResponder,
    useWindowDimensions,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
// Cached, downscaled images (expo-image) with the same props as React Native Image
import { Image } from './CachedImage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { WebView } from 'react-native-webview';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { callAudio } from '../utils/callAudio';
import { useCallStore, CallUiParams } from '../store/callStore';
import { useToastStore } from '../store/toastStore';
import { PLACEHOLDER_AVATARS } from '../assets';
import { callAPI, authAPI, vendorAPI, API_URL } from '../services/api';
import { subscribeToCall } from '../services/realtime';
import { VerificationBadgeInline, AvatarVerificationBadge } from './VerificationBadge';
import { openChatFromAnywhere } from '../navigation/openChat';

/**
 * The call window. It lives above every screen, so a call keeps going while you use the app:
 * full screen, or shrunk to a small floating window (Back, or the minimise button). Tap the
 * window to bring the call back; only the red button ends it.
 */
export default function CallLayer() {
    const ui = useCallStore(s => s.callUi);
    if (!ui) return null;
    return <ActiveCall key={ui.callId} params={ui} />;
}

const MINI_VIDEO = { w: 124, h: 180 };
const MINI_VOICE = { w: 244, h: 64 };
const EDGE = 12;

const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
};

function ActiveCall({ params }: { params: CallUiParams }) {
    const {
        callId,
        callType: initialCallType = 'voice',
        otherUserId,
        otherUserName = 'User',
        otherUserAvatar,
        isVerified: initialIsVerified = false,
        isAdmin: initialIsAdmin = false,
    } = params;

    const [isVerified, setIsVerified] = useState(Boolean(initialIsVerified));
    const [isAdmin, setIsAdmin] = useState(Boolean(initialIsAdmin));
    const webViewRef = useRef<any>(null);
    const insets = useSafeAreaInsets();
    const win = useWindowDimensions();

    useEffect(() => {
        if (otherUserId && !isVerified) {
            vendorAPI.getById(otherUserId)
                .then(res => {
                    const v = res.data?.vendor;
                    if (v?.isVerified || v?.is_verified) setIsVerified(true);
                    if (v?.userInfo?.role === 'admin' || v?.role === 'admin') setIsAdmin(true);
                })
                .catch(() => {
                    authAPI.getUser(otherUserId)
                        .then(res => {
                            const u = res.data?.user;
                            if (u?.isVerified || u?.is_verified) setIsVerified(true);
                            if (u?.role === 'admin') setIsAdmin(true);
                        })
                        .catch(() => {});
                });
        }
    }, [otherUserId]);

    const view = useCallStore(s => s.callView);
    const setCallView = useCallStore(s => s.setCallView);
    const isMini = view === 'mini';
    const {
        currentCall,
        isMuted,
        isSpeaker,
        isVideoEnabled,
        isFrontCamera,
        callDuration,
        toggleSpeaker,
        incrementDuration,
        setCurrentCall,
    } = useCallStore();

    const [callStatus, setCallStatus] = useState<'ringing' | 'connected' | 'ended'>(
        currentCall?.status === 'connected' ? 'connected' : 'ringing'
    );
    const [callType, setCallType] = useState<'voice' | 'video'>(initialCallType);
    const callTypeRef = useRef(callType);
    callTypeRef.current = callType;
    // The media link itself (separate from the call being answered): shows "Reconnecting…"
    const [linkState, setLinkState] = useState<'ok' | 'reconnecting' | 'lost'>('ok');
    const [remoteVideoOff, setRemoteVideoOff] = useState(false);
    const [dockHeight, setDockHeight] = useState(96);
    const isVideoCall = callType === 'video';
    // Floating over other apps (Android picture-in-picture): the whole app window becomes tiny,
    // so only the other person's video is shown, without buttons
    const inPip = isVideoCall && win.width < 300 && win.height < 600;
    const inPipRef = useRef(inPip);
    inPipRef.current = inPip;
    // Coming back from the floating window (tapping expand): always show the full call,
    // even if it had been shrunk inside the app before going to the Home screen
    const wasInPip = useRef(inPip);
    useEffect(() => {
        if (wasInPip.current && !inPip) setCallView('full');
        wasInPip.current = inPip;
    }, [inPip, setCallView]);
    const showMini = isMini && !inPip;

    // Messages to the call page
    const post = useCallback((msg: Record<string, any>) => {
        try { webViewRef.current?.postMessage(JSON.stringify(msg)); } catch (_) {}
    }, []);

    // Visualizer Animations
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const wave1 = useRef(new Animated.Value(10)).current;
    const wave2 = useRef(new Animated.Value(25)).current;
    const wave3 = useRef(new Animated.Value(15)).current;
    const wave4 = useRef(new Animated.Value(30)).current;
    const wave5 = useRef(new Animated.Value(20)).current;

    // Pulse animation for avatar
    useEffect(() => {
        const pulse = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1.15, duration: 1000, useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 1, duration: 1000, useNativeDriver: true }),
            ])
        );
        pulse.start();
        return () => pulse.stop();
    }, []);

    // Audio Equalizer wave animations (only while the full call screen is showing)
    useEffect(() => {
        if (callStatus === 'connected' && !isMuted && !isMini) {
            const createWaveAnim = (animVal: Animated.Value, minH: number, maxH: number, duration: number) =>
                Animated.loop(
                    Animated.sequence([
                        Animated.timing(animVal, { toValue: maxH, duration, useNativeDriver: false }),
                        Animated.timing(animVal, { toValue: minH, duration, useNativeDriver: false }),
                    ])
                );
            const anims = [
                createWaveAnim(wave1, 8, 38, 350),
                createWaveAnim(wave2, 12, 45, 420),
                createWaveAnim(wave3, 6, 28, 300),
                createWaveAnim(wave4, 15, 50, 480),
                createWaveAnim(wave5, 10, 35, 370),
            ];
            anims.forEach((a) => a.start());
            return () => anims.forEach((a) => a.stop());
        }
    }, [callStatus, isMuted, isMini]);

    // Permissions first: the call page (WebView) can only use the microphone / camera once the
    // app itself has been allowed to. The page is not loaded until this has been answered.
    const [mediaReady, setMediaReady] = useState(false);
    useEffect(() => {
        (async () => {
            try {
                const mic = await requestRecordingPermissionsAsync();
                if (!mic.granted) {
                    Alert.alert(
                        'Microphone needed',
                        'Allow Pointer to use the microphone so the other person can hear you.',
                        [
                            { text: 'Not now', style: 'cancel' },
                            { text: 'Open settings', onPress: () => Linking.openSettings().catch(() => {}) },
                        ]
                    );
                }
                if (initialCallType === 'video') {
                    const cam = await ImagePicker.requestCameraPermissionsAsync();
                    if (!cam.granted) {
                        Alert.alert('Camera not allowed', 'The call will continue with sound only. You can allow the camera in Settings.');
                    }
                }
            } catch (e) {
                console.warn('Call permission note:', e);
            } finally {
                setMediaReady(true);
            }
        })();
    }, []);

    // Audio routing: the phone stays in call mode for the whole call; the speaker button only
    // moves the sound between the earpiece (or headset) and the loudspeaker.
    const isSpeakerRef = useRef(isSpeaker);
    isSpeakerRef.current = isSpeaker;
    useEffect(() => {
        callAudio.start(isSpeakerRef.current);
        return () => callAudio.stop();
    }, []);
    useEffect(() => {
        callAudio.setSpeaker(isSpeaker);
    }, [isSpeaker]);

    // Duration timer
    useEffect(() => {
        if (callStatus !== 'connected') return;
        const timer = setInterval(() => incrementDuration(), 1000);
        return () => clearInterval(timer);
    }, [callStatus]);

    // Turning a voice call into a video call (by me, or because the other person did)
    const goVideo = useCallback(async (askOther: boolean) => {
        if (callTypeRef.current === 'video') return;
        try {
            const cam = await ImagePicker.requestCameraPermissionsAsync();
            if (!cam.granted) {
                Alert.alert('Camera not allowed', 'Allow the camera in Settings to switch to video.');
                if (askOther) return;
            }
        } catch (_) {}
        if (askOther) callAPI.switchToVideo(callId).catch(() => {});
        useCallStore.getState().setVideoEnabled(true);
        useCallStore.getState().setSpeaker(true);
        setCallType('video');
    }, [callId]);

    // The end of the call is handled exactly once, whoever ends it
    const endedRef = useRef(false);
    const finish = useCallback((byMe: boolean) => {
        if (endedRef.current) return;
        endedRef.current = true;
        post({ action: 'END_CALL' });
        const store = useCallStore.getState();
        const seconds = store.callDuration;
        setCallStatus('ended');
        store.endCurrentCall();
        setTimeout(() => {
            const wasFull = useCallStore.getState().callView === 'full';
            useCallStore.getState().closeCallUi();
            if (wasFull) {
                // Land in the conversation with this person (the call shows there too)
                if (otherUserId) {
                    openChatFromAnywhere({ otherUserId, otherUserName, otherUserImage: otherUserAvatar });
                }
            } else {
                useToastStore.getState().show('success', seconds > 0 ? `Call ended · ${formatDuration(seconds)}` : 'Call ended');
            }
        }, byMe ? 350 : 1500);
    }, [otherUserId, otherUserName, otherUserAvatar, post]);

    // Ongoing-call notification: keeps the call running in the background or with the screen off.
    // Started once the microphone (and camera) are allowed, as Android requires.
    useEffect(() => {
        if (!mediaReady) return;
        callAudio.startService(
            `Call with ${otherUserName}`,
            isVideoCall ? 'Video call · tap to return' : 'Voice call · tap to return',
            isVideoCall,
        );
    }, [mediaReady, isVideoCall]);
    useEffect(() => () => callAudio.stopService(), []);
    // "Hang up" in that notification
    useEffect(() => callAudio.onHangup(() => finish(true)), [finish]);

    // Video calls may float over other apps once connected (Android 12+ does it on Home by itself)
    const pipAllowed = isVideoCall && callStatus === 'connected' && callAudio.pipSupported();
    useEffect(() => { callAudio.setPip(pipAllowed, 9, 16); }, [pipAllowed]);
    useEffect(() => () => callAudio.setPip(false), []);

    // Live call status (answered / ended / switched to video by the other person)
    useEffect(() => {
        if (!callId) return;

        const handle = (call: any) => {
            if (!call || endedRef.current) return;
            if (call.status === 'connected') {
                setCallStatus(prev => (prev === 'connected' ? prev : 'connected'));
                setCurrentCall(call);
                if (call.callType === 'video' && callTypeRef.current === 'voice') goVideo(false);
            } else if (call.status === 'rejected' || call.status === 'ended' || call.status === 'missed') {
                finish(false);
            }
        };

        let fallback: ReturnType<typeof setInterval> | null = null;
        const unsubscribe = subscribeToCall(callId, handle, () => {
            if (!fallback) {
                fallback = setInterval(async () => {
                    try {
                        handle((await callAPI.getCallStatus(callId)).data.call);
                    } catch (_) {}
                }, 2000);
            }
        });

        return () => {
            unsubscribe();
            if (fallback) clearInterval(fallback);
        };
    }, [callId]);

    // Back: shrink the call instead of leaving it
    useEffect(() => {
        if (isMini) return;
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            setCallView('mini');
            return true;
        });
        return () => sub.remove();
    }, [isMini]);

    // Controls
    const handleToggleMute = () => {
        const next = !isMuted;
        useCallStore.getState().setMediaState({ muted: next });
        post({ action: 'SET_MUTE', muted: next });
    };

    const handleToggleVideo = () => {
        if (!isVideoCall) { goVideo(true); return; }
        const next = !isVideoEnabled;
        useCallStore.getState().setVideoEnabled(next);
        post({ action: 'SET_VIDEO', on: next });
    };

    const handleFlipCamera = () => {
        const facing = isFrontCamera ? 'environment' : 'user';
        useCallStore.getState().setMediaState({ facing });
        post({ action: 'SET_CAMERA', facing });
    };

    const handleSwapView = () => post({ action: 'SWAP_VIEW' });

    const handleOpenChat = () => {
        setCallView('mini');
        if (otherUserId) {
            openChatFromAnywhere({ otherUserId, otherUserName, otherUserImage: otherUserAvatar }, { checkConsent: true });
        }
    };

    // The call page only opens with a short-lived token issued to a participant of this call
    const [roomToken, setRoomToken] = useState<string | null>(null);
    useEffect(() => {
        if (!callId) return;
        let cancelled = false;
        callAPI.getRoomToken(callId)
            .then(res => { if (!cancelled) setRoomToken(res.data?.roomToken || null); })
            .catch(() => { if (!cancelled) setRoomToken(null); });
        return () => { cancelled = true; };
    }, [callId]);

    const sendLayout = () => {
        post({ action: 'LAYOUT', bottom: Math.round(dockHeight + insets.bottom + 12), top: Math.round(insets.top + 130) });
        post({ action: 'MINI', on: useCallStore.getState().callView === 'mini' || inPipRef.current });
    };
    useEffect(() => { sendLayout(); }, [dockHeight, insets.bottom, isMini, inPip]);

    // The page has started its camera / microphone: give it the button states
    const syncPage = () => {
        const s = useCallStore.getState();
        post({ action: 'SET_MUTE', muted: s.isMuted });
        if (callTypeRef.current === 'video') post({ action: 'SET_VIDEO', on: s.isVideoEnabled });
        sendLayout();
    };

    const onPageMessage = (event: any) => {
        try {
            const data = JSON.parse(event.nativeEvent.data);
            if (data.type === 'PEER_CONNECTED' || data.type === 'REMOTE_CONNECTED') {
                setLinkState('ok');
                setCallStatus(prev => (prev === 'ended' ? prev : 'connected'));
            } else if (data.type === 'RECONNECTING') {
                setLinkState('reconnecting');
            } else if (data.type === 'CONNECTION_LOST') {
                setLinkState('lost');
            } else if (data.type === 'LOCAL_MEDIA_READY') {
                syncPage();
            } else if (data.type === 'MEDIA_STATE') {
                // What the call is really doing (a voice page always reports "no camera")
                useCallStore.getState().setMediaState({
                    muted: data.muted,
                    facing: data.facing,
                    videoOff: callTypeRef.current === 'video' ? data.videoOff : undefined,
                });
            } else if (data.type === 'REMOTE_MEDIA') {
                setRemoteVideoOff(data.videoOff === true);
            }
        } catch (_) {}
    };

    // Floating window: drag it anywhere; it settles against the nearest side
    const mini = isVideoCall ? MINI_VIDEO : MINI_VOICE;
    const pos = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
    const posRef = useRef({ x: 0, y: 0 });
    const clampY = (y: number) => Math.min(Math.max(y, insets.top + EDGE), win.height - mini.h - insets.bottom - 70);
    const settle = (x: number, y: number) => {
        const left = x + mini.w / 2 < win.width / 2;
        const to = { x: left ? EDGE : win.width - mini.w - EDGE, y: clampY(y) };
        posRef.current = to;
        Animated.spring(pos, { toValue: to, useNativeDriver: false, friction: 7 }).start();
    };
    useEffect(() => {
        if (!isMini) return;
        // Start at the bottom right, above the tab bar
        const start = { x: win.width - mini.w - EDGE, y: win.height - mini.h - insets.bottom - 90 };
        posRef.current = start;
        pos.setValue(start);
    }, [isMini, isVideoCall]);
    const pan = useRef(PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        // A finger always wobbles a little: only a clear move (over 12px) is a drag, so a tap
        // still reaches the buttons and opens the call
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) + Math.abs(g.dy) > 12,
        onPanResponderGrant: () => {
            pos.setOffset(posRef.current);
            pos.setValue({ x: 0, y: 0 });
        },
        onPanResponderMove: Animated.event([null, { dx: pos.x, dy: pos.y }], { useNativeDriver: false }),
        onPanResponderRelease: (_e, g) => {
            pos.flattenOffset();
            // Barely moved: that was a tap, not a drag, so open the call
            if (Math.abs(g.dx) + Math.abs(g.dy) < 18) {
                settleRef.current(posRef.current.x, posRef.current.y);
                expandRef.current();
                return;
            }
            settleRef.current(posRef.current.x + g.dx, posRef.current.y + g.dy);
        },
        onPanResponderTerminate: (_e, g) => {
            pos.flattenOffset();
            settleRef.current(posRef.current.x + g.dx, posRef.current.y + g.dy);
        },
    })).current;
    const settleRef = useRef(settle);
    settleRef.current = settle;
    const expandRef = useRef(() => setCallView('full'));
    expandRef.current = () => setCallView('full');

    const statusText = callStatus === 'ended'
        ? 'Call Ended'
        : linkState === 'lost'
        ? 'Connection lost'
        : linkState === 'reconnecting'
        ? 'Reconnecting…'
        : callStatus === 'connected'
        ? formatDuration(callDuration)
        : null;

    const apiOrigin = (API_URL.match(/^https?:\/\/[^/]+/) || [API_URL])[0];
    const roomUrl = roomToken
        ? `${API_URL}/calls/room/${encodeURIComponent(callId)}?type=${callType}&token=${encodeURIComponent(roomToken)}`
        : null;

    // One window for both looks; the call page inside it is never reloaded by switching
    const frameStyle = showMini
        ? [styles.miniFrame, { width: mini.w, height: mini.h, borderRadius: isVideoCall ? 16 : 32, transform: pos.getTranslateTransform() }]
        : styles.fullFrame;
    const pageStyle = isVideoCall ? styles.videoWebView : styles.hiddenWebView;

    return (
        <Animated.View style={frameStyle} {...(showMini ? pan.panHandlers : {})}>
            {!showMini && !inPip && <StatusBar barStyle="light-content" />}

            {/* Live WebRTC Stream (hidden for voice, full window for video) */}
            {callId && roomUrl && mediaReady ? (
                <WebView
                    ref={webViewRef}
                    source={{ uri: roomUrl }}
                    // The WebView sits inside its own wrapper view, which otherwise takes up layout space
                    // and pushes the call UI down; both must be taken out of the layout.
                    containerStyle={pageStyle}
                    style={pageStyle}
                    pointerEvents={isVideoCall && !isMini && !inPip ? 'auto' : 'none'}
                    allowsInlineMediaPlayback={true}
                    mediaPlaybackRequiresUserAction={false}
                    mediaCapturePermissionGrantType="grant"
                    javaScriptEnabled={true}
                    domStorageEnabled={true}
                    // Only our own server's pages may load inside the call view
                    originWhitelist={[apiOrigin]}
                    setSupportMultipleWindows={false}
                    userAgent="Mozilla/5.0 (Linux; Android 10; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/100.0.0.0 Mobile Safari/537.36"
                    onLoadEnd={sendLayout}
                    onMessage={onPageMessage}
                />
            ) : null}

            {inPip ? null : isMini ? (
                isVideoCall ? (
                    /* Floating video: the other person's picture; tap to open, red button to end */
                    <View style={StyleSheet.absoluteFill}>
                        <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={0.9} onPress={() => setCallView('full')}
                            accessibilityRole="button" accessibilityLabel={`Call with ${otherUserName}. Tap to open`}>
                            {(remoteVideoOff || callStatus !== 'connected') && (
                                <View style={styles.miniVideoPlaceholder}>
                                    <Image source={otherUserAvatar ? { uri: otherUserAvatar } : PLACEHOLDER_AVATARS.vendor} style={styles.miniAvatar} />
                                    <Text style={styles.miniStatus} numberOfLines={1}>{statusText ?? 'Calling…'}</Text>
                                </View>
                            )}
                        </TouchableOpacity>
                        {/* Open full screen */}
                        <TouchableOpacity style={styles.miniExpand} onPress={() => setCallView('full')} accessibilityRole="button"
                            accessibilityLabel="Open the call full screen" hitSlop={8}>
                            <Ionicons name="expand" size={15} color="#FFFFFF" />
                        </TouchableOpacity>
                        <View style={styles.miniVideoBar} pointerEvents="box-none">
                            <TouchableOpacity style={[styles.miniVideoBtn, isMuted && styles.miniVideoBtnOn]} onPress={handleToggleMute}
                                accessibilityRole="button" accessibilityLabel={isMuted ? 'Unmute' : 'Mute'} hitSlop={6}>
                                <Ionicons name={isMuted ? 'mic-off' : 'mic'} size={16} color={isMuted ? '#EF4444' : '#FFFFFF'} />
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.miniEndSmall} onPress={() => finish(true)} accessibilityRole="button" accessibilityLabel="End call" hitSlop={8}>
                                <Ionicons name="call" size={18} color="#FFFFFF" style={{ transform: [{ rotate: '135deg' }] }} />
                            </TouchableOpacity>
                        </View>
                    </View>
                ) : (
                    /* Floating voice call bar */
                    <View style={styles.miniVoice}>
                        <TouchableOpacity style={styles.miniVoiceInfo} activeOpacity={0.8} onPress={() => setCallView('full')}
                            accessibilityRole="button" accessibilityLabel={`Call with ${otherUserName}. Tap to open`}>
                            <Image source={otherUserAvatar ? { uri: otherUserAvatar } : PLACEHOLDER_AVATARS.vendor} style={styles.miniVoiceAvatar} />
                            <View style={{ flex: 1 }}>
                                <Text style={styles.miniVoiceName} numberOfLines={1}>{otherUserName}</Text>
                                <Text style={styles.miniVoiceStatus} numberOfLines={1}>{statusText ?? 'Calling…'}</Text>
                            </View>
                        </TouchableOpacity>
                        <TouchableOpacity style={[styles.miniRound, isMuted && styles.miniRoundOn]} onPress={handleToggleMute}
                            accessibilityLabel={isMuted ? 'Unmute' : 'Mute'}>
                            <Ionicons name={isMuted ? 'mic-off' : 'mic'} size={18} color={isMuted ? '#EF4444' : '#FFFFFF'} />
                        </TouchableOpacity>
                        <TouchableOpacity style={[styles.miniRound, styles.miniEnd]} onPress={() => finish(true)} accessibilityLabel="End call">
                            <Ionicons name="call" size={18} color="#FFFFFF" style={{ transform: [{ rotate: '135deg' }] }} />
                        </TouchableOpacity>
                    </View>
                )
            ) : (
                <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]} pointerEvents="box-none">
                    {/* Top Bar */}
                    <View style={[styles.topBar, isVideoCall && styles.topBarOverVideo]}>
                        <TouchableOpacity
                            style={styles.minimizeBtn}
                            onPress={() => setCallView('mini')}
                            activeOpacity={0.7}
                            accessibilityLabel="Minimise call"
                        >
                            <Ionicons name="chevron-down" size={20} color="#FFFFFF" />
                            <Text style={styles.backBtnText}>Minimise</Text>
                        </TouchableOpacity>

                        <View style={styles.encryptionHeader}>
                            <Ionicons name="lock-closed" size={12} color="#B28A45" />
                            <Text style={styles.encryptionText}>End-to-End Encrypted</Text>
                        </View>

                        {isVideoCall ? (
                            <View style={{ flexDirection: 'row', gap: 8 }}>
                                {pipAllowed ? (
                                    <TouchableOpacity style={styles.swapBtn} onPress={() => callAudio.enterPip()} activeOpacity={0.7}
                                        accessibilityLabel="Float the call over other apps">
                                        <Ionicons name="albums-outline" size={20} color="#FFFFFF" />
                                    </TouchableOpacity>
                                ) : null}
                                <TouchableOpacity style={styles.swapBtn} onPress={handleSwapView} activeOpacity={0.7}
                                    accessibilityLabel="Switch between your picture and theirs">
                                    <Ionicons name="swap-horizontal" size={20} color="#FFFFFF" />
                                </TouchableOpacity>
                            </View>
                        ) : (
                            <View style={{ width: 40 }} />
                        )}
                    </View>

                    {/* Main Content Area */}
                    {isVideoCall ? (
                        /* Video: the picture fills the screen behind; this stage only holds the name and
                           keeps the control bar at the bottom. Touches pass through to the video. */
                        <View style={styles.videoStage} pointerEvents="box-none">
                            <View style={styles.videoOverlayHeader} pointerEvents="none">
                                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
                                    <Text style={styles.videoName} numberOfLines={1}>{otherUserName}</Text>
                                    <VerificationBadgeInline isVerified={isVerified} isAdmin={isAdmin} size={18} />
                                </View>
                                <Text style={styles.videoStatus}>
                                    {statusText ?? 'Connecting…'}
                                </Text>
                            </View>
                        </View>
                    ) : (
                        /* Voice Call View */
                        <View style={styles.voiceContainer}>
                            <View style={styles.userInfoSection}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
                                    <Text style={styles.userName}>{otherUserName}</Text>
                                    <VerificationBadgeInline isVerified={isVerified} isAdmin={isAdmin} size={22} />
                                </View>
                                <Text style={styles.callStateText}>
                                    {statusText ?? 'Ringing…'}
                                </Text>
                            </View>

                            <View style={styles.avatarSection}>
                                {callStatus === 'ringing' && (
                                    <Animated.View style={[styles.pulsingRing, { transform: [{ scale: pulseAnim }] }]} />
                                )}
                                <View style={{ position: 'relative' }}>
                                    <Image
                                        source={otherUserAvatar ? { uri: otherUserAvatar } : PLACEHOLDER_AVATARS.vendor}
                                        style={styles.avatarLarge}
                                    />
                                    <AvatarVerificationBadge isVerified={isVerified} isAdmin={isAdmin} size={28} />
                                </View>
                            </View>

                            {callStatus === 'connected' && (
                                <View style={styles.waveformContainer}>
                                    <Animated.View style={[styles.waveBar, { height: wave1 }]} />
                                    <Animated.View style={[styles.waveBar, { height: wave2 }]} />
                                    <Animated.View style={[styles.waveBar, { height: wave3 }]} />
                                    <Animated.View style={[styles.waveBar, { height: wave4 }]} />
                                    <Animated.View style={[styles.waveBar, { height: wave5 }]} />
                                </View>
                            )}
                        </View>
                    )}

                    {/* Bottom Floating Control Dock */}
                    <View style={styles.controlDockContainer} onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)}>
                        <View style={styles.controlDock}>
                            <TouchableOpacity
                                style={[styles.controlBtn, isMuted && styles.controlBtnActive]}
                                onPress={handleToggleMute}
                                activeOpacity={0.7}
                                accessibilityLabel={isMuted ? 'Unmute' : 'Mute'}
                            >
                                <Ionicons name={isMuted ? 'mic-off' : 'mic'} size={22} color={isMuted ? '#EF4444' : '#FFFFFF'} />
                                <Text style={styles.controlLabel}>{isMuted ? 'Muted' : 'Mute'}</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={[styles.controlBtn, isVideoCall && !isVideoEnabled && styles.controlBtnActive]}
                                onPress={handleToggleVideo}
                                activeOpacity={0.7}
                                accessibilityLabel={!isVideoCall ? 'Switch to video' : isVideoEnabled ? 'Turn camera off' : 'Turn camera on'}
                            >
                                <Ionicons
                                    name={isVideoCall && isVideoEnabled ? 'videocam' : 'videocam-off'}
                                    size={22}
                                    color={isVideoCall && isVideoEnabled ? '#10B981' : '#FFFFFF'}
                                />
                                <Text style={styles.controlLabel}>{!isVideoCall ? 'Video' : isVideoEnabled ? 'Camera' : 'Cam off'}</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={[styles.controlBtn, isSpeaker && styles.controlBtnActive]}
                                onPress={toggleSpeaker}
                                activeOpacity={0.7}
                                accessibilityLabel={isSpeaker ? 'Speaker on' : 'Speaker off'}
                            >
                                <Ionicons name={isSpeaker ? 'volume-high' : 'volume-medium-outline'} size={22} color={isSpeaker ? '#B28A45' : '#FFFFFF'} />
                                <Text style={styles.controlLabel}>Speaker</Text>
                            </TouchableOpacity>

                            {isVideoCall && (
                                <TouchableOpacity
                                    style={[styles.controlBtn, !isVideoEnabled && { opacity: 0.4 }]}
                                    onPress={handleFlipCamera}
                                    disabled={!isVideoEnabled}
                                    activeOpacity={0.7}
                                    accessibilityLabel={isFrontCamera ? 'Use back camera' : 'Use front camera'}
                                >
                                    <Ionicons name="camera-reverse-outline" size={22} color="#FFFFFF" />
                                    <Text style={styles.controlLabel}>{isFrontCamera ? 'Flip' : 'Front'}</Text>
                                </TouchableOpacity>
                            )}

                            <TouchableOpacity style={styles.controlBtn} onPress={handleOpenChat} activeOpacity={0.7} accessibilityLabel="Open chat">
                                <Ionicons name="chatbubble-outline" size={22} color="#FFFFFF" />
                                <Text style={styles.controlLabel}>Chat</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={[styles.controlBtn, styles.endCallBtn]}
                                onPress={() => finish(true)}
                                activeOpacity={0.8}
                                accessibilityLabel="End call"
                            >
                                <Ionicons name="call" size={26} color="#FFFFFF" style={{ transform: [{ rotate: '135deg' }] }} />
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            )}
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    // Full screen: above every screen and the tab bar
    fullFrame: {
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: '#0A0C10',
        zIndex: 1000,
        elevation: 1000,
    },
    // Floating window (moved by transform)
    miniFrame: {
        position: 'absolute',
        left: 0,
        top: 0,
        overflow: 'hidden',
        backgroundColor: '#14171F',
        borderWidth: 1.5,
        borderColor: '#B28A45',
        zIndex: 1000,
        elevation: 12,
        shadowColor: '#000',
        shadowOpacity: 0.35,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
    },
    container: {
        flex: 1,
    },
    videoWebView: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 1,
        backgroundColor: '#0D0E12',
    },
    // Voice calls: the call page sits full-size behind the call UI. A 1x1 or invisible view
    // can be paused by Android, which silences the call.
    hiddenWebView: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        opacity: 0.02,
        zIndex: -1,
    },
    videoStage: {
        flex: 1,
        zIndex: 5,
    },
    videoOverlayHeader: {
        alignSelf: 'center',
        alignItems: 'center',
        marginTop: 8,
        maxWidth: '80%',
        backgroundColor: 'rgba(10, 12, 16, 0.45)',
        borderRadius: 16,
        paddingVertical: 6,
        paddingHorizontal: 14,
    },
    topBarOverVideo: {
        paddingBottom: 6,
    },
    topBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingTop: Platform.OS === 'android' ? 20 : 10,
        minHeight: 60,
        zIndex: 10,
    },
    minimizeBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        minHeight: 36,
        borderRadius: 18,
        backgroundColor: 'rgba(255,255,255,0.15)',
        gap: 4,
    },
    backBtnText: {
        color: '#FFFFFF',
        fontSize: 13,
        fontWeight: '700',
    },
    encryptionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: 'rgba(178, 138, 69, 0.15)',
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 16,
    },
    encryptionText: {
        color: '#B28A45',
        fontSize: 11,
        fontWeight: '600',
    },
    voiceContainer: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'space-around',
        paddingVertical: 40,
    },
    userInfoSection: {
        alignItems: 'center',
    },
    userName: {
        color: '#FFFFFF',
        fontSize: 28,
        fontWeight: 'bold',
        marginBottom: 8,
        textAlign: 'center',
    },
    callStateText: {
        color: '#A0AEC0',
        fontSize: 16,
        fontWeight: '500',
    },
    avatarSection: {
        width: 180,
        height: 180,
        justifyContent: 'center',
        alignItems: 'center',
        marginVertical: 20,
    },
    pulsingRing: {
        position: 'absolute',
        width: 200,
        height: 200,
        borderRadius: 100,
        borderWidth: 2,
        borderColor: '#B28A45',
        opacity: 0.5,
    },
    avatarLarge: {
        width: 160,
        height: 160,
        borderRadius: 80,
        borderWidth: 3,
        borderColor: '#B28A45',
        backgroundColor: '#1E232A',
    },
    waveformContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        height: 60,
    },
    waveBar: {
        width: 6,
        borderRadius: 3,
        backgroundColor: '#B28A45',
    },
    videoName: {
        color: '#FFFFFF',
        fontSize: 22,
        fontWeight: 'bold',
    },
    videoStatus: {
        color: '#9CA3AF',
        fontSize: 14,
        marginTop: 4,
    },
    // Floating Dock
    controlDockContainer: {
        paddingHorizontal: 16,
        paddingBottom: Platform.OS === 'ios' ? 24 : 20,
        zIndex: 10,
    },
    controlDock: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-around',
        backgroundColor: 'rgba(25, 30, 40, 0.9)',
        borderRadius: 36,
        paddingVertical: 12,
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
    },
    controlBtn: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 52,
        height: 52,
        borderRadius: 26,
        backgroundColor: 'rgba(255, 255, 255, 0.08)',
    },
    controlBtnActive: {
        backgroundColor: 'rgba(255, 255, 255, 0.25)',
    },
    controlLabel: {
        color: '#9CA3AF',
        fontSize: 9,
        fontWeight: '600',
        marginTop: 2,
    },
    endCallBtn: {
        backgroundColor: '#EF4444',
        width: 56,
        height: 56,
        borderRadius: 28,
    },
    swapBtn: {
        width: 40,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.15)',
    },
    miniVideoPlaceholder: {
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#14171F',
        gap: 8,
    },
    miniAvatar: {
        width: 52,
        height: 52,
        borderRadius: 26,
        borderWidth: 2,
        borderColor: '#B28A45',
    },
    miniStatus: {
        color: '#C9CBD3',
        fontSize: 11,
        fontWeight: '600',
        paddingHorizontal: 6,
    },
    miniVideoBar: {
        position: 'absolute',
        left: 6,
        right: 6,
        bottom: 6,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    miniExpand: {
        position: 'absolute',
        top: 6,
        right: 6,
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: 'rgba(0,0,0,0.55)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    miniVideoBtn: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: 'rgba(0,0,0,0.55)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    miniVideoBtnOn: {
        backgroundColor: 'rgba(255,255,255,0.9)',
    },
    miniEndSmall: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: '#EF4444',
        alignItems: 'center',
        justifyContent: 'center',
    },
    miniVoice: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 8,
        paddingRight: 8,
        gap: 8,
    },
    miniVoiceInfo: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 48,
    },
    miniVoiceAvatar: {
        width: 40,
        height: 40,
        borderRadius: 20,
        borderWidth: 1.5,
        borderColor: '#B28A45',
    },
    miniVoiceName: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: '700',
    },
    miniVoiceStatus: {
        color: '#A0AEC0',
        fontSize: 12,
        marginTop: 1,
    },
    miniRound: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.1)',
    },
    miniRoundOn: {
        backgroundColor: 'rgba(255,255,255,0.25)',
    },
    miniEnd: {
        backgroundColor: '#EF4444',
    },
});
