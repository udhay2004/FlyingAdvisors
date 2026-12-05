// Drop-down calendar for the quote form's date fields.
//
// The field stays a normal text input (so the form's validation and the
// enquiry email keep working) but it cannot be typed into: clicking it, or
// pressing Enter, Space or Arrow Down, opens a calendar below it. Days before
// `min` (today, or the departure date for the return field) are blocked out,
// and the calendar never pages back past the month of `min`.
//
// The chosen date is shown and sent as e.g. "Sat, 5 Dec 2026"; the ISO date is
// kept on the input as data-iso for comparisons.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const WEEKDAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n: number) => String(n).padStart(2, '0');
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const format = (d: Date) => `${DAY_SHORT[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;

/** Today's date in the visitor's own time zone, as YYYY-MM-DD. */
export const todayIso = () => toIso(new Date());

export interface DatePicker {
  setMin(iso: string): void;
  clear(): void;
  readonly iso: string;
}

let openPicker: { close: (focusInput?: boolean) => void } | null = null;

export function attachDatePicker(input: HTMLInputElement, onChange?: (iso: string) => void): DatePicker {
  const field = input.closest<HTMLElement>('[data-field]') ?? input.parentElement!;
  let min = todayIso();
  let view = fromIso(min); // first day of the month on screen
  view.setDate(1);

  input.type = 'text';
  input.readOnly = false; // read-only inputs skip validation; typing is blocked below instead
  input.inputMode = 'none';
  input.autocomplete = 'off';
  input.placeholder = 'Select a date';
  input.classList.add('field__input--date');
  input.setAttribute('aria-haspopup', 'dialog');
  input.setAttribute('aria-expanded', 'false');

  const panel = document.createElement('div');
  panel.className = 'datepicker';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-label', 'Choose a date');
  panel.innerHTML = `
    <div class="datepicker__head">
      <button type="button" class="datepicker__nav" data-dp-prev aria-label="Previous month">‹</button>
      <p class="datepicker__title" aria-live="polite" data-dp-title></p>
      <button type="button" class="datepicker__nav" data-dp-next aria-label="Next month">›</button>
    </div>
    <div class="datepicker__grid" role="grid" data-dp-grid></div>`;
  field.appendChild(panel);

  const title = panel.querySelector<HTMLElement>('[data-dp-title]')!;
  const grid = panel.querySelector<HTMLElement>('[data-dp-grid]')!;
  const prev = panel.querySelector<HTMLButtonElement>('[data-dp-prev]')!;
  const next = panel.querySelector<HTMLButtonElement>('[data-dp-next]')!;

  function render(focusIso?: string) {
    const year = view.getFullYear();
    const month = view.getMonth();
    title.textContent = `${MONTHS[month]} ${year}`;
    const minDate = fromIso(min);
    prev.disabled = year < minDate.getFullYear() || (year === minDate.getFullYear() && month <= minDate.getMonth());

    const selected = input.dataset.iso ?? '';
    const today = todayIso();
    const lead = (new Date(year, month, 1).getDay() + 6) % 7; // Monday-first
    const days = new Date(year, month + 1, 0).getDate();

    let html = '<div class="datepicker__row" role="row">';
    WEEKDAYS.forEach((d, i) => (html += `<span class="datepicker__wd" role="columnheader" aria-label="${WEEKDAYS_LONG[i]}">${d}</span>`));
    html += '</div><div class="datepicker__days" role="rowgroup">';
    for (let i = 0; i < lead; i++) html += '<span class="datepicker__blank" aria-hidden="true"></span>';
    for (let day = 1; day <= days; day++) {
      const iso = `${year}-${pad(month + 1)}-${pad(day)}`;
      const past = iso < min;
      const classes = ['datepicker__day'];
      if (iso === today) classes.push('is-today');
      if (iso === selected) classes.push('is-selected');
      html += `<button type="button" class="${classes.join(' ')}" data-iso="${iso}" tabindex="-1"${past ? ' disabled aria-disabled="true"' : ''} aria-label="${format(fromIso(iso))}${past ? ', unavailable' : ''}"${iso === selected ? ' aria-pressed="true"' : ''}>${day}</button>`;
    }
    html += '</div>';
    grid.innerHTML = html;

    // One day is tabbable: the requested one, else the selection, else the first available.
    const pick =
      grid.querySelector<HTMLButtonElement>(`[data-iso="${focusIso}"]:not(:disabled)`) ??
      grid.querySelector<HTMLButtonElement>('.is-selected:not(:disabled)') ??
      grid.querySelector<HTMLButtonElement>('.datepicker__day:not(:disabled)');
    if (pick) {
      pick.tabIndex = 0;
      if (focusIso) pick.focus();
    }
  }

  function open() {
    if (!panel.hidden) return;
    openPicker?.close();
    const base = input.dataset.iso && input.dataset.iso >= min ? input.dataset.iso : min;
    view = fromIso(base);
    view.setDate(1);
    render();
    panel.hidden = false;
    keepOnScreen();
    input.setAttribute('aria-expanded', 'true');
    field.classList.add('is-open');
    openPicker = { close };
    document.addEventListener('pointerdown', onOutside, true);
  }

  // On narrow screens, slide the calendar sideways so it never runs off the edge.
  function keepOnScreen() {
    panel.style.transform = '';
    const margin = 16;
    const rect = panel.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    let shift = 0;
    if (rect.right > width - margin) shift = width - margin - rect.right;
    if (rect.left + shift < margin) shift = margin - rect.left;
    if (shift) panel.style.transform = `translateX(${Math.round(shift)}px)`;
  }

  function close(focusInput = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    field.classList.remove('is-open');
    if (openPicker?.close === close) openPicker = null;
    document.removeEventListener('pointerdown', onOutside, true);
    if (focusInput) input.focus();
  }

  function onOutside(event: Event) {
    if (!field.contains(event.target as Node)) close();
  }

  function select(iso: string) {
    input.dataset.iso = iso;
    input.value = format(fromIso(iso));
    close(true);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    onChange?.(iso);
  }

  function shiftMonth(step: number, focusIso?: string) {
    view = new Date(view.getFullYear(), view.getMonth() + step, 1);
    render(focusIso);
  }

  input.addEventListener('click', () => (panel.hidden ? open() : close()));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') return close();
    if (event.key === 'Escape') return close();
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault();
      open();
      grid.querySelector<HTMLButtonElement>('.datepicker__day[tabindex="0"]')?.focus();
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      clear();
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) event.preventDefault(); // no typing
  });
  input.addEventListener('paste', (event) => event.preventDefault());

  prev.addEventListener('click', () => !prev.disabled && shiftMonth(-1));
  next.addEventListener('click', () => shiftMonth(1));

  grid.addEventListener('click', (event) => {
    const day = (event.target as HTMLElement).closest<HTMLButtonElement>('.datepicker__day');
    if (day && !day.disabled) select(day.dataset.iso!);
  });

  grid.addEventListener('keydown', (event) => {
    const day = (event.target as HTMLElement).closest<HTMLButtonElement>('.datepicker__day');
    if (!day) return;
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.key in moves) {
      event.preventDefault();
      const target = fromIso(day.dataset.iso!);
      target.setDate(target.getDate() + moves[event.key]);
      const iso = toIso(target);
      if (iso < min) return;
      if (target.getMonth() !== view.getMonth() || target.getFullYear() !== view.getFullYear()) {
        view = new Date(target.getFullYear(), target.getMonth(), 1);
        render(iso);
      } else {
        grid.querySelectorAll<HTMLButtonElement>('.datepicker__day').forEach((b) => (b.tabIndex = -1));
        const el = grid.querySelector<HTMLButtonElement>(`[data-iso="${iso}"]`)!;
        el.tabIndex = 0;
        el.focus();
      }
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      if (event.key === 'PageUp' && prev.disabled) return;
      shiftMonth(event.key === 'PageUp' ? -1 : 1);
      grid.querySelector<HTMLButtonElement>('.datepicker__day[tabindex="0"]')?.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!day.disabled) select(day.dataset.iso!);
    }
  });

  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  });

  function clear() {
    delete input.dataset.iso;
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    onChange?.('');
  }

  return {
    setMin(iso: string) {
      min = iso;
      if (input.dataset.iso && input.dataset.iso < min) clear();
      if (!panel.hidden) render();
    },
    clear,
    get iso() {
      return input.dataset.iso ?? '';
    },
  };
}
