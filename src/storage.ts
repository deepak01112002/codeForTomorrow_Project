import { randomUUID } from 'node:crypto';
import type { Auth } from 'firebase-admin/auth';
import { FieldPath, FieldValue, Timestamp, type Firestore, type DocumentData } from 'firebase-admin/firestore';
import type pg from 'pg';
import type { Dependencies, Message } from './app.js';

function message(id: string, data: DocumentData): Message {
  const receipts: Record<string, string> = {};
  for (const [key, value] of Object.entries(data.readBy ?? {})) if (value instanceof Timestamp) receipts[key] = value.toDate().toISOString();
  return { id, senderId: data.senderId as string, text: data.text as string, timestamp: (data.timestamp as Timestamp).toDate().toISOString(), readBy: receipts };
}
export function createStorage(pool: pg.Pool, auth: Auth, db: Firestore): Dependencies {
  const messages = (chat: string) => db.collection('chats').doc(chat).collection('messages');
  return {
    async authenticate(token) { return (await auth.verifyIdToken(token)).uid; },
    async register(uid) { await pool.query('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING', [uid]); },
    async createChat(a, b) {
      const [first, second] = [a, b].sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
      const result = await pool.query<{ id: string }>('INSERT INTO chats(id,user_a_id,user_b_id) SELECT $1,$2,$3 WHERE EXISTS (SELECT 1 FROM users WHERE id=$2) AND EXISTS (SELECT 1 FROM users WHERE id=$3) ON CONFLICT (user_a_id,user_b_id) DO UPDATE SET user_a_id=EXCLUDED.user_a_id RETURNING id', [randomUUID(), first, second]);
      return result.rows[0]?.id ?? null;
    },
    async member(chatId, uid) { const r = await pool.query('SELECT 1 FROM chats WHERE id=$1 AND (user_a_id=$2 OR user_b_id=$2)', [chatId, uid]); return (r.rowCount ?? 0) > 0; },
    async chats(uid) { const r = await pool.query<{ id: string; user_a_id: string; user_b_id: string }>('SELECT id,user_a_id,user_b_id FROM chats WHERE user_a_id=$1 OR user_b_id=$1 ORDER BY created_at DESC,id', [uid]); return r.rows.map(x => ({ chatId: x.id, memberIds: [x.user_a_id, x.user_b_id] })); },
    async send(chatId, senderId, text) { const ref = messages(chatId).doc(); await ref.set({ senderId, text, timestamp: FieldValue.serverTimestamp(), readBy: {} }); const snap = await ref.get(); return message(ref.id, snap.data()!); },
    async messages(chatId, limit) { const snap = await messages(chatId).orderBy('timestamp', 'desc').orderBy(FieldPath.documentId(), 'desc').limit(limit).get(); return snap.docs.reverse().map(doc => message(doc.id, doc.data())); },
    async read(chatId, messageId, uid) {
      const ref = messages(chatId).doc(messageId);
      return db.runTransaction(async tx => { const snap = await tx.get(ref); if (!snap.exists) return false; const reads = (snap.data()?.readBy ?? {}) as Record<string, unknown>; if (!reads[uid]) tx.update(ref, new FieldPath('readBy', uid), FieldValue.serverTimestamp()); return true; });
    },
    async lastSeen(chatId, messageId, uid) {
      const ref = messages(chatId).doc(messageId), seen = db.collection('chats').doc(chatId).collection('lastSeen').doc(Buffer.from(uid).toString('base64url'));
      return db.runTransaction(async tx => {
        const [msg, current] = await Promise.all([tx.get(ref), tx.get(seen)]); if (!msg.exists) return 'missing';
        const timestamp = msg.get('timestamp') as Timestamp; const old = current.data();
        if (old) { const previous = old.timestamp as Timestamp; const compare = timestamp.seconds - previous.seconds || timestamp.nanoseconds - previous.nanoseconds; if (compare < 0 || (compare === 0 && messageId < (old.messageId as string))) return 'older'; }
        tx.set(seen, { messageId, timestamp, updatedAt: FieldValue.serverTimestamp() }); return 'ok';
      });
    }
  };
}
