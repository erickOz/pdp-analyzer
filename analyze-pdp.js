const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

// ─── CONFIG ───────────────────────────────────────────────────────────────────
const PDP_URL = process.argv[2];
if (!PDP_URL) {
  console.error('❌ Debes pasar la URL como argumento:\n   node analyze-pdp.js https://tienda.com/producto');
  process.exit(1);
}
const OUTPUT_DIR = `./pdp-report-${Date.now()}`;
const PROFILE_DIR = '/tmp/playwright-pdp-profile';
// ──────────────────────────────────────────────────────────────────────────────

async function clearOverlays(page) {
  await page.evaluate(() => {
    // HubSpot overlays
    const ids = [
      'hs-interactives-modal-overlay',
      'hs-web-interactives-top-anchor',
      'hs-overlay-offset-iframe',
      'hubspot-messages-iframe-container',
    ];
    ids.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
    // Cualquier elemento con clase o id de HubSpot
    document.querySelectorAll('[id*="hs-"], [class*="hs-interactives"]').forEach(el => el.remove());
    // Overlays genéricos con position fixed y z-index muy alto
    document.querySelectorAll('*').forEach(el => {
      const style = window.getComputedStyle(el);
      const zIndex = parseInt(style.zIndex);
      if (
        style.position === 'fixed' &&
        zIndex > 9000 &&
        el.tagName !== 'SCRIPT' &&
        !el.closest('header') &&
        !el.closest('nav')
      ) {
        el.remove();
      }
    });
  });
  await page.waitForTimeout(400);
}

async function analyzePDP(url) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  console.log(`\n🔍 Analizando: ${url}\n`);

  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
    viewport: { width: 1440, height: 900 },
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    locale: 'es-PE',
    geolocation: { latitude: -12.0464, longitude: -77.0428 },
    permissions: ['geolocation'],
    extraHTTPHeaders: {
      'Accept-Language': 'es-PE,es;q=0.9,en;q=0.8',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    },
  });

  const page = await context.newPage();

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    window.chrome = { runtime: {} };
  });

  // ── CARGA DE PÁGINA ──────────────────────────────────────────────────────────
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  } catch (e) {
    console.log('⚠️  domcontentloaded timeout, intentando con load...');
    await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  }
  await page.waitForTimeout(5000);

  // ── 1. MODAL DE UBICACIÓN (antes de cerrar nada) ─────────────────────────────
  await screenshot(page, '01-location-modal');
  console.log('✅ 1. Modal de ubicación capturado');

  // Cierra todos los modales visibles
  const closeSelectors = [
    '[aria-label="Close"]',
    '[aria-label="Cerrar"]',
    '#hs-eu-confirmation-button',
    '.modal-close',
    '.dialog-close',
    'button[class*="close"]',
    'button[class*="dismiss"]',
    'button[class*="cerrar"]',
    '.popup-close',
    '[data-dismiss="modal"]',
  ];
  for (const sel of closeSelectors) {
    const btn = page.locator(sel).first();
    if (await btn.isVisible().catch(() => false)) {
      await btn.click().catch(() => {});
      await page.waitForTimeout(600);
      console.log(`   → Modal cerrado con: ${sel}`);
    }
  }

  // Elimina overlays que bloquean interacciones (HubSpot y genéricos)
  await clearOverlays(page);
  console.log('   → Overlays eliminados del DOM');

  // ── 2. ABOVE THE FOLD ────────────────────────────────────────────────────────
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await screenshot(page, '02-above-the-fold');
  console.log('✅ 2. Above the fold capturado');

  // ── 3. HOVER SOBRE CTA PRINCIPAL ─────────────────────────────────────────────
  const ctaSelectors = [
    'button[class*="add-to-cart"]',
    'button[class*="addtocart"]',
    'button[class*="add_to_cart"]',
    'button[id*="add-to-cart"]',
    '[data-action="add-to-cart"]',
    'button[class*="tocart"]',
    'button[class*="buy"]',
    'button[class*="cart"]',
    'button[class*="comprar"]',
    'button[class*="agregar"]',
    '.pdp-cta',
    'form[action*="cart"] button[type="submit"]',
    '.product-form button[type="submit"]',
    '[data-testid*="add-to-cart"]',
  ];

  let ctaFound = false;
  for (const sel of ctaSelectors) {
    const cta = page.locator(sel).first();
    if (await cta.isVisible().catch(() => false)) {
      await cta.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await cta.hover({ force: true }); // force ignora elementos encima
      await page.waitForTimeout(600);
      await screenshot(page, '03-cta-hover');
      console.log(`✅ 3. Hover en CTA capturado (${sel})`);
      ctaFound = true;
      break;
    }
  }
  if (!ctaFound) {
    await screenshot(page, '03-cta-not-found');
    console.log('⚠️  3. CTA no encontrado con selectores predefinidos');
  }

  // ── 4. SCROLL 25% ────────────────────────────────────────────────────────────
  await scrollTo(page, 0.25);
  await clearOverlays(page);
  await screenshot(page, '04-scroll-25pct');
  console.log('✅ 4. Scroll 25% capturado');

  // ── 5. SCROLL 50% (sticky bar) ───────────────────────────────────────────────
  await scrollTo(page, 0.5);
  await page.waitForTimeout(1000);
  await clearOverlays(page);
  await screenshot(page, '05-scroll-50pct-sticky');
  console.log('✅ 5. Scroll 50% / sticky bar capturado');

  // ── 6. SCROLL 75% ────────────────────────────────────────────────────────────
  await scrollTo(page, 0.75);
  await clearOverlays(page);
  await screenshot(page, '06-scroll-75pct');
  console.log('✅ 6. Scroll 75% capturado');

  // ── 7. BOTTOM ────────────────────────────────────────────────────────────────
  await scrollTo(page, 1);
  await page.waitForTimeout(1000);
  await clearOverlays(page);
  await screenshot(page, '07-bottom');
  console.log('✅ 7. Bottom de página capturado');

  // ── 8. ACORDEONES Y PESTAÑAS ─────────────────────────────────────────────────
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);

  const accordionSelectors = [
    '[class*="accordion"] button',
    '[class*="accordion"] summary',
    'details summary',
    '[role="tab"]',
    '[class*="tab"] button',
    '[class*="collapse"] button',
    '[class*="expand"] button',
    '[class*="toggle"] button',
  ];

  let accordionCount = 0;
  for (const sel of accordionSelectors) {
    const items = page.locator(sel);
    const count = await items.count();
    for (let i = 0; i < Math.min(count, 4); i++) {
      const item = items.nth(i);
      if (await item.isVisible().catch(() => false)) {
        await item.scrollIntoViewIfNeeded();
        await item.click({ force: true }).catch(() => {});
        await page.waitForTimeout(700);
        await screenshot(page, `08-accordion-${accordionCount + 1}`);
        accordionCount++;
      }
    }
    if (accordionCount > 0) break;
  }
  console.log(`✅ 8. Acordeones/pestañas: ${accordionCount} capturados`);

  // ── 9. FULL PAGE ─────────────────────────────────────────────────────────────
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await page.screenshot({
    path: path.join(OUTPUT_DIR, '09-full-page.png'),
    fullPage: true,
  });
  console.log('✅ 9. Full page screenshot capturado');

  // ── 10. DOM RENDERIZADO ──────────────────────────────────────────────────────
  const renderedDOM = await page.evaluate(() => {
    const container =
      document.querySelector('main') ||
      document.querySelector('[class*="pdp"]') ||
      document.querySelector('[class*="product-detail"]') ||
      document.querySelector('[class*="product_detail"]') ||
      document.querySelector('article') ||
      document.body;
    return container.innerHTML;
  });

  fs.writeFileSync(path.join(OUTPUT_DIR, 'rendered-dom.html'), renderedDOM, 'utf8');
  console.log('✅ 10. DOM renderizado exportado');

  // ── METADATA ─────────────────────────────────────────────────────────────────
  const files = fs.readdirSync(OUTPUT_DIR);
  const metadata = {
    url,
    analyzedAt: new Date().toISOString(),
    viewport: '1440x900',
    locale: 'es-PE',
    geolocation: 'Lima, Perú',
    screenshots: files.filter((f) => f.endsWith('.png')),
    totalFiles: files.length,
  };

  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'metadata.json'),
    JSON.stringify(metadata, null, 2),
    'utf8'
  );

  await context.close();

  console.log(`
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✅ Análisis completado
📁 Carpeta: ${OUTPUT_DIR}/
🖼️  Screenshots: ${metadata.screenshots.length}
📄 DOM renderizado: rendered-dom.html
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Sube a Claude:
  • Todas las imágenes de ${OUTPUT_DIR}/
  • El archivo rendered-dom.html
  • La plantilla de análisis de PDP
`);
}

// ── HELPERS ───────────────────────────────────────────────────────────────────

async function screenshot(page, name) {
  await page.screenshot({
    path: path.join(OUTPUT_DIR, `${name}.png`),
    fullPage: false,
  });
}

async function scrollTo(page, fraction) {
  await page.evaluate((f) => {
    const maxScroll = document.body.scrollHeight - window.innerHeight;
    window.scrollTo({ top: maxScroll * f, behavior: 'smooth' });
  }, fraction);
  await page.waitForTimeout(1000);
}

// ── ENTRY POINT ───────────────────────────────────────────────────────────────
analyzePDP(PDP_URL).catch((err) => {
  console.error('\n❌ Error:', err.message);
  process.exit(1);
});