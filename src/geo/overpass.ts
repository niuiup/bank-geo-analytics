import { analyzeFeatures, classifyBuilding } from "./analysis";
import type { Coordinate, OSMFeature } from "./types";

const REQUEST_TIMEOUT_MS = 20_000;
const DEFAULT_OVERPASS_URL = "https://maps.vk.com/osm/tools/overpass/api/interpreter";

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export async function fetchAnalysis(
  center: Coordinate,
  radiusMeters: number,
  signal?: AbortSignal,
) {
  const query = createQuery(center, radiusMeters);
  const configuredUrl = import.meta.env.VITE_GEO_API_URL?.trim() || DEFAULT_OVERPASS_URL;
  const url = new URL(configuredUrl);
  url.searchParams.set("data", query);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const relayAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", relayAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      referrerPolicy: "strict-origin-when-cross-origin",
    });
    if (!response.ok) {
      throw new Error(
        response.status === 429 || response.status >= 500
          ? "Сервис геоданных сейчас перегружен. Повторите анализ через минуту."
          : `Источник геоданных ответил ошибкой (${response.status}). Повторите попытку позже.`,
      );
    }

    let payload: { elements?: OverpassElement[] };
    try {
      payload = (await response.json()) as { elements?: OverpassElement[] };
    } catch {
      throw new Error("Сервис геоданных вернул неожиданный ответ. Попробуйте позже.");
    }
    if (!Array.isArray(payload.elements)) {
      throw new Error("Сервис геоданных вернул неожиданный ответ. Попробуйте позже.");
    }
    return analyzeFeatures(payload.elements.flatMap((element) => toFeature(element, center)), center, radiusMeters);
  } catch (error) {
    if (signal?.aborted) throw new Error("Анализ отменён.");
    if (controller.signal.aborted) {
      throw new Error("Сервис геоданных не ответил за 20 секунд. Попробуйте ещё раз или выберите меньший радиус.");
    }
    if (error instanceof TypeError) {
      throw new Error("Не удалось подключиться к сервису геоданных. Проверьте интернет или настройки CORS.");
    }
    throw error instanceof Error ? error : new Error("Не удалось выполнить географический анализ.");
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", relayAbort);
  }
}

function createQuery([longitude, latitude]: Coordinate, radiusMeters: number): string {
  const latitudeDelta = radiusMeters / 111_320;
  const longitudeDelta = Math.abs(latitude) >= 89.5
    ? 180
    : radiusMeters / (111_320 * Math.cos(latitude * Math.PI / 180));
  const south = Math.max(-90, latitude - latitudeDelta);
  const north = Math.min(90, latitude + latitudeDelta);
  const west = longitude - longitudeDelta;
  const east = longitude + longitudeDelta;
  const boxes = west < -180
    ? [[south, west + 360, north, 180], [south, -180, north, east]]
    : east > 180
      ? [[south, west, north, 180], [south, -180, north, east - 360]]
      : [[south, west, north, east]];
  const selectors = boxes
    .map(([minLat, minLon, maxLat, maxLon]) => `nwr["building"](${minLat},${minLon},${maxLat},${maxLon});\n    nwr["amenity"](${minLat},${minLon},${maxLat},${maxLon});`)
    .join("\n    ");

  return `[out:json][timeout:15];(\n    ${selectors}\n  );out center tags;`;
}

function toFeature(element: OverpassElement, center: Coordinate): OSMFeature[] {
  const tags = element.tags ?? {};
  const hasBuilding = tags.building !== undefined;
  const hasAmenity = tags.amenity !== undefined;
  if (!hasBuilding && !hasAmenity) return [];

  const coordinates = element.center
    ? [element.center.lon, element.center.lat] as Coordinate
    : element.lon !== undefined && element.lat !== undefined
      ? [element.lon, element.lat] as Coordinate
      : center;
  const distanceMeters = haversineDistance(center, coordinates);
  const id = `${element.type}/${element.id}`;

  const features: OSMFeature[] = [];
  if (hasBuilding) {
    features.push({
      type: "Feature",
      id: `${id}:building`,
      geometry: { type: "Point", coordinates },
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
