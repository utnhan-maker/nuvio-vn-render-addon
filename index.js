const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());

const KKPHIM_API = "https://phimapi.com";
const OPHIM_API = "https://ophim1.com";

const COMMON_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json"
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
        id: "org.nuvio.vn.kkphim.ophim.v3",
        version: "3.0.0",
        name: "Phim Việt Tổng Hợp (KKPhim + OPhim)",
        description: "Nguồn phát tốc độ cao trực tiếp HLS từ KKPhim và OPhim",
        resources: ["catalog", "meta", "stream"],
        types: ["movie", "series"],
        idPrefixes: ["kk:", "op:", "tt", "tmdb"],
        catalogs: [
            {
                type: "series",
                id: "kk-hh3d",
                name: "KKPhim - Hoạt Hình 3D",
                extra: [{ name: "search" }, { name: "skip" }]
            },
            {
                type: "series",
                id: "kk-phimbo",
                name: "KKPhim - Phim Bộ",
                extra: [{ name: "search" }, { name: "skip" }]
            },
            {
                type: "movie",
                id: "kk-phimle",
                name: "KKPhim - Phim Lẻ",
                extra: [{ name: "search" }, { name: "skip" }]
            },
            {
                type: "series",
                id: "op-phimmoi",
                name: "OPhim - Phim Mới Cập Nhật",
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

        // --- XỬ LÝ DANH MỤC OPHIM ---
        if (id.startsWith("op-")) {
            const opUrl = search
                ? `${OPHIM_API}/v1/api/tim-kiem?keyword=${encodeURIComponent(search)}&limit=20`
                : `${OPHIM_API}/danh-sach/phim-moi-cap-nhat?page=${page}`;

            const response = await fetchWithTimeout(opUrl);
            const data = await response.json();
            const items = data?.data?.items || data?.items || [];

            const metas = items.map(item => ({
                id: `op:${item.slug}`,
                type: item.type === "single" ? "movie" : "series",
                name: item.name,
                poster: item.poster_url?.startsWith("http")
                    ? item.poster_url
                    : `https://img.ophim.live/uploads/movies/${item.poster_url}`,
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
        const isOPhim = id.startsWith("op:");
        const slug = id.replace(/^(kk:|op:)/, "");
        const apiBase = isOPhim ? OPHIM_API : KKPHIM_API;

        const response = await fetchWithTimeout(`${apiBase}/phim/${slug}`);
        const data = await response.json();
        const movie = data?.movie;
        if (!movie) return res.json({ meta: null });

        const episodes = data.episodes || [];
        const videos = [];

        if (episodes.length > 0 && episodes[0].server_data) {
            episodes[0].server_data.forEach((ep, idx) => {
                videos.push({
                    id: `${isOPhim ? "op" : "kk"}:${slug}:${ep.slug}`,
                    title: ep.name || `Tập ${idx + 1}`,
                    season: 1,
                    episode: idx + 1
                });
            });
        }

        const posterUrl = movie.poster_url?.startsWith("http")
            ? movie.poster_url
            : (isOPhim ? `https://img.ophim.live/uploads/movies/${movie.poster_url}` : `https://phimimg.com/${movie.poster_url}`);

        const thumbUrl = movie.thumb_url?.startsWith("http")
            ? movie.thumb_url
            : (isOPhim ? `https://img.ophim.live/uploads/movies/${movie.thumb_url}` : `https://phimimg.com/${movie.thumb_url}`);

        res.json({
            meta: {
                id: id,
                type: type,
                name: movie.name,
                poster: posterUrl,
                background: thumbUrl,
                description: movie.content?.replace(/<[^>]*>?/gm, ""),
                releaseInfo: String(movie.year || ""),
                videos: type === "series" ? videos : undefined
            }
        });
    } catch (e) {
        res.json({ meta: null });
    }
});

// --- HÀM LẤY LUỒNG PHÁT (STREAM) ---

async function getStreamsFromSource(apiBase, sourceLabel, slug, type, targetEp) {
    try {
        const detailRes = await fetchWithTimeout(`${apiBase}/phim/${slug}`);
        const detailJson = await detailRes.json();
        const episodes = detailJson?.episodes || [];
        const results = [];

        episodes.forEach(server => {
            const found = (server.server_data || []).find(ep => {
                if (type === "movie") return true;
                if (ep.slug === targetEp) return true;
                const epNum = String(ep.name || "").replace(/\D/g, "");
                return epNum === String(targetEp);
            }) || server.server_data?.[0];

            if (found && found.link_m3u8) {
                results.push({
                    name: sourceLabel,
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

async function searchAllSources(query, type, episode) {
    const cleanQuery = query.trim();

    const kkPromise = (async () => {
        try {
            const res = await fetchWithTimeout(`${KKPHIM_API}/v1/api/tim-kiem?keyword=${encodeURIComponent(cleanQuery)}&limit=3`);
            const json = await res.json();
            const items = json?.data?.items || [];
            if (items.length === 0) return [];
            return await getStreamsFromSource(KKPHIM_API, "KKPhim", items[0].slug, type, episode);
        } catch (e) {
            return [];
        }
    })();

    const opPromise = (async () => {
        try {
            const res = await fetchWithTimeout(`${OPHIM_API}/v1/api/tim-kiem?keyword=${encodeURIComponent(cleanQuery)}&limit=3`);
            const json = await res.json();
            const items = json?.data?.items || [];
            if (items.length === 0) return [];
            return await getStreamsFromSource(OPHIM_API, "OPhim", items[0].slug, type, episode);
        } catch (e) {
            return [];
        }
    })();

    const [kkStreams, opStreams] = await Promise.all([kkPromise, opPromise]);
    return [...kkStreams, ...opStreams];
}

// 4. Endpoint Stream
app.get("/stream/:type/:id.json", async (req, res) => {
    try {
        const { type, id } = req.params;
        const parts = id.split(":");

        if (parts[0] === "kk") {
            const streams = await getStreamsFromSource(KKPHIM_API, "KKPhim", parts[1], type, parts[2] || "full");
            return res.json({ streams });
        }

        if (parts[0] === "op") {
            const streams = await getStreamsFromSource(OPHIM_API, "OPhim", parts[1], type, parts[2] || "full");
            return res.json({ streams });
        }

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

app.get("/", (req, res) => res.send("KKPhim & OPhim Addon v3.0.0 is running!"));

const PORT = process.env.PORT || 7000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
