import type { OMDbDetail } from "./types.js";
import { escapeHtml, hasValue } from "./utils.js";

// ─── Helper ───────────────────────────────────────────────

export function field(label: string, value: string | undefined): string {
  if (!hasValue(value)) return "";
  return `
    <div class="detail-block">
      <span class="detail-label">${escapeHtml(label)}</span>
      <p class="detail-value">${escapeHtml(value)}</p>
    </div>
  `;
}

// ─── Build modal HTML ─────────────────────────────────────
// Todo texto vindo da API passa por escapeHtml antes de entrar no template.

export function buildDetailHTML(movie: OMDbDetail): string {
  const ratings = (movie.Ratings ?? []).map(r => `
    <div class="rating-chip">
      <span class="rating-source">${escapeHtml(r.Source.replace("Internet Movie Database", "IMDb"))}</span>
      <span class="rating-value">${escapeHtml(r.Value)}</span>
    </div>
  `).join("");

  const poster = hasValue(movie.Poster)
    ? `<div class="movie-modal-poster"><img id="modal-poster-img" src="${escapeHtml(movie.Poster)}" alt="${escapeHtml(movie.Title)} poster" referrerpolicy="no-referrer" loading="lazy"></div>`
    : `<div class="movie-modal-poster"><div class="movie-modal-poster-placeholder">No poster</div></div>`;

  const meta = [movie.Year, movie.Runtime, movie.Rated, movie.Country]
    .filter(hasValue)
    .map(escapeHtml)
    .join(" &middot; ");

  return `
    <div class="movie-modal">
      <div class="movie-modal-header">
        <span class="movie-modal-title" id="modal-title">${escapeHtml(movie.Title)}</span>
        <button type="button" class="movie-modal-close" id="modal-close-btn" aria-label="Close">&#x2715;</button>
      </div>
      <div class="movie-modal-meta">${meta}</div>
      <div class="movie-modal-body">
        ${poster}
        <div class="movie-modal-info">
          ${field("Plot",       movie.Plot)}
          ${field("Director",   movie.Director)}
          ${field("Cast",       movie.Actors)}
          ${field("Genre",      movie.Genre)}
          ${field("Awards",     movie.Awards)}
          ${field("Box Office", movie.BoxOffice)}
          ${ratings ? `
            <div class="detail-block">
              <span class="detail-label">Ratings</span>
              <div class="movie-modal-ratings">${ratings}</div>
            </div>
          ` : ""}
        </div>
      </div>
    </div>
  `;
}
