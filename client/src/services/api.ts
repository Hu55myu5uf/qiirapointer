import axios from 'axios';
import Constants from 'expo-constants';
import { auth } from '../config/firebase';
import { useAuthStore } from '../store/authStore';
import { emitConsentRequired } from '../utils/consentEvents';
import { showSignInPrompt } from '../store/alertStore';

// ============================================================
// PRODUCTION API URL — Connected to live Render backend
// ============================================================
const PRODUCTION_API_URL = 'https://qiirapointer.onrender.com/api';

// Auto-detect server IP from Expo packager connection
const getApiUrl = () => {
    // Explicit override (e.g. client/.env: EXPO_PUBLIC_API_URL=https://qiirapointer.onrender.com/api)
    // lets a development build on a phone talk to the live server instead of a local one.
    const override = process.env.EXPO_PUBLIC_API_URL;
    if (override && /^https?:\/\//.test(override)) {
        return override.replace(/\/+$/, '');
    }

    // Production builds always use the cloud API
    if (typeof __DEV__ !== 'undefined' && !__DEV__) {
        return PRODUCTION_API_URL;
    }

    // Development: auto-detect local server
    if (typeof window !== 'undefined' && window.location && window.location.hostname) {
        return `http://${window.location.hostname}:5000/api`;
    }
    const hostUri = Constants.expoConfig?.hostUri 
        || (Constants as any).manifest?.debuggerHost 
        || (Constants as any).manifest2?.extra?.expoGo?.debuggerHost;

    if (hostUri && !hostUri.includes('exp.direct') && !hostUri.includes('ngrok')) {
        const ip = hostUri.split(':')[0];
        return `http://${ip}:5000/api`;
    }
    return 'http://192.168.1.183:5000/api';
};

export const API_URL = getApiUrl();
console.log('📡 API Base URL configured to:', API_URL);

// Create axios instance
const api = axios.create({
    baseURL: API_URL,
    timeout: 30000, // 30 second timeout
    headers: {
        'Content-Type': 'application/json',
    },
});

// Add auth token to requests
api.interceptors.request.use(
    async (config) => {
        const user = auth.currentUser;
        if (user) {
            const token = await user.getIdToken();
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => {
        return Promise.reject(error);
    }
);

// On 401, refresh the Firebase token once and retry (tokens expire hourly; a refresh usually fixes it)
api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const original = error.config;
        // A guest (not signed in) tried an action that needs an account: offer to sign in.
        // Background loads (GET) stay silent.
        if (error.response?.status === 401 && !auth.currentUser && original?.method && original.method.toLowerCase() !== 'get') {
            showSignInPrompt(() => useAuthStore.getState().requestSignIn('Login'));
            return Promise.reject(error);
        }
        // Under-18 without a parent's or guardian's consent tried to chat or call: explain and offer to ask
        if (error.response?.status === 403 && error.response?.data?.code === 'PARENTAL_CONSENT_REQUIRED') {
            emitConsentRequired();
            return Promise.reject(error);
        }
        if (error.response?.status === 401 && original && !original._retriedAuth && auth.currentUser) {
            original._retriedAuth = true;
            try {
                const token = await auth.currentUser.getIdToken(true);
                original.headers = { ...(original.headers || {}), Authorization: `Bearer ${token}` };
                return api(original);
            } catch {
                // fall through to the original error
            }
        }
        return Promise.reject(error);
    }
);

export default api;

// API Helper functions
export const authAPI = {
    register: (data: any) => api.post('/auth/register', data),
    login: (idToken: string) => api.post('/auth/login', { idToken }),
    oauth: (data: { idToken: string; provider: string; role?: string; fullName?: string; email?: string; photoURL?: string; acceptedTerms?: boolean; birthDate?: string }) =>
        api.post('/auth/oauth', data),
    acceptTerms: () => api.post('/auth/accept-terms'),
    getUser: (uid: string) => api.get(`/auth/user/${uid}`),
    updateProfile: (uid: string, data: any) => api.put(`/auth/user/${uid}`, data),
    changePassword: (data: { newPassword: string; currentPassword?: string; uid?: string }) =>
        api.post('/auth/change-password', data),
    deleteAccount: () => api.delete('/auth/delete-account'),
};

export const vendorAPI = {
    getAll: (params?: any) => api.get('/vendors', { params }),
    getById: (id: string) => api.get(`/vendors/${id}`),
    getReviews: (id: string) => api.get(`/vendors/${id}/reviews`),
    getComments: (id: string) => api.get(`/vendors/${id}/comments`),
    // The business's one public answer to a review (sending again edits it)
    replyToReview: (vendorId: string, reviewId: string, text: string) =>
        api.put(`/vendors/${vendorId}/reviews/${encodeURIComponent(reviewId)}/reply`, { text }),
    deleteReviewReply: (vendorId: string, reviewId: string) =>
        api.delete(`/vendors/${vendorId}/reviews/${encodeURIComponent(reviewId)}/reply`),
    addReview: (vendorId: string, data: any) =>
        api.post(`/clients/${data.clientId || data.userId || 'anonymous'}/reviews`, { vendorId, ...data }),
    updateProfile: (id: string, data: any) => api.put(`/vendors/${id}/profile`, data),
    uploadDocuments: (id: string, documentUrls: string[]) =>
        api.post(`/vendors/${id}/documents`, { documentUrls }),
    processPayment: (id: string, paymentData: any) =>
        api.post(`/vendors/${id}/payment`, paymentData),
    // Verified Badge APIs
    getBadgeInfo: () => api.get('/vendors/badge/info'),
    getBadgeStatus: (id: string) => api.get(`/vendors/${id}/badge`),
    // Menu/Document PDFs
    getDocuments: (id: string) => api.get(`/vendors/${id}/documents`),
    addDocument: (id: string, data: { title: string; url: string; fileType?: string; fileSize?: number }) =>
        api.post(`/vendors/${id}/documents`, data),
    removeDocument: (id: string, docId: string) =>
        api.delete(`/vendors/${id}/documents/${docId}`),
    // Location toggle
    updateLocation: (id: string, data: {
        useLiveLocation: boolean;
        liveLatitude?: number;
        liveLongitude?: number;
        // the shop's fixed map pin
        businessLatitude?: number;
        businessLongitude?: number;
    }) =>
        api.put(`/vendors/${id}/location`, data),
    // KYC Verification Submission
    submitVerification: (id: string, data: { documentType: string; documentUrl: string; documentName?: string; documentFileType?: string; notes?: string }) =>
        api.post(`/vendors/${id}/submit-verification`, data),
    // Catalog Management
    getCatalog: (id: string) => api.get(`/vendors/${id}/catalog`),
    addCatalogItem: (id: string, data: { name: string; price: number; category?: string; imageUrl?: string; description?: string; inStock?: boolean }) =>
        api.post(`/vendors/${id}/catalog`, data),
    deleteCatalogItem: (id: string, itemId: string) =>
        api.delete(`/vendors/${id}/catalog/${itemId}`),
};

export const clientAPI = {
    submitReview: (clientId: string, reviewData: any) =>
        api.post(`/clients/${clientId}/reviews`, reviewData),
    getFavorites: (clientId: string) => api.get(`/clients/${clientId}/favorites`),
    addFavorite: (clientId: string, vendorId: string) =>
        api.post(`/clients/${clientId}/favorites`, { vendorId }),
    // Delete your own review of a vendor (the vendor's rating is recalculated)
    deleteReview: (clientId: string, vendorId: string) =>
        api.delete(`/clients/${clientId}/reviews/${vendorId}`),
    removeFavorite: (clientId: string, vendorId: string) =>
        api.delete(`/clients/${clientId}/favorites/${vendorId}`),
    // Account Conversion to Vendor
    requestVendorConversion: (clientId: string, data: { businessName: string; category: string; description?: string; phoneNumber?: string; address?: string; documentUrl?: string; documentType?: string }) =>
        api.post(`/clients/${clientId}/convert-to-vendor`, data),
};

export const adminAPI = {
    getPendingVendors: () => api.get('/admin/vendors/pending'),
    verifyVendor: (id: string, status: 'approved' | 'rejected', rejectionReason?: string) =>
        api.put(`/admin/vendors/${id}/verify`, { status, rejectionReason }),
    getAnalytics: () => api.get('/admin/analytics'),
    deleteUser: (id: string) => api.delete(`/admin/users/${id}`),
    createVendor: (data: any) => api.post('/admin/vendors/create', data),
    getUsers: () => api.get('/admin/users'),
    getReviews: () => api.get('/admin/reviews'),
    suspendUser: (id: string, suspended: boolean) =>
        api.put(`/admin/users/${id}/suspend`, { suspended }),
    setUserVerified: (userId: string, isVerified: boolean) =>
        api.put(`/admin/users/${userId}/verified`, { isVerified }),
    // Conversions
    getConversionRequests: () => api.get('/admin/conversions/pending'),
    respondConversionRequest: (id: string, status: 'approved' | 'rejected', notes?: string) =>
        api.put(`/admin/conversions/${id}`, { status, notes }),
};

export const chatAPI = {
    getConversations: (userId: string) => api.get(`/chats/conversations/${userId}`),
    getMessages: (conversationId: string) => api.get(`/chats/conversations/${conversationId}/messages`),
    sendMessage: (data: {
        conversationId?: string;
        senderId: string;
        receiverId: string;
        text?: string;
        receiverName: string;
        receiverImage?: string;
        senderImage?: string;
        mediaUrl?: string;
        mediaType?: 'image' | 'video' | 'file' | 'document';
        fileName?: string;
        replyTo?: any;
        sharedPost?: any;
        messageType?: string;
        orderDetails?: any;
        orderData?: any;
    }) => api.post('/chats/messages', data),
    uploadAttachment: (data: {
        userId: string;
        fileData: string;
        fileName: string;
        fileType?: string;
    }) => api.post('/chats/upload-attachment', data),
};

export const postAPI = {
    // One-time link to upload a video file straight to storage (see utils/videoUpload)
    getVideoUploadUrl: (data: { contentType: string; size: number }) => api.post('/posts/video-upload-url', data),
    getFeed: (params?: { type?: string; category?: string; limit?: number; userId?: string }) =>
        api.get('/posts/feed', { params }),
    getReels: (userId?: string) =>
        api.get('/posts/reels', { params: { userId } }),
    getShowcase: (userId?: string) =>
        api.get('/posts/showcase', { params: { userId } }),
    getVendorPosts: (vendorId: string, userId?: string) =>
        api.get(`/posts/vendor/${vendorId}`, { params: { userId } }),
    getPost: (id: string, userId?: string) =>
        api.get(`/posts/${id}`, { params: { userId } }),
    createPost: (data: {
        vendorId?: string;
        userId?: string;
        authorId?: string;
        authorType?: 'vendor' | 'client';
        authorName?: string;
        authorAvatar?: string;
        clientPostType?: 'update' | 'question' | 'shoutout';
        taggedVendorName?: string;
        taggedVendorId?: string;
        type?: 'post' | 'reel';
        caption: string;
        mediaUrl?: string;
        mediaUrls?: string[];
        thumbnailUrl?: string;
        price?: number;
        currency?: string;
        category?: string;
        tags?: string[] | string;
        videoOptions?: { muted: boolean; start: number; end: number | null };
        thumbnailData?: string;
        mediaEdits?: any[];
        allowDownload?: boolean;
        allowRepost?: boolean;
    }) => api.post('/posts', data),
    /** Repost (optionally with your own comment); again = change the comment */
    repost: (id: string, comment?: string) => api.post(`/posts/${id}/repost`, comment ? { comment } : {}),
    undoRepost: (id: string) => api.delete(`/posts/${id}/repost`),
    /** Owner: allow downloads / reposts */
    updateSettings: (id: string, data: { allowDownload?: boolean; allowRepost?: boolean }) => api.patch(`/posts/${id}/settings`, data),
    /** Edit your own post's text and details (not its photos or videos) */
    updatePost: (id: string, data: { caption?: string; price?: number | null; category?: string; tags?: string[]; allowDownload?: boolean; allowRepost?: boolean }) =>
        api.put(`/posts/${encodeURIComponent(id)}`, data),
    create: (data: any) => api.post('/posts', data),
    likePost: (id: string, userId: string) =>
        api.post(`/posts/${id}/like`, { userId }),
    getComments: (id: string) =>
        api.get(`/posts/${id}/comments`),
    // Delete a comment: its author, the post's owner, or an admin
    deleteComment: (postId: string, commentId: string) =>
        api.delete(`/posts/${postId}/comments/${commentId}`),
    // parentId: the comment being replied to (replies are one level deep)
    addComment: (id: string, data: { userId: string; userName: string; userAvatar?: string; text: string; parentId?: string }) =>
        api.post(`/posts/${id}/comments`, data),
    deletePost: (id: string, params?: { userId?: string; role?: string }) =>
        api.delete(`/posts/${id}`, { data: params, params }),
};

export const cartAPI = {
    getCart: (userId: string) =>
        api.get(`/cart/${userId}`),
    addItem: (userId: string, item: any) =>
        api.post(`/cart/${userId}/add`, item),
    updateQuantity: (userId: string, itemId: string, quantity: number) =>
        api.put(`/cart/${userId}/item/${itemId}`, { quantity }),
    removeItem: (userId: string, itemId: string) =>
        api.delete(`/cart/${userId}/item/${itemId}`),
    clearCart: (userId: string) =>
        api.delete(`/cart/${userId}/clear`),
};

/** @usernames: check, change, suggestions for @mentions, look-up */
export const usersAPI = {
    checkUsername: (u: string) => api.get('/users/username/check', { params: { u } }),
    setUsername: (username: string) => api.put('/users/me/username', { username }),
    search: (q: string) => api.get('/users/search', { params: { q } }),
    byUsername: (username: string) => api.get(`/users/by-username/${encodeURIComponent(username)}`),
};

/** Vendor communities (customers follow; vendors of the same category join) */
export const communityAPI = {
    list: (params?: { category?: string; q?: string }) => api.get('/communities', { params }),
    mine: () => api.get('/communities/mine'),
    get: (id: string) => api.get(`/communities/${encodeURIComponent(id)}`),
    posts: (id: string) => api.get(`/communities/${encodeURIComponent(id)}/posts`),
    create: (data: { name: string; description?: string; image?: string }) => api.post('/communities', data),
    update: (id: string, data: { name?: string; description?: string; image?: string }) => api.put(`/communities/${encodeURIComponent(id)}`, data),
    remove: (id: string) => api.delete(`/communities/${encodeURIComponent(id)}`),
    join: (id: string) => api.post(`/communities/${encodeURIComponent(id)}/join`),
    decide: (id: string, uid: string, approve: boolean) => api.post(`/communities/${encodeURIComponent(id)}/requests/${encodeURIComponent(uid)}`, { approve }),
    invite: (id: string, username: string) => api.post(`/communities/${encodeURIComponent(id)}/invites`, { username }),
    declineInvite: (id: string) => api.delete(`/communities/${encodeURIComponent(id)}/invites/me`),
    leave: (id: string) => api.delete(`/communities/${encodeURIComponent(id)}/members/me`),
    removeMember: (id: string, uid: string) => api.delete(`/communities/${encodeURIComponent(id)}/members/${encodeURIComponent(uid)}`),
    follow: (id: string) => api.post(`/communities/${encodeURIComponent(id)}/follow`),
    unfollow: (id: string) => api.delete(`/communities/${encodeURIComponent(id)}/follow`),
    pending: () => api.get('/communities/admin/pending'),
    verify: (id: string, status: 'verified' | 'rejected', reason?: string) => api.put(`/communities/${encodeURIComponent(id)}/verify`, { status, reason }),
};

/** Property listings (rent, short-let, sale, lease, hire) */
export const listingAPI = {
    list: (params?: Record<string, any>) => api.get('/listings', { params }),
    mine: () => api.get('/listings/mine'),
    byAgent: (uid: string) => api.get(`/listings/agent/${encodeURIComponent(uid)}`),
    get: (id: string) => api.get(`/listings/${encodeURIComponent(id)}`),
    create: (data: any) => api.post('/listings', data),
    update: (id: string, data: any) => api.put(`/listings/${encodeURIComponent(id)}`, data),
    setStatus: (id: string, status: 'available' | 'taken' | 'paused') => api.post(`/listings/${encodeURIComponent(id)}/status`, { status }),
    renew: (id: string) => api.post(`/listings/${encodeURIComponent(id)}/renew`),
    remove: (id: string) => api.delete(`/listings/${encodeURIComponent(id)}`),
};

/** Pointer Events (server event.routes) */
export const eventAPI = {
    list: (params?: Record<string, any>) => api.get('/events', { params }),
    get: (id: string) => api.get(`/events/${encodeURIComponent(id)}`),
    mine: () => api.get('/events/mine'),
    create: (data: any) => api.post('/events', data),
    update: (id: string, data: any) => api.put(`/events/${encodeURIComponent(id)}`, data),
    cancel: (id: string, reason?: string) => api.post(`/events/${encodeURIComponent(id)}/cancel`, { reason }),
    remove: (id: string) => api.delete(`/events/${encodeURIComponent(id)}`),
    register: (id: string, data: { ticketTypeId: string; holder: any; consent: boolean }) => api.post(`/events/${encodeURIComponent(id)}/register`, data),
    myTickets: () => api.get('/events/tickets/mine'),
    cancelTicket: (ticketId: string) => api.delete(`/events/tickets/${encodeURIComponent(ticketId)}`),
    registrations: (id: string) => api.get(`/events/${encodeURIComponent(id)}/registrations`),
    registrationsCsv: (id: string) => api.get(`/events/${encodeURIComponent(id)}/registrations.csv`, { responseType: 'text', transformResponse: (d: any) => d }),
    checkin: (id: string, body: { qr?: string; code?: string }) => api.post(`/events/${encodeURIComponent(id)}/checkin`, body),
    announce: (id: string, message: string) => api.post(`/events/${encodeURIComponent(id)}/announce`, { message }),
    staff: (id: string) => api.get(`/events/${encodeURIComponent(id)}/staff`),
    addStaff: (id: string, username: string) => api.post(`/events/${encodeURIComponent(id)}/staff`, { username }),
    removeStaff: (id: string, uid: string) => api.delete(`/events/${encodeURIComponent(id)}/staff/${encodeURIComponent(uid)}`),
    pending: () => api.get('/events/admin/pending'),
    adminList: (state: 'review' | 'live' | 'past' | 'cancelled' | 'rejected') => api.get('/events/admin/list', { params: { state } }),
    review: (id: string, decision: 'approve' | 'reject', reason?: string) => api.post(`/events/${encodeURIComponent(id)}/review`, { decision, reason }),
    feature: (id: string, featured: boolean) => api.post(`/events/${encodeURIComponent(id)}/feature`, { featured }),
};

/** Pointer Jobs: people ask for a service; vendors in that category nearby are alerted */
export const jobAPI = {
    list: (params?: Record<string, any>) => api.get('/jobs', { params }),
    mine: () => api.get('/jobs/mine'),
    get: (id: string) => api.get(`/jobs/${encodeURIComponent(id)}`),
    create: (data: any) => api.post('/jobs', data),
    update: (id: string, data: any) => api.put(`/jobs/${encodeURIComponent(id)}`, data),
    setStatus: (id: string, status: 'filled' | 'closed' | 'open') => api.post(`/jobs/${encodeURIComponent(id)}/status`, { status }),
    remove: (id: string, reason?: string) => api.delete(`/jobs/${encodeURIComponent(id)}`, { data: { reason } }),
    interest: (id: string) => api.post(`/jobs/${encodeURIComponent(id)}/interest`),
    interested: (id: string) => api.get(`/jobs/${encodeURIComponent(id)}/interested`),
    alerts: () => api.get('/jobs/settings/alerts'),
    setAlerts: (enabled: boolean) => api.put('/jobs/settings/alerts', { enabled }),
    adminList: (status: 'open' | 'filled' | 'closed' | 'removed') => api.get('/jobs/admin/list', { params: { status } }),
};

/** Age and parent/guardian consent (people aged 13–17: chats, calls and location features) */
export const consentAPI = {
    me: () => api.get('/consent/me'),
    setBirthDate: (birthDate: string) => api.post('/consent/birth-date', { birthDate }),
    requestApp: (parent: string) => api.post('/consent/request-app', { parent }),
    requestEmail: (email: string) => api.post('/consent/request-email', { email }),
    requests: () => api.get('/consent/requests'),
    respond: (id: string, data: { decision: 'approve' | 'decline'; relationship?: 'parent' | 'guardian'; confirm?: boolean }) =>
        api.post(`/consent/requests/${encodeURIComponent(id)}/respond`, data),
    children: () => api.get('/consent/children'),
    revoke: (uid: string) => api.post(`/consent/children/${encodeURIComponent(uid)}/revoke`),
};

/** Messages from Pointer that pop up once when the app is opened (New Year, Eid, news …) */
export const announcementAPI = {
    active: () => api.get('/announcements/active'),
    list: () => api.get('/announcements/admin'),
    create: (data: any) => api.post('/announcements/admin', data),
    end: (id: string) => api.post(`/announcements/admin/${encodeURIComponent(id)}/end`),
};

/** Paid promotions (admin) and the live ones the app shows. Payments only ever go to Pointer. */
export const promotionAPI = {
    live: (placement: string, category?: string) => api.get('/promotions/live', { params: { placement, category } }),
    track: (seen: string[], taps: string[]) => api.post('/promotions/track', { seen, taps }),
    meta: () => api.get('/promotions/admin/meta'),
    list: (state: string = 'all') => api.get('/promotions/admin', { params: { state } }),
    get: (id: string) => api.get(`/promotions/admin/${encodeURIComponent(id)}`),
    create: (data: any) => api.post('/promotions/admin', data),
    update: (id: string, data: any) => api.put(`/promotions/admin/${encodeURIComponent(id)}`, data),
    confirmPayment: (id: string, data: { method: 'bank_transfer' | 'complimentary'; amountNaira?: number; reference?: string }) =>
        api.post(`/promotions/admin/${encodeURIComponent(id)}/confirm-payment`, data),
    pause: (id: string) => api.post(`/promotions/admin/${encodeURIComponent(id)}/pause`),
    resume: (id: string) => api.post(`/promotions/admin/${encodeURIComponent(id)}/resume`),
    end: (id: string) => api.post(`/promotions/admin/${encodeURIComponent(id)}/end`),
    cancel: (id: string, reason: string) => api.post(`/promotions/admin/${encodeURIComponent(id)}/cancel`, { reason }),
    // Requests from vendors and organisers (switched off on the server for now)
    requestOptions: () => api.get('/promotions/requests/options'),
    request: (data: { type: string; targetId: string; days: number; note?: string }) => api.post('/promotions/requests', data),
    requests: (status: string = 'pending') => api.get('/promotions/admin/requests', { params: { status } }),
    acceptRequest: (id: string, data: { startAt?: string; price?: number; notes?: string } = {}) =>
        api.post(`/promotions/admin/requests/${encodeURIComponent(id)}/accept`, data),
    declineRequest: (id: string, reason: string) => api.post(`/promotions/admin/requests/${encodeURIComponent(id)}/decline`, { reason }),
    // A vendor's own: status on their posts and pages, withdraw a request, stop a promotion
    mine: () => api.get('/promotions/mine'),
    withdrawRequest: (id: string) => api.delete(`/promotions/requests/${encodeURIComponent(id)}`),
    stopMine: (id: string) => api.post(`/promotions/mine/${encodeURIComponent(id)}/stop`),
    // Promotional push campaigns ("send now")
    campaigns: () => api.get('/promotions/admin/push'),
    previewCampaign: (audience: any, vendorId?: string) => api.post('/promotions/admin/push/preview', { audience, vendorId }),
    sendCampaign: (data: any) => api.post('/promotions/admin/push', data),
};

/** The signed-in user's Notifications page (server keeps them; see server notification.routes) */
export const notificationAPI = {
    list: (before?: string) => api.get('/notifications', { params: before ? { before } : {} }),
    unreadCount: () => api.get('/notifications/unread-count'),
    markRead: (ids?: string[]) => api.post('/notifications/read', ids ? { ids } : {}),
    remove: (id: string) => api.delete(`/notifications/${encodeURIComponent(id)}`),
};

export const callAPI = {
    initiateCall: (data: {
        callerId: string;
        callerName: string;
        callerAvatar?: string;
        receiverId: string;
        receiverName: string;
        receiverAvatar?: string;
        callType?: 'voice' | 'video';
    }) => api.post('/calls/initiate', data),
    checkIncomingCall: (userId: string) =>
        api.get(`/calls/incoming/${userId}`),
    getCallStatus: (callId: string) =>
        api.get(`/calls/${callId}/status`),
    // Turn a voice call into a video call for both people
    switchToVideo: (callId: string) =>
        api.post(`/calls/${callId}/video`),
    answerCall: (callId: string) =>
        api.post(`/calls/${callId}/answer`),
    rejectCall: (callId: string) =>
        api.post(`/calls/${callId}/reject`),
    endCall: (callId: string, durationSeconds?: number) =>
        api.post(`/calls/${callId}/end`, { durationSeconds }),
    // The signed-in user's own recent calls (newest first)
    getHistory: () => api.get('/calls/history'),
    // Short-lived token that lets the in-call WebView exchange signals for this call only
    getRoomToken: (callId: string) =>
        api.get(`/calls/${callId}/room-token`),
};

export const moderationAPI = {
    reportContent: (data: {
        targetType: 'post' | 'comment' | 'user' | 'vendor' | 'listing' | 'event' | 'job';
        targetId: string;
        targetUserId?: string;
        targetTitle?: string;
        reason: string;
        details?: string;
        reporterId?: string;
        reporterEmail?: string;
    }) => api.post('/moderation/report', data),
    blockUser: (blockedUserId: string, blockedUserName?: string) =>
        api.post('/moderation/block', { blockedUserId, blockedUserName }),
    unblockUser: (blockedUserId: string) =>
        api.post('/moderation/unblock', { blockedUserId }),
    getBlockedUsers: () =>
        api.get('/moderation/blocked'),
    getReports: () =>
        api.get('/moderation/reports'),
    resolveReport: (reportId: string, action: 'dismiss' | 'remove_content' | 'suspend_user', notes?: string) =>
        api.put(`/moderation/reports/${reportId}/resolve`, { action, notes }),
};
