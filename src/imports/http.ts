import { guardedFetch, NotPublicError } from "../net/guarded-fetch";
import { SERVICE } from "../edition/identity";
import { ImportServiceError } from "./errors";

// One request to another reader's API, through the address guard, with a
// timeout, and with failures turned into a line fit to show. The request's
// headers may carry credentials; they appear in no message.

export interface ApiRequest { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string; timeoutMs?: number }

export async function apiFetch(service: string, url: string, req: ApiRequest, fetchImpl?: typeof fetch): Promise<Response> {
  try {
    return await guardedFetch(url, {
      method: req.method ?? "GET",
      headers: { "User-Agent": SERVICE.fetchAgent, Accept: "application/json", ...req.headers },
      body: req.body,
      signal: AbortSignal.timeout(req.timeoutMs ?? 30_000),
    }, { fetchImpl });
  } catch (e) {
    if (e instanceof NotPublicError) throw new ImportServiceError(e.message);
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new ImportServiceError(timedOut ? `${service} took too long to answer.` : `Could not reach ${service}. Check the address and try again.`);
  }
}

export async function apiJson<T>(service: string, res: Response): Promise<T> {
  if (!res.ok) throw new ImportServiceError(`${service} answered with an error (HTTP ${res.status}).`);
  try { return (await res.json()) as T; }
  catch { throw new ImportServiceError(`${service} sent something that was not the expected data.`); }
}
