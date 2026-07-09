let mapInstance = null;
let markerLayer = null;

export function renderMapView({ section, container, message, results }) {
  const points = (results || [])
    .map(normalizePoint)
    .filter(Boolean)
    .slice(0, 30);

  if (!points.length) {
    const linkCount = (results || []).filter((item) => item?.url).length;
    section.classList.remove("hidden");
    container.classList.add("hidden");
    message.textContent = linkCount
      ? `已找到 ${linkCount} 条外部地图线索，但当前结果没有可直接标注的坐标；请先打开上方地图链接核验。`
      : "暂无可标注坐标，已在上方提供外部地图搜索链接。";
    clearMap();
    return;
  }

  section.classList.remove("hidden");
  container.classList.remove("hidden");
  message.textContent = `已标注 ${points.length} 个可定位地点。地点、距离和开放状态仍需打开地图或官方渠道核验。`;

  if (!window.L) {
    container.classList.add("hidden");
    message.textContent = "地图组件未加载，可能是网络阻止了 Leaflet 资源；请使用上方地图链接核验。";
    return;
  }

  if (!mapInstance) {
    mapInstance = window.L.map(container, {
      scrollWheelZoom: false
    });
    window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors"
    }).addTo(mapInstance);
  }

  if (markerLayer) markerLayer.remove();
  markerLayer = window.L.layerGroup().addTo(mapInstance);

  const bounds = [];
  points.forEach((point) => {
    const marker = window.L.marker([point.lat, point.lon]).addTo(markerLayer);
    marker.bindPopup(buildPopup(point));
    bounds.push([point.lat, point.lon]);
  });

  if (bounds.length === 1) {
    mapInstance.setView(bounds[0], 15);
  } else {
    mapInstance.fitBounds(bounds, { padding: [28, 28] });
  }

  window.setTimeout(() => mapInstance.invalidateSize(), 80);
}

function clearMap() {
  if (markerLayer) {
    markerLayer.remove();
    markerLayer = null;
  }
}

function buildPopup(point) {
  const title = escapeHtml(point.title || point.name || "建议地点");
  const address = escapeHtml(point.address || point.snippet || "地址需核验");
  const query = point.query ? `<p><strong>来源词：</strong>${escapeHtml(point.query)}</p>` : "";
  const link = point.url ? `<a href="${escapeAttribute(point.url)}" target="_blank" rel="noreferrer">打开地图链接</a>` : "";
  return `<strong>${title}</strong><p>${address}</p>${query}${link}`;
}

function normalizePoint(item) {
  if (!item || typeof item !== "object") return null;
  const coordinates = readCoordinates(item) || readCoordinatesFromUrl(item.url);
  if (!coordinates) return null;
  return {
    ...item,
    lat: coordinates.lat,
    lon: coordinates.lon
  };
}

function readCoordinates(item) {
  const lat = firstFiniteNumber(item.lat, item.latitude, item.y, item?.center?.lat);
  const lon = firstFiniteNumber(item.lon, item.lng, item.longitude, item.x, item?.center?.lon, item?.center?.lng);
  if (isValidCoordinate(lat, lon)) return { lat, lon };

  const coordinates = item.geojson?.coordinates || item.geometry?.coordinates;
  if (Array.isArray(coordinates) && coordinates.length >= 2) {
    const geoLon = Number(coordinates[0]);
    const geoLat = Number(coordinates[1]);
    if (isValidCoordinate(geoLat, geoLon)) return { lat: geoLat, lon: geoLon };
  }
  return null;
}

function readCoordinatesFromUrl(url) {
  const text = String(url || "");
  const mlat = text.match(/[?&#]mlat=(-?\d+(?:\.\d+)?)/i);
  const mlon = text.match(/[?&#]mlon=(-?\d+(?:\.\d+)?)/i);
  if (mlat && mlon) {
    const lat = Number(mlat[1]);
    const lon = Number(mlon[1]);
    if (isValidCoordinate(lat, lon)) return { lat, lon };
  }

  const hash = text.match(/#map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/i);
  if (hash) {
    const lat = Number(hash[1]);
    const lon = Number(hash[2]);
    if (isValidCoordinate(lat, lon)) return { lat, lon };
  }
  return null;
}

function firstFiniteNumber(...values) {
  for (const value of values) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return Number.NaN;
}

function isValidCoordinate(lat, lon) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  );
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("`", "&#096;");
}
