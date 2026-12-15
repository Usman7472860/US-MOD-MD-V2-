# US MOD MD V2 — Firestore Security Specification

## 1. Data Invariants
1. **Default Deny**: Any unmatched path is denied for both read and write.
2. **Verified Identity**: All writes and admin reads require `request.auth != null && request.auth.token.email_verified == true`.
3. **Admin RBAC**: Admin operations (`bot_logs`, `download_history`, `session_snapshots`, `admins`) require verified bootstrap admin (`muhammadusmanchachar16@gmail.com`) or an existing `/admins/{uid}` document. Users cannot self-assign admin status.
4. **PII Isolation**: `/users/{userId}` documents contain email and profile metadata and are readable/writable only by `userId == request.auth.uid` or verified Admin.
5. **Immutable Audit Fields & Server Timestamps**: `ownerId` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
6. **Strict Schema & ID Hardening**: Every single-document operation validates `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars), `keys().hasAll(...) && keys().hasOnly(...)`, and explicit string `.size()` limits.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read of `/bot_logs`** — no `request.auth`.
2. **Non-admin user attempting to create `/admins/{uid}`** — privilege escalation blocked.
3. **Spoofed admin email with `email_verified: false`** — rejected by `isVerified()`.
4. **Cross-user PII read of `/users/{otherUid}`** — blocked by `isOwner(userId) || isAdmin()`.
5. **Shadow field injection on `/users/{uid}`** (`{ ..., isAdmin: true }`) — blocked by `keys().hasOnly(...)`.
6. **Shadow field injection on `/bot_logs/{id}`** (`{ ..., extraFlag: 1 }`) — blocked by `keys().hasOnly(...)`.
7. **Owner spoofing on `/bot_logs/{id}`** (`ownerId: "victimUid"`) — blocked by `data.ownerId == request.auth.uid`.
8. **ID poisoning on `/bot_logs/{id}`** (`id` containing spaces/slashes or >128 chars) — blocked by `isValidId(logId)`.
9. **Denial-of-Wallet oversized string in `preview`** (`preview.size() > 400`) — blocked by `.size() <= 400`.
10. **Client-forged timestamp on `/bot_logs/{id}`** (`createdAt` != `request.time`) — blocked by temporal integrity check.
11. **Immutable `createdAt` or `ownerId` mutation on `/session_snapshots/{id}` update** — blocked by immutability and `affectedKeys().hasOnly(...)`.
12. **Blanket list query by non-admin on `/download_history`** — blocked by `allow list: if isAdmin()`.
