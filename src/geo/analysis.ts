import distance from "@turf/distance";
import type { AnalysisResult, BuildingClass, Coordinate, OSMFeature } from "./types";

const residentialTypes = new Set([
  "apartments",
  "bungalow",
  "detached",
  "dormitory",
  "house",
  "residential",
  "semidetached_house",
  "terrace",
]);

const nonresidentialTypes = new Set([
  "commercial",
  "industrial",
  "office",
  "retail",
  "warehouse",
  "school",
  "hospital",
  "church",
  "public",
  "civic",
  "garage",
  "garages",
  "hangar",
  "train_station",
]);

export function classifyBuilding(tags: Record<string, string>): BuildingClass {
  const type = tags.building?.toLowerCase();
  if (
    tags["building:use"]?.toLowerCase() === "residential" ||
    (tags["building:flats"] !== undefined && Number(tags["building:flats"]) > 0) ||
    (type !== undefined && residentialTypes.has(type))
  ) {
    return "residential";
  }
  if (type !== undefined && nonresidentialTypes.has(type)) {
    return "nonresidential";
  }
  return "unknown";
}

export function analyzeFeatures(
  features: OSMFeature[],
  center: Coordinate,
  radiusMeters: number,
): AnalysisResult {
  const inRadius = features.filter((feature) => {
    const [lon, lat] = feature.geometry.type === "Point"
      ? feature.geometry.coordinates
      : feature.geometry.type === "Polygon"
        ? polygonCenter(feature.geometry.coordinates[0])
        : lineCenter(feature.geometry.coordinates);
    return distance([center[0], center[1]], [lon, lat], { units: "meters" }) <= radiusMeters;
  });
  const buildings = inRadius.filter((feature) => feature.properties.kind === "building");
  const amenities = inRadius.filter((feature) => feature.properties.kind === "amenity");
  const residentialBuildings = buildings.filter((feature) => feature.properties.buildingClass === "residential");
  const nonresidentialBuildings = buildings.filter((feature) => feature.properties.buildingClass === "nonresidential");
  const levels = buildings
    .map((feature) => positiveNumber(feature.properties.buildingLevels))
    .filter((value): value is number => value !== undefined);
  const flats = residentialBuildings
    .map((feature) => positiveNumber(feature.properties.buildingFlats))
    .filter((value): value is number => value !== undefined);

  return {
    buildings,
    amenities,
    totalBuildings: buildings.length,
    residentialBuildings: residentialBuildings.length,
    nonresidentialBuildings: nonresidentialBuildings.length,
    unclassifiedBuildings: buildings.length - residentialBuildings.length - nonresidentialBuildings.length,
    buildingsWithLevels: levels.length,
    totalKnownFloors: levels.reduce((sum, value) => sum + value, 0),
    buildingsWithFlats: flats.length,
    knownFlats: flats.reduce((sum, value) => sum + value, 0),
    densityPerKm2: residentialBuildings.length / (Math.PI * (radiusMeters / 1000) ** 2),
  };
}

function positiveNumber(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const number = Number(value.replace(",", "."));
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function polygonCenter(ring: number[][]): Coordinate {
  const points = ring.slice(0, -1);
  if (points.length === 0) return [0, 0];
  return points.reduce<Coordinate>(
    ([lon, lat], point) => [lon + point[0] / points.length, lat + point[1] / points.length],
    [0, 0] as Coordinate,
  );
}

function lineCenter(points: number[][]): Coordinate {
  if (points.length === 0) return [0, 0];
  return points.reduce<Coordinate>(
    ([lon, lat], point) => [lon + point[0] / points.length, lat + point[1] / points.length],
    [0, 0] as Coordinate,
  );
}
