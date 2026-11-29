/**
 * Lorekeeper end-to-end smoke test against a running Foundry VTT v14 world.
 *
 * Not part of `make check`: it needs a licensed Foundry server with the module
 * enabled in a disposable world (it seeds and then clears demo data).
 * See tests/e2e/README.md.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const URL = process.env.FOUNDRY_URL ?? "http://localhost:30000";
const GM = process.env.LK_GM_USER ?? "Gamemaster";
const PLAYER = process.env.LK_PLAYER_USER;
const PASSWORD = process.env.LK_PASSWORD ?? "";
const CODEX = "#lorekeeper-codex";

const results = [];
/** Returned by a step whose precondition is missing in this world; reported, not counted as a pass. */
const skip = reason => ({ skipped: reason });
async function step(name, fn) {
  try {
    const detail = await fn();
    if (detail?.skipped) {
      results.push("skip");
      console.log(`SKIP ${name}: ${detail.skipped}`);
      return;
    }
    results.push("pass");
    console.log(`ok   ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
  } catch (err) {
    results.push("fail");
    console.log(`FAIL ${name}: ${err.message.split("\n")[0]}`);
  }
}

async function login(browser, userName) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`${URL}/join`);
  await page.selectOption("#join-username", { label: userName });
  if (PASSWORD) await page.fill("input[name=password]", PASSWORD);
  await page.click("button[name=join]");
  await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 60_000 });
  return { page, errors };
}

const blockSelector = id => `${CODEX} article.lk-block[data-block-id='${id}']`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
try {
  const gm = await login(browser, GM);
  const { page } = gm;

  await step("module is active with block sheet and keybindings", () => page.evaluate(() => {
    if (!game.modules.get("lorekeeper")?.active) throw new Error("lorekeeper is not active in this world");
    if (!CONFIG.JournalEntryPage.sheetClasses["lorekeeper.block"]?.["lorekeeper.LorekeeperBlockPageSheet"]) {
      throw new Error("block page sheet not registered");
    }
    return [...game.keybindings.actions.keys()].filter(k => k.startsWith("lorekeeper"));
  }).then(keys => assert.deepEqual(keys.sort(), ["lorekeeper.closeCodex", "lorekeeper.toggleCodex"])));

  await step("the default toggle shortcut is free in core and opens and closes the codex", async () => {
    const clash = await page.evaluate(() => {
      const [binding] = game.keybindings.get("lorekeeper", "toggleCodex");
      const same = b => b.key === binding.key && [...(b.modifiers ?? [])].sort().join() === [...(binding.modifiers ?? [])].sort().join();
      return [...game.keybindings.actions].filter(([action, cfg]) => action.startsWith("core.")
        && [...(cfg.editable ?? []), ...(cfg.uneditable ?? [])].some(same)).map(([action]) => action);
    });
    assert.deepEqual(clash, []);
    // Windows that other modules open after login (e.g. a search palette) would take the keys,
    // so wait until none has been open for a second.
    for (let quiet = 0, tries = 0; quiet < 2 && tries < 20; tries++) {
      const closed = await page.evaluate(async () => {
        let count = 0;
        for (const app of foundry.applications.instances.values()) {
          if (app.rendered && app.hasFrame) { await app.close({ animate: false }); count++; }
        }
        document.activeElement?.blur();
        return count;
      });
      quiet = closed ? 0 : quiet + 1;
      await page.waitForTimeout(500);
    }
    await page.keyboard.press("Shift+KeyL");
    await page.waitForSelector(CODEX, { timeout: 5000 });
    await page.keyboard.press("Shift+KeyL");
    await page.waitForSelector(CODEX, { state: "detached", timeout: 5000 });
  });

  await step("seed demo data", () => page.evaluate(async () => {
    const api = game.modules.get("lorekeeper").api;
    await api.clearDemoData();
    return api.seedDemoData();
  }));

  await step("codex renders a themed index", async () => {
    await page.evaluate(() => game.modules.get("lorekeeper").api.open());
    await page.waitForSelector(`${CODEX} .lk-index-select`);
    assert.equal(await page.$eval(CODEX, el => el.dataset.theme), "clay-ember");
  });

  await step("keyboard focus survives entry selection", async () => {
    const second = page.locator(`${CODEX} .lk-index-select`).nth(1);
    const id = await second.getAttribute("id");
    await second.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(sel => document.querySelector(sel)?.getAttribute("aria-current") === "true", `#${id}`);
    assert.equal(await page.evaluate(() => document.activeElement?.id), id);
  });

  await step("keyboard focus survives cycling a quest objective", async () => {
    const quest = await page.evaluate(() => game.journal.find(j => j.flags.lorekeeper?.demo
      && j.flags.lorekeeper.tabData?.objectives?.length)?.id);
    await page.evaluate(id => game.modules.get("lorekeeper").api.openEntry("quests", id), quest);
    const button = page.locator(`${CODEX} [data-action='cycleObjective']`).first();
    const itemId = await button.getAttribute("data-item-id");
    const label = await button.getAttribute("aria-label");
    const selector = `${CODEX} [data-action='cycleObjective'][data-item-id='${itemId}']`;
    await button.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(([sel, before]) => document.querySelector(sel)?.getAttribute("aria-label") !== before,
      [selector, label], { timeout: 5000 });
    await page.waitForTimeout(300);
    const focused = await page.evaluate(() => ({ ...document.activeElement?.dataset }));
    assert.deepEqual({ action: focused.action, itemId: focused.itemId }, { action: "cycleObjective", itemId });
    await page.keyboard.press("Enter");
    await page.waitForFunction(([sel, before]) => document.querySelector(sel)?.getAttribute("aria-label") === before,
      [selector, label], { timeout: 5000 }).catch(() => page.keyboard.press("Enter"));
    await page.waitForTimeout(500);
  });

  await step("overlapping GM actions on one entry all persist", () => page.evaluate(async () => {
    const repo = await import("/modules/lorekeeper/scripts/data/repository.mjs");
    const quest = game.journal.find(j => j.flags.lorekeeper?.demo && j.flags.lorekeeper.tabData?.objectives?.length > 1);
    const [a, b] = quest.flags.lorekeeper.tabData.objectives;
    await Promise.all([repo.cycleQuestObjective(quest.id, a.id), repo.cycleQuestObjective(quest.id, b.id)]);
    const after = quest.flags.lorekeeper.tabData.objectives;
    const changed = [a, b].filter(o => after.find(x => x.id === o.id).status !== o.status).length;

    const pg = quest.pages.contents[0];
    const original = pg.system.content;
    await pg.update({ "system.content": `${original}<section class="secret" id="secret-p1"><p>1</p></section><section class="secret" id="secret-p2"><p>2</p></section>` });
    await Promise.all([repo.toggleBlockSecret(pg, "secret-p1"), repo.toggleBlockSecret(pg, "secret-p2")]);
    const revealed = (pg.system.content.match(/class="secret revealed" id="secret-p[12]"/g) ?? []).length;
    await pg.update({ "system.content": original });
    await Promise.all([repo.cycleQuestObjective(quest.id, a.id), repo.cycleQuestObjective(quest.id, b.id),
      repo.cycleQuestObjective(quest.id, a.id), repo.cycleQuestObjective(quest.id, b.id)]);
    if (changed !== 2 || revealed !== 2) throw new Error(`objectives changed ${changed}/2, secrets revealed ${revealed}/2`);
  }));

  await step("a stale entry editor save keeps concurrent objective changes", () => page.evaluate(async () => {
    const repo = await import("/modules/lorekeeper/scripts/data/repository.mjs");
    const { LorekeeperEntryEditor } = await import("/modules/lorekeeper/scripts/apps/entry-editor.mjs");
    const quest = game.journal.find(j => j.flags.lorekeeper?.demo && j.flags.lorekeeper.tabData?.objectives?.length);
    const objective = quest.flags.lorekeeper.tabData.objectives[0];
    const originalName = quest.name;
    const editor = LorekeeperEntryEditor.open({ entryId: quest.id });
    while (!editor.rendered) await new Promise(r => setTimeout(r, 50));
    await repo.cycleQuestObjective(quest.id, objective.id);
    const cycled = quest.flags.lorekeeper.tabData.objectives.find(o => o.id === objective.id).status;
    editor.element.querySelector("[name='name']").value = `${originalName} (edited)`;
    await editor.submit();
    await editor.close({ animate: false });
    const after = { name: quest.name, status: quest.flags.lorekeeper.tabData.objectives.find(o => o.id === objective.id).status };
    await repo.updateEntry(quest.id, { name: originalName }, { base: { name: after.name } });
    while (quest.flags.lorekeeper.tabData.objectives.find(o => o.id === objective.id).status !== objective.status) {
      await repo.cycleQuestObjective(quest.id, objective.id);
    }
    if (after.name !== `${originalName} (edited)` || after.status !== cycled) {
      throw new Error(`stale save: ${JSON.stringify({ after, cycled })}`);
    }
  }));

  for (const mode of ["untouched", "caret moved", "source mode opened", "source mode round trip", "source mode left by Save"]) {
    await step(`a stale block editor save keeps a concurrent secret toggle (${mode})`, async () => {
      await page.evaluate(async () => {
        const { LorekeeperBlockEditor } = await import("/modules/lorekeeper/scripts/apps/block-editor.mjs");
        const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.pages.size);
        const pg = entry.pages.contents[0];
        window.lkStale = { pg, original: { name: pg.name, content: pg.system.content } };
        await pg.update({
          "system.content": `${pg.system.content}<p>Literal &amp;copy;</p><section class="secret" id="secret-stale"><p>s</p></section>`
        });
        const editor = LorekeeperBlockEditor.open({ entryId: entry.id, blockId: pg.id });
        while (!editor.rendered) await new Promise(r => setTimeout(r, 50));
        window.lkStale.editor = editor;
      });
      const pm = page.locator("[id^='lorekeeper-block-editor-'] prose-mirror[name='content']");
      await pm.locator(".ProseMirror").waitFor();
      if (mode === "caret moved") {
        await pm.locator(".ProseMirror p").first().click();
        await page.keyboard.press("End");
      } else if (mode.startsWith("source mode")) {
        await pm.locator("[data-action='source-code']").click();
        await pm.locator(".source-editor").waitFor();
        if (mode !== "source mode opened") {
          await pm.locator(mode === "source mode round trip" ? "[data-action='source-code']" : "[data-action='save']").click();
          await pm.locator(".source-editor").waitFor({ state: "detached" });
        }
      }
      const after = await page.evaluate(async () => {
        const repo = await import("/modules/lorekeeper/scripts/data/repository.mjs");
        const { pg, original, editor } = window.lkStale;
        await repo.toggleBlockSecret(pg, "secret-stale");
        editor.element.querySelector("[name='name']").value = `${original.name} (edited)`;
        await editor.submit();
        await editor.close({ animate: false });
        const state = {
          edited: pg.name === `${original.name} (edited)`,
          revealed: pg.system.content.includes('class="secret revealed" id="secret-stale"'),
          literal: pg.system.content.includes("<p>Literal &amp;copy;</p>")
        };
        await pg.update({ name: original.name, "system.content": original.content });
        delete window.lkStale;
        return state;
      });
      assert.deepEqual(after, { edited: true, revealed: true, literal: true });
    });
  }

  await step("a rich-text edit that only differs after normalization still saves", async () => {
    await page.evaluate(async () => {
      const { LorekeeperBlockEditor } = await import("/modules/lorekeeper/scripts/apps/block-editor.mjs");
      const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.pages.size);
      const pg = entry.pages.contents[0];
      window.lkLiteral = { pg, original: pg.system.content };
      await pg.update({ "system.content": "<p>Literal &amp;copy;</p>" });
      const editor = LorekeeperBlockEditor.open({ entryId: entry.id, blockId: pg.id });
      while (!editor.rendered) await new Promise(r => setTimeout(r, 50));
      window.lkLiteral.editor = editor;
    });
    const pm = page.locator("[id^='lorekeeper-block-editor-'] prose-mirror[name='content']");
    const paragraph = pm.locator(".ProseMirror[contenteditable='true'] p", { hasText: "Literal &copy;" });
    await paragraph.click();
    // Replace by typing over a selection: repeated Backspace is unreliable in headless Chromium.
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Literal \u00a9");
    await page.waitForFunction(() => document.querySelector(
      "[id^='lorekeeper-block-editor-'] prose-mirror[name='content']"
    )?.value === "<p>Literal \u00a9</p>", null, { timeout: 3000 });
    const content = await page.evaluate(async () => {
      const { pg, original, editor } = window.lkLiteral;
      await editor.submit();
      await editor.close({ animate: false });
      const saved = pg.system.content;
      await pg.update({ "system.content": original });
      delete window.lkLiteral;
      return saved;
    });
    assert.equal(content, "<p>Literal \u00a9</p>");
  });

  await step("openEntry lands on its target even with an unrelated search active", async () => {
    const id = await page.evaluate(async () => {
      const app = foundry.applications.instances.get("lorekeeper-codex");
      app.searchQuery = "zzz-no-match";
      const target = game.journal.find(j => j.flags.lorekeeper?.demo && j.flags.lorekeeper.tab === "characters");
      await game.modules.get("lorekeeper").api.openEntry("characters", target.id);
      return target.id;
    });
    assert.equal(await page.getAttribute(`${CODEX} .lk-index-select[aria-current='true']`, "data-entry-id"), id);
  });

  await step("GM toggles a native secret in the codex and it persists to system.content", async () => {
    const ids = await page.evaluate(async () => {
      const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.flags.lorekeeper.tab === "journal");
      const pg = entry.pages.contents[0];
      await pg.update({ "system.content": `${pg.system.content}<section class="secret" id="secret-e2e"><p>e2e secret</p></section>` });
      await game.modules.get("lorekeeper").api.openEntry("journal", entry.id);
      return { entry: entry.id, page: pg.id };
    });
    await page.click(`${CODEX} article[data-block-id='${ids.page}'] secret-block button.reveal`);
    await page.waitForFunction(i => game.journal.get(i.entry).pages.get(i.page).system.content
      .includes('class="secret revealed" id="secret-e2e"'), ids, { timeout: 5000 });
  });

  await step("native journal view toggles block secrets in system.content", async () => {
    const ids = await page.evaluate(async () => {
      const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.flags.lorekeeper.tab === "journal");
      const pg = entry.pages.contents[0];
      await entry.sheet.render({ force: true, pageId: pg.id });
      return { entry: entry.id, page: pg.id };
    });
    await page.click(`article.journal-entry-page[data-page-id='${ids.page}'] secret-block:has(#secret-e2e) button.reveal`);
    await page.waitForFunction(i => /class="secret" id="secret-e2e"/.test(game.journal.get(i.entry).pages.get(i.page).system.content),
      ids, { timeout: 5000 });
    await page.evaluate(i => game.journal.get(i.entry).sheet.close(), ids);
  });

  await step("player preview hides native secret buttons that the GM view shows", async () => {
    const ids = await page.evaluate(async () => {
      const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.ownership.default >= 2
        && j.pages.some(p => p.ownership.default === 0) && j.pages.some(p => p.ownership.default >= 2));
      const pg = entry.pages.find(p => p.ownership.default >= 2);
      await pg.update({ "system.content": `${pg.system.content}<section class="secret revealed" id="secret-seen"><p>seen</p></section>` });
      await game.modules.get("lorekeeper").api.openEntry(entry.flags.lorekeeper.tab, entry.id);
      return { entry: entry.id, page: pg.id };
    });
    const buttons = `${blockSelector(ids.page)} secret-block button.reveal`;
    const visible = () => page.$$eval(buttons, els => els.filter(b => !b.hidden).length);
    await page.waitForSelector(buttons);
    const gmVisible = await visible();
    await page.evaluate(async () => {
      const app = foundry.applications.instances.get("lorekeeper-codex");
      app.playerPreview = true;
      await app.render({ parts: ["header", "sidebar", "detail"] });
    });
    await page.waitForSelector(buttons, { state: "attached" });
    const previewVisible = await visible();
    await page.evaluate(async () => {
      const app = foundry.applications.instances.get("lorekeeper-codex");
      app.playerPreview = false;
      await app.render({ parts: ["header", "sidebar", "detail"] });
    });
    assert.deepEqual({ gmVisible, previewVisible }, { gmVisible: 1, previewVisible: 0 });
  });

  await step("closing search before its debounce leaves no hidden filter", async () => {
    const before = await page.$$eval(`${CODEX} .lk-index-select`, els => els.length);
    await page.click(`${CODEX} #lorekeeper-codex-search-toggle`);
    await page.fill(`${CODEX} input[name='lk-search']`, "zzz-no-match");
    await page.click(`${CODEX} #lorekeeper-codex-search-toggle`);
    await page.waitForTimeout(500);
    const state = await page.evaluate(() => foundry.applications.instances.get("lorekeeper-codex").searchQuery);
    const after = await page.$$eval(`${CODEX} .lk-index-select`, els => els.length);
    assert.deepEqual({ state, after }, { state: "", after: before });
  });

  await step("fullscreen moves focus in, makes the workspace inert and restores focus on close", async () => {
    if (await page.evaluate(() => game.settings.get("lorekeeper", "displayMode")) !== "fullscreen") {
      return skip("display mode is not fullscreen");
    }
    await page.evaluate(async () => {
      await foundry.applications.instances.get("lorekeeper-codex")?.close({ animate: false });
      document.querySelector("#sidebar button, #sidebar [tabindex]")?.focus();
    });
    const opener = await page.evaluate(() => document.activeElement?.closest("#interface") ? document.activeElement.outerHTML.slice(0, 80) : null);
    if (!opener) return skip("no focusable sidebar control to act as opener");
    await page.evaluate(() => game.modules.get("lorekeeper").api.open());
    await page.waitForSelector(`${CODEX} .lk-index-select`);
    const open = await page.evaluate(sel => ({
      focusInside: Boolean(document.activeElement?.closest(sel)),
      inert: document.getElementById("interface").inert
    }), CODEX);
    await page.evaluate(() => foundry.applications.instances.get("lorekeeper-codex").close({ animate: false }));
    await page.waitForFunction(sel => !document.querySelector(sel), CODEX, { timeout: 5000 });
    const closed = await page.evaluate(() => ({
      inert: document.getElementById("interface").inert,
      focus: document.activeElement?.outerHTML.slice(0, 80) ?? null
    }));
    assert.deepEqual({ open, closed }, { open: { focusInside: true, inert: true }, closed: { inert: false, focus: opener } });
    await page.evaluate(() => game.modules.get("lorekeeper").api.open());
  });

  await step("fullscreen keeps canvas shortcuts away from hidden placeables", async () => {
    if (await page.evaluate(() => game.settings.get("lorekeeper", "displayMode")) !== "fullscreen") {
      return skip("display mode is not fullscreen");
    }
    const drawingId = await page.evaluate(async () => {
      if (!canvas.ready) return null;
      await foundry.applications.instances.get("lorekeeper-codex")?.close({ animate: false });
      const [drawing] = await canvas.scene.createEmbeddedDocuments("Drawing", [{
        x: canvas.dimensions.sceneX, y: canvas.dimensions.sceneY, author: game.user.id,
        shape: { type: "r", width: 100, height: 100 }, fillType: 1
      }]);
      canvas.drawings.activate();
      await new Promise(r => setTimeout(r, 200));
      canvas.drawings.get(drawing.id)?.control();
      await game.modules.get("lorekeeper").api.open();
      return drawing.id;
    });
    if (!drawingId) return skip("canvas is not ready");
    await page.waitForSelector(`${CODEX} .lk-index-select`);
    for (const key of ["Delete", "Backspace"]) await page.keyboard.press(key);
    await page.evaluate(async () => {
      const dialog = new foundry.applications.api.DialogV2({
        id: "lk-shield-probe", window: { title: "Probe" },
        content: '<p><a href="#" id="lk-shield-link">link</a></p>', buttons: [{ action: "ok", label: "OK" }]
      });
      await dialog.render({ force: true });
      document.getElementById("lk-shield-link").focus();
    });
    await page.keyboard.press("Delete");
    await page.waitForTimeout(400);
    const result = await page.evaluate(async ({ id, sel }) => {
      await foundry.applications.instances.get("lk-shield-probe")?.close({ animate: false });
      return { exists: canvas.scene.drawings.has(id), codex: Boolean(document.querySelector(sel)) };
    }, { id: drawingId, sel: CODEX });

    // A Lorekeeper binding sharing its key with a core action runs without the core action.
    await page.evaluate(() => game.keybindings.set("lorekeeper", "toggleCodex", [{ key: "Delete" }]));
    await page.keyboard.press("Delete");
    await page.waitForSelector(CODEX, { state: "detached", timeout: 3000 }).catch(() => {});
    const rebound = await page.evaluate(({ id, sel }) => (
      { exists: canvas.scene.drawings.has(id), codex: Boolean(document.querySelector(sel)) }
    ), { id: drawingId, sel: CODEX });

    // Holding a key that closed the codex keeps its auto-repeat away from core (canvas panning).
    const startY = await page.evaluate(async id => {
      await game.keybindings.set("lorekeeper", "toggleCodex", [{ key: "ArrowUp" }]);
      canvas.drawings.get(id)?.control();
      await game.modules.get("lorekeeper").api.open();
      return canvas.stage.pivot.y;
    }, drawingId);
    await page.waitForSelector(`${CODEX} .lk-index-select`);
    await page.keyboard.down("ArrowUp");
    await page.waitForSelector(CODEX, { state: "detached", timeout: 3000 }).catch(() => {});
    for (let i = 0; i < 3; i++) {
      await page.waitForTimeout(60);
      await page.keyboard.down("ArrowUp");
    }
    await page.keyboard.up("ArrowUp");
    await page.waitForTimeout(500);
    const held = await page.evaluate(async ({ id, startY }) => {
      const state = { panned: canvas.stage.pivot.y !== startY };
      await game.keybindings.set("lorekeeper", "toggleCodex", undefined);
      await canvas.scene.drawings.get(id)?.delete();
      await game.modules.get("lorekeeper").api.open();
      return state;
    }, { id: drawingId, startY });
    assert.deepEqual(
      { result, rebound, held },
      { result: { exists: true, codex: true }, rebound: { exists: true, codex: false }, held: { panned: false } }
    );
  });

  await step("a failed fullscreen render releases the workspace", async () => {
    if (await page.evaluate(() => game.settings.get("lorekeeper", "displayMode")) !== "fullscreen") {
      return skip("display mode is not fullscreen");
    }
    const state = await page.evaluate(async () => {
      const app = foundry.applications.instances.get("lorekeeper-codex");
      if (!document.getElementById("interface").inert) throw new Error("workspace was not covered");
      app._renderHTML = async () => { throw new Error("forced render failure"); };
      const error = await app.render({ parts: ["detail"] }).then(() => null, err => err.message);
      delete app._renderHTML;
      const result = { error: Boolean(error), inert: document.getElementById("interface").inert, rendered: app.rendered };
      await game.modules.get("lorekeeper").api.open();
      return result;
    });
    assert.deepEqual(state, { error: true, inert: false, rendered: false });
    await page.waitForSelector(`${CODEX} .lk-index-select`);
  });

  await step("entry editor is a singleton", async () => {
    const count = await page.evaluate(async () => {
      const { LorekeeperEntryEditor } = await import("/modules/lorekeeper/scripts/apps/entry-editor.mjs");
      const entry = game.journal.find(j => j.flags.lorekeeper?.demo);
      const first = LorekeeperEntryEditor.open({ entryId: entry.id });
      const second = LorekeeperEntryEditor.open({ entryId: entry.id });
      if (first !== second) throw new Error("open() returned two different editors");
      while (!first.rendered) await new Promise(r => setTimeout(r, 50));
      return document.querySelectorAll(".lorekeeper-editor").length;
    });
    assert.equal(count, 1);
  });

  await step("ESC closes the editor first, then the codex, never the main menu", async () => {
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".lorekeeper-editor"), null, { timeout: 5000 });
    assert.ok(await page.$(CODEX), "codex closed together with the editor");
    await page.keyboard.press("Escape");
    await page.waitForFunction(sel => !document.querySelector(sel), CODEX, { timeout: 5000 });
    assert.equal(await page.evaluate(() => ui.menu.rendered), false);
  });

  await step("ESC in overlay mode releases controlled tokens before closing the codex", async () => {
    const token = await page.evaluate(() => canvas.ready ? canvas.tokens.placeables[0]?.id ?? null : null);
    if (!token) return skip("no token on the active scene");
    const previousMode = await page.evaluate(async id => {
      const previous = game.settings.get("lorekeeper", "displayMode");
      await game.settings.set("lorekeeper", "displayMode", "overlay");
      canvas.tokens.activate();
      canvas.tokens.get(id).control();
      await game.modules.get("lorekeeper").api.open();
      document.activeElement?.blur();
      return previous;
    }, token);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const first = await page.evaluate(sel => ({ codex: !!document.querySelector(sel), controlled: canvas.tokens.controlled.length }), CODEX);
    await page.keyboard.press("Escape");
    await page.waitForFunction(sel => !document.querySelector(sel), CODEX, { timeout: 5000 });
    await page.evaluate(mode => game.settings.set("lorekeeper", "displayMode", mode), previousMode);
    assert.deepEqual(first, { codex: true, controlled: 0 });
  });

  await step("native block page sheet renders in edit mode", () => page.evaluate(async () => {
    const entry = game.journal.find(j => j.flags.lorekeeper?.demo && j.pages.size > 1);
    const pg = entry.pages.contents[0];
    await pg.sheet.render({ force: true, mode: 2 });
    const hasEditor = Boolean(pg.sheet.element.querySelector("prose-mirror"));
    await pg.sheet.close();
    if (!hasEditor) throw new Error("edit mode has no prose-mirror");
    return pg.sheet.constructor.name;
  }));

  if (PLAYER) {
    const target = await page.evaluate(() => {
      const e = game.journal.find(j => j.flags.lorekeeper?.demo && j.ownership.default >= 2
        && j.pages.some(p => p.ownership.default === 0) && j.pages.some(p => p.ownership.default >= 2));
      return {
        id: e.id,
        tab: e.flags.lorekeeper.tab,
        locked: e.pages.filter(p => p.ownership.default === 0).map(p => p.id)
      };
    });
    const player = await login(browser, PLAYER);

    await step("player sees no GM controls or locked blocks and marks the entry read", async () => {
      await player.page.evaluate(t => game.modules.get("lorekeeper").api.openEntry(t.tab, t.id), target);
      await player.page.waitForSelector(`${CODEX} article.lk-block`);
      await player.page.evaluate(async () => {
        window.lkRepo = await import("/modules/lorekeeper/scripts/data/repository.mjs");
        window.lkHelpers = await import("/modules/lorekeeper/scripts/data/helpers.mjs");
      });
      await player.page.waitForFunction(t => {
        const { revision, unread, readMarker } = window.lkRepo.getEntryById(t.id);
        const stored = game.user.getFlag("lorekeeper", "readRevisions")?.[t.id];
        return revision > 0 && !unread && typeof stored === "object"
          && !window.lkHelpers.mergeReadMarker(stored, readMarker).changed;
      }, target, { timeout: 5000 });
      const view = await player.page.evaluate(t => {
        const el = document.querySelector("#lorekeeper-codex");
        return {
          gmControls: el.querySelectorAll("[data-action='editEntry'],[data-action='newBlock']").length,
          secretButtons: [...el.querySelectorAll("secret-block button.reveal")].filter(b => !b.hidden).length,
          lockedRendered: t.locked.filter(id => el.querySelector(`article.lk-block[data-block-id='${id}']`)).length
        };
      }, target);
      assert.deepEqual(view, { gmControls: 0, secretButtons: 0, lockedRendered: 0 });
    });

    await step("a block revealed only to another player neither notifies nor marks unread", async () => {
      const readBefore = await player.page.evaluate(async t => {
        await foundry.applications.instances.get("lorekeeper-codex")?.close({ animate: false });
        return JSON.stringify(game.user.getFlag("lorekeeper", "readRevisions")?.[t.id] ?? null);
      }, target);
      const granted = await page.evaluate(async ({ t, player }) => {
        const other = game.users.find(u => !u.isGM && u.name !== player);
        if (!other) return false;
        const repo = await import("/modules/lorekeeper/scripts/data/repository.mjs");
        const helpers = await import("/modules/lorekeeper/scripts/data/helpers.mjs");
        const { emitRevealNotification } = await import("/modules/lorekeeper/scripts/socket.mjs");
        const entry = game.journal.get(t.id);
        const block = await repo.createBlock(t.id, { name: "Only for another player" });
        const revision = helpers.nextRevision(entry.flags.lorekeeper.lastRevealedAt);
        await block.update({ [`ownership.${other.id}`]: 2, "system.revealedAt": revision });
        await entry.update({ "flags.lorekeeper.lastRevealedAt": revision });
        emitRevealNotification(t.id, block.id);
        return true;
      }, { t: target, player: PLAYER });
      if (!granted) {
        await player.page.evaluate(t => game.modules.get("lorekeeper").api.openEntry(t.tab, t.id), target);
        return skip("no second player to receive the grant");
      }
      await player.page.waitForTimeout(1500);
      const state = await player.page.evaluate(async t => {
        const result = {
          toast: Boolean(document.querySelector(".lorekeeper-toast")),
          unread: window.lkRepo.getEntryById(t.id).unread,
          read: JSON.stringify(game.user.getFlag("lorekeeper", "readRevisions")?.[t.id] ?? null)
        };
        await game.modules.get("lorekeeper").api.openEntry(t.tab, t.id);
        return result;
      }, target);
      assert.deepEqual(state, { toast: false, unread: false, read: readBefore });
    });

    await step("overlapping read writes keep every block marker", async () => {
      const kept = await player.page.evaluate(async t => {
        const key = `flags.lorekeeper.readRevisions.${t.id}`;
        const before = game.user.getFlag("lorekeeper", "readRevisions")?.[t.id];
        await Promise.all([
          window.lkRepo.markEntryRead(t.id, { entry: 0, blocks: [["probeA", 1]] }),
          window.lkRepo.markEntryRead(t.id, { entry: 0, blocks: [["probeB", 1]] })
        ]);
        const ids = (game.user.getFlag("lorekeeper", "readRevisions")?.[t.id]?.blocks ?? []).map(([id]) => id);
        await game.user.update({ [key]: before });
        return ["probeA", "probeB"].every(id => ids.includes(id));
      }, target);
      assert.equal(kept, true);
    });

    // Grants go through Foundry's own ownership dialog, which saves with `noHook`.
    const grantInDialog = (uuid, userName) => page.evaluate(async ({ uuid, userName }) => {
      const doc = fromUuidSync(uuid);
      const user = game.users.getName(userName);
      const app = new foundry.applications.apps.DocumentOwnershipConfig({ document: doc });
      await app.render({ force: true });
      app.form.querySelector(`select[name='${user.id}']`).value = String(CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER);
      await app.submit();
      await app.close({ animate: false });
      return doc.testUserPermission(user, "OBSERVER");
    }, { uuid, userName });
    const blockUuid = blockId => `JournalEntry.${target.id}.JournalEntryPage.${blockId}`;

    let grantedBlock;
    await step("a grant in the ownership dialog notifies the player and marks the block new", async () => {
      await player.page.evaluate(() => foundry.applications.instances.get("lorekeeper-codex")?.close({ animate: false }));
      grantedBlock = await page.evaluate(async t => {
        const repo = await import("/modules/lorekeeper/scripts/data/repository.mjs");
        return (await repo.createBlock(t.id, { name: "Granted natively" })).id;
      }, target);
      assert.equal(await grantInDialog(blockUuid(grantedBlock), PLAYER), true);
      await player.page.waitForSelector(".lorekeeper-toast", { timeout: 5000 });
      const state = await player.page.evaluate(async ({ t, blockId }) => {
        const view = window.lkRepo.getEntryById(t.id);
        const result = { unread: view.unread, isNew: view.blocks.find(b => b.id === blockId)?.isNew };
        document.querySelectorAll(".lorekeeper-toast").forEach(el => el.remove());
        await game.modules.get("lorekeeper").api.openEntry(t.tab, t.id);
        return result;
      }, { t: target, blockId: grantedBlock });
      assert.deepEqual(state, { unread: true, isNew: true });
      const block = player.page.locator(blockSelector(grantedBlock));
      await block.waitFor({ timeout: 5000 });
      assert.deepEqual(await block.evaluate(el => ({ hidden: el.classList.contains("is-hidden"), lock: Boolean(el.querySelector(".fa-lock")) })),
        { hidden: false, lock: false });
    });

    await step("granting the block to another player leaves an existing reader alone", async () => {
      const other = await page.evaluate(player => game.users.find(u => !u.isGM && u.name !== player)?.name ?? null, PLAYER);
      if (!other) return skip("the world has no second player");
      await player.page.waitForFunction(t => !window.lkRepo.getEntryById(t.id).unread, target, { timeout: 5000 });
      await player.page.evaluate(() => foundry.applications.instances.get("lorekeeper-codex")?.close({ animate: false }));
      assert.equal(await grantInDialog(blockUuid(grantedBlock), other), true);
      const grants = await page.evaluate(async ({ t, blockId, other }) => {
        const block = game.journal.get(t.id).pages.get(blockId);
        const id = game.users.getName(other).id;
        for (let i = 0; i < 50 && !block.flags.lorekeeper?.grants?.[id]; i++) await new Promise(r => setTimeout(r, 100));
        return Boolean(block.flags.lorekeeper?.grants?.[id]);
      }, { t: target, blockId: grantedBlock, other });
      assert.equal(grants, true);
      await player.page.waitForTimeout(1000);
      const state = await player.page.evaluate(({ t, blockId }) => {
        const view = window.lkRepo.getEntryById(t.id);
        return {
          toast: Boolean(document.querySelector(".lorekeeper-toast")),
          unread: view.unread,
          isNew: view.blocks.find(b => b.id === blockId)?.isNew
        };
      }, { t: target, blockId: grantedBlock });
      assert.deepEqual(state, { toast: false, unread: false, isNew: false });
      await player.page.evaluate(t => game.modules.get("lorekeeper").api.openEntry(t.tab, t.id), target);
    });

    await step("an explicit grant on a block the player already sees through its entry is no news", async () => {
      await player.page.evaluate(() => foundry.applications.instances.get("lorekeeper-codex")?.close({ animate: false }));
      const { entryUuid, pageUuid } = await page.evaluate(async () => {
        const repo = await import("/modules/lorekeeper/scripts/data/repository.mjs");
        const entry = await repo.createEntry("characters", { name: "Inherited access" });
        const block = await repo.createBlock(entry.id, { name: "Inherits the entry" });
        await block.update({ "ownership.default": CONST.DOCUMENT_OWNERSHIP_LEVELS.INHERIT });
        return { entryUuid: entry.uuid, pageUuid: block.uuid };
      });
      assert.equal(await grantInDialog(entryUuid, PLAYER), true);
      await player.page.waitForSelector(".lorekeeper-toast", { timeout: 5000 });
      await player.page.evaluate(() => document.querySelectorAll(".lorekeeper-toast").forEach(el => el.remove()));
      assert.equal(await grantInDialog(pageUuid, PLAYER), true);
      await player.page.waitForTimeout(1500);
      const toast = await player.page.evaluate(() => Boolean(document.querySelector(".lorekeeper-toast")));
      const grants = await page.evaluate(async uuid => {
        const block = fromUuidSync(uuid);
        const result = block.flags.lorekeeper?.grants ?? null;
        await block.parent.delete();
        return result;
      }, pageUuid);
      await player.page.evaluate(t => game.modules.get("lorekeeper").api.openEntry(t.tab, t.id), target);
      assert.deepEqual({ toast, grants }, { toast: false, grants: null });
    });

    await step("GM reveal notifies the player and re-renders the codex", async () => {
      await page.evaluate(async t => {
        const { setBlockRevealed } = await import("/modules/lorekeeper/scripts/data/repository.mjs");
        await setBlockRevealed(t.id, t.locked[0], true);
      }, target);
      await player.page.waitForSelector(".lorekeeper-toast", { timeout: 5000 });
      await player.page.waitForSelector(blockSelector(target.locked[0]), { timeout: 5000 });
    });

    await step("player session has no console errors", () => assert.deepEqual(player.errors, []));
  }

  await step("clear demo data", () => page.evaluate(() => game.modules.get("lorekeeper").api.clearDemoData()));
  await step("GM session has no console errors", () => assert.deepEqual(gm.errors, []));
} finally {
  await browser.close();
}

const count = status => results.filter(r => r === status).length;
const failed = count("fail");
console.log(`\n${count("pass")} passed, ${count("skip")} skipped, ${failed} failed`);
process.exit(failed ? 1 : 0);
