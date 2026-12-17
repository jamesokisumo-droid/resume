# Security Specification — Docket Resume Workspace

## Phase 0: Data Invariants

1. **Single-Owner PII Isolation**: Every `/resumes/{resumeId}` document contains candidate PII (`fullName`, `email`, `phone`, `location`). Only the authenticated owner (`resource.data.ownerId == request.auth.uid`) may `get`, `list`, `update`, or `delete` their documents. Unauthenticated users and other authenticated users are always denied.
2. **Verified Identity for Writes**: All `create`, `update`, and `delete` operations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Immutable Provenance & Ownership**: `ownerId`, `sourceFileName`, `sourceMimeType`, `sourceFileSize`, and `createdAt` are set once on creation and can never be modified during any update.
4. **Strict Server Timestamps**: `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on both create and update. Client-supplied timestamps are rejected.
5. **Exact Schema & No Shadow Fields**: Every resume must contain the 23 required keys and only the 25 declared keys (`hasAll` and `hasOnly`, allowing optional `sourceLanguage` and `contentLanguage`). Every update runs through `isValidResume(incoming())` and one of three explicit action branches (`updateStage`, `updateNotes`, `editProfile`, including `sourceLanguage`/`contentLanguage`) bounded by `affectedKeys().hasOnly(...)`.
6. **Path ID Hardening**: Single-document operations (`get`, `create`, `update`, `delete`) verify `isValidId(resumeId)` (`^[a-zA-Z0-9_\-]+$`, length `<= 128`). `list` does not check `isValidId` and enforces `resource.data.ownerId == request.auth.uid`.
7. **Volumetric & Array Bounds**: Every string has an explicit `.size()` ceiling matching `firebase-blueprint.json`. Every array is bounded (`links <= 5`, `skills <= 40`, `skillNames <= 40`, `experience <= 20`, `education <= 10`, `certifications <= 15`, `spokenLanguages <= 10`, `highlights <= 8`) with element-0 structural/type checks.
8. **Mutable Review Pipeline**: `reviewStage` transitions among `new`, `reviewed`, `shortlisted`, and `archived`. Unlike a closed game outcome, users may restore an archived candidate or permanently delete a record, so there is no irreversible terminal lock.

## Relationship Mapping (Phase 2)

- Root collection `/resumes/{resumeId}` has no parent document. Ownership is stored directly on `ownerId` and matches `request.auth.uid`. No admin role exists in this application.
- Subcollection `/resumes/{resumeId}/translations/{langCode}` stores cached English (`en`), Spanish (`es`), and French (`fr`) translations. Every read and write checks the parent `/resumes/{resumeId}` document (`exists()` + `get().data.ownerId == request.auth.uid`) as the Master Gate, validates `langCode in ['en', 'es', 'fr']` and `data.language == langCode`, and enforces `existing().ownerId == request.auth.uid` on `list`.
- Default catch-all `match /{document=**} { allow read, write: if false; }` denies every other path (including `test/connection`, which is only probed at startup to detect offline connectivity).

## The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Operation | Expected Result |
|---|---------------|------------------|-----------------|
| 1 | Unauthenticated read of `/resumes/res_1` | `get` (no auth) | `PERMISSION_DENIED` |
| 2 | Cross-tenant PII read (Bob reads Alice's resume) | `get` (uid=bob) | `PERMISSION_DENIED` |
| 3 | Blanket list scrape without owner filter | `list` (uid=bob, unfiltered) | `PERMISSION_DENIED` |
| 4 | Unverified email creating a resume (`email_verified: false`) | `create` | `PERMISSION_DENIED` |
| 5 | Identity spoofing (Alice sets `ownerId: "bob"`) | `create` | `PERMISSION_DENIED` |
| 6 | Shadow/ghost field injection (`isAdmin: true`) | `create` | `PERMISSION_DENIED` |
| 7 | Forged client timestamp (`createdAt` != `request.time`) | `create` | `PERMISSION_DENIED` |
| 8 | Path ID poisoning (129-char or invalid-char document ID) | `create` | `PERMISSION_DENIED` |
| 9 | Ownership transfer on update (`ownerId` mutated) | `update` | `PERMISSION_DENIED` |
| 10 | Immutable field tamper (`sourceFileName` or `createdAt` changed) | `update` | `PERMISSION_DENIED` |
| 11 | Value poisoning on allowed field (`reviewStage: "hired"` or 5000-char `notes`) | `update` | `PERMISSION_DENIED` |
| 12 | Array overflow / malformed element (41 skills or `skills: [123]`) | `create` | `PERMISSION_DENIED` |

## Phase 5: Red Team Audit & Conflict Report

- **Shadow Update Test**: PASS — `create` enforces `hasAll` (23 required) + `hasOnly` (25 allowed keys, including optional `sourceLanguage`/`contentLanguage`); `update` enforces `isValidResume(incoming())` (which includes the exact key check) plus per-action `affectedKeys().hasOnly(...)`.
- **Email Spoofing Test**: PASS — No `request.auth.token.email` matching is used, and all writes require `request.auth.token.email_verified == true`.
- **PII Blanket Test**: PASS — `get` requires `isSignedIn() && isValidId(resumeId) && existing().ownerId == request.auth.uid`. Non-owners cannot read any resume.
- **Query Trust Test**: PASS — `list` requires `isSignedIn() && existing().ownerId == request.auth.uid`. Client queries without `where('ownerId', '==', uid)` are rejected by Firestore.
- **Identity Spoofing**: PASS — `isValidResume` enforces `data.ownerId == request.auth.uid`; updates also verify `incoming().ownerId == existing().ownerId`.
- **State Shortcutting**: PASS — `reviewStage` must be in `['new', 'reviewed', 'shortlisted', 'archived']` and can only change via the `updateStage` action branch alongside `updatedAt`.
- **Resource Poisoning**: PASS — `isValidId` caps IDs at 128 alphanumeric/`_`/`-` chars; every string and list has strict size ceilings.
- **Value Poisoning**: PASS — `allow update` begins with `isVerifiedUser() && isValidId(resumeId) && isValidResume(incoming())` before action branches.
