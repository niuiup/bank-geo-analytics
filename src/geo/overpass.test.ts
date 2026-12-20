import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAnalysis } from "./overpass";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Overpass API", () => {
  it("parses real-shaped building data and tolerates missing attributes", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      elements: [
        {
          type: "way",
          id: 17,
          center: { lat: 55.7558, lon: 37.6173 },
          tags: { building: "apartments", "building:levels": "5", "addr:street": "Тверская" },
        },
        {
          type: "way",
          id: 18,
          center: { lat: 55.7559, lon: 37.6174 },
          tags: { building: "yes" },
        },
        {
          type: "node",
          id: 19,
          lat: 55.7558,
          lon: 37.6173,
          tags: { amenity: "cafe" },
        },
      ],
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    const result = await fetchAnalysis([37.6173, 55.7558], 300);
    expect(result.totalBuildings).toBe(2);
    expect(result.residentialBuildings).toBe(1);
    expect(result.unclassifiedBuildings).toBe(1);
    expect(result.buildingsWithLevels).toBe(1);
    expect(result.buildingsWithFlats).toBe(0);
    expect(result.amenities).toHaveLength(1);
    expect(result.buildings[0].geometry).toEqual({ type: "Point", coordinates: [37.6173, 55.7558] });
  });

  it("requests compact bounding-box data and keeps exact distance filtering client-side", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ elements: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await fetchAnalysis([37.6173, 55.7558], 300);

    const [url, request] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    const query = new URL(url.toString()).searchParams.get("data") ?? "";
    const bounds = query.match(/nwr\["building"\]\(([^)]+)\)/)?.[1].split(",").map(Number);
    expect(bounds).toHaveLength(4);
    expect(bounds?.[0]).toBeLessThan(55.7558);
    expect(bounds?.[1]).toBeLessThan(37.6173);
    expect(bounds?.[2]).toBeGreaterThan(55.7558);
    expect(bounds?.[3]).toBeGreaterThan(37.6173);
    expect(query).toContain("out center tags");
    expect(query).not.toContain("geom");
    expect(query).not.toContain("around:");
    expect(request.method).toBe("GET");
    expect(url.toString()).toContain("maps.vk.com/osm/tools/overpass");
  });

  it("splits bounding boxes at the international date line", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ elements: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await fetchAnalysis([179.999, 60], 300);

    const [url] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    const query = new URL(url.toString()).searchParams.get("data") ?? "";
    expect(query.match(/nwr\["building"\]/g)).toHaveLength(2);
    expect(query).toContain(",-180,");
    expect(query).toContain(",180);");
  });

  it.each([429, 502, 504])("returns a clear message for overloaded service status %i", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status })));
    await expect(fetchAnalysis([37.6173, 55.7558], 300))
      .rejects.toThrow(/сервис геоданных сейчас перегружен/i);
  });
});
