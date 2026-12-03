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

async function fetchWithTimeout(url, options = {}, timeout = 6000) {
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
        id: "org.nuvio.vn.kkphim.yanhh3d.v8",
        version: "1.0.8",
        name: "Phim Việt & YanHH3D 4K",
        description: "Nguồn phát tổng hợp KKPhim và YanHH3D.ee (Vietsub & Thuyết Minh 4K)",
        resources: ["catalog", "meta", "stream"],
        types: ["movie", "series"],
        idPrefixes: ["kk:", "yan:", "tt", "tmdb"],
        catalogs: [
            {
                type: "series",
                id: "yan-hh3d",
                name: "YanHH3D - Hoạt Hình 3D 4K",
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

// --- HÀM LẤY LUỒNG PHÁT (STREAM) ---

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

// Bóc tách link phát từ trang embed (streamfree.vip hoặc tương đương)
async function resolveEmbedToStream(embedUrl, watchUrl, serverLabel, chapterSt) {
    const fullEmbedUrl = embedUrl.startsWith("//") ? `https:${embedUrl}` : embedUrl;
    const embedRes = await fetchWithTimeout(fullEmbedUrl, {
        headers: { ...YAN_HEADERS, "Referer": watchUrl }
    });
    const embedHtml = await embedRes.text();
    const embedOrigin = new URL(fullEmbedUrl).origin;

    // Tìm link .m3u8 hoặc .mp4 (kể cả dạng escape \/ trong chuỗi JSON/JS)
    const cleanHtml = embedHtml.replace(/\\\//g, "/");
    const mediaMatch = cleanHtml.match(/(https?:\/\/[^"'\s]+\.(?:m3u8|mp4)[^"'\s]*)/i);

    if (mediaMatch) {
        return {
            name: "YanHH3D",
            title: `${serverLabel} (${chapterSt.toUpperCase()})`,
            url: mediaMatch[1],
            behaviorHints: {
                notWebReady: true,
                proxyHeaders: {
                    request: {
                        "Referer": `${embedOrigin}/`,
                        "Origin": embedOrigin,
                        "User-Agent": YAN_HEADERS["User-Agent"]
                    }
                }
            }
        };
    }
    return null;
}

// Giải mã player của YanHH3D qua API /player/player.php
async function extractYanStreams(watchUrl) {
    try {
        const watchRes = await fetchWithTimeout(watchUrl, { headers: YAN_HEADERS });
        const watchHtml = await watchRes.text();

        // 1. Lấy post_id từ thẻ tập bất kỳ trong danh sách
        const postId = watchHtml.match(/data-post-id="(\d+)"/i)?.[1];
        // Lấy chapter_st từ URL hiện tại (vd: .../tap-1.html -> tap-1)
        const chapterSt = watchUrl.match(/\/(tap-[^\/\.]+)/i)?.[1] || "tap-1";

        if (!postId) return [];

        // 2. Lấy danh sách các nút server thực tế trên trang
        const serverBtns = [...watchHtml.matchAll(/<[^>]+class="[^"]*btn3dsv[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/gi)];
        const serversToFetch = serverBtns.length > 0
            ? serverBtns.map(m => ({
                type: m[0].match(/data-type="([^"]+)"/i)?.[1] || "tiktik",
                label: m[1].replace(/<[^>]*>?/gm, "").trim() || "Server"
            }))
            : [
                { type: "vip4ktm", label: "Thuyết minh 4K" },
                { type: "vip4k", label: "Vietsub 4K" },
                { type: "tiktm", label: "Thuyết minh 1080" },
                { type: "tiktik", label: "Vietsub 1080" }
            ];

        const streams = [];
        const ajaxHeaders = {
            ...YAN_HEADERS,
            "Referer": watchUrl,
            "X-Requested-With": "XMLHttpRequest"
        };

        // 3. Gọi song song tới /player/player.php cho từng server
        await Promise.all(serversToFetch.map(async (srv) => {
            try {
                const playerApiUrl = `${YANHH3D_DOMAIN}/player/player.php?action=dox_ajax_player&post_id=${postId}&chapter_st=${encodeURIComponent(chapterSt)}&type=${encodeURIComponent(srv.type)}&sv=1`;
                const apiRes = await fetchWithTimeout(playerApiUrl, { headers: ajaxHeaders });
                const playerHtml = await apiRes.text();

                // Trường hợp A: Trả về link trực tiếp
                const directMatch = playerHtml.replace(/\\\//g, "/").match(/(https?:\/\/[^"'\s]+\.(?:m3u8|mp4)[^"'\s]*)/i);
                if (directMatch) {
                    streams.push({
                        name: "YanHH3D",
                        title: `${srv.label} (${chapterSt.toUpperCase()})`,
                        url: directMatch[1],
                        behaviorHints: { notWebReady: true, proxyHeaders: { request: { "Referer": `${YANHH3D_DOMAIN}/`, "User-Agent": YAN_HEADERS["User-Agent"] } } }
                    });
                    return;
                }

                // Trường hợp B: Trả về thẻ <iframe> (như streamfree.vip)
                const iframeSrc = playerHtml.match(/<iframe[^>]+src="([^"]+)"/i)?.[1];
                if (iframeSrc && iframeSrc !== "about:blank") {
                    const resolved = await resolveEmbedToStream(iframeSrc, watchUrl, srv.label, chapterSt);
                    if (resolved) streams.push(resolved);
                }
            } catch (err) {
                // Bỏ qua server lỗi
            }
        }));

        return streams;
    } catch (e) {
        return [];
    }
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
        return await extractYanStreams(watchUrl);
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
            const streams = await extractYanStreams(`${YANHH3D_DOMAIN}/${watchRelPath}`);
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

// Route dự phòng kiểm tra nội dung trang embed streamfree.vip
app.get("/debug-embed", async (req, res) => {
    try {
        const headers = { ...YAN_HEADERS, "Referer": "https://streamfree.vip/embed/vt/LA9Wufv6" };
        const [jsApp, js605] = await Promise.all([
            (await fetchWithTimeout("https://streamfree.vip/public/static/app.15de130c.js", { headers })).text(),
            (await fetchWithTimeout("https://streamfree.vip/public/static/605.a97ada5f.js", { headers })).text()
        ]);

        // Tìm tất cả các đường dẫn API (dạng "/api/...", "/embed/...", "/player/...", "/stream/...") trong app.js
        const apiPaths = [...new Set([...jsApp.matchAll(/["'`](\/(?:api|embed|player|stream|v1|v2|hls|m3u8|video)[^"'`\s]*)["'`]/gi)].map(m => m[1]))];

        // Tìm đoạn code xung quanh chữ "dataset" hoặc "getAttribute" hoặc "uip" (thuộc tính data-uip của #hrm-player)
        const idxUip = jsApp.indexOf("uip");
        const idxChecksum = jsApp.indexOf("checksum");

        res.json({
            js605Length: js605.length,
            js605Preview: js605.slice(0, 800),
            apiPathsFound: apiPaths.slice(0, 30),
            uipContext: idxUip !== -1 ? jsApp.slice(Math.max(0, idxUip - 400), idxUip + 800) : "Không thấy uip",
            checksumContext: idxChecksum !== -1 ? jsApp.slice(Math.max(0, idxChecksum - 400), idxChecksum + 800) : "Không thấy checksum"
        });
    } catch (e) {
        res.json({ error: e.message });
    }
});

app.get("/", (req, res) => res.send("KKPhim & YanHH3D.ee Addon v1.0.8 is running!"));

const PORT = process.env.PORT || 7000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
