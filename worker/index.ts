export interface WorkerEnvironment {
  NEXTGIS_API_KEY?: string;
  ALLOWED_ORIGINS?: string;
}

interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

const MAX_QUERY_LENGTH = 4_000;
const CACHE_SECONDS = 1_800;
const NUMBER = "-?\\d+(?:\\.\\d+)?";
const BOX = `(${NUMBER}),(${NUMBER}),(${NUMBER}),(${NUMBER})`;
const BUILDING_BBOX = new RegExp(`nwr\\["building"\\]\\(${BOX}\\);`, "g");
const AMENITY_BBOX = new RegExp(`nwr\\["amenity"\\]\\(${BOX}\\);`, "g");
const SELECTOR_PAIR =
  `nwr\\["building"\\]\\(${BOX}\\);\\s*nwr\\["amenity"\\]\\(${BOX}\\);`;
const QUERY_SHAPE = new RegExp(
  `^\\[out:json\\]\\[timeout:15\\];\\(\\s*(?:${SELECTOR_PAIR}\\s*){1,2}\\);out center tags;$`,
);

export async function handleRequest(
  request: Request,
  env: WorkerEnvironment,
  cache: EdgeCache | undefined = getDefaultCache(),
): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const allowedOrigins = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  if (!origin || !allowedOrigins.includes(origin)) {
    return new Response("Origin not allowed", { status: 403 });
  }
  if (request.method === "OPTIONS") {
    return corsResponse(null, 204, origin);
  }
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405, origin);
  }
  if (url.pathname !== "/api/interpreter") {
    return jsonResponse({ error: "Not found" }, 404, origin);
  }

  const query = url.searchParams.get("data") ?? "";
  if (!isAllowedQuery(query)) {
    return jsonResponse({ error: "Invalid or oversized map query" }, 400, origin);
  }
  if (!env.NEXTGIS_API_KEY) {
    return jsonResponse({ error: "NextGIS API key is not configured" }, 503, origin);
  }

  const cacheKey = new Request(
    `${url.origin}/_cache?${new URLSearchParams({ origin, data: query })}`,
  );
  if (cache) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) return corsResponse(cached, cached.status, origin);
    } catch (error) {
      console.warn("Geo-data cache read failed", error);
    }
  }

  const upstreamUrl = new URL(
    `https://overpass.nextgis.com/${encodeURIComponent(env.NEXTGIS_API_KEY)}/api/interpreter`,
  );
  upstreamUrl.searchParams.set("data", query);

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
    });
    if (!upstream.ok) {
      return jsonResponse(
        { error: "NextGIS could not process the map request", status: upstream.status },
        502,
        origin,
      );
    }

    const headers = new Headers(upstream.headers);
    headers.set("Cache-Control", `public, max-age=0, s-maxage=${CACHE_SECONDS}`);
    const response = corsResponse(
      new Response(upstream.body, { status: upstream.status, headers }),
      upstream.status,
      origin,
    );
    if (cache) {
      try {
        await cache.put(cacheKey, response.clone());
      } catch (error) {
        console.warn("Geo-data cache write failed", error);
      }
    }
    return response;
  } catch (error) {
    console.error("NextGIS request failed", error);
    return jsonResponse({ error: "NextGIS is temporarily unavailable" }, 502, origin);
  }
}

function isAllowedQuery(query: string): boolean {
  if (
    query.length === 0 ||
    query.length > MAX_QUERY_LENGTH ||
    !QUERY_SHAPE.test(query)
  ) {
    return false;
  }

  const buildingBoxes = [...query.matchAll(BUILDING_BBOX)];
  const amenityBoxes = [...query.matchAll(AMENITY_BBOX)];
  if (
    buildingBoxes.length === 0 ||
    buildingBoxes.length > 2 ||
    amenityBoxes.length !== buildingBoxes.length
  ) {
    return false;
  }

  return buildingBoxes.every((match, index) => {
    const bounds = match.slice(1).map(Number);
    const amenityBounds = amenityBoxes[index].slice(1).map(Number);
    const [south, west, north, east] = bounds;
    return (
      bounds.every(Number.isFinite) &&
      bounds.every((value, boundIndex) => value === amenityBounds[boundIndex]) &&
      south >= -90 &&
      north <= 90 &&
      west >= -180 &&
      east <= 180 &&
      south < north &&
      west < east &&
      north - south <= 0.04 &&
      east - west <= 0.25
    );
  });
}

function jsonResponse(body: unknown, status: number, origin: string): Response {
  return corsResponse(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }),
    status,
    origin,
  );
}

function corsResponse(response: Response | null, status: number, origin: string): Response {
  const headers = new Headers(response?.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  headers.set("Vary", "Origin");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response?.body ?? null, { status, headers });
}

function getDefaultCache(): EdgeCache | undefined {
  const cacheStorage = (
    globalThis as typeof globalThis & {
      caches?: CacheStorage & { default?: EdgeCache };
    }
  ).caches;
  return cacheStorage?.default;
}

export default {
  fetch(request: Request, env: WorkerEnvironment): Promise<Response> {
    return handleRequest(request, env);
  },
};
