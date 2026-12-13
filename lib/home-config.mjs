export const HOME_LAYOUT_LIMIT = 50_000;
export const DEFAULT_HOME_WEATHER = {
  city: '北京',
  latitude: 39.9042,
  longitude: 116.4074,
  unit: 'celsius',
};

export function normalizeHomeLayout(value, fallback = '') {
  return typeof value === 'string' && value.length <= HOME_LAYOUT_LIMIT ? value : fallback;
}

export function normalizeCfHandle(value) {
  return typeof value === 'string' ? value.trim().replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 100) : '';
}

function numberInRange(input, min, max, fallback) {
  if (input === '' || input == null) return fallback;
  const number = Number(input);
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

export function normalizeHomeWeather(value) {
  const weather = value && typeof value === 'object' ? value : {};
  return {
    city: typeof weather.city === 'string' ? weather.city.trim().slice(0, 80) : DEFAULT_HOME_WEATHER.city,
    latitude: numberInRange(weather.latitude, -90, 90, DEFAULT_HOME_WEATHER.latitude),
    longitude: numberInRange(weather.longitude, -180, 180, DEFAULT_HOME_WEATHER.longitude),
    unit: weather.unit === 'fahrenheit' ? 'fahrenheit' : 'celsius',
  };
}
