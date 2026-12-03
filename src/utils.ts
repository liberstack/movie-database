// ─── Helpers genéricos (sem dependência de DOM nem da OMDb) ───

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Escapa texto vindo da API antes de interpolar em template de innerHTML.
 * Sem isso, um título com `<` ou `"` quebra o layout (ou vira XSS).
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]);
}

/** A OMDb usa a string "N/A" no lugar de campo ausente. */
export function hasValue(value: string | null | undefined): value is string {
  return !!value && value !== "N/A";
}

/**
 * Roda `worker` sobre `items` com no máximo `limit` execuções em paralelo,
 * em vez de disparar tudo de uma vez com Promise.all. Evita estourar o
 * rate limit da OMDb em buscas amplas.
 *
 * - Se um worker lançar erro, os outros param de puxar itens novos
 *   (antes continuavam consumindo a fila inteira em background).
 * - Se `signal` for abortado, também para de puxar itens; as posições
 *   não processadas ficam vazias, então quem chama deve checar
 *   `signal.aborted` antes de usar o resultado.
 */
export async function mapLimit<T, R>(
  items:  T[],
  limit:  number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  let failed = false;

  async function run(): Promise<void> {
    while (cursor < items.length && !failed && !signal?.aborted) {
      const i = cursor++;
      try {
        results[i] = await worker(items[i], i);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, run);
  await Promise.all(workers);
  return results;
}
