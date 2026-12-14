import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareWhatsAppCloudCv, resolveWhatsAppCloudConfig } from './whatsapp-cloud.ts';
import { getCentralGatewayStatus } from './whatsapp-gateway.ts';
import { canReceiveWhatsAppCv } from './whatsapp-utils.ts';

const documentEnv = {
  WHATSAPP_CLOUD_ACCESS_TOKEN: 'fake-test-token',
  WHATSAPP_CLOUD_PHONE_NUMBER_ID: '123456',
  WHATSAPP_CLOUD_TEMPLATE_NAME: 'worker_cv_pdf',
};
const documentConfig = resolveWhatsAppCloudConfig(documentEnv)!;
const document = {
  language: 'AR' as const,
  format: 'PDF' as const,
  worker: 'Test Worker (W101)',
  note: 'Please review.\n\nSent by Test Agency.',
  fileBase64: Buffer.from('%PDF-1.4\nSynthetic upload').toString('base64'),
  fileName: 'worker-cv.pdf',
};

test('Meta Cloud configuration advertises only approved formats and keeps gateway and direct fallbacks', () => {
  const legacyEnv = { WHATSAPP_GATEWAY_URL: 'https://gateway.example.invalid', WHATSAPP_CENTRAL_INSTANCE: 'office' };
  assert.equal(resolveWhatsAppCloudConfig({}), null);
  assert.equal(resolveWhatsAppCloudConfig({ ...documentEnv, WHATSAPP_CLOUD_PHONE_NUMBER_ID: '../messages' }), null);
  assert.equal(getCentralGatewayStatus({}).provider, 'direct');
  assert.equal(getCentralGatewayStatus({ ...legacyEnv, WHATSAPP_CLOUD_ACCESS_TOKEN: 'incomplete' }).provider, 'gateway');
  const status = getCentralGatewayStatus(documentEnv);
  assert.equal(status.provider, 'cloud');
  assert.equal(status.canVerifyNumbers, false);
  assert.deepEqual(status.automatedFormats, ['PDF']);
  assert.ok(!JSON.stringify(status).includes(documentEnv.WHATSAPP_CLOUD_ACCESS_TOKEN));
  assert.deepEqual(getCentralGatewayStatus({ ...documentEnv, WHATSAPP_CLOUD_IMAGE_TEMPLATE_NAME: 'worker_cv_png' }).automatedFormats, ['PDF', 'PNG']);
  assert.ok(canReceiveWhatsAppCv('UNVERIFIED', false));
  assert.ok(!canReceiveWhatsAppCv('UNVERIFIED', true));
  assert.ok(!canReceiveWhatsAppCv('NOT_REGISTERED', false));
});

test('one Cloud upload supplies the document header for each recipient and renders positional body text', async () => {
  const requests: Array<{ url: string; body: RequestInit['body'] }> = [];
  const request: typeof fetch = async (url, options) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer fake-test-token');
    requests.push({ url: String(url), body: options?.body });
    return Response.json(String(url).endsWith('/media') ? { id: 'media_1' } : { messages: [{ id: 'wamid.local' }] });
  };
  const send = await prepareWhatsAppCloudCv(documentConfig, document, request);
  assert.deepEqual(await Promise.all([send('15550100001'), send('15550100002')]), [{ ok: true }, { ok: true }]);
  assert.deepEqual(requests.map(call => call.url), ['media', 'messages', 'messages'].map(path => `https://graph.facebook.com/v22.0/123456/${path}`));
  const form = requests[0].body as FormData;
  assert.equal(form.get('messaging_product'), 'whatsapp');
  const file = form.get('file') as File;
  assert.equal(file.type, 'application/pdf');
  assert.equal(file.name, 'worker-cv.pdf');
  assert.match(await file.text(), /^%PDF-/);
  const sent = JSON.parse(requests[1].body as string);
  assert.equal(sent.to, '15550100001');
  assert.equal(sent.type, 'template');
  assert.deepEqual(sent.template, {
    name: 'worker_cv_pdf',
    language: { code: 'ar' },
    components: [
      { type: 'header', parameters: [{ type: 'document', document: { id: 'media_1', filename: 'worker-cv.pdf' } }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Test Worker (W101)' }, { type: 'text', text: 'Please review. Sent by Test Agency.' }] },
    ],
  });
});

test('PNG uses the separately configured image header and reports Meta errors without raw response content', async () => {
  const config = resolveWhatsAppCloudConfig({
    ...documentEnv,
    WHATSAPP_CLOUD_IMAGE_TEMPLATE_NAME: 'worker_cv_png',
    WHATSAPP_CLOUD_TEMPLATE_LANG_EN: 'en_US',
  })!;
  const request: typeof fetch = async (url, options) => {
    if (String(url).endsWith('/media')) {
      const file = (options?.body as FormData).get('file') as File;
      assert.equal(file.type, 'image/png');
      return Response.json({ id: 'image_1' });
    }
    const sent = JSON.parse(options?.body as string);
    assert.equal(sent.template.name, 'worker_cv_png');
    assert.equal(sent.template.language.code, 'en_US');
    assert.deepEqual(sent.template.components[0].parameters, [{ type: 'image', image: { id: 'image_1' } }]);
    return Response.json({ error: { code: 132001, message: 'provider payload omitted from user errors' } }, { status: 400 });
  };
  const png = { ...document, format: 'PNG' as const, language: 'EN' as const, fileBase64: 'iVBORw0KGgo=' };
  await assert.rejects(prepareWhatsAppCloudCv(documentConfig, png, request), /No approved Meta WhatsApp template/);
  await assert.rejects(prepareWhatsAppCloudCv(config, { ...png, fileBase64: document.fileBase64 }, request), /valid PNG/);
  const send = await prepareWhatsAppCloudCv(config, png, request);
  assert.deepEqual(await send('15550100001'), { ok: false, errorMsg: 'Meta WhatsApp send failed (error 132001).' });
});

test('Cloud dispatch requires a media ID and a message ID before reporting success', async () => {
  await assert.rejects(prepareWhatsAppCloudCv(documentConfig, document, async () => Response.json({})), /media ID/);
  const send = await prepareWhatsAppCloudCv(documentConfig, document, async url =>
    Response.json(String(url).endsWith('/media') ? { id: 'uploaded' } : {}));
  assert.deepEqual(await send('15550100001'), { ok: false, errorMsg: 'Meta WhatsApp did not return a message ID.' });
});
