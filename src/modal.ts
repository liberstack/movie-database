import type { OMDbDetail } from "./types.js";
import { buildDetailHTML } from "./detail.js";

// ─── State ────────────────────────────────────────────────

let previouslyFocused: HTMLElement | null = null;

// ─── Internal ─────────────────────────────────────────────

function onKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape") { closeModal(); return; }
  if (e.key === "Tab")    trapFocus(e);
}

/** Mantém o Tab circulando dentro do modal enquanto ele está aberto. */
function trapFocus(e: KeyboardEvent): void {
  const overlay = document.getElementById("movie-modal-overlay");
  if (!overlay) return;

  const focusable = overlay.querySelectorAll<HTMLElement>(
    "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"
  );
  if (!focusable.length) return;

  const first  = focusable[0];
  const last   = focusable[focusable.length - 1];
  const active = document.activeElement;

  if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

// ─── Public API ───────────────────────────────────────────

export function openModal(movie: OMDbDetail): void {
  let overlay = document.getElementById("movie-modal-overlay") as HTMLDivElement | null;

  if (!overlay) {
    overlay           = document.createElement("div");
    overlay.id        = "movie-modal-overlay";
    overlay.className = "movie-modal-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "modal-title");
    document.body.appendChild(overlay);
    overlay.addEventListener("click", e => {
      if (e.target === overlay) closeModal();
    });
  }

  if (!overlay.classList.contains("open")) {
    previouslyFocused = document.activeElement as HTMLElement | null;
  }

  overlay.innerHTML = buildDetailHTML(movie);

  const closeBtn = document.getElementById("modal-close-btn") as HTMLButtonElement;
  closeBtn.addEventListener("click", closeModal);

  const posterImg = document.getElementById("modal-poster-img") as HTMLImageElement | null;
  if (posterImg) {
    posterImg.addEventListener("error", () => {
      const wrapper = posterImg.parentElement;
      if (wrapper) {
        wrapper.innerHTML = `<div class="movie-modal-poster-placeholder">No poster</div>`;
      }
    }, { once: true });
  }

  document.body.style.overflow = "hidden"; // trava o scroll da página por trás

  requestAnimationFrame(() => {
    overlay!.classList.add("open");
    closeBtn.focus();
  });
  document.addEventListener("keydown", onKeydown);
}

export function closeModal(): void {
  const overlay = document.getElementById("movie-modal-overlay");
  if (!overlay) return;

  overlay.classList.remove("open");
  document.removeEventListener("keydown", onKeydown);
  document.body.style.overflow = "";

  previouslyFocused?.focus();
  previouslyFocused = null;
}
