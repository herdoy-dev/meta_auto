const PEXELS_API_KEY = process.env.PIXELS_API_KEY!;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY!;
const FACEBOOK_TOKEN = process.env.FACEBOOK_GRAPH_API!;
const FACEBOOK_PAGE_ID = process.env.FACEBOOK_PAGE_ID!;
const PORT = Number(process.env.PORT) || 8000;
const POST_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

// Farmhouse search queries to cycle through for variety
const FARMHOUSE_QUERIES = [
  "rustic farmhouse vegetable garden",
  "farmhouse kitchen garden sunlight",
  "stone cottage garden vegetables",
  "red barn organic garden",
  "farmhouse permaculture garden greenhouse",
  "country farmhouse vegetable patch sunset",
  "vintage farmhouse cottage garden",
  "mediterranean farmhouse terraced garden",
  "scandinavian farmhouse raised garden beds",
  "traditional farmhouse backyard garden",
  "hillside farmhouse terraced vegetables",
  "quaint farmhouse potager garden",
];

// Farmhouse scene themes for caption generation
const FARMHOUSE_THEMES = [
  "A beautiful rustic farmhouse with a lush green vegetable garden in the front yard, rows of tomatoes, lettuce, carrots, and herbs, surrounded by rolling green hills, golden morning sunlight, peaceful countryside",
  "A charming white farmhouse with a wraparound porch overlooking a vibrant kitchen garden full of fresh vegetables, sunflowers along the fence, green meadows in the background, soft warm light",
  "A cozy stone cottage farmhouse with an abundant vegetable garden, raised garden beds with cucumbers, peppers, and squash, blooming wildflowers, lush green trees, misty morning atmosphere",
  "A picturesque red barn farmhouse with a thriving organic vegetable garden, pumpkins, corn, and bean poles, a wooden fence covered in climbing roses, deep green countryside, golden hour lighting",
  "A dreamy farmhouse surrounded by a beautiful permaculture garden with vegetables and herbs, a small greenhouse, fruit trees in blossom, rolling green pastures, butterflies, serene blue sky",
  "An idyllic country farmhouse with a sprawling vegetable patch, rows of cabbage, potatoes, and onions, a stone pathway through a flower garden, ancient oak trees, peaceful sunset glow",
  "A vintage wooden farmhouse with a cottage-style vegetable garden, wicker baskets of freshly picked vegetables, lavender borders, green hills stretching to the horizon, soft diffused morning light",
  "A Mediterranean-style farmhouse with a terraced vegetable garden growing eggplants, zucchini, and basil, olive trees, climbing grapevines on a pergola, lush green landscape, warm golden light",
  "A Scandinavian farmhouse with a neat vegetable garden in raised wooden beds, dill, beetroot, and peas growing, wildflower meadow around, birch trees, soft pastel sky, calm and peaceful",
  "A traditional farmhouse with a backyard vegetable garden bursting with ripe tomatoes, green beans, and fresh herbs, a small pond nearby, weeping willows, dappled sunlight through trees",
  "A hillside farmhouse overlooking terraced vegetable gardens with leafy greens and root vegetables, morning fog in the valley, emerald green rolling hills, birds in flight, tranquil atmosphere",
  "A quaint farmhouse with a potager garden arranged in geometric patterns, mixed vegetables and flowers, a cobblestone path, ivy-covered walls, ancient fruit trees, soft ethereal morning light",
];

let themeIndex = 0;

async function openaiGenerateText(systemPrompt: string, userPrompt: string, maxTokens: number = 500): Promise<string> {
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

async function pexelsSearchImage(query: string): Promise<Buffer> {
  const res = await fetch(
    `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=15&orientation=landscape`,
    {
      headers: { Authorization: PEXELS_API_KEY },
    },
  );
  const data = (await res.json()) as any;
  if (!data.photos || data.photos.length === 0) {
    throw new Error(`No photos found on Pexels for: ${query}`);
  }

  // Pick a random photo from results for variety
  const photo = data.photos[Math.floor(Math.random() * data.photos.length)];
  const imageUrl = photo.src.large2x || photo.src.large || photo.src.original;
  console.log(`[Image] Downloading from Pexels: ${photo.photographer} - ${imageUrl.substring(0, 80)}...`);

  const imageRes = await fetch(imageUrl);
  if (!imageRes.ok) throw new Error(`Failed to download image: ${imageRes.status}`);
  const arrayBuffer = await imageRes.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

let postCount = 0;
let lastPostTime: string | null = null;
let isPosting = false;

function pickTheme(): { query: string; theme: string } {
  const idx = themeIndex % FARMHOUSE_THEMES.length;
  const theme = FARMHOUSE_THEMES[idx]!;
  const query = FARMHOUSE_QUERIES[idx]!;
  themeIndex++;
  return { query, theme };
}

async function fetchFarmhouseImage(query: string): Promise<Buffer> {
  console.log(`[Image] Searching Pexels for: ${query}`);
  const imageBuffer = await pexelsSearchImage(query);
  console.log(`[Image] Farmhouse image fetched (${(imageBuffer.length / 1024).toFixed(0)} KB)`);
  return imageBuffer;
}

async function generateFarmhouseCaption(theme: string): Promise<string> {
  console.log(`[AI] Generating farmhouse caption with OpenAI...`);

  const text = await openaiGenerateText(
    "You are a peaceful countryside living and gardening Facebook page content creator. You write calming, inspiring posts about farmhouse life, vegetable gardening, and connecting with nature.",
    `Write an engaging Facebook post inspired by this farmhouse scene:

"${theme}"

Rules:
- Write 3-5 sentences about the beauty of farmhouse living, growing your own vegetables, and the peace of nature
- Make it calming, warm, and inspiring
- Talk about specific vegetables or garden elements mentioned in the scene
- Add 5-8 relevant hashtags at the end on a new line (like #FarmhouseLife #VegetableGarden #GreenLiving #CountrysideLiving #GardenInspiration #OrganicGardening #NaturePeace #FarmToTable)
- Do NOT use any emojis
- Do NOT include any URLs
- Write in a warm, peaceful, and inviting tone
- Start with a calming or inspiring opening line`,
    500,
  );
  return text;
}

async function getPageAccessToken(): Promise<string> {
  const res = await fetch(
    `https://graph.facebook.com/v22.0/${FACEBOOK_PAGE_ID}?fields=access_token&access_token=${FACEBOOK_TOKEN}`,
  );
  const data = (await res.json()) as any;

  if (data.error) {
    console.warn(`[Page] Could not get page token: ${data.error.message}`);
    console.log(`[Page] Using provided token directly`);
    return FACEBOOK_TOKEN;
  }

  if (data.access_token) {
    console.log(`[Page] Got page-specific access token`);
    return data.access_token;
  }

  return FACEBOOK_TOKEN;
}

async function postToFacebook(
  pageId: string,
  pageAccessToken: string,
  imageBuffer: Buffer,
  caption: string,
): Promise<any> {
  console.log(`[Upload] Uploading image to Facebook...`);
  const formData = new FormData();
  formData.append(
    "source",
    new File([imageBuffer], "farmhouse.jpg", { type: "image/jpeg" }),
  );
  formData.append("message", caption);
  formData.append("access_token", pageAccessToken);

  const res = await fetch(`https://graph.facebook.com/v22.0/${pageId}/photos`, {
    method: "POST",
    body: formData,
  });
  const data = (await res.json()) as any;
  if (data.error) {
    throw new Error(`Facebook post error: ${data.error.message}`);
  }
  return data;
}

async function createAndPublishPost() {
  if (isPosting) {
    console.log("[Skip] Already posting, skipping this cycle");
    return;
  }
  isPosting = true;

  try {
    console.log(`\n${"=".repeat(50)}`);
    console.log(
      `[Post #${postCount + 1}] Starting at ${new Date().toLocaleString()}`,
    );

    const { query, theme } = pickTheme();
    console.log(`[Theme] ${theme.substring(0, 80)}...`);

    // Fetch image, generate caption, and get page token in parallel
    const [imageBuffer, caption, pageAccessToken] = await Promise.all([
      fetchFarmhouseImage(query),
      generateFarmhouseCaption(theme),
      getPageAccessToken(),
    ]);

    console.log(`[Caption] ${caption.substring(0, 100)}...`);

    const result = await postToFacebook(
      FACEBOOK_PAGE_ID,
      pageAccessToken,
      imageBuffer,
      caption,
    );
    postCount++;
    lastPostTime = new Date().toISOString();

    const postId = result.post_id || result.id;
    console.log(`[Success] Post published! Post ID: ${postId}`);
    console.log(`[Stats] Total posts: ${postCount}`);

    console.log(`[Next] Next post in 30 minutes`);
    console.log(`${"=".repeat(50)}\n`);
  } catch (error: any) {
    console.error(`[Error] Failed to create post: ${error.message}`);
  } finally {
    isPosting = false;
  }
}

// Start the auto-posting loop
console.log("Starting Farmhouse & Garden Auto Poster...");
console.log(`Posting every ${POST_INTERVAL_MS / 60000} minutes`);

// Post immediately on start, then every 30 minutes
createAndPublishPost();
setInterval(createAndPublishPost, POST_INTERVAL_MS);

// HTTP server for status monitoring
Bun.serve({
  port: PORT,
  routes: {
    "/": new Response(
      JSON.stringify({ status: "Farmhouse & Garden Auto Poster is running" }),
      { headers: { "Content-Type": "application/json" } },
    ),
    "/status": {
      GET: () => {
        return Response.json({
          status: "running",
          totalPosts: postCount,
          lastPostTime,
          nextPostIn: `${Math.round(POST_INTERVAL_MS / 60000)} minutes`,
          isCurrentlyPosting: isPosting,
          currentThemeIndex: themeIndex,
          totalThemes: FARMHOUSE_THEMES.length,
        });
      },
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
