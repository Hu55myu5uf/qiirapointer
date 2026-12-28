import React, { useState, useEffect, useRef } from 'react';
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
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
// Cached, downscaled images (expo-image) with the same props as React Native Image
import { Image } from '../components/CachedImage';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { WebView } from 'react-native-webview';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { callAudio } from '../utils/callAudio';
import { useCallStore } from '../store/callStore';
import { useAuthStore } from '../store/authStore';
import { useTheme } from '../context/ThemeContext';
import { PLACEHOLDER_AVATARS } from '../assets';
import { callAPI, authAPI, vendorAPI, API_URL } from '../services/api';
import { subscribeToCall } from '../services/realtime';
import { VerificationBadgeInline, AvatarVerificationBadge } from '../components/VerificationBadge';
import { openChat } from '../navigation/openChat';


export default function CallScreen({ route, navigation }: any) {
    const { colors } = useTheme();
    const { user: authUser } = useAuthStore();

    const {
        callId,
        callType: initialCallType = 'voice',
        otherUserId,
        otherUserName = 'User',
        otherUserAvatar,
        isVerified: initialIsVerified = false,
        isAdmin: initialIsAdmin = false,
    } = route.params || {};

    const [isVerified, setIsVerified] = useState(Boolean(initialIsVerified));
    const [isAdmin, setIsAdmin] = useState(Boolean(initialIsAdmin));
    const webViewRef = useRef<any>(null);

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

    const {
        currentCall,
        isMuted,
        isSpeaker,
        isVideoEnabled,
        isFrontCamera,
        callDuration,
        toggleMute,
        toggleSpeaker,
        toggleVideo,
        toggleCamera,
        incrementDuration,
        endCurrentCall,
        setCurrentCall,
    } = useCallStore();

    const [callStatus, setCallStatus] = useState<'ringing' | 'connected' | 'ended'>(
        currentCall?.status === 'connected' ? 'connected' : 'ringing'
    );
    const [callType, setCallType] = useState<'voice' | 'video'>(initialCallType);
    // The media link itself (separate from the call being answered): shows "Reconnecting…"
    const [linkState, setLinkState] = useState<'ok' | 'reconnecting' | 'lost'>('ok');
    const insets = useSafeAreaInsets();
    const [dockHeight, setDockHeight] = useState(96);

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
                Animated.timing(pulseAnim, {
                    toValue: 1.15,
                    duration: 1000,
                    useNativeDriver: true,
                }),
                Animated.timing(pulseAnim, {
                    toValue: 1,
                    duration: 1000,
                    useNativeDriver: true,
                }),
            ])
        );
        pulse.start();
        return () => pulse.stop();
    }, []);

    // Audio Equalizer wave animations
    useEffect(() => {
        if (callStatus === 'connected' && !isMuted) {
            const createWaveAnim = (animVal: Animated.Value, minH: number, maxH: number, duration: number) => {
                return Animated.loop(
                    Animated.sequence([
                        Animated.timing(animVal, { toValue: maxH, duration, useNativeDriver: false }),
                        Animated.timing(animVal, { toValue: minH, duration, useNativeDriver: false }),
                    ])
                );
            };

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
    }, [callStatus, isMuted]);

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

    // Duration timer interval
    useEffect(() => {
        let timer: any = null;
        if (callStatus === 'connected') {
            timer = setInterval(() => {
                incrementDuration();
            }, 1000);
        }
        return () => {
            if (timer) clearInterval(timer);
        };
    }, [callStatus]);

    // Live call status (answered / ended by the other person). The end of a call is handled exactly
    // once — the old polling scheduled a "go back" on every tick and could leave several screens.
    const endedRef = useRef(false);
    useEffect(() => {
        if (!callId) return;

        const handle = (call: any) => {
            if (!call || endedRef.current) return;
            if (call.status === 'connected') {
                setCallStatus(prev => (prev === 'connected' ? prev : 'connected'));
                setCurrentCall(call);
            } else if (call.status === 'rejected' || call.status === 'ended' || call.status === 'missed') {
                endedRef.current = true;
                setCallStatus('ended');
                setTimeout(() => {
                    endCurrentCall();
                    if (navigation.canGoBack()) navigation.goBack();
                }, 1500);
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

    const handleToggleMute = () => {
        toggleMute();
        webViewRef.current?.postMessage(JSON.stringify({ action: 'TOGGLE_MUTE' }));
    };

    const handleToggleVideo = () => {
        if (callType === 'voice') {
            setCallType('video');
            if (!isVideoEnabled) toggleVideo();
            if (!isSpeaker) toggleSpeaker();
        } else {
            toggleVideo();
            webViewRef.current?.postMessage(JSON.stringify({ action: 'TOGGLE_VIDEO' }));
        }
    };

    const handleFlipCamera = () => {
        toggleCamera();
        webViewRef.current?.postMessage(JSON.stringify({ action: 'SWITCH_CAMERA' }));
    };

    const handleEndCall = async () => {
        try {
            webViewRef.current?.postMessage(JSON.stringify({ action: 'END_CALL' }));
        } catch (_) {}
        setCallStatus('ended');
        await endCurrentCall();
        setTimeout(() => {
            navigation.goBack();
        }, 500);
    };

    // Format duration to mm:ss
    const formatDuration = (seconds: number) => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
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
        webViewRef.current?.postMessage(JSON.stringify({ action: 'LAYOUT', bottom: Math.round(dockHeight + insets.bottom + 12), top: Math.round(insets.top + 130) }));
    };
    useEffect(() => { sendLayout(); }, [dockHeight, insets.bottom]);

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

    return (
        <SafeAreaView style={styles.container}>
            <StatusBar barStyle="light-content" />

            {/* Live WebRTC Stream (Hidden for voice, full screen for video) */}
            {callId && roomUrl && mediaReady ? (
                <WebView
                    ref={webViewRef}
                    source={{ uri: roomUrl }}
                    // The WebView sits inside its own wrapper view, which otherwise takes up layout space
                    // and pushes the call UI down; both must be taken out of the layout.
                    containerStyle={callType === 'video' && isVideoEnabled ? styles.videoWebView : styles.hiddenWebView}
                    style={callType === 'video' && isVideoEnabled ? styles.videoWebView : styles.hiddenWebView}
                    pointerEvents={callType === 'video' && isVideoEnabled ? 'auto' : 'none'}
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
                    onMessage={(event) => {
                        try {
                            const data = JSON.parse(event.nativeEvent.data);
                            if (data.type === 'PEER_CONNECTED' || data.type === 'REMOTE_CONNECTED') {
                                setLinkState('ok');
                                if (callStatus !== 'connected') {
                                    setCallStatus('connected');
                                }
                            } else if (data.type === 'RECONNECTING') {
                                setLinkState('reconnecting');
                            } else if (data.type === 'CONNECTION_LOST') {
                                setLinkState('lost');
                            }
                        } catch (_) {}
                    }}
                />
            ) : null}

            {/* Top Bar */}
            <View style={[styles.topBar, callType === 'video' && isVideoEnabled && styles.topBarOverVideo]}>
                <TouchableOpacity
                    style={styles.minimizeBtn}
                    onPress={() => navigation.goBack()}
                    activeOpacity={0.7}
                >
                    <Ionicons name="arrow-back" size={20} color="#FFFFFF" />
                    <Text style={styles.backBtnText}>Back</Text>
                </TouchableOpacity>

                <View style={styles.encryptionHeader}>
                    <Ionicons name="lock-closed" size={12} color="#B28A45" />
                    <Text style={styles.encryptionText}>End-to-End Encrypted</Text>
                </View>

                <View style={{ width: 60 }} />
            </View>

            {/* Main Content Area */}
            {callType === 'video' && isVideoEnabled ? (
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
                    {/* User Profile / Status */}
                    <View style={styles.userInfoSection}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
                            <Text style={styles.userName}>{otherUserName}</Text>
                            <VerificationBadgeInline isVerified={isVerified} isAdmin={isAdmin} size={22} />
                        </View>
                        <Text style={styles.callStateText}>
                            {statusText ?? 'Ringing…'}
                        </Text>
                    </View>

                    {/* Animated Avatar */}
                    <View style={styles.avatarSection}>
                        {callStatus === 'ringing' && (
                            <Animated.View
                                style={[
                                    styles.pulsingRing,
                                    {
                                        transform: [{ scale: pulseAnim }],
                                    },
                                ]}
                            />
                        )}
                        <View style={{ position: 'relative' }}>
                            <Image
                                source={otherUserAvatar ? { uri: otherUserAvatar } : PLACEHOLDER_AVATARS.vendor}
                                style={styles.avatarLarge}
                            />
                            <AvatarVerificationBadge isVerified={isVerified} isAdmin={isAdmin} size={28} />
                        </View>
                    </View>

                    {/* Sound Waves Equalizer (Active when talking) */}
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
                    {/* Mute Toggle */}
                    <TouchableOpacity
                        style={[styles.controlBtn, isMuted && styles.controlBtnActive]}
                        onPress={handleToggleMute}
                        activeOpacity={0.7}
                    >
                        <Ionicons
                            name={isMuted ? 'mic-off' : 'mic'}
                            size={22}
                            color={isMuted ? '#EF4444' : '#FFFFFF'}
                        />
                        <Text style={styles.controlLabel}>{isMuted ? 'Muted' : 'Mute'}</Text>
                    </TouchableOpacity>

                    {/* Video Toggle */}
                    <TouchableOpacity
                        style={[styles.controlBtn, !isVideoEnabled && styles.controlBtnActive]}
                        onPress={handleToggleVideo}
                        activeOpacity={0.7}
                    >
                        <Ionicons
                            name={callType === 'video' && isVideoEnabled ? 'videocam' : 'videocam-off'}
                            size={22}
                            color={callType === 'video' && isVideoEnabled ? '#10B981' : '#FFFFFF'}
                        />
                        <Text style={styles.controlLabel}>Video</Text>
                    </TouchableOpacity>

                    {/* Speaker Toggle */}
                    <TouchableOpacity
                        style={[styles.controlBtn, isSpeaker && styles.controlBtnActive]}
                        onPress={toggleSpeaker}
                        activeOpacity={0.7}
                    >
                        <Ionicons
                            name={isSpeaker ? 'volume-high' : 'volume-medium-outline'}
                            size={22}
                            color={isSpeaker ? '#B28A45' : '#FFFFFF'}
                        />
                        <Text style={styles.controlLabel}>Speaker</Text>
                    </TouchableOpacity>

                    {/* Flip Camera (if video) */}
                    {callType === 'video' && (
                        <TouchableOpacity
                            style={styles.controlBtn}
                            onPress={handleFlipCamera}
                            activeOpacity={0.7}
                        >
                            <Ionicons name="camera-reverse-outline" size={22} color="#FFFFFF" />
                            <Text style={styles.controlLabel}>Flip</Text>
                        </TouchableOpacity>
                    )}

                    {/* Chat Shortcut */}
                    <TouchableOpacity
                        style={styles.controlBtn}
                        onPress={() => {
                            openChat(navigation, {
                                otherUserId,
                                otherUserName,
                                otherUserImage: otherUserAvatar,
                            });
                        }}
                        activeOpacity={0.7}
                    >
                        <Ionicons name="chatbubble-outline" size={22} color="#FFFFFF" />
                        <Text style={styles.controlLabel}>Chat</Text>
                    </TouchableOpacity>

                    {/* End Call Button */}
                    <TouchableOpacity
                        style={[styles.controlBtn, styles.endCallBtn]}
                        onPress={handleEndCall}
                        activeOpacity={0.8}
                    >
                        <Ionicons name="call" size={26} color="#FFFFFF" style={{ transform: [{ rotate: '135deg' }] }} />
                    </TouchableOpacity>
                </View>
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#0A0C10',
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
});
