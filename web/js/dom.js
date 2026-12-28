/** Small DOM helpers shared by the two pages. Text always goes through textContent. */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * el('p', { className: 'x', onclick: fn, dataset: {...}, vars: {'--c': 'red'} }, 'text', child)
 * Falsy children are skipped.
 */
export function el(tag, { dataset, vars, ...props } = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  Object.assign(node.dataset, dataset);
  for (const [name, value] of Object.entries(vars ?? {})) node.style.setProperty(name, value);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `assets/icons.svg#icon-${name}`);
  svg.append(use);
  return svg;
}

export const teamColor = (team) => `var(--team-${team.color})`;

/** 65.2 -> "01:06": rounds up, so the clock shows 00:00 only when time is really over. */
export function formatTimer(seconds) {
  const whole = Math.ceil(seconds);
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
}

/** 38.57 -> "00:38.5" */
export function formatPosition(seconds) {
  const tenths = Math.floor(seconds * 10 + 1e-6);
  const minutes = String(Math.floor(tenths / 600)).padStart(2, '0');
  const rest = String(Math.floor((tenths % 600) / 10)).padStart(2, '0');
  return `${minutes}:${rest}.${tenths % 10}`;
}
