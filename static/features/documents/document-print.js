export async function printDocument(title, images, signal) {
  if (document.body.classList.contains('document-printing')) throw new Error('انتظر حتى تنتهي الطباعة الحالية.');
  const job = document.createElement('article');
  job.className = 'document-print-job';
  const originalTitle = document.title;
  document.body.classList.add('document-printing');
  document.body.append(job);

  function cleanup() {
    window.removeEventListener('afterprint', cleanup);
    document.title = originalTitle;
    document.body.classList.remove('document-printing');
    job.remove();
  }

  try {
    for await (const source of images) {
      signal?.throwIfAborted();
      const page = document.createElement('img');
      page.src = source;
      await page.decode();
      job.append(page);
    }
    signal?.throwIfAborted();
    if (!job.childElementCount) throw new Error('لا توجد صفحات للطباعة.');
    document.title = title;
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
