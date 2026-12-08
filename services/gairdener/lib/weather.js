// weather.js — the weather forecast used by the Gairdener service.
//
// The forecast comes from Open-Meteo (https://open-meteo.com), which needs no
// account and no key. The request carries the position set in the settings of the
// service, rounded to two decimals (about one kilometre), and nothing else. With
// no position set, there is no forecast and no request.

'use strict';

const SOURCE = 'https://api.open-meteo.com/v1/forecast';
const FRESH_MS = 30 * 60 * 1000;           // a forecast is asked again after this time
const USABLE_MS = 6 * 60 * 60 * 1000;      // an old forecast is still shown for this long
const TIMEOUT_MS = 15000;

function createWeather(settings, log) {
    const latitude = settings.LATITUDE;
    const longitude = settings.LONGITUDE;
    const configured = latitude !== '' && longitude !== '';
    let cache = null;                       // { time, hours }
    let asking = null;

    async function fetchForecast() {
        const base = process.env.OLAF_TEST_WEATHER_URL || SOURCE;
        const url = base + '?latitude=' + Number(latitude).toFixed(2) + '&longitude=' + Number(longitude).toFixed(2) +
            '&hourly=temperature_2m,precipitation,precipitation_probability,et0_fao_evapotranspiration' +
            '&forecast_days=3&timeformat=unixtime&timezone=UTC';
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
            const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
            if (!response.ok) throw new Error('answer ' + response.status);
            const data = await response.json();
            const hourly = data && data.hourly;
            if (!hourly || !Array.isArray(hourly.time)) throw new Error('unexpected answer');
            const number = (list, index) => (Array.isArray(list) && typeof list[index] === 'number' ? list[index] : null);
            const hours = [];
            for (let i = 0; i < hourly.time.length && i < 96; i++) {
                if (typeof hourly.time[i] !== 'number') continue;
                hours.push({
                    t: hourly.time[i],
                    temperature: number(hourly.temperature_2m, i),
                    rain: number(hourly.precipitation, i),
                    probability: number(hourly.precipitation_probability, i),
                    et0: number(hourly.et0_fao_evapotranspiration, i),
                });
            }
            return hours;
        } finally {
            clearTimeout(timer);
        }
    }

    async function refresh() {
        if (!configured) return;
        if (cache && Date.now() - cache.time < FRESH_MS) return;
        if (!asking) {
            asking = fetchForecast().then((hours) => {
                cache = { time: Date.now(), hours };
            }, (e) => {
                log('the weather forecast could not be read (' + e.message + ').');
            }).then(() => { asking = null; });
        }
        await asking;
    }

    function round(value) { return Math.round(value * 10) / 10; }

    function summarize(hours) {
        const now = Math.floor(Date.now() / 1000);
        let rain12 = 0;
        let rain24 = 0;
        let et024 = 0;
        let maxTemperature = null;
        for (const hour of hours) {
            if (hour.t < now - 3600 || hour.t >= now + 24 * 3600) continue;
            if (hour.rain !== null) {
                rain24 += hour.rain;
                if (hour.t < now + 12 * 3600) rain12 += hour.rain;
            }
            if (hour.et0 !== null) et024 += hour.et0;
            if (hour.temperature !== null && (maxTemperature === null || hour.temperature > maxTemperature)) {
                maxTemperature = hour.temperature;
            }
        }
        return { rain12: round(rain12), rain24: round(rain24), maxTemperature, et024: round(et024) };
    }

    // forecast(hours) : { available, reason, hours: [...], summary }
    async function forecast(count) {
        if (!configured) {
            return {
                available: false,
                reason: 'The position is not set: set LATITUDE and LONGITUDE in the settings of the service.',
                hours: [], summary: null,
            };
        }
        await refresh();
        if (!cache || Date.now() - cache.time > USABLE_MS) {
            return { available: false, reason: 'The weather forecast could not be read.', hours: [], summary: null };
        }
        const now = Math.floor(Date.now() / 1000);
        const coming = cache.hours.filter((hour) => hour.t >= now - 3600);
        return {
            available: true, reason: '', read: Math.floor(cache.time / 1000),
            hours: coming.slice(0, Math.max(1, Math.min(72, count || 24))),
            summary: summarize(cache.hours),
        };
    }

    // What is known now, without waiting for a request (for the state of the service).
    function known() {
        if (!configured) return { available: false, configured: false };
        if (!cache || Date.now() - cache.time > USABLE_MS) return { available: false, configured: true };
        return Object.assign({ available: true, configured: true }, summarize(cache.hours));
    }

    return { forecast, known, refresh, configured };
}

module.exports = { createWeather };
