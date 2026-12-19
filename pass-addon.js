// =====================================================================
// Smart Slot Booking Frontend (15-Min Grid & Live FPS Crowd)
// - Morning 8:30 AM–12:30 PM & Afternoon 3:00 PM–7:00 PM (5 slots each)
// - Silent auto-detection of Priority Access from citizen profile
// - Seamless 2-minute hold countdown & live updates
// =====================================================================

(function () {
  const API_BASE = window.location.origin;

  const addonState = {
    shopCode: null,
    dateKey: null,
    grid: null,
    shops: [],
    priorityFlag: false,
    missedFlag: false,
    // Up to 3 ranked selections: [{ intervalId, slotIndex, rank, label24 }]
    selections: [],
    // Active 2-min soft-hold lock
    activeHold: null, // { holdToken, intervalId, slotIndex, expiresAt, ingressTimeStr }
    nextOpenHint: null, // { intervalId, slotIndex } highlighted on 409 conflict
    banner: null, // { type: 'success'|'error'|'info', text }
    eventSource: null,
    pollTimer: null,
    countdownTimer: null,
    loading: false,
    expanded: true,
    citizenKey: 'anon-' + Math.random().toString(36).slice(2, 8)
  };

  function detectCitizenPriority(c) {
    if (!c) return { priorityFlag: 0, missedFlag: 0 };
    const card = String(c.card_type || '');
    const age = Number(c.age || 0);
    const isPriority = Boolean(
      c.priority_flag === 1 || c.priority_flag === true ||
      c.is_senior === 1 || c.is_senior === true ||
      c.differently_abled === 1 || c.differently_abled === true ||
      (age >= 60) ||
      /aay|antyodaya|priority|senior|disabled/i.test(card)
    );
    const isMissed = Boolean(c.missed_flag === 1 || c.missed_flag === true);
    return { priorityFlag: isPriority ? 1 : 0, missedFlag: isMissed ? 1 : 0 };
  }

  function getActiveCitizen() {
    try {
      if (typeof state !== 'undefined' && state && state.citizen) {
        return state.citizen;
      }
    } catch (_) {}
    return null;
  }

  function getCartItems() {
    try {
      if (typeof state !== 'undefined' && state && Array.isArray(state.cart) && state.cart.length > 0) {
        return state.cart.map(x => `${x.name} (${x.qty} kg)`);
      }
    } catch (_) {}
    return ['Rice (20 kg)', 'Sugar (2 kg)', 'Toor Dhal (1 kg)'];
  }

  function getEffectiveCitizenKey() {
    const c = getActiveCitizen();
    if (c && c.mobile_number) return String(c.mobile_number).replace(/[^0-9]/g, '').slice(-10);
    return addonState.citizenKey;
  }

  function getEffectiveShopCode() {
    if (addonState.shopCode) return addonState.shopCode;
    const c = getActiveCitizen();
    return (c && c.fps_shop_code) ? c.fps_shop_code : 'TN-FPS-1201';
  }

  function rankLabel(rank) {
    if (rank === 1) return '1st Choice';
    if (rank === 2) return '2nd Choice';
    if (rank === 3) return '3rd Choice';
    return `Choice ${rank}`;
  }

  function personSvg(filled) {
    if (filled) {
      return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="12" cy="7" r="4"/>
        <path d="M5 20c0-3.9 3.1-7 7-7s7 3.1 7 7v1H5v-1z"/>
      </svg>`;
    }
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="7" r="3.5"/>
      <path d="M5.5 20c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5"/>
    </svg>`;
  }

  function lockSvg() {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2"/>
      <path d="M8 11V7a4 4 0 0 1 8 0v4"/>
    </svg>`;
  }

  function setBanner(type, text) {
    addonState.banner = { type, text };
    renderAddon();
  }

  async function fetchShopsAndGrid() {
    const shopCode = getEffectiveShopCode();
    const qsDate = addonState.dateKey ? `&date_key=${encodeURIComponent(addonState.dateKey)}` : '';
    try {
      const [gridRes, shopsRes] = await Promise.all([
        fetch(`${API_BASE}/api/pass/grid?shop_code=${encodeURIComponent(shopCode)}${qsDate}`),
        fetch(`${API_BASE}/api/pass/shops${addonState.dateKey ? `?date_key=${encodeURIComponent(addonState.dateKey)}` : ''}`)
      ]);
      if (gridRes.ok) {
        const g = await gridRes.json();
        addonState.grid = g;
        addonState.shopCode = g.shopCode;
        addonState.dateKey = g.dateKey;
      }
      if (shopsRes.ok) {
        const s = await shopsRes.json();
        addonState.shops = s.shops || [];
      }
      renderAddon();
    } catch (err) {
      setBanner('error', `Unable to refresh live slot availability. Please try again.`);
    }
  }

  function startRealtimeSync() {
    if (addonState.eventSource) return;
    try {
      const es = new EventSource(`${API_BASE}/api/pass/events`);
      const onChange = () => { fetchShopsAndGrid(); };
      ['slot_hold', 'slot_release', 'slot_booked', 'slot_cancelled', 'pass_allocated', 'portability_updated'].forEach(evt => {
        es.addEventListener(evt, onChange);
      });
      es.onerror = () => {
        // Keep polling fallback running quietly
      };
      addonState.eventSource = es;
    } catch (_) {}

    if (!addonState.pollTimer) {
      addonState.pollTimer = setInterval(() => {
        const el = document.getElementById('pass-addon-mount');
        if (el) fetchShopsAndGrid();
      }, 2000);
    }

    if (!addonState.countdownTimer) {
      addonState.countdownTimer = setInterval(() => {
        if (!addonState.activeHold) return;
        const left = Math.ceil((addonState.activeHold.expiresAt - Date.now()) / 1000);
        const timerEl = document.getElementById('pass-hold-timer');
        if (left <= 0) {
          addonState.activeHold = null;
          addonState.selections = [];
          setBanner('info', 'Your 2-minute slot hold expired and the spot is now available again.');
          fetchShopsAndGrid();
        } else if (timerEl) {
          const mm = String(Math.floor(left / 60)).padStart(2, '0');
          const ss = String(left % 60).padStart(2, '0');
          timerEl.textContent = `${mm}:${ss}`;
        }
      }, 1000);
    }
  }

  async function releaseCurrentHold(silent) {
    const h = addonState.activeHold;
    if (!h) return;
    addonState.activeHold = null;
    try {
      await fetch(`${API_BASE}/api/pass/release-hold`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop_code: getEffectiveShopCode(),
          date_key: addonState.dateKey,
          interval_id: h.intervalId,
          slot_index: h.slotIndex,
          hold_token: h.holdToken,
          citizen_key: getEffectiveCitizenKey()
        })
      });
      if (!silent) {
        addonState.selections = [];
        setBanner('info', 'Your held slot has been released.');
        fetchShopsAndGrid();
      }
    } catch (_) {}
  }

  window.addEventListener('beforeunload', () => {
    const h = addonState.activeHold;
    if (h && navigator.sendBeacon) {
      const payload = new Blob([JSON.stringify({
        shop_code: getEffectiveShopCode(),
        date_key: addonState.dateKey,
        interval_id: h.intervalId,
        slot_index: h.slotIndex,
        hold_token: h.holdToken,
        citizen_key: getEffectiveCitizenKey()
      })], { type: 'application/json' });
      navigator.sendBeacon(`${API_BASE}/api/pass/release-hold`, payload);
    }
  });

  async function handlePersonClick(intervalId, slotIndex) {
    if (!addonState.grid) return;
    const iv = addonState.grid.intervals.find(x => x.intervalId === intervalId);
    if (!iv || iv.isPassed) return;

    const c = getActiveCitizen();
    const existingIdx = addonState.selections.findIndex(s => s.intervalId === intervalId && s.slotIndex === slotIndex);
    if (existingIdx >= 0) {
      const removed = addonState.selections.splice(existingIdx, 1)[0];
      addonState.selections.forEach((s, i) => { s.rank = i + 1; });
      if (addonState.activeHold && addonState.activeHold.intervalId === removed.intervalId && addonState.activeHold.slotIndex === removed.slotIndex) {
        await releaseCurrentHold(true);
      }
      renderAddon();
      return;
    }

    // If first choice or replacing primary hold, acquire atomic 2-min soft-hold lock
    const isPrimary = addonState.selections.length === 0;
    if (isPrimary) {
      try {
        const res = await fetch(`${API_BASE}/api/pass/hold`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shop_code: getEffectiveShopCode(),
            date_key: addonState.dateKey,
            interval_id: intervalId,
            slot_index: slotIndex,
            citizen_key: getEffectiveCitizenKey(),
            citizen_name: c ? c.full_name : 'Beneficiary',
            mobile_number: c ? c.mobile_number : '',
            smart_card_no: c ? c.smart_card_no : ''
          })
        });
        const data = await res.json();
        if (res.status === 409) {
          const alt = data.alternatives && data.alternatives[0];
          addonState.nextOpenHint = alt ? { intervalId: alt.intervalId, slotIndex: alt.slotIndex } : null;
          setBanner('error', `That slot was just taken.${alt ? ` Next open slot highlighted: ${alt.label24}.` : ' Please pick another open spot.'}`);
          fetchShopsAndGrid();
          return;
        }
        if (!res.ok) {
          setBanner('error', data.error || 'Could not reserve this slot right now.');
          return;
        }
        addonState.nextOpenHint = null;
        addonState.activeHold = {
          holdToken: data.holdToken,
          intervalId,
          slotIndex,
          expiresAt: data.expiresAt,
          ingressTimeStr: data.ingressTimeStr
        };
        setBanner('info', `Slot reserved for 2 minutes (${iv.label24}). Continue to payment before the timer ends.`);
      } catch (err) {
        setBanner('error', `Network error acquiring hold: ${err.message}`);
        return;
      }
    } else if (addonState.selections.length >= 3) {
      // Rotate out 3rd choice
      addonState.selections.pop();
    }

    addonState.selections.push({
      intervalId,
      slotIndex,
      rank: addonState.selections.length + 1,
      label24: iv.label24
    });
    fetchShopsAndGrid();
  }

  async function autoPickBest() {
    const items = getCartItems();
    const detected = detectCitizenPriority(getActiveCitizen());
    try {
      const res = await fetch(`${API_BASE}/api/pass/auto-pick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop_code: getEffectiveShopCode(),
          date_key: addonState.dateKey,
          priority_flag: detected.priorityFlag,
          missed_flag: detected.missedFlag,
          cart_item_count: items.length
        })
      });
      const data = await res.json();
      if (!data.best) {
        setBanner('error', 'No open 15-minute slots remaining on this day.');
        return;
      }
      addonState.selections = [];
      await releaseCurrentHold(true);
      await handlePersonClick(data.best.intervalId, data.best.suggestedSlotIndex);
      setBanner('success', `Selected the best open slot: ${data.best.label24}. ${detected.priorityFlag ? 'Priority Access Applied. ' : ''}Click Continue to Payment to confirm.`);
    } catch (err) {
      setBanner('error', 'Could not find an open slot right now. Please select one manually.');
    }
  }

  async function confirmInstantBooking() {
    const primary = addonState.selections[0];
    if (!primary) return setBanner('error', 'Select an available slot first.');
    const c = getActiveCitizen();
    const detected = detectCitizenPriority(c);
    const items = getCartItems();
    try {
      const res = await fetch(`${API_BASE}/api/pass/book`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop_code: getEffectiveShopCode(),
          date_key: addonState.dateKey,
          date_label: addonState.dateKey,
          interval_id: primary.intervalId,
          slot_index: primary.slotIndex,
          citizen_name: c ? c.full_name : 'Beneficiary',
          mobile_number: c ? c.mobile_number : '',
          smart_card_no: c ? c.smart_card_no : '',
          citizen_key: getEffectiveCitizenKey(),
          hold_token: addonState.activeHold ? addonState.activeHold.holdToken : undefined,
          priority_flag: detected.priorityFlag,
          missed_flag: detected.missedFlag,
          items,
          preference_rank: 1,
          mode: 'FCFS'
        })
      });
      const data = await res.json();
      if (res.status === 409) {
        const alt = data.alternatives && data.alternatives[0];
        addonState.nextOpenHint = alt ? { intervalId: alt.intervalId, slotIndex: alt.slotIndex } : null;
        setBanner('error', `That slot was just taken.${alt ? ` Next open slot highlighted: ${alt.label24}.` : ''}`);
        fetchShopsAndGrid();
        return;
      }
      if (!res.ok) {
        setBanner('error', data.error || 'Booking failed.');
        return;
      }
      addonState.activeHold = null;
      addonState.selections = [];
      addonState.nextOpenHint = null;
      setBanner('success', `Booking confirmed! Token ${data.booking.id} for ${primary.label24}.`);
      if (typeof fetchBookingsFromBackend === 'function') fetchBookingsFromBackend();
      fetchShopsAndGrid();
    } catch (err) {
      setBanner('error', 'Booking could not be completed. Please try again.');
    }
  }

  async function queuePassBatch() {
    if (addonState.selections.length === 0) return setBanner('error', 'Select 1 to 3 preferred 15-min intervals first.');
    const c = getActiveCitizen();
    const prefs = Array.from(new Set(addonState.selections.map(s => s.intervalId))).slice(0, 3);
    try {
      const res = await fetch(`${API_BASE}/api/pass/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop_code: getEffectiveShopCode(),
          date_key: addonState.dateKey,
          citizen_name: c ? c.full_name : 'Beneficiary',
          mobile_number: c ? c.mobile_number : '',
          smart_card_no: c ? c.smart_card_no : '',
          preferences: prefs,
          priority_flag: addonState.priorityFlag ? 1 : 0,
          missed_flag: addonState.missedFlag ? 1 : 0,
          items: getCartItems()
        })
      });
      const data = await res.json();
      if (!res.ok) return setBanner('error', data.error || 'Could not queue PASS request.');
      await releaseCurrentHold(true);
      addonState.selections = [];
      setBanner('success', `Slot preferences saved (${prefs.join(', ')}).`);
      fetchShopsAndGrid();
    } catch (err) {
      setBanner('error', `PASS queue error: ${err.message}`);
    }
  }

  async function runPassAllocation() {
    try {
      const res = await fetch(`${API_BASE}/api/pass/allocate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop_code: getEffectiveShopCode(),
          date_key: addonState.dateKey
        })
      });
      const data = await res.json();
      if (!res.ok) return setBanner('error', data.error || 'PASS allocation failed.');
      const m = data.pass && data.pass.metrics;
      setBanner('success', `${data.committedCount} slot(s) assigned successfully.`);
      if (typeof fetchBookingsFromBackend === 'function') fetchBookingsFromBackend();
      fetchShopsAndGrid();
    } catch (err) {
      setBanner('error', `PASS allocation error: ${err.message}`);
    }
  }

  async function changeShopPortability() {
    const sel = document.getElementById('pass-portability-select');
    if (!sel || !sel.value) return;
    const targetShopCode = sel.value;
    const c = getActiveCitizen();
    try {
      const res = await fetch(`${API_BASE}/api/pass/portability`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mobile_number: c ? c.mobile_number : '',
          smart_card_no: c ? c.smart_card_no : '',
          citizen_name: c ? c.full_name : 'Beneficiary',
          target_shop_code: targetShopCode
        })
      });
      const data = await res.json();
      if (res.status === 409) {
        setBanner('error', `🔒 Portability Blocked: ${data.error}`);
        return;
      }
      if (!res.ok) {
        setBanner('error', data.error || 'Could not change shop.');
        return;
      }
      await releaseCurrentHold(true);
      addonState.shopCode = data.shop.shop_code;
      addonState.selections = [];
      setBanner('success', data.message);
      fetchShopsAndGrid();
    } catch (err) {
      setBanner('error', `Portability error: ${err.message}`);
    }
  }

  function selectDay(dateKey) {
    releaseCurrentHold(true);
    addonState.dateKey = dateKey;
    addonState.selections = [];
    addonState.nextOpenHint = null;
    fetchShopsAndGrid();
  }

  function togglePriority(kind, checked) {
    if (kind === 'priority') addonState.priorityFlag = Boolean(checked);
    if (kind === 'missed') addonState.missedFlag = Boolean(checked);
    renderAddon();
  }

  function renderHourlySection(title, sessionName, grid) {
    const windows = (grid.hourlyWindows || []).filter(w => w.session === sessionName);
    const myKey = getEffectiveCitizenKey();

    return `
      <div class="pass-session-block">
        <div class="pass-session-title">${title}</div>
        ${windows.map(win => {
          const ivs = (grid.intervals || []).filter(iv => iv.windowId === win.windowId);
          return `
            <div class="pass-hour-group">
              <div class="pass-hour-label">
                <span>🕒 ${win.labelEn}</span>
                <span style="color:#64748b;font-weight:600;">4 × 15-min intervals • 5 icons each</span>
              </div>
              <div class="pass-intervals-grid">
                ${ivs.map(iv => {
                  const selInIv = addonState.selections.find(s => s.intervalId === iv.intervalId);
                  const badgeCls = selInIv ? (selInIv.rank === 2 ? 'rank-2' : selInIv.rank === 3 ? 'rank-3' : '') : '';
                  return `
                    <div class="pass-interval-card ${iv.isPassed ? 'is-passed' : ''} ${selInIv ? 'is-selected' : ''}">
                      <div class="pass-interval-head">
                        <span class="pass-interval-time">
                          ${iv.label24}
                          ${selInIv ? `<span class="pass-rank-badge ${badgeCls}">${rankLabel(selInIv.rank)}</span>` : ''}
                        </span>
                        <span class="pass-interval-avail ${iv.availableCount === 0 ? 'full' : ''}">
                          ${iv.isPassed ? 'Passed' : `${iv.availableCount} / 5 available`}
                        </span>
                      </div>
                      <div class="pass-icons-row">
                        ${iv.slots.map(slot => {
                          const isSelected = addonState.selections.some(s => s.intervalId === iv.intervalId && s.slotIndex === slot.slotIndex);
                          const isMyHold = slot.status === 'HELD' && slot.citizenKey === myKey;
                          const isHint = addonState.nextOpenHint && addonState.nextOpenHint.intervalId === iv.intervalId && addonState.nextOpenHint.slotIndex === slot.slotIndex;

                          if (slot.status === 'BOOKED') {
                            return `<button type="button" class="pass-person-btn booked" disabled title="Already booked">${lockSvg()}</button>`;
                          }
                          if (slot.status === 'HELD' && !isMyHold) {
                            return `<button type="button" class="pass-person-btn held" disabled title="Temporarily held by another family">${lockSvg()}</button>`;
                          }
                          if (iv.isPassed) {
                            return `<button type="button" class="pass-person-btn held" disabled title="Time slot passed">${personSvg(false)}</button>`;
                          }
                          const rankCls = isSelected && selInIv ? `rank-${selInIv.rank}` : '';
                          return `<button type="button"
                            class="pass-person-btn ${isSelected || isMyHold ? `selected ${rankCls}` : 'available'} ${isHint ? 'next-open-hint' : ''}"
                            onclick="window.PassAddon.clickIcon('${iv.intervalId}', ${slot.slotIndex})"
                            title="Arrival around ${slot.estimatedArrivalTime}${isSelected ? ' (Selected)' : ' (Click to select)'}">
                            ${personSvg(isSelected || isMyHold)}
                          </button>`;
                        }).join('')}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderAddon() {
    const mount = document.getElementById('pass-addon-mount');
    if (!mount) return;
    // Do not wipe Part 2 Payment / QR Pass view during background SSE/polling ticks
    if (document.querySelector('.p2-method-tabs') || document.querySelector('.p2-pass-ticket')) {
      return;
    }
    const existingHost = document.getElementById('p2-workflow-host');
    const grid = addonState.grid;
    if (!grid) {
      mount.innerHTML = `<div class="pass-card"><div class="pass-card-title">⏳ Loading available time slots...</div></div>`;
      return;
    }

    const shop = grid.shop || { shop_code: grid.shopCode, shop_name: grid.shopCode, ward: 'N/A', district: 'Tamil Nadu', counters: 2, confirmedBookings: 0, availableCapacity: 160, totalCapacity: 160, crowdColor: 'green', crowdLabel: 'Low Crowd' };
    const detected = detectCitizenPriority(getActiveCitizen());
    const crowdCls = shop.crowdColor === 'red' ? 'pass-crowd-red' : shop.crowdColor === 'yellow' ? 'pass-crowd-yellow' : 'pass-crowd-green';
    const holdLeft = addonState.activeHold ? Math.max(0, Math.ceil((addonState.activeHold.expiresAt - Date.now()) / 1000)) : 0;
    const holdMmSs = `${String(Math.floor(holdLeft / 60)).padStart(2, '0')}:${String(holdLeft % 60).padStart(2, '0')}`;

    mount.innerHTML = `
      ${existingHost ? existingHost.outerHTML : ''}
      <div class="pass-addon-root">
        ${addonState.banner ? `<div class="pass-alert pass-alert-${addonState.banner.type}">${addonState.banner.text}</div>` : ''}

        <!-- Fair Price Shop Location, Live Crowd & Portability -->
        <div class="pass-card">
          <div class="pass-card-header">
            <div>
              <h3 class="pass-card-title">🏪 Your Fair Price Shop & Live Crowd</h3>
              <p class="pass-card-sub">
                <b>${shop.shop_code}</b> — ${shop.shop_name} • ${shop.ward}, ${shop.district}
              </p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
              ${detected.priorityFlag ? `<span class="pass-priority-badge">⭐ Priority Access Applied</span>` : ''}
              <span class="pass-pill ${crowdCls}">● ${shop.crowdLabel} (${shop.fillPct || 0}%)</span>
              <span class="pass-pill pass-pill-live">● Live</span>
            </div>
          </div>

          <div class="pass-fps-metrics">
            <div class="pass-metric-box"><div class="pass-metric-label">Shop Code</div><div class="pass-metric-val">${shop.shop_code}</div></div>
            <div class="pass-metric-box"><div class="pass-metric-label">Ward & District</div><div class="pass-metric-val" style="font-size:13.5px;">${shop.ward}, ${shop.district}</div></div>
            <div class="pass-metric-box"><div class="pass-metric-label">Counters</div><div class="pass-metric-val">${shop.counters}</div></div>
            <div class="pass-metric-box"><div class="pass-metric-label">Bookings Today</div><div class="pass-metric-val">${shop.confirmedBookings}</div></div>
            <div class="pass-metric-box"><div class="pass-metric-label">Open Slots</div><div class="pass-metric-val">${shop.availableCapacity} / ${shop.totalCapacity}</div></div>
          </div>

          <div class="pass-portability-row">
            <label for="pass-portability-select" style="font-size:12.5px;font-weight:800;color:#1e293b;">🔄 Change Shop / Portability:</label>
            <select id="pass-portability-select" class="pass-portability-select">
              ${addonState.shops.map(s => `
                <option value="${s.shop_code}" ${s.shop_code === shop.shop_code ? 'selected' : ''}>
                  ${s.shop_code} — ${s.shop_name} (${s.ward}, ${s.district}) • ${s.crowdLabel} (${s.availableCapacity} open)
                </option>
              `).join('')}
            </select>
            <button type="button" class="pass-btn pass-btn-secondary" onclick="window.PassAddon.changeShop()">Apply Shop</button>
          </div>
        </div>

        <!-- Unified 15-Min Slot Picker -->
        <div class="pass-card">
          <div class="pass-card-header">
            <div>
              <h3 class="pass-card-title">◷ Choose a 15-Minute Time Slot</h3>
              <p class="pass-card-sub">
                Morning: 8:30 AM – 12:30 PM • Afternoon: 3:00 PM – 7:00 PM • Up to 5 families per 15-minute slot
              </p>
            </div>
            <button type="button" class="pass-btn pass-btn-autopick" onclick="window.PassAddon.autoPick()">
              ✨ Auto-Pick Best Slot
            </button>
          </div>

          ${detected.priorityFlag ? `
            <div class="pass-controls-bar" style="background:#ecfdf5;border-color:#6ee7b7;">
              <span class="pass-priority-badge" style="border:none;padding:0;background:transparent;">⭐ Priority Access Applied</span>
              <span style="font-size:12px;color:#065f46;font-weight:600;">Automatically enabled for your account</span>
            </div>
          ` : ''}

          <div class="pass-days-row">
            ${(grid.days || []).map(d => `
              <button type="button" class="pass-day-btn ${d.dateKey === grid.dateKey ? 'active' : ''}" onclick="window.PassAddon.selectDay('${d.dateKey}')">
                <div>${d.shortDayEn}</div>
                <div style="font-size:15px;font-weight:900;">${d.dateNum}</div>
                <div>${d.monthEn}</div>
              </button>
            `).join('')}
          </div>

          <div class="pass-legend">
            <span class="pass-legend-item"><span class="pass-legend-swatch" style="background:#fff;border-color:#cbd5e1;"></span> Available</span>
            <span class="pass-legend-item"><span class="pass-legend-swatch" style="background:#047857;border-color:#059669;"></span> Selected</span>
            <span class="pass-legend-item"><span class="pass-legend-swatch" style="background:#fee2e2;border-color:#fca5a5;"></span> Booked</span>
            <span class="pass-legend-item"><span class="pass-legend-swatch" style="background:#e2e8f0;border-color:#94a3b8;"></span> Temporarily Held</span>
          </div>

          ${renderHourlySection('🌅 Morning Session (8:30 AM – 12:30 PM)', 'morning', grid)}
          ${renderHourlySection('🌇 Afternoon Session (3:00 PM – 7:00 PM)', 'afternoon', grid)}

          ${addonState.selections.length > 0 ? `
            <div class="pass-hold-banner">
              <div>
                <div style="font-size:12.5px;font-weight:800;color:#1e40af;">
                  Selected: ${addonState.selections.map(s => `<span class="pass-rank-badge ${s.rank === 2 ? 'rank-2' : s.rank === 3 ? 'rank-3' : ''}">${rankLabel(s.rank)}: ${s.label24}</span>`).join(' ')}
                </div>
                ${addonState.activeHold ? `
                  <div style="font-size:12px;color:#0f172a;margin-top:4px;">
                    ⏱️ Held for you — expires in <b id="pass-hold-timer">${holdMmSs}</b>
                  </div>
                ` : ''}
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="pass-btn pass-btn-primary" onclick="window.PassAddon.proceedToPayment()">Continue to Payment →</button>
                ${addonState.activeHold ? `<button type="button" class="pass-btn pass-btn-outline" onclick="window.PassAddon.releaseHold()">Release Slot</button>` : ''}
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  window.PassAddon = {
    mount: function () {
      const mount = document.getElementById('pass-addon-mount');
      if (!mount) return;
      startRealtimeSync();
      if (!addonState.grid) {
        renderAddon();
        fetchShopsAndGrid();
      } else {
        renderAddon();
      }
      if (window.PassPart2) window.PassPart2.renderCheckoutOverlay();
    },
    refresh: fetchShopsAndGrid,
    selectDay,
    togglePriority,
    clickIcon: handlePersonClick,
    autoPick: autoPickBest,
    bookNow: confirmInstantBooking,
    queuePass: queuePassBatch,
    runBatch: runPassAllocation,
    changeShop: changeShopPortability,
    releaseHold: () => releaseCurrentHold(false),
    proceedToPayment: () => {
      const primary = addonState.selections[0];
      if (!primary || !addonState.grid) return setBanner('error', 'Select an available person icon first.');
      const iv = (addonState.grid.intervals || []).find(x => x.intervalId === primary.intervalId);
      const slot = iv && iv.slots ? iv.slots.find(s => s.slotIndex === primary.slotIndex) : null;
      const shop = addonState.grid.shop || {};
      const detected = detectCitizenPriority(getActiveCitizen());
      if (window.PassPart2) {
        window.PassPart2.openPayment({
          shopCode: getEffectiveShopCode(),
          shopName: shop.shop_name || getEffectiveShopCode(),
          dateKey: addonState.dateKey,
          intervalId: primary.intervalId,
          intervalLabel: iv ? iv.label24 : primary.intervalId,
          slotIndex: primary.slotIndex,
          holdToken: addonState.activeHold ? addonState.activeHold.holdToken : null,
          citizenKey: getEffectiveCitizenKey(),
          staggeredArrivalTime: slot ? slot.estimatedArrivalTime : (iv ? iv.label24 : ''),
          priorityFlag: detected.priorityFlag,
          missedFlag: detected.missedFlag
        });
      }
    },
    clearSelectionAfterCheckout: (msg) => {
      addonState.activeHold = null;
      addonState.selections = [];
      addonState.nextOpenHint = null;
      if (msg) addonState.banner = { type: 'info', text: msg };
    }
  };

  // Auto-mount if page reloaded directly onto #slots or #passgrid
  if (document.getElementById('pass-addon-mount')) {
    window.PassAddon.mount();
  }
})();
