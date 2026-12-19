// =====================================================================
// PASS Add-On: 15-Minute Interval Grid, Millisecond Timestamps & Cycles
// Morning:   08:30 AM – 12:30 PM (4 hours -> 16 x 15-min intervals)
// Afternoon: 03:00 PM – 07:00 PM (4 hours -> 16 x 15-min intervals)
// Total:     32 x 15-minute intervals per day, C_w = 5 slots/interval
// =====================================================================

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const INTERVAL_DURATION_MIN = 15; // D_w = 15 minutes
const PLACES_PER_INTERVAL = 5;    // C_w = 5 places per 15-min interval

const HOURLY_WINDOWS = [
  { windowId: 'M1', session: 'morning', labelEn: '08:30 AM – 09:30 AM', labelTa: 'காலை 08:30 – 09:30', startMinutes: 8 * 60 + 30, endMinutes: 9 * 60 + 30 },
  { windowId: 'M2', session: 'morning', labelEn: '09:30 AM – 10:30 AM', labelTa: 'காலை 09:30 – 10:30', startMinutes: 9 * 60 + 30, endMinutes: 10 * 60 + 30 },
  { windowId: 'M3', session: 'morning', labelEn: '10:30 AM – 11:30 AM', labelTa: 'காலை 10:30 – 11:30', startMinutes: 10 * 60 + 30, endMinutes: 11 * 60 + 30 },
  { windowId: 'M4', session: 'morning', labelEn: '11:30 AM – 12:30 PM', labelTa: 'நண்பகல் 11:30 – 12:30', startMinutes: 11 * 60 + 30, endMinutes: 12 * 60 + 30 },
  { windowId: 'E1', session: 'afternoon', labelEn: '03:00 PM – 04:00 PM', labelTa: 'பிற்பகல் 03:00 – 04:00', startMinutes: 15 * 60, endMinutes: 16 * 60 },
  { windowId: 'E2', session: 'afternoon', labelEn: '04:00 PM – 05:00 PM', labelTa: 'மாலை 04:00 – 05:00', startMinutes: 16 * 60, endMinutes: 17 * 60 },
  { windowId: 'E3', session: 'afternoon', labelEn: '05:00 PM – 06:00 PM', labelTa: 'மாலை 05:00 – 06:00', startMinutes: 17 * 60, endMinutes: 18 * 60 },
  { windowId: 'E4', session: 'afternoon', labelEn: '06:00 PM – 07:00 PM', labelTa: 'மாலை 06:00 – 07:00', startMinutes: 18 * 60, endMinutes: 19 * 60 }
];

function format24hHHMM(totalMinutes) {
  const minsInDay = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(minsInDay / 60);
  const m = minsInDay % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatMinutesToTime(totalMinutes) {
  const rounded = Math.round(totalMinutes);
  const minsInDay = ((rounded % 1440) + 1440) % 1440;
  let h = Math.floor(minsInDay / 60);
  const m = minsInDay % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
}

function formatMinutesToTimeExact(totalMinutes) {
  const totalSeconds = Math.max(0, Math.round(totalMinutes * 60));
  const secsInDay = totalSeconds % 86400;
  let h = Math.floor(secsInDay / 3600);
  const m = Math.floor((secsInDay % 3600) / 60);
  const s = secsInDay % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} ${ampm}`;
}

// Build 32 x 15-minute intervals from the 8 hourly windows
const INTERVALS = [];
for (const win of HOURLY_WINDOWS) {
  for (let q = 0; q < 4; q++) {
    const startMinutes = win.startMinutes + q * INTERVAL_DURATION_MIN;
    const endMinutes = startMinutes + INTERVAL_DURATION_MIN;
    const start24 = format24hHHMM(startMinutes);
    const end24 = format24hHHMM(endMinutes);
    INTERVALS.push({
      intervalId: `${win.windowId}_Q${q + 1}`,
      windowId: win.windowId,
      quarter: q + 1,
      session: win.session,
      label24: `${start24}–${end24}`,
      labelEn: `${formatMinutesToTime(startMinutes)} – ${formatMinutesToTime(endMinutes)}`,
      shortLabel: `${start24}–${end24}`,
      windowLabelEn: win.labelEn,
      windowLabelTa: win.labelTa,
      startMinutes,
      endMinutes,
      durationMinutes: INTERVAL_DURATION_MIN,
      capacity: PLACES_PER_INTERVAL
    });
  }
}

const INTERVAL_MAP = new Map(INTERVALS.map(i => [i.intervalId, i]));

function getIntervalById(intervalId) {
  if (!intervalId) return null;
  return INTERVAL_MAP.get(String(intervalId)) || null;
}

function getWindowById(windowId) {
  return HOURLY_WINDOWS.find(w => w.windowId === windowId) || null;
}

/**
 * Formats an epoch-ms timestamp in HH:mm:ss.SSS (exact milliseconds, IST UTC+05:30).
 */
function formatTimestampMs(ms = Date.now(), useIST = true) {
  const effective = useIST ? ms + IST_OFFSET_MS : ms;
  const d = new Date(effective);
  const hh = String(useIST ? d.getUTCHours() : d.getHours()).padStart(2, '0');
  const mm = String(useIST ? d.getUTCMinutes() : d.getMinutes()).padStart(2, '0');
  const ss = String(useIST ? d.getUTCSeconds() : d.getSeconds()).padStart(2, '0');
  const sss = String(useIST ? d.getUTCMilliseconds() : d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${sss}`;
}

function getISTParts(referenceDate = new Date()) {
  const ms = referenceDate instanceof Date ? referenceDate.getTime() : Number(referenceDate) || Date.now();
  const shifted = new Date(ms + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const date = shifted.getUTCDate();
  const dayOfWeek = shifted.getUTCDay();
  const hours = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  const dateKey = `${year}-${String(month + 1).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  return { year, month, date, dayOfWeek, hours, minutes, dateKey, monthKey, currentMinutes: hours * 60 + minutes };
}

function getCurrentMonthKey(referenceDate = new Date()) {
  return getISTParts(referenceDate).monthKey;
}

function getUpcomingBookingDays(referenceDate = new Date(), count = 7) {
  const ist = getISTParts(referenceDate);
  const baseUtc = Date.UTC(ist.year, ist.month, ist.date);
  const dayNamesEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayNamesTa = ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'];
  const monthNamesEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthNamesTa = ['ஜன', 'பிப்', 'மார்', 'ஏப்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆக', 'செப்', 'அக்', 'நவ', 'டிச'];

  const days = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(baseUtc + i * 86400000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const dt = d.getUTCDate();
    const dow = d.getUTCDay();
    const dateKey = `${y}-${String(m + 1).padStart(2, '0')}-${String(dt).padStart(2, '0')}`;
    days.push({
      index: i,
      dateKey,
      monthKey: `${y}-${String(m + 1).padStart(2, '0')}`,
      dayEn: dayNamesEn[dow],
      dayTa: dayNamesTa[dow],
      shortDayEn: dayNamesEn[dow].slice(0, 3),
      shortDayTa: dayNamesTa[dow],
      dateNum: dt,
      monthEn: monthNamesEn[m],
      monthTa: monthNamesTa[m],
      year: y,
      fullDateEn: `${dayNamesEn[dow]}, ${monthNamesEn[m]} ${dt}, ${y}`,
      fullDateTa: `${dayNamesTa[dow]}, ${dt} ${monthNamesTa[m]} ${y}`,
      isToday: i === 0,
      isPast: false
    });
  }
  return days;
}

function isIntervalPassed(dateKey, intervalObj, referenceDate = new Date()) {
  if (!intervalObj) return true;
  const ist = getISTParts(referenceDate);
  if (dateKey < ist.dateKey) return true;
  if (dateKey > ist.dateKey) return false;
  // Close interval 1 minute before it ends
  return ist.currentMinutes >= (intervalObj.endMinutes - 1);
}

module.exports = {
  INTERVAL_DURATION_MIN,
  PLACES_PER_INTERVAL,
  HOURLY_WINDOWS,
  INTERVALS,
  getIntervalById,
  getWindowById,
  formatTimestampMs,
  formatMinutesToTime,
  formatMinutesToTimeExact,
  getISTParts,
  getCurrentMonthKey,
  getUpcomingBookingDays,
  isIntervalPassed
};
