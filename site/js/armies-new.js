import { call, friendlyError, setStatus, watchUser } from "./client.js";

const status = document.querySelector("#status");
const form = document.querySelector("#create-form");

watchUser((user) => {
  if (!user) location.href = "/account/?next=/armies/new/";
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus(status, "Rolling seed…");
  try {
    const created = await call("createArmy", {
      level: Number(form.level.value),
      rollSeed: true,
    });
    location.href = `/armies/?id=${created.armyId}`;
  } catch (error) {
    setStatus(status, friendlyError(error), "error");
  }
});
