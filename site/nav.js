(function () {
  const shell = document.querySelector(".site-shell");
  const toggle = document.querySelector("[data-nav-toggle]");

  if (!toggle || !shell) return;

  toggle.addEventListener("click", () => {
    const isOpen = shell.classList.toggle("nav-open");
    toggle.setAttribute("aria-expanded", String(isOpen));
  });

  document.querySelectorAll(".nav-links a").forEach((link) => {
    link.addEventListener("click", () => {
      shell.classList.remove("nav-open");
      toggle.setAttribute("aria-expanded", "false");
    });
  });
})();
