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
const STATUS_LABEL = Object.fromEntries(STATUSES);
const PAGES_PER_HOUR = 40;

// ---------- Small helpers ----------
const $ = (sel) => document.querySelector(sel);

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

function hashHue(str) {
  let x = 0;
  for (const c of str || '?') x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return x % 360;
}

function coverEl(book, size = '') {
  const placeholder = () => h('div', {
    class: `cover ph ${size}`,
    style: `background: hsl(${hashHue(book.title)} 32% 42%)`,
    'aria-hidden': 'true',
    text: (book.title || '?').trim().charAt(0).toUpperCase(),
  });
  const src = safeUrl(book.cover);
  if (!src) return placeholder();
  const img = h('img', { class: `cover ${size}`, src, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(placeholder()), { once: true });
  // Some sources return a tiny blank image instead of an error.
  img.addEventListener('load', () => { if (img.naturalWidth < 10) img.replaceWith(placeholder()); }, { once: true });
  return img;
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
  renderChips();
  renderGenres();
  renderList();
}

function renderStats() {
  const toRead = state.books.filter((b) => b.status !== 'finished');
  const pages = toRead.reduce((sum, b) => sum + (Number(b.pages) || 0), 0);
  let text = `${toRead.length} ${toRead.length === 1 ? 'book' : 'books'} to read`;
  if (pages) {
    const hours = Math.max(1, Math.round(pages / PAGES_PER_HOUR));
    text += ` · ${pages.toLocaleString()} pages · about ${hours.toLocaleString()} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  $('#stats').textContent = text;
}

function renderChips() {
  const counts = { toread: 0 };
  for (const b of state.books) {
    counts[b.status] = (counts[b.status] || 0) + 1;
    if (b.status !== 'finished') counts.toread++;
  }
  const chips = [['toread', 'To read'], ...STATUSES].map(([key, label]) =>
    h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(ui.status === key),
      onclick: () => { ui.status = key; render(); },
    }, label, h('span', { class: 'n', text: counts[key] || 0 })));
  const ownedCount = state.books.filter((b) => b.owned).length;
  chips.push(h('button', {
    type: 'button', class: 'chip toggle', 'aria-pressed': String(ui.ownedOnly),
    title: 'Show only books you own a physical copy of',
    onclick: () => { ui.ownedOnly = !ui.ownedOnly; render(); },
  }, 'Owned only', h('span', { class: 'n', text: ownedCount })));
  $('#statusChips').replaceChildren(...chips);
}

function allGenres() {
  const map = new Map();
  for (const b of state.books) for (const g of b.genres || []) {
    const key = g.toLowerCase();
    if (!map.has(key)) map.set(key, g);
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b));
}

function renderGenres() {
  const genres = allGenres();
  if (ui.genre && !genres.some((g) => g.toLowerCase() === ui.genre.toLowerCase())) genres.unshift(ui.genre);
  const sel = $('#genreSelect');
  sel.replaceChildren(
    h('option', { value: '', text: 'All genres' }),
    ...genres.map((g) => h('option', { value: g, text: g })));
  sel.value = ui.genre;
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
  const sel = h('select', { class: 'status', 'data-s': book.status, 'aria-label': `Status of ${book.title}` },
    ...STATUSES.map(([v, label]) => h('option', { value: v, text: label })));
  sel.value = book.status;
  sel.addEventListener('change', () => updateBook(book.id, { status: sel.value }));
  return sel;
}

function ratingEl(book) {
  if (book.rating == null) return null;
  const value = Number(book.rating).toFixed(1);
  const title = book.ratingCount
    ? `Average ${value} out of 5 from ${book.ratingCount.toLocaleString()} reader ratings`
    : `Rated ${value} out of 5`;
  return h('span', { class: 'rating', title },
    h('span', { class: 'star', 'aria-hidden': 'true', text: '★ ' }), value,
    book.ratingCount ? h('span', { class: 'count', text: `(${formatCount(book.ratingCount)})` }) : null);
}

function ownedToggle(book) {
  const box = h('input', { type: 'checkbox', 'aria-label': `I own a physical copy of ${book.title}` });
  box.checked = !!book.owned;
  box.addEventListener('change', () => updateBook(book.id, { owned: box.checked }));
  return h('label', { class: `own ${book.owned ? 'on' : ''}`, title: 'I own a physical copy' }, box, book.owned ? 'Owned' : 'Own it?');
}

function entryEl(book) {
  const summary = book.summary
    ? h('p', { class: 'summary', title: 'Show more', text: book.summary })
    : null;
  if (summary) summary.addEventListener('click', () => summary.classList.toggle('open'));
  return h('li', { class: `entry ${book.status === 'finished' ? 'finished' : ''}` },
    coverEl(book),
    h('div', { class: 'entry-body' },
      h('div', { class: 'entry-head' },
        h('h2', { class: 'entry-title', text: book.title }),
        h('div', { class: 'head-right' },
          ratingEl(book),
          book.pages ? h('span', { class: 'pages', text: `${Number(book.pages).toLocaleString()} pp` }) : null)),
      book.author ? h('p', { class: 'author', text: book.author }) : null,
      summary,
      h('div', { class: 'meta' },
        statusSelect(book),
        ownedToggle(book),
        (book.genres || []).map((g) => h('button', {
          type: 'button', class: 'tag', title: `Show only ${g}`, text: g,
          onclick: () => { ui.genre = g; render(); },
        })),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'link-btn', text: 'Edit', onclick: () => openEditor(book) }),
        h('button', { type: 'button', class: 'link-btn danger', text: 'Remove', onclick: () => removeBook(book) }))));
}

function renderList() {
  const books = visibleBooks();
  $('#list').replaceChildren(...books.map(entryEl));
  const empty = $('#empty');
  empty.hidden = books.length > 0;
  if (books.length) return;
  if (!state.books.length) {
    empty.replaceChildren(h('p', { text: 'Your list is empty.' }), h('p', { text: 'Type a title above to add your first book.' }));
  } else {
    empty.replaceChildren(h('p', { text: 'No books match these filters.' }));
  }
}

// ---------- Editor ----------
let editingId = null;
let editingSource = {};

function openEditor(book, isNew = false) {
  editingId = isNew ? null : book.id;
  editingSource = book;
  $('#fRating').value = book.rating != null ? Number(book.rating).toFixed(1) : '';
  $('#editHeading').textContent = isNew ? 'Add book' : 'Edit book';
  $('#fTitle').value = book.title || '';
  $('#fAuthor').value = book.author || '';
  $('#fPages').value = book.pages || '';
  $('#fSummary').value = book.summary || '';
  $('#fGenres').value = (book.genres || []).join(', ');
  $('#fCover').value = book.cover || '';
  $('#fStatus').value = book.status || 'someday';
  $('#fOwned').checked = !!book.owned;
  $('#titleError').hidden = true;
  updateCoverPreview();
  $('#editDialog').showModal();
}

function updateCoverPreview() {
  $('#coverPreview').replaceChildren(coverEl({ title: $('#fTitle').value || '?', cover: $('#fCover').value }, 'lg'));
}

function parseGenres(text) {
  const seen = new Set();
  return text.split(',').map((g) => g.trim()).filter((g) => {
    const k = g.toLowerCase();
    if (!g || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function saveEditor(e) {
  e.preventDefault();
  const title = $('#fTitle').value.trim();
  if (!title) {
    $('#titleError').hidden = false;
    $('#fTitle').focus();
    return;
  }
  const pages = parseInt($('#fPages').value, 10);
  const ratingText = $('#fRating').value.trim();
  let rating = ratingText === '' ? null : Math.round(parseFloat(ratingText) * 10) / 10;
  if (rating != null && !(rating >= 0 && rating <= 5)) rating = null;
  const src = editingSource;
  const sameRating = rating === (src.rating ?? null);
  const data = {
    rating,
    // A rating typed by hand has no reader count; an untouched one keeps its source.
    ratingCount: sameRating ? (src.ratingCount ?? null) : null,
    // Clearing the rating by hand means "don't look it up again".
    ratingFetched: sameRating ? !!src.ratingFetched : true,
    title,
    author: $('#fAuthor').value.trim(),
    pages: Number.isFinite(pages) && pages > 0 ? pages : null,
    summary: $('#fSummary').value.trim(),
    genres: parseGenres($('#fGenres').value),
    cover: safeUrl($('#fCover').value.trim()),
    status: $('#fStatus').value,
    owned: $('#fOwned').checked,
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

function formatCount(n) {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n);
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

async function runSearch(q) {
  const seq = ++searchSeq;
  const box = $('#results');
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
    type: 'button', class: 'result manual', text: `Enter "${q}" manually`,
    onclick: () => { closeResults(); $('#searchInput').value = ''; openEditor({ title: q, status: 'someday' }, true); },
  });
  const rows = results.map((r) => h('button', { type: 'button', class: 'result', onclick: () => chooseResult(r) },
    coverEl(r, 'sm'),
    h('div', {},
      h('div', { class: 'r-title', text: r.title }),
      h('div', { class: 'r-meta', text: [r.author, r.year, r.pages ? `${r.pages} pp` : ''].filter(Boolean).join(' · ') }))));
  const note = failed
    ? h('p', { class: 'note', text: "Couldn't reach the book databases. You can still add it by hand." })
    : !results.length ? h('p', { class: 'note', text: 'No matches found.' }) : null;
  box.replaceChildren(...[note, ...rows, manual].filter(Boolean));
}

async function chooseResult(r) {
  closeResults();
  $('#searchInput').value = '';
  let summary = r.summary;
  if (!summary && r.olKey) {
    try {
      const res = await fetch(`https://openlibrary.org${r.olKey}.json`);
      if (res.ok) summary = cleanOpenLibraryDescription((await res.json()).description);
    } catch { /* try Google next */ }
  }
  if (!summary) {
    try { summary = await googleSummary(r.title, r.author); } catch { /* leave blank */ }
  }
  openEditor({ ...r, summary, status: 'someday' }, true);
}

function closeResults() {
  searchSeq++;
  $('#results').hidden = true;
  $('#results').replaceChildren();
}

// ---------- Pick for me ----------
let pickedId = null;

function pickBook() {
  const upNext = state.books.filter((b) => b.status === 'next');
  const pool = upNext.length ? upNext : state.books.filter((b) => b.status === 'someday');
  const card = $('#pickCard');
  if (!pool.length) {
    pickedId = null;
    card.replaceChildren(h('p', { class: 'help', text: 'Add some books marked Up next or Someday, and this will choose one for you.' }));
  } else {
    const choices = pool.length > 1 ? pool.filter((b) => b.id !== pickedId) : pool;
    const book = choices[Math.floor(Math.random() * choices.length)];
    pickedId = book.id;
    card.replaceChildren(h('div', { class: 'pick' },
      coverEl(book, 'lg'),
      h('div', {},
        h('h2', { text: book.title }),
        book.author ? h('p', { class: 'author', text: book.author }) : null,
        book.summary ? h('p', { class: 'summary open', text: book.summary }) : null)));
  }
  $('#pickAgainBtn').hidden = pool.length < 2;
  $('#startReadingBtn').hidden = !pickedId;
  const dlg = $('#pickDialog');
  if (!dlg.open) dlg.showModal();
}

// ---------- GitHub Gist sync ----------
const hasToken = () => !!localStorage.getItem(LS_TOKEN);

function setSync(status, detail = '') {
  const btn = $('#syncBtn');
  btn.dataset.state = status;
  const labels = { off: 'Local only', syncing: 'Syncing…', ok: 'Synced', error: 'Sync error' };
  $('#syncLabel').textContent = labels[status];
  btn.title = detail || 'Sync and backup';
  renderSyncInfo(detail);
}

function renderSyncInfo(detail) {
  const info = $('#syncInfo');
  const gistId = localStorage.getItem(LS_GIST);
  if (!hasToken()) {
    info.replaceChildren('Not connected. Your list is saved only in this browser.');
  } else if ($('#syncBtn').dataset.state === 'error') {
    info.replaceChildren(detail || 'The last sync failed.');
  } else if (gistId) {
    info.replaceChildren('Connected. Your list is stored in ',
      h('a', { href: `https://gist.github.com/${encodeURIComponent(gistId)}`, target: '_blank', rel: 'noopener', text: 'this secret gist' }), '.');
  } else {
    info.replaceChildren('Connected.');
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
      : res.status === 403 || res.status === 404 && path === '/gists' ? 'The token needs the gist scope.'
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
      setSync('ok', `Last synced ${new Date().toLocaleTimeString()}`);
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
  $('#fStatus').replaceChildren(...STATUSES.map(([v, label]) => h('option', { value: v, text: label })));

  $('#searchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#searchInput').value.trim();
    if (q) runSearch(q); else $('#searchInput').focus();
  });
  $('#searchInput').addEventListener('input', () => { if (!$('#searchInput').value.trim()) closeResults(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.add')) closeResults(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#results').hidden) closeResults(); });

  $('#filterInput').addEventListener('input', (e) => { ui.query = e.target.value; renderList(); });
  $('#genreSelect').addEventListener('change', (e) => { ui.genre = e.target.value; render(); });
  $('#sortSelect').addEventListener('change', (e) => { ui.sort = e.target.value; renderList(); });

  $('#editForm').addEventListener('submit', saveEditor);
  $('#fCover').addEventListener('input', updateCoverPreview);
  $('#fTitle').addEventListener('input', () => { $('#titleError').hidden = true; updateCoverPreview(); });

  document.querySelectorAll('[data-close]').forEach((btn) =>
    btn.addEventListener('click', () => btn.closest('dialog').close()));

  $('#pickBtn').addEventListener('click', pickBook);
  $('#pickAgainBtn').addEventListener('click', pickBook);
  $('#startReadingBtn').addEventListener('click', () => {
    if (pickedId) updateBook(pickedId, { status: 'reading' });
    $('#pickDialog').close();
  });

  $('#syncBtn').addEventListener('click', () => { renderSyncInfo(); $('#settingsDialog').showModal(); });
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
  $('#exportBtn').addEventListener('click', exportData);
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
