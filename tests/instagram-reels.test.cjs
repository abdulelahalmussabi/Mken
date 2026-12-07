'use strict';

const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

function makeBox(type, payload) {
  const out = Buffer.alloc(8 + payload.length);
  out.writeUInt32BE(out.length, 0);
  out.write(type, 4, 4, 'ascii');
  payload.copy(out, 8);
  return out;
}

function buildSyntheticMp4({ durationSeconds, timescale = 1000, mdatBeforeMoov = false, version = 0 }) {
  const ftyp = makeBox('ftyp', Buffer.from('isom\x00\x00\x02\x00isommp41', 'binary'));

  let mvhdPayload;
  if (version === 0) {
    mvhdPayload = Buffer.alloc(24);
    mvhdPayload.writeUInt8(0, 0);
    mvhdPayload.writeUInt32BE(timescale, 12);
    mvhdPayload.writeUInt32BE(Math.round(durationSeconds * timescale), 16);
  } else {
    mvhdPayload = Buffer.alloc(36);
    mvhdPayload.writeUInt8(1, 0);
    mvhdPayload.writeUInt32BE(timescale, 20);
    const total = BigInt(Math.round(durationSeconds * timescale));
    mvhdPayload.writeBigUInt64BE(total, 24);
  }
  const mvhd = makeBox('mvhd', mvhdPayload);
  const moov = makeBox('moov', mvhd);
  const mdat = makeBox('mdat', Buffer.alloc(128, 0xaa));

  return mdatBeforeMoov ? Buffer.concat([ftyp, mdat, moov]) : Buffer.concat([ftyp, moov, mdat]);
}

function mockRangeFetch(buffer) {
  return async (_url, init) => {
    const rangeHeader = init && init.headers && (init.headers.Range || init.headers.range);
    let start = 0;
    let end = buffer.length - 1;
    if (rangeHeader) {
      const m = String(rangeHeader).match(/bytes=(\d+)-(\d+)/);
      if (m) {
        start = Number(m[1]);
        end = Math.min(buffer.length - 1, Number(m[2]));
      }
    }
    const slice = buffer.subarray(start, end + 1);
    return {
      ok: true,
      status: 206,
      headers: {
        get(name) {
          const lower = name.toLowerCase();
          if (lower === 'content-range') return `bytes ${start}-${end}/${buffer.length}`;
          if (lower === 'content-length') return String(slice.length);
          return null;
        },
      },
      async json() {
        return {};
      },
      async arrayBuffer() {
        return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
      },
    };
  };
}

async function runTests() {
  const modPath = pathToFileURL(
    path.resolve(__dirname, '../mkn-theme/src/lib/mken/instagram-reels.ts')
  ).href;
  const reels = await import(modPath);

  console.log('====================================================');
  console.log('🧪 اختبارات نشر ريلز إنستقرام (Instagram Reels)');
  console.log('====================================================\n');

  // 1. Happy path: create container -> poll IN_PROGRESS -> FINISHED -> media_publish -> FB video
  console.log('1️⃣ إنشاء حاوية الريل والانتظار ثم النشر على إنستقرام وفيسبوك...');
  {
    const calls = [];
    const sleeps = [];
    let pollCount = 0;
    let now = 1_000_000;
    let savedContainerId = '';

    const mockFetch = async (url, init) => {
      const method = (init && init.method) || 'GET';
      const bodyStr = init && init.body ? String(init.body) : '';
      calls.push({ url, method, body: bodyStr });

      if (method === 'POST' && url.endsWith('/ig_101/media')) {
        const params = new URLSearchParams(bodyStr);
        assert.strictEqual(params.get('media_type'), 'REELS');
        assert.strictEqual(params.get('video_url'), 'https://cdn.example.com/storage/v1/object/public/mken-ig-media/salon/reels/demo.mp4');
        assert.strictEqual(params.get('caption'), 'عرض خاص هذا الأسبوع');
        assert.strictEqual(params.get('share_to_feed'), 'true');
        assert.strictEqual(params.get('cover_url'), 'https://cdn.example.com/storage/v1/object/public/mken-ig-media/salon/cover.jpg');
        return { ok: true, async json() { return { id: 'container_123' }; } };
      }

      if (method === 'GET' && url.includes('/container_123?fields=status_code')) {
        pollCount += 1;
        const status_code = pollCount < 3 ? 'IN_PROGRESS' : 'FINISHED';
        return { ok: true, async json() { return { status_code }; } };
      }

      if (method === 'POST' && url.endsWith('/ig_101/media_publish')) {
        const params = new URLSearchParams(bodyStr);
        assert.strictEqual(params.get('creation_id'), 'container_123');
        return { ok: true, async json() { return { id: 'ig_media_999' }; } };
      }

      if (method === 'POST' && url.endsWith('/page_202/videos')) {
        const params = new URLSearchParams(bodyStr);
        assert.strictEqual(params.get('file_url'), 'https://cdn.example.com/storage/v1/object/public/mken-ig-media/salon/reels/demo.mp4');
        assert.strictEqual(params.get('description'), 'عرض خاص هذا الأسبوع');
        assert.strictEqual(params.get('published'), 'true');
        return { ok: true, async json() { return { id: 'fb_vid_777' }; } };
      }

      throw new Error(`Unexpected Graph call: ${method} ${url}`);
    };

    const result = await reels.executeReelPublishStep(
      {
        igUserId: 'ig_101',
        pageId: 'page_202',
        alsoFacebook: true,
        videoUrl: 'https://cdn.example.com/storage/v1/object/public/mken-ig-media/salon/reels/demo.mp4',
        coverUrl: 'https://cdn.example.com/storage/v1/object/public/mken-ig-media/salon/cover.jpg',
        caption: 'عرض خاص هذا الأسبوع',
        shareToFeed: true,
        token: 'mock_test_token',
        onContainerCreated: async (id) => {
          savedContainerId = id;
        },
      },
      {
        fetchFn: mockFetch,
        nowFn: () => now,
        sleepFn: async (ms) => {
          sleeps.push(ms);
          now += ms;
        },
      }
    );

    assert.strictEqual(result.status, 'PUBLISHED');
    assert.strictEqual(result.containerId, 'container_123');
    assert.strictEqual(savedContainerId, 'container_123');
    assert.strictEqual(result.igMediaId, 'ig_media_999');
    assert.strictEqual(result.fbPostId, 'fb_vid_777');
    assert.strictEqual(result.warning, undefined);
    assert.deepStrictEqual(sleeps, [5000, 5000]);
    console.log('   ✅ نجح إنشاء الحاوية والانتظار والنشر على إنستقرام وفيسبوك.\n');
  }

  // 2. Timeout after 60s -> PROCESSING (saves container_id, does not publish)
  console.log('2️⃣ تجاوز مهلة 60 ثانية يحوّل المنشور إلى PROCESSING ويحفظ container_id...');
  {
    const sleeps = [];
    let publishCalled = false;
    let now = 0;

    const mockFetch = async (url, init) => {
      const method = (init && init.method) || 'GET';
      if (method === 'POST' && url.endsWith('/ig_101/media')) {
        const params = new URLSearchParams(String(init.body));
        assert.strictEqual(params.get('share_to_feed'), 'false');
        assert.strictEqual(params.has('cover_url'), false);
        return { ok: true, async json() { return { id: 'container_slow' }; } };
      }
      if (method === 'GET' && url.includes('/container_slow?fields=status_code')) {
        return { ok: true, async json() { return { status_code: 'IN_PROGRESS' }; } };
      }
      if (url.includes('media_publish')) {
        publishCalled = true;
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    const result = await reels.executeReelPublishStep(
      {
        igUserId: 'ig_101',
        alsoFacebook: false,
        videoUrl: 'https://cdn.example.com/video.mp4',
        caption: 'ريل طويل المعالجة',
        shareToFeed: false,
        token: 'mock_test_token',
      },
      {
        fetchFn: mockFetch,
        nowFn: () => now,
        sleepFn: async (ms) => {
          sleeps.push(ms);
          now += ms;
        },
      }
    );

    assert.strictEqual(result.status, 'PROCESSING');
    assert.strictEqual(result.containerId, 'container_slow');
    assert.strictEqual(publishCalled, false);
    assert.strictEqual(sleeps.length, 12); // 12 * 5s = 60s
    assert.ok(sleeps.every((ms) => ms === 5000));
    console.log('   ✅ تحوّل المنشور إلى PROCESSING بعد 60 ثانية مع حفظ container_id.\n');
  }

  // 3. Resume from PROCESSING on next cron run without creating a new container
  console.log('3️⃣ استكمال منشور PROCESSING في تشغيل الكرون التالي دون إنشاء حاوية جديدة...');
  {
    let createCalled = false;
    let publishCalled = false;

    const mockFetch = async (url, init) => {
      const method = (init && init.method) || 'GET';
      if (method === 'POST' && url.endsWith('/ig_101/media')) {
        createCalled = true;
        return { ok: true, async json() { return { id: 'should_not_happen' }; } };
      }
      if (method === 'GET' && url.includes('/container_slow?fields=status_code')) {
        return { ok: true, async json() { return { status_code: 'FINISHED' }; } };
      }
      if (method === 'POST' && url.endsWith('/ig_101/media_publish')) {
        publishCalled = true;
        const params = new URLSearchParams(String(init.body));
        assert.strictEqual(params.get('creation_id'), 'container_slow');
        return { ok: true, async json() { return { id: 'ig_resumed_42' }; } };
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    const result = await reels.executeReelPublishStep(
      {
        igUserId: 'ig_101',
        alsoFacebook: false,
        videoUrl: 'https://cdn.example.com/video.mp4',
        caption: 'ريل مستكمل',
        shareToFeed: true,
        existingContainerId: 'container_slow',
        token: 'mock_test_token',
      },
      {
        fetchFn: mockFetch,
        sleepFn: async () => {},
      }
    );

    assert.strictEqual(createCalled, false);
    assert.strictEqual(publishCalled, true);
    assert.strictEqual(result.status, 'PUBLISHED');
    assert.strictEqual(result.igMediaId, 'ig_resumed_42');
    console.log('   ✅ استُكمل النشر بنفس الحاوية السابقة بدون إنشاء حاوية جديدة.\n');
  }

  // 4. Container status ERROR -> FAILED with Arabic error message
  console.log('4️⃣ معالجة حالة ERROR من Graph API برسالة خطأ عربية...');
  {
    let publishCalled = false;
    const mockFetch = async (url, init) => {
      const method = (init && init.method) || 'GET';
      if (method === 'POST' && url.endsWith('/ig_101/media')) {
        return { ok: true, async json() { return { id: 'container_bad' }; } };
      }
      if (method === 'GET' && url.includes('/container_bad?fields=status_code')) {
        return { ok: true, async json() { return { status_code: 'ERROR', status: 'Unsupported codec' }; } };
      }
      if (url.includes('media_publish')) publishCalled = true;
      throw new Error(`Unexpected call: ${method} ${url}`);
    };

    const result = await reels.executeReelPublishStep(
      {
        igUserId: 'ig_101',
        alsoFacebook: false,
        videoUrl: 'https://cdn.example.com/bad.mp4',
        caption: 'ريل فاشل',
        shareToFeed: true,
        token: 'mock_test_token',
      },
      { fetchFn: mockFetch, sleepFn: async () => {} }
    );

    assert.strictEqual(result.status, 'FAILED');
    assert.strictEqual(publishCalled, false);
    assert.ok(result.error.includes('فشلت معالجة فيديو الريل على إنستقرام'));
    console.log('   ✅ رُفض الريل وحُفظت رسالة خطأ واضحة بالعربية.\n');
  }

  // 5. Server-side MP4 binary inspection & metadata validation
  console.log('5️⃣ التحقق من صيغة MP4 والحجم والمدة على السيرفر...');
  {
    assert.strictEqual(reels.validateReelMetadata({ fileSize: 1024, mimeType: 'video/quicktime', durationSeconds: 15 }).ok, false);
    assert.strictEqual(reels.validateReelMetadata({ fileSize: 101 * 1024 * 1024, mimeType: 'video/mp4', durationSeconds: 15 }).ok, false);
    assert.strictEqual(reels.validateReelMetadata({ fileSize: 5000, mimeType: 'video/mp4', durationSeconds: 2 }).ok, false);
    assert.strictEqual(reels.validateReelMetadata({ fileSize: 5000, mimeType: 'video/mp4', durationSeconds: 95 }).ok, false);
    assert.strictEqual(reels.validateReelMetadata({ fileSize: 5000, mimeType: 'video/mp4', durationSeconds: 30 }).ok, true);

    const validMp4 = buildSyntheticMp4({ durationSeconds: 15, mdatBeforeMoov: true });
    const okRes = await reels.inspectUploadedMp4FromUrl('https://storage.test/v.mp4', mockRangeFetch(validMp4));
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(okRes.durationSeconds, 15);

    const tooShortMp4 = buildSyntheticMp4({ durationSeconds: 2 });
    const shortRes = await reels.inspectUploadedMp4FromUrl('https://storage.test/short.mp4', mockRangeFetch(tooShortMp4));
    assert.strictEqual(shortRes.ok, false);
    assert.ok(shortRes.error.includes('بين 3 ثوانٍ و90 ثانية'));

    const tooLongMp4 = buildSyntheticMp4({ durationSeconds: 95, version: 1 });
    const longRes = await reels.inspectUploadedMp4FromUrl('https://storage.test/long.mp4', mockRangeFetch(tooLongMp4));
    assert.strictEqual(longRes.ok, false);

    const notMp4 = Buffer.from('not a real mp4 file content at all');
    const badRes = await reels.inspectUploadedMp4FromUrl('https://storage.test/fake.mp4', mockRangeFetch(notMp4));
    assert.strictEqual(badRes.ok, false);
    assert.ok(badRes.error.includes('MP4'));
    console.log('   ✅ التحقق الثنائي من MP4 (ftyp + moov/mvhd) والمدة والحجم يعمل بدقة.\n');
  }

  // 6. Tenant isolation for storage paths and URLs
  console.log('6️⃣ عزل ملفات المنشآت ومنع الوصول لملفات منشأة أخرى...');
  {
    assert.strictEqual(reels.isTenantStoragePath('salon-a', 'salon-a/reels/123.mp4', 'reels'), true);
    assert.strictEqual(reels.isTenantStoragePath('salon-a', 'salon-b/reels/123.mp4', 'reels'), false);
    assert.strictEqual(reels.isTenantStoragePath('salon-a', 'salon-a/reels/../../salon-b/reels/123.mp4', 'reels'), false);
    assert.strictEqual(reels.isTenantStoragePath('salon-a', 'salon-a/reels/%2e%2e/salon-b/reels/123.mp4', 'reels'), false);

    const ownUrl = 'https://proj.supabase.co/storage/v1/object/public/mken-ig-media/salon-a/reels/video.mp4';
    const otherUrl = 'https://proj.supabase.co/storage/v1/object/public/mken-ig-media/salon-b/reels/video.mp4';
    assert.strictEqual(reels.isUrlAllowedForTenant(ownUrl, 'salon-a'), true);
    assert.strictEqual(reels.isUrlAllowedForTenant(otherUrl, 'salon-a'), false);
    console.log('   ✅ العزل بين المنشآت محمي بالكامل.\n');
  }

  console.log('✅ جميع اختبارات ريلز إنستقرام نجحت!');
}

runTests().catch((err) => {
  console.error('❌ فشل الاختبار:', err);
  process.exit(1);
});
