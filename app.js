'use strict';

// ---------- Constants ----------
const LS_DATA = 'tbr.data.v1';
const LS_TOKEN = 'tbr.githubToken';
const LS_GIST = 'tbr.gistId';
const GIST_FILE = 'tbr-books.json';
const STATUSES = [
  ['next', 'Up next'],
  ['reading', 'Reading'],
  ['someday', 'Someday'],
  ['finished', 'Finished'],
];
// Placeholder cover colors from the Mantis & Lemon palette: [background, ink].
const COVER_COLORS = [
  ['#4E5838', '#FFD96A'], ['#D3E2CC', '#4E5838'], ['#F6BE3B', '#4E5838'], ['#7D95D6', '#1F2A55'],
  ['#8A4B1C', '#FFD96A'], ['#C8DCEB', '#3F5AA6'], ['#FFD96A', '#8A4B1C'], ['#4A64A8', '#FFD96A'],
];

// ---------- Small helpers ----------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function icon(id, size = 16) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '#' + id);
  svg.append(use);
  return svg;
}

function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// Only allow https images (upgrade http).
function safeUrl(u) {
  if (!u) return '';
  try {
    const url = new URL(u);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

function stripHtml(html) {
  if (!html) return '';
  const withSpaces = String(html).replace(/<br\s*\/?>|<\/p>|<\/li>/gi, ' ');
  return new DOMParser().parseFromString(withSpaces, 'text/html').body.textContent || '';
}

// Trim a long description down to a couple of sentences.
function brief(text) {
  if (!text) return '';
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= 420) return t;
  const sentences = t.match(/[^.!?]+[.!?]+["')\]]*\s*/g) || [t];
  let out = '';
  for (const s of sentences) {
    if (out && (out + s).length > 420) break;
    out += s;
    if (out.length >= 260) break;
  }
  out = out.trim();
  return out && out.length <= 480 ? out : t.slice(0, 400).trim() + '…';
}

function hashOf(str) {
  let x = 0;
  for (const c of str || '?') x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x;
}

// Arched cover. Shows the image if there is one, else a colored panel with the title.
function coverEl(book, size, opts = {}) {
  const [bg, ink] = COVER_COLORS[hashOf(book.title) % COVER_COLORS.length];
  const el = h('div', { class: `cover ${size}`, style: `background:${opts.bg || bg};color:${ink}` });
  const fallback = () => {
    el.replaceChildren(opts.empty || h('span', { class: 'cover-title', text: book.title || '' }));
  };
  const src = safeUrl(book.cover);
  if (src) {
    const img = h('img', { src, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', fallback, { once: true });
    // Some sources return a tiny blank image instead of an error.
    img.addEventListener('load', () => { if (img.naturalWidth < 10) fallback(); }, { once: true });
    el.append(img);
  } else {
    fallback();
  }
  if (opts.owned) {
    el.append(h('span', { class: 'owned-badge', title: 'I own a physical copy' }, icon('bookIcon', 15)));
  }
  return el;
}

function starsEl(book, withNumber = true) {
  if (book.rating == null) return h('span', { class: 'stars muted' });
  const r = Math.max(0, Math.min(5, Math.round(book.rating)));
  const value = Number(book.rating).toFixed(1);
  const label = book.ratingCount
    ? `${value} out of 5 stars, from ${book.ratingCount.toLocaleString()} reader ratings`
    : `${value} out of 5 stars`;
  return h('span', { class: 'stars', role: 'img', 'aria-label': label, title: label },
    '★'.repeat(r) + '☆'.repeat(5 - r),
    withNumber ? h('span', { class: 'val', 'aria-hidden': 'true', text: value }) : null);
}

// ---------- Data ----------
function emptyData() { return { books: [], deleted: {}, updatedAt: 0 }; }

function normalizeData(d) {
  if (!d || !Array.isArray(d.books)) return emptyData();
  return {
    books: d.books.filter((b) => b && b.id && b.title),
    deleted: d.deleted && typeof d.deleted === 'object' ? d.deleted : {},
    updatedAt: d.updatedAt || 0,
  };
}

function loadLocal() {
  try { return normalizeData(JSON.parse(localStorage.getItem(LS_DATA))); }
  catch { return emptyData(); }
}

function saveLocal() {
  localStorage.setItem(LS_DATA, JSON.stringify(state));
}

// Merge two copies: newest edit of each book wins, deletions win over older edits.
function merge(a, b) {
  const deleted = { ...a.deleted };
  for (const [id, t] of Object.entries(b.deleted || {})) deleted[id] = Math.max(deleted[id] || 0, t);
  const byId = new Map();
  for (const book of [...a.books, ...(b.books || [])]) {
    const cur = byId.get(book.id);
    if (!cur || (book.updatedAt || 0) > (cur.updatedAt || 0)) byId.set(book.id, book);
  }
  const books = [...byId.values()].filter((bk) => !(deleted[bk.id] >= (bk.updatedAt || 0)));
  return { books, deleted, updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0) };
}

function canonical(d) {
  const books = [...d.books].sort((x, y) => (x.id < y.id ? -1 : 1));
  const deleted = Object.keys(d.deleted).sort().map((k) => [k, d.deleted[k]]);
  return JSON.stringify({ books, deleted });
}

let state = loadLocal();
const ui = { status: 'toread', genre: '', query: '', sort: 'added', ownedOnly: false };

function commit() {
  state.updatedAt = Date.now();
  saveLocal();
  render();
  schedulePush();
}

function findBook(id) { return state.books.find((b) => b.id === id); }

function updateBook(id, changes) {
  const book = findBook(id);
  if (!book) return;
  Object.assign(book, changes, { updatedAt: Date.now() });
  commit();
}

function removeBook(book) {
  if (!confirm(`Remove "${book.title}" from your list?`)) return;
  state.books = state.books.filter((b) => b.id !== book.id);
  state.deleted[book.id] = Date.now();
  commit();
}

// ---------- Rendering ----------
function render() {
  renderStats();
  renderTabs();
  renderActiveFilter();
  renderList();
}

function renderStats() {
  const toRead = state.books.filter((b) => b.status !== 'finished');
  const pages = toRead.reduce((sum, b) => sum + (Number(b.pages) || 0), 0);
  $('#statBooks').textContent = toRead.length.toLocaleString();
  $('#statPages').textContent = pages.toLocaleString();
  $('#statShelf').textContent = state.books.filter((b) => b.owned).length.toLocaleString();
}

function renderTabs() {
  const counts = { toread: 0 };
  for (const b of state.books) {
    counts[b.status] = (counts[b.status] || 0) + 1;
    if (b.status !== 'finished') counts.toread++;
  }
  const tabs = [['toread', 'To read'], ...STATUSES].map(([key, label]) =>
    h('button', {
      type: 'button', class: 'tab', 'aria-pressed': String(ui.status === key),
      onclick: () => { ui.status = key; render(); },
    }, label, h('span', { class: 'n', text: counts[key] || 0 })));
  $('#statusTabs').replaceChildren(...tabs);

  const owned = $('#ownedToggle');
  owned.setAttribute('aria-pressed', String(ui.ownedOnly));
  owned.title = 'Show only books on my shelf (I own a physical copy)';
  owned.replaceChildren(icon('bookIcon', 14), h('span', { class: 'label', text: 'On my shelf' }),
    h('span', { text: state.books.filter((b) => b.owned).length }));
}

function renderActiveFilter() {
  const box = $('#activeFilter');
  box.hidden = !ui.genre;
  if (!ui.genre) return;
  box.replaceChildren('Showing',
    h('button', {
      type: 'button', class: 'pill clear-chip', 'aria-label': `Stop filtering by ${ui.genre}`,
      onclick: () => { ui.genre = ''; render(); },
    }, ui.genre, h('span', { 'aria-hidden': 'true', text: '×' })));
}

function visibleBooks() {
  const q = ui.query.trim().toLowerCase();
  let list = state.books.filter((b) => (ui.status === 'toread' ? b.status !== 'finished' : b.status === ui.status));
  if (ui.ownedOnly) list = list.filter((b) => b.owned);
  if (ui.genre) {
    const g = ui.genre.toLowerCase();
    list = list.filter((b) => (b.genres || []).some((x) => x.toLowerCase() === g));
  }
  if (q) list = list.filter((b) => [b.title, b.author, (b.genres || []).join(' ')].join(' ').toLowerCase().includes(q));
  const by = {
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
    title: (a, b) => a.title.localeCompare(b.title),
    author: (a, b) => (a.author || '~').localeCompare(b.author || '~'),
    rated: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || (b.ratingCount || 0) - (a.ratingCount || 0),
    short: (a, b) => (Number(a.pages) || 1e9) - (Number(b.pages) || 1e9),
    long: (a, b) => (Number(b.pages) || 0) - (Number(a.pages) || 0),
  };
  return list.sort(by[ui.sort] || by.added);
}

function statusSelect(book) {
  const sel = h('select', { class: 'pill status', 'data-s': book.status, 'aria-label': `Status of ${book.title}` },
    ...STATUSES.map(([v, label]) => h('option', { value: v, text: label })));
  sel.value = book.status;
  sel.addEventListener('change', () => updateBook(book.id, { status: sel.value }));
  return sel;
}

function ownedButton(book) {
  return h('button', {
    type: 'button', class: 'pill own', 'aria-pressed': String(!!book.owned),
    'aria-label': `I own a physical copy of ${book.title}`,
    text: book.owned ? 'On my shelf' : 'Own it?',
    onclick: () => updateBook(book.id, { owned: !book.owned }),
  });
}

function genreButtons(book) {
  return (book.genres || []).map((g) => h('button', {
    type: 'button', class: 'pill genre', title: `Show only ${g}`, text: g,
    onclick: () => { ui.genre = g; render(); window.scrollTo({ top: $('.tabs').offsetTop - 12, behavior: 'smooth' }); },
  }));
}

function cardEl(book) {
  const summary = book.summary ? h('p', { class: 'card-summary', title: 'Show more', text: book.summary }) : null;
  if (summary) summary.addEventListener('click', () => summary.classList.toggle('open'));
  const narrow = window.matchMedia('(max-width: 639px)').matches;
  return h('li', { class: `card ${book.status === 'finished' ? 'finished' : ''}` },
    h('div', { class: 'card-cover' }, coverEl(book, narrow ? 'row-size' : 'card-size', { owned: book.owned })),
    h('div', { class: 'card-text' },
      h('h2', { class: 'card-title', text: book.title }),
      book.author ? h('p', { class: 'card-author', text: book.author }) : null),
    h('div', { class: 'card-meta' },
      h('span', { text: book.pages ? `${Number(book.pages).toLocaleString()} pages` : '' }),
      starsEl(book)),
    summary,
    h('div', { class: 'card-tags' }, statusSelect(book), ownedButton(book), genreButtons(book)),
    h('div', { class: 'card-actions' },
      h('button', { type: 'button', class: 'link', text: 'Edit', 'aria-label': `Edit ${book.title}`, onclick: () => openEditor(book) }),
      h('button', { type: 'button', class: 'link danger', text: 'Remove', 'aria-label': `Remove ${book.title}`, onclick: () => removeBook(book) })));
}

function renderList() {
  const books = visibleBooks();
  $('#list').replaceChildren(...books.map(cardEl));
  const empty = $('#empty');
  empty.hidden = books.length > 0;
  if (books.length) return;
  if (!state.books.length) {
    empty.replaceChildren(
      h('p', { class: 'fell', text: 'Your shelf is waiting.' }),
      h('p', { text: 'Add your first book to start your list.' }),
      h('p', {}, h('button', { type: 'button', class: 'btn ribbon', onclick: () => openEditor({}, true) }, icon('plusIcon'), 'Add a book')));
  } else {
    empty.replaceChildren(h('p', { class: 'fell', text: 'Nothing here.' }), h('p', { text: 'No books match these filters.' }));
  }
}

// Re-render when crossing the phone breakpoint so covers switch size.
window.matchMedia('(max-width: 639px)').addEventListener('change', renderList);

// ---------- Editor ----------
let editingId = null;
let editingSource = {};
let editRating = null;
let editStatus = 'someday';
let editGenres = [];

function openEditor(book, isNew = false) {
  editingId = isNew ? null : book.id;
  $('#editEyebrow').textContent = isNew ? 'New on the shelf' : 'On the shelf';
  $('#editHeading').textContent = isNew ? 'Add a book' : 'Edit book';
  $('#lookup').hidden = !isNew;
  $('#lookupInput').value = '';
  closeResults();
  fillEditor(book, { status: book.status || 'someday', owned: !!book.owned });
  $('#editDialog').showModal();
  (isNew ? $('#lookupInput') : $('#fTitle')).focus();
}

// Put a book's details into the form. Status and owned are kept as passed in.
function fillEditor(book, keep) {
  editingSource = book;
  $('#fTitle').value = book.title || '';
  $('#fAuthor').value = book.author || '';
  $('#fPages').value = book.pages || '';
  $('#fSummary').value = book.summary || '';
  $('#fCover').value = book.cover || '';
  $('#fOwned').checked = keep.owned;
  $('#titleError').hidden = true;
  editRating = book.rating ?? null;
  editStatus = keep.status;
  editGenres = [...(book.genres || [])];
  $('#genreInput').value = '';
  renderStarInput();
  renderStatusSeg();
  renderGenreChips();
  updateCoverPreview();
}

function updateCoverPreview() {
  const title = $('#fTitle').value.trim();
  const empty = h('div', { class: 'cover-empty' }, icon('bookIcon', 40),
    h('span', { class: 'fell', text: title || 'Cover preview' }),
    h('small', { text: 'Paste a cover image URL to see it here' }));
  $('#coverPreview').replaceChildren(coverEl({ title, cover: $('#fCover').value }, 'preview', { empty, bg: '#D3E2CC' }));
}

function renderStarInput() {
  const n = editRating == null ? 0 : Math.round(editRating);
  $('#ratingStars').replaceChildren(...[1, 2, 3, 4, 5].map((i) => h('button', {
    type: 'button', class: i <= n ? 'on' : '', 'aria-pressed': String(i === n),
    'aria-label': `${i} ${i === 1 ? 'star' : 'stars'}`, text: i <= n ? '★' : '☆',
    onclick: () => { editRating = (n === i && Number.isInteger(editRating)) ? null : i; renderStarInput(); },
  })));
  const src = editingSource;
  let note = 'Not rated';
  if (editRating != null) {
    note = editRating === src.rating && src.ratingCount
      ? `${Number(editRating).toFixed(1)} from ${src.ratingCount.toLocaleString()} readers`
      : `${Number(editRating).toFixed(1)} · your rating`;
  }
  $('#ratingNote').textContent = note;
}

function renderStatusSeg() {
  $('#statusSeg').replaceChildren(...STATUSES.map(([v, label]) => h('button', {
    type: 'button', 'data-s': v, 'aria-pressed': String(editStatus === v), text: label,
    onclick: () => { editStatus = v; renderStatusSeg(); },
  })));
}

function renderGenreChips() {
  const input = $('#genreInput');
  const chips = editGenres.map((g, i) => h('span', { class: 'chip' }, g,
    h('button', { type: 'button', 'aria-label': `Remove ${g}`, text: '×',
      onclick: () => { editGenres.splice(i, 1); renderGenreChips(); input.focus(); } })));
  $('#genreBox').replaceChildren(...chips, input);
}

function addGenres(text) {
  for (const raw of text.split(',')) {
    const g = raw.trim();
    if (g && !editGenres.some((x) => x.toLowerCase() === g.toLowerCase())) editGenres.push(g);
  }
  renderGenreChips();
}

function saveEditor(e) {
  e.preventDefault();
  const pending = $('#genreInput').value;
  if (pending.trim()) { addGenres(pending); $('#genreInput').value = ''; }
  const title = $('#fTitle').value.trim();
  if (!title) {
    $('#titleError').hidden = false;
    $('#fTitle').focus();
    return;
  }
  const pages = parseInt($('#fPages').value, 10);
  const rating = editRating;
  const src = editingSource;
  const sameRating = rating === (src.rating ?? null);
  const data = {
    title,
    author: $('#fAuthor').value.trim(),
    pages: Number.isFinite(pages) && pages > 0 ? pages : null,
    summary: $('#fSummary').value.trim(),
    genres: [...editGenres],
    cover: safeUrl($('#fCover').value.trim()),
    status: editStatus,
    owned: $('#fOwned').checked,
    rating,
    // A rating chosen by hand has no reader count; an untouched one keeps its source.
    ratingCount: sameRating ? (src.ratingCount ?? null) : null,
    // Clearing the rating by hand means "don't look it up again".
    ratingFetched: sameRating ? !!src.ratingFetched : true,
  };
  if (editingId) {
    updateBook(editingId, data);
  } else {
    const dupe = state.books.find((b) => b.title.toLowerCase() === title.toLowerCase());
    if (dupe && !confirm(`"${dupe.title}" is already on your list. Add it again?`)) return;
    const now = Date.now();
    state.books.push({ id: uid(), ...data, addedAt: now, updatedAt: now });
    commit();
    if (data.rating == null && !data.ratingFetched) backfillRatings();
  }
  $('#editDialog').close();
}

// ---------- Book lookup ----------
async function searchGoogle(q) {
  const res = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=8&printType=books`);
  if (!res.ok) throw new Error('google ' + res.status);
  const json = await res.json();
  return (json.items || []).map(({ volumeInfo: v = {} }) => {
    const genres = [];
    for (const cat of v.categories || []) for (const part of cat.split('/')) {
      const p = part.trim();
      if (p && p !== 'General' && !genres.some((g) => g.toLowerCase() === p.toLowerCase())) genres.push(p);
    }
    return {
      title: v.subtitle && v.title && v.title.length < 40 ? `${v.title}: ${v.subtitle}` : (v.title || ''),
      author: (v.authors || []).join(', '),
      pages: v.pageCount || null,
      year: (v.publishedDate || '').slice(0, 4),
      cover: safeUrl((v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail)) || ''),
      ...ratingFrom(v.averageRating, v.ratingsCount),
      summary: brief(stripHtml(v.description)),
      genres: genres.slice(0, 3),
    };
  }).filter((r) => r.title);
}

async function searchOpenLibrary(q) {
  const fields = 'key,title,author_name,number_of_pages_median,cover_i,first_publish_year,subject,ratings_average,ratings_count';
  const res = await fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=8&fields=${fields}`);
  if (!res.ok) throw new Error('openlibrary ' + res.status);
  const json = await res.json();
  return (json.docs || []).map((d) => ({
    title: d.title || '',
    author: (d.author_name || []).slice(0, 2).join(', '),
    pages: d.number_of_pages_median || null,
    year: d.first_publish_year ? String(d.first_publish_year) : '',
    cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : '',
    summary: '',
    olKey: d.key,
    genres: olGenres(d.subject),
    ...ratingFrom(d.ratings_average, d.ratings_count),
  })).filter((r) => r.title);
}

function ratingFrom(avg, count) {
  return avg && count
    ? { rating: Math.round(avg * 10) / 10, ratingCount: count, ratingFetched: true }
    : { rating: null, ratingCount: null, ratingFetched: false };
}

// Look up the reader rating for one book on Open Library.
async function fetchRating(book) {
  const params = new URLSearchParams({ title: book.title, limit: '1', fields: 'ratings_average,ratings_count' });
  if (book.author) params.set('author', book.author.split(',')[0].trim());
  const res = await fetch(`https://openlibrary.org/search.json?${params}`);
  if (!res.ok) throw new Error('openlibrary ' + res.status);
  const [doc] = (await res.json()).docs || [];
  return doc ? ratingFrom(doc.ratings_average, doc.ratings_count) : ratingFrom();
}

// Fill in ratings for books that don't have one yet (each book is only tried once).
let backfilling = false;
async function backfillRatings() {
  if (backfilling) return;
  backfilling = true;
  try {
    const todo = state.books.filter((b) => b.rating == null && !b.ratingFetched);
    let changed = false;
    for (const book of todo) {
      let found;
      try { found = await fetchRating(book); } catch { break; } // offline or rate-limited: try again next visit
      const cur = findBook(book.id);
      if (!cur || cur.rating != null) continue;
      Object.assign(cur, found, { ratingFetched: true, updatedAt: Date.now() });
      changed = true;
    }
    if (changed) commit();
  } finally {
    backfilling = false;
  }
}

// Open Library subjects are noisy ("genre:fantasy", "Fiction, general", "nyt:...").
function olGenres(subjects) {
  const out = [];
  for (const raw of subjects || []) {
    const m = raw.match(/^([a-z_]+):(.+)$/i);
    if (m && m[1].toLowerCase() !== 'genre') continue;
    const s = (m ? m[2] : raw).replace(/[-_]/g, ' ').trim();
    if (!s || s.length > 20 || /[,()]/.test(s) || /^(fiction|general|accessible book|protected daisy|in library)$/i.test(s)) continue;
    const nice = s.charAt(0).toUpperCase() + s.slice(1);
    if (!out.some((g) => g.toLowerCase() === nice.toLowerCase())) out.push(nice);
    if (out.length === 3) break;
  }
  return out;
}

function cleanMarkdown(t) {
  return t
    .replace(/\(\[source\]\[\d+\]\)/gi, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\d+\]:\s*\S+/g, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(^|\s)[*_]([^*_\n]+)[*_]/g, '$1$2');
}

function cleanOpenLibraryDescription(d) {
  let t = typeof d === 'string' ? d : (d && d.value) || '';
  t = t.split(/\n-{3,}/)[0];
  return brief(cleanMarkdown(t));
}

async function googleSummary(title, author) {
  const q = `intitle:${title}` + (author ? ` inauthor:${author.split(',')[0]}` : '');
  const [hit] = await searchGoogle(q);
  return hit ? hit.summary : '';
}

let searchSeq = 0;

async function runLookup() {
  const q = $('#lookupInput').value.trim();
  if (!q) { $('#lookupInput').focus(); return; }
  const seq = ++searchSeq;
  const box = $('#lookupResults');
  box.hidden = false;
  box.replaceChildren(h('p', { class: 'note', text: 'Searching…' }));
  let results = [];
  let failed = false;
  // Open Library first: it's free with no quota. Google Books is the backup.
  try { results = await searchOpenLibrary(q); } catch { failed = true; }
  if (!results.length) {
    try { results = await searchGoogle(q); failed = false; } catch { /* keep earlier state */ }
  }
  if (seq !== searchSeq) return;

  const manual = h('button', {
    type: 'button', class: 'result manual', text: `Fill it in myself`,
    onclick: () => { closeResults(); if (!$('#fTitle').value.trim()) $('#fTitle').value = q; updateCoverPreview(); $('#fAuthor').focus(); },
  });
  const rows = results.map((r) => h('button', { type: 'button', class: 'result', onclick: () => chooseResult(r) },
    coverEl(r, 'sm'),
    h('div', {},
      h('div', { class: 'r-title', text: r.title }),
      h('div', { class: 'r-meta', text: [r.author, r.year, r.pages ? `${r.pages} pp` : ''].filter(Boolean).join(' · ') }))));
  const note = failed
    ? h('p', { class: 'note', text: "Couldn't reach the book databases. You can still fill it in yourself." })
    : !results.length ? h('p', { class: 'note', text: 'No matches found.' }) : null;
  box.replaceChildren(...[note, ...rows, manual].filter(Boolean));
}

async function chooseResult(r) {
  closeResults();
  $('#lookupInput').value = '';
  const keep = { status: editStatus, owned: $('#fOwned').checked };
  fillEditor(r, keep);
  if (!r.summary) {
    $('#fSummary').placeholder = 'Looking for a summary…';
    let summary = '';
    if (r.olKey) {
      try {
        const res = await fetch(`https://openlibrary.org${r.olKey}.json`);
        if (res.ok) summary = cleanOpenLibraryDescription((await res.json()).description);
      } catch { /* try Google next */ }
    }
    if (!summary) {
      try { summary = await googleSummary(r.title, r.author); } catch { /* leave blank */ }
    }
    $('#fSummary').placeholder = '';
    if (editingSource === r && !$('#fSummary').value) $('#fSummary').value = summary;
  }
}

function closeResults() {
  searchSeq++;
  $('#lookupResults').hidden = true;
  $('#lookupResults').replaceChildren();
}

// ---------- Pick for me ----------
let pickedId = null;

function pickBook() {
  const upNext = state.books.filter((b) => b.status === 'next');
  const pool = upNext.length ? upNext : state.books.filter((b) => b.status === 'someday');
  const card = $('#pickCard');
  if (!pool.length) {
    pickedId = null;
    card.replaceChildren(h('div', { class: 'pick-empty', text: 'Mark some books Up next or Someday, and this will choose one for you.' }));
  } else {
    const choices = pool.length > 1 ? pool.filter((b) => b.id !== pickedId) : pool;
    const book = choices[Math.floor(Math.random() * choices.length)];
    pickedId = book.id;
    card.replaceChildren(
      h('div', { class: 'pick-oval' }, coverEl(book, 'pick')),
      h('div', { class: 'pick-info' },
        h('div', { class: 'row' }, h('h3', { text: book.title }), starsEl(book, false)),
        h('p', { class: 'by', text: [book.author, book.pages ? `${Number(book.pages).toLocaleString()} pages` : ''].filter(Boolean).join(' · ') }),
        book.summary ? h('p', { class: 'sum', text: book.summary }) : null,
        h('div', { class: 'tags' },
          (book.genres || []).map((g) => h('span', { class: 'pill genre', text: g })),
          book.owned ? h('span', { class: 'pill shelf-pill', text: 'On my shelf' }) : null)));
  }
  $('#pickAgainBtn').hidden = pool.length < 2;
  $('#startReadingBtn').hidden = !pickedId;
  const dlg = $('#pickDialog');
  if (!dlg.open) dlg.showModal();
}

// ---------- GitHub Gist sync ----------
const hasToken = () => !!localStorage.getItem(LS_TOKEN);
let syncState = 'off';
let syncDetail = '';

function setSync(status, detail = '') {
  syncState = status;
  syncDetail = detail;
  const labels = { off: 'Local only', syncing: 'Syncing…', ok: 'Synced', error: 'Sync error' };
  const btn = $('#syncBtn');
  btn.dataset.state = status;
  btn.querySelector('.sync-label').textContent = labels[status];
  btn.title = detail || 'Sync and backup';
  $('.status-box').dataset.state = status;
  $('#footNote').textContent = status === 'off' ? 'Saved in this browser automatically.'
    : status === 'error' ? 'Saved in this browser. The last sync failed.'
    : 'Saved in this browser and synced with GitHub.';
  renderSyncInfo();
}

function renderSyncInfo() {
  const info = $('#syncInfo');
  const gistId = localStorage.getItem(LS_GIST);
  if (!hasToken()) {
    info.replaceChildren(h('b', { text: 'Local only.' }), ' Your list saves in this browser automatically.');
  } else if (syncState === 'error') {
    info.replaceChildren(h('b', { text: 'Sync error.' }), ' ', syncDetail || 'The last sync failed.');
  } else if (syncState === 'syncing') {
    info.replaceChildren(h('b', { text: 'Syncing…' }));
  } else {
    info.replaceChildren(h('b', { text: 'Connected.' }), ' Your list is kept in ',
      gistId ? h('a', { href: `https://gist.github.com/${encodeURIComponent(gistId)}`, target: '_blank', rel: 'noopener', text: 'a secret gist' }) : 'a secret gist',
      syncDetail ? `. ${syncDetail}.` : '.');
  }
  $('#tokenInput').placeholder = hasToken() ? 'Connected. Paste a new token to replace it.' : 'ghp_…';
}

async function gh(path, opts = {}) {
  const res = await fetch('https://api.github.com' + path, {
    ...opts,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + localStorage.getItem(LS_TOKEN),
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (!res.ok) {
    const msg = res.status === 401 ? 'GitHub rejected the token. Check it in sync settings.'
      : (res.status === 403 || (res.status === 404 && path === '/gists')) ? 'The token needs the gist scope.'
      : `GitHub returned an error (${res.status}). Try again later.`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

async function ensureGist() {
  let id = localStorage.getItem(LS_GIST);
  if (id) return id;
  for (let page = 1; page <= 10 && !id; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`);
    const hit = list.find((g) => g.files && g.files[GIST_FILE]);
    if (hit) id = hit.id;
    if (list.length < 100) break;
  }
  if (!id) {
    const gist = await gh('/gists', {
      method: 'POST',
      body: JSON.stringify({
        description: 'My to-be-read list (used by the TBR app)',
        public: false,
        files: { [GIST_FILE]: { content: JSON.stringify(emptyData()) } },
      }),
    });
    id = gist.id;
  }
  localStorage.setItem(LS_GIST, id);
  return id;
}

async function pullRemote(id) {
  const gist = await gh('/gists/' + id);
  const file = gist.files && gist.files[GIST_FILE];
  if (!file) return emptyData();
  let content = file.content;
  if (file.truncated) content = await (await fetch(file.raw_url, { cache: 'no-store' })).text();
  try { return normalizeData(JSON.parse(content)); } catch { return emptyData(); }
}

async function pushRemote(id, data) {
  await gh('/gists/' + id, {
    method: 'PATCH',
    body: JSON.stringify({ files: { [GIST_FILE]: { content: JSON.stringify(data, null, 1) } } }),
  });
}

let syncing = null;
let syncAgain = false;
let pushTimer = null;

function schedulePush() {
  if (!hasToken()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(sync, 1200);
}

async function sync() {
  clearTimeout(pushTimer);
  if (!hasToken()) { setSync('off'); return; }
  if (syncing) { syncAgain = true; return syncing; }
  setSync('syncing');
  syncing = (async () => {
    try {
      const id = await ensureGist();
      const remote = await pullRemote(id);
      // Merge synchronously right after the pull so edits made meanwhile are kept.
      state = merge(state, remote);
      saveLocal();
      render();
      if (canonical(state) !== canonical(remote)) await pushRemote(id, state);
      setSync('ok', `Last synced ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
    } catch (err) {
      if (err.status === 404) localStorage.removeItem(LS_GIST);
      setSync('error', err.message || "Couldn't reach GitHub.");
    } finally {
      syncing = null;
      if (syncAgain) { syncAgain = false; sync(); }
    }
  })();
  return syncing;
}

// ---------- Backup ----------
function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `tbr-backup-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importData(file) {
  try {
    const data = normalizeData(JSON.parse(await file.text()));
    const before = state.books.length;
    state = merge(state, data);
    commit();
    alert(`Imported. Your list went from ${before} to ${state.books.length} books.`);
  } catch {
    alert("That file isn't a TBR backup.");
  }
}

// ---------- Wire up ----------
function init() {
  const actions = {
    pick: pickBook,
    add: () => openEditor({}, true),
    sync: () => { renderSyncInfo(); $('#settingsDialog').showModal(); },
    export: exportData,
    import: () => $('#importInput').click(),
  };
  $$('[data-action]').forEach((btn) => btn.addEventListener('click', () => actions[btn.dataset.action]()));
  $('#syncBtn').addEventListener('click', actions.sync);

  $('#filterInput').addEventListener('input', (e) => { ui.query = e.target.value; renderList(); });
  $('#sortSelect').addEventListener('change', (e) => { ui.sort = e.target.value; renderList(); });
  $('#ownedToggle').addEventListener('click', () => { ui.ownedOnly = !ui.ownedOnly; render(); });

  // Editor
  $('#editForm').addEventListener('submit', saveEditor);
  $('#fCover').addEventListener('input', updateCoverPreview);
  $('#fTitle').addEventListener('input', () => { $('#titleError').hidden = true; updateCoverPreview(); });
  $('#lookupBtn').addEventListener('click', runLookup);
  $('#lookupInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runLookup(); } });
  $('#lookupInput').addEventListener('input', () => { if (!$('#lookupInput').value.trim()) closeResults(); });
  const genreInput = $('#genreInput');
  genreInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addGenres(genreInput.value);
      genreInput.value = '';
      genreInput.focus();
    } else if (e.key === 'Backspace' && !genreInput.value && editGenres.length) {
      editGenres.pop();
      renderGenreChips();
      genreInput.focus();
    }
  });
  genreInput.addEventListener('blur', () => {
    if (genreInput.value.trim()) { addGenres(genreInput.value); genreInput.value = ''; }
  });
  $('#genreBox').addEventListener('click', (e) => { if (e.target.id === 'genreBox') genreInput.focus(); });

  $$('[data-close]').forEach((btn) => btn.addEventListener('click', () => btn.closest('dialog').close()));
  // Close a dialog by clicking the dimmed backdrop.
  $$('dialog').forEach((dlg) => dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }));

  // Pick for me
  $('#pickAgainBtn').addEventListener('click', pickBook);
  $('#startReadingBtn').addEventListener('click', () => {
    if (pickedId) updateBook(pickedId, { status: 'reading' });
    $('#pickDialog').close();
  });

  // Sync and backup
  $('#settingsForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const token = $('#tokenInput').value.trim();
    if (!token && !hasToken()) { $('#tokenInput').focus(); return; }
    if (token) {
      localStorage.setItem(LS_TOKEN, token);
      localStorage.removeItem(LS_GIST);
      $('#tokenInput').value = '';
    }
    sync();
  });
  $('#syncNowBtn').addEventListener('click', () => sync());
  $('#disconnectBtn').addEventListener('click', () => {
    localStorage.removeItem(LS_TOKEN);
    localStorage.removeItem(LS_GIST);
    setSync('off');
  });
  $('#importInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) importData(file);
    e.target.value = '';
  });

  // Keep tabs and devices in step.
  window.addEventListener('storage', (e) => { if (e.key === LS_DATA) { state = loadLocal(); render(); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });

  render();
  // Sync first so a rating found on another device isn't looked up twice.
  Promise.resolve(hasToken() ? sync() : setSync('off')).finally(backfillRatings);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();
