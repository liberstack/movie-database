import { mapLimit } from "./utils.js";
import type {
  OMDbDetail,
  OMDbDetailResponse,
  OMDbError,
  OMDbSearchOk,
  OMDbSearchResponse,
} from "./types.js";

// ─── Constants ────────────────────────────────────────────

// Key pública de teste (compartilhada, quota baixa). Pra uso sério,
// gerar uma própria em https://www.omdbapi.com/apikey.aspx
const API_KEY            = "trilogy";
const BASE               = "https://www.omdbapi.com/";
export const CONCURRENCY = 6;      // máximo de requests simultâneos
const REQUEST_TIMEOUT_MS = 10000;  // sem timeout, um request pendurado trava a busca
const MAX_PAGES          = 5;      // 10 resultados por página → até 50 por consulta

// Erros da OMDb que não adianta tentar de novo: abortam a busca inteira
// e a mensagem vai pro usuário. "Movie not found!" NÃO entra aqui —
// é só uma busca sem resultado.
const ABORTING_ERRORS = /request limit|api key|too many results/i;

export class OmdbApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OmdbApiError";
  }
}

// ─── Low-level fetch ──────────────────────────────────────

function isOmdbError(data: unknown): data is OMDbError {
  if (typeof data !== "object" || data === null) return false;
  const d = data as Record<string, unknown>;
  return d.Response === "False" && typeof d.Error === "string";
}

/**
 * fetch + timeout + tratamento dos erros da OMDb.
 * A OMDb devolve erro de quota/key como JSON com `Response: "False"`
 * (às vezes com HTTP 401), então o corpo é lido ANTES de olhar `res.ok`.
 */
async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const ctrl    = new AbortController();
  const onAbort = (): void => ctrl.abort();

  if (signal.aborted) ctrl.abort();
  else signal.addEventListener("abort", onAbort, { once: true });

  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url, { signal: ctrl.signal });

    let data: unknown = null;
    try { data = await res.json(); } catch { /* corpo não-JSON */ }

    if (isOmdbError(data) && ABORTING_ERRORS.test(data.Error)) {
      throw new OmdbApiError(data.Error);
    }
    if (!res.ok)        throw new Error(`HTTP ${res.status}`);
    if (data === null)  throw new Error("Resposta não é JSON válido");

    return data as T;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Erros que devem derrubar a busca inteira (quota/key ou busca cancelada
 * por uma busca mais nova). Qualquer outro erro é falha isolada e vira aviso.
 */
function shouldPropagate(err: unknown, signal: AbortSignal): boolean {
  return err instanceof OmdbApiError || signal.aborted;
}

function buildSearchUrl(title: string, type: string, page: number, y: number | null): string {
  const params = new URLSearchParams({
    s:      title,
    apikey: API_KEY,
    page:   String(page),
  });
  if (type) params.set("type", type);
  if (y)    params.set("y",    String(y));
  return `${BASE}?${params.toString()}`;
}

// ─── Search (IDs) ─────────────────────────────────────────

export type FetchIdsResult = { ids: string[]; failedRequests: number };

/**
 * Extrai totalResults de forma segura. A OMDb às vezes retorna o número
 * formatado com vírgula de milhar (ex: "1,234"), e parseInt() sozinho
 * para na vírgula e devolve só "1" — removemos as vírgulas antes.
 */
function parseTotalResults(raw: string | undefined): number {
  const cleaned = (raw ?? "0").replace(/,/g, "");
  const n = parseInt(cleaned, 10);
  return isNaN(n) ? 0 : n;
}

/** Uma página de busca. `null` = "Movie not found!" (sem resultado, não é falha). */
async function fetchSearchPage(
  title:  string,
  type:   string,
  page:   number,
  y:      number | null,
  signal: AbortSignal
): Promise<OMDbSearchOk | null> {
  const data = await fetchJson<OMDbSearchResponse>(buildSearchUrl(title, type, page, y), signal);
  return data.Response === "True" ? data : null;
}

export async function fetchIds(
  title:     string,
  type:      string,
  startYear: number | null,
  endYear:   number | null,
  signal:    AbortSignal
): Promise<FetchIdsResult> {
  const yearList: (number | null)[] = [];
  if (startYear && endYear) {
    for (let y = startYear; y <= endYear; y++) yearList.push(y);
  } else {
    yearList.push(null);
  }

  const seenIds = new Set<string>();
  const ids: string[] = [];
  let failedRequests = 0;

  const addIds = (data: OMDbSearchOk): void => {
    for (const m of data.Search) {
      if (!seenIds.has(m.imdbID)) { seenIds.add(m.imdbID); ids.push(m.imdbID); }
    }
  };

  // Fase 1: primeira página de cada ano, respeitando CONCURRENCY.
  // Cada ano roda isolado em try/catch: um fetch que falha não derruba
  // os outros anos nem a busca inteira (exceto quota/key/cancelamento).
  const extraPageJobs: { y: number | null; page: number }[] = [];

  await mapLimit(yearList, CONCURRENCY, async y => {
    try {
      const data = await fetchSearchPage(title, type, 1, y, signal);
      if (!data) return;
      addIds(data);

      const pages = Math.min(Math.ceil(parseTotalResults(data.totalResults) / 10), MAX_PAGES);
      for (let p = 2; p <= pages; p++) extraPageJobs.push({ y, page: p });
    } catch (err) {
      if (shouldPropagate(err, signal)) throw err;
      console.error(`Falha ao buscar ano ${y ?? "(qualquer)"}:`, err);
      failedRequests++;
    }
  }, signal);

  // Fase 2: páginas extras de todos os anos, também limitadas globalmente
  // (cada ano ter seu próprio limite somaria bem mais que CONCURRENCY).
  await mapLimit(extraPageJobs, CONCURRENCY, async ({ y, page }) => {
    try {
      const data = await fetchSearchPage(title, type, page, y, signal);
      if (data) addIds(data);
    } catch (err) {
      if (shouldPropagate(err, signal)) throw err;
      console.error(`Falha ao buscar página ${page} do ano ${y ?? "(qualquer)"}:`, err);
      failedRequests++;
    }
  }, signal);

  return { ids, failedRequests };
}

// ─── Detail (por ID) ──────────────────────────────────────

// Cache em memória: repetir a busca (ou mudar só um filtro) não gasta
// quota de novo com filmes que já foram carregados.
const detailCache = new Map<string, OMDbDetail>();

/** `null` = esse ID falhou ou não existe; a busca segue sem ele. */
export async function fetchDetail(id: string, signal: AbortSignal): Promise<OMDbDetail | null> {
  const cached = detailCache.get(id);
  if (cached) return cached;

  const params = new URLSearchParams({ i: id, apikey: API_KEY, plot: "full" });

  try {
    const data = await fetchJson<OMDbDetailResponse>(`${BASE}?${params.toString()}`, signal);
    if (data.Response !== "True") return null;
    detailCache.set(id, data);
    return data;
  } catch (err) {
    if (shouldPropagate(err, signal)) throw err;
    console.error(`Falha ao carregar detalhe de ${id}:`, err);
    return null;
  }
}
