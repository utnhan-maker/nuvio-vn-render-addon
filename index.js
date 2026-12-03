const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());

const KKPHIM_API = "https://phimapi.com";
const YANHH3D_DOMAIN = "https://yanhh3d.you"; // Cập nhật tên miền mới của YanHH3D tại đây nếu web đổi đuôi

const YAN_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Referer": `${YANHH3D_DOMAIN}/`
};

// Hàm fetch có giới hạn thời gian (tránh treo server nếu 1 nguồn bị chặn)
async function fetchWithTimeout(url, options = {}, timeout = 4500) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        clearTimeout(id);
        return res;
    } catch (e) {
        clearTimeout(id);
        throw e;
    }
}

// 1. Khai báo Manifest (Có đủ cả KKPhim và YanHH3D)
app.get("/manifest.json", (req, res) => {
    res.json({
        id: "org.nuvio.vn.kkphim.yanhh3d",
        version: "1.0.2",
        name: "Phim Việt & YanHH3D",
        description: "Nguồn phát tổng hợp KKPhim và YanHH3D",
        resources: ["catalog", "meta", "stream"],
        types: ["movie", "series"],
        idPrefixes: ["kk:", "yan:", "tt", "tmdb"],
        catalogs: [
            {
                type: "series",
                id: "yan-hh3d",
                name: "YanHH3D - Hoạt Hình 3D",
                extra: [{ name: "search" }, { name: "skip" }]
            },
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
            }
        ]
    });
});

// 2. Xử lý Catalog (Danh sách phim & Tìm kiếm)
app.get("/catalog/:type/:id/:extra?.json", async (req, res) => {
    try {
        const { type, id } = req.params;
        const params = new URLSearchParams(req.params.extra || "");
        const search = params.get("search");
        const skip = parseInt(params.get("skip") || "0", 10);
        const page = Math.floor(skip / 20) + 1;

        // Danh mục riêng của YanHH3D
        if (id === "yan-hh3d") {
            const url = search
                ? `${YANHH3D_DOMAIN}/tim-kiem?keyword=${encodeURIComponent(search)}`
                : `${YANHH3D_DOMAIN}/danh-sach/hoat-hinh-3d/trang-${page}.html`;

            const htmlRes = await fetchWithTimeout(url, { headers: YAN_HEADERS });
            const html = await htmlRes.text();

            // Trích xuất danh sách thẻ phim từ HTML YanHH3D
            const metas = [];
            const itemRegex = /<a[^>]+href="([^"]+\/phim\/[^"]+)"[^>]+title="([^"]+)"[\s\S]*?<img[^>]+(?:data-src|src)="([^"]+)"/gi;
            let match;
            while ((match = itemRegex.exec(html)) !== null) {
                const slug = match[1].split("/phim/")[1]?.replace(/\/$/, "");
                if (slug && !metas.some(m => m.id === `yan:${slug}`)) {
                    metas.push({
                        id: `yan:${slug}`,
                        type: "series",
                        name: match[2].trim(),
                        poster: match[3].startsWith("http") ? match[3] : `${YANHH3D_DOMAIN}${match[3]}`
                    });
                }
            }
            return res.json({ metas });
        }

        // Danh mục của KKPhim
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

// 3. Xử lý Meta (Chi tiết phim & Danh sách tập)
app.get("/meta/:type/:id.json", async (req, res) => {
    try {
        const { type, id } = req.params;

        // Meta cho YanHH3D
        if (id.startsWith("yan:")) {
            const slug = id.replace("yan:", "");
            const filmUrl = `${YANHH3D_DOMAIN}/phim/${slug}`;
            const htmlRes = await fetchWithTimeout(filmUrl, { headers: YAN_HEADERS });
            const html = await htmlRes.text();

            const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
            const posterMatch = html.match(/property="og:image"\s+content="([^"]+)"/i);
            const descMatch = html.match(/property="og:description"\s+content="([^"]+)"/i);

            // Lấy danh sách tập
            const videos = [];
            const epRegex = /<a[^>]+href="([^"]+tap-(\d+)[^"]*)"[^>]*>([^<]+)<\/a>/gi;
            let epMatch;
            while ((epMatch = epRegex.exec(html)) !== null) {
                const epNum = parseInt(epMatch[2], 10);
                if (!videos.some(v => v.episode === epNum)) {
                    videos.push({
                        id: `yan:${slug}:${epNum}`,
                        title: epMatch[3].trim() || `Tập ${epNum}`,
                        season: 1,
                        episode: epNum
                    });
                }
            }
            videos.sort((a, b) => a.episode - b.episode);

            return res.json({
                meta: {
                    id: id,
                    type: "series",
                    name: titleMatch ? titleMatch[1].trim() : slug,
                    poster: posterMatch ? posterMatch[1] : "",
                    description: descMatch ? descMatch[1] : "",
                    videos: videos
                }
            });
        }

        // Meta cho KKPhim
        if (id.startsWith("kk:")) {
            const slug = id.replace("kk:", "");
            const response = await fetchWithTimeout(`${KKPHIM_API}/phim/${slug}`);
            const data = await response.json();
            const movie = data.movie;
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

async function searchKKPhim(query, type, episode) {
    try {
        const searchRes = await fetchWithTimeout(`${KKPHIM_API}/v1/api/tim-kiem?keyword=${encodeURIComponent(query)}&limit=3`);
        const searchJson = await searchRes.json();
        const items = searchJson?.data?.items || [];
        if (items.length === 0) return [];
        return await getKKPhimBySlug(items[0].slug, type, episode);
    } catch (e) {
        return [];
    }
}

async function getYanHH3DBySlug(slug, episode) {
    try {
        const filmUrl = `${YANHH3D_DOMAIN}/phim/${slug}`;
        const filmRes = await fetchWithTimeout(filmUrl, { headers: YAN_HEADERS });
        const filmHtml = await filmRes.text();

        const epRegex = new RegExp(`href="([^"]+tap-${episode}[^"]*)"`, "i");
        const epMatch = filmHtml.match(epRegex);
        if (!epMatch) return [];

        const watchUrl = epMatch[1].startsWith("http") ? epMatch[1] : `${YANHH3D_DOMAIN}${epMatch[1]}`;
        const watchRes = await fetchWithTimeout(watchUrl, { headers: YAN_HEADERS });
        const watchHtml = await watchRes.text();

        const m3u8Match = watchHtml.match(/(https?:\/\/[^"'\s]+\.m3u8[^"'\s]*)/);
        if (!m3u8Match) return [];

        return [{
            name: "YanHH3D",
            title: `Tập ${episode} - Hoạt Hình 3D [HLS]`,
            url: m3u8Match[1],
            behaviorHints: {
                notWebReady: true,
                proxyHeaders: { request: YAN_HEADERS }
            }
        }];
    } catch (e) {
        return [];
    }
}

async function searchYanHH3D(query, episode) {
    try {
        const searchRes = await fetchWithTimeout(`${YANHH3D_DOMAIN}/tim-kiem?keyword=${encodeURIComponent(query)}`, { headers: YAN_HEADERS });
        const searchHtml = await searchRes.text();
        const filmMatch = searchHtml.match(/href="[^"]+\/phim\/([^"\/]+)"/);
        if (!filmMatch) return [];
        return await getYanHH3DBySlug(filmMatch[1], episode);
    } catch (e) {
        return [];
    }
}

// 4. Endpoint trả về luồng phát cho Nuvio
app.get("/stream/:type/:id.json", async (req, res) => {
    try {
        const { type, id } = req.params;
        const parts = id.split(":");

        // Nếu bấm từ danh mục YanHH3D
        if (parts[0] === "yan") {
            const streams = await getYanHH3DBySlug(parts[1], parts[2] || 1);
            return res.json({ streams });
        }

        // Nếu bấm từ danh mục KKPhim
        if (parts[0] === "kk") {
            const streams = await getKKPhimBySlug(parts[1], type, parts[2] || "full");
            return res.json({ streams });
        }

        // Nếu bấm từ trang chủ mặc định (tmdb:... hoặc tt...) -> Tìm đồng thời cả 2 nguồn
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

        const [yanStreams, kkStreams] = await Promise.all([
            searchYanHH3D(searchTitle, episode),
            searchKKPhim(searchTitle, type, episode)
        ]);

        res.json({ streams: [...yanStreams, ...kkStreams] });
    } catch (e) {
        res.json({ streams: [] });
    }
});

app.get("/", (req, res) => res.send("KKPhim & YanHH3D Addon v1.0.2 is running!"));

const PORT = process.env.PORT || 7000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
