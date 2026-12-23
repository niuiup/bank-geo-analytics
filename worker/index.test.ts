import { describe, expect, it, vi } from "vitest";
import { handleRequest } from "./index";

const query = '[out:json][timeout:15];(nwr["building"](55.75,37.61,55.76,37.63);\n    nwr["amenity"](55.75,37.61,55.76,37.63);\n  );out center tags;';
const origin = "https://niuiup.github.io";

function request(data = query): Request {
  const url = new URL("https://geo.example.workers.dev/api/interpreter");
  url.searchParams.set("data", data);
  return new Request(url, { headers: { Origin: origin } });
}

describe("Cloudflare geo-data proxy", () => {
  it("rejects requests from origins outside the app allowlist", async () => {
    const response = await handleRequest(
      new Request("https://geo.example.workers.dev/api/interpreter", {
        headers: { Origin: "https://attacker.example" },
      }),
      { ALLOWED_ORIGINS: origin },
      undefined,
    );
    expect(response.status).toBe(403);
  });

  it("rejects broad and malformed Overpass queries", async () => {
    const response = await handleRequest(
      request('[out:json];nwr["building"](0,0,90,180);out body;'),
      { ALLOWED_ORIGINS: origin, NEXTGIS_API_KEY: "test-key" },
      undefined,
    );
    expect(response.status).toBe(400);

    const injectedQuery = `${query.slice(0, -1)} nwr(0,0,90,180);`;
    const injectedResponse = await handleRequest(
      request(injectedQuery),
      { ALLOWED_ORIGINS: origin, NEXTGIS_API_KEY: "test-key" },
      undefined,
    );
    expect(injectedResponse.status).toBe(400);

    const oversizedBounds = query.replaceAll("55.75,37.61,55.76,37.63", "0,0,1,1");
    const oversizedResponse = await handleRequest(
      request(oversizedBounds),
      { ALLOWED_ORIGINS: origin, NEXTGIS_API_KEY: "test-key" },
      undefined,
    );
    expect(oversizedResponse.status).toBe(400);
  });

  it("forwards valid queries to NextGIS and returns cacheable CORS responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"elements":[]}', {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const cache = { match: vi.fn().mockResolvedValue(undefined), put: vi.fn().mockResolvedValue(undefined) };

    const response = await handleRequest(
      request(),
      { ALLOWED_ORIGINS: origin, NEXTGIS_API_KEY: "test-key" },
      cache,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(response.headers.get("Cache-Control")).toContain("s-maxage=1800");
    const [upstreamUrl] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(upstreamUrl.toString()).toContain("/test-key/api/interpreter?");
    expect(cache.put).toHaveBeenCalledOnce();
  });

  it("serves cached results without contacting NextGIS again", async () => {
    const cachedResponse = new Response('{"elements":[]}', {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const cache = { match: vi.fn().mockResolvedValue(cachedResponse), put: vi.fn() };

    const response = await handleRequest(
      request(),
      { ALLOWED_ORIGINS: origin, NEXTGIS_API_KEY: "test-key" },
      cache,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
