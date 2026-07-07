/* ===================== Clock ===================== */
function tickClock(){
  const el = document.getElementById('clock');
  el.textContent = new Date().toLocaleTimeString();
}
tickClock();
setInterval(tickClock, 1000);

/* ===================== Weather code -> label map =====================
   Open-Meteo returns numeric WMO weather codes. We map the ones we
   care about to human-readable labels. */
const WEATHER_CODES = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Depositing rime fog',
  51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle',
  61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain',
  71: 'Slight snow', 73: 'Moderate snow', 75: 'Heavy snow',
  80: 'Rain showers', 81: 'Moderate showers', 82: 'Violent showers',
  95: 'Thunderstorm', 96: 'Thunderstorm w/ hail', 99: 'Severe thunderstorm'
};
function describeCode(code){
  return WEATHER_CODES[code] || 'Conditions unavailable';
}

/* ===================== DOM refs ===================== */
const form = document.getElementById('searchForm');
const input = document.getElementById('cityInput');
const btn = document.getElementById('searchBtn');
const stateBox = document.getElementById('stateBox');
const result = document.getElementById('result');

/* ===================== UI state helpers ===================== */
function showLoading(city){
  result.classList.remove('visible');
  stateBox.style.display = 'block';
  stateBox.className = 'state-box';
  stateBox.innerHTML = `<span class="pulse-dot"></span>Fetching live data for "${escapeHtml(city)}"…`;
}

function showError(title, detail){
  result.classList.remove('visible');
  stateBox.style.display = 'flex';
  stateBox.className = 'state-box error';
  stateBox.innerHTML = `
    <div>
      <div>${escapeHtml(title)}</div>
      <span class="code">${escapeHtml(detail || '')}</span>
    </div>`;
}

function hideStateBox(){
  stateBox.style.display = 'none';
}

function escapeHtml(str){
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

/* ===================== Core fetch flow ===================== */

// Step 1: turn a city name into coordinates using Open-Meteo's geocoding API.
async function geocodeCity(city){
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`;
  const res = await fetch(url);
  if (!res.ok){
    throw new Error(`Geocoding service returned HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data.results || data.results.length === 0){
    const notFound = new Error(`No location found matching "${city}"`);
    notFound.code = 'NOT_FOUND';
    throw notFound;
  }
  return data.results[0];
}

// Step 2: fetch current + hourly + daily weather for those coordinates.
async function fetchWeather(lat, lon){
  const params = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,pressure_msl',
    hourly: 'temperature_2m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min',
    forecast_days: '5',
    timezone: 'auto'
  });
  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok){
    throw new Error(`Weather service returned HTTP ${res.status}`);
  }
  return res.json();
}

// Renders the barograph-style SVG trace from the nested hourly arrays.
function renderTrace(hourly){
  const svg = document.getElementById('traceSvg');
  const labelsEl = document.getElementById('traceLabels');
  svg.innerHTML = '';
  labelsEl.innerHTML = '';

  if (!hourly || !Array.isArray(hourly.time) || !Array.isArray(hourly.temperature_2m)){
    return;
  }

  // take the next 24 hourly points from "now"
  const now = new Date();
  let startIdx = hourly.time.findIndex(t => new Date(t) >= now);
  if (startIdx === -1) startIdx = 0;
  const times = hourly.time.slice(startIdx, startIdx + 24);
  const temps = hourly.temperature_2m.slice(startIdx, startIdx + 24);

  if (temps.length === 0) return;

  const min = Math.min(...temps);
  const max = Math.max(...temps);
  const range = (max - min) || 1;
  const w = 600, h = 120, pad = 8;

  const points = temps.map((t, i) => {
    const x = (i / (temps.length - 1)) * (w - pad * 2) + pad;
    const y = h - pad - ((t - min) / range) * (h - pad * 2);
    return [x, y];
  });

  const pathD = points.map((p, i) => (i === 0 ? `M${p[0]},${p[1]}` : `L${p[0]},${p[1]}`)).join(' ');

  const ns = 'http://www.w3.org/2000/svg';
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathD);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', '#5fd4e8');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-linecap', 'round');
  svg.appendChild(path);

  // area fill under the line
  const areaD = pathD + ` L${points[points.length-1][0]},${h} L${points[0][0]},${h} Z`;
  const area = document.createElementNS(ns, 'path');
  area.setAttribute('d', areaD);
  area.setAttribute('fill', 'rgba(95,212,232,0.10)');
  area.setAttribute('stroke', 'none');
  svg.insertBefore(area, path);

  // 4 evenly spaced time labels
  const labelCount = 4;
  for (let i = 0; i < labelCount; i++){
    const idx = Math.round((i / (labelCount - 1)) * (times.length - 1));
    const d = new Date(times[idx]);
    const span = document.createElement('span');
    span.textContent = d.toLocaleTimeString([], { hour: '2-digit' });
    labelsEl.appendChild(span);
  }
}

// Renders the 5-day outlook strip from the nested daily arrays.
function renderForecast(daily){
  const row = document.getElementById('forecastRow');
  row.innerHTML = '';

  if (!daily || !Array.isArray(daily.time)) return;

  daily.time.forEach((dateStr, i) => {
    const date = new Date(dateStr);
    const dayLabel = date.toLocaleDateString([], { weekday: 'short' });
    const code = daily.weather_code[i];
    const max = Math.round(daily.temperature_2m_max[i]);
    const min = Math.round(daily.temperature_2m_min[i]);

    const card = document.createElement('div');
    card.className = 'forecast-day';
    card.innerHTML = `
      <div class="day-label">${dayLabel}</div>
      <div class="day-cond">${describeCode(code)}</div>
      <div class="day-temps"><span class="max">${max}°</span><span class="min">${min}°</span></div>
    `;
    row.appendChild(card);
  });
}

// Renders all the parsed data into the DOM.
function renderWeather(place, weatherData){
  const cur = weatherData.current;

  document.getElementById('locName').textContent = `${place.name}${place.admin1 ? ', ' + place.admin1 : ''}`;
  document.getElementById('locMeta').textContent =
    `${place.country || ''} · ${place.latitude.toFixed(2)}°, ${place.longitude.toFixed(2)}°`;
  document.getElementById('updatedAt').textContent =
    'Updated ' + new Date(cur.time).toLocaleString();

  document.getElementById('tempValue').textContent = Math.round(cur.temperature_2m);
  document.getElementById('conditionLabel').textContent = describeCode(cur.weather_code);
  document.getElementById('feelsLike').textContent = `Feels like ${Math.round(cur.apparent_temperature)}°C`;

  document.getElementById('humidityValue').textContent = `${cur.relative_humidity_2m}%`;
  document.getElementById('windValue').textContent = `${cur.wind_speed_10m} km/h`;
  document.getElementById('pressureValue').textContent = `${Math.round(cur.pressure_msl)} hPa`;

  renderTrace(weatherData.hourly);
  renderForecast(weatherData.daily);

  hideStateBox();
  result.classList.add('visible');
}

/* ===================== Form submit handler ===================== */
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const city = input.value.trim();

  if (!city){
    showError('Type a city name first.', 'No input provided');
    return;
  }

  btn.disabled = true;
  showLoading(city);

  try{
    const place = await geocodeCity(city);
    const weatherData = await fetchWeather(place.latitude, place.longitude);
    renderWeather(place, weatherData);
  } catch(err){
    if (!navigator.onLine){
      showError('You appear to be offline.', 'navigator.onLine === false');
    } else if (err.code === 'NOT_FOUND'){
      showError(err.message, 'Try a different spelling, or add a country e.g. "Paris, France"');
    } else if (err instanceof TypeError){
      // fetch() throws a TypeError on network failure / CORS / DNS issues
      showError('Could not reach the weather service.', err.message);
    } else {
      showError('Something went wrong fetching weather data.', err.message);
    }
  } finally {
    btn.disabled = false;
  }
});

/* Default city on first load, purely for demonstration */
window.addEventListener('DOMContentLoaded', () => {
  input.value = 'Puri';
  form.requestSubmit();
});