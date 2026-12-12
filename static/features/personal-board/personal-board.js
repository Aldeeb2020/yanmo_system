const endpoint = '/api/personal-board';
const labels = { note: 'ملاحظة', todo: 'قائمة مهام' };
const colors = { sand: 'رملي', rose: 'وردي', mint: 'أخضر فاتح', sky: 'أزرق فاتح', lavender: 'بنفسجي فاتح' };
const numbers = new Intl.NumberFormat('ar-SA-u-nu-latn');
const boardMargin = 16;
const cardWidth = 272;
const positionLimit = 200000;
const taskLimit = 50;
const keyboardDirections = {
  ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

function cardPath(id) {
  return `${endpoint}/${encodeURIComponent(id)}`;
}

function cardTitle(card) {
  return card.title || labels[card.type];
}

function cardColor(card) {
  return Object.hasOwn(colors, card.color) ? card.color : 'sand';
}

function cardButton(context, attribute, label, symbol) {
  return `<button type="button" class="icon-button" ${attribute} aria-label="${label}" title="${label}">${context.icon(symbol, 16)}</button>`;
}

function taskList(context, items) {
  return items.length ? `<ul class="personal-board-task-list">${items.map((item) => `<li><label>
    <input type="checkbox" data-board-task="${context.escape(item.id)}"${item.done ? ' checked' : ''}>
    <span dir="auto">${context.escape(item.text)}</span></label></li>`).join('')}</ul>` : '';
}

function taskProgress(items) {
  if (!items.length) return '';
  const done = items.filter((item) => item.done).length;
  return `<progress value="${done}" max="${items.length}" aria-label="المهام المكتملة"></progress>
    <span>${numbers.format(done)} من ${numbers.format(items.length)}</span>`;
}

function cardMarkup(context, card) {
  const labelId = `personal-board-title-${context.escape(card.id)}`;
  return `<header class="personal-board-card-tools">
    <span class="personal-board-card-type">${context.icon(card.type === 'todo' ? 'check' : 'stickyNote', 16)}${labels[card.type]}</span>
    <div>
      ${cardButton(context, 'data-board-edit', 'تعديل البطاقة', 'pencil')}
      ${cardButton(context, 'data-board-delete', 'حذف البطاقة', 'trash')}
      <button type="button" class="icon-button personal-board-handle" data-board-handle aria-pressed="false"
        aria-label="تحريك البطاقة" aria-describedby="personal-board-move-help" title="تحريك البطاقة"><span aria-hidden="true"></span></button>
    </div>
  </header>
  <div class="personal-board-card-content">
    <h2 id="${labelId}" dir="auto">${context.escape(cardTitle(card))}</h2>
    ${card.body ? `<p dir="auto">${context.escape(card.body)}</p>` : ''}
    ${card.type === 'todo' ? taskList(context, card.items) : ''}
  </div>
  ${card.type === 'todo' ? `<footer class="personal-board-progress" data-board-progress${card.items.length ? '' : ' hidden'}>${taskProgress(card.items)}</footer>` : ''}`;
}

function taskEditorRow(context, item = {}) {
  return `<div class="personal-board-task-editor-row" data-board-editor-row data-item-id="${context.escape(item.id)}">
    <input type="checkbox" data-board-item-done aria-label="تمييز المهمة كمكتملة"${item.done ? ' checked' : ''}>
    <input type="text" data-board-item-text aria-label="نص المهمة" maxlength="240" dir="auto" value="${context.escape(item.text)}" placeholder="اكتب المهمة">
    ${cardButton(context, 'data-board-remove-item', 'إزالة المهمة', 'close')}
  </div>`;
}

function editorForm(context, type, card) {
  const { escape } = context;
  const color = card ? cardColor(card) : type === 'todo' ? 'mint' : 'sand';
  const items = card?.items?.length ? card.items : [{}];
  return `<form data-board-form class="personal-board-form">
    <label>العنوان<input name="title" maxlength="100" dir="auto" value="${escape(card?.title)}" autofocus></label>
    <label>${type === 'todo' ? 'تفاصيل القائمة (اختياري)' : 'نص الملاحظة'}
      <textarea name="body" maxlength="4000" rows="${type === 'todo' ? '2' : '5'}" dir="auto">${escape(card?.body)}</textarea>
    </label>
    ${type === 'todo' ? `<fieldset><legend>المهام</legend><div data-board-editor-items class="personal-board-editor-items">${items.map((item) => taskEditorRow(context, item)).join('')}</div>
      <button type="button" class="button secondary" data-board-add-item${items.length >= taskLimit ? ' disabled' : ''}>${context.icon('plus', 16)}إضافة مهمة</button></fieldset>` : ''}
    <fieldset><legend>لون البطاقة</legend><div class="personal-board-palette">
      ${Object.entries(colors).map(([value, name]) => `<label class="personal-board-swatch" data-board-color="${value}" title="${name}">
        <input type="radio" name="color" value="${value}" aria-label="${name}"${value === color ? ' checked' : ''}><span aria-hidden="true"></span>
      </label>`).join('')}
    </div></fieldset>
    <p class="form-error" role="alert" hidden></p>
    <div class="record-form-actions"><button type="submit" class="button primary">حفظ</button>
      <button type="button" class="button secondary" data-board-cancel>إلغاء</button></div>
  </form>`;
}

function limitPosition(value) {
  return Math.max(0, Math.min(positionLimit, Math.round(value)));
}

function setPosition(element, { x, y }) {
  // The position origin is the top-right of the RTL wall.
  element.style.right = `${x}px`;
  element.style.top = `${y}px`;
}

export async function renderPersonalBoard(context) {
  const { root, icon, api, toast } = context;
  const data = await api(endpoint);
  if (!root.isConnected) return;
  const cards = new Map(data.cards.map((card) => [card.id, card]));
  const elements = new Map();
  const pending = new Set();
  let moving;
  let frontCard;

  const actions = `<div class="personal-board-add">
    <button type="button" class="button primary" data-board-add="note">${icon('plus', 18)}ملاحظة جديدة</button>
    <button type="button" class="button secondary" data-board-add="todo">${icon('check', 18)}قائمة مهام جديدة</button>
  </div>`;
  root.innerHTML = `<section class="personal-board" aria-labelledby="personal-board-heading">
    ${context.featureHeading(
      'لوحة الملاحظات', 'لوحة خاصة بحسابك', actions,
      ['check', 'stickyNote', 'shield'], { id: 'personal-board-heading' },
    )}
    <div class="personal-board-area">
      <div class="personal-board-meta">
        <strong data-board-count></strong>
        <p id="personal-board-move-help">اسحب البطاقة من المقبض، أو اضغط Enter ثم استخدم الأسهم للتحريك وEnter للحفظ.</p>
      </div>
      <div class="personal-board-viewport" data-board-viewport tabindex="0" role="region" aria-label="حائط الملاحظات" dir="rtl">
        <div class="personal-board-surface" data-board-surface>
          <div class="personal-board-empty" data-board-empty>
            <span class="personal-board-empty-icon">${icon('stickyNote', 26)}</span>
            <h2>لوحتك فارغة حاليًا</h2><p>أضف ملاحظة أو قائمة مهام للبدء.</p>
          </div>
        </div>
      </div>
    </div>
    <p class="personal-board-announcement" role="status" data-board-announcement></p>
  </section>`;

  const viewport = root.querySelector('[data-board-viewport]');
  const surface = root.querySelector('[data-board-surface]');
  const empty = root.querySelector('[data-board-empty]');
  const count = root.querySelector('[data-board-count]');
  const help = root.querySelector('#personal-board-move-help');
  const announcement = root.querySelector('[data-board-announcement]');

  function resizeSurface() {
    let width = 0;
    let height = 0;
    for (const card of cards.values()) {
      const element = elements.get(card.id);
      const position = moving?.card.id === card.id ? moving.position : card;
      width = Math.max(width, position.x + cardWidth + boardMargin);
      height = Math.max(height, position.y + element.offsetHeight + boardMargin);
    }
    surface.style.width = `${width}px`;
    surface.style.height = `${height}px`;
  }

  function refreshBoard() {
    empty.hidden = cards.size > 0;
    help.hidden = !cards.size;
    count.textContent = `البطاقات ${numbers.format(cards.size)}`;
    resizeSurface();
  }

  function drawCard(card) {
    let element = elements.get(card.id);
    if (!element) {
      element = document.createElement('article');
      element.className = 'personal-board-card';
      element.dataset.boardCard = card.id;
      element.setAttribute('aria-labelledby', `personal-board-title-${card.id}`);
      surface.append(element);
      elements.set(card.id, element);
    }
    element.dataset.boardColor = cardColor(card);
    element.innerHTML = cardMarkup(context, card);
    setPosition(element, card);
    return element;
  }

  function predictPosition() {
    const columns = Math.max(1, Math.floor((viewport.clientWidth - boardMargin) / (cardWidth + boardMargin)));
    const occupied = [...cards.values()].map(({ id, x, y }) => ({ x, bottom: y + elements.get(id).offsetHeight + boardMargin }));
    let next = { x: boardMargin, y: positionLimit };
    for (let column = 0; column < columns; column++) {
      const x = boardMargin + column * (cardWidth + boardMargin);
      let y = boardMargin;
      for (const card of occupied) {
        if (Math.abs(x - card.x) < cardWidth + boardMargin) y = Math.max(y, card.bottom);
      }
      if (y < next.y) next = { x, y };
    }
    return next;
  }

  function markPending(id, busy) {
    const element = elements.get(id);
    if (busy) pending.add(id);
    else pending.delete(id);
    element?.toggleAttribute('data-board-pending', busy);
    element?.setAttribute('aria-busy', String(busy));
  }

  async function changeCard(card, body, method = 'PATCH') {
    markPending(card.id, true);
    try {
      const saved = await api(cardPath(card.id), { method, body });
      if (method === 'PATCH') cards.set(card.id, saved);
      return saved;
    } finally {
      markPending(card.id, false);
    }
  }

  function focusCard(element, selector) {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    element.querySelector(selector)?.focus({ preventScroll: true });
  }

  function raiseCard(element) {
    if (!element || frontCard === element) return;
    frontCard?.classList.remove('personal-board-front');
    frontCard = element;
    element.classList.add('personal-board-front');
  }

  function editCard(type, card) {
    const dialog = context.dialog(card ? `تعديل ${labels[type]}` : `إضافة ${labels[type]}`, editorForm(context, type, card));
    const form = dialog.querySelector('[data-board-form]');
    const error = form.querySelector('[role="alert"]');
    const submit = form.querySelector('[type="submit"]');
    const rows = form.querySelector('[data-board-editor-items]');
    const add = form.querySelector('[data-board-add-item]');
    const report = (message) => { error.textContent = message; error.hidden = !message; };
    form.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button || submit.disabled) return;
      if (button.hasAttribute('data-board-cancel')) context.closeDialog(dialog);
      if (button === add && rows.children.length < taskLimit) {
        rows.insertAdjacentHTML('beforeend', taskEditorRow(context));
        rows.lastElementChild.querySelector('[data-board-item-text]').focus();
        add.disabled = rows.children.length >= taskLimit;
      }
      if (button.hasAttribute('data-board-remove-item')) {
        const row = button.closest('[data-board-editor-row]');
        const adjacent = row.nextElementSibling || row.previousElementSibling;
        row.remove();
        add.disabled = false;
        (adjacent?.querySelector('[data-board-item-text]') || add).focus();
      }
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submit.disabled || (card && pending.has(card.id))) return;
      const values = new FormData(form);
      const items = [...form.querySelectorAll('[data-board-editor-row]')].map((row) => ({
        id: row.dataset.itemId || undefined,
        text: row.querySelector('[data-board-item-text]').value.trim(),
        done: row.querySelector('[data-board-item-done]').checked,
      })).filter((item) => item.text);
      const body = { title: values.get('title').trim(), body: values.get('body').trim(), color: values.get('color'), items };
      if (!body.title && !body.body && !items.length) {
        report('اكتب عنوانًا أو محتوى للبطاقة.');
        form.elements.title.focus();
        return;
      }
      submit.disabled = true;
      report('');
      try {
        const saved = card ? await changeCard(card, body) : await api(endpoint, { method: 'POST', body: { ...body, type, ...predictPosition() } });
        if (!root.isConnected) return;
        cards.set(saved.id, saved);
        const element = drawCard(saved);
        refreshBoard();
        context.closeDialog(dialog);
        focusCard(element, '[data-board-edit]');
        toast(card ? 'تم حفظ البطاقة.' : 'تمت إضافة البطاقة.');
      } catch (error) {
        if (root.isConnected && dialog.open) report(error.message);
        else if (root.isConnected) toast(error.message, 'error');
      } finally {
        submit.disabled = false;
      }
    });
  }

  function removeCard(card) {
    const dialog = context.dialog('حذف البطاقة', `<form class="personal-board-form">
      <p>هل تريد حذف بطاقة «${context.escape(cardTitle(card))}» نهائيًا؟</p><p class="form-error" role="alert" hidden></p>
      <div class="record-form-actions"><button type="button" class="button secondary" data-board-cancel autofocus>إلغاء</button>
        <button type="submit" class="button danger">حذف</button></div></form>`);
    const form = dialog.querySelector('form');
    const submit = form.querySelector('[type="submit"]');
    form.querySelector('[data-board-cancel]').addEventListener('click', () => context.closeDialog(dialog));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submit.disabled || pending.has(card.id)) return;
      submit.disabled = true;
      try {
        await changeCard(card, undefined, 'DELETE');
        if (!root.isConnected) return;
        elements.get(card.id).remove();
        elements.delete(card.id);
        cards.delete(card.id);
        refreshBoard();
        context.closeDialog(dialog);
        (surface.querySelector('[data-board-edit]') || root.querySelector('[data-board-add]')).focus();
        toast('تم حذف البطاقة.');
      } catch (error) {
        if (!root.isConnected) return;
        if (!dialog.open) toast(error.message, 'error');
        else {
          const message = dialog.querySelector('[role="alert"]');
          message.hidden = false;
          message.textContent = error.message;
        }
      } finally {
        submit.disabled = false;
      }
    });
  }

  function startMove(card, handle, pointer = null) {
    if (moving || pending.has(card.id)) return false;
    moving = { card, handle, position: { x: card.x, y: card.y }, pointer };
    handle.setAttribute('aria-pressed', 'true');
    elements.get(card.id).classList.add('personal-board-moving');
    return true;
  }

  function moveTo(x, y) {
    moving.position = { x: limitPosition(x), y: limitPosition(y) };
    setPosition(elements.get(moving.card.id), moving.position);
    resizeSurface();
  }

  async function endMove(save) {
    if (!moving) return;
    const { card, handle, position } = moving;
    moving = null;
    const element = elements.get(card.id);
    element.classList.remove('personal-board-moving');
    handle.setAttribute('aria-pressed', 'false');
    if (!save || (card.x === position.x && card.y === position.y)) {
      setPosition(element, card);
      resizeSurface();
      return;
    }
    try {
      const saved = await changeCard(card, position);
      if (root.isConnected) {
        setPosition(element, saved);
        announcement.textContent = 'تم حفظ موضع البطاقة.';
      }
    } catch (error) {
      if (root.isConnected) {
        setPosition(element, card);
        toast(error.message, 'error');
      }
    } finally {
      if (root.isConnected) resizeSurface();
    }
  }

  function toggleKeyboardMove(card, handle) {
    if (moving?.handle === handle && !moving.pointer) void endMove(true);
    else if (startMove(card, handle)) {
      announcement.textContent = 'استخدم الأسهم للتحريك، واضغط Enter للحفظ أو Escape للإلغاء.';
    }
  }

  root.querySelectorAll('[data-board-add]').forEach((button) => {
    button.addEventListener('click', () => editCard(button.dataset.boardAdd));
  });

  viewport.addEventListener('click', (event) => {
    const id = event.target.closest('[data-board-card]')?.dataset.boardCard;
    const card = cards.get(id);
    if (!card || pending.has(id)) return;
    const handle = event.target.closest('[data-board-handle]');
    if (handle && event.detail === 0) toggleKeyboardMove(card, handle);
    if (moving?.card.id === id) return;
    if (event.target.closest('[data-board-edit]')) editCard(card.type, card);
    if (event.target.closest('[data-board-delete]')) removeCard(card);
  });

  viewport.addEventListener('change', async (event) => {
    const checkbox = event.target.closest('[data-board-task]');
    if (!checkbox) return;
    const element = checkbox.closest('[data-board-card]');
    const card = cards.get(element.dataset.boardCard);
    const original = card.items.find((item) => item.id === checkbox.dataset.boardTask);
    if (pending.has(card.id) || moving?.card.id === card.id) {
      checkbox.checked = original.done;
      return;
    }
    const items = card.items.map((item) => item === original ? { ...item, done: checkbox.checked } : item);
    try {
      const saved = await changeCard(card, { items });
      if (root.isConnected) {
        checkbox.checked = saved.items.find((item) => item.id === original.id).done;
        element.querySelector('[data-board-progress]').innerHTML = taskProgress(saved.items);
      }
    } catch (error) {
      if (root.isConnected) {
        checkbox.checked = original.done;
        toast(error.message, 'error');
      }
    }
  });

  viewport.addEventListener('pointerdown', (event) => {
    raiseCard(event.target.closest('[data-board-card]'));
    const handle = event.target.closest('[data-board-handle]');
    if (!handle || !event.isPrimary || event.button !== 0) return;
    const card = cards.get(handle.closest('[data-board-card]').dataset.boardCard);
    if (!startMove(card, handle, {
      id: event.pointerId, x: event.clientX, y: event.pageY, left: viewport.scrollLeft,
    })) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(event.pointerId);
  });
  function pointerPosition(event) {
    if (moving?.pointer?.id !== event.pointerId) return;
    const { card, pointer } = moving;
    moveTo(card.x - (event.clientX - pointer.x + viewport.scrollLeft - pointer.left),
      card.y + event.pageY - pointer.y);
  }
  viewport.addEventListener('pointermove', pointerPosition);
  viewport.addEventListener('pointerup', (event) => {
    if (moving?.pointer?.id !== event.pointerId) return;
    pointerPosition(event);
    void endMove(true);
  });
  const cancelPointer = (event) => {
    if (moving?.pointer?.id === event.pointerId) void endMove(false);
  };
  viewport.addEventListener('pointercancel', cancelPointer);
  viewport.addEventListener('lostpointercapture', cancelPointer);

  viewport.addEventListener('keydown', (event) => {
    const handle = event.target.closest('[data-board-handle]');
    if (!handle) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) toggleKeyboardMove(cards.get(handle.closest('[data-board-card]').dataset.boardCard), handle);
    } else if (moving?.handle === handle && !moving.pointer) {
      if (event.key === 'Escape') {
        event.preventDefault();
        void endMove(false);
        announcement.textContent = 'تم إلغاء تحريك البطاقة.';
      } else if (Object.hasOwn(keyboardDirections, event.key)) {
        event.preventDefault();
        const [x, y] = keyboardDirections[event.key];
        const distance = event.shiftKey ? 40 : 10;
        moveTo(moving.position.x + x * distance, moving.position.y + y * distance);
        elements.get(moving.card.id).scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  });
  viewport.addEventListener('focusout', (event) => {
    if (moving?.handle === event.target && !moving.pointer) void endMove(false);
  });
  viewport.addEventListener('focusin', (event) => raiseCard(event.target.closest('[data-board-card]')));

  const byLastUpdate = [...cards.values()].sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  for (const card of byLastUpdate) drawCard(card);
  refreshBoard();
  document.fonts.ready.then(() => { if (root.isConnected) resizeSurface(); });
}
