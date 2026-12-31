(function () {
  'use strict';

  document.documentElement.classList.add('js');

  var index = window.MIRROR_INDEX || [];
  var searchInput = document.getElementById('mirror-search');
  var status = document.getElementById('mirror-status');
  var tables = [document.getElementById('listing'), document.getElementById('results')];
  var listingBody = document.getElementById('listing-body');
  var resultsBody = document.getElementById('results-body');
  var resultsWrap = document.getElementById('results-wrap');
  var parent = document.querySelector('.parent');
  var description = document.querySelector('.description');
  var emptyNote = document.querySelector('.empty');

  var state = { key: 'name', desc: false };
  var NUMERIC = { size: true, date: true, downloads: true };
  var TEXT_FIRST_DESC = { size: true, date: true, downloads: true };

  function sortBody(tbody, key, desc) {
    if (!tbody) return;
    var rows = Array.prototype.slice.call(tbody.querySelectorAll('tr'));
    var dir = desc ? -1 : 1;
    rows.sort(function (a, b) {
      // Folders always stay above files.
      var ka = a.getAttribute('data-kind') === 'folder' ? 0 : 1;
      var kb = b.getAttribute('data-kind') === 'folder' ? 0 : 1;
      if (ka !== kb) return ka - kb;

      var x = a.getAttribute('data-' + key) || '';
      var y = b.getAttribute('data-' + key) || '';
      var cmp;
      if (NUMERIC[key]) {
        cmp = (Number(x) || 0) - (Number(y) || 0);
      } else {
        cmp = x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
      }
      if (cmp === 0) cmp = (a.getAttribute('data-name') || '').localeCompare(b.getAttribute('data-name') || '');
      return cmp * dir;
    });
    rows.forEach(function (row) { tbody.appendChild(row); });
  }

  function activeBody() {
    return resultsWrap && !resultsWrap.hidden ? resultsBody : listingBody;
  }

  tables.forEach(function (table) {
    if (!table) return;
    var heads = table.querySelectorAll('th[data-sort]');
    Array.prototype.forEach.call(heads, function (th) {
      function activate() {
        var key = th.getAttribute('data-sort');
        if (state.key === key) {
          state.desc = !state.desc;
        } else {
          state.key = key;
          state.desc = !!TEXT_FIRST_DESC[key];
        }
        var sortValue = state.desc ? 'descending' : 'ascending';
        tables.forEach(function (t) {
          if (!t) return;
          Array.prototype.forEach.call(t.querySelectorAll('th[data-sort]'), function (other) {
            other.setAttribute('aria-sort', other.getAttribute('data-sort') !== key ? 'none' : sortValue);
          });
        });
        sortBody(activeBody(), state.key, state.desc);
      }
      th.setAttribute('role', 'button');
      th.setAttribute('tabindex', '0');
      th.setAttribute('title', 'Click to sort');
      th.addEventListener('click', activate);
      th.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate();
        }
      });
    });
  });

  function runSearch() {
    var query = searchInput.value.trim().toLowerCase();
    var tokens = query ? query.split(/\s+/) : [];
    if (!tokens.length) {
      resultsWrap.hidden = true;
      if (parent) parent.hidden = false;
      if (description) description.hidden = false;
      if (emptyNote) emptyNote.hidden = false;
      if (listingBody.parentNode.parentNode) listingBody.parentNode.parentNode.hidden = false;
      status.textContent = '';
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
        html.push(entry.html);
        count++;
      }
    }

    resultsBody.innerHTML = html.join('');
    sortBody(resultsBody, state.key, state.desc);
    resultsWrap.hidden = false;
    if (parent) parent.hidden = true;
    if (description) description.hidden = true;
    if (emptyNote) emptyNote.hidden = true;
    if (listingBody.parentNode.parentNode) listingBody.parentNode.parentNode.hidden = true;
    status.textContent = count + (count === 1 ? ' result' : ' results');
  }

  if (searchInput && resultsWrap) {
    searchInput.addEventListener('input', runSearch);
  }

  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else {
      fallback();
    }
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); } catch (e) { /* ignore */ }
      document.body.removeChild(area);
      done();
    }
  }

  document.addEventListener('click', function (e) {
    var el = e.target;
    while (el && el !== document && !(el.classList && el.classList.contains('hash'))) el = el.parentNode;
    if (!el || !el.classList || !el.classList.contains('hash')) return;
    var full = el.getAttribute('data-copy');
    if (!full) return;
    e.preventDefault();
    var original = el.textContent;
    var previousStatus = status ? status.textContent : '';
    copyText(full, function () {
      el.textContent = 'Copied!';
      if (status) status.textContent = 'Copied full SHA-256';
      setTimeout(function () {
        el.textContent = original;
        if (status) status.textContent = previousStatus;
      }, 1200);
    });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var el = e.target;
    if (!el || !el.classList || !el.classList.contains('hash')) return;
    e.preventDefault();
    el.click();
  });
})();
