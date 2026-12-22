import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { verifyStripeSignature } from './payments.js';

const catalog = JSON.parse(fs.readFileSync(new URL('./payments/catalog.json', import.meta.url), 'utf8'));
const templates = JSON.parse(fs.readFileSync(new URL('./templates-data.json', import.meta.url), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(new URL('./deliverables/manifest.json', import.meta.url), 'utf8'));

test('commerce catalogue covers only real templates with matching private deliverables', () => {
  assert.equal(catalog.products.length, Object.keys(templates).length);
  for (const product of catalog.products) {
    assert.ok(templates[product.sku], `unknown template ${product.sku}`);
    assert.ok(manifest[product.deliverable_id], `missing deliverable ${product.deliverable_id}`);
    assert.equal(product.title, templates[product.sku].title);
    assert.equal(product.currency, 'USD');
    assert.equal(product.price_minor, 49900);
    assert.equal(product.active, true);
  }
});

test('Stripe webhook signature accepts a current valid signature', () => {
  const secret = 'whsec_test_only';
  const timestamp = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify({ id: 'evt_test', type: 'checkout.session.completed' });
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  assert.equal(verifyStripeSignature(raw, `t=${timestamp},v1=${signature}`, secret), true);
});

test('Stripe webhook signature rejects tampering, wrong secrets and stale timestamps', () => {
  const secret = 'whsec_test_only';
  const timestamp = Math.floor(Date.now() / 1000);
  const raw = '{"id":"evt_test"}';
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  assert.equal(verifyStripeSignature(raw + ' ', `t=${timestamp},v1=${signature}`, secret), false);
  assert.equal(verifyStripeSignature(raw, `t=${timestamp},v1=${signature}`, 'wrong_secret'), false);
  const stale = timestamp - 600;
  const staleSignature = crypto.createHmac('sha256', secret).update(`${stale}.${raw}`).digest('hex');
  assert.equal(verifyStripeSignature(raw, `t=${stale},v1=${staleSignature}`, secret), false);
  assert.equal(verifyStripeSignature(raw, '', secret), false);
});

test('each configured digital product has a deliverable: a checksum-matching private ZIP, or a complete folder', () => {
  for (const product of catalog.products) {
    const zip = new URL(`./deliverables/${product.deliverable_id}.zip`, import.meta.url);
    if (fs.existsSync(zip)) {
      const bytes = fs.readFileSync(zip);
      const expected = manifest[product.deliverable_id];
      assert.equal(bytes.length, expected.bytes);
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), expected.sha256);
    } else {
      // The server builds the purchase ZIP from the folder (see readDeliverable in index.js).
      for (const required of ['index.html', 'server.js', 'package.json', 'README.md', 'assets/styles.css', 'assets/hero.jpg']) {
        assert.ok(fs.existsSync(new URL(`./deliverables/${product.deliverable_id}/${required}`, import.meta.url)), `${product.deliverable_id}/${required} is missing`);
      }
    }
  }
});

test('checkout entry points are explicitly allow-listed for static serving', () => {
  const files = JSON.parse(fs.readFileSync(new URL('./public-files.json', import.meta.url), 'utf8'));
  assert.ok(files.includes('checkout.html'));
  assert.ok(files.includes('checkout.js'));
  assert.ok(files.includes('order.html'));
  assert.ok(files.includes('order.js'));
  assert.ok(!files.includes('payments.js'));
  assert.ok(!files.includes('payments/catalog.json'));
});
