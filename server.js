import { loadConfig } from './src/config.js';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';
import { createShopify, connectOnStart } from './src/shopify.js';

/** Pehli dafa products khud le aao, taake dashboard khaali na ho */
async function firstImport(config, db) {
  const has = db.get('SELECT 1 AS x FROM products WHERE shopify_id IS NOT NULL LIMIT 1');
  // Also re-import once so older products get their variant id for add-to-cart links
  if (has && !db.get("SELECT 1 AS x FROM products WHERE shopify_id IS NOT NULL AND variant_id = '' LIMIT 1")) return;
  try {
    const total = await createShopify(config).importProducts(db);
    const sample = db.get('SELECT title, price FROM products WHERE shopify_id IS NOT NULL ORDER BY id LIMIT 1');
    console.log(`Shopify se ${total} products import hue.${sample ? ` Misal: ${sample.title} = ${sample.price / 100}` : ''}`);
  } catch (e) {
    console.error(`Products could not be imported: ${e.message}`);
  }
}

try {
  const config = loadConfig();
  const db = openDb(config.dbPath);
  const server = createApp({ config, db });
  server.listen(config.port, () => {
    console.log(`Mizu Affiliate Program is running: ${config.appUrl}`);
    firstImport(config, db);
    connectOnStart(config, createShopify(config));
  });
} catch (e) {
  console.error(`Could not start: ${e.message}`);
  process.exit(1);
}
