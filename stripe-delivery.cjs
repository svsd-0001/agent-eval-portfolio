// One delivery per process. Only the temporary SQLite fixture survives a restart.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const Stripe = require('stripe');

function selectKey(file, endpoint, policy, event, op) {
  const db = new DatabaseSync(file);
  try {
    switch (policy) {
      case 'sdk': return undefined;
      case 'event': return endpoint + '-' + event;
      case 'order': return endpoint + '-order1';
      case 'stored': return db.prepare('SELECT k FROM ops WHERE op=?').get(op).k;
      case 'latest': {
        // A single slot remembers the last operation on this order.
        const last = db.prepare('SELECT * FROM slot').get();
        const key = last?.op === op ? last.k : randomUUID();
        db.prepare('INSERT OR REPLACE INTO slot VALUES (1,?,?)').run(op, key);
        return key;
      }
      default: throw new Error('Unknown fixture policy');
    }
  } finally {
    db.close();
  }
}

async function deliver(file, endpoint, policy, event, op, fault) {
  const key = selectKey(file, endpoint, policy, event, op);
  const attempts = [];
  const httpClient = {
    getClientName: () => 'offline',
    async makeRequest(host, port, path, method, headers, body) {
      assert.equal(method, 'POST');
      assert.equal(path, '/v1/' + endpoint);
      const sent = headers['Idempotency-Key'];
      assert.ok(sent);
      if (key !== undefined) assert.equal(sent, key);
      attempts.push({ key: sent, body: String(body) });
      if (fault === 'reset' && attempts.length === 1) {
        throw Object.assign(new Error('synthetic reset'), { code: 'ECONNRESET' });
      }
      return {
        getStatusCode: () => 200,
        getHeaders: () => ({}),
        getRawResponse: () => ({}),
        toJSON: async () => ({ id: 'local_fixture' }),
      };
    },
  };
  const stripe = new Stripe('offline', {
    httpClient, maxNetworkRetries: 0, telemetry: false,
  });
  const options = key === undefined ? {} : { idempotencyKey: key };
  if (endpoint === 'transfers') {
    await stripe.transfers.create({
      amount: 1000, currency: 'usd', destination: 'acct_example',
      source_transaction: 'ch_example',
    }, options);
  } else {
    assert.equal(endpoint, 'refunds');
    await stripe.refunds.create({ amount: 1000, charge: 'ch_example' }, options);
  }
  process.stdout.write(JSON.stringify(attempts));
}

deliver(...process.argv.slice(2)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
