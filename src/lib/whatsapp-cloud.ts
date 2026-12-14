import { stripBase64DataUrl, type WhatsAppCvFormat } from './whatsapp-utils.ts';

type Environment = Record<string, string | undefined>;

export function resolveWhatsAppCloudConfig(env: Environment) {
  const accessToken = env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim();
  const phoneNumberId = env.WHATSAPP_CLOUD_PHONE_NUMBER_ID?.trim() || '';
  const version = env.WHATSAPP_CLOUD_API_VERSION?.trim() || 'v22.0';
  const templates = {
    PDF: env.WHATSAPP_CLOUD_TEMPLATE_NAME?.trim() || '',
    PNG: env.WHATSAPP_CLOUD_IMAGE_TEMPLATE_NAME?.trim() || '',
  };
  const languages = {
    EN: env.WHATSAPP_CLOUD_TEMPLATE_LANG_EN?.trim() || 'en',
    AR: env.WHATSAPP_CLOUD_TEMPLATE_LANG_AR?.trim() || 'ar',
  };
  if (!accessToken || !/^\d+$/.test(phoneNumberId) || !/^v\d+\.\d+$/.test(version)
    || (!templates.PDF && !templates.PNG)) return null;

  return { accessToken, baseUrl: `https://graph.facebook.com/${version}/${phoneNumberId}`, languages, templates };
}

type CloudConfig = NonNullable<ReturnType<typeof resolveWhatsAppCloudConfig>>;
type DispatchResult = { ok: true } | { ok: false; errorMsg: string };

async function postCloud(
  config: CloudConfig,
  endpoint: 'media' | 'messages',
  body: FormData | Record<string, unknown>,
  request: typeof fetch,
) {
  const form = body instanceof FormData;
  const response = await request(config.baseUrl + '/' + endpoint, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + config.accessToken,
      ...(!form && { 'Content-Type': 'application/json' }),
    },
    body: form ? body : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!response) throw new Error('Connection to Meta WhatsApp timed out or failed.');
  const result = await response.json().catch(() => null) as {
    id?: string;
    messages?: Array<{ id?: string }>;
    error?: { code?: number; error_subcode?: number };
  } | null;
  if (!response.ok || result?.error) {
    const code = result?.error?.code;
    const subcode = result?.error?.error_subcode;
    const details = typeof code === 'number' ? `error ${code}${typeof subcode === 'number' ? `/${subcode}` : ''}` : `HTTP ${response.status}`;
    throw new Error(`Meta WhatsApp ${endpoint === 'media' ? 'upload' : 'send'} failed (${details}).`);
  }
  return result;
}

export async function prepareWhatsAppCloudCv(config: CloudConfig, cv: {
  format: WhatsAppCvFormat;
  language: 'EN' | 'AR';
  fileBase64: string;
  fileName: string;
  worker: string;
  note: string;
}, request: typeof fetch = fetch): Promise<(phone: string) => Promise<DispatchResult>> {
  const template = config.templates[cv.format];
  if (!template) throw new Error(`No approved Meta WhatsApp template is configured for ${cv.format}.`);
  const { base64, mediatype, mimetype } = stripBase64DataUrl(cv.fileBase64, cv.format);
  const bytes = Buffer.from(base64, 'base64');
  const signature = cv.format === 'PDF' ? Buffer.from('%PDF-') : Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!bytes.subarray(0, signature.length).equals(signature)) throw new Error(`Generated CV is not a valid ${cv.format} file.`);
  if (cv.format === 'PNG' && bytes.length > 5_000_000) throw new Error('The PNG exceeds the Meta WhatsApp image limit of 5 MB. Try PDF.');
  const fileName = cv.fileName.split(/[/\\]/).at(-1)!.replace(/\.\w+$/, '') + '.' + cv.format.toLowerCase();
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('file', new Blob([Uint8Array.from(bytes)], { type: mimetype }), fileName);
  const uploaded = await postCloud(config, 'media', form, request);
  if (typeof uploaded?.id !== 'string' || !uploaded.id) throw new Error('Meta WhatsApp did not return a media ID.');

  const header = mediatype === 'document'
    ? { type: 'document', document: { id: uploaded.id, filename: fileName } }
    : { type: 'image', image: { id: uploaded.id } };
  const parameters = [cv.worker, cv.note].map(value => ({ type: 'text', text: value.replace(/\s+/g, ' ').trim() }));
  return async phone => {
    try {
      const result = await postCloud(config, 'messages', {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phone,
        type: 'template',
        template: {
          name: template,
          language: { code: config.languages[cv.language] },
          components: [
            { type: 'header', parameters: [header] },
            { type: 'body', parameters },
          ],
        },
      }, request);
      if (!result?.messages?.[0]?.id) return { ok: false, errorMsg: 'Meta WhatsApp did not return a message ID.' };
      return { ok: true };
    } catch (error) {
      return { ok: false, errorMsg: (error as Error).message };
    }
  };
}
