// =====================================================================
// PASS Part 2 Frontend Add-On (Strictly Additive)
// 1. 4-Step Progress Bar & Demo-Safe Payment Page
// 2. High-Contrast Downloadable Digital Ration Pass (QR = Booking ID ONLY)
// 3. Staff "Verify Pass & Confirm Collection" + Partial Collection & Receipt
// 4. Beneficiary Collection History (Collected vs Uncollected)
// =====================================================================

(function () {
  const API_BASE = window.location.origin;

  const p2 = {
    step: 2, // 1=items, 2=slot, 3=payment, 4=pass
    ctx: null, // { shopCode, shopName, dateKey, intervalId, intervalLabel, slotIndex, holdToken, citizenKey, staggeredArrivalTime, items }
    bill: null,
    method: 'PAY_AT_SHOP', // 'UPI' | 'CARD' | 'PAY_AT_SHOP' | 'FREE_ENTITLEMENT'
    upiId: 'demo@upi',
    cardNumber: '',
    cardExpiry: '',
    cardCvv: '',
    busy: false,
    error: null,
    issuedOrder: null,
    // Staff verification state
    verifyQuery: '',
    verifyOrder: null,
    verifyError: null,
    verifyReceipt: null,
    verifyQtyMap: {},
    verifyNotes: '',
    // History state
    history: null,
    historyError: null
  };

  function getCitizen() {
    try {
      if (typeof state !== 'undefined' && state && state.citizen) return state.citizen;
    } catch (_) {}
    return null;
  }

  function getCartRawItems() {
    try {
      if (typeof state !== 'undefined' && state && Array.isArray(state.cart) && state.cart.length > 0) {
        return state.cart.map(x => ({
          name: x.name,
          qty: Number(x.qty) || 1,
          eligible: Number(x.eligible) || 0,
          unit: /oil|kerosene/i.test(x.name || '') ? 'L' : 'kg'
        }));
      }
    } catch (_) {}
    const c = getCitizen();
    return [
      { name: 'Rice', qty: Number(c?.rice_quota_kg || 20), eligible: Number(c?.rice_quota_kg || 20), unit: 'kg' },
      { name: 'Sugar', qty: Number(c?.sugar_quota_kg || 2), eligible: Number(c?.sugar_quota_kg || 2), unit: 'kg' },
      { name: 'Toor Dhal', qty: Number(c?.dhal_quota_kg || 1), eligible: Number(c?.dhal_quota_kg || 1), unit: 'kg' }
    ];
  }

  function renderStepper(activeStep) {
    const steps = [
      { n: 1, label: '1. Select Items' },
      { n: 2, label: '2. Pick 15-Min Slot' },
      { n: 3, label: '3. Payment' },
      { n: 4, label: '4. Ration Pass' }
    ];
    return `
      <div class="p2-stepper" role="navigation" aria-label="Booking progress">
        ${steps.map(s => {
          const cls = s.n === activeStep ? 'active' : (s.n < activeStep ? 'done' : '');
          return `
            <button type="button" class="p2-step ${cls}" onclick="window.PassPart2.goStep(${s.n})">
              <span class="p2-step-num">${s.n < activeStep ? '✓' : s.n}</span>
              <span>${s.label}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  function formatINR(val) {
    const num = Number(val) || 0;
    return `₹${num.toFixed(2).replace(/\.00$/, '')}`;
  }

  function paymentBadgeClass(status) {
    if (status === 'Paid') return 'p2-badge-green';
    if (status === 'Free Entitlement') return 'p2-badge-blue';
    return 'p2-badge-amber';
  }

  function bookingBadgeClass(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'collected' || s === 'confirmed') return 'p2-badge-green';
    if (s.includes('partial')) return 'p2-badge-amber';
    if (s === 'cancelled') return 'p2-badge-red';
    return 'p2-badge-blue';
  }

  async function goStep(stepNum) {
    if (stepNum === 1) {
      if (typeof setPage === 'function') setPage('products');
      return;
    }
    if (stepNum === 2) {
      p2.step = 2;
      p2.error = null;
      if (typeof state !== 'undefined' && state.page !== 'passgrid' && state.page !== 'slots' && typeof setPage === 'function') {
        setPage('passgrid');
      } else if (window.PassAddon) {
        window.PassAddon.refresh();
      }
      renderCheckoutOverlay();
      return;
    }
    if (stepNum === 3 && p2.ctx) {
      p2.step = 3;
      renderCheckoutOverlay();
      return;
    }
    if (stepNum === 4 && p2.issuedOrder) {
      p2.step = 4;
      renderCheckoutOverlay();
    }
  }

  async function openPayment(ctx) {
    const c = getCitizen();
    const items = (ctx && ctx.items && ctx.items.length > 0) ? ctx.items : getCartRawItems();
    p2.ctx = {
      shopCode: ctx.shopCode,
      shopName: ctx.shopName || ctx.shopCode,
      dateKey: ctx.dateKey,
      intervalId: ctx.intervalId,
      intervalLabel: ctx.intervalLabel || ctx.intervalId,
      slotIndex: ctx.slotIndex,
      holdToken: ctx.holdToken || null,
      citizenKey: ctx.citizenKey || '',
      staggeredArrivalTime: ctx.staggeredArrivalTime || ctx.intervalLabel || '',
      priorityFlag: ctx.priorityFlag ? 1 : 0,
      missedFlag: ctx.missedFlag ? 1 : 0,
      items
    };
    p2.step = 3;
    p2.error = null;
    p2.busy = true;
    renderCheckoutOverlay();

    try {
      const res = await fetch(`${API_BASE}/api/pass/orders/price-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, card_type: c ? c.card_type : '' })
      });
      const data = await res.json();
      p2.bill = data;
      p2.method = data.isFreeEntitlement ? 'FREE_ENTITLEMENT' : 'PAY_AT_SHOP';
    } catch (err) {
      p2.error = `Could not calculate subsidized bill: ${err.message}`;
    } finally {
      p2.busy = false;
      renderCheckoutOverlay();
    }
  }

  async function cancelPaymentAndReleaseHold(reasonMsg) {
    const ctx = p2.ctx;
    p2.error = null;
    if (ctx && ctx.holdToken) {
      try {
        await fetch(`${API_BASE}/api/pass/release-hold`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shop_code: ctx.shopCode,
            date_key: ctx.dateKey,
            interval_id: ctx.intervalId,
            slot_index: ctx.slotIndex,
            hold_token: ctx.holdToken,
            citizen_key: ctx.citizenKey
          })
        });
      } catch (_) {}
    }
    p2.ctx = null;
    p2.bill = null;
    p2.step = 2;
    if (window.PassAddon) {
      window.PassAddon.clearSelectionAfterCheckout && window.PassAddon.clearSelectionAfterCheckout(reasonMsg || 'Payment cancelled — held 15-min slot released back to Available.');
      window.PassAddon.refresh();
    }
    renderCheckoutOverlay();
  }

  function setMethod(m) {
    p2.method = m;
    p2.error = null;
    renderCheckoutOverlay();
  }

  async function submitPayment(simulateFailure) {
    if (!p2.ctx || p2.busy) return;
    const c = getCitizen();

    if (p2.method === 'UPI') {
      const el = document.getElementById('p2-upi-input');
      if (el) p2.upiId = el.value.trim();
    } else if (p2.method === 'CARD') {
      const n = document.getElementById('p2-card-num');
      const e = document.getElementById('p2-card-exp');
      const v = document.getElementById('p2-card-cvv');
      if (n) p2.cardNumber = n.value.trim();
      if (e) p2.cardExpiry = e.value.trim();
      if (v) p2.cardCvv = v.value.trim();
    }

    p2.busy = true;
    p2.error = null;
    renderCheckoutOverlay();

    try {
      const res = await fetch(`${API_BASE}/api/pass/orders/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shop_code: p2.ctx.shopCode,
          shop_name: p2.ctx.shopName,
          date_key: p2.ctx.dateKey,
          date_label: p2.ctx.dateKey,
          interval_id: p2.ctx.intervalId,
          slot_index: p2.ctx.slotIndex,
          hold_token: p2.ctx.holdToken,
          citizen_key: p2.ctx.citizenKey,
          citizen_name: c ? c.full_name : 'Beneficiary',
          mobile_number: c ? c.mobile_number : '',
          smart_card_no: c ? c.smart_card_no : '',
          card_type: c ? c.card_type : '',
          priority_flag: p2.ctx.priorityFlag,
          missed_flag: p2.ctx.missedFlag,
          items: p2.ctx.items,
          payment_method: p2.method,
          payment_details: {
            upi_id: p2.upiId,
            card_number: p2.cardNumber,
            expiry: p2.cardExpiry,
            cvv: p2.cardCvv,
            simulateFailure: Boolean(simulateFailure)
          }
        })
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        p2.error = data.error || 'Payment failed. Your slot hold has been released.';
        if (data.holdReleased || res.status === 409) {
          p2.ctx = null;
          if (window.PassAddon) {
            window.PassAddon.clearSelectionAfterCheckout && window.PassAddon.clearSelectionAfterCheckout(p2.error);
            window.PassAddon.refresh();
          }
          p2.step = 2;
        }
        return;
      }

      p2.issuedOrder = data.order;
      p2.ctx = null;
      p2.step = 4;
      if (typeof fetchBookingsFromBackend === 'function') fetchBookingsFromBackend();
      if (window.PassAddon) {
        window.PassAddon.clearSelectionAfterCheckout && window.PassAddon.clearSelectionAfterCheckout(null);
        window.PassAddon.refresh();
      }
    } catch (err) {
      p2.error = `Checkout network error: ${err.message}`;
    } finally {
      p2.busy = false;
      renderCheckoutOverlay();
    }
  }

  function renderCheckoutOverlay() {
    const mount = document.getElementById('pass-addon-mount');
    if (!mount) return;
    let host = document.getElementById('p2-workflow-host');

    // Only replace the top slot grid area when actively in Step 3 (Payment) or Step 4 (Pass)
    if (p2.step === 3 && p2.ctx) {
      const bill = p2.bill || { items: [], totalAmount: 0, isFreeEntitlement: true };
      const c = getCitizen();
      const masked = c && c.smart_card_no ? `****${String(c.smart_card_no).slice(-4)}` : '****0000';
      const upiQrSvg = window.PassQR ? window.PassQR.renderSvg(`upi://pay?pa=${p2.upiId || 'demo@upi'}&am=${bill.totalAmount}`, { size: 120, quiet: 2 }) : '';

      const html = `
        <div id="p2-workflow-host">
          ${renderStepper(3)}
          <div class="p2-card">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
              <div>
                <h2 style="margin:0;font-size:19px;">💳 Step 3: Payment & Confirmation (Demo-Safe)</h2>
                <p style="margin:4px 0 0;font-size:12.5px;color:#475569;">
                  Booking is finalized and QR Ration Pass is issued <b>only after payment succeeds</b> (or Pay at Shop / Free Entitlement).
                </p>
              </div>
              <button type="button" class="pass-btn pass-btn-outline" onclick="window.PassPart2.cancelPayment()">
                ✕ Cancel & Release Slot
              </button>
            </div>

            ${p2.error ? `<div class="pass-alert pass-alert-error">${p2.error}</div>` : ''}

            <div class="p2-pay-grid">
              <!-- Left: Itemized Bill & Held Slot Summary -->
              <div>
                <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px;margin-bottom:12px;font-size:12.5px;">
                  <div><b>🏪 FPS Shop:</b> ${p2.ctx.shopCode} — ${p2.ctx.shopName}</div>
                  <div><b>👤 Card Holder:</b> ${c ? c.full_name : 'Beneficiary'} (${masked})</div>
                  <div><b>📅 Date / Interval:</b> ${p2.ctx.dateKey} • <b>${p2.ctx.intervalLabel}</b> (Slot #${p2.ctx.slotIndex})</div>
                  <div><b>⏱️ Projected Arrival (t<sub>i</sub>):</b> <span style="color:#047857;font-weight:800;">${p2.ctx.staggeredArrivalTime}</span></div>
                </div>

                <h4 style="margin:8px 0 4px;font-size:13px;">Subsidized PDS Itemized Bill</h4>
                <table class="p2-bill-table">
                  <thead>
                    <tr><th>Item</th><th>Qty</th><th>Remaining</th><th>Rate</th><th>Amount</th></tr>
                  </thead>
                  <tbody>
                    ${bill.items.map(it => `
                      <tr>
                        <td><b>${it.name}</b></td>
                        <td>${it.ordered_qty} ${it.unit}</td>
                        <td>${it.remaining_entitlement !== null ? `${it.remaining_entitlement} ${it.unit}` : '—'}</td>
                        <td>${it.unit_price === 0 ? '<span class="p2-badge p2-badge-blue">Free</span>' : formatINR(it.unit_price)}</td>
                        <td><b>${formatINR(it.line_total)}</b></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
                <div class="p2-total-row">
                  <span>Total Payable Amount</span>
                  <span>${bill.totalAmount === 0 ? '₹0 (Free Entitlement)' : formatINR(bill.totalAmount)}</span>
                </div>
              </div>

              <!-- Right: Payment Method Picker -->
              <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:14px;">
                <h4 style="margin:0 0 6px;font-size:13.5px;">Select Payment Method</h4>
                <div class="p2-method-tabs">
                  <button type="button" class="p2-method-btn ${p2.method === 'UPI' ? 'active' : ''}" onclick="window.PassPart2.setMethod('UPI')">📱 UPI</button>
                  <button type="button" class="p2-method-btn ${p2.method === 'CARD' ? 'active' : ''}" onclick="window.PassPart2.setMethod('CARD')">💳 Card</button>
                  <button type="button" class="p2-method-btn ${(p2.method === 'PAY_AT_SHOP' || p2.method === 'FREE_ENTITLEMENT') ? 'active' : ''}" onclick="window.PassPart2.setMethod('${bill.isFreeEntitlement ? 'FREE_ENTITLEMENT' : 'PAY_AT_SHOP'}')">
                    ${bill.isFreeEntitlement ? '🎁 Free PDS' : '🏪 Pay at Shop'}
                  </button>
                </div>

                ${p2.method === 'UPI' ? `
                  <div>
                    <div style="text-align:center;margin-bottom:8px;">${upiQrSvg}</div>
                    <label style="font-size:12px;font-weight:700;">Simulated UPI ID</label>
                    <input id="p2-upi-input" class="p2-input" type="text" value="${p2.upiId}" placeholder="demo@upi">
                  </div>
                ` : ''}

                ${p2.method === 'CARD' ? `
                  <div>
                    <label style="font-size:12px;font-weight:700;">Mock Card Number</label>
                    <input id="p2-card-num" class="p2-input" type="text" maxlength="19" value="${p2.cardNumber}" placeholder="4111 1111 1111 4242">
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                      <div>
                        <label style="font-size:12px;font-weight:700;">Expiry (MM/YY)</label>
                        <input id="p2-card-exp" class="p2-input" type="text" maxlength="5" value="${p2.cardExpiry}" placeholder="12/28">
                      </div>
                      <div>
                        <label style="font-size:12px;font-weight:700;">CVV</label>
                        <input id="p2-card-cvv" class="p2-input" type="password" maxlength="4" value="${p2.cardCvv}" placeholder="123">
                      </div>
                    </div>
                  </div>
                ` : ''}

                ${(p2.method === 'PAY_AT_SHOP' || p2.method === 'FREE_ENTITLEMENT') ? `
                  <div class="pass-alert pass-alert-success" style="margin-bottom:12px;">
                    ${bill.isFreeEntitlement
                      ? '🎁 All selected commodities are ₹0 under your subsidized entitlement. Instant confirm available!'
                      : '🏪 Fast Bypass: Reserve slot now and pay the subsidized amount at the Fair Price Shop counter.'}
                  </div>
                ` : ''}

                <button type="button" class="pass-btn pass-btn-primary" style="width:100%;padding:12px;font-size:14px;" ${p2.busy ? 'disabled' : ''} onclick="window.PassPart2.submitPayment(false)">
                  ${p2.busy ? 'Finalizing...' : (p2.method === 'FREE_ENTITLEMENT' ? 'Confirm Free Entitlement & Issue Pass →' : (p2.method === 'PAY_AT_SHOP' ? 'Confirm & Pay at Shop →' : `Pay ${formatINR(bill.totalAmount)} & Issue Ration Pass →`))}
                </button>
                ${(p2.method === 'UPI' || p2.method === 'CARD') ? `
                  <button type="button" class="pass-btn pass-btn-outline" style="width:100%;margin-top:8px;color:#b91c1c;border-color:#fca5a5;" ${p2.busy ? 'disabled' : ''} onclick="window.PassPart2.submitPayment(true)">
                    Simulate Failed Payment (Releases Hold)
                  </button>
                ` : ''}
              </div>
            </div>
          </div>
        </div>
      `;
      if (host) host.outerHTML = html;
      else mount.insertAdjacentHTML('afterbegin', html);
      mount.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (p2.step === 4 && p2.issuedOrder) {
      const o = p2.issuedOrder;
      // PRIVACY RULE: QR encodes ONLY the verifiable Booking ID!
      const qrSvg = window.PassQR ? window.PassQR.renderSvg(o.booking_id, { size: 190, quiet: 4 }) : `<code>${o.booking_id}</code>`;
      const html = `
        <div id="p2-workflow-host">
          ${renderStepper(4)}
          <div class="p2-card">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
              <div>
                <h2 style="margin:0;font-size:19px;">🎫 Step 4: Digital Ration Pass Confirmed</h2>
                <p style="margin:3px 0 0;font-size:12.5px;color:#475569;">Privacy protected: QR encodes <b>Booking ID only</b> (no raw personal data).</p>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="button" class="pass-btn pass-btn-primary" onclick="window.PassPart2.downloadPassPng()">
                  ⬇ Save Pass / Receipt Image
                </button>
                <button type="button" class="pass-btn pass-btn-outline" onclick="window.PassPart2.goStep(2)">
                  ← Back to Slot Grid
                </button>
              </div>
            </div>

            <div class="p2-pass-ticket">
              <div class="p2-pass-head">
                <div>
                  <div style="font-size:10px;letter-spacing:1px;text-transform:uppercase;color:#94a3b8;font-weight:800;">Government of Tamil Nadu • Smart ePDS</div>
                  <div style="font-size:18px;font-weight:900;margin-top:2px;">Digital Ration Collection Pass</div>
                </div>
                <div style="text-align:right;">
                  <div style="font-size:10px;color:#94a3b8;font-weight:700;">BOOKING ID</div>
                  <div style="font-size:16px;font-weight:900;font-family:monospace;">${o.booking_id}</div>
                </div>
              </div>
              <div class="p2-pass-body">
                <div class="p2-pass-kv">
                  <div class="p2-kv-box"><div class="p2-kv-label">Beneficiary</div><div class="p2-kv-val">${o.beneficiary_name}</div></div>
                  <div class="p2-kv-box"><div class="p2-kv-label">Masked Ration Card</div><div class="p2-kv-val">${o.masked_card_no}</div></div>
                  <div class="p2-kv-box"><div class="p2-kv-label">FPS Location</div><div class="p2-kv-val">${o.shop_code}<br><span style="font-weight:600;font-size:11.5px;color:#475569;">${o.shop_name}</span></div></div>
                  <div class="p2-kv-box"><div class="p2-kv-label">Collection Date</div><div class="p2-kv-val">${o.date_key || o.date_label}</div></div>
                  <div class="p2-kv-box"><div class="p2-kv-label">15-Min Interval</div><div class="p2-kv-val">${o.interval_label} (#${o.slot_index})</div></div>
                  <div class="p2-kv-box"><div class="p2-kv-label">Staggered Arrival (t<sub>i</sub>)</div><div class="p2-kv-val" style="color:#047857;">${o.staggered_arrival_time}</div></div>
                  <div class="p2-kv-box"><div class="p2-kv-label">Payment Status</div><div class="p2-kv-val"><span class="p2-badge ${paymentBadgeClass(o.payment_status)}">${o.payment_status}</span><br><span style="font-size:10.5px;color:#64748b;">${o.payment_timestamp || ''}</span></div></div>
                  <div class="p2-kv-box"><div class="p2-kv-label">Booking Status</div><div class="p2-kv-val"><span class="p2-badge ${bookingBadgeClass(o.booking_status)}">${o.booking_status}</span></div></div>
                </div>
                <div class="p2-qr-wrap">
                  ${qrSvg}
                  <div style="font-size:11px;font-weight:800;font-family:monospace;color:#0f172a;">${o.booking_id}</div>
                  <div style="font-size:10px;color:#475569;">QR contains Booking ID only</div>
                </div>
              </div>
              <div style="padding:10px 20px;background:#f8fafc;border-top:1px solid #cbd5e1;font-size:11.5px;color:#475569;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;">
                <span>Txn: <code>${o.transaction_id || '—'}</code></span>
                <span>Total: <b>${formatINR(o.total_amount)}</b> (${o.payment_method})</span>
              </div>
            </div>
          </div>
        </div>
      `;
      if (host) host.outerHTML = html;
      else mount.insertAdjacentHTML('afterbegin', html);
      mount.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    // Default Step 2: show persistent 4-step stepper bar above Part 1 grid
    const barHtml = `<div id="p2-workflow-host">${renderStepper(2)}</div>`;
    if (host) host.outerHTML = barHtml;
    else mount.insertAdjacentHTML('afterbegin', barHtml);
  }

  function downloadPassPng(orderObj) {
    const o = orderObj || p2.issuedOrder;
    if (!o) return;
    const w = 900, h = 1100;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Outer frame
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 8;
    ctx.strokeRect(24, 24, w - 48, h - 48);

    // Header
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(28, 28, w - 56, 145);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('GOVERNMENT OF TAMIL NADU  •  SMART ePDS', 60, 76);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText('Digital Ration Collection Pass', 60, 130);

    // Booking ID highlight
    ctx.fillStyle = '#ecfdf5';
    ctx.fillRect(58, 200, w - 116, 76);
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 3;
    ctx.strokeRect(58, 200, w - 116, 76);
    ctx.fillStyle = '#065f46';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('BOOKING ID', 80, 232);
    ctx.font = 'bold 30px monospace';
    ctx.fillText(String(o.booking_id), 80, 264);

    // Fields
    const rows = [
      ['Beneficiary Name', o.beneficiary_name],
      ['Masked Ration Card', o.masked_card_no],
      ['FPS Location', `${o.shop_code} — ${o.shop_name}`],
      ['Collection Date', o.date_key || o.date_label],
      ['15-Min Interval', `${o.interval_label} (Slot #${o.slot_index})`],
      ['Staggered Arrival (t_i)', o.staggered_arrival_time],
      ['Payment Status', `${o.payment_status} (${formatINR(o.total_amount)})`],
      ['Booking Status', o.booking_status],
      ['Receipt ID', o.receipt_id || 'Pending Handover']
    ];

    let y = 325;
    rows.forEach(([label, val]) => {
      ctx.fillStyle = '#64748b';
      ctx.font = 'bold 17px sans-serif';
      ctx.fillText(label.toUpperCase(), 64, y);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText(String(val || '—').slice(0, 48), 340, y);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(64, y + 16);
      ctx.lineTo(w - 64, y + 16);
      ctx.stroke();
      y += 48;
    });

    // High-contrast QR Code (strictly Booking ID ONLY)
    const qrBox = 240;
    const qrX = (w - qrBox) / 2;
    const qrY = 775;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4;
    ctx.strokeRect(qrX - 10, qrY - 10, qrBox + 20, qrBox + 20);
    if (window.PassQR) {
      window.PassQR.drawOnCanvas(ctx, o.booking_id, qrX, qrY, qrBox, 4);
    }
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(o.booking_id, w / 2, qrY + qrBox + 34);
    ctx.fillStyle = '#64748b';
    ctx.font = '15px sans-serif';
    ctx.fillText('QR encodes verifiable Booking ID only • Saved offline', w / 2, qrY + qrBox + 60);

    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `ration-pass-${o.booking_id}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // -----------------------------------------------------------------
  // Staff / Admin: Verify Pass & Confirm Collection
  // -----------------------------------------------------------------
  async function lookupPass() {
    const inp = document.getElementById('p2-verify-input');
    const id = inp ? inp.value.trim() : p2.verifyQuery;
    if (!id) return;
    p2.verifyQuery = id;
    p2.verifyError = null;
    p2.verifyReceipt = null;
    renderStaffVerify();
    try {
      const res = await fetch(`${API_BASE}/api/pass/verify/${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok || !data.order) {
        p2.verifyOrder = null;
        p2.verifyError = data.error || `Booking ID "${id}" not found.`;
      } else {
        p2.verifyOrder = data.order;
        p2.verifyQtyMap = {};
        (data.order.items || []).forEach(it => {
          p2.verifyQtyMap[it.name] = it.ordered_qty;
        });
      }
    } catch (err) {
      p2.verifyError = `Lookup failed: ${err.message}`;
    }
    renderStaffVerify();
  }

  async function confirmStaffCollection() {
    if (!p2.verifyOrder) return;
    const notesEl = document.getElementById('p2-verify-notes');
    if (notesEl) p2.verifyNotes = notesEl.value;
    const distributed = (p2.verifyOrder.items || []).map(it => {
      const el = document.getElementById(`p2-qty-${it.name.replace(/[^a-zA-Z0-9]/g, '_')}`);
      const val = el ? Math.max(0, Number(el.value) || 0) : it.ordered_qty;
      return { name: it.name, collected_qty: val };
    });

    p2.verifyError = null;
    try {
      const res = await fetch(`${API_BASE}/api/pass/verify/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          booking_id: p2.verifyOrder.booking_id,
          distributed_items: distributed,
          staff_id: 'FPS-STAFF',
          notes: p2.verifyNotes
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        p2.verifyError = data.error || 'Could not confirm collection.';
      } else {
        p2.verifyOrder = data.order;
        p2.verifyReceipt = data.receipt;
      }
    } catch (err) {
      p2.verifyError = `Confirmation error: ${err.message}`;
    }
    renderStaffVerify();
  }

  function renderStaffVerify() {
    const mount = document.getElementById('pass-staff-verify-mount');
    if (!mount) return;
    const o = p2.verifyOrder;

    mount.innerHTML = `
      <div class="p2-card" style="margin-top:18px;border-top-color:#1e293b;">
        <h3 style="margin:0 0 6px;">🔍 Verify Pass & Confirm Collection (PASS Add-On)</h3>
        <p style="margin:0 0 12px;font-size:12.5px;color:#475569;">
          Lookup by Booking ID (from QR scan or manual entry). Supports partial collection and blocks duplicate confirmations.
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <input id="p2-verify-input" class="p2-input" style="flex:1;min-width:220px;margin:0;" placeholder="Enter Booking ID (e.g., TN-BK-123456-01)" value="${p2.verifyQuery}">
          <button type="button" class="pass-btn pass-btn-primary" onclick="window.PassPart2.lookupPass()">Lookup Pass</button>
        </div>

        ${p2.verifyError ? `<div class="pass-alert pass-alert-error">${p2.verifyError}</div>` : ''}

        ${o ? `
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:14px;">
            <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
              <div>
                <b>${o.booking_id}</b> — ${o.beneficiary_name} (${o.masked_card_no})<br>
                <span style="font-size:12px;color:#475569;">${o.shop_code} • ${o.date_key || o.date_label} • ${o.interval_label} • Arrival: <b>${o.staggered_arrival_time || '—'}</b></span>
              </div>
              <div style="display:flex;gap:6px;align-items:center;">
                <span class="p2-badge ${paymentBadgeClass(o.payment_status)}">${o.payment_status}</span>
                <span class="p2-badge ${bookingBadgeClass(o.booking_status)}">${o.booking_status}</span>
              </div>
            </div>

            <table class="p2-bill-table">
              <thead><tr><th>Commodity</th><th>Ordered</th><th>Actual Distributed</th><th>Uncollected</th></tr></thead>
              <tbody>
                ${(o.items || []).map(it => {
                  const sid = it.name.replace(/[^a-zA-Z0-9]/g, '_');
                  const disabled = String(o.booking_status).toLowerCase() === 'collected';
                  return `
                    <tr>
                      <td><b>${it.name}</b></td>
                      <td>${it.ordered_qty} ${it.unit}</td>
                      <td>
                        <input id="p2-qty-${sid}" type="number" step="0.5" min="0" max="${it.ordered_qty}" value="${disabled ? it.collected_qty : (it.collected_qty || it.ordered_qty)}" ${disabled ? 'disabled' : ''} style="width:82px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;">
                        ${it.unit}
                      </td>
                      <td>${it.uncollected_qty} ${it.unit}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>

            ${String(o.booking_status).toLowerCase() !== 'collected' ? `
              <input id="p2-verify-notes" class="p2-input" placeholder="Optional handover note (e.g., partial stock balance)">
              <button type="button" class="pass-btn pass-btn-primary" onclick="window.PassPart2.confirmCollection()">
                ✓ Confirm Collection & Generate Digital Receipt
              </button>
            ` : `
              <div class="pass-alert pass-alert-info" style="margin-top:8px;">
                Already collected at <b>${o.collection_timestamp}</b> • Receipt <code>${o.receipt_id}</code> (duplicate confirmation locked).
              </div>
            `}
          </div>
        ` : ''}

        ${p2.verifyReceipt ? `
          <div class="p2-receipt-box">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <div>
                <div style="font-size:12px;font-weight:900;color:#166534;">🧾 DIGITAL COLLECTION RECEIPT — ${p2.verifyReceipt.receipt_id}</div>
                <div style="font-size:12.5px;color:#0f172a;margin-top:2px;">
                  Booking: <b>${p2.verifyReceipt.booking_id}</b> • Status: <b>${p2.verifyReceipt.booking_status}</b> • Time: <code>${p2.verifyReceipt.collection_timestamp}</code>
                </div>
              </div>
              <button type="button" class="pass-btn pass-btn-outline" onclick="window.PassPart2.downloadVerifyReceipt()">⬇ Save Receipt Image</button>
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }

  // -----------------------------------------------------------------
  // Beneficiary Collection History Add-On
  // -----------------------------------------------------------------
  async function loadHistory() {
    const c = getCitizen();
    const params = new URLSearchParams();
    if (c && c.mobile_number) params.set('mobile_number', c.mobile_number);
    if (c && c.smart_card_no) params.set('smart_card_no', c.smart_card_no);
    try {
      const res = await fetch(`${API_BASE}/api/pass/history?${params.toString()}`);
      const data = await res.json();
      p2.history = data.history || [];
      p2.historyError = null;
    } catch (err) {
      p2.historyError = `Could not load history: ${err.message}`;
    }
    renderHistory();
  }

  function renderHistory() {
    const mount = document.getElementById('pass-history-mount');
    if (!mount) return;
    if (p2.history === null && !p2.historyError) {
      mount.innerHTML = `<div class="p2-card" style="margin-top:18px;"><b>⏳ Loading live collection & payment history...</b></div>`;
      loadHistory();
      return;
    }

    mount.innerHTML = `
      <div class="p2-card" style="margin-top:18px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <h3 style="margin:0;">📜 Live Ration Pass & Collection History (Add-On)</h3>
          <button type="button" class="pass-btn pass-btn-outline" onclick="window.PassPart2.loadHistory()">↻ Refresh</button>
        </div>
        ${p2.historyError ? `<div class="pass-alert pass-alert-error">${p2.historyError}</div>` : ''}
        ${!p2.history || p2.history.length === 0 ? `
          <div style="padding:14px;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:10px;color:#64748b;font-size:13px;">
            No PASS orders or collection receipts found for this account yet.
          </div>
        ` : `
          <div class="table-wrap">
            <table class="p2-bill-table">
              <thead>
                <tr>
                  <th>Booking ID / Shop</th>
                  <th>Payment Status & Time</th>
                  <th>Collected vs Uncollected</th>
                  <th>Collection Timestamp</th>
                  <th>Status</th>
                  <th>Pass</th>
                </tr>
              </thead>
              <tbody>
                ${p2.history.map((h, i) => `
                  <tr>
                    <td><b>${h.booking_id}</b><br><span style="font-size:11px;color:#64748b;">${h.shop_code} • ${h.date_key || ''}</span></td>
                    <td><span class="p2-badge ${paymentBadgeClass(h.payment_status)}">${h.payment_status}</span><br><span style="font-size:11px;color:#64748b;">${formatINR(h.total_amount)} • ${h.payment_timestamp || '—'}</span></td>
                    <td style="font-size:12px;">
                      ${(h.items || []).map(it => `<div><b>${it.name}:</b> ${it.collected_qty}/${it.ordered_qty} ${it.unit} <span style="color:#64748b;">(${it.uncollected_qty} pending)</span></div>`).join('')}
                    </td>
                    <td style="font-size:11.5px;"><code>${h.collection_timestamp || 'Pending'}</code>${h.receipt_id ? `<br><span style="color:#166534;">${h.receipt_id}</span>` : ''}</td>
                    <td><span class="p2-badge ${bookingBadgeClass(h.booking_status)}">${h.booking_status}</span></td>
                    <td><button type="button" class="pass-btn pass-btn-outline" style="padding:4px 8px;font-size:11px;" onclick="window.PassPart2.downloadHistoryPass(${i})">⬇ PNG</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;
  }

  function mountAll() {
    if (document.getElementById('pass-addon-mount')) {
      renderCheckoutOverlay();
    }
    if (document.getElementById('pass-staff-verify-mount')) {
      renderStaffVerify();
    }
    if (document.getElementById('pass-history-mount')) {
      renderHistory();
    }
  }

  window.PassPart2 = {
    goStep,
    openPayment,
    cancelPayment: () => cancelPaymentAndReleaseHold(),
    setMethod,
    submitPayment,
    downloadPassPng,
    downloadVerifyReceipt: () => downloadPassPng(p2.verifyOrder),
    downloadHistoryPass: (idx) => p2.history && p2.history[idx] && downloadPassPng(p2.history[idx]),
    lookupPass,
    confirmCollection: confirmStaffCollection,
    loadHistory,
    renderCheckoutOverlay,
    mountAll
  };

  // Auto-mount if page reloaded directly onto any Part 2 mount point
  if (document.getElementById('pass-addon-mount') || document.getElementById('pass-staff-verify-mount') || document.getElementById('pass-history-mount')) {
    mountAll();
  }
})();
