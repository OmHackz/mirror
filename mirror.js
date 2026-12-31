(function () {
  'use strict';

  var doc = document;
  doc.documentElement.classList.add('js');

  var index = Array.isArray(window.MIRROR_INDEX) ? window.MIRROR_INDEX : [];
  var form = doc.getElementById('mirror-search-form');
  var searchInput = doc.getElementById('mirror-search');
  var clearButton = doc.getElementById('mirror-clear');
  var status = doc.getElementById('mirror-status');
  var listing = doc.getElementById('listing');
  var listingBody = doc.getElementById('listing-body');
  var listingWrap = listing ? listing.parentNode : null;
  var resultsWrap = doc.getElementById('results-wrap');
  var resultsBody = doc.getElementById('results-body');
  var resultsEmpty = doc.getElementById('results-empty');
  var parentLink = doc.querySelector('.parent');
  var description = doc.querySelector('main .description');
  var emptyNote = doc.querySelector('main .empty');
  var scrollHint = doc.querySelector('.scroll-hint');

  var MAX_RESULTS = 500;
  var STORAGE_KEY = 'omhackz-mirror-sort';
  var NUMERIC = { size: true, date: true, downloads: true };
  var FIRST_DESC = { size: true, date: true, downloads: true };
  var VALID_KEYS = { name: true, size: true, date: true, downloads: true, sha: true, source: true, license: true };
  var state = { key: 'name', desc: false };
  var searchTimer = null;

  // ---------- persisted sort preference ----------

  function loadSort() {
    try {
      var raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var saved = JSON.parse(raw);
      if (saved && VALID_KEYS[saved.key] && typeof saved.desc === 'boolean') return saved;
    } catch (e) { /* storage unavailable */ }
    return null;
  }

  function saveSort() {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) { /* storage unavailable */ }
  }

  // ---------- sorting ----------

  function sortBody(tbody) {
    if (!tbody) return;
    var rows = Array.prototype.slice.call(tbody.querySelectorAll('tr'));
    var dir = state.desc ? -1 : 1;
    rows.sort(function (a, b) {
      // Folders always stay above files.
      var ka = a.getAttribute('data-kind') === 'folder' ? 0 : 1;
      var kb = b.getAttribute('data-kind') === 'folder' ? 0 : 1;
      if (ka !== kb) return ka - kb;

      var x = a.getAttribute('data-' + state.key) || '';
      var y = b.getAttribute('data-' + state.key) || '';
      var cmp;
      if (NUMERIC[state.key]) {
        cmp = (Number(x) || 0) - (Number(y) || 0);
      } else {
        // Empty values sort last regardless of direction.
        if (!x && y) return 1;
        if (x && !y) return -1;
        cmp = x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
      }
      if (cmp === 0) cmp = (a.getAttribute('data-name') || '').localeCompare(b.getAttribute('data-name') || '');
      return cmp * dir;
    });
    var frag = doc.createDocumentFragment();
    rows.forEach(function (row) { frag.appendChild(row); });
    tbody.appendChild(frag);
  }

  function activeBody() {
    return resultsWrap && !resultsWrap.hidden ? resultsBody : listingBody;
  }

  function syncHeaders() {
    var value = state.desc ? 'descending' : 'ascending';
    Array.prototype.forEach.call(doc.querySelectorAll('th[data-sort]'), function (th) {
      th.setAttribute('aria-sort', th.getAttribute('data-sort') === state.key ? value : 'none');
    });
  }

  function applySort(key, desc, persist) {
    state.key = key;
    state.desc = desc;
    syncHeaders();
    sortBody(activeBody());
    if (persist !== false) saveSort();
  }

  function activateSort(th) {
    var key = th.getAttribute('data-sort');
    if (!VALID_KEYS[key]) return;
    if (state.key === key) {
      applySort(key, !state.desc);
    } else {
      applySort(key, !!FIRST_DESC[key]);
    }
  }

  ['listing', 'results'].forEach(function (id) {
    var table = doc.getElementById(id);
    if (!table) return;
    Array.prototype.forEach.call(table.querySelectorAll('th[data-sort]'), function (th) {
      th.setAttribute('role', 'button');
      th.setAttribute('tabindex', '0');
      th.setAttribute('title', 'Click to sort');
      th.addEventListener('click', function () { activateSort(th); });
      th.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateSort(th);
        }
      });
    });
  });

  var savedSort = loadSort();
  if (savedSort) {
    applySort(savedSort.key, savedSort.desc, false);
  } else {
    // Static markup is already sorted by name with folders first.
    syncHeaders();
  }

  // ---------- search ----------

  function showListing() {
    if (resultsWrap) resultsWrap.hidden = true;
    if (listingWrap) listingWrap.hidden = false;
    if (parentLink) parentLink.hidden = false;
    if (description) description.hidden = false;
    if (emptyNote) emptyNote.hidden = false;
    if (resultsEmpty) resultsEmpty.hidden = true;
    if (status) status.textContent = '';
    if (clearButton) clearButton.hidden = true;
  }

  function runSearch() {
    if (!searchInput || !resultsWrap || !resultsBody) return;
    var query = searchInput.value.trim().toLowerCase();
    var tokens = query ? query.split(/\s+/) : [];
    if (!tokens.length) {
      resultsBody.innerHTML = '';
      showListing();
      return;
    }

    var html = [];
    var count = 0;
    for (var i = 0; i < index.length; i++) {
      var entry = index[i];
      var match = true;
      for (var j = 0; j < tokens.length; j++) {
        if (entry.text.indexOf(tokens[j]) === -1) {
          match = false;
          break;
        }
      }
      if (match) {
        count++;
        if (html.length < MAX_RESULTS) html.push(entry.html);
      }
    }

    resultsBody.innerHTML = html.join('');
    if (html.length) sortBody(resultsBody);

    resultsWrap.hidden = false;
    if (listingWrap) listingWrap.hidden = true;
    if (parentLink) parentLink.hidden = true;
    if (description) description.hidden = true;
    if (emptyNote) emptyNote.hidden = true;
    if (resultsEmpty) resultsEmpty.hidden = count > 0;
    if (scrollHint) scrollHint.hidden = false;
    if (clearButton) clearButton.hidden = false;

    if (count === 0) {
      status.textContent = 'No matches';
    } else if (count > MAX_RESULTS) {
      status.textContent = 'Showing first ' + MAX_RESULTS + ' of ' + count.toLocaleString('en-US') + ' matches — refine your search';
    } else {
      status.textContent = count.toLocaleString('en-US') + (count === 1 ? ' result' : ' results');
    }
  }

  function queueSearch() {
    if (searchTimer) window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(function () {
      searchTimer = null;
      runSearch();
    }, 60);
    if (clearButton) clearButton.hidden = !searchInput.value;
  }

  if (searchInput && resultsWrap) {
    searchInput.addEventListener('input', queueSearch);
    searchInput.addEventListener('focus', function () {
      // Typing while results are shown keeps the table hidden until cleared.
      if (!searchInput.value.trim() && resultsWrap.hidden === false) showListing();
    });
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && searchInput.value) {
        searchInput.value = '';
        runSearch();
      }
    });
  }

  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (searchTimer) { window.clearTimeout(searchTimer); searchTimer = null; }
      runSearch();
    });
  }

  if (clearButton) {
    clearButton.addEventListener('click', function () {
      if (!searchInput) return;
      searchInput.value = '';
      runSearch();
      searchInput.focus();
    });
  }

  // "/" focuses the search box, like classic file indexes.
  doc.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    var el = e.target;
    var tag = el && el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (el && el.isContentEditable)) return;
    if (!searchInput) return;
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
  });

  // ---------- copy full SHA-256 ----------

  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
    function fallback() {
      var area = doc.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      doc.body.appendChild(area);
      area.select();
      try { doc.execCommand('copy'); } catch (e) { /* ignore */ }
      doc.body.removeChild(area);
      done();
    }
  }

  function handleHashCopy(el) {
    var full = el.getAttribute('data-copy');
    if (!full) return;
    var original = el.textContent;
    var previousStatus = status ? status.textContent : '';
    copyText(full, function () {
      el.textContent = 'Copied!';
      if (status) status.textContent = 'Copied full SHA-256';
      window.setTimeout(function () {
        el.textContent = original;
        if (status) status.textContent = previousStatus;
      }, 1200);
    });
  }

  doc.addEventListener('click', function (e) {
    var el = e.target;
    while (el && el !== doc && !(el.classList && el.classList.contains('hash'))) el = el.parentNode;
    if (!el || !el.classList || !el.classList.contains('hash')) return;
    e.preventDefault();
    handleHashCopy(el);
  });

  doc.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var el = e.target;
    if (!el || !el.classList || !el.classList.contains('hash')) return;
    e.preventDefault();
    handleHashCopy(el);
  });
})();
