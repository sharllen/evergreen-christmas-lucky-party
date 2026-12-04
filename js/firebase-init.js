// Firebase SDK v11 (Modular ESM via Google CDN - 無需安裝 Node/打包工具即可直接部署 Netlify)
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  query,
  orderBy,
  limit
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyDOmiV1Si2NQonGTRosqIC9AhFjfMC59wQ",
  authDomain: "evergreen-game-9ec36.firebaseapp.com",
  projectId: "evergreen-game-9ec36",
  storageBucket: "evergreen-game-9ec36.firebasestorage.app",
  messagingSenderId: "577372215821",
  appId: "1:577372215821:web:c8b1d3bb1b5a981e54d344",
  measurementId: "G-VRK56H393H"
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

export {
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  query,
  orderBy,
  limit,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
};
