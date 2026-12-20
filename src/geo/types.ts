export type Coordinate = [longitude: number, latitude: number];

export type BuildingClass = "residential" | "nonresidential" | "unknown";

export interface OSMProperties {
  id: string;
  kind: "building" | "amenity";
  building?: string;
  buildingLevels?: string;
  buildingHeight?: string;
  buildingFlats?: string;
  street?: string;
  houseNumber?: string;
  amenity?: string;
  buildingClass?: BuildingClass;
  distanceMeters: number;
}

export type OSMFeature = GeoJSON.Feature<
  GeoJSON.Point | GeoJSON.Polygon | GeoJSON.LineString,
  OSMProperties
>;

export interface AnalysisResult {
  buildings: OSMFeature[];
  amenities: OSMFeature[];
  totalBuildings: number;
  residentialBuildings: number;
  nonresidentialBuildings: number;
  unclassifiedBuildings: number;
  buildingsWithLevels: number;
  totalKnownFloors: number;
  buildingsWithFlats: number;
  knownFlats: number;
  densityPerKm2: number;
}
