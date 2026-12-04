# Chat backend

Node.js and strict TypeScript REST API for authenticated 1:1 chats. PostgreSQL stores users and chat pairs; Firestore stores messages, read receipts and last-seen state. Firebase Authentication verifies callers. Group chats and message edits/deletes are outside scope.

## Setup

Requirements: Node.js 20+, PostgreSQL, Java (for Firebase emulators), and Firebase CLI. Run PostgreSQL with `docker compose up -d`, copy `.env.example` to `.env`, run `npm install`, then `npm run migrate`. Start the Firebase Auth and Firestore emulators with `firebase emulators:start --project demo-chat`, then run `npm run dev`. The emulators use the project ID and ports in `.env.example`. For a real Firebase project, remove emulator host variables, set `FIREBASE_PROJECT_ID`, and configure Application Default Credentials with Firestore access. Never commit credentials.

Create users and obtain ID tokens through Firebase Authentication (the emulator REST API or a Firebase client SDK). Every authenticated request automatically registers the token's Firebase UID as its PostgreSQL user ID. Both participants must make an authenticated request before a chat can be created; `GET /user/<uid>/chats` can be used for registration. Calls require `Authorization: Bearer <ID_TOKEN>`. The acting user ID must equal the token UID, and users can access only their chats.

## API

| Method and path | JSON body or query | Result |
| --- | --- | --- |
| POST `/chat/create` | `{ "userAId": "...", "userBId": "..." }` | `{ "chatId": "..." }`; order independent |
| POST `/chat/:chatId/message/send` | `{ "senderId": "...", "text": "..." }` | Created message, HTTP 201 |
| GET `/chat/:chatId/messages?limit=50` | limit 1–100, default 50 | `{ "messages": [...] }` |
| POST `/chat/:chatId/message/:messageId/read` | `{ "userId": "..." }` | `{ "success": true }` |
| POST `/chat/:chatId/lastseen` | `{ "userId": "...", "messageId": "..." }` | `{ "success": true }` |
| GET `/user/:userId/chats` | | `{ "chats": [{ "chatId": "...", "memberIds": ["...", "..."] }] }` |

Messages return the latest requested number in ascending server timestamp order, with document ID as a tie breaker. Each message includes `id`, `senderId`, `text`, `timestamp` (ISO 8601), and `readBy` (UID to read timestamp). Read calls are idempotent. Last seen can only advance; an older message returns 409. Missing chats are returned as 404 for nonmembers. Validation errors return 400, missing or invalid tokens 401, and identity mismatches 403. `GET /health` is unauthenticated.

Firestore access is server-only: deploy the included deny-all client rules if this backend owns the database. The Admin SDK bypasses those rules. If other applications share the database, merge appropriate rules instead of replacing theirs. Firestore may require an index for the message ordering query; follow the index creation link in the server error if prompted.

Run `npm run build` and `npm test`. Tests exercise the HTTP contract with in-memory dependencies; use PostgreSQL and the Firebase emulators for end-to-end storage verification.
