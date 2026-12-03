const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());

const KKPHIM_API = "https://phimapi.com";
const NGUONC_API = "https://phim.nguonc.com/api";

const COMMON_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/html, */*"
};

async function fetchWithTimeout(url, options = {}, timeout = 6000) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    try {
        const res = await fetch(url, { ...options, headers: { ...COMMON_HEADERS, ...options.headers }, signal: controller.signal });
        clearTimeout(id);
        return res;
    } catch (e) {
        clearTimeout(id);
        throw e;
    }
}

// 1. Manifest
app.get("/manifest.json", (req, res) => {
    res.json({
        id: "org.nuvio.vn.kkphim.nguonc.v2",
        version: "2.0.0",
        name: "Phim Việt Tổng Hợp (KKPhim + NguonC)",
        description: "Nguồn phát tốc độ cao từ KKPhim và NguonC (Vietsub, Thuyết Minh, Lồng Tiếng)",
        resources: ["catalog", "meta", "stream"],
        types: ["movie", "series"],
        idPrefixes: ["kk:", "nc:", "tt", "tmdb"],
        catalogs: [
            {
                type: "series",
                id: "kk-hh3d",
                name: "KKPhim - Hoạt Hình 3D",
                extra: [{ name: "search" }, { name: "skip" }]
            },
            {
                type: "series",
                id: "nc-hh3d",
                name: "NguonC - Hoạt Hình",
                extra: [{ name: "search" }, { name: "skip" }]
            },
            {
                type: "series",
                id: "kk-phimbo",
                name: "KKPhim - Phim Bộ",
                extra: [{ name: "search" }, { name: "skip" }]
            },
            {
                type: "series",
                id: "nc-phimbo",
                name: "NguonC - Phim Bộ",
                extra: [{ name: "search" }, { name: "skip" }]
            },
            {
                type: "movie",
                id: "kk-phimle",
                name: "KKPhim - Phim Lẻ",
                extra: [{ name: "search" }, { name: "skip" }]
            },
            {
                type: "movie",
                id: "nc-phimle",
                name: "NguonC - Phim Lẻ",
                extra: [{ name: "search" }, { name: "skip" }]
            }
        ]
    });
});

// 2. Xử lý Catalog (Danh mục & Tìm kiếm)
app.get("/catalog/:type/:id/:extra?.json", async (req, res) => {
    try {
        const { type, id } = req.params;
        const params = new URLSearchParams(req.params.extra || "");
        const search = params.get("search");
        const skip = parseInt(params.get("skip") || "0", 10);
        const page = Math.floor(skip / 20) + 1;

        // --- XỬ LÝ DANH MỤC NGUONC ---
        if (id.startsWith("nc-")) {
            let ncUrl = "";
            if (search) {
                ncUrl = `${NGUONC_API}/films/search?keyword=${encodeURIComponent(search)}`;
            } else if (id === "nc-hh3d") {
                ncUrl = `${NGUONC_API}/films/the-loai/hoat-hinh?page=${page}`;
            } else if (id === "nc-phimbo") {
                ncUrl = `${NGUONC_API}/films/danh-sach/phim-bo?page=${page}`;
            } else {
                ncUrl = `${NGUONC_API}/films/danh-sach/phim-le?page=${page}`;
            }

            const response = await fetchWithTimeout(ncUrl);
            const data = await response.json();
            const items = data?.items || [];

            const metas = items.map(item => ({
                id: `nc:${item.slug}`,
                type: type,
                name: item.name,
                poster: item.thumb_url || item.poster_url || "",
                releaseInfo: String(item.year || "")
            }));

            return res.json({ metas });
        }

        // --- XỬ LÝ DANH MỤC KKPHIM ---
        let kkUrl = "";
        if (search) {
            kkUrl = `${KKPHIM_API}/v1/api/tim-kiem?keyword=${encodeURIComponent(search)}&limit=20`;
        } else if (id === "kk-hh3d") {
            kkUrl = `${KKPHIM_API}/v1/api/danh-sach/hoat-hinh?page=${page}&limit=20&country=trung-quoc`;
        } else if (id === "kk-phimbo") {
            kkUrl = `${KKPHIM_API}/v1/api/danh-sach/phim-bo?page=${page}&limit=20`;
        } else {
            kkUrl = `${KKPHIM_API}/v1/api/danh-sach/phim-le?page=${page}&limit=20`;
        }

        const response = await fetchWithTimeout(kkUrl);
        const data = await response.json();
        const items = data?.data?.items || [];

        const metas = items.map(item => ({
            id: `kk:${item.slug}`,
            type: type,
            name: item.name,
            poster: item.poster_url?.startsWith("http")
                ? item.poster_url
                : `https://phimimg.com/${item.poster_url}`,
            releaseInfo: String(item.year || "")
        }));

        res.json({ metas });
    } catch (e) {
        res.json({ metas: [] });
    }
});

// 3. Xử lý Meta (Thông tin chi tiết & Danh sách tập)
app.get("/meta/:type/:id.json", async (req, res) => {
    try {
        const { type, id } = req.params;

        // --- META TỪ NGUONC ---
        if (id.startsWith("nc:")) {
            const slug = id.replace("nc:", "");
            const response = await fetchWithTimeout(`${NGUONC_API}/film/${slug}`);
            const data = await response.json();
            const movie = data?.movie;
            if (!movie) return res.json({ meta: null });

            const episodes = movie.episodes || [];
            const videos = [];

            if (episodes.length > 0 && episodes[0].items) {
                episodes[0].items.forEach((ep, idx) => {
                    videos.push({
                        id: `nc:${slug}:${ep.slug}`,
                        title: ep.name ? `Tập ${ep.name}` : `Tập ${idx + 1}`,
                        season: 1,
                        episode: idx + 1
                    });
                });
            }

            return res.json({
                meta: {
                    id: id,
                    type: type,
                    name: movie.name,
                    poster: movie.thumb_url || movie.poster_url,
                    background: movie.poster_url || movie.thumb_url,
                    description: movie.description?.replace(/<[^>]*>?/gm, ""),
                    releaseInfo: String(movie.year || ""),
                    videos: type === "series" ? videos : undefined
                }
            });
        }

        // --- META TỪ KKPHIM ---
        if (id.startsWith("kk:")) {
            const slug = id.replace("kk:", "");
            const response = await fetchWithTimeout(`${KKPHIM_API}/phim/${slug}`);
            const data = await response.json();
            const movie = data?.movie;
            if (!movie) return res.json({ meta: null });

            const episodes = data.episodes || [];
            const videos = [];

            if (episodes.length > 0 && episodes[0].server_data) {
                episodes[0].server_data.forEach((ep, idx) => {
                    videos.push({
                        id: `kk:${slug}:${ep.slug}`,
                        title: ep.name || `Tập ${idx + 1}`,
                        season: 1,
                        episode: idx + 1
                    });
                });
            }

            return res.json({
                meta: {
                    id: id,
                    type: type,
                    name: movie.name,
                    poster: movie.poster_url,
                    background: movie.thumb_url,
                    description: movie.content?.replace(/<[^>]*>?/gm, ""),
                    releaseInfo: String(movie.year || ""),
                    videos: type === "series" ? videos : undefined
                }
            });
        }

        res.json({ meta: null });
    } catch (e) {
        res.json({ meta: null });
    }
});

// --- CÁC HÀM LẤY LUỒNG PHÁT (STREAM) ---

// 1. Lấy stream từ KKPhim theo slug
async function getKKPhimBySlug(slug, type, targetEp) {
    try {
        const detailRes = await fetchWithTimeout(`${KKPHIM_API}/phim/${slug}`);
        const detailJson = await detailRes.json();
        const episodes = detailJson?.episodes || [];
        const results = [];

        episodes.forEach(server => {
            const found = (server.server_data || []).find(ep => {
                if (type === "movie") return true;
                if (ep.slug === targetEp) return true;
                const epNum = ep.name.replace(/\D/g, "");
                return epNum === String(targetEp);
            }) || server.server_data?.[0];

            if (found && found.link_m3u8) {
                results.push({
                    name: "KKPhim",
                    title: `${server.server_name} - ${found.name} [HLS]`,
                    url: found.link_m3u8
                });
            }
        });
        return results;
    } catch (e) {
        return [];
    }
}

// 2. Bóc tách link .m3u8 từ embed của NguonC
async function resolveNguonCEmbed(embedUrl) {
    try {
        if (!embedUrl) return null;
        if (embedUrl.includes(".m3u8")) return embedUrl;

        const res = await fetchWithTimeout(embedUrl, {
            headers: { "Referer": "https://phim.nguonc.com/" }
        });
        const html = await res.text();
        const cleanHtml = html.replace(/\\\//g, "/");
        const m3u8Match = cleanHtml.match(/(https?:\/\/[^"'\s]+\.m3u8[^"'\s]*)/i);
        return m3u8Match ? m3u8Match[1] : null;
    } catch (e) {
        return null;
    }
}

// 3. Lấy stream từ NguonC theo slug
async function getNguonCBySlug(slug, type, targetEp) {
    try {
        const detailRes = await fetchWithTimeout(`${NGUONC_API}/film/${slug}`);
        const detailJson = await detailRes.json();
        const episodes = detailJson?.movie?.episodes || [];
        const results = [];

        await Promise.all(episodes.map(async (server) => {
            const items = server.items || [];
            const found = items.find(ep => {
                if (type === "movie") return true;
                if (ep.slug === targetEp) return true;
                const epNum = String(ep.name || "").replace(/\D/g, "");
                return epNum === String(targetEp);
            }) || items[0];

            if (found) {
                // Ưu tiên link m3u8 trực tiếp nếu có, không thì giải mã từ embed
                const m3u8Url = found.m3u8 || await resolveNguonCEmbed(found.embed);
                if (m3u8Url) {
                    results.push({
                        name: "NguonC",
                        title: `${server.server_name} - Tập ${found.name} [HLS]`,
                        url: m3u8Url
                    });
                }
            }
        }));

        return results;
    } catch (e) {
        return [];
    }
}

// 4. Tìm kiếm chéo trên cả 2 nguồn khi mở phim từ TMDB / Cinemeta
async function searchAllSources(query, type, episode) {
    const cleanQuery = query.trim();

    const kkPromise = (async () => {
        try {
            const res = await fetchWithTimeout(`${KKPHIM_API}/v1/api/tim-kiem?keyword=${encodeURIComponent(cleanQuery)}&limit=3`);
            const json = await res.json();
            const items = json?.data?.items || [];
            if (items.length === 0) return [];
            return await getKKPhimBySlug(items[0].slug, type, episode);
        } catch (e) {
            return [];
        }
    })();

    const ncPromise = (async () => {
        try {
            const res = await fetchWithTimeout(`${NGUONC_API}/films/search?keyword=${encodeURIComponent(cleanQuery)}`);
            const json = await res.json();
            const items = json?.items || [];
            if (items.length === 0) return [];
            return await getNguonCBySlug(items[0].slug, type, episode);
        } catch (e) {
            return [];
        }
    })();

    const [kkStreams, ncStreams] = await Promise.all([kkPromise, ncPromise]);
    return [...kkStreams, ...ncStreams];
}

// 4. Endpoint Stream
app.get("/stream/:type/:id.json", async (req, res) => {
    try {
        const { type, id } = req.params;
        const parts = id.split(":");

        // Trường hợp mở trực tiếp từ danh mục KKPhim
        if (parts[0] === "kk") {
            const streams = await getKKPhimBySlug(parts[1], type, parts[2] || "full");
            return res.json({ streams });
        }

        // Trường hợp mở trực tiếp từ danh mục NguonC
        if (parts[0] === "nc") {
            const streams = await getNguonCBySlug(parts[1], type, parts[2] || "full");
            return res.json({ streams });
        }

        // Trường hợp mở từ danh mục quốc tế (TMDB / IMDb) -> Tìm đồng thời cả KKPhim và NguonC
        let searchTitle = "";
        const episode = parts[parts.length - 1] || 1;

        if (id.startsWith("tmdb:")) {
            const tmdbId = parts[1];
            const tmdbType = type === "series" ? "tv" : "movie";
            const tmdbRes = await fetchWithTimeout(`https://api.themoviedb.org/3/${tmdbType}/${tmdbId}?api_key=15d2ea6d0dc1d476efbca3eba2b9bbfb&language=vi-VN`);
            const tmdbJson = await tmdbRes.json();
            searchTitle = tmdbJson.title || tmdbJson.name || tmdbJson.original_title || tmdbJson.original_name;
        } else if (id.startsWith("tt")) {
            const metaType = type === "series" ? "series" : "movie";
            const metaRes = await fetchWithTimeout(`https://v3-cinemeta.strem.io/meta/${metaType}/${parts[0]}.json`);
            const metaJson = await metaRes.json();
            searchTitle = metaJson?.meta?.name;
        }

        if (!searchTitle) return res.json({ streams: [] });

        const streams = await searchAllSources(searchTitle, type, episode);
        res.json({ streams });
    } catch (e) {
        res.json({ streams: [] });
    }
});

app.get("/", (req, res) => res.send("KKPhim & NguonC Addon v2.0.0 is running!"));

app.get("/debug-nc", async (req, res) => {
    try {
        // 1. Lấy 1 phim mới nhất từ danh sách phim bộ của NguonC
        const listRes = await fetchWithTimeout(`${NGUONC_API}/films/danh-sach/phim-bo?page=1`);
        const listJson = await listRes.json();
        const sampleSlug = listJson?.items?.[0]?.slug;

        if (!sampleSlug) return res.json({ error: "Không lấy được danh sách phim NguonC" });

        // 2. Lấy chi tiết tập 1 của phim đó
        const detailRes = await fetchWithTimeout(`${NGUONC_API}/film/${sampleSlug}`);
        const detailJson = await detailRes.json();
        const firstServer = detailJson?.movie?.episodes?.[0];
        const firstEp = firstServer?.items?.[0];

        // 3. Kiểm tra nội dung bên trong link embed của NguonC
        let embedSnippet = "Không có link embed";
        if (firstEp?.embed) {
            const embRes = await fetchWithTimeout(firstEp.embed, {
                headers: {
                    "User-Agent": COMMON_HEADERS["User-Agent"],
                    "Referer": "https://phim.nguonc.com/"
                }
            });
            const embHtml = await embRes.text();
            embedSnippet = embHtml.replace(/\s+/g, " ").slice(0, 2000);
        }

        res.json({
            sampleSlug,
            firstEpData: firstEp,
            embedSnippet
        });
    } catch (e) {
        res.json({ error: e.message });
    }
});

const PORT = process.env.PORT || 7000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
