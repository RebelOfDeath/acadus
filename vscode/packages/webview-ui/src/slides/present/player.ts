/**
 * What runs inside the presentation file. `runPresentation` is written into the file as text, so it uses nothing from
 * outside itself. Everything it shows from the document goes through `textContent`.
 */

export interface PresentationSlide {
  /** Indices into `images`, one per step. */
  pages: number[];
  title: string;
  /** The number of the slide in the editor. A page that the theme adds, such as that of a section, has none. */
  number?: number;
  notes: string;
  /** Beamer command without the backslash. */
  transition: string;
  /** The words of the slide, for screen readers. */
  text: string;
  /** Web links of each page, in fractions of the page. */
  links: { page: number; url: string; x: number; y: number; w: number; h: number }[];
}

export interface PresentationData {
  title: string;
  /** Width over height. */
  ratio: number;
  /** `data:` URLs. */
  images: string[];
  slides: PresentationSlide[];
  /** How many slides the editor counts. */
  total: number;
  /** Slide to start with. */
  start: number;
}

export function runPresentation(data: PresentationData, win: Window & typeof globalThis): void {
  const doc = win.document;
  const presenter = win.location.hash === '#presenter';
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)');
  const byId = (id: string) => doc.getElementById(id)!;

  interface Place {
    slide: number;
    step: number;
  }
  interface State extends Place {
    blank: '' | 'black' | 'white';
    laser: { x: number; y: number } | null;
  }
  const state: State = { slide: 0, step: 0, blank: '', laser: null };
  let other: Window | null = presenter ? (win.opener as Window | null) : null;
  let typed = '';
  let laserOn = false;

  const last = () => data.slides.length - 1;
  const steps = (slide: number) => data.slides[slide]?.pages.length ?? 1;
  const imageOf = (place: Place) => data.images[data.slides[place.slide]?.pages[place.step] ?? -1];

  const next = (place: Place): Place | null =>
    place.step + 1 < steps(place.slide)
      ? { slide: place.slide, step: place.step + 1 }
      : place.slide < last()
        ? { slide: place.slide + 1, step: 0 }
        : null;
  const previous = (place: Place): Place | null =>
    place.step > 0
      ? { slide: place.slide, step: place.step - 1 }
      : place.slide > 0
        ? { slide: place.slide - 1, step: steps(place.slide - 1) - 1 }
        : null;

  function send(message: object): void {
    if (other && !other.closed) other.postMessage({ acadus: 'present', ...message }, '*');
  }

  function go(place: Place | null, echo = true): void {
    if (!place) return;
    const before = { slide: state.slide, step: state.step };
    state.slide = Math.max(0, Math.min(last(), Math.trunc(place.slide) || 0));
    state.step = Math.max(0, Math.min(steps(state.slide) - 1, Math.trunc(place.step) || 0));
    state.blank = '';
    show(before);
    if (echo) send({ type: 'go', slide: state.slide, step: state.step });
    if (presenter && echo && !timer.running && !timer.passed) toggleTimer();
    if (!presenter) {
      try {
        win.history.replaceState(null, '', `#at=${state.slide}`);
      } catch {
        // A browser may forbid this for a local file. The position is then not kept across a reload.
      }
    }
  }

  function blank(kind: 'black' | 'white', echo = true): void {
    state.blank = state.blank === kind ? '' : kind;
    showBlank();
    if (echo) send({ type: 'blank', kind: state.blank });
  }

  function showBlank(): void {
    const cover = byId('blank');
    cover.hidden = state.blank === '';
    cover.className = state.blank;
    byId('announce').textContent = state.blank ? 'The screen is blank.' : describe();
  }

  /** The name of a page that the theme adds. */
  const added = (slide: PresentationSlide) =>
    slide.title ? `Section: ${slide.title}` : 'Page of the theme';
  const describe = () => {
    const slide = data.slides[state.slide];
    if (!slide) return '';
    return slide.number ? `Slide ${slide.number} of ${data.total}. ${slide.title}` : added(slide);
  };

  // The page.

  let front = byId('page-a') as HTMLImageElement;
  let back = byId('page-b') as HTMLImageElement;
  let running: Animation[] = [];

  /** The CSS animations that stand for Beamer's page transitions: of the new page, and of the old one. */
  function transition(name: string): { enter?: Keyframe[]; leave?: Keyframe[]; ms: number } | null {
    const clip = (from: string, to: string): Keyframe[] => [{ clipPath: from }, { clipPath: to }];
    const open = 'inset(0 0 0 0)';
    switch (name) {
      case 'transfade':
        return { enter: [{ opacity: 0 }, { opacity: 1 }], ms: 450 };
      case 'transdissolve':
      case 'transglitter':
        return { enter: [{ opacity: 0 }, { opacity: 1 }], ms: 900 };
      case 'transwipe':
        return { enter: clip('inset(0 100% 0 0)', open), ms: 600 };
      case 'transpush':
        return {
          enter: [{ transform: 'translateX(100%)' }, { transform: 'none' }],
          leave: [{ transform: 'none' }, { transform: 'translateX(-100%)' }],
          ms: 550,
        };
      case 'transcover':
        return { enter: [{ transform: 'translateX(100%)' }, { transform: 'none' }], ms: 500 };
      case 'transuncover':
        return { leave: [{ transform: 'none' }, { transform: 'translateX(-100%)' }], ms: 500 };
      case 'transfly':
        return {
          enter: [
            { transform: 'translateX(100%)', opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
          ms: 500,
        };
      case 'transboxout':
        return { enter: clip('inset(50% 50% 50% 50%)', open), ms: 600 };
      case 'transboxin':
        return { leave: clip(open, 'inset(50% 50% 50% 50%)'), ms: 600 };
      case 'transblindshorizontal':
      case 'transsplithorizontalout':
        return { enter: clip('inset(50% 0 50% 0)', open), ms: 600 };
      case 'transblindsvertical':
      case 'transsplitverticalout':
        return { enter: clip('inset(0 50% 0 50%)', open), ms: 600 };
      case 'transsplithorizontalin':
        return { leave: clip(open, 'inset(50% 0 50% 0)'), ms: 600 };
      case 'transsplitverticalin':
        return { leave: clip(open, 'inset(0 50% 0 50%)'), ms: 600 };
      default:
        return null;
    }
  }

  function show(before: Place): void {
    const url = imageOf(state);
    const slide = data.slides[state.slide];
    const forward = state.slide === before.slide + 1 && state.step === 0;
    const effect =
      !presenter && forward && !reduced.matches ? transition(slide?.transition ?? '') : null;
    for (const animation of running) animation.cancel();
    running = [];
    [front, back] = [back, front];
    front.src = url ?? '';
    front.alt = [slide?.title, slide?.text].filter(Boolean).join('. ');
    back.alt = '';
    front.style.zIndex = effect?.leave && !effect.enter ? '1' : '2';
    back.style.zIndex = effect?.leave && !effect.enter ? '2' : '1';
    const reveal = () => {
      front.style.visibility = 'visible';
      if (!effect) {
        back.style.visibility = 'hidden';
        return;
      }
      back.style.visibility = 'visible';
      const timing = { duration: effect.ms, easing: 'ease-in-out', fill: 'both' as const };
      if (effect.enter) running.push(front.animate(effect.enter, timing));
      if (effect.leave) running.push(back.animate(effect.leave, timing));
      const mine = running;
      void Promise.all(mine.map((a) => a.finished)).then(
        () => {
          back.style.visibility = 'hidden';
          for (const a of mine) a.cancel();
        },
        () => undefined,
      );
    };
    // The old page stays until the new one can be drawn, so the screen never flashes.
    const shown = front;
    shown.decode().then(
      () => shown === front && reveal(),
      () => shown === front && reveal(),
    );
    const after = next(state);
    if (after) {
      const image = new win.Image();
      image.src = imageOf(after) ?? '';
      image.decode().catch(() => undefined);
    }
    showLinks();
    showBlank();
    if (presenter) showPresenter();
    markOverview();
  }

  function showLinks(): void {
    const layer = byId('links');
    layer.replaceChildren();
    for (const link of data.slides[state.slide]?.links ?? []) {
      if (link.page !== state.step || !/^(https?|mailto):/i.test(link.url)) continue;
      const a = doc.createElement('a');
      a.href = link.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('aria-label', link.url);
      a.style.left = `${link.x * 100}%`;
      a.style.top = `${link.y * 100}%`;
      a.style.width = `${link.w * 100}%`;
      a.style.height = `${link.h * 100}%`;
      layer.append(a);
    }
  }

  // The laser pointer.

  function showLaser(): void {
    const dot = byId('laser');
    dot.hidden = !state.laser;
    if (state.laser) {
      dot.style.left = `${state.laser.x * 100}%`;
      dot.style.top = `${state.laser.y * 100}%`;
    }
  }

  function moveLaser(event: PointerEvent): void {
    if (!laserOn) return;
    const box = byId('stage').getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    state.laser = x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
    showLaser();
    send({ type: 'laser', at: state.laser });
  }

  function setLaser(on: boolean): void {
    laserOn = on;
    doc.body.classList.toggle('pointing', on);
    for (const button of doc.querySelectorAll('[data-do="laser"]'))
      button.setAttribute('aria-pressed', String(on));
    if (!on) {
      state.laser = null;
      showLaser();
      send({ type: 'laser', at: null });
    }
  }

  // The overview of all slides.

  const overview = byId('overview') as HTMLDialogElement;
  function toggleOverview(): void {
    if (overview.open) {
      overview.close();
      return;
    }
    if (overview.childElementCount === 0) {
      data.slides.forEach((slide, i) => {
        const button = doc.createElement('button');
        button.type = 'button';
        const image = doc.createElement('img');
        image.loading = 'lazy';
        image.alt = '';
        image.src = data.images[slide.pages[slide.pages.length - 1] ?? -1] ?? '';
        const label = doc.createElement('span');
        label.textContent = slide.number ? `${slide.number}  ${slide.title}` : added(slide);
        button.append(image, label);
        button.addEventListener('click', () => {
          overview.close();
          go({ slide: i, step: 0 });
        });
        overview.append(button);
      });
    }
    overview.showModal();
    markOverview();
    (overview.children[state.slide] as HTMLElement | undefined)?.focus();
  }
  function markOverview(): void {
    if (!overview.open) return;
    [...overview.children].forEach((child, i) => {
      if (i === state.slide) child.setAttribute('aria-current', 'true');
      else child.removeAttribute('aria-current');
    });
  }
  function moveInOverview(event: KeyboardEvent): void {
    const items = [...overview.children] as HTMLElement[];
    const at = items.indexOf(doc.activeElement as HTMLElement);
    const top = items[0]?.offsetTop;
    const columns = Math.max(1, items.filter((item) => item.offsetTop === top).length);
    const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (move === undefined) return;
    event.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, at + move))]?.focus();
  }

  // The window of the presenter.

  function openPresenter(): void {
    if (other && !other.closed) {
      other.focus();
      return;
    }
    other = win.open(
      `${win.location.href.split('#')[0]}#presenter`,
      'acadus-presenter',
      'popup,width=1100,height=720',
    );
    if (!other) say('The browser blocked the presenter window. Allow windows for this file.');
  }

  let messageTimer = 0;
  function say(text: string): void {
    const box = byId('message');
    box.textContent = text;
    box.hidden = false;
    win.clearTimeout(messageTimer);
    messageTimer = win.setTimeout(() => (box.hidden = true), 5000);
  }

  let notesSize = 20;
  /** Whether the speaker chose the size of the notes. */
  let sized = false;
  const timer = { started: 0, passed: 0, running: false };
  const passed = () => timer.passed + (timer.running ? Date.now() - timer.started : 0);
  function toggleTimer(): void {
    timer.passed = passed();
    timer.started = Date.now();
    timer.running = !timer.running;
    tick();
  }
  function resetTimer(): void {
    timer.passed = 0;
    timer.started = Date.now();
    tick();
  }
  function tick(): void {
    const seconds = Math.floor(passed() / 1000);
    const two = (n: number) => String(n).padStart(2, '0');
    const hours = Math.floor(seconds / 3600);
    byId('timer').textContent =
      `${hours ? `${hours}:` : ''}${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
    byId('timer-toggle').textContent = timer.running ? 'Pause' : passed() ? 'Go on' : 'Start';
    byId('clock').textContent = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function showPresenter(): void {
    const slide = data.slides[state.slide];
    const after = next(state);
    const image = byId('next') as HTMLImageElement;
    image.hidden = !after;
    byId('next-end').hidden = !!after;
    if (after) {
      image.src = imageOf(after) ?? '';
      image.alt = data.slides[after.slide]?.title ?? '';
    }
    const following = after && data.slides[after.slide];
    byId('next-label').textContent =
      after?.slide === state.slide
        ? 'Next step'
        : following && !following.number
          ? `Next, ${added(following).toLowerCase().slice(0, 1)}${added(following).slice(1)}`
          : 'Next slide';
    const count = steps(state.slide);
    byId('position').textContent =
      (slide?.number ? `Slide ${slide.number} of ${data.total}` : slide ? added(slide) : '') +
      (count > 1 ? `, step ${state.step + 1} of ${count}` : '');
    const notes = byId('notes');
    notes.textContent = slide?.notes || 'This slide has no notes.';
    notes.classList.toggle('empty', !slide?.notes);
    notes.scrollTop = 0;
  }

  /**
   * Shares the window between the slide and the notes. Where the slide at full height leaves room beside it, the notes
   * go there. Else they get the whole width below it.
   */
  function layout(): void {
    const root = byId('presenter');
    const gap = 16;
    const heading = byId('position').offsetHeight + 6;
    const width = win.innerWidth - 2 * gap;
    const height =
      win.innerHeight - 3 * gap - doc.querySelector<HTMLElement>('.foot')!.offsetHeight - heading;
    const silent = data.slides.every((slide) => !slide.notes);
    const beside = height * data.ratio <= width * 0.7;
    const wide = beside
      ? height * data.ratio
      : Math.min(width * (silent ? 0.74 : 0.62), height * (silent ? 1 : 0.62) * data.ratio);
    const tall = wide / data.ratio;
    root.classList.toggle('beside', beside);
    root.classList.toggle('silent', silent);
    root.style.setProperty('--current', `${Math.floor(wide)}px`);
    // Below the next step there is room for the time.
    const next = beside ? height * (silent ? 0.7 : 0.4) : tall - byId('time').offsetHeight - gap;
    root.style.setProperty('--next', `${Math.floor(Math.max(60, next) * data.ratio)}px`);
    if (!sized) {
      notesSize = Math.max(16, Math.min(28, Math.round(Math.min(width, height * 2) / 56)));
      size(0);
    }
  }

  function fullScreen(): void {
    if (doc.fullscreenElement) void doc.exitFullscreen();
    else doc.documentElement.requestFullscreen().catch(() => say('Full screen is not available.'));
  }

  const help = byId('help') as HTMLDialogElement;
  const actions: Record<string, () => void> = {
    next: () => (state.blank ? blank(state.blank) : go(next(state))),
    previous: () => (state.blank ? blank(state.blank) : go(previous(state))),
    first: () => go({ slide: 0, step: 0 }),
    last: () => go({ slide: last(), step: 0 }),
    overview: toggleOverview,
    black: () => blank('black'),
    white: () => blank('white'),
    laser: () => setLaser(!laserOn),
    fullscreen: fullScreen,
    presenter: openPresenter,
    help: () => (help.open ? help.close() : help.showModal()),
    timer: toggleTimer,
    'timer-reset': resetTimer,
    larger: () => ((sized = true), size(1)),
    smaller: () => ((sized = true), size(-1)),
  };
  function size(step: number): void {
    notesSize = Math.max(12, Math.min(44, notesSize + step * 2));
    byId('notes').style.fontSize = `${notesSize}px`;
  }

  // Clickers send the page keys, a full stop or B, and F5 or Escape.
  const keys: Record<string, string> = {
    ArrowRight: 'next',
    ArrowDown: 'next',
    PageDown: 'next',
    ' ': 'next',
    n: 'next',
    ArrowLeft: 'previous',
    ArrowUp: 'previous',
    PageUp: 'previous',
    Backspace: 'previous',
    p: 'previous',
    Home: 'first',
    End: 'last',
    o: 'overview',
    b: 'black',
    '.': 'black',
    w: 'white',
    ',': 'white',
    l: 'laser',
    f: 'fullscreen',
    F5: 'fullscreen',
    s: 'presenter',
    '?': 'help',
    h: 'help',
    '+': 'larger',
    '=': 'larger',
    '-': 'smaller',
  };

  win.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (overview.open) {
      if (event.key === 'o') overview.close();
      else moveInOverview(event);
      return;
    }
    if (help.open) {
      if (event.key === '?' || event.key === 'h') help.close();
      return;
    }
    if (/^\d$/.test(event.key)) {
      typed = (typed + event.key).slice(-4);
      return;
    }
    if (event.key === 'Enter' && typed) {
      const number = Number(typed);
      const at = data.slides.findIndex((slide) => (slide.number ?? 0) >= number);
      go({ slide: at < 0 ? last() : at, step: 0 });
      typed = '';
      event.preventDefault();
      return;
    }
    typed = '';
    const button = (event.target as HTMLElement | null)?.closest?.('button, a');
    if (button && (event.key === ' ' || event.key === 'Enter')) return;
    if (presenter && event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const notes = byId('notes');
      notes.scrollBy({ top: (event.key === 'ArrowDown' ? 0.6 : -0.6) * notes.clientHeight });
      return;
    }
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const action =
      event.key === 'Enter' ? 'next' : event.shiftKey && key === ' ' ? 'previous' : keys[key];
    if (!action || (event.repeat && action !== 'next' && action !== 'previous')) return;
    event.preventDefault();
    actions[action]?.();
  });

  doc.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLElement>('[data-do]');
    if (button) {
      actions[button.dataset['do'] ?? '']?.();
      return;
    }
    if (target.closest('a, dialog, .controls')) {
      if (target === overview) overview.close();
      if (target === help) help.close();
      return;
    }
    if (!presenter || target.closest('#stage')) actions['next']?.();
  });

  // Touch: a swipe turns the page. A tap is a click.
  let touch: { x: number; y: number } | null = null;
  win.addEventListener('touchstart', (event) => {
    const point = event.touches[0];
    touch = event.touches.length === 1 && point ? { x: point.clientX, y: point.clientY } : null;
  });
  win.addEventListener('touchend', (event) => {
    const point = event.changedTouches[0];
    if (!touch || !point || overview.open || help.open) return;
    const dx = point.clientX - touch.x;
    const dy = point.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    // Keeps the browser from also making a click of it.
    event.preventDefault();
    actions[dx < 0 ? 'next' : 'previous']?.();
  });

  let idle = 0;
  win.addEventListener('pointermove', (event) => {
    moveLaser(event);
    doc.body.classList.remove('idle');
    win.clearTimeout(idle);
    if (!presenter && event.pointerType !== 'touch')
      idle = win.setTimeout(() => doc.body.classList.add('idle'), 2500);
  });

  win.addEventListener('message', (event) => {
    const message = event.data as { acadus?: string; type?: string } & Record<string, unknown>;
    // Only the window that this one opened, or that opened it, may steer it.
    if (!other || event.source !== other || message?.acadus !== 'present') return;
    if (message.type === 'hello') {
      send({ type: 'go', slide: state.slide, step: state.step });
      if (state.blank) send({ type: 'blank', kind: state.blank });
    } else if (message.type === 'go') {
      const slide = Number(message['slide']);
      const step = Number(message['step']);
      if (Number.isInteger(slide) && Number.isInteger(step)) go({ slide, step }, false);
      if (presenter && !timer.running && !timer.passed && started) toggleTimer();
      started = true;
    } else if (message.type === 'blank') {
      const kind = message['kind'];
      state.blank = kind === 'black' || kind === 'white' ? kind : '';
      showBlank();
    } else if (message.type === 'laser') {
      const at = message['at'] as { x?: unknown; y?: unknown } | null;
      state.laser =
        at && typeof at.x === 'number' && typeof at.y === 'number' ? { x: at.x, y: at.y } : null;
      showLaser();
    }
  });
  /** The first position comes from opening the window. The clock starts when the talk moves on. */
  let started = false;

  doc.documentElement.style.setProperty('--ratio', String(data.ratio));
  doc.body.classList.toggle('presenter', presenter);
  if (presenter) {
    doc.title = `Presenter: ${data.title}`;
    byId('presenter').hidden = false;
    byId('current').append(byId('stage'));
    win.setInterval(tick, 500);
    tick();
    win.addEventListener('resize', layout);
  }
  // Where the talk was before a reload.
  const kept = /^#at=(\d+)$/.exec(win.location.hash)?.[1];
  state.slide = Math.max(0, Math.min(last(), kept ? Number(kept) : data.start));
  show({ slide: state.slide, step: 0 });
  if (presenter) {
    layout();
    send({ type: 'hello' });
  }
}
