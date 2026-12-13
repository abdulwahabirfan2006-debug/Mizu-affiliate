import { loadConfig } from './src/config.js';
import { openDb } from './src/db.js';
import { createApp } from './src/app.js';
import { createShopify, connectOnStart } from './src/shopify.js';

/** Bring products in on every start, so the list matches the online store */
async function firstImport(config, db) {
  try {
    const total = await createShopify(config).importProducts(db);
    const sample = db.get('SELECT title, price FROM products WHERE shopify_id IS NOT NULL ORDER BY id LIMIT 1');
    console.log(`Imported ${total} products from Shopify.${sample ? ` Example: ${sample.title} = ${sample.price / 100}` : ''}`);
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
    // Keep the product list in step with the online store
    setInterval(() => firstImport(config, db), 6 * 3600000).unref();
    connectOnStart(config, createShopify(config));
  });
} catch (e) {
  console.error(`Could not start: ${e.message}`);
  process.exit(1);
}
