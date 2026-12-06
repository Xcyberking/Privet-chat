import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// Firebase web config is public by design (security comes from Firestore rules),
// but you can override every value with VITE_FIREBASE_* variables in Vercel.
const env = import.meta.env;

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyAGkL7KHdJTpJYZRpV5QzLs2mmnb2Fk2Sk',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'store-database-7.firebaseapp.com',
  databaseURL:
    env.VITE_FIREBASE_DATABASE_URL ||
    'https://store-database-7-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'store-database-7',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || 'store-database-7.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '589656994548',
  appId: env.VITE_FIREBASE_APP_ID || '1:589656994548:web:dec75d223a6cb57f0c64a1',
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || 'G-0F9MRM61LS',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
