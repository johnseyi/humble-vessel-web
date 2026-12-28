// WordPress storage for donation records. All donation reads and writes go through this file.
import { wordpressConfig } from "./config";
import { logEvent, storageUnavailable } from "./errors";

export type IntentItem = {
  id: number;
  date?: string;
  modified?: string;
  title?: { rendered: string };
  meta?: Record<string, any>;
};

export const DONATION_STATUSES = [
  "pending",
  "initiated",
  "issued_instructions",
  "succeeded",
  "failed",
] as const;

const REQUEST_TIMEOUT_MS = 10_000;

async function wpRequest(path: string, init: RequestInit = {}) {
  const config = wordpressConfig();
  let res: Response;
  let data: any;
  try {
    res = await fetch(`${config.baseUrl}${config.intentsPath}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: config.authorization },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    data = await res.json();
  } catch {
    // Network failure, timeout, or a page that is not JSON.
    logEvent("wordpress_unreachable");
    throw storageUnavailable();
  }
  if (!res.ok) {
    logEvent("wordpress_error", { status: res.status });
    throw storageUnavailable();
  }
  return { data, headers: res.headers };
}

const isIntent = (value: any): value is IntentItem => Number.isInteger(value?.id) && value.id > 0;

export async function createIntent(title: string, meta: Record<string, unknown>): Promise<IntentItem> {
  const { data } = await wpRequest("", {
    method: "POST",
    body: JSON.stringify({ title, status: "publish", meta }),
  });
  // WordPress ignores fields it does not know, so confirm the record was really stored.
  if (!isIntent(data) || data.meta?.reference !== meta.reference) {
    logEvent("wordpress_record_not_confirmed");
    throw storageUnavailable();
  }
  return data;
}

export async function getIntent(id: number): Promise<IntentItem> {
  const { data } = await wpRequest(`/${id}`);
  if (!isIntent(data)) throw storageUnavailable();
  return data;
}

export async function updateIntentMeta(id: number, meta: Record<string, unknown>): Promise<IntentItem> {
  const { data } = await wpRequest(`/${id}`, { method: "POST", body: JSON.stringify({ meta }) });
  if (!isIntent(data)) throw storageUnavailable();
  return data;
}

const LEGACY_PAGES = 10;

/**
 * Finds the record whose stored reference matches exactly.
 * New records carry the reference in their title, which WordPress can search. Older ones do not,
 * so staff lookups can also read back through recent records.
 */
export async function findIntentByReference(
  reference: string,
  { includeLegacy = false } = {}
): Promise<IntentItem | null> {
  const match = (items: unknown) =>
    Array.isArray(items) ? items.find((item) => isIntent(item) && item.meta?.reference === reference) : undefined;

  const { data } = await wpRequest(`?search=${encodeURIComponent(reference)}&per_page=20`);
  if (!Array.isArray(data)) throw storageUnavailable();
  const found = match(data);
  if (found || !includeLegacy) return found || null;

  for (let page = 1; page <= LEGACY_PAGES; page++) {
    const { data: items, headers } = await wpRequest(`?per_page=100&page=${page}`);
    const legacy = match(items);
    if (legacy) return legacy;
    if (page >= Number(headers.get("X-WP-TotalPages") || 0)) break;
  }
  return null;
}

export async function listIntents(params: {
  method?: string;
  status?: string;
  search?: string;
  perPage: number;
  page: number;
}) {
  const q = new URLSearchParams({
    _fields: "id,date,modified,title,meta,link",
    per_page: String(params.perPage),
    page: String(params.page),
  });
  if (params.search) q.set("search", params.search);
  const metaQuery: { key: string; value: string }[] = [];
  if (params.method) metaQuery.push({ key: "method", value: params.method });
  if (params.status) metaQuery.push({ key: "status", value: params.status });
  if (metaQuery.length) q.set("meta_query", JSON.stringify(metaQuery));

  const { data, headers } = await wpRequest(`?${q}`);
  if (!Array.isArray(data)) throw storageUnavailable();
  return {
    items: data as IntentItem[],
    total: Number(headers.get("X-WP-Total") || 0),
    totalPages: Number(headers.get("X-WP-TotalPages") || 0),
  };
}
