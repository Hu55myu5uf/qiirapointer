import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ActivityIndicator, Vibration } from 'react-native';
import { KeyboardAvoidingView } from '../components/Keyboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { eventAPI } from '../services/api';

type Result = { ok: boolean; title: string; detail?: string };

/**
 * Door scanner for organisers and their staff: point at a ticket's QR code. Green = welcome in,
 * red = refused (already used, cancelled, another event or not a real ticket).
 */
export default function ScanTicketScreen({ route }: any) {
    const eventId: string = route?.params?.eventId;
    const insets = useSafeAreaInsets();
    const [permission, requestPermission] = useCameraPermissions();
    const [result, setResult] = useState<Result | null>(null);
    const [checking, setChecking] = useState(false);
    const [code, setCode] = useState('');
    const [count, setCount] = useState(0);
    const lastScan = useRef<{ data: string; at: number } | null>(null);

    const check = async (body: { qr?: string; code?: string }) => {
        setChecking(true);
        try {
            const res = await eventAPI.checkin(eventId, body);
            const d = res.data;
            setResult({ ok: true, title: `Welcome, ${d.holderName}`, detail: `${d.ticketName}${d.groupSize ? ` · admits ${d.groupSize}` : ''}` });
            setCount(c => c + 1);
            Vibration.vibrate(60);
        } catch (e: any) {
            const d = e?.response?.data || {};
            const when = d.checkedInAt ? ` at ${new Date(d.checkedInAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
            setResult({
                ok: false,
                title: d.alreadyCheckedIn ? 'Already checked in' : d.error || 'Could not check this ticket',
                detail: d.alreadyCheckedIn ? `${d.holderName || ''} came in${when}.` : undefined,
            });
            Vibration.vibrate([0, 120, 80, 120]);
        } finally {
            setChecking(false);
        }
    };

    const onScan = ({ data }: { data: string }) => {
        if (checking || result) return;
        // The camera reports the same code many times a second
        const now = Date.now();
        if (lastScan.current && lastScan.current.data === data && now - lastScan.current.at < 4000) return;
        lastScan.current = { data, at: now };
        check({ qr: data });
    };

    if (!permission) return <View style={styles.center}><ActivityIndicator color="#fff" /></View>;
    if (!permission.granted) {
        return (
            <View style={styles.center}>
                <Ionicons name="camera-outline" size={44} color="#fff" />
                <Text style={styles.text}>Pointer needs the camera to scan tickets.</Text>
                <TouchableOpacity style={styles.btn} onPress={requestPermission}><Text style={styles.btnText}>Allow camera</Text></TouchableOpacity>
            </View>
        );
    }

    return (
        <KeyboardAvoidingView style={{ flex: 1 }}>
            <View style={styles.root}>
                <CameraView
                    style={StyleSheet.absoluteFill}
                    facing="back"
                    barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                    onBarcodeScanned={result ? undefined : onScan}
                />
                <View style={styles.frame} pointerEvents="none" />
                <View style={[styles.topInfo, { top: insets.top + 8 }]} pointerEvents="none">
                    <Text style={styles.text}>{count} checked in on this phone</Text>
                </View>

                <View style={[styles.bottom, { paddingBottom: insets.bottom + 12 }]}>
                    {result ? (
                        <TouchableOpacity style={[styles.result, { backgroundColor: result.ok ? '#0F9D58' : '#D93025' }]} onPress={() => setResult(null)} accessibilityRole="button" accessibilityLiveRegion="assertive">
                            <Ionicons name={result.ok ? 'checkmark-circle' : 'close-circle'} size={44} color="#fff" />
                            <View style={{ flex: 1 }}>
                                <Text style={styles.resultTitle}>{result.title}</Text>
                                {result.detail ? <Text style={styles.resultDetail}>{result.detail}</Text> : null}
                                <Text style={styles.resultHint}>Tap to scan the next ticket</Text>
                            </View>
                        </TouchableOpacity>
                    ) : (
                        <View style={styles.manual}>
                            <TextInput
                                style={styles.input}
                                value={code}
                                onChangeText={t => setCode(t.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8))}
                                placeholder="Or type the 8-letter code"
                                placeholderTextColor="rgba(255,255,255,0.6)"
                                autoCapitalize="characters"
                            />
                            <TouchableOpacity style={[styles.btn, code.length !== 8 && { opacity: 0.5 }]} disabled={code.length !== 8 || checking} onPress={() => { check({ code }); setCode(''); }}>
                                {checking ? <ActivityIndicator color="#000" /> : <Text style={styles.btnText}>Check</Text>}
                            </TouchableOpacity>
                        </View>
                    )}
                </View>
            </View>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: '#000' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#000', padding: 24 },
    text: { color: '#fff', fontSize: 14, fontWeight: '600', textAlign: 'center' },
    frame: { position: 'absolute', alignSelf: 'center', top: '22%', width: 250, height: 250, borderRadius: 24, borderWidth: 3, borderColor: 'rgba(255,255,255,0.85)' },
    topInfo: { position: 'absolute', alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.5)' },
    bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16 },
    result: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 18 },
    resultTitle: { color: '#fff', fontSize: 18, fontWeight: '900' },
    resultDetail: { color: '#fff', fontSize: 14, marginTop: 2 },
    resultHint: { color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 6 },
    manual: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.6)' },
    input: { flex: 1, minHeight: 46, borderRadius: 12, paddingHorizontal: 12, color: '#fff', fontSize: 16, fontWeight: '800', letterSpacing: 2, backgroundColor: 'rgba(255,255,255,0.15)' },
    btn: { minHeight: 46, paddingHorizontal: 18, borderRadius: 12, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
    btnText: { color: '#000', fontWeight: '900', fontSize: 15 },
});
