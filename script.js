const SHOWS_INDEX_URL = "https://api.tvmaze.com/shows?page=0";
const SHOW_SEARCH_URL = "https://api.tvmaze.com/search/shows?q=";
const FAVORITES_KEY = "cinescope_series_favorites_v1";
const DEFAULT_TITLE = "Все сериалы";
const REQUEST_TIMEOUT_MS = 10000;

const dom = {
  searchForm: document.getElementById("searchForm"),
  searchInput: document.getElementById("searchInput"),
  moviesGrid: document.getElementById("moviesGrid"),
  statusMsg: document.getElementById("statusMsg"),
  sectionTitle: document.getElementById("sectionTitle"),
  sortSelect: document.getElementById("sortSelect"),
  favToggleBtn: document.getElementById("favToggleBtn"),
  favCount: document.getElementById("favCount"),
  logoBtn: document.getElementById("logoBtn"),
  modalOverlay: document.getElementById("modalOverlay"),
  modalContent: document.getElementById("modalContent"),
  modalClose: document.getElementById("modalClose"),
};

const state = {
  shows: [],
  favorites: loadFavorites(),
  showingFavorites: false,
  currentTitle: DEFAULT_TITLE,
  activeModalId: null,
  activeController: null,
};

function escapeHtml(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripHtml(html) {
  if (!html) return "Описание отсутствует.";
  const div = document.createElement("div");
  div.innerHTML = html;
  const text = (div.textContent || div.innerText || "").trim();
  return text || "Описание отсутствует.";
}

function toSafeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : "";
  } catch (e) {
    return "";
  }
}

function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    const data = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(data)) return [];
    return data.filter(function (item) {
      return item && item.id !== undefined && item.id !== null;
    });
  } catch (e) {
    return [];
  }
}

function persistFavorites() {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(state.favorites));
  } catch (e) {
    // Игнорируем ошибку хранилища
  }
  dom.favCount.textContent = String(state.favorites.length);
}

function isFavorite(id) {
  return state.favorites.some(function (item) {
    return String(item.id) === String(id);
  });
}

function setStatus(message) {
  dom.statusMsg.textContent = message;
  dom.statusMsg.classList.remove("hidden");
  dom.moviesGrid.innerHTML = "";
}

function clearStatus() {
  dom.statusMsg.classList.add("hidden");
}

function mapShow(raw, index) {
  const show = raw && raw.show ? raw.show : raw || {};
  const yearMatch = typeof show.premiered === "string" ? show.premiered.match(/^\d{4}/) : null;
  const year = yearMatch ? Number(yearMatch[0]) : null;
  const runtimeMin =
    typeof show.runtime === "number" && show.runtime > 0
      ? show.runtime
      : typeof show.averageRuntime === "number" && show.averageRuntime > 0
        ? show.averageRuntime
        : null;

  const imageObj = show.image || {};
  const poster = toSafeHttpUrl(imageObj.original || imageObj.medium);
  const genres =
    Array.isArray(show.genres) && show.genres.length ? show.genres.join(", ") : "Сериал";
  const rating =
    show.rating && typeof show.rating.average === "number"
      ? "★ " + show.rating.average
      : show.status || "—";
  const networkName =
    (show.network && show.network.name) ||
    (show.webChannel && show.webChannel.name) ||
    "Не указан";

  return {
    id: show.id != null ? show.id : "series-" + index,
    title: show.name || "Без названия",
    year: year,
    yearLabel: year ? String(year) : "—",
    genre: genres,
    network: networkName,
    description: stripHtml(show.summary),
    poster: poster,
    runtime: runtimeMin ? runtimeMin + " мин." : "—",
    rating: rating,
    externalUrl: toSafeHttpUrl(show.officialSite || show.url),
  };
}

function getSortedShows(list) {
  const mode = dom.sortSelect.value;
  const items = list.slice();

  if (mode === "newest") {
    items.sort(function (a, b) {
      return (b.year !== null ? b.year : -Infinity) - (a.year !== null ? a.year : -Infinity);
    });
  } else if (mode === "oldest") {
    items.sort(function (a, b) {
      return (a.year !== null ? a.year : Infinity) - (b.year !== null ? b.year : Infinity);
    });
  } else if (mode === "title") {
    items.sort(function (a, b) {
      return a.title.localeCompare(b.title, ["ru", "en"], { sensitivity: "base" });
    });
  }

  return items;
}

function createCardHtml(show) {
  const fav = isFavorite(show.id);
  const safeId = escapeHtml(show.id);
  const safeTitle = escapeHtml(show.title);
  const safeYear = escapeHtml(show.yearLabel);
  const safeGenre = escapeHtml(show.genre);
  const safePoster = escapeHtml(show.poster);
  const favLabel = fav ? "Убрать из избранного" : "Добавить в избранное";

  const posterTag = safePoster
    ? '<img class="card-poster" src="' + safePoster + '" alt="' + safeTitle + '" loading="lazy" />'
    : '<div class="card-poster" style="display:flex;align-items:center;justify-content:center;color:#9ca3af;font-size:0.9rem;">Нет постера</div>';

  return (
    '<article class="card" data-id="' + safeId + '">' +
      '<div class="card-poster-wrap">' +
        posterTag +
        '<button type="button" class="fav-btn ' + (fav ? "is-fav" : "") + '" data-fav-id="' + safeId + '" title="' + favLabel + '" aria-label="' + favLabel + '">' +
          (fav ? "♥" : "♡") +
        "</button>" +
      "</div>" +
      '<div class="card-body">' +
        '<h3 class="card-title">' + safeTitle + "</h3>" +
        '<div class="card-meta">' +
          "<span>" + safeYear + "</span>" +
          "<span>" + safeGenre + "</span>" +
        "</div>" +
      "</div>" +
    "</article>"
  );
}

function renderList() {
  const sourceList = state.showingFavorites ? state.favorites : state.shows;
  const sorted = getSortedShows(sourceList);

  if (!sorted.length) {
    setStatus(
      state.showingFavorites
        ? "В избранном пока пусто. Нажмите на сердечко на карточке сериала."
        : "По вашему запросу сериалы не найдены."
    );
    return;
  }

  clearStatus();
  dom.moviesGrid.innerHTML = sorted.map(createCardHtml).join("");
}

function syncModalFavoriteButton() {
  if (state.activeModalId === null) return;
  const btn = document.getElementById("modalFavBtn");
  if (!btn) return;
  btn.textContent = isFavorite(state.activeModalId)
    ? "Убрать из избранного"
    : "В избранное";
}

function toggleFavoriteById(id) {
  const target =
    state.shows.find(function (m) {
      return String(m.id) === String(id);
    }) ||
    state.favorites.find(function (m) {
      return String(m.id) === String(id);
    });

  if (!target) return;

  if (isFavorite(target.id)) {
    state.favorites = state.favorites.filter(function (m) {
      return String(m.id) !== String(target.id);
    });
  } else {
    state.favorites = [target].concat(
      state.favorites.filter(function (m) {
        return String(m.id) !== String(target.id);
      })
    );
  }

  persistFavorites();
  renderList();
  syncModalFavoriteButton();
}

async function loadShows(query) {
  if (state.activeController) {
    state.activeController.abort();
  }

  const controller = new AbortController();
  state.activeController = controller;

  state.showingFavorites = false;
  dom.favToggleBtn.classList.remove("active");
  dom.favToggleBtn.setAttribute("aria-pressed", "false");
  dom.sectionTitle.textContent = state.currentTitle;
  setStatus("Загрузка сериалов...");

  const url = query ? SHOW_SEARCH_URL + encodeURIComponent(query) : SHOWS_INDEX_URL;
  const timeoutId = setTimeout(function () {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }

    const payload = await response.json();
    const list = Array.isArray(payload) ? payload : [];

    const uniqueIds = new Set();
    state.shows = list.map(mapShow).filter(function (item) {
      const key = String(item.id);
      if (uniqueIds.has(key)) return false;
      uniqueIds.add(key);
      return true;
    });

    renderList();
  } catch (err) {
    clearTimeout(timeoutId);
    if (err && err.name === "AbortError") {
      if (state.activeController !== controller) return;
      state.shows = [];
      setStatus("Время ожидания ответа от сервера истекло. Попробуйте ещё раз.");
      return;
    }

    console.error("Ошибка запроса к TVMaze API:", err);
    state.shows = [];
    setStatus("Не удалось загрузить сериалы. Проверьте интернет-соединение или консоль (F12).");
  } finally {
    if (state.activeController === controller) {
      state.activeController = null;
    }
  }
}

function openShowModal(showId) {
  const show =
    state.shows.find(function (m) {
      return String(m.id) === String(showId);
    }) ||
    state.favorites.find(function (m) {
      return String(m.id) === String(showId);
    });

  if (!show) return;

  state.activeModalId = show.id;
  const favText = isFavorite(show.id) ? "Убрать из избранного" : "В избранное";
  const linkHtml = show.externalUrl
    ? '<a class="btn-outline" href="' + escapeHtml(show.externalUrl) + '" target="_blank" rel="noopener noreferrer">Страница сериала</a>'
    : "";
  const posterHtml = show.poster
    ? '<img class="modal-poster" src="' + escapeHtml(show.poster) + '" alt="' + escapeHtml(show.title) + '" />'
    : "";

  dom.modalContent.innerHTML =
    posterHtml +
    '<div class="modal-info">' +
      '<h2 id="modalTitle">' + escapeHtml(show.title) + "</h2>" +
      '<div class="modal-tags">' +
        '<span class="tag">' + escapeHtml(show.yearLabel) + "</span>" +
        '<span class="tag">' + escapeHtml(show.genre) + "</span>" +
        '<span class="tag">' + escapeHtml(show.runtime) + "</span>" +
        '<span class="tag">' + escapeHtml(show.rating) + "</span>" +
      "</div>" +
      '<p class="modal-desc">' + escapeHtml(show.description) + "</p>" +
      '<div class="modal-meta">' +
        "<span><strong>Канал / платформа:</strong> " + escapeHtml(show.network) + "</span>" +
      "</div>" +
      '<div class="modal-actions">' +
        '<button type="button" class="btn-primary" id="modalFavBtn">' + favText + "</button>" +
        linkHtml +
      "</div>" +
    "</div>";

  document.getElementById("modalFavBtn").addEventListener("click", function () {
    toggleFavoriteById(show.id);
  });

  dom.modalOverlay.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  dom.modalClose.focus();
}

function closeShowModal() {
  if (dom.modalOverlay.classList.contains("hidden")) return;
  state.activeModalId = null;
  dom.modalOverlay.classList.add("hidden");
  document.body.style.overflow = "";
}

function bindEvents() {
  dom.searchForm.addEventListener("submit", function (e) {
    e.preventDefault();
    const query = dom.searchInput.value.trim();
    if (!query) {
      state.currentTitle = DEFAULT_TITLE;
      loadShows("");
      return;
    }
    state.currentTitle = "Результаты: «" + query + "»";
    loadShows(query);
  });

  dom.sortSelect.addEventListener("change", function () {
    renderList();
  });

  dom.favToggleBtn.addEventListener("click", function () {
    state.showingFavorites = !state.showingFavorites;
    dom.favToggleBtn.classList.toggle("active", state.showingFavorites);
    dom.favToggleBtn.setAttribute("aria-pressed", String(state.showingFavorites));
    dom.sectionTitle.textContent = state.showingFavorites
      ? "Избранные сериалы"
      : state.currentTitle;
    renderList();
  });

  dom.logoBtn.addEventListener("click", function () {
    dom.searchInput.value = "";
    state.currentTitle = DEFAULT_TITLE;
    loadShows("");
  });

  dom.moviesGrid.addEventListener("click", function (e) {
    const favBtn = e.target.closest(".fav-btn");
    if (favBtn) {
      e.stopPropagation();
      toggleFavoriteById(favBtn.dataset.favId);
      return;
    }

    const card = e.target.closest(".card");
    if (card) {
      openShowModal(card.dataset.id);
    }
  });

  dom.modalClose.addEventListener("click", closeShowModal);

  dom.modalOverlay.addEventListener("click", function (e) {
    if (e.target === dom.modalOverlay) {
      closeShowModal();
    }
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      closeShowModal();
    }
  });
}

persistFavorites();
bindEvents();
loadShows("");