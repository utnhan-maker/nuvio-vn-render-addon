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

function parseYanCards(html) {
    const metas = [];
    const blocks = html.split('class="film-poster"');
    for (let i = 1; i < blocks.length; i++) {
        const block = blocks[i].slice(0, 1500);
        const imgMatch = block.match(/<img[^>]+(?:data-src|src)="([^"]+)"/i);
        const linkMatch = block.match(/<a[^>]+href="([^"]+)"[^>]+class="film-poster-ahref"[^>]+title="([^"]+)"/i)
            || block.match(/<a[^>]+title="([^"]+)"[^>]+href="([^"]+)"[^>]+class="film-poster-ahref"/i);

        if (imgMatch && linkMatch) {
            const isHrefFirst = linkMatch[1].startsWith("http") || linkMatch[1].startsWith("/");
            const fullUrl = isHrefFirst ? linkMatch[1] : linkMatch[2];
            const title = (isHrefFirst ? linkMatch[2] : linkMatch[1]).trim();

            const relPath = fullUrl.replace(YANHH3D_DOMAIN, "").replace(/^\/|\/$/g, "");
            const encodedId = `yan:${relPath.replace(/\//g, "~")}`;

            if (relPath && !metas.some(m => m.id === encodedId)) {
                metas.push({
                    id: encodedId,
                    type: "series",
                    name: title,
                    poster: imgMatch[1].startsWith("http") ? imgMatch[1] : `${YANHH3D_DOMAIN}${imgMatch[1]}`
                });
            }
        }
    }
    return metas;
}

// 1. Manifest
app.get("/manifest.json", (req, res) => {
    res.json({
        id: "org.nuvio.vn.kkphim.yanhh3d.v4",
        version: "1.0.4",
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

        if (id === "yan-hh3d") {
            let url = `${YANHH3D_DOMAIN}/yanhh3d-moi-cap-nhat/page/${page}/`;
            if (search) {
                url = `${YANHH3D_DOMAIN}/?s=${encodeURIComponent(search)}`;
            } else if (page === 1) {
                url = `${YANHH3D_DOMAIN}/yanhh3d-moi-cap-nhat`;
            }

            const htmlRes = await fetchWithTimeout(url, { headers: YAN_HEADERS });
            const html = await htmlRes.text();
            let metas = parseYanCards(html);

            if (metas.length === 0 && !search) {
                const homeRes = await fetchWithTimeout(YANHH3D_DOMAIN, { headers: YAN_HEADERS });
                metas = parseYanCards(await homeRes.text());
            }
            return res.json({ metas });
        }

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
            const relPath = id.replace("yan:", "").replace(/~/g, "/");
            const filmUrl = `${YANHH3D_DOMAIN}/${relPath}`;
            const htmlRes = await fetchWithTimeout(filmUrl, { headers: YAN_HEADERS });
            const html = await htmlRes.text();

            const titleMatch = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
            const posterMatch = html.match(/property="og:image"\s+content="([^"]+)"/i);
            const descMatch = html.match(/property="og:description"\s+content="([^"]+)"/i);

            const videos = [];
            const epRegex = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
            let epMatch;
            while ((epMatch = epRegex.exec(html)) !== null) {
                const href = epMatch[1];
                const label = epMatch[2].replace(/<[^>]*>?/gm, "").trim();
                if (/tap-\d+/i.test(href) || /^Tập\s*\d+/i.test(label)) {
                    const numMatch = href.match(/tap-(\d+)/i) || label.match(/(\d+)/);
                    const epNum = numMatch ? parseInt(numMatch[1], 10) : videos.length + 1;
                    const epRelPath = href.replace(YANHH3D_DOMAIN, "").replace(/^\/|\/$/g, "");

                    if (!videos.some(v => v.episode === epNum)) {
                        videos.push({
                            id: `yan:${relPath.replace(/\//g, "~")}:${epRelPath.replace(/\//g, "~")}`,
                            title: label || `Tập ${epNum}`,
                            season: 1,
                            episode: epNum
                        });
                    }
                }
            }
            videos.sort((a, b) => a.episode - b.episode);

            return res.json({
                meta: {
                    id: id,
                    type: "series",
                    name: titleMatch ? titleMatch[1].trim() : relPath.split("/").pop(),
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

async function extractYanM3u8(watchUrl) {
    const watchRes = await fetchWithTimeout(watchUrl, { headers: YAN_HEADERS });
    const watchHtml = await watchRes.text();

    const m3u8Match = watchHtml.match(/(https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)/);
    if (m3u8Match) {
        return [{
            name: "YanHH3D",
            title: "YanHH3D [4K/HLS]",
            url: m3u8Match[1].replace(/\\/g, ""),
            behaviorHints: { notWebReady: true, proxyHeaders: { request: YAN_HEADERS } }
        }];
    }

    const iframeMatch = watchHtml.match(/<iframe[^>]+src="([^"]+)"/i);
    if (iframeMatch) {
        const iframeUrl = iframeMatch[1].startsWith("//") ? `https:${iframeMatch[1]}` : iframeMatch[1];
        const iframeRes = await fetchWithTimeout(iframeUrl, { headers: { ...YAN_HEADERS, Referer: watchUrl } });
        const iframeHtml = await iframeRes.text();
        const subM3u8 = iframeHtml.match(/(https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*)/);
        if (subM3u8) {
            return [{
                name: "YanHH3D",
                title: "YanHH3D [Iframe HLS]",
                url: subM3u8[1].replace(/\\/g, ""),
                behaviorHints: { notWebReady: true, proxyHeaders: { request: { ...YAN_HEADERS, Referer: iframeUrl } } }
            }];
        }
    }
    return [];
}

async function searchYanHH3D(query, episode) {
    try {
        const searchRes = await fetchWithTimeout(`${YANHH3D_DOMAIN}/?s=${encodeURIComponent(query)}`, { headers: YAN_HEADERS });
        const cards = parseYanCards(await searchRes.text());
        if (cards.length === 0) return [];

        const relPath = cards[0].id.replace("yan:", "").replace(/~/g, "/");
        const filmHtml = await (await fetchWithTimeout(`${YANHH3D_DOMAIN}/${relPath}`, { headers: YAN_HEADERS })).text();
        const epRegex = new RegExp(`href="([^"]*tap-${episode}[^"]*)"`, "i");
        const epMatch = filmHtml.match(epRegex);
        if (!epMatch) return [];

        const watchUrl = epMatch[1].startsWith("http") ? epMatch[1] : `${YANHH3D_DOMAIN}${epMatch[1]}`;
        return await extractYanM3u8(watchUrl);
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
            const watchRelPath = (parts[2] || parts[1]).replace(/~/g, "/");
            const streams = await extractYanM3u8(`${YANHH3D_DOMAIN}/${watchRelPath}`);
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

// Route soi cấu trúc player và JS của yanhh3d.ee
app.get("/inspect-ep", async (req, res) => {
    try {
        const watchHtml = await (await fetchWithTimeout("https://yanhh3d.ee/tu-tien/tien-nghich/tap-169.html", { headers: YAN_HEADERS })).text();
        
        // 1. Lấy 2000 ký tự phía TRƯỚC id="servers-content" (nơi chứa khung player & các thuộc tính data-id)
        const idxServer = watchHtml.indexOf('id="servers-content"');
        const beforeServers = idxServer !== -1 ? watchHtml.slice(Math.max(0, idxServer - 2000), idxServer) : "Không thấy";

        // 2. Quét tất cả thẻ <script> nội tuyến (inline) có nhắc tới ajax, server, player, hoặc episode
        const inlineScripts = [...watchHtml.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/gi)]
            .map(m => m[1].trim())
            .filter(s => /ajax|server|episode|player|post_id/i.test(s));

        // 3. Quét tất cả file JS của litespeed tìm từ khóa "admin-ajax" hoặc "ps_-block"
        const jsUrls = [...watchHtml.matchAll(/src="(https:\/\/yanhh3d\.ee\/wp-content\/litespeed\/js\/[^"]+)"/g)].map(m => m[1]);
        const jsMatches = [];
        for (const jsUrl of jsUrls) {
            const jsText = await (await fetchWithTimeout(jsUrl, { headers: YAN_HEADERS })).text();
            const pos = jsText.indexOf("ps_-block");
            if (pos !== -1) {
                jsMatches.push(jsText.slice(Math.max(0, pos - 400), pos + 600));
            }
        }

        res.json({
            beforeServers: beforeServers.replace(/\s+/g, " ").trim(),
            inlineScripts,
            jsMatches
        });
    } catch (e) {
        res.json({ error: e.message });
    }
});

app.get("/", (req, res) => res.send("KKPhim & YanHH3D.ee Addon v1.0.6 is running!"));

const PORT = process.env.PORT || 7000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
