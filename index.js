const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());

const KKPHIM_API = "https://phimapi.com";
const YANHH3D_DOMAIN = "https://yanhh3d.ee";

const YAN_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Referer": `${YANHH3D_DOMAIN}/`,
    "Origin": YANHH3D_DOMAIN,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
    "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7"
};

async function fetchWithTimeout(url, options = {}, timeout = 5000) {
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

// 1. Manifest
app.get("/manifest.json", (req, res) => {
    res.json({
        id: "org.nuvio.vn.kkphim.yanhh3d.ee",
        version: "1.0.3",
        name: "Phim Việt & YanHH3D",
        description: "Nguồn phát tổng hợp KKPhim và YanHH3D.ee",
        resources: ["catalog", "meta", "stream"],
        types: ["movie", "series"],
        idPrefixes: ["kk:", "yan:", "tt", "tmdb"],
        catalogs: [
            {
                type: "series",
                id: "yan-hh3d",
                name: "YanHH3D - Mới Cập Nhật",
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

// 2. Xử lý Catalog
app.get("/catalog/:type/:id/:extra?.json", async (req, res) => {
    try {
        const { type, id } = req.params;
        const params = new URLSearchParams(req.params.extra || "");
        const search = params.get("search");
        const skip = parseInt(params.get("skip") || "0", 10);
        const page = Math.floor(skip / 20) + 1;

        // Danh mục YanHH3D.ee
        if (id === "yan-hh3d") {
            let url = YANHH3D_DOMAIN;
            if (search) {
                url = `${YANHH3D_DOMAIN}/tim-kiem?keyword=${encodeURIComponent(search)}`;
            } else if (page > 1) {
                url = `${YANHH3D_DOMAIN}/?page=${page}`;
            }

            const htmlRes = await fetchWithTimeout(url, { headers: YAN_HEADERS });
            const html = await htmlRes.text();

            const metas = [];
            // Bắt linh hoạt các thẻ <a> trỏ tới trang chi tiết phim kèm ảnh poster
            const blockRegex = /<a[^>]+href="([^"]*\/(?:phim|thong-tin)\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
            let match;

            while ((match = blockRegex.exec(html)) !== null) {
                const href = match[1];
                const inner = match[2];
                const imgMatch = inner.match(/<img[^>]+(?:data-src|data-lazy-src|src)="([^"]+)"/i);
                const titleMatch = match[0].match(/title="([^"]+)"/i) || inner.match(/alt="([^"]+)"/i);

                if (imgMatch && titleMatch) {
                    const slug = href.replace(/\/$/, "").split("/").pop();
                    if (slug && !metas.some(m => m.id === `yan:${slug}`)) {
                        let poster = imgMatch[1];
                        if (poster.startsWith("//")) poster = `https:${poster}`;
                        else if (!poster.startsWith("http")) poster = `${YANHH3D_DOMAIN}${poster.startsWith("/") ? "" : "/"}${poster}`;

                        metas.push({
                            id: `yan:${slug}`,
                            type: "series",
                            name: titleMatch[1].trim(),
                            poster: poster
                        });
                    }
                }
            }
            return res.json({ metas });
        }

        // Danh mục KKPhim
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

// 3. Xử lý Meta
app.get("/meta/:type/:id.json", async (req, res) => {
    try {
        const { type, id } = req.params;

        if (id.startsWith("yan:")) {
            const slug = id.replace("yan:", "");
            const filmUrl = `${YANHH3D_DOMAIN}/phim/${slug}`;
            const htmlRes = await fetchWithTimeout(filmUrl, { headers: YAN_HEADERS });
            const html = await htmlRes.text();

            const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
            const posterMatch = html.match(/property="og:image"\s+content="([^"]+)"/i);
            const descMatch = html.match(/property="og:description"\s+content="([^"]+)"/i);

            const videos = [];
            const epRegex = /<a[^>]+href="([^"]*(?:tap|episode)-(\d+)[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
            let epMatch;
            while ((epMatch = epRegex.exec(html)) !== null) {
                const epNum = parseInt(epMatch[2], 10);
                const epLabel = epMatch[3].replace(/<[^>]*>?/gm, "").trim();
                if (!videos.some(v => v.episode === epNum)) {
                    videos.push({
                        id: `yan:${slug}:${epNum}`,
                        title: epLabel || `Tập ${epNum}`,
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

// --- HÀM LẤY STREAM ---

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

        const epRegex = new RegExp(`href="([^"]*(?:tap|episode)-${episode}[^"]*)"`, "i");
        const epMatch = filmHtml.match(epRegex);
        if (!epMatch) return [];

        const watchUrl = epMatch[1].startsWith("http") ? epMatch[1] : `${YANHH3D_DOMAIN}${epMatch[1]}`;
        const watchRes = await fetchWithTimeout(watchUrl, { headers: YAN_HEADERS });
        const watchHtml = await watchRes.text();

        // Tìm link .m3u8 trực tiếp hoặc trong thẻ iframe player
        const m3u8Match = watchHtml.match(/(https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)/);
        if (m3u8Match) {
            return [{
                name: "YanHH3D",
                title: `Tập ${episode} - YanHH3D [HLS]`,
                url: m3u8Match[1].replace(/\\/g, ""),
                behaviorHints: {
                    notWebReady: true,
                    proxyHeaders: { request: YAN_HEADERS }
                }
            }];
        }

        // Nếu link nằm trong iframe, trích xuất và đọc tiếp nội dung iframe
        const iframeMatch = watchHtml.match(/<iframe[^>]+src="([^"]+)"/i);
        if (iframeMatch) {
            const iframeUrl = iframeMatch[1].startsWith("//") ? `https:${iframeMatch[1]}` : iframeMatch[1];
            const iframeRes = await fetchWithTimeout(iframeUrl, { headers: { ...YAN_HEADERS, Referer: watchUrl } });
            const iframeHtml = await iframeRes.text();
            const subM3u8 = iframeHtml.match(/(https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)/);
            if (subM3u8) {
                return [{
                    name: "YanHH3D",
                    title: `Tập ${episode} - YanHH3D [Iframe HLS]`,
                    url: subM3u8[1].replace(/\\/g, ""),
                    behaviorHints: {
                        notWebReady: true,
                        proxyHeaders: { request: { ...YAN_HEADERS, Referer: iframeUrl } }
                    }
                }];
            }
        }

        return [];
    } catch (e) {
        return [];
    }
}

async function searchYanHH3D(query, episode) {
    try {
        const searchRes = await fetchWithTimeout(`${YANHH3D_DOMAIN}/tim-kiem?keyword=${encodeURIComponent(query)}`, { headers: YAN_HEADERS });
        const searchHtml = await searchRes.text();
        const filmMatch = searchHtml.match(/href="[^"]*\/(?:phim|thong-tin)\/([^"\/]+)"/);
        if (!filmMatch) return [];
        return await getYanHH3DBySlug(filmMatch[1], episode);
    } catch (e) {
        return [];
    }
}

// 4. Endpoint Stream
app.get("/stream/:type/:id.json", async (req, res) => {
    try {
        const { type, id } = req.params;
        const parts = id.split(":");

        if (parts[0] === "yan") {
            const streams = await getYanHH3DBySlug(parts[1], parts[2] || 1);
            return res.json({ streams });
        }

        if (parts[0] === "kk") {
            const streams = await getKKPhimBySlug(parts[1], type, parts[2] || "full");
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

        const [yanStreams, kkStreams] = await Promise.all([
            searchYanHH3D(searchTitle, episode),
            searchKKPhim(searchTitle, type, episode)
        ]);

        res.json({ streams: [...yanStreams, ...kkStreams] });
    } catch (e) {
        res.json({ streams: [] });
    }
});

// Route kiểm tra trực tiếp kết nối từ Render tới yanhh3d.ee
app.get("/debug-yan", async (req, res) => {
    try {
        const response = await fetchWithTimeout(YANHH3D_DOMAIN, { headers: YAN_HEADERS });
        const text = await response.text();
        res.json({
            domain: YANHH3D_DOMAIN,
            status: response.status,
            title: text.match(/<title>([^<]+)<\/title>/i)?.[1] || "No title",
            isCloudflare: text.includes("Just a moment") || text.includes("cf-browser-verification"),
            hasPhimLinks: /\/(?:phim|thong-tin)\//.test(text)
        });
    } catch (err) {
        res.json({ error: err.message });
    }
});

app.get("/", (req, res) => res.send("KKPhim & YanHH3D.ee Addon v1.0.3 is running!"));

const PORT = process.env.PORT || 7000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

// Route soi cấu trúc HTML của yanhh3d.ee
app.get("/inspect-yan", async (req, res) => {
    try {
        const response = await fetchWithTimeout(YANHH3D_DOMAIN, { headers: YAN_HEADERS });
        const html = await response.text();
        
        // Lấy tất cả thẻ <a> có chứa hình ảnh <img> bên trong (thẻ phim)
        const cards = [];
        const regex = /<a[^>]+href="([^"]+)"[^>]*>[\s\S]*?<img[^>]+>[\s\S]*?<\/a>/gi;
        let m;
        while ((m = regex.exec(html)) !== null && cards.length < 5) {
            cards.push(m[0].replace(/\s+/g, " ").trim());
        }
        res.json({ sampleCards: cards });
    } catch (err) {
        res.json({ error: err.message });
    }
});
