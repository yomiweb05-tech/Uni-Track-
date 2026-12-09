# UniTrack Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Departmental Isolation**: Non-super-admin users can only read and list records (`assets`, `inventory`, `locations`, `stockTransactions`, `activityLogs`, `users`) whose `departmentId` matches their own verified `/users/{uid}` document's `departmentId`.
2. **Privilege Escalation Prevention**: Self-registered users in `/users/{uid}` must have `role == 'staff_member'` and `isActive == true`, and cannot mutate `role`, `isActive`, or `uid` via self-updates. Only `isAdmin()` (bootstrapped super-admin email with verified token OR existing `/admins/{uid}` document) can promote roles or manage `/admins/{uid}`.
3. **PII Isolation**: User email addresses reside exclusively in `/users/{userId}/private/info`, readable only by the document owner or `isAdmin()`.
4. **Immutable Audit & Stock Ledgers**: `stockTransactions` and `activityLogs` are append-only (`allow update, delete: if false`). Every `stockTransactions` creation requires atomic sync with `/inventory/{inventoryItemId}` (`existsAfter`).
5. **Request Terminal State Locking**: `requests` can only be created with `status == 'pending'`, `requesterId == request.auth.uid`, and can only transition from `'pending'` to `'approved'` or `'rejected'` by a verified writer (`super_admin`, `departmental_admin`, `inventory_officer`) in the same department. Once approved or rejected, requests are locked against further updates.
6. **Temporal Integrity & Path Hardening**: All document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), all strings enforce explicit `.size()` bounds, and all `createdAt`/`updatedAt` timestamps must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated List**: Anonymous read on `/assets` without `request.auth`.
2. **Self-Assigned Admin**: Creating `/users/{uid}` with `role: 'super_admin'` as a normal non-admin user.
3. **Role Escalation Update**: Updating own `/users/{uid}` document to change `role` from `'staff_member'` to `'inventory_officer'`.
4. **Shadow Ghost Field**: Creating `/assets/{assetId}` with all valid fields plus an extra `isVerifiedAdmin: true` field.
5. **Cross-Department Asset Read/Write**: A `Computer Science` officer creating an asset with `departmentId: 'medicine'`.
6. **Spoofed Email Unverified**: Auth token matching admin email but `email_verified: false` attempting admin write on `/departments/{deptId}`.
7. **PII Blanket Read**: Authenticated non-admin user reading `/users/{otherUid}/private/info`.
8. **ID Poisoning**: Creating `/assets/../../bad_id` or a 1,500-character document ID.
9. **Client Timestamp Forgery**: Creating `/activityLogs/{logId}` with a backdated `createdAt` (`!= request.time`).
10. **Terminal State Bypass**: Updating a `requests/{requestId}` whose existing status is already `'approved'` back to `'pending'`.
11. **Orphaned Asset Write**: Creating an asset referencing a non-existent `locationId` or `categoryId`.
12. **Audit Log Tampering**: Updating or deleting an existing `/activityLogs/{logId}` or `/stockTransactions/{txId}` entry.
