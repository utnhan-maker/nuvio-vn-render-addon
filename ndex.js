const express = require("express");
const cors = require("cors");

const app = express();
app.use(cors());

const KKPHIM_API = "https://phimapi.com";
const YANHH3D_DOMAIN = "https://yanhh3d.ee"; // Đổi domain tại đây nếu web bị chặn

// 1. Khai báo Manifest cho Nuvio
app.get("/manifest.json", (req, res) => {
    res.json({
        id: "org.nuvio.vn.combined",
        version: "1.0.0",
        name: "Phim Việt & HH3D (Render)",
        description: "Nguồn phát tổng hợp KKPhim và YanHH3D",
        resources: ["stream"],
        types: ["movie", "series"],
        idPrefixes: ["tt", "tmdb"],
        catalogs: []
    });
});

// 2. Hàm lấy link từ KKPhim
async function getKKPhimStreams(query, type, episode) {
    try {
        const searchRes = await fetch(`${KKPHIM_API}/v1/api/tim-kiem?keyword=${encodeURIComponent(query)}&limit=3`);
        const searchJson = await searchRes.json();
        const items = searchJson?.data?.items || [];
        if (items.length === 0) return [];

        const detailRes = await fetch(`${KKPHIM_API}/phim/${items[0].slug}`);
        const detailJson = await detailRes.json();
        const episodes = detailJson?.episodes || [];
        const results = [];

        episodes.forEach(server => {
            const found = (server.server_data || []).find(ep => {
                if (type === "movie") return true;
                const epNum = ep.name.replace(/\D/g, "");
                return epNum === String(episode) || ep.slug.includes(`tap-${episode}`);
            });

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

// 3. Hàm lấy link từ YanHH3D
async function getYanHH3DStreams(query, episode) {
    try {
        const headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": `${YANHH3D_DOMAIN}/`
        };

        const searchRes = await fetch(`${YANHH3D_DOMAIN}/tim-kiem?keyword=${encodeURIComponent(query)}`, { headers });
        const searchHtml = await searchRes.text();
        const filmMatch = searchHtml.match(/href="(https?:\/\/[^"]+\/phim\/[^"]+)"/);
        if (!filmMatch) return [];

        const filmRes = await fetch(filmMatch[1], { headers });
        const filmHtml = await filmRes.text();
        const epRegex = new RegExp(`href="([^"]+tap-${episode || 1}[^"]*)"`, "i");
        const epMatch = filmHtml.match(epRegex);
        if (!epMatch) return [];

        const watchUrl = epMatch[1].startsWith("http") ? epMatch[1] : `${YANHH3D_DOMAIN}${epMatch[1]}`;
        const watchRes = await fetch(watchUrl, { headers });
        const watchHtml = await watchRes.text();
        const m3u8Match = watchHtml.match(/(https?:\/\/[^"'\s]+\.m3u8[^"'\s]*)/);
        if (!m3u8Match) return [];

        return [{
            name: "YanHH3D",
            title: `Tập ${episode || 1} - Hoạt Hình 3D [HLS]`,
            url: m3u8Match[1],
            behaviorHints: {
                notWebReady: true,
                proxyHeaders: { request: headers }
            }
        }];
    } catch (e) {
        return [];
    }
}

// 4. Endpoint trả về luồng phát cho Nuvio
app.get("/stream/:type/:id.json", async (req, res) => {
    const { type, id } = req.params;
    const parts = id.split(":");
    const rawId = parts[0];
    const episode = parts[2] || 1;

    try {
        // Dịch IMDb/TMDB ID sang tên phim thông qua API Cinemeta công khai
        const metaType = type === "series" ? "series" : "movie";
        const metaRes = await fetch(`https://v3-cinemeta.strem.io/meta/${metaType}/${rawId}.json`);
        const metaJson = await metaRes.json();
        const title = metaJson?.meta?.name;

        if (!title) return res.json({ streams: [] });

        // Chạy song song cả 2 nguồn
        const [kkStreams, yanStreams] = await Promise.all([
            getKKPhimStreams(title, type, episode),
            getYanHH3DStreams(title, episode)
        ]);

        res.json({ streams: [...kkStreams, ...yanStreams] });
    } catch (e) {
        res.json({ streams: [] });
    }
});

// Route kiểm tra trạng thái server (dùng để ping chống ngủ)
app.get("/", (req, res) => res.send("Nuvio VN Addon is running!"));

const PORT = process.env.PORT || 7000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
