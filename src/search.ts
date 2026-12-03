import { openModal } from "./modal.js";
import { CONCURRENCY, OmdbApiError, fetchDetail, fetchIds } from "./api.js";
import { hasValue, mapLimit } from "./utils.js";
import type { OMDbDetail } from "./types.js";

// ─── Constants ────────────────────────────────────────────

const GENRES = [
  "Action", "Adventure", "Animation", "Biography", "Comedy",
  "Crime", "Documentary", "Drama", "Family", "Fantasy",
  "Film-Noir", "History", "Horror", "Music", "Musical",
  "Mystery", "Romance", "Sci-Fi", "Sport", "Thriller", "War", "Western",
];

const COUNTRIES: { label: string; match: string }[] = [
  { label: "USA",          match: "United States" },
  { label: "UK",           match: "United Kingdom" },
  { label: "Japan",        match: "Japan"          },
  { label: "France",       match: "France"         },
  { label: "Germany",      match: "Germany"        },
  { label: "Italy",        match: "Italy"          },
  { label: "Soviet Union", match: "Soviet Union"   },
  { label: "Australia",    match: "Australia"      },
  { label: "Canada",       match: "Canada"         },
  { label: "Spain",        match: "Spain"          },
  { label: "South Korea",  match: "South Korea"    },
  { label: "China",        match: "China"          },
  { label: "India",        match: "India"          },
  { label: "Brazil",       match: "Brazil"         },
  { label: "Mexico",       match: "Mexico"         },
  { label: "Argentina",    match: "Argentina"      },
  { label: "Sweden",       match: "Sweden"         },
  { label: "Denmark",      match: "Denmark"        },
  { label: "Poland",       match: "Poland"         },
];

// ─── State ────────────────────────────────────────────────

let currentSelectedLi: HTMLLIElement | null = null;

// Busca em andamento. Iniciar uma busca nova aborta a anterior, então
// duas buscas nunca escrevem na mesma lista ao mesmo tempo.
let currentController: AbortController | null = null;

// ─── Helpers ──────────────────────────────────────────────

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento #${id} não encontrado`);
  return el as T;
}

function setStatus(msg: string, isError: boolean): void {
  const el = document.getElementById("status-msg");
  if (!el) return;
  el.textContent = msg;
  el.className   = isError ? "error" : "";
}

// ─── Filtering ────────────────────────────────────────────

function matchesFilters(
  movie:      OMDbDetail,
  genreVal:   string,
  countryVal: string,
  startYear:  number | null,
  endYear:    number | null
): boolean {
  if (startYear && endYear) {
    const y = parseInt(movie.Year, 10);
    if (isNaN(y) || y < startYear || y > endYear) return false;
  }

  if (genreVal && !movie.Genre?.toLowerCase().includes(genreVal.toLowerCase())) return false;

  if (countryVal) {
    const movieCountries = (movie.Country ?? "").split(",").map(c => c.trim().toLowerCase());
    if (!movieCountries.some(c => c.includes(countryVal.toLowerCase()))) return false;
  }

  return true;
}

// ─── Rendering ────────────────────────────────────────────

function renderMovieLi(movie: OMDbDetail, listEl: HTMLUListElement): void {
  const li  = document.createElement("li");
  const btn = document.createElement("button");
  btn.type      = "button";
  btn.className = "movie-btn";

  const title = document.createElement("span");
  title.className   = "movie-title";
  title.textContent = movie.Title;

  const metaParts = [movie.Year, movie.Runtime].filter(hasValue);
  if (hasValue(movie.imdbRating)) metaParts.push(`\u2605 ${movie.imdbRating}`);

  const meta = document.createElement("span");
  meta.className   = "movie-meta";
  meta.textContent = metaParts.join(" \u00b7 ");

  btn.append(title, meta);
  li.appendChild(btn);

  btn.addEventListener("click", () => {
    currentSelectedLi?.classList.remove("active");
    li.classList.add("active");
    currentSelectedLi = li;
    openModal(movie);
  });

  listEl.appendChild(li);
}

// ─── Search orchestration ─────────────────────────────────

async function searchMovies(
  title:      string,
  type:       string,
  genreVal:   string,
  countryVal: string
): Promise<void> {
  currentController?.abort();
  const controller = new AbortController();
  currentController = controller;
  const { signal } = controller;

  const decadeFilter  = byId<HTMLSelectElement>("decade-filter");
  const resultsEl     = byId<HTMLUListElement>("results");
  const resultCountEl = byId<HTMLSpanElement>("result-count");

  const startYear = decadeFilter.value ? parseInt(decadeFilter.value, 10) : null;
  const endYear   = startYear ? startYear + 9 : null;

  currentSelectedLi = null;
  setStatus("Searching...", false);
  resultsEl.innerHTML       = "";
  resultCountEl.textContent = "";

  try {
    const { ids, failedRequests } = await fetchIds(title, type, startYear, endYear, signal);
    if (signal.aborted) return; // uma busca mais nova assumiu

    if (!ids.length) {
      setStatus("No results found.", true);
      resultsEl.innerHTML = `<li class="empty-state">No results.</li>`;
      return;
    }

    setStatus(`Loading details for ${ids.length} results...`, false);

    const details = await mapLimit(ids, CONCURRENCY, id => fetchDetail(id, signal), signal);
    if (signal.aborted) return;

    const failedCount = details.filter(d => d === null).length;

    const results = details
      .filter((d): d is OMDbDetail => d !== null)
      .filter(d => matchesFilters(d, genreVal, countryVal, startYear, endYear))
      .sort((a, b) => (parseFloat(b.imdbRating) || 0) - (parseFloat(a.imdbRating) || 0));

    if (!results.length) {
      setStatus("No results found for those filters.", true);
      resultsEl.innerHTML = `<li class="empty-state">No results.</li>`;
      return;
    }

    const countMsg = `${results.length} result${results.length !== 1 ? "s" : ""}`;
    resultCountEl.textContent = countMsg;

    const warnings: string[] = [];
    if (failedCount > 0)    warnings.push(`${failedCount} failed to load`);
    if (failedRequests > 0) warnings.push(`${failedRequests} search request(s) failed`);

    setStatus(warnings.length ? `${countMsg} (${warnings.join(", ")})` : "", warnings.length > 0);
    results.forEach(m => renderMovieLi(m, resultsEl));

  } catch (err) {
    if (signal.aborted) return;
    if (err instanceof OmdbApiError) {
      setStatus(`OMDb: ${err.message}`, true);
      return;
    }
    console.error(err);
    setStatus("Connection error.", true);
  } finally {
    if (currentController === controller) currentController = null;
  }
}

// ─── Page render ──────────────────────────────────────────

export function renderSearch(app: HTMLElement): void {
  currentSelectedLi = null;
  currentController?.abort();
  currentController = null;

  const genreOptions   = `<option value="">All genres</option>` +
    GENRES.map(g => `<option value="${g}">${g}</option>`).join("");

  const countryOptions = `<option value="">All countries</option>` +
    COUNTRIES.map(c => `<option value="${c.match}">${c.label}</option>`).join("");

  app.innerHTML = `
    <div class="search-area">
      <h2>Search database</h2>

      <div class="search-block">
        <label class="search-label" for="search">Title</label>
        <input id="search" type="text"
          placeholder="e.g. Blade Runner, The Godfather, Metropolis..."
          autocomplete="off" />
      </div>

      <div class="search-block search-block--divided">
        <span class="search-label" id="filters-label">Filters</span>
        <div class="search-filters-grid" role="group" aria-labelledby="filters-label">
          <select id="type-filter" aria-label="Type">
            <option value="">All types</option>
            <option value="movie">Movie</option>
            <option value="series">Series</option>
            <option value="episode">Episode</option>
          </select>
          <select id="decade-filter" aria-label="Decade">
            <option value="">All decades</option>
            <option value="1920">1920s</option>
            <option value="1930">1930s</option>
            <option value="1940">1940s</option>
            <option value="1950">1950s</option>
            <option value="1960">1960s</option>
            <option value="1970">1970s</option>
            <option value="1980">1980s</option>
            <option value="1990">1990s</option>
            <option value="2000">2000s</option>
            <option value="2010">2010s</option>
            <option value="2020">2020s</option>
          </select>
          <select id="genre-filter" aria-label="Genre">${genreOptions}</select>
          <select id="country-filter" aria-label="Country">${countryOptions}</select>
        </div>
        <p class="search-hint">
          Only the title is required. Genre and country are applied locally, over the
          first 50 results the API returns per query (per year, when a decade is selected).
        </p>
      </div>

      <button type="button" class="btn-search btn-search--full" id="btn-search">Search</button>

      <div id="status-msg" role="status" aria-live="polite"></div>
    </div>

    <section class="content">
      <div class="results-header">
        <h3>Results</h3>
        <span id="result-count"></span>
      </div>
      <ul id="results"></ul>
    </section>
  `;

  const searchInput = byId<HTMLInputElement>("search");
  const typeEl      = byId<HTMLSelectElement>("type-filter");
  const genreEl     = byId<HTMLSelectElement>("genre-filter");
  const countryEl   = byId<HTMLSelectElement>("country-filter");
  const btnSearch   = byId<HTMLButtonElement>("btn-search");

  function doSearch(): void {
    const titleQ = searchInput.value.trim();

    if (!titleQ) {
      setStatus("Enter a title to search.", true);
      return;
    }
    void searchMovies(titleQ, typeEl.value, genreEl.value, countryEl.value);
  }

  btnSearch.addEventListener("click", doSearch);
  searchInput.addEventListener("keydown", e => { if (e.key === "Enter") doSearch(); });
}
