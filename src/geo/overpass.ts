import { analyzeFeatures, classifyBuilding } from "./analysis";
import type { Coordinate, OSMFeature } from "./types";

const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const REQUEST_TIMEOUT_MS = 35_000;

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: Array<{ lat: number; lon: number }>;
  tags?: Record<string, string>;
}

export async function fetchAnalysis(
  center: Coordinate,
  radiusMeters: number,
  signal?: AbortSignal,
) {
  const [lon, lat] = center;
  const query = `[out:json][timeout:30];(
    way["building"](around:${radiusMeters},${lat},${lon});
    relation["building"](around:${radiusMeters},${lat},${lon});
    node["amenity"](around:${radiusMeters},${lat},${lon});
    way["amenity"](around:${radiusMeters},${lat},${lon});
    relation["amenity"](around:${radiusMeters},${lat},${lon});
  );out center geom;`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("timeout")), REQUEST_TIMEOUT_MS);
  const relayAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", relayAbort, { once: true });

  try {
    const response = await fetch(OVERPASS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: new URLSearchParams({ data: query }),
      signal: controller.signal,
      referrerPolicy: "strict-origin-when-cross-origin",
    });
    if (!response.ok) {
      throw new Error(
        response.status === 429 || response.status === 502 || response.status === 504
          ? "Сервис OpenStreetMap перегружен. Подождите и повторите анализ позже."
          : `Источник данных ответил ошибкой (${response.status}). Повторите попытку позже.`,
      );
    }
    let payload: { elements?: OverpassElement[] };
    try {
      payload = (await response.json()) as { elements?: OverpassElement[] };
    } catch {
      throw new Error("Источник данных вернул неожиданный ответ. Попробуйте позже.");
    }
    if (!Array.isArray(payload.elements)) {
      throw new Error("Источник данных вернул неожиданный ответ. Попробуйте позже.");
    }
    return analyzeFeatures(payload.elements.flatMap((element) => toFeature(element, center)), center, radiusMeters);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Источник данных")) throw error;
    if (signal?.aborted) throw new Error("Анализ отменён.");
    if (controller.signal.aborted) {
      throw new Error("Запрос к OpenStreetMap занял слишком много времени. Попробуйте меньший радиус или повторите позже.");
    }
    if (error instanceof TypeError) {
      throw new Error("Не удалось подключиться к OpenStreetMap. Проверьте интернет или настройки CORS.");
    }
    throw error instanceof Error ? error : new Error("Не удалось выполнить географический анализ.");
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", relayAbort);
  }
}

function toFeature(element: OverpassElement, center: Coordinate): OSMFeature[] {
  const tags = element.tags ?? {};
  const hasBuilding = tags.building !== undefined;
  const hasAmenity = tags.amenity !== undefined;
  if (!hasBuilding && !hasAmenity) return [];

  const points = element.geometry?.map(({ lon, lat }) => [lon, lat]) ?? [];
  const coordinates = element.center
    ? [element.center.lon, element.center.lat] as Coordinate
    : element.lon !== undefined && element.lat !== undefined
      ? [element.lon, element.lat] as Coordinate
      : points.length > 0
        ? meanCoordinate(points)
        : center;
  const distanceMeters = haversineDistance(center, coordinates);
  const id = `${element.type}/${element.id}`;
  const geometry: OSMFeature["geometry"] =
    points.length >= 4 && samePoint(points[0], points[points.length - 1])
      ? { type: "Polygon", coordinates: [points] }
      : points.length > 1
        ? { type: "LineString", coordinates: points }
        : { type: "Point", coordinates };

  const features: OSMFeature[] = [];
  if (hasBuilding) {
    features.push({
      type: "Feature",
      id: `${id}:building`,
      geometry,
      properties: {
        id,
        kind: "building",
        building: tags.building,
        buildingLevels: tags["building:levels"],
        buildingHeight: tags["building:height"],
        buildingFlats: tags["building:flats"],
        street: tags["addr:street"],
        houseNumber: tags["addr:housenumber"],
        buildingClass: classifyBuilding(tags),
        distanceMeters,
      },
    });
  }
  if (hasAmenity) {
    features.push({
      type: "Feature",
      id: `${id}:amenity`,
      geometry: { type: "Point", coordinates },
      properties: { id, kind: "amenity", amenity: tags.amenity, distanceMeters },
    });
  }
  return features;
}

function meanCoordinate(points: number[][]): Coordinate {
  return points.reduce<Coordinate>(
    ([lon, lat], point) => [lon + point[0] / points.length, lat + point[1] / points.length],
    [0, 0] as Coordinate,
  );
}

function samePoint(a: number[], b: number[]): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function haversineDistance(from: Coordinate, to: Coordinate): number {
  const toRadians = (degrees: number) => degrees * Math.PI / 180;
  const [lon1, lat1] = from.map(toRadians);
  const [lon2, lat2] = to.map(toRadians);
  const deltaLat = lat2 - lat1;
  const deltaLon = lon2 - lon1;
  const a = Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
