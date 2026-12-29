import { describe, it, expect, beforeEach } from 'vitest';
import { api, bearer, seedUser, fakeDb } from './helpers';
import { __resetCallState } from '../src/routes/call.routes';

beforeEach(() => __resetCallState());

async function startCall(caller = 'alice', receiver = 'bob', callType = 'voice') {
    const res = await api().post('/api/calls/initiate').set('Authorization', bearer(caller)).send({ receiverId: receiver, callType });
    return res.body.call.id as string;
}

async function chatMessages(a: string, b: string) {
    const convId = [a, b].sort().join('_');
    const snap = await fakeDb.collection('conversations').doc(convId).collection('messages').get();
    return { conv: (await fakeDb.collection('conversations').doc(convId).get()).data(), messages: snap.docs.map(d => ({ id: d.id, ...d.data() })) };
}

describe('call page', () => {
    it('renders a call page whose script is valid JavaScript', async () => {
        await seedUser('alice'); await seedUser('bob');
        const callId = await startCall();
        const token = (await api().get(`/api/calls/${callId}/room-token`).set('Authorization', bearer('alice'))).body.roomToken;
        const page = await api().get(`/api/calls/room/${callId}?token=${encodeURIComponent(token)}&type=video`);
        expect(page.status).toBe(200);
        const scripts = [...page.text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
        expect(scripts.length).toBeGreaterThan(0);
        for (const code of scripts) expect(() => new Function(code)).not.toThrow();
        // signals are applied in order, early ICE candidates are kept, and a failed link is restarted
        expect(page.text).toContain('pendingCandidates');
        expect(page.text).toContain('await handleSignal(sig)');
        expect(page.text).toContain('iceRestart: true');
    });
});

describe('call history', () => {
    it('a missed call shows up in the chat and in the receiver\'s history as missed', async () => {
        await seedUser('alice'); await seedUser('bob');
        const callId = await startCall('alice', 'bob', 'video');
        await api().post(`/api/calls/${callId}/end`).set('Authorization', bearer('alice')); // hung up before an answer

        const { conv, messages } = await chatMessages('alice', 'bob');
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({ id: `call_${callId}`, messageType: 'call', text: '🎥 Missed video call' });
        expect(conv!.lastMessage).toBe('🎥 Missed video call');

        const bob = await api().get('/api/calls/history').set('Authorization', bearer('bob'));
        expect(bob.status).toBe(200);
        expect(bob.body.calls[0]).toMatchObject({ direction: 'incoming', missed: true, callType: 'video' });
        expect(bob.body.calls[0].otherUser.id).toBe('alice');

        const alice = await api().get('/api/calls/history').set('Authorization', bearer('alice'));
        expect(alice.body.calls[0]).toMatchObject({ direction: 'outgoing', missed: false });
    });

    it('an answered call is logged once, with its duration', async () => {
        await seedUser('alice'); await seedUser('bob');
        const callId = await startCall();
        await api().post(`/api/calls/${callId}/answer`).set('Authorization', bearer('bob'));
        await fakeDb.collection('calls').doc(callId).set({ answeredAt: new Date(Date.now() - 75_000).toISOString() }, { merge: true });
        await api().post(`/api/calls/${callId}/end`).set('Authorization', bearer('bob'));
        await api().post(`/api/calls/${callId}/end`).set('Authorization', bearer('alice')); // second hang-up: no duplicate

        const { messages } = await chatMessages('alice', 'bob');
        expect(messages).toHaveLength(1);
        expect(messages[0].text).toMatch(/^📞 Voice call · 1:1\d$/);
        expect((messages[0] as any).callData.status).toBe('ended');
    });

    it('a declined call is logged as declined', async () => {
        await seedUser('alice'); await seedUser('bob');
        const callId = await startCall();
        await api().post(`/api/calls/${callId}/reject`).set('Authorization', bearer('bob'));
        const { messages } = await chatMessages('alice', 'bob');
        expect(messages[0].text).toBe('📞 Declined voice call');
    });

    it('history is private: you only ever see your own calls', async () => {
        await seedUser('alice'); await seedUser('bob'); await seedUser('eve');
        const callId = await startCall();
        await api().post(`/api/calls/${callId}/end`).set('Authorization', bearer('alice'));
        const eve = await api().get('/api/calls/history').set('Authorization', bearer('eve'));
        expect(eve.body.calls).toEqual([]);
        expect((await api().get('/api/calls/history')).status).toBe(401);
    });
});

describe('call signalling', () => {
    async function roomToken(callId: string, uid: string) {
        return (await api().get(`/api/calls/${callId}/room-token`).set('Authorization', bearer(uid))).body.roomToken as string;
    }
    const send = (callId: string, token: string, data: any) =>
        api().post(`/api/calls/${callId}/signal`).set('X-Call-Token', token).send({ data });

    it('accepts ready / restart signals and keeps the offer when many candidates queue up', async () => {
        await seedUser('alice'); await seedUser('bob');
        const callId = await startCall();
        const a = await roomToken(callId, 'alice');
        expect((await send(callId, a, { type: 'ready' })).status).toBe(200);
        expect((await send(callId, a, { type: 'offer', sdp: { type: 'offer', sdp: 'v=0' } })).status).toBe(200);
        for (let i = 0; i < 120; i++) await send(callId, a, { type: 'candidate', candidate: { candidate: 'c' + i } });
        expect((await send(callId, a, { type: 'restart' })).status).toBe(200);
        expect((await send(callId, a, { type: 'bogus' })).status).toBe(400);

        await api().post(`/api/calls/${callId}/answer`).set('Authorization', bearer('bob'));
        const b = await roomToken(callId, 'bob');
        const got = (await api().get(`/api/calls/${callId}/signal/bob`).set('X-Call-Token', b)).body.signals as any[];
        expect(got.length).toBeLessThanOrEqual(100);
        expect(got.map(s => s.type)).toContain('offer');
        expect(got[0].type).toBe('ready');
        expect(got[got.length - 1].type).toBe('restart');
    });
});

describe('call controls', () => {
    async function pageFor(callType: 'voice' | 'video') {
        await seedUser('alice'); await seedUser('bob');
        const callId = await startCall('alice', 'bob', callType);
        const token = (await api().get(`/api/calls/${callId}/room-token`).set('Authorization', bearer('alice'))).body.roomToken;
        const page = await api().get(`/api/calls/room/${callId}?token=${encodeURIComponent(token)}&type=${callType}`);
        return { callId, token, script: [...page.text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n') };
    }

    // Runs the call page's script against a small fake browser
    async function runPage(script: string) {
        const listeners: Record<string, Function[]> = {};
        const on = (scope: string) => (type: string, fn: Function) => { (listeners[scope + type] ||= []).push(fn); };
        const el = () => ({ style: {} as any, classList: { toggle() {} }, className: '', textContent: '', srcObject: null, videoWidth: 0, videoHeight: 0,
            play: () => Promise.resolve(), addEventListener() {} });
        const elements: Record<string, any> = {};
        const track = (kind: string) => ({ kind, enabled: true, stopped: false, stop() { this.stopped = true; }, getSettings: () => ({ width: 1280, height: 720 }) });
        const audio = track('audio'), video = track('video');
        const tracks = [audio, video];
        const stream = { getTracks: () => tracks, getAudioTracks: () => tracks.filter(t => t.kind === 'audio'), getVideoTracks: () => tracks.filter(t => t.kind === 'video'),
            removeTrack: (t: any) => tracks.splice(tracks.indexOf(t), 1), addTrack: (t: any) => tracks.push(t) };
        const toNative: any[] = [];
        const signals: any[] = [];
        const opened: any[] = [];
        const win: any = {
            innerWidth: 400, innerHeight: 800, location: { origin: 'https://x' },
            addEventListener: on('window:'),
            ReactNativeWebView: { postMessage: (m: string) => toNative.push(JSON.parse(m)) },
        };
        const doc: any = {
            getElementById: (id: string) => (elements[id] ||= el()),
            addEventListener: on('document:'),
            body: { classList: { toggle() {} } },
        };
        const nav = { mediaDevices: { getUserMedia: async (c: any) => {
            if (!c.audio) { const v = track('video'); opened.push(c.video.facingMode); return { getVideoTracks: () => [v] }; }
            return stream;
        } } };
        class PC {
            connectionState = 'new'; signalingState = 'stable'; remoteDescription = null;
            addTrack() {} getSenders() { return [{ track: video, replaceTrack: () => Promise.resolve(), getParameters: () => ({ encodings: [{}] }), setParameters: () => Promise.resolve() }]; }
            getTransceivers() { return []; }
            createOffer() { return Promise.resolve({ type: 'offer', sdp: 'x' }); } setLocalDescription() { return Promise.resolve(); } close() {}
        }
        const fetchStub = async (url: string, opts: any) => {
            if (opts?.method === 'POST') signals.push(JSON.parse(opts.body).data);
            return { status: 404, json: async () => ({}) };
        };
        const fn = new Function('window', 'document', 'navigator', 'fetch', 'RTCPeerConnection', 'RTCSessionDescription', 'RTCIceCandidate', 'MediaStream', 'requestAnimationFrame',
            script + '\nreturn window.onload;');
        const onload = fn(win, doc, nav, fetchStub, PC, Object, Object, Object, () => {});
        win.onload = onload;
        await onload();
        // Android delivers app messages to "document" with a non-bubbling event
        const sendAndroid = async (msg: any) => {
            const ev = { data: JSON.stringify(msg) };
            for (const f of listeners['document:message'] || []) f(ev);
            await new Promise(r => setTimeout(r, 10));
        };
        const sendIos = async (msg: any) => {
            const ev = { data: JSON.stringify(msg) };
            for (const f of listeners['window:message'] || []) f(ev);
            await new Promise(r => setTimeout(r, 10));
        };
        const sendBoth = async (msg: any) => {
            const ev = { data: JSON.stringify(msg) };
            for (const f of [...(listeners['document:message'] || []), ...(listeners['window:message'] || [])]) f(ev);
            await new Promise(r => setTimeout(r, 10));
        };
        return { audio, video, tracks, toNative, signals, opened, sendAndroid, sendIos, sendBoth };
    }

    it('buttons reach the call on Android and iOS: mute, camera off, flip camera', async () => {
        const { script } = await pageFor('video');
        const p = await runPage(script);

        await p.sendAndroid({ action: 'SET_MUTE', muted: true });
        expect(p.audio.enabled).toBe(false);
        await p.sendIos({ action: 'SET_MUTE', muted: false });
        expect(p.audio.enabled).toBe(true);

        // older app versions send toggles
        await p.sendAndroid({ action: 'TOGGLE_MUTE' });
        expect(p.audio.enabled).toBe(false);

        await p.sendAndroid({ action: 'SET_VIDEO', on: false });
        expect(p.video.enabled).toBe(false);
        expect(p.signals).toContainEqual({ type: 'media', videoOff: true }); // the other person is told

        await p.sendAndroid({ action: 'SET_CAMERA', facing: 'environment' });
        expect(p.video.stopped).toBe(true);
        expect(p.opened[0]).toEqual({ exact: 'environment' });
        const newVideo = p.tracks.find(t => t.kind === 'video')!;
        expect(newVideo).not.toBe(p.video);
        expect(newVideo.enabled).toBe(false); // camera stays off after flipping

        const last = p.toNative.filter(m => m.type === 'MEDIA_STATE').pop();
        expect(last).toMatchObject({ muted: true, videoOff: true, facing: 'environment' });
    });

    it('a message is handled once even if it reaches both document and window', async () => {
        const { script } = await pageFor('voice');
        const p = await runPage(script);
        await p.sendBoth({ action: 'TOGGLE_MUTE' });
        expect(p.audio.enabled).toBe(false); // toggled once, not twice
    });

    it('either person can turn a voice call into a video call; others cannot', async () => {
        await seedUser('alice'); await seedUser('bob'); await seedUser('eve');
        const callId = await startCall('alice', 'bob', 'voice');
        await api().post(`/api/calls/${callId}/answer`).set('Authorization', bearer('bob'));
        expect((await api().post(`/api/calls/${callId}/video`).set('Authorization', bearer('eve'))).status).toBe(404);
        const res = await api().post(`/api/calls/${callId}/video`).set('Authorization', bearer('bob'));
        expect(res.status).toBe(200);
        const status = await api().get(`/api/calls/${callId}/status`).set('Authorization', bearer('alice'));
        expect(status.body.call.callType).toBe('video');
    });

    it('accepts the camera on/off signal', async () => {
        const { callId, token } = await pageFor('video');
        const res = await api().post(`/api/calls/${callId}/signal`).set('X-Call-Token', token).send({ data: { type: 'media', videoOff: true } });
        expect(res.status).toBe(200);
    });
});
