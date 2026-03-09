const GEMINI_API_KEY = process.env.GEMINI_API_KEY!;
const FACEBOOK_TOKEN = process.env.FACEBOOK_GRAPH_API!;
const FACEBOOK_PAGE_ID = process.env.FACEBOOK_PAGE_ID!;
const PORT = Number(process.env.PORT) || 8000;
const POST_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

const GEMINI_TEXT_MODEL = "gemini-2.0-flash";
const GEMINI_IMAGE_MODEL = "gemini-2.0-flash-exp-image-generation";

// Farmhouse scene themes to cycle through for variety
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

async function geminiGenerateText(systemPrompt: string, userPrompt: string, maxTokens: number = 500): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TEXT_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      }),
    },
  );
  const data = (await res.json()) as any;
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!text) throw new Error(`No content returned from Gemini: ${JSON.stringify(data)}`);
  return text;
}

async function geminiGenerateImage(prompt: string): Promise<Buffer> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_IMAGE_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ["IMAGE", "TEXT"],
        },
      }),
    },
  );
  const data = (await res.json()) as any;
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!parts) throw new Error(`No image returned from Gemini: ${JSON.stringify(data)}`);
  const imagePart = parts.find((p: any) => p.inlineData?.mimeType?.startsWith("image/"));
  if (!imagePart) throw new Error(`No image part in Gemini response`);
  return Buffer.from(imagePart.inlineData.data, "base64");
}

let postCount = 0;
let lastPostTime: string | null = null;
let isPosting = false;

function pickTheme(): string {
  const theme = FARMHOUSE_THEMES[themeIndex % FARMHOUSE_THEMES.length]!;
  themeIndex++;
  return theme;
}

async function generateFarmhouseImage(theme: string): Promise<Buffer> {
  console.log(`[Image] Generating farmhouse scene...`);

  const imageBuffer = await geminiGenerateImage(
    `${theme}. Ultra realistic photography, high resolution, eye-relaxing green nature tones, no text, no words, no letters, no watermarks, no people. Professional landscape photography, sharp details, vibrant natural colors, 4K quality.`,
  );

  console.log(`[Image] Farmhouse image generated (${(imageBuffer.length / 1024).toFixed(0)} KB)`);
  return imageBuffer;
}

async function generateFarmhouseCaption(theme: string): Promise<string> {
  console.log(`[AI] Generating farmhouse caption...`);

  const text = await geminiGenerateText(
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

    const theme = pickTheme();
    console.log(`[Theme] ${theme.substring(0, 80)}...`);

    // Generate image, caption, and get page token in parallel
    const [imageBuffer, caption, pageAccessToken] = await Promise.all([
      generateFarmhouseImage(theme),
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
