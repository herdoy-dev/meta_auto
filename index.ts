import OpenAI from "openai";
import { google } from "googleapis";
import serviceAccount from "./talentz-926b9-3f537bc788c3.json";

const SPREADSHEET_ID = "1RSAVO4AHtkwnEeZIRRGClnNIiB-BHzm9i9GxCc2Fv8E";

const sheetsAuth = new google.auth.JWT({
  email: serviceAccount.client_email,
  key: serviceAccount.private_key,
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});
const sheets = google.sheets({ version: "v4", auth: sheetsAuth });

const OPENAI_API_KEY = process.env.OPENAI_API_KEY!;
const FACEBOOK_TOKEN = process.env.FACEBOOK_GRAPH_API_KEY!;
const FACEBOOK_PAGE_ID = process.env.FACEBOOK_PAGE_ID!;
const PORT = Number(process.env.PORT) || 2525;
const POST_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

const openai = new OpenAI({ apiKey: OPENAI_API_KEY });

const naturePrompts = [
  "A cozy cottage nestled in a lush green meadow surrounded by wildflowers and rolling hills, golden hour lighting",
  "A beautiful wooden house beside a crystal clear lake surrounded by pine trees and mountains, morning mist",
  "A charming farmhouse in a vast green field with a winding path, blooming cherry blossom trees, and blue sky",
  "A rustic stone house on a hillside covered in green grass with a river flowing nearby, sunset glow",
  "A traditional cottage with a thatched roof in an English countryside garden full of roses and lavender",
  "A modern cabin in a dense forest clearing with sunlight filtering through tall trees and a small stream",
  "A small house with a red roof surrounded by sunflower fields under a bright blue sky with fluffy clouds",
  "A peaceful village home surrounded by rice terraces and tropical greenery with misty mountains behind",
  "A log cabin by a waterfall in an autumn forest with vibrant red, orange, and yellow leaves",
  "A white Mediterranean house overlooking green vineyards and olive groves with the sea in the distance",
  "A fairy-tale cottage in a mossy forest with a stone pathway, ferns, and dappled sunlight",
  "A Scandinavian wooden house in a snowy landscape with northern lights in the sky and pine trees",
  "A countryside manor surrounded by rolling lavender fields in Provence under a warm sunset",
  "A bamboo house on stilts beside a calm tropical river with lush jungle vegetation all around",
  "A hobbit-style earth house built into a green hillside with a round door and flower garden",
];

const captionThemes = [
  "peaceful living in nature",
  "finding home in the countryside",
  "the beauty of simple life surrounded by nature",
  "dreaming of a house in the green fields",
  "nature is the best neighbor",
  "where the heart finds peace",
  "escaping to nature's embrace",
  "a home wrapped in greenery",
];

let postCount = 0;
let lastPostTime: string | null = null;
let isPosting = false;

async function getPageAccessToken(): Promise<string> {
  // Get page-specific access token from user token
  const res = await fetch(
    `https://graph.facebook.com/v22.0/${FACEBOOK_PAGE_ID}?fields=access_token&access_token=${FACEBOOK_TOKEN}`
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

async function generateImage(size: "1792x1024" | "1024x1792"): Promise<string> {
  const prompt =
    naturePrompts[Math.floor(Math.random() * naturePrompts.length)];
  console.log(`[Image] Generating with prompt: "${prompt}"`);

  const response = await openai.images.generate({
    model: "dall-e-3",
    prompt: `Beautiful nature photography style: ${prompt}. Photorealistic, high quality, 4K, vivid colors.`,
    n: 1,
    size: size,
    quality: "hd",
    style: "natural",
  });

  const imageUrl = response.data?.[0]?.url;
  if (!imageUrl) throw new Error("No image URL returned from OpenAI");
  console.log(`[Image] Generated successfully`);
  return imageUrl;
}

async function generateCaption(): Promise<string> {
  const theme =
    captionThemes[Math.floor(Math.random() * captionThemes.length)];

  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [
      {
        role: "system",
        content:
          "You are a social media content creator for a nature-themed Facebook page. Write engaging, warm, and inspiring captions.",
      },
      {
        role: "user",
        content: `Write a short Facebook post caption (2-3 sentences max) about "${theme}". Then add 8-12 relevant hashtags on a new line. Hashtags should include #nature #home #greenery #peaceful and other related ones. Do not use any emojis. Just plain text and hashtags.`,
      },
    ],
    max_tokens: 300,
  });

  const caption = response.choices[0]?.message?.content?.trim();
  if (!caption) throw new Error("No caption returned from OpenAI");
  return caption;
}

async function postToFacebook(
  pageId: string,
  pageAccessToken: string,
  imageUrl: string,
  caption: string
): Promise<any> {
  // Download image first then upload as multipart form data
  console.log(`[Upload] Downloading generated image...`);
  const imageRes = await fetch(imageUrl);
  const imageBlob = await imageRes.blob();

  const formData = new FormData();
  formData.append("source", new File([imageBlob], "nature.png", { type: "image/png" }));
  formData.append("message", caption);
  formData.append("access_token", pageAccessToken);

  const res = await fetch(
    `https://graph.facebook.com/v22.0/${pageId}/photos`,
    {
      method: "POST",
      body: formData,
    }
  );
  const data = (await res.json()) as any;
  if (data.error) {
    throw new Error(`Facebook post error: ${data.error.message}`);
  }
  return data;
}

async function saveToSheet(postId: string, caption: string, imageUrl: string) {
  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: "Sheet1!A:D",
    valueInputOption: "USER_ENTERED",
    requestBody: {
      values: [[postId, caption, imageUrl, new Date().toISOString()]],
    },
  });
  console.log(`[Sheet] Post saved to Google Sheet`);
}

async function createAndPublishPost() {
  if (isPosting) {
    console.log("[Skip] Already posting, skipping this cycle");
    return;
  }
  isPosting = true;

  try {
    console.log(`\n${"=".repeat(50)}`);
    console.log(`[Post #${postCount + 1}] Starting at ${new Date().toLocaleString()}`);

    const pageAccessToken = await getPageAccessToken();
    console.log(`[Page] ID: ${FACEBOOK_PAGE_ID}`);

    const imageSize = postCount % 2 === 0 ? "1792x1024" : "1024x1792";
    const [imageUrl, caption] = await Promise.all([
      generateImage(imageSize),
      generateCaption(),
    ]);

    console.log(`[Caption] ${caption.substring(0, 100)}...`);

    const result = await postToFacebook(FACEBOOK_PAGE_ID, pageAccessToken, imageUrl, caption);
    postCount++;
    lastPostTime = new Date().toISOString();

    const postId = result.post_id || result.id;
    console.log(`[Success] Post published! Post ID: ${postId}`);
    console.log(`[Stats] Total posts: ${postCount}`);

    await saveToSheet(postId, caption, imageUrl);

    console.log(`[Next] Next post in 20 minutes`);
    console.log(`${"=".repeat(50)}\n`);
  } catch (error: any) {
    console.error(`[Error] Failed to create post: ${error.message}`);
  } finally {
    isPosting = false;
  }
}

// Start the auto-posting loop
console.log("Starting Facebook Auto Poster...");
console.log(`Posting every ${POST_INTERVAL_MS / 60000} minutes`);

// Post immediately on start, then every 20 minutes
createAndPublishPost();
setInterval(createAndPublishPost, POST_INTERVAL_MS);

// HTTP server for status monitoring
Bun.serve({
  port: PORT,
  routes: {
    "/": new Response(
      JSON.stringify({ status: "Facebook Auto Poster is running" }),
      { headers: { "Content-Type": "application/json" } }
    ),
    "/status": {
      GET: () => {
        return Response.json({
          status: "running",
          totalPosts: postCount,
          lastPostTime,
          nextPostIn: `${Math.round(POST_INTERVAL_MS / 60000)} minutes`,
          isCurrentlyPosting: isPosting,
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
