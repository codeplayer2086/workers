import {
  buildGatewayCheckUrl,
  buildGatewaySendMediaUrl,
  parseWhatsAppNumberCheckResponse,
  resolveWhatsAppGatewayConfig,
  stripBase64DataUrl,
  type WhatsAppCvFormat,
  type WhatsAppDispatchStatus,
} from './whatsapp-utils.ts';
import { prepareWhatsAppCloudCv, resolveWhatsAppCloudConfig } from './whatsapp-cloud.ts';

export class GatewayNotConfiguredError extends Error {
  constructor(
    message = 'Central automated WhatsApp gateway is not connected yet. You can still use Direct WhatsApp Share or contact your administrator.'
  ) {
    super(message);
    this.name = 'GatewayNotConfiguredError';
  }
}

export function getCentralGatewayStatus(env = process.env): WhatsAppDispatchStatus {
  const cfg = resolveWhatsAppGatewayConfig(env);
  const cloud = resolveWhatsAppCloudConfig(env);
  const formats: WhatsAppCvFormat[] = ['PDF', 'PNG'];
  return {
    configured: Boolean(cloud) || cfg.configured,
    provider: cloud ? 'cloud' : cfg.configured ? 'gateway' : 'direct',
    automatedFormats: cloud ? formats.filter(format => cloud.templates[format]) : cfg.configured ? formats : [],
    canVerifyNumbers: cfg.configured,
    centralInstanceSet: cfg.centralInstance.length > 0,
  };
}

export async function prepareCentralWhatsAppCv(cv: {
  format: WhatsAppCvFormat;
  language: 'EN' | 'AR';
  fileBase64: string;
  fileName: string;
  worker: string;
  note: string;
  caption: string;
}) {
  const cloud = resolveWhatsAppCloudConfig(process.env);
  if (cloud) {
    const send = await prepareWhatsAppCloudCv(cloud, cv);
    return (recipient: { phoneNumber: string }) => send(recipient.phoneNumber);
  }
  return (recipient: { phoneNumber: string; whatsappJid: string | null }) =>
    sendCvMediaViaCentralWhatsApp({ ...cv, recipientJidOrPhone: recipient.whatsappJid || recipient.phoneNumber });
}

export async function verifyNumberOnCentralWhatsApp(cleanPhone: string): Promise<{
  isRegistered: boolean;
  jid: string | null;
}> {
  const cfg = resolveWhatsAppGatewayConfig(process.env);
  if (!cfg.configured) {
    throw new GatewayNotConfiguredError();
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.apiKey) {
    headers.apikey = cfg.apiKey;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(buildGatewayCheckUrl(cfg), {
      method: 'POST',
      headers,
      body: JSON.stringify({ numbers: [cleanPhone] }),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let payload: unknown = null;
    if (rawText) {
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const msg =
        (payload as { message?: string; error?: string } | null)?.message ||
        (payload as { error?: string } | null)?.error ||
        `WhatsApp gateway number check failed (${response.status})`;
      throw new Error(msg);
    }

    return parseWhatsAppNumberCheckResponse(payload, cleanPhone);
  } finally {
    clearTimeout(timeoutId);
  }
}

async function sendCvMediaViaCentralWhatsApp(params: {
  recipientJidOrPhone: string;
  format: 'PDF' | 'PNG';
  fileBase64: string;
  fileName: string;
  caption: string;
}): Promise<{ ok: boolean; errorMsg?: string }> {
  const cfg = resolveWhatsAppGatewayConfig(process.env);
  if (!cfg.configured) {
    throw new GatewayNotConfiguredError();
  }

  const { base64, mimetype, mediatype } = stripBase64DataUrl(params.fileBase64, params.format);
  if (!base64) {
    return { ok: false, errorMsg: 'Generated CV file payload is empty' };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (cfg.apiKey) {
    headers.apikey = cfg.apiKey;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);

  try {
    const response = await fetch(buildGatewaySendMediaUrl(cfg), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        number: params.recipientJidOrPhone,
        mediatype,
        mimetype,
        caption: params.caption,
        media: base64,
        fileName: params.fileName,
      }),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let payload: unknown = null;
    if (rawText) {
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const errMsg =
        (payload as { message?: string; error?: string } | null)?.message ||
        (payload as { error?: string } | null)?.error ||
        `Gateway returned HTTP ${response.status}`;
      return { ok: false, errorMsg: errMsg };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      errorMsg: err instanceof Error ? err.message : 'Network error reaching WhatsApp gateway',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
