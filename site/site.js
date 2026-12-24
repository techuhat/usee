// usee's website: the one script. It loads nothing and sends nothing, and without it every
// part of the page is there and every control works.

const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = document.documentElement;

// Each section's parts rise in as they come into view.
if (!calm && 'IntersectionObserver' in window) {
  root.classList.add('animate');
  const seen = new IntersectionObserver(
    (entries) => {
      let together = 0;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.style.transitionDelay = `${together * 70}ms`;
          entry.target.classList.add('in');
          seen.unobserve(entry.target);
          together += 1;
        }
      }
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  for (const element of document.querySelectorAll('.rise')) {
    seen.observe(element);
  }
}

// A new paper comes down over the old one, as the roll behind a photographer's subject does.
// The style sheet has already changed the colour by then, so the old one is held under it.
const hero = document.querySelector('.hero');
if (hero !== null) {
  const paper = () => getComputedStyle(root).getPropertyValue('--paper').trim();
  const colour = document.querySelector('meta[name="theme-color"]');
  let held = paper();
  colour.content = held;
  hero.addEventListener('change', (event) => {
    if (event.target.name !== 'paper') {
      return;
    }
    const next = paper();
    colour.content = next;
    if (!calm) {
      const sheet = document.createElement('i');
      sheet.className = 'sheet';
      sheet.style.setProperty('--sheet', next);
      hero.style.background ||= held;
      hero.append(sheet);
      sheet.addEventListener('animationend', () => {
        if (hero.lastElementChild === sheet) {
          hero.style.background = '';
          for (const old of hero.querySelectorAll('.sheet')) {
            old.remove();
          }
        }
      });
    }
    held = next;
  });
}

// The clip plays by itself, so it can be stopped, and it waits for whoever asked for less motion.
for (const video of document.querySelectorAll('video')) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'clip-toggle';
  const label = () => {
    toggle.textContent = video.paused ? 'Play' : 'Pause';
  };
  toggle.addEventListener('click', () => (video.paused ? video.play() : video.pause()));
  video.addEventListener('play', label);
  video.addEventListener('pause', label);
  video.controls = false;
  if (calm) {
    video.autoplay = false;
    video.pause();
  }
  label();
  video.after(toggle);
}

// The page in the pictures says it best.
const friday = document.getElementById('friday');
if (friday !== null && new Date().getDay() === 5) {
  friday.textContent =
    'Three moments of one recording. The deploy page is made up. It is Friday where you are, so please keep yours that way until Monday.';
}

// For whoever opens the developer tools on a screen recorder's website.
console.log('%cusee', 'font: 700 28px Onest, "Segoe UI", sans-serif; color: #d99a2b');
console.log(
  [
    "You opened the developer tools on a screen recorder's website. Respect.",
    'No trackers to find here: the Network tab shows this site and nothing else.',
    'This page, and all of usee, is on GitHub: https://github.com/techuhat/usee',
    "Found something broken? If I can't get to it, git to it. Typo fixes especially.",
  ].join('\n'),
);
