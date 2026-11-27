import { dataUrlToBlob, fetchAuthenticatedDataUrl } from './private-file';
import type { CvLang } from './cv-dictionary';

async function prepareNodeImages(
  node: HTMLElement
): Promise<Array<{ img: HTMLImageElement; src: string }>> {
  try {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
  } catch {
    // Proceed even if font readiness rejects
  }

  const imgs = Array.from(node.querySelectorAll('img'));
  const originalSrcs: Array<{ img: HTMLImageElement; src: string }> = [];

  await Promise.all(
    imgs.map(async (img) => {
      const currentSrc =
        img.getAttribute('src') || img.getAttribute('data-private-src') || img.src;
      if (!currentSrc) return;
      if (!currentSrc.startsWith('data:')) {
        originalSrcs.push({ img, src: img.getAttribute('src') || currentSrc });
        try {
          const dataUrl = await fetchAuthenticatedDataUrl(currentSrc);
          img.src = dataUrl;
        } catch {
          // Use transparent 1x1 fallback so missing/404 images never abort CV PDF/PNG generation
          img.src =
            'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        }
      }
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
        });
      }
      if (typeof img.decode === 'function') {
        await img.decode().catch(() => undefined);
      }
    })
  );

  return originalSrcs;
}

function restoreNodeImages(originalSrcs: Array<{ img: HTMLImageElement; src: string }>): void {
  for (const item of originalSrcs) {
    item.img.setAttribute('src', item.src);
  }
}

export async function renderCvElementToImageDataUrl(
  node: HTMLElement,
  imageType: 'PNG' | 'JPEG' = 'PNG'
): Promise<string> {
  const [{ toPng, toJpeg }, originalSrcs] = await Promise.all([
    import('html-to-image'),
    prepareNodeImages(node),
  ]);

  try {
    const baseOptions = {
      pixelRatio: 2,
      cacheBust: false,
      backgroundColor: '#ffffff',
      width: 794,
      height: 1123,
      style: {
        margin: '0',
        transform: 'none',
      },
    };

    if (imageType === 'JPEG') {
      const jpegOpts = { ...baseOptions, quality: 0.94 };
      try {
        return await toJpeg(node, jpegOpts);
      } catch {
        return await toJpeg(node, { ...jpegOpts, skipFonts: true });
      }
    }

    try {
      return await toPng(node, baseOptions);
    } catch {
      return await toPng(node, { ...baseOptions, skipFonts: true });
    }
  } finally {
    restoreNodeImages(originalSrcs);
  }
}

export async function renderCvElementToPngDataUrl(node: HTMLElement): Promise<string> {
  return renderCvElementToImageDataUrl(node, 'PNG');
}

export async function generateCvExportPayload(
  node: HTMLElement,
  workerCode: string,
  language: CvLang,
  format: 'PDF' | 'PNG'
): Promise<{
  dataUrl: string;
  base64: string;
  blob: Blob;
  fileName: string;
}> {
  const fileName = `${workerCode}_CV_${language}.${format.toLowerCase()}`;

  if (format === 'PNG') {
    const pngDataUrl = await renderCvElementToImageDataUrl(node, 'PNG');
    const base64 = pngDataUrl.includes(',')
      ? pngDataUrl.slice(pngDataUrl.indexOf(',') + 1)
      : pngDataUrl;
    return {
      dataUrl: pngDataUrl,
      base64,
      blob: dataUrlToBlob(pngDataUrl),
      fileName,
    };
  }

  // Load jsPDF in parallel with rendering high-quality JPEG (faster and ~6x smaller PDF than PNG)
  const [jpegDataUrl, { jsPDF }] = await Promise.all([
    renderCvElementToImageDataUrl(node, 'JPEG'),
    import('jspdf'),
  ]);

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  pdf.addImage(jpegDataUrl, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  const pdfBlob = pdf.output('blob');
  const pdfDataUrl = pdf.output('datauristring');
  const base64 = pdfDataUrl.includes(',')
    ? pdfDataUrl.slice(pdfDataUrl.indexOf(',') + 1)
    : pdfDataUrl;

  return {
    dataUrl: pdfDataUrl,
    base64,
    blob: pdfBlob,
    fileName,
  };
}
