# Privet Chat

React + Vite chat application using Firebase Authentication and Cloud Firestore.

## 1. Configure Firebase

Create a Firebase Web App and add the following variables to a local `.env` file in this `project/` directory. For Vercel, add them under **Project → Settings → Environment Variables**, then redeploy.

```env
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_DATABASE_URL=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_MEASUREMENT_ID=
VITE_ADMIN_EMAIL=admin@example.com
```

Only the first six values (API key, auth domain, project ID, storage bucket, sender ID and app ID) are required by this app. Database URL and measurement ID are optional.

## 2. Enable sign-in providers

In Firebase Console → Authentication → Sign-in method, enable:
- Email/Password
- Google

For Google sign-in, add your deployed hostname (for example, `your-project.vercel.app`) to Authentication → Settings → Authorized domains. Also configure the OAuth consent screen / support email in the Google provider settings.

## 3. Firestore

Create a Cloud Firestore database and configure rules for the app's `users`, `chats`, `requests`, and message data. The client requires authenticated users to read/write only the records they are permitted to access. Do not use open production rules such as `allow read, write: if true`.

## 4. Run locally

```bash
npm install
cp .env.example .env
# Fill in the Firebase values in .env
npm run dev
```

Build with `npm run build`; check code with `npm run lint`.

## Security note

Firebase web configuration is client-side configuration, not a server secret. The `VITE_` variables are exposed to the browser at build time. Never place Firebase Admin SDK credentials, service-account JSON, private keys, or other server secrets in these variables.


## 5. Admin panel and chat auto-delete

Set `VITE_ADMIN_EMAIL` in the Vercel environment variables to the exact admin sign-in email. This displays the ADMIN badge and the admin panel entry in the UI. The same email must be configured on the trusted Cloud Functions side; the frontend variable alone does not grant permissions.

Deploy the secure backend from the `project/` directory:

```bash
npm install -g firebase-tools
cd project/functions
npm install
cp .env.example .env
# Edit .env and set ADMIN_EMAIL to the same address as VITE_ADMIN_EMAIL
cd ..
firebase login
firebase use --add
firebase deploy --only functions
```

The Cloud Functions use Firebase Admin SDK to enable/disable Authentication accounts and permanently delete a user's Auth account, profile, chats, nested messages, and requests. Admin actions are verified server-side against `ADMIN_EMAIL`; the configured admin account cannot be disabled or deleted from the panel.

Users can set a chat auto-delete timer in Settings (0 turns it off; 1–8760 hours sets it). Expiry is stored in Firestore and processed by an hourly scheduled Cloud Function, so it runs even when the user is offline. Scheduled Functions require a Firebase project on the Blaze billing plan and may incur Google Cloud charges. Check Firebase/Google Cloud pricing before deploying.

## 6. Firestore security

Use production Firestore rules that restrict profile, chat, request and message access to authenticated users and chat participants. Cloud Functions bypass client rules using the Admin SDK. Never expose service-account credentials in Vite variables or the browser.

## 7. Internal bot platform

Privet-chat includes an in-app bot manager. These bots run **only inside Privet-chat**; this feature does not connect to Telegram or send messages to external services.

- Every signed-in user can create and manage their own bots.
- The configured admin sees the **BotFather** owner panel and can view/manage all bots.
- Bot usernames are unique. Bot tokens are generated on creation and regeneration; only a SHA-256 hash is stored server-side, and the raw token is shown once.
- Bots support `/start`, `/help`, custom text commands, keyword auto-replies, welcome messages, and a fallback response.
- Users can discover active public bots and test/chat with them inside the Bots screen.
- Server-side Cloud Functions enforce bot ownership and admin permissions. Do not add client-side Firestore write access to the `internalBots` collection.

Set the same admin email in both places:
- Vercel: `VITE_ADMIN_EMAIL`
- `project/functions/.env`: `ADMIN_EMAIL`

Then deploy the updated functions from `project/`:

```bash
cd project/functions
npm install
cd ..
firebase deploy --only functions
```

The frontend deploy is handled by the existing Vercel project. Bot operations will show a Functions deployment error until the updated Cloud Functions are deployed.
