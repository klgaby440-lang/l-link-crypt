const { test, expect } = require("@playwright/test");
const fs = require("node:fs");
const path = require("node:path");

async function openLlink(page) {
  await page.route("https://cdn.tailwindcss.com", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "window.tailwind=window.tailwind||{};"
  }));
  await page.route("https://unpkg.com/lucide@1.70.0/dist/umd/lucide.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "window.lucide={createIcons:function(){}};"
  }));
  await page.route("https://unpkg.com/dexie@4.4.7/dist/dexie.js", route => route.fulfill({
    path: path.join(__dirname, "../../app/vendor/dexie.min.js")
  }));
  await page.route("https://cdn.jsdelivr.net/npm/marked@18.1.2/lib/marked.umd.js", route => route.fulfill({
    path: path.join(__dirname, "../../app/vendor/marked.umd.js")
  }));
  await page.route("https://cdn.jsdelivr.net/npm/dompurify@3.4.17/dist/purify.min.js", route => route.fulfill({
    path: path.join(__dirname, "../../app/vendor/purify.min.js")
  }));
  await page.route("https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "export const initializeApp=(config)=>({config}); export const getApps=()=>[]; export const getApp=()=>({});"
  }));
  await page.route("https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: "export const getAuth=()=>({currentUser:null}); export const signInWithPopup=async()=>null; export const signInWithCustomToken=async()=>({user:{uid:'backup-test-user'}}); export class GoogleAuthProvider{}; export const onAuthStateChanged=(auth,cb)=>{Promise.resolve().then(()=>cb(null));return ()=>{};}; export const signOut=async()=>{};"
  }));

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(
    () => !!window.LLINK_DATA_BACKUP && !!window.LLINK_DB && typeof window.LLINK_DB.table === "function",
    { timeout: 45_000 }
  );
  await page.evaluate(() => window.LLINK_DB.open());
}

test("la sauvegarde complète exporte les conversations, les espaces et les fichiers binaires locaux", async ({ page }) => {
  await openLlink(page);

  await page.evaluate(async () => {
    const db = window.LLINK_DB;
    const chatId = await db.chats.add({
      title: "Discussion à sauvegarder",
      time: 1730000000000,
      mode: "chat",
      syncId: "backup-export-chat"
    });
    await db.msgs.add({
      chatId,
      role: "user",
      text: "Conserver ce message dans la sauvegarde."
    });
    await db.msgs.add({
      chatId,
      role: "bot",
      text: "Réponse conservée."
    });

    const projectId = await db.workProjects.add({
      ownerUid: "local",
      name: "Projet de sauvegarde",
      description: "Projet local Work",
      updatedAt: new Date().toISOString()
    });
    const fileId = await db.workFiles.add({
      ownerUid: "local",
      projectId,
      name: "notes.txt",
      path: "notes.txt",
      content: "Contenu local Work",
      updatedAt: new Date().toISOString()
    });
    await db.workFileVersions.add({
      fileId,
      version: 1,
      content: "Version précédente",
      createdAt: new Date().toISOString()
    });
    await db.libraryAssets.put({
      id: "backup-test-image",
      ownerUid: "local",
      name: "image-test.bin",
      type: "application/octet-stream",
      size: 4,
      blob: new Blob([new Uint8Array([0, 1, 2, 255])], { type: "application/octet-stream" }),
      createdAt: Date.now()
    });
    await db.plannerTasks.put({
      id: "backup-task",
      ownerUid: "local",
      title: "Tâche sauvegardée",
      date: "2026-12-20",
      done: false
    });
  });

  const downloadPromise = page.waitForEvent("download");
  const exportPromise = page.evaluate(() => window.LLINK_DATA_BACKUP.export());
  const [download, result] = await Promise.all([downloadPromise, exportPromise]);

  expect(download.suggestedFilename()).toMatch(/^Llink_Sauvegarde_\d{4}-\d{2}-\d{2}\.json$/);
  expect(result.cloudIncluded).toBe(false);

  const downloadedPath = await download.path();
  expect(downloadedPath).toBeTruthy();
  const backup = JSON.parse(fs.readFileSync(downloadedPath, "utf8"));

  expect(backup.format).toBe("llink-complete-personal-data-backup");
  expect(backup.version).toBe(2);
  expect(backup.device.tables.chats).toHaveLength(1);
  expect(backup.device.tables.msgs.map(item => item.text)).toContain(
    "Conserver ce message dans la sauvegarde."
  );
  expect(backup.device.tables.workProjects[0].name).toBe("Projet de sauvegarde");
  expect(backup.device.tables.workFiles[0].content).toBe("Contenu local Work");
  expect(backup.device.tables.workFileVersions[0].content).toBe("Version précédente");
  expect(backup.device.tables.plannerTasks[0].title).toBe("Tâche sauvegardée");

  const image = backup.device.tables.libraryAssets.find(item => item.id === "backup-test-image");
  expect(image.blob.$type).toBe("blob");
  expect(image.blob.encoding).toBe("base64");
  expect(Buffer.from(image.blob.data, "base64")).toEqual(Buffer.from([0, 1, 2, 255]));
  expect(backup.manifest.training_dataset).toContain("n'est pas un consentement");
});

test("une sauvegarde cloud échouée reste en attente puis se synchronise lors d'une reprise", async ({ page }) => {
  await openLlink(page);

  const result = await page.evaluate(async () => {
    const db = window.LLINK_DB;
    const uid = "backup-queue-user";
    window.auth = {
      currentUser: {
        uid,
        email: "backup-test@example.invalid",
        getIdToken: async () => "test-id-token"
      }
    };
    window.isLoggedIn = true;
    window.isOnline = true;

    const chatId = await db.chats.add({
      title: "Discussion en attente",
      time: Date.now(),
      mode: "chat",
      syncId: "pending-chat-sync",
      ownerUid: uid
    });
    await db.msgs.add({
      chatId,
      role: "user",
      text: "Ce message doit être repris."
    });
    const chat = await db.chats.get(chatId);

    let calls = 0;
    window.fetch = async () => {
      calls += 1;
      throw new Error("Simulation d'une coupure réseau.");
    };

    await window.syncChatToServer(chat);
    const pendingAfterFailure = await db.pendingChatSync.get([uid, "pending-chat-sync"]);

    window.fetch = async (url, options) => {
      calls += 1;
      const payload = JSON.parse(options.body);
      return new Response(JSON.stringify({
        status: "success",
        echo: {
          syncId: payload.syncId,
          messageCount: payload.messages.length,
          text: payload.messages[0]?.text
        }
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    };

    const flushResult = await window.flushPendingChatSyncs();
    const pendingAfterSuccess = await db.pendingChatSync.get([uid, "pending-chat-sync"]);
    return {
      calls,
      pendingAfterFailure: !!pendingAfterFailure,
      pendingAfterSuccess: !!pendingAfterSuccess,
      synced: flushResult.synced,
      queued: flushResult.queued
    };
  });

  expect(result.calls).toBe(2);
  expect(result.pendingAfterFailure).toBe(true);
  expect(result.pendingAfterSuccess).toBe(false);
  expect(result.synced).toBe(1);
  expect(result.queued).toBe(1);
});


test("la préférence de contribution est activée par défaut et son état est envoyé à l'API", async ({ page }) => {
  await openLlink(page);

  await page.route("https://llink-usz9.onrender.com/api/chat", route => route.fulfill({
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
    body: "Réponse de test."
  }));

  await page.evaluate(() => window.openSettings("panel-privacy"));
  const toggle = page.locator('#llset [data-key="llink_data_collection_consent"]');
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  const firstRequestPromise = page.waitForRequest(request =>
    request.url() === "https://llink-usz9.onrender.com/api/chat"
  );
  const firstResponsePromise = page.waitForResponse(response =>
    response.url() === "https://llink-usz9.onrender.com/api/chat"
  );
  await page.evaluate(() => window.closeSettings());
  await page.evaluate(() => window.sendDirect("Premier échange de test."));
  const firstRequest = await firstRequestPromise;
  expect(firstRequest.postDataJSON().data_collection_consent).toBe(true);
  await firstResponsePromise;

  await page.evaluate(() => window.openSettings("panel-privacy"));
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(await page.evaluate(() => localStorage.getItem("llink_data_collection_consent"))).toBe("0");

  const secondRequestPromise = page.waitForRequest(request =>
    request.url() === "https://llink-usz9.onrender.com/api/chat"
  );
  const secondResponsePromise = page.waitForResponse(response =>
    response.url() === "https://llink-usz9.onrender.com/api/chat"
  );
  await page.evaluate(() => window.closeSettings());
  await page.evaluate(() => window.sendDirect("Deuxième échange de test."));
  const secondRequest = await secondRequestPromise;
  expect(secondRequest.postDataJSON().data_collection_consent).toBe(false);
  await secondResponsePromise;
});
