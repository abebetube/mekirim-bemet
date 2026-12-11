import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInAnonymously, signOut } from "firebase/auth";
import { connectDatabaseEmulator, getDatabase } from "firebase/database";

const firebaseConfig = {
  apiKey: "AIzaSyBIrxzSQR1k01K-Ce91qq5vMfjLmz2Qpuk",
  authDomain: "abe-ha.firebaseapp.com",
  databaseURL: "https://abe-ha-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "abe-ha",
  storageBucket: "abe-ha.firebasestorage.app",
  messagingSenderId: "467063040700",
  appId: "1:467063040700:web:b2019ea8004fe7563f3eb9"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);

let anonymousSignIn;

if (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === "true") {
  const emulatorHost = import.meta.env.VITE_FIREBASE_EMULATOR_HOST || "127.0.0.1";
  connectAuthEmulator(auth, `http://${emulatorHost}:9099`, { disableWarnings: true });
  connectDatabaseEmulator(db, emulatorHost, 9000);
}

export const ensureAnonymousUser = () => {
  if (auth.currentUser?.isAnonymous) return Promise.resolve(auth.currentUser);
  if (!anonymousSignIn) {
    anonymousSignIn = auth.authStateReady()
      .then(async () => {
        if (auth.currentUser?.isAnonymous) return auth.currentUser;
        if (auth.currentUser) await signOut(auth);
        const credential = await signInAnonymously(auth);
        return credential.user;
      })
      .finally(() => {
        anonymousSignIn = null;
      });
  }
  return anonymousSignIn;
};
