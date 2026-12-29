import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { db, FieldValue } from '../config/firebase';
import { authenticateUser, optionalAuthenticateUser } from '../utils/authMiddleware';
import { decodeUpload, saveUpload, storagePathOf, UploadError, createVideoUploadUrl, isUploadRef, claimUploadedVideo } from '../utils/fileStorage';
import { getDisplayProfile, getDisplayProfiles, usableImage } from '../utils/profiles';
import { resolveMentions, notifyMentions } from '../utils/mentions';
import { createNotification } from '../utils/notifications';
import { notifyUser } from '../utils/pushNotifications';
import { writeLimiter, uploadLimiter } from '../utils/rateLimiter';
import { storage } from '../config/firebase';
import { resolveMediaEdits } from '../utils/mediaEdits';

const router = Router();

const MAX_CAPTION_LENGTH = 2200;
const MAX_COMMENT_LENGTH = 1000;
const MAX_MEDIA_PER_POST = 10;
const MAX_TAGS = 20;
const DEFAULT_PAGE = 30;
const MAX_PAGE = 50;
// Brand-new accounts (first 7 days) can publish a limited number of posts per day, so a fake
// shop can't flood the feed before anyone has a chance to report it.
const NEW_ACCOUNT_DAYS = 7;
const NEW_ACCOUNT_DAILY_POSTS = 10;
const MAX_VIDEO_SECONDS = 600;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function matchesCategory(post: any, wanted: string) {
    const w = wanted.toLowerCase();
    const root = w.split('&')[0].trim().split(' ')[0].trim();
    return [post.category, post.vendorCategory].some(c => {
        const v = String(c || '').toLowerCase();
        return v && (v.includes(w) || w.includes(v) || (root.length > 3 && v.includes(root)));
    });
}

/**
 * Shape a stored post for the app: live author name/photo/badge, the viewer's like state, and no
 * private fields (who liked it). Dead image links from the old server disk are dropped.
 */
export function presentPost(p: any, viewerId: string | undefined, people: Map<string, any>) {
    const { likedBy, repostedBy, ...rest } = p;
    const author = people.get(p.authorId || p.vendorId);
    const media: string[] = (Array.isArray(p.mediaUrls) && p.mediaUrls.length ? p.mediaUrls : [p.mediaUrl])
        .map((u: any) => usableImage(u)).filter(Boolean);
    return {
        ...rest,
        vendorName: author?.name || p.vendorName || 'Pointer user',
        vendorImage: author?.avatar ?? '',
        isVerified: Boolean(author?.isVerified),
        isAdmin: Boolean(author?.isAdmin),
        role: author?.role || p.role,
        mediaUrl: media[0] || null,
        mediaUrls: media,
        mediaCount: media.length,
        thumbnailUrl: usableImage(p.thumbnailUrl) || media[0] || null,
        likesCount: Math.max(0, Number(p.likesCount) || 0),
        commentsCount: Math.max(0, Number(p.commentsCount) || 0),
        isLiked: Boolean(viewerId && Array.isArray(likedBy) && likedBy.includes(viewerId)),
        repostsCount: Math.max(0, Number(p.repostsCount) || 0),
        isReposted: Boolean(viewerId && Array.isArray(repostedBy) && repostedBy.includes(viewerId)),
        mediaEdits: Array.isArray(p.mediaEdits) ? p.mediaEdits : null,
        // Owners can switch these off per post; on unless turned off
        allowDownload: p.allowDownload !== false,
        allowRepost: p.allowRepost !== false,
    };
}

/**
 * Reposts are their own small posts ({ type: 'repost', repostOf, caption = the reposter's
 * comment }). For the app each one carries the original post as `original`; reposts whose
 * original is gone, hidden or by someone the viewer blocked are dropped.
 */
export async function withOriginals(posts: any[], viewerId: string | undefined, blocked: string[], people: Map<string, any>) {
    const ids = [...new Set(posts.filter(p => p.type === 'repost' && p.repostOf).map(p => String(p.repostOf)))];
    if (!ids.length) return posts.map(p => presentPost(p, viewerId, people));
    const docs = await Promise.all(ids.map(id => db.collection('posts').doc(id).get()));
    const originals = new Map<string, any>();
    for (const d of docs) if (d.exists) originals.set(d.id, { id: d.id, ...(d.data() as any) });
    const more = await getDisplayProfiles([...originals.values()].map(o => o.authorId || o.vendorId).filter(uid => !people.has(uid)));
    more.forEach((v, k) => people.set(k, v));
    const out: any[] = [];
    for (const p of posts) {
        if (p.type !== 'repost') { out.push(presentPost(p, viewerId, people)); continue; }
        const o = originals.get(String(p.repostOf));
        if (!o || o.type === 'repost' || !isDisplayable(o) || blocked.includes(o.authorId) || blocked.includes(o.vendorId)) continue;
        out.push({ ...presentPost(p, viewerId, people), original: presentPost(o, viewerId, people) });
    }
    return out;
}

/**
 * Business posts and reels are only shown if at least one photo/video still works
 * (some older uploads were lost from the old server disk). Community posts may be text-only.
 */
export function isDisplayable(p: any): boolean {
    if (p.type === 'repost') return Boolean(p.repostOf); // checked against the original in withOriginals
    if (p.type === 'community' || p.authorType === 'client') return true;
    const media = (Array.isArray(p.mediaUrls) && p.mediaUrls.length ? p.mediaUrls : [p.mediaUrl]);
    return media.some((u: any) => Boolean(usableImage(u)));
}

async function blockedFor(viewerId?: string): Promise<string[]> {
    if (!viewerId) return [];
    return (await getDisplayProfile(viewerId)).blockedUserIds;
}

/**
 * Load a page of posts, newest first, applying in-memory filters (type, category, blocks).
 * `before` is the createdAt cursor returned as `nextCursor` by the previous page.
 */
// Only orderBy(createdAt) + a range on createdAt is used, which Firestore indexes automatically
// (adding equality filters here would require deploying composite indexes).
async function loadPostsPage(opts: {
    limit: number;
    before?: string;
    filter?: (p: any) => boolean;
}) {
    const { limit, before, filter } = opts;
    const results: any[] = [];
    let cursor = before;
    // Over-fetch in rounds so filters don't leave pages short; bounded to keep reads predictable
    for (let round = 0; round < 3 && results.length < limit; round++) {
        let q: FirebaseFirestore.Query = db.collection('posts').orderBy('createdAt', 'desc');
        if (cursor) q = q.where('createdAt', '<', cursor);
        const snap = await q.limit(limit * 2).get();
        if (snap.empty) { cursor = undefined; break; }
        for (const d of snap.docs) {
            const p = { id: d.id, ...(d.data() as any) };
            if (!filter || filter(p)) results.push(p);
        }
        cursor = snap.docs[snap.docs.length - 1].data().createdAt;
        if (snap.size < limit * 2) { cursor = undefined; break; }
    }
    const page = results.slice(0, limit);
    const nextCursor = results.length > limit ? page[page.length - 1].createdAt : cursor || null;
    return { page, nextCursor };
}

/**
 * @route   GET /api/posts/feed
 * @query   type ('post' | 'reel' | 'community' | 'all'), category, limit (≤50), before (cursor)
 * @access  Public (personalised when logged in)
 */
router.get('/feed', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const viewerId = req.user?.uid;
        const limit = Math.min(Math.max(Number(req.query.limit) || DEFAULT_PAGE, 1), MAX_PAGE);
        const type = typeof req.query.type === 'string' ? req.query.type : 'all';
        const category = typeof req.query.category === 'string' ? req.query.category : '';
        const blocked = await blockedFor(viewerId);

        const { page, nextCursor } = await loadPostsPage({
            limit,
            before: typeof req.query.before === 'string' ? req.query.before : undefined,
            filter: p => isDisplayable(p) &&
                !blocked.includes(p.authorId) && !blocked.includes(p.vendorId) &&
                (type === 'all' || p.type === type) &&
                (!category || category === 'All' || (p.type !== 'repost' && matchesCategory(p, category))),
        });

        const people = await getDisplayProfiles(page.map(p => p.authorId || p.vendorId));
        const posts = await withOriginals(page, viewerId, blocked, people);
        res.status(200).json({ posts, count: posts.length, nextCursor });
    } catch (error: any) {
        console.error('Get feed error:', error);
        res.status(500).json({ error: 'Failed to fetch explore feed' });
    }
});

/**
 * @route   GET /api/posts/showcase (alias /reels) — video posts only
 */
router.get(['/reels', '/showcase'], optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const viewerId = req.user?.uid;
        const blocked = await blockedFor(viewerId);
        const { page, nextCursor } = await loadPostsPage({
            limit: Math.min(Math.max(Number(req.query.limit) || DEFAULT_PAGE, 1), MAX_PAGE),
            before: typeof req.query.before === 'string' ? req.query.before : undefined,
            filter: p => isDisplayable(p) && (p.type === 'reel' || p.type === 'showcase') && !blocked.includes(p.authorId) && !blocked.includes(p.vendorId),
        });
        const people = await getDisplayProfiles(page.map(p => p.authorId || p.vendorId));
        const showcase = page.map(p => presentPost(p, viewerId, people));
        res.status(200).json({ showcase, reels: showcase, count: showcase.length, nextCursor });
    } catch (error: any) {
        console.error('Get showcase error:', error);
        res.status(500).json({ error: 'Failed to fetch showcase' });
    }
});

/**
 * @route   GET /api/posts/vendor/:vendorId
 */
router.get('/vendor/:vendorId', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const viewerId = req.user?.uid;
        // One vendor's posts: equality query only (no composite index needed), sorted here
        const snap = await db.collection('posts').where('vendorId', '==', req.params.vendorId).limit(500).get();
        const all = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
            .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        const before = typeof req.query.before === 'string' ? req.query.before : '';
        const limit = Math.min(Math.max(Number(req.query.limit) || MAX_PAGE, 1), MAX_PAGE);
        const visible = all.filter(isDisplayable);
        const remaining = before ? visible.filter(p => String(p.createdAt) < before) : visible;
        const page = remaining.slice(0, limit);

        const people = await getDisplayProfiles([req.params.vendorId]);
        const posts = await withOriginals(page, viewerId, await blockedFor(viewerId), people);
        res.status(200).json({
            posts,
            count: posts.length,
            nextCursor: remaining.length > limit ? page[page.length - 1].createdAt : null,
        });
    } catch (error: any) {
        console.error('Get vendor posts error:', error);
        res.status(500).json({ error: 'Failed to fetch vendor posts' });
    }
});

/**
 * @route   GET /api/posts/:id
 */
router.get('/:id', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const doc = await db.collection('posts').doc(req.params.id).get();
        if (!doc.exists) return res.status(404).json({ error: 'Post not found' });
        const p = { id: doc.id, ...(doc.data() as any) };
        const people = await getDisplayProfiles([p.authorId || p.vendorId]);
        const [post] = await withOriginals([p], req.user?.uid, await blockedFor(req.user?.uid), people);
        if (!post) return res.status(404).json({ error: 'Post not found' });
        res.status(200).json({ post });
    } catch (error: any) {
        console.error('Get post error:', error);
        res.status(500).json({ error: 'Failed to fetch post' });
    }
});

/** Accept already-uploaded https media, or upload base64 data URIs (validated by file content). */
async function resolveMedia(items: string[], creatorId: string): Promise<string[]> {
    const out: string[] = [];
    for (const [idx, u] of items.entries()) {
        if (isUploadRef(u)) {
            // A video uploaded directly to storage: checked and moved by the server
            out.push(await claimUploadedVideo(u, creatorId, ['posts', creatorId], `media_${idx}`));
        } else if (u.startsWith('data:')) {
            const file = decodeUpload(u, ['image', 'video']);
            const saved = await saveUpload({ folder: ['posts', creatorId], namePrefix: `media_${idx}`, file, visibility: 'public' });
            out.push(saved.url);
        } else if (/^https:\/\/[^\s]+$/i.test(u) && u.length <= 2048) {
            out.push(u);
        } else {
            throw new UploadError('Invalid media');
        }
    }
    return out;
}

/**
 * @route   POST /api/posts/video-upload-url
 * @desc    One-time link to upload a video straight to storage (see utils/fileStorage).
 *          Body: { contentType: "video/mp4" | "video/quicktime", size: <bytes> }
 */
router.post('/video-upload-url', authenticateUser, uploadLimiter, async (req: Request, res: Response) => {
    try {
        const link = await createVideoUploadUrl(req.user!.uid, req.body?.contentType, req.body?.size);
        res.status(200).json(link);
    } catch (error: any) {
        if (error instanceof UploadError) return res.status(error.status).json({ error: error.message });
        console.error('Video upload link error:', error);
        res.status(500).json({ error: 'Could not prepare the video upload' });
    }
});

/**
 * @route   POST /api/posts
 * @desc    Vendors publish business posts / reels; everyone can post to Community (authorType "client")
 */
router.post('/', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const b = req.body || {};
        const callerUid = req.user!.uid;
        const isAdmin = req.user!.isAdmin;
        const creatorId = b.vendorId || b.userId || b.authorId || callerUid;
        if (creatorId !== callerUid && !isAdmin) {
            return res.status(403).json({ error: 'Forbidden: You can only create posts for your own account' });
        }

        const isCommunity = b.authorType === 'client';
        if (!isCommunity && !isAdmin && req.user!.role !== 'vendor') {
            return res.status(403).json({ error: 'Only vendor accounts can publish business posts' });
        }
        if (b.caption !== undefined && b.caption !== null && (typeof b.caption !== 'string' || b.caption.length > MAX_CAPTION_LENGTH)) {
            return res.status(400).json({ error: `Captions can be at most ${MAX_CAPTION_LENGTH} characters` });
        }

        let media: string[] = Array.isArray(b.mediaUrls) && b.mediaUrls.length
            ? b.mediaUrls.filter((u: any) => typeof u === 'string' && u.trim())
            : (typeof b.mediaUrl === 'string' && b.mediaUrl ? [b.mediaUrl] : []);
        if (media.length > MAX_MEDIA_PER_POST) {
            return res.status(400).json({ error: `A post can include at most ${MAX_MEDIA_PER_POST} photos or videos` });
        }
        const caption = str(b.caption, MAX_CAPTION_LENGTH);
        if (!isCommunity && media.length === 0) {
            return res.status(400).json({ error: 'Please add at least one photo or video' });
        }
        if (isCommunity && !caption && media.length === 0) {
            return res.status(400).json({ error: 'Please provide either a message or a photo/video for your post' });
        }

        // New accounts: daily post limit
        const userSnap = await db.collection('users').doc(creatorId).get();
        const createdAt = Date.parse(userSnap.data()?.createdAt || '');
        if (!isAdmin && Number.isFinite(createdAt) && Date.now() - createdAt < NEW_ACCOUNT_DAYS * 86400000) {
            const since = new Date(Date.now() - 86400000).toISOString();
            const mine = await db.collection('posts').where('authorId', '==', creatorId).get();
            const recent = mine.docs.filter(d => String(d.data().createdAt || '') >= since).length;
            if (recent >= NEW_ACCOUNT_DAILY_POSTS) {
                return res.status(429).json({ error: `New accounts can publish up to ${NEW_ACCOUNT_DAILY_POSTS} posts a day. Please try again tomorrow.` });
            }
        }

        // Basic video edits, applied when the video plays (the file itself is not re-encoded)
        let videoOptions: { muted: boolean; start: number; end: number | null } | null = null;
        if (b.videoOptions && typeof b.videoOptions === 'object') {
            const start = Math.max(0, Math.min(Number(b.videoOptions.start) || 0, MAX_VIDEO_SECONDS));
            const endRaw = Number(b.videoOptions.end);
            const end = Number.isFinite(endRaw) && endRaw > start ? Math.min(endRaw, MAX_VIDEO_SECONDS) : null;
            videoOptions = { muted: b.videoOptions.muted === true, start, end };
        }

        media = await resolveMedia(media, creatorId);
        // Text on the pictures and voice-overs (applied when shown)
        const mediaEdits = await resolveMediaEdits(b.mediaEdits, media.length, creatorId);

        // Cover image: an uploaded still (base64 image) or an https link; otherwise the first media item
        let thumb: string | null = null;
        if (typeof b.thumbnailData === 'string' && b.thumbnailData.startsWith('data:')) {
            const file = decodeUpload(b.thumbnailData, ['image']);
            thumb = (await saveUpload({ folder: ['posts', creatorId], namePrefix: 'cover', file, visibility: 'public' })).url;
        } else if (typeof b.thumbnailUrl === 'string' && /^https:\/\//i.test(b.thumbnailUrl)) {
            thumb = b.thumbnailUrl;
        }
        thumb = thumb || media[0] || null;

        const author = await getDisplayProfile(creatorId);
        const now = new Date().toISOString();
        const tags = (Array.isArray(b.tags) ? b.tags : (typeof b.tags === 'string' ? b.tags.split(',') : []))
            .map((t: any) => str(String(t), 40)).filter(Boolean).slice(0, MAX_TAGS);
        const price = b.price !== undefined && b.price !== null && b.price !== '' && Number.isFinite(Number(b.price)) && Number(b.price) >= 0
            ? Number(b.price) : null;

        const postId = `post_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        let vendorCategory = 'Community';
        if (!isCommunity) {
            const vDoc = await db.collection('vendors').doc(creatorId).get();
            vendorCategory = vDoc.data()?.category || 'General';
        }

        const newPost: Record<string, any> = {
            id: postId,
            vendorId: creatorId,
            authorId: creatorId,
            authorType: isCommunity ? 'client' : 'vendor',
            type: isCommunity ? 'community' : (b.type === 'reel' ? 'reel' : 'post'),
            vendorName: author.name,
            vendorCategory,
            caption,
            mediaUrl: media[0] || null,
            mediaUrls: media,
            thumbnailUrl: thumb,
            mediaCount: media.length,
            price: isCommunity ? null : price,
            currency: str(b.currency, 5) || 'NGN',
            category: isCommunity ? 'Community' : (str(b.category, 80) || vendorCategory),
            tags,
            videoOptions,
            mediaEdits,
            allowDownload: b.allowDownload !== false,
            allowRepost: b.allowRepost !== false,
            likesCount: 0,
            commentsCount: 0,
            likedBy: [],
            createdAt: now,
            updatedAt: now,
        };
        if (isCommunity) {
            newPost.clientPostType = ['update', 'question', 'shoutout'].includes(b.clientPostType) ? b.clientPostType : 'update';
            newPost.taggedVendorId = str(b.taggedVendorId, 128) || null;
            newPost.taggedVendorName = str(b.taggedVendorName, 100) || null;
        }

        // @mentions in the caption: stored with the post, and the people are notified
        const mentions = caption ? await resolveMentions(caption, creatorId) : [];
        newPost.mentions = mentions;

        await db.collection('posts').doc(postId).set(newPost);
        if (mentions.length) notifyMentions(mentions, author, { postId, text: caption }).catch(e => console.warn('Mention note:', e?.message));
        const people = new Map([[creatorId, author]]);
        res.status(201).json({ message: 'Post created successfully', post: presentPost(newPost, callerUid, people) });
    } catch (error: any) {
        if (error instanceof UploadError) return res.status(error.status).json({ error: error.message });
        console.error('Create post error:', error);
        res.status(500).json({ error: 'Failed to create post' });
    }
});

/**
 * @route   POST /api/posts/:id/like — toggle (atomic)
 */
router.post('/:id/like', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const ref = db.collection('posts').doc(req.params.id);
        const result = await db.runTransaction(async tx => {
            const snap = await tx.get(ref);
            if (!snap.exists) return null;
            const likedBy: string[] = snap.data()!.likedBy || [];
            const wasLiked = likedBy.includes(uid);
            const likesCount = Math.max(0, (Number(snap.data()!.likesCount) || 0) + (wasLiked ? -1 : 1));
            tx.update(ref, {
                likedBy: wasLiked ? FieldValue.arrayRemove(uid) : FieldValue.arrayUnion(uid),
                likesCount,
            });
            return { liked: !wasLiked, likesCount };
        });
        if (!result) return res.status(404).json({ error: 'Post not found' });
        res.status(200).json(result);
    } catch (error: any) {
        console.error('Like post error:', error);
        res.status(500).json({ error: 'Failed to toggle like' });
    }
});

/**
 * @route   GET /api/posts/:id/comments
 */
router.get('/:id/comments', optionalAuthenticateUser, async (req: Request, res: Response) => {
    try {
        const blocked = await blockedFor(req.user?.uid);
        // Comments live in the top-level "comments" collection (automatic single-field indexes)
        const snap = await db.collection('comments').where('postId', '==', req.params.id).get();
        const raw = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
            .filter(c => !blocked.includes(c.userId))
            .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))
            .slice(-500);
        const people = await getDisplayProfiles(raw.map(c => c.userId));
        const comments = raw.map(c => {
            const p = people.get(c.userId);
            return {
                id: c.id,
                postId: req.params.id,
                userId: c.userId,
                userName: p?.name || 'Pointer user',
                username: p?.username || null,
                userAvatar: p?.avatar || '',
                text: c.text || '',
                mentions: Array.isArray(c.mentions) ? c.mentions : [],
                // Replies are one level deep: parentId is the top-level comment they sit under
                parentId: c.parentId || null,
                replyCount: Math.max(0, Number(c.replyCount) || 0),
                createdAt: c.createdAt,
                isVerified: Boolean(p?.isVerified),
                isAdmin: Boolean(p?.isAdmin),
            };
        });
        res.status(200).json({ comments, count: comments.length });
    } catch (error: any) {
        console.error('Get comments error:', error);
        res.status(500).json({ error: 'Failed to fetch comments' });
    }
});

/**
 * @route   POST /api/posts/:id/comments
 */
router.post('/:id/comments', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const text = str(req.body.text, MAX_COMMENT_LENGTH + 1);
        if (!text) return res.status(400).json({ error: 'Comment text is required' });
        if (text.length > MAX_COMMENT_LENGTH) {
            return res.status(400).json({ error: `Comments can be at most ${MAX_COMMENT_LENGTH} characters` });
        }

        const postRef = db.collection('posts').doc(req.params.id);
        const post = await postRef.get();
        if (!post.exists) return res.status(404).json({ error: 'Post not found' });

        // You can't comment on posts by someone who blocked you
        const author = await getDisplayProfile(post.data()!.authorId || post.data()!.vendorId);
        if (author.blockedUserIds.includes(uid)) {
            return res.status(403).json({ error: 'You cannot comment on this post' });
        }

        // A reply: it always sits under the top-level comment (replying to a reply joins that thread)
        let parent: { id: string; userId: string; ref: FirebaseFirestore.DocumentReference } | null = null;
        if (req.body.parentId !== undefined && req.body.parentId !== null && req.body.parentId !== '') {
            if (typeof req.body.parentId !== 'string') return res.status(400).json({ error: 'Invalid reply' });
            const target = await db.collection('comments').doc(req.body.parentId).get();
            if (!target.exists || target.data()!.postId !== post.id) {
                return res.status(404).json({ error: 'The comment you replied to was deleted' });
            }
            const topId = target.data()!.parentId || target.id;
            const top = topId === target.id ? target : await db.collection('comments').doc(topId).get();
            if (!top.exists) return res.status(404).json({ error: 'The comment you replied to was deleted' });
            const commenter = await getDisplayProfile(top.data()!.userId);
            if (commenter.blockedUserIds.includes(uid)) {
                return res.status(403).json({ error: 'You cannot reply to this comment' });
            }
            // Who is notified: the person whose comment (or reply) was answered
            parent = { id: top.id, userId: target.data()!.userId, ref: top.ref };
        }

        const me = await getDisplayProfile(uid);
        const commentId = `comment_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const mentions = await resolveMentions(text, uid);
        const comment: Record<string, any> = { id: commentId, postId: post.id, userId: uid, text, mentions, createdAt: new Date().toISOString() };
        if (parent) comment.parentId = parent.id;

        const batch = db.batch();
        batch.set(db.collection('comments').doc(commentId), comment);
        batch.update(postRef, { commentsCount: FieldValue.increment(1) });
        if (parent) batch.update(parent.ref, { replyCount: FieldValue.increment(1) });
        await batch.commit();
        if (mentions.length) notifyMentions(mentions, me, { postId: post.id, commentId, text }).catch(e => console.warn('Mention note:', e?.message));
        // The person replied to hears about it (unless it's their own reply, or they were @mentioned already)
        if (parent && parent.userId !== uid && !mentions.some(m => m.uid === parent!.userId)) {
            notifyReply(parent.userId, me, { postId: post.id, commentId, text }).catch(e => console.warn('Reply note:', e?.message));
        }

        res.status(201).json({
            message: 'Comment added successfully',
            comment: { ...comment, parentId: comment.parentId || null, replyCount: 0, userName: me.name, username: me.username || null, userAvatar: me.avatar, isVerified: me.isVerified, isAdmin: me.isAdmin },
        });
    } catch (error: any) {
        console.error('Add comment error:', error);
        res.status(500).json({ error: 'Failed to add comment' });
    }
});

/**
 * @route   DELETE /api/posts/:id/comments/:commentId
 * @desc    Delete a comment: its author, the post's owner, or an admin
 */
router.delete('/:id/comments/:commentId', authenticateUser, async (req: Request, res: Response) => {
    try {
        const postRef = db.collection('posts').doc(req.params.id);
        const [post, comment] = await Promise.all([postRef.get(), db.collection('comments').doc(req.params.commentId).get()]);
        if (!post.exists || !comment.exists || comment.data()!.postId !== post.id) {
            return res.status(404).json({ error: 'Comment not found' });
        }

        const uid = req.user!.uid;
        const isPostOwner = post.data()!.authorId === uid || post.data()!.vendorId === uid;
        if (comment.data()!.userId !== uid && !isPostOwner && !req.user!.isAdmin) {
            return res.status(403).json({ error: 'You can only delete your own comments' });
        }
        await deleteComment(req.params.commentId);
        res.status(200).json({ message: 'Comment deleted', commentId: req.params.commentId });
    } catch (error: any) {
        console.error('Delete comment error:', error);
        res.status(500).json({ error: 'Failed to delete comment' });
    }
});

/**
 * @route   DELETE /api/posts/:id — owner or admin
 */
router.delete('/:id', authenticateUser, async (req: Request, res: Response) => {
    try {
        const doc = await db.collection('posts').doc(req.params.id).get();
        if (!doc.exists) return res.status(404).json({ error: 'Post not found' });
        const p = doc.data()!;
        const isOwner = p.vendorId === req.user!.uid || p.authorId === req.user!.uid;
        if (!isOwner && !req.user!.isAdmin) {
            return res.status(403).json({ error: 'Forbidden: You only have permission to delete your own posts unless you are an administrator.' });
        }
        await deletePostAndComments(req.params.id);
        res.status(200).json({ message: 'Post deleted successfully', postId: req.params.id, deletedBy: isOwner ? 'owner' : 'admin' });
    } catch (error: any) {
        console.error('Delete post error:', error);
        res.status(500).json({ error: 'Failed to delete post' });
    }
});

const MAX_REPOST_COMMENT = 500;
const repostIdFor = (uid: string, originalId: string) => `repost_${uid}_${originalId}`.slice(0, 700);

/**
 * @route   POST /api/posts/:id/repost { comment? }
 * @desc    Repost someone's post to your followers' feed, optionally with your own comment.
 *          Reposting again just changes the comment. Reposting a repost reposts the original.
 */
router.post('/:id/repost', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        const comment = str(req.body?.comment, MAX_REPOST_COMMENT + 1);
        if (comment.length > MAX_REPOST_COMMENT) return res.status(400).json({ error: `Comments can be at most ${MAX_REPOST_COMMENT} characters` });

        let target = await db.collection('posts').doc(req.params.id).get();
        if (target.exists && target.data()!.type === 'repost') target = await db.collection('posts').doc(String(target.data()!.repostOf)).get();
        if (!target.exists || !isDisplayable({ id: target.id, ...target.data() })) return res.status(404).json({ error: 'Post not found' });
        const o = target.data()!;
        const ownerId = o.authorId || o.vendorId;
        if (ownerId === uid) return res.status(400).json({ error: "You can't repost your own post" });
        if (o.allowRepost === false) return res.status(403).json({ error: 'The owner has turned off reposting for this post' });
        const [owner, me] = await Promise.all([getDisplayProfile(ownerId), getDisplayProfile(uid)]);
        if (owner.blockedUserIds.includes(uid) || me.blockedUserIds.includes(ownerId)) return res.status(403).json({ error: 'You cannot repost this post' });

        const repostRef = db.collection('posts').doc(repostIdFor(uid, target.id));
        const now = new Date().toISOString();
        const created = await db.runTransaction(async tx => {
            const existing = await tx.get(repostRef);
            if (existing.exists) {
                tx.update(repostRef, { caption: comment, updatedAt: now });
                return false;
            }
            tx.set(repostRef, {
                id: repostRef.id,
                type: 'repost',
                repostOf: target.id,
                authorId: uid,
                vendorId: uid,
                authorType: me.role === 'vendor' ? 'vendor' : 'client',
                vendorName: me.name,
                caption: comment,
                mediaUrl: null,
                mediaUrls: [],
                mediaCount: 0,
                likesCount: 0,
                commentsCount: 0,
                likedBy: [],
                createdAt: now,
                updatedAt: now,
            });
            tx.update(target.ref, { repostsCount: FieldValue.increment(1), repostedBy: FieldValue.arrayUnion(uid) });
            return true;
        });

        if (created) notifyRepost(ownerId, me, target.id, comment).catch(e => console.warn('Repost note:', e?.message));
        res.status(created ? 201 : 200).json({ reposted: true, repostId: repostRef.id, repostsCount: Math.max(0, (Number(o.repostsCount) || 0) + (created ? 1 : 0)) });
    } catch (error: any) {
        console.error('Repost error:', error);
        res.status(500).json({ error: 'Failed to repost' });
    }
});

/**
 * @route   DELETE /api/posts/:id/repost — undo your repost (:id is the original or your repost)
 */
router.delete('/:id/repost', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const uid = req.user!.uid;
        let originalId = req.params.id;
        const given = await db.collection('posts').doc(req.params.id).get();
        if (given.exists && given.data()!.type === 'repost') originalId = String(given.data()!.repostOf);
        const removed = await undoRepost(uid, originalId);
        if (!removed) return res.status(404).json({ error: "You haven't reposted this" });
        res.status(200).json({ reposted: false });
    } catch (error: any) {
        console.error('Undo repost error:', error);
        res.status(500).json({ error: 'Failed to undo the repost' });
    }
});

async function undoRepost(uid: string, originalId: string): Promise<boolean> {
    const repostRef = db.collection('posts').doc(repostIdFor(uid, originalId));
    const originalRef = db.collection('posts').doc(originalId);
    return db.runTransaction(async tx => {
        const [r, o] = await Promise.all([tx.get(repostRef), tx.get(originalRef)]);
        if (!r.exists) return false;
        tx.delete(repostRef);
        if (o.exists) {
            tx.update(originalRef, {
                repostsCount: Math.max(0, (Number(o.data()!.repostsCount) || 0) - 1),
                repostedBy: FieldValue.arrayRemove(uid),
            });
        }
        return true;
    });
}

/**
 * @route   PATCH /api/posts/:id/settings { allowDownload?, allowRepost? } — owner or admin
 */
router.patch('/:id/settings', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const ref = db.collection('posts').doc(req.params.id);
        const doc = await ref.get();
        if (!doc.exists || doc.data()!.type === 'repost') return res.status(404).json({ error: 'Post not found' });
        const p = doc.data()!;
        if (p.authorId !== req.user!.uid && p.vendorId !== req.user!.uid && !req.user!.isAdmin) {
            return res.status(403).json({ error: 'You can only change your own posts' });
        }
        const update: Record<string, any> = {};
        for (const k of ['allowDownload', 'allowRepost']) {
            if (req.body?.[k] !== undefined) {
                if (typeof req.body[k] !== 'boolean') return res.status(400).json({ error: `${k} must be true or false` });
                update[k] = req.body[k];
            }
        }
        if (!Object.keys(update).length) return res.status(400).json({ error: 'Nothing to change' });
        await ref.update({ ...update, updatedAt: new Date().toISOString() });
        res.status(200).json({ allowDownload: (update.allowDownload ?? p.allowDownload) !== false, allowRepost: (update.allowRepost ?? p.allowRepost) !== false });
    } catch (error: any) {
        console.error('Post settings error:', error);
        res.status(500).json({ error: 'Failed to save' });
    }
});

/**
 * @route   PUT /api/posts/:id { caption?, price?, category?, tags?, allowDownload?, allowRepost? }
 * @desc    Edit your own post's text and details (owner or admin). Photos and videos can't be
 *          changed (delete and post again): likes, comments, reposts and promotions point at them.
 *          Only people newly @mentioned are notified.
 */
router.put('/:id', authenticateUser, writeLimiter, async (req: Request, res: Response) => {
    try {
        const id = String(req.params.id);
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return res.status(404).json({ error: 'Post not found' });
        const ref = db.collection('posts').doc(id);
        const doc = await ref.get();
        if (!doc.exists || doc.data()!.type === 'repost') return res.status(404).json({ error: 'Post not found' });
        const p = { id: doc.id, ...(doc.data() as any) };
        const uid = req.user!.uid;
        if (p.authorId !== uid && p.vendorId !== uid && !req.user!.isAdmin) {
            return res.status(403).json({ error: 'You can only edit your own posts' });
        }
        const b = req.body || {};
        const isCommunity = p.type === 'community' || p.authorType === 'client';
        const update: Record<string, any> = {};

        if (b.caption !== undefined) {
            if (b.caption !== null && (typeof b.caption !== 'string' || b.caption.length > MAX_CAPTION_LENGTH)) {
                return res.status(400).json({ error: `Captions can be at most ${MAX_CAPTION_LENGTH} characters` });
            }
            const caption = str(b.caption, MAX_CAPTION_LENGTH);
            const hasMedia = Boolean(p.mediaUrl || (Array.isArray(p.mediaUrls) && p.mediaUrls.length));
            if (!caption && !hasMedia) return res.status(400).json({ error: 'A post without photos or videos needs a message' });
            update.caption = caption;
        }
        if (!isCommunity && b.price !== undefined) {
            if (b.price === null || b.price === '') update.price = null;
            else if (Number.isFinite(Number(b.price)) && Number(b.price) >= 0 && Number(b.price) <= 1e12) update.price = Number(b.price);
            else return res.status(400).json({ error: 'Enter a valid price' });
        }
        if (!isCommunity && b.category !== undefined) {
            const category = str(b.category, 80);
            if (!category) return res.status(400).json({ error: 'Choose a category' });
            update.category = category;
        }
        if (b.tags !== undefined) {
            if (!Array.isArray(b.tags) && typeof b.tags !== 'string') return res.status(400).json({ error: 'Invalid tags' });
            update.tags = (Array.isArray(b.tags) ? b.tags : b.tags.split(','))
                .map((t: any) => str(String(t), 40).replace(/^#/, '')).filter(Boolean).slice(0, MAX_TAGS);
        }
        for (const k of ['allowDownload', 'allowRepost']) {
            if (b[k] !== undefined) {
                if (typeof b[k] !== 'boolean') return res.status(400).json({ error: `${k} must be true or false` });
                update[k] = b[k];
            }
        }
        if (!Object.keys(update).length) return res.status(400).json({ error: 'Nothing to change' });

        const author = await getDisplayProfile(p.authorId || p.vendorId);
        let fresh: any[] = [];
        if (update.caption !== undefined && update.caption !== p.caption) {
            const mentions = update.caption ? await resolveMentions(update.caption, p.authorId || p.vendorId) : [];
            const before = new Set((Array.isArray(p.mentions) ? p.mentions : []).map((m: any) => m.uid));
            fresh = mentions.filter(m => !before.has(m.uid));
            update.mentions = mentions;
            update.editedAt = new Date().toISOString();
        } else if (update.price !== undefined || update.category !== undefined || update.tags !== undefined) {
            update.editedAt = new Date().toISOString();
        }
        update.updatedAt = new Date().toISOString();
        await ref.update(update);
        if (fresh.length) notifyMentions(fresh, author, { postId: id, text: update.caption }).catch(e => console.warn('Mention note:', e?.message));
        const saved = { ...p, ...update };
        res.json({ message: 'Post updated', post: presentPost(saved, uid, new Map([[p.authorId || p.vendorId, author]])) });
    } catch (error: any) {
        console.error('Edit post error:', error);
        res.status(500).json({ error: 'Failed to save the post' });
    }
});

/** "X reposted your post": in-app notification + push. Best effort. */
async function notifyRepost(toUid: string, by: { uid: string; name: string; avatar?: string | null }, postId: string, comment: string) {
    const body = comment ? (comment.length > 140 ? comment.slice(0, 139) + '…' : comment) : 'Tap to see it';
    await createNotification(toUid, {
        type: 'repost',
        title: `${by.name} reposted your post`,
        body,
        actorId: by.uid,
        actorName: by.name,
        actorAvatar: by.avatar || null,
        data: { postId },
    }, `repost_${by.uid}_${postId}`);
    await notifyUser(toUid, `${by.name} reposted your post`, body, { type: 'repost', postId }).catch(() => false);
}

// ─── Shared deletion helpers (also used by moderation) ──────────────────────

/** Delete a post, all its comments (incl. any legacy sub-collection copies) and its uploaded media. */
export async function deletePostAndComments(postId: string): Promise<void> {
    const postRef = db.collection('posts').doc(postId);
    const post = await postRef.get();
    // A repost: just take it down and correct the original's count
    if (post.exists && post.data()!.type === 'repost') {
        const d = post.data()!;
        if (!(await undoRepost(d.authorId, String(d.repostOf)))) await postRef.delete();
        return;
    }
    // The original's reposts go with it
    const reposts = await db.collection('posts').where('repostOf', '==', postId).get();
    const [comments, legacy] = await Promise.all([
        db.collection('comments').where('postId', '==', postId).get(),
        postRef.collection('comments').get(),
    ]);
    const refs = [...comments.docs.map(d => d.ref), ...legacy.docs.map(d => d.ref), ...reposts.docs.map(d => d.ref), postRef];
    for (let i = 0; i < refs.length; i += 400) {
        const batch = db.batch();
        refs.slice(i, i + 400).forEach(r => batch.delete(r));
        await batch.commit();
    }
    // Remove the post's own uploaded files (external links are left alone)
    const voices = post.exists && Array.isArray(post.data()!.mediaEdits) ? post.data()!.mediaEdits.map((e: any) => e?.voice?.url) : [];
    const media: string[] = post.exists ? [...(post.data()!.mediaUrls || []), post.data()!.mediaUrl, post.data()!.thumbnailUrl, ...voices] : [];
    const paths = [...new Set(media.map(storagePathOf).filter((p): p is string => Boolean(p)))];
    await Promise.all(paths.map(p => storage.bucket().file(p).delete().catch(() => {})));
}

/** Delete one comment and correct its post's comment counter. */
export async function deleteComment(commentId: string): Promise<boolean> {
    const ref = db.collection('comments').doc(commentId);
    const snap = await ref.get();
    if (!snap.exists) return false;

    const { postId, parentId } = snap.data()!;
    // A top-level comment takes its replies with it
    const replies = parentId ? [] : (await db.collection('comments').where('parentId', '==', commentId).get()).docs;
    const refs = [ref, ...replies.map(d => d.ref)];
    for (let i = 0; i < refs.length; i += 400) {
        const batch = db.batch();
        refs.slice(i, i + 400).forEach(r => batch.delete(r));
        await batch.commit();
    }
    if (postId) {
        const postRef = db.collection('posts').doc(postId);
        await postRef.collection('comments').doc(commentId).delete().catch(() => {}); // legacy copy, if any
        if ((await postRef.get()).exists) await postRef.update({ commentsCount: FieldValue.increment(-refs.length) });
    }
    if (parentId) {
        const parentRef = db.collection('comments').doc(parentId);
        if ((await parentRef.get()).exists) await parentRef.update({ replyCount: FieldValue.increment(-1) });
    }
    return true;
}

/** "X replied to your comment": in-app notification + push. Best effort. */
async function notifyReply(toUid: string, author: { uid: string; name: string; avatar?: string | null }, ctx: { postId: string; commentId: string; text: string }) {
    const excerpt = ctx.text.length > 140 ? ctx.text.slice(0, 139) + '…' : ctx.text;
    await createNotification(toUid, {
        type: 'reply',
        title: `${author.name} replied to your comment`,
        body: excerpt,
        actorId: author.uid,
        actorName: author.name,
        actorAvatar: author.avatar || null,
        data: { postId: ctx.postId, commentId: ctx.commentId },
    }, `reply_${ctx.commentId}`);
    await notifyUser(toUid, `${author.name} replied to your comment`, excerpt, { type: 'reply', postId: ctx.postId }).catch(() => false);
}

export default router;
