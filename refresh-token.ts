// Exchange short-lived token for a long-lived user token,
// then get a never-expiring page token and update .env

const FACEBOOK_TOKEN = process.env.FACEBOOK_GRAPH_API!;
const APP_ID = process.env.FACEBOOK_APP_ID!;
const APP_SECRET = process.env.FACEBOOK_APP_SECRET!;
const PAGE_ID = process.env.FACEBOOK_PAGE_ID!;

async function refreshToken() {
  console.log("[1/3] Exchanging for long-lived user token...");

  const llRes = await fetch(
    `https://graph.facebook.com/v22.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${APP_ID}&client_secret=${APP_SECRET}&fb_exchange_token=${FACEBOOK_TOKEN}`,
  );
  const llData = (await llRes.json()) as any;

  if (llData.error) {
    console.error("Failed to get long-lived token:", llData.error.message);
    console.error("\nYour current token may already be expired.");
    console.error("Go to https://developers.facebook.com/tools/explorer/ to generate a new short-lived token,");
    console.error("update FACEBOOK_GRAPH_API in .env, then run this script again.");
    process.exit(1);
  }

  const longLivedUserToken = llData.access_token;
  const expiresIn = llData.expires_in; // seconds
  console.log(`  Got long-lived user token (expires in ${Math.round(expiresIn / 86400)} days)`);

  console.log("[2/3] Getting never-expiring page token...");

  const pageRes = await fetch(
    `https://graph.facebook.com/v22.0/${PAGE_ID}?fields=access_token&access_token=${longLivedUserToken}`,
  );
  const pageData = (await pageRes.json()) as any;

  if (pageData.error) {
    console.error("Failed to get page token:", pageData.error.message);
    console.log("\nFalling back to long-lived user token (60 days).");
    await updateEnv(longLivedUserToken);
    return;
  }

  const pageToken = pageData.access_token;

  // Verify the page token doesn't expire
  const debugRes = await fetch(
    `https://graph.facebook.com/v22.0/debug_token?input_token=${pageToken}&access_token=${APP_ID}|${APP_SECRET}`,
  );
  const debugData = (await debugRes.json()) as any;
  const expiresAt = debugData?.data?.expires_at;

  if (expiresAt === 0) {
    console.log("  Got NEVER-EXPIRING page token!");
  } else if (expiresAt) {
    console.log(`  Page token expires at: ${new Date(expiresAt * 1000).toISOString()}`);
  }

  console.log("[3/3] Updating .env file...");
  await updateEnv(pageToken);

  console.log("\nDone! Your FACEBOOK_GRAPH_API token has been updated.");
  console.log("Restart your app to use the new token.");
}

async function updateEnv(newToken: string) {
  const envFile = Bun.file(".env");
  const content = await envFile.text();
  const updated = content.replace(
    /^FACEBOOK_GRAPH_API=.+$/m,
    `FACEBOOK_GRAPH_API=${newToken}`,
  );
  await Bun.write(".env", updated);
  console.log("  .env updated successfully");
}

refreshToken();
