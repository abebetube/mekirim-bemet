import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import { getDatabase } from "firebase/database";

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
export const ensureAnonymousUser = () => signInAnonymously(auth);
