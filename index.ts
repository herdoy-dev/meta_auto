import { XMLParser } from "fast-xml-parser";
import { createCanvas, loadImage, GlobalFonts, type SKRSContext2D } from "@napi-rs/canvas";

const FONT_CANDIDATES_REGULAR = [
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
];
const FONT_CANDIDATES_BOLD = [
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
];

function registerFirstAvailable(paths: string[], family: string, weight: number): boolean {
  for (const p of paths) {
    if (Bun.file(p).size > 0) {
      try {
        GlobalFonts.registerFromPath(p, family);
        console.log(`[Font] Registered ${family} (${weight}) from ${p}`);
        return true;
      } catch (err) {
        console.warn(`[Font] Failed to register ${p}: ${(err as Error).message}`);
      }
    }
  }
  return false;
}

const FONT_FAMILY = "HKSans";
registerFirstAvailable(FONT_CANDIDATES_REGULAR, FONT_FAMILY, 400);
registerFirstAvailable(FONT_CANDIDATES_BOLD, FONT_FAMILY + "Bold", 700);

const OPENAI_API_KEY = process.env.OPENAI_API_KEY!;
const FACEBOOK_TOKEN = process.env.FACEBOOK_GRAPH_API!;
const FACEBOOK_PAGE_ID = process.env.FACEBOOK_PAGE_ID!;
const PORT = Number(process.env.PORT) || 8000;
const POST_INTERVAL_MS = 20 * 60 * 1000;
const POSTED_DB_PATH = "posted-links.json";

type Category = "politics" | "sports" | "trending";

interface Feed {
  url: string;
  category: Category;
  weight: number;
}

const FEEDS: Feed[] = [
  { url: "https://moxie.foxnews.com/google-publisher/politics.xml", category: "politics", weight: 3 },
  { url: "https://feeds.bbci.co.uk/news/politics/rss.xml", category: "politics", weight: 2 },
  { url: "https://moxie.foxnews.com/google-publisher/sports.xml", category: "sports", weight: 2 },
  { url: "https://feeds.bbci.co.uk/sport/rss.xml", category: "sports", weight: 2 },
  { url: "https://moxie.foxnews.com/google-publisher/latest.xml", category: "trending", weight: 2 },
  { url: "https://feeds.bbci.co.uk/news/rss.xml", category: "trending", weight: 1 },
  { url: "http://rss.cnn.com/rss/cnn_topstories.rss", category: "trending", weight: 1 },
  { url: "http://rss.cnn.com/rss/edition_world.rss", category: "trending", weight: 1 },
];

interface NewsItem {
  title: string;
  description: string;
  link: string;
  imageUrl: string;
  category: Category;
  source: string;
  pubDate: number;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  cdataPropName: "__cdata",
  textNodeName: "#text",
  processEntities: false,
});

function textOf(node: any): string {
  if (node == null) return "";
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (node.__cdata) return String(node.__cdata);
  if (node["#text"]) return String(node["#text"]);
  return "";
}

function cleanText(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function firstUrlFromMediaNode(node: any): string {
  if (!node) return "";
  const arr = Array.isArray(node) ? node : [node];
  for (const m of arr) {
    const url = m?.["@_url"];
    if (url) return url;
  }
  return "";
}

function extractImageUrl(item: any): string {
  const thumb = firstUrlFromMediaNode(item["media:thumbnail"]);
  if (thumb) return upgradeImage(thumb);

  const content = firstUrlFromMediaNode(item["media:content"]);
  if (content) return upgradeImage(content);

  const enclosure = item.enclosure;
  if (enclosure) {
    const arr = Array.isArray(enclosure) ? enclosure : [enclosure];
    for (const e of arr) {
      const type = e["@_type"] || "";
      const url = e["@_url"] || "";
      if (url && (type.startsWith("image/") || /\.(jpe?g|png|webp)(\?|$)/i.test(url))) {
        return upgradeImage(url);
      }
    }
  }

  const desc = textOf(item.description);
  const htmlMatch = desc.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (htmlMatch?.[1]) return upgradeImage(htmlMatch[1]);

  return "";
}

function upgradeImage(url: string): string {
  return url.replace(
    /(ichef\.bbci\.co\.uk\/[^/]+\/[^/]+\/)\d+(\/)/,
    "$11024$2",
  );
}

async function fetchFeed(feed: Feed): Promise<NewsItem[]> {
  try {
    const res = await fetch(feed.url, {
      headers: { "User-Agent": "Mozilla/5.0 (HK Media Auto Poster)" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const parsed = parser.parse(xml);
    const channel = parsed?.rss?.channel;
    if (!channel) return [];
    const sourceName = cleanText(textOf(channel.title)) || new URL(feed.url).hostname;
    const items = Array.isArray(channel.item) ? channel.item : channel.item ? [channel.item] : [];

    return items
      .map((item: any): NewsItem | null => {
        const title = cleanText(textOf(item.title));
        const description = cleanText(textOf(item.description));
        const link = textOf(item.link);
        const imageUrl = extractImageUrl(item);
        const pubDate = Date.parse(textOf(item.pubDate) || "") || Date.now();
        if (!title || !link || !imageUrl) return null;
        return { title, description, link, imageUrl, category: feed.category, source: sourceName, pubDate };
      })
      .filter((x: NewsItem | null): x is NewsItem => x !== null);
  } catch (err) {
    console.warn(`[RSS] ${feed.url} failed: ${(err as Error).message}`);
    return [];
  }
}

async function fetchAllNews(): Promise<NewsItem[]> {
  const results = await Promise.all(FEEDS.map(fetchFeed));
  const all: NewsItem[] = [];
  for (let i = 0; i < results.length; i++) {
    const feed = FEEDS[i]!;
    for (const item of results[i]!) {
      for (let w = 0; w < feed.weight; w++) all.push(item);
    }
  }
  return all;
}

async function loadPostedLinks(): Promise<Set<string>> {
  try {
    const file = Bun.file(POSTED_DB_PATH);
    if (!(await file.exists())) return new Set();
    const arr = (await file.json()) as string[];
    return new Set(arr);
  } catch {
    return new Set();
  }
}

async function savePostedLinks(set: Set<string>): Promise<void> {
  const arr = [...set].slice(-500);
  await Bun.write(POSTED_DB_PATH, JSON.stringify(arr));
}

const postedLinks = new Set<string>();

function pickNewsItem(items: NewsItem[]): NewsItem | null {
  const fresh = items.filter((i) => !postedLinks.has(i.link));
  if (fresh.length === 0) return null;

  const keyPoliticians =
    /\b(trump|biden|harris|vance|obama|putin|zelensky|netanyahu|macron|starmer|xi jinping|musk)\b/i;
  const politicianMatches = fresh.filter((i) => keyPoliticians.test(i.title + " " + i.description));
  if (politicianMatches.length > 0 && Math.random() < 0.7) {
    return politicianMatches[Math.floor(Math.random() * politicianMatches.length)]!;
  }

  return fresh[Math.floor(Math.random() * fresh.length)]!;
}

async function openaiGenerateText(systemPrompt: string, userPrompt: string, maxTokens = 500): Promise<string> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      max_tokens: maxTokens,
    }),
  });
  const data = (await res.json()) as any;
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error(`No content returned from OpenAI: ${JSON.stringify(data)}`);
  return text;
}

async function generateNewsCaption(item: NewsItem): Promise<string> {
  const categoryHints: Record<Category, string> = {
    politics: "political news (U.S. politics, Trump, world leaders, elections, policy)",
    sports: "sports news (football, NFL, NBA, soccer, tennis, major tournaments)",
    trending: "viral trending news and current events",
  };

  return await openaiGenerateText(
    "You are a social media editor for HK Media, a Facebook news page covering breaking politics (especially Trump and major world politicians), sports, and viral trending stories. You write punchy, attention-grabbing posts that feel like real news-page content, not AI-generated fluff.",
    `Write a Facebook post about this ${categoryHints[item.category]} story from ${item.source}:

HEADLINE: ${item.title}
SUMMARY: ${item.description || "(no summary provided)"}

Rules:
- Open with a bold, punchy hook (question, stat, or bold statement)
- 3-5 sentences faithfully conveying the news — do NOT invent facts beyond the headline and summary
- Neutral, journalistic tone but engaging and conversational
- End with 6-9 relevant hashtags on a new line (mix broad and specific: #BreakingNews #Politics #Trump #Sports #Viral #WorldNews etc.)
- Do NOT use any emojis
- Do NOT include any URLs
- Do NOT start with "Breaking:" literally — use varied openers across posts
- Keep it under 120 words total (excluding hashtags)`,
    500,
  );
}

function wrapText(ctx: SKRSContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? current + " " + word : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1]!.replace(/[\s,.;:!?-]+$/, "") + "...";
    return kept;
  }
  return lines;
}

const CATEGORY_COLORS: Record<Category, string> = {
  politics: "#dc2626",
  sports: "#059669",
  trending: "#f59e0b",
};

const CATEGORY_LABELS: Record<Category, string> = {
  politics: "POLITICS",
  sports: "SPORTS",
  trending: "BREAKING",
};

async function createNewsThumbnail(imageBuffer: Buffer, item: NewsItem): Promise<Buffer> {
  const W = 1200;
  const H = 800;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  const img = await loadImage(imageBuffer);
  const scale = Math.max(W / img.width, H / img.height);
  const sw = W / scale;
  const sh = H / scale;
  const sx = (img.width - sw) / 2;
  const sy = (img.height - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);

  const topGrad = ctx.createLinearGradient(0, 0, 0, 160);
  topGrad.addColorStop(0, "rgba(0,0,0,0.75)");
  topGrad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, 160);

  const bottomGrad = ctx.createLinearGradient(0, H * 0.25, 0, H);
  bottomGrad.addColorStop(0, "rgba(0,0,0,0)");
  bottomGrad.addColorStop(0.55, "rgba(0,0,0,0.75)");
  bottomGrad.addColorStop(1, "rgba(0,0,0,0.95)");
  ctx.fillStyle = bottomGrad;
  ctx.fillRect(0, 0, W, H);

  const tagLabel = CATEGORY_LABELS[item.category];
  const tagColor = CATEGORY_COLORS[item.category];
  ctx.font = "800 26px HKSansBold";
  const tagTextWidth = ctx.measureText(tagLabel).width;
  const tagPadX = 22;
  const tagPadY = 14;
  const tagH = 48;
  const tagW = tagTextWidth + tagPadX * 2;
  ctx.fillStyle = tagColor;
  ctx.fillRect(50, 50, tagW, tagH);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText(tagLabel, 50 + tagPadX, 50 + tagH / 2 + 1);

  ctx.font = "900 34px HKSansBold";
  ctx.textAlign = "right";
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(0,0,0,0.8)";
  ctx.shadowBlur = 6;
  ctx.fillText("HK MEDIA", W - 50, 50 + tagH / 2 + 1);
  ctx.shadowBlur = 0;

  ctx.fillStyle = tagColor;
  ctx.fillRect(50, H - 240, 90, 6);

  const padding = 50;
  const maxTextWidth = W - padding * 2;

  let fontSize = 58;
  let lines: string[] = [];
  for (fontSize = 58; fontSize >= 38; fontSize -= 4) {
    ctx.font = `900 ${fontSize}px HKSansBold`;
    lines = wrapText(ctx, item.title, maxTextWidth, 4);
    if (lines.length <= 3 || fontSize <= 42) break;
  }
  ctx.font = `900 ${fontSize}px HKSansBold`;

  const lineHeight = Math.round(fontSize * 1.15);
  const blockHeight = lines.length * lineHeight;
  const sourceGap = 32;
  const sourceFontSize = 22;
  const totalBlockHeight = blockHeight + sourceGap + sourceFontSize;
  let textY = H - 70 - totalBlockHeight + lineHeight;

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(0,0,0,0.95)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 2;
  for (const line of lines) {
    ctx.fillText(line, padding, textY);
    textY += lineHeight;
  }
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.font = `600 ${sourceFontSize}px HKSansBold`;
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  const sourceLabel = item.source.toUpperCase();
  ctx.fillText(sourceLabel, padding, H - 50);

  ctx.font = "600 22px HKSansBold";
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  const dateLabel = new Date(item.pubDate).toUTCString().replace("GMT", "UTC").slice(5, 22);
  ctx.fillText(dateLabel, W - padding, H - 50);

  return await canvas.encode("jpeg", 92);
}

async function downloadImage(url: string): Promise<{ buffer: Buffer; contentType: string }> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (HK Media Auto Poster)" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Image download failed: ${res.status}`);
  const contentType = res.headers.get("content-type") || "image/jpeg";
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 5000) throw new Error(`Image too small (${buffer.length} bytes)`);
  return { buffer, contentType };
}

async function getPageAccessToken(): Promise<string> {
  const res = await fetch(
    `https://graph.facebook.com/v22.0/${FACEBOOK_PAGE_ID}?fields=access_token&access_token=${FACEBOOK_TOKEN}`,
  );
  const data = (await res.json()) as any;
  if (data.error) {
    console.warn(`[Page] Could not get page token: ${data.error.message}`);
    return FACEBOOK_TOKEN;
  }
  if (data.access_token) return data.access_token;
  return FACEBOOK_TOKEN;
}

async function postToFacebook(
  pageId: string,
  pageAccessToken: string,
  imageBuffer: Buffer,
  contentType: string,
  caption: string,
): Promise<any> {
  const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";

  // Step 1: Upload photo as unpublished
  const photoForm = new FormData();
  photoForm.append("source", new File([imageBuffer], `thumbnail.${ext}`, { type: contentType }));
  photoForm.append("published", "false");
  photoForm.append("access_token", pageAccessToken);

  const photoRes = await fetch(`https://graph.facebook.com/v22.0/${pageId}/photos`, {
    method: "POST",
    body: photoForm,
  });
  const photoData = (await photoRes.json()) as any;
  if (photoData.error) throw new Error(`Facebook photo upload error: ${photoData.error.message}`);

  // Step 2: Create a feed post with the uploaded photo
  const feedForm = new FormData();
  feedForm.append("message", caption);
  feedForm.append("attached_media[0]", JSON.stringify({ media_fbid: photoData.id }));
  feedForm.append("access_token", pageAccessToken);

  const feedRes = await fetch(`https://graph.facebook.com/v22.0/${pageId}/feed`, {
    method: "POST",
    body: feedForm,
  });
  const feedData = (await feedRes.json()) as any;
  if (feedData.error) throw new Error(`Facebook feed post error: ${feedData.error.message}`);
  return feedData;
}

let postCount = 0;
let lastPostTime: string | null = null;
let lastError: string | null = null;
let isPosting = false;

async function createAndPublishPost() {
  if (isPosting) {
    console.log("[Skip] Already posting, skipping this cycle");
    return;
  }
  isPosting = true;

  try {
    console.log(`\n${"=".repeat(50)}`);
    console.log(`[Post #${postCount + 1}] Starting at ${new Date().toLocaleString()}`);

    console.log(`[News] Fetching RSS feeds...`);
    const allNews = await fetchAllNews();
    console.log(`[News] Got ${allNews.length} weighted items with thumbnails`);
    if (allNews.length === 0) throw new Error("No news items fetched from any feed");

    let item: NewsItem | null = null;
    let imageResult: { buffer: Buffer; contentType: string } | null = null;
    const tried = new Set<string>();
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = pickNewsItem(allNews.filter((i) => !tried.has(i.link)));
      if (!candidate) break;
      tried.add(candidate.link);
      try {
        console.log(`[Pick] [${candidate.category}] ${candidate.title.substring(0, 90)}`);
        imageResult = await downloadImage(candidate.imageUrl);
        item = candidate;
        break;
      } catch (err) {
        console.warn(`[Image] Skipped (${(err as Error).message}): ${candidate.imageUrl}`);
      }
    }

    if (!item || !imageResult) throw new Error("Could not fetch any usable news item with image");

    console.log(`[Image] Source image fetched (${(imageResult.buffer.length / 1024).toFixed(0)} KB, ${imageResult.contentType})`);

    console.log(`[Thumb] Compositing news thumbnail...`);
    const thumbnailBuffer = await createNewsThumbnail(imageResult.buffer, item);
    console.log(`[Thumb] Rendered ${(thumbnailBuffer.length / 1024).toFixed(0)} KB JPEG`);


    const [caption, pageAccessToken] = await Promise.all([generateNewsCaption(item), getPageAccessToken()]);
    console.log(`[Caption] ${caption.substring(0, 120).replace(/\n/g, " ")}...`);

    const result = await postToFacebook(
      FACEBOOK_PAGE_ID,
      pageAccessToken,
      thumbnailBuffer,
      "image/jpeg",
      caption,
    );

    postedLinks.add(item.link);
    await savePostedLinks(postedLinks);

    postCount++;
    lastPostTime = new Date().toISOString();
    lastError = null;
    const postId = result.post_id || result.id;
    console.log(`[Success] Post published! Post ID: ${postId}`);
    console.log(`[Stats] Total posts: ${postCount}`);
    console.log(`[Next] Next post in ${POST_INTERVAL_MS / 60000} minutes`);
    console.log(`${"=".repeat(50)}\n`);
  } catch (error: any) {
    lastError = error.message;
    console.error(`[Error] Failed to create post: ${error.message}`);
  } finally {
    isPosting = false;
  }
}

console.log("Starting HK Media News Auto Poster...");
console.log(`Posting every ${POST_INTERVAL_MS / 60000} minutes`);

async function startup() {
  const loaded = await loadPostedLinks();
  for (const link of loaded) postedLinks.add(link);
  console.log(`Loaded ${postedLinks.size} previously posted links`);
  createAndPublishPost();
  setInterval(createAndPublishPost, POST_INTERVAL_MS);
}
startup();

Bun.serve({
  port: PORT,
  routes: {
    "/": new Response(
      JSON.stringify({ status: "HK Media News Auto Poster is running" }),
      { headers: { "Content-Type": "application/json" } },
    ),
    "/status": {
      GET: () =>
        Response.json({
          status: "running",
          totalPosts: postCount,
          lastPostTime,
          lastError,
          nextPostIn: `${Math.round(POST_INTERVAL_MS / 60000)} minutes`,
          isCurrentlyPosting: isPosting,
          trackedLinks: postedLinks.size,
          feeds: FEEDS.map((f) => ({ url: f.url, category: f.category, weight: f.weight })),
        }),
    },
    "/post": {
      POST: async () => {
        createAndPublishPost();
        return Response.json({ message: "Manual post triggered" });
      },
    },
  },
});

console.log(`Status server running on http://localhost:${PORT}`);
console.log(`  GET  /        - Basic status`);
console.log(`  GET  /status  - Detailed status`);
console.log(`  POST /post    - Trigger manual post`);
