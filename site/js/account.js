import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { auth, call, db, friendlyError, safeNext, setStatus, watchUser } from "./client.js";

const status = document.querySelector("#status");
const signedOut = document.querySelector("#signed-out");
const needsName = document.querySelector("#needs-name");
const signedIn = document.querySelector("#signed-in");
const currentName = document.querySelector("#current-name");
const currentAvatar = document.querySelector("#current-avatar");
const continueLink = document.querySelector("#continue");
const currentGamesEl = document.querySelector("#current-games");
const warleadersEl = document.querySelector("#warleaders");
const nameForm = document.querySelector("#name-form");
const profileForm = document.querySelector("#profile-form");
const nameAvatarPreview = document.querySelector("#name-avatar-preview");
const profileAvatarPreview = document.querySelector("#profile-avatar-preview");
const params = new URLSearchParams(location.search);
continueLink.href = safeNext(params.get("next"));

const ACTIVE_PHASES = new Set([
  "lobby",
  "exploration",
  "recruitment",
  "deployment",
  "combat",
  "recovery",
]);

let warleadersUnsub = null;

function show(which) {
  signedOut.classList.toggle("hidden", which !== "out");
  needsName.classList.toggle("hidden", which !== "name");
  signedIn.classList.toggle("hidden", which !== "in");
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "className") node.className = value;
    else if (key === "textContent") node.textContent = value;
    else if (key === "htmlFor") node.htmlFor = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === false || value == null) continue;
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function initials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

function paintAvatar(host, { avatarUrl = "", displayName = "" } = {}) {
  if (!host) return;
  host.replaceChildren();
  const url = String(avatarUrl || "").trim();
  if (url) {
    const img = el("img", { src: url, alt: displayName || "Avatar" });
    img.addEventListener("error", () => {
      host.replaceChildren(el("span", { textContent: initials(displayName) }));
    });
    host.append(img);
    return;
  }
  host.append(el("span", { textContent: initials(displayName) }));
}

function bindAvatarPreview(form, preview) {
  if (!form || !preview) return;
  const nameInput = form.elements.displayName;
  const avatarInput = form.elements.avatarUrl;
  const refresh = () =>
    paintAvatar(preview, {
      avatarUrl: avatarInput?.value || "",
      displayName: nameInput?.value || "",
    });
  nameInput?.addEventListener("input", refresh);
  avatarInput?.addEventListener("input", refresh);
  avatarInput?.addEventListener("change", refresh);
  refresh();
}

async function saveProfile(form) {
  const displayName = String(form.elements.displayName.value || "").trim();
  const avatarUrl = String(form.elements.avatarUrl?.value || "").trim() || null;
  setStatus(status, "Saving profile…");
  await call("updateDisplayName", { displayName, avatarUrl });
  setStatus(status, "Profile saved.");
}

function stopWarleadersWatch() {
  if (warleadersUnsub) {
    warleadersUnsub();
    warleadersUnsub = null;
  }
}

async function loadCurrentGames(profile) {
  if (!currentGamesEl) return;
  const ids = Array.isArray(profile.gameIds) ? profile.gameIds.slice(-30).reverse() : [];
  if (!ids.length) {
    currentGamesEl.replaceChildren(
      el("p", { className: "meta", textContent: "No rooms yet. Create or join one from the lobby." })
    );
    return;
  }
  const snaps = await Promise.all(ids.map((id) => getDoc(doc(db, "games", id)).catch(() => null)));
  const games = [];
  for (let i = 0; i < ids.length; i += 1) {
    const snap = snaps[i];
    if (!snap?.exists()) continue;
    const data = snap.data();
    if (!ACTIVE_PHASES.has(data.phase)) continue;
    games.push({ id: snap.id, ...data });
  }
  if (!games.length) {
    currentGamesEl.replaceChildren(
      el("p", {
        className: "meta",
        textContent: "No active rooms. Finished games stay off this list.",
      })
    );
    return;
  }
  const list = el("ul", { className: "account-game-list" });
  for (const game of games) {
    const level = game.level == null ? "level unset" : `L${game.level}`;
    const seat = game.members?.[auth.currentUser?.uid]?.seat;
    const role = game.members?.[auth.currentUser?.uid]?.role;
    const item = el("li", { className: "account-game" });
    const link = el("a", { href: `/vtt/?game=${game.id}`, className: "account-game__link" });
    const phaseLabel = game.phase === "recovery" ? "recovery (finish outcomes)" : game.phase;
    link.append(
      el("strong", { textContent: `Room ${game.id.slice(0, 8)}…` }),
      el("span", {
        className: "meta",
        textContent: `${phaseLabel} · ${level} · ${role || "member"}${seat != null ? ` · seat ${seat}` : ""}`,
      })
    );
    const leave = el("button", {
      type: "button",
      className: "secondary account-game__leave",
      textContent: "Leave",
    });
    leave.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      leave.disabled = true;
      try {
        await call("leaveGame", { gameId: game.id });
        item.remove();
        if (!list.children.length) {
          currentGamesEl.replaceChildren(
            el("p", {
              className: "meta",
              textContent: "No active rooms. Finished games stay off this list.",
            })
          );
        }
        setStatus(status, "Left room.");
      } catch (error) {
        leave.disabled = false;
        setStatus(status, friendlyError(error), "error");
      }
    });
    item.append(link, leave);
    list.append(item);
  }
  currentGamesEl.replaceChildren(list);
}

function watchWarleaders(uid) {
  stopWarleadersWatch();
  if (!warleadersEl) return;
  warleadersUnsub = onSnapshot(
    query(collection(db, "warleaders"), where("ownerUid", "==", uid)),
    (snapshot) => {
      if (snapshot.empty) {
        warleadersEl.replaceChildren(
          el("p", {
            className: "meta",
            textContent: "No warleaders yet. Import one from an army.",
          }),
          el("p", {}, [el("a", { href: "/armies/" }, ["Go to armies →"])])
        );
        return;
      }
      const rows = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
      const grid = el("ul", { className: "unit-grid unit-grid--compact" });
      for (const wl of rows) {
        const stats = wl.normalizedStats || {};
        const name = stats.name || "Warleader";
        const card = el("li", { className: "unit-card unit-card--warleader" });
        const media = el("div", { className: "unit-card__media" });
        if (wl.imageUrl) {
          const img = el("img", { src: wl.imageUrl, alt: name });
          img.addEventListener("error", () => {
            img.remove();
            media.append(el("span", { className: "unit-card__fallback", textContent: initials(name) }));
          });
          media.append(img);
        } else {
          media.append(el("span", { className: "unit-card__fallback", textContent: initials(name) }));
        }
        media.append(
          el("span", {
            className: "unit-card__level",
            textContent: `L${wl.level ?? stats.level ?? "?"}`,
          })
        );
        const body = el("div", { className: "unit-card__body" });
        body.append(el("h4", { textContent: name }));
        body.append(
          el("p", {
            className: "meta",
            textContent: [stats.className || wl.className || "—", wl.hasAnimalCompanion ? "animal companion" : null]
              .filter(Boolean)
              .join(" · "),
          })
        );
        if (wl.notes) {
          body.append(el("p", { className: "meta", textContent: wl.notes }));
        }
        body.append(
          el("p", { className: "meta" }, [
            el("a", { href: `/warleaders/?id=${wl.id}`, target: "_blank", rel: "noopener" }, [
              "Open statblock",
            ]),
            wl.armyId
              ? el("span", {}, [" · ", el("a", { href: `/armies/?id=${wl.armyId}` }, ["Open army"])])
              : null,
          ].filter(Boolean))
        );
        card.append(media, body);
        grid.append(card);
      }
      warleadersEl.replaceChildren(grid);
    },
    (error) => setStatus(status, friendlyError(error), "error")
  );
}

async function refresh(user) {
  if (!user) {
    stopWarleadersWatch();
    show("out");
    return;
  }
  const profileSnap = await getDoc(doc(db, "users", user.uid));
  const profile = profileSnap.exists() ? profileSnap.data() : {};
  const name = profile.displayName || "";
  if (!name) {
    stopWarleadersWatch();
    show("name");
    paintAvatar(nameAvatarPreview, { displayName: nameForm?.elements.displayName?.value || "" });
    return;
  }
  currentName.textContent = name;
  paintAvatar(currentAvatar, { avatarUrl: profile.avatarUrl, displayName: name });
  if (profileForm) {
    profileForm.elements.displayName.value = name;
    profileForm.elements.avatarUrl.value = profile.avatarUrl || "";
    paintAvatar(profileAvatarPreview, { avatarUrl: profile.avatarUrl, displayName: name });
  }
  show("in");
  await loadCurrentGames(profile);
  watchWarleaders(user.uid);
}

watchUser((user) => {
  refresh(user).catch((error) => setStatus(status, friendlyError(error), "error"));
});

bindAvatarPreview(nameForm, nameAvatarPreview);
bindAvatarPreview(profileForm, profileAvatarPreview);

document.querySelector("#email-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus(status, "Signing in…");
  try {
    await signInWithEmailAndPassword(auth, event.target.email.value.trim(), event.target.password.value);
    setStatus(status, "");
  } catch (error) {
    setStatus(status, friendlyError(error), "error");
  }
});

document.querySelector("#create-account").addEventListener("click", async () => {
  const form = document.querySelector("#email-form");
  if (!form.reportValidity()) return;
  setStatus(status, "Creating account…");
  try {
    await createUserWithEmailAndPassword(auth, form.email.value.trim(), form.password.value);
    setStatus(status, "");
  } catch (error) {
    setStatus(status, friendlyError(error), "error");
  }
});

document.querySelector("#google").addEventListener("click", async () => {
  setStatus(status, "Opening Google sign-in…");
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
    setStatus(status, "");
  } catch (error) {
    setStatus(status, friendlyError(error), "error");
  }
});

nameForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await saveProfile(nameForm);
    await refresh(auth.currentUser);
  } catch (error) {
    setStatus(status, friendlyError(error), "error");
  }
});

profileForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await saveProfile(profileForm);
    await refresh(auth.currentUser);
  } catch (error) {
    setStatus(status, friendlyError(error), "error");
  }
});

document.querySelector("#sign-out").addEventListener("click", async () => {
  stopWarleadersWatch();
  await signOut(auth);
  setStatus(status, "Signed out.");
});
