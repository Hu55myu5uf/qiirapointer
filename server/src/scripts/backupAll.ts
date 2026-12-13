/**
 * Read-only backup of ALL Firestore data and every file in Firebase Storage.
 *
 * Usage (from server/):  npx ts-node src/scripts/backupAll.ts
 * Output: <repo>/backups/<timestamp>/  (gitignored — contains personal data, keep it private)
 *
 * This script never writes to or deletes from any database.
 */
import * as fs from 'fs';
import * as path from 'path';
import { db, storage } from '../config/firebase';

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(__dirname, '../../../backups', stamp);

function writeJson(rel: string, data: unknown) {
    const file = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, firestoreReplacer, 2));
}

// Serialise Firestore Timestamps / GeoPoints / DocumentReferences into plain JSON
function firestoreReplacer(_key: string, value: any) {
    if (value && typeof value === 'object') {
        if (typeof value.toDate === 'function' && 'seconds' in value) {
            return { __type: 'timestamp', iso: value.toDate().toISOString() };
        }
        if ('latitude' in value && 'longitude' in value && typeof value.isEqual === 'function') {
            return { __type: 'geopoint', latitude: value.latitude, longitude: value.longitude };
        }
        if (typeof value.path === 'string' && typeof value.firestore === 'object') {
            return { __type: 'ref', path: value.path };
        }
    }
    return value;
}

async function dumpCollection(col: FirebaseFirestore.CollectionReference): Promise<any[]> {
    const snap = await col.get();
    const docs: any[] = [];
    for (const doc of snap.docs) {
        const entry: any = { id: doc.id, data: doc.data() };
        const subs = await doc.ref.listCollections();
        if (subs.length > 0) {
            entry.subcollections = {};
            for (const sub of subs) {
                entry.subcollections[sub.id] = await dumpCollection(sub);
            }
        }
        docs.push(entry);
    }
    return docs;
}

async function backupFirestore() {
    const collections = await db.listCollections();
    const summary: Record<string, number> = {};
    for (const col of collections) {
        const docs = await dumpCollection(col);
        writeJson(`firestore/${col.id}.json`, docs);
        summary[col.id] = docs.length;
        console.log(`  firestore/${col.id}: ${docs.length} docs`);
    }
    return summary;
}

async function backupStorage() {
    const failed: string[] = [];
    let ok = 0;
    let files: any[] = [];
    try {
        [files] = await storage.bucket().getFiles();
    } catch (e: any) {
        console.log(`  storage: skipped (${e.message})`);
        return { files: 0, failed: 0, error: e.message };
    }
    for (const f of files) {
        if (f.name.endsWith('/')) continue;
        const target = path.join(outDir, 'storage', ...f.name.split('/').filter((p: string) => p && p !== '..' && p !== '.'));
        try {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            await f.download({ destination: target });
            ok++;
        } catch {
            failed.push(f.name);
        }
    }
    console.log(`  storage: ${ok}/${files.length} files downloaded`);
    if (failed.length) writeJson('storage-failed.json', failed);
    return { files: ok, failed: failed.length };
}

async function main() {
    fs.mkdirSync(outDir, { recursive: true });
    console.log(`Backing up to ${outDir}`);

    console.log('Firestore...');
    const firestore = await backupFirestore();
    console.log('Storage files...');
    const files = await backupStorage();

    writeJson('manifest.json', { createdAt: new Date().toISOString(), firestore, storage: files });
    console.log('Backup complete.');
    process.exit(0);
}

main().catch((err) => {
    console.error('Backup failed:', err);
    process.exit(1);
});
