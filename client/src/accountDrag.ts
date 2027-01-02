// Keep the DOM order fixed during a gesture. Only a valid drop changes the ledger.
export function startAccountDrag(
  button: HTMLButtonElement,
  event: PointerEvent,
  from: number,
  suppressClick: () => void,
  commit: (to: number) => void,
) {
  const list = button.closest("ul")!;
  const page = list.closest<HTMLElement>(".subpage")!;
  const rows = Array.from(list.querySelectorAll<HTMLButtonElement>("li > button"));
  const { pointerId, clientX: startX, clientY: startY } = event;
  const controller = new AbortController();
  const { signal } = controller;
  let active = false;
  let moved = false;
  let x = startX, y = startY;
  let frame = 0;
  let target = from;
  const initialScroll = page.scrollTop;
  const nav = document.querySelector("nav");
  const bottom = () => Math.min(page.getBoundingClientRect().bottom,
    nav?.getBoundingClientRect().top ?? innerHeight);

  function position() {
    const box = list.getBoundingClientRect();
    const height = box.height / rows.length;
    if (x < box.left || x >= box.right || y < Math.max(0, box.top) ||
        y >= Math.min(box.bottom, bottom()) || !height) return -1;
    return Math.floor((y - box.top) / height);
  }

  function paint() {
    const to = moved ? position() : from;
    const offset = y - startY + page.scrollTop - initialScroll;
    button.style.transform = `translateY(${offset}px)`;
    if (target === to) return;
    target = to;
    button.style.opacity = to < 0 ? "0.45" : "";
    rows.forEach((row, i) => {
      if (row === button) return;
      const shift = to < 0 ? 0 : i > from && i <= to ? -1 : i < from && i >= to ? 1 : 0;
      row.style.transform = shift ? `translateY(${shift * 100}%)` : "";
    });
  }

  function scroll() {
    frame = 0;
    if (!active || !moved) return;
    const box = list.getBoundingClientRect();
    const limit = bottom();
    if (x < box.left || x >= box.right || y < 0 || y >= limit) return;
    const speed = y < 48 ? -Math.ceil((48 - y) / 5)
      : y > limit - 48 ? Math.ceil((y - limit + 48) / 5) : 0;
    if (speed && (speed < 0 ? box.top < 0 : box.bottom > limit)) {
      const before = page.scrollTop;
      page.scrollTop += speed;
      if (before !== page.scrollTop) {
        paint();
        frame = requestAnimationFrame(scroll);
      }
    }
  }

  function finish() {
    if (signal.aborted) return;
    controller.abort();
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
    if (active) {
      delete button.dataset.sorting;
      button.style.opacity = "";
      rows.forEach(row => row.style.transform = "");
    }
  }
  function cancel() {
    if (!signal.aborted) suppressClick();
    finish();
  }
  const timer = window.setTimeout(() => {
    if (page.scrollTop !== initialScroll || !button.isConnected) return cancel();
    active = true;
    suppressClick();
    button.dataset.sorting = "true";
  }, 420);

  button.setPointerCapture(pointerId);
  // Touch scrolling stays native unless the hold has already completed.
  button.addEventListener("touchmove", e => {
    if (active && e.cancelable) e.preventDefault();
  }, { passive: false, signal });
  button.addEventListener("pointermove", e => {
    if (e.pointerId !== pointerId) return;
    x = e.clientX;
    y = e.clientY;
    if (Math.hypot(x - startX, y - startY) > 7) moved = true;
    if (!active) {
      if (moved) cancel();
      return;
    }
    paint();
    if (!frame) frame = requestAnimationFrame(scroll);
  }, { signal });
  button.addEventListener("pointerup", e => {
    if (e.pointerId !== pointerId) return;
    x = e.clientX;
    y = e.clientY;
    const to = position();
    finish();
    if (active && moved && to >= 0 && to !== from) commit(to);
  }, { signal });
  button.addEventListener("pointercancel", cancel, { signal });
  button.addEventListener("lostpointercapture", cancel, { signal });
  window.addEventListener("blur", cancel, { signal });
  window.addEventListener("resize", cancel, { signal });
  document.addEventListener("visibilitychange", cancel, { signal });
  document.addEventListener("pointerdown", e => {
    if (e.pointerId !== pointerId) cancel();
  }, { signal, capture: true });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }
  }, { signal, capture: true });
  return cancel;
}
