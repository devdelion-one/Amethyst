import { discordAsk } from './discord.ts';

type DocEntry = { title: string; html: string };
type GalleryItem = { shot: string; title: string; cap: string };

const $ = <T extends Element = HTMLElement>(q: string, el: ParentNode = document): T | null => el.querySelector<T>(q);
const $$ = <T extends Element = HTMLElement>(q: string, el: ParentNode = document): T[] => [...el.querySelectorAll<T>(q)];

let docsCache: Record<string, DocEntry> | null = null;
async function loadDocs(): Promise<Record<string, DocEntry>> {
  if (!docsCache) {
    const mod = await import('./docs-data.ts');
    docsCache = mod.DOCS as Record<string, DocEntry>;
  }
  return docsCache;
}

if ((window as unknown as { amethyst?: { desktop?: boolean } }).amethyst?.desktop) {
  const go = $('#site-go');
  if (go) go.hidden = false;
  $('#site-privacy')?.remove();
  $('#site-download-link')?.remove();
}

discordAsk();
for (const a of $$('.site-dl')) a.addEventListener('click', () => navigator.sendBeacon('/hit?e=download'));

const root = document.documentElement;
const THEME_ORDER = ['ink', 'ink-light', 'paper'] as const;
const THEME_COLORS: Record<string, string> = {
  ink: '#111113',
  'ink-light': '#f5f4f0',
  paper: '#ede6d6',
};
const THEME_LABELS: Record<string, string> = {
  ink: 'Ink',
  'ink-light': 'Light',
  paper: 'Paper',
};
const themeBtns = $$<HTMLButtonElement>('[data-theme-set]');
const themeMeta = $<HTMLMetaElement>('meta[name="theme-color"]');
const mobThemeBtn = $<HTMLButtonElement>('#mob-theme-btn');

const applyTheme = (name: string) => {
  const valid = THEME_ORDER.includes(name as (typeof THEME_ORDER)[number]) ? name : 'ink';
  root.setAttribute('data-theme', valid);
  if (themeMeta) themeMeta.content = THEME_COLORS[valid] || '#111113';
  for (const b of themeBtns) b.setAttribute('aria-pressed', String(b.dataset.themeSet === valid));
  if (mobThemeBtn) {
    const idx = THEME_ORDER.indexOf(valid as (typeof THEME_ORDER)[number]);
    const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
    const label = `Theme: ${THEME_LABELS[valid]}. Switch to ${THEME_LABELS[next]}`;
    mobThemeBtn.setAttribute('aria-label', label);
    mobThemeBtn.title = label;
  }
};

const saveTheme = (name: string) => {
  try {
    localStorage.setItem('amethyst-site-theme', name);
  } catch {}
};

let initialTheme = 'ink';
try {
  const saved = localStorage.getItem('amethyst-site-theme');
  if (saved && THEME_ORDER.includes(saved as (typeof THEME_ORDER)[number])) initialTheme = saved;
} catch {}
applyTheme(initialTheme);

for (const btn of themeBtns) {
  btn.addEventListener('click', () => {
    const next = btn.dataset.themeSet || 'ink';
    applyTheme(next);
    saveTheme(next);
  });
}

mobThemeBtn?.addEventListener('click', () => {
  const cur = root.getAttribute('data-theme') || 'ink';
  const idx = THEME_ORDER.indexOf(cur as (typeof THEME_ORDER)[number]);
  const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
  applyTheme(next);
  saveTheme(next);
});

const topbar = $<HTMLElement>('#topbar');
const toTop = $<HTMLButtonElement>('#to-top');
const mobMenuBtn = $<HTMLButtonElement>('#mob-menu-btn');
const mobileNav = $<HTMLElement>('#mobile-nav');

const setMobileNavOpen = (open: boolean) => {
  if (!mobMenuBtn || !mobileNav) return;
  mobileNav.hidden = !open;
  mobMenuBtn.setAttribute('aria-expanded', String(open));
  mobMenuBtn.classList.toggle('is-open', open);
  if (open && topbar) topbar.classList.remove('is-hidden');
};

if (mobMenuBtn && mobileNav) {
  mobMenuBtn.addEventListener('click', () => setMobileNavOpen(mobileNav.hidden));
  for (const link of $$<HTMLAnchorElement>('a:not(.site-discord)', mobileNav)) {
    link.addEventListener('click', () => setMobileNavOpen(false));
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !mobileNav.hidden && !document.querySelector('.discord-ask')) {
      setMobileNavOpen(false);
      mobMenuBtn.focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!mobileNav.hidden && topbar && !topbar.contains(e.target as Node) && !document.querySelector('.discord-ask')) {
      setMobileNavOpen(false);
    }
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 960 && !mobileNav.hidden) setMobileNavOpen(false);
  });
}

if (topbar && toTop) {
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let headerHidden = false;
  let lastY = window.scrollY;

  const setHeaderHidden = (hide: boolean) => {
    if (hide && mobileNav && !mobileNav.hidden) return;
    headerHidden = hide;
    topbar.classList.toggle('is-hidden', hide);
    toTop.classList.toggle('show', hide && window.scrollY > 120);
  };
  topbar.addEventListener('focusin', () => setHeaderHidden(false));
  toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' }));

  let hdrFrame = 0;
  window.addEventListener(
    'scroll',
    () => {
      if (hdrFrame) return;
      hdrFrame = requestAnimationFrame(() => {
        hdrFrame = 0;
        const y = window.scrollY;
        if (Math.abs(y - lastY) < 6) {
          toTop.classList.toggle('show', headerHidden && y > 120);
          return;
        }
        if (y > lastY && y > 48 && (!mobileNav || mobileNav.hidden)) setHeaderHidden(true);
        else if (y < lastY) setHeaderHidden(false);
        lastY = y;
      });
    },
    { passive: true }
  );
}

const scrollTabIntoBar = (btn: HTMLElement) => {
  const bar = btn.parentElement;
  if (!bar || bar.scrollWidth <= bar.clientWidth) return;
  const target = btn.offsetLeft - (bar.clientWidth - btn.offsetWidth) / 2;
  const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  bar.scrollTo({ left: Math.max(0, target), behavior });
};

const heroPills = $$<HTMLButtonElement>('[data-hero-pill]');
const heroStageImg = $<HTMLImageElement>('#hero-stage-img');
const heroStageBtn = $<HTMLButtonElement>('#hero-stage-btn');
const heroStageCap = $('#hero-stage-cap');
const heroStageLink = $<HTMLAnchorElement>('#hero-stage-link');

if (heroPills.length) {
  let heroIndex = 0;
  const setHeroPill = (next: number, focus = false) => {
    heroIndex = (next + heroPills.length) % heroPills.length;
    const pill = heroPills[heroIndex];
    heroPills.forEach((btn, i) => {
      const active = i === heroIndex;
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    });
    if (focus) pill.focus();
    scrollTabIntoBar(pill);
    const shot = pill.dataset.shot || '';
    const title = pill.dataset.title || '';
    const cap = pill.dataset.cap || '';
    const href = pill.dataset.href || '#agents';
    if (heroStageImg && shot) {
      heroStageImg.src = shot;
      heroStageImg.alt = `${title} in Amethyst`;
    }
    if (heroStageBtn) {
      heroStageBtn.dataset.shot = shot;
      heroStageBtn.dataset.title = title;
      heroStageBtn.dataset.cap = cap;
    }
    if (heroStageCap) heroStageCap.textContent = cap;
    if (heroStageLink) heroStageLink.href = href;
  };
  heroPills.forEach((pill, i) => {
    pill.addEventListener('click', () => setHeroPill(i));
    pill.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setHeroPill(i + 1, true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setHeroPill(i - 1, true);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setHeroPill(0, true);
      } else if (e.key === 'End') {
        e.preventDefault();
        setHeroPill(heroPills.length - 1, true);
      }
    });
  });
}

const shotTiles = $$<HTMLButtonElement>('.tile.has-shot');
const galleryMap = new Map<string, GalleryItem>();
const registerShot = (shot: string | undefined, title: string | undefined, cap: string | undefined) => {
  if (!shot || galleryMap.has(shot)) return;
  galleryMap.set(shot, { shot, title: title || '', cap: cap || '' });
};
for (const pill of heroPills) registerShot(pill.dataset.shot, pill.dataset.title, pill.dataset.cap);
for (const acc of $$<HTMLButtonElement>('.acc-btn[data-src]')) registerShot(acc.dataset.src, acc.dataset.title, acc.dataset.cap);
for (const tile of shotTiles) registerShot(tile.dataset.shot, tile.dataset.title, tile.dataset.cap);
const gallery = [...galleryMap.values()];

const lightbox = $<HTMLDialogElement>('#lightbox');
const lbImg = $<HTMLImageElement>('#lb-img');
const lbTitle = $('#lb-title');
const lbCap = $('#lb-cap');
const lbCount = $('#lb-count');
let currentShot = 0;
let loadSeq = 0;

function openShotByIndex(index: number) {
  if (!lightbox || !lbImg || !lbTitle || !lbCap || !lbCount || !gallery.length) return;
  currentShot = (index + gallery.length) % gallery.length;
  const item = gallery[currentShot];
  const seq = ++loadSeq;
  lbTitle.textContent = item.title;
  lbCap.textContent = item.cap;
  lbCount.textContent = `${String(currentShot + 1).padStart(2, '0')} / ${String(gallery.length).padStart(2, '0')}`;
  lbImg.classList.add('loading');
  lbImg.removeAttribute('src');
  if (!lightbox.open) lightbox.showModal();
  const preload = new Image();
  preload.onload = () => {
    if (seq !== loadSeq) return;
    lbImg.src = item.shot;
    lbImg.alt = `${item.title} in Amethyst`;
    lbImg.classList.remove('loading');
  };
  preload.onerror = () => {
    if (seq !== loadSeq) return;
    lbCap.textContent = 'Preview unavailable.';
    lbImg.alt = 'Preview unavailable';
    lbImg.classList.remove('loading');
  };
  preload.src = item.shot;
}

function closeShot() {
  loadSeq++;
  lightbox?.close();
  if (lbImg) {
    lbImg.classList.add('loading');
    lbImg.removeAttribute('src');
  }
}

for (const tile of shotTiles) {
  tile.addEventListener('click', () => {
    const idx = gallery.findIndex((g) => g.shot === tile.dataset.shot);
    openShotByIndex(idx >= 0 ? idx : 0);
  });
}
$('#lb-prev')?.addEventListener('click', () => openShotByIndex(currentShot - 1));
$('#lb-next')?.addEventListener('click', () => openShotByIndex(currentShot + 1));
$('#lb-close')?.addEventListener('click', closeShot);
lightbox?.addEventListener('click', (e) => {
  if (e.target === lightbox) closeShot();
});
lightbox?.addEventListener('cancel', () => {
  loadSeq++;
  if (lbImg) {
    lbImg.classList.add('loading');
    lbImg.removeAttribute('src');
  }
});
lightbox?.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') openShotByIndex(currentShot - 1);
  else if (e.key === 'ArrowRight') openShotByIndex(currentShot + 1);
});

const docTiles = $$<HTMLButtonElement>('.doc-tile[data-doc]');
const docModal = $<HTMLDialogElement>('#doc-modal');
const docTitle = $('#doc-title');
const docBody = $('#doc-body');
const docCount = $('#doc-count');
let currentDoc = 0;
let docSeq = 0;

async function openDoc(index: number) {
  if (!docModal || !docTitle || !docBody || !docCount || !docTiles.length) return;
  currentDoc = (index + docTiles.length) % docTiles.length;
  const seq = ++docSeq;
  const tile = docTiles[currentDoc];
  const id = tile.dataset.doc || '';
  docCount.textContent = `${String(currentDoc + 1).padStart(2, '0')} / ${String(docTiles.length).padStart(2, '0')}`;
  docTitle.textContent = tile.querySelector('b')?.firstChild?.textContent?.trim() || 'Guide';
  docBody.textContent = 'Loading guide...';
  if (!docModal.open) docModal.showModal();
  try {
    const docs = await loadDocs();
    if (seq !== docSeq) return;
    const doc = docs[id];
    if (!doc) {
      docBody.textContent = 'Guide not found.';
      return;
    }
    docTitle.textContent = doc.title;
    docBody.innerHTML = doc.html;
    docBody.scrollTop = 0;
  } catch {
    if (seq !== docSeq) return;
    docBody.textContent = 'Could not load guide.';
  }
}

docTiles.forEach((tile, i) => tile.addEventListener('click', () => openDoc(i)));
$('#doc-prev')?.addEventListener('click', () => openDoc(currentDoc - 1));
$('#doc-next')?.addEventListener('click', () => openDoc(currentDoc + 1));
$('#doc-close')?.addEventListener('click', () => {
  docSeq++;
  docModal?.close();
});
docModal?.addEventListener('click', (e) => {
  if (e.target === docModal) {
    docSeq++;
    docModal.close();
  }
});
docModal?.addEventListener('cancel', () => {
  docSeq++;
});
docModal?.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const scrollEl = (e.target as HTMLElement | null)?.closest('pre, table');
  if (scrollEl && scrollEl.scrollWidth > scrollEl.clientWidth) return;
  if (e.key === 'ArrowLeft') openDoc(currentDoc - 1);
  else openDoc(currentDoc + 1);
});

for (const group of $$<HTMLElement>('[data-showcase]')) {
  const key = group.dataset.showcase;
  const frame = $<HTMLButtonElement>(`[data-showcase-img="${key}"]`, group);
  const img = frame ? $<HTMLImageElement>('img', frame) : null;
  const items = $$<HTMLElement>('.acc-item', group);
  for (const item of items) {
    const btn = $<HTMLButtonElement>('.acc-btn', item);
    if (!btn) continue;
    btn.addEventListener('click', () => {
      for (const i of items) {
        const active = i === item;
        i.classList.toggle('open', active);
        $<HTMLButtonElement>('.acc-btn', i)?.setAttribute('aria-expanded', String(active));
      }
      if (btn.dataset.src && img && frame) {
        img.src = btn.dataset.src;
        img.alt = `${btn.dataset.title || ''} in Amethyst`;
        frame.dataset.shot = btn.dataset.src;
        frame.dataset.title = btn.dataset.title || '';
        frame.dataset.cap = btn.dataset.cap || '';
      }
    });
  }
}

const ueTabs = $$<HTMLButtonElement>('[data-ue-tab]');
const ueSlides = $$<HTMLElement>('[data-ue-slide]');
const ueCounter = $('#ue-counter');
if (ueTabs.length && ueSlides.length) {
  let ueIndex = 0;
  const setUeSlide = (next: number, focus = false) => {
    ueIndex = (next + ueSlides.length) % ueSlides.length;
    ueTabs.forEach((tab, i) => {
      const active = i === ueIndex;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    if (focus) ueTabs[ueIndex].focus();
    scrollTabIntoBar(ueTabs[ueIndex]);
    ueSlides.forEach((slide, i) => slide.classList.toggle('active', i === ueIndex));
    if (ueCounter) ueCounter.textContent = `${ueIndex + 1} / ${ueSlides.length}`;
  };
  ueTabs.forEach((tab, i) => {
    tab.addEventListener('click', () => setUeSlide(i));
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setUeSlide(i + 1, true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setUeSlide(i - 1, true);
      } else if (e.key === 'Home') {
        e.preventDefault();
        setUeSlide(0, true);
      } else if (e.key === 'End') {
        e.preventDefault();
        setUeSlide(ueSlides.length - 1, true);
      }
    });
  });
  $('#ue-prev')?.addEventListener('click', () => setUeSlide(ueIndex - 1));
  $('#ue-next')?.addEventListener('click', () => setUeSlide(ueIndex + 1));
}
