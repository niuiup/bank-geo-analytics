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
          geometry: [
            { lat: 55.7558, lon: 37.6172 },
            { lat: 55.7558, lon: 37.6174 },
            { lat: 55.756, lon: 37.6174 },
            { lat: 55.756, lon: 37.6172 },
            { lat: 55.7558, lon: 37.6172 },
          ],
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
  });

  it.each([429, 502, 504])("returns a clear message for overloaded service status %i", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status })));
    await expect(fetchAnalysis([37.6173, 55.7558], 300))
      .rejects.toThrow(/сервис OpenStreetMap перегружен/i);
  });
});
