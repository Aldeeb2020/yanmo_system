import { AnnotationMode, GlobalWorkerOptions, getDocument } from '/pdfjs/pdf.min.mjs';
import { printDocument } from '/document-print.js';

const library = new URL('/pdfjs/', import.meta.url);
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', library).href;

export async function mountPdfPreview(container, source, { printButton, title } = {}) {
  const dialog = container.closest('dialog');
  if (!dialog?.open) return;
  container.innerHTML = `<div class="document-pdf-toolbar" hidden>
    <button type="button" class="button secondary" data-pdf-previous>الصفحة السابقة</button>
    <span data-pdf-position>صفحة 1</span>
    <button type="button" class="button secondary" data-pdf-next>الصفحة التالية</button>
  </div>
  <p data-pdf-status role="status">جارٍ عرض معاينة PDF…</p>
  <canvas data-pdf-page dir="ltr" role="img" hidden></canvas>`;
  const toolbar = container.querySelector('.document-pdf-toolbar');
  const previous = toolbar.querySelector('[data-pdf-previous]');
  const next = toolbar.querySelector('[data-pdf-next]');
  const position = toolbar.querySelector('[data-pdf-position]');
  const status = container.querySelector('[data-pdf-status]');
  const canvas = container.querySelector('canvas');
  const request = new AbortController();
  let loading;
  let rendering;
  let document;
  let pageNumber;
  let closed = false;
  let printRendering;

  dialog.addEventListener('close', () => {
    closed = true;
    request.abort();
    rendering?.cancel();
    printRendering?.cancel();
    loading?.destroy().catch(() => {});
    canvas.width = 0;
    canvas.height = 0;
  }, { once: true });

  function showError(error) {
    if (closed) return;
    status.className = 'form-error';
    status.textContent = error?.name === 'PasswordException'
      ? 'ملف PDF محمي بكلمة مرور. يمكنك تنزيله وفتحه لإدخالها.'
      : 'تعذّر عرض ملف PDF هنا.';
    status.hidden = false;
  }

  async function showPage(number) {
    pageNumber = number;
    position.textContent = `صفحة ${number} من ${document.numPages}`;
    previous.disabled = true;
    next.disabled = true;
    status.className = '';
    status.textContent = 'جارٍ عرض الصفحة…';
    status.hidden = false;
    canvas.hidden = true;
    try {
      const page = await document.getPage(number);
      if (closed) return;
      const pageSize = page.getViewport({ scale: 1 });
      const width = Math.max(1, container.clientWidth);
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const scale = Math.min(width * pixelRatio / pageSize.width, 4096 / pageSize.width, 4096 / pageSize.height,
        Math.sqrt(8_000_000 / (pageSize.width * pageSize.height)));
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      canvas.style.width = `${Math.min(width, canvas.width / pixelRatio)}px`;
      canvas.setAttribute('aria-label', position.textContent);
      rendering = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
      await rendering.promise;
      page.cleanup();
      if (!closed) {
        status.hidden = true;
        canvas.hidden = false;
      }
    } catch (error) {
      showError(error);
    } finally {
      rendering = null;
      previous.disabled = number === 1;
      next.disabled = number === document.numPages;
    }
  }

  async function* printPages() {
    const sheet = container.ownerDocument.createElement('canvas');
    // PDF.js positions glyphs itself. Inheriting RTL here shifts Arabic text out of place.
    sheet.dir = 'ltr';
    try {
      for (let number = 1; number <= document.numPages; number++) {
        request.signal.throwIfAborted();
        const page = await document.getPage(number);
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2, 2800 / size.width, 2800 / size.height) });
        sheet.width = Math.ceil(viewport.width);
        sheet.height = Math.ceil(viewport.height);
        printRendering = page.render({ canvas: sheet, viewport, intent: 'print', annotationMode: AnnotationMode.DISABLE });
        await printRendering.promise;
        if (number !== pageNumber) page.cleanup();
        yield sheet.toDataURL('image/jpeg', .94);
      }
    } finally {
      printRendering = null;
      sheet.width = 0;
      sheet.height = 0;
    }
  }

  async function printPreview() {
    printButton.disabled = true;
    status.className = '';
    status.textContent = 'جارٍ تجهيز الصفحات للطباعة…';
    status.hidden = false;
    try {
      await printDocument(title, printPages(), request.signal);
      status.hidden = true;
    } catch (error) {
      if (!closed) {
        status.className = 'form-error';
        status.textContent = 'تعذّرت طباعة المستند. جرّب مرة أخرى.';
      }
    } finally {
      printButton.disabled = false;
    }
  }

  try {
    const response = await fetch(source, { signal: request.signal, credentials: 'same-origin', redirect: 'error' });
    const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (!response.ok || mime !== 'application/pdf') throw new Error('PDF unavailable');
    const data = await response.arrayBuffer();
    if (closed) return;
    loading = getDocument({
      data,
      cMapUrl: new URL('cmaps/', library).href,
      iccUrl: new URL('iccs/', library).href,
      standardFontDataUrl: new URL('standard_fonts/', library).href,
      wasmUrl: new URL('wasm/', library).href,
      isEvalSupported: false,
    });
    document = await loading.promise;
    if (closed) return;
    toolbar.hidden = document.numPages < 2;
    previous.addEventListener('click', () => showPage(pageNumber - 1));
    next.addEventListener('click', () => showPage(pageNumber + 1));
    await showPage(1);
    if (printButton && !closed) {
      printButton.disabled = false;
      printButton.addEventListener('click', printPreview);
    }
  } catch (error) {
    showError(error);
  }
}
