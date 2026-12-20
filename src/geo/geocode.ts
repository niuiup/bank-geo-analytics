export interface GeocodedPlace {
  label: string;
  longitude: number;
  latitude: number;
}

interface NominatimResult {
  display_name: string;
  lat: string;
  lon: string;
  boundingbox: [string, string, string, string];
}

let lastRequestAt = 0;

export async function geocodeAddress(query: string, signal?: AbortSignal): Promise<GeocodedPlace> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.search = new URLSearchParams({ q: query, format: "jsonv2", limit: "1", countrycodes: "ru" }).toString();
  const waitMs = Math.max(0, 1000 - (Date.now() - lastRequestAt));
  if (waitMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
  if (signal?.aborted) throw new Error("Поиск адреса отменён.");
  lastRequestAt = Date.now();
  let response: Response;
  try {
    response = await fetch(url, { referrerPolicy: "strict-origin-when-cross-origin", signal });
  } catch {
    if (signal?.aborted) throw new Error("Поиск адреса отменён.");
    throw new Error("Не удалось связаться с поиском адресов. Проверьте интернет или настройки CORS.");
  }
  if (!response.ok) {
    throw new Error(`Поиск адресов ответил ошибкой (${response.status}). Попробуйте позже.`);
  }
  let results: NominatimResult[];
  try {
    results = (await response.json()) as NominatimResult[];
  } catch {
    throw new Error("Поиск адресов вернул неожиданный ответ. Попробуйте позже.");
  }
  if (!Array.isArray(results)) {
    throw new Error("Поиск адресов вернул неожиданный ответ. Попробуйте позже.");
  }
  const place = results[0];
  if (!place) throw new Error("Адрес не найден. Уточните запрос или выберите точку на карте.");

  const latitude = Number(place.lat);
  const longitude = Number(place.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error("Поиск адресов вернул некорректные координаты.");
  }
  return {
    label: place.display_name,
    latitude,
    longitude,
  };
}
