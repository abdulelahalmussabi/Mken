'use strict';

const zlib = require('zlib');
const { PKPass } = require('passkit-generator');
const store = require('./store');

let cachedIcons = null;

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const body = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crcBuf]);
}

function makeSolidPng(width, height, r, g, b, a = 255) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function defaultPassAssets() {
  if (!cachedIcons) {
    cachedIcons = {
      'icon.png': makeSolidPng(29, 29, 16, 185, 129, 255),
      'icon@2x.png': makeSolidPng(58, 58, 16, 185, 129, 255),
      'logo.png': makeSolidPng(40, 40, 15, 23, 42, 255),
      'logo@2x.png': makeSolidPng(80, 80, 15, 23, 42, 255)
    };
  }
  return cachedIcons;
}

function decodePem(rawOrB64) {
  const val = String(rawOrB64 || '').trim();
  if (!val) return '';
  if (val.includes('-----BEGIN ')) return val;
  return Buffer.from(val, 'base64').toString('utf8');
}

function loadAppleConfig(overrides) {
  const src = overrides || {};
  const passTypeId = String(src.passTypeId || process.env.APPLE_PASS_TYPE_ID || '').trim();
  const teamId = String(src.teamId || process.env.APPLE_TEAM_ID || '').trim();
  const signerCert = src.signerCert || decodePem(process.env.APPLE_PASS_CERT_PEM_B64);
  const signerKey = src.signerKey || decodePem(process.env.APPLE_PASS_KEY_PEM_B64);
  const signerKeyPassphrase = src.signerKeyPassphrase !== undefined
    ? src.signerKeyPassphrase
    : (process.env.APPLE_PASS_KEY_PASSPHRASE || undefined);
  const wwdr = src.wwdr || decodePem(process.env.APPLE_WWDR_PEM_B64);
  const baseUrl = src.baseUrl || store.getWalletBaseUrl(src.req);

  return {
    passTypeId: passTypeId,
    teamId: teamId,
    signerCert: signerCert,
    signerKey: signerKey,
    signerKeyPassphrase: signerKeyPassphrase || undefined,
    wwdr: wwdr,
    baseUrl: baseUrl
  };
}

function assertAppleConfig(cfg, requireCerts = true) {
  if (!cfg.passTypeId || !cfg.teamId) {
    throw new Error('Missing Apple Wallet identifiers (APPLE_PASS_TYPE_ID, APPLE_TEAM_ID)');
  }
  if (requireCerts && (!cfg.signerCert || !cfg.signerKey || !cfg.wwdr)) {
    throw new Error('Missing Apple Wallet certificates (APPLE_PASS_CERT_PEM_B64, APPLE_PASS_KEY_PEM_B64, APPLE_WWDR_PEM_B64)');
  }
}

/**
 * Builds Zero-PII pass.json payload for Apple Wallet (style: generic).
 */
function buildPassJson(ticketSnapshot, opts) {
  const options = opts || {};
  const cfg = loadAppleConfig(options.config);
  const passTypeId = options.passTypeId || cfg.passTypeId || 'pass.live.mken.queue';
  const teamId = options.teamId || cfg.teamId || 'MKEN000000';
  const baseUrl = options.baseUrl || cfg.baseUrl || '';
  const authToken = options.authenticationToken || store.computeAuthToken(ticketSnapshot.id, ticketSnapshot.tenant_slug);

  const closed = store.isClosedStatus(ticketSnapshot.status);
  const statusAr = store.statusLabelAr(ticketSnapshot.status);

  let positionText = '--';
  if (ticketSnapshot.status === 'called' || ticketSnapshot.status === 'in_service') {
    positionText = 'دورك الآن';
  } else if (!closed) {
    positionText = String(Math.max(1, Number(ticketSnapshot.position) || 1));
  } else {
    positionText = 'منتهية';
  }

  let etwText = '--';
  if (ticketSnapshot.status === 'called' || ticketSnapshot.status === 'in_service') {
    etwText = 'الآن';
  } else if (!closed) {
    etwText = '~' + Math.max(1, Number(ticketSnapshot.etw_minutes) || 1) + ' د';
  }

  const auxiliaryFields = [
    {
      key: 'etw',
      label: 'الانتظار التقريبي',
      value: etwText
    }
  ];
  if (ticketSnapshot.called_counter_number != null) {
    auxiliaryFields.push({
      key: 'counter',
      label: 'الكاونتر',
      value: 'كاونتر ' + ticketSnapshot.called_counter_number,
      changeMessage: 'توجه الآن إلى %@'
    });
  }

  const passJson = {
    formatVersion: 1,
    passTypeIdentifier: passTypeId,
    teamIdentifier: teamId,
    organizationName: String(ticketSnapshot.brand_name || 'مكّن'),
    description: 'تذكرة طابور ' + String(ticketSnapshot.ticket_number || ''),
    serialNumber: String(ticketSnapshot.id),
    authenticationToken: authToken,
    backgroundColor: '#0f172a',
    foregroundColor: '#f8fafc',
    labelColor: '#94a3b8',
    generic: {
      headerFields: [
        {
          key: 'queue',
          label: 'الطابور',
          value: String(ticketSnapshot.queue_name || 'الطابور')
        }
      ],
      primaryFields: [
        {
          key: 'ticket_number',
          label: 'رقم التذكرة',
          value: String(ticketSnapshot.ticket_number || '')
        }
      ],
      secondaryFields: [
        {
          key: 'status',
          label: 'الحالة',
          value: statusAr,
          changeMessage: 'تحدّثت حالة تذكرتك إلى: %@'
        },
        {
          key: 'position',
          label: 'الترتيب',
          value: positionText,
          changeMessage: 'ترتيبك الحالي في الطابور: %@'
        }
      ],
      auxiliaryFields: auxiliaryFields,
      backFields: [
        {
          key: 'service_name',
          label: 'الخدمة',
          value: String(ticketSnapshot.queue_name || 'الطابور')
        },
        {
          key: 'ticket_ref',
          label: 'رقم التذكرة',
          value: String(ticketSnapshot.ticket_number || '')
        },
        {
          key: 'status_detail',
          label: 'الحالة الحالية',
          value: statusAr
        },
        {
          key: 'updated_at',
          label: 'آخر تحديث',
          value: new Date().toISOString()
        }
      ]
    },
    barcodes: [
      {
        message: String(ticketSnapshot.ticket_number || ticketSnapshot.id),
        format: 'PKBarcodeFormatQR',
        messageEncoding: 'iso-8859-1',
        altText: String(ticketSnapshot.ticket_number || '')
      }
    ]
  };

  if (baseUrl) {
    passJson.webServiceURL = baseUrl.replace(/\/+$/, '') + '/api/v1/wallet/apple';
  }
  if (ticketSnapshot.booked_at) {
    passJson.relevantDates = [{ date: new Date(ticketSnapshot.booked_at).toISOString() }];
  }
  if (ticketSnapshot.status === 'expired' || ticketSnapshot.status === 'cancelled') {
    passJson.voided = true;
    passJson.expirationDate = new Date(ticketSnapshot.closed_at || Date.now()).toISOString();
  } else if (ticketSnapshot.status === 'completed') {
    passJson.expirationDate = new Date(ticketSnapshot.closed_at || ticketSnapshot.service_completed_at || Date.now()).toISOString();
  }

  return passJson;
}

function generatePkpassBuffer(ticketSnapshot, opts) {
  const options = opts || {};
  const cfg = loadAppleConfig(options.config);
  assertAppleConfig(cfg, true);

  const authToken = options.authenticationToken || store.computeAuthToken(ticketSnapshot.id, ticketSnapshot.tenant_slug);
  const passJson = buildPassJson(ticketSnapshot, {
    config: cfg,
    authenticationToken: authToken
  });

  const assets = defaultPassAssets();
  const buffers = {
    'pass.json': Buffer.from(JSON.stringify(passJson), 'utf8'),
    'icon.png': assets['icon.png'],
    'icon@2x.png': assets['icon@2x.png'],
    'logo.png': assets['logo.png'],
    'logo@2x.png': assets['logo@2x.png']
  };

  const certs = {
    wwdr: cfg.wwdr,
    signerCert: cfg.signerCert,
    signerKey: cfg.signerKey
  };
  if (cfg.signerKeyPassphrase) {
    certs.signerKeyPassphrase = cfg.signerKeyPassphrase;
  }

  const pass = new PKPass(buffers, certs);
  const buffer = pass.getAsBuffer();

  return {
    buffer: buffer,
    passJson: passJson,
    authToken: authToken,
    passTypeId: cfg.passTypeId
  };
}

async function issueApplePass(ticketSnapshot, opts) {
  const options = opts || {};
  const generated = generatePkpassBuffer(ticketSnapshot, options);
  const closedAt = store.isClosedStatus(ticketSnapshot.status)
    ? (ticketSnapshot.closed_at || new Date().toISOString())
    : null;

  const saved = await store.upsertWalletPass({
    ticket_id: ticketSnapshot.id,
    tenant_slug: ticketSnapshot.tenant_slug,
    platform: 'apple',
    serial: ticketSnapshot.id,
    pass_type_id: generated.passTypeId,
    auth_token_hash: store.hashAuthToken(generated.authToken),
    ticket_closed_at: closedAt
  });

  return {
    ok: true,
    buffer: generated.buffer,
    filename: String(ticketSnapshot.ticket_number || ticketSnapshot.id).replace(/[^a-zA-Z0-9._-]/g, '_') + '.pkpass',
    passJson: generated.passJson,
    passRecord: saved
  };
}

module.exports = {
  loadAppleConfig: loadAppleConfig,
  assertAppleConfig: assertAppleConfig,
  buildPassJson: buildPassJson,
  generatePkpassBuffer: generatePkpassBuffer,
  issueApplePass: issueApplePass,
  defaultPassAssets: defaultPassAssets
};
