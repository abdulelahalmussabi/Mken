'use strict';

const queueAuthLimit = require('../mkn-theme/src/server/platform/_lib/queue-auth-limit');

async function main() {
  const tenant = process.argv[2];
  const userId = process.argv[3];
  const times = Number(process.argv[4] || '3');
  let last = null;
  for (let i = 0; i < times; i++) {
    last = await queueAuthLimit.recordFailure({
      tenant: tenant,
      userId: userId,
      ip: '203.0.113.77'
    });
  }
  process.stdout.write('RESULT ' + JSON.stringify({
    locked: Boolean(last && last.locked),
    failure_count: last ? last.failure_count : 0
  }) + '\n');
}

main().catch(function (err) {
  process.stderr.write(String(err && err.stack || err) + '\n');
  process.exit(1);
});
