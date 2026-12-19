// =====================================================================
// PASS Part 2 Add-On: Orders, Subsidized Pricing, Demo-Safe Payment,
// Digital Ration Pass, Staff Verification (Partial Collection) & History
// Privacy rule: QR payload is strictly booking_id ONLY (zero raw PII).
// Strictly additive: does NOT alter Part 1 locking/PASS math.
// =====================================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { formatTimestampMs } = require('./timeUtils');

// Subsidized TN-PDS reference unit prices (INR)
const PDS_UNIT_PRICES = [
  { match: /rice|அரிசி/i, price: 0, aayPrice: 0, unit: 'kg' },
  { match: /wheat|கோதுமை/i, price: 0, aayPrice: 0, unit: 'kg' },
  { match: /sugar|சர்க்கரை/i, price: 25, aayPrice: 13.5, unit: 'kg' },
  { match: /dhal|dal|பருப்பு/i, price: 30, aayPrice: 30, unit: 'kg' },
  { match: /oil|எண்ணெய்/i, price: 25, aayPrice: 25, unit: 'L' },
  { match: /kerosene|மண்ணெண்ணெய்/i, price: 15, aayPrice: 15, unit: 'L' }
];

const PAYMENT_METHODS = new Set(['UPI', 'CARD', 'PAY_AT_SHOP', 'FREE_ENTITLEMENT']);

function maskRationCard(cardNo) {
  const s = String(cardNo || '').trim();
  if (!s) return '****0000';
  const last4 = s.slice(-4);
  return `****${last4}`;
}

function normalizeMobile(m) {
  return m ? String(m).replace(/[^0-9]/g, '').slice(-10) : '';
}

function parseItemEntry(rawItem, cardType = '') {
  const isAAY = /aay|antyodaya/i.test(String(cardType || ''));
  let name = 'Essential Commodity';
  let qty = 1;
  let eligible = 0;
  let unit = 'kg';

  if (typeof rawItem === 'string') {
    const m = rawItem.match(/^(.+?)\s*\(\s*([\d.]+)\s*(kg|L|l|liters?|units?)?\s*\)\s*$/);
    if (m) {
      name = m[1].trim();
      qty = Math.max(0, Number(m[2]) || 1);
      unit = m[3] ? (m[3].toLowerCase().startsWith('l') ? 'L' : m[3]) : 'kg';
    } else {
      name = rawItem.trim();
      qty = 1;
    }
  } else if (rawItem && typeof rawItem === 'object') {
    name = String(rawItem.name || rawItem.commodity || 'Essential Commodity').trim();
    qty = Math.max(0, Number(rawItem.qty ?? rawItem.ordered_qty ?? 1) || 0);
    eligible = Math.max(0, Number(rawItem.eligible ?? rawItem.entitlement ?? 0) || 0);
    unit = String(rawItem.unit || (/oil|kerosene/i.test(name) ? 'L' : 'kg'));
  }

  const rule = PDS_UNIT_PRICES.find(r => r.match.test(name));
  const unitPrice = rule ? (isAAY ? rule.aayPrice : rule.price) : 0;
  if (rule && (!rawItem || typeof rawItem === 'string' || !rawItem.unit)) {
    unit = rule.unit;
  }
  const lineTotal = Number((qty * unitPrice).toFixed(2));
  const remainingEntitlement = eligible > 0 ? Math.max(0, Number((eligible - qty).toFixed(2))) : null;

  return {
    name,
    ordered_qty: qty,
    collected_qty: 0,
    uncollected_qty: qty,
    eligible_qty: eligible || null,
    remaining_entitlement: remainingEntitlement,
    unit,
    unit_price: unitPrice,
    line_total: lineTotal
  };
}

function buildBillSummary(rawItems, cardType = '') {
  const list = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : [{ name: 'Boiled Rice', qty: 20, eligible: 20, unit: 'kg' }];
  const items = list.map(item => parseItemEntry(item, cardType));
  const totalAmount = Number(items.reduce((sum, x) => sum + x.line_total, 0).toFixed(2));
  const totalQty = Number(items.reduce((sum, x) => sum + x.ordered_qty, 0).toFixed(2));
  return {
    items,
    totalItems: items.length,
    totalQty,
    totalAmount,
    currency: 'INR',
    isFreeEntitlement: totalAmount === 0
  };
}

function validateDemoPayment({ paymentMethod, paymentDetails = {}, totalAmount = 0 }) {
  const method = String(paymentMethod || '').toUpperCase();
  if (!PAYMENT_METHODS.has(method)) {
    return { ok: false, error: `Unsupported payment method: ${paymentMethod}` };
  }

  if (method === 'FREE_ENTITLEMENT') {
    if (totalAmount > 0) {
      return { ok: false, error: `Free Entitlement bypass is only valid when payable total is ₹0 (current ₹${totalAmount.toFixed(2)}).` };
    }
    return { ok: true, paymentMethod: 'Free Entitlement', paymentStatus: 'Free Entitlement', reference: 'FREE-PDS' };
  }

  if (method === 'PAY_AT_SHOP') {
    return {
      ok: true,
      paymentMethod: 'Pay at Shop',
      paymentStatus: totalAmount === 0 ? 'Free Entitlement' : 'Pay at Shop',
      reference: 'SHOP-COUNTER'
    };
  }

  if (paymentDetails.simulateFailure === true) {
    return { ok: false, error: 'Payment declined (simulated demo failure). Your held slot has been released.' };
  }

  if (method === 'UPI') {
    const upiId = String(paymentDetails.upi_id || paymentDetails.upiId || '').trim();
    if (!upiId || !/^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test(upiId)) {
      return { ok: false, error: 'Enter a valid UPI ID (e.g., demo@upi).' };
    }
    return { ok: true, paymentMethod: 'UPI', paymentStatus: 'Paid', reference: upiId };
  }

  if (method === 'CARD') {
    const digits = String(paymentDetails.card_number || paymentDetails.cardNumber || '').replace(/\D/g, '');
    const expiry = String(paymentDetails.expiry || '').trim();
    const cvv = String(paymentDetails.cvv || '').replace(/\D/g, '');
    if (digits.length < 12 || digits.length > 19) {
      return { ok: false, error: 'Enter a valid mock card number (12–19 digits).' };
    }
    if (!/^\d{2}\/\d{2}$/.test(expiry)) {
      return { ok: false, error: 'Enter expiry in MM/YY format.' };
    }
    if (cvv.length < 3 || cvv.length > 4) {
      return { ok: false, error: 'Enter a valid 3 or 4 digit CVV.' };
    }
    return { ok: true, paymentMethod: 'Debit / Credit Card', paymentStatus: 'Paid', reference: `CARD-****${digits.slice(-4)}` };
  }

  return { ok: false, error: 'Invalid payment configuration.' };
}

class OrdersService {
  constructor(options = {}) {
    this.dataDir = options.dataDir || path.join(__dirname, '..');
    this.stateFile = options.stateFile || path.join(this.dataDir, 'pass_orders_state.json');
    this.slotEngine = options.slotEngine;
    this.getPool = options.getPool || (() => null);
    this.getBookings = options.getBookings || (() => []);
    this.onOrderFinalized = options.onOrderFinalized || (() => {});
    // Clean hook for Part 5 completion notifications
    this.onCollectionCompleted = options.onCollectionCompleted || (() => {});

    this.orders = new Map(); // booking_id -> order record
    this._loadState();
  }

  _loadState() {
    try {
      if (fs.existsSync(this.stateFile)) {
        const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
        if (Array.isArray(raw.orders)) {
          for (const [k, v] of raw.orders) {
            if (k && v) this.orders.set(k, v);
          }
        }
      }
    } catch (e) {
      console.warn('⚠️ Could not load pass_orders_state.json:', e.message);
    }
  }

  _saveState() {
    try {
      const payload = { orders: Array.from(this.orders.entries()) };
      fs.writeFileSync(this.stateFile, JSON.stringify(payload, null, 2), 'utf8');
    } catch (e) {
      console.warn('⚠️ Could not save pass_orders_state.json:', e.message);
    }
  }

  async _persistOrderPg(order) {
    const pool = this.getPool();
    if (!pool) return;
    try {
      await pool.query(
        `INSERT INTO pass_orders (
           booking_id, citizen_name, mobile_number, masked_card_no, shop_code, shop_name,
           date_key, interval_id, interval_label, slot_index, staggered_arrival_time,
           items_json, total_amount, payment_status, payment_method, transaction_id,
           payment_timestamp, booking_status, receipt_id, collection_timestamp
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         ON CONFLICT (booking_id) DO UPDATE SET
           items_json = EXCLUDED.items_json,
           booking_status = EXCLUDED.booking_status,
           receipt_id = EXCLUDED.receipt_id,
           collection_timestamp = EXCLUDED.collection_timestamp,
           updated_at = CURRENT_TIMESTAMP`,
        [
          order.booking_id, order.beneficiary_name, order.mobile_number, order.masked_card_no,
          order.shop_code, order.shop_name, order.date_key, order.interval_id, order.interval_label,
          order.slot_index, order.staggered_arrival_time, JSON.stringify(order.items),
          order.total_amount, order.payment_status, order.payment_method, order.transaction_id,
          order.payment_timestamp, order.booking_status, order.receipt_id, order.collection_timestamp
        ]
      );
    } catch (_) {
      // Optional table if SQL migration not run yet
    }
  }

  previewBill({ items = [], cardType = '' }) {
    return buildBillSummary(items, cardType);
  }

  async checkoutOrder(payload = {}) {
    const {
      shop_code = 'TN-FPS-1201',
      shop_name = null,
      date_key,
      date_label,
      interval_id,
      slot_index,
      hold_token,
      citizen_key,
      citizen_name = 'Beneficiary',
      mobile_number = '',
      smart_card_no = '',
      card_type = '',
      priority_flag = 0,
      missed_flag = 0,
      items = [],
      preference_rank = 1,
      payment_method,
      payment_details = {}
    } = payload;

    const bill = buildBillSummary(items, card_type);
    const payCheck = validateDemoPayment({
      paymentMethod: payment_method,
      paymentDetails: payment_details,
      totalAmount: bill.totalAmount
    });

    if (!payCheck.ok) {
      // Immediately release the Part 1 soft-hold so the 15-min icon returns to Available
      if (hold_token && interval_id && slot_index) {
        await this.slotEngine.releaseHold({
          shopCode: shop_code,
          dateKey: date_key,
          intervalId: interval_id,
          slotIndex: slot_index,
          holdToken: hold_token,
          citizenKey: citizen_key || normalizeMobile(mobile_number) || citizen_name
        });
      }
      return {
        ok: false,
        status: 402,
        error: payCheck.error,
        holdReleased: Boolean(hold_token)
      };
    }

    // Finalize atomic booking in Part 1 engine ONLY after payment succeeds
    const paymentTimestamp = formatTimestampMs();
    const transactionId = `TXN-${Date.now().toString().slice(-8)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const itemStrings = bill.items.map(x => `${x.name} (${x.ordered_qty} ${x.unit})`);

    const bookRes = await this.slotEngine.bookSlotAtomic({
      shopCode: shop_code,
      shopName: shop_name,
      dateKey: date_key,
      dateLabel: date_label || date_key,
      intervalId: interval_id,
      slotIndex: slot_index,
      citizenName: citizen_name,
      mobile: mobile_number,
      smartCardNo: smart_card_no,
      citizenKey: citizen_key,
      holdToken: hold_token,
      priorityFlag: priority_flag ? 1 : 0,
      missedFlag: missed_flag ? 1 : 0,
      items: itemStrings,
      preferenceRank: Number(preference_rank) || 1,
      mode: 'FCFS'
    });

    if (!bookRes.ok) {
      return {
        ok: false,
        status: bookRes.status || 409,
        error: bookRes.error || 'Slot just taken',
        alternatives: bookRes.alternatives || [],
        ingressTimeStr: bookRes.ingressTimeStr
      };
    }

    const rec = bookRes.slotRecord;
    const order = {
      booking_id: rec.bookingId,
      qr_payload: rec.bookingId, // PRIVACY: Booking ID ONLY
      beneficiary_name: rec.citizenName,
      mobile_number: rec.mobile,
      masked_card_no: maskRationCard(rec.smartCardNo || smart_card_no),
      card_type: card_type || 'PHH (Rice)',
      shop_code: rec.shopCode,
      shop_name: rec.shopName,
      date_key: rec.dateKey,
      date_label: rec.dateLabel,
      interval_id: rec.intervalId,
      interval_label: rec.intervalLabel24 || rec.intervalLabelEn,
      interval_label_en: rec.intervalLabelEn,
      slot_index: rec.slotIndex,
      staggered_arrival_time: rec.staggeredArrivalTime,
      items: bill.items,
      total_amount: bill.totalAmount,
      currency: 'INR',
      payment_status: payCheck.paymentStatus,
      payment_method: payCheck.paymentMethod,
      payment_reference: payCheck.reference,
      transaction_id: transactionId,
      payment_timestamp: paymentTimestamp,
      ingress_time_str: bookRes.ingressTimeStr,
      commit_time_str: bookRes.commitTimeStr,
      booking_status: 'Confirmed',
      receipt_id: null,
      collection_timestamp: null,
      collected_by: null,
      collection_notes: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    this.orders.set(order.booking_id, order);
    this._saveState();
    await this._persistOrderPg(order);

    // Annotate legacy booking mirror with payment fields (additive only)
    this.onOrderFinalized({
      id: order.booking_id,
      payment_status: order.payment_status,
      payment_method: order.payment_method,
      transaction_id: order.transaction_id,
      payment_timestamp: order.payment_timestamp,
      total_amount: order.total_amount,
      masked_card_no: order.masked_card_no
    });

    this.slotEngine.broadcast('pass_order_created', {
      bookingId: order.booking_id,
      shopCode: order.shop_code,
      paymentStatus: order.payment_status
    });

    return {
      ok: true,
      status: 200,
      order,
      ingressTimeStr: bookRes.ingressTimeStr,
      commitTimeStr: bookRes.commitTimeStr,
      latencyMs: bookRes.latencyMs
    };
  }

  getOrderByBookingId(bookingId) {
    const clean = String(bookingId || '').trim();
    if (!clean) return null;

    if (this.orders.has(clean)) return this.orders.get(clean);

    // Case-insensitive match
    const upper = clean.toUpperCase();
    for (const [k, v] of this.orders.entries()) {
      if (k.toUpperCase() === upper) return v;
    }

    // Fallback read from Part 1 slots (for bookings finalized directly via Part 1 API)
    for (const rec of this.slotEngine.slots.values()) {
      if (rec.status === 'BOOKED' && String(rec.bookingId || '').toUpperCase() === upper) {
        const bill = buildBillSummary(rec.items || []);
        return {
          booking_id: rec.bookingId,
          qr_payload: rec.bookingId,
          beneficiary_name: rec.citizenName,
          mobile_number: rec.mobile,
          masked_card_no: maskRationCard(rec.smartCardNo),
          shop_code: rec.shopCode,
          shop_name: rec.shopName,
          date_key: rec.dateKey,
          date_label: rec.dateLabel,
          interval_id: rec.intervalId,
          interval_label: rec.intervalLabel24 || rec.intervalLabelEn,
          interval_label_en: rec.intervalLabelEn,
          slot_index: rec.slotIndex,
          staggered_arrival_time: rec.staggeredArrivalTime,
          items: bill.items,
          total_amount: bill.totalAmount,
          currency: 'INR',
          payment_status: 'Pay at Shop',
          payment_method: 'Direct Slot Booking',
          transaction_id: null,
          payment_timestamp: rec.commitTimeStr,
          booking_status: 'Confirmed',
          receipt_id: null,
          collection_timestamp: null,
          created_at: new Date(rec.commitWallMs || Date.now()).toISOString(),
          from_legacy_slot: true
        };
      }
    }

    // Fallback read from legacy bookings ledger
    const legacy = (this.getBookings() || []).find(b => b && String(b.id || '').toUpperCase() === upper);
    if (legacy) {
      const bill = buildBillSummary(legacy.items || []);
      return {
        booking_id: legacy.id,
        qr_payload: legacy.id,
        beneficiary_name: legacy.citizen_name || 'Beneficiary',
        mobile_number: normalizeMobile(legacy.mobile_number),
        masked_card_no: maskRationCard(legacy.smart_card_no),
        shop_code: legacy.shop_code || 'TN-FPS-1201',
        shop_name: legacy.shop_name || 'Fair Price Shop',
        date_key: legacy.dateKey || legacy.date || '',
        date_label: legacy.date || legacy.dateKey || '',
        interval_id: legacy.interval_id || '',
        interval_label: legacy.time || '',
        slot_index: legacy.slot_index || 1,
        staggered_arrival_time: legacy.staggered_arrival_time || '',
        items: bill.items,
        total_amount: legacy.total_amount ?? bill.totalAmount,
        currency: 'INR',
        payment_status: legacy.payment_status || 'Pay at Shop',
        payment_method: legacy.payment_method || 'Legacy Booking',
        transaction_id: legacy.transaction_id || null,
        payment_timestamp: legacy.payment_timestamp || null,
        booking_status: legacy.status || 'Booked',
        receipt_id: null,
        collection_timestamp: null,
        created_at: legacy.created_at || new Date().toISOString(),
        from_legacy_ledger: true
      };
    }

    return null;
  }

  async confirmCollection({ booking_id, distributed_items = [], staff_id = 'FPS-STAFF', notes = '' }) {
    const order = this.getOrderByBookingId(booking_id);
    if (!order) {
      return { ok: false, status: 404, error: `Booking ID "${booking_id}" not found.` };
    }

    if (String(order.booking_status).toLowerCase() === 'cancelled') {
      return { ok: false, status: 409, error: `Booking ${order.booking_id} was cancelled and cannot be collected.` };
    }

    if (String(order.booking_status).toLowerCase() === 'collected') {
      return {
        ok: false,
        status: 409,
        error: `Duplicate confirmation blocked: Pass ${order.booking_id} was already collected at ${order.collection_timestamp} (Receipt ${order.receipt_id}).`,
        receipt_id: order.receipt_id,
        collection_timestamp: order.collection_timestamp
      };
    }

    // Clone so fallback orders are cleanly promoted into orders store
    const updated = {
      ...order,
      items: order.items.map(it => ({ ...it }))
    };

    const distMap = new Map();
    if (Array.isArray(distributed_items)) {
      for (const d of distributed_items) {
        if (d && d.name !== undefined) {
          distMap.set(String(d.name).trim().toLowerCase(), Math.max(0, Number(d.collected_qty ?? d.qty ?? 0) || 0));
        }
      }
    }

    let anyCollected = false;
    let allFull = true;
    updated.items.forEach((it, idx) => {
      const key = it.name.trim().toLowerCase();
      let actual = distMap.has(key)
        ? distMap.get(key)
        : (distributed_items[idx] !== undefined && typeof distributed_items[idx] === 'object'
            ? Math.max(0, Number(distributed_items[idx].collected_qty ?? it.ordered_qty) || 0)
            : it.ordered_qty);
      actual = Math.min(it.ordered_qty, Math.max(0, Number(actual.toFixed(2))));
      it.collected_qty = actual;
      it.uncollected_qty = Number(Math.max(0, it.ordered_qty - actual).toFixed(2));
      if (actual > 0) anyCollected = true;
      if (it.uncollected_qty > 0) allFull = false;
    });

    const collectionTimestamp = formatTimestampMs();
    const receiptId = `RCP-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    updated.booking_status = allFull ? 'Collected' : (anyCollected ? 'Partially Collected' : 'Uncollected');
    updated.receipt_id = receiptId;
    updated.collection_timestamp = collectionTimestamp;
    updated.collected_at_iso = new Date().toISOString();
    updated.collected_by = staff_id;
    updated.collection_notes = String(notes || '').trim();
    updated.updated_at = new Date().toISOString();

    this.orders.set(updated.booking_id, updated);
    this._saveState();
    await this._persistOrderPg(updated);

    // Update Part 1 operational log
    await this.slotEngine.logOperationalEvent({
      eventType: 'completion',
      shopCode: updated.shop_code,
      dateKey: updated.date_key || undefined,
      intervalId: updated.interval_id || undefined,
      slotIndex: updated.slot_index || null,
      bookingId: updated.booking_id,
      citizenKey: updated.mobile_number || updated.masked_card_no,
      notes: `${updated.booking_status} • Receipt ${receiptId}`
    });

    // Update legacy booking mirror status
    this.onOrderFinalized({
      id: updated.booking_id,
      status: updated.booking_status,
      receipt_id: receiptId,
      collection_timestamp: collectionTimestamp
    });

    const receipt = {
      receipt_id: receiptId,
      booking_id: updated.booking_id,
      beneficiary_name: updated.beneficiary_name,
      masked_card_no: updated.masked_card_no,
      shop_code: updated.shop_code,
      shop_name: updated.shop_name,
      payment_status: updated.payment_status,
      booking_status: updated.booking_status,
      collection_timestamp: collectionTimestamp,
      collected_at_iso: updated.collected_at_iso,
      collected_by: staff_id,
      items: updated.items,
      notes: updated.collection_notes
    };

    // Clean hook / SSE event reserved for Part 5 completion notifications
    this.slotEngine.broadcast('collection_completed', {
      bookingId: updated.booking_id,
      receiptId,
      shopCode: updated.shop_code,
      status: updated.booking_status,
      collectionTimestamp
    });
    try {
      this.onCollectionCompleted(receipt, updated);
    } catch (_) {}

    return {
      ok: true,
      status: 200,
      order: updated,
      receipt
    };
  }

  getHistory({ mobile = '', smartCardNo = '', bookingId = '' } = {}) {
    const cleanMobile = normalizeMobile(mobile);
    const cleanBooking = String(bookingId || '').trim().toUpperCase();
    const maskedQuery = smartCardNo ? maskRationCard(smartCardNo) : '';

    const results = [];
    const seen = new Set();

    for (const order of this.orders.values()) {
      const matchMobile = cleanMobile && normalizeMobile(order.mobile_number) === cleanMobile;
      const matchCard = maskedQuery && order.masked_card_no === maskedQuery;
      const matchBooking = cleanBooking && String(order.booking_id).toUpperCase() === cleanBooking;
      const noFilter = !cleanMobile && !maskedQuery && !cleanBooking;
      if (noFilter || matchMobile || matchCard || matchBooking) {
        results.push(order);
        seen.add(order.booking_id);
      }
    }

    // Include any real legacy bookings not already in orders map
    for (const b of (this.getBookings() || [])) {
      if (!b || !b.id || seen.has(b.id)) continue;
      const matchMobile = cleanMobile && normalizeMobile(b.mobile_number) === cleanMobile;
      const matchBooking = cleanBooking && String(b.id).toUpperCase() === cleanBooking;
      const noFilter = !cleanMobile && !maskedQuery && !cleanBooking;
      if (noFilter || matchMobile || matchBooking) {
        const bill = buildBillSummary(b.items || []);
        results.push({
          booking_id: b.id,
          qr_payload: b.id,
          beneficiary_name: b.citizen_name || 'Beneficiary',
          mobile_number: normalizeMobile(b.mobile_number),
          masked_card_no: maskRationCard(b.smart_card_no),
          shop_code: b.shop_code || '',
          shop_name: b.shop_name || '',
          date_key: b.dateKey || b.date || '',
          interval_label: b.time || '',
          staggered_arrival_time: b.staggered_arrival_time || '',
          items: bill.items,
          total_amount: b.total_amount ?? bill.totalAmount,
          payment_status: b.payment_status || 'Pay at Shop',
          payment_method: b.payment_method || 'Direct Booking',
          payment_timestamp: b.payment_timestamp || b.commit_timestamp_ms || null,
          booking_status: b.status || 'Booked',
          receipt_id: b.receipt_id || null,
          collection_timestamp: b.collection_timestamp || null,
          created_at: b.created_at || ''
        });
      }
    }

    results.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return results;
  }
}

module.exports = {
  OrdersService,
  maskRationCard,
  buildBillSummary,
  validateDemoPayment,
  PDS_UNIT_PRICES
};
