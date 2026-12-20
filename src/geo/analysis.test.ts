import { describe, expect, it } from "vitest";
import { analyzeFeatures, classifyBuilding } from "./analysis";
import type { OSMFeature } from "./types";

const center: [number, number] = [37.6173, 55.7558];

function feature(
  id: string,
  kind: "building" | "amenity",
  lon: number,
  lat: number,
  properties: Partial<OSMFeature["properties"]> = {},
): OSMFeature {
  return {
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: { id, kind, distanceMeters: 0, ...properties },
  };
}

describe("building classification", () => {
  it("uses explicit residential and nonresidential tags, leaving ambiguous types unknown", () => {
    expect(classifyBuilding({ building: "apartments" })).toBe("residential");
    expect(classifyBuilding({ building: "yes", "building:flats": "24" })).toBe("residential");
    expect(classifyBuilding({ building: "commercial" })).toBe("nonresidential");
    expect(classifyBuilding({ building: "yes" })).toBe("unknown");
    expect(classifyBuilding({})).toBe("unknown");
  });
});

describe("radius analysis", () => {
  it("filters features by geodesic distance and counts only known attributes", () => {
    const inside = feature("1", "building", center[0], center[1], {
      buildingClass: "residential",
      buildingLevels: "5",
      buildingFlats: "40",
    });
    const outside = feature("2", "building", center[0] + 0.02, center[1], {
      buildingClass: "nonresidential",
      buildingLevels: "bad",
    });
    const unclassified = feature("3", "building", center[0] + 0.001, center[1], {
      buildingClass: "unknown",
    });
    const amenity = feature("4", "amenity", center[0], center[1], { amenity: "cafe" });

    const result = analyzeFeatures([inside, outside, unclassified, amenity], center, 500);

    expect(result.totalBuildings).toBe(2);
    expect(result.residentialBuildings).toBe(1);
    expect(result.nonresidentialBuildings).toBe(0);
    expect(result.unclassifiedBuildings).toBe(1);
    expect(result.buildingsWithLevels).toBe(1);
    expect(result.totalKnownFloors).toBe(5);
    expect(result.knownFlats).toBe(40);
    expect(result.amenities).toHaveLength(1);
  });

  it("does not invent levels or flats when source tags are absent", () => {
    const result = analyzeFeatures([
      feature("house", "building", center[0], center[1], { buildingClass: "residential" }),
    ], center, 300);
    expect(result.buildingsWithLevels).toBe(0);
    expect(result.totalKnownFloors).toBe(0);
    expect(result.buildingsWithFlats).toBe(0);
    expect(result.knownFlats).toBe(0);
  });
});
