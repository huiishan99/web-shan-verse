import { navigate } from 'astro:transitions/client';

function isPlainClick(event: MouseEvent) {
  return event.button === 0 && !event.defaultPrevented
    && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
}

// Keep the return path on this history entry only. Shared URLs and new tabs
// still have the ordinary localized Blog link, without any reader state.
function bindReturnLink(signal: AbortSignal) {
  const back = document.querySelector<HTMLAnchorElement>('.post-footer .back-link');
  const from = history.state?.journalFrom;
  if (!back || typeof from !== 'string' || !from.startsWith(back.pathname)) return;
  back.href = from;
  back.addEventListener('click', event => {
    if (!isPlainClick(event) || history.length < 2) return;
    event.preventDefault();
    history.back();
  }, { signal });
}

function bindJournal(journal: HTMLElement, signal: AbortSignal) {
  const index = journal.querySelector<HTMLDetailsElement>('.j-index');
  if (index) {
    const dismiss = (event: Event) => {
      if (index.open && event.target instanceof Node && !index.contains(event.target)) {
        index.open = false;
      }
    };
    document.addEventListener('pointerdown', dismiss, { signal, passive: true });
    document.addEventListener('focusin', dismiss, { signal });
    index.addEventListener('keydown', event => {
      if (event.key === 'Escape' && index.open) {
        index.open = false;
        index.querySelector('summary')?.focus();
      }
    }, { signal });
  }

  journal.addEventListener('click', event => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('.j-entry-link');
    if (!link) return;
    event.preventDefault();
    void navigate(link.href, { sourceElement: link, state: { journalFrom: location.pathname } });
  }, { signal });

  const entries = Array.from(journal.querySelectorAll<HTMLElement>('.j-entry'));
  const header = document.querySelector('.site-header');
  let active: HTMLElement | undefined;
  let frame = 0;
  function update() {
    frame = 0;
    const top = (header?.getBoundingClientRect().bottom ?? 0) + Math.min(110, innerHeight * 0.12);
    let current = entries[0];
    for (const entry of entries) {
      if (entry.getBoundingClientRect().top > top) break;
      current = entry;
    }
    if (current === active) return;
    active?.classList.remove('is-current');
    active = current;
    active?.classList.add('is-current');
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  update();
  window.addEventListener('scroll', schedule, { passive: true, signal });
  window.addEventListener('resize', schedule, { signal });
  signal.addEventListener('abort', () => cancelAnimationFrame(frame), { once: true });
}

document.addEventListener('astro:page-load', () => {
  const journal = document.querySelector<HTMLElement>('[data-journal]');
  if (!journal && !document.querySelector('.blog-post')) return;
  const controller = new AbortController();
  if (journal) bindJournal(journal, controller.signal);
  else bindReturnLink(controller.signal);
  document.addEventListener('astro:before-swap', () => controller.abort(), { once: true });
});
