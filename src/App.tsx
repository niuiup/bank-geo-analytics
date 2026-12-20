import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import * as L from "leaflet";
import {
  AttributionControl,
  Circle,
  GeoJSON,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import type { LeafletMouseEvent } from "leaflet";
import type { LatLngExpression } from "leaflet";
import { fetchAnalysis } from "./geo/overpass";
import { geocodeAddress } from "./geo/geocode";
import type { AnalysisResult, Coordinate, OSMFeature } from "./geo/types";

const radii = [300, 500, 1000, 1500] as const;
const initialPoint: Coordinate = [105.3188, 61.524];

export default function App() {
  const [point, setPoint] = useState<Coordinate>(initialPoint);
  const [hasPoint, setHasPoint] = useState(false);
  const [radius, setRadius] = useState<number>(500);
  const [address, setAddress] = useState("");
  const [selectedAddress, setSelectedAddress] = useState("");
  const [result, setResult] = useState<AnalysisResult>();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [searching, setSearching] = useState(false);
  const [popup, setPopup] = useState<{ feature: OSMFeature; position: LatLngExpression }>();
  const analysisController = useRef<AbortController | null>(null);
  const geocodeController = useRef<AbortController | null>(null);

  function cancelAnalysis() {
    analysisController.current?.abort();
    analysisController.current = null;
    setLoading(false);
  }

  async function searchAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = address.trim();
    if (!query) return;
    cancelAnalysis();
    geocodeController.current?.abort();
    const controller = new AbortController();
    geocodeController.current = controller;
    setSearching(true);
    setMessage("");
    try {
      const place = await geocodeAddress(query, controller.signal);
      setPoint([place.longitude, place.latitude]);
      setHasPoint(true);
      setSelectedAddress(place.label);
      setResult(undefined);
      setPopup(undefined);
      setMessage("");
    } catch (error) {
      if (!controller.signal.aborted) {
        setMessage(error instanceof Error ? error.message : "Не удалось найти адрес.");
      }
    } finally {
      if (geocodeController.current === controller) {
        geocodeController.current = null;
        setSearching(false);
      }
    }
  }

  async function runAnalysis() {
    geocodeController.current?.abort();
    geocodeController.current = null;
    setSearching(false);
    analysisController.current?.abort();
    const controller = new AbortController();
    analysisController.current = controller;
    setLoading(true);
    setMessage("");
    setPopup(undefined);
    try {
      setResult(await fetchAnalysis(point, radius, controller.signal));
    } catch (error) {
      if (!controller.signal.aborted) {
        setResult(undefined);
        setMessage(error instanceof Error ? error.message : "Не удалось выполнить анализ.");
      }
    } finally {
      if (analysisController.current === controller) {
        analysisController.current = null;
        setLoading(false);
      }
    }
  }

  const mapPosition: [number, number] = [point[1], point[0]];
  const displayedFeatures = useMemo(() => result?.buildings ?? [], [result]);
  const warningCount = result
    ? result.unclassifiedBuildings +
      Math.max(0, result.totalBuildings - result.buildingsWithLevels) +
      Math.max(0, result.residentialBuildings - result.buildingsWithFlats)
    : 0;

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="Геоаналитика отделений, главная">
          <span className="brand-mark" aria-hidden="true">⌖</span>
          <span><strong>Точка роста</strong><small>Геоаналитика отделений</small></span>
        </a>
        <span className="topbar-note">Предварительная оценка территории</span>
      </header>

      <section className="workspace">
        <aside className="panel" aria-label="Параметры и результаты анализа">
          <div className="panel-heading">
            <span className="eyebrow">НОВАЯ ЛОКАЦИЯ</span>
            <h1>Оцените окружение</h1>
            <p>Выберите место на карте или найдите адрес, чтобы изучить застройку и инфраструктуру.</p>
          </div>

          <form className="search-form" onSubmit={searchAddress}>
            <label htmlFor="address">Адрес или город</label>
            <div className="search-control">
              <input
                id="address"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                placeholder="Например, Казань, ул. Баумана, 1"
                autoComplete="street-address"
              />
              <button type="submit" className="icon-button" disabled={searching || loading || !address.trim()} aria-label="Найти адрес">
                {searching ? <span className="spinner small" /> : "⌕"}
              </button>
            </div>
            <small>Поиск выполняется только после отправки запроса.</small>
          </form>

          <div className="location-card">
            <span className="location-dot" />
            <div>
              <strong>Точка анализа</strong>
              <span>{selectedAddress || (hasPoint
                ? `${point[1].toFixed(5)}, ${point[0].toFixed(5)}`
                : "Выберите на карте или найдите адрес")}</span>
            </div>
          </div>

          <fieldset className="radius-field">
            <legend>Радиус анализа</legend>
            <div className="radius-options">
              {radii.map((value) => (
                <button
                  type="button"
                  key={value}
                  className={radius === value ? "radius-option active" : "radius-option"}
                  onClick={() => {
                    cancelAnalysis();
                    setRadius(value);
                    setResult(undefined);
                    setMessage("");
                  }}
                  aria-pressed={radius === value}
                >
                  {value < 1000 ? `${value} м` : `${value / 1000} км`}
                </button>
              ))}
            </div>
          </fieldset>

          <button type="button" className="analyze-button" onClick={runAnalysis} disabled={!hasPoint || loading || searching}>
            {loading ? <><span className="spinner" /> Загружаем данные…</> : "Провести анализ"}
          </button>
          <p className="map-hint">Нажмите на карту, чтобы переместить точку анализа.</p>

          {message && <div className="notice error" role="alert">{message}</div>}

          {result && (
            <section className="results" aria-live="polite">
              <div className="result-title">
                <div><span className="eyebrow">РЕЗУЛЬТАТ АНАЛИЗА</span><h2>В радиусе {radius} м</h2></div>
                <span className="source-badge">OSM</span>
              </div>
              <div className="metric-grid">
                <Metric label="Зданий всего" value={result.totalBuildings} prominent />
                <Metric label="Жилых" value={result.residentialBuildings} color="green" />
                <Metric label="Нежилых" value={result.nonresidentialBuildings} color="blue" />
                <Metric label="Не классифицировано" value={result.unclassifiedBuildings} color="gray" />
                <Metric label="С известной этажностью" value={`${result.buildingsWithLevels} из ${result.totalBuildings}`} />
                <Metric label="Сумма известных этажей" value={result.buildingsWithLevels ? result.totalKnownFloors : "Нет данных"} />
                <Metric label="Квартир указано в OSM" value={result.buildingsWithFlats ? result.knownFlats.toLocaleString("ru-RU") : "Нет данных"} />
                <Metric label="Объектов инфраструктуры" value={result.amenities.length} />
              </div>
              <div className="density-card">
                <span>Плотность жилых зданий</span>
                <strong>{result.densityPerKm2.toFixed(1)} <small>зданий/км²</small></strong>
                <p>Количество жилых зданий / площадь круга анализа</p>
              </div>
              <div className="notice warning">
                <strong>Оценка населения не рассчитывается</strong>
                <p>В OSM нет подтверждённых данных о числе жителей и средней заселённости. Квартиры показаны только там, где их число указано в данных карты.</p>
              </div>
              {warningCount > 0 && (
                <div className="data-note">
                  Данные неполные: этажность или квартиры указаны не для всех зданий; {result.unclassifiedBuildings} зданий не удалось классифицировать.
                </div>
              )}
              {result.totalBuildings === 0 && (
                <div className="notice warning">Здания в выбранном радиусе не найдены. Это не доказывает отсутствие застройки: OpenStreetMap может быть неполной.</div>
              )}
              <p className="result-footnote">Данные OpenStreetMap могут быть неполными и не являются официальной статистикой.</p>
            </section>
          )}
        </aside>

        <div className="map-frame">
          <MapContainer
            center={[61.524, 105.3188]}
            zoom={3}
            className="map"
            scrollWheelZoom
            attributionControl={false}
          >
            <AttributionControl prefix="Leaflet" position="bottomright" />
            <TileLayer
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            />
            <MapInteractions onMapClick={(lat, lon) => {
              cancelAnalysis();
              geocodeController.current?.abort();
              geocodeController.current = null;
              setSearching(false);
              setPoint([lon, lat]);
              setHasPoint(true);
              setSelectedAddress("");
              setResult(undefined);
              setPopup(undefined);
              setMessage("");
            }} />
            {hasPoint && <Recenter point={mapPosition} />}
            {hasPoint && <Marker position={mapPosition} />}
            {hasPoint && <Circle
                center={mapPosition}
                radius={radius}
                pathOptions={{ color: "#635bdb", fillColor: "#635bdb", fillOpacity: 0.08, weight: 2 }}
              />}
            {displayedFeatures.map((feature) => (
              <GeoJSON
                key={String(feature.id)}
                data={feature}
                style={() => ({
                  color: feature.properties.buildingClass === "residential" ? "#169b72" : "#5472d3",
                  fillColor: feature.properties.buildingClass === "residential" ? "#47c69a" : "#7893ee",
                  fillOpacity: 0.55,
                  weight: 1.5,
                })}
                pointToLayer={(_, latlng) => L.circleMarker(latlng, {
                  radius: 5,
                  color: feature.properties.buildingClass === "residential" ? "#169b72" : "#5472d3",
                  fillOpacity: 0.65,
                })}
                eventHandlers={{
                  click: (event: LeafletMouseEvent) => {
                    event.originalEvent.stopPropagation();
                    setPopup({ feature, position: event.latlng });
                  },
                }}
              />
            ))}
            {popup && (
              <Popup position={popup.position} eventHandlers={{ remove: () => setPopup(undefined) }}>
                <BuildingPopup feature={popup.feature} />
              </Popup>
            )}
          </MapContainer>
          <div className="map-overlay">
            <span className="map-status"><span className="live-dot" /> Карта России</span>
            <div className="legend">
              <strong>На карте</strong>
              <span><i className="legend-dot green" /> Жилые здания</span>
              <span><i className="legend-dot blue" /> Нежилые / неизвестные</span>
              <span><i className="legend-circle" /> Радиус анализа</span>
            </div>
          </div>
          <div className="map-coordinates">{hasPoint
            ? `${point[1].toFixed(5)}° с. ш. · ${point[0].toFixed(5)}° в. д.`
            : "Выберите точку на карте"}</div>
        </div>
      </section>
      <footer className="footer">
        <span>Предварительная геоаналитика · без банковских и персональных данных</span>
        <span>Данные: <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></span>
      </footer>
    </main>
  );
}

function Metric({ label, value, prominent = false, color = "" }: {
  label: string;
  value: string | number;
  prominent?: boolean;
  color?: string;
}) {
  return (
    <div className={`metric ${prominent ? "prominent" : ""}`}>
      <span>{label}</span>
      <strong className={color}>{value}</strong>
    </div>
  );
}

function BuildingPopup({ feature }: { feature: OSMFeature }) {
  const properties = feature.properties;
  const address = [properties.street, properties.houseNumber].filter(Boolean).join(", ");
  return (
    <div className="building-popup">
      <strong>{properties.buildingClass === "residential" ? "Жилое здание" : properties.buildingClass === "nonresidential" ? "Нежилое здание" : "Здание, тип неизвестен"}</strong>
      {properties.building && <span>Тип: {properties.building}</span>}
      {address && <span>Адрес: {address}</span>}
      <span>Этажность: {properties.buildingLevels ?? "Нет данных"}</span>
      <span>Высота: {properties.buildingHeight ? `${properties.buildingHeight} м` : "Нет данных"}</span>
      <span>Квартир: {properties.buildingFlats ?? "Нет данных"}</span>
      <span>Расстояние: {Math.round(properties.distanceMeters)} м</span>
      <a href={`https://www.openstreetmap.org/${properties.id}`} target="_blank" rel="noreferrer">Открыть объект OSM ↗</a>
    </div>
  );
}

function MapInteractions({ onMapClick }: { onMapClick: (lat: number, lon: number) => void }) {
  useMapEvents({ click: (event) => onMapClick(event.latlng.lat, event.latlng.lng) });
  return null;
}

function Recenter({ point }: { point: [number, number] }) {
  const map = useMap();
  const [lat, lon] = point;
  useEffect(() => {
    map.setView([lat, lon], Math.max(map.getZoom(), 14));
  }, [lat, lon, map]);
  return null;
}
