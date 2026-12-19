import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, connectAuthEmulator, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore, connectFirestoreEmulator } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { getFunctions, connectFunctionsEmulator, httpsCallable } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-functions.js";
import { getStorage, connectStorageEmulator } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js";
import { firebaseConfig as productionConfig } from "./firebase-config.js";

const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
const forceEmulator = local && new URLSearchParams(location.search).has("emulator");
const useEmulators =
  forceEmulator ||
  (local && (!productionConfig?.projectId || productionConfig.projectId === "demo-warpath"));

if (!useEmulators && !productionConfig?.apiKey) {
  document.body.replaceChildren();
  const main = document.createElement("main");
  main.className = "wrap";
  main.innerHTML =
    "<h1>Firebase not configured</h1><p>Run <code>npm run setup:firebase</code> (after <code>npx firebase login</code>) or paste your web app config into <code>public/js/firebase-config.js</code>.</p>";
  document.body.append(main);
  throw new Error("Production Firebase is not configured.");
}

const appConfig = useEmulators
  ? {
      apiKey: "demo-warpath-local",
      authDomain: "localhost",
      projectId: "demo-warpath",
      storageBucket: "demo-warpath.appspot.com",
    }
  : productionConfig;

export const app = initializeApp(appConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app, "us-central1");
export const storage = getStorage(app);

if (useEmulators) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8088);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
}

export function watchUser(handler) {
  return onAuthStateChanged(auth, handler);
}

export function call(name, data) {
  return httpsCallable(functions, name)(data).then((result) => result.data);
}

export function friendlyError(error) {
  const code = String(error?.code || "");
  if (code.includes("email-already-in-use")) return "An account with that email already exists. Sign in instead.";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("invalid-login")) {
    return "Email or password is incorrect.";
  }
  if (code.includes("invalid-email")) return "Enter a valid email address.";
  if (code.includes("weak-password") || code.includes("password-does-not-meet")) {
    return "Use a password of at least 6 characters.";
  }
  if (code.includes("popup-closed")) return "Google sign-in was closed before it finished.";
  const message = String(error?.message || "Something went wrong.")
    .replace(/^FirebaseError:\s*/i, "")
    .replace(/^Firebase:\s*/i, "");
  const extra = message.indexOf(" {");
  return (extra === -1 ? message : message.slice(0, extra)).trim() || "Something went wrong.";
}

export function safeNext(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return "/lobby/";
  }
  return raw;
}

export function setStatus(node, message, kind = "") {
  if (!node) return;
  node.textContent = message || "";
  node.dataset.kind = kind;
}
