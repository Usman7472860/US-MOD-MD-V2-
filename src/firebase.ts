import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import type { FirebaseApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import type {
  ActivityLogEntry,
  BotSessionInfo,
  DownloadFetchResult,
  LogCategory,
} from './shared/types.ts';

export const ADMIN_BOOTSTRAP_EMAIL = 'muhammadusmanchachar16@gmail.com';

interface FirebaseAppletConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  firestoreDatabaseId?: string;
}

const configModules = import.meta.glob<{ default?: FirebaseAppletConfig }>(
  '../firebase-applet-config.json',
  { eager: true },
);
const loadedConfig = Object.values(configModules)[0]?.default;
export const isFirebaseConfigured = Boolean(loadedConfig?.apiKey && loadedConfig?.projectId);

let app: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;

if (isFirebaseConfigured && loadedConfig) {
  try {
    app = initializeApp(loadedConfig);
    dbInstance = loadedConfig.firestoreDatabaseId
      ? getFirestore(app, loadedConfig.firestoreDatabaseId)
      : getFirestore(app);
    authInstance = getAuth(app);
  } catch (err) {
    console.warn('Firebase initialization skipped:', err);
  }
}

export const db = dbInstance;
export const auth = authInstance;
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connectivity verification against Firestore Enterprise DB
async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

export async function signInWithGoogle() {
  if (!auth) throw new Error('Firebase Auth is not configured on this standalone host.');
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  if (!auth) return;
  return signOut(auth);
}

export async function verifyIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL) return true;
  if (!db) return false;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function syncUserProfile(user: User): Promise<void> {
  if (!db || !user.emailVerified || !user.email) return;
  const userDocRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  try {
    const existing = await getDoc(userDocRef);
    const displayName = (user.displayName || user.email.split('@')[0] || 'User').slice(0, 80);
    const photoURL = (user.photoURL || '').slice(0, 500);
    const email = user.email.slice(0, 160);

    if (existing.exists()) {
      await setDoc(
        userDocRef,
        {
          uid: user.uid,
          email,
          displayName,
          photoURL,
          createdAt: existing.data().createdAt,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } else {
      await setDoc(userDocRef, {
        uid: user.uid,
        email,
        displayName,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface CloudBotLogRecord {
  id: string;
  ownerId: string;
  category: LogCategory;
  sessionId: string;
  sessionLabel: string;
  sender: string;
  command: string;
  preview: string;
  status: 'ok' | 'error' | 'blocked';
  source: 'whatsapp' | 'tester' | 'web';
  createdAtMs: number;
}

export interface CloudDownloadRecord {
  id: string;
  ownerId: string;
  platform: DownloadFetchResult['platform'];
  title: string;
  author: string;
  sourceUrl: string;
  mediaType: 'video' | 'audio' | 'image';
  requestedBy: string;
  createdAtMs: number;
}

export async function saveBotLogToVault(uid: string, entry: ActivityLogEntry): Promise<void> {
  if (!db) return;
  const safeId = sanitizeDocId(`log_${entry.id}`);
  const path = `bot_logs/${safeId}`;
  try {
    const cleanSessionId = sanitizeDocId(entry.sessionId || 'system').slice(0, 64);
    await setDoc(doc(db, 'bot_logs', safeId), {
      ownerId: uid,
      category: entry.category || 'command',
      sessionId: cleanSessionId,
      sessionLabel: (entry.sessionLabel || 'US MOD MD V2').slice(0, 60),
      sender: (entry.sender || 'Unknown').slice(0, 80),
      command: (entry.command || '.cmd').slice(0, 60),
      preview: (entry.preview || '').slice(0, 400),
      status: entry.status === 'error' || entry.status === 'blocked' ? entry.status : 'ok',
      source: entry.source === 'whatsapp' || entry.source === 'web' ? entry.source : 'tester',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchCloudLogs(
  categoryFilter: 'all' | LogCategory = 'all',
  maxItems = 60,
): Promise<CloudBotLogRecord[]> {
  if (!db) return [];
  const path = 'bot_logs';
  try {
    const col = collection(db, path);
    const q =
      categoryFilter === 'all'
        ? query(col, orderBy('createdAt', 'desc'), limit(maxItems))
        : query(col, where('category', '==', categoryFilter), orderBy('createdAt', 'desc'), limit(maxItems));

    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt as Timestamp | undefined;
      return {
        id: d.id,
        ownerId: String(data.ownerId || ''),
        category: (data.category as LogCategory) || 'command',
        sessionId: String(data.sessionId || ''),
        sessionLabel: String(data.sessionLabel || ''),
        sender: String(data.sender || ''),
        command: String(data.command || ''),
        preview: String(data.preview || ''),
        status: (data.status as 'ok' | 'error' | 'blocked') || 'ok',
        source: (data.source as 'whatsapp' | 'tester' | 'web') || 'whatsapp',
        createdAtMs: ts?.toMillis ? ts.toMillis() : Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteCloudLog(logId: string): Promise<void> {
  if (!db) return;
  const path = `bot_logs/${logId}`;
  try {
    await deleteDoc(doc(db, 'bot_logs', logId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveDownloadToVault(
  uid: string,
  result: DownloadFetchResult,
  requestedBy: string,
): Promise<void> {
  if (!db) return;
  const safeId = sanitizeDocId(`dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const path = `download_history/${safeId}`;
  try {
    await setDoc(doc(db, 'download_history', safeId), {
      ownerId: uid,
      platform: result.platform,
      title: (result.title || 'Media Download').slice(0, 200),
      author: (result.author || 'Creator').slice(0, 80),
      sourceUrl: result.sourceUrl.slice(0, 500),
      mediaType: result.mediaType,
      requestedBy: requestedBy.slice(0, 80),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchCloudDownloads(maxItems = 40): Promise<CloudDownloadRecord[]> {
  if (!db) return [];
  const path = 'download_history';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt as Timestamp | undefined;
      return {
        id: d.id,
        ownerId: String(data.ownerId || ''),
        platform: (data.platform as DownloadFetchResult['platform']) || 'other',
        title: String(data.title || ''),
        author: String(data.author || ''),
        sourceUrl: String(data.sourceUrl || ''),
        mediaType: (data.mediaType as 'video' | 'audio' | 'image') || 'video',
        requestedBy: String(data.requestedBy || ''),
        createdAtMs: ts?.toMillis ? ts.toMillis() : Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteCloudDownload(id: string): Promise<void> {
  if (!db) return;
  const path = `download_history/${id}`;
  try {
    await deleteDoc(doc(db, 'download_history', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncSessionSnapshotToVault(
  uid: string,
  session: BotSessionInfo,
): Promise<void> {
  if (!db) return;
  const safeId = sanitizeDocId(session.id).slice(0, 40);
  const path = `session_snapshots/${safeId}`;
  const docRef = doc(db, 'session_snapshots', safeId);
  try {
    const existing = await getDoc(docRef);
    const phoneSuffix = session.phoneNumber ? `***${session.phoneNumber.slice(-4)}` : 'QR';
    const basePayload = {
      ownerId: uid,
      sessionId: safeId,
      label: (session.label || safeId).slice(0, 40),
      phoneSuffix: phoneSuffix.slice(0, 12),
      botName: (session.settings.botName || 'US MOD MD V2').slice(0, 32),
      prefix: (session.settings.prefix || '.').slice(0, 2),
      mode: session.settings.mode,
      autoStatusView: Boolean(session.settings.autoStatusView),
      autoStatusReact: Boolean(session.settings.autoStatusReact),
      autoStatusSave: Boolean(session.settings.autoStatusSave),
      antiDelete: Boolean(session.settings.antiDelete),
      antiViewOnce: Boolean(session.settings.antiViewOnce),
      status: session.status.slice(0, 24),
      commandsExecuted: Math.max(0, Number(session.commandsExecuted || 0)),
      updatedAt: serverTimestamp(),
    };

    if (existing.exists()) {
      await setDoc(docRef, {
        ...basePayload,
        createdAt: existing.data().createdAt,
      });
    } else {
      await setDoc(docRef, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
