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

// The camera goes where the recording is clicked, leans that way, and follows the pointer until
// it has rested, as usee's does.
const stage = document.querySelector('.stage');
if (stage !== null) {
  const take = stage.querySelector('.take');
  const page = stage.querySelector('.page');
  const deploy = stage.querySelector('.page-deploy');
  const byClick = document.querySelector('[name="shot"][value="wide"]');
  let rest;
  let change;

  const back = () => {
    clearTimeout(rest);
    stage.classList.remove('near');
  };
  const lookAt = ({ clientX, clientY }) => {
    // Its place in the card as it stands while the camera is wide.
    const box = stage.getBoundingClientRect();
    const within = (at) => Math.min(1, Math.max(0, at));
    const x = within((clientX - box.left - take.offsetLeft) / take.offsetWidth);
    const y = within((clientY - box.top - take.offsetTop) / take.offsetHeight);
    stage.style.setProperty('--x', `${x * 100}%`);
    stage.style.setProperty('--y', `${y * 100}%`);
    stage.style.setProperty('--lean', `${3.6 + 7.2 * (2 * y - 1)}deg`);
    stage.style.setProperty('--across', `${-9 * (2 * x - 1)}deg`);
    stage.classList.add('near');
    clearTimeout(rest);
    if (!calm) {
      rest = setTimeout(back, 3500);
    }
  };

  stage.classList.add('live');
  byClick.nextElementSibling.textContent = 'Follow my clicks';
  stage.addEventListener('click', (event) => {
    const { target } = event;
    byClick.checked = true;
    if (target === deploy) {
      deploy.textContent = 'Not on a Friday';
      clearTimeout(change);
      change = setTimeout(() => {
        deploy.textContent = 'Deploy now';
      }, 2500);
    } else if (target.closest('.page-wait, .page-answer') !== null) {
      page.classList.toggle('answered');
    }
    if (!calm) {
      const ripple = document.createElement('i');
      ripple.className = 'ripple';
      ripple.style.left = `${event.offsetX}px`;
      ripple.style.top = `${event.offsetY}px`;
      ripple.addEventListener('animationend', () => ripple.remove());
      target.append(ripple);
    }
    if (calm && stage.classList.contains('near')) {
      back(); // nothing moves by itself: the next click goes back
    } else {
      lookAt(event);
    }
  });
  stage.addEventListener('pointermove', (event) => {
    if (!calm && event.pointerType === 'mouse' && stage.classList.contains('near')) {
      lookAt(event);
    }
  });
  document.querySelector('.shots').addEventListener('change', back);
}

// What the pictures' page says, to whoever may be asked the same today.
const friday = document.getElementById('friday');
if (friday !== null && stage !== null) {
  friday.textContent = `Click anywhere in the recording, and the camera goes there. The deploy page is made up; ${
    new Date().getDay() === 5
      ? 'it is Friday where you are, so please keep yours that way until Monday.'
      : 'no production was harmed.'
  }`;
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
