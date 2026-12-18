const $ = s => document.querySelector(s), $$ = s => document.querySelectorAll(s);

const CACHE_KEY = "cloud_weather_cache_v1";
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 минут свежести кэша погоды

const DEFAULT_CITY = {
    name: "Portland",
    admin1: "Oregon",
    country: "United States",
    latitude: 45.5234,
    longitude: -122.6762
};

const DEFAULT_COMPARE_CITIES = [
    { name: "Portland", country: "Oregon", icon: "🌤️", temp: 18, aqi: "Good" },
    { name: "London", country: "United Kingdom", icon: "🌧️", temp: 14, aqi: "Good" }
];

function loadSavedState() {
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch (e) {
        return null;
    }
}

function saveState(patch) {
    try {
        const prev = loadSavedState() || {};
        const next = {
            ...prev,
            ...patch,
            savedAt: Date.now()
        };
        localStorage.setItem(CACHE_KEY, JSON.stringify(next));
    } catch (e) {
        // Игнорируем ошибки переполнения или приватного режима
    }
}

const savedState = loadSavedState();

let unit = savedState?.unit === "F" ? "F" : "C";
let theme = savedState?.theme === "light" ? "light" : "dark";
let currentCity = savedState?.currentCity || { ...DEFAULT_CITY };
let currentWeatherData = savedState?.currentWeatherData || null;
let currentAqiData = savedState?.currentAqiData || null;
let compareCities = Array.isArray(savedState?.compareCities) && savedState.compareCities.length > 0
    ? savedState.compareCities
    : DEFAULT_COMPARE_CITIES.map(c => ({ ...c }));

function applyTheme(nextTheme) {
    theme = nextTheme === "light" ? "light" : "dark";
    const isLight = theme === "light";
    document.body.classList.toggle("light", isLight);
    $("#lightMode")?.classList.toggle("active", isLight);
    $("#darkMode")?.classList.toggle("active", !isLight);
    saveState({ theme });
}

function applyUnitUI() {
    $$("[data-unit]").forEach(b => b.classList.toggle("active", b.dataset.unit === unit));
}

function weatherCodeToInfo(code) {
    const map = {
        0: { icon: "☀️", desc: "Clear sky" }, 1: { icon: "🌤️", desc: "Mainly clear" },
        2: { icon: "⛅", desc: "Partly cloudy" }, 3: { icon: "☁️", desc: "Overcast" },
        45: { icon: "🌫️", desc: "Fog" }, 48: { icon: "🌫️", desc: "Depositing rime fog" },
        51: { icon: "🌦️", desc: "Light drizzle" }, 53: { icon: "🌦️", desc: "Moderate drizzle" },
        55: { icon: "🌧️", desc: "Dense drizzle" }, 61: { icon: "🌧️", desc: "Slight rain" },
        63: { icon: "🌧️", desc: "Moderate rain" }, 65: { icon: "🌧️", desc: "Heavy rain" },
        71: { icon: "🌨️", desc: "Slight snow fall" }, 73: { icon: "🌨️", desc: "Moderate snow fall" },
        75: { icon: "🌨️", desc: "Heavy snow fall" }, 80: { icon: "🌦️", desc: "Slight rain showers" },
        95: { icon: "⛈️", desc: "Thunderstorm" }
    };
    return map[code] || { icon: "❓", desc: "Unknown" };
}

function getWeatherTip(tempC, weatherCode, windSpeed) {
    if ([95].includes(weatherCode)) return "Thunderstorms expected — stay indoors if possible";
    if ([71, 73, 75].includes(weatherCode)) return "Snowfall likely — wear warm boots and dress in layers";
    if ([61, 63, 65, 80, 51, 53, 55].includes(weatherCode)) return "Rain expected — grab an umbrella or waterproof coat";
    if (windSpeed >= 35) return "Strong winds — secure loose items and wear a windproof layer";

    if (tempC <= -10) return "Extreme cold — heavy winter coat, hat, and gloves essential";
    if (tempC <= 2) return "Cold weather — warm coat and scarf recommended";
    if (tempC <= 12) return "Chilly air — layer up with a jacket or sweater";
    if (tempC <= 20) return "Light jacket recommended this evening";
    if (tempC <= 27) return "Pleasant warmth — light breathable clothing is ideal";
    return "Hot weather — stay hydrated, wear sunscreen, and seek shade";
}

function temp(n) {
    if (n === undefined || n === null) return "—";
    return unit === "C" ? `${Math.round(n)}°` : `${Math.round(n * 9 / 5 + 32)}°`;
}

function apiLocalTimeToMs(isoLocalStr, utcOffsetSeconds = 0) {
    const [datePart, timePart = "00:00"] = isoLocalStr.split("T");
    const [y, m, d] = datePart.split("-").map(Number);
    const [hh = 0, mm = 0, ss = 0] = timePart.split(":").map(Number);
    return Date.UTC(y, m - 1, d, hh, mm, ss) - utcOffsetSeconds * 1000;
}

function formatApiTime(isoLocalStr, utcOffsetSeconds = 0) {
    const ms = apiLocalTimeToMs(isoLocalStr, utcOffsetSeconds);
    return new Date(ms).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "UTC"
    });
}

async function fetchWeather(lat, lon) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m&hourly=temperature_2m,precipitation_probability,weather_code,visibility,pressure_msl&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_probability_max&timezone=auto&forecast_days=7`;
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error("HTTP error!");
        return await response.json();
    } catch (error) { return null; }
}

async function fetchAirQuality(lat, lon) {
    const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5,pm10,ozone`;
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error("HTTP error!");
        return await response.json();
    } catch (error) { return null; }
}

async function geocodeCity(name) {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=en&format=json`;
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error("HTTP error!");
        const data = await response.json();
        return data.results && data.results.length > 0 ? data.results[0] : null;
    } catch (error) { return null; }
}

async function reverseGeocode(lat, lon) {
    try {
        const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&accept-language=en`;
        const response = await fetch(url);
        if (!response.ok) return null;
        const data = await response.json();
        const addr = data.address || {};
        return {
            name: addr.city || addr.town || addr.village || addr.state || "Current location",
            admin1: addr.state || "",
            country: addr.country || ""
        };
    } catch (error) {
        return null;
    }
}

async function loadCoords(cityObj, { showLoadingToast = true } = {}) {
    if (showLoadingToast) toast(`Loading weather for ${cityObj.name}...`);

    const [weather, aqi] = await Promise.all([
        fetchWeather(cityObj.latitude, cityObj.longitude),
        fetchAirQuality(cityObj.latitude, cityObj.longitude)
    ]);

    if (!weather) {
        if (currentWeatherData) {
            updateUI(currentWeatherData, currentAqiData, currentCity);
            toast("Offline mode: showing cached weather");
        }
        return false;
    }

    currentCity = { ...cityObj };
    currentWeatherData = weather;
    currentAqiData = aqi;

    saveState({
        currentCity,
        currentWeatherData,
        currentAqiData
    });

    updateUI(weather, aqi, currentCity);
    return true;
}

async function loadCity(cityName) {
    toast(`Loading weather for ${cityName}...`);
    const geo = await geocodeCity(cityName);
    if (!geo) {
        toast(`City "${cityName}" not found.`);
        return;
    }

    const nextCity = {
        name: geo.name,
        admin1: geo.admin1 || "",
        country: geo.country || "",
        latitude: geo.latitude,
        longitude: geo.longitude
    };

    await loadCoords(nextCity, { showLoadingToast: false });
}

function updateDaylight(data) {
    const daily = data.daily;
    if (!daily || !daily.sunrise || !daily.sunset) return;

    const offsetSec = data.utc_offset_seconds || 0;
    const sunriseMs = apiLocalTimeToMs(daily.sunrise[0], offsetSec);
    const sunsetMs = apiLocalTimeToMs(daily.sunset[0], offsetSec);
    const nowMs = data.current && data.current.time
        ? apiLocalTimeToMs(data.current.time, offsetSec)
        : Date.now();

    $(".sun-times").innerHTML = `
        <div><span>Sunrise</span><b>${formatApiTime(daily.sunrise[0], offsetSec)}</b></div>
        <div><span>Sunset</span><b>${formatApiTime(daily.sunset[0], offsetSec)}</b></div>
    `;

    const totalDayMs = Math.max(1, sunsetMs - sunriseMs);
    const totalMinutes = Math.round(totalDayMs / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;

    const isDark = (data.current && data.current.is_day === 0) || nowMs < sunriseMs || nowMs > sunsetMs;
    const bodyEl = $(".sun-arc span");
    const footEls = $$(".daylight-foot span, .daylight-foot b");

    if (footEls[0]) footEls[0].textContent = `${hours}h ${mins}m daylight`;

    if (!isDark) {
        const rawProgress = (nowMs - sunriseMs) / totalDayMs;
        const progress = Math.max(0, Math.min(1, rawProgress));
        const percent = Math.round(progress * 100);

        if (bodyEl) {
            bodyEl.textContent = "☼";
            bodyEl.style.color = "#f6c65f";
            bodyEl.style.textShadow = "0 0 20px #f6c65f99";
            bodyEl.style.left = `${6 + progress * 88}%`;
            bodyEl.style.top = `${72 - Math.sin(progress * Math.PI) * 58}%`;
        }
        if (footEls[1]) footEls[1].textContent = `${percent}% complete`;
    } else {
        const nextSunriseMs = daily.sunrise[1]
            ? apiLocalTimeToMs(daily.sunrise[1], offsetSec)
            : sunriseMs + 24 * 3600 * 1000;
        const prevSunsetMs = nowMs < sunriseMs
            ? sunsetMs - 24 * 3600 * 1000
            : sunsetMs;
        const nightStart = nowMs < sunriseMs ? prevSunsetMs : sunsetMs;
        const nightEnd = nowMs < sunriseMs ? sunriseMs : nextSunriseMs;
        const nightDuration = Math.max(1, nightEnd - nightStart);
        const nightProgress = Math.max(0, Math.min(1, (nowMs - nightStart) / nightDuration));
        const nightPercent = Math.round(nightProgress * 100);

        if (bodyEl) {
            bodyEl.textContent = "☾";
            bodyEl.style.color = "#8fd8e8";
            bodyEl.style.textShadow = "0 0 18px #63c9d888";
            bodyEl.style.left = `${6 + nightProgress * 88}%`;
            bodyEl.style.top = `${66 - Math.sin(nightProgress * Math.PI) * 32}%`;
        }
        if (footEls[1]) footEls[1].textContent = `Night · ${nightPercent}%`;
    }
}

function updateUI(data, aqiData, city) {
    if (!data || !data.current) return;

    const current = data.current;
    const hourly = data.hourly;
    const daily = data.daily;

    const parts = [city.name, city.admin1, city.country].filter(Boolean);
    $("#cityName").textContent = [...new Set(parts)].join(", ");
    if ($("#citySearch")) $("#citySearch").value = city.name;
    $("#condition").textContent = weatherCodeToInfo(current.weather_code).desc;
    $("#currentTemp").textContent = temp(current.temperature_2m);
    $("#feels").textContent = temp(current.apparent_temperature);

    if (daily && daily.temperature_2m_max) {
        $("#high").textContent = temp(daily.temperature_2m_max[0]);
        $("#low").textContent = temp(daily.temperature_2m_min[0]);
    }

    const tipEl = $("#weatherTip");
    if (tipEl) {
        tipEl.textContent = getWeatherTip(
            current.temperature_2m,
            current.weather_code,
            current.wind_speed_10m || 0
        );
    }

    if (hourly && hourly.time) {
        let startIndex = hourly.time.findIndex(t => new Date(t) >= new Date());
        if (startIndex === -1) startIndex = 0;
        let hoursHtml = '';
        for (let i = 0; i < 8; i++) {
            const idx = startIndex + i;
            if (idx < hourly.time.length) {
                const info = weatherCodeToInfo(hourly.weather_code[idx]);
                const timeLabel = i === 0 ? "Now" : new Date(hourly.time[idx]).toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
                hoursHtml += `<div class="hour ${i === 0 ? 'selected' : ''}"><span>${timeLabel}</span><span class="wx">${info.icon}</span><strong>${temp(hourly.temperature_2m[idx])}</strong><em>♧ ${hourly.precipitation_probability[idx] || 0}%</em></div>`;
            }
        }
        $("#hours").innerHTML = hoursHtml;
    }

    if (daily && daily.time) {
        const minTempWeek = Math.min(...daily.temperature_2m_min);
        const maxTempWeek = Math.max(...daily.temperature_2m_max);
        const totalRange = maxTempWeek - minTempWeek || 1;

        let weekHtml = '';
        daily.time.forEach((t, i) => {
            const info = weatherCodeToInfo(daily.weather_code[i]);
            const dayName = i === 0 ? "Today" : new Date(t + "T00:00:00").toLocaleDateString('en-US', { weekday: 'short' });
            const rainProb = daily.precipitation_probability_max ? daily.precipitation_probability_max[i] : 0;
            const low = daily.temperature_2m_min[i];
            const high = daily.temperature_2m_max[i];

            const leftPercent = ((low - minTempWeek) / totalRange) * 100;
            const widthPercent = Math.max(10, ((high - low) / totalRange) * 100);

            weekHtml += `
            <div class="forecast-row">
                <span class="day">${dayName}</span>
                <span class="wx">${info.icon}</span>
                <span class="desc">${info.desc}</span>
                <span class="rain">💧 ${rainProb}%</span>
                <span class="low">${temp(low)}</span>
                <div class="range">
                    <i style="margin-left: ${leftPercent}%; width: ${widthPercent}%"></i>
                </div>
                <span class="high">${temp(high)}</span>
            </div>`;
        });
        $("#weekRows").innerHTML = weekHtml;
    }

    const nowIdx = hourly && hourly.time ? hourly.time.findIndex(t => new Date(t) >= new Date()) : -1;

    if (daily && daily.uv_index_max) {
        const uvMarker = $(".uv-scale b");
        if (uvMarker) uvMarker.style.left = `${Math.min(100, Math.max(0, (daily.uv_index_max[0] / 11) * 100))}%`;
    }

    updateDaylight(data);

    if (current.wind_direction_10m !== undefined) {
        const rad = (current.wind_direction_10m - 90) * Math.PI / 180;
        const compassDot = $(".compass i");
        if (compassDot) {
            compassDot.style.left = `${50 + 35 * Math.cos(rad)}%`;
            compassDot.style.top = `${50 + 35 * Math.sin(rad)}%`;
        }
        $(".wind-stats strong").innerHTML = `${Math.round(current.wind_speed_10m)}<small> km/h</small>`;
        $(".wind-stats p b").textContent = `${Math.round(current.wind_direction_10m)}°`;
        $(".compass-center").textContent = getWindDirection(current.wind_direction_10m);
    }

    if (current.relative_humidity_2m !== undefined) {
        $(".humidity .metric-number").innerHTML = `${Math.round(current.relative_humidity_2m)}<small>%</small>`;
        $(".humidity .meter i").style.width = `${current.relative_humidity_2m}%`;
    }

    const visCard = $(".visibility-card");
    if (visCard) {
        const visBlock = visCard.querySelectorAll(".visibility-stats > div")[0];
        const cloudBlock = visCard.querySelectorAll(".visibility-stats > div")[1];
        const meterFill = visCard.querySelector(".visibility-meter i");

        let visKm = 16.2;
        if (hourly && hourly.visibility && nowIdx !== -1 && hourly.visibility[nowIdx] != null) {
            visKm = hourly.visibility[nowIdx] / 1000;
        }

        const clouds = current.cloud_cover != null ? current.cloud_cover : 0;

        if (visBlock) {
            visBlock.querySelector("strong").innerHTML = `${visKm.toFixed(1)}<small> km</small>`;
            let visText = "Excellent";
            if (visKm <= 5) visText = "Poor";
            else if (visKm <= 10) visText = "Moderate";
            else if (visKm <= 15) visText = "Good";
            visBlock.querySelector("em").textContent = visText;
        }

        if (cloudBlock) {
            cloudBlock.querySelector("strong").innerHTML = `${clouds}<small>%</small>`;
            let cloudText = "Clear";
            if (clouds >= 25) cloudText = "Scattered";
            if (clouds >= 60) cloudText = "Broken";
            if (clouds >= 90) cloudText = "Overcast";
            cloudBlock.querySelector("em").textContent = cloudText;
        }

        if (meterFill) {
            const percent = Math.min(100, (visKm / 20) * 100);
            meterFill.style.width = `${percent}%`;
        }
    }

    if (current.pressure_msl !== undefined) {
        $(".pressure .metric-number").innerHTML = `${Math.round(current.pressure_msl)}<small> hPa</small>`;

        let pastIdx = nowIdx - 3;
        if (pastIdx >= 0 && hourly && hourly.pressure_msl) {
            const pastPressure = hourly.pressure_msl[pastIdx];
            const diff = current.pressure_msl - pastPressure;

            const risingBox = $(".rising");
            const arrow = risingBox.querySelector("span");
            const title = risingBox.querySelector("b");
            const subtitle = risingBox.querySelector("small");
            const chartPath = $(".pressure-chart path");

            if (diff > 1) {
                risingBox.style.color = "var(--green)";
                title.style.color = "var(--green)";
                arrow.style.background = "#214139";
                arrow.style.color = "var(--green)";
                arrow.textContent = "↗";
                title.textContent = "Rising";
                subtitle.textContent = `+${Math.round(diff)} hPa in 3 hours`;
                chartPath.setAttribute("stroke", "#70cfa7");
            } else if (diff < -1) {
                risingBox.style.color = "#e66e57";
                title.style.color = "#e66e57";
                arrow.style.background = "#432224";
                arrow.style.color = "#e66e57";
                arrow.textContent = "↘";
                title.textContent = "Falling";
                subtitle.textContent = `${Math.round(diff)} hPa in 3 hours`;
                chartPath.setAttribute("stroke", "#e66e57");
            } else {
                risingBox.style.color = "var(--muted)";
                title.style.color = "var(--muted)";
                arrow.style.background = "#232d3d";
                arrow.style.color = "#9aa7b8";
                arrow.textContent = "→";
                title.textContent = "Steady";
                subtitle.textContent = "±0 hPa in 3 hours";
                chartPath.setAttribute("stroke", "#8996aa");
            }
        }
    }

    if (aqiData && aqiData.current) {
        const aqi = aqiData.current.us_aqi;
        const airCard = $(".air-card");

        airCard.querySelector(".aqi-ring strong").textContent = aqi;

        let aqiColor, aqiText, aqiDesc;
        if (aqi <= 50) { aqiColor = "#72d3a5"; aqiText = "Good"; aqiDesc = "Air is clear"; }
        else if (aqi <= 100) { aqiColor = "#f4bd5b"; aqiText = "Moderate"; aqiDesc = "Acceptable quality"; }
        else { aqiColor = "#e66e57"; aqiText = "Unhealthy"; aqiDesc = "Sensitive groups beware"; }

        airCard.querySelector(".aqi-ring").style.background = `conic-gradient(${aqiColor} ${Math.min(100, (aqi/150)*100)}%, #2b3a4e 0)`;
        airCard.querySelector(".aqi-ring").style.border = "none";

        const pill = airCard.querySelector(".pill");
        pill.textContent = aqiText;
        pill.style.background = `${aqiColor}20`;
        pill.style.color = aqiColor;

        airCard.querySelector(".air-main b").textContent = aqiDesc;

        airCard.querySelectorAll(".air-details b")[0].textContent = Math.round(aqiData.current.pm2_5 || 0);
        airCard.querySelectorAll(".air-details b")[1].textContent = Math.round(aqiData.current.pm10 || 0);
        airCard.querySelectorAll(".air-details b")[2].textContent = Math.round(aqiData.current.ozone || 0);
    }

    updateClock();
}

function getWindDirection(deg) {
    const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
    return dirs[Math.round((deg % 360) / 22.5) % 16];
}

$("#locationBtn").onclick = () => {
    if (!navigator.geolocation) {
        toast("Geolocation is not supported by your browser.");
        return;
    }

    toast("Detecting your location...");

    navigator.geolocation.getCurrentPosition(
        async (pos) => {
            const { latitude, longitude } = pos.coords;
            const geo = await reverseGeocode(latitude, longitude);

            const nextCity = {
                name: geo?.name || "Current location",
                admin1: geo?.admin1 || "",
                country: geo?.country || "",
                latitude,
                longitude
            };

            const ok = await loadCoords(nextCity, { showLoadingToast: false });
            if (ok) toast(`Location updated: ${currentCity.name}`);
            else toast("Failed to load weather for your location.");
        },
        (err) => {
            if (err.code === err.PERMISSION_DENIED) {
                toast("Location access denied. Allow it in browser settings.");
            } else {
                toast("Unable to get your location.");
            }
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
};

$$("[data-unit]").forEach(b => b.onclick = () => {
    unit = b.dataset.unit;
    applyUnitUI();
    saveState({ unit });
    if (currentWeatherData) updateUI(currentWeatherData, currentAqiData, currentCity);
    renderCities();
});

$("#lightMode").onclick = () => applyTheme("light");
$("#darkMode").onclick = () => applyTheme("dark");

$("#searchForm").onsubmit = e => {
    e.preventDefault();
    const q = $("#citySearch").value.trim();
    if (q) loadCity(q);
};

function updateClock() {
    const d = new Date();
    $("#clock").textContent = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
    $("#localTime").textContent = $("#clock").textContent;
    $("#date").textContent = d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

function toast(t) {
    const el = $("#toast");
    el.textContent = t;
    el.classList.add("show");
    clearTimeout(window.toastTimer);
    window.toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

const modal = $("#detailsModal");
$("#closeModal").onclick = () => modal.classList.remove('active');
window.onclick = (e) => { if (e.target === modal) modal.classList.remove('active'); };

$("#weeklyDetailsBtn").onclick = () => {
    if (!currentWeatherData || !currentWeatherData.daily) return;
    $("#modalTitle").textContent = "7-Day Detailed Forecast";
    let html = `<div class="detail-row header"><span>Day</span><span>Weather</span><span>Max/Min</span><span>UV / Precip</span></div>`;
    const daily = currentWeatherData.daily;
    daily.time.forEach((t, i) => {
        const info = weatherCodeToInfo(daily.weather_code[i]);
        html += `<div class="detail-row"><span><b>${i === 0 ? 'Today' : new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</b></span><span>${info.icon} ${info.desc}</span><span>${temp(daily.temperature_2m_max[i])} / ${temp(daily.temperature_2m_min[i])}</span><span>UV: ${daily.uv_index_max[i] || '—'} | Rain: ${daily.precipitation_probability_max[i]}%</span></div>`;
    });
    $("#modalBody").innerHTML = html; modal.classList.add('active');
};

$("#hourlyDetailsBtn").onclick = () => {
    if (!currentWeatherData || !currentWeatherData.hourly) return;
    $("#modalTitle").textContent = "Next 24 Hours Details";
    let html = `<div class="detail-row header"><span>Time</span><span>Weather</span><span>Temp</span><span>Precip</span></div>`;
    const hourly = currentWeatherData.hourly;
    let startIndex = hourly.time.findIndex(t => new Date(t) >= new Date());
    for (let i = startIndex; i < startIndex + 24 && i < hourly.time.length; i++) {
        const info = weatherCodeToInfo(hourly.weather_code[i]);
        html += `<div class="detail-row"><span><b>${i === startIndex ? 'Now' : new Date(hourly.time[i]).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</b></span><span>${info.icon} ${info.desc}</span><span>${temp(hourly.temperature_2m[i])}</span><span>Rain: ${hourly.precipitation_probability[i]}%</span></div>`;
    }
    $("#modalBody").innerHTML = html; modal.classList.add('active');
};

function renderCities() {
    $("#cityCards").innerHTML = compareCities.map(c => `
        <div class="city-card">
            <button class="remove-city" data-name="${c.name}">×</button>
            <b>${c.name}</b><span>${c.country}</span>
            <div class="wx">${c.icon}</div><strong>${temp(c.temp)}</strong><hr>
            <small>● AQI ${c.aqi}</small>
        </div>`).join('');
    $$(".remove-city").forEach(btn => btn.onclick = (e) => {
        compareCities = compareCities.filter(c => c.name !== e.target.dataset.name);
        saveState({ compareCities });
        renderCities();
        toast("Removed from comparison");
    });
}

$("#addCity").onclick = async () => {
    if (compareCities.length >= 3) return toast("Maximum 3 cities.");
    const name = prompt("Enter a city:");
    if (!name) return;

    const geo = await geocodeCity(name.trim());
    if (!geo) return toast("City not found");
    if (compareCities.some(c => c.name.toLowerCase() === geo.name.toLowerCase())) return toast("Already added");

    const weather = await fetchWeather(geo.latitude, geo.longitude);
    if (weather) {
        compareCities.push({
            name: geo.name,
            country: geo.country || "",
            icon: weatherCodeToInfo(weather.current.weather_code).icon,
            temp: weather.current.temperature_2m,
            aqi: "Good"
        });
        saveState({ compareCities });
        renderCities();
        toast(`${geo.name} added`);
    }
};

document.addEventListener("DOMContentLoaded", () => {
    applyTheme(theme);
    applyUnitUI();
    renderCities();
    updateClock();

    const cacheAge = savedState?.savedAt ? Date.now() - savedState.savedAt : Infinity;
    const hasFreshCache = Boolean(currentWeatherData) && cacheAge < CACHE_TTL_MS;

    if (currentWeatherData) {
        updateUI(currentWeatherData, currentAqiData, currentCity);
    }

    if (!hasFreshCache) {
        loadCoords(currentCity, { showLoadingToast: !currentWeatherData });
    }

    setInterval(updateClock, 30000);
    setInterval(() => {
        if (currentWeatherData) updateDaylight(currentWeatherData);
    }, 30000);
});