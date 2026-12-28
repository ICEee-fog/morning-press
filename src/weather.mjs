// Optional morning weather via Open-Meteo (free, no API key required).
// Fails softly to null so weather hiccups never delay the morning paper.
import { bounded } from './catalog.mjs';

const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

const WEATHER_EN = {
  clear: 'Clear',
  cloudy: 'Cloudy',
  fog: 'Fog',
  rain: 'Rain',
  snow: 'Snow',
  storm: 'Thunderstorm',
};

export function classifyWmoCode(code) {
  const n = Number(code);
  if (!Number.isFinite(n)) return { condition: 'cloudy', label: '微阴' };
  if (n === 0) return { condition: 'clear', label: '晴朗' };
  if (n === 1) return { condition: 'clear', label: '晴间少云' };
  if (n === 2) return { condition: 'cloudy', label: '多云' };
  if (n === 3) return { condition: 'cloudy', label: '阴天' };
  if (n === 45 || n === 48) return { condition: 'fog', label: '薄雾' };
  if ([51, 53, 55, 56, 57].includes(n)) return { condition: 'rain', label: '细雨' };
  if ([61, 80].includes(n)) return { condition: 'rain', label: '小雨' };
  if ([63, 66, 81].includes(n)) return { condition: 'rain', label: '中雨' };
  if ([65, 67, 82].includes(n)) return { condition: 'rain', label: '大雨' };
  if ([71, 77, 85].includes(n)) return { condition: 'snow', label: '微雪' };
  if ([73, 75, 86].includes(n)) return { condition: 'snow', label: '落雪' };
  if ([95, 96, 99].includes(n)) return { condition: 'storm', label: '雷雨' };
  return { condition: 'cloudy', label: '多云' };
}

function candidateNames(city) {
  const raw = String(city || '').trim();
  const stripped = raw.replace(/[市省区县]$/u, '').trim();
  return stripped && stripped !== raw ? [raw, stripped] : [raw];
}

async function fetchJson(url, fetchImpl, signal) {
  const res = await fetchImpl(url, {
    redirect: 'error',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) throw Error(`Weather HTTP ${res.status}`);
  return res.json();
}

export async function fetchWeather(city, { fetchImpl = fetch, signal, timeoutMs = 8000 } = {}) {
  const cleanCity = typeof city === 'string' ? city.replace(/[\r\n\p{Cc}]/gu, '').trim() : '';
  if (!cleanCity || Array.from(cleanCity).length > 64) return null;
  try {
    return await bounded(async (stepSignal) => {
      let place = null;
      for (const q of candidateNames(cleanCity)) {
        const languages = /\p{Script=Han}/u.test(q) ? ['en', 'zh'] : ['en'];
        for (const language of languages) {
          const geoUrl = `${GEOCODE_URL}?name=${encodeURIComponent(q)}&count=1&language=${language}&format=json`;
          const data = await fetchJson(geoUrl, fetchImpl, stepSignal);
          const hit = Array.isArray(data?.results) ? data.results[0] : null;
          if (hit && Number.isFinite(hit.latitude) && Number.isFinite(hit.longitude)) {
            place = { display_name: hit.name || cleanCity, latitude: hit.latitude, longitude: hit.longitude };
            break;
          }
        }
        if (place) break;
      }
      if (!place) return null;
      const forecastUrl = `${FORECAST_URL}?latitude=${encodeURIComponent(place.latitude)}&longitude=${encodeURIComponent(place.longitude)}` +
        '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=1&timezone=auto';
      const data = await fetchJson(forecastUrl, fetchImpl, stepSignal);
      const cur = data?.current;
      if (!cur || !Number.isFinite(cur.temperature_2m)) return null;
      const daily = data?.daily;
      const num = (field) => Number.isFinite(daily?.[field]?.[0]) ? Math.round(daily[field][0]) : null;
      const dailyCode = num('weather_code');
      const classified = classifyWmoCode(dailyCode ?? cur.weather_code);
      return {
        city: cleanCity,
        display_name: place.display_name,
        date: typeof daily?.time?.[0] === 'string' ? daily.time[0] : null,
        condition: classified.condition,
        label: classified.label,
        temp_c: Math.round(cur.temperature_2m),
        temp_min_c: num('temperature_2m_min'),
        temp_max_c: num('temperature_2m_max'),
        precip_prob_pct: num('precipitation_probability_max'),
      };
    }, timeoutMs, signal);
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

export function formatWeatherMasthead(weather) {
  if (!weather || typeof weather !== 'object') return '';
  const range = Number.isFinite(weather.temp_min_c) && Number.isFinite(weather.temp_max_c)
    ? `${weather.temp_min_c}–${weather.temp_max_c}°C`
    : Number.isFinite(weather.temp_min_c) ? `${weather.temp_min_c}°C`
      : Number.isFinite(weather.temp_max_c) ? `${weather.temp_max_c}°C` : null;
  const now = [
    Number.isFinite(weather.temp_c) && `now ${weather.temp_c}°C`,
    Number.isFinite(weather.precip_prob_pct) && `rain ${weather.precip_prob_pct}%`,
  ].filter(Boolean).join(', ');
  const main = [WEATHER_EN[weather.condition] || weather.label, range].filter(Boolean).join(', ');
  const conditions = [main, now && `(${now})`].filter(Boolean).join(' ');
  if (!conditions) return '';
  const name = weather.display_name || weather.city || 'Weather';
  return `${name}: ${conditions}`;
}
