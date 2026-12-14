// motion.js: scroll reveals, staggered pop-ins, the assembling wordmark and
// the photo parallax for the home page. Everything is skipped for people who
// ask for reduced motion; the CSS then shows the final state straight away.

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Copies data-i (stagger index) into the --i custom property.
function setIndexes(root = document) {
  root.querySelectorAll('[data-i]').forEach((el) => el.style.setProperty('--i', el.dataset.i));
}

// Adds .is-in when an element scrolls into view, once.
function observe(selector) {
  const els = document.querySelectorAll(selector);
  if (reduced() || !('IntersectionObserver' in window)) {
    els.forEach((el) => el.classList.add('is-in'));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-in');
        io.unobserve(entry.target);
      }
    }
  }, { threshold: 0.15, rootMargin: '0px 0px -8% 0px' });
  els.forEach((el) => io.observe(el));
}

// Splits the wordmark into letters that start scattered and snap into place.
function wordmark(el) {
  if (!el) return;
  const letters = [...el.textContent];
  el.textContent = '';
  letters.forEach((ch, i) => {
    const span = document.createElement('span');
    span.textContent = ch;
    span.setAttribute('aria-hidden', 'true');
    span.style.setProperty('--i', String(i));
    span.style.setProperty('--x', `${Math.round((Math.random() - 0.5) * 60)}px`);
    span.style.setProperty('--y', `${Math.round(-30 - Math.random() * 60)}px`);
    span.style.setProperty('--r', `${Math.round((Math.random() - 0.5) * 50)}deg`);
    el.appendChild(span);
  });
  if (!reduced()) el.classList.add('ready');
}

// Slow parallax on the CTA photo and a gentle shrink of the card over it.
function parallax(img, card) {
  if (!img || reduced()) return;
  let queued = false;
  const update = () => {
    queued = false;
    const box = img.parentElement.getBoundingClientRect();
    const vh = window.innerHeight;
    if (box.bottom < 0 || box.top > vh) return;
    const progress = Math.min(1, Math.max(0, (vh - box.top) / (vh + box.height))); // 0 → 1 while on screen
    img.style.setProperty('--py', `${((progress - 0.5) * 40).toFixed(1)}px`);
    if (card) card.style.setProperty('--cs', (1.04 - progress * 0.08).toFixed(3));
  };
  window.addEventListener('scroll', () => {
    if (!queued) { queued = true; requestAnimationFrame(update); }
  }, { passive: true });
  update();
}

export function startMotion() {
  document.documentElement.classList.add('js');
  setIndexes();
  wordmark(document.getElementById('wordmark'));
  observe('.reveal, .connector, .wordmark');
  parallax(document.getElementById('cta-img'), document.getElementById('cta-card'));
}

export { setIndexes, observe };
