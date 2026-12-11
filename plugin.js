// Gnu: plugin de Kino para el catálogo autorizado de GNULA HD.
// La página fuente entrega los metadatos y los servidores; Kino captura el
// media del reproductor autorizado sin resolver captchas ni saltarse controles.

const SOURCE_BASES = [
  "https://ww3.gnulahd.nu",
  "https://gnulahd.click",
  "https://gnulahd.bid",
];
const SOURCE_HOSTS = new Set(SOURCE_BASES.map((base) => new URL(base).hostname));
const BASE = SOURCE_BASES[0];
const CARD_RE = /<a\b(?=[^>]*\bclass="[^"]*\bgnrd-card\b[^"]*")([^>]*)>([\s\S]*?)<\/a>/gi;
const EP_RE = /<a\s+class="gnrd-epc"\s+href="([^"]+)"[^>]*data-s="(\d+)"[^>]*data-e="(\d+)"[\s\S]*?<span class="gnrd-epc-title">([^<]*)<\/span>/gi;
const PLAYER_RE = /var\s+_gnrdPid\s*=\s*(\d+)\s*,\s*_gnrdTok\s*=\s*"([a-f0-9]+)"/i;
const SAFE_SERVER_HOSTS = new Set(["vidara.to", "vidaraa.cc", "voe.sx", "savefiles.com"]);
const SERVER_PRIORITY = ["savefiles.com", "vidara.to", "vidaraa.cc", "voe.sx"];
const UPCOMING_RE = /<a\s+class="gnrd-card\s+gnest-ecard"([\s\S]*?)<\/a>/gi;
const MONTH_NAMES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

function text(value) {
  return String(value || "")
    .replace(/&#8211;|&#x2013;/gi, "–")
    .replace(/&#8217;|&#x27;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/<[^>]*>/g, "")
    .trim();
}

function attribute(attrs, name) {
  const match = new RegExp("\\b" + name + "\\s*=\\s*([\\\"'])(.*?)\\1", "i").exec(attrs);
  return match ? match[2] : "";
}

function slugFromUrl(url) {
  const match = /\/(?:ver|proximos-estrenos)\/([^/?#]+)\/?$/i.exec(url);
  return match ? match[1] : url;
}

function absoluteUrl(url) {
  return new URL(url, BASE).href;
}

function upcomingPoster(url) {
  const absolute = absoluteUrl(url);
  if (!/\.webp(?:[?#]|$)/i.test(absolute)) return absolute;
  return "https://i0.wp.com/" + absolute.replace(/^https?:\/\//i, "").split("?")[0];
}

function releaseGroup(value) {
  const match = /(?:^|\s)(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ]+)\s+(\d{4})(?:$|\s)/i.exec(String(value || ""));
  if (!match) return { key: "unknown", label: "Fecha no indicada" };
  const month = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
    .findIndex((name) => match[2].toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").startsWith(name));
  if (month < 0) return { key: match[3] + "-00", label: match[3] };
  return { key: match[3] + "-" + String(month + 1).padStart(2, "0"), label: MONTH_NAMES[month] + " " + match[3] };
}

function itemFromCard(url, title, poster, year, rating) {
  const lower = title.toLowerCase();
  const kind = /anime/.test(lower) ? "series" : /serie|temporada|season/.test(lower) ? "series" : "movie";
  return {
    id: slugFromUrl(url),
    ref: absoluteUrl(url),
    title: text(title),
    kind,
    year: year || undefined,
    rating: rating || undefined,
    poster: absoluteUrl(poster),
    siteGenres: [],
  };
}

function cards(html) {
  const out = [];
  const seen = new Set();
  let match;
  while ((match = CARD_RE.exec(html)) && out.length < 100) {
    const attrs = match[1];
    const body = match[2];
    const href = attribute(attrs, "href");
    const title = attribute(attrs, "title") || /class="gnrd-card-title"[^>]*>([^<]*)<\/span>/i.exec(body)?.[1] || "";
    const poster = /<img\b[^>]*\bsrc="([^"]+)"/i.exec(body)?.[1] || "";
    if (!href || !poster) continue;
    const yearMatch = /class="gnrd-card-metaline"[^>]*>[\s\S]*?<span>(\d{4})<\/span>/i.exec(body);
    const ratingMatch = /class="gnrd-rating"[^>]*>\s*[★☆]?\s*([\d]+(?:[.,]\d+)?)/i.exec(body)
      || /class="gnrd-cm-rating"[^>]*>\s*[★☆]?\s*([\d]+(?:[.,]\d+)?)/i.exec(body);
    const item = itemFromCard(
      href,
      title,
      poster,
      yearMatch && yearMatch[1],
      ratingMatch ? Number(ratingMatch[1].replace(",", ".")) : undefined,
    );
    const typeMatch = /class="gnrd-type-badge"[^>]*>\s*(Pel[ií]cula|Serie|Anime)/i.exec(body);
    if (typeMatch) item.kind = /^serie|anime$/i.test(typeMatch[1]) ? "series" : "movie";
    const genreMatch = /class="gnrd-card-genres">([^<]*)<\/div>/i.exec(body);
    item.siteGenres = genreMatch
      ? genreMatch[1].split("·").map((genre) => text(genre)).filter(Boolean)
      : [];
    if (!seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

function trendCards(html, pane) {
  const start = new RegExp('<div class="gnrd-trend-pane"[^>]*data-pane="' + pane + '"[^>]*>', "i").exec(html);
  if (!start) return [];
  const rest = html.slice(start.index + start[0].length);
  const end = /<div class="gnrd-trend-pane"[^>]*data-pane="(?:sem|hoy)"/i.exec(rest);
  return cards(end ? rest.slice(0, end.index) : rest);
}

function homepageRows(html) {
  const rows = [];
  const sectionRe = /<section\s+class="gnrd-row(?:\s+[^>]*)?">([\s\S]*?)<\/section>/gi;
  let match;
  while ((match = sectionRe.exec(html))) {
    const body = match[1];
    const titleMatch = /<h2[^>]*>([^<]+)<\/h2>/i.exec(body);
    if (!titleMatch) continue;
    const title = text(titleMatch[1]);
    if (!title || /^tendencias$/i.test(title)) continue;
    const viewMatch = /class="gnrd-viewall"[^>]+href="([^"]+)"/i.exec(body);
    const rowKind = /\b(?:series|anime)\b/i.test(title)
      ? "series"
      : /\bpel[ií]culas\b/i.test(title) ? "movie" : undefined;
    const items = /próximos|estrenos/i.test(title)
      ? upcomingCards(body, "all", "next")
      : cards(body).map((item) => rowKind ? { ...item, kind: rowKind } : item);
    if (!items.length) continue;
    let ref;
    if (viewMatch) {
      const path = new URL(viewMatch[1], BASE).pathname;
      const genre = /^\/genres\/([^/]+)/i.exec(path);
      if (genre) ref = "genre:" + genre[1];
      else if (/proximos-estrenos/i.test(path)) ref = "upcoming:next:all";
      else if (/\/ver\/peliculas/i.test(path)) ref = "/list/peliculas";
      else if (/\/ver\/series/i.test(path)) ref = "/list/series";
      else if (/\/ver\/anime/i.test(path)) ref = "/list/anime";
    }
    const id = "home-" + title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    rows.push({ id, title, ref: "home-row:" + id, items: filterItems(items.map((item) => ({ ...item, siteGenres: item.siteGenres || [] }))).slice(0, 20) });
  }
  return rows.filter((row) => row.items.length);
}

function upcomingCards(html, type, mode) {
  const out = [];
  const seen = new Set();
  let match;
  while ((match = UPCOMING_RE.exec(html)) && out.length < 100) {
    const card = match[1];
    const kindMatch = /data-tipo="(pelicula|serie)"/i.exec(card);
    const hrefMatch = /href="([^"]*\/proximos-estrenos\/[^"?#]+\/?)"/i.exec(card);
    const titleMatch = /class="gnrd-card-title">([^<]+)<\/span>/i.exec(card);
    const imageMatch = /<img[^>]+src="([^"]+)"/i.exec(card);
    const dateMatch = /class="gnest-ecard-date">([^<]+)<\/span>/i.exec(card);
    if (!hrefMatch || !titleMatch || !imageMatch) continue;
    if (type && type !== "all" && mode !== "released" && kindMatch && kindMatch[1] !== type) continue;
    const editorialRef = absoluteUrl(hrefMatch[1]);
    const yearMatch = /(\d{4})/.exec(dateMatch ? dateMatch[1] : "");
    const ref = mode === "released"
      ? BASE + "/ver/" + slugFromUrl(editorialRef) + (yearMatch ? "-" + yearMatch[1] : "") + "/"
      : editorialRef;
    if (seen.has(ref)) continue;
    seen.add(ref);
    out.push({
      id: slugFromUrl(ref),
      ref,
      title: text(titleMatch[1]),
      kind: kindMatch && kindMatch[1] === "serie" ? "series" : "movie",
      year: yearMatch ? yearMatch[1] : undefined,
      releaseGroup: releaseGroup(dateMatch && dateMatch[1]),
      poster: upcomingPoster(imageMatch[1]),
    });
  }
  return filterItems(out);
}

function upcomingUrl(mode, type, page = 1) {
  const path = "/proximos-estrenos/" + (page > 1 ? "page/" + page + "/" : "");
  const params = [];
  if (mode === "released") params.push("ver=estrenadas");
  if (type && type !== "all") params.push("tipo=" + encodeURIComponent(type));
  return BASE + path + (params.length ? "?" + params.join("&") : "");
}

function yearFiltered(items) {
  let from = "all";
  let to = "all";
  try {
    from = String(kino.config.get("yearFrom") || "all");
    to = String(kino.config.get("yearTo") || "all");
  } catch {}
  const min = from === "all" ? 0 : Number(from);
  const max = to === "all" ? 9999 : Number(to);
  return items.filter((item) => {
    if (!item.year) return from === "all" && to === "all";
    const year = Number(item.year);
    return year >= Math.min(min, max) && year <= Math.max(min, max);
  });
}

function filterItems(items) {
  let type = "all";
  let genre = "all";
  try {
    type = String(kino.config.get("contentType") || "all");
    genre = String(kino.config.get("genreFilter") || "all");
  } catch {}
  const wantedGenre = genre === "all" ? "" : genre.replace(/-/g, " ");
  return yearFiltered(items).filter((item) => {
    if (type !== "all" && item.kind !== type) return false;
    if (!wantedGenre) return true;
    return (item.siteGenres || []).some((value) => {
      const normalized = String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      return normalized.includes(wantedGenre);
    });
  });
}

function newestFirst(items) {
  return [...items].sort((a, b) => Number(b.year || 0) - Number(a.year || 0));
}

function hasNextPage(html, page) {
  return new RegExp("[?&]page=" + (page + 1) + "(?:[^0-9]|$)").test(html);
}

async function classifySearchItems(items) {
  const candidates = items.slice(0, 20);
  await Promise.all(candidates.map(async (item) => {
    try {
      const html = await get(item.ref);
      if (/<meta\s+name="description"\s+content="Serie\b/i.test(html) || /<[^>]*>Serie\s*[·|]/i.test(html)) {
        item.kind = "series";
      }
    } catch {}
  }));
  return items;
}

async function classifyCatalogItems(items) {
  const candidates = items.slice(0, 20);
  await Promise.all(candidates.map(async (item) => {
    try {
      const html = await get(item.ref);
      if (/<meta\s+name="description"\s+content="Pelicula\b/i.test(html) || /<[^>]*>Pelicula\s*[·|]/i.test(html)) item.kind = "movie";
      if (/<meta\s+name="description"\s+content="Serie\b/i.test(html) || /<[^>]*>Serie\s*[·|]/i.test(html)) item.kind = "series";
    } catch {}
  }));
  return items;
}

function sourceCandidates(url) {
  const parsed = new URL(url, BASE);
  if (!SOURCE_HOSTS.has(parsed.hostname)) return [parsed.href];
  return SOURCE_BASES.map((base) => new URL(parsed.pathname + parsed.search + parsed.hash, base).href);
}

async function get(url) {
  let lastError;
  for (const candidate of sourceCandidates(url)) {
    try {
      const response = await kino.fetch(candidate);
      if (response.ok) return response.text();
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || kino.error("unavailable", "La fuente no respondió");
}

const CACHE_TTL_MS = 10 * 60 * 1000;

async function cachedGet(url, key) {
  const cacheKey = "cache:" + key;
  try {
    const saved = kino.storage.get(cacheKey);
    if (saved) {
      const entry = JSON.parse(saved);
      if (Date.now() - entry.at < CACHE_TTL_MS && typeof entry.text === "string") return entry.text;
    }
  } catch {}
  const html = await get(url);
  try { kino.storage.set(cacheKey, JSON.stringify({ at: Date.now(), text: html }), { ttlMs: CACHE_TTL_MS }); } catch {}
  return html;
}

function playableHref(html) {
  const links = [...html.matchAll(/href=["']([^"']*\/ver\/[^"']+)["']/gi)];
  return links.map((match) => match[1]).find((href) => {
    try {
      const path = new URL(href, BASE).pathname;
      return !/^\/ver\/(?:peliculas|series|anime)(?:\/|$)/i.test(path);
    } catch {
      return false;
    }
  }) || null;
}

async function pageForRef(ref) {
  let url = absoluteUrl(ref);
  let html;
  try {
    html = await get(url);
  } catch (error) {
    const parsed = new URL(url);
    const oldVer = /^\/ver\/([^/]+)\/?$/i.exec(parsed.pathname);
    if (!oldVer || !/^HTTP 404$/.test(String(error && error.message))) throw error;
    const editorialSlug = oldVer[1].replace(/-\d{4}$/, "");
    url = new URL("/proximos-estrenos/" + editorialSlug + "/", parsed.origin).href;
    html = await get(url);
  }
  const playable = /\/proximos-estrenos\//i.test(new URL(url).pathname) ? playableHref(html) : null;
  if (playable) {
    const canonical = new URL(playable, url);
    canonical.hash = "";
    url = canonical.href;
    html = await get(url);
  }
  return { url, html };
}

function searchUrl(query) {
  return BASE + "/?s=" + encodeURIComponent(String(query || "").trim());
}

export async function search(query) {
  await null;
  const value = String(query && query.q || "").trim();
  if (!value) return [];
  const found = await classifySearchItems(cards(await cachedGet(searchUrl(value), "search:" + value.toLowerCase())));
  if (!query || !query.within) return found;
  const within = String(query.within);
  if (within.startsWith("/list/series")) return found.filter((item) => item.kind === "series");
  if (within.startsWith("/list/peliculas")) return found.filter((item) => item.kind === "movie");
  if (within.startsWith("/list/anime")) return found.filter((item) => item.kind === "series");
  if (within.startsWith("genre:")) {
    const wanted = within.slice(6).replace(/-/g, " ");
    return found.filter((item) => (item.siteGenres || []).some((genre) => genre.toLowerCase().includes(wanted)));
  }
  return found;
}

export async function home() {
  await null;
  const sections = [
    ["peliculas", "Películas", "/ver/peliculas/", "movie"],
    ["series", "Series", "/ver/series/", "series"],
    ["anime", "Anime", "/ver/anime/", "series"],
  ];
  const rows = [];
  for (const [id, title, path, kind] of sections) {
    try {
      const items = cards(await cachedGet(BASE + path, "home:" + path)).map((item) => ({ ...item, kind }));
      if (items.length) rows.push({ id, ref: path, title, items });
    } catch (error) {
      try { kino.log("home row failed", id, error.message); } catch {}
    }
  }
  return rows;
}

export async function section({ tab }) {
  await null;
  const tabs = [
    { id: "tendencia-semanal", label: "Tendencia semanal", labelEn: "Trending this week" },
    { id: "tendencia-hoy", label: "Tendencia de hoy", labelEn: "Trending today" },
    { id: "peliculas", label: "Películas", labelEn: "Movies" },
    { id: "series", label: "Series", labelEn: "Series" },
    { id: "anime", label: "Anime", labelEn: "Anime" },
    { id: "proximos", label: "Próximos estrenos", labelEn: "Coming soon" },
    { id: "estrenadas", label: "Ya estrenadas", labelEn: "Released" },
  ];
  const chosen = tabs.some((entry) => entry.id === tab) ? tab : "peliculas";
  const allRows = (await home()).map((row) => ({ ...row, items: filterItems(row.items) }));
  const cleanItem = (item) => {
    const clean = { ...item };
    delete clean.siteGenres;
    delete clean.releaseGroup;
    return clean;
  };
  if (["tendencia-semanal", "tendencia-hoy"].includes(chosen)) {
    const html = await cachedGet(BASE + "/", "trend-home");
    const pane = chosen === "tendencia-semanal" ? "sem" : "hoy";
    const items = filterItems(trendCards(html, pane)).map(cleanItem);
    const rows = homepageRows(html).map((row) => ({ ...row, items: row.items.map(cleanItem) }));
    return {
      tabs,
      tab: chosen,
      rows: [
        ...(items.length ? [{ id: chosen, title: chosen === "tendencia-semanal" ? "Tendencia semanal" : "Tendencia de hoy", ref: "trend:" + pane, items: items.slice(0, 20) }] : []),
        ...rows,
      ].slice(0, 20),
    };
  }
  if (["proximos", "estrenadas"].includes(chosen)) {
    const mode = chosen === "estrenadas" ? "released" : "next";
    const html = await get(upcomingUrl(mode, "all"));
    const all = await classifyCatalogItems(upcomingCards(html, "all", mode));
    const movies = all.filter((item) => item.kind === "movie");
    const series = all.filter((item) => item.kind === "series");
    if (chosen === "estrenadas") {
      const grouped = new Map();
      for (const item of all) {
        const group = item.releaseGroup || { key: "unknown", label: "Fecha no indicada" };
        if (!grouped.has(group.key)) grouped.set(group.key, { label: group.label, movie: [], series: [] });
        grouped.get(group.key)[item.kind === "series" ? "series" : "movie"].push(cleanItem(item));
      }
      const rows = [];
      for (const [key, group] of [...grouped.entries()].sort(([a], [b]) => b.localeCompare(a))) {
        if (group.movie.length) rows.push({ id: "estrenadas-movie-" + key, title: "Películas estrenadas · " + group.label, ref: "upcoming:released:pelicula", items: group.movie });
        if (group.series.length) rows.push({ id: "estrenadas-series-" + key, title: "Series estrenadas · " + group.label, ref: "upcoming:released:serie", items: group.series });
      }
      return { tabs, tab: chosen, rows: rows.slice(0, 16) };
    }
    return {
      tabs,
      tab: chosen,
      rows: [
        { id: chosen + "-todo", title: chosen === "proximos" ? "Todos los próximos estrenos" : "Todas las ya estrenadas", ref: `upcoming:${mode}:all`, items: all.slice(0, 60) },
        { id: chosen + "-peliculas", title: "Películas", ref: `upcoming:${mode}:pelicula`, items: movies.slice(0, 60) },
        { id: chosen + "-series", title: "Series", ref: `upcoming:${mode}:serie`, items: series.slice(0, 60) },
      ].filter((row) => row.items.length),
    };
  }
  if (["peliculas", "series", "anime"].includes(chosen)) {
    const wanted = [chosen];
    const typeRows = [];
    for (const row of allRows.filter((entry) => wanted.includes(entry.id))) {
      const items = row.items.map(cleanItem);
      if (!items.length) continue;
      typeRows.push({
        id: row.id + "-disponibles",
        title: row.id === "peliculas" ? "Películas disponibles" : row.id === "series" ? "Series disponibles" : "Anime disponible",
        ref: "/list/" + row.id,
        items: newestFirst(items).slice(0, 20),
      });
      const ranked = [...items].sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));
      typeRows.push({
        id: row.id + "-valoradas",
        title: row.id === "peliculas" ? "Películas mejor valoradas" : row.id === "series" ? "Series mejor valoradas" : "Anime mejor valorado",
        ref: "ranked:" + row.id,
        items: ranked.slice(0, 20),
      });
      const groups = new Map();
      const years = new Map();
      for (const item of row.items) {
        if (item.year) {
          if (!years.has(item.year)) years.set(item.year, []);
          years.get(item.year).push(cleanItem(item));
        }
        for (const genre of item.siteGenres || []) {
          if (!groups.has(genre)) groups.set(genre, []);
          const clean = cleanItem(item);
          if (!groups.get(genre).some((existing) => existing.id === clean.id)) groups.get(genre).push(clean);
        }
      }
      for (const [genre, genreItems] of [...groups.entries()].sort(([, a], [, b]) => b.length - a.length).slice(0, 8)) {
        typeRows.push({
          id: row.id + "-genre-" + genre.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          title: genre,
          ref: "genre:" + genre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
          items: newestFirst(genreItems).slice(0, 20),
        });
      }
    }
    return {
      tabs,
      tab: chosen,
      rows: typeRows.slice(0, 20),
    };
  }

  const rows = chosen === "generos" ? allRows : allRows;
  const allItems = rows.flatMap((row) => row.items).map(cleanItem);
  const grouped = new Map();
  const byYear = new Map();
  for (const row of rows) {
    for (const item of row.items) {
      if (item.year) {
        if (!byYear.has(item.year)) byYear.set(item.year, []);
        byYear.get(item.year).push(cleanItem(item));
      }
      const genres = item.siteGenres && item.siteGenres.length ? item.siteGenres : [row.title];
      for (const genre of genres) {
        if (!grouped.has(genre)) grouped.set(genre, []);
        const clean = cleanItem(item);
        if (!grouped.get(genre).some((existing) => existing.id === clean.id)) grouped.get(genre).push(clean);
      }
    }
  }
  const genreRows = [...grouped.entries()]
    .sort(([, a], [, b]) => b.length - a.length)
    .slice(0, 18)
    .sort(([a], [b]) => a.localeCompare(b, "es"))
    .map(([genre, items]) => ({
      id: "genre-" + genre.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      title: genre,
      items: newestFirst(items).slice(0, 60),
      ref: "genre:" + genre.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    }));
  return {
    tabs,
    tab: chosen,
    rows: genreRows,
  };
}

const SCREEN_TABS = [
  { id: "tendencia-hoy", label: "Inicio", labelEn: "Home" },
  { id: "estrenadas", label: "Ya estrenadas", labelEn: "Released" },
  { id: "tendencia-semanal", label: "Tendencia semanal", labelEn: "Trending this week" },
  { id: "peliculas", label: "Películas", labelEn: "Movies" },
  { id: "series", label: "Series", labelEn: "Series" },
  { id: "anime", label: "Anime", labelEn: "Anime" },
  { id: "proximos", label: "Próximos estrenos", labelEn: "Coming soon" },
  { id: "buscar", label: "Buscar", labelEn: "Search" },
];

function screenPage(tab, rows, query = "", searchItems = [], searchFailed = false) {
  const slides = [];
  const seen = new Set();
  for (const row of rows) {
    for (const item of row.items || []) {
      if (slides.length >= 6 || seen.has(item.id) || !item.poster) continue;
      seen.add(item.id);
      slides.push({
        id: item.id,
        ref: item.ref,
        kind: item.kind || "movie",
        title: item.title,
        image: item.poster,
        text: [item.year, item.rating ? `★ ${item.rating}` : ""].filter(Boolean).join(" · "),
      });
    }
  }
  const heroCard = (slide) => ({
    type: "heroCard",
    key: "hero-" + slide.id,
    h: { compact: 200, expanded: 280 },
    title: slide.title,
    text: slide.text,
    image: slide.image,
    buttons: [{
      type: "ElevatedButton",
      key: "watch-" + slide.id,
      labelText: "Ver",
      labelTextEn: "Watch",
      icon: "play",
      onPressed: { go: { play: { ref: slide.ref, kind: slide.kind, id: slide.id, title: slide.title } } },
    }],
  });
  const body = [];
  if (tab === "buscar") body.push({
    type: "TextField",
    key: "screen-search",
    kind: "search",
    labelText: "Buscar",
    labelTextEn: "Search",
    hintText: "Una película o serie",
    hintTextEn: "A movie or series",
    maxLength: 100,
    onSubmitted: "search",
    trailingIcon: "search",
    trailingLabel: "Buscar",
    trailingLabelEn: "Search",
    onTrailingTap: "search",
  });
  if (tab === "buscar" && query) {
    body.push({ type: "Text", key: "search-title", text: `Resultados para: ${query}`, style: "h3" });
    if (searchFailed) {
      body.push({ type: "errorState", title: "No se pudo buscar", text: "La fuente no respondió. Intenta nuevamente." });
    } else if (searchItems.length) {
      body.push({ type: "titleGrid", key: "search-results", columns: { compact: 2, medium: 4, expanded: 6 }, items: searchItems.slice(0, 60) });
    } else {
      body.push({ type: "emptyState", title: "Sin resultados", text: "No encontramos títulos para esa búsqueda." });
    }
  } else if (tab !== "buscar") {
    if (slides.length === 1) body.push(heroCard(slides[0]));
    if (slides.length > 1) body.push({ type: "PageView", key: "featured", autoPlayMs: 6000, children: slides.map(heroCard) });
    for (const row of rows.slice(0, 16)) {
      if (!row.items || !row.items.length) continue;
      body.push({
        type: "titleRail",
        key: "rail-" + row.id,
        title: row.title,
        size: "small",
        ref: row.ref,
        items: row.items.slice(0, 24),
      });
    }
  }
  return {
    type: "Scaffold",
    appBar: {
      type: "AppBar",
      title: {
        type: "TabBar",
        value: tab,
        onChanged: "tab",
        tabs: SCREEN_TABS.map(({ id, label, labelEn }) => ({ value: id, label, labelEn })),
      },
    },
    body: {
      type: "SingleChildScrollView",
      key: "screen-" + tab,
      children: [{ type: "Column", gap: 16, padding: { compact: 12, expanded: 24 }, children: body }],
    },
  };
}

export async function screen(context = {}) {
  const state = context.state && typeof context.state === "object" ? context.state : {};
  const tab = SCREEN_TABS.some((entry) => entry.id === state.tab) ? state.tab : "tendencia-hoy";
  const query = tab === "buscar" && typeof state.query === "string" ? state.query.trim().slice(0, 100) : "";
  if (query) {
    try {
      return screenPage(tab, [], query, await search({ q: query, type: "any" }));
    } catch {
      return screenPage(tab, [], query, [], true);
    }
  }
  const page = await section({ tab });
  return screenPage(tab, page.rows || []);
}

export async function screenEvent(event = {}) {
  if (event.name === "search") {
    const query = String(event.state && event.state.inputs && event.state.inputs["screen-search"] || "").trim().slice(0, 100);
    return { state: { query, inputs: { "screen-search": "" } } };
  }
  if (event.name !== "tab") return null;
  const tab = SCREEN_TABS.some((entry) => entry.id === event.value || entry.id === event.arg)
    ? (event.value || event.arg)
    : "tendencia-hoy";
  return { state: { tab } };
}

export async function browse(ref, cursor) {
  await null;
  const page = Number(cursor || 1);
  if (!Number.isInteger(page) || page < 1 || page > 100) throw kino.error("not_found", "Página inválida");
  const lists = {
    peliculas: "/ver/peliculas/",
    series: "/ver/series/",
    anime: "/ver/anime/",
    proximos: "/proximos-estrenos/",
  };
  const raw = String(ref || "list:peliculas");
  const homeRow = /^home-row:(.+)$/.exec(raw);
  if (homeRow) {
    const html = await get(BASE + "/");
    const row = homepageRows(html).find((entry) => entry.id === homeRow[1]);
    if (!row) throw kino.error("not_found", "Fila no encontrada");
    return { items: row.items.map((item) => { const clean = { ...item }; delete clean.siteGenres; return clean; }) };
  }
  const upcoming = /^upcoming:(next|released):(all|pelicula|serie)$/.exec(raw);
  if (upcoming) {
    const mode = upcoming[1];
    const type = upcoming[2];
    const html = await get(upcomingUrl(mode, type, page));
    let items = await classifyCatalogItems(upcomingCards(html, "all", mode));
    if (type !== "all") items = items.filter((item) => type === "serie" ? item.kind === "series" : item.kind === "movie");
    return { items, next: hasNextPage(html, page) ? String(page + 1) : undefined };
  }
  const trend = /^trend:(sem|hoy)$/.exec(raw);
  if (trend) {
    const html = await cachedGet(BASE + "/", "trend-home");
    const items = filterItems(trendCards(html, trend[1]));
    return { items: items.map((item) => { delete item.siteGenres; return item; }) };
  }
  const ranked = /^ranked:(peliculas|series|anime)$/.exec(raw);
  if (ranked) {
    const path = "/ver/" + (ranked[1] === "peliculas" ? "peliculas" : ranked[1]) + "/";
    const rankedPage = page > 1 ? path + "?page=" + page : path;
    const html = await get(BASE + rankedPage);
    const rankedKind = ranked[1] === "series" || ranked[1] === "anime" ? "series" : "movie";
    const items = filterItems(cards(html).map((item) => ({ ...item, kind: rankedKind })));
    items.sort((a, b) => Number(b.rating || 0) - Number(a.rating || 0));
    return {
      items: items.slice(0, 20).map((item) => { delete item.siteGenres; return item; }),
      next: hasNextPage(html, page) ? String(page + 1) : undefined,
    };
  }
  const yearList = /^year:(peliculas|series|anime):(\d{4})$/.exec(raw);
  if (yearList) {
    const path = "/ver/" + (yearList[1] === "peliculas" ? "peliculas" : yearList[1]) + "/";
    const pageUrl = page > 1 ? path + "?page=" + page : path;
    const html = await get(BASE + pageUrl);
    const yearKind = yearList[1] === "series" || yearList[1] === "anime" ? "series" : "movie";
    const source = cards(html).map((item) => ({ ...item, kind: yearKind }));
    const items = filterItems(source).filter((item) => item.year === yearList[2]);
    return {
      items: items.slice(0, 20).map((item) => { delete item.siteGenres; return item; }),
      next: hasNextPage(html, page) ? String(page + 1) : undefined,
    };
  }
  const listName = raw
    .replace(/^\/list\//, "")
    .replace(/^\/ver\//, "")
    .replace(/\/+$/, "");
  let path = lists[listName] || null;
  if (!path && raw.startsWith("genre:")) path = "/genres/" + raw.slice(6) + "/";
  if (!path) throw kino.error("not_found", "Categoría inválida");
  const separator = path.includes("?") ? "&" : "?";
  const html = await get(BASE + path + separator + "page=" + page);
  const listKind = listName === "series" || listName === "anime"
    ? "series"
    : listName === "peliculas" ? "movie" : undefined;
  const items = filterItems(cards(html).map((item) => listKind ? { ...item, kind: listKind } : item));
  return { items: items.map((item) => { delete item.siteGenres; return item; }), next: hasNextPage(html, page) ? String(page + 1) : undefined };
}

function jsonLd(html) {
  const match = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i.exec(html);
  if (!match) return {};
  try { return JSON.parse(match[1]); } catch { return {}; }
}

function pageInfo(html, url) {
  const data = jsonLd(html);
  const type = String(data["@type"] || "").toLowerCase();
  const poster = data.image || "";
  return {
    title: text(data.name || slugFromUrl(url)),
    overview: text(data.description),
    year: String(data.dateCreated || "").slice(0, 4) || undefined,
    poster: poster ? absoluteUrl(poster) : undefined,
    kind: type === "tvseries" ? "series" : "movie",
  };
}

export async function episodes(ref) {
  await null;
  let { url, html } = await pageForRef(ref);
  const result = [];
  const collectEpisodes = (source) => {
    let match;
    while ((match = EP_RE.exec(source))) {
      result.push({
        season: Number(match[2]),
        number: Number(match[3]),
        title: text(match[4]) || `Episodio ${match[2]}x${match[3]}`,
        ref: absoluteUrl(match[1]),
      });
    }
  };
  collectEpisodes(html);
  // Keep old cached catalog references working: Ya estrenadas previously
  // stored /proximos-estrenos/<slug>/, whose playable series page is /ver/…/.
  const info = pageInfo(html, url);
  if (!result.length) throw kino.error("not_found", "No hay episodios disponibles");
  result.sort((a, b) => a.season - b.season || a.number - b.number);
  return { series: { title: info.title, poster: info.poster }, episodes: result };
}

export async function details(ref) {
  await null;
  const page = await pageForRef(ref);
  const html = page.html;
  const info = pageInfo(html, page.url);
  const genres = [...html.matchAll(/class="gnrd-card-genres"[^>]*>([^<]+)/gi)].map((m) => text(m[1]).split("·")).flat();
  const rating = /aggregateRating[\s\S]*?ratingValue"\s*:\s*([\d.]+)/i.exec(html);
  const backdrop = /https:\/\/image\.tmdb\.org\/t\/p\/w1280\/[^"' ]+/i.exec(html);
  return {
    overview: info.overview,
    poster: info.poster,
    backdrop: backdrop ? backdrop[0] : undefined,
    genres: genres.length ? [...new Set(genres.map((g) => text(g)))] : undefined,
    year: info.year,
    rating: rating ? Number(rating[1]) : undefined,
  };
}

export async function settingsStatus() {
  let count = 0;
  try { count = kino.storage.keys().filter((key) => key.startsWith("cache:")).length; } catch {}
  return { info: `Entradas en caché: ${count}` };
}

export async function action(key) {
  if (key !== "clearCache") return { message: "" };
  try { for (const item of kino.storage.keys()) if (item.startsWith("cache:")) kino.storage.remove(item); } catch {}
  return { message: "Caché vaciada" };
}

function unpack(value) {
  const binary = atob(value);
  const key = [103, 78, 55, 100];
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) ^ key[i & 3];
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function playerServers(html, pageUrl) {
  const match = PLAYER_RE.exec(html);
  if (!match) return [];
  const endpoint = new URL("/wp-json/gnrd/v1/player?id=" + match[1] + "&t=" + match[2], pageUrl).href;
  let data;
  let lastError;
  for (const candidate of sourceCandidates(endpoint)) {
    try {
      const response = await kino.fetch(candidate, {
        headers: {
          "X-Gn-Scr": "kino",
          // GNULA now expects the same device header sent by its web player.
          // "ns" means that Kino does not persist a device identifier.
          "X-Gn-Dev": "ns",
          "Referer": pageUrl,
        },
      });
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status}`);
        continue;
      }
      data = unpack(response.json().p);
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!data) throw lastError || kino.error("unavailable", "No se pudo consultar el reproductor");
  const servers = (data.langs || []).flatMap((language) => (language.servers || []).map((server) => ({
    label: `${language.label || "Video"} · ${server.title || "Servidor"}`,
    url: server.src,
  }))).filter((server) => {
    try { return SAFE_SERVER_HOSTS.has(new URL(server.url).hostname.replace(/^www\./, "")); } catch { return false; }
  });
  let preferred = "any";
  try { preferred = String(kino.config.get("serverPreference") || "any"); } catch {}
  servers.sort((a, b) => {
    const host = (server) => new URL(server.url).hostname.replace(/^www\./, "");
    if (preferred !== "any") return Number(host(b) === preferred) - Number(host(a) === preferred);
    return SERVER_PRIORITY.indexOf(host(a)) - SERVER_PRIORITY.indexOf(host(b));
  });
  return servers;
}

async function capture(server) {
  const isVoe = new URL(server.url).hostname === "voe.sx";
  if (isVoe) {
    const direct = await captureVoe(server.url);
    if (direct === false) return null;
    if (direct) return direct;
  }
  const page = await kino.browser.capture(server.url, {
    timeoutMs: 15000,
    autoplay: true,
  });
  // Kino ya prioriza automáticamente las listas HLS y devuelve la primera
  // fuente reproducible. Las demás peticiones pueden ser variantes internas
  // de esa misma lista, no URLs independientes para alternatives.
  const mediaCandidates = (page.media || [])
    .filter((candidate) => candidate && typeof candidate.url === "string" && candidate.url);
  // Use the first playable source in the order returned by Kino. Do not
  // reorder HLS, MP4 or any other source format here.
  const media = mediaCandidates[0];
  if (!media) throw kino.error("unavailable", "El servidor no entregó video");
  const subtitles = (page.subtitles || []).map((subtitle) => ({
    lang: subtitle.lang || "und",
    url: subtitle.url,
    format: subtitle.format === "srt" ? "srt" : "vtt",
  }));
  return { url: media.url, mime: media.mime, headers: media.headers, subtitles };
}

function rot13(value) {
  return String(value).replace(/[a-z]/gi, (char) => {
    const base = char <= "Z" ? 65 : 97;
    return String.fromCharCode((char.charCodeAt(0) - base + 13) % 26 + base);
  });
}

function decodeVoe(value) {
  let encoded = rot13(value);
  for (const junk of ["@$", "^^", "~@", "%?", "*~", "!!", "#&"]) encoded = encoded.split(junk).join("");
  const first = atob(encoded);
  const shifted = [...first].map((char) => String.fromCharCode(char.charCodeAt(0) - 3)).join("");
  const reversed = [...shifted].reverse().join("");
  return JSON.parse(decodeURIComponent(new TextDecoder().decode(Uint8Array.from(atob(reversed), (char) => char.charCodeAt(0)))));
}

async function captureVoe(url) {
  try {
    const response = await kino.fetch(url, { headers: { Referer: url }, timeoutMs: 8000 });
    if (!response.ok) return false;
    let html = response.text();
    const redirect = /window\.location\.href\s*=\s*['"]([^'"]+)['"]/i.exec(html);
    if (redirect) {
      const next = await kino.fetch(redirect[1], { headers: { Referer: url }, timeoutMs: 8000 });
      if (!next.ok) return false;
      html = next.text();
    }
    if (/altcha|confirm you(?:'|&#0?39;|’)re human/i.test(html)) return null;
    const encoded = /<script type="application\/json">\s*\["([^"]+)"\]/i.exec(html);
    if (encoded) {
      const data = decodeVoe(encoded[1]);
      const stream = data.source || data.direct_access_url;
      if (stream) return { url: stream, mime: /\.mp4(?:[?#]|$)/i.test(stream) ? "video/mp4" : "application/vnd.apple.mpegurl", headers: { Referer: url } };
    }
    const stream = /'hls'\s*:\s*'([^']+)'/i.exec(html) || /(https?:\/\/[^"'\s]+\.mp4[^"'\s]*)/i.exec(html);
    return stream ? { url: stream[1], mime: /\.mp4(?:[?#]|$)/i.test(stream[1]) ? "video/mp4" : "application/vnd.apple.mpegurl", headers: { Referer: url } } : null;
  } catch {
    return null;
  }
}

function trailerUrl(html) {
  const match = /https?:\/\/(?:www\.)?youtube-nocookie\.com\/embed\/[^"'\s<]+/i.exec(html);
  return match ? match[0].replace(/&amp;|&#038;/gi, "&") : null;
}

async function captureTrailer(html) {
  const embed = trailerUrl(html);
  if (!embed) return null;
  const id = /\/embed\/([^?&#/]+)/i.exec(embed);
  const candidates = [embed];
  if (id) candidates.push("https://www.youtube.com/embed/" + id[1] + "?autoplay=1&playsinline=1");
  for (const candidate of candidates) {
    try {
      const page = await kino.browser.capture(candidate, {
        timeoutMs: 25000,
        autoplay: true,
        match: "\\.m3u8|videoplayback|googlevideo|\\.mp4",
      });
      const media = page.media && page.media[0];
      if (media) return { url: media.url, mime: media.mime, headers: media.headers, label: "Tráiler" };
    } catch {}
  }
  return null;
}

export async function resolve(ref) {
  await null;
  const separator = String(ref).lastIndexOf("|");
  const pageRef = separator > 0 ? String(ref).slice(0, separator) : String(ref);
  const selected = separator > 0 ? Number(String(ref).slice(separator + 1)) : null;
  const page = await pageForRef(pageRef);
  const pageUrl = page.url;
  const html = page.html;
  const allServers = await playerServers(html, pageUrl);
  if (!allServers.length) {
    const trailer = await captureTrailer(html);
    if (trailer) return trailer;
    throw kino.error("not_found", "No hay servidores ni tráiler disponible");
  }
  const servers = selected === null ? allServers : [allServers[selected]].filter(Boolean);
  if (!servers.length) throw kino.error("unavailable", "No hay servidores seguros disponibles", { userMessage: "Este título no tiene un servidor seguro disponible." });
  let firstError;
  const timedOutHosts = new Set();
  for (const server of servers) {
    const serverHost = new URL(server.url).hostname.replace(/^www\./, "");
    if (selected === null && timedOutHosts.has(serverHost)) {
      try { kino.log("server skipped after host timeout", server.label); } catch {}
      continue;
    }
    let stream;
    let serverError;
    try {
      stream = await capture(server);
    } catch (error) {
      serverError = error;
      firstError = error;
      if (error.code === "timeout") timedOutHosts.add(serverHost);
      try { kino.log("server failed", server.label, error.code || "error"); } catch {}
    }
    try {
      if (!stream) {
        firstError = serverError || kino.error("unavailable", "El servidor no está disponible");
        if (!serverError) {
          try { kino.log("server unavailable", server.label); } catch {}
        }
        continue;
      }
      const response = { ...stream, label: server.label };
      if (stream.subtitles && !stream.subtitles.length) delete response.subtitles;
      if (stream.alternatives && !stream.alternatives.length) delete response.alternatives;
      if (selected === null) {
        const index = allServers.indexOf(server);
        const serverAlternatives = allServers
          .map((candidate, candidateIndex) => ({ candidate, candidateIndex }))
          .filter(({ candidateIndex }) => candidateIndex !== index)
          .slice(0, 7)
          .map(({ candidate, candidateIndex }) => ({ label: candidate.label, ref: pageUrl + "|" + candidateIndex }));
        response.alternatives = [...(response.alternatives || []), ...serverAlternatives].slice(0, 8);
      }
      return response;
    } catch (error) {
      firstError = error;
      try { kino.log("server failed", server.label, error.code || "error"); } catch {}
      // Un servidor puede fallar por una causa que Kino no clasifica. Eso no
      // debe impedir probar los demás servidores permitidos.
    }
  }
  throw firstError || kino.error("unavailable", "No respondió ningún servidor", { userMessage: "Ningún servidor seguro respondió para este título." });
}
