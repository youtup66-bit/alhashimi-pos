'use strict';

/* ================= الثوابت والبيانات ================= */
const KEY = 'alhashimi_pos_v2';
const LEGACY_KEY = 'alhashimi_pos_system_v1';
const ZXING_URL = 'https://unpkg.com/@zxing/library@0.21.2/umd/index.min.js';

const DEFAULT_DATA = {
  categories: ['مواد إنشائية', 'كهربائيات وكابلات', 'سباكة وصحيات', 'منظفات ومواد عامة'],
  products: [
    { id: 'p-1', name: 'إسمنت مقاوم للأملاح 50 كغم', barcode: '1001001', category: 'مواد إنشائية', unit: 'كيس', stock: 250, cost: 6500, retailPrice: 8000, wholesalePrice: 7300 },
    { id: 'p-2', name: 'كيبل كهربائي نحاسي 2×4 ملم (100m)', barcode: '1001002', category: 'كهربائيات وكابلات', unit: 'لفة', stock: 40, cost: 82000, retailPrice: 98000, wholesalePrice: 91000 },
    { id: 'p-3', name: 'أنابيب PVC ضغط عالي 4 إنش', barcode: '1001003', category: 'سباكة وصحيات', unit: 'قطعة', stock: 85, cost: 11000, retailPrice: 14500, wholesalePrice: 13000 },
    { id: 'p-4', name: 'سائل إيكال الصناعي 500ml', barcode: '6253803008146', category: 'منظفات ومواد عامة', unit: 'عبوة', stock: 60, cost: 1500, retailPrice: 2500, wholesalePrice: 2000 },
  ],
  invoices: [],
  purchases: [],
  returns: [],
  payments: [],
};

/* ================= أدوات مساعدة ================= */
const $ = id => document.getElementById(id);
const clone = o => JSON.parse(JSON.stringify(o));
const uid = prefix => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => num(n).toLocaleString('en-US') + ' د.ع';
const fmtDate = iso => new Date(iso).toLocaleString('ar-IQ');
const invDateText = item => (item.at ? fmtDate(item.at) : (item.date || ''));
const localDay = iso => new Date(iso).toLocaleDateString('en-CA');

function toast(msg, type = 'success') {
  const t = $('toast');
  t.textContent = msg;
  t.className = `toast ${type}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 3000);
}

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.12;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch { /* الصوت اختياري */ }
}

/* ================= التخزين ================= */
function normalize(p) {
  const arr = v => (Array.isArray(v) ? v : []);
  return {
    categories: arr(p.categories),
    products: arr(p.products),
    invoices: arr(p.invoices),
    purchases: arr(p.purchases),
    returns: arr(p.returns),
    payments: arr(p.payments),
    receipt: p.receipt || null,
    customers: arr(p.customers),
    users: arr(p.users),
    log: arr(p.log),
  };
}

function loadState() {
  const raw = localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY);
  if (!raw) return clone(DEFAULT_DATA);
  try {
    return normalize(JSON.parse(raw));
  } catch {
    // حفظ نسخة من البيانات التالفة قبل الكتابة فوقها
    localStorage.setItem(KEY + '_corrupt_' + Date.now(), raw);
    return clone(DEFAULT_DATA);
  }
}

let state = loadState();
// كل نوع بيع له سلته الخاصة
const carts = { retail: [], wholesale: [] };
let cart = carts.retail;
let saleMode = 'retail'; // retail | wholesale

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    toast('تعذر الحفظ — مساحة التخزين ممتلئة. صدّر نسخة احتياطية أولاً.', 'error');
  }
}

const productById = id => state.products.find(p => p.id === id);
const unitPrice = p => (saleMode === 'wholesale' ? num(p.wholesalePrice) : num(p.retailPrice));
const catOptions = selected => state.categories
  .map(c => `<option value="${esc(c)}" ${c === selected ? 'selected' : ''}>${esc(c)}</option>`).join('');
const productOptions = selected => state.products
  .map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)} (المتوفر: ${num(p.stock)})</option>`).join('');

/* ================= التنقل ================= */
function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) {
  if (id === 'barcode-modal') stopCamera();
  $(id).classList.add('hidden');
}

let currentTab = 'pos';

function showTab(name) {
  if (name !== 'pos') closePosCamera();
  currentTab = name;
  document.querySelectorAll('.tab-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-content').forEach(s => s.classList.toggle('hidden', s.id !== 'tab-' + name));
  updateMainModeButtons();
  applyTheme();
  renderAll();
  if (name === 'settings') {
    showStorage();
    renderExportStatus();
    renderReceiptEditor();
    renderAppVersion();
    renderBackupStatus();
    renderUsers();
  }
}

// زرّا "مفرد" و"جملة" في الشريط يظهران نشطين فقط داخل شاشة البيع
function updateMainModeButtons() {
  document.querySelectorAll('.mode-main').forEach(b =>
    b.classList.toggle('active', currentTab === 'pos' && b.dataset.mode === saleMode));
}

function openSalesMode(mode) {
  setMode(mode);
  showTab('pos');
}

/* ================= نقطة البيع ================= */
function setMode(mode) {
  carts[saleMode] = cart; // نحفظ سلة النوع الحالي قبل التبديل
  saleMode = mode;
  cart = carts[mode];
  updateModeUI();
  renderPOS();
  renderCart();
}

// الثيم الداكن يظهر فقط في صفحة البيع عند اختيار الجملة، لا في بقية الصفحات
function applyTheme() {
  document.body.classList.toggle('wholesale-theme', currentTab === 'pos' && saleMode === 'wholesale');
}

function updateModeUI() {
  const wholesale = saleMode === 'wholesale';
  $('mode-retail').classList.toggle('active', !wholesale);
  $('mode-wholesale').classList.toggle('active', wholesale);
  $('invoice-panel').classList.toggle('wholesale', wholesale);
  applyTheme();
  $('invoice-title').textContent = wholesale ? 'فاتورة بيع جملة' : 'فاتورة بيع مفرد';
  updateMainModeButtons();
  $('checkout').textContent = wholesale ? 'حفظ فاتورة الجملة' : 'حفظ الفاتورة';
}

// ترقيم مستقل لكل نوع: R-0001 للمفرد و W-0001 للجملة
function nextInvoiceId(mode) {
  const n = state.invoices.filter(i => (i.mode || 'retail') === mode).length + 1;
  return `${mode === 'wholesale' ? 'W' : 'R'}-${String(n).padStart(4, '0')}`;
}

function renderPOS() {
  const catSel = $('pos-cat');
  const current = catSel.value || 'all';
  catSel.innerHTML = '<option value="all">جميع الأقسام</option>' + catOptions(null);
  catSel.value = state.categories.includes(current) ? current : 'all';

  const q = $('pos-search').value.trim().toLowerCase();
  const list = state.products.filter(p =>
    (saleMode !== 'wholesale' || num(p.wholesalePrice) > 0) &&
    (catSel.value === 'all' || p.category === catSel.value) &&
    (!q || [p.name, p.barcode, p.category].some(x => String(x).toLowerCase().includes(q)))
  );

  const box = $('pos-products');
  if (!list.length) {
    box.innerHTML = '<div class="card empty">لا توجد مواد مطابقة</div>';
    return;
  }

  box.innerHTML = `<div class="grid-products">${list.map(p => {
          const inCart = cart.find(c => c.productId === p.id)?.qty || 0;
          const out = num(p.stock) <= 0;
          const low = !out && num(p.stock) <= 5;
          const stockClass = out ? 'stock out' : low ? 'stock low' : 'stock';
          const other = saleMode === 'wholesale' ? num(p.retailPrice) : num(p.wholesalePrice);
          const otherLabel = saleMode === 'wholesale' ? 'مفرد' : 'جملة';
          return `
            <article class="product">
              <div class="product-top">
                <span class="code">#${esc(p.barcode)}</span>
                <span class="${stockClass}">${num(p.stock)} ${esc(p.unit)}</span>
              </div>
              <h4>${esc(p.name)}</h4>
              <small class="cat-tag">${esc(p.category)}</small>
              <div class="price-row">
                <div>
                  <b class="price">${fmt(unitPrice(p))}</b>
                  <small>/ ${esc(p.unit)} ${saleMode === 'wholesale' ? '(جملة)' : '(مفرد)'}</small>
                </div>
                <div class="whole">
                  <small>${otherLabel}</small>
                  <b>${fmt(other)}</b>
                </div>
              </div>
              <button class="add-btn" data-action="add-cart" data-id="${esc(p.id)}" ${out ? 'disabled' : ''}>
                ${inCart ? `في السلة: ${inCart} — ` : ''}+ ${esc(p.unit)}
              </button>
            </article>`;
  }).join('')}</div>`;
}

function addToCart(id) {
  const p = productById(id);
  if (!p) return;
  const item = cart.find(i => i.productId === id);
  const current = item ? item.qty : 0;
  if (current + 1 > num(p.stock)) return toast('الكمية غير متوفرة في المخزن', 'error');
  if (item) item.qty += 1;
  else cart.push({ productId: id, qty: 1 });
  renderPOS();
  renderCart();
}

function changeQty(id, delta) {
  const item = cart.find(i => i.productId === id);
  const p = productById(id);
  if (!item || !p) return;
  const next = item.qty + delta;
  if (next <= 0) cart = cart.filter(i => i !== item);
  else if (next > num(p.stock)) return toast('لا يوجد رصيد كافٍ في المخزن', 'error');
  else item.qty = next;
  renderPOS();
  renderCart();
}

function cartTotals() {
  let subtotal = 0;
  let cost = 0;
  for (const i of cart) {
    const p = productById(i.productId);
    if (!p) continue;
    subtotal += unitPrice(p) * i.qty;
    cost += num(p.cost) * i.qty;
  }
  const discount = num($('discount').value);
  const delivery = num($('delivery').value);
  return {
    subtotal,
    discount,
    delivery,
    total: Math.max(0, subtotal - discount + delivery),
    profit: subtotal - discount - cost,
  };
}

function renderCart() {
  const lines = cart.map(i => ({ i, p: productById(i.productId) })).filter(x => x.p);
  $('cart').innerHTML = lines.length
    ? lines.map(({ i, p }) => `
        <div class="cart-line">
          <div>
            <b>${esc(p.name)}</b>
            <small>${fmt(unitPrice(p))} × ${i.qty} = ${fmt(unitPrice(p) * i.qty)}</small>
          </div>
          <div class="qty">
            <button data-action="qty" data-id="${esc(p.id)}" data-delta="-1">−</button>
            <span>${i.qty}</span>
            <button data-action="qty" data-id="${esc(p.id)}" data-delta="1">+</button>
          </div>
        </div>`).join('')
    : '<p class="empty">السلة فارغة — اختر مادة أو امسح باركود</p>';
  updateTotals();
}

function updateTotals() {
  const t = cartTotals();
  $('sub-total').textContent = fmt(t.subtotal);
  $('profit-total').textContent = fmt(t.profit);
  $('profit-total').className = t.profit < 0 ? 'bad' : 'good';
  $('grand-total').textContent = fmt(t.total);
}

// تطبيع الاسم: يتجاهل الهمزات والتاء المربوطة والتشكيل والمسافات الزائدة
// رقم إصدار الملف الحالي، ويُعرض في الإعدادات للتحقق من التحديث (حدّثه مع كل إصدار)
const APP_BUILD = 'v69';
async function renderAppVersion() {
  const el = $('app-version');
  if (!el) return;
  const caches_ = 'caches' in window ? await caches.keys().catch(() => []) : [];
  el.textContent = `إصدار الملف: ${APP_BUILD} — إصدار التخزين: ${caches_.join(', ') || 'غير متوفر'}`;
}
const normName = s => String(s || '')
  .replace(/[\u064B-\u0652]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/\s+/g, ' ').trim().toLowerCase();
const normPhone = s => String(s || '').replace(/\D/g, '');

// يبحث عن زبون سابق من سجل الزبائن المحفوظ ومن فواتيره
function customerSummary(name, phone) {
  const n = normName(name);
  const ph = normPhone(phone);
  if (!n && ph.length < 7) return null;
  const byName = x => n && normName(x) === n;
  const byPhone = x => ph.length >= 7 && normPhone(x) === ph;
  const invs = state.invoices.filter(i => byName(i.customerName) || byPhone(i.phone));
  const rec = (state.customers || []).find(c => byName(c.name) || byPhone(c.phone));
  if (!invs.length && !rec) return null;
  const latest = invs[0];
  return {
    name: rec?.name || latest?.customerName || '',
    phone: rec?.phone || latest?.phone || '',
    address: rec?.address || latest?.address || '',
    count: invs.length,
    total: invs.reduce((s, i) => s + num(i.total), 0),
    latestId: latest?.id,
  };
}

// force = true عند اختيار زبون من القائمة، فتُملأ الحقول بياناته كلها
function applyCustomerLookup(force = false) {
  const nameEl = $('customer');
  const phoneEl = $('customer-phone');
  const addrEl = $('customer-address');
  const s = customerSummary(nameEl.value, phoneEl.value);
  const hint = $('customer-hint');
  if (!s) {
    hint.textContent = '';
    return;
  }
  if (force || !nameEl.value.trim()) nameEl.value = s.name;
  if (force || !phoneEl.value.trim()) phoneEl.value = s.phone;
  if (force || !addrEl.value.trim()) addrEl.value = s.address;
  hint.textContent = s.count
    ? `زبون سابق: ${s.count} فاتورة، إجمالي المشتريات ${fmt(s.total)}، آخر فاتورة ${s.latestId}`
    : 'زبون محفوظ: تم ملء بياناته';
}

// قائمة الاقتراحات تحت حقل الاسم: تظهر الأسماء التي تبدأ بما كتبته
function renderCustomerSuggest() {
  const box = $('cust-suggest');
  const q = normName($('customer').value);
  const names = customerNames();
  const starts = names.filter(n => normName(n).startsWith(q));
  const inside = names.filter(n => !normName(n).startsWith(q) && normName(n).includes(q));
  const list = q ? [...starts, ...inside].slice(0, 8) : [];
  if (!list.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.innerHTML = list.map(n => {
    const s = customerSummary(n, '');
    return `<button type="button" data-name="${esc(n)}">${esc(n)}${s?.phone ? ` <small>${esc(s.phone)}</small>` : ''}</button>`;
  }).join('');
  box.classList.remove('hidden');
}

function pickCustomer(name) {
  $('customer').value = name;
  $('cust-suggest').classList.add('hidden');
  applyCustomerLookup(true);
}

function checkout(printAfter = false) {
  if (!cart.length) return toast('السلة فارغة', 'error');
  for (const i of cart) {
    const p = productById(i.productId);
    if (!p || num(p.stock) < i.qty) return toast(`الرصيد غير كافٍ للمادة: ${p?.name ?? ''}`, 'error');
  }

  const payType = $('pay-type').value;
  if (saleMode === 'wholesale' && !$('customer').value.trim()) {
    return toast('بيع الجملة يتطلب اسم المقاول', 'error');
  }
  const t = cartTotals();
  const customer = $('customer').value.trim() || (payType === 'credit' ? 'مقاول غير مسمى' : 'زبون نقدي');
  const phone = $('customer-phone').value.trim();
  const address = $('customer-address').value.trim();

  const items = cart.map(i => {
    const p = productById(i.productId);
    p.stock = num(p.stock) - i.qty;
    return { productId: p.id, name: p.name, barcode: p.barcode, qty: i.qty, unit: p.unit, unitPrice: unitPrice(p), cost: num(p.cost) };
  });

  const inv = {
    id: nextInvoiceId(saleMode),
    at: new Date().toISOString(),
    mode: saleMode,
    paymentType: payType,
    customerName: customer,
    phone,
    address,
    items,
    subtotal: t.subtotal,
    discount: t.discount,
    delivery: t.delivery,
    total: t.total,
    profit: t.profit,
  };

  // حفظ بيانات الزبون ليُعرف لاحقاً بالاسم أو الهاتف
  if (customer !== 'زبون نقدي' && customer !== 'مقاول غير مسمى') {
    state.customers = state.customers || [];
    const key = normName(customer);
    let rec = state.customers.find(c => normName(c.name) === key);
    if (!rec) {
      rec = { name: customer };
      state.customers.push(rec);
    }
    if (phone) rec.phone = phone;
    if (address) rec.address = address;
  }
  inv.cashier = currentUser?.name || '';
  logAction('بيع', `${inv.id} — ${fmt(inv.total)}`);
  state.invoices.unshift(inv);
  cart = [];
  $('discount').value = 0;
  $('delivery').value = 0;
  $('customer').value = '';
  $('customer-phone').value = '';
  $('customer-address').value = '';
  $('customer-hint').textContent = '';
  save();
  renderAll();
  toast(`تم حفظ الفاتورة ${inv.id}`);
  if (printAfter) printInvoice(inv);
}

/* ================= الباركود والكاميرا ================= */
let stream = null;
let scanTimer = null;
let scanBusy = false;
let zxingPromise = null;
let zxingReader = null;

// نوعان للكاميرا: لوحة ثابتة في صفحة البيع، ونافذة إضافة المادة
const CAM_IDS = {
  pos: { video: 'pos-camera', status: 'pos-scan-status', toggle: 'pos-toggle-camera' },
  modal: { video: 'camera', status: 'scan-status', toggle: 'toggle-camera' },
};
let camMode = 'modal';
const camActive = mode => mode === 'pos'
  ? !$('pos-scan-panel').classList.contains('hidden')
  : !$('barcode-modal').classList.contains('hidden');
function setScanStatus(msg) { $(CAM_IDS[camMode].status).textContent = msg; }
function setPosStatus(msg) { $('pos-scan-status').textContent = msg; }

let scanTarget = 'pos';
function openBarcodeModal(target = 'pos') {
  if (target === 'pos') return togglePosCamera();
  scanTarget = target;
  camMode = 'modal';
  openModal('barcode-modal');
  $('manual-barcode').value = '';
  $('camera-box').classList.remove('hidden');
  startCamera();
}

async function startCamera() {
  stopCamera();
  const ids = CAM_IDS[camMode];
  $(ids.toggle).textContent = 'إيقاف';
  if (!navigator.mediaDevices?.getUserMedia) return setScanStatus('المتصفح لا يدعم الكاميرا — استخدم الإدخال اليدوي');
  if (!window.isSecureContext) return setScanStatus('الكاميرا تتطلب اتصالاً آمناً (HTTPS أو localhost)');

  setScanStatus('جاري تشغيل الكاميرا...');
  try {
    let s;
    try {
      s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (err) {
      // بعض الأجهزة ترفض القيود المحددة، نجرب أبسط إعداد
      if (err.name !== 'OverconstrainedError') throw err;
      s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
    // إذا أُغلقت النافذة أثناء الانتظار أوقف الكاميرا فوراً
    if (!camActive(camMode)) {
      s.getTracks().forEach(t => t.stop());
      return;
    }
    stream = s;
    const video = $(ids.video);
    video.srcObject = stream;
    await video.play();
    setScanStatus('وجّه الكاميرا نحو الباركود');
    startScanLoop();
  } catch (err) {
    const reasons = {
      NotAllowedError: 'تم رفض إذن الكاميرا — فعّله من إعدادات الموقع في المتصفح',
      SecurityError: 'الكاميرا تتطلب اتصالاً آمناً (HTTPS)',
      NotFoundError: 'لم يتم العثور على كاميرا في هذا الجهاز',
      NotReadableError: 'الكاميرا مستخدمة من تطبيق آخر',
    };
    setScanStatus((reasons[err.name] || 'تعذر تشغيل الكاميرا') + ' — أو أدخل الرمز يدوياً');
    console.error('Camera error:', err);
  }
}

function stopCamera() {
  clearInterval(scanTimer);
  scanTimer = null;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null;
  for (const m of ['pos', 'modal']) {
    const v = $(CAM_IDS[m].video);
    if (v) v.srcObject = null;
    const t = $(CAM_IDS[m].toggle);
    if (t) t.textContent = 'تشغيل';
  }
}

function startScanLoop() {
  clearInterval(scanTimer);
  let detector = null;
  try {
    if ('BarcodeDetector' in window) {
      detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code'] });
    }
  } catch { detector = null; }

  const mode = camMode;
  scanTimer = setInterval(async () => {
    const video = $(CAM_IDS[mode].video);
    if (scanBusy || !stream || video.readyState < 2) return;
    scanBusy = true;
    try {
      let code = null;
      if (detector) {
        const found = await detector.detect(video);
        code = found[0]?.rawValue ?? null;
      }
      if (!code) {
        await loadZXing();
        code = await zxingScan(video);
      }
      if (code) handleScan(code, mode);
    } catch { /* نتجاهل أخطاء الإطار الواحد */ }
    finally { scanBusy = false; }
  }, 450);
}

function loadZXing() {
  if (window.ZXing) return Promise.resolve();
  zxingPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = ZXING_URL;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
  return zxingPromise;
}

// قراءة منطقة الوسط بعدة زوايا لتحسين الالتقاط
async function zxingScan(video) {
  if (!window.ZXing) return null;
  zxingReader ??= new ZXing.BrowserMultiFormatReader();
  const canvas = $('scan-canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
  const cw = Math.floor(vw * 0.78);
  const ch = Math.floor(vh * 0.55);
  const sx = Math.floor((vw - cw) / 2);
  const sy = Math.floor((vh - ch) / 2);

  for (const angle of [0, 90, 180, 270]) {
    const swap = angle % 180 !== 0;
    canvas.width = swap ? ch : cw;
    canvas.height = swap ? cw : ch;
    ctx.save();
    ctx.filter = 'grayscale(1) contrast(1.45)';
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((angle * Math.PI) / 180);
    ctx.drawImage(video, sx, sy, cw, ch, -cw / 2, -ch / 2, cw, ch);
    ctx.restore();
    try {
      const result = await zxingReader.decodeFromImageUrl(canvas.toDataURL('image/png'));
      const text = result?.getText();
      if (text) return text;
    } catch { /* لا يوجد باركود في هذه الزاوية */ }
  }
  return null;
}

function handleBarcode(code) {
  const clean = String(code || '').trim();
  if (!clean) return;
  closeModal('barcode-modal');
  beep();
  if (scanTarget === 'product') {
    $('prod-barcode').value = clean;
    const dup = state.products.find(x => String(x.barcode).trim() === clean && x.id !== $('prod-id').value);
    if (dup) toast(`هذا الباركود مسجل للمادة: ${dup.name}`, 'error');
    else toast('تم قراءة الباركود');
    return;
  }
  const p = state.products.find(x => String(x.barcode).trim() === clean);
  if (p) {
    addToCart(p.id);
    toast(`تمت إضافة ${p.name}`);
  } else {
    openProduct(null, clean);
    toast(`الباركود ${clean} غير مسجل — أضف المادة الآن`, 'info');
  }
}

// لوحة الكاميرا في صفحة البيع: تُفتح وتُغلق يدوياً، وكل قراءة تضيف المنتج فوراً
function handleScan(code, mode) {
  if (mode === 'pos') return posScan(code);
  handleBarcode(code);
}

let lastPosScan = { code: '', at: 0 };
function posScan(code) {
  const clean = String(code || '').trim();
  if (!clean) return;
  const now = Date.now();
  // نفس الباركود خلال ثانيتين يُتجاهل حتى لا تتكرر الإضافة من قراءة واحدة
  if (clean === lastPosScan.code && now - lastPosScan.at < 2000) return;
  lastPosScan = { code: clean, at: now };
  const p = state.products.find(x => String(x.barcode).trim() === clean);
  if (!p) return setPosStatus(`الباركود ${clean} غير مسجل في المخزن`);
  beep();
  addToCart(p.id);
  setPosStatus(`✔ ${p.name} — امسح الباركود التالي`);
}

function togglePosCamera() {
  const panel = $('pos-scan-panel');
  if (panel.classList.contains('hidden')) {
    panel.classList.remove('hidden');
    camMode = 'pos';
    startCamera();
  } else {
    closePosCamera();
  }
}

function closePosCamera() {
  if (camMode === 'pos') stopCamera();
  $('pos-scan-panel').classList.add('hidden');
}

/* ================= المخزون والأقسام ================= */
const invCollapsed = new Set();
const EXPIRY_WARN_DAYS = 60;

// حالة الصلاحية: منتهية أو قريبة الانتهاء تظهر بالأحمر
function expiryStatus(p) {
  if (!p.expiry) return { cls: '', text: '—' };
  const end = new Date(p.expiry + 'T00:00:00');
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const days = Math.round((end - start) / 86400000);
  if (days < 0) return { cls: 'expired', text: 'منتهية' };
  if (days <= EXPIRY_WARN_DAYS) return { cls: 'soon', text: `ينتهي خلال ${days} يوم` };
  return { cls: '', text: 'صالحة' };
}

// جدول المخزون الكامل، يُستعمل في التصدير والطباعة
function inventoryReportTable() {
  const rows = [...state.products].sort((x, y) =>
    String(x.category || '').localeCompare(String(y.category || ''), 'ar') || String(x.name).localeCompare(String(y.name), 'ar'));
  let soon = 0;
  let value = 0;
  const body = rows.map(p => {
    const e = expiryStatus(p);
    if (e.cls) soon++;
    const stock = num(p.stock);
    value += stock * num(p.cost);
    const stockState = stock <= 0 ? 'نافد' : 'متوفر';
    return `<tr class="${rowClass(p)}">
      <td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${esc(p.barcode)}</td><td>${esc(p.unit)}</td>
      <td>${stock}</td><td>${num(p.cost)}</td><td>${num(p.retailPrice)}</td><td>${num(p.wholesalePrice)}</td>
      <td>${esc(p.expiry || '—')}</td><td>${e.text}</td><td>${stockState}</td>
    </tr>`;
  }).join('');
  return `<table>
    <thead><tr>
      <th>المادة</th><th>القسم</th><th>الباركود</th><th>الوحدة</th><th>المتبقي</th>
      <th>سعر الشراء</th><th>المفرد</th><th>الجملة</th><th>تاريخ الانتهاء</th><th>الصلاحية</th><th>الحالة</th>
    </tr></thead>
    <tbody>${body || '<tr><td colspan="11">لا توجد مواد</td></tr>'}</tbody>
    <tfoot><tr><td colspan="11">عدد المواد: ${rows.length} — قيمة المخزون بسعر الشراء: ${value.toLocaleString('en-US')} د.ع — المواد القريبة الانتهاء أو المنتهية: ${soon}</td></tr></tfoot>
  </table>`;
}

function lowStock(p) {
  const min = num(p.minStock);
  return min > 0 && num(p.stock) <= min;
}

function rowClass(p) {
  return [expiryStatus(p).cls, lowStock(p) ? 'low' : ''].join(' ').trim();
}

// حفظ الملفات في مجلد يختاره المستخدم (متصفحات الكمبيوتر فقط)
const DIR_DB = 'alhashimi_files';
const dirSupported = () => typeof window.showDirectoryPicker === 'function';

function idbOpen() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DIR_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('handles');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const q = db.transaction('handles').objectStore('handles').get(key);
    q.onsuccess = () => resolve(q.result);
    q.onerror = () => reject(q.error);
  });
}
async function idbSet(key, value) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('handles', 'readwrite');
    tx.objectStore('handles').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function exportDirIfAllowed() {
  if (!dirSupported()) return null;
  try {
    const dir = await idbGet('exportDir');
    if (!dir) return null;
    return (await dir.queryPermission({ mode: 'readwrite' })) === 'granted' ? dir : null;
  } catch {
    return null;
  }
}

async function renderExportStatus() {
  const el = $('export-dir-status');
  if (!el) return;
  if (!dirSupported()) {
    el.textContent = 'هذا المتصفح لا يدعم اختيار المجلد. ستُنزَّل الملفات في مجلد التنزيلات.';
    return;
  }
  const dir = await idbGet('exportDir').catch(() => null);
  el.textContent = dir
    ? `المجلد الحالي: ${dir.name}`
    : 'لم يُختر مجلد بعد. ستُنزَّل الملفات في مجلد التنزيلات.';
}

async function pickExportFolder() {
  if (!dirSupported()) return toast('هذا المتصفح لا يدعم اختيار المجلد', 'error');
  try {
    const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
    await idbSet('exportDir', dir);
    toast(`تم اختيار المجلد: ${dir.name}`);
    renderExportStatus();
  } catch (err) {
    if (err.name !== 'AbortError') toast('تعذر اختيار المجلد', 'error');
  }
}

async function grantExportDir() {
  const dir = await idbGet('exportDir').catch(() => null);
  if (!dir) return pickExportFolder();
  const perm = await dir.requestPermission({ mode: 'readwrite' });
  toast(perm === 'granted' ? 'تم منح الإذن للمجلد' : 'لم يُمنح الإذن للمجلد', perm === 'granted' ? 'info' : 'error');
  renderExportStatus();
}

function fallbackDownload(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`تم تنزيل الملف: ${filename}. افتحه من مجلد التنزيلات`);
}

async function saveFile(filename, blob) {
  const dir = await exportDirIfAllowed();
  if (dir) {
    try {
      const file = await dir.getFileHandle(filename, { create: true });
      const writable = await file.createWritable();
      await writable.write(blob);
      await writable.close();
      toast(`تم حفظ الملف في مجلد ${dir.name}: ${filename}`);
      return;
    } catch {
      toast('تعذر الحفظ في المجلد المختار، سيُنزَّل الملف بدلاً منه', 'error');
    }
  }
  fallbackDownload(filename, blob);
}

// تحويل الجدول إلى ملف Excel (صيغة جدول ويب تفتحها Excel بالألوان)
function downloadXls(filename, tableHtml, title = '') {
  const html = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8">
    <style>td,th{border:1px solid #999;padding:4px;} th{background:#0f172a;color:#fff;}
    tr.low td{background:#fef9c3;color:#854d0e;}
    tr.expired td,tr.soon td{background:#fee2e2;color:#991b1b;font-weight:bold;}</style></head>
    <body dir="rtl"><h3>${esc(title)}</h3>${tableHtml}</body></html>`;
  const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
  saveFile(filename, blob);
}

function exportInventoryExcel() {
  const today = new Date().toISOString().slice(0, 10);
  downloadXls(`تقرير-المخزون-${today}.xls`, inventoryReportTable(), 'تقرير المخزون');
}

// قائمة شراء: المواد التي وصلت إلى حدها الأدنى أو نزلت عنه
// مكتبة رسم الباركود تُحمَّل عند الحاجة فقط، ثم تُحفظ في الذاكرة
const JSBARCODE_URL = 'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js';
let jsBarcodePromise = null;
function loadJsBarcode() {
  if (window.JsBarcode) return Promise.resolve();
  jsBarcodePromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = JSBARCODE_URL;
    s.onload = resolve;
    s.onerror = () => { jsBarcodePromise = null; reject(new Error('load failed')); };
    document.head.appendChild(s);
  });
  return jsBarcodePromise;
}

// ملصقات بحجم 3 في الصف على ورقة A4، لكل مادة اسمها وباركودها وسعر المفرد
const LABEL_SIZE_KEY = 'alhashimi_label_size';

let labelTargetId = null;

function openLabelsDialog(productId = null) {
  if (!state.products.length) return toast('لا توجد مواد لطباعة ملصقاتها', 'info');
  labelTargetId = productId;
  const target = productId ? state.products.find(p => p.id === productId) : null;
  $('lbl-scope').textContent = target ? `طباعة ملصق: ${target.name}` : `طباعة ملصقات كل المواد (${state.products.length})`;
  $('lbl-copies').value = 1;
  const saved = localStorage.getItem(LABEL_SIZE_KEY) || 'a4';
  $('lbl-size').value = saved;
  const custom = localStorage.getItem('alhashimi_label_custom') || '';
  if (custom) {
    const [w, h] = custom.split('x');
    $('lbl-w').value = w;
    $('lbl-h').value = h;
  }
  $('lbl-custom').classList.toggle('hidden', $('lbl-size').value !== 'custom');
  openModal('labels-modal');
}

function labelSizeFromDialog() {
  const v = $('lbl-size').value;
  if (v === 'a4') return { kind: 'a4' };
  if (v === 'custom') {
    const w = num($('lbl-w').value), h = num($('lbl-h').value);
    if (w < 10 || h < 10 || w > 210 || h > 297) throw new Error('أدخل مقاساً صحيحاً بين 10 و 210 × 10 و 297 ملم');
    localStorage.setItem('alhashimi_label_custom', `${w}x${h}`);
    return { kind: 'sticker', w, h };
  }
  const [w, h] = v.split('x').map(Number);
  return { kind: 'sticker', w, h };
}

async function printProductLabels() {
  let size;
  try {
    size = labelSizeFromDialog();
  } catch (err) {
    return toast(err.message, 'error');
  }
  localStorage.setItem(LABEL_SIZE_KEY, $('lbl-size').value);
  closeModal('labels-modal');
  try {
    await loadJsBarcode();
  } catch {
    return toast('تعذّر تحميل مكتبة الباركود، تأكد من الإنترنت', 'error');
  }
  const sticker = size.kind === 'sticker';
  const copies = Math.min(200, Math.max(1, Math.floor(num($('lbl-copies').value)) || 1));
  const list = labelTargetId ? state.products.filter(p => p.id === labelTargetId) : state.products;
  const items = list.flatMap(p => Array.from({ length: copies }, () => p));
  const W = sticker ? size.w : 0, H = sticker ? size.h : 0;
  // حجم الخط والباركود يتناسب مع مقاس الملصق
  const namePt = sticker ? Math.max(5, Math.min(10, W * 0.22)).toFixed(1) : '9';
  const pricePt = sticker ? Math.max(5, Math.min(10, W * 0.2)).toFixed(1) : '9';
  const bcMm = sticker ? Math.max(6, H * 0.45).toFixed(1) : '16';
  $('print-area').innerHTML = `<div class="lbl-grid${sticker ? ' sticker' : ''}">${items.map(p => `
    <div class="lbl${sticker ? ' sticker' : ''}">
      <div class="lbl-name">${esc(p.name)}</div>
      <svg class="lbl-bc" data-code="${esc(p.barcode)}"></svg>
      <div class="lbl-price">${fmt(p.retailPrice)}</div>
    </div>`).join('')}</div>`;
  $('print-area').querySelectorAll('svg[data-code]').forEach(svg => {
    try {
      JsBarcode(svg, svg.dataset.code, { format: 'CODE128', displayValue: true, height: 40, fontSize: 12, margin: 0 });
    } catch { /* باركود غير صالح: يبقى الاسم والسعر */ }
  });
  const pageRule = sticker
    ? `@page { size: ${W}mm ${H}mm; margin: 0; }`
    : '@page { size: A4 portrait; margin: 8mm; }';
  const layout = sticker
    ? `
    #print-area .lbl-grid.sticker { display:block; }
    #print-area .lbl.sticker { width:${W}mm; height:${H}mm; box-sizing:border-box; padding:1mm; border:none;
      display:flex; flex-direction:column; justify-content:center; align-items:center; overflow:hidden;
      break-after:page; page-break-after:always; }
    #print-area .lbl.sticker:last-child { break-after:auto; page-break-after:auto; }`
    : `
    #print-area .lbl-grid { display:grid; grid-template-columns: repeat(3, 1fr); gap: 2mm; }
    #print-area .lbl { border:1px dashed #bbb; padding:2mm; text-align:center; overflow:hidden; break-inside:avoid; height:34mm; }`;
  const style = document.createElement('style');
  style.textContent = `
    ${pageRule}
    ${layout}
    #print-area .lbl-name { font-size:${namePt}pt; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:100%; }
    #print-area .lbl-bc { width:100%; height:${bcMm}mm; }
    #print-area .lbl-price { font-size:${pricePt}pt; font-weight:700; }
  `;
  document.head.appendChild(style);
  const cleanup = () => { style.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 50);
}

function exportPurchaseList() {
  const items = state.products.filter(lowStock);
  if (!items.length) return toast('لا توجد مواد تحت الحد الأدنى', 'info');
  let total = 0;
  const body = items.map(p => {
    const need = Math.max(0, num(p.minStock) - num(p.stock));
    const cost = need * num(p.cost);
    total += cost;
    return `<tr class="low"><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${esc(p.barcode)}</td><td>${esc(p.unit)}</td>
      <td>${num(p.stock)}</td><td>${num(p.minStock)}</td><td>${need}</td><td>${num(p.cost)}</td><td>${cost}</td></tr>`;
  }).join('');
  const table = `<table><thead><tr>
      <th>المادة</th><th>القسم</th><th>الباركود</th><th>الوحدة</th><th>المتبقي</th>
      <th>الحد الأدنى</th><th>الناقص</th><th>سعر الشراء</th><th>تكلفة الناقص</th>
    </tr></thead><tbody>${body}</tbody>
    <tfoot><tr><td colspan="9">عدد المواد: ${items.length} — إجمالي تكلفة الناقص: ${total.toLocaleString('en-US')} د.ع</td></tr></tfoot></table>`;
  const today = new Date().toISOString().slice(0, 10);
  downloadXls(`قائمة-الشراء-${today}.xls`, table, 'قائمة الشراء');
}

// تنبيه مختصر عند فتح التطبيق بعدد المواد التي تحتاج انتباهاً
function checkStockAlerts() {
  const statuses = state.products.map(expiryStatus);
  const expired = statuses.filter(s => s.cls === 'expired').length;
  const soon = statuses.filter(s => s.cls === 'soon').length;
  const low = state.products.filter(lowStock).length;
  if (!expired && !soon && !low) return;
  toast(`تنبيه: ${expired} منتهية، ${soon} قريبة الانتهاء، ${low} تحت الحد الأدنى`, expired ? 'error' : 'info');
}

function exportInventoryPdf() {
  $('print-area').innerHTML = `<div class="inv-report">
    <h2>تقرير المخزون</h2>
    <p>التاريخ: ${new Date().toLocaleDateString('ar-IQ')}</p>
    ${inventoryReportTable()}
  </div>`;
  toast('اختر "حفظ بتنسيق PDF" من نافذة الطباعة');
  window.print();
}

function renderInventory() {
  const catSel = $('inv-cat');
  const prevCat = catSel.value || 'all';
  catSel.innerHTML = '<option value="all">جميع الأقسام</option>' +
    state.categories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  catSel.value = [...catSel.options].some(o => o.value === prevCat) ? prevCat : 'all';

  $('cat-chips').innerHTML = state.categories.length
    ? state.categories.map(c => {
        const count = state.products.filter(p => p.category === c).length;
        return `<span class="chip">${esc(c)} <small>(${count})</small>
          <button class="icon" data-action="rename-cat" data-name="${esc(c)}" title="تعديل الاسم">✎</button>
          <button class="icon" data-action="delete-cat" data-name="${esc(c)}" title="حذف">✕</button>
        </span>`;
      }).join('')
    : '<p class="empty">لا توجد أقسام</p>';

  const q = $('inv-search').value.trim().toLowerCase();
  const st = $('inv-status').value;
  const cat = catSel.value;
  const matches = p =>
    (cat === 'all' || p.category === cat) &&
    (st === 'all' || (st === 'out' && num(p.stock) <= 0) || (st === 'in' && num(p.stock) > 0) ||
      (st === 'soon' && expiryStatus(p).cls !== '') || (st === 'low' && lowStock(p))) &&
    (!q || [p.name, p.barcode].some(x => String(x).toLowerCase().includes(q)));
  const filtering = q || st !== 'all';

  const row = p => {
    const stock = num(p.stock);
    return `<tr class="${rowClass(p)}">
      <td><b>${esc(p.name)}</b><small class="muted-line">وحدة: ${esc(p.unit)}</small></td>
      <td class="mono">${esc(p.barcode)}</td>
      <td>${fmt(p.cost)}</td>
      <td class="retail-price">${fmt(p.retailPrice)}</td>
      <td class="wholesale-price">${fmt(p.wholesalePrice)}</td>
      <td><span class="stock-pill ${stock <= 0 ? 'zero' : lowStock(p) ? 'low' : 'ok'}">${num(p.stock)} ${esc(p.unit)}</span></td>
      <td class="actions">
        <button class="icon-btn" data-action="print-label" data-id="${esc(p.id)}" title="طباعة ملصق">🏷</button>
        <button class="icon-btn" data-action="edit-product" data-id="${esc(p.id)}" title="تعديل">✎</button>
        <button class="icon-btn danger" data-action="delete-product" data-id="${esc(p.id)}" title="حذف">🗑</button>
      </td>
    </tr>`;
  };

  const names = [...new Set([...state.categories, ...state.products.map(p => p.category)])].filter(Boolean);
  let html = '';
  for (const name of names) {
    if (cat !== 'all' && name !== cat) continue;
    const items = state.products.filter(p => p.category === name && matches(p));
    if (!items.length && filtering) continue;
    const collapsed = invCollapsed.has(name);
    html += `<div class="card inv-group">
      <div class="inv-group-head">
        <span class="inv-group-title">${esc(name)} <small>(${items.length} مادة)</small></span>
        <button class="inv-toggle" data-action="toggle-cat" data-name="${esc(name)}" type="button">${collapsed ? 'فتح القسم' : 'طي القسم'}</button>
      </div>`;
    if (!collapsed) {
      html += `<div class="table-wrap"><table class="inv-table">
        <thead><tr>
          <th>المادة والوحدة</th><th>الباركود</th><th>سعر الشراء</th>
          <th>المفرد</th><th>الجملة</th><th>المخزون</th><th>إجراءات</th>
        </tr></thead>
        <tbody>${items.length ? items.map(row).join('') : '<tr><td colspan="7" class="empty">لا توجد مواد</td></tr>'}</tbody>
      </table></div>
      <button class="inv-add-row" data-action="add-in-cat" data-name="${esc(name)}" type="button">+ إضافة منتج جديد في قسم (${esc(name)})</button>`;
    }
    html += '</div>';
  }
  $('inv-groups').innerHTML = html || '<div class="card empty">لا توجد أقسام أو مواد</div>';
}

function addCategory() {
  const name = (prompt('اسم القسم الجديد:') || '').trim();
  if (!name) return;
  if (state.categories.includes(name)) return toast('القسم موجود مسبقاً', 'error');
  state.categories.push(name);
  save();
  renderAll();
  toast('تمت إضافة القسم');
}

function renameCategory(oldName) {
  const name = (prompt('الاسم الجديد للقسم:', oldName) || '').trim();
  if (!name || name === oldName) return;
  if (state.categories.includes(name)) return toast('هذا الاسم مستخدم', 'error');
  state.categories = state.categories.map(c => (c === oldName ? name : c));
  state.products.forEach(p => { if (p.category === oldName) p.category = name; });
  save();
  renderAll();
  toast('تم تعديل القسم');
}

function deleteCategory(name) {
  const used = state.products.filter(p => p.category === name).length;
  if (used) return toast(`لا يمكن الحذف: يوجد ${used} مادة في هذا القسم`, 'error');
  if (!confirm(`حذف القسم "${name}"؟`)) return;
  state.categories = state.categories.filter(c => c !== name);
  save();
  renderAll();
  toast('تم حذف القسم');
}

function openProduct(id = null, barcode = '') {
  const p = id ? productById(id) : null;
  $('product-title').textContent = p ? 'تعديل مادة' : 'إضافة مادة جديدة';
  $('prod-id').value = p?.id ?? '';
  $('prod-name').value = p?.name ?? '';
  $('prod-barcode').value = p?.barcode ?? (barcode || String(Date.now()).slice(-7));
  $('prod-category').innerHTML = catOptions(p?.category ?? state.categories[0]);
  $('prod-unit').value = p?.unit ?? 'قطعة';
  $('prod-stock').value = p?.stock ?? 0;
  $('prod-cost').value = p?.cost ?? '';
  $('prod-retail').value = p?.retailPrice ?? '';
  $('prod-wholesale').value = p?.wholesalePrice ?? '';
  $('prod-wunit').value = p?.wholesaleUnit ?? '';
  $('prod-wcost').value = p?.wholesaleCost ?? '';
  $('prod-expiry').value = p?.expiry ?? '';
  $('prod-min').value = p?.minStock ?? '';
  const hist = (p?.costHistory || []).slice().reverse();
  $('prod-cost-history').innerHTML = hist.length
    ? `<b>تاريخ تغيّر سعر الشراء:</b>` + hist.map(h =>
        `<div>${esc(fmtDate(h.at))}: من ${fmt(h.from)} إلى ${fmt(h.to)}</div>`).join('')
    : '';
  openModal('product-modal');
}

function saveProduct(e) {
  e.preventDefault();
  const id = $('prod-id').value;
  const barcode = $('prod-barcode').value.trim();
  if (state.products.some(p => String(p.barcode) === barcode && p.id !== id)) {
    return toast('هذا الباركود مسجل لمادة أخرى', 'error');
  }
  const data = {
    name: $('prod-name').value.trim(),
    barcode,
    category: $('prod-category').value,
    unit: $('prod-unit').value.trim() || 'قطعة',
    stock: Math.max(0, num($('prod-stock').value)),
    cost: num($('prod-cost').value),
    retailPrice: num($('prod-retail').value),
    wholesalePrice: num($('prod-wholesale').value),
    wholesaleCost: num($('prod-wcost').value),
    wholesaleUnit: $('prod-wunit').value.trim(),
    expiry: $('prod-expiry').value || '',
    minStock: num($('prod-min').value),
  };
  const existing = id ? productById(id) : null;
  if (existing && num(existing.cost) !== data.cost) {
    existing.costHistory = [...(existing.costHistory || []), {
      at: new Date().toISOString(),
      from: num(existing.cost),
      to: data.cost,
    }];
  }
  if (existing) Object.assign(existing, data);
  else state.products.push({ id: uid('p'), ...data });
  save();
  closeModal('product-modal');
  renderAll();
  toast('تم حفظ بيانات المادة');
}

function deleteProduct(id) {
  const p = productById(id);
  if (!p) return;
  if (!confirm(`حذف المادة "${p.name}"؟ (الفواتير القديمة تبقى محفوظة)`)) return;
  state.products = state.products.filter(x => x.id !== id);
  logAction('حذف مادة', p.name);
  cart = cart.filter(c => c.productId !== id);
  save();
  renderAll();
  toast('تم حذف المادة');
}

/* ================= المشتريات ================= */
// اقتراحات الشراء: متوسط البيع اليومي من آخر 30 يوماً، والمواد التي ستنفد قريباً
function smartBuySuggestions() {
  const cutoff = Date.now() - 30 * 864e5;
  const sold = {};
  state.invoices.forEach(inv => {
    if (!inv.at || new Date(inv.at).getTime() < cutoff) return;
    inv.items.forEach(i => { sold[i.productId] = (sold[i.productId] || 0) + num(i.qty); });
  });
  return state.products.map(p => {
    const avg = (sold[p.id] || 0) / 30;
    const stock = num(p.stock);
    const daysLeft = avg > 0 ? stock / avg : Infinity;
    const suggest = avg > 0 ? Math.max(0, Math.ceil(avg * 30 - stock)) : 0;
    return { p, avg, stock, daysLeft, suggest };
  })
    .filter(x => x.daysLeft < 14 || (num(x.p.minStock) > 0 && x.stock <= num(x.p.minStock)))
    .sort((x, y) => x.daysLeft - y.daysLeft);
}

function renderSmartBuy() {
  const list = smartBuySuggestions();
  $('smart-buy-list').innerHTML = list.length
    ? list.map(x => `
        <div class="kv">
          <span>${esc(x.p.name)} — ${x.daysLeft === Infinity ? 'بلا مبيعات حديثة' : `يكفي ${Math.floor(x.daysLeft)} يوم`}</span>
          <b>${x.suggest > 0 ? `اشترِ ${x.suggest} ${esc(x.p.unit)}` : 'المخزون كافٍ'}</b>
        </div>`).join('')
    : '<p class="empty">لا توجد مواد قريبة النفاد</p>';
}

function renderPurchases() {
  renderSmartBuy();
  $('purchase-product').innerHTML = productOptions($('purchase-product').value);
  $('purchases-list').innerHTML = state.purchases.length
    ? state.purchases.map(pu => `
        <div class="row-item">
          <div><b>${esc(pu.productName)}</b><small>المورد: ${esc(pu.supplier)} — ${esc(invDateText(pu))}</small></div>
          <div class="good">+${num(pu.qty)} × ${fmt(pu.cost)} = ${fmt(pu.total)}</div>
        </div>`).join('')
    : '<p class="empty">لا توجد مشتريات مسجلة</p>';
}

function savePurchase(e) {
  e.preventDefault();
  const p = productById($('purchase-product').value);
  const qty = num($('purchase-qty').value);
  const cost = num($('purchase-cost').value);
  if (!p || qty <= 0) return toast('اختر المادة وأدخل كمية صحيحة', 'error');
  p.stock = num(p.stock) + qty;
  p.cost = cost;
  state.purchases.unshift({
    id: uid('PUR'),
    at: new Date().toISOString(),
    supplier: $('purchase-supplier').value.trim() || 'غير مسمى',
    productName: p.name,
    qty,
    cost,
    total: qty * cost,
  });
  save();
  e.target.reset();
  renderAll();
  toast('تمت إضافة الكمية للمخزون وتسجيل الشراء');
}

/* ================= المقاولون والتسديدات ================= */
function customerNames() {
  const set = new Set();
  state.invoices.forEach(i => i.customerName && set.add(i.customerName));
  (state.customers || []).forEach(c => c.name && set.add(c.name));
  state.payments.forEach(p => p.customer && set.add(p.customer));
  return [...set].sort((a, b) => a.localeCompare(b, 'ar'));
}

function contractorBalances() {
  const map = {};
  const get = name => (map[name] ??= { name, count: 0, billed: 0, paid: 0, returned: 0 });
  state.invoices.filter(i => i.paymentType === 'credit').forEach(i => {
    const c = get(i.customerName);
    c.count += 1;
    c.billed += num(i.total);
  });
  state.payments.forEach(p => {
    const c = get(p.customer);
    if (p.type === 'return') c.returned += num(p.amount);
    else c.paid += num(p.amount);
  });
  return Object.values(map).map(c => ({ ...c, balance: c.billed - c.paid - c.returned }));
}

// كشف حساب المقاول: الفواتير الآجلة والتسديدات والمرتجعات بالتسلسل مع الرصيد بعد كل حركة
function contractorRows(name) {
  const rows = [];
  state.invoices
    .filter(i => i.paymentType === 'credit' && i.customerName === name)
    .forEach(i => rows.push({ at: i.at || '', date: invDateText(i), ref: i.id, kind: 'فاتورة آجلة', debit: num(i.total), credit: 0 }));
  state.payments
    .filter(p => p.customer === name)
    .forEach(p => rows.push({
      at: p.at || '',
      date: p.at ? fmtDate(p.at) : '',
      ref: p.id,
      kind: p.type === 'return' ? 'مرتجع' : 'تسديد',
      debit: 0,
      credit: num(p.amount),
    }));
  rows.sort((x, y) => (x.at || '').localeCompare(y.at || ''));
  let balance = 0;
  rows.forEach(r => {
    balance += r.debit - r.credit;
    r.balance = balance;
  });
  return rows;
}

function printContractorStatement(name) {
  const rows = contractorRows(name);
  const billed = rows.reduce((s, r) => s + r.debit, 0);
  const settled = rows.reduce((s, r) => s + r.credit, 0);
  const balance = billed - settled;
  const body = rows.map(r => `
    <tr>
      <td>${esc(r.date)}</td><td>${esc(r.kind)}</td><td>${esc(r.ref)}</td>
      <td>${r.debit ? fmt(r.debit) : '—'}</td><td>${r.credit ? fmt(r.credit) : '—'}</td><td>${fmt(r.balance)}</td>
    </tr>`).join('');
  const html = `
    <div class="fr">
      <h1>كشف حساب: ${esc(name)}</h1>
      <p>تاريخ الطباعة: ${new Date().toLocaleDateString('ar-IQ')}</p>
      <div class="sum">
        <div>إجمالي الفواتير الآجلة<br><b>${fmt(billed)}</b></div>
        <div>المسدّد والمرتجعات<br><b>${fmt(settled)}</b></div>
        <div>الرصيد المستحق<br><b>${fmt(balance)}</b></div>
        <div>عدد الحركات<br><b>${rows.length}</b></div>
      </div>
      <h2>الحركات</h2>
      <table>
        <thead><tr><th>التاريخ</th><th>البيان</th><th>المرجع</th><th>مدين (فواتير)</th><th>دائن (تسديد/مرتجع)</th><th>الرصيد</th></tr></thead>
        <tbody>${body || '<tr><td colspan="6">لا توجد حركات لهذا المقاول</td></tr>'}</tbody>
      </table>
    </div>`;
  $('print-area').innerHTML = html;
  const style = document.createElement('style');
  style.textContent = '@page { size: A4 portrait; margin: 8mm; }' + FR_CSS;
  document.head.appendChild(style);
  const cleanup = () => { style.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 50);
}

function renderContractors() {
  const list = contractorBalances().sort((a, b) => b.balance - a.balance);
  $('contractors-list').innerHTML = list.length
    ? list.map(c => `
        <div class="card">
          <h3>${esc(c.name)}</h3>
          <small>عدد الفواتير الآجلة: ${c.count}</small>
          <div class="kv"><span>إجمالي الفواتير</span><b>${fmt(c.billed)}</b></div>
          <div class="kv"><span>المسدّد</span><b class="good">${fmt(c.paid)}</b></div>
          <div class="kv"><span>مرتجعات مخصومة</span><b>${fmt(c.returned)}</b></div>
          <div class="kv big"><span>الرصيد المستحق</span><b class="${c.balance > 0 ? 'warn' : 'good'}">${fmt(c.balance)}</b></div>
          <button class="btn small" data-action="pick-contractor" data-name="${esc(c.name)}">تسديد دفعة</button>
          <button class="btn small" data-action="contractor-statement" data-name="${esc(c.name)}">كشف حساب</button>
        </div>`).join('')
    : '<p class="empty">لا توجد حسابات آجلة</p>';

  $('payments-list').innerHTML = state.payments.length
    ? state.payments.slice(0, 40).map(p => `
        <div class="row-item">
          <div>
            <b>${esc(p.customer)}</b>
            <small>${p.type === 'return' ? 'خصم مرتجع' : 'تسديد نقدي'}${p.note ? ' — ' + esc(p.note) : ''}</small>
          </div>
          <div class="${p.type === 'return' ? 'warn' : 'good'}">${fmt(p.amount)}</div>
          <small>${esc(invDateText(p))}</small>
        </div>`).join('')
    : '<p class="empty">لا توجد حركات مالية</p>';
}

function savePayment(e) {
  e.preventDefault();
  const customer = $('pay-customer').value.trim();
  const amount = num($('pay-amount').value);
  if (!customer || amount <= 0) return toast('أدخل اسم المقاول ومبلغاً صحيحاً', 'error');
  state.payments.unshift({
    id: uid('PAY'),
    at: new Date().toISOString(),
    customer,
    amount,
    type: 'payment',
    note: $('pay-note').value.trim(),
  });
  save();
  e.target.reset();
  renderAll();
  toast('تم تسجيل التسديد');
}

/* ================= المرتجعات ================= */
function suggestReturnAmount() {
  const p = productById($('return-product').value);
  $('return-amount').value = p ? num($('return-qty').value) * num(p.retailPrice) : 0;
}

function renderReturns() {
  $('return-product').innerHTML = productOptions($('return-product').value);
  $('returns-list').innerHTML = state.returns.length
    ? state.returns.map(r => `
        <div class="row-item">
          <div>
            <b>${esc(r.productName)} × ${num(r.qty)}</b>
            <small>${r.customer ? `المقاول: ${esc(r.customer)} — ${fmt(r.amount)}` : 'بدون مقاول'}${r.reason ? ' — ' + esc(r.reason) : ''}</small>
          </div>
          <small>${esc(invDateText(r))}</small>
        </div>`).join('')
    : '<p class="empty">لا توجد مرتجعات</p>';
}

function saveReturn(e) {
  e.preventDefault();
  const p = productById($('return-product').value);
  const qty = num($('return-qty').value);
  const customer = $('return-customer').value.trim();
  const amount = num($('return-amount').value);
  if (!p || qty <= 0) return toast('اختر المادة وأدخل كمية صحيحة', 'error');

  p.stock = num(p.stock) + qty;
  const at = new Date().toISOString();
  state.returns.unshift({
    id: uid('RET'),
    at,
    productName: p.name,
    qty,
    customer,
    amount,
    reason: $('return-reason').value.trim(),
  });
  if (customer && amount > 0) {
    state.payments.unshift({
      id: uid('PAY'),
      at,
      customer,
      amount,
      type: 'return',
      note: `مرتجع: ${p.name} × ${qty}`,
    });
  }
  save();
  e.target.reset();
  renderAll();
  toast('تم تسجيل المرتجع وإضافته للمخزون');
}

/* ================= الفواتير والطباعة ================= */
// فلاتر سجل الفواتير والبحث فيه
const invLog = { filter: 'all', search: '' };
const INV_FILTERS = [
  ['all', 'الكل'],
  ['retail', 'مفرد'],
  ['wholesale', 'جملة'],
  ['credit', 'آجل (ذمم)'],
  ['cash', 'نقدي (كاش)'],
];

function invMatches(inv) {
  const f = invLog.filter;
  if (f === 'retail' && inv.mode === 'wholesale') return false;
  if (f === 'wholesale' && inv.mode !== 'wholesale') return false;
  if (f === 'cash' && inv.paymentType === 'credit') return false;
  if (f === 'credit' && inv.paymentType !== 'credit') return false;
  const q = normName(invLog.search);
  if (!q) return true;
  const text = [inv.id, inv.customerName, inv.phone, ...inv.items.map(i => i.name)].join(' ');
  return normName(text).includes(q);
}

// صافي الربح = المبيعات - التكلفة - الخصم
const invProfit = inv => {
  const sales = inv.items.reduce((s, i) => s + num(i.unitPrice) * num(i.qty), 0);
  const cost = inv.items.reduce((s, i) => s + num(i.cost) * num(i.qty), 0);
  return sales - cost - num(inv.discount);
};

function renderInvoices() {
  $('inv-filters').innerHTML = INV_FILTERS.map(([key, label]) =>
    `<button type="button" class="inv-filter-chip${invLog.filter === key ? ' active' : ''}" data-action="inv-filter" data-filter="${key}">${label}</button>`
  ).join('');

  const list = state.invoices.filter(invMatches).slice().reverse();
  $('inv-count').textContent = `${list.length} فاتورة`;

  $('invoices-list').innerHTML = list.length
    ? list.map(inv => {
        const isWholesale = inv.mode === 'wholesale';
        const isCredit = inv.paymentType === 'credit';
        const profit = invProfit(inv);
        return `
        <div class="inv-log-card">
          <div class="row between">
            <div class="row">
              <span class="inv-id">${esc(inv.id)}</span>
              <b>👤 ${esc(inv.customerName)}</b>
              <span class="inv-tag ${isWholesale ? 'wh' : 'rt'}">${isWholesale ? 'جملة' : 'مفرد'}</span>
              <span class="inv-tag ${isCredit ? 'cr' : 'ca'}">${isCredit ? 'آجل' : 'نقدي'}</span>
            </div>
            <b>${fmt(inv.total)}</b>
          </div>
          <div class="row between">
            <small class="muted">${esc(invDateText(inv))}</small>
            <small class="profit">صافي الربح: ${fmt(profit)}</small>
          </div>
          <div class="inv-items-box">${inv.items.map(i => `${esc(i.name)} (${num(i.qty)} ${esc(i.unit)})`).join(' • ')}</div>
          <div class="row end">
            <button class="btn small" data-action="print-invoice" data-id="${esc(inv.id)}">🖨 طباعة الوصل</button>
            <button class="btn small" data-action="whatsapp-invoice" data-id="${esc(inv.id)}">📱 واتساب</button>
            <button class="btn small danger" data-action="delete-invoice" data-id="${esc(inv.id)}">حذف</button>
          </div>
        </div>`;
      }).join('')
    : '<p class="empty">لا توجد فواتير مطابقة</p>';
  renderAudit();
}

// إرسال تفاصيل الفاتورة عبر واتساب، وإن وُجد رقم العميل يُرسل إليه مباشرة
function whatsappInvoice(id) {
  const inv = state.invoices.find(i => i.id === id);
  if (!inv) return;
  const lines = inv.items.map(i =>
    `- ${i.name} × ${num(i.qty)} = ${fmt(num(i.unitPrice) * num(i.qty))}`);
  const text = [
    'الهاشمي للمواد الإنشائية والكهربائية',
    `فاتورة رقم: ${inv.id}`,
    `التاريخ: ${invDateText(inv)}`,
    `العميل: ${inv.customerName}`,
    ...lines,
    `الإجمالي: ${fmt(inv.total)}`,
    `طريقة الدفع: ${inv.paymentType === 'credit' ? 'آجل' : 'نقدي'}`,
  ].join('\n');
  // رقم عراقي يبدأ بـ 0 يُحوَّل إلى الصيغة الدولية 964
  let phone = String(inv.phone || '').replace(/\D/g, '');
  if (phone.startsWith('0')) phone = '964' + phone.slice(1);
  const base = phone ? `https://wa.me/${phone}` : 'https://wa.me/';
  window.open(`${base}?text=${encodeURIComponent(text)}`, '_blank');
}

// حذف فاتورة مع إعادة كمياتها إلى المخزون
function deleteInvoice(id) {
  const inv = state.invoices.find(i => i.id === id);
  if (!inv) return;
  if (!window.confirm(`حذف الفاتورة ${id}؟ ستعود كمياتها إلى المخزون.`)) return;
  inv.items.forEach(i => {
    const p = productById(i.productId);
    if (p) p.stock = num(p.stock) + num(i.qty);
  });
  state.invoices = state.invoices.filter(x => x.id !== id);
  logAction('حذف فاتورة', id);
  save();
  renderAll();
  toast('تم حذف الفاتورة وإعادة الكميات للمخزون');
}

function printInvoice(inv) {
  // إذا وُجد قالب وصل نطبع عليه، وإلا نطبع الفاتورة العادية
  if (printReceipt(inv)) return;
  toast('لا يوجد قالب وصل محفوظ، تمت الطباعة بالنموذج العادي. ارفع القالب من الإعدادات', 'info');
  const subtotal = inv.items.reduce((s, i) => s + num(i.unitPrice) * num(i.qty), 0);
  const rows = inv.items.map((i, n) => `
    <tr>
      <td>${n + 1}</td>
      <td>${esc(i.name)}</td>
      <td>${num(i.qty)} ${esc(i.unit)}</td>
      <td>${fmt(i.unitPrice)}</td>
      <td>${fmt(num(i.unitPrice) * num(i.qty))}</td>
    </tr>`).join('');
  $('print-area').innerHTML = `
    <div class="inv">
      <h2>الهاشمي للمواد الإنشائية والكهربائية</h2>
      <p>فاتورة رقم: ${esc(inv.id)} — ${esc(invDateText(inv))}</p>
      <p>العميل: ${esc(inv.customerName)} — ${inv.paymentType === 'credit' ? 'آجل' : 'نقدي'} — ${inv.mode === 'wholesale' ? 'جملة' : 'مفرد'}</p>
      <table>
        <thead><tr><th>#</th><th>المادة</th><th>الكمية</th><th>السعر</th><th>المجموع</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="inv-totals">
        <p>المجموع الفرعي: ${fmt(subtotal)}</p>
        <p>الخصم: ${fmt(inv.discount)}</p>
        <p>أجور النقل: ${fmt(inv.delivery)}</p>
        <p><b>الإجمالي: ${fmt(inv.total)}</b></p>
      </div>
    </div>`;
  window.print();
}

/* ================= التقارير ================= */
function inRange(item) {
  const from = $('rep-from').value;
  const to = $('rep-to').value;
  if (!from && !to) return true;
  if (!item.at) return false;
  const day = localDay(item.at);
  return (!from || day >= from) && (!to || day <= to);
}

let repPreset = 'all';
function setRepPreset(p) {
  repPreset = p;
  const now = new Date();
  const today = dayKey(now);
  let from = '';
  let to = '';
  if (p === 'day') { from = today; to = today; }
  else if (p === 'week') {
    const s = new Date(now);
    s.setDate(now.getDate() - 6);
    from = dayKey(s);
    to = today;
  } else if (p === 'month') { from = today.slice(0, 8) + '01'; to = today; }
  if (p !== 'custom') {
    $('rep-from').value = from;
    $('rep-to').value = to;
  }
  renderReports();
}

function renderReports() {
  document.querySelectorAll('#rep-presets [data-preset]').forEach(b =>
    b.classList.toggle('active', b.dataset.preset === repPreset));
  const invoices = state.invoices.filter(inRange);
  const sales = invoices.reduce((s, i) => s + num(i.total), 0);
  const profit = invoices.reduce((s, i) => s + num(i.profit), 0);
  const stock = state.products.reduce((s, p) => s + num(p.stock) * num(p.cost), 0);
  const outstanding = contractorBalances().reduce((s, c) => s + c.balance, 0);
  const collected = state.payments
    .filter(p => p.type === 'payment' && inRange(p))
    .reduce((s, p) => s + num(p.amount), 0);

  $('rep-sales').textContent = fmt(sales);
  $('rep-profit').textContent = fmt(profit);
  $('rep-count').textContent = invoices.length;

  const byMode = (mode, key) => invoices
    .filter(i => (i.mode || 'retail') === mode)
    .reduce((s, i) => s + num(i[key]), 0);
  $('rep-sales-r').textContent = fmt(byMode('retail', 'total'));
  $('rep-profit-r').textContent = fmt(byMode('retail', 'profit'));
  $('rep-sales-w').textContent = fmt(byMode('wholesale', 'total'));
  $('rep-profit-w').textContent = fmt(byMode('wholesale', 'profit'));
  $('rep-stock').textContent = fmt(stock);
  $('rep-outstanding').textContent = fmt(outstanding);
  $('rep-collected').textContent = fmt(collected);
  renderRankings(invoices);
  renderCloseDay();
}

/* ===== إغلاق اليوم ===== */
const dayKey = iso => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function renderCloseDay() {
  if (!$('close-day').value) $('close-day').value = dayKey(new Date());
  const day = $('close-day').value;
  const same = iso => !!iso && dayKey(iso) === day;
  const inv = state.invoices.filter(i => same(i.at));
  const sumOf = list => list.reduce((s, i) => s + num(i.total), 0);
  const retail = inv.filter(i => (i.mode || 'retail') === 'retail');
  const wholesale = inv.filter(i => i.mode === 'wholesale');
  const cashSales = sumOf(inv.filter(i => i.paymentType !== 'credit'));
  const creditSales = sumOf(inv.filter(i => i.paymentType === 'credit'));
  const collected = state.payments
    .filter(p => p.type === 'payment' && same(p.at))
    .reduce((s, p) => s + num(p.amount), 0);
  const returns = state.returns.filter(r => same(r.at)).reduce((s, r) => s + num(r.amount), 0);
  const expected = cashSales + collected - returns;

  $('close-day-stats').innerHTML = [
    ['فواتير اليوم', inv.length],
    ['مبيعات المفرد', fmt(sumOf(retail))],
    ['مبيعات الجملة', fmt(sumOf(wholesale))],
    ['نقدي', fmt(cashSales)],
    ['آجل (ذمم)', fmt(creditSales)],
    ['تسديدات مستلمة', fmt(collected)],
    ['مرتجعات', fmt(returns)],
    ['الصندوق المتوقع', fmt(expected)],
  ].map(([label, value]) => `<div class="card stat"><small>${label}</small><b>${value}</b></div>`).join('');

  const actualRaw = $('close-actual').value;
  if (actualRaw === '') {
    $('close-diff').textContent = 'أدخل الصندوق الفعلي لمعرفة الفرق.';
    return;
  }
  const diff = num(actualRaw) - expected;
  $('close-diff').innerHTML = diff === 0
    ? '<span class="good">الصندوق مطابق تماماً.</span>'
    : diff > 0
      ? `<span class="good">زيادة في الصندوق: ${fmt(diff)}</span>`
      : `<span class="bad">عجز في الصندوق: ${fmt(-diff)}</span>`;
}

/* ===== أداء المواد والأقسام في التقارير ===== */
let repMetric = 'profit';
const REP_METRICS = [
  ['profit', 'صافي الأرباح'],
  ['sales', 'إجمالي البيع'],
  ['qty', 'الكمية المباعة'],
  ['margin', 'هامش الربح (%)'],
  ['stock', 'قيمة المخزون'],
];
const REP_COLORS = ['#f97316', '#0ea5e9', '#22c55e', '#a855f7', '#eab308', '#ef4444', '#14b8a6', '#64748b'];

// يجمع أرقام كل مادة من الفواتير داخل الفترة، ويضيف المواد التي لم تُبع بقيمة صفرية
function repProductStats(invoices) {
  const rows = new Map();
  const ensure = (key, name, category) => {
    if (!rows.has(key)) rows.set(key, { key, name, category, sales: 0, qty: 0, profit: 0, stock: 0 });
    return rows.get(key);
  };
  state.products.forEach(p => {
    const r = ensure(p.id, p.name, p.category || 'غير مصنف');
    r.stock = num(p.stock) * num(p.cost);
  });
  invoices.forEach(inv => inv.items.forEach(i => {
    const p = productById(i.productId);
    const r = p
      ? ensure(p.id, p.name, p.category || 'غير مصنف')
      : ensure('x:' + i.name, i.name, 'غير مصنف');
    const qty = num(i.qty);
    const price = num(i.unitPrice);
    r.sales += price * qty;
    r.qty += qty;
    r.profit += (price - num(i.cost)) * qty;
  }));
  return [...rows.values()];
}

const metricValue = (r, m) =>
  m === 'profit' ? r.profit
  : m === 'sales' ? r.sales
  : m === 'qty' ? r.qty
  : m === 'margin' ? (r.sales ? (r.profit / r.sales) * 100 : 0)
  : r.stock;

const fmtMetric = (v, m) =>
  m === 'qty' ? String(num(v))
  : m === 'margin' ? `${num(v).toFixed(1)}%`
  : fmt(v);

let repMode = 'all';
const REP_MODES = [['all', 'الكل'], ['retail', 'مفرد'], ['wholesale', 'جملة']];

function renderRankings(invoices) {
  $('rep-mode-chips').innerHTML = REP_MODES.map(([key, label]) =>
    `<button type="button" class="inv-filter-chip${repMode === key ? ' active' : ''}" data-rmode="${key}">${label}</button>`
  ).join('');
  $('rep-metric-chips').innerHTML = REP_METRICS.map(([key, label]) =>
    `<button type="button" class="inv-filter-chip${repMetric === key ? ' active' : ''}" data-metric="${key}">${label}</button>`
  ).join('');

  const isAll = repMode === 'all';
  const modes = isAll ? ['retail', 'wholesale'] : [repMode];
  const scopedFor = m => invoices.filter(inv => (inv.mode || 'retail') === m);
  const scopedAll = isAll ? invoices : scopedFor(repMode);

  // قيم كل مادة لكل نوع بيع (مفرد/جملة) داخل الفترة
  const per = new Map();
  const totals = {};
  modes.forEach(m => {
    const list = repProductStats(scopedFor(m));
    totals[m] = list.reduce((s, r) => s + Math.max(0, metricValue(r, repMetric)), 0);
    list.forEach(r => {
      const e = per.get(r.key) || { name: r.name, category: r.category, vals: {} };
      e.vals[m] = metricValue(r, repMetric);
      per.set(r.key, e);
    });
  });

  const rows = [...per.values()].sort((a, b) =>
    Math.max(0, ...Object.values(b.vals)) - Math.max(0, ...Object.values(a.vals)));
  const top = Math.max(0, ...rows.flatMap(r => Object.values(r.vals)));
  const showShare = repMetric !== 'margin';

  const legend = isAll
    ? `<div class="rep-mode-legend"><span><i class="rep-dot retail"></i>مفرد</span><span><i class="rep-dot wholesale"></i>جملة</span></div>`
    : '';

  $('rep-bars').innerHTML = top > 0
    ? legend + rows.map(r => `
        <div class="rep-bar-row">
          <div class="rep-bar-head"><span><b>${esc(r.name)}</b> <small class="muted">${esc(r.category)}</small></span></div>
          ${modes.map(m => {
            const v = r.vals[m] || 0;
            const width = top > 0 ? Math.max(0, v) / top * 100 : 0;
            const share = showShare && totals[m] > 0 ? ` · ${(Math.max(0, v) / totals[m] * 100).toFixed(1)}%` : '';
            return `
            <div class="rep-bar-head sub"><span class="rep-mode-tag ${m}">${m === 'retail' ? 'مفرد' : 'جملة'}</span><span>${fmtMetric(v, repMetric)}${share}</span></div>
            <div class="rep-bar-track"><div class="rep-bar-fill ${isAll ? m : ''}" style="width:${width.toFixed(1)}%"></div></div>`;
          }).join('')}
        </div>`).join('')
    : '<p class="empty">لا توجد بيانات لهذه الفترة</p>';

  renderCategories(repProductStats(scopedAll));
}

function renderCategories(stats) {
  const cats = new Map();
  stats.forEach(r => {
    const c = cats.get(r.category) || { name: r.category, sales: 0, profit: 0 };
    c.sales += r.sales;
    c.profit += r.profit;
    cats.set(r.category, c);
  });
  const list = [...cats.values()].filter(c => c.sales > 0 || c.profit !== 0).sort((a, b) => b.sales - a.sales);
  const total = list.reduce((s, c) => s + Math.max(0, c.sales), 0);

  if (!total) {
    $('rep-donut').style.background = '#e5e7eb';
    $('rep-cat-legend').innerHTML = '<p class="empty">لا توجد مبيعات لهذه الفترة</p>';
    return;
  }

  let acc = 0;
  const stops = list.map((c, i) => {
    const from = acc;
    acc += Math.max(0, c.sales) / total * 100;
    return `${REP_COLORS[i % REP_COLORS.length]} ${from.toFixed(2)}% ${acc.toFixed(2)}%`;
  });
  $('rep-donut').style.background = `conic-gradient(${stops.join(', ')})`;

  $('rep-cat-legend').innerHTML = list.map((c, i) => `
    <div class="rep-legend-row">
      <span class="rep-dot" style="background:${REP_COLORS[i % REP_COLORS.length]}"></span>
      <div>
        <b>${esc(c.name)}</b> <small class="muted">${(Math.max(0, c.sales) / total * 100).toFixed(1)}%</small>
        <div class="muted">المبيعات ${fmt(c.sales)} · الأرباح <span class="profit">${fmt(c.profit)}</span></div>
      </div>
    </div>`).join('');
}

/* ================= تقرير الطباعة (A4 على عدة صفحات) ================= */
const FR_CSS = `
  #print-area .fr { color:#000; font-size:11px; }
  #print-area .fr h1 { font-size:18px; margin:0 0 2px; }
  #print-area .fr h2 { font-size:14px; margin:14px 0 6px; }
  #print-area .fr table { width:100%; border-collapse:collapse; }
  #print-area .fr th, #print-area .fr td { border:1px solid #999; padding:3px 4px; text-align:center; }
  #print-area .fr th { background:#e5e7eb; }
  #print-area .fr thead { display:table-header-group; }
  #print-area .fr tr { break-inside:avoid; page-break-inside:avoid; }
  #print-area .fr tbody tr:nth-child(even) td { background:#f8fafc; }
  #print-area .fr td.name { text-align:right; }
  #print-area .fr tfoot td { font-weight:700; background:#e5e7eb; }
  #print-area .fr .sum { display:grid; grid-template-columns:repeat(4,1fr); gap:6px; }
  #print-area .fr .sum div { border:1px solid #999; border-radius:4px; padding:5px; }
  #print-area .fr * { -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  #print-area .fr-bar { break-inside:avoid; page-break-inside:avoid; margin-bottom:6px; }
  #print-area .fr-bar-line { display:flex; align-items:center; gap:6px; font-size:10px; margin-top:2px; }
  #print-area .fr-tag { width:40px; text-align:center; border-radius:4px; padding:1px 3px; background:#e5e7eb; }
  #print-area .fr-track { flex:1; height:8px; background:#eee; border-radius:4px; overflow:hidden; }
  #print-area .fr-fill { height:100%; }
  #print-area .fr-fill.retail { background:#0ea5e9; }
  #print-area .fr-fill.wholesale { background:#16a34a; }
  #print-area .fr-fill.all { background:#f97316; }
  #print-area .fr-cat { display:flex; gap:20px; align-items:center; break-inside:avoid; }
  #print-area .fr-donut { position:relative; width:150px; height:150px; border-radius:50%; flex:0 0 150px; }
  #print-area .fr-donut::after { content:''; position:absolute; inset:28%; background:#fff; border-radius:50%; }
  #print-area .fr-legend { font-size:11px; display:grid; gap:6px; }
  #print-area .fr-dot { display:inline-block; width:10px; height:10px; border-radius:2px; margin-left:6px; }
`;

function fullReportHtml() {
  const invoices = state.invoices.filter(inRange);
  const rows = new Map();
  const ensure = (key, name, category) => {
    if (!rows.has(key)) rows.set(key, { name, category, r: { qty: 0, sales: 0, profit: 0 }, w: { qty: 0, sales: 0, profit: 0 } });
    return rows.get(key);
  };
  state.products.forEach(p => ensure(p.id, p.name, p.category || 'غير مصنف'));
  ['retail', 'wholesale'].forEach(mode => {
    const scoped = invoices.filter(inv => (inv.mode || 'retail') === mode);
    repProductStats(scoped).forEach(s => {
      const p = productById(s.key);
      const e = ensure(s.key, s.name, s.category);
      e[mode === 'retail' ? 'r' : 'w'] = { qty: s.qty, sales: s.sales, profit: s.profit };
      if (!p) e.name = s.name;
    });
  });

  const list = [...rows.entries()].map(([key, e]) => {
    const p = productById(key);
    return {
      ...e,
      stockQty: p ? num(p.stock) : 0,
      sales: e.r.sales + e.w.sales,
      profit: e.r.profit + e.w.profit,
    };
  }).sort((a, b) => b.profit - a.profit);

  const sumOf = (fn) => list.reduce((s, x) => s + fn(x), 0);
  const totals = {
    rq: sumOf(x => x.r.qty), rs: sumOf(x => x.r.sales), rp: sumOf(x => x.r.profit),
    wq: sumOf(x => x.w.qty), ws: sumOf(x => x.w.sales), wp: sumOf(x => x.w.profit),
    sales: sumOf(x => x.sales), profit: sumOf(x => x.profit),
    stock: state.products.reduce((s, p) => s + num(p.stock) * num(p.cost), 0),
  };

  const cats = new Map();
  list.forEach(x => {
    const c = cats.get(x.category) || { sales: 0, profit: 0 };
    c.sales += x.sales; c.profit += x.profit;
    cats.set(x.category, c);
  });
  const catRows = [...cats.entries()].sort((a, b) => b[1].sales - a[1].sales)
    .map(([name, c]) => `<tr><td class="name">${esc(name)}</td><td>${fmt(c.sales)}</td><td>${fmt(c.profit)}</td>
      <td>${totals.sales ? (c.sales / totals.sales * 100).toFixed(1) : '0.0'}%</td></tr>`).join('');

  // أشرطة أداء المواد بنفس اختيار الشاشة (المعيار ونوع البيع)
  const isStock = repMetric === 'stock';
  const modes = isStock ? ['all'] : repMode === 'all' ? ['retail', 'wholesale'] : [repMode];
  const perMode = new Map();
  modes.forEach(m => {
    const scope = m === 'all' ? invoices : invoices.filter(inv => (inv.mode || 'retail') === m);
    repProductStats(scope).forEach(r => {
      const e = perMode.get(r.key) || { name: r.name, vals: {} };
      e.vals[m] = metricValue(r, repMetric);
      perMode.set(r.key, e);
    });
  });
  const barRows = [...perMode.values()].sort((x, y) =>
    Math.max(0, ...Object.values(y.vals)) - Math.max(0, ...Object.values(x.vals)));
  const barTop = Math.max(0, ...barRows.flatMap(r => Object.values(r.vals)));
  const modeLabel = { retail: 'مفرد', wholesale: 'جملة', all: 'الكل' };
  const barsHtml = barTop > 0
    ? barRows.map(r => `
        <div class="fr-bar"><b>${esc(r.name)}</b>
          ${modes.map(m => {
            const v = r.vals[m] || 0;
            return `<div class="fr-bar-line"><span class="fr-tag">${modeLabel[m]}</span>
              <div class="fr-track"><div class="fr-fill ${m}" style="width:${(Math.max(0, v) / barTop * 100).toFixed(1)}%"></div></div>
              <span>${fmtMetric(v, repMetric)}</span></div>`;
          }).join('')}
        </div>`).join('')
    : '<p>لا توجد بيانات لهذه الفترة</p>';

  // المخطط الدائري للأقسام
  const catList = [...cats.entries()].sort((x, y) => y[1].sales - x[1].sales);
  const catTotal = catList.reduce((s, [, c]) => s + Math.max(0, c.sales), 0);
  let acc = 0;
  const donutStops = catTotal > 0
    ? catList.map(([, c], i) => {
        const from = acc;
        acc += Math.max(0, c.sales) / catTotal * 100;
        return `${REP_COLORS[i % REP_COLORS.length]} ${from.toFixed(2)}% ${acc.toFixed(2)}%`;
      }).join(', ')
    : '#e5e7eb 0% 100%';
  const catLegend = catList.map(([name, c], i) => `
    <div><span class="fr-dot" style="background:${REP_COLORS[i % REP_COLORS.length]}"></span><b>${esc(name)}</b>
      — ${catTotal ? (Math.max(0, c.sales) / catTotal * 100).toFixed(1) : '0.0'}%
      · المبيعات ${fmt(c.sales)} · الأرباح ${fmt(c.profit)}</div>`).join('');

  const from = $('rep-from').value;
  const to = $('rep-to').value;
  const period = from || to ? `من ${from || '…'} إلى ${to || '…'}` : 'كل الفترات';

  const body = list.map(x => `
    <tr>
      <td class="name">${esc(x.name)}</td><td>${esc(x.category)}</td>
      <td>${num(x.r.qty)}</td><td>${fmt(x.r.sales)}</td><td>${fmt(x.r.profit)}</td>
      <td>${num(x.w.qty)}</td><td>${fmt(x.w.sales)}</td><td>${fmt(x.w.profit)}</td>
      <td>${fmt(x.sales)}</td><td>${fmt(x.profit)}</td><td>${x.stockQty}</td>
    </tr>`).join('');

  const html = `
    <div class="fr">
      <h1>الهاشمي للمواد الإنشائية والكهربائية — تقرير المبيعات والأرباح</h1>
      <p>الفترة: ${esc(period)} — تاريخ الطباعة: ${new Date().toLocaleDateString('ar-IQ')}</p>
      <div class="sum">
        <div>إجمالي المبيعات<br><b>${fmt(totals.sales)}</b></div>
        <div>صافي الأرباح<br><b>${fmt(totals.profit)}</b></div>
        <div>عدد الفواتير<br><b>${invoices.length}</b></div>
        <div>قيمة المخزون الحالية<br><b>${fmt(totals.stock)}</b></div>
        <div>مبيعات المفرد<br><b>${fmt(totals.rs)}</b></div>
        <div>أرباح المفرد<br><b>${fmt(totals.rp)}</b></div>
        <div>مبيعات الجملة<br><b>${fmt(totals.ws)}</b></div>
        <div>أرباح الجملة<br><b>${fmt(totals.wp)}</b></div>
      </div>
      <h2>تفاصيل المواد (مرتبة حسب صافي الربح)</h2>
      <table>
        <thead>
          <tr><th rowspan="2">المادة</th><th rowspan="2">القسم</th>
            <th colspan="3">مفرد</th><th colspan="3">جملة</th>
            <th colspan="2">المجموع</th><th rowspan="2">المخزون (قطعة)</th></tr>
          <tr><th>كمية</th><th>مبيع</th><th>ربح</th><th>كمية</th><th>مبيع</th><th>ربح</th><th>مبيع</th><th>ربح</th></tr>
        </thead>
        <tbody>${body || '<tr><td colspan="11">لا توجد مواد</td></tr>'}</tbody>
        <tfoot>
          <tr><td class="name" colspan="2">الإجمالي</td>
            <td>${totals.rq}</td><td>${fmt(totals.rs)}</td><td>${fmt(totals.rp)}</td>
            <td>${totals.wq}</td><td>${fmt(totals.ws)}</td><td>${fmt(totals.wp)}</td>
            <td>${fmt(totals.sales)}</td><td>${fmt(totals.profit)}</td><td></td></tr>
        </tfoot>
      </table>
      <h2>الأقسام</h2>
      <table>
        <thead><tr><th>القسم</th><th>المبيعات</th><th>الأرباح</th><th>نسبة المبيعات</th></tr></thead>
        <tbody>${catRows || '<tr><td colspan="4">لا توجد بيانات</td></tr>'}</tbody>
      </table>
      <h2>أداء المواد — ${esc((REP_METRICS.find(m => m[0] === repMetric) || [])[1] || '')}${repMode === 'all' ? ' (مفرد وجملة)' : repMode === 'retail' ? ' (مفرد)' : ' (جملة)'}</h2>
      ${barsHtml}
      <h2>توزيع المبيعات والأرباح حسب الأقسام</h2>
      <div class="fr-cat">
        <div class="fr-donut" style="background:conic-gradient(${donutStops})"></div>
        <div class="fr-legend">${catLegend || '<div>لا توجد مبيعات لهذه الفترة</div>'}</div>
      </div>
    </div>`;
  return html;
}

// تصدير Excel للتقرير نفسه (يُحفظ في المجلد المختار إن وُجد)
function exportFullReportExcel() {
  const wrap = document.createElement('div');
  wrap.innerHTML = fullReportHtml();
  downloadXls('تقرير-المبيعات.xls', wrap.querySelector('.fr').innerHTML, 'تقرير المبيعات والأرباح');
}

// PDF: يفتح نافذة الطباعة، ويختار المستخدم منها "حفظ كـ PDF"
function exportFullReportPdf() {
  toast('اختر "حفظ كـ PDF" من نافذة الطباعة', 'info');
  printFullReport('portrait');
}

function printFullReport(orient) {
  $('print-area').innerHTML = fullReportHtml();
  const style = document.createElement('style');
  style.textContent = `@page { size: A4 ${orient}; margin: 8mm; }` + FR_CSS;
  document.head.appendChild(style);
  const cleanup = () => { style.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 50);
}

/* ================= قالب الوصل ================= */
// مواقع الحقول نسب مئوية من أبعاد الصورة: x من العرض، y من الارتفاع
const RC_TEXT_FIELDS = [
  { key: 'receiptNo', label: 'رقم الوصل', sample: 'R-0001' },
  { key: 'day', label: 'اليوم', sample: '28' },
  { key: 'month', label: 'الشهر', sample: '11' },
  { key: 'year', label: 'السنة', sample: '2026' },
  { key: 'buyer', label: 'اسم المشتري', sample: 'زبون تجريبي' },
  { key: 'address', label: 'العنوان', sample: 'بغداد' },
  { key: 'phone', label: 'رقم الهاتف', sample: '07700000000' },
  { key: 'tickRetail', label: '✔ مفرد', sample: '✔' },
  { key: 'tickWholesale', label: '✔ جملة', sample: '✔' },
  { key: 'tickCash', label: '✔ نقد', sample: '✔' },
  { key: 'tickCredit', label: '✔ آجل', sample: '✔' },
  { key: 'total', label: 'المجموع الكلي', sample: '10,000' },
  { key: 'discount', label: 'الخصم', sample: '0' },
  { key: 'paid', label: 'المبلغ المدفوع', sample: '10,000' },
  { key: 'remaining', label: 'المبلغ المتبقي', sample: '0' },
];
const RC_ROW_COLS = [
  { key: 'idx', label: 'ت', sample: '1' },
  { key: 'name', label: 'المادة', sample: 'مادة تجريبية' },
  { key: 'details', label: 'التفاصيل', sample: 'قطعة' },
  { key: 'qty', label: 'الكمية', sample: '2' },
  { key: 'price', label: 'سعر الوحدة', sample: '1,000' },
  { key: 'sum', label: 'المبلغ الكلي', sample: '2,000' },
];
// قيم أولية تقريبية لنموذج الهاشمي، ويمكن تعديلها بالسحب
const RC_DEFAULT = {
  image: null,
  fontSize: 1.8, // حجم الخط كنسبة من عرض الوصل
  rowH: 2.1, // ارتفاع الصف كنسبة من ارتفاع الصورة
  v2: true,
  pos: {
    receiptNo: { x: 5, y: 11.7 },
    day: { x: 79, y: 11.7 },
    month: { x: 73.5, y: 11.7 },
    year: { x: 67, y: 11.7 },
    buyer: { x: 5, y: 15.4 },
    address: { x: 5, y: 18.5 },
    phone: { x: 50, y: 18.5 },
    tickRetail: { x: 48, y: 11.7 },
    tickWholesale: { x: 52, y: 11.7 },
    tickCash: { x: 87, y: 74.8 },
    tickCredit: { x: 87, y: 79.9 },
    total: { x: 3, y: 70.1 },
    discount: { x: 3, y: 73.8 },
    paid: { x: 3, y: 77.2 },
    remaining: { x: 3, y: 80.5 },
    itemsY: 25.8,
    itemsBottom: 64,
    cols: {
      idx: { x: 94 },
      name: { x: 69.5 },
      details: { x: 48 },
      qty: { x: 39.5 },
      price: { x: 25 },
      sum: { x: 3 },
    },
  },
};

// القوالب القديمة تُحفظ صورتها فقط، وتُستبدل مواقعها بالمواقع الجديدة
function mergeReceipt(r) {
  const base = clone(RC_DEFAULT);
  if (!r) return base;
  const src = r.v2 ? r : { image: r.image };
  const sp = src.pos || {};
  const pos = base.pos;
  for (const f of RC_TEXT_FIELDS) {
    if (sp[f.key]) pos[f.key] = { x: sp[f.key].x, y: sp[f.key].y };
  }
  if (typeof sp.itemsY === 'number') pos.itemsY = sp.itemsY;
  if (typeof sp.itemsBottom === 'number') pos.itemsBottom = sp.itemsBottom;
  for (const c of RC_ROW_COLS) {
    if (sp.cols?.[c.key]) pos.cols[c.key] = { x: sp.cols[c.key].x };
  }
  return {
    ...base,
    image: src.image ?? null,
    fontSize: src.fontSize ?? base.fontSize,
    rowH: src.rowH ?? base.rowH,
    pos,
  };
}

let rcDraft = mergeReceipt(state.receipt);
let rcDrag = null;
let rcZoom = 1;
const RC_NUM = n => num(n).toLocaleString('en-US');
const clampPct = v => Math.min(100, Math.max(0, v));
const round1 = v => Math.round(v * 10) / 10;

// تصغير الصورة وحفظها بصيغة JPEG حتى لا تثقل التخزين
async function imageToDataUrl(file, maxW = 1200) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, maxW / img.width);
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// كل عمود يبدأ عند علامته وينتهي عند بداية العمود التالي، كخلايا الإكسل
function colRanges(cols) {
  const list = Object.entries(cols)
    .map(([k, v]) => ({ k, x: v.x }))
    .sort((p, q) => p.x - q.x);
  const out = {};
  list.forEach((c, i) => {
    out[c.k] = { l: c.x, r: i + 1 < list.length ? list[i + 1].x : 100 };
  });
  return out;
}

function addRcMarker(ed, label, x, y, key) {
  const m = document.createElement('div');
  m.className = 'rc-marker' + (key.startsWith('col:') || key === 'bottom' ? ' col' : '');
  m.dataset.key = key;
  m.textContent = label;
  m.style.left = x + '%';
  m.style.top = y + '%';
  ed.appendChild(m);
}

// يحدّث حقول الإعدادات، ويرسم الحقول فوق صورة المحرر إن كان مفتوحاً
function renderReceiptEditor() {
  $('rc-font').value = rcDraft.fontSize;
  $('rc-rowh').value = rcDraft.rowH;
  $('rc-status').textContent = state.receipt?.image
    ? '✓ القالب مفعّل للطباعة. يمكنك تعديل الأماكن بفتح المحرر'
    : 'لم ترفع قالباً بعد. ارفع صورة الوصل ثم حدد الأماكن';
  $('rc-open').disabled = !rcDraft.image;
  $('rc-test').disabled = !rcDraft.image;

  const ed = $('rc-editor');
  ed.querySelectorAll('.rc-marker, .rc-ghost, .rc-vline').forEach(n => n.remove());
  if (!rcDraft.image) return;
  $('rc-bg').src = rcDraft.image;
  ed.style.width = (rcZoom * 100) + '%';

  const p = rcDraft.pos;
  RC_TEXT_FIELDS.forEach(f => addRcMarker(ed, f.label, p[f.key].x, p[f.key].y, f.key));
  RC_ROW_COLS.forEach(c => addRcMarker(ed, c.label, p.cols[c.key].x, p.itemsY, 'col:' + c.key));
  addRcMarker(ed, 'نهاية الجدول', 1, p.itemsBottom, 'bottom');

  // خطوط الأعمدة لتوضيح حدود كل خلية
  const R = colRanges(p.cols);
  RC_ROW_COLS.forEach(c => {
    const v = document.createElement('div');
    v.className = 'rc-vline';
    v.style.left = R[c.key].l + '%';
    v.style.top = p.itemsY + '%';
    v.style.height = (p.itemsBottom - p.itemsY) + '%';
    ed.appendChild(v);
  });

  // ثلاثة صفوف تجريبية توضح مكان المنتجات داخل خلاياها
  for (let row = 0; row < 3; row++) {
    const top = p.itemsY + row * rcDraft.rowH;
    RC_ROW_COLS.forEach(c => {
      const g = document.createElement('div');
      g.className = 'rc-ghost';
      g.textContent = c.sample;
      g.style.left = R[c.key].l + '%';
      g.style.width = (R[c.key].r - R[c.key].l) + '%';
      g.style.top = top + '%';
      ed.appendChild(g);
    });
  }
}

function setRcPos(key, x, y) {
  const p = rcDraft.pos;
  if (key.startsWith('col:')) {
    p.cols[key.slice(4)].x = round1(x);
    p.itemsY = round1(y);
  } else if (key === 'bottom') {
    p.itemsBottom = round1(y);
  } else {
    p[key] = { x: round1(x), y: round1(y) };
  }
}

function bindReceiptEditor() {
  const ed = $('rc-editor');
  ed.addEventListener('pointerdown', e => {
    const m = e.target.closest('.rc-marker');
    if (!m) return;
    rcDrag = { key: m.dataset.key, el: m };
    m.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  ed.addEventListener('pointermove', e => {
    if (!rcDrag) return;
    const r = ed.getBoundingClientRect();
    rcDrag.x = clampPct((e.clientX - r.left) / r.width * 100);
    rcDrag.y = clampPct((e.clientY - r.top) / r.height * 100);
    rcDrag.el.style.left = rcDrag.x + '%';
    rcDrag.el.style.top = rcDrag.y + '%';
  });
  const end = () => {
    if (!rcDrag) return;
    if (rcDrag.x !== undefined) setRcPos(rcDrag.key, rcDrag.x, rcDrag.y);
    rcDrag = null;
    renderReceiptEditor();
  };
  ed.addEventListener('pointerup', end);
  ed.addEventListener('pointercancel', end);
}

function readRcInputs() {
  rcDraft.fontSize = num($('rc-font').value) || 1.8;
  rcDraft.rowH = num($('rc-rowh').value) || 2.1;
}

function openRcEditor() {
  if (!rcDraft.image) return toast('ارفع صورة الوصل أولاً', 'error');
  rcZoom = 1;
  renderReceiptEditor();
  openModal('rc-modal');
}

async function onReceiptFile(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    rcDraft.image = await imageToDataUrl(file);
    // نحفظ الصورة فوراً حتى تُستعمل في الطباعة حتى لو أُغلقت النافذة قبل حفظ الأماكن
    state.receipt = clone(rcDraft);
    save();
    renderReceiptEditor();
    openRcEditor();
    toast('اسحب كل حقل إلى مكانه ثم اضغط حفظ الأماكن');
  } catch {
    toast('تعذر قراءة الصورة', 'error');
  }
}

function saveReceipt() {
  readRcInputs();
  rcDraft.v2 = true;
  state.receipt = clone(rcDraft);
  save();
  renderReceiptEditor();
  toast('تم حفظ قالب الوصل');
}

function clearReceipt() {
  if (!confirm('حذف قالب الوصل؟ ستعود الطباعة إلى الفاتورة العادية.')) return;
  rcDraft = mergeReceipt(null);
  state.receipt = null;
  save();
  renderReceiptEditor();
  toast('تم حذف القالب');
}

function sampleInvoice() {
  return {
    id: 'R-0000',
    at: new Date().toISOString(),
    customerName: 'زبون تجريبي',
    phone: '07700000000',
    address: 'بغداد',
    paymentType: 'cash',
    mode: 'wholesale',
    items: [
      { name: 'مادة تجريبية', qty: 2, unit: 'قطعة', unitPrice: 1000 },
      { name: 'مادة تجريبية ثانية', qty: 1, unit: 'كيس', unitPrice: 8000 },
    ],
    subtotal: 10000,
    discount: 0,
    delivery: 0,
    total: 10000,
    profit: 0,
  };
}

function testReceipt() {
  if (!rcDraft.image) return toast('ارفع صورة الوصل أولاً', 'error');
  readRcInputs();
  printReceipt(sampleInvoice(), rcDraft);
}

// يملأ الوصل ببيانات الفاتورة، ويكرر الصفحة إذا تجاوزت المواد سعة الجدول
function buildReceiptPages(inv, tpl, ratio) {
  const p = tpl.pos;
  const c = p.cols;
  const R = colRanges(p.cols);
  const at = (x, y, text) => `<div class="rc-field" style="left:${x}%;top:${y}%">${esc(text)}</div>`;
  const put = (key, text) => at(p[key].x, p[key].y, text);
  const tick = (cond, key) => (cond ? put(key, '✔') : '');

  const d = inv.at ? new Date(inv.at) : new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = String(d.getFullYear());
  const isWholesale = (inv.mode || 'retail') === 'wholesale';
  const isCash = inv.paymentType !== 'credit';

  const subtotal = inv.items.reduce((s, i) => s + num(i.unitPrice) * num(i.qty), 0);
  const discount = num(inv.discount);
  const net = Math.max(0, subtotal - discount + num(inv.delivery));
  const paid = isCash ? net : 0;
  const remaining = net - paid;

  const header =
    put('receiptNo', inv.id) +
    put('day', dd) + put('month', mm) + put('year', yy) +
    put('buyer', inv.customerName) +
    put('address', inv.address || '') +
    put('phone', inv.phone || '') +
    tick(!isWholesale, 'tickRetail') +
    tick(isWholesale, 'tickWholesale') +
    tick(isCash, 'tickCash') +
    tick(!isCash, 'tickCredit');

  const cap = Math.max(1, Math.floor((p.itemsBottom - p.itemsY) / tpl.rowH) + 1);
  const pageCount = Math.max(1, Math.ceil(inv.items.length / cap));
  let html = '';
  for (let pg = 0; pg < pageCount; pg++) {
    const slice = inv.items.slice(pg * cap, (pg + 1) * cap);
    const cell = (key, top, text) =>
      `<div class="rc-cell" style="left:${R[key].l}%;width:${R[key].r - R[key].l}%;top:${top}%;height:${tpl.rowH}%"><span>${esc(text)}</span></div>`;
    const rows = slice.map((it, i) => {
      const top = p.itemsY + i * tpl.rowH;
      return cell('idx', top, pg * cap + i + 1)
        + cell('name', top, it.name)
        + cell('details', top, it.unit || '')
        + cell('qty', top, num(it.qty))
        + cell('price', top, RC_NUM(it.unitPrice))
        + cell('sum', top, RC_NUM(num(it.unitPrice) * num(it.qty)));
    }).join('');
    const last = pg === pageCount - 1;
    const totals = last
      ? put('total', RC_NUM(subtotal)) +
        put('discount', RC_NUM(discount)) +
        put('paid', RC_NUM(paid)) +
        put('remaining', RC_NUM(remaining))
      : '';
    html += `<div class="rc-print" style="--fs:${tpl.fontSize}cqw;--ratio:${ratio};--pw:calc(284mm * ${ratio})"><img src="${tpl.image}" alt="">${header}${rows}${totals}</div>`;
  }
  return html;
}

// ينتظر تحميل الصورة قبل الطباعة، حتى لا تتجمع الحقول في أعلى الصفحة
// يصغّر خط كل خلية حتى يدخل النص داخل عرضها، كما يفعل الإكسل
function fitCells(tpl) {
  const pa = $('print-area');
  const prev = pa.getAttribute('style');
  Object.assign(pa.style, { display: 'block', position: 'absolute', left: '-10000px', top: '0', width: '900px', visibility: 'hidden' });
  const min = tpl.fontSize * 0.5;
  pa.querySelectorAll('.rc-cell span').forEach(span => {
    const cell = span.parentElement;
    let size = tpl.fontSize;
    span.style.fontSize = size + 'cqw';
    while (span.getBoundingClientRect().width > cell.getBoundingClientRect().width - 4 && size > min) {
      size = Math.round((size - 0.1) * 10) / 10;
      span.style.fontSize = size + 'cqw';
    }
  });
  if (prev) pa.setAttribute('style', prev);
  else pa.removeAttribute('style');
}

function printReceipt(inv, tpl = state.receipt) {
  if (!tpl?.image) return false;
  const im = new Image();
  const go = () => {
    const ratio = im.naturalWidth && im.naturalHeight
      ? `${im.naturalWidth} / ${im.naturalHeight}`
      : '1 / 1.414';
    $('print-area').innerHTML = buildReceiptPages(inv, tpl, ratio);
    fitCells(tpl);
    const imgs = [...$('print-area').querySelectorAll('img')];
    Promise.all(imgs.map(i => i.decode().catch(() => {}))).then(() => window.print());
  };
  im.onload = go;
  im.onerror = go;
  im.src = tpl.image;
  return true;
}

// يكبّر أو يصغّر حول نقطة معينة (منتصف الإصبعين) ويُبقي النقطة تحت الإصبع في مكانها
function setRcZoom(z, mx, my) {
  const ed = $('rc-editor');
  const sc = ed.parentElement;
  const nz = Math.min(4, Math.max(0.5, z));
  const sr = sc.getBoundingClientRect();
  if (mx === undefined) {
    mx = sr.left + sc.clientWidth / 2;
    my = sr.top + sc.clientHeight / 2;
  }
  const r0 = ed.getBoundingClientRect();
  const fx = r0.width ? (mx - r0.left) / r0.width : 0.5;
  const fy = r0.height ? (my - r0.top) / r0.height : 0.5;
  if (nz !== rcZoom) {
    rcZoom = nz;
    renderReceiptEditor();
  }
  const r1 = ed.getBoundingClientRect();
  sc.scrollLeft += r1.left - (mx - fx * r1.width);
  sc.scrollTop += r1.top - (my - fy * r1.height);
}

// إصبع واحد يحرك الصورة، وإصبعان يكبّران ويحركان معاً حسب منتصفهما
function bindRcPinch() {
  const sc = $('rc-editor').parentElement;
  const pts = new Map();
  let startDist = 1;
  let startZoom = 1;
  const dist = () => {
    const [p, q] = [...pts.values()];
    return Math.hypot(p.x - q.x, p.y - q.y) || 1;
  };
  const mid = () => {
    const [p, q] = [...pts.values()];
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  };
  sc.addEventListener('pointerdown', e => {
    if (e.target.closest('.rc-marker')) return;
    sc.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      startDist = dist();
      startZoom = rcZoom;
    }
  });
  sc.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) {
      sc.scrollLeft -= e.clientX - prev.x;
      sc.scrollTop -= e.clientY - prev.y;
    } else if (pts.size === 2) {
      const m = mid();
      setRcZoom(startZoom * dist() / startDist, m.x, m.y);
    }
  });
  const up = e => pts.delete(e.pointerId);
  sc.addEventListener('pointerup', up);
  sc.addEventListener('pointercancel', up);
}

function initReceiptUI() {
  $('rc-file').addEventListener('change', onReceiptFile);
  $('rc-open').addEventListener('click', openRcEditor);
  $('rc-save').addEventListener('click', saveReceipt);
  $('rc-clear').addEventListener('click', clearReceipt);
  $('rc-test').addEventListener('click', testReceipt);
  $('rc-zoom-in').addEventListener('click', () => setRcZoom(rcZoom + 0.25));
  $('rc-zoom-out').addEventListener('click', () => setRcZoom(rcZoom - 0.25));
  bindRcPinch();
  $('rc-cancel').addEventListener('click', () => {
    rcDraft.pos = mergeReceipt(state.receipt).pos;
    closeModal('rc-modal');
    renderReceiptEditor();
  });
  $('rc-done').addEventListener('click', () => {
    saveReceipt();
    closeModal('rc-modal');
  });
  bindReceiptEditor();
}

/* ================= الإعدادات والنسخ الاحتياطي ================= */
async function showStorage() {
  if (!navigator.storage?.estimate) return;
  const { usage = 0, quota = 0 } = await navigator.storage.estimate();
  $('storage-info').textContent =
    `المستخدم: ${(usage / 1048576).toFixed(2)} MB من ${(quota / 1048576).toFixed(0)} MB`;
}

const LAST_BACKUP_KEY = 'alhashimi_last_backup';

// النسخة الاحتياطية تُحفظ في المجلد المختار إن وُجد، وإلا تُنزَّل
function exportBackup() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  saveFile(`alhashimi-backup-${localDay(new Date().toISOString())}.json`, blob);
  localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString());
  renderBackupStatus();
}

// نسخة كاملة: ملفات التطبيق + كل البيانات (العملاء، الفواتير، المشتريات، المستخدمون ورموزهم، السجل) في ملف ZIP واحد
const APP_FILES = ['index.html', 'app.js', 'app.css', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon.svg'];
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// ZIP بدون ضغط (store) — يعمل في كل المتصفحات بدون مكتبات خارجية
function makeZip(files) {
  const parts = [], central = [], enc = new TextEncoder();
  let offset = 0;
  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data), size = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true);
    lh.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(lh.buffer), nameBytes, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true);
    ch.setUint16(28, nameBytes.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), nameBytes);
    offset += 30 + nameBytes.length + size;
  }
  const cenSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

async function exportFullBackup() {
  try {
    const enc = new TextEncoder();
    const files = [];
    for (const name of APP_FILES) {
      const res = await fetch(name, { cache: 'no-cache' });
      if (!res.ok) throw new Error('تعذر قراءة الملف: ' + name);
      files.push({ name: 'app/' + name, data: new Uint8Array(await res.arrayBuffer()) });
    }
    files.push({ name: 'data/alhashimi-data.json', data: enc.encode(JSON.stringify(state, null, 2)) });
    files.push({ name: 'README.txt', data: enc.encode(
      'نسخة كاملة لتطبيق الهاشمي.\n' +
      'مجلد app: ملفات التطبيق. ضعها على استضافة لتشغيل نفس الإصدار.\n' +
      'ملف data/alhashimi-data.json: كل البيانات. لاستعادتها افتحه ثم استخدم "استيراد نسخة" من الإعدادات.\n' +
      'تحذير: الملف يحتوي رموز المستخدمين بنص عادي، احفظه في مكان آمن.\n') });
    const day = localDay(new Date().toISOString());
    await saveFile(`alhashimi-full-${day}.zip`, makeZip(files));
    localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString());
    renderBackupStatus();
    toast('تم إنشاء النسخة الكاملة');
  } catch (err) {
    toast('فشلت النسخة الكاملة: ' + err.message, 'error');
  }
}

function renderBackupStatus() {
  const el = $('backup-status');
  if (!el) return;
  const last = localStorage.getItem(LAST_BACKUP_KEY);
  el.textContent = last ? `آخر نسخة احتياطية: ${fmtDate(last)}` : 'لم تُنشأ نسخة احتياطية بعد';
}

// نسخة يومية: عند فتح التطبيق، إن مر يوم على آخر نسخة تُحفظ تلقائياً إذا كان المجلد مسموحاً (كمبيوتر)، وإلا يظهر تنبيه (هاتف)
function weeklyBackupCheck() {
  if (!state.products.length && !state.invoices.length) return;
  const last = localStorage.getItem(LAST_BACKUP_KEY);
  const age = last ? Date.now() - new Date(last).getTime() : Infinity;
  if (age < 864e5) return;
  exportDirIfAllowed().then(dir => {
    if (dir) exportBackup();
    else toast('حان موعد النسخة اليومية — اضغط "تصدير نسخة احتياطية" من الإعدادات', 'info');
  });
}

// قراءة ملف من داخل ZIP (يدعم النسخ المضغوطة وغير المضغوطة)
async function readZipEntry(buf, wanted) {
  const dv = new DataView(buf), bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= 0 && i >= buf.byteLength - 22 - 65557; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ليس ملف ZIP صالحاً');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP تالف');
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name !== wanted) continue;
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const raw = bytes.subarray(start, start + csize);
    if (method === 0) return new TextDecoder().decode(raw);
    if (method === 8 && 'DecompressionStream' in window) {
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return await new Response(stream).text();
    }
    throw new Error('طريقة ضغط غير مدعومة');
  }
  throw new Error('ملف البيانات غير موجود داخل ZIP');
}

async function importBackup(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const isZip = file.name.toLowerCase().endsWith('.zip');
    const text = isZip
      ? await readZipEntry(await file.arrayBuffer(), 'data/alhashimi-data.json')
      : await file.text();
    const data = JSON.parse(text);
    if (!Array.isArray(data.products)) throw new Error('invalid');
    if (!confirm('سيتم استبدال البيانات الحالية بمحتوى النسخة. هل تتابع؟')) return;
    state = normalize(data);
    cart = [];
    save();
    renderAll();
    toast('تم استيراد النسخة الاحتياطية');
  } catch {
    toast('ملف النسخة غير صالح', 'error');
  }
}

function resetData() {
  if (!confirm('سيتم حذف كل البيانات الحالية واستعادة المواد الافتراضية. هل أنت متأكد؟')) return;
  state = clone(DEFAULT_DATA);
  cart = [];
  save();
  renderAll();
  toast('تمت إعادة الضبط');
}

/* ================= العرض العام ================= */
function renderDatalist() {
  $('all-phones').innerHTML = [...new Set(state.invoices.map(i => i.phone).filter(Boolean))].map(p => `<option value="${esc(p)}"></option>`).join('');
  $('all-customers').innerHTML = customerNames().map(n => `<option value="${esc(n)}"></option>`).join('');
}

function renderAll() {
  renderDatalist();
  renderPOS();
  renderCart();
  renderInventory();
  renderPurchases();
  renderContractors();
  renderReturns();
  renderInvoices();
  renderReports();
}

/* ================= الأحداث ================= */
document.addEventListener('click', e => {
  const closeBtn = e.target.closest('[data-close]');
  if (closeBtn) return closeModal(closeBtn.dataset.close);

  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, id, name, delta } = el.dataset;
  switch (action) {
    case 'add-cart': return addToCart(id);
    case 'qty': return changeQty(id, num(delta));
    case 'edit-product': return openProduct(id);
    case 'print-label': return openLabelsDialog(id);
    case 'delete-product': return deleteProduct(id);
    case 'toggle-cat':
      invCollapsed.has(name) ? invCollapsed.delete(name) : invCollapsed.add(name);
      return renderInventory();
    case 'add-in-cat':
      openProduct();
      $('prod-category').value = name;
      return;
    case 'rename-cat': return renameCategory(name);
    case 'delete-cat': return deleteCategory(name);
    case 'inv-filter':
      invLog.filter = el.dataset.filter;
      return renderInvoices();
    case 'delete-invoice': return deleteInvoice(id);
    case 'delete-user': return deleteUser(id);
    case 'whatsapp-invoice': return whatsappInvoice(id);
    case 'print-invoice': {
      const inv = state.invoices.find(i => i.id === id);
      if (inv) printInvoice(inv);
      return;
    }
    case 'contractor-statement': return printContractorStatement(name);
    case 'pick-contractor':
      $('pay-customer').value = name;
      $('pay-amount').focus();
      return;
  }
});

// ترتيب الصفحات كما في الشريط العلوي، والتنقل بالسحب الأفقي بينها
const PAGE_KEYS = ['retail', 'wholesale', 'inventory', 'purchases', 'contractors', 'returns', 'invoices', 'reports', 'settings'];
const SWIPE_IGNORE = 'input, select, textarea, .table-wrap, .rc-scroll, .suggest, .tabs';

function goPage(dir) {
  if (document.querySelector('.modal:not(.hidden)')) return;
  const cur = currentTab === 'pos' ? saleMode : currentTab;
  const next = PAGE_KEYS[PAGE_KEYS.indexOf(cur) + dir];
  if (!next) return;
  if (next === 'retail' || next === 'wholesale') openSalesMode(next);
  else showTab(next);
  window.scrollTo({ top: 0 });
}

// إذا حُرّك شريط الصفحات بالإصبع لا يُعتبر ذلك نقراً على زر
function guardTabDrag() {
  const tabs = document.querySelector('.tabs');
  let sx = 0;
  let dragged = false;
  tabs.addEventListener('touchstart', e => {
    sx = e.touches[0].clientX;
    dragged = false;
  }, { passive: true });
  tabs.addEventListener('touchmove', e => {
    if (Math.abs(e.touches[0].clientX - sx) > 8) dragged = true;
  }, { passive: true });
  tabs.addEventListener('click', e => {
    if (!dragged) return;
    dragged = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);
}

const currentPageKey = () => (currentTab === 'pos' ? saleMode : currentTab);
const canGo = dir => {
  const j = PAGE_KEYS.indexOf(currentPageKey()) + dir;
  return j >= 0 && j < PAGE_KEYS.length;
};

let sw = null;
function bindSwipe() {
  const main = document.querySelector('main');
  // dir = +1 للصفحة التالية (على اليسار في الشريط): تتحرك الصفحة الحالية نحو اليمين مع الإصبع، وتدخل الجديدة من اليسار
  const slideOut = dir => {
    const w = window.innerWidth;
    main.style.transition = 'transform .22s ease';
    main.style.transform = `translateX(${dir * w}px)`;
    setTimeout(() => {
      goPage(dir);
      main.style.transition = 'none';
      main.style.transform = `translateX(${-dir * w}px)`;
      void main.offsetWidth;
      main.style.transition = 'transform .25s ease';
      main.style.transform = 'translateX(0)';
    }, 220);
  };
  const snapBack = () => {
    main.style.transition = 'transform .25s ease';
    main.style.transform = 'translateX(0)';
  };

  main.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest(SWIPE_IGNORE) || document.querySelector('.modal:not(.hidden)')) {
      sw = null;
      return;
    }
    const t = e.touches[0];
    sw = { x: t.clientX, y: t.clientY, lock: null, dx: 0, time: Date.now() };
  }, { passive: true });

  main.addEventListener('touchmove', e => {
    if (!sw) return;
    const t = e.touches[0];
    const dx = t.clientX - sw.x;
    const dy = t.clientY - sw.y;
    if (!sw.lock) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      // نحدد الاتجاه من أول حركة: أفقي نحرّك الصفحة، عمودي نترك التمرير الطبيعي
      sw.lock = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
    }
    if (sw.lock !== 'h') return;
    sw.dx = dx;
    // مقاومة عند محاولة السحب نحو صفحة غير موجودة
    const shown = canGo(dx > 0 ? 1 : -1) ? dx : dx * 0.3;
    main.style.transition = 'none';
    main.style.transform = `translateX(${shown}px)`;
  }, { passive: true });

  const end = () => {
    if (!sw) return;
    const s = sw;
    sw = null;
    if (s.lock !== 'h') return;
    const dx = s.dx;
    const dir = dx > 0 ? 1 : -1; // السحب لليمين: الصفحة التالية (على اليسار)، لليسار: السابقة
    const fast = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, Date.now() - s.time) > 0.4;
    if (canGo(dir) && (Math.abs(dx) > window.innerWidth * 0.25 || fast)) slideOut(dir);
    else snapBack();
  };
  main.addEventListener('touchend', end, { passive: true });
  main.addEventListener('touchcancel', () => { sw = null; snapBack(); }, { passive: true });
}

function bindEvents() {
  document.querySelectorAll('.tab-btn[data-tab]').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
  document.querySelectorAll('.mode-main').forEach(b => b.addEventListener('click', () => openSalesMode(b.dataset.mode)));

  $('mode-retail').addEventListener('click', () => setMode('retail'));
  $('mode-wholesale').addEventListener('click', () => setMode('wholesale'));
  $('pos-search').addEventListener('input', renderPOS);
  $('pos-cat').addEventListener('change', renderPOS);
  $('pos-barcode').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      posScan(e.target.value);
      e.target.value = '';
    }
  });
  ['discount', 'delivery'].forEach(id => $(id).addEventListener('input', updateTotals));
  $('clear-cart').addEventListener('click', () => { cart = []; renderPOS(); renderCart(); });
  $('checkout').addEventListener('click', () => checkout(false));
  $('checkout-print').addEventListener('click', () => checkout(true));

  $('open-barcode-btn').addEventListener('click', () => openBarcodeModal('pos'));
  $('pos-toggle-camera').addEventListener('click', () => {
    if (stream) stopCamera();
    else { camMode = 'pos'; startCamera(); }
  });
  $('pos-close-camera').addEventListener('click', closePosCamera);
  $('prod-scan-btn').addEventListener('click', () => openBarcodeModal('product'));
  $('prod-barcode').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('prod-name').focus(); }
  });
  $('choose-camera').addEventListener('click', () => {
    camMode = 'modal';
    $('camera-box').classList.remove('hidden');
    startCamera();
  });
  $('choose-usb').addEventListener('click', () => {
    stopCamera();
    $('camera-box').classList.add('hidden');
    $('manual-barcode').focus();
    toast('وضع الماسح USB: امسح الرمز الآن', 'info');
  });
  $('toggle-camera').addEventListener('click', () => {
    if (stream) {
      stopCamera();
      $('toggle-camera').textContent = 'تشغيل';
      setScanStatus('الكاميرا متوقفة');
    } else {
      startCamera();
    }
  });
  $('manual-confirm').addEventListener('click', () => handleBarcode($('manual-barcode').value));
  $('manual-barcode').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); handleBarcode(e.target.value); }
  });

  $('add-product-btn').addEventListener('click', () => openProduct());
  $('toggle-cats-btn').addEventListener('click', () => $('cats-panel').classList.toggle('hidden'));
  $('exp-xls-btn').addEventListener('click', exportInventoryExcel);
  $('exp-pdf-btn').addEventListener('click', exportInventoryPdf);
  $('purchase-btn').addEventListener('click', exportPurchaseList);
  $('labels-btn').addEventListener('click', () => openLabelsDialog());
  $('lbl-size').addEventListener('change', () => $('lbl-custom').classList.toggle('hidden', $('lbl-size').value !== 'custom'));
  $('lbl-print-btn').addEventListener('click', printProductLabels);
  $('lbl-cancel-btn').addEventListener('click', () => closeModal('labels-modal'));
  $('pick-dir-btn').addEventListener('click', pickExportFolder);
  $('login-btn').addEventListener('click', doLogin);
  $('login-pin').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
  $('add-user-btn').addEventListener('click', addUser);
  $('grant-dir-btn').addEventListener('click', grantExportDir);
  $('inv-log-search').addEventListener('input', e => {
    invLog.search = e.target.value;
    renderInvoices();
  });
  $('customer').addEventListener('input', () => { applyCustomerLookup(); renderCustomerSuggest(); });
  $('customer').addEventListener('focus', renderCustomerSuggest);
  $('customer').addEventListener('blur', () => setTimeout(() => $('cust-suggest').classList.add('hidden'), 150));
  $('cust-suggest').addEventListener('mousedown', e => {
    const b = e.target.closest('button[data-name]');
    if (!b) return;
    e.preventDefault();
    pickCustomer(b.dataset.name);
  });
  $('customer-phone').addEventListener('input', applyCustomerLookup);
  bindSwipe();
  guardTabDrag();
  ['inv-search', 'inv-cat', 'inv-status'].forEach(id => $(id).addEventListener('input', renderInventory));
  $('add-cat-btn').addEventListener('click', addCategory);
  $('product-form').addEventListener('submit', saveProduct);

  $('purchase-form').addEventListener('submit', savePurchase);
  $('payment-form').addEventListener('submit', savePayment);
  $('return-form').addEventListener('submit', saveReturn);
  ['return-product', 'return-qty'].forEach(id => {
    $(id).addEventListener('input', suggestReturnAmount);
    $(id).addEventListener('change', suggestReturnAmount);
  });

  ['rep-from', 'rep-to'].forEach(id => $(id).addEventListener('change', () => {
    repPreset = 'custom';
    renderReports();
  }));
  $('rep-presets').addEventListener('click', e => {
    const b = e.target.closest('[data-preset]');
    if (b) setRepPreset(b.dataset.preset);
  });
  $('rep-metric-chips').addEventListener('click', e => {
    const b = e.target.closest('[data-metric]');
    if (!b) return;
    repMetric = b.dataset.metric;
    renderReports();
  });
  $('rep-print-portrait').addEventListener('click', () => printFullReport('portrait'));
  $('rep-print-landscape').addEventListener('click', () => printFullReport('landscape'));
  $('rep-pdf-btn').addEventListener('click', exportFullReportPdf);
  $('rep-xls-btn').addEventListener('click', exportFullReportExcel);
  $('close-day').addEventListener('change', renderCloseDay);
  $('close-actual').addEventListener('input', renderCloseDay);
  $('rep-mode-chips').addEventListener('click', e => {
    const b = e.target.closest('[data-rmode]');
    if (!b) return;
    repMode = b.dataset.rmode;
    renderReports();
  });


  $('export-btn').addEventListener('click', exportBackup);
  $('full-backup-btn').addEventListener('click', exportFullBackup);
  $('import-input').addEventListener('change', importBackup);
  $('reset-btn').addEventListener('click', resetData);

  // تثبيت التطبيق
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    $('install-btn').classList.remove('hidden');
  });
  $('install-btn').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $('install-btn').classList.add('hidden');
  });
  window.addEventListener('appinstalled', () => $('install-btn').classList.add('hidden'));
}

/* ================= المستخدمون وسجل العمليات ================= */
let currentUser = null;

function logAction(action, detail) {
  state.log = [{ at: new Date().toISOString(), user: currentUser?.name || 'غير مسجل', action, detail }, ...(state.log || [])].slice(0, 300);
}

function showLogin() {
  if (!state.users.length) return;
  $('login-user').innerHTML = state.users.map(u => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
  $('login-pin').value = '';
  $('login-error').textContent = '';
  openModal('login-modal');
  $('login-pin').focus();
}

function doLogin() {
  const user = state.users.find(u => u.id === $('login-user').value);
  if (!user || user.pin !== $('login-pin').value.trim()) {
    $('login-error').textContent = 'الرمز غير صحيح';
    return;
  }
  currentUser = user;
  closeModal('login-modal');
  toast(`مرحباً ${user.name}`);
}

function addUser() {
  const name = $('user-name').value.trim();
  const pin = $('user-pin').value.trim();
  if (!name) return toast('أدخل اسم المستخدم', 'error');
  if (pin.length < 4 || !/^\d+$/.test(pin)) return toast('الرمز يجب أن يكون 4 أرقام على الأقل', 'error');
  state.users.push({ id: uid('U'), name, pin });
  save();
  $('user-name').value = '';
  $('user-pin').value = '';
  renderUsers();
  toast('تمت إضافة المستخدم');
}

function deleteUser(id) {
  if (!confirm('حذف هذا المستخدم؟')) return;
  state.users = state.users.filter(u => u.id !== id);
  if (currentUser?.id === id) currentUser = null;
  save();
  renderUsers();
}

function renderUsers() {
  $('users-list').innerHTML = state.users.length
    ? state.users.map(u => `
        <div class="kv"><span>${esc(u.name)}</span>
          <button class="btn small danger" data-action="delete-user" data-id="${esc(u.id)}">حذف</button></div>`).join('')
    : '<p class="empty">لا يوجد مستخدمون — البيع مفتوح بدون تسجيل دخول</p>';
}

function renderAudit() {
  $('audit-list').innerHTML = (state.log || []).slice(0, 30).map(l => `
    <div class="kv"><span>${esc(fmtDate(l.at))} — ${esc(l.user)}</span><b>${esc(l.action)}: ${esc(l.detail)}</b></div>`).join('')
    || '<p class="empty">لا توجد عمليات مسجلة</p>';
}

/* ================= التشغيل ================= */
bindEvents();
updateModeUI();
$('update-btn').addEventListener('click', applyUpdate);
initReceiptUI();
showTab('pos');
showLogin();
setTimeout(checkStockAlerts, 800);
setTimeout(weeklyBackupCheck, 1500);

if (navigator.storage?.persist) {
  navigator.storage.persist().then(ok => {
    $('persist-info').textContent = ok
      ? 'التخزين محمي من الحذف التلقائي من المتصفح.'
      : 'قد يحذف المتصفح البيانات عند نقص المساحة — صدّر نسخة احتياطية بانتظام.';
  });
}

/* ================= التحديثات ================= */
let waitingReg = null;
let updateRequested = false;

function showUpdateBanner(reg) {
  waitingReg = reg;
  $('update-banner').classList.remove('hidden');
}

function applyUpdate() {
  if (!waitingReg?.waiting) return;
  updateRequested = true;
  waitingReg.waiting.postMessage({ type: 'SKIP_WAITING' });
}

if ('serviceWorker' in navigator) {
  // نعيد تحميل الصفحة فقط عندما يضغط المستخدم على "تحديث الآن"
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updateRequested) window.location.reload();
  });

  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
      if (reg.waiting && navigator.serviceWorker.controller) showUpdateBanner(reg);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(reg);
        });
      });
      // فحص التحديثات كل ساعة أثناء فتح التطبيق
      setInterval(() => reg.update(), 60 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update();
      });
    } catch (err) {
      console.error('SW failed', err);
    }
  });
}

