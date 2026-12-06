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
