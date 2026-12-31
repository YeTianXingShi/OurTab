// Accurate offline NOAA astronomical sunrise/sunset calculator for Chengdu, China.
// Coordinates: Chengdu (30.5728° N, 104.0668° E), China Standard Time (UTC+8).

const CHENGDU_LAT = 30.5728
const CHENGDU_LNG = 104.0668
const CST_OFFSET_MS = 8 * 60 * 60 * 1000
const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI
// Standard official sunrise/sunset solar zenith (90°50')
const ZENITH_DEG = 90.833

export interface ChengduSunInfo {
  sunriseMinutesCST: number // minutes since 00:00 CST (UTC+8)
  sunsetMinutesCST: number  // minutes since 00:00 CST (UTC+8)
  sunriseLabel: string      // e.g. "07:58"
  sunsetLabel: string       // e.g. "18:13"
  nowMinutesCST: number
  isDaytime: boolean
}

function formatHHMM(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440
  const h = Math.floor(clamped / 60)
  const m = clamped % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function dayOfYearUTC(year: number, monthIndex: number, day: number): number {
  const start = Date.UTC(year, 0, 1)
  const curr = Date.UTC(year, monthIndex, day)
  return Math.floor((curr - start) / 86400000) + 1
}

export function getChengduSunInfo(now: Date = new Date()): ChengduSunInfo {
  // Shift timestamp to UTC+8 so calendar date and clock time are always Chengdu local time
  const cstDate = new Date(now.getTime() + CST_OFFSET_MS)
  const year = cstDate.getUTCFullYear()
  const monthIndex = cstDate.getUTCMonth()
  const day = cstDate.getUTCDate()
  const nowMinutesCST = cstDate.getUTCHours() * 60 + cstDate.getUTCMinutes() + cstDate.getUTCSeconds() / 60

  const doy = dayOfYearUTC(year, monthIndex, day)
  // Fractional year in radians (evaluated at local solar noon)
  const gamma = ((2 * Math.PI) / 365) * (doy - 1)

  // NOAA Equation of Time (in minutes)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma))

  // Solar declination angle (in radians)
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma)

  const latRad = CHENGDU_LAT * DEG2RAD
  const cosHa =
    Math.cos(ZENITH_DEG * DEG2RAD) / (Math.cos(latRad) * Math.cos(decl)) -
    Math.tan(latRad) * Math.tan(decl)
  const clampedCosHa = Math.max(-1, Math.min(1, cosHa))
  const haDeg = Math.acos(clampedCosHa) * RAD2DEG

  // Sunrise & sunset in UTC minutes, then shifted +480 min for UTC+8 (CST)
  const sunriseUTC = 720 - 4 * (CHENGDU_LNG + haDeg) - eqTime
  const sunsetUTC = 720 - 4 * (CHENGDU_LNG - haDeg) - eqTime
  const sunriseMinutesCST = sunriseUTC + 480
  const sunsetMinutesCST = sunsetUTC + 480

  const isDaytime = nowMinutesCST >= sunriseMinutesCST && nowMinutesCST < sunsetMinutesCST

  return {
    sunriseMinutesCST,
    sunsetMinutesCST,
    sunriseLabel: formatHHMM(sunriseMinutesCST),
    sunsetLabel: formatHHMM(sunsetMinutesCST),
    nowMinutesCST,
    isDaytime,
  }
}
