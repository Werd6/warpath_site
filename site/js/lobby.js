import { collection, onSnapshot, query, where } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { auth, call, db, friendlyError, setStatus, watchUser } from "./client.js";

const status = document.querySelector("#status");
const rooms = document.querySelector("#rooms");

watchUser((user) => {
  if (!user) {
    location.href = "/account/?next=/lobby/";
    return;
  }
  const roomsQuery = query(collection(db, "games"), where("memberUids", "array-contains", user.uid));
  onSnapshot(
    roomsQuery,
    (snapshot) => {
      if (snapshot.empty) {
        rooms.textContent = "No rooms yet.";
        return;
      }
      rooms.replaceChildren();
      const list = document.createElement("ul");
      snapshot.docs
        .sort((a, b) => (b.data().revision || 0) - (a.data().revision || 0))
        .forEach((game) => {
          const item = document.createElement("li");
          const link = document.createElement("a");
          link.href = `/vtt/?game=${game.id}`;
          const data = game.data();
          const level = data.level == null ? "level unset" : `level ${data.level}`;
          link.textContent = `${data.phase} · ${level} · ${data.memberUids.length}/2 · revision ${data.revision}`;
          item.append(link);
          list.append(item);
        });
      rooms.append(list);
    },
    (error) => setStatus(status, friendlyError(error), "error")
  );
});

document.querySelector("#create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const raw = event.target.level.value;
  const payload = {};
  if (raw !== "") payload.level = Number(raw);
  setStatus(status, "Creating room…");
  try {
    const created = await call("createGame", payload);
    location.href = `/vtt/?game=${created.gameId}`;
  } catch (error) {
    setStatus(status, friendlyError(error), "error");
  }
});

document.querySelector("#join-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus(status, "Joining…");
  try {
    const joined = await call("joinGame", { code: event.target.code.value.trim() });
    location.href = `/vtt/?game=${joined.gameId}`;
  } catch (error) {
    setStatus(status, friendlyError(error), "error");
  }
});
